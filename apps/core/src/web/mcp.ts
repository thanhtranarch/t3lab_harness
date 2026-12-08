/**
 * The web connector's MCP endpoint (roadmap/f-web-chats.md F.4.1, F.4.2; task W06): the SDK's
 * Streamable HTTP transport, stateless and in JSON-answer mode (no SSE stream, no MCP session
 * id: the connection comes from the bearer token the listener already checked).
 *
 * - `tools/list`: `webExposedTools` of the ticked sets (at most 39) plus `harness_status`.
 * - `tools/call`: only a tool of that list, by its exact id, through `Runner.callTool` (caller
 *   "web"), so the permission engine, `webCallVerdict` and the chat events apply. The result goes
 *   through the secret masker, then `clipResult`, and never past the daily data limit.
 * - One `web_audit` row per request: never the arguments or the result text.
 *
 * Phase 1 (this task): the mode is always Read-only, whatever the settings or the grant say.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  WEB_LIMITS,
  WEB_STATUS_TOOL,
  clipResult,
  webExposedTools,
  webToolAnnotations,
  type ToolInfo,
  type ToolRisk,
  type ToolServerInfo,
  type WebAuditOutcome,
  type WebConnectorSettings,
  type WebMode,
} from "@t3lab/protocol";
import type { DirectCallInput } from "../orchestrator/runner.js";
import type { SecretMasker } from "../security/masker.js";
import type { WebGrantStore } from "./grants.js";
import type { WebAccess } from "./oauth.js";

/** The server name websites see in `initialize`. No vendor name, no product name of theirs. */
export const WEB_MCP_SERVER_NAME = "t3lab-harness";

/** The longest tool name we record in the audit for a call to a tool that is not offered. */
const MAX_AUDIT_TOOL_CHARS = 64;
/** Below this many characters left today, a call is refused instead of sending a stub. */
const MIN_DAILY_REMAINDER = 1_000;

export interface WebMcpDeps {
  /** The tool host: what exists (`list`) and whether Revit and AutoCAD are open (`serverInfo`). */
  tools: { list(): ToolInfo[]; serverInfo(): ToolServerInfo[] };
  /** `Runner.callTool`. */
  callTool: (input: DirectCallInput) => Promise<{ text: string; isError: boolean; durationMs: number; conversationId: string }>;
  /** The saved settings (`web-connector.json`). */
  settings: () => WebConnectorSettings;
  /** Audit rows and today's characters per connection. */
  store: WebGrantStore;
  /** The Core's secret masker: runs on every result before it leaves the PC. */
  masker?: SecretMasker;
  /** The name of a project, for `harness_status`. */
  projectName?: (projectId: string) => string | undefined;
  version: string;
  now?: () => number;
}

/** The MCP shape of one tool in `tools/list`. */
export interface WebMcpTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: { type: "object"; [k: string]: unknown };
  annotations: { title?: string; readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint: boolean };
}

/** The connector's mode in phase 1: always Read-only (W10 adds Ask, capped by `webMode`). */
export function webPhaseOneMode(): WebMode {
  return "read-only";
}

const STATUS_TOOL: WebMcpTool = {
  name: WEB_STATUS_TOOL,
  title: "T3Lab Harness status",
  description: "Shows the state of T3Lab Harness on the PC: the project this connector serves, its mode, and whether Revit and AutoCAD are open. Call it when a tool says Revit is not open.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { title: "T3Lab Harness status", readOnlyHint: true, openWorldHint: false },
};

/** The tools a website sees and may call: the ticked sets in the mode, then `harness_status`. */
export function webToolList(deps: Pick<WebMcpDeps, "tools" | "settings">): { tools: ToolInfo[]; omitted: string[]; mcp: WebMcpTool[] } {
  const s = deps.settings();
  const { tools, omitted } = webExposedTools(deps.tools.list(), s.toolSets, webPhaseOneMode());
  const mcp = tools.map((t): WebMcpTool => {
    const title = t.title ?? t.name;
    const schema = t.inputSchema && typeof t.inputSchema === "object" && (t.inputSchema as { type?: unknown }).type === "object" ? (t.inputSchema as WebMcpTool["inputSchema"]) : { type: "object" as const };
    return { name: t.id, title, description: t.description || title, inputSchema: schema, annotations: { title, ...webToolAnnotations(t.risk), openWorldHint: false } };
  });
  return { tools, omitted, mcp: [...mcp, STATUS_TOOL] };
}

const startOfLocalDay = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** `harness_status`, read part only (phase 1): the project, the mode, and which host apps are open. */
export function webStatusText(deps: Pick<WebMcpDeps, "tools" | "settings" | "projectName">): string {
  const s = deps.settings();
  const project = s.projectId ? (deps.projectName?.(s.projectId) ?? "(the chosen project no longer exists)") : "(none chosen: choose one in T3Lab Harness, Connections → Web chats)";
  const open = (id: string) => {
    const info = deps.tools.serverInfo().find((x) => x.id === id);
    return !!info && info.status === "ready" && (info.hosts ? info.hosts.length > 0 : info.toolCount > 0);
  };
  return [
    "T3Lab Harness is running on the PC.",
    `Project: ${project}`,
    "Mode: Read-only. Tools that change something are not offered.",
    `Revit: ${open("revit") ? "open" : "not open"}`,
    `AutoCAD: ${open("autocad") ? "open" : "not open"}`,
  ].join("\n");
}

type CallResult = { content: { type: "text"; text: string }[]; isError?: boolean };

/**
 * Serves one `/mcp` POST whose token the listener checked. `body` is the parsed JSON (one
 * JSON-RPC message: the listener refuses batches). Resolves when the answer is sent.
 */
export async function handleWebMcp(req: IncomingMessage, res: ServerResponse, body: unknown, access: WebAccess, address: string, deps: WebMcpDeps): Promise<void> {
  const now = deps.now ?? Date.now;
  const audit = (kind: "tools/list" | "tools/call" | "mcp", outcome: WebAuditOutcome, extra: { tool?: string; risk?: ToolRisk; durationMs?: number; chars?: number } = {}) =>
    deps.store.audit({ grantId: access.grantId, grantName: access.name, kind, outcome, address, ...extra }, now());

  const server = new Server({ name: WEB_MCP_SERVER_NAME, title: "T3Lab Harness", version: deps.version }, { capabilities: { tools: { listChanged: false } } });
  // Aborted when the website hangs up before the answer: the tool call stops too.
  const hangUp = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) hangUp.abort();
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { mcp } = webToolList(deps);
    audit("tools/list", "ok", { chars: JSON.stringify(mcp).length });
    return { tools: mcp };
  });

  server.setRequestHandler(CallToolRequestSchema, async (r, extra): Promise<CallResult> => {
    const t0 = Date.now();
    const name = r.params.name;
    const text = (s: string, isError = false): CallResult => ({ content: [{ type: "text", text: s }], ...(isError ? { isError: true } : {}) });

    if (name === WEB_STATUS_TOOL) {
      const out = webStatusText(deps);
      audit("tools/call", "ok", { tool: WEB_STATUS_TOOL, risk: "read", durationMs: Date.now() - t0, chars: out.length });
      return text(out);
    }
    // Only a tool `tools/list` offers, by its exact id: never a tool outside the sets, a write in
    // Read-only, a Hub, execute, network or Builder tool, whatever name the website sends.
    const tool = webToolList(deps).tools.find((t) => t.id === name);
    if (!tool) {
      const out = `The tool ${name.slice(0, MAX_AUDIT_TOOL_CHARS)} is not offered by this connector. Call tools/list for the tools you may use.`;
      audit("tools/call", "denied", { tool: name.slice(0, MAX_AUDIT_TOOL_CHARS), durationMs: Date.now() - t0, chars: out.length });
      return text(out, true);
    }
    const s = deps.settings();
    const daily = s.limits.dailyChars;
    const used = deps.store.usageSince(access.grantId, startOfLocalDay(now())).chars;
    const left = daily - used;
    if (left < MIN_DAILY_REMAINDER) {
      const out = `Daily data limit reached: this connection sent ${used.toLocaleString("en-US")} of ${daily.toLocaleString("en-US")} characters today. The user can raise the limit in T3Lab Harness (Connections → Web chats), or try again tomorrow.`;
      audit("tools/call", "denied", { tool: tool.id, risk: tool.risk, durationMs: Date.now() - t0, chars: 0 });
      return text(out, true);
    }

    const signal = AbortSignal.any([hangUp.signal, extra.signal]);
    let raw: { text: string; isError: boolean };
    try {
      raw = await deps.callTool({
        toolId: tool.id,
        args: r.params.arguments ?? {},
        ...(s.projectId ? { projectId: s.projectId } : {}),
        caller: "web",
        web: { grantId: access.grantId, name: access.name, mode: webPhaseOneMode() },
        signal,
      });
    } catch (err) {
      raw = { text: err instanceof Error ? err.message : String(err), isError: true };
    }
    // Masker first (a secret is never sent, even cut in half), then the size limits.
    const masked = deps.masker ? deps.masker.mask(raw.text) : raw.text;
    const out = clipResult(masked, Math.min(WEB_LIMITS.maxResultChars, left));
    const outcome: WebAuditOutcome = raw.isError ? (/^Not allowed:|^The user did not allow/.test(raw.text) ? "denied" : "error") : "ok";
    audit("tools/call", outcome, { tool: tool.id, risk: tool.risk, durationMs: Date.now() - t0, chars: out.length });
    return text(out, raw.isError);
  });

  const method = body && typeof body === "object" && !Array.isArray(body) ? (body as { method?: unknown }).method : undefined;
  if (method !== "tools/list" && method !== "tools/call") audit("mcp", "ok");

  // Stateless (no session id) and plain JSON answers (no SSE stream), as F.4.1 says.
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close().catch(() => {});
    void server.close().catch(() => {});
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
