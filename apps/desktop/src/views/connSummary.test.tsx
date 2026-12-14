import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { translate } from "../i18n";
import { en } from "../i18n/en";
import { vi } from "../i18n/vi";
import { CONNECTION_ALIASES, keep, orFailed } from "./ConnectionsView";
import { SectionNav, SectionedView, anchorId, groupSections, resolveSection, type Section } from "./Sections";
import { UNAVAILABLE, WEB_ROW, agentsStatus, aiServicesStatus, appsStatus, connectedHosts, designAppsStatus, designMcpStatus, mcpStatus, providersStatus, statusText, teamsStatus, toolsStatus, type RowStatus } from "./connSummary";

const text = (s: RowStatus) => translate("en", s.key, s.count === undefined ? undefined : { count: s.count });
const NOT_SET_UP = { status: "ring", key: "nav.notSetUp" };

describe("Connections section list: one status rule for every row", () => {
  it("never shows a zero as a count: nothing set up is a hollow dot and Not set up", () => {
    for (const s of [providersStatus([]), agentsStatus([], false), designAppsStatus([], 0), mcpStatus([]), appsStatus([]), teamsStatus(0), toolsStatus(0)]) {
      expect(s).toEqual(NOT_SET_UP);
      expect(text(s)).toBe("Not set up");
    }
  });

  it("providers: the number of accounts, or a config error", () => {
    expect(text(providersStatus([{}, {}]))).toBe("2 accounts");
    expect(providersStatus([{}]).status).toBe("ok");
    expect(providersStatus([{}], "accounts.json: bad JSON")).toEqual({ status: "err", key: "nav.configError" });
  });

  it("agents: the built-in assistant and Builder presets are not connections", () => {
    // The Core sends the native agent without `source`: it used to be counted as "1 ready".
    const native = { kind: "native" as const, status: "ready" as const };
    const preset = { kind: "native" as const, source: "preset" as const, status: "ready" as const };
    const off = { kind: "acp" as const, source: "known" as const, status: "unavailable" as const, enabled: false };
    expect(agentsStatus([native, preset, off], false)).toEqual(NOT_SET_UP);
    const ready = { kind: "acp" as const, source: "known" as const, status: "ready" as const, enabled: true };
    expect(agentsStatus([native, ready, off], false)).toEqual({ status: "ok", key: "nav.nReady", count: 1 });
  });

  it("agents: remote agents count only with Labs on; an agent that is on but not ready is a warning", () => {
    const remote = { kind: "remote" as const, source: "config" as const, status: "ready" as const, enabled: true };
    expect(agentsStatus([remote], false)).toEqual(NOT_SET_UP);
    expect(agentsStatus([remote], true).count).toBe(1);
    const failing = { kind: "acp" as const, source: "known" as const, status: "unavailable" as const, enabled: true };
    expect(agentsStatus([failing], false)).toEqual({ status: "warn", key: "nav.nNotAnswering", count: 1 });
    // On, but its notice was not accepted yet: not on for the user.
    expect(agentsStatus([{ ...failing, notice: "Read this" }], false)).toEqual(NOT_SET_UP);
    // Turned off by IT policy: not the user's problem to fix.
    expect(agentsStatus([{ ...failing, managed: true }], false)).toEqual(NOT_SET_UP);
    expect(agentsStatus([failing], false, "agents.json: bad JSON").status).toBe("err");
  });

  it("design apps: Windows only on macOS and Linux, not 'not installed'", () => {
    const mac = { installed: null, updateAvailable: false, windowsOnly: true };
    expect(designAppsStatus([mac, mac], 0)).toEqual({ status: "ring", key: "nav.windowsOnly" });
    const win = { installed: null, updateAvailable: false };
    expect(designAppsStatus([win, win], 0)).toEqual(NOT_SET_UP);
  });

  it("design apps: installed, connected, update and version problems", () => {
    const none = { installed: null, updateAvailable: false };
    const ok = { installed: { version: "1.1.0", folder: "x" }, updateAvailable: false };
    expect(designAppsStatus([ok, none], 0)).toEqual({ status: "ok", key: "nav.nInstalled", count: 1 });
    expect(designAppsStatus([ok, ok], 0).count).toBe(2);
    // A Revit window talking to the Core right now says more than "installed".
    expect(designAppsStatus([ok, none], 2)).toEqual({ status: "ok", key: "nav.nConnected", count: 2 });
    expect(designAppsStatus([{ ...ok, updateAvailable: true }, none], 0)).toEqual({ status: "warn", key: "nav.updateAvailable" });
    // An update is no warning while the add-in is in use and supported; a version note always is.
    expect(designAppsStatus([{ ...ok, updateAvailable: true }], 1).status).toBe("ok");
    expect(designAppsStatus([{ ...ok, versionNote: "older than 1.0" }], 1)).toEqual({ status: "warn", key: "nav.needsUpdate" });
    const job = { action: "install" as const, message: "", startedAt: "" };
    expect(designAppsStatus([{ ...none, job: { ...job, stage: "download" as const } }], 0)).toEqual({ status: "run", key: "nav.working" });
    expect(designAppsStatus([{ ...ok, job: { ...job, stage: "done" as const } }], 0).key).toBe("nav.nInstalled");
  });

  it("counts the Revit / AutoCAD windows on the built-in servers only", () => {
    const host = { app: "Revit", version: "2025" };
    expect(connectedHosts([{ kind: "builtin", hosts: [host, host] }, { kind: "builtin" }, { kind: "mcp-stdio", hosts: [host] }])).toBe(2);
  });

  it("MCP servers: built-in modules are not counted; stopped servers are not '0 connected'", () => {
    const b = { kind: "builtin" as const, status: "ready" as const };
    const s = (status: "ready" | "starting" | "error" | "stopped") => ({ kind: "mcp-stdio" as const, status });
    expect(mcpStatus([b, b])).toEqual(NOT_SET_UP);
    expect(mcpStatus([b, s("stopped"), s("stopped")])).toEqual({ status: "ring", key: "nav.nStopped", count: 2 });
    expect(text(mcpStatus([s("stopped"), s("stopped")]))).toBe("2 stopped");
    expect(mcpStatus([s("ready"), s("stopped")])).toEqual({ status: "ok", key: "nav.nConnected", count: 1 });
    expect(mcpStatus([s("ready"), s("starting")])).toEqual({ status: "run", key: "conn.starting" });
    expect(mcpStatus([s("ready"), s("starting"), s("error")])).toEqual({ status: "err", key: "nav.nFailed", count: 1 });
    expect(mcpStatus([s("ready")], "mcp.json: bad JSON")).toEqual({ status: "err", key: "nav.configError" });
  });

  it("other apps: connected count; an app whose config cannot be read is a warning", () => {
    const app = (connected: boolean, found = true, error?: string) => ({ connected, found, ...(error ? { error } : {}) });
    expect(appsStatus([app(true), app(true), app(false)])).toEqual({ status: "ok", key: "nav.nConnected", count: 2 });
    expect(appsStatus([app(false), app(false, false)])).toEqual(NOT_SET_UP);
    expect(appsStatus([app(true), app(false, true, "not valid JSON")]).status).toBe("warn");
    // A broken config of an app that is not on this PC is not the user's concern.
    expect(appsStatus([app(true), app(false, false, "not valid JSON")]).status).toBe("ok");
  });

  it("web chats: off is a hollow dot, only a working connector is green", () => {
    expect(WEB_ROW.off.status).toBe("ring");
    expect(WEB_ROW["policy-off"].status).toBe("ring");
    expect(WEB_ROW["needs-address"].status).toBe("warn");
    expect(WEB_ROW.unreachable.status).toBe("err");
    expect(WEB_ROW.ready.status).toBe("ok");
    expect(Object.values(WEB_ROW).map((s) => text(s))).toEqual(["Off", "Off by policy", "Needs an address", "Not reachable", "On"]);
  });

  it("has every new string in Vietnamese, different from the English", () => {
    expect(vi.nav.notSetUp).toBe("Chưa thiết lập");
    expect(vi.nav.otherApps).toBe("Ứng dụng khác");
    for (const k of ["nInstalled", "nFailed", "nStopped", "nNotAnswering", "notSetUp", "unavailable", "configError", "windowsOnly", "updateAvailable", "needsUpdate", "working", "policyOff", "needsAddress", "notReachable", "otherApps", "allTools", "aiServices", "designApps", "groupTools", "groupSharing", "nApps", "nDesignApps"] as const) {
      expect(vi.nav[k], k).toBeDefined();
      expect(JSON.stringify(vi.nav[k]), k).not.toBe(JSON.stringify(en.nav[k]));
    }
    expect(vi.nav.nAgents).toEqual({ other: "{count} agent" });
    expect(vi.nav.nServers).toEqual({ other: "{count} server" });
  });

  it("names: three groups (AI, Tools, Sharing) over AI services, Design apps, MCP servers, Teams and Desktop remote", () => {
    expect([en.nav.groupAi, en.nav.groupTools, en.nav.groupSharing]).toEqual(["AI", "Tools", "Sharing"]);
    expect([vi.nav.groupAi, vi.nav.groupTools, vi.nav.groupSharing]).toEqual(["AI", "Công cụ", "Chia sẻ"]);
    expect([en.nav.aiServices, en.nav.designApps, en.nav.mcpServers, en.web.title]).toEqual(["AI services", "Design apps", "MCP servers", "Desktop remote"]);
    // Design apps and MCP servers share one row; each is a tab of it.
    expect(en.nav.designAppsMcp).toBe("Design apps & MCP");
    expect(vi.nav.designAppsMcp).toBe("Ứng dụng thiết kế & MCP");
    expect([vi.nav.aiServices, vi.nav.designApps, vi.web.title]).toEqual(["Dịch vụ AI", "Ứng dụng thiết kế", "Truy cập từ xa"]);
    expect("groupModels" in en.nav).toBe(false);
    expect("mcpServices" in en.nav).toBe(false);
  });
});

describe("Combined rows: one short summary, the biggest problem first", () => {
  const ok = (key: RowStatus["key"], count: number): RowStatus => ({ status: "ok", key, count });
  const shown = (s: RowStatus) => statusText((k, v) => translate("en", k, v), s);

  it("AI services: counts side by side, only the parts that are set up", () => {
    const s = aiServicesStatus(ok("nav.nAccounts", 2), NOT_SET_UP as RowStatus, ok("nav.nConnected", 2));
    expect(s.status).toBe("ok");
    expect(shown(s)).toBe("2 accounts · 2 apps");
    expect(shown(aiServicesStatus(ok("nav.nAccounts", 1), ok("nav.nReady", 1), NOT_SET_UP as RowStatus))).toBe("1 account · 1 agent");
    // One part alone: no separator.
    expect(shown(aiServicesStatus(NOT_SET_UP as RowStatus, ok("nav.nReady", 3), NOT_SET_UP as RowStatus))).toBe("3 agents");
  });

  it("AI services: a failure beats a warning, a warning beats counts; nothing set up is 'Not set up'", () => {
    const warn = agentsStatus([{ kind: "acp", source: "known", status: "unavailable", enabled: true }], false);
    const err = providersStatus([{}], "accounts.json: bad JSON");
    expect(shown(aiServicesStatus(ok("nav.nAccounts", 2), warn, ok("nav.nConnected", 1)))).toBe("1 not answering");
    expect(shown(aiServicesStatus(err, warn, ok("nav.nConnected", 1)))).toBe("Config error");
    expect(aiServicesStatus(err, warn, NOT_SET_UP as RowStatus).status).toBe("err");
    expect(aiServicesStatus(NOT_SET_UP as RowStatus, NOT_SET_UP as RowStatus, NOT_SET_UP as RowStatus)).toEqual(NOT_SET_UP);
    expect(aiServicesStatus(UNAVAILABLE, UNAVAILABLE, UNAVAILABLE)).toEqual(UNAVAILABLE);
    // A part that could not be read does not hide the ones that could.
    expect(shown(aiServicesStatus(ok("nav.nAccounts", 1), UNAVAILABLE, NOT_SET_UP as RowStatus))).toBe("1 account");
  });

  it("Design apps and MCP: design apps and MCP servers in one row, a failing server first", () => {
    const design = designAppsStatus([{ installed: { version: "1.2.0", folder: "C:/addins" }, updateAvailable: false }], 2);
    expect(shown(designMcpStatus(design, mcpStatus([{ kind: "mcp-stdio", status: "ready" }, { kind: "mcp-stdio", status: "ready" }, { kind: "builtin", status: "ready" }])))).toBe("2 connected · 2 servers");
    expect(shown(designMcpStatus(design, mcpStatus([])))).toBe("2 connected");
    expect(shown(designMcpStatus(NOT_SET_UP as RowStatus, mcpStatus([{ kind: "mcp-stdio", status: "ready" }])))).toBe("1 server");
    expect(shown(designMcpStatus(design, mcpStatus([{ kind: "mcp-stdio", status: "error" }])))).toBe("1 failed");
    expect(designMcpStatus(design, mcpStatus([], "mcp.json: bad JSON")).status).toBe("err");
    expect(designMcpStatus(NOT_SET_UP as RowStatus, mcpStatus([]))).toEqual(NOT_SET_UP);
  });

});

describe("Old Connections links land on a part of the combined pages", () => {
  const target = (hash: string) => resolveSection(hash, CONNECTION_ALIASES);
  it("maps every removed row id to its page and part", () => {
    expect(target("providers")).toEqual({ section: "ai", anchor: "providers" });
    expect(target("agents")).toEqual({ section: "ai", anchor: "agents" });
    expect(target("publish")).toEqual({ section: "ai", anchor: "publish" });
    expect(target("apps")).toEqual({ section: "ai", anchor: "apps" });
    expect(target("cli")).toEqual({ section: "ai", anchor: "cli" });
    expect(target("addins")).toEqual({ section: "design", anchor: "addins" });
    expect(target("autodesk")).toEqual({ section: "design", anchor: "autodesk" });
    expect(target("extensions")).toEqual({ section: "design", anchor: "servers" });
    expect(target("catalog")).toEqual({ section: "design", anchor: "servers" });
    // The rows of the earlier lists: MCP services and MCP servers are Design apps and MCP now,
    // MCP servers and All tools tabs of it.
    expect(target("mcpServices")).toEqual({ section: "design" });
    expect(target("mcp")).toEqual({ section: "design", anchor: "servers" });
    expect(target("servers")).toEqual({ section: "design", anchor: "servers" });
    expect(target("tools")).toEqual({ section: "design", anchor: "tools" });
    // The four rows (AI; Tools: design; Sharing: teams, web) are their own ids.
    for (const id of ["ai", "design", "teams", "web"]) expect(target(id)).toEqual({ section: id });
  });

  it("opens the combined section for a hash and marks the part to scroll to", () => {
    const g = globalThis as unknown as { location?: unknown };
    const had = g.location;
    g.location = { hash: "#agents", pathname: "/", search: "" };
    try {
      const sections: Section[] = [
        { id: "ai", label: "AI services", render: () => <p id={anchorId("c", "agents")}>ai page</p> },
        { id: "design", label: "Design apps & MCP", render: () => <p>design page</p> },
      ];
      const html = renderToStaticMarkup(<SectionedView id="c" title="C" sections={sections} aliases={CONNECTION_ALIASES} />);
      expect(html).toContain("ai page");
      expect(html).not.toContain("design page");
      expect(html).toContain('aria-current="true"');
    } finally {
      g.location = had;
    }
  });

  it("an old link to the MCP servers row opens Design apps and MCP on its MCP servers tab", () => {
    const g = globalThis as unknown as { location?: unknown };
    const had = g.location;
    g.location = { hash: "#mcp", pathname: "/", search: "" };
    try {
      const tabs = [
        { id: "addins", label: "Design apps", anchors: ["autodesk"] },
        { id: "servers", label: "MCP servers", anchors: ["extensions", "catalog"] },
        { id: "tools", label: "All tools", anchors: ["ocr"] },
      ];
      const sections: Section[] = [
        { id: "ai", label: "AI services", render: () => <p>ai page</p> },
        { id: "design", label: "Design apps & MCP", tabs, render: (_go, at) => <p>design page, tab {at.tab}</p> },
      ];
      const html = renderToStaticMarkup(<SectionedView id="c" title="C" sections={sections} aliases={CONNECTION_ALIASES} />);
      expect(html).toContain("design page, tab servers");
      expect(html).not.toContain("ai page");
      expect(html).toMatch(/role="tab" aria-selected="true"[^>]*>[^<]*MCP servers/);
    } finally {
      g.location = had;
    }
  });
});

describe("Connections section list: live answers", () => {
  it("keeps the old value when a poll brings the same answer, so nothing redraws", () => {
    const prev = [{ id: "a", status: "ready" }];
    expect(keep([{ id: "a", status: "ready" }])(prev)).toBe(prev);
    const next = [{ id: "a", status: "error" }];
    expect(keep(next)(prev)).toBe(next);
    expect(keep(next)(undefined)).toBe(next);
  });

  it("a failed call keeps the last good answer; with none the row stops waiting", () => {
    expect(orFailed(undefined)).toBe("failed");
    const prev = [1];
    expect(orFailed(prev)).toBe(prev);
  });
});

describe("Section list rows", () => {
  const sections: Section[] = [
    { id: "providers", group: "Models", label: "Providers", meta: "2 accounts", status: "ok", render: () => null },
    { id: "agents", group: "Models", label: "Agents", meta: "…", render: () => null },
    { id: "apps", group: "Access from outside", label: "Other apps", title: "Use T3Lab in other apps", meta: "Not set up", status: "ring", render: () => null },
  ];

  it("cuts the list where the group changes", () => {
    expect(groupSections(sections).map((g) => [g.group, g.items.map((s) => s.id)])).toEqual([["Models", ["providers", "agents"]], ["Access from outside", ["apps"]]]);
    expect(groupSections([{}, {}])).toHaveLength(1);
  });

  it("draws a dot column, the name and the status in words; groups are named for screen readers", () => {
    const html = renderToStaticMarkup(<SectionNav title="Connections" sections={sections} current="apps" onPick={() => {}} dots />);
    expect(html).toContain('role="group" aria-label="Models"');
    expect(html).toContain('<span class="sect-dot t3-status t3-status--ok" aria-hidden="true"></span><span class="item-title">Providers</span><span class="sect-meta" title="2 accounts">2 accounts</span>');
    // Still loading: the dot column stays (no jump when the answer comes), with no dot in it.
    expect(html).toContain('<span class="sect-dot" aria-hidden="true"></span><span class="item-title">Agents</span><span class="sect-meta" title="…">…</span>');
    expect(html).toContain('aria-current="true"><span class="sect-dot t3-status t3-status--ring"');
    // The list uses the short name; the long one is the page's heading only.
    expect(html).not.toContain("Use T3Lab in other apps");
    expect(html.match(/<button/g)).toHaveLength(3);
  });

  it("without the dot column (Settings) a status dot sits with its text", () => {
    const html = renderToStaticMarkup(<SectionNav title="Settings" sections={[{ id: "about", label: "About", meta: "Update ready", status: "warn", render: () => null }, { id: "labs", label: "Labs", meta: "Off", render: () => null }]} current="about" onPick={() => {}} />);
    expect(html).toContain('<span class="sect-meta t3-status t3-status--warn">Update ready</span>');
    expect(html).toContain('<span class="sect-meta" title="Off">Off</span>');
    expect(html).not.toContain("sect-dot");
  });
});
