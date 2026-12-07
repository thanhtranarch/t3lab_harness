import type { HostAddinStatus, McpCatalogItem } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AddinRow, DesignAppRow, WindowsOnly, addinAction, appName, designAppEntries, latestNote } from "./HostAddinsPanel";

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
  it("name the main action with the version: install, update, or a quiet reinstall", () => {
    expect(addinAction(host({}))).toMatchObject({ label: "addin.installV", vars: { version: "1.1.1" }, primary: true });
    expect(addinAction(host({ installed: { version: "1.0.0", folder: "x" }, updateAvailable: true }))).toMatchObject({ label: "addin.updateTo", primary: true });
    expect(addinAction(host({ installed: { version: "1.1.1", folder: "x" } }))).toMatchObject({ label: "addin.reinstall", primary: false });
  });

  it("offer a newer release only when it can be checked and is supported", () => {
    const t = (k: string, v?: Record<string, string | number>) => `${k}:${v?.version ?? ""}`;
    expect(latestNote({ id: "revit", state: "checked", version: "1.2.0", newer: true, inRange: true, digest: true }, t as never)).toEqual({ text: "addin.newerUntested:1.2.0", canInstall: true });
    expect(latestNote({ id: "revit", state: "checked", version: "1.2.0", newer: true, inRange: true, digest: false }, t as never)?.canInstall).toBe(false);
    expect(latestNote({ id: "revit", state: "checked", version: "2.0.0", newer: true, inRange: false, digest: true }, t as never)?.text).toBe("addin.newerOutOfRange:2.0.0");
    expect(latestNote({ id: "revit", state: "checked", version: "1.1.1", newer: false }, t as never)).toBeUndefined();
    expect(latestNote({ id: "revit", state: "off" }, t as never)).toBeUndefined();
    const html = renderToStaticMarkup(<AddinRow h={host({ installed: { version: "1.1.1", folder: "x" } })} busy={undefined} result={undefined} confirmRemove={false}
      latest={{ id: "revit", state: "checked", version: "1.2.0", newer: true, inRange: true, digest: true }} onRun={() => {}} onConfirmRemove={() => {}} />);
    expect(html).toContain("v1.2.0 available, not tested with this Harness version");
    expect(html).toContain("Install anyway");
    expect(html).toContain("Reinstall");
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
    const planned = renderToStaticMarkup(<ul><DesignAppRow s={entry({ planned: true, installNote: "Not released yet: no release." })} onAct={async () => entry({})} onOpenMcp={() => {}} /></ul>);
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
