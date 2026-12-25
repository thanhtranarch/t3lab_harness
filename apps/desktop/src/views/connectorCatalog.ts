import { alwaysAsks, offersRemember, type McpCatalogItem, type PermissionEffect, type PermissionRule, type PermissionRuleInput, type ToolInfo, type ToolRisk } from "@t3lab/protocol";
import type { MessageKey } from "../i18n";

/**
 * The connector catalogue of Connections → MCP servers (design language, proposal 37): groups and
 * tabs, the search, what a card says, and the per-tool permission choices of a connector's page.
 * Pure, so every rule here is tested on its own (connectorCatalog.test.ts).
 */

/**
 * The groups, read from what each catalogue entry already carries (there is no category field):
 * design: a T3Lab bridge (Revit, AutoCAD, SketchUp, Archicad, Tekla).
 * documents: a server that runs in the project folder and works on its files (filesystem, git).
 * knowledge: a server that brings outside content from the internet (fetch).
 * other: everything else (later entries of signed catalogue files).
 */
export type ConnectorGroup = "design" | "documents" | "knowledge" | "other";

/**
 * The tabs of the catalogue. There is no Design apps tab: the design apps are listed (and
 * connected) under Connections → Design apps, never again under MCP servers, and only T3Lab's
 * built-in catalogue can hold a bridge (signed catalogue files hold packages only), so that tab
 * would always be empty here.
 */
export type CatalogTab = "all" | "documents" | "knowledge" | "other";
export const CATALOG_TABS: readonly CatalogTab[] = ["all", "documents", "knowledge", "other"];
export const CATALOG_TAB_LABEL: Record<CatalogTab, MessageKey> = {
  all: "connector.tabAll",
  documents: "connector.tabDocuments",
  knowledge: "connector.tabKnowledge",
  other: "connector.tabOther",
};

/** A T3Lab design app server: listed with the design apps (Connections → Design apps), not in the catalogue. */
export const isDesignApp = (s: Pick<McpCatalogItem, "runtime" | "publisher">) => s.runtime === "bridge" && s.publisher === "T3Lab";

export function connectorGroup(s: Pick<McpCatalogItem, "runtime" | "publisher" | "projectScoped" | "network">): ConnectorGroup {
  if (isDesignApp(s)) return "design";
  if (s.projectScoped) return "documents";
  if (s.network === "internet") return "knowledge";
  return "other";
}

export const inTab = (s: Pick<McpCatalogItem, "runtime" | "publisher" | "projectScoped" | "network">, tab: CatalogTab) => tab === "all" || connectorGroup(s) === tab;

/** Lower case, without accents (so "ket noi" finds "kết nối"), one space between words. */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();

/** Every word of the query is somewhere in the name, the one line, the publisher or the id. An empty query matches all. */
export function matchesQuery(s: Pick<McpCatalogItem, "id" | "name" | "description" | "publisher">, query: string): boolean {
  const words = fold(query).split(" ").filter(Boolean);
  if (!words.length) return true;
  const hay = fold(`${s.name} ${s.description} ${s.publisher} ${s.id}`);
  return words.every((w) => hay.includes(w));
}

/** Installed first (connected, or on this PC ready to connect), then the rest, each in catalogue order. */
export function isOnThisPc(s: Pick<McpCatalogItem, "state" | "runtime" | "installed">): boolean {
  if (s.state === "connected") return true;
  return s.runtime === "bridge" ? s.state === "ready" || s.state === "error" : !!s.installed;
}

/** The cards a tab shows for a query: filtered in place, in a stable order (on this PC first). */
export function catalogCards<S extends McpCatalogItem>(items: S[], tab: CatalogTab, query: string, hide?: (s: S) => boolean): S[] {
  const shown = items.filter((s) => !hide?.(s) && inTab(s, tab) && matchesQuery(s, query));
  return [...shown.filter(isOnThisPc), ...shown.filter((s) => !isOnThisPc(s))];
}

/** How many cards each tab holds (before the search), for the tab labels. */
export function tabCounts<S extends McpCatalogItem>(items: S[], hide?: (s: S) => boolean): Record<CatalogTab, number> {
  const out: Record<CatalogTab, number> = { all: 0, documents: 0, knowledge: 0, other: 0 };
  for (const s of items) {
    if (hide?.(s)) continue;
    out.all++;
    const g = connectorGroup(s);
    if (g !== "design") out[g]++;
  }
  return out;
}

/**
 * Whether it reads only or also writes. Tools are known only while it is connected (the Core counts
 * them then); before that it is "unknown", and the page says to assume it can change things.
 */
export type ConnectorAccess = "read" | "readwrite" | "unknown";
export function connectorAccess(s: Pick<McpCatalogItem, "state" | "toolCount" | "readTools">): ConnectorAccess {
  if (s.state !== "connected" || s.toolCount <= 0) return "unknown";
  return s.readTools >= s.toolCount ? "read" : "readwrite";
}
export const ACCESS_LABEL: Record<ConnectorAccess, MessageKey> = { read: "connector.readOnly", readwrite: "connector.readWrite", unknown: "connector.accessUnknown" };

/** Official (T3Lab's own, or a package T3Lab checked and pinned) or community. */
export type ConnectorSource = "official" | "community";
export const connectorSource = (s: Pick<McpCatalogItem, "trust">): ConnectorSource => (s.trust === "community" ? "community" : "official");
/** Not trusted: a community server, whose code T3Lab did not check. */
export const isUntrusted = (s: Pick<McpCatalogItem, "trust">) => s.trust === "community";
export const SOURCE_LINE: Record<McpCatalogItem["trust"], MessageKey> = {
  "first-party": "connector.sourceFirst",
  verified: "connector.sourceVerified",
  community: "connector.sourceCommunity",
};

/** The source line of a connector. Nothing is pinned for an online service: only its address is checked. */
export const sourceLine = (s: Pick<McpCatalogItem, "trust" | "runtime">): MessageKey => (s.runtime === "url" && s.trust === "verified" ? "connector.sourceVerifiedRemote" : SOURCE_LINE[s.trust]);

/** What a card or the page shows as the connector's state, with the dot's colour. */
export type ConnectorBusy = "connect" | "disconnect" | "install" | "uninstall";
export interface ConnectorStatus {
  tone: "ok" | "run" | "err" | "ring";
  key?: MessageKey;
  /** The Core's own words, shown as they come (e.g. "Starting"). */
  text?: string;
}
export const TONE_CLASS: Record<ConnectorStatus["tone"], string> = { ok: "t3-status--ok", run: "t3-status--run", err: "t3-status--err", ring: "t3-status--ring" };

/**
 * Connecting… (blue dot) while Connect waits for the Core, then Connected (green dot); an error
 * stays on the card or the page, with Retry. The other states are the catalogue's own.
 */
export function connectorStatus(s: Pick<McpCatalogItem, "state" | "detail" | "planned">, busy?: ConnectorBusy, error?: string): ConnectorStatus {
  if (busy === "connect") return { tone: "run", key: "connector.connecting" };
  if (busy === "disconnect") return { tone: "run", key: "connector.disconnecting" };
  if (busy === "install") return { tone: "run", key: "ocr.installing" };
  if (busy === "uninstall") return { tone: "run", key: "mcp.removing" };
  if (error || s.state === "error") return { tone: "err", key: "common.error" };
  if (s.state === "connected") return s.detail ? { tone: "run", text: s.detail } : { tone: "ok", key: "conn.connected" };
  if (s.state === "unsupported") return { tone: "ring", key: "mcp.unsupported" };
  if (s.planned) return { tone: "ring", key: "mcp.planned" };
  if (s.state === "not-installed") return { tone: "ring", key: "settings.notInstalled" };
  return { tone: "ring", key: "connector.notConnected" };
}

// --- Tools and permissions -------------------------------------------------------------------

/** The two groups of a connector's tools: Read, and Write and delete (write, destructive, execute, network). */
export type ToolSide = "read" | "write";
export const toolSide = (risk: ToolRisk): ToolSide => (risk === "read" ? "read" : "write");

/** Always allow / Ask / Block, as rules of the Permission Engine (allow / ask / deny). */
export type ToolChoice = "allow" | "ask" | "block";
export const TOOL_CHOICES: readonly ToolChoice[] = ["allow", "ask", "block"];
export const CHOICE_LABEL: Record<ToolChoice, MessageKey> = { allow: "connector.allow", ask: "connector.ask", block: "connector.block" };
export const effectOf = (c: ToolChoice): PermissionEffect => (c === "block" ? "deny" : c);
export const choiceOf = (e: PermissionEffect): ToolChoice => (e === "deny" ? "block" : e);

type ToolLike = Pick<ToolInfo, "id" | "risk" | "hostScope" | "unannotated">;

/** With no rule of its own: reads run (Always allow), everything else asks (Ask), delete included. */
export const defaultChoice = (tool: Pick<ToolInfo, "risk">): ToolChoice => (tool.risk === "read" ? "allow" : "ask");

/**
 * Why Always allow cannot be chosen for a tool, or undefined when it can. The same rule as the
 * approval card's "remember" choices (offersRemember): only reads and plain writes; a tool that
 * deletes, runs a command, uses the network, works on files or does not say what it does always asks.
 */
export type AlwaysAsksWhy = "delete" | "execute" | "network" | "file" | "unannotated";
export function alwaysAllowBlocked(tool: Pick<ToolInfo, "risk" | "hostScope" | "unannotated">): AlwaysAsksWhy | undefined {
  if (tool.risk === "read") return undefined;
  if (offersRemember(tool.risk, !!alwaysAsks(tool))) return undefined;
  if (tool.risk === "destructive") return "delete";
  if (tool.risk === "execute") return "execute";
  if (tool.risk === "network") return "network";
  if (tool.hostScope === "file") return "file";
  return "unannotated";
}
export const ALWAYS_ASKS_WHY: Record<AlwaysAsksWhy, MessageKey> = {
  delete: "connector.whyDelete",
  execute: "connector.whyExecute",
  network: "connector.whyNetwork",
  file: "connector.whyFile",
  unannotated: "connector.whyUnannotated",
};

export const allowedChoices = (tool: Pick<ToolInfo, "risk" | "hostScope" | "unannotated">): ToolChoice[] =>
  alwaysAllowBlocked(tool) ? ["ask", "block"] : [...TOOL_CHOICES];

/**
 * The tool's own rules: made for every chat (scope global), naming exactly this tool, with no
 * risk class and no argument pattern. Rules for a chat, a project, a class, a glob or an argument
 * are the user's other rules (Settings → Permissions): this page leaves them alone.
 */
export const ownRules = (rules: PermissionRule[], toolId: string): PermissionRule[] =>
  rules.filter((r) => r.scope === "global" && r.tool === toolId && !r.risk && !r.arg);

/** The choice the tool's own rules make (deny beats ask beats allow, as in the engine), else its default. */
export function currentChoice(tool: Pick<ToolInfo, "id" | "risk">, rules: PermissionRule[]): ToolChoice {
  const own = ownRules(rules, tool.id);
  for (const e of ["deny", "ask", "allow"] as const) if (own.some((r) => r.effect === e)) return choiceOf(e);
  return defaultChoice(tool);
}

/**
 * What to change for a new choice: the tool's own rules go, and one rule comes when the choice is
 * not the default (a default needs no rule). Undefined when the choice is not allowed (Always allow
 * for a tool that always asks), so nothing is changed.
 */
export function planChoice(tool: ToolLike, rules: PermissionRule[], choice: ToolChoice): { remove: string[]; add?: PermissionRuleInput } | undefined {
  if (!allowedChoices(tool).includes(choice)) return undefined;
  const remove = ownRules(rules, tool.id).map((r) => r.id);
  if (choice === defaultChoice(tool)) return { remove };
  return { remove, add: { effect: effectOf(choice), scope: "global", tool: tool.id } };
}

/** The group's choice when every tool in it has the same one; undefined when they differ (or there are none). */
export function groupChoice(tools: Pick<ToolInfo, "id" | "risk">[], rules: PermissionRule[]): ToolChoice | undefined {
  const all = new Set(tools.map((x) => currentChoice(x, rules)));
  return all.size === 1 ? [...all][0] : undefined;
}

/** A group's Always allow is offered when at least one of its tools may take it (the others keep asking). */
export const groupAllows = (tools: Pick<ToolInfo, "risk" | "hostScope" | "unannotated">[]) => tools.some((x) => !alwaysAllowBlocked(x));

/** The tools of one server, in the two groups, each in name order. */
export function splitTools<T extends Pick<ToolInfo, "name" | "risk">>(tools: T[]): Record<ToolSide, T[]> {
  const sorted = [...tools].sort((a, b) => a.name.localeCompare(b.name));
  return { read: sorted.filter((x) => toolSide(x.risk) === "read"), write: sorted.filter((x) => toolSide(x.risk) === "write") };
}
