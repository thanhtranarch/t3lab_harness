import { chmodSync, existsSync, rmSync } from "node:fs";
import net from "node:net";
import { userInfo, tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFrame, FrameDecoder } from "./framing.js";

/** What an add-in tells us when it connects. */
export interface HostSessionInfo {
  app: string; // "Revit"
  version: string; // "2025"
  pid: number;
  addinVersion?: string;
  document?: { title: string; path?: string } | null;
}

export interface HostSession extends HostSessionInfo {
  id: string;
  connectedAt: string;
}

export class HostError extends Error {
  constructor(readonly code: "not_connected" | "busy" | "target" | "host_error" | "closed", message: string) {
    super(message);
  }
}

/**
 * Named pipe (Windows) or local socket (tests, other OS) where host add-ins connect.
 * The add-in is the client: it connects out, says hello, then answers requests.
 * docs/architecture.md 6.7. Only the same Windows user can open the pipe.
 */
export function defaultBridgePath(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
  if (env.T3_BRIDGE_PIPE) return env.T3_BRIDGE_PIPE;
  const user = userInfo().username.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
  return platform === "win32" ? `\\\\.\\pipe\\t3lab-harness-bridge-${user}` : join(tmpdir(), `t3lab-bridge-${user}.sock`);
}

interface Conn {
  session?: HostSession;
  socket: net.Socket;
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
}

export class HostBridge {
  private server?: net.Server;
  private readonly conns = new Set<Conn>();
  private nextId = 1;
  private nextSession = 1;
  error?: string;
  readonly listeners = new Set<() => void>();

  constructor(readonly path: string, private readonly opts: { timeoutMs?: number } = {}) {}

  async start(): Promise<void> {
    if (!this.path.startsWith("\\\\.\\pipe\\") && existsSync(this.path)) {
      // A socket file left by a crashed Core is removed; one that still answers belongs to a running Core.
      const alive = await new Promise<boolean>((resolve) => {
        const probe = net.connect(this.path, () => (probe.destroy(), resolve(true)));
        probe.on("error", () => resolve(false));
      });
      if (alive) {
        this.error = "Another T3Lab Harness is already serving Revit on this PC";
        return;
      }
      rmSync(this.path, { force: true });
    }
    this.server = net.createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve) => {
      this.server!.once("error", (err: NodeJS.ErrnoException) => {
        this.error = err.code === "EADDRINUSE" ? "Another T3Lab Harness is already serving Revit on this PC" : err.message;
        resolve();
      });
      this.server!.listen(this.path, () => {
        if (!this.path.startsWith("\\\\.\\pipe\\")) chmodSync(this.path, 0o600);
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    for (const c of this.conns) c.socket.destroy();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }

  sessions(): HostSession[] {
    return [...this.conns].flatMap((c) => (c.session ? [c.session] : []));
  }

  private changed() {
    for (const l of this.listeners) l();
  }

  private accept(socket: net.Socket) {
    const conn: Conn = { socket, pending: new Map() };
    this.conns.add(conn);
    const decoder = new FrameDecoder();
    socket.on("data", (chunk) => {
      let messages: unknown[];
      try {
        messages = decoder.push(chunk);
      } catch {
        socket.destroy();
        return;
      }
      for (const m of messages) this.onMessage(conn, m as Record<string, unknown>);
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      this.conns.delete(conn);
      for (const p of conn.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new HostError("closed", `${conn.session?.app ?? "The host"} closed the connection`));
      }
      if (conn.session) this.changed();
    });
  }

  private onMessage(conn: Conn, m: Record<string, unknown>) {
    if (m.type === "hello") {
      const h = m as unknown as HostSessionInfo;
      conn.session = { id: `${h.app.toLowerCase()}-${this.nextSession++}`, app: h.app, version: String(h.version), pid: Number(h.pid), document: h.document ?? null, connectedAt: new Date().toISOString(), ...(h.addinVersion ? { addinVersion: h.addinVersion } : {}) };
      conn.socket.write(encodeFrame({ type: "welcome", sessionId: conn.session.id }));
      this.changed();
      return;
    }
    if (m.type === "document" && conn.session) {
      conn.session.document = (m.document as HostSession["document"]) ?? null;
      this.changed();
      return;
    }
    if (typeof m.id === "number") {
      const p = conn.pending.get(m.id);
      if (!p) return;
      conn.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new HostError("host_error", String((m.error as { message?: string }).message ?? "The host reported an error")));
      else p.resolve(m.result);
    }
  }

  /** How long a request waits for the host before it fails as busy. */
  get timeoutMs(): number {
    return this.opts.timeoutMs ?? 30_000;
  }

  /** The session a request with this target goes to. Throws the same errors as request. */
  pick(app: string, target?: string): HostSession {
    return this.conn(app, target).session!;
  }

  /** A connected session that has this document open, if any (by path, else by title). */
  findDocument(app: string, doc: { title: string; path?: string }): HostSession | undefined {
    const all = this.sessions().filter((s) => s.app === app && s.document);
    return all.find((s) => !!doc.path && s.document!.path === doc.path) ?? all.find((s) => s.document!.title === doc.title);
  }

  private conn(app: string, target?: string): Conn {
    const all = [...this.conns].filter((c) => c.session?.app === app);
    if (!all.length) throw new HostError("not_connected", `${app} is not connected. Open ${app} with the T3Lab add-in loaded.`);
    if (target) {
      const t = all.find((c) => c.session!.id === target || c.session!.document?.title === target);
      if (!t) throw new HostError("target", `No ${app} session "${target}". Connected: ${all.map((c) => `${c.session!.id} (${c.session!.document?.title ?? "no document"})`).join(", ")}`);
      return t;
    }
    if (all.length > 1) throw new HostError("target", `${all.length} ${app} windows are connected. Pass target: ${all.map((c) => `${c.session!.id} (${c.session!.document?.title ?? "no document"})`).join(", ")}`);
    return all[0]!;
  }

  /** Sends one request to a host session and waits for its answer. */
  request<T = unknown>(app: string, method: string, params: unknown, target?: string): Promise<T> {
    let conn: Conn;
    try {
      conn = this.conn(app, target);
    } catch (err) {
      return Promise.reject(err);
    }
    const id = this.nextId++;
    const timeoutMs = this.timeoutMs;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        conn.pending.delete(id);
        reject(new HostError("busy", `${app} did not answer within ${Math.round(timeoutMs / 1000)} s. It may be busy, or a dialog or command is open. Finish it and try again.`));
      }, timeoutMs);
      conn.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      conn.socket.write(encodeFrame({ id, method, params }));
    });
  }
}
