import { HOST_DRAWING_SERVERS, type McpCatalogItem } from "@t3lab/protocol";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { T3LAB_CATALOG, builtinPackages } from "../src/tools/catalogEntries.js";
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
    expect(ids).toEqual(["t3lab-revit-mcp", "t3lab-autocad", "t3lab-sketchup", "t3lab-archicad", "t3lab-tekla"]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of T3LAB_CATALOG) {
      expect(e, e.id).toMatchObject({ publisher: "T3Lab", trust: "first-party", network: "localhost", platforms: ["win32"], runtime: { kind: "bridge" } });
      expect(e.repoUrl, e.id).toMatch(/^https:\/\/github\.com\/thanhtranarch\/t3lab_mcp-[a-z]+$/);
      expect(HOST_DRAWING_SERVERS as readonly string[], e.id).toContain(e.id);
      // The bridge lives in the add-in's own %APPDATA% folder and runs isolated (-I).
      expect(e.bridge, e.id).toEqual([expect.stringMatching(/^T3Lab[A-Za-z]+$/), "bridge.py"]);
      expect(e.args, e.id).toEqual(["-I", "{bridge}"]);
    }
  });

  it("pins SketchUp and Archicad to their own repositories, marked planned until a release exists", () => {
    const sketchup = T3LAB_CATALOG.find((e) => e.id === "t3lab-sketchup")!;
    const archicad = T3LAB_CATALOG.find((e) => e.id === "t3lab-archicad")!;
    expect(sketchup.repoUrl).toBe("https://github.com/thanhtranarch/t3lab_mcp-sketchup");
    expect(archicad.repoUrl).toBe("https://github.com/thanhtranarch/t3lab_mcp-archicad");
    for (const e of [sketchup, archicad]) {
      expect(e.planned, e.id).toBe(true);
      // Nothing to run yet: no install command, and no licence claimed for a repository without one.
      expect(e.install.command, e.id).toBe("");
      expect(e.install.note, e.id).toMatch(/Not released yet/);
      expect(e.license, e.id).toBeUndefined();
      // The part inside the host program has its own step, done by the user there.
      expect(e.hostPart, e.id).toMatch(/127\.0\.0\.1/);
      expect(e.needs, e.id).not.toMatch(/__/);
    }
    expect(sketchup.hostPart).toMatch(/extension/i);
    expect(sketchup.hostPart).toMatch(/Extension Manager/);
    expect(archicad.hostPart).toMatch(/add-on/i);
    expect(archicad.hostPart).toMatch(/Add-On Manager/);
    expect(sketchup.bridge[0]).toBe("T3LabSketchUp");
    expect(archicad.bridge[0]).toBe("T3LabArchicad");
  });

  it("Tekla is released: installs from its latest release, nothing inside Tekla, the bridge starts the agent", () => {
    const tekla = T3LAB_CATALOG.find((e) => e.id === "t3lab-tekla")!;
    expect(tekla.planned).toBeUndefined();
    expect(tekla.repoUrl).toBe("https://github.com/thanhtranarch/t3lab_mcp-tekla");
    expect(tekla.install.command).toMatch(/t3lab_mcp-tekla\/releases\/latest\/download\/install\.ps1/);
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

  it("shows planned entries as not released, with what is coming and nothing to install", async () => {
    const pc = fakePc();
    const c = new McpCatalog({ tools: new ToolHost(), file: null, env: pc.env, platform: "win32" });
    for (const id of ["t3lab-sketchup", "t3lab-archicad"]) {
      const item = byId(c.list(), id);
      expect(item, id).toMatchObject({ runtime: "bridge", planned: true, installCommand: "", state: "not-installed", trust: "first-party", network: "localhost" });
      expect(item.detail, id).toMatch(/Not released yet: thanhtranarch\/t3lab_mcp-(sketchup|archicad) has no release/);
      expect(item.hostPart, id).toBeTruthy();
      await expect(c.connect(id), id).rejects.toThrow(/Not released yet/);
      await expect(c.install(id), id).rejects.toThrow(/own installer/);
    }
    // Revit and AutoCAD are released: not planned, and their usual message.
    expect(byId(c.list(), "t3lab-revit-mcp").planned).toBeUndefined();
    expect(byId(c.list(), "t3lab-revit-mcp").detail).toMatch(/Bridge not found/);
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
