/**
 * Publishing Harness agents over A2A 1.0 (docs/architecture.md 5.1, 9.8): the settings, the
 * caller keys, the audit trail and the tasks remote callers run. The HTTP side is
 * api/a2aRoutes.ts, on the Core's own listeners (loopback, and the LAN listener when Wi-Fi
 * access is on).
 *
 * - Off by default (a2a-publish.json). The IT policy can turn it off (`a2aPublish`).
 * - Every caller needs a key the user made: `t3a_` + 32 random bytes, shown once; SQLite keeps
 *   only its SHA-256. Revoking a key cancels its tasks at once.
 * - Each key has a rate limit (calls per minute) and a cap on tasks running at the same time.
 * - A task is a run of the agent in a chat of its own ("A2A · <key> · <agent>"), marked as a
 *   remote chat in the Runner: reads run, everything else asks the user at the PC (Ask) or is
 *   denied (Read-only, the default), whatever the stored rules say; Hub tools are never offered.
 * - Every call is audited (key, agent, method, task, outcome, tokens, address; never the text).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ulid } from "ulid";
import {
  A2A_CALLER_KEY_PREFIX,
  A2A_MAX_MESSAGE_CHARS,
  A2aMessageSchema,
  A2aPublishSettingsSchema,
  isA2aTerminal,
  publishMode,
  rateLimitWait,
  type A2aArtifact,
  type A2aAuditEntry,
  type A2aCallerKey,
  type A2aMessage,
  type A2aPublishSettings,
  type A2aStreamResponse,
  type A2aTask,
  type BusEvent,
  type MessageCreatedPayload,
  type MessageDeltaPayload,
  type PermissionRequestedPayload,
  type PermissionResolvedPayload,
  type PublishedAgent,
  type RunFailedPayload,
  type RunFinishedPayload,
} from "@t3lab/protocol";
import type { Db } from "../db/database.js";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { Runner } from "../orchestrator/runner.js";
import type { PermissionEngine } from "../tools/permissions.js";
import type { SecretMasker } from "../security/masker.js";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** How long SendMessage waits for the task to end before it returns it as working (the caller then polls GetTask). */
export const A2A_SEND_WAIT_MS = 60_000;
/** Ended tasks are kept this long for GetTask, and at most this many tasks in all. */
const TASK_KEEP_MS = 60 * 60_000;
const MAX_TASKS = 500;
const MAX_AUDIT_ROWS = 5_000;
/** The project for runs of agents published without one. */
export const A2A_PROJECT_NAME = "Remote callers (A2A)";

/** An A2A JSON-RPC error (spec 5.4) to send back as is. */
export class A2aRpcError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

interface KeyRow {
  id: string;
  name: string;
  key_sha256: string;
  prefix: string;
  agent_ids_json: string;
  per_minute: number;
  max_concurrent: number;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

const toKey = (r: KeyRow): A2aCallerKey => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  agentIds: JSON.parse(r.agent_ids_json) as string[],
  perMinute: r.per_minute,
  maxConcurrent: r.max_concurrent,
  createdAt: r.created_at,
  ...(r.last_used_at ? { lastUsedAt: r.last_used_at } : {}),
  ...(r.revoked_at ? { revokedAt: r.revoked_at } : {}),
});

/** a2a-publish.json (the switch and the agents), the keys and the audit trail (SQLite). */
export class A2aPublishStore {
  private data: A2aPublishSettings = A2aPublishSettingsSchema.parse({});
  loadError: string | undefined;

  constructor(private readonly db: Db, private readonly file: string | null, private readonly now: () => number = Date.now) {
    if (file && existsSync(file)) {
      try {
        const r = A2aPublishSettingsSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
        if (r.success) this.data = r.data;
        else this.loadError = `a2a-publish.json was not loaded (publishing stays off): ${r.error.issues[0]?.message ?? "invalid"}`;
      } catch (err) {
        this.loadError = `a2a-publish.json was not loaded (publishing stays off): ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  settings(): A2aPublishSettings {
    return structuredClone(this.data);
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    renameSync(tmp, this.file);
  }

  setEnabled(enabled: boolean): void {
    this.data.enabled = enabled;
    this.save();
  }

  saveAgent(a: PublishedAgent): void {
    const i = this.data.agents.findIndex((x) => x.id === a.id);
    if (i >= 0) this.data.agents[i] = a;
    else {
      if (this.data.agents.length >= 20) throw new Error("At most 20 agents can be published.");
      this.data.agents.push(a);
    }
    this.save();
  }

  removeAgent(id: string): boolean {
    const n = this.data.agents.length;
    this.data.agents = this.data.agents.filter((a) => a.id !== id);
    this.save();
    return this.data.agents.length !== n;
  }

  /** A published agent that is on, or undefined. Without an id: the first one (the root well-known card). */
  agent(id?: string): PublishedAgent | undefined {
    return this.data.agents.find((a) => a.enabled && (id === undefined || a.id === id));
  }

  createKey(input: { name: string; agentIds: string[]; perMinute: number; maxConcurrent: number }): { key: string; caller: A2aCallerKey } {
    const key = `${A2A_CALLER_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
    const id = `a2k_${ulid()}`;
    this.db
      .prepare("INSERT INTO a2a_key (id, name, key_sha256, prefix, agent_ids_json, per_minute, max_concurrent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, input.name.trim().slice(0, 60), sha256(key), `${key.slice(0, 10)}…`, JSON.stringify(input.agentIds), input.perMinute, input.maxConcurrent, new Date(this.now()).toISOString());
    return { key, caller: this.key(id)! };
  }

  key(id: string): A2aCallerKey | undefined {
    const r = this.db.prepare("SELECT * FROM a2a_key WHERE id = ?").get(id) as KeyRow | undefined;
    return r ? toKey(r) : undefined;
  }

  keys(): A2aCallerKey[] {
    return (this.db.prepare("SELECT * FROM a2a_key ORDER BY created_at").all() as unknown as KeyRow[]).map(toKey);
  }

  /** The key's owner when it is known and not revoked. Marks it used. */
  authenticate(key: string): A2aCallerKey | undefined {
    if (!key.startsWith(A2A_CALLER_KEY_PREFIX)) return undefined;
    const r = this.db.prepare("SELECT * FROM a2a_key WHERE key_sha256 = ? AND revoked_at IS NULL").get(sha256(key)) as KeyRow | undefined;
    if (!r) return undefined;
    this.db.prepare("UPDATE a2a_key SET last_used_at = ? WHERE id = ?").run(new Date(this.now()).toISOString(), r.id);
    return toKey(r);
  }

  revokeKey(id: string): boolean {
    const r = this.db.prepare("UPDATE a2a_key SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(new Date(this.now()).toISOString(), id);
    return Number(r.changes) > 0;
  }

  audit(e: Omit<A2aAuditEntry, "id" | "ts">): void {
    this.db
      .prepare("INSERT INTO a2a_audit (ts, key_id, key_name, agent_id, method, task_id, outcome, input_tokens, output_tokens, address, duration_ms, chars, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(new Date(this.now()).toISOString(), e.keyId ?? null, e.keyName ?? null, e.agentId ?? null, e.method.slice(0, 60), e.taskId ?? null, e.outcome.slice(0, 60), e.inputTokens ?? null, e.outputTokens ?? null, e.address.slice(0, 100), e.durationMs ?? null, e.chars ?? null, e.error?.slice(0, 500) ?? null);
    this.db.prepare("DELETE FROM a2a_audit WHERE id <= (SELECT MAX(id) FROM a2a_audit) - ?").run(MAX_AUDIT_ROWS);
  }

  auditTrail(limit = 50): A2aAuditEntry[] {
    type Row = { id: number; ts: string; key_id: string | null; key_name: string | null; agent_id: string | null; method: string; task_id: string | null; outcome: string; input_tokens: number | null; output_tokens: number | null; address: string; duration_ms: number | null; chars: number | null; error: string | null };
    const rows = this.db.prepare("SELECT * FROM a2a_audit ORDER BY id DESC LIMIT ?").all(limit) as unknown as Row[];
    return rows.map((r) => ({
      id: r.id, ts: r.ts, method: r.method, outcome: r.outcome, address: r.address,
      ...(r.key_id ? { keyId: r.key_id } : {}), ...(r.key_name ? { keyName: r.key_name } : {}), ...(r.agent_id ? { agentId: r.agent_id } : {}),
      ...(r.task_id ? { taskId: r.task_id } : {}), ...(r.input_tokens !== null ? { inputTokens: r.input_tokens } : {}), ...(r.output_tokens !== null ? { outputTokens: r.output_tokens } : {}),
      ...(r.duration_ms !== null ? { durationMs: r.duration_ms } : {}), ...(r.chars !== null ? { chars: r.chars } : {}), ...(r.error ? { error: r.error } : {}),
    }));
  }
}

/** A task a remote caller started: one run of the published agent. */
export interface HostedTask {
  id: string;
  contextId: string;
  key: A2aCallerKey;
  agent: PublishedAgent;
  conversationId: string;
  runId: string;
  state: string;
  /** The status message (a wait for approval, or why the task failed). */
  statusText?: string;
  /** Text streamed so far, and each finished assistant message. */
  streamed: string;
  messages: string[];
  inputTokens?: number;
  outputTokens?: number;
  createdAt: number;
  endedAt?: number;
  userMessage: A2aMessage;
  listeners: Set<(ev: A2aStreamResponse) => void>;
  ended: Promise<void>;
  end: () => void;
  off: () => void;
}

export interface A2aTaskHostDeps {
  publish: A2aPublishStore;
  store: Store;
  bus: EventBus;
  runner: Runner;
  permissions: PermissionEngine;
  masker?: SecretMasker;
  now?: () => number;
}

/** The text of a caller's message: text parts as is, data parts as JSON. Files are refused (we accept text/plain and application/json). */
export function callerText(m: A2aMessage): string {
  const out: string[] = [];
  for (const p of m.parts) {
    if (typeof p.text === "string") out.push(p.text);
    else if (p.data !== undefined) out.push(`\n\`\`\`json\n${JSON.stringify(p.data, null, 2)}\n\`\`\`\n`);
    else throw new A2aRpcError(-32005, "This agent accepts text/plain and application/json parts only (no files).");
  }
  const text = out.join("").trim();
  if (!text) throw new A2aRpcError(-32602, "The message has no text.");
  if (text.length > A2A_MAX_MESSAGE_CHARS) throw new A2aRpcError(-32602, `The message is longer than ${A2A_MAX_MESSAGE_CHARS} characters.`);
  return text;
}

/** Runs the tasks of remote callers and keeps them for GetTask, in memory. */
export class A2aTaskHost {
  private readonly tasks = new Map<string, HostedTask>();
  /** contextId → its chat, owned by one key and one published agent. */
  private readonly contexts = new Map<string, { conversationId: string; keyId: string; agentId: string }>();
  private readonly calls = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(private readonly d: A2aTaskHostDeps) {
    this.now = d.now ?? Date.now;
  }

  /** ms to wait when the key used up its calls per minute, else 0 (and the call is counted). */
  rateWait(key: A2aCallerKey): number {
    const now = this.now();
    const times = (this.calls.get(key.id) ?? []).filter((t) => t > now - 60_000);
    const wait = rateLimitWait(times, now, key.perMinute);
    if (!wait) times.push(now);
    this.calls.set(key.id, times);
    return wait;
  }

  /** Tasks still running, for one key or all. */
  running(keyId?: string): number {
    let n = 0;
    for (const t of this.tasks.values()) if (!isA2aTerminal(t.state) && (!keyId || t.key.id === keyId)) n++;
    return n;
  }

  private projectFor(agent: PublishedAgent): string {
    if (agent.projectId && this.d.store.getProject(agent.projectId)) return agent.projectId;
    const p = this.d.store.listProjects().find((x) => x.name === A2A_PROJECT_NAME) ?? this.d.store.createProject(A2A_PROJECT_NAME, "Chats that remote callers started over A2A. Each one shows the caller's key name.");
    return p.id;
  }

  private prune(): void {
    const now = this.now();
    for (const [id, t] of this.tasks) if (t.endedAt && now - t.endedAt > TASK_KEEP_MS) this.tasks.delete(id);
    if (this.tasks.size <= MAX_TASKS) return;
    const ended = [...this.tasks.values()].filter((t) => t.endedAt).sort((a, b) => a.endedAt! - b.endedAt!);
    for (const t of ended.slice(0, this.tasks.size - MAX_TASKS)) this.tasks.delete(t.id);
  }

  /** Starts a task for SendMessage / SendStreamingMessage (spec 3.1.1). */
  start(key: A2aCallerKey, agent: PublishedAgent, rawMessage: unknown): HostedTask {
    const parsed = A2aMessageSchema.safeParse(rawMessage);
    if (!parsed.success) throw new A2aRpcError(-32602, `params.message: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "message"}: ${i.message}`).join("; ")}`);
    const m = parsed.data;
    if (m.role !== "ROLE_USER") throw new A2aRpcError(-32602, "params.message.role must be ROLE_USER.");
    if (m.taskId) {
      const t = this.tasks.get(m.taskId);
      if (!t || t.key.id !== key.id) throw new A2aRpcError(-32001, "Task not found.");
      throw new A2aRpcError(-32602, isA2aTerminal(t.state) ? "This task has ended. Send a new message in the same context (contextId, no taskId)." : "This task is still running. Wait for it, or cancel it.");
    }
    const text = callerText(m);
    if (this.running(key.id) >= key.maxConcurrent) throw new A2aRpcError(-32603, `Too many tasks at once for this key (at most ${key.maxConcurrent}). Wait for one to end.`);
    let contextId = m.contextId;
    let conversationId: string | undefined;
    if (contextId) {
      const c = this.contexts.get(contextId);
      if (c && (c.keyId !== key.id || c.agentId !== agent.id)) throw new A2aRpcError(-32602, "This contextId belongs to another caller or agent.");
      if (c && this.d.store.getConversation(c.conversationId)) conversationId = c.conversationId;
      if (conversationId && [...this.tasks.values()].some((t) => t.conversationId === conversationId && !isA2aTerminal(t.state))) {
        throw new A2aRpcError(-32602, "A task of this context is still running. Wait for it, or cancel it.");
      }
    } else contextId = randomUUID();
    if (!conversationId) {
      conversationId = this.d.store.createConversation(`A2A · ${key.name} · ${agent.name}`, this.projectFor(agent)).id;
      this.contexts.set(contextId, { conversationId, keyId: key.id, agentId: agent.id });
    }
    const mode = publishMode(agent.mode, this.d.permissions.mode(), this.d.permissions.policy);
    this.d.runner.setRemoteChat(conversationId, { mode, caller: key.name, agent: agent.name });

    let end!: () => void;
    const ended = new Promise<void>((r) => (end = r));
    const t: HostedTask = {
      id: randomUUID(), contextId, key, agent, conversationId, runId: "", state: "TASK_STATE_SUBMITTED", streamed: "", messages: [], createdAt: this.now(),
      userMessage: { ...m, contextId }, listeners: new Set(), ended, end, off: () => {},
    };
    t.off = this.d.bus.subscribe(conversationId, (e) => {
      if (t.runId && e.runId === t.runId) this.onEvent(t, e);
    });
    try {
      const r = this.d.runner.send({ conversationId, agentId: agent.agentId, accountId: agent.accountId, model: agent.model, text });
      t.runId = r.runId;
    } catch (err) {
      t.off();
      throw new A2aRpcError(-32603, `The agent cannot run: ${err instanceof Error ? err.message : String(err)}`);
    }
    t.state = "TASK_STATE_WORKING";
    this.prune();
    this.tasks.set(t.id, t);
    return t;
  }

  private emit(t: HostedTask, ev: A2aStreamResponse): void {
    for (const l of t.listeners) {
      try {
        l(ev);
      } catch {
        // a closed stream
      }
    }
  }

  private agentMessage(t: HostedTask, text: string): A2aMessage {
    return { messageId: randomUUID(), role: "ROLE_AGENT", parts: [{ text }], contextId: t.contextId, taskId: t.id };
  }

  private status(t: HostedTask) {
    return { state: t.state, ...(t.statusText ? { message: this.agentMessage(t, t.statusText) } : {}), timestamp: new Date(this.now()).toISOString() };
  }

  private answer(t: HostedTask): string {
    return t.messages.length ? t.messages.join("\n\n") : t.streamed;
  }

  private onEvent(t: HostedTask, e: BusEvent): void {
    if (isA2aTerminal(t.state)) return;
    switch (e.type) {
      case "message.delta": {
        if (e.from.kind !== "model" && e.from.kind !== "agent") return;
        const text = (e.payload as MessageDeltaPayload).text;
        if (!text) return;
        const append = t.streamed.length > 0;
        t.streamed += text;
        this.emit(t, { artifactUpdate: { taskId: t.id, contextId: t.contextId, artifact: { artifactId: "answer", name: "Answer", parts: [{ text }] }, append, lastChunk: false } });
        return;
      }
      case "message.created": {
        const p = e.payload as MessageCreatedPayload;
        if (p.role === "assistant" && p.text.trim()) t.messages.push(p.text);
        return;
      }
      case "permission.requested": {
        const p = e.payload as PermissionRequestedPayload;
        t.statusText = `Waiting for approval at the PC: ${p.server}.${p.name}`;
        this.emit(t, { statusUpdate: { taskId: t.id, contextId: t.contextId, status: this.status(t) } });
        return;
      }
      case "permission.resolved": {
        const p = e.payload as PermissionResolvedPayload;
        t.statusText = p.decision === "deny" ? "The user at the PC did not allow a tool call." : "The user at the PC allowed a tool call.";
        this.emit(t, { statusUpdate: { taskId: t.id, contextId: t.contextId, status: this.status(t) } });
        return;
      }
      case "run.finished": {
        const p = e.payload as RunFinishedPayload;
        this.finish(t, "TASK_STATE_COMPLETED", undefined, p.inputTokens, p.outputTokens);
        return;
      }
      case "run.failed":
        this.finish(t, "TASK_STATE_FAILED", (e.payload as RunFailedPayload).message);
        return;
      case "run.cancelled":
        this.finish(t, "TASK_STATE_CANCELED", "The task was cancelled.");
        return;
    }
  }

  private finish(t: HostedTask, state: string, why?: string, inputTokens?: number, outputTokens?: number): void {
    if (isA2aTerminal(t.state)) return;
    t.state = state;
    t.statusText = why ? this.d.masker?.mask(why) ?? why : undefined;
    if (inputTokens !== undefined) t.inputTokens = inputTokens;
    if (outputTokens !== undefined) t.outputTokens = outputTokens;
    t.endedAt = this.now();
    const text = this.answer(t);
    // The final answer replaces what was streamed (several assistant messages are joined).
    if (text) this.emit(t, { artifactUpdate: { taskId: t.id, contextId: t.contextId, artifact: { artifactId: "answer", name: "Answer", parts: [{ text }] }, append: false, lastChunk: true } });
    this.emit(t, { statusUpdate: { taskId: t.id, contextId: t.contextId, status: this.status(t) } });
    t.off();
    this.d.runner.afterRun(t.runId, () => {
      if (![...this.tasks.values()].some((x) => x.conversationId === t.conversationId && !isA2aTerminal(x.state))) this.d.runner.setRemoteChat(t.conversationId, undefined);
    });
    t.end();
  }

  /** The task as A2A shows it (spec 4.1.1). */
  toTask(t: HostedTask, historyLength?: number): A2aTask {
    const text = this.answer(t);
    const artifacts: A2aArtifact[] = text ? [{ artifactId: "answer", name: "Answer", parts: [{ text }] }] : [];
    const history = historyLength && historyLength > 0 ? [t.userMessage, ...(text && isA2aTerminal(t.state) ? [this.agentMessage(t, text)] : [])].slice(-historyLength) : undefined;
    return { id: t.id, contextId: t.contextId, status: this.status(t), ...(artifacts.length ? { artifacts } : {}), ...(history ? { history } : {}) };
  }

  /** A task of this key (another key's task reads as not found). */
  get(key: A2aCallerKey, id: string): HostedTask {
    const t = this.tasks.get(id);
    if (!t || t.key.id !== key.id) throw new A2aRpcError(-32001, "Task not found.");
    return t;
  }

  /** CancelTask (spec 3.1.5): stops the run; an ended task cannot be cancelled. */
  cancel(key: A2aCallerKey, id: string): HostedTask {
    const t = this.get(key, id);
    if (isA2aTerminal(t.state)) throw new A2aRpcError(-32002, `The task has already ended (${t.state}).`);
    this.stop(t);
    return t;
  }

  private stop(t: HostedTask): void {
    this.d.runner.cancel(t.runId);
    this.finish(t, "TASK_STATE_CANCELED", "The task was cancelled.");
  }

  /** Stops every running task (of one key, or one published agent, or all): revoke, unpublish, switch off. */
  stopWhere(match: (t: { keyId: string; agentId: string }) => boolean): number {
    let n = 0;
    for (const t of this.tasks.values()) {
      if (!isA2aTerminal(t.state) && match({ keyId: t.key.id, agentId: t.agent.id })) {
        this.stop(t);
        n++;
      }
    }
    return n;
  }

  subscribe(t: HostedTask, fn: (ev: A2aStreamResponse) => void): () => void {
    t.listeners.add(fn);
    return () => t.listeners.delete(fn);
  }

  /** Waits until the task ends or `ms` pass. */
  async wait(t: HostedTask, ms: number, signal?: AbortSignal): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      t.ended,
      new Promise<void>((r) => {
        timer = setTimeout(r, ms);
        signal?.addEventListener("abort", () => r(), { once: true });
      }),
    ]);
    clearTimeout(timer);
  }
}
