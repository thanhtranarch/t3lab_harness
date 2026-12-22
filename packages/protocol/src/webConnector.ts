/**
 * The web connector (roadmap/f-web-chats.md, Appendix F): a remote MCP server in the Core that a
 * chat website (claude.ai, ChatGPT) reaches through a public HTTPS address the user brings. The
 * website's model calls the Harness tools of one project directly; every call goes through
 * `Runner.callTool`, so the permission engine, the masker and change sets apply.
 *
 * Off by default. Read-only by default; writes (phase 2) only in mode Ask, and they only stage.
 * This file holds the shared types and the pure rules. Pure: no network.
 */
import { DESKTOP_CONTROL_SERVER } from "./desktopControl.js";
import { z } from "zod";
import { HOST_DRAWING_SERVERS } from "./cli.js";
import { capMode, type PermissionMode, type PermissionPolicy, type PermissionVerdict } from "./permissions.js";
import type { ToolInfo, ToolRisk } from "./tools.js";

/** The connector's own loopback listener (47381 = UI, 47382 = LAN). A tunnel forwards to this port only. */
export const WEB_CONNECTOR_PORT = 47383;
/** The prefix of a connector token (access and refresh). Only these open `/mcp`. */
export const WEB_TOKEN_PREFIX = "t3w_";
/** The path of the MCP endpoint under the public address. */
export const WEB_MCP_PATH = "/mcp";
/** The settings file in the data folder. */
export const WEB_SETTINGS_FILE = "web-connector.json";
/** The tool the connector always offers: is Revit open, which approvals wait, which change sets are open. */
export const WEB_STATUS_TOOL = "harness_status";

/** Limits of F.6.2. */
export const WEB_LIMITS = {
  /** Calls per connection per minute; more answer HTTP 429 with Retry-After. */
  callsPerMinute: 60,
  /** Calls of one connection running at the same time. */
  maxConcurrent: 2,
  /** Requests without a token, per caller address per minute. */
  anonymousPerMinute: 30,
  /** Requests without a token, from all addresses, per minute. */
  anonymousPerMinuteTotal: 300,
  /** Wrong tokens or codes per caller address in `badAuthWindowMs`. */
  badAuthPerWindow: 5,
  badAuthWindowMs: 10 * 60_000,
  /** Largest request body (HTTP 413 above). */
  maxBodyBytes: 1_000_000,
  /** Largest tool result sent out (characters), under Claude's 150,000. */
  maxResultChars: 100_000,
  /** Data out per connection per day (characters): the default of the setting. */
  dailyChars: 2_000_000,
  /** How long a write waits for approval before the "waiting" answer. */
  approvalWaitMs: 100_000,
  /** At most this many tools in `tools/list`, `harness_status` included. */
  maxTools: 40,
} as const;

/**
 * Redirect URIs a website may register (DCR). Any other is refused. ChatGPT's is not verified
 * yet: W01 reads it and adds it here.
 */
export const WEB_REDIRECT_URIS: readonly string[] = ["https://claude.ai/api/mcp/auth_callback"];

/** True when the redirect URI is on the built-in list (exact match). */
export const redirectAllowed = (uri: string): boolean => WEB_REDIRECT_URIS.includes(uri);

// ---------- Clients made at the PC (Gemini custom apps, task W13) ----------

/**
 * Google's OAuth redirect relay, for a client made at the PC with the Gemini preset.
 *
 * **[ASSUMPTION]** These are the URLs Google tells MCP servers to allowlist for its "Connected
 * apps" platform (developers.google.com/connected-apps/mcp/oauth, read 2026-12-08). That Gemini's
 * consumer "custom apps" use the same relay is not stated on the Gemini help page (17209137); it
 * comes from developer forum reports. Gemini does not show its redirect URI to the user, so the
 * preset accepts any path under these prefixes until the first Allow at the PC, then the client is
 * locked to the exact URI Gemini used (`pinRedirect` in the Core).
 */
export const WEB_GEMINI_REDIRECT_PATTERNS: readonly string[] = [
  "https://oauth-redirect.googleusercontent.com/r/*",
  "https://oauth-redirect-sandbox.googleusercontent.com/r/*",
  "https://oauth-redirect-test.googleusercontent.com/r/*",
  "https://oauth-redirect.googleusercontent.com/a/*",
  "https://oauth-redirect-sandbox.googleusercontent.com/a/*",
  "https://oauth-redirect-test.googleusercontent.com/a/*",
];

/** True for an entry of a client's redirect list that is a Gemini pattern (not an exact URI). */
export const isRedirectPattern = (entry: string): boolean => WEB_GEMINI_REDIRECT_PATTERNS.includes(entry);

const PATTERN_SEGMENT = /^[A-Za-z0-9._~-]{1,200}$/;

/**
 * The pattern of `WEB_GEMINI_REDIRECT_PATTERNS` that `uri` matches, or undefined. Strict: `https`,
 * the default port, no user info, no query, no fragment, and one or more plain path segments
 * after `/r/` or `/a/` (no `.` or `..` segment, no percent-encoding).
 */
export function matchRedirectPattern(uri: string): string | undefined {
  if (typeof uri !== "string" || uri.length > 2_000 || uri.includes("#") || uri.includes("?") || uri.includes("%") || uri.includes("\\")) return undefined;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" || u.port || u.username || u.password) return undefined;
  // The URL parser removes `.` and `..` segments; refuse a URI it had to change.
  if (`${u.origin}${u.pathname}` !== uri) return undefined;
  const m = /^\/([ra])\/(.+)$/.exec(u.pathname);
  if (!m) return undefined;
  const segments = m[2]!.split("/");
  if (!segments.every((s) => PATTERN_SEGMENT.test(s) && s !== "." && s !== "..")) return undefined;
  const pattern = `https://${u.host}/${m[1]}/*`;
  return isRedirectPattern(pattern) ? pattern : undefined;
}

/** Presets for a client made at the PC. `gemini`: Google's redirect relay (see above). */
export const WebClientPresetSchema = z.enum(["gemini"]);
export type WebClientPreset = z.infer<typeof WebClientPresetSchema>;

/** An OAuth client as the panel shows it (never the secret). */
export interface WebClient {
  id: string;
  /**
   * `dcr`: registered by the website itself. `manual`: made at the PC, with a secret shown once.
   * `cimd`: a client ID metadata document URL, written when the user presses Allow.
   */
  kind: "dcr" | "manual" | "cimd";
  name?: string;
  /** Exact URIs, or the Gemini patterns (`…/r/*`) until the first Allow locks the client to one. */
  redirectUris: string[];
  createdAt: string;
}

// ---------- Mode ----------

/** Read-only (default) or Ask (phase 2). Never Auto. */
export const WebModeSchema = z.enum(["read-only", "ask"]);
export type WebMode = z.infer<typeof WebModeSchema>;

/**
 * The mode a web call runs with: the connector's mode, capped by the user's default mode and by
 * the IT policy's maxMode (as `publishMode` for A2A). Never looser than Ask.
 */
export function webMode(mode: WebMode, userDefault: PermissionMode, policy?: PermissionPolicy): WebMode {
  const m = capMode(capMode(mode, { maxMode: userDefault }), policy);
  return m === "read-only" ? "read-only" : "ask";
}

/** The stricter of two web modes (Read-only wins). */
export const minWebMode = (a: WebMode, b: WebMode): WebMode => (a === "read-only" || b === "read-only" ? "read-only" : "ask");

/**
 * The verdict for a tool call from a website, on top of the ordinary one (same shape as
 * `remoteCallVerdict`): reads run as decided (a deny rule still stops them); Hub tools are never
 * offered; in Read-only every other call is denied; in Ask every other call asks the user in the
 * Harness, even when a stored rule, a change set or the chat mode would allow it.
 */
export function webCallVerdict(v: PermissionVerdict, call: { risk: ToolRisk; selfApproval?: boolean }, mode: WebMode): PermissionVerdict {
  if (call.selfApproval) return { decision: "deny", source: "mode", reason: "A website (web connector) cannot use Hub tools (other agents, pipelines, memories, questions)." };
  if (call.risk === "read") return v;
  if (mode === "read-only") return { decision: "deny", source: "mode", reason: "The web connector is read-only: only tools that read run." };
  if (v.decision === "deny") return v;
  return { decision: "ask", source: "mode", reason: "A website asked for this: it waits for your approval in T3Lab Harness." };
}

// ---------- Tool sets ----------

/** The tick boxes of F.4.2, in the order the panel shows them. */
export const WEB_TOOL_SETS = ["knowledge", "drawings", "excel", "issues", "files", "revit", "writes"] as const;
export const WebToolSetSchema = z.enum(WEB_TOOL_SETS);
export type WebToolSet = z.infer<typeof WebToolSetSchema>;

/** The sets that are on until the user changes them (QW7). Project files, Revit and writes are off. */
export const WEB_DEFAULT_TOOL_SETS: readonly WebToolSet[] = ["knowledge", "drawings", "excel", "issues"];

/** Built-in tools of each fixed set, by tool id. The Revit sets are matched by server and risk. */
const SET_TOOL_IDS: Record<Exclude<WebToolSet, "revit">, readonly string[]> = {
  knowledge: ["knowledge__search"],
  drawings: ["drawings__sets", "drawings__sheets", "drawings__find", "drawings__page_text", "drawings__read_page", "pdf__info"],
  excel: ["excel__sheets", "excel__read"],
  issues: ["clash__list"],
  files: ["files__list", "files__read", "files__find"],
  writes: ["files__write", "excel__export", "issues__add"],
};

/** Servers that act on an open host program (Revit, AutoCAD and the T3Lab host bridges). */
const HOST_SERVERS = new Set<string>(HOST_DRAWING_SERVERS);

/** Server ids whose tools are never exposed: the Hub, Builder tools, skills, desktop control. */
const NEVER_SERVERS = new Set(["hub", "user", "skills", "harness", DESKTOP_CONTROL_SERVER]);

/**
 * True for a tool the connector never exposes, whatever the sets: Hub tools, tools of risk
 * `execute` or `network`, Builder tools, skills and the Harness's own tools.
 */
export function webNeverExposed(t: Pick<ToolInfo, "server" | "risk" | "selfApproval">): boolean {
  return !!t.selfApproval || t.risk === "execute" || t.risk === "network" || NEVER_SERVERS.has(t.server);
}

/** The set a tool belongs to, or undefined when it is in none (extensions and every other tool). */
export function webToolSet(t: Pick<ToolInfo, "id" | "server" | "risk" | "selfApproval" | "hostScope" | "staged" | "webStaged">): WebToolSet | undefined {
  if (webNeverExposed(t)) return undefined;
  if (HOST_SERVERS.has(t.server)) {
    if (t.risk === "read") return t.server === "revit" ? "revit" : undefined;
    // A host write only with review before apply (the add-in's dry run: `staged`), and only one that
    // changes the open document; file operations (open, save, close…) never.
    return t.staged && t.hostScope !== "file" ? "writes" : undefined;
  }
  for (const [set, ids] of Object.entries(SET_TOOL_IDS)) if (ids.includes(t.id)) return set as WebToolSet;
  return undefined;
}

/**
 * The tools `tools/list` shows: those of the ticked sets, never the never-list, writes only in
 * Ask with the write set on, and only tools that stage (a change set or a host preview). The order is stable (set order, then id), so the list depends only on
 * the sets and the mode. At most `maxTools - 1` (one place is kept for `harness_status`); the rest
 * are in `omitted` for the panel.
 */
export function webExposedTools<T extends Pick<ToolInfo, "id" | "server" | "risk" | "selfApproval" | "hostScope" | "staged" | "webStaged">>(
  tools: readonly T[],
  sets: readonly WebToolSet[],
  mode: WebMode,
): { tools: T[]; omitted: string[] } {
  const on = new Set(sets);
  const picked: { t: T; set: WebToolSet }[] = [];
  for (const t of tools) {
    const set = webToolSet(t);
    if (!set || !on.has(set)) continue;
    // A web write is only ever staged: a write tool that cannot stage is not offered.
    if (set === "writes" ? mode !== "ask" || t.risk === "read" || !(t.staged || t.webStaged) : t.risk !== "read") continue;
    picked.push({ t, set });
  }
  picked.sort((a, b) => WEB_TOOL_SETS.indexOf(a.set) - WEB_TOOL_SETS.indexOf(b.set) || (a.t.id < b.t.id ? -1 : a.t.id > b.t.id ? 1 : 0));
  const max = WEB_LIMITS.maxTools - 1;
  return { tools: picked.slice(0, max).map((p) => p.t), omitted: picked.slice(max).map((p) => p.t.id) };
}

/** MCP tool annotations for a risk: ChatGPT treats a tool without `readOnlyHint` as a write. */
export function webToolAnnotations(risk: ToolRisk): { readOnlyHint: boolean; destructiveHint?: boolean } {
  if (risk === "read") return { readOnlyHint: true };
  return { readOnlyHint: false, destructiveHint: risk === "destructive" };
}

/**
 * A tool result as it is sent out: at most `max` characters in all. A longer one is cut and ends
 * with a line that says how to read on.
 */
export function clipResult(text: string, max: number = WEB_LIMITS.maxResultChars): string {
  if (text.length <= max) return text;
  const note = `\n[Cut: the result has ${text.length.toLocaleString("en-US")} characters; ${max.toLocaleString("en-US")} are sent. Read on with a smaller part: a page, a range, a row offset or a narrower search.]`;
  return text.slice(0, Math.max(0, max - note.length)) + note;
}

// ---------- Settings (web-connector.json) ----------

/** A: Tailscale Funnel. B: an address the user has (their own tunnel or reverse proxy). */
export const WebRouteSchema = z.enum(["funnel", "custom"]);
export type WebRoute = z.infer<typeof WebRouteSchema>;

// ---------- Optional OpenAI address filter (task W15) ----------

/**
 * OpenAI's published list of the addresses ChatGPT connectors call from (`creationTime` and a
 * `prefixes` array of `{ ipv4Prefix }` / `{ ipv6Prefix }`). Named on OpenAI's "IP addresses" page
 * (developers.openai.com/api/docs/guides/ip-addresses, read 2026-12-08) and fetched with that shape
 * on 2026-12-08. The Core fetches it at run time and keeps a copy; no address is in the code.
 */
export const WEB_OPENAI_RANGES_URL = "https://openai.com/chatgpt-connectors.json";

/** Timing and size of the address list (roadmap/l-chatgpt-tunnel-cimd.md L.3). */
export const WEB_IP_FILTER = {
  /** A copy older than this is fetched again (OpenAI: "fetch regularly"). */
  refreshMs: 24 * 60 * 60_000,
  /** After a failed fetch, the next try waits this long (a Refresh press does not wait). */
  retryMs: 60 * 60_000,
  /** A copy older than this is not used: every call through the public address is refused. */
  maxAgeMs: 7 * 24 * 60 * 60_000,
  /** Largest list accepted (the file was 14 KB on 2026-12-08). */
  maxBytes: 1_000_000,
  timeoutMs: 15_000,
  /** At most this many prefixes are read. */
  maxPrefixes: 20_000,
} as const;

/** The filter's settings: off by default. On: `/mcp` through the public address only from OpenAI's addresses. */
export const WebIpFilterSettingsSchema = z.object({
  enabled: z.boolean().default(false),
});
export type WebIpFilterSettings = z.infer<typeof WebIpFilterSettingsSchema>;

/** Why the filter refused a call. */
export type WebIpFilterRefusal = "outside-ranges" | "no-caller-address" | "no-list";

/** The filter as the panel shows it. */
export interface WebIpFilterStatus {
  enabled: boolean;
  /** The list's address (`WEB_OPENAI_RANGES_URL`). */
  source: string;
  /**
   * `off`: the switch is off. `active`: calls through the public address are checked against the
   * list. `refusing-all`: on, but no usable list (never fetched, or older than `maxAgeMs`), so
   * every call through the public address is refused until a fetch works or the switch is off.
   */
  state: "off" | "active" | "refusing-all";
  /** Prefixes in the copy in use (0: none). */
  prefixes: number;
  /** When this PC fetched the copy in use. */
  fetchedAt?: string;
  /** The list's own `creationTime`, as OpenAI wrote it. */
  listCreatedAt?: string;
  /** When the next automatic fetch is due (while the switch and the connector are on). */
  nextRefreshAt?: string;
  /** The last fetch failed, or the copy is old (masked text). Shown even while an older copy is used. */
  error?: string;
  /** Calls refused by the filter since the Core started. */
  refused: number;
  lastRefused?: { at: string; reason: WebIpFilterRefusal };
}

export const WebConnectorSettingsSchema = z.object({
  /** The main switch. Off by default: nothing listens until it is on. */
  enabled: z.boolean().default(false),
  /** "Accept new connections": on only while the user sets up; the Core turns it off after 15 minutes. */
  acceptNew: z.boolean().default(false),
  /** The public HTTPS address (`https://pc.tailnet.ts.net`), without `/mcp`. */
  publicUrl: z.string().trim().url().max(500).optional(),
  route: WebRouteSchema.optional(),
  toolSets: z.array(WebToolSetSchema).max(WEB_TOOL_SETS.length).default([...WEB_DEFAULT_TOOL_SETS]),
  mode: WebModeSchema.default("read-only"),
  /** The one project the connector serves. */
  projectId: z.string().max(100).optional(),
  limits: z
    .object({
      /** Data out per connection per day (characters). */
      dailyChars: z.number().int().min(10_000).max(100_000_000).default(WEB_LIMITS.dailyChars),
    })
    .default({}),
  /** Optional OpenAI address filter for calls through the public address (W15). Off by default. */
  ipFilter: WebIpFilterSettingsSchema.default({}),
});
export type WebConnectorSettings = z.infer<typeof WebConnectorSettingsSchema>;

// ---------- Grants, requests, audit, status ----------

/** One website connection the user allowed, as the UI sees it (never a token). */
export interface WebGrant {
  id: string;
  /** "Web chat 1" by default; set by the user on the Allow card. */
  name: string;
  clientId: string;
  /** The client's own name from registration: untrusted text. */
  clientName?: string;
  /** The host of the redirect URI (`claude.ai`). */
  redirectHost: string;
  mode: WebMode;
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
  /** Today's calls and characters sent out. */
  callsToday: number;
  charsToday: number;
}

/** A sign-in that waits for Allow at the PC. */
export interface WebPendingRequest {
  id: string;
  /** The 6-character code the browser page shows too. */
  code: string;
  clientName?: string;
  /**
   * A client whose `client_id` is a metadata document URL (CIMD): the host that serves it
   * (claude.ai, chatgpt.com). Checked by the Core, unlike `clientName`.
   */
  clientHost?: string;
  redirectHost: string;
  createdAt: string;
  expiresAt: string;
}

/** `mcp`: any other request to `/mcp` (initialize, ping) and a refused one (401, 403, 413, 429). */
export type WebAuditKind = "oauth.register" | "oauth.allowed" | "oauth.denied" | "token.refresh" | "tools/list" | "tools/call" | "mcp" | "revoked" | "mode";
/** The answer a web write gives when nobody approved it within `approvalWaitMs` (F.4.3). Not an error. */
export function webWaitingText(requestId: string): string {
  return `Waiting for approval in T3Lab Harness (request ${requestId}). Ask the user to approve on the PC, then call ${WEB_STATUS_TOOL}.`;
}

/** The first line of a web write's answer once it is staged (F.4.3). The website has no tool to apply or discard. */
export function webStagedText(changeSetId: string, items: number): string {
  return `Staged in change set ${changeSetId} (${items} ${items === 1 ? "item" : "items"}). Nothing is changed yet. The user must press Apply in T3Lab Harness.`;
}

export type WebAuditOutcome = "ok" | "error" | "denied" | "waiting" | "http 401" | "http 403" | "http 413" | "http 429";

/** One row of `web_audit`: never the arguments or the result text. */
export interface WebAuditEntry {
  id: number;
  ts: string;
  grantId?: string;
  grantName?: string;
  kind: WebAuditKind;
  tool?: string;
  risk?: ToolRisk;
  outcome: WebAuditOutcome;
  durationMs?: number;
  /** Characters sent out. */
  chars?: number;
  /** The caller's address as the tunnel gives it. */
  address: string;
}

/** The self-test of the public address. */
export interface WebSelfTest {
  result: "ready" | "unreachable" | "wrong-address";
  at: string;
  /** Why it failed, masked. */
  detail?: string;
}

export type WebConnectorState = "off" | "needs-address" | "ready" | "unreachable" | "policy-off";

/** What Connections → Desktop remote shows. */
export interface WebConnectorStatus {
  settings: WebConnectorSettings;
  /** The IT policy allows the connector (webConnector is not "off"). */
  allowed: boolean;
  state: WebConnectorState;
  /** The loopback listener is open. */
  listening: boolean;
  /** `https://<host>/mcp`, when an address is set. */
  connectorUrl?: string;
  /** When "accept new connections" turns itself off. */
  acceptNewUntil?: string;
  selfTest?: WebSelfTest;
  /** Tailscale Funnel: found on this PC, the exact command the button runs, and whether it runs. */
  funnel?: { available: boolean; command: string; running?: boolean };
  grants: WebGrant[];
  /** Clients made at the PC (`kind: "manual"`), never a secret. */
  clients: WebClient[];
  pending: WebPendingRequest[];
  /**
   * The strictest mode the user's default mode and the IT policy's maxMode allow (`webMode`):
   * "read-only" when Ask cannot be chosen.
   */
  modeCap?: WebMode;
  /** Tools `tools/list` shows now (in the connector's mode), and those left out by the 40-tool limit. */
  tools: { id: string; title?: string; risk: ToolRisk }[];
  omitted: string[];
  /** The optional OpenAI address filter (W15). */
  ipFilter: WebIpFilterStatus;
  /** Why the listener is closed or the last action failed (masked): the port is in use, Tailscale is missing, the file did not load. */
  error?: string;
}

/** The methods of W07. All UI token only, never a device or the CLI. */
export const WebConnectorRequestSchemas = {
  /** Settings, address, connections and waiting requests. */
  "webConnector.status": z.object({}),
  /** The main switch. Turning it on needs the notice's tick; refused when the IT policy turns it off. */
  "webConnector.setEnabled": z.object({ enabled: z.boolean(), noticeAccepted: z.boolean().default(false) }),
  /** Route A (Funnel) or B (an address the user has). */
  "webConnector.setAddress": z.object({ route: WebRouteSchema, publicUrl: z.string().trim().url().max(500).optional() }),
  /** Runs the Funnel start or stop command (only on this user action). */
  "webConnector.funnel": z.object({ action: z.enum(["start", "stop"]) }),
  /** The self-test of the public address. */
  "webConnector.test": z.object({}),
  /** "Accept new connections" for 15 minutes, or off now. */
  "webConnector.acceptNew": z.object({ on: z.boolean() }),
  "webConnector.pending": z.object({}),
  /** Allow a waiting sign-in, at the PC only. */
  "webConnector.allow": z.object({ requestId: z.string().min(1).max(100), name: z.string().trim().min(1).max(60), mode: WebModeSchema.default("read-only") }),
  "webConnector.deny": z.object({ requestId: z.string().min(1).max(100) }),
  /** The project, tool sets, mode and daily limit. */
  "webConnector.setTools": z.object({
    projectId: z.string().max(100).optional(),
    toolSets: z.array(WebToolSetSchema).max(WEB_TOOL_SETS.length),
    mode: WebModeSchema.optional(),
    dailyChars: z.number().int().min(10_000).max(100_000_000).optional(),
  }),
  /** Revokes one connection at once: its tokens stop and its waiting approvals are denied. */
  /** Changes one connection's mode (Read-only / Ask) without connecting again; Ask is capped like at Allow. Lowering to Read-only denies its waiting writes. */
  "webConnector.setGrantMode": z.object({ grantId: z.string().min(1).max(100), mode: WebModeSchema }),
  "webConnector.revoke": z.object({ grantId: z.string().min(1).max(100) }),
  "webConnector.revokeAll": z.object({}),
  /** The last rows of `web_audit`. */
  "webConnector.audit": z.object({ limit: z.number().int().min(1).max(500).default(20) }),
  /** The OpenAI address filter on or off. On fetches the list when there is no fresh copy. */
  "webConnector.setIpFilter": z.object({ enabled: z.boolean() }),
  /** Fetches OpenAI's address list now (the panel's Refresh). */
  "webConnector.refreshIpFilter": z.object({}),
  /** The clients made at the PC (never a secret). */
  "webConnector.clients": z.object({}),
  /**
   * Makes a client at the PC for a website that asks for a client id and secret by hand (Gemini's
   * custom apps). The secret is in the answer once; only its hash is kept. With `preset: "gemini"`
   * the redirect URIs may be left out (Google's relay, see `WEB_GEMINI_REDIRECT_PATTERNS`).
   */
  "webConnector.createClient": z.object({
    name: z.string().trim().max(60).optional(),
    preset: WebClientPresetSchema.optional(),
    redirectUris: z.array(z.string().trim().max(2_000)).max(5).default([]),
  }),
  /** Deletes a client made at the PC: its connections are revoked at once. */
  "webConnector.deleteClient": z.object({ clientId: z.string().min(1).max(200) }),
} as const;

export interface WebConnectorResults {
  "webConnector.status": WebConnectorStatus;
  "webConnector.setEnabled": WebConnectorStatus;
  "webConnector.setAddress": WebConnectorStatus;
  "webConnector.funnel": WebConnectorStatus;
  "webConnector.test": WebSelfTest;
  "webConnector.acceptNew": WebConnectorStatus;
  "webConnector.pending": WebPendingRequest[];
  "webConnector.allow": { grant: WebGrant };
  "webConnector.deny": { ok: boolean };
  "webConnector.setTools": WebConnectorStatus;
  "webConnector.setGrantMode": { grant: WebGrant };
  "webConnector.revoke": { ok: boolean };
  "webConnector.revokeAll": { revoked: number };
  "webConnector.audit": WebAuditEntry[];
  "webConnector.setIpFilter": WebConnectorStatus;
  "webConnector.refreshIpFilter": WebConnectorStatus;
  "webConnector.clients": WebClient[];
  "webConnector.createClient": { client: WebClient; clientSecret: string };
  "webConnector.deleteClient": { ok: boolean };
}
