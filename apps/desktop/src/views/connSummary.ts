import type { AgentDescriptor, HostAddinStatus, McpClientInfo, MicrosoftStatus, ToolServerInfo, WebConnectorState } from "@t3lab/protocol";
import type { MessageKey } from "../i18n";
import { DOT } from "./Dots";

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
  /** A combined row (AI services) with no problem: the counts of its parts, side by side. `key`/`count` are the first. */
  parts?: { key: MessageKey; count?: number }[];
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
 * connection, so it is not counted; remote (A2A) agents count only with their switch on, as in the panel.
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

/** The Microsoft 365 sign-in (BA12), in the list's short words. */
export const MS_ROW: Record<MicrosoftStatus["state"], RowStatus> = {
  "no-client": { status: "ring", key: "nav.notSetUp" },
  "signed-out": { status: "ring", key: "ms.rowSignedOut" },
  "signing-in": { status: "run", key: "nav.working" },
  "signed-in": { status: "ok", key: "ms.rowSignedIn" },
};

/** Teams channels T3Lab posts to. */
export const teamsStatus = (channels: number): RowStatus => (channels ? { status: "ok", key: "teamsPost.nSet", count: channels } : NOT_SET_UP);

/** Every tool the agents can call. */
export const toolsStatus = (tools: number): RowStatus => (tools ? { status: "ok", key: "nav.nTools", count: tools } : NOT_SET_UP);

/** The text of a row's status: one phrase, or the phrases of a combined row joined with DOT. */
export function statusText(t: (key: MessageKey, vars?: { count: number }) => string, s: RowStatus): string {
  const one = (p: { key: MessageKey; count?: number }) => t(p.key, p.count === undefined ? undefined : { count: p.count });
  return s.parts ? s.parts.map(one).join(DOT) : one(s);
}

const isEmpty = (s: RowStatus) => s.key === NOT_SET_UP.key || s.key === UNAVAILABLE.key;

/** Renames the count of a part so it names its own thing beside the others ("2 ready" -> "2 agents"). */
const rename = (s: RowStatus, names: Partial<Record<MessageKey, MessageKey>>): RowStatus => (s.status === "ok" && names[s.key] ? { ...s, key: names[s.key]! } : s);

/**
 * One row for a page that holds several parts. The most important problem comes first, so it is
 * never hidden behind a count: a failure, then something that needs the user, then something
 * starting. With no problem the parts that are set up are counted side by side ("2 accounts · 1 agent").
 * Parts that are not set up are left out; when none is set up the row says so (or says "Not
 * available" when no part could be read).
 */
export function combineStatus(parts: RowStatus[]): RowStatus {
  for (const level of ["err", "warn", "run"] as const) {
    const hit = parts.find((p) => p.status === level);
    if (hit) return hit;
  }
  const ok = parts.filter((p) => p.status === "ok").map(({ key, count }) => ({ key, ...(count === undefined ? {} : { count }) }));
  if (ok.length) return { status: "ok", ...ok[0]!, ...(ok.length > 1 ? { parts: ok } : {}) };
  // Nothing is up. A real word ("Windows only", "2 stopped") beats "Not set up"; a part that could not be read beats nothing.
  const word = parts.find((p) => !isEmpty(p));
  if (word) return word;
  return parts.length && parts.every((p) => p.key === UNAVAILABLE.key) ? UNAVAILABLE : NOT_SET_UP;
}

/** Design apps and MCP: the design apps and your own MCP servers, in one row ("2 connected · 3 servers"). */
export const designMcpStatus = (design: RowStatus, mcp: RowStatus): RowStatus =>
  combineStatus([design, rename(mcp, { "nav.nConnected": "nav.nServers" })]);

/** AI services: model accounts, agents and the other apps that use T3Lab, in one row. */
export const aiServicesStatus = (providers: RowStatus, agents: RowStatus, apps: RowStatus): RowStatus =>
  combineStatus([providers, rename(agents, { "nav.nReady": "nav.nAgents" }), rename(apps, { "nav.nConnected": "nav.nApps" })]);
