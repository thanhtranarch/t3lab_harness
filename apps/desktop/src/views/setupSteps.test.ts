import type { HostAddinStatus, McpCatalogItem } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { vi } from "../i18n/vi";
import {
  SETUP_STEPS, answeringVersions, catalogApp, connectPlan, designAppLines, firstOpenStep, hostYear, nextStep, prevStep, readyApps, setupIdeas, stepMark, type IdeaId,
} from "./setupSteps";

const host = (over: Partial<HostAddinStatus>): HostAddinStatus => ({
  id: "revit", app: "Revit", installed: null, running: [], updateAvailable: false, allowed: true, canInstall: true, probed: true,
  pinned: { tag: "v1", version: "1.0.0", url: "", sha256: "", repo: "thanhtranarch/t3lab_mcp" }, ...over,
} as HostAddinStatus);
const running = (hostVersion: string | undefined, supported = true) => ({ port: 48910, version: "1.2.0", supported, ...(hostVersion ? { hostVersion } : {}) });
const bridge = (id: string, over: Partial<McpCatalogItem> = {}): McpCatalogItem => ({
  id, name: `T3Lab ${id} MCP`, publisher: "T3Lab", runtime: "bridge", state: "not-installed", repoUrl: `https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/${id.replace("t3lab-", "")}`,
  description: "", needs: "", trust: "first-party", network: "localhost", source: "builtin", installCommand: "", toolCount: 0, readTools: 0, ...over,
} as McpCatalogItem);

describe("setup steps: order", () => {
  it("has the four steps in order, and Continue and Back stop at the ends", () => {
    expect(SETUP_STEPS).toEqual(["ai", "apps", "project", "start"]);
    expect(nextStep("ai")).toBe("apps");
    expect(nextStep("project")).toBe("start");
    expect(nextStep("start")).toBe("start");
    expect(prevStep("apps")).toBe("ai");
    expect(prevStep("ai")).toBe("ai");
  });

  it("opens on the first step that is not set up, or on Start when all are", () => {
    expect(firstOpenStep({ ai: false, apps: false, project: false })).toBe("ai");
    expect(firstOpenStep({ ai: true, apps: false, project: true })).toBe("apps");
    expect(firstOpenStep({ ai: true, apps: true, project: false })).toBe("project");
    expect(firstOpenStep({ ai: true, apps: true, project: true })).toBe("start");
  });

  it("marks a step that is set up with a check, the others with their number; Start always has its number", () => {
    const done = { ai: true, apps: false, project: true };
    expect(SETUP_STEPS.map((s) => stepMark(s, done))).toEqual([{ kind: "done" }, { kind: "number", n: 2 }, { kind: "done" }, { kind: "number", n: 4 }]);
  });
});

describe("setup steps: design app versions", () => {
  it("reads the year from Revit's and AutoCAD's version text", () => {
    expect(hostYear("2026 (26.0.4.409)")).toBe("2026");
    expect(hostYear("R25.0s (LMS Tech)")).toBe("2025");
    expect(hostYear("R24.3s (LMS Tech)")).toBe("2024");
    expect(hostYear("Civil 3D 2024")).toBe("2024");
    expect(hostYear("R99.9")).toBe("R99.9");
    expect(hostYear("")).toBeUndefined();
    expect(hostYear(undefined)).toBeUndefined();
  });

  it("lists each answering version once, in order, without windows whose add-in is too old", () => {
    expect(answeringVersions([running("2025 (25.4)"), running("2024 (24.3)"), running("2025 (25.4)"), running("2023", false), running(undefined)])).toEqual(["2024", "2025"]);
    expect(answeringVersions([])).toEqual([]);
  });
});

describe("setup steps: design apps", () => {
  const autocad = (over: Partial<HostAddinStatus> = {}) => host({ id: "autocad", app: "AutoCAD", ...over });
  const catalog = [bridge("t3lab-revit-mcp", { state: "connected" }), bridge("t3lab-sketchup", { state: "ready" }), bridge("t3lab-archicad", { planned: true }), bridge("t3lab-tekla"), bridge("other", { publisher: "Someone" })];

  it("lists every design app once, in a fixed order, from the add-in status and the catalogue", () => {
    const lines = designAppLines([autocad(), host({})], catalog);
    expect(lines.map((l) => [l.app, l.kind, l.id])).toEqual([
      ["revit", "addin", "revit"], ["autocad", "addin", "autocad"], ["sketchup", "bridge", "t3lab-sketchup"], ["archicad", "bridge", "t3lab-archicad"], ["tekla", "bridge", "t3lab-tekla"],
    ]);
    expect(lines.map((l) => l.name)).toEqual(["Revit", "AutoCAD", "SketchUp", "Archicad", "Tekla"]);
    expect(catalogApp("t3lab-revit-mcp")).toBeUndefined();
    expect(catalogApp("t3lab-tekla")).toBe("tekla");
  });

  it("says which versions answer, and what each app needs next", () => {
    const lines = designAppLines([
      host({ installed: { version: "1.2.0", folder: "x" }, running: [running("2025 (25.4)"), running("2024 (24.3)")] }),
      autocad({ installed: { version: "1.0.0", folder: "y" } }),
    ], catalog);
    expect(lines[0]).toMatchObject({ state: "answering", versions: ["2024", "2025"], count: 2 });
    expect(lines[1]!.state).toBe("waiting");
    expect(lines.slice(2).map((l) => l.state)).toEqual(["connect", "planned", "missing"]);
  });

  it("waits for the running windows before it says an installed add-in is not answering", () => {
    expect(designAppLines([host({ installed: { version: "1.2.0", folder: "x" }, probed: false })], [])[0]!.state).toBe("checking");
  });

  it("sends a too-old add-in to Connections, and never offers what cannot be done here", () => {
    expect(designAppLines([host({ installed: { version: "0.9.0", folder: "x" }, running: [running("2024", false)] })], [])[0]!.state).toBe("update");
    expect(designAppLines([host({ windowsOnly: true, canInstall: false })], [])[0]!.state).toBe("unavailable");
    expect(designAppLines([host({ allowed: false })], [])[0]!.state).toBe("unavailable");
    expect(designAppLines([host({ canInstall: false, detail: "Needs Windows 10 or later." })], [])[0]).toMatchObject({ state: "unavailable", detail: "Needs Windows 10 or later." });
    expect(designAppLines([], [bridge("t3lab-tekla", { state: "ready", managed: true })])[0]!.state).toBe("unavailable");
    expect(designAppLines([], [bridge("t3lab-tekla", { state: "unsupported" })])[0]!.state).toBe("unavailable");
    // A bridge that failed can be tried again, unless it comes from mcp.json.
    expect(designAppLines([], [bridge("t3lab-tekla", { state: "error", detail: "Python not found" })])[0]).toMatchObject({ state: "connect", detail: "Python not found" });
    expect(designAppLines([], [bridge("t3lab-tekla", { state: "error", fromMcpJson: true })])[0]!.state).toBe("missing");
  });

  it("Connect all installs the missing add-ins and connects the bridges found, nothing else", () => {
    const lines = designAppLines([host({}), autocad({ installed: { version: "1.0.0", folder: "y" } })], catalog);
    expect(connectPlan(lines)).toEqual([{ id: "revit", kind: "addin" }, { id: "t3lab-sketchup", kind: "bridge" }]);
    expect(connectPlan([])).toEqual([]);
  });

  it("counts an app as set up when it answers, waits for its program, or is being checked", () => {
    const lines = designAppLines([
      host({ installed: { version: "1.2.0", folder: "x" }, running: [running("2025")] }),
      autocad({ installed: { version: "1.0.0", folder: "y" }, probed: false }),
    ], [bridge("t3lab-tekla", { state: "connected" }), bridge("t3lab-sketchup", { state: "ready" })]);
    expect(readyApps(lines)).toEqual(["revit", "autocad", "tekla"]);
  });
});

describe("setup steps: suggestions", () => {
  it("gives three suggestions from the apps that are set up, one app after another", () => {
    expect(setupIdeas(["revit"])).toEqual(["RevitDoors", "RevitSheets", "RevitWalls"]);
    expect(setupIdeas(["autocad", "revit"])).toEqual(["RevitDoors", "CadLayers", "RevitSheets"]);
    expect(setupIdeas(["tekla", "sketchup", "archicad", "revit"])).toEqual(["RevitDoors", "SketchupTags", "ArchicadZones"]);
  });

  it("fills up with general ones, and never repeats one", () => {
    expect(setupIdeas([])).toEqual(["Drawings", "Rfi", "Knowledge"]);
    expect(setupIdeas(["tekla"])).toEqual(["TeklaParts", "Drawings", "Rfi"]);
    const all = setupIdeas(["revit", "autocad", "sketchup", "archicad", "tekla"], 20);
    expect(new Set(all).size).toBe(all.length);
  });

  it("has a label and a prompt for every suggestion, in English and Vietnamese", () => {
    const ids: IdeaId[] = ["RevitDoors", "RevitSheets", "RevitWalls", "CadLayers", "CadBlocks", "SketchupTags", "ArchicadZones", "TeklaParts", "Drawings", "Rfi", "Knowledge"];
    // Every suggestion is reachable: from the apps, or as a general one.
    expect(new Set(setupIdeas(["revit", "autocad", "sketchup", "archicad", "tekla"], 99))).toEqual(new Set(ids));
    for (const cat of [en.welcome, vi.welcome] as Record<string, unknown>[]) {
      for (const id of ids) {
        expect(typeof cat[`idea${id}`], id).toBe("string");
        expect(typeof cat[`idea${id}Prompt`], id).toBe("string");
      }
    }
  });
});
