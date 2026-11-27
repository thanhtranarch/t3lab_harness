import { chmodSync, existsSync, rmSync } from "node:fs";
import net from "node:net";
import { userInfo, tmpdir } from "node:os";
import { join } from "node:path";
import { revitDocumentKey, type RevitDocumentRef, type RevitOpenDocument } from "@t3lab/protocol";
import { encodeFrame, FrameDecoder } from "./framing.js";

/** What an add-in tells us when it connects. */
export interface HostSessionInfo {
  app: string; // "Revit"
  version: string; // "2025"
  pid: number;
  addinVersion?: string;
  /** The active document. */
  document?: { title: string; path?: string } | null;
  /**
   * Every document open in the window (linked models left out), with the active one marked.
   * An older add-in sends only `document`; the list is then that one document.
   */
  documents?: RevitOpenDocument[];
}

export interface HostSession extends HostSessionInfo {
  id: string;
  connectedAt: string;
}

export class HostError extends Error {
  constructor(readonly code: "not_connected" | "busy" | "target" | "document" | "host_error" | "closed", message: string) {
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
      conn.session = { id: `${h.app.toLowerCase()}-${this.nextSession++}`, app: h.app, version: String(h.version), pid: Number(h.pid), document: h.document ?? null, documents: [], connectedAt: new Date().toISOString(), ...(h.addinVersion ? { addinVersion: h.addinVersion } : {}) };
      setDocuments(conn.session, h.documents, h.document ?? null);
      conn.socket.write(encodeFrame({ type: "welcome", sessionId: conn.session.id }));
      this.changed();
      return;
    }
    if (m.type === "document" && conn.session) {
      // An older add-in: only the active document.
      setDocuments(conn.session, undefined, (m.document as HostSession["document"]) ?? null);
      this.changed();
      return;
    }
    if (m.type === "documents" && conn.session) {
      // Sent on open, close and activation: the whole list.
      setDocuments(conn.session, Array.isArray(m.documents) ? (m.documents as RevitOpenDocument[]) : [], undefined);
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

  /**
   * The connected window that has this document open, and the document as it reports it.
   * Saved documents match by path; an unsaved one by title, in its own window.
   */
  findDocument(app: string, doc: RevitDocumentRef): { session: HostSession; document: RevitOpenDocument } | undefined {
    const key = revitDocumentKey(doc);
    for (const s of this.sessions()) {
      if (s.app !== app) continue;
      if (!doc.path && doc.session && s.id !== doc.session) continue;
      const d = (s.documents ?? []).find((x) => revitDocumentKey({ title: x.title, ...(x.path ? { path: x.path } : {}), session: doc.session ?? "" }) === key || (!doc.path && !doc.session && !x.path && x.title === doc.title));
      if (d) return { session: s, document: d };
    }
    return undefined;
  }

  /**
   * The window and document a tool call works on. `document` is a path, a file name
   * ("B.rvt") or a title; without it, the window's active document.
   */
  locate(app: string, target?: string, document?: string): { session: HostSession; document?: RevitOpenDocument } {
    if (!document) {
      const session = this.pick(app, target);
      const active = (session.documents ?? []).find((d) => d.active);
      return active ? { session, document: active } : { session };
    }
    const all = [...this.conns].flatMap((c) => (c.session?.app === app ? [c.session] : []));
    if (!all.length) throw new HostError("not_connected", `${app} is not connected. Open ${app} with the T3Lab add-in loaded.`);
    const pool = target ? [this.pick(app, target)] : all;
    const hits = pool.flatMap((s) => {
      const d = matchDocument(s.documents ?? [], document);
      return d ? [{ session: s, document: d }] : [];
    });
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) throw new HostError("target", `"${document}" is open in ${hits.length} Revit windows. Pass target: ${hits.map((h) => h.session.id).join(", ")}`);
    const open = pool.flatMap((s) => (s.documents ?? []).map((d) => `${d.title}${d.active ? " (active)" : ""} in ${s.id}`));
    throw new HostError("document", `No connected ${app} window has "${document}" open.${open.length ? ` Open documents: ${open.join(", ")}.` : ""} Open it in ${app}, then try again. A linked model is not listed: open it on its own to work on it.`);
  }

  private conn(app: string, target?: string): Conn {
    const all = [...this.conns].filter((c) => c.session?.app === app);
    if (!all.length) throw new HostError("not_connected", `${app} is not connected. Open ${app} with the T3Lab add-in loaded.`);
    if (target) {
      const t = all.find((c) => c.session!.id === target || c.session!.document?.title === target) ?? all.find((c) => !!matchDocument(c.session!.documents ?? [], target));
      if (!t) throw new HostError("target", `No ${app} session "${target}". Connected: ${all.map((c) => `${c.session!.id} (${c.session!.document?.title ?? "no document"})`).join(", ")}`);
      return t;
    }
    if (all.length > 1) throw new HostError("target", `${all.length} ${app} windows are connected. Pass target: ${all.map((c) => `${c.session!.id} (${c.session!.document?.title ?? "no document"})`).join(", ")}`);
    return all[0]!;
  }

  /** Sends one request to a host session and waits for its answer (`timeoutMs` for a slow request such as opening a file). */
  request<T = unknown>(app: string, method: string, params: unknown, target?: string, opts: { timeoutMs?: number } = {}): Promise<T> {
    let conn: Conn;
    try {
      conn = this.conn(app, target);
    } catch (err) {
      return Promise.reject(err);
    }
    const id = this.nextId++;
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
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

/** The document of a list that `name` names: its path, its file name or its title (case ignored for paths and file names). */
export function matchDocument(docs: readonly RevitOpenDocument[], name: string): RevitOpenDocument | undefined {
  const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
  const n = norm(name);
  return (
    docs.find((d) => !!d.path && norm(d.path) === n) ??
    docs.find((d) => d.title === name) ??
    docs.find((d) => !!d.path && norm(d.path).split("\\").pop() === n) ??
    docs.find((d) => d.title.toLowerCase() === name.toLowerCase())
  );
}

/** Puts the document list on a session; `active` alone (older add-ins) becomes a list of one. */
function setDocuments(s: HostSession, documents: RevitOpenDocument[] | undefined, active: HostSession["document"] | undefined): void {
  if (documents) {
    s.documents = documents.map((d) => ({ title: String(d.title), ...(d.path ? { path: String(d.path) } : {}), workshared: !!d.workshared, readOnly: !!d.readOnly, ...(d.family ? { family: true } : {}), active: !!d.active }));
    const a = s.documents.find((d) => d.active);
    s.document = a ? { title: a.title, ...(a.path ? { path: a.path } : {}) } : null;
    return;
  }
  s.document = active ?? null;
  s.documents = active ? [{ title: active.title, ...(active.path ? { path: active.path } : {}), workshared: false, readOnly: false, active: true }] : [];
}
