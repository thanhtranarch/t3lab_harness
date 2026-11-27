import { DRAWING_FILE_ROUTE, type BusEvent, type Method, type Params, type Results, type ServerMessage } from "@t3lab/protocol";

export interface Endpoint {
  port: number;
  token: string;
}

/** In the desktop app the Shell tells us where the Core is; in a browser we use the fixed dev endpoint. */
export async function resolveEndpoint(): Promise<Endpoint> {
  if ("__TAURI_INTERNALS__" in window) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<Endpoint>("core_endpoint");
  }
  return { port: Number(import.meta.env.VITE_CORE_PORT ?? 47321), token: import.meta.env.VITE_CORE_TOKEN ?? "dev" };
}

export type ConnectionState = "connecting" | "open" | "closed";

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
  private readonly lastSeq = new Map<string, number>();
  private readonly subscribed = new Set<string>();
  private retry = 0;
  private closedByUser = false;
  private openWaiters: (() => void)[] = [];
  state: ConnectionState = "connecting";

  constructor(private readonly endpoint: Endpoint) {}

  connect(): void {
    this.closedByUser = false;
    this.setState("connecting");
    const ws = new WebSocket(`ws://127.0.0.1:${this.endpoint.port}/ws?token=${encodeURIComponent(this.endpoint.token)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setState("open");
      this.openWaiters.splice(0).forEach((w) => w());
      for (const id of this.subscribed) void this.call("events.subscribe", { conversationId: id, afterSeq: this.lastSeq.get(id) ?? 0 });
      if (this.approvals) void this.call("approvals.subscribe", {}).then((r) => r.pending.forEach((e) => this.approvalListeners.forEach((cb) => cb(e))));
    };
    ws.onmessage = (m) => this.onMessage(JSON.parse(String(m.data)) as ServerMessage);
    ws.onclose = () => {
      for (const p of this.pending.values()) p.reject(new Error("Connection to the Core closed"));
      this.pending.clear();
      this.setState("closed");
      if (!this.closedByUser) setTimeout(() => this.connect(), Math.min(5000, 250 * 2 ** this.retry++));
    };
  }

  /** URL of a project PDF for the viewer; send authHeaders() with it. */
  drawingUrl(projectId: string, path: string): string {
    return `http://127.0.0.1:${this.endpoint.port}${DRAWING_FILE_ROUTE}?project=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`;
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
      const t = setTimeout(() => reject(new Error("Could not reach the Core")), timeoutMs);
      this.openWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  /** Calls made while (re)connecting wait for the socket instead of failing. */
  async call<M extends Method>(method: M, params: Params<M>): Promise<Results[M]> {
    await this.whenOpen();
    const ws = this.ws!;
    const id = this.nextId++;
    return new Promise<Results[M]>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async subscribe(conversationId: string): Promise<void> {
    this.subscribed.add(conversationId);
    await this.call("events.subscribe", { conversationId, afterSeq: this.lastSeq.get(conversationId) ?? 0 });
  }

  async unsubscribe(conversationId: string): Promise<void> {
    this.subscribed.delete(conversationId);
    // The next subscriber starts from an empty view, so it needs the whole replay.
    this.lastSeq.delete(conversationId);
    if (this.state === "open") await this.call("events.unsubscribe", { conversationId });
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
    return () => this.approvalListeners.delete(cb);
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
      if (m.type !== "event") return;
      const e = m.event;
      const seen = this.lastSeq.get(e.conversationId) ?? 0;
      const stored = e.type !== "message.delta" && e.type !== "reasoning.delta";
      if (stored && e.seq <= seen) return; // already delivered (replay overlap)
      if (stored) this.lastSeq.set(e.conversationId, e.seq);
      for (const cb of this.eventListeners) cb(e);
      return;
    }
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if ("error" in m) p.reject(new Error(m.error.message));
    else p.resolve(m.result);
  }
}
