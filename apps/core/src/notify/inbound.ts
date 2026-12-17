/**
 * Questions from a Microsoft Teams channel (roadmap/p-teams.md phase B, card TM05): the handler of
 * `POST /teams/outgoing` on the web connector's listener (web/listener.ts), behind the user's tunnel.
 *
 * In this order, and nothing is parsed before step 2:
 * 1. The IT policy (teamsInbound, teamsPosts) and at least one saved key; otherwise 403/404.
 * 2. The HMAC: `Authorization: HMAC <base64>` must equal HMAC-SHA256(Base64-decoded key, raw body)
 *    for one project's key, compared in constant time. The matching key names the project.
 *    A wrong or missing HMAC is 401 and counts as a wrong token for the address (the listener).
 * 3. The body is a message activity (teamsInbound.ts); its `id` must not have been seen in the last
 *    TEAMS_REPLAY_WINDOW_MS and its `timestamp`, when present, must be inside that window (the
 *    seen-ids list is in memory, so the timestamp is what stops a replay after a restart).
 * 4. Our own limit per project (TEAMS_INBOUND_PER_MINUTE, TEAMS_INBOUND_AT_ONCE).
 * 5. The answer to Teams' POST goes at once (well inside the 5 s Teams waits): "working on it", or
 *    why not. The turn runs after it, read-only, and its answer is posted as a card through the
 *    project's Workflows URL. Nothing here can start a write: the turn is offered read tools only,
 *    and its chat is marked as a read-only remote caller's (orchestrator/runner.ts).
 *
 * Nothing here logs a key, a header or a body; log lines go through the masker.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  TEAMS_INBOUND_AT_ONCE,
  TEAMS_INBOUND_PER_MINUTE,
  TEAMS_CLOCK_SKEW_MS,
  TEAMS_REPLAY_WINDOW_MS,
  TeamsActivitySchema,
  teamsAck,
  teamsAnswerCard,
  teamsQuestion,
  type TeamsCardLanguage,
  type TeamsMessage,
  type TeamsResult,
} from "@t3lab/protocol";

/** What one read-only turn gave. */
export interface TeamsTurnResult {
  text: string;
  /** The model that answered, as people read it. */
  model?: string;
  /** The tools the turn called, by name. */
  tools?: string[];
  /** Set when the turn failed: the text says why. */
  failed?: boolean;
}

export interface TeamsInboundDeps {
  /** The saved outgoing-webhook keys by project (TeamsNotifier.outgoingKeys). */
  keys: () => ReadonlyMap<string, string>;
  /** The IT policy's teamsInbound (which includes teamsPosts). */
  allowed: () => boolean;
  /** The project has a Workflows URL to post the answer to. */
  hasUrl: (projectId: string) => boolean;
  /** Posts the answer card (TeamsNotifier.post). */
  post: (projectId: string, card: TeamsMessage) => Promise<TeamsResult>;
  /** Runs one read-only turn in the project's Teams chat. May throw (the text of the error is posted). */
  turn: (projectId: string, question: string, askedBy: string | undefined) => Promise<TeamsTurnResult>;
  projectName?: (projectId: string) => string | undefined;
  lang: () => TeamsCardLanguage;
  log?: (line: string) => void;
  now?: () => number;
}

/** What the listener sends back. */
export interface TeamsInboundAnswer {
  status: number;
  body: unknown;
  /** The HMAC did not match: the listener counts a wrong token for the address. */
  badAuth?: boolean;
  /** The turn started after this answer (tests wait for it). */
  pending?: Promise<void>;
}

/** HMAC-SHA256 of the raw body with the Base64-decoded key, Base64-encoded (Teams' outgoing webhook). */
export function teamsHmac(key: string, body: Buffer | string): string {
  return createHmac("sha256", Buffer.from(key, "base64")).update(body).digest("base64");
}

/** The project whose key signed the body, or undefined. Every key is tried in constant time. */
export function verifyTeamsHmac(keys: ReadonlyMap<string, string>, authorization: string | undefined, body: Buffer): string | undefined {
  const m = /^HMAC\s+([A-Za-z0-9+/]+={0,2})\s*$/i.exec(authorization ?? "");
  if (!m) return undefined;
  const sent = Buffer.from(m[1]!, "base64");
  let found: string | undefined;
  for (const [projectId, key] of keys) {
    const want = Buffer.from(teamsHmac(key, body), "base64");
    if (want.length === sent.length && timingSafeEqual(want, sent) && !found) found = projectId;
  }
  return found;
}

const MINUTE = 60_000;
const error = (status: number, message: string) => ({ status, body: { error: message } });

export class TeamsInbound {
  /** Message ids seen, with when; dropped after the replay window. */
  private readonly seen = new Map<string, number>();
  /** Question times per project in the last minute. */
  private readonly asked = new Map<string, number[]>();
  /** Turns running per project. */
  private readonly running = new Map<string, number>();

  constructor(private readonly d: TeamsInboundDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private log(line: string): void {
    (this.d.log ?? ((l) => console.error(l)))(line);
  }

  /** Off by policy, or no project takes questions: the listener answers 404 as for any unknown path. */
  get enabled(): boolean {
    return this.d.allowed() && this.d.keys().size > 0;
  }

  /** One POST. `raw` is the body exactly as it came. Never throws. */
  handle(raw: Buffer, authorization: string | undefined): TeamsInboundAnswer {
    if (!this.d.allowed()) return error(403, "Questions from Teams are turned off by the organization's policy.");
    const keys = this.d.keys();
    if (!keys.size) return error(404, "Not found.");
    const projectId = verifyTeamsHmac(keys, authorization, raw);
    if (!projectId) return { ...error(401, "The HMAC does not match a saved key."), badAuth: true };

    let activity;
    try {
      const parsed = TeamsActivitySchema.safeParse(JSON.parse(raw.toString("utf8")));
      if (!parsed.success) return error(400, "Not a Teams message activity.");
      activity = parsed.data;
    } catch {
      return error(400, "The body is not JSON.");
    }
    if (activity.type !== "message") return error(400, "Only message activities are answered.");

    const now = this.now();
    this.sweep(now);
    const replayKey = `${projectId}|${activity.id}`;
    if (this.seen.has(replayKey)) return error(409, "This message was already answered.");
    if (activity.timestamp !== undefined) {
      const at = Date.parse(activity.timestamp);
      if (!Number.isFinite(at) || at < now - TEAMS_REPLAY_WINDOW_MS || at > now + TEAMS_CLOCK_SKEW_MS) return error(409, "The message is too old or from the future.");
    }
    this.seen.set(replayKey, now);

    const lang = this.d.lang();
    const question = teamsQuestion(activity.text);
    if (!question) return { status: 200, body: teamsAck("empty", lang) };
    if (!this.d.hasUrl(projectId)) return { status: 200, body: teamsAck("no_url", lang) };
    const times = (this.asked.get(projectId) ?? []).filter((t) => t > now - MINUTE);
    if (times.length >= TEAMS_INBOUND_PER_MINUTE) {
      this.asked.set(projectId, times);
      return { status: 200, body: teamsAck("rate_limited", lang) };
    }
    if ((this.running.get(projectId) ?? 0) >= TEAMS_INBOUND_AT_ONCE) return { status: 200, body: teamsAck("busy", lang) };
    times.push(now);
    this.asked.set(projectId, times);

    const askedBy = activity.from?.name?.trim() || undefined;
    this.running.set(projectId, (this.running.get(projectId) ?? 0) + 1);
    // After the answer to Teams has gone: the listener sends it as soon as this returns.
    const pending = new Promise<void>((resolve) => setImmediate(resolve)).then(() => this.answer(projectId, question, askedBy, lang));
    return { status: 200, body: teamsAck("working", lang), pending };
  }

  private async answer(projectId: string, question: string, askedBy: string | undefined, lang: TeamsCardLanguage): Promise<void> {
    let result: TeamsTurnResult;
    try {
      result = await this.d.turn(projectId, question, askedBy);
    } catch (err) {
      result = { text: err instanceof Error ? err.message : String(err), failed: true };
    } finally {
      const n = (this.running.get(projectId) ?? 1) - 1;
      if (n > 0) this.running.set(projectId, n);
      else this.running.delete(projectId);
    }
    const projectName = this.d.projectName?.(projectId);
    const card = teamsAnswerCard({
      question, answer: result.text, lang,
      ...(askedBy ? { askedBy } : {}), ...(result.failed ? { failed: true } : {}), ...(result.model ? { model: result.model } : {}),
      ...(result.tools ? { tools: result.tools } : {}), ...(projectName ? { projectName } : {}),
    });
    try {
      const r = await this.d.post(projectId, card);
      if (!r.ok) this.log(`[core] Teams answer not posted: ${r.reason}`);
    } catch (err) {
      this.log(`[core] Teams answer not posted: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private sweep(now: number): void {
    for (const [k, at] of this.seen) {
      if (at > now - TEAMS_REPLAY_WINDOW_MS) break;
      this.seen.delete(k);
    }
    // A flood of valid, signed messages cannot fill memory: the oldest go first.
    while (this.seen.size > 10_000) this.seen.delete(this.seen.keys().next().value!);
  }
}
