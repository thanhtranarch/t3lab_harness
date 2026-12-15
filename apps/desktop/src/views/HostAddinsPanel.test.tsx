import type { HostAddinStatus, HostAppCheck, HostAppStatus, McpCatalogItem } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AddinRow, BridgeSwitch, DesignAppRow, WindowsOnly, addinAction, appName, bridgeOf, designAppEntries, hostAppIdOf, hostAppLine, hostAppState, latestNote } from "./HostAddinsPanel";
import { ConfirmRemove } from "./ConfirmRemove";

describe("Autodesk add-in panels on macOS and Linux", () => {
  it("say Windows only and offer no install button", () => {
    const html = renderToStaticMarkup(<WindowsOnly />);
    expect(html).toContain("Windows only");
    expect(html).toContain("APS / ACC");
    expect(html).not.toContain("<button");
  });
});

const host = (over: Partial<HostAddinStatus>): HostAddinStatus => ({
  id: "revit", app: "Revit", pinned: { tag: "v1.1.1", version: "1.1.1", url: "", sha256: "a".repeat(64), repo: "thanhtranarch/t3lab_mcp-revit" },
  installed: null, running: [], updateAvailable: false, allowed: true, canInstall: true, ...over,
}) as HostAddinStatus;

describe("Revit and AutoCAD rows", () => {
  it("name the main action with the version Install takes: the newest release when known, else the fallback", () => {
    expect(addinAction(host({}))).toMatchObject({ label: "addin.installV", vars: { version: "1.1.1" }, primary: true });
    expect(addinAction(host({ newest: { tag: "v1.4.0", version: "1.4.0" } }))).toMatchObject({ label: "addin.installV", vars: { version: "1.4.0" } });
    expect(addinAction(host({ installed: { version: "1.0.0", folder: "x" }, updateAvailable: true, newest: { tag: "v1.4.0", version: "1.4.0" } }))).toMatchObject({ label: "addin.updateTo", vars: { version: "1.4.0" }, primary: true });
    expect(addinAction(host({ installed: { version: "1.1.1", folder: "x" } }))).toMatchObject({ label: "addin.reinstall", primary: false });
  });

  it("say when Install will take the fallback (no checksum, GitHub unreachable), and nothing otherwise", () => {
    const t = (k: string, v?: Record<string, string | number>) => `${k}:${v?.version ?? ""}:${v?.fallback ?? ""}`;
    expect(latestNote({ id: "revit", state: "checked", version: "1.2.0", newer: true, digest: true }, "1.1.1", t as never)).toBeUndefined();
    expect(latestNote({ id: "revit", state: "checked", version: "1.2.0", newer: true, digest: false }, "1.1.1", t as never)).toBe("addin.newerNoDigest:1.2.0:1.1.1");
    expect(latestNote({ id: "revit", state: "error", detail: "offline" }, "1.1.1", t as never)).toBe("addin.unreachable::1.1.1");
    expect(latestNote({ id: "revit", state: "off" }, "1.1.1", t as never)).toBeUndefined();
    const newest = renderToStaticMarkup(<AddinRow h={host({ installed: { version: "1.1.1", folder: "x" }, updateAvailable: true, newest: { tag: "v1.2.0", version: "1.2.0" } })} busy={undefined} result={undefined} confirmRemove={false}
      latest={{ id: "revit", state: "checked", version: "1.2.0", newer: true, digest: true }} onRun={() => {}} onConfirmRemove={() => {}} />);
    expect(newest).toContain("Update to v1.2.0");
    expect(newest).toContain("update available");
    expect(newest).toContain("Newest release");
    expect(newest).toContain("offline fallback");
    expect(newest).not.toContain("not tested");
    expect(newest).not.toContain("Install anyway");
    const noDigest = renderToStaticMarkup(<AddinRow h={host({ installed: { version: "1.1.1", folder: "x" } })} busy={undefined} result={undefined} confirmRemove={false}
      latest={{ id: "revit", state: "checked", version: "1.2.0", newer: true, digest: false }} onRun={() => {}} onConfirmRemove={() => {}} />);
    expect(noDigest).toContain("GitHub publishes no checksum for v1.2.0: Install takes the fallback v1.1.1");
    expect(noDigest).toContain("Reinstall");
  });

  it("keep one row per host during an install: progress and warnings stay inside their own row", () => {
    const revit = host({ job: { action: "install", stage: "download", message: "Downloading T3LabRevitMCP.zip v1.1.1…", startedAt: "" } });
    const cad = host({ id: "autocad", app: "AutoCAD", installed: { version: "1.5.0", folder: "y" }, versionNote: "The running AutoCAD add-in uses an older wire protocol." });
    const html = renderToStaticMarkup(
      <ul>
        <AddinRow h={revit} busy={{ id: "revit", action: "install" }} result={undefined} confirmRemove={false} onRun={() => {}} onConfirmRemove={() => {}} />
        <AddinRow h={cad} busy={{ id: "revit", action: "install" }} result={undefined} confirmRemove={false} onRun={() => {}} onConfirmRemove={() => {}} />
      </ul>,
    );
    expect(html.match(/class="conn-row addin-row"/g)).toHaveLength(2);
    expect(html).not.toContain("<tr");
    const [revitRow, cadRow] = html.split('data-host="autocad"');
    expect(revitRow).toContain("Downloading T3LabRevitMCP.zip v1.1.1…");
    expect(revitRow).toContain("Installing");
    expect(cadRow).toContain("older wire protocol");
    expect(cadRow).not.toContain("Downloading");
  });
});

const entry = (over: Partial<McpCatalogItem>): McpCatalogItem => ({
  id: "t3lab-sketchup", name: "T3Lab SketchUp MCP", publisher: "T3Lab", description: "Reads and edits the model open in SketchUp.", needs: "SketchUp for Windows",
  repoUrl: "https://github.com/thanhtranarch/t3lab_mcp-sketchup", runtime: "bridge", trust: "first-party", network: "localhost", source: "built-in",
  toolCount: 0, readTools: 0, installCommand: "", state: "not-installed", ...over,
}) as McpCatalogItem;

describe("Design apps beyond Revit and AutoCAD", () => {
  it("list the T3Lab bridges that are not an add-in (SketchUp, Archicad, Tekla), never package servers", () => {
    const items = [
      entry({ id: "t3lab-revit-mcp", name: "T3Lab Revit MCP", repoUrl: "https://github.com/thanhtranarch/t3lab_mcp-revit" }),
      entry({}),
      entry({ id: "t3lab-archicad", name: "T3Lab Archicad MCP", repoUrl: "https://github.com/thanhtranarch/t3lab_mcp-archicad" }),
      entry({ id: "t3lab-tekla", name: "T3Lab Tekla MCP", repoUrl: "https://github.com/thanhtranarch/t3lab_mcp-tekla" }),
      entry({ id: "git", name: "Git", publisher: "MCP", runtime: "uvx", repoUrl: "https://github.com/modelcontextprotocol/servers" }),
    ];
    expect(designAppEntries(items, [host({})]).map((x) => x.id)).toEqual(["t3lab-sketchup", "t3lab-archicad", "t3lab-tekla"]);
    expect(appName("T3Lab Archicad MCP")).toBe("Archicad");
    expect(appName("T3Lab Tekla MCP")).toBe("Tekla");
  });

  it("say plainly when a server is not released yet, in the same row as Revit", () => {
    const planned = renderToStaticMarkup(<ul><DesignAppRow s={entry({ planned: true, installNote: "Not released yet: no release." })} onAct={async () => entry({})} /></ul>);
    expect(planned).toContain('class="conn-row"');
    expect(planned).toContain(">SketchUp<");
    expect(planned).toContain("Not released yet");
    expect(planned).not.toContain(">Connect<");
    expect(planned).not.toContain(">Set up<");
    const ready = renderToStaticMarkup(<ul><DesignAppRow s={entry({ state: "ready" })} onAct={async () => entry({})} /></ul>);
    expect(ready).toContain(">Connect<");
    const connected = renderToStaticMarkup(<ul><DesignAppRow s={entry({ state: "connected", toolCount: 24 })} onAct={async () => entry({})} /></ul>);
    expect(connected).toContain("24 tools");
    expect(connected).toContain(">Disconnect<");
  });
});

describe("Design apps: one place for each T3Lab bridge", () => {
  const revitBridge = () => entry({ id: "t3lab-revit-mcp", name: "T3Lab Revit MCP", repoUrl: "https://github.com/thanhtranarch/t3lab_mcp-revit" });
  it("finds the Revit add-in's own bridge by its repository", () => {
    expect(bridgeOf([entry({}), revitBridge()], host({}))?.id).toBe("t3lab-revit-mcp");
    expect(bridgeOf([entry({})], host({}))).toBeUndefined();
  });

  it("shows the bridge switch in the add-in's details only once the bridge is on this PC", () => {
    const act = async () => revitBridge();
    expect(renderToStaticMarkup(<BridgeSwitch s={{ ...revitBridge(), state: "not-installed" }} app="Revit" onAct={act} />)).toBe("");
    const ready = renderToStaticMarkup(<BridgeSwitch s={{ ...revitBridge(), state: "ready" }} app="Revit" onAct={act} />);
    expect(ready).toContain("Bridge for other agents");
    expect(ready).toContain('aria-checked="false"');
    const on = renderToStaticMarkup(<BridgeSwitch s={{ ...revitBridge(), state: "connected", toolCount: 31 }} app="Revit" onAct={act} tools={[]} />);
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain("31 tools");
    const row = renderToStaticMarkup(<ul><AddinRow h={host({ installed: { version: "1.1.1", folder: "x" } })} busy={undefined} result={undefined} confirmRemove={false}
      bridge={<BridgeSwitch s={{ ...revitBridge(), state: "ready" }} app="Revit" onAct={act} />} onRun={() => {}} onConfirmRemove={() => {}} /></ul>);
    expect(row).toContain('data-bridge="t3lab-revit-mcp"');
  });
});

describe("Remove asks once on every Connections panel", () => {
  it("starts as one Remove button; nothing is removed by the first press", () => {
    const html = renderToStaticMarkup(<ConfirmRemove name="Git" onRemove={() => { throw new Error("removed"); }} />);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(">Remove<");
    expect(renderToStaticMarkup(<ConfirmRemove name="Git" busy="Removing…" onRemove={() => {}} />)).toContain("Removing…");
  });
});

const app = (over: Partial<HostAppStatus> = {}): HostAppStatus => ({
  id: "sketchup", app: "SketchUp", transport: "wire", installed: { version: "1.4.0", folder: "C:\\Users\\x\\AppData\\Roaming\\T3LabSketchUp", descriptor: "installed" }, running: [], ...over,
});
const answering = { port: 48920, version: "1.4.0", hostVersion: "25.0", supported: true };

describe("SketchUp, Tekla and Archicad rows show the real state", () => {
  it("map a catalogue bridge to the host the Core starts from its descriptor", () => {
    expect(hostAppIdOf({ id: "t3lab-sketchup" })).toBe("sketchup");
    expect(hostAppIdOf({ id: "t3lab-archicad" })).toBe("archicad");
    expect(hostAppIdOf({ id: "t3lab-tekla" })).toBe("tekla");
    expect(hostAppIdOf({ id: "t3lab-revit-mcp" })).toBeUndefined();
  });

  it("say installed, running or not, from the host and not from the catalogue", () => {
    expect(hostAppState(undefined)).toBeUndefined();
    expect(hostAppState(app({ installed: null }))).toBeUndefined();
    expect(hostAppState(app())).toMatchObject({ key: "hosts.notAnswering" });
    expect(hostAppState(app({ running: [answering] }))).toMatchObject({ cls: "t3-status--ok", key: "hosts.answering", vars: { count: 1 } });
    expect(hostAppState(app({ running: [{ ...answering, supported: false }] }))?.key).toBe("hosts.updateAddin");
    expect(hostAppState(app({ probed: false }))?.key).toBe("apps.checking");
    // Running without an installed bridge file (the program answers anyway): still shown.
    expect(hostAppState(app({ installed: null, running: [answering] }))?.key).toBe("hosts.answering");
  });

  it("show version, status and a Check button on the row, in place of Not installed / Set up", () => {
    const sk = entry({});
    const notInstalled = renderToStaticMarkup(<ul><DesignAppRow s={sk} onAct={async () => sk} host={app({ installed: null })} onCheck={() => {}} /></ul>);
    expect(notInstalled).toContain("Not installed");
    expect(notInstalled).toContain(">Check<");
    expect(notInstalled).toContain(">Set up<");
    // Set up opens the row's own details (what to install and where), not another page.
    expect(notInstalled).toMatch(/aria-expanded="false"[^>]*>Set up</);
    const stopped = renderToStaticMarkup(<ul><DesignAppRow s={sk} onAct={async () => sk} host={app()} onCheck={() => {}} /></ul>);
    // Short: the version alone under the name, the state in two words.
    expect(stopped).toContain(">1.4.0<");
    expect(stopped).not.toContain("t3lab_mcp-sketchup 1.4.0");
    expect(stopped).toContain(">Not running<");
    expect(stopped).not.toContain("Not installed");
    expect(stopped).toContain("installed descriptor");
    const running = renderToStaticMarkup(<ul><DesignAppRow s={sk} onAct={async () => sk} host={app({ running: [answering] })} onCheck={() => {}} /></ul>);
    expect(running).toContain("Running (1)");
    expect(running).toContain('data-host-app="sketchup"');
    const busy = renderToStaticMarkup(<ul><DesignAppRow s={sk} onAct={async () => sk} host={app()} checking onCheck={() => {}} /></ul>);
    expect(busy).toContain("Checking…");
  });

  it("show the descriptor warning and the result of Check", () => {
    const sk = entry({});
    const check: HostAppCheck = { ok: true, output: "Installed: 1.4.0\nSketchUp answering on port 48920", status: app({ running: [answering] }) };
    const html = renderToStaticMarkup(<ul><DesignAppRow s={sk} onAct={async () => sk} host={app({ note: "t3lab-host.json was not used (broken)" })} checked={check} onCheck={() => {}} /></ul>);
    expect(html).toContain("t3lab-host.json was not used");
    expect(html).toContain("SketchUp answering on port 48920");
    const t = (k: string, v?: Record<string, string | number>) => `${k}:${v?.app ?? ""}:${v?.version ?? ""}`;
    expect(hostAppLine(app(), check, t as never)).toEqual({ text: "addin.answering:SketchUp:1.4.0", tone: "ok" });
    expect(hostAppLine(app(), { ...check, status: app() }, t as never)).toEqual({ text: "addin.notRunning:SketchUp:", tone: "muted" });
  });
});
