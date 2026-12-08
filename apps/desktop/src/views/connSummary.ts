import type { AgentDescriptor, HostAddinStatus, McpClientInfo, ToolServerInfo, WebConnectorState } from "@t3lab/protocol";
import type { MessageKey } from "../i18n";

/**
 * The status of one row in the Connections section list. One rule for every row:
 *
 * - `ok` (filled green dot): set up and working. The text is a count and a state ("2 connected").
 * - `ring` (hollow dot): nothing to see yet. "Not set up", or "Off" for a switch the user turned off.
 * - `warn` (filled yellow): works, but something needs the user (an update, a missing address).
 * - `err` (filled red): something failed.
 * - `run` (filled cyan): starting.
 *
 * `undefined` means the Core has not answered yet (the row shows "…"). A zero is never shown as a
 * count: "0 connected" reads as a fault when the thing is simply not set up.
 */
export interface RowStatus {
  status: "ok" | "warn" | "err" | "run" | "ring";
  key: MessageKey;
  count?: number;
}

const NOT_SET_UP: RowStatus = { status: "ring", key: "nav.notSetUp" };
const CONFIG_ERROR: RowStatus = { status: "err", key: "nav.configError" };
/** The Core did not answer the call behind a row (an error, not a slow answer). */
export const UNAVAILABLE: RowStatus = { status: "ring", key: "nav.unavailable" };

/** Model accounts: how many are set up. `configError` is the accounts file that could not be read. */
export function providersStatus(accounts: unknown[], configError?: string): RowStatus {
  if (configError) return CONFIG_ERROR;
  return accounts.length ? { status: "ok", key: "nav.nAccounts", count: accounts.length } : NOT_SET_UP;
}

type AgentLike = Pick<AgentDescriptor, "source" | "kind" | "status" | "enabled" | "notice" | "noticeAccepted" | "managed">;

/**
 * External agents ready to take a message. The built-in assistant is always there and is not a
 * connection, so it is not counted; remote (A2A) agents count only with Labs on, as in the panel.
 * Agents that are on but do not answer are said so, not hidden behind "Not set up".
 */
export function agentsStatus(agents: AgentLike[], labs: boolean, configError?: string): RowStatus {
  if (configError) return CONFIG_ERROR;
  const shown = agents.filter((a) => a.source !== "builtin" && a.kind !== "native" && (labs || a.kind !== "remote"));
  const ready = shown.filter((a) => a.status === "ready").length;
  if (ready) return { status: "ok", key: "nav.nReady", count: ready };
  const failing = shown.filter((a) => !a.managed && !!a.enabled && (!a.notice || !!a.noticeAccepted)).length;
  return failing ? { status: "warn", key: "nav.nNotAnswering", count: failing } : NOT_SET_UP;
}

/**
 * The Revit and AutoCAD add-ins. `connected` is the number of Revit / AutoCAD windows whose add-in
 * is talking to the Core right now (from the built-in servers of `tools.servers`, no probe needed).
 * On macOS and Linux the add-ins cannot be installed: the row says "Windows only", not "not installed".
 */
export function designAppsStatus(hosts: Pick<HostAddinStatus, "installed" | "updateAvailable" | "versionNote" | "windowsOnly" | "job">[], connected: number): RowStatus {
  if (hosts.some((h) => h.job && h.job.stage !== "done" && h.job.stage !== "error")) return { status: "run", key: "nav.working" };
  if (hosts.some((h) => h.versionNote)) return { status: "warn", key: "nav.needsUpdate" };
  if (connected) return { status: "ok", key: "nav.nConnected", count: connected };
  const installed = hosts.filter((h) => h.installed);
  if (installed.some((h) => h.updateAvailable)) return { status: "warn", key: "nav.updateAvailable" };
  if (installed.length) return { status: "ok", key: "nav.nInstalled", count: installed.length };
  if (hosts.length && hosts.every((h) => h.windowsOnly)) return { status: "ring", key: "nav.windowsOnly" };
  return NOT_SET_UP;
}

/** Revit / AutoCAD windows connected to the Core's built-in servers. */
export const connectedHosts = (servers: Pick<ToolServerInfo, "kind" | "hosts">[]) => servers.reduce((n, s) => n + (s.kind === "builtin" ? s.hosts?.length ?? 0 : 0), 0);

/**
 * The user's MCP servers (never the built-in modules). A failed server comes first, then one that
 * is starting, then the count of connected ones; servers that are all stopped say "stopped", and
 * no server at all is "Not set up". `configError` is an mcp.json that could not be read.
 */
export function mcpStatus(servers: Pick<ToolServerInfo, "kind" | "status">[], configError?: string): RowStatus {
  if (configError) return CONFIG_ERROR;
  const own = servers.filter((s) => s.kind !== "builtin");
  if (!own.length) return NOT_SET_UP;
  const n = (st: ToolServerInfo["status"]) => own.filter((s) => s.status === st).length;
  if (n("error")) return { status: "err", key: "nav.nFailed", count: n("error") };
  if (n("starting")) return { status: "run", key: "conn.starting" };
  if (n("ready")) return { status: "ok", key: "nav.nConnected", count: n("ready") };
  return { status: "ring", key: "nav.nStopped", count: own.length };
}

/** Apps on this PC that use T3Lab through their MCP settings. A config that cannot be read is a warning. */
export function appsStatus(apps: Pick<McpClientInfo, "connected" | "found" | "error">[]): RowStatus {
  if (apps.some((a) => a.error && (a.found || a.connected))) return { status: "warn", key: "nav.configError" };
  const connected = apps.filter((a) => a.connected).length;
  return connected ? { status: "ok", key: "nav.nConnected", count: connected } : NOT_SET_UP;
}

/** The web connector, in the list's short words (the page itself says more). */
export const WEB_ROW: Record<WebConnectorState, RowStatus> = {
  off: { status: "ring", key: "common.off" },
  "policy-off": { status: "ring", key: "nav.policyOff" },
  "needs-address": { status: "warn", key: "nav.needsAddress" },
  unreachable: { status: "err", key: "nav.notReachable" },
  ready: { status: "ok", key: "common.on" },
};

/** Teams channels T3Lab posts to. */
export const teamsStatus = (channels: number): RowStatus => (channels ? { status: "ok", key: "teamsPost.nSet", count: channels } : NOT_SET_UP);

/** Every tool the agents can call. */
export const toolsStatus = (tools: number): RowStatus => (tools ? { status: "ok", key: "nav.nTools", count: tools } : NOT_SET_UP);
