/**
 * Remote agents over A2A (docs/architecture.md 5.1, 5.2 "Remote agent").
 *
 * A strict client for the A2A 1.0 JSON-RPC binding (a2a-protocol.org/latest/specification,
 * read on 2026-11-30), written by hand over fetch: SendMessage, SendStreamingMessage (SSE),
 * GetTask and CancelTask, with the `A2A-Version: 1.0` header on every request.
 *
 * - The card is fetched only when the user presses Test or Add. The chosen endpoint is saved,
 *   so starting the Core calls nothing, and a run talks only to that saved endpoint.
 * - Off until the user turns it on and accepts a notice that names the host.
 * - The key (bearer or API key header) never goes to a2a-agents.json: it is typed for this
 *   run of the Core, or it comes from the OS keychain through the Shell (`T3_A2A_KEY_<ID>`).
 *   The masker learns it, so it never lands in an event.
 * - One A2A context per chat: its contextId (and the task id while the task waits for input)
 *   is kept in a2a-agents.json, so a follow-up continues the same conversation over there.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ulid } from "ulid";
import {
  A2A_ERRORS,
  A2A_KEY_PREFIX,
  A2A_PROTOCOL_VERSION,
  A2aAgentConfigSchema,
  A2aSendMessageResponseSchema,
  A2aStreamResponseSchema,
  A2aTaskSchema,
  a2aKeyRef,
  a2aNotice,
  a2aSlug,
  acceptsMode,
  agentCardUrl,
  attachmentModelText,
  classifyHost,
  isA2aInterrupted,
  isA2aTerminal,
  isReservedA2aHeader,
  parseAgentCard,
  partsText,
  pickInterface,
  summarizeCard,
  type A2aAgentConfig,
  type A2aAuth,
  type A2aCardTest,
  type A2aMessage,
  type A2aPart,
  type A2aStreamResponse,
  type A2aTask,
  type Actor,
  type AgentCheck,
  type AgentDescriptor,
  type MessageCreatedPayload,
  type RunFailedPayload,
  LEAN_PROMPT_FOR_AGENTS,
} from "@t3lab/protocol";
import { fmtDuration } from "../orchestrator/guards.js";
import { parseSse } from "../providers/sse.js";
import type { SecretSource } from "../providers/registry.js";
import { GROUNDED_PROMPT_FOR_AGENTS } from "./grounded.js";
import type { AgentStateStore } from "./state.js";
import type { AgentPrompt, AgentRuntime, AgentSession, AgentStartOptions, TurnContext, TurnOutcome } from "./runtime.js";

const MAX_CARD_BYTES = 1_000_000;
const MAX_RESPONSE_BYTES = 20_000_000;
const CARD_TIMEOUT_MS = 15_000;
const CANCEL_TIMEOUT_MS = 5_000;
const POLL_MS = 1_500;
/** Chat context sent with the first message of a new A2A context. */
const CONTEXT_MESSAGES = 10;
const CONTEXT_CHARS = 8_000;
const MAX_AGENTS = 50;
const MAX_CONTEXTS = 500;

type FetchImpl = typeof fetch;

/** A failure with the run.failed code it maps to. */
export class A2aError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly retryable = false,
    /** The JSON-RPC error code, when the agent answered with one. */
    readonly rpcCode?: number,
  ) {
    super(message);
  }

  get failed(): RunFailedPayload {
    return { code: this.code, message: this.message, retryable: this.retryable };
  }
}

/** A2A keys read at start, which can be dropped when the user clears or replaces one. */
export interface A2aSecretSource extends SecretSource {
  /** Drops the key read at start, so it is not used again in this run of the Core. */
  forget(name: string): void;
}

/** Keeps A2A keys from the Shell out of the environment children inherit (agents, MCP servers). */
export function takeA2aSecrets(env: NodeJS.ProcessEnv = process.env): A2aSecretSource {
  const values = new Map<string, string>();
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(A2A_KEY_PREFIX)) continue;
    if (value) values.set(name, value);
    delete env[name];
  }
  return { get: (name) => values.get(name), forget: (name) => void values.delete(name) };
}

/**
 * A source whose keys can be forgotten, whatever it is built on (the masker's wrapper, or a
 * test's plain source): a forgotten name reads as unset, and the source below forgets it too.
 */
export function forgettable(source: SecretSource & { forget?: (name: string) => void }): A2aSecretSource {
  const gone = new Set<string>();
  return {
    get: (name) => (gone.has(name) ? undefined : source.get(name)),
    forget: (name) => {
      gone.add(name);
      source.forget?.(name);
    },
  };
}

/** Reads a response body with a size limit. */
async function readLimited(res: Response, limit: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new A2aError(`The answer is larger than ${Math.round(limit / 1_000_000)} MB`, "agent_error");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function netError(what: string, err: unknown): A2aError {
  const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
  const why = cause?.code ?? cause?.message ?? (err instanceof Error ? err.message : String(err));
  return new A2aError(`Could not reach ${what} (${why})`, "agent_stopped", true);
}

function httpError(name: string, status: number, body: string): A2aError {
  const tail = body.trim().slice(0, 200);
  const detail = tail ? `: ${tail}` : "";
  if (status === 401 || status === 403) return new A2aError(`${name} refused the request (HTTP ${status}). Check its key in Connections → AI services → Agents${detail}`, "auth_required");
  if (status === 429) return new A2aError(`${name}: too many requests or a usage limit (HTTP 429)${detail}`, "usage_limit", true);
  return new A2aError(`${name} answered HTTP ${status}${detail}`, "agent_error", status >= 500);
}

/** A JSON-RPC error object from the agent, as a failure in plain words. */
function rpcError(name: string, e: unknown): A2aError {
  const o = (e && typeof e === "object" ? e : {}) as { code?: unknown; message?: unknown };
  const code = typeof o.code === "number" ? o.code : undefined;
  const msg = typeof o.message === "string" ? o.message.slice(0, 500) : "error";
  const kind = code !== undefined ? A2A_ERRORS[code] : undefined;
  const text = `${name}: ${msg}${kind ? ` (${kind})` : code !== undefined ? ` (code ${code})` : ""}`;
  if (code === -32009) return new A2aError(`${text}. T3Lab Harness speaks A2A ${A2A_PROTOCOL_VERSION}.`, "agent_error", false, code);
  if (/rate limit|quota|usage limit|too many requests/i.test(msg)) return new A2aError(text, "usage_limit", true, code);
  if (/unauthori[sz]ed|unauthenticated|forbidden|invalid (api )?key|invalid token/i.test(msg)) return new A2aError(text, "auth_required", false, code);
  return new A2aError(text, "agent_error", code === -32603, code);
}

/**
 * The JSON-RPC client for one endpoint (spec 9). Every request carries `A2A-Version`, the
 * key header (when set) and the tenant of the chosen interface (8.3.2).
 */
export class A2aClient {
  private seq = 0;

  constructor(
    private readonly o: { url: string; name: string; tenant?: string; headers: () => Record<string, string>; fetch?: FetchImpl },
  ) {}

  private get fetch(): FetchImpl {
    return this.o.fetch ?? fetch;
  }

  private withTenant<T extends object>(params: T): T {
    return this.o.tenant ? { ...params, tenant: this.o.tenant } : params;
  }

  private async post(method: string, params: object, signal: AbortSignal, accept: string): Promise<Response> {
    const body = JSON.stringify({ jsonrpc: "2.0", id: ++this.seq, method, params: this.withTenant(params) });
    let res: Response;
    try {
      res = await this.fetch(this.o.url, {
        method: "POST",
        // The protocol headers go last, so the key header can never replace them.
        headers: { ...this.o.headers(), "Content-Type": "application/json", Accept: accept, "A2A-Version": A2A_PROTOCOL_VERSION },
        body,
        signal,
        // A redirect could carry the key to another host.
        redirect: "error",
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw netError(this.o.name, err);
    }
    if (!res.ok) throw httpError(this.o.name, res.status, await readLimited(res, 4000).catch(() => ""));
    return res;
  }

  /** One JSON-RPC call; returns `result`, or throws the agent's error. */
  async call(method: string, params: object, signal: AbortSignal): Promise<unknown> {
    const res = await this.post(method, params, signal, "application/json");
    const text = await readLimited(res, MAX_RESPONSE_BYTES);
    return this.result(text);
  }

  private result(text: string): unknown {
    let msg: { result?: unknown; error?: unknown };
    try {
      msg = JSON.parse(text) as typeof msg;
    } catch {
      throw new A2aError(`${this.o.name} did not answer with JSON: ${text.slice(0, 200)}`, "agent_error");
    }
    if (!msg || typeof msg !== "object") throw new A2aError(`${this.o.name} sent an answer that is not a JSON-RPC response`, "agent_error");
    if (msg.error !== undefined) throw rpcError(this.o.name, msg.error);
    if (!("result" in msg)) throw new A2aError(`${this.o.name} sent a JSON-RPC response without a result`, "agent_error");
    return msg.result;
  }

  async sendMessage(params: object, signal: AbortSignal): Promise<{ task?: A2aTask; message?: A2aMessage }> {
    const r = A2aSendMessageResponseSchema.safeParse(await this.call("SendMessage", params, signal));
    if (!r.success) throw invalid(this.o.name, r.error.issues);
    return r.data;
  }

  /** SendStreamingMessage: each SSE event holds one JSON-RPC response whose result is a StreamResponse (9.4.2). */
  async *stream(params: object, signal: AbortSignal): AsyncGenerator<A2aStreamResponse> {
    const res = await this.post("SendStreamingMessage", params, signal, "text/event-stream");
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("text/event-stream")) {
      // An agent may answer an error as plain JSON instead of opening a stream.
      this.result(await readLimited(res, MAX_RESPONSE_BYTES));
      throw new A2aError(`${this.o.name} did not open an event stream (Content-Type ${type || "missing"})`, "agent_error");
    }
    if (!res.body) return;
    let size = 0;
    for await (const data of parseSse(res.body, signal)) {
      size += Buffer.byteLength(data, "utf8");
      if (size > MAX_RESPONSE_BYTES) throw new A2aError(`The stream is larger than ${MAX_RESPONSE_BYTES / 1_000_000} MB`, "agent_error");
      const r = A2aStreamResponseSchema.safeParse(this.result(data));
      if (!r.success) throw invalid(this.o.name, r.error.issues);
      yield r.data;
    }
  }

  async getTask(id: string, signal: AbortSignal): Promise<A2aTask> {
    const r = A2aTaskSchema.safeParse(await this.call("GetTask", { id }, signal));
    if (!r.success) throw invalid(this.o.name, r.error.issues);
    return r.data;
  }

  async cancelTask(id: string, signal: AbortSignal): Promise<void> {
    await this.call("CancelTask", { id }, signal);
  }
}

const invalid = (name: string, issues: { path: (string | number)[]; message: string }[]) =>
  new A2aError(`${name} sent an answer that does not follow A2A ${A2A_PROTOCOL_VERSION} (InvalidAgentResponseError): ${issues.slice(0, 3).map((i) => `${i.path.join(".") || "result"}: ${i.message}`).join("; ")}`, "agent_error");

/** Fetches and checks an Agent Card (spec 8.2). Never sends a key. Used by Test and Add only. */
export async function fetchAgentCard(input: string, opts: { fetch?: FetchImpl; signal?: AbortSignal } = {}): Promise<A2aCardTest> {
  const at = agentCardUrl(input);
  if (!at.ok) return { ok: false, error: at.error, warnings: [] };
  const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(CARD_TIMEOUT_MS)]) : AbortSignal.timeout(CARD_TIMEOUT_MS);
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(at.url, { headers: { Accept: "application/json", "A2A-Version": A2A_PROTOCOL_VERSION }, signal });
  } catch (err) {
    const timedOut = signal.aborted;
    return { ok: false, cardUrl: at.url, error: timedOut ? `${at.url} did not answer within ${CARD_TIMEOUT_MS / 1000} s` : netError(at.url, err).message, warnings: [] };
  }
  let text: string;
  try {
    text = await readLimited(res, MAX_CARD_BYTES);
  } catch (err) {
    return { ok: false, cardUrl: at.url, error: err instanceof Error ? err.message : String(err), warnings: [] };
  }
  if (!res.ok) return { ok: false, cardUrl: at.url, error: `${at.url} answered HTTP ${res.status}${res.status === 404 ? ": no agent card there. Paste the card's own URL (ending in .json) if it is somewhere else" : ""}`, warnings: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, cardUrl: at.url, error: `${at.url} is not JSON`, warnings: [] };
  }
  const parsed = parseAgentCard(raw);
  if (!parsed.ok) return { ok: false, cardUrl: at.url, error: parsed.error, warnings: [] };
  const card = summarizeCard(parsed.card);
  const pick = pickInterface(parsed.card);
  if (!pick.ok) return { ok: false, cardUrl: at.url, card, error: pick.error, warnings: [] };
  const ep = new URL(pick.value.url);
  const where = classifyHost(ep.hostname);
  const warnings: string[] = [];
  if (ep.protocol === "http:" && where === "cloud") warnings.push("The agent's address uses http:// on the internet: the text and any key would travel unencrypted. Ask its owner for an https:// address.");
  if (bareHost(ep.hostname) !== bareHost(at.host)) warnings.push(`The card is at ${at.host} but the agent answers at ${ep.host}. Messages go to ${ep.host}.`);
  if (card.authRequired && !card.authSchemes.some((s) => s.usable)) warnings.push("The agent asks for a sign-in T3Lab Harness cannot do (only a bearer token or an API key in a header).");
  if (card.requiredExtensions.length) warnings.push(`The agent requires A2A extensions T3Lab Harness does not know (${card.requiredExtensions.join(", ")}); it may refuse every message.`);
  return {
    ok: true,
    cardUrl: at.url,
    card,
    endpoint: { url: pick.value.url, protocolVersion: pick.value.protocolVersion, ...(pick.value.tenant ? { tenant: pick.value.tenant } : {}) },
    where,
    host: ep.host,
    warnings,
  };
}

/** A host name without IPv6 brackets or a trailing dot, in lower case, for comparing. */
const bareHost = (h: string) => h.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

interface Saved {
  agents: A2aAgentConfig[];
  /** `<agentId>|<conversationId>` → the A2A context of that chat. */
  contexts: Record<string, { contextId: string; taskId?: string; at: string }>;
}

/** Remote agents added in the app and their per-chat contexts: a2a-agents.json (never a key). */
export class A2aAgentStore {
  private data: Saved = { agents: [], contexts: {} };
  loadError: string | undefined;
  /** Set when a file that could not be read could not be copied either: it is never overwritten. */
  private readOnly = false;

  constructor(private readonly file?: string | null) {
    if (!file || !existsSync(file)) return;
    try {
      const body = JSON.parse(readFileSync(file, "utf8")) as { agents?: unknown[]; contexts?: unknown };
      if (!body || typeof body !== "object" || (body.agents !== undefined && !Array.isArray(body.agents))) throw new Error("not a list of agents");
      let dropped = 0;
      for (const raw of body.agents ?? []) {
        const ok = A2aAgentConfigSchema.safeParse(raw);
        if (ok.success) this.data.agents.push(ok.data);
        else dropped++;
      }
      // The next write would lose the entries we could not read: keep a copy of the file first.
      if (dropped) this.loadError = `${dropped} remote agent(s) in a2a-agents.json could not be read${this.backup()}`;
      if (body.contexts && typeof body.contexts === "object") {
        for (const [k, v] of Object.entries(body.contexts as Record<string, { contextId?: unknown; taskId?: unknown; at?: unknown }>)) {
          if (v && typeof v.contextId === "string") this.data.contexts[k] = { contextId: v.contextId, ...(typeof v.taskId === "string" ? { taskId: v.taskId } : {}), at: String(v.at ?? "") };
        }
      }
    } catch (err) {
      this.data = { agents: [], contexts: {} };
      this.loadError = `a2a-agents.json could not be read: ${err instanceof Error ? err.message : String(err)}${this.backup()}`;
    }
  }

  /** Copies the file it could not read in full to a2a-agents.json.broken-<time>, before anything overwrites it. */
  private backup(): string {
    if (!this.file) return "";
    const to = `${this.file}.broken-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    try {
      copyFileSync(this.file, to);
      return `. A copy is kept in ${to}`;
    } catch (err) {
      // Without a copy, never overwrite the file.
      this.readOnly = true;
      return `. It is left as it is and no change is saved (no copy could be made: ${err instanceof Error ? err.message : String(err)})`;
    }
  }

  all(): A2aAgentConfig[] {
    return [...this.data.agents];
  }

  get(id: string): A2aAgentConfig | undefined {
    return this.data.agents.find((a) => a.id === id);
  }

  add(cfg: A2aAgentConfig): void {
    if (this.data.agents.length >= MAX_AGENTS) throw new Error(`At most ${MAX_AGENTS} remote agents can be added`);
    this.data.agents.push(cfg);
    this.write();
  }

  remove(id: string): boolean {
    const n = this.data.agents.length;
    this.data.agents = this.data.agents.filter((a) => a.id !== id);
    if (this.data.agents.length === n) return false;
    for (const k of Object.keys(this.data.contexts)) if (k.startsWith(`${id}|`)) delete this.data.contexts[k];
    this.write();
    return true;
  }

  context(agentId: string, conversationId: string): { contextId: string; taskId?: string } | undefined {
    return this.data.contexts[`${agentId}|${conversationId}`];
  }

  setContext(agentId: string, conversationId: string, value: { contextId: string; taskId?: string } | undefined): void {
    const key = `${agentId}|${conversationId}`;
    if (value) this.data.contexts[key] = { ...value, at: new Date().toISOString() };
    else delete this.data.contexts[key];
    // Keep the newest contexts only.
    const keys = Object.keys(this.data.contexts);
    if (keys.length > MAX_CONTEXTS) {
      for (const k of keys.sort((a, b) => this.data.contexts[a]!.at.localeCompare(this.data.contexts[b]!.at)).slice(0, keys.length - MAX_CONTEXTS)) delete this.data.contexts[k];
    }
    this.write();
  }

  private write(): void {
    if (!this.file || this.readOnly) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, ...this.data }, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}

export interface A2aAgentOptions {
  store: A2aAgentStore;
  state?: AgentStateStore;
  /** Keys from the OS keychain (through the Shell) or the environment; forgotten when the user clears or replaces one. */
  secrets?: SecretSource & { forget?: (name: string) => void };
  /** Keys typed in the UI for this run of the Core. */
  sessionKeys: Map<string, string>;
  fetch?: FetchImpl;
}

/** A remote A2A agent: one entry of a2a-agents.json. */
export class A2aAgent implements AgentRuntime {
  constructor(
    readonly cfg: A2aAgentConfig,
    private readonly o: A2aAgentOptions,
  ) {}

  private get enabled(): boolean {
    return this.o.state ? this.o.state.enabled(this.cfg.id, this.cfg.enabled) : this.cfg.enabled;
  }

  private get noticeAccepted(): boolean {
    return !this.o.state || this.o.state.noticeAccepted(this.cfg.id);
  }

  get keyRef(): string {
    return a2aKeyRef(this.cfg.id);
  }

  /** The key and where it came from; none when the agent needs none. */
  key(): { value: string; from: "session" | "keychain" | "env" } | undefined {
    const s = this.o.sessionKeys.get(this.cfg.id);
    if (s) return { value: s, from: "session" };
    const v = this.o.secrets?.get(this.keyRef);
    if (v) return { value: v, from: process.env.T3_SHELL_SECRETS === "1" ? "keychain" : "env" };
    return undefined;
  }

  /**
   * Sets the key typed in the UI for this run of the Core, or clears it (empty). Either way the
   * key read at start (keychain or environment) is dropped: a cleared key stays cleared, and a
   * replaced one is not used again after the new one is cleared.
   */
  setKey(value: string | undefined): void {
    this.o.secrets?.forget?.(this.keyRef);
    if (value) this.o.sessionKeys.set(this.cfg.id, value);
    else this.o.sessionKeys.delete(this.cfg.id);
  }

  headers(): Record<string, string> {
    const auth = this.cfg.auth;
    if (auth.kind === "none") return {};
    const k = this.key();
    if (!k) return {};
    // A saved header name can never be a protocol header (A2aAuthSchema); the client also sends those last.
    if (auth.kind === "apiKey" && isReservedA2aHeader(auth.header)) return {};
    return auth.kind === "bearer" ? { Authorization: `Bearer ${k.value}` } : { [auth.header]: k.value };
  }

  get descriptor(): AgentDescriptor {
    const ep = new URL(this.cfg.endpoint.url);
    const where = classifyHost(ep.hostname);
    const enabled = this.enabled;
    const key = this.cfg.auth.kind === "none" ? undefined : this.key();
    const needsKey = this.cfg.auth.kind !== "none" && !key;
    const detail = !enabled ? "turned off" : !this.noticeAccepted ? "waiting for you to read its notice" : needsKey ? "its key is not set" : undefined;
    return {
      id: this.cfg.id,
      name: this.cfg.name,
      kind: "remote",
      ...(this.cfg.card.provider ? { vendor: this.cfg.card.provider } : {}),
      description: this.cfg.card.description || `Remote A2A agent at ${ep.host}`,
      caps: { choosesModel: false, tools: false, images: acceptsMode(this.cfg.card.inputModes, "image/png"), reasoning: false },
      status: enabled && this.noticeAccepted && !needsKey ? "ready" : "unavailable",
      ...(detail ? { detail } : {}),
      source: "config",
      enabled,
      notice: a2aNotice(this.cfg),
      noticeAccepted: this.noticeAccepted,
      remote: {
        url: this.cfg.endpoint.url,
        host: ep.host,
        where,
        cardUrl: this.cfg.cardUrl,
        streaming: this.cfg.card.streaming,
        skills: this.cfg.card.skills.map((s) => ({ id: s.id, name: s.name, description: s.description })),
        auth: this.cfg.auth.kind,
        keySet: !!key,
        ...(key ? { keyFrom: key.from } : {}),
        keyRef: this.keyRef,
      },
    };
  }

  setEnabled(enabled: boolean, acceptNotice = false): AgentDescriptor {
    if (!this.o.state) throw new Error("This agent cannot be switched here");
    if (enabled && !this.noticeAccepted && !acceptNotice) throw new Error(`Read and accept ${this.cfg.name}'s notice to turn it on`);
    this.o.state.set(this.cfg.id, enabled, enabled && acceptNotice);
    return this.descriptor;
  }

  /** Passive: says what is saved. The card is fetched only with Test (agents.testA2a). */
  async check(): Promise<AgentCheck> {
    return { version: `A2A ${this.cfg.endpoint.protocolVersion}, card ${this.cfg.card.version}` };
  }

  client(): A2aClient {
    return new A2aClient({ url: this.cfg.endpoint.url, name: this.cfg.name, ...(this.cfg.endpoint.tenant ? { tenant: this.cfg.endpoint.tenant } : {}), headers: () => this.headers(), ...(this.o.fetch ? { fetch: this.o.fetch } : {}) });
  }

  async start(opts: AgentStartOptions): Promise<AgentSession> {
    if (!this.enabled || !this.noticeAccepted) throw new Error(`${this.cfg.name} is turned off`);
    return new A2aSession(this, this.o.store, opts.conversationId);
  }
}

/** What a turn collected from the agent. */
class Collect {
  taskId: string | undefined;
  contextId: string | undefined;
  state: string | undefined;
  /** The status message of the last status (the question, the reason, or progress). */
  statusText = "";
  /** Artifact texts by id, in the order they arrived. */
  readonly artifacts = new Map<string, string>();
  direct: string | undefined;
  history: A2aMessage[] = [];

  task(t: A2aTask): void {
    this.taskId = t.id;
    if (t.contextId) this.contextId = t.contextId;
    this.status(t.status.state, t.status.message);
    for (const a of t.artifacts ?? []) this.artifacts.set(a.artifactId, partsText(a.parts));
    if (t.history) this.history = t.history;
  }

  status(state: string, message?: A2aMessage): void {
    this.state = state;
    this.statusText = message ? partsText(message.parts) : "";
  }

  /** The artifact texts, as the answer joins them. */
  artifactText(): string {
    return [...this.artifacts.values()].filter(Boolean).join("\n\n");
  }

  /**
   * The text the chat shows while the task runs: the artifacts so far, and the whole answer once
   * the task ends or waits for the user. Always the start of (or equal to) answer() at the end.
   */
  shown(): string {
    if (this.direct !== undefined) return this.direct;
    return isA2aTerminal(this.state) || isA2aInterrupted(this.state) ? this.answer() : this.artifactText();
  }

  /** The answer the chat keeps. */
  answer(): string {
    const arts = this.artifactText();
    if (this.direct !== undefined) return this.direct;
    const status = this.statusText.trim();
    // The question (input required) or the reason (failed, rejected) belongs to the answer.
    const showStatus = status && (!arts || isA2aInterrupted(this.state) || this.state === "TASK_STATE_FAILED" || this.state === "TASK_STATE_REJECTED") && !arts.includes(status);
    let text = [arts, showStatus ? status : ""].filter(Boolean).join("\n\n");
    if (!text) {
      const last = [...this.history].reverse().find((m) => m.role === "ROLE_AGENT");
      if (last) text = partsText(last.parts);
    }
    return text;
  }
}

class A2aSession implements AgentSession {
  private readonly me: Actor;

  constructor(
    private readonly agent: A2aAgent,
    private readonly store: A2aAgentStore,
    private readonly conversationId: string,
  ) {
    this.me = { kind: "agent", id: agent.cfg.id, label: agent.cfg.name };
  }

  async close(): Promise<void> {}

  /** The A2A message for this turn (spec 4.1.4): text, attachments, images the agent accepts, and the chat so far on a new context. */
  private message(input: AgentPrompt, ctx: TurnContext, saved: { contextId: string; taskId?: string } | undefined): { message: A2aMessage; note: string } {
    const cfg = this.agent.cfg;
    const parts: A2aPart[] = [];
    let note = "";
    if (!saved) {
      const earlier = chatContext(ctx, input.text);
      if (earlier) parts.push({ text: `Earlier messages of this chat, for context:\n\n${earlier}\n\n---\n\n` });
    }
    for (const a of input.attachments ?? []) parts.push({ text: `${attachmentModelText(a)}\n\n` });
    if (input.grounded) parts.push({ text: `${GROUNDED_PROMPT_FOR_AGENTS}\n\n` });
    if (input.lean) parts.push({ text: `${LEAN_PROMPT_FOR_AGENTS}\n\n` });
    let skipped = 0;
    for (const img of input.images ?? []) {
      if (acceptsMode(cfg.card.inputModes, img.mediaType)) parts.push({ raw: img.data, mediaType: img.mediaType, ...(img.label ? { filename: img.label } : {}) });
      else skipped++;
    }
    if (skipped) note = `\n\n(${skipped} image(s) were not sent: ${cfg.name} does not accept that type.)`;
    parts.push({ text: input.text });
    return {
      message: { messageId: randomUUID(), role: "ROLE_USER", parts, ...(saved ? { contextId: saved.contextId } : {}), ...(saved?.taskId ? { taskId: saved.taskId } : {}) },
      note,
    };
  }

  async prompt(input: AgentPrompt, ctx: TurnContext): Promise<TurnOutcome> {
    const cfg = this.agent.cfg;
    let saved = this.store.context(cfg.id, this.conversationId);
    const messageId = `msg_${ulid()}`;
    const c = new Collect();
    let streamed = "";
    let note = "";
    /**
     * Streams what is new in the text the answer will have. When the agent replaces text that
     * was already streamed, nothing more is streamed: message.created carries the final answer.
     */
    const sync = () => {
      const now = c.shown();
      if (now.length <= streamed.length || !now.startsWith(streamed)) return;
      const text = now.slice(streamed.length);
      streamed = now;
      ctx.emit({ type: "message.delta", from: this.me, payload: { messageId, text } });
    };
    const progress = (text: string) => {
      if (text) ctx.emit({ type: "reasoning.delta", from: this.me, payload: { messageId, text: `${text}\n` } });
    };
    // The agent's own time limit, on top of the run's wall clock (5.6).
    let timedOut = false;
    const own = new AbortController();
    const timer = setTimeout(() => {
      timedOut = true;
      own.abort();
    }, cfg.timeoutMs);
    const signal = AbortSignal.any([ctx.signal, own.signal]);
    const client = this.agent.client();
    const lim = ctx.guards.limits;
    let idle: ReturnType<typeof ctx.guards.idleTimer> | undefined;

    const finish = (outcome: TurnOutcome): TurnOutcome => {
      clearTimeout(timer);
      idle?.stop();
      const text = (c.answer() || streamed) + note;
      if (text) ctx.emit<MessageCreatedPayload>({ type: "message.created", from: this.me, causedBy: ctx.startedId, payload: { messageId, role: "assistant", text } });
      // Keep the context for follow-ups; keep the task only while it waits for the user.
      const contextId = c.contextId ?? saved?.contextId;
      if (contextId) this.store.setContext(cfg.id, this.conversationId, { contextId, ...(c.taskId && isA2aInterrupted(c.state) ? { taskId: c.taskId } : {}) });
      return outcome;
    };

    if (ctx.signal.aborted) return finish({ finishReason: "cancelled" });

    const run = async (): Promise<void> => {
      const built = this.message(input, ctx, saved);
      note = built.note;
      const params = { message: built.message };
      if (cfg.card.streaming) {
        idle = ctx.guards.idleTimer(lim.idleFirstMs, lim.idleNextMs, (ms) => ctx.guards.stop("stream_idle", `Stopped: ${cfg.name} sent nothing for ${fmtDuration(ms)}.`));
        // Closes the HTTP stream when we stop reading it early.
        const req = new AbortController();
        try {
          for await (const ev of client.stream(params, AbortSignal.any([signal, req.signal]))) {
            idle.kick();
            this.apply(ev, c, progress);
            sync();
            if (isA2aTerminal(c.state) || isA2aInterrupted(c.state) || c.direct !== undefined) break;
          }
        } finally {
          req.abort();
          idle.stop();
        }
      } else {
        const r = await client.sendMessage(params, signal);
        if (r.message) {
          c.direct = partsText(r.message.parts);
          if (r.message.contextId) c.contextId = r.message.contextId;
        } else if (r.task) c.task(r.task);
      }
      // The stream closed early, or the agent returned before the task ended: ask for the task until it ends (3.1.3).
      while (c.taskId && c.direct === undefined && !isA2aTerminal(c.state) && !isA2aInterrupted(c.state)) {
        await sleep(POLL_MS, signal);
        c.task(await client.getTask(c.taskId, signal));
      }
    };

    try {
      try {
        await run();
      } catch (err) {
        // The task we meant to continue is gone over there (purged, or the agent restarted): start a new task in the same context once.
        if (err instanceof A2aError && err.rpcCode === -32001 && saved?.taskId && !c.taskId) {
          saved = { contextId: saved.contextId };
          this.store.setContext(cfg.id, this.conversationId, saved);
          await run();
        } else throw err;
      }
    } catch (err) {
      if (signal.aborted) {
        await this.cancelRemote(client, c);
        if (timedOut && !ctx.signal.aborted) return finish({ finishReason: "error", failed: this.timeoutFailure() });
        return finish({ finishReason: "cancelled" });
      }
      const failed = err instanceof A2aError ? err.failed : { code: "agent_error", message: `${cfg.name}: ${err instanceof Error ? err.message : String(err)}`, retryable: false };
      return finish({ finishReason: "error", failed });
    }
    if (signal.aborted) {
      // The stream ended because a signal fired (parseSse returns quietly): the agent's own time limit, or Stop.
      await this.cancelRemote(client, c);
      if (timedOut && !ctx.signal.aborted) return finish({ finishReason: "error", failed: this.timeoutFailure() });
      return finish({ finishReason: "cancelled" });
    }
    return finish(this.outcome(c));
  }

  private timeoutFailure(): RunFailedPayload {
    const cfg = this.agent.cfg;
    return { code: "run_timeout", message: `Stopped: ${cfg.name} took longer than ${fmtDuration(cfg.timeoutMs)}.`, retryable: true };
  }

  /**
   * Applies one stream event (spec 3.2.3, 4.2) to what the turn collected. The answer text is
   * streamed from that afterwards (sync in prompt), so it always matches the stored answer;
   * progress of a running task goes to the reasoning.
   */
  private apply(ev: A2aStreamResponse, c: Collect, progress: (t: string) => void): void {
    if (ev.message) {
      c.direct = partsText(ev.message.parts);
      if (ev.message.contextId) c.contextId = ev.message.contextId;
      return;
    }
    if (ev.task) {
      c.task(ev.task);
      if (c.statusText && !isA2aTerminal(c.state) && !isA2aInterrupted(c.state)) progress(c.statusText);
      return;
    }
    if (ev.statusUpdate) {
      c.taskId ??= ev.statusUpdate.taskId;
      c.contextId = ev.statusUpdate.contextId || c.contextId;
      c.status(ev.statusUpdate.status.state, ev.statusUpdate.status.message);
      // The question or the reason of an ended task is part of the answer (Collect.answer).
      if (c.statusText && !isA2aTerminal(c.state) && !isA2aInterrupted(c.state)) progress(c.statusText);
      return;
    }
    if (ev.artifactUpdate) {
      const u = ev.artifactUpdate;
      c.taskId ??= u.taskId;
      c.contextId = u.contextId || c.contextId;
      const text = partsText(u.artifact.parts);
      const id = u.artifact.artifactId;
      const had = c.artifacts.get(id);
      // Appended to the artifact, or a new artifact or a replacement (the answer uses the final text).
      c.artifacts.set(id, u.append && had !== undefined ? had + text : text);
    }
  }

  /** How the turn ended, from the task's last state (spec 4.1.3). */
  private outcome(c: Collect): TurnOutcome {
    const name = this.agent.cfg.name;
    if (c.direct !== undefined) return { finishReason: "stop" };
    const why = c.statusText.trim().slice(0, 500);
    switch (c.state) {
      case "TASK_STATE_COMPLETED":
      case "TASK_STATE_INPUT_REQUIRED":
        // Input required: the agent's question is the answer; the next message continues the task.
        return { finishReason: "stop" };
      case "TASK_STATE_AUTH_REQUIRED":
        return { finishReason: "error", failed: { code: "auth_required", message: `${name} needs more authorization to go on${why ? `: ${why}` : ""}. T3Lab Harness cannot sign in for it.`, retryable: false } };
      case "TASK_STATE_REJECTED":
        return { finishReason: "error", failed: { code: "refusal", message: `${name} declined the task${why ? `: ${why}` : ""}`, retryable: false } };
      case "TASK_STATE_CANCELED":
        return { finishReason: "error", failed: { code: "agent_stopped", message: `${name} cancelled the task${why ? `: ${why}` : ""}`, retryable: true } };
      case "TASK_STATE_FAILED":
        return { finishReason: "error", failed: { code: "agent_error", message: `${name}: the task failed${why ? `: ${why}` : ""}`, retryable: true } };
      default:
        return { finishReason: "error", failed: { code: "agent_error", message: `${name} ended without a result (state ${c.state ?? "unknown"})`, retryable: true } };
    }
  }

  /** Stop pressed (or a limit hit) while a task runs over there: ask the agent to cancel it (3.1.5). Best effort. */
  private async cancelRemote(client: A2aClient, c: Collect): Promise<void> {
    if (!c.taskId || isA2aTerminal(c.state)) return;
    await client.cancelTask(c.taskId, AbortSignal.timeout(CANCEL_TIMEOUT_MS)).catch(() => {});
    c.state = "TASK_STATE_CANCELED";
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const t = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      reject(new Error("aborted"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** The chat's last user and assistant texts (not the project instructions, not tool output), without the message being sent. */
export function chatContext(ctx: Pick<TurnContext, "history">, current: string): string {
  const msgs = ctx
    .history()
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role, text: m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim() }))
    .filter((m) => m.text);
  const last = msgs.at(-1);
  if (last && last.role === "user" && last.text === current.trim()) msgs.pop();
  const lines: string[] = [];
  let size = 0;
  for (const m of msgs.slice(-CONTEXT_MESSAGES).reverse()) {
    const line = `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`;
    if (size + line.length > CONTEXT_CHARS) break;
    lines.unshift(line);
    size += line.length;
  }
  return lines.join("\n\n");
}

/** Builds the saved entry for a new remote agent from a fresh card. */
export function newA2aConfig(test: A2aCardTest, input: { name?: string | undefined; auth: A2aAuth; timeoutMs?: number | undefined }, taken: (id: string) => boolean): A2aAgentConfig {
  if (!test.ok || !test.card || !test.endpoint || !test.cardUrl) throw new Error(test.error ?? "The agent card could not be read");
  const name = input.name?.trim() || test.card.name.slice(0, 80);
  let id: string;
  do id = `a2a-${a2aSlug(name)}-${randomBytes(2).toString("hex")}`;
  while (taken(id));
  return A2aAgentConfigSchema.parse({
    id,
    name,
    type: "a2a",
    cardUrl: test.cardUrl,
    endpoint: test.endpoint,
    auth: input.auth,
    card: test.card,
    enabled: false,
    ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}),
    addedAt: new Date().toISOString(),
  });
}
