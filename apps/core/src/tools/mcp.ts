import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ErrorCode, McpError, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { mcpToolRisk, type ToolRisk, type ToolServerInfo } from "@t3lab/protocol";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";
import { inheritedNetworkEnv, withNetworkEnv } from "../net/proxy.js";
import { childEnv } from "../security/childEnv.js";

export interface McpServerConfig {
  id: string;
  label?: string;
  /** A program that speaks MCP over stdio; empty when `url` is set. */
  command: string;
  /** Or an MCP server over HTTP: Streamable HTTP first, SSE as a fallback. */
  url?: string;
  /** HTTP headers for `url`, e.g. Authorization. */
  headers?: Record<string, string>;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  /** Tools listed here never ask, even if the server does not mark them read-only. */
  trustedReadTools?: string[];
  /** The user's risk class per tool name (9.3: "guessed and editable for unknown servers"). */
  toolRisk?: Record<string, ToolRisk>;
  /** The server uses the internet: its tools ask, even read-only ones, unless a tool says openWorldHint: false (MCP default is true). */
  openWorldAsks?: boolean;
}

/** How the server is kept alive. Tests shorten the times. */
export interface McpSupervisorOptions {
  /** Waits before the 1st, 2nd, … restart; the last one repeats. */
  backoffMs?: number[];
  /** More restarts than this within `windowMs` and the server is left stopped. */
  maxRestarts?: number;
  windowMs?: number;
  /** A ping this often while ready; 0 turns pings off. Two in a row without an answer restart the server. */
  pingEveryMs?: number;
  pingTimeoutMs?: number;
  /** How long a call waits for a server that is starting again. */
  waitReadyMs?: number;
}

const DEFAULTS: Required<McpSupervisorOptions> = {
  backoffMs: [1000, 2000, 5000, 15000, 60000],
  maxRestarts: 5,
  windowMs: 10 * 60_000,
  pingEveryMs: 30_000,
  pingTimeoutMs: 10_000,
  waitReadyMs: 10_000,
};

const MAX_RESULT = 100_000;
const STDERR_LINES = 200;
const STDERR_LINE_CHARS = 500;
const INFO_STDERR_LINES = 20;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One MCP server over stdio or HTTP, through the official SDK (section 6), kept alive: restarted when it exits or stops answering. */
export class McpStdioServer implements ToolServer {
  get kind(): "mcp-stdio" | "mcp-http" {
    return this.cfg.url ? "mcp-http" : "mcp-stdio";
  }
  private client: Client | undefined;
  /** Kept so stop() also ends a process that never finished the handshake. */
  private transport: Transport | undefined;
  private tools: ToolDef[] = [];
  private status: ToolServerInfo["status"] = "stopped";
  private detail: string | undefined;
  private readonly o: Required<McpSupervisorOptions>;

  /** Counts connection attempts: events of an older connection are ignored. */
  private gen = 0;
  /** stop() was called (or start() has not): nothing is restarted. A server the user turned off is stopped and removed, so it stays off. */
  private stopRequested = true;
  private gaveUp = false;
  private restarts = 0;
  private sinceMs = Date.now();
  private lastError: string | undefined;
  private pingMs: number | undefined;
  private pingFails = 0;
  private pinging = false;
  private restartTimer: NodeJS.Timeout | undefined;
  private pingTimer: NodeJS.Timeout | undefined;
  /** Times of the restarts within the window. */
  private attempts: number[] = [];
  private waiters: ((ok: boolean) => void)[] = [];
  private errLines: string[] = [];
  private errPartial = "";

  constructor(private readonly cfg: McpServerConfig, opts: McpSupervisorOptions = {}) {
    this.o = { ...DEFAULTS, ...opts };
  }

  get id(): string {
    return this.cfg.id;
  }
  get label(): string {
    return this.cfg.label ?? this.cfg.id;
  }

  async start(): Promise<void> {
    this.stopRequested = false;
    this.gaveUp = false;
    this.attempts = [];
    this.clearTimers();
    await this.connectOnce();
  }

  /** Stops the server and starts it again, also one that gave up. */
  async restart(): Promise<void> {
    await this.shutdown();
    this.stopRequested = false;
    this.gaveUp = false;
    this.attempts = [];
    this.restarts++;
    await this.connectOnce();
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    await this.shutdown();
    this.setStatus("stopped");
    this.flush(false);
  }

  info(): ToolServerInfo {
    const tail = this.stderrTail(INFO_STDERR_LINES);
    return {
      id: this.id,
      label: this.label,
      kind: this.kind,
      status: this.status,
      ...(this.detail ? { detail: this.detail } : {}),
      toolCount: this.tools.length,
      restarts: this.restarts,
      since: new Date(this.sinceMs).toISOString(),
      ...(this.lastError ? { lastError: this.lastError } : {}),
      ...(this.pingMs !== undefined ? { pingMs: this.pingMs } : {}),
      ...(tail.length ? { stderrTail: tail } : {}),
    };
  }

  listTools(): ToolDef[] {
    return this.tools;
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (this.status !== "ready" || !this.client) {
      const ok = await this.waitReady();
      if (!ok || !this.client) return { text: `${this.label} is not running${this.detail ? `: ${this.detail}` : ""}${this.tailText(3)}`, isError: true };
    }
    const client = this.client;
    let res;
    try {
      res = await client.callTool({ name, arguments: (args ?? {}) as Record<string, unknown> }, undefined, ctx.signal ? { signal: ctx.signal } : {});
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
      // An answer of the server (bad arguments, a timeout) is for the caller; a lost connection also starts the server again.
      if (err instanceof McpError && err.code !== ErrorCode.ConnectionClosed) throw err;
      const why = message(err);
      if (client === this.client) this.lose(`The connection closed: ${why}`);
      return { text: `${this.label} stopped while running ${name}: ${why}${this.tailText(3)}`, isError: true };
    }
    const content = (res.content ?? []) as { type: string; text?: string; mimeType?: string }[];
    let text = content.map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type}${c.mimeType ? ` ${c.mimeType}` : ""}]`)).join("\n");
    if (!text && res.structuredContent) text = JSON.stringify(res.structuredContent);
    if (text.length > MAX_RESULT) text = `${text.slice(0, MAX_RESULT)}\n… cut at ${MAX_RESULT} characters`;
    return { text, isError: res.isError === true };
  }

  // --- connecting ---------------------------------------------------------------------------------

  private async connectOnce(): Promise<void> {
    const gen = ++this.gen;
    this.setStatus("starting");
    try {
      const client = this.cfg.url ? await this.connectHttp(this.cfg.url, gen) : await this.connectStdio(gen);
      const tools = await this.fetchTools(client);
      if (gen !== this.gen) {
        await client.close().catch(() => {});
        return;
      }
      this.tools = tools;
      this.client = client;
      this.pingFails = 0;
      this.setStatus("ready");
      this.startPings(gen);
    } catch (err) {
      if (gen !== this.gen) return;
      await this.closeCurrent();
      this.lastError = message(err);
      this.setStatus("error", `${this.lastError}${this.tailText(3)}`);
      this.scheduleRestart();
    }
  }

  private newClient(gen: number): Client {
    const client = new Client({ name: "t3lab-harness", version: "0.1.0" });
    client.onclose = () => this.onClosed(gen);
    client.onerror = (err) => {
      if (gen === this.gen) this.lastError = message(err);
    };
    client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
      if (gen !== this.gen) return;
      try {
        const tools = await this.fetchTools(client);
        if (gen === this.gen) this.tools = tools;
      } catch {
        // Kept as it was; the next ping or call finds a dead server.
      }
    });
    return client;
  }

  private async fetchTools(client: Client): Promise<ToolDef[]> {
    const { tools } = await client.listTools();
    const trusted = new Set(this.cfg.trustedReadTools ?? []);
    return tools.map((t) => ({
      name: t.name,
      ...(t.annotations?.title ? { title: t.annotations.title } : {}),
      description: t.description ?? "",
      inputSchema: t.inputSchema,
      // Risk from the annotations (9.3); without them the conservative default "write" (asks). The user's trust list and toolRisk win.
      // A server that uses the internet (catalogue network: internet): its read-only tools are class network, unless a tool says openWorldHint: false.
      risk: ((base, override) => (!override && this.cfg.openWorldAsks && base === "read" && t.annotations?.openWorldHint !== false ? "network" : base))(
        mcpToolRisk(t.annotations, this.cfg.toolRisk?.[t.name] ?? (trusted.has(t.name) ? "read" : undefined)),
        this.cfg.toolRisk?.[t.name] ?? (trusted.has(t.name) ? "read" : undefined),
      ),
      // No annotations and no class from the user: the tool asks in Ask mode (9.3).
      ...(!t.annotations && !this.cfg.toolRisk?.[t.name] && !trusted.has(t.name) ? { unannotated: true } : {}),
    }));
  }

  private async connectStdio(gen: number): Promise<Client> {
    const transport = new StdioClientTransport({
      command: this.cfg.command,
      ...(this.cfg.args ? { args: this.cfg.args } : {}),
      // With env, the whole environment (without secret-looking variables) plus the server's own; without, the SDK's short default list.
      // Either way the proxy and certificate settings in force (Settings → Network) are added.
      env: (this.cfg.env
        ? childEnv(withNetworkEnv(process.env as Record<string, string>), this.cfg.env)
        : withNetworkEnv({ ...getDefaultEnvironment(), ...inheritedNetworkEnv(process.env) })) as Record<string, string>,
      ...(this.cfg.cwd ? { cwd: this.cfg.cwd } : {}),
      stderr: "pipe",
    });
    this.transport = transport;
    // Always read: a pipe nobody reads fills up and the server blocks on its next write.
    transport.stderr?.on("data", (chunk: Buffer | string) => this.pushStderr(chunk));
    const client = this.newClient(gen);
    await client.connect(transport);
    return client;
  }

  /** Streamable HTTP (MCP 2025-03-26 and later); older servers that only speak SSE get the SSE transport. */
  private async connectHttp(url: string, gen: number): Promise<Client> {
    const requestInit = this.cfg.headers && Object.keys(this.cfg.headers).length ? { headers: this.cfg.headers } : undefined;
    const target = new URL(url);
    try {
      const transport = new StreamableHTTPClientTransport(target, requestInit ? { requestInit } : {});
      this.transport = transport;
      const client = this.newClient(gen);
      await client.connect(transport);
      return client;
    } catch (first) {
      await this.transport?.close().catch(() => {});
      const transport = new SSEClientTransport(target, requestInit ? { requestInit } : {});
      this.transport = transport;
      const client = this.newClient(gen);
      try {
        await client.connect(transport);
      } catch {
        throw first;
      }
      return client;
    }
  }

  // --- keeping it alive ---------------------------------------------------------------------------

  /** The connection ended without stop() asking for it. */
  private onClosed(gen: number): void {
    // While starting, connectOnce sees the failure itself.
    if (gen !== this.gen || this.stopRequested || this.status === "starting") return;
    this.lose("The server exited");
  }

  /** The connection is gone or useless: drop it and start the server again after a wait. */
  private lose(why: string): void {
    if (this.stopRequested) return;
    this.gen++;
    void this.closeCurrent();
    this.lastError = why;
    this.setStatus("error", `${why}${this.tailText(3)}`);
    this.scheduleRestart();
  }

  private scheduleRestart(): void {
    if (this.stopRequested || this.restartTimer) return;
    const now = Date.now();
    this.attempts = this.attempts.filter((t) => now - t < this.o.windowMs);
    if (this.attempts.length >= this.o.maxRestarts) {
      this.gaveUp = true;
      this.setStatus("error", `Stopped restarting after ${this.o.maxRestarts} restarts in ${Math.round(this.o.windowMs / 60_000)} minutes. Last error: ${this.lastError ?? "unknown"}${this.tailText(3)}`);
      this.flush(false);
      return;
    }
    this.attempts.push(now);
    const delay = this.o.backoffMs[Math.min(this.attempts.length - 1, this.o.backoffMs.length - 1)] ?? 1000;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      if (this.stopRequested) return;
      this.restarts++;
      void this.connectOnce();
    }, delay);
    this.restartTimer.unref();
  }

  private startPings(gen: number): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = undefined;
    if (this.o.pingEveryMs <= 0) return;
    this.pingTimer = setInterval(() => void this.ping(gen), this.o.pingEveryMs);
    this.pingTimer.unref();
  }

  private async ping(gen: number): Promise<void> {
    const client = this.client;
    if (gen !== this.gen || this.status !== "ready" || !client || this.pinging) return;
    this.pinging = true;
    const t0 = Date.now();
    try {
      await client.ping({ timeout: this.o.pingTimeoutMs });
      this.pingMs = Date.now() - t0;
      this.pingFails = 0;
    } catch (err) {
      if (gen !== this.gen) return;
      this.pingFails++;
      this.lastError = `Ping failed: ${message(err)}`;
      if (this.pingFails >= 2) this.lose("The server stopped answering pings");
    } finally {
      this.pinging = false;
    }
  }

  /** Waits for a server that is starting again, at most `waitReadyMs`. */
  private waitReady(): Promise<boolean> {
    if (this.status === "ready") return Promise.resolve(true);
    if (this.stopRequested || this.gaveUp || this.status === "stopped") return Promise.resolve(false);
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(timer);
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), this.o.waitReadyMs);
      timer.unref();
      this.waiters.push(done);
    });
  }

  private flush(ok: boolean): void {
    for (const w of [...this.waiters]) w(ok);
  }

  private setStatus(status: ToolServerInfo["status"], detail?: string): void {
    if (status !== this.status) this.sinceMs = Date.now();
    this.status = status;
    this.detail = detail;
    if (status === "ready") this.flush(true);
  }

  private clearTimers(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.restartTimer = undefined;
    this.pingTimer = undefined;
  }

  private async shutdown(): Promise<void> {
    this.gen++;
    this.clearTimers();
    await this.closeCurrent();
  }

  private async closeCurrent(): Promise<void> {
    const client = this.client;
    const transport = this.transport;
    this.client = undefined;
    this.transport = undefined;
    await client?.close().catch(() => {});
    await transport?.close().catch(() => {});
  }

  // --- stderr -------------------------------------------------------------------------------------

  private pushStderr(chunk: Buffer | string): void {
    const parts = (this.errPartial + String(chunk)).split(/\r?\n/);
    this.errPartial = (parts.pop() ?? "").slice(0, STDERR_LINE_CHARS);
    for (const line of parts) {
      if (line) this.errLines.push(line.slice(0, STDERR_LINE_CHARS));
    }
    if (this.errLines.length > STDERR_LINES) this.errLines.splice(0, this.errLines.length - STDERR_LINES);
  }

  private stderrTail(n: number): string[] {
    return [...this.errLines, ...(this.errPartial ? [this.errPartial] : [])].slice(-n);
  }

  private tailText(n: number): string {
    const tail = this.stderrTail(n);
    return tail.length ? `\nstderr:\n${tail.join("\n")}` : "";
  }
}
