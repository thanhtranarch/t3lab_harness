import { DEFAULT_PERMISSION_SETTINGS, decidePermission, type McpCatalogItem, type PermissionRule, type PermissionSettings, type ToolInfo } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CATALOG_TABS, alwaysAllowBlocked, allowedChoices, catalogCards, connectorAccess, connectorGroup, connectorSource, connectorStatus, currentChoice, defaultChoice,
  groupAllows, groupChoice, isDesignApp, isUntrusted, matchesQuery, ownRules, planChoice, sourceLine, splitTools, tabCounts, toolSide,
} from "./connectorCatalog";
import { ConnectorChips, ConnectorRow } from "./McpCatalogPanel";
import { ToolRulesView } from "./ConnectorTools";

const item = (over: Partial<McpCatalogItem>): McpCatalogItem => ({
  id: "x", name: "X", publisher: "Model Context Protocol", description: "Does x", needs: "", repoUrl: "https://github.com/a/b",
  runtime: "npx", trust: "verified", network: "none", source: "built-in", installCommand: "", state: "not-installed", toolCount: 0, readTools: 0, ...over,
});

// The built-in catalogue as it is today (apps/core/src/tools/catalog/builtin.json and T3LAB_CATALOG).
const revit = item({ id: "t3lab-revit-mcp", name: "T3Lab Revit MCP", publisher: "T3Lab", runtime: "bridge", trust: "first-party", network: "localhost" });
const filesystem = item({ id: "filesystem", name: "Filesystem", description: "Read, search and (with approval) write files in the project folder.", projectScoped: true });
const git = item({ id: "git", name: "Git", description: "Status, diff, log and show for the Git repository in the project folder.", runtime: "uvx", projectScoped: true, installed: true, state: "ready" });
const fetchS = item({ id: "fetch", name: "Fetch", description: "Fetches a web page and gives it to the model as Markdown.", runtime: "uvx", network: "internet", state: "connected", toolCount: 1, readTools: 0 });
const community = item({ id: "notes", name: "Kết nối ghi chú", description: "Community notes server", trust: "community", network: "localhost", source: "signed" });
const all = [revit, filesystem, git, fetchS, community];

describe("connector catalogue: groups, tabs and search", () => {
  it("maps each entry to a group from the data it carries", () => {
    expect(connectorGroup(revit)).toBe("design");
    expect(isDesignApp(revit)).toBe(true);
    expect(connectorGroup(filesystem)).toBe("documents");
    expect(connectorGroup(git)).toBe("documents");
    expect(connectorGroup(fetchS)).toBe("knowledge");
    expect(connectorGroup(community)).toBe("other");
    // A package that runs in the project folder is a document server even when it uses the internet.
    expect(connectorGroup(item({ projectScoped: true, network: "internet" }))).toBe("documents");
  });

  it("has no Design apps tab: the design apps are under Connections → Design apps", () => {
    expect(CATALOG_TABS).toEqual(["all", "documents", "knowledge", "other"]);
    expect(tabCounts(all, isDesignApp)).toEqual({ all: 4, documents: 2, knowledge: 1, other: 1 });
    expect(catalogCards(all, "all", "", isDesignApp).map((s) => s.id)).not.toContain(revit.id);
  });

  it("filters in place by every word, without case or accents, and puts what is on this PC first", () => {
    expect(catalogCards(all, "all", "", isDesignApp).map((s) => s.id)).toEqual(["git", "fetch", "filesystem", "notes"]);
    expect(catalogCards(all, "documents", "", isDesignApp).map((s) => s.id)).toEqual(["git", "filesystem"]);
    expect(catalogCards(all, "all", "PROJECT folder", isDesignApp).map((s) => s.id)).toEqual(["git", "filesystem"]);
    expect(catalogCards(all, "all", "web markdown", isDesignApp).map((s) => s.id)).toEqual(["fetch"]);
    expect(catalogCards(all, "knowledge", "git", isDesignApp)).toEqual([]);
    expect(matchesQuery(community, "ket noi")).toBe(true);
    expect(matchesQuery(community, "notes")).toBe(true);
    expect(matchesQuery(fetchS, "   ")).toBe(true);
    expect(matchesQuery(fetchS, "model context")).toBe(true);
  });

  it("says read or read and write only once the tools are known", () => {
    expect(connectorAccess(fetchS)).toBe("readwrite");
    expect(connectorAccess(item({ state: "connected", toolCount: 3, readTools: 3 }))).toBe("read");
    expect(connectorAccess(item({ state: "ready", toolCount: 0, readTools: 0 }))).toBe("unknown");
    expect(connectorAccess(item({ state: "connected", toolCount: 0, readTools: 0 }))).toBe("unknown");
  });

  it("calls T3Lab's own and checked packages official, and a community server untrusted", () => {
    expect(connectorSource(revit)).toBe("official");
    expect(connectorSource(filesystem)).toBe("official");
    expect(connectorSource(community)).toBe("community");
    expect(isUntrusted(community)).toBe(true);
    expect(isUntrusted(filesystem)).toBe(false);
  });

  it("an online service is not called pinned: only its address was checked (CN08)", () => {
    expect(sourceLine(filesystem)).toBe("connector.sourceVerified");
    expect(sourceLine({ trust: "verified", runtime: "url" })).toBe("connector.sourceVerifiedRemote");
    expect(sourceLine({ trust: "community", runtime: "url" })).toBe("connector.sourceCommunity");
  });

  it("shows Connecting… (blue) while Connect waits, then Connected (green); an error wins over the state", () => {
    expect(connectorStatus(git, "connect")).toEqual({ tone: "run", key: "connector.connecting" });
    expect(connectorStatus(fetchS)).toEqual({ tone: "ok", key: "conn.connected" });
    expect(connectorStatus({ ...fetchS, detail: "Starting" })).toEqual({ tone: "run", text: "Starting" });
    expect(connectorStatus(git, undefined, "Python not found")).toEqual({ tone: "err", key: "common.error" });
    expect(connectorStatus({ ...git, state: "error" })).toMatchObject({ tone: "err" });
    expect(connectorStatus(git)).toEqual({ tone: "ring", key: "connector.notConnected" });
    expect(connectorStatus(filesystem)).toEqual({ tone: "ring", key: "settings.notInstalled" });
  });

  it("a row shows the name, its state and Untrusted; tool count and access only once known; an error stays with Retry", () => {
    const html = renderToStaticMarkup(<ul><ConnectorRow s={community} status={connectorStatus(community)} onOpen={() => {}} /></ul>);
    expect(html).toContain('class="conn-row"');
    expect(html).toContain("Kết nối ghi chú");
    expect(html).not.toContain("Tools not known yet");
    expect(html).toContain("Untrusted");
    expect(html).toContain("Not installed");
    expect(html).toContain(">Details<");
    expect(html).not.toContain("Retry");
    const failed = renderToStaticMarkup(<ul><ConnectorRow s={git} status={connectorStatus(git, undefined, "uv failed")} error="uv failed" live onOpen={() => {}} onRetry={() => {}} /></ul>);
    expect(failed).toContain("connector-live");
    expect(failed).toContain("t3-status--err");
    expect(failed).toContain("uv failed");
    expect(failed).toContain("Retry");
    const connecting = renderToStaticMarkup(<ul><ConnectorRow s={git} status={connectorStatus(git, "connect")} onOpen={() => {}} /></ul>);
    expect(connecting).toMatch(/t3-status--run[^>]*>Connecting…/);
    const ready = renderToStaticMarkup(<ul><ConnectorRow s={git} status={connectorStatus(git)} onOpen={() => {}} onConnect={() => {}} /></ul>);
    expect(ready).toContain(">Connect<");
    const connected = renderToStaticMarkup(<ul><ConnectorRow s={fetchS} status={connectorStatus(fetchS)} onOpen={() => {}} /></ul>);
    expect(connected).toMatch(/t3-status--ok[^>]*>Connected/);
    expect(connected).toContain("1 tool");
    expect(connected).not.toContain("Untrusted");
    // A package to install: the row's button opens its page at Install.
    const pkg = renderToStaticMarkup(<ul><ConnectorRow s={item({ id: "p", name: "P", installCommands: ["npm i p"] })} status={connectorStatus(item({}))} onOpen={() => {}} /></ul>);
    expect(pkg).toContain(">Install…<");
  });

  it("the page's chips say read or write only once the tools are known", () => {
    expect(renderToStaticMarkup(<ConnectorChips s={community} />)).not.toContain("Tools not known yet");
    const connected = renderToStaticMarkup(<ConnectorChips s={fetchS} />);
    expect(connected).toContain("Reads and writes");
    expect(connected).toContain("Official");
  });
});

const tool = (name: string, risk: ToolInfo["risk"], over: Partial<ToolInfo> = {}): ToolInfo => ({ id: `srv__${name}`, server: "srv", name, description: name, inputSchema: {}, risk, ...over });
const rule = (r: Partial<PermissionRule> & Pick<PermissionRule, "effect">): PermissionRule => ({ id: `r${Math.random().toString(36).slice(2, 8)}`, scope: "global", source: "user", createdAt: "2026-12-11T00:00:00Z", ...r });
const read = tool("list_files", "read");
const write = tool("write_file", "write");
const del = tool("delete_file", "destructive");
const exec = tool("run", "execute");
const net = tool("fetch", "network");
const fileHost = tool("save_as", "write", { hostScope: "file" });
const bare = tool("mystery", "write", { unannotated: true });

describe("tools and permissions: Always allow / Ask / Block", () => {
  it("splits the tools into Read and Write and delete", () => {
    expect(toolSide("read")).toBe("read");
    for (const r of ["write", "destructive", "execute", "network"] as const) expect(toolSide(r)).toBe("write");
    expect(splitTools([write, read, del])).toEqual({ read: [read], write: [del, write] });
  });

  it("defaults: read Always allow, write Ask, delete Ask", () => {
    expect(defaultChoice(read)).toBe("allow");
    expect(defaultChoice(write)).toBe("ask");
    expect(defaultChoice(del)).toBe("ask");
    expect(currentChoice(del, [])).toBe("ask");
  });

  it("never offers Always allow where the approval card never remembers (offersRemember)", () => {
    expect(alwaysAllowBlocked(read)).toBeUndefined();
    expect(alwaysAllowBlocked(write)).toBeUndefined();
    expect(alwaysAllowBlocked(del)).toBe("delete");
    expect(alwaysAllowBlocked(exec)).toBe("execute");
    expect(alwaysAllowBlocked(net)).toBe("network");
    expect(alwaysAllowBlocked(fileHost)).toBe("file");
    expect(alwaysAllowBlocked(bare)).toBe("unannotated");
    expect(allowedChoices(del)).toEqual(["ask", "block"]);
    expect(allowedChoices(read)).toEqual(["allow", "ask", "block"]);
    expect(planChoice(del, [], "allow")).toBeUndefined();
    expect(planChoice(net, [], "allow")).toBeUndefined();
    expect(groupAllows([del, net])).toBe(false);
    expect(groupAllows([del, write])).toBe(true);
  });

  it("stores one rule for every chat naming the tool exactly, and none for a default", () => {
    expect(planChoice(read, [], "allow")).toEqual({ remove: [] });
    expect(planChoice(read, [], "ask")).toEqual({ remove: [], add: { effect: "ask", scope: "global", tool: read.id } });
    expect(planChoice(write, [], "allow")).toEqual({ remove: [], add: { effect: "allow", scope: "global", tool: write.id } });
    expect(planChoice(del, [], "block")).toEqual({ remove: [], add: { effect: "deny", scope: "global", tool: del.id } });
    // The tool's own earlier rule goes; other rules (a chat, a project, a glob, a class, an argument) stay.
    const own = rule({ effect: "allow", tool: write.id });
    const others = [
      rule({ effect: "deny", scope: "chat", conversationId: "c1", tool: write.id }),
      rule({ effect: "ask", scope: "project", projectId: "p1", tool: write.id }),
      rule({ effect: "deny", tool: "srv__*" }),
      rule({ effect: "ask", risk: "write" }),
      rule({ effect: "allow", tool: write.id, arg: { name: "path", pattern: "docs/**" } }),
    ];
    expect(ownRules([own, ...others], write.id)).toEqual([own]);
    expect(currentChoice(write, [own, ...others])).toBe("allow");
    expect(planChoice(write, [own, ...others], "ask")).toEqual({ remove: [own.id] });
    expect(planChoice(write, [own, ...others], "block")).toEqual({ remove: [own.id], add: { effect: "deny", scope: "global", tool: write.id } });
  });

  it("reads the choice from the tool's own rules like the engine does (Block beats Ask beats Always allow)", () => {
    expect(currentChoice(read, [rule({ effect: "deny", tool: read.id }), rule({ effect: "allow", tool: read.id })])).toBe("block");
    expect(currentChoice(write, [rule({ effect: "ask", tool: write.id }), rule({ effect: "allow", tool: write.id })])).toBe("ask");
    expect(groupChoice([read, tool("get", "read")], [])).toBe("allow");
    expect(groupChoice([read, write], [])).toBeUndefined();
    expect(groupChoice([], [])).toBeUndefined();
  });

  it("the engine enforces what the page stores; the chat mode and the IT policy still win", () => {
    const settings = (rules: PermissionRule[], patch: Partial<PermissionSettings> = {}): PermissionSettings => ({ ...DEFAULT_PERMISSION_SETTINGS, rules, ...patch });
    // Every rule counts in Ask, a level only the IT policy imposes now; Auto runs past Ask and Always allow, never past Block.
    const decideAsk = (c: Parameters<typeof decidePermission>[0], st: PermissionSettings) => decidePermission(c, st, { maxMode: "ask" });
    const stored = (t: ToolInfo, c: "allow" | "ask" | "block") => {
      const add = planChoice(t, [], c)?.add;
      return add ? [rule(add)] : [];
    };
    const call = (t: ToolInfo) => ({ toolId: t.id, server: t.server, name: t.name, risk: t.risk, conversationId: "c1", ...(t.hostScope ? { hostScope: t.hostScope } : {}), ...(t.unannotated ? { unannotated: true } : {}) });
    // Block refuses, with the rule as the reason.
    const blocked = decideAsk(call(read), settings(stored(read, "block")));
    expect(blocked).toMatchObject({ decision: "deny", source: "rule" });
    expect(blocked.reason).toContain(`Deny ${read.id}`);
    expect(decideAsk(call(del), settings(stored(del, "block"))).decision).toBe("deny");
    // Ask on a read tool asks; Always allow on a write tool skips the card.
    expect(decideAsk(call(read), settings(stored(read, "ask"))).decision).toBe("ask");
    expect(decideAsk(call(write), settings(stored(write, "allow"))).decision).toBe("allow");
    // Defaults store nothing and keep today's behaviour.
    expect(decideAsk(call(read), settings(stored(read, "allow"))).decision).toBe("allow");
    expect(decideAsk(call(write), settings(stored(write, "ask"))).decision).toBe("ask");
    // The IT policy cap comes before any rule.
    expect(decidePermission(call(write), settings(stored(write, "allow"), { mode: "auto" }), { maxMode: "read-only" }).decision).toBe("deny");
    expect(decidePermission(call(read), settings(stored(read, "block"), { mode: "auto" })).decision).toBe("deny");
  });

  it("renders both groups with a control each, Always allow disabled with a reason for delete, and what decides now", () => {
    const html = renderToStaticMarkup(<ToolRulesView tools={[write, read, del]} rules={[rule({ effect: "deny", tool: read.id })]}
      verdicts={{ [write.id]: { decision: "deny", source: "mode", reason: "Read-only mode: only tools that read run in this chat." } }} onSet={() => {}} />);
    expect(html).toContain('data-side="read"');
    expect(html).toContain('data-side="write"');
    expect(html).toContain("Write and delete");
    // One control for each tool, and one for each group.
    expect(html.match(/aria-label="[^"]*permission"/g)).toHaveLength(3);
    expect(html.match(/aria-label="[^"]*every tool"/g)).toHaveLength(2);
    // list_files is blocked by its own rule.
    expect(html).toMatch(/data-tool="srv__list_files".*?aria-pressed="true"[^>]*>Block/);
    // delete_file: Always allow is there, disabled, with the reason.
    expect(html).toMatch(/data-tool="srv__delete_file".*?<button type="button" aria-pressed="false" disabled="" title="It deletes or overwrites, so it always asks.">Always allow/);
    expect(html).toMatch(/data-tool="srv__delete_file".*?aria-pressed="true"[^>]*>Ask/);
    expect(html).toContain("Right now: Read-only mode");
    expect(html).toContain("Settings → Permissions");
  });
});
