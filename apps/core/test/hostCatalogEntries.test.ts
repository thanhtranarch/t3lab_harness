import { HOST_DRAWING_SERVERS, type McpCatalogItem } from "@t3lab/protocol";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { T3LAB_CATALOG, builtinPackages, type BridgeEntry } from "../src/tools/catalogEntries.js";
import { ToolHost } from "../src/tools/host.js";
import { McpCatalog } from "../src/tools/mcpCatalog.js";

const byId = (items: McpCatalogItem[], id: string) => items.find((i) => i.id === id)!;

/** A fake %APPDATA% with nothing installed. */
function fakePc() {
  const root = mkdtempSync(join(tmpdir(), "t3-hostcat-"));
  const appData = join(root, "AppData", "Roaming");
  mkdirSync(appData, { recursive: true });
  const put = (file: string) => {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "# bridge\n");
    return file;
  };
  return { root, appData, put, env: { APPDATA: appData, PATH: join(root, "bin") } as NodeJS.ProcessEnv };
}

describe("T3Lab host bridges in the catalogue (Revit, AutoCAD, SketchUp, Archicad, Tekla)", () => {
  it("are first-party, Windows only, localhost only, with unique ids from the host drawing rule", () => {
    const ids = T3LAB_CATALOG.map((e) => e.id);
    expect(ids).toEqual(["t3lab-revit-mcp", "t3lab-autocad", "t3lab-sketchup", "t3lab-archicad", "t3lab-tekla", "t3lab-lite"]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of T3LAB_CATALOG) {
      expect(e, e.id).toMatchObject({ publisher: "T3Lab", trust: "first-party", network: "localhost", platforms: ["win32"], runtime: { kind: "bridge" } });
      expect(e.repoUrl, e.id).toMatch(/^https:\/\/github\.com\/thanhtranarch\/(t3lab_mcp\/tree\/main\/hosts\/[a-z]+|T3LabLite)$/);
      expect(HOST_DRAWING_SERVERS as readonly string[], e.id).toContain(e.id);
      // The bridge lives in the add-in's own %APPDATA% folder and runs isolated (-I).
      expect(e.bridge, e.id).toEqual([expect.stringMatching(/^T3Lab[A-Za-z]+$/), "bridge.py"]);
      expect(e.args, e.id).toEqual(["-I", "{bridge}"]);
    }
  });

  it("SketchUp and Archicad are released: their own folders, an install command, and the part inside the program", () => {
    const sketchup = T3LAB_CATALOG.find((e) => e.id === "t3lab-sketchup")!;
    const archicad = T3LAB_CATALOG.find((e) => e.id === "t3lab-archicad")!;
    expect(sketchup.repoUrl).toBe("https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/sketchup");
    expect(archicad.repoUrl).toBe("https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/archicad");
    for (const e of [sketchup, archicad]) {
      expect(e.planned, e.id).toBeUndefined();
      expect(e.install.command, e.id).toMatch(/install\.ps1/);
      expect(e.install.note, e.id).not.toMatch(/Not released yet/);
      // The part inside the host program has its own step, done by the user there.
      expect(e.hostPart, e.id).toMatch(/127\.0\.0\.1/);
      expect(e.needs, e.id).not.toMatch(/__/);
    }
    expect(sketchup.hostPart).toMatch(/Extension Manager/);
    expect(archicad.hostPart).toMatch(/Add-On Manager/);
    expect(sketchup.bridge[0]).toBe("T3LabSketchUp");
    expect(archicad.bridge[0]).toBe("T3LabArchicad");
  });

  it("Tekla is released: installs from its latest release, nothing inside Tekla, the bridge starts the agent", () => {
    const tekla = T3LAB_CATALOG.find((e) => e.id === "t3lab-tekla")!;
    expect(tekla.planned).toBeUndefined();
    expect(tekla.repoUrl).toBe("https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/tekla");
    expect(tekla.install.command).toMatch(/t3lab_mcp\/releases\/latest\/download\/install\.ps1/);
    expect(tekla.hostPart).toMatch(/T3LabTekla\.exe/);
    expect(tekla.hostPart).toMatch(/127\.0\.0\.1/);
    expect(tekla.bridge[0]).toBe("T3LabTekla");
  });

  it("released bridges carry an install command; package entries keep their licence and pins", () => {
    for (const e of T3LAB_CATALOG.filter((x) => !x.planned)) expect(e.install.command, e.id).not.toBe("");
    const b = builtinPackages();
    expect(b.error).toBeUndefined();
    for (const e of b.entries) {
      expect(e.license, e.id).toMatch(/\S/);
      expect(e.runtime.version, e.id).toMatch(/^\d+(\.\d+)+/);
      expect(T3LAB_CATALOG.some((x) => x.id === e.id), e.id).toBe(false);
    }
  });

  it("shows a planned entry as not released, with what is coming and nothing to install", async () => {
    const pc = fakePc();
    // No built-in entry is planned today: a repository without a release would look like this.
    const base = T3LAB_CATALOG.find((e) => e.id === "t3lab-sketchup")!;
    const planned: BridgeEntry = { ...base, id: "t3lab-future", planned: true, repoUrl: "https://github.com/thanhtranarch/t3lab_mcp-future", bridge: ["T3LabFuture", "bridge.py"], install: { command: "", note: "Not released yet: thanhtranarch/t3lab_mcp-future has no release." } };
    const c = new McpCatalog({ tools: new ToolHost(), file: null, env: pc.env, platform: "win32", entries: [planned] });
    const item = byId(c.list(), "t3lab-future");
    expect(item).toMatchObject({ runtime: "bridge", planned: true, installCommand: "", state: "not-installed", trust: "first-party", network: "localhost" });
    expect(item.detail).toMatch(/Not released yet: thanhtranarch\/t3lab_mcp-future has no release/);
    expect(item.hostPart).toBeTruthy();
    await expect(c.connect("t3lab-future")).rejects.toThrow(/Not released yet/);
    await expect(c.install("t3lab-future")).rejects.toThrow(/own installer/);
    // The released built-in entries show the usual message.
    const builtIn = new McpCatalog({ tools: new ToolHost(), file: null, env: pc.env, platform: "win32" });
    for (const id of ["t3lab-revit-mcp", "t3lab-sketchup", "t3lab-archicad", "t3lab-tekla"]) {
      expect(byId(builtIn.list(), id).planned, id).toBeUndefined();
      expect(byId(builtIn.list(), id).detail, id).toMatch(/Bridge not found/);
    }
  });

  it("finds T3Lab Lite with the newest private Python it unpacked, and connects next to the Revit add-in", () => {
    const pc = fakePc();
    const c = new McpCatalog({ tools: new ToolHost(), file: null, env: pc.env, platform: "win32" });
    const bridge = pc.put(join(pc.appData, "T3LabAI", "bridge.py"));
    expect(byId(c.list(), "t3lab-lite")).toMatchObject({ state: "not-installed", bridgePath: bridge, detail: expect.stringMatching(/no Python/) });
    const py = (v: string) => pc.put(join(pc.appData, "T3LabAI", "python", v, "tools", "python.exe"));
    py("3.9.13");
    const newest = py("3.14.2");
    // A download that did not finish has no python.exe; other folders are not versions.
    mkdirSync(join(pc.appData, "T3LabAI", "python", "3.15.0"), { recursive: true });
    py("tmp");
    expect(byId(c.list(), "t3lab-lite")).toMatchObject({ state: "ready", python: newest });
  });

  it("finds a development build of the SketchUp or Archicad bridge in its %APPDATA% folder", () => {
    const pc = fakePc();
    const c = new McpCatalog({ tools: new ToolHost(), file: null, env: pc.env, platform: "win32" });
    const bridge = pc.put(join(pc.appData, "T3LabSketchUp", "bridge.py"));
    // Bridge found, no Python yet: the usual message, not "not released".
    expect(byId(c.list(), "t3lab-sketchup")).toMatchObject({ state: "not-installed", bridgePath: bridge, detail: expect.stringMatching(/no Python/) });
    expect(byId(c.list(), "t3lab-archicad").bridgePath).toBe(join(pc.appData, "T3LabArchicad", "bridge.py"));
    expect(byId(c.list(), "t3lab-tekla").bridgePath).toBe(join(pc.appData, "T3LabTekla", "bridge.py"));
  });
});
