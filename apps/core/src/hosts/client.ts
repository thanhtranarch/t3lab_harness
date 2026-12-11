/**
 * Client for the TCP wire of the external T3Lab hosts (docs/architecture.md 6.7): the Revit and AutoCAD
 * add-ins (thanhtranarch/t3lab_mcp-revit, ports 48910-48918; thanhtranarch/t3lab_mcp-cad, 48900-48908),
 * the SketchUp extension (t3lab_mcp-sketchup, 48920-48928) and the Tekla agent (t3lab_mcp-tekla,
 * 48930-48938). Ports, health app name and token folder come from each host's t3lab-host.json
 * (WIRE_HOSTS in @t3lab/protocol, or an installed descriptor passed as `spec`; roadmap/y-host-adapter.md).
 * Each running host listens on the first free port of its range, on 127.0.0.1 only.
 * One JSON object per line each way:
 *   {"id", "method": "health" | "tools/list" | "tools/call", "params"} -> {"id", "result"} | {"id", "error": {code, message}}
 * tools/call results are MCP-shaped ({content: [...], isError}). One connection per request, as
 * the add-in's own bridge.py does.
 */
import { readFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { HOST_ADDIN_LOCK, WIRE_HOSTS, hostAddinProtocolSupported, hostAddinSupported, type HostAddinId, type HostAddinInstance, type HostAddinLock, type WireHostId, type WireHostSpec } from "@t3lab/protocol";

/** One tool as the add-in lists it (MCP shape). */
export interface WireTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean };
}

export interface WireCallResult {
  content?: { type: string; text?: string; data?: string; mimeType?: string }[];
  isError?: boolean;
}

/** no_capability: the call asked for a capability (e.g. "dry_run") the add-in does not list in health; nothing was sent. */
export type HostErrorCode = "unauthorized" | "not_running" | "not_ours" | "timeout" | "closed" | "host_error" | "protocol" | "target" | "unsupported" | "no_capability";

/** The add-in queue lanes the Harness uses: a person's chat, or a scheduled run (J.3.5). */
export type HostLane = "person" | "auto";

export class HostAddinError extends Error {
  constructor(readonly code: HostErrorCode, message: string) {
    super(message);
  }
}

export interface HostClientOptions {
  /** Ports to scan; default the add-in's range (tests move it). */
  ports?: { min: number; max: number };
  host?: string;
  connectTimeoutMs?: number;
  healthTimeoutMs?: number;
  listTimeoutMs?: number;
  /** A tool call waits this long (the add-in queues calls and gives up itself after queue_wait_s). */
  callTimeoutMs?: number;
  /**
   * The add-in's auth token file (wire protocol 1). The add-in writes a random token (64 hex
   * characters) to %APPDATA%/<dataDir>/auth_token (T3LabRevit, T3LabCAD, T3LabSketchUp, T3LabTekla),
   * readable by the user only; every request line, health included, carries it as top-level "auth". The
   * Harness only reads the file, never creates it, and reads it again (one retry) after an
   * `unauthorized` answer. Default: the spec's token file under APPDATA; null = never send a token. An add-in
   * of protocol 0 (no `protocol` in health) has no auth and ignores the field.
   */
  tokenFile?: string | null;
  /** The host's wire facts; default the built-in WIRE_HOSTS entry (an installed t3lab-host.json may replace it). */
  spec?: WireHostSpec;
  /** Who calls, for the add-in's fair queue and Agent Cursors bar. */
  client?: { name: string; version: string; session: string };
}

/** A token as the add-ins write it (64 hex characters today); anything else in the file is ignored. */
const TOKEN_RE = /^[A-Za-z0-9_-]{32,512}$/;

/** The T3Lab pyRevit extension's ports: never probed as an add-in. */
export const isPyRevitPort = (p: number) => p >= 48884 && p <= 48894;

/** Longest line we accept from an add-in (a large query result). */
const MAX_LINE_BYTES = 64 * 1024 * 1024;

/** Version and wire protocol range a host must have: the lock for the installable add-ins, else any 1.x release on protocol 0-1. */
export function hostCompat(id: WireHostId): Pick<HostAddinLock, "minVersion" | "minProtocol" | "maxProtocol"> {
  return id === "revit" || id === "autocad" ? HOST_ADDIN_LOCK[id] : { minVersion: "1.0.0", minProtocol: 0, maxProtocol: 1 };
}

/** The spec a HostClient holds: the wire facts of its host, with its id. */
export type HostClientSpec<I extends WireHostId = HostAddinId> = WireHostSpec & { id: I };

export class HostClient<I extends WireHostId = HostAddinId> {
  readonly spec: HostClientSpec<I>;
  private readonly ports: { min: number; max: number };

  constructor(readonly id: I, private readonly o: HostClientOptions = {}) {
    const spec = o.spec ?? WIRE_HOSTS[id];
    if (spec.id !== id) throw new Error(`HostClient(${id}) was given the spec of ${spec.id}.`);
    this.spec = spec as HostClientSpec<I>;
    this.ports = o.ports ?? { min: this.spec.portMin, max: this.spec.portMax };
  }

  /** Where the token is read from: the option, else <APPDATA>/<dataDir>/<tokenFile>; null = none. */
  private tokenPath(): string | null {
    if (this.o.tokenFile !== undefined) return this.o.tokenFile;
    return process.env.APPDATA && this.spec.tokenFile ? join(process.env.APPDATA, this.spec.dataDir, this.spec.tokenFile) : null;
  }

  /** Ports probed: the range, without the T3Lab pyRevit extension's ports (never an add-in of ours). */
  private probePorts(): number[] {
    const out: number[] = [];
    for (let p = this.ports.min; p <= this.ports.max; p++) if (!isPyRevitPort(p)) out.push(p);
    return out;
  }

  /** The token to send, read fresh for every request (the add-in may write a new one when it starts). */
  private token(): string | undefined {
    const f = this.tokenPath();
    if (!f) return undefined;
    try {
      const t = readFileSync(f, "utf8").trim();
      return TOKEN_RE.test(t) ? t : undefined;
    } catch {
      return undefined;
    }
  }

  get callTimeoutMs(): number {
    return this.o.callTimeoutMs ?? 15 * 60_000;
  }

  private notRunning(): string {
    const install = this.id === "revit" || this.id === "autocad" ? " Not installed yet? Connections → Design apps → Install." : "";
    return `${this.spec.app} with the T3Lab ${this.spec.app} add-in is not running (nothing answers on ports ${this.ports.min}-${this.ports.max}). Open ${this.spec.app}; the add-in starts with it.${install}`;
  }

  /**
   * One request on a fresh connection; resolves with `result` or rejects with a HostAddinError.
   * An `unauthorized` answer means nothing ran: the token file is read again and the request sent
   * once more (the add-in may have written a new token when it restarted).
   */
  async request<T = unknown>(port: number, method: string, params?: unknown, timeoutMs = 10_000): Promise<T> {
    try {
      return await this.requestOnce<T>(port, method, params, timeoutMs);
    } catch (err) {
      if (err instanceof HostAddinError && err.code === "unauthorized") return this.requestOnce<T>(port, method, params, timeoutMs);
      throw err;
    }
  }

  private requestOnce<T = unknown>(port: number, method: string, params: unknown, timeoutMs: number): Promise<T> {
    const host = this.o.host ?? "127.0.0.1";
    const connectMs = this.o.connectTimeoutMs ?? 1000;
    return new Promise<T>((resolve, reject) => {
      let done = false;
      let connected = false;
      const chunks: Buffer[] = [];
      let size = 0;
      const sock = net.connect({ host, port });
      let timer: NodeJS.Timeout;
      const finish = (err: HostAddinError | null, value?: T) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sock.destroy();
        if (err) reject(err);
        else resolve(value as T);
      };
      timer = setTimeout(() => finish(new HostAddinError("not_running", this.notRunning())), connectMs);
      sock.once("connect", () => {
        connected = true;
        clearTimeout(timer);
        timer = setTimeout(() => finish(new HostAddinError("timeout", `${this.spec.app} did not answer within ${Math.round(timeoutMs / 1000)} s. It may be busy (a dialog or a command is open), and it may still finish the request.`)), timeoutMs);
        const msg: Record<string, unknown> = { id: 1, method };
        if (params !== undefined) msg.params = params;
        const auth = this.token();
        if (auth) msg.auth = auth;
        sock.write(JSON.stringify(msg) + "\n");
      });
      sock.on("data", (b: Buffer) => {
        const nl = b.indexOf(0x0a);
        if (nl < 0) {
          chunks.push(b);
          size += b.length;
          if (size > MAX_LINE_BYTES) finish(new HostAddinError("protocol", `${this.spec.app} sent an answer larger than ${MAX_LINE_BYTES / 1048576} MB.`));
          return;
        }
        chunks.push(b.subarray(0, nl));
        let reply: { id?: unknown; result?: unknown; error?: { code?: number | string; error_code?: string; message?: string } | null };
        try {
          reply = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          finish(new HostAddinError("protocol", `Port ${port} did not answer with JSON: it is not the T3Lab ${this.spec.app} add-in.`));
          return;
        }
        if (reply.error && (reply.error.error_code === "unauthorized" || reply.error.code === -32001 || reply.error.code === "unauthorized"))
          finish(new HostAddinError("unauthorized", `The T3Lab ${this.spec.app} add-in refused the request: its auth token is missing or wrong (${String(reply.error.message ?? "unauthorized")}). Restart ${this.spec.app} so it writes its token, then try again. Nothing was run.`));
        else if (reply.error) finish(new HostAddinError("host_error", `${String(reply.error.message ?? `${this.spec.app} reported an error`)}${reply.error.error_code ? ` (${reply.error.error_code})` : ""}`));
        else finish(null, reply.result as T);
      });
      sock.on("error", (e: NodeJS.ErrnoException) => {
        finish(connected ? new HostAddinError("closed", `${this.spec.app} closed the connection: ${e.message}`) : new HostAddinError("not_running", this.notRunning()));
      });
      sock.on("close", () => finish(new HostAddinError(connected ? "closed" : "not_running", connected ? `${this.spec.app} closed the connection without answering (the add-in may be reloading, or ${this.spec.app} was closed).` : this.notRunning())));
    });
  }

  /** `health` of one port: the instance when our add-in answers there, else undefined. */
  async health(port: number): Promise<HostAddinInstance | undefined> {
    let h: Record<string, unknown>;
    try {
      h = await this.request<Record<string, unknown>>(port, "health", undefined, this.o.healthTimeoutMs ?? 2000);
    } catch {
      return undefined;
    }
    if (!h || typeof h !== "object" || h.app !== this.spec.healthApp) return undefined;
    const version = String(h.version ?? "");
    const hostVersion = h[this.spec.hostVersionKey] ?? h.revit ?? h.autocad;
    const doc = h[this.spec.documentKey] ?? h.active_document;
    // No `protocol` field: an add-in of protocol 0 (before auth).
    const protocol = typeof h.protocol === "number" && Number.isInteger(h.protocol) ? h.protocol : 0;
    const l = hostCompat(this.id);
    return {
      port,
      ...(typeof h.pid === "number" ? { pid: h.pid } : {}),
      version,
      ...(hostVersion !== undefined ? { hostVersion: String(hostVersion) } : {}),
      ...(typeof doc === "string" && doc ? { activeDocument: doc } : {}),
      protocol,
      // Protocol 1 answers `authorized`: false when our request had no token or a wrong one.
      ...(h.auth_required === true ? { authRequired: true, ...(h.authorized === false ? { authMissing: true } : {}) } : {}),
      // Optional features (health with the token): "dry_run" = review before apply
      // (docs/review-before-apply.md in thanhtranarch/t3lab_mcp-revit; 1.0.0 lists none).
      ...(Array.isArray(h.capabilities) ? { capabilities: h.capabilities.filter((c): c is string => typeof c === "string") } : {}),
      // Compatibility is the wire protocol; the version only has to be a real one, not older than minVersion.
      supported: hostAddinSupported(l, version) && hostAddinProtocolSupported(l, protocol),
    };
  }

  /** Every running instance, lowest port first (ports probed in parallel). */
  async scan(): Promise<HostAddinInstance[]> {
    const found = await Promise.all(this.probePorts().map((p) => this.health(p)));
    return found.filter((x): x is HostAddinInstance => !!x);
  }

  /**
   * The instance a call goes to: `port` when given (it must answer), the only one running, or an
   * error that lists them when several run and none was named.
   */
  async pick(port?: number): Promise<HostAddinInstance> {
    if (port !== undefined) {
      const i = isPyRevitPort(port) ? undefined : await this.health(port);
      if (!i) throw new HostAddinError("target", `No T3Lab ${this.spec.app} add-in answers on port ${port}. Call ${this.id}__status to see the running ones.`);
      return i;
    }
    const all = await this.scan();
    if (!all.length) throw new HostAddinError("not_running", this.notRunning());
    if (all.length > 1) throw new HostAddinError("target", `${all.length} ${this.spec.app} windows are running: ${all.map((i) => `port ${i.port}${i.activeDocument ? ` (${i.activeDocument})` : ""}`).join(", ")}. Pass instance with the port of the one to use.`);
    return all[0]!;
  }

  /** The add-in's tool list from one instance. */
  async listTools(port: number): Promise<WireTool[]> {
    const r = await this.request<{ tools?: WireTool[] }>(port, "tools/list", undefined, this.o.listTimeoutMs ?? 10_000);
    return Array.isArray(r?.tools) ? r.tools.filter((t) => t && typeof t.name === "string") : [];
  }

  /**
   * One tool call. An unsupported add-in version is refused before anything is sent. With `capability`,
   * an add-in whose health does not list it is refused too (code no_capability, nothing sent).
   * `lane`: the add-in's queue lane; "person" (default) for a chat, "auto" for a scheduled run, so a
   * person working in the host goes first (J.3.5).
   */
  async callTool(name: string, args: Record<string, unknown>, o: { port?: number; timeoutMs?: number; agent?: string; capability?: string; lane?: HostLane } = {}): Promise<WireCallResult & { instance: HostAddinInstance }> {
    const instance = await this.pick(o.port);
    if (!instance.supported) {
      const l = hostCompat(this.id);
      throw new HostAddinError("unsupported", `The T3Lab ${this.spec.app} add-in on port ${instance.port} is version ${instance.version || "unknown"} (wire protocol ${instance.protocol ?? 0}); this T3Lab Harness works with ${l.minVersion} or later and wire protocol ${l.minProtocol}–${l.maxProtocol}. Update the add-in (Connections → Design apps → Update), or update T3Lab Harness if the add-in speaks a newer protocol. Nothing was run.`);
    }
    if (o.capability && instance.supported && !instance.capabilities?.includes(o.capability)) {
      throw new HostAddinError("no_capability", `The T3Lab ${this.spec.app} add-in on port ${instance.port} (version ${instance.version || "unknown"}) does not offer "${o.capability}". Nothing was run.`);
    }
    if (instance.authMissing && !this.token()) throw new HostAddinError("unauthorized", `The T3Lab ${this.spec.app} add-in on port ${instance.port} requires its auth token, and its token file (%APPDATA%\\${this.spec.dataDir}\\${this.spec.tokenFile ?? "auth_token"}) could not be read. Restart ${this.spec.app} so the add-in writes it, then try again. Nothing was run.`);
    const queueWait = Math.max(5, Math.floor((o.timeoutMs ?? this.callTimeoutMs) / 1000) - 5);
    const client = o.agent ? { ...(this.o.client ?? { version: "", session: String(process.pid) }), name: o.agent.slice(0, 64) } : this.o.client;
    const params = { name, arguments: args, lane: o.lane ?? "person", queue_wait_s: Math.min(queueWait, 45), ...(client ? { client } : {}) };
    const r = await this.request<WireCallResult>(instance.port, "tools/call", params, o.timeoutMs ?? this.callTimeoutMs);
    return { ...(r ?? {}), instance };
  }
}

/** The text of an MCP result: its text blocks joined; images and other blocks named, not inlined (resultContent in tools/toolImages.ts keeps the images). */
export function resultText(r: WireCallResult): string {
  const parts: string[] = [];
  for (const b of r.content ?? []) {
    if (b.type === "text" && typeof b.text === "string") parts.push(b.text);
    else if (b.type === "image") parts.push(`[image ${b.mimeType ?? ""} returned by the add-in; not shown here]`);
    else parts.push(`[${b.type} block]`);
  }
  return parts.join("\n");
}

/** Parses the JSON text of a successful result, or throws with the add-in's message. */
export function resultJson<T = Record<string, unknown>>(r: WireCallResult): T {
  const text = resultText(r);
  if (r.isError) throw new HostAddinError("host_error", errorMessage(text));
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HostAddinError("protocol", `The add-in answered text, not JSON: ${text.slice(0, 200)}`);
  }
}

/** A readable message of an add-in error result ({"error_code", "message"} JSON or plain text). */
export function errorMessage(text: string): string {
  try {
    const j = JSON.parse(text) as { message?: string; error?: string; error_code?: string };
    const m = j.message ?? j.error;
    if (m) return j.error_code ? `${m} (${j.error_code})` : m;
  } catch {
    // plain text
  }
  return text;
}
