import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { mcpToolRisk, type ToolRisk, type ToolServerInfo } from "@t3lab/protocol";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";
import { inheritedNetworkEnv, withNetworkEnv } from "../net/proxy.js";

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

const MAX_RESULT = 100_000;

/** One MCP server over stdio, through the official SDK (section 6). */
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

  constructor(private readonly cfg: McpServerConfig) {}

  get id(): string {
    return this.cfg.id;
  }
  get label(): string {
    return this.cfg.label ?? this.cfg.id;
  }

  async start(): Promise<void> {
    this.status = "starting";
    try {
      const client = this.cfg.url ? await this.connectHttp(this.cfg.url) : await this.connectStdio();
      const { tools } = await client.listTools();
      const trusted = new Set(this.cfg.trustedReadTools ?? []);
      this.tools = tools.map((t) => ({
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
        // No annotations and no class from the user: it always asks, also in Auto-approve (9.3).
        ...(!t.annotations && !this.cfg.toolRisk?.[t.name] && !trusted.has(t.name) ? { unannotated: true } : {}),
      }));
      this.client = client;
      this.status = "ready";
      this.detail = undefined;
    } catch (err) {
      this.status = "error";
      this.detail = err instanceof Error ? err.message : String(err);
    }
  }

  private async connectStdio(): Promise<Client> {
    const transport = new StdioClientTransport({
      command: this.cfg.command,
      ...(this.cfg.args ? { args: this.cfg.args } : {}),
      // With env, the whole environment plus the server's own; without, the SDK's short default list.
      // Either way the proxy and certificate settings in force (Settings → Network) are added.
      env: this.cfg.env
        ? { ...withNetworkEnv(process.env as Record<string, string>), ...this.cfg.env }
        : withNetworkEnv({ ...getDefaultEnvironment(), ...inheritedNetworkEnv(process.env) }),
      ...(this.cfg.cwd ? { cwd: this.cfg.cwd } : {}),
      stderr: "pipe",
    });
    this.transport = transport;
    const client = new Client({ name: "t3lab-harness", version: "0.1.0" });
    await client.connect(transport);
    return client;
  }

  /** Streamable HTTP (MCP 2025-03-26 and later); older servers that only speak SSE get the SSE transport. */
  private async connectHttp(url: string): Promise<Client> {
    const requestInit = this.cfg.headers && Object.keys(this.cfg.headers).length ? { headers: this.cfg.headers } : undefined;
    const target = new URL(url);
    try {
      const transport = new StreamableHTTPClientTransport(target, requestInit ? { requestInit } : {});
      this.transport = transport;
      const client = new Client({ name: "t3lab-harness", version: "0.1.0" });
      await client.connect(transport);
      return client;
    } catch (first) {
      await this.transport?.close().catch(() => {});
      const transport = new SSEClientTransport(target, requestInit ? { requestInit } : {});
      this.transport = transport;
      const client = new Client({ name: "t3lab-harness", version: "0.1.0" });
      try {
        await client.connect(transport);
      } catch {
        throw first;
      }
      return client;
    }
  }

  async stop(): Promise<void> {
    await this.client?.close().catch(() => {});
    await this.transport?.close().catch(() => {});
    this.client = undefined;
    this.transport = undefined;
    this.status = "stopped";
  }

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: this.status, ...(this.detail ? { detail: this.detail } : {}), toolCount: this.tools.length };
  }

  listTools(): ToolDef[] {
    return this.tools;
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (!this.client) return { text: `${this.label} is not running`, isError: true };
    const res = await this.client.callTool({ name, arguments: (args ?? {}) as Record<string, unknown> }, undefined, ctx.signal ? { signal: ctx.signal } : {});
    const content = (res.content ?? []) as { type: string; text?: string; mimeType?: string }[];
    let text = content.map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type}${c.mimeType ? ` ${c.mimeType}` : ""}]`)).join("\n");
    if (!text && res.structuredContent) text = JSON.stringify(res.structuredContent);
    if (text.length > MAX_RESULT) text = `${text.slice(0, MAX_RESULT)}\n… cut at ${MAX_RESULT} characters`;
    return { text, isError: res.isError === true };
  }
}
