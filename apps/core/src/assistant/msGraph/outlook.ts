/**
 * The assistant's Outlook source (card BA13): per project the user picks mail folders, an optional
 * filter (sender domains, a subject tag) and the calendar. The assistant's timer asks for new
 * signals at each check; nothing is read unless the user turned the source on for that project and
 * Microsoft granted the scope it needs. Graph reads only; nothing is written back to Outlook.
 *
 * Settings and the per-folder deltaLinks are in the assistant's own SQLite tables (no secrets).
 */
import { DEFAULT_OUTLOOK_SETTINGS, type OutlookFolder, type OutlookSettings, type OutlookState, type RpcError } from "@t3lab/protocol";
import type { Db } from "../../db/database.js";
import type { MicrosoftAuth } from "../../microsoft/auth.js";
import type { SignalDraft } from "../localSources.js";
import { calendarEvents, eventSignal } from "./calendar.js";
import { GraphError, type GraphClient } from "./graph.js";
import { listMailFolders, mailDelta, mailFilter, mailSignal } from "./mail.js";

export class OutlookError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

/** The first read of a folder takes mail of the last 7 days: older history is not replayed. */
export const FIRST_READ_DAYS = 7;

export interface OutlookSourceDeps {
  db: Db;
  auth: MicrosoftAuth;
  graph: GraphClient;
  projects: { get(id: string): unknown };
  now?: () => Date;
  log?: (line: string) => void;
}

/** The scopes a project's settings need. */
export function scopesNeeded(s: OutlookSettings): string[] {
  if (!s.enabled) return [];
  return [...(s.folders.length ? ["Mail.Read"] : []), ...(s.calendar ? ["Calendars.Read"] : [])];
}

export class OutlookSource {
  private readonly runs = new Map<string, { lastSync?: string; lastError?: string }>();
  constructor(private readonly d: OutlookSourceDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  settings(projectId: string): OutlookSettings {
    const r = this.d.db.prepare("SELECT settings_json FROM assistant_outlook WHERE project_id = ?").get(projectId) as { settings_json: string } | undefined;
    if (!r) return structuredClone(DEFAULT_OUTLOOK_SETTINGS);
    try {
      return { ...structuredClone(DEFAULT_OUTLOOK_SETTINGS), ...(JSON.parse(r.settings_json) as Partial<OutlookSettings>) };
    } catch {
      return structuredClone(DEFAULT_OUTLOOK_SETTINGS);
    }
  }

  state(projectId: string): OutlookState {
    if (!this.d.projects.get(projectId)) throw new OutlookError("not_found", "Project not found");
    const settings = this.settings(projectId);
    const signedIn = !!this.d.auth.signedInAccount();
    const run = this.runs.get(projectId) ?? {};
    return {
      settings,
      signedIn,
      missingScopes: scopesNeeded(settings).filter((s) => !this.d.auth.hasScopes([s])),
      ...(run.lastSync ? { lastSync: run.lastSync } : {}),
      ...(run.lastError ? { lastError: run.lastError } : {}),
    };
  }

  set(projectId: string, settings: OutlookSettings): OutlookState {
    if (!this.d.projects.get(projectId)) throw new OutlookError("not_found", "Project not found");
    const clean: OutlookSettings = {
      enabled: settings.enabled,
      folders: settings.folders.map((f) => ({ id: f.id, name: f.name.slice(0, 200) })),
      senderDomains: [...new Set(settings.senderDomains.map((x) => x.toLowerCase()))],
      ...(settings.subjectTag?.trim() ? { subjectTag: settings.subjectTag.trim() } : {}),
      calendar: settings.calendar,
    };
    const keep = new Set(clean.folders.map((f) => f.id));
    const before = this.settings(projectId);
    this.d.db.prepare("INSERT INTO assistant_outlook (project_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at")
      .run(projectId, JSON.stringify(clean), this.now().toISOString());
    // A folder taken off the list forgets where its reading stopped; a changed filter reads from now on.
    for (const f of before.folders) if (!keep.has(f.id)) this.d.db.prepare("DELETE FROM assistant_outlook_delta WHERE project_id = ? AND folder_id = ?").run(projectId, f.id);
    return this.state(projectId);
  }

  /** The signed-in account's mail folders (needs Mail.Read). Only on the user's click. */
  async folders(signal?: AbortSignal): Promise<OutlookFolder[]> {
    if (!this.d.auth.signedInAccount()) throw new OutlookError("unauthorized", "Sign in to Microsoft 365 first (Connections → Microsoft 365).");
    if (!this.d.auth.hasScopes(["Mail.Read"])) throw new OutlookError("forbidden", "Reading mail is not allowed yet. Press \"Allow mail and calendar\" to sign in again with Mail.Read.");
    try {
      return await listMailFolders(this.d.graph, signal);
    } catch (err) {
      throw err instanceof GraphError ? new OutlookError(err.code, err.message) : err;
    }
  }

  private delta(projectId: string, folderId: string): { link: string; complete: boolean } | undefined {
    const r = this.d.db.prepare("SELECT link, complete FROM assistant_outlook_delta WHERE project_id = ? AND folder_id = ?").get(projectId, folderId) as { link: string; complete: number } | undefined;
    return r ? { link: r.link, complete: r.complete === 1 } : undefined;
  }

  private saveDelta(projectId: string, folderId: string, link: string, complete: boolean): void {
    this.d.db.prepare("INSERT INTO assistant_outlook_delta (project_id, folder_id, link, complete, synced_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, folder_id) DO UPDATE SET link = excluded.link, complete = excluded.complete, synced_at = excluded.synced_at")
      .run(projectId, folderId, link, complete ? 1 : 0, this.now().toISOString());
  }

  /**
   * New signals of one project since the last read: new mail of the picked folders (filtered) and
   * the next 14 days of meetings. Nothing is read unless the source is on, the PC is signed in and
   * the scope is granted. An error of one folder is kept for the settings view; the others go on.
   */
  async drafts(projectId: string, signal?: AbortSignal): Promise<SignalDraft[]> {
    const s = this.settings(projectId);
    if (!s.enabled || !this.d.auth.signedInAccount()) return [];
    const out: SignalDraft[] = [];
    const errors: string[] = [];
    const now = this.now();
    if (s.folders.length && this.d.auth.hasScopes(["Mail.Read"])) {
      const keep = mailFilter(s);
      for (const f of s.folders) {
        if (signal?.aborted) break;
        try {
          const saved = this.delta(projectId, f.id);
          const since = new Date(now.getTime() - FIRST_READ_DAYS * 86_400_000).toISOString();
          const r = await mailDelta(this.d.graph, f.id, saved ? { deltaLink: saved.link } : { since }, signal);
          const firstRead = !saved?.complete;
          for (const m of r.messages) {
            if (!keep(m)) continue;
            // The first read takes only recent mail, whatever Graph returned.
            if (firstRead && m.receivedDateTime && Date.parse(m.receivedDateTime) < Date.parse(since)) continue;
            const d = mailSignal(projectId, m, f.name);
            if (d) out.push(d);
          }
          if (r.deltaLink) this.saveDelta(projectId, f.id, r.deltaLink, true);
          else if (r.nextLink) this.saveDelta(projectId, f.id, r.nextLink, false);
        } catch (err) {
          errors.push(`${f.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    if (s.calendar && this.d.auth.hasScopes(["Calendars.Read"]) && !signal?.aborted) {
      try {
        const tag = s.subjectTag?.trim().toLowerCase();
        for (const e of await calendarEvents(this.d.graph, now, signal)) {
          if (tag && !(e.subject ?? "").toLowerCase().includes(tag)) continue;
          const d = eventSignal(projectId, e, now);
          if (d) out.push(d);
        }
      } catch (err) {
        errors.push(`Calendar: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    this.runs.set(projectId, { lastSync: now.toISOString(), ...(errors.length ? { lastError: errors.join(" · ").slice(0, 1000) } : {}) });
    if (errors.length) this.d.log?.(`[assistant] outlook: ${errors.join(" · ")}`);
    return out;
  }
}
