/**
 * Posting to a Microsoft Teams channel (roadmap T23): one Workflows webhook URL per project.
 *
 * The URL is a secret (anyone who has it can post to the channel). It is kept like the keys of
 * remote A2A agents: the desktop app saves it in the OS keychain as `T3_TEAMS_HOOK_<PROJECT>`
 * (teamsWebhookKeyRef), and the Shell hands it back as an environment variable at the next start,
 * reading the project ids from teams.json. teams.json holds only project ids, hosts and times,
 * never a URL. The Core learns each URL in its masker, so it never reaches an event, a log line
 * or an export; status answers carry the host only.
 *
 * A post goes through the app's fetch (Settings → Network: proxy and root certificates), waits at
 * most TEAMS_POST_TIMEOUT_MS, follows no redirect, and is limited per URL to one a second and
 * TEAMS_MAX_POSTS_PER_WINDOW in TEAMS_WINDOW_MS. Only the person at the desktop may post (the RPCs
 * are USER_ONLY), after a preview and a confirm click.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  TEAMS_CARD_MAX_BYTES,
  TEAMS_MAX_POSTS_PER_WINDOW,
  TEAMS_MIN_INTERVAL_MS,
  TEAMS_POST_TIMEOUT_MS,
  TEAMS_WEBHOOK_HOST_SUFFIXES,
  TEAMS_WINDOW_MS,
  checkTeamsWebhookUrl,
  teamsMessageBytes,
  teamsWebhookKeyRef,
  checkOutgoingKey,
  teamsOutgoingKeyRef,
  type TeamsKeyRefusal,
  type TeamsOutgoingEntry,
  type TeamsMessage,
  type TeamsRefusal,
  type TeamsResult,
  type TeamsStatus,
  type TeamsWebhookEntry,
} from "@t3lab/protocol";
import type { SecretSource } from "../providers/registry.js";
import type { SecretSink } from "../aps/secretSink.js";

export interface TeamsNotifierOptions {
  /** teams.json in the data folder; null keeps nothing on disk (tests). */
  file: string | null;
  /** Where URLs saved by an earlier run are read (the Core's secret store). */
  secrets: SecretSource;
  /** Every URL is given to the masker. */
  onSecret: (value: string) => void;
  /** The IT policy's teamsPosts. */
  allowed: () => boolean;
  /** "keychain" when the desktop Shell keeps the URLs; "memory" in the browser and tests. */
  persistence: "keychain" | "memory";
  /**
   * Where the Core saves a project's outgoing-webhook key (TM06): the Shell's keychain through a
   * `T3_SECRET_SET` line (aps/secretSink.ts). The UI never writes that key itself. Without one, memory only.
   */
  sink?: SecretSink;
  /** The IT policy's teamsInbound (which includes teamsPosts). Default: allowed. */
  inboundAllowed?: () => boolean;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  /** Where failures are written; default console.error. Never gets a URL. */
  log?: (line: string) => void;
}

interface Stored {
  version: 1;
  webhooks: TeamsWebhookEntry[];
  /** Projects with an outgoing-webhook key (TM06): ids and times only; the Shell hands each key back as T3_TEAMS_OUT_<PROJECT>. */
  outgoing?: TeamsOutgoingEntry[];
}

export type TeamsOutgoingSetResult = { ok: true; entry: TeamsOutgoingEntry | null } | { ok: false; reason: TeamsKeyRefusal };

export type TeamsSetResult = { ok: true; entry: TeamsWebhookEntry | null; keyRef: string } | { ok: false; reason: TeamsRefusal };

export class TeamsNotifier {
  private readonly urls = new Map<string, string>();
  private readonly entries = new Map<string, TeamsWebhookEntry>();
  /** Outgoing-webhook keys (Base64, as Teams shows them) and their entries, by project. */
  private readonly outKeys = new Map<string, string>();
  private readonly outEntries = new Map<string, TeamsOutgoingEntry>();
  /** Send times per project, newest last, within TEAMS_WINDOW_MS. */
  private readonly sent = new Map<string, number[]>();
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  /** Why teams.json could not be read, if it could not. */
  loadError?: string;

  constructor(private readonly o: TeamsNotifierOptions) {
    this.fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.now = o.now ?? Date.now;
    this.log = o.log ?? ((l) => console.error(l));
    this.load();
  }

  private load(): void {
    if (!this.o.file) return;
    let raw: string;
    try {
      raw = readFileSync(this.o.file, "utf8");
    } catch {
      return;
    }
    try {
      const data = JSON.parse(raw) as Partial<Stored>;
      for (const e of Array.isArray(data.webhooks) ? data.webhooks : []) {
        if (!e || typeof e.projectId !== "string") continue;
        const url = this.o.secrets.get(teamsWebhookKeyRef(e.projectId));
        const check = url ? checkTeamsWebhookUrl(url) : undefined;
        // A URL the keychain no longer has (or one that is not allowed now) is not set.
        if (!url || !check?.ok) continue;
        this.o.onSecret(url);
        this.urls.set(e.projectId, url);
        this.entries.set(e.projectId, { projectId: e.projectId, host: check.host, setAt: typeof e.setAt === "string" ? e.setAt : new Date(0).toISOString(), ...(e.approvalCards === true ? { approvalCards: true } : {}) });
      }
      for (const e of Array.isArray(data.outgoing) ? data.outgoing : []) {
        if (!e || typeof e.projectId !== "string") continue;
        const ref = teamsOutgoingKeyRef(e.projectId);
        const raw = this.o.secrets.get(ref) ?? this.o.sink?.initial(ref);
        const check = raw ? checkOutgoingKey(raw) : undefined;
        // A key the keychain no longer has is not set: the project takes no questions until it is saved again.
        if (!check?.ok) continue;
        this.o.onSecret(check.key);
        this.outKeys.set(e.projectId, check.key);
        this.outEntries.set(e.projectId, { projectId: e.projectId, setAt: typeof e.setAt === "string" ? e.setAt : new Date(0).toISOString() });
      }
    } catch (err) {
      this.loadError = `teams.json: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private save(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const tmp = `${this.o.file}.${process.pid}.tmp`;
    const data: Stored = { version: 1, webhooks: [...this.entries.values()], ...(this.outEntries.size ? { outgoing: [...this.outEntries.values()] } : {}) };
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.o.file);
  }

  status(): TeamsStatus {
    return { webhooks: [...this.entries.values()], persistence: this.o.persistence, allowed: this.o.allowed(), hosts: TEAMS_WEBHOOK_HOST_SUFFIXES };
  }

  entry(projectId: string): TeamsWebhookEntry | undefined {
    return this.entries.get(projectId);
  }

  /** Sets (after the checks) or, with null, clears a project's URL. */
  set(projectId: string, url: string | null): TeamsSetResult {
    const keyRef = teamsWebhookKeyRef(projectId);
    if (url === null || !url.trim()) {
      this.urls.delete(projectId);
      this.entries.delete(projectId);
      this.save();
      return { ok: true, entry: null, keyRef };
    }
    if (!this.o.allowed()) return { ok: false, reason: "policy" };
    const value = url.trim();
    const check = checkTeamsWebhookUrl(value);
    if (!check.ok) return { ok: false, reason: check.reason };
    this.o.onSecret(value);
    const entry: TeamsWebhookEntry = { projectId, host: check.host, setAt: new Date(this.now()).toISOString(), ...(this.entries.get(projectId)?.approvalCards ? { approvalCards: true } : {}) };
    this.urls.set(projectId, value);
    this.entries.set(projectId, entry);
    this.sent.delete(projectId);
    this.save();
    return { ok: true, entry, keyRef };
  }

  /** Sets a project's own switches (approval cards). Needs a URL, and the policy must allow posts. */
  setOptions(projectId: string, o: { approvalCards: boolean }): { ok: true; entry: TeamsWebhookEntry } | { ok: false; reason: TeamsRefusal } {
    const cur = this.entries.get(projectId);
    if (!cur) return { ok: false, reason: "no_url" };
    if (o.approvalCards && !this.o.allowed()) return { ok: false, reason: "policy" };
    const { approvalCards: _old, ...rest } = cur;
    const entry: TeamsWebhookEntry = { ...rest, ...(o.approvalCards ? { approvalCards: true } : {}) };
    this.entries.set(projectId, entry);
    this.save();
    return { ok: true, entry };
  }

  /** Projects that take questions from Teams (a saved outgoing-webhook key). Never the key. */
  outgoing(): TeamsOutgoingEntry[] {
    return [...this.outEntries.values()];
  }

  /** The saved keys, for the HMAC check of `/teams/outgoing` only (notify/inbound.ts). */
  outgoingKeys(): ReadonlyMap<string, string> {
    return this.outKeys;
  }

  /**
   * Saves (after the check) or, with null, removes a project's outgoing-webhook key (TM06). The key
   * goes to the masker and, through the sink, to the OS keychain; teams.json gets the project id only.
   */
  setOutgoingKey(projectId: string, key: string | null): TeamsOutgoingSetResult {
    const ref = teamsOutgoingKeyRef(projectId);
    if (key === null || !key.trim()) {
      const had = this.outEntries.delete(projectId);
      this.outKeys.delete(projectId);
      if (had) this.o.sink?.save(ref, null);
      this.save();
      return { ok: true, entry: null };
    }
    if (!(this.o.inboundAllowed?.() ?? true) || !this.o.allowed()) return { ok: false, reason: "policy" };
    const check = checkOutgoingKey(key);
    if (!check.ok) return { ok: false, reason: "bad_key" };
    this.o.onSecret(check.key);
    const entry: TeamsOutgoingEntry = { projectId, setAt: new Date(this.now()).toISOString() };
    this.outKeys.set(projectId, check.key);
    this.outEntries.set(projectId, entry);
    this.o.sink?.save(ref, check.key);
    this.save();
    return { ok: true, entry };
  }

  /** Our own rate limit: the wait in ms before the next post may go, or 0. */
  private waitFor(projectId: string): number {
    const now = this.now();
    const times = (this.sent.get(projectId) ?? []).filter((t) => now - t < TEAMS_WINDOW_MS);
    this.sent.set(projectId, times);
    const last = times.at(-1);
    if (last !== undefined && now - last < TEAMS_MIN_INTERVAL_MS) return TEAMS_MIN_INTERVAL_MS - (now - last);
    if (times.length >= TEAMS_MAX_POSTS_PER_WINDOW) return TEAMS_WINDOW_MS - (now - times[0]!);
    return 0;
  }

  /** Posts one message to the project's channel. Never throws for a refusal or a failed request. */
  async post(projectId: string, message: TeamsMessage, signal?: AbortSignal): Promise<TeamsResult> {
    if (!this.o.allowed()) return { ok: false, reason: "policy" };
    const url = this.urls.get(projectId);
    const entry = this.entries.get(projectId);
    if (!url || !entry) return { ok: false, reason: "no_url" };
    // Checked again: the allowed hosts may have changed since the URL was saved.
    const check = checkTeamsWebhookUrl(url);
    if (!check.ok) return { ok: false, reason: check.reason };
    const body = JSON.stringify(message);
    const bytes = teamsMessageBytes(message);
    if (bytes > TEAMS_CARD_MAX_BYTES) return { ok: false, reason: "too_large" };
    const wait = this.waitFor(projectId);
    if (wait > 0) return { ok: false, reason: "rate_limited", retryAfterMs: wait };
    this.sent.get(projectId)!.push(this.now());
    const timeout = AbortSignal.timeout(this.o.timeoutMs ?? TEAMS_POST_TIMEOUT_MS);
    let res: Response;
    try {
      res = await this.fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8", accept: "application/json" },
        body,
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      const timedOut = timeout.aborted || (err instanceof Error && err.name === "TimeoutError");
      this.log(`[core] Teams post to ${entry.host} failed: ${timedOut ? "timed out" : "network error"}`);
      return { ok: false, reason: timedOut ? "timeout" : "network" };
    }
    await res.body?.cancel().catch(() => {});
    if (res.status >= 200 && res.status < 300) return { ok: true, host: entry.host, status: res.status, bytes };
    this.log(`[core] Teams post to ${entry.host} failed: HTTP ${res.status}`);
    if (res.status === 429) {
      const after = Number(res.headers.get("retry-after"));
      return { ok: false, reason: "rate_limited", status: 429, ...(Number.isFinite(after) && after > 0 ? { retryAfterMs: Math.min(after, 3600) * 1000 } : {}) };
    }
    return { ok: false, reason: "http_error", status: res.status };
  }
}
