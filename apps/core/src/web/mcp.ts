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
 * The mode (W10): the connection's mode, capped by the connector's mode and by the user's default
 * mode and the IT policy's maxMode (`webMode`). In Read-only only reads are offered. In Ask the
 * write tools of the "Changes" set that stage are offered too: each call waits for Allow once /
 * Deny in T3Lab Harness (never Auto-approve, never a stored rule), is only staged, and after
 * 100 seconds without an answer returns the "waiting" text. `harness_status` lists what waits and
 * the open change sets of this connection.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  WEB_LIMITS,
  WEB_STATUS_TOOL,
  clipResult,
  minWebMode,
  webExposedTools,
  webToolAnnotations,
  type ChangeSet,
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
import type { WebWriteEntry, WebWriteTracker } from "./writes.js";

/** The server name websites see in `initialize`. No vendor name, no product name of theirs. */
export const WEB_MCP_SERVER_NAME = "t3lab-harness";

/** The longest tool name we record in the audit for a call to a tool that is not offered. */
const MAX_AUDIT_TOOL_CHARS = 64;
/** Below this many characters left today, a call is refused instead of sending a stub. */
const MIN_DAILY_REMAINDER = 1_000;

export interface WebMcpDeps {
  /** The tool host: what exists (`list`) and whether Revit and AutoCAD are open (`serverInfo`). */
  tools: { list(): ToolInfo[]; serverInfo(): ToolServerInfo[] };
  /** `Runner.callTool`. `waiting`: a write that no one approved within 100 seconds. */
  callTool: (input: DirectCallInput) => Promise<{ text: string; isError: boolean; durationMs: number; conversationId: string; waiting?: boolean }>;
  /** The saved settings (`web-connector.json`). */
  settings: () => WebConnectorSettings;
  /** Audit rows and today's characters per connection. */
  store: WebGrantStore;
  /** The Core's secret masker: runs on every result before it leaves the PC. */
  masker?: SecretMasker;
  /** The name of a project, for `harness_status`. */
  projectName?: (projectId: string) => string | undefined;
  /**
   * The mode the user's default mode and the IT policy's maxMode allow (`webMode`). Left out:
   * Read-only (writes need the Core to say they may run).
   */
  capMode?: (mode: WebMode) => WebMode;
  /** Change sets are on in this Core: web writes can be staged. Without them no write is offered. */
  canStage?: () => boolean;
  /** The Runner's web writes, for `harness_status`. */
  writes?: Pick<WebWriteTracker, "forGrant">;
  /** The open change sets of one connection's "Web · <name>" chat, for `harness_status`. */
  openChangeSets?: (projectId: string, connectionName: string) => ChangeSet[];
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

/**
 * The mode the connector runs in: its own mode, capped by the user's default mode and the IT
 * policy (`capMode`), and Read-only when writes cannot be staged. For a connection, its own mode
 * caps it too. Never looser than Ask.
 */
export function webEffectiveMode(deps: Pick<WebMcpDeps, "settings" | "capMode" | "canStage">, grantMode?: WebMode): WebMode {
  let m = deps.settings().mode;
  if (grantMode) m = minWebMode(m, grantMode);
  if (!deps.capMode || !deps.canStage?.()) return "read-only";
  return minWebMode(m, deps.capMode(m));
}

const STATUS_TOOL: WebMcpTool = {
  name: WEB_STATUS_TOOL,
  title: "T3Lab Harness status",
  description: "Shows the state of T3Lab Harness on the PC: the project this connector serves, its mode, whether Revit and AutoCAD are open, the changes of this connection that wait for the user's approval, and its open change sets. Call it when a tool says Revit is not open, or after a change answered that it waits for approval.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { title: "T3Lab Harness status", readOnlyHint: true, openWorldHint: false },
};

/** The tools a website sees and may call: the ticked sets in the mode, then `harness_status`. */
export function webToolList(deps: Pick<WebMcpDeps, "tools" | "settings" | "capMode" | "canStage">, grantMode?: WebMode): { tools: ToolInfo[]; omitted: string[]; mcp: WebMcpTool[]; mode: WebMode } {
  const s = deps.settings();
  const mode = webEffectiveMode(deps, grantMode);
  const { tools, omitted } = webExposedTools(deps.tools.list(), s.toolSets, mode);
  const mcp = tools.map((t): WebMcpTool => {
    const title = t.title ?? t.name;
    const schema = t.inputSchema && typeof t.inputSchema === "object" && (t.inputSchema as { type?: unknown }).type === "object" ? (t.inputSchema as WebMcpTool["inputSchema"]) : { type: "object" as const };
    return { name: t.id, title, description: t.description || title, inputSchema: schema, annotations: { title, ...webToolAnnotations(t.risk), openWorldHint: false } };
  });
  return { tools, omitted, mcp: [...mcp, STATUS_TOOL], mode };
}

const startOfLocalDay = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const hhmm = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)} UTC`;

const WRITE_STATE: Record<WebWriteEntry["state"], string> = {
  waiting: "waits for the user's approval",
  running: "allowed, being staged",
  staged: "staged",
  denied: "denied by the user (or ended: the connection was revoked or the connector turned off)",
  failed: "failed; nothing was staged",
};

/**
 * `harness_status`: the project, the mode, which host apps are open and, for this connection, the
 * changes that wait for approval, the last ones that ended, and its open change sets. There is no
 * tool to apply or discard: only the user can, in T3Lab Harness.
 */
export function webStatusText(deps: Pick<WebMcpDeps, "tools" | "settings" | "projectName" | "capMode" | "canStage" | "writes" | "openChangeSets">, access?: Pick<WebAccess, "grantId" | "name" | "mode">): string {
  const s = deps.settings();
  const project = s.projectId ? (deps.projectName?.(s.projectId) ?? "(the chosen project no longer exists)") : "(none chosen: choose one in T3Lab Harness, Connections → Desktop remote)";
  const open = (id: string) => {
    const info = deps.tools.serverInfo().find((x) => x.id === id);
    return !!info && info.status === "ready" && (info.hosts ? info.hosts.length > 0 : info.toolCount > 0);
  };
  const mode = webEffectiveMode(deps, access?.mode);
  const lines = [
    "T3Lab Harness is running on the PC.",
    `Project: ${project}`,
    mode === "ask"
      ? "Mode: Ask. A change waits for the user's approval in T3Lab Harness, then is only staged in a change set. Nothing changes until the user presses Apply there; you cannot apply or discard."
      : "Mode: Read-only. Tools that change something are not offered.",
    `Revit: ${open("revit") ? "open" : "not open"}`,
    `AutoCAD: ${open("autocad") ? "open" : "not open"}`,
  ];
  if (access && deps.writes) {
    const w = deps.writes.forGrant(access.grantId);
    const waiting = w.open.filter((e) => e.state === "waiting");
    lines.push(`Waiting for approval: ${waiting.length ? waiting.map((e) => `request ${e.requestId ?? e.id} (${e.toolId}, since ${hhmm(e.startedAt)})`).join("; ") : "none"}`);
    const running = w.open.filter((e) => e.state === "running");
    if (running.length) lines.push(`Being staged: ${running.map((e) => `${e.toolId}${e.requestId ? ` (request ${e.requestId})` : ""}`).join("; ")}`);
    if (w.finished.length) {
      lines.push("Last changes:");
      for (const e of w.finished) lines.push(`- ${e.requestId ? `request ${e.requestId}` : e.id}: ${e.toolId}, ${WRITE_STATE[e.state]}${e.changeSetId ? ` in change set ${e.changeSetId}` : ""} (${hhmm(e.finishedAt ?? e.startedAt)})`);
    }
  }
  if (access && s.projectId && deps.openChangeSets) {
    const sets = deps.openChangeSets(s.projectId, access.name);
    lines.push(`Open change sets of this connection: ${sets.length ? "" : "none"}`.trimEnd());
    for (const c of sets) {
      const where = c.document?.title ? ` in ${c.document.title}` : "";
      lines.push(`- ${c.id}: ${c.target}${where}, ${c.items.length} ${c.items.length === 1 ? "item" : "items"}, not applied`);
    }
  }
  return lines.join("\n");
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
    const { mcp } = webToolList(deps, access.mode);
    audit("tools/list", "ok", { chars: JSON.stringify(mcp).length });
    return { tools: mcp };
  });

  server.setRequestHandler(CallToolRequestSchema, async (r, extra): Promise<CallResult> => {
    const t0 = Date.now();
    const name = r.params.name;
    const text = (s: string, isError = false): CallResult => ({ content: [{ type: "text", text: s }], ...(isError ? { isError: true } : {}) });

    if (name === WEB_STATUS_TOOL) {
      const out = webStatusText(deps, access);
      audit("tools/call", "ok", { tool: WEB_STATUS_TOOL, risk: "read", durationMs: Date.now() - t0, chars: out.length });
      return text(out);
    }
    // Only a tool `tools/list` offers, by its exact id: never a tool outside the sets, a write in
    // Read-only, a Hub, execute, network or Builder tool, whatever name the website sends.
    const listed = webToolList(deps, access.mode);
    const tool = listed.tools.find((t) => t.id === name);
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
      const out = `Daily data limit reached: this connection sent ${used.toLocaleString("en-US")} of ${daily.toLocaleString("en-US")} characters today. The user can raise the limit in T3Lab Harness (Connections → Desktop remote), or try again tomorrow.`;
      audit("tools/call", "denied", { tool: tool.id, risk: tool.risk, durationMs: Date.now() - t0, chars: 0 });
      return text(out, true);
    }

    const signal = AbortSignal.any([hangUp.signal, extra.signal]);
    let raw: { text: string; isError: boolean; waiting?: boolean };
    try {
      raw = await deps.callTool({
        toolId: tool.id,
        args: r.params.arguments ?? {},
        ...(s.projectId ? { projectId: s.projectId } : {}),
        caller: "web",
        web: { grantId: access.grantId, name: access.name, mode: listed.mode },
        signal,
      });
    } catch (err) {
      raw = { text: err instanceof Error ? err.message : String(err), isError: true };
    }
    // Masker first (a secret is never sent, even cut in half), then the size limits.
    const masked = deps.masker ? deps.masker.mask(raw.text) : raw.text;
    const out = clipResult(masked, Math.min(WEB_LIMITS.maxResultChars, left));
    const outcome: WebAuditOutcome = raw.waiting ? "waiting" : raw.isError ? (/^Not allowed:|^The user did not allow/.test(raw.text) ? "denied" : "error") : "ok";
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
