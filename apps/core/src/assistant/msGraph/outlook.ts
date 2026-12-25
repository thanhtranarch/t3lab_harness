/**
 * The assistant's Outlook source (card BA13): per project the user picks mail folders, an optional
 * filter (sender domains, a subject tag) and the calendar. The assistant's timer asks for new
 * signals at each check; nothing is read unless the user turned the source on for that project and
 * Microsoft granted the scope it needs. Graph reads only; nothing is written back to Outlook.
 *
 * Settings and the per-folder deltaLinks are in the assistant's own SQLite tables (no secrets).
 */
import { DEFAULT_OUTLOOK_SETTINGS, MS_CHAT_SCOPES, MS_TASK_SCOPES, MS_TEAMS_SCOPES, TEAMS_POLL_MS, type OutlookFolder, type OutlookSettings, type OutlookState, type RpcError, type TaskListInfo, type TeamsChannelInfo, type TeamsChatInfo } from "@t3lab/protocol";
import type { Db } from "../../db/database.js";
import type { MicrosoftAuth } from "../../microsoft/auth.js";
import type { SignalDraft } from "../localSources.js";
import { calendarEvents, eventSignal } from "./calendar.js";
import { GraphError, type GraphClient } from "./graph.js";
import { listMailFolders, mailDelta, mailFilter, mailSignal } from "./mail.js";
import { listTaskLists, plannerTasks, taskSignal, todoTasks } from "./tasks.js";
import { channelMessages, chatMessages, flatten, listChannels, listChats, teamsSignal } from "./teams.js";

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
  return [
    ...(s.folders.length ? ["Mail.Read"] : []),
    ...(s.calendar ? ["Calendars.Read"] : []),
    ...(s.channels?.length ? ["ChannelMessage.Read.All"] : []),
    ...(s.chats?.length ? ["Chat.Read"] : []),
    ...(s.taskLists?.length ? ["Tasks.Read"] : []),
  ];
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
      channels: (settings.channels ?? []).map((c) => ({ teamId: c.teamId, channelId: c.channelId, name: c.name.slice(0, 300) })),
      chats: (settings.chats ?? []).map((c) => ({ id: c.id, name: c.name.slice(0, 300) })),
      taskLists: (settings.taskLists ?? []).map((l) => ({ kind: l.kind, id: l.id, name: l.name.slice(0, 300) })),
    };
    const keep = new Set([...clean.folders.map((f) => f.id), ...clean.channels!.map(channelKey), ...clean.chats!.map(chatKey)]);
    const before = this.settings(projectId);
    this.d.db.prepare("INSERT INTO assistant_outlook (project_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at")
      .run(projectId, JSON.stringify(clean), this.now().toISOString());
    // A folder taken off the list forgets where its reading stopped; a changed filter reads from now on.
    for (const id of [...before.folders.map((f) => f.id), ...(before.channels ?? []).map(channelKey), ...(before.chats ?? []).map(chatKey)]) {
      if (!keep.has(id)) this.d.db.prepare("DELETE FROM assistant_outlook_delta WHERE project_id = ? AND folder_id = ?").run(projectId, id);
    }
    return this.state(projectId);
  }

  /** The signed-in account's mail folders (needs Mail.Read). Only on the user's click. */
  async folders(signal?: AbortSignal): Promise<OutlookFolder[]> {
    if (!this.d.auth.signedInAccount()) throw new OutlookError("unauthorized", "Sign in to Microsoft 365 first (Connections → Microsoft 365).");
    if (!this.d.auth.hasScopes(["Mail.Read"])) throw new OutlookError("forbidden", "Reading mail is not allowed yet. Press \"Allow what is missing\" to sign in again with Mail.Read.");
    try {
      return await listMailFolders(this.d.graph, signal);
    } catch (err) {
      throw err instanceof GraphError ? new OutlookError(err.code, err.message) : err;
    }
  }

  /** The channels of the account's teams (needs Team.ReadBasic.All and Channel.ReadBasic.All). Only on the user's click. */
  async channels(signal?: AbortSignal): Promise<TeamsChannelInfo[]> {
    this.needs([...MS_TEAMS_SCOPES], "Reading Teams channels is not allowed yet. Press \"Allow Teams channels\" to sign in again; your IT admin must consent once.");
    try {
      return await listChannels(this.d.graph, signal);
    } catch (err) {
      throw err instanceof GraphError ? new OutlookError(err.code, err.message) : err;
    }
  }

  /** The account's chats, to pin one to a project (needs Chat.Read). Only on the user's click. */
  async chats(signal?: AbortSignal): Promise<TeamsChatInfo[]> {
    this.needs([...MS_CHAT_SCOPES], "Reading chats is not allowed yet. Press \"Allow pinned chats\" to sign in again with Chat.Read.");
    try {
      return await listChats(this.d.graph, this.d.auth.signedInAccount()?.username, signal);
    } catch (err) {
      throw err instanceof GraphError ? new OutlookError(err.code, err.message) : err;
    }
  }

  /** The account's To Do lists and Planner plans, to pick for a project (needs Tasks.Read). Only on the user's click. */
  async taskLists(signal?: AbortSignal): Promise<TaskListInfo[]> {
    this.needs([...MS_TASK_SCOPES], "Reading To Do and Planner is not allowed yet. Press \"Allow To Do and Planner\" to sign in again with Tasks.Read.");
    try {
      return await listTaskLists(this.d.graph, signal);
    } catch (err) {
      throw err instanceof GraphError ? new OutlookError(err.code, err.message) : err;
    }
  }

  private needs(scopes: string[], message: string): void {
    if (!this.d.auth.signedInAccount()) throw new OutlookError("unauthorized", "Sign in to Microsoft 365 first (Connections → Microsoft 365).");
    if (!this.d.auth.hasScopes(scopes)) throw new OutlookError("forbidden", message);
  }

  /** When a channel or chat was last read and the newest message time seen, or undefined. */
  private polled(projectId: string, key: string): { since: string; at: number } | undefined {
    const r = this.d.db.prepare("SELECT link, synced_at FROM assistant_outlook_delta WHERE project_id = ? AND folder_id = ?").get(projectId, key) as { link: string; synced_at: string } | undefined;
    return r ? { since: r.link, at: Date.parse(r.synced_at) } : undefined;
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
  async drafts(projectId: string, signal?: AbortSignal, allowed: (family: "outlook" | "teams" | "planner") => boolean = () => true): Promise<SignalDraft[]> {
    const saved = this.settings(projectId);
    // A family that is switched off is not asked for at all, so its read position stays where it was.
    const s: OutlookSettings = {
      ...saved,
      ...(allowed("outlook") ? {} : { folders: [], calendar: false }),
      ...(allowed("teams") ? {} : { channels: [], chats: [] }),
      ...(allowed("planner") ? {} : { taskLists: [] }),
    };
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
    if (!signal?.aborted) out.push(...(await this.teamsDrafts(projectId, s, now, errors, signal)));
    if (s.taskLists?.length && this.d.auth.hasScopes(["Tasks.Read"])) {
      for (const l of s.taskLists) {
        if (signal?.aborted) break;
        try {
          const tasks = l.kind === "todo" ? await todoTasks(this.d.graph, l.id, signal) : await plannerTasks(this.d.graph, l.id, signal);
          for (const t of tasks) {
            const d = taskSignal(projectId, t, l, now);
            if (d) out.push(d);
          }
        } catch (err) {
          errors.push(`${l.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    this.runs.set(projectId, { lastSync: now.toISOString(), ...(errors.length ? { lastError: errors.join(" · ").slice(0, 1000) } : {}) });
    if (errors.length) this.d.log?.(`[assistant] outlook: ${errors.join(" · ")}`);
    return out;
  }

  /**
   * New messages of the picked channels and pinned chats. Each is read at most once a day (TEAMS_POLL_MS,
   * Microsoft's polling rule); the first read takes FIRST_READ_DAYS days. The newest message time seen
   * is kept, so a message is a signal once.
   */
  private async teamsDrafts(projectId: string, s: OutlookSettings, now: Date, errors: string[], signal?: AbortSignal): Promise<SignalDraft[]> {
    const out: SignalDraft[] = [];
    const firstSince = new Date(now.getTime() - FIRST_READ_DAYS * 86_400_000).toISOString();
    const due = (key: string) => {
      const p = this.polled(projectId, key);
      return !p || !Number.isFinite(p.at) || now.getTime() - p.at >= TEAMS_POLL_MS ? (p?.since ?? firstSince) : undefined;
    };
    const take = (key: string, since: string, messages: ReturnType<typeof flatten>, where: Parameters<typeof teamsSignal>[2]) => {
      let newest = since;
      for (const m of messages) {
        const at = m.createdDateTime ?? "";
        if (!(Date.parse(at) > Date.parse(since))) continue;
        const d = teamsSignal(projectId, m, where);
        if (d) out.push(d);
        if (Date.parse(at) > Date.parse(newest)) newest = new Date(Date.parse(at)).toISOString();
      }
      this.saveDelta(projectId, key, newest, true);
    };
    if (s.channels?.length && this.d.auth.hasScopes(["ChannelMessage.Read.All"])) {
      for (const c of s.channels) {
        if (signal?.aborted) break;
        const key = channelKey(c);
        const since = due(key);
        if (!since) continue;
        try {
          take(key, since, flatten(await channelMessages(this.d.graph, c.teamId, c.channelId, signal)), { source: "teams-channel", scope: key, label: c.name });
        } catch (err) {
          errors.push(`${c.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    if (s.chats?.length && this.d.auth.hasScopes(["Chat.Read"])) {
      for (const c of s.chats) {
        if (signal?.aborted) break;
        const key = chatKey(c);
        const since = due(key);
        if (!since) continue;
        try {
          take(key, since, flatten(await chatMessages(this.d.graph, c.id, since, signal)), { source: "teams-chat", scope: key, label: c.name });
        } catch (err) {
          errors.push(`${c.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    return out;
  }
}

/** The delta-table key of a channel and of a chat. */
export const channelKey = (c: { teamId: string; channelId: string }) => `channel:${c.teamId}:${c.channelId}`;
export const chatKey = (c: { id: string }) => `chat:${c.id}`;
