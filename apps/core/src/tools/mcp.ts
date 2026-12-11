import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ErrorCode, McpError, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import type { McpOAuth } from "./mcpOAuth.js";
import { mcpToolRisk, toolOffered, type ToolRisk, type ToolServerInfo } from "@t3lab/protocol";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";
import { inheritedNetworkEnv, withNetworkEnv } from "../net/proxy.js";
import { childEnv } from "../security/childEnv.js";
import { HostAddinError, errorMessage, resultText, type WireCallResult } from "../hosts/client.js";
import { resultContent, type ResultBlock } from "./toolImages.js";
import { mcpPreviewDocument, mcpPreviewHost, parseHostStatus, STATUS_TOOLS, type McpHostStatus, type McpPreviewHost } from "../hosts/mcpPreview.js";
import { DRY_RUN, DRY_RUN_UNSUPPORTED, objectCount, parsePreview, PREVIEW_ARGS, previewRows, refusalCode, stagedAnswer, supportsPreview, withoutPreviewArgs } from "../hosts/preview.js";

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
  /** A `url` server the user signs in to with OAuth (mcpOAuth.ts). Without a token it waits in "Sign in needed". */
  oauth?: McpOAuth;
  /** Only these tools are offered (names or globs); empty or missing: all. Fewer tools also mean fewer tokens per request. */
  includeTools?: string[];
  /** These tools are never offered, even when includeTools lists them. */
  excludeTools?: string[];
  /** "untrusted": every tool asks, whatever its annotations, trustedReadTools or toolRisk say. */
  trust?: "untrusted";
}

/** The detail of a URL server that waits for the user to sign in. The UI shows a Sign in button for it. */
export const SIGN_IN_NEEDED = "Sign in needed";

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
  /** How long a host bridge's status call (`health` / `get_status`) may take. */
  statusTimeoutMs?: number;
  /** The largest single stdio message the connection accepts (bytes); tests lower it. */
  maxMessageBytes?: number;
}

/**
 * The largest single stdio message (one JSON line) the SDK's read buffer accepts. The SDK default is
 * 10 MB; one byte more and its transport clears the buffer and closes the connection, which fails the
 * call and restarts the server. 256 MB is far above any real tool result and still bounded.
 */
export const MCP_MAX_MESSAGE_BYTES = 256 * 1024 * 1024;

const DEFAULTS: Required<McpSupervisorOptions> = {
  backoffMs: [1000, 2000, 5000, 15000, 60000],
  maxRestarts: 5,
  windowMs: 10 * 60_000,
  pingEveryMs: 30_000,
  pingTimeoutMs: 10_000,
  waitReadyMs: 10_000,
  statusTimeoutMs: 10_000,
  maxMessageBytes: MCP_MAX_MESSAGE_BYTES,
};

const MAX_RESULT = 100_000;

const STDERR_LINES = 200;
const STDERR_LINE_CHARS = 500;
const INFO_STDERR_LINES = 20;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** An OAuth server has no token yet: nothing is sent until the user signs in. */
class NeedsSignIn extends Error {
  constructor() {
    super(SIGN_IN_NEEDED);
  }
}

/** A tools/call result as the SDK gives it. */
type CallResult = { content?: unknown[]; structuredContent?: unknown; isError?: boolean };

/** The result in the shape the host preview parsers read; structured content only becomes JSON text. */
function asWire(r: CallResult): WireCallResult {
  const content = (Array.isArray(r.content) ? r.content : []) as NonNullable<WireCallResult["content"]>;
  const hasText = content.some((b) => b.type === "text");
  return {
    content: !hasText && r.structuredContent !== undefined ? [...content, { type: "text", text: JSON.stringify(r.structuredContent) }] : content,
    ...(r.isError === true ? { isError: true } : {}),
  };
}

/**
 * One MCP server over stdio or HTTP, through the official SDK (section 6), kept alive: restarted when it exits or stops answering.
 *
 * A T3Lab host bridge that previews over MCP (SketchUp, Archicad, Tekla; hosts/mcpPreview.ts) also
 * gets review before apply: while its status tool lists "dry_run", a write tool whose schema lists
 * preview_token is `staged`, and a staged call (ctx.hostPreview) is sent with dry_run: true and its
 * change list staged in a change set. The Harness owns dry_run / preview_token on those tools: they
 * are not offered to the model and are taken out of its arguments, so they are never sent to a
 * bridge that did not say it can preview.
 */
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
  /** Set when the SDK's read buffer rejected a message that was too large (it then closes the connection). */
  private tooLarge: string | undefined;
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
  /** Set for a T3Lab host bridge with review before apply over MCP. */
  private readonly previewHost: McpPreviewHost | undefined;
  /** The bridge's last status answer (capabilities, open document). */
  private hostStatus: McpHostStatus | undefined;

  constructor(private readonly cfg: McpServerConfig, opts: McpSupervisorOptions = {}) {
    this.o = { ...DEFAULTS, ...opts };
    this.previewHost = mcpPreviewHost(cfg.id);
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

  /** Review before apply over MCP is on: a T3Lab host bridge whose last status answer lists "dry_run". */
  previewable(): boolean {
    return !!this.previewHost && !!this.hostStatus?.capabilities.includes(DRY_RUN);
  }

  listTools(): ToolDef[] {
    if (!this.previewHost) return this.tools;
    const on = this.previewable();
    const app = this.previewHost.app;
    return this.tools.map((t) => {
      if (!supportsPreview(t)) return t;
      // The Harness owns dry_run / preview_token on a host bridge: the model is never offered them.
      const schema = (t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} }) as { properties?: Record<string, unknown> };
      const properties = { ...(schema.properties ?? {}) };
      for (const k of PREVIEW_ARGS) delete properties[k];
      return {
        ...t,
        inputSchema: { ...schema, type: "object", properties },
        ...(on ? { staged: true, description: `${t.description || t.title || t.name}\n\nIn T3Lab Harness this tool does not change the ${app} model at once: the call is previewed (a dry run) and staged in a change set; the user reviews it and presses Apply.` } : {}),
      };
    });
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    // A tool left out by the server's tool filter is not offered, so it does not run either.
    if (!toolOffered(name, this.cfg)) return { text: `${this.label} does not offer the tool ${name} here (it is left out in the server's settings).`, isError: true };
    let a = (args ?? {}) as Record<string, unknown>;
    const host = this.previewHost;
    if (host) {
      const t = this.tools.find((x) => x.name === name);
      if (t && supportsPreview(t)) {
        // Never from the model: only the review step sends them, and only to a bridge that lists dry_run.
        a = withoutPreviewArgs(a);
        if (ctx.hostPreview) return this.previewCall(host, name, a, ctx);
      }
    }
    let res: CallResult;
    try {
      res = await this.raw(name, a, ctx.signal);
    } catch (err) {
      if (err instanceof HostAddinError) return { text: err.message, isError: true };
      throw err;
    }
    if (host && (STATUS_TOOLS as readonly string[]).includes(name) && !res.isError) this.hostStatus = parseHostStatus(asWire(res));
    const content = (res.content ?? []) as ResultBlock[];
    // Images go to the model with the result (toolImages.ts limits); an error result is its text only.
    const c = resultContent(content, this.label);
    const images = res.isError === true ? [] : c.images;
    let text = res.isError === true ? content.map((b) => (b.type === "text" ? (b.text ?? "") : `[${b.type}${b.mimeType ? ` ${b.mimeType}` : ""}]`)).join("\n") : c.text;
    if (!text && res.structuredContent) text = JSON.stringify(res.structuredContent);
    // Cut at the profile's toolResultChars (the call's own limit), never above the fixed ceiling.
    const max = ctx.maxResultChars && ctx.maxResultChars > 0 ? Math.min(ctx.maxResultChars, MAX_RESULT) : MAX_RESULT;
    if (text.length > max) text = `${text.slice(0, max)}\n… cut at ${max} of ${text.length} characters`;
    return { text, isError: res.isError === true, ...(images.length ? { images } : {}) };
  }

  /**
   * A call for the review step (a dry run, Apply with the token, Preview again), over this server's
   * own connection, so the bridge process that made a token also redeems it. With `capability`, the
   * bridge's status is read first and nothing is sent unless it lists it (HostAddinError no_capability).
   * A server that is not running: not_running (nothing sent); the connection lost: closed; no answer
   * in time: timeout (the last two: the call may have run).
   */
  async hostCall(name: string, args: Record<string, unknown>, o: { capability?: string; signal?: AbortSignal } = {}): Promise<WireCallResult> {
    if (o.capability) {
      if (this.status !== "ready" || !this.client) {
        const ok = await this.waitReady();
        if (!ok || !this.client) throw new HostAddinError("not_running", `${this.label} is not running${this.detail ? `: ${this.detail}` : ""}.`);
      }
      const s = await this.refreshHostStatus();
      if (!s?.capabilities.includes(o.capability)) {
        throw new HostAddinError("no_capability", `The ${this.label} bridge does not offer "${o.capability}"${s ? "" : " (its status could not be read)"}. Nothing was run.`);
      }
    }
    try {
      return asWire(await this.raw(name, args, o.signal));
    } catch (err) {
      if (err instanceof McpError && err.code === ErrorCode.RequestTimeout) throw new HostAddinError("timeout", `${this.label} did not answer ${name} in time: ${err.message}`);
      throw err;
    }
  }

  /** Reads the bridge's status again (capabilities and open document). */
  async refreshHostStatus(): Promise<McpHostStatus | undefined> {
    if (!this.previewHost) return undefined;
    if (this.status !== "ready" || !this.client) await this.waitReady();
    const client = this.client;
    if (!client) return undefined;
    const gen = this.gen;
    const s = await this.readStatus(client, this.tools);
    if (gen === this.gen) this.hostStatus = s;
    return s;
  }

  /** One tools/call on the live connection. Not running or a lost connection: HostAddinError. */
  private async raw(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallResult> {
    if (this.status !== "ready" || !this.client) {
      const ok = await this.waitReady();
      if (!ok || !this.client) throw new HostAddinError("not_running", `${this.label} is not running${this.detail ? `: ${this.detail}` : ""}${this.tailText(3)}`);
    }
    const client = this.client;
    try {
      return (await client.callTool({ name, arguments: args }, undefined, signal ? { signal } : {})) as CallResult;
    } catch (err) {
      if (signal?.aborted) throw err;
      // An answer of the server (bad arguments, a timeout) is for the caller; a lost connection also starts the server again.
      if (err instanceof McpError && err.code !== ErrorCode.ConnectionClosed) throw err;
      const why = message(err) + (this.tooLarge ? ` (${this.tooLarge}: the result was larger than ${Math.round(this.o.maxMessageBytes / 1024 / 1024)} MB; ask for less data, for example a filter or a page)` : "");
      this.tooLarge = undefined;
      if (client === this.client) this.lose(`The connection closed: ${why}`);
      throw new HostAddinError("closed", `${this.label} stopped while running ${name}: ${why}${this.tailText(3)}`);
    }
  }

  /** The status tool's answer; no status tool, an error or no answer in time: undefined (no capabilities). */
  private async readStatus(client: Client, tools: readonly ToolDef[]): Promise<McpHostStatus | undefined> {
    const name = STATUS_TOOLS.find((n) => tools.some((t) => t.name === n));
    if (!name) return undefined;
    try {
      const r = await client.callTool({ name, arguments: {} }, undefined, { timeout: this.o.statusTimeoutMs });
      return parseHostStatus(asWire(r as CallResult));
    } catch {
      return undefined;
    }
  }

  /**
   * A staged call (K.3): the same tool with dry_run: true, then a new change set with its rows. When
   * the bridge does not list dry_run (nothing is sent) or answers dry_run_unsupported (nothing ran),
   * the output says previewUnavailable, so the runner asks the user and calls the tool directly.
   */
  private async previewCall(host: McpPreviewHost, name: string, args: Record<string, unknown>, ctx: CallContext): Promise<ToolOutput> {
    const app = host.app;
    let r: WireCallResult;
    try {
      r = await this.hostCall(name, { ...args, dry_run: true }, { capability: DRY_RUN, ...(ctx.signal ? { signal: ctx.signal } : {}) });
    } catch (err) {
      if (err instanceof HostAddinError && err.code === "no_capability") return { text: `${err.message} The change was not previewed.`, isError: false, previewUnavailable: true };
      if (err instanceof HostAddinError) return { text: `${err.message} Nothing was staged.`, isError: true };
      throw err;
    }
    if (r.isError) {
      if (refusalCode(r) === DRY_RUN_UNSUPPORTED) return { text: `${errorMessage(resultText(r))} The change was not previewed.`, isError: false, previewUnavailable: true };
      return { text: `${errorMessage(resultText(r))}\nThe preview failed, so nothing was staged and the ${app} model is not changed.`, isError: true };
    }
    let p;
    try {
      p = parsePreview(r);
    } catch (err) {
      return { text: `${message(err).replace(/The Revit add-in/g, `The ${app} bridge`)} Check the model in ${app}: the bridge may have run ${name}. Nothing was staged.`, isError: true };
    }
    const document = mcpPreviewDocument(this.id, host, this.hostStatus);
    const rows = previewRows(p.changes, p.warnings);
    const set = ctx.hostPreview!.stage(document, {
      tool: name, args, token: p.token, canApply: p.canApply, changesTotal: p.changesTotal,
      ...(p.effects ? { effects: p.effects } : {}), warnings: p.warnings, errors: p.errors, previewedAt: new Date().toISOString(),
      fidelity: p.fidelity, via: "mcp", server: this.id,
    }, rows, host.target);
    const objects = objectCount(rows);
    const count = `${p.changesTotal} ${p.changesTotal === 1 ? "change" : "changes"} to ${objects} ${objects === 1 ? "object" : "objects"}`;
    const how = p.fidelity === "computed"
      ? `The ${app} bridge worked the change out from the current values without running it (computed: warnings ${app} raises only on a real run are not known), so the model is not changed yet.`
      : `The ${app} bridge ran it as a dry run and rolled it back, so the model is not changed yet.`;
    const head = p.canApply
      ? `Staged a preview of ${name} in "${document.title}": ${count}. ${how} The user reviews the change set and presses Apply, which runs ${name} once with these arguments (one undo step in ${app}). Until then, later calls do not see this change.`
      : `Previewed ${name} in "${document.title}": ${count}, but ${app} would not apply it as it is (see errors). The model is not changed. Fix the arguments and call ${name} again.`;
    return { text: stagedAnswer({ head, changeSetId: set.id, document: document.title, preview: p, rows, fidelity: true }), isError: false };
  }

  // --- connecting ---------------------------------------------------------------------------------

  private async connectOnce(): Promise<void> {
    const gen = ++this.gen;
    this.setStatus("starting");
    try {
      const client = this.cfg.url ? await this.connectHttp(this.cfg.url, gen) : await this.connectStdio(gen);
      const tools = await this.fetchTools(client);
      // A host bridge says in its status whether it can preview (K.3 rule 1).
      const hostStatus = this.previewHost ? await this.readStatus(client, tools) : undefined;
      if (gen !== this.gen) {
        await client.close().catch(() => {});
        return;
      }
      this.tools = tools;
      this.hostStatus = hostStatus;
      this.client = client;
      this.pingFails = 0;
      this.setStatus("ready");
      this.startPings(gen);
    } catch (err) {
      if (gen !== this.gen) return;
      await this.closeCurrent();
      if (this.cfg.oauth && (err instanceof UnauthorizedError || err instanceof NeedsSignIn)) {
        // Restarting cannot help: the user signs in (signIn()), which connects again.
        this.lastError = undefined;
        this.setStatus("error", `${SIGN_IN_NEEDED}: sign in to ${this.label} with your account.`);
        this.flush(false);
        return;
      }
      this.lastError = message(err);
      this.setStatus("error", `${this.lastError}${this.tailText(3)}`);
      this.scheduleRestart();
    }
  }

  /** True while an OAuth server waits for the user to sign in. */
  needsSignIn(): boolean {
    return !!this.cfg.oauth && this.status === "error" && !!this.detail?.startsWith(SIGN_IN_NEEDED);
  }

  /** Opens the browser for the server's sign-in, waits for it, then connects again. */
  async signIn(): Promise<void> {
    if (!this.cfg.oauth) throw new Error(`${this.label} does not use a sign-in.`);
    await this.cfg.oauth.signIn();
    await this.restart();
  }

  /** Forgets the tokens and disconnects; the server then waits for a sign-in. */
  async signOut(): Promise<void> {
    if (!this.cfg.oauth) return;
    this.cfg.oauth.signOut();
    await this.restart();
  }

  private newClient(gen: number): Client {
    const client = new Client({ name: "t3lab-harness", version: "0.1.0" });
    client.onclose = () => this.onClosed(gen);
    client.onerror = (err) => {
      if (gen === this.gen) {
        this.lastError = message(err);
        if (/ReadBuffer exceeded/.test(this.lastError)) this.tooLarge = this.lastError;
      }
    };
    client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
      if (gen !== this.gen) return;
      try {
        const tools = await this.fetchTools(client);
        if (gen === this.gen) this.tools = tools;
        if (this.previewHost) {
          const s = await this.readStatus(client, tools);
          if (gen === this.gen) this.hostStatus = s;
        }
      } catch {
        // Kept as it was; the next ping or call finds a dead server.
      }
    });
    return client;
  }

  private async fetchTools(client: Client): Promise<ToolDef[]> {
    const listed = (await client.listTools()).tools.filter((t) => toolOffered(t.name, this.cfg));
    const untrusted = this.cfg.trust === "untrusted";
    // An untrusted server's own claims (readOnlyHint) and the read list do not make a tool run without asking.
    const trusted = new Set(untrusted ? [] : (this.cfg.trustedReadTools ?? []));
    const asks = (r: ToolRisk): ToolRisk => (untrusted && r === "read" ? "write" : r);
    return listed.map((t) => ({
      name: t.name,
      ...(t.annotations?.title ? { title: t.annotations.title } : {}),
      description: t.description ?? "",
      inputSchema: t.inputSchema,
      // Risk from the annotations (9.3); without them the conservative default "write" (asks). The user's trust list and toolRisk win.
      // A server that uses the internet (catalogue network: internet): its read-only tools are class network, unless a tool says openWorldHint: false.
      risk: asks(((base, override) => (!override && this.cfg.openWorldAsks && base === "read" && t.annotations?.openWorldHint !== false ? "network" : base))(
        mcpToolRisk(t.annotations, this.cfg.toolRisk?.[t.name] ?? (trusted.has(t.name) ? "read" : undefined)),
        this.cfg.toolRisk?.[t.name] ?? (trusted.has(t.name) ? "read" : undefined),
      )),
      // No annotations and no class from the user: the tool asks in Ask mode (9.3).
      ...(!t.annotations && !this.cfg.toolRisk?.[t.name] && !trusted.has(t.name) ? { unannotated: true } : {}),
      ...(untrusted ? { untrusted: true } : {}),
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
      maxBufferSize: this.o.maxMessageBytes,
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
    const oauth = this.cfg.oauth;
    if (oauth && oauth.state !== "signed_in") throw new NeedsSignIn();
    // The provider adds the token and refreshes it; it never opens the browser here (only signIn() does).
    const opts = { ...(requestInit ? { requestInit } : {}), ...(oauth ? { authProvider: oauth.provider } : {}) };
    try {
      const transport = new StreamableHTTPClientTransport(target, opts);
      this.transport = transport;
      const client = this.newClient(gen);
      await client.connect(transport);
      return client;
    } catch (first) {
      await this.transport?.close().catch(() => {});
      if (first instanceof UnauthorizedError) throw first;
      const transport = new SSEClientTransport(target, opts);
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
