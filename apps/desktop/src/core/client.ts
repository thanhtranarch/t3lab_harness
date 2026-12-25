import { DEVICE_CLOSED_CODE, EVENT_PAGE_SIZE, IDEMPOTENT_METHODS, DRAWING_FILE_ROUTE, MODEL_FILE_ROUTE, TICKET_ROUTE, type AssistantChange, type BatchRun, type BusEvent, type FeaturesState, type ItPolicyState, type MicrosoftPairRequest, type Method, type Params, type Results, type ServerMessage, type TeamChatStatus, type WebPendingRequest } from "@t3lab/protocol";
import { getLang, t } from "../i18n";
import { translateCoreError } from "../i18n/coreErrors";

/** The socket closed before the Core answered. */
export class ConnectionClosedError extends Error {}

/** An idempotency key; works on plain-HTTP phone pages too, where crypto.randomUUID is missing. */
export function newRequestId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The desktop app: the Core on loopback with the UI token. */
export interface Endpoint {
  port: number;
  token: string;
}

/** A paired phone or browser (9.7): the page's own origin and a device token, traded for a short ticket per connection. */
export interface DeviceEndpoint {
  device: true;
  /** e.g. https://office-pc.tail1234.ts.net or http://192.168.1.20:47382 */
  origin: string;
  token: string;
}

/** Asks the Core for a one-use WebSocket ticket. Undefined when the device is no longer paired. */
export async function fetchTicket(ep: DeviceEndpoint): Promise<string | undefined> {
  const res = await fetch(`${ep.origin}${TICKET_ROUTE}`, { method: "POST", headers: { authorization: `Bearer ${ep.token}` }, cache: "no-store" });
  if (res.status === 401) return undefined;
  if (!res.ok) throw new Error(t("app.pcAnswered", { status: res.status }));
  return ((await res.json()) as { ticket: string }).ticket;
}

/**
 * The socket class the client opens. Only the demo of a preview build (demo/start.ts) replaces it,
 * with one that answers from recorded data; the app never talks to a PC then.
 */
let socketImpl: typeof WebSocket = globalThis.WebSocket;
let usingDemoSocket = false;
export function setDemoSocket(impl: typeof WebSocket): void {
  socketImpl = impl;
  usingDemoSocket = true;
}

/** The demo's sample files (public/demo-files/): the viewer opens a drawing from there instead of the Core. */
let demoFiles: string | undefined;
export function setDemoFiles(base: string): void {
  demoFiles = base;
}

export const wsOrigin = (origin: string) => origin.replace(/^http/, "ws");

/**
 * In the desktop app the Shell tells us where the Core is: `core_endpoint` waits while the Core
 * starts and fails with the reason (and the Core's last log lines) when it could not start.
 * In a browser we use the fixed dev endpoint.
 */
/** The web shell's Core (webshell/WebShellApp.tsx): found on loopback before the app starts. */
let webEndpoint: Endpoint | undefined;
export function setWebEndpoint(ep: Endpoint): void {
  webEndpoint = ep;
}
export const usingWebEndpoint = (): boolean => webEndpoint !== undefined;

/** The web shell's client once the app has connected, for the update notices that sit outside the app. */
let webClient: CoreClient | undefined;
export const setWebClient = (c: CoreClient | undefined): void => void (webClient = c);
export const getWebClient = (): CoreClient | undefined => webClient;

export async function resolveEndpoint(): Promise<Endpoint> {
  if (webEndpoint) return webEndpoint;
  if ("__TAURI_INTERNALS__" in window) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<Endpoint>("core_endpoint");
  }
  return { port: Number(import.meta.env.VITE_CORE_PORT ?? 47321), token: import.meta.env.VITE_CORE_TOKEN ?? "dev" };
}

/** "revoked": a device whose token no longer works (revoked, expired or never paired). */
export type ConnectionState = "connecting" | "open" | "closed" | "revoked";

/** One watchChat listener: its own last seq, and a buffer for live events while its replay loads. */
type ChatWatcher = { cb: (e: BusEvent) => void; last: number; buffer?: BusEvent[] };

/** A stored event carries a seq; streaming deltas do not take part in resume-by-seq. */
const isStored = (e: BusEvent) => e.type !== "message.delta" && e.type !== "reasoning.delta";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/**
 * WebSocket JSON-RPC client for the Core. Reconnects with backoff and
 * re-subscribes from the last seq it saw, so no stored event is lost.
 */
export class CoreClient {
  private ws: WebSocket | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly eventListeners = new Set<(e: BusEvent) => void>();
  private readonly stateListeners = new Set<(s: ConnectionState) => void>();
  private readonly approvalListeners = new Set<(e: BusEvent) => void>();
  private approvals = false;
  private readonly batchListeners = new Set<(b: BatchRun) => void>();
  /** The IT policy changed on disk (pushed to the desktop UI without a subscribe). */
  private readonly policyListeners = new Set<(s: ItPolicyState) => void>();
  private readonly projectFileListeners = new Set<(projectId: string | null) => void>();
  private readonly featureListeners = new Set<(s: FeaturesState) => void>();
  /** Web connector sign-ins waiting for Allow at this PC (Connections → Web chats). */
  private readonly webListeners = new Set<(pending: WebPendingRequest[]) => void>();
  /** Finished subagent runs (subagents.finished), pushed after inbox.list (the Inbox, F01). */
  private readonly inboxListeners = new Set<(e: BusEvent) => void>();
  /** Team chat status pushes ({ type: "team" }), sent after teamChat.status was called on this socket (N02d). */
  private readonly teamListeners = new Set<(s: TeamChatStatus) => void>();
  /** Which assistant cards changed ({ type: "assistant" }), pushed after assistant.cards was called on this socket (Today, BA08). */
  private readonly assistantListeners = new Set<(c: AssistantChange) => void>();
  /** Phones waiting for Allow after a Microsoft account pairing ({ type: "microsoftPair" }, BA45). */
  private readonly microsoftPairListeners = new Set<(pending: MicrosoftPairRequest[]) => void>();
  private readonly lastSeq = new Map<string, number>();
  /** Per chat, the `beforeSeq` of the next older page; gone when there is no older event (O02). */
  private readonly olderCursor = new Map<string, number>();
  /** Chats the server pushes events for (the Chat view's subscribe and/or watchers). */
  private readonly subscribed = new Set<string>();
  /** Chats the Chat view subscribed to with subscribe(). */
  private readonly viewSubs = new Set<string>();
  /** watchChat watchers per chat (N04a); each has its own last seq. */
  private readonly watchers = new Map<string, Set<ChatWatcher>>();
  private retry = 0;
  private closedByUser = false;
  private openWaiters: (() => void)[] = [];
  state: ConnectionState = "connecting";

  constructor(private readonly endpoint: Endpoint | DeviceEndpoint) {}

  /** A paired phone or browser: some desktop-only actions (rules, Apply to a copy) are hidden. */
  get isDevice(): boolean {
    return "device" in this.endpoint;
  }

  connect(): void {
    this.closedByUser = false;
    this.setState("connecting");
    const ep = this.endpoint;
    if ("device" in ep) {
      // A device never puts its long-lived token in a URL: it gets a short ticket first.
      (usingDemoSocket ? Promise.resolve("demo") : fetchTicket(ep)).then(
        (ticket) => {
          if (this.closedByUser) return;
          if (!ticket) return this.setState("revoked");
          this.open(`${wsOrigin(ep.origin)}/ws?ticket=${encodeURIComponent(ticket)}`);
        },
        () => this.retryLater(),
      );
      return;
    }
    this.open(`ws://127.0.0.1:${ep.port}/ws?token=${encodeURIComponent(ep.token)}`);
  }

  private retryLater(): void {
    this.setState("closed");
    if (!this.closedByUser) setTimeout(() => this.connect(), Math.min(5000, 250 * 2 ** this.retry++));
  }

  private open(url: string): void {
    const ws = new socketImpl(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setState("open");
      this.openWaiters.splice(0).forEach((w) => w());
      for (const id of this.subscribed) void this.subscribeCall(id);
      if (this.batchListeners.size) void this.call("batch.subscribe", {});
      if (this.approvals) void this.call("approvals.subscribe", {}).then((r) => [...r.pending, ...(r.questions ?? []), ...(r.proposals ?? [])].forEach((e) => this.approvalListeners.forEach((cb) => cb(e))));
    };
    ws.onmessage = (m) => this.onMessage(JSON.parse(String(m.data)) as ServerMessage);
    ws.onclose = (ev) => {
      for (const p of this.pending.values()) p.reject(new ConnectionClosedError(t("app.connClosed")));
      this.pending.clear();
      // A revoked or changed device: reconnect at once; the ticket request tells which.
      if (ev.code === DEVICE_CLOSED_CODE) this.retry = 0;
      this.retryLater();
    };
  }

  /** URL of a project PDF for the viewer; send authHeaders() with it. */
  drawingUrl(projectId: string, path: string): string {
    if (demoFiles) return demoFiles + path.split("/").map(encodeURIComponent).join("/");
    // A paired device asks its own origin; the Core checks the device token and its send scope.
    if ("device" in this.endpoint) return `${this.endpoint.origin}${DRAWING_FILE_ROUTE}?project=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`;
    return `http://127.0.0.1:${this.endpoint.port}${DRAWING_FILE_ROUTE}?project=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`;
  }

  /** The Core's own origin on this PC (the APS Viewer frame is served from it). Undefined for a paired device. */
  coreOrigin(): string | undefined {
    return "device" in this.endpoint ? undefined : `http://127.0.0.1:${this.endpoint.port}`;
  }

  /** URL of a project IFC model for the model viewer (desktop only); send authHeaders() with it. */
  modelUrl(projectId: string, path: string): string | undefined {
    const origin = this.coreOrigin();
    return origin && `${origin}${MODEL_FILE_ROUTE}?project=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`;
  }

  authHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${this.endpoint.token}` };
  }

  close(): void {
    this.closedByUser = true;
    this.ws?.close();
  }

  /** Resolves when the socket is open; rejects after `timeoutMs`. */
  private whenOpen(timeoutMs = 10_000): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(t("app.unreachable"))), timeoutMs);
      this.openWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /**
   * Calls made while (re)connecting wait for the socket instead of failing. Actions that must
   * not run twice (send, apply, start) get a clientRequestId and are sent once more with the
   * same id when the connection drops before the answer: the Core answers a repeat with the
   * first result (docs/review-opencode-harnessrouter.md P3).
   */
  async call<M extends Method>(method: M, params: Params<M>): Promise<Results[M]> {
    if (!IDEMPOTENT_METHODS.has(method)) return this.send(method, params);
    const p = { clientRequestId: newRequestId(), ...(params as object) } as Params<M>;
    try {
      return await this.send(method, p);
    } catch (err) {
      if (!(err instanceof ConnectionClosedError) || this.closedByUser) throw err;
      return this.send(method, p);
    }
  }

  private async send<M extends Method>(method: M, params: Params<M>): Promise<Results[M]> {
    await this.whenOpen();
    const ws = this.ws!;
    const id = this.nextId++;
    return new Promise<Results[M]>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async subscribe(conversationId: string): Promise<void> {
    this.viewSubs.add(conversationId);
    this.subscribed.add(conversationId);
    // With watchers the stream already ran: replay from the start; each watcher drops what it has seen.
    if (this.watchers.get(conversationId)?.size) this.lastSeq.delete(conversationId);
    await this.subscribeCall(conversationId);
  }

  /**
   * The replay of one chat. The first time (nothing seen yet) it is the newest page; a reconnect asks
   * for everything after the last seq seen, which is what an old Core also answers.
   */
  private async subscribeCall(conversationId: string): Promise<void> {
    const afterSeq = this.lastSeq.get(conversationId) ?? 0;
    const r = await this.call("events.subscribe", { conversationId, afterSeq, ...(afterSeq === 0 ? { limit: EVENT_PAGE_SIZE } : {}) });
    if (afterSeq > 0) return;
    if (r.hasMore && r.beforeSeq) this.olderCursor.set(conversationId, r.beforeSeq);
    else this.olderCursor.delete(conversationId);
  }

  /** Whether the chat has events older than the ones loaded. */
  hasOlder(conversationId: string): boolean {
    return this.olderCursor.has(conversationId);
  }

  /**
   * The next older page of a chat, oldest first (not pushed to onEvent listeners: the caller merges it
   * above what it shows). Empty when there is nothing older.
   */
  async loadOlder(conversationId: string): Promise<BusEvent[]> {
    const beforeSeq = this.olderCursor.get(conversationId);
    if (!beforeSeq) return [];
    const events = await this.call("conversation.events", { conversationId, afterSeq: 0, limit: EVENT_PAGE_SIZE, beforeSeq });
    const min = events.reduce((m, e) => Math.min(m, e.seq), Infinity);
    if (events.length >= EVENT_PAGE_SIZE && min > 1 && this.olderCursor.get(conversationId) === beforeSeq) this.olderCursor.set(conversationId, min);
    else if (this.olderCursor.get(conversationId) === beforeSeq) this.olderCursor.delete(conversationId);
    return events;
  }

  async unsubscribe(conversationId: string): Promise<void> {
    this.viewSubs.delete(conversationId);
    // Watchers keep the server subscription (and the seq to resume from).
    if (this.watchers.get(conversationId)?.size) return;
    await this.release(conversationId);
  }

  private async release(conversationId: string): Promise<void> {
    this.subscribed.delete(conversationId);
    // The next subscriber starts from an empty view, so it needs the whole replay.
    this.lastSeq.delete(conversationId);
    this.olderCursor.delete(conversationId);
    if (this.state === "open") await this.call("events.unsubscribe", { conversationId });
  }

  /**
   * Watches one chat: the full replay, then live events, each event once (a last seq per watcher;
   * events without a seq always pass). Counted per chat: the server subscription stays while the
   * Chat view or another watcher holds it. The replay is delivered before any later event.
   */
  async watchChat(conversationId: string, cb: (e: BusEvent) => void): Promise<() => void> {
    const w: ChatWatcher = { cb, last: 0, buffer: [] };
    const set = this.watchers.get(conversationId) ?? new Set<ChatWatcher>();
    this.watchers.set(conversationId, set);
    const existing = this.subscribed.has(conversationId);
    set.add(w);
    const off = () => {
      if (!set.delete(w) || set.size > 0) return;
      this.watchers.delete(conversationId);
      if (!this.viewSubs.has(conversationId)) void this.release(conversationId).catch(() => {});
    };
    try {
      if (existing) {
        // Already subscribed: the replay is for this watcher only.
        const events = await this.call("conversation.events", { conversationId, afterSeq: 0, limit: EVENT_PAGE_SIZE });
        for (const e of events) this.deliver(w, e);
      } else {
        // The pushes of this subscribe are the replay; they land in the buffer first.
        this.subscribed.add(conversationId);
        await this.subscribeCall(conversationId);
      }
    } catch (err) {
      off();
      throw err;
    }
    const buffered = w.buffer ?? [];
    w.buffer = undefined;
    for (const e of buffered) this.deliver(w, e);
    return off;
  }

  /** Gives a watcher an event once: a stored event only when newer than its last seq. */
  private deliver(w: ChatWatcher, e: BusEvent): void {
    if (isStored(e)) {
      if (e.seq <= w.last) return;
      w.last = e.seq;
    }
    w.cb(e);
  }

  /**
   * Permission requests from every chat, including tools run by agents through the
   * `t3` CLI. Calls back with the requests already waiting, then each new event.
   */
  async watchApprovals(cb: (e: BusEvent) => void): Promise<() => void> {
    this.approvalListeners.add(cb);
    this.approvals = true;
    const r = await this.call("approvals.subscribe", {});
    r.pending.forEach(cb);
    // ask_user questions still open (Hub 2: phones may answer them).
    (r.questions ?? []).forEach(cb);
    // Memory proposals still waiting (a phone with approve accepts or rejects them).
    (r.proposals ?? []).forEach(cb);
    // Cloud fallback consent cards still open (4.5: a phone with approve may answer them).
    (r.consents ?? []).forEach(cb);
    return () => this.approvalListeners.delete(cb);
  }

  /** Every change of a batch run (progress, review, apply), pushed by the Core. */
  async watchBatches(cb: (b: BatchRun) => void): Promise<() => void> {
    this.batchListeners.add(cb);
    await this.call("batch.subscribe", {});
    return () => this.batchListeners.delete(cb);
  }

  /** The IT policy in force after it changed (docs/it-deployment.md section 5). */
  onPolicy(cb: (s: ItPolicyState) => void): () => void {
    this.policyListeners.add(cb);
    return () => this.policyListeners.delete(cb);
  }

  /** The feature switches after one changed, or what locks it (UI token only). */
  onFeatures(cb: (s: FeaturesState) => void): () => void {
    this.featureListeners.add(cb);
    return () => this.featureListeners.delete(cb);
  }

  /** A project file changed on disk (projectId), or the user's own defaults changed (null: every project). Re-read projectFile.get. */
  onProjectFile(cb: (projectId: string | null) => void): () => void {
    this.projectFileListeners.add(cb);
    return () => this.projectFileListeners.delete(cb);
  }

  /** The web connector's sign-ins that wait for Allow, after they changed (UI token only). */
  onWebConnector(cb: (pending: WebPendingRequest[]) => void): () => void {
    this.webListeners.add(cb);
    return () => this.webListeners.delete(cb);
  }

  /** Finished subagent runs of any chat, pushed after an inbox.list call (call it again after a reconnect). */
  onInbox(cb: (e: BusEvent) => void): () => void {
    this.inboxListeners.add(cb);
    return () => this.inboxListeners.delete(cb);
  }

  /** A team chat's status after it changed. The Core starts pushing once teamChat.status has been called on the socket (again after a reconnect). */
  onTeam(cb: (s: TeamChatStatus) => void): () => void {
    this.teamListeners.add(cb);
    return () => this.teamListeners.delete(cb);
  }

  /** Assistant cards that changed (ids only). The Core pushes them once assistant.cards has been called on the socket (again after a reconnect). */
  onAssistant(cb: (c: AssistantChange) => void): () => void {
    this.assistantListeners.add(cb);
    return () => this.assistantListeners.delete(cb);
  }

  /** Phones that proved the PC's Microsoft account and wait for Allow (pushed to the desktop UI without a subscribe). */
  onMicrosoftPair(cb: (pending: MicrosoftPairRequest[]) => void): () => void {
    this.microsoftPairListeners.add(cb);
    return () => this.microsoftPairListeners.delete(cb);
  }

  onEvent(cb: (e: BusEvent) => void): () => void {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  onState(cb: (s: ConnectionState) => void): () => void {
    this.stateListeners.add(cb);
    return () => this.stateListeners.delete(cb);
  }

  private setState(s: ConnectionState) {
    this.state = s;
    for (const cb of this.stateListeners) cb(s);
  }

  private onMessage(m: ServerMessage) {
    if ("type" in m) {
      if (m.type === "approval") {
        for (const cb of this.approvalListeners) cb(m.event);
        return;
      }
      if (m.type === "batch") {
        for (const cb of this.batchListeners) cb(m.batch);
        return;
      }
      if (m.type === "policy") {
        for (const cb of this.policyListeners) cb(m.state);
        return;
      }
      if (m.type === "features") {
        for (const cb of this.featureListeners) cb(m.state);
        return;
      }
      if (m.type === "projectFile") {
        for (const cb of this.projectFileListeners) cb(m.projectId);
        return;
      }
      if (m.type === "webConnector") {
        for (const cb of this.webListeners) cb(m.pending);
        return;
      }
      if (m.type === "team") {
        for (const cb of this.teamListeners) cb(m.status);
        return;
      }
      if (m.type === "microsoftPair") {
        for (const cb of this.microsoftPairListeners) cb(m.pending);
        return;
      }
      if (m.type === "assistant") {
        for (const cb of this.assistantListeners) cb(m.change);
        return;
      }
      if (m.type === "inbox") {
        for (const cb of this.inboxListeners) cb(m.event);
        return;
      }
      if (m.type !== "event") return;
      const e = m.event;
      const ws = this.watchers.get(e.conversationId);
      if (ws) for (const w of [...ws]) w.buffer ? w.buffer.push(e) : this.deliver(w, e);
      const seen = this.lastSeq.get(e.conversationId) ?? 0;
      const stored = isStored(e);
      if (stored && e.seq <= seen) return; // already delivered (replay overlap)
      if (stored) this.lastSeq.set(e.conversationId, e.seq);
      for (const cb of this.eventListeners) cb(e);
      return;
    }
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if ("error" in m) p.reject(new Error(translateCoreError(m.error.message, getLang())));
    else p.resolve(m.result);
  }
}
