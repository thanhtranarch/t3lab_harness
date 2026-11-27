import type { Actor, AutocadChangeItem, ChangeSet } from "@t3lab/protocol";
import * as nodeFs from "node:fs";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AutocadInstaller, PACKAGE_FILE, detectAutocad, packageContentsXml, readPackageContents } from "../src/addin/autocadInstall.js";
import type { AddinFs } from "../src/addin/install.js";
import { HostBridge } from "../src/bridge/hostBridge.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { AutocadServer } from "../src/tools/autocad.js";
import { RevitServer } from "../src/tools/revit.js";
import type { CallContext } from "../src/tools/types.js";
import { fakeAutocad, sampleDrawing } from "./fakeAutocad.js";
import { fakeRevit, until } from "./fakeRevit.js";

const AGENT: Actor = { kind: "agent", id: "native", label: "Claude" };

let bridge: HostBridge;
afterEach(() => bridge?.stop());

async function setup(opts: { readOnly?: boolean; timeoutMs?: number; silent?: string[] } = {}) {
  bridge = new HostBridge(join(mkdtempSync(join(tmpdir(), "t3-acad-")), "b.sock"), { timeoutMs: opts.timeoutMs ?? 2000 });
  await bridge.start();
  const drawing = sampleDrawing();
  const acad = await fakeAutocad(bridge.path, drawing, opts);
  await until(() => bridge.sessions().length === 1);
  const store = new Store(openDatabase(":memory:"));
  const conv = store.createConversation().id;
  const changes = new ChangeSets({ dir: null, bus: new EventBus(store), rootFor: () => null, revit: bridge });
  const server = new AutocadServer(bridge);
  const ctx: CallContext = { conversationId: conv, rootFolder: null, autocadStaging: { stage: (doc, rows) => changes.stageAutocad(conv, doc, rows, AGENT) } };
  const call = (name: string, args: unknown = {}) => server.call(name, args, ctx);
  return { drawing, acad, changes, server, call, ctx, conv };
}

describe("AutoCAD tools with a fake plug-in (6.7)", () => {
  it("lists tools with risk classes: reads are read, the two writes are staged writes", async () => {
    const { server } = await setup();
    const tools = server.listTools();
    expect(tools.map((t) => t.name)).toEqual(["status", "drawing", "layers", "blocks", "block_attributes", "text_search", "layouts", "xrefs", "entity_counts", "set_attributes", "rename_layers"]);
    expect(tools.filter((t) => t.risk === "write").map((t) => [t.name, t.staged])).toEqual([["set_attributes", true], ["rename_layers", true]]);
    expect(server.info()).toMatchObject({ status: "ready", detail: "Connected: A-101.dwg (AutoCAD 2026)", hosts: [{ app: "AutoCAD", version: "2026", addinVersion: "0.1.0" }] });
  });

  it("reads drawing, layers, blocks, title block attributes, text, layouts, xrefs and counts", async () => {
    const { call } = await setup();
    expect((await call("status")).text).toContain("autocad-1\t2026\tA-101.dwg\tyes");
    expect((await call("drawing")).text).toMatch(/version: AC1032[\s\S]*units: Millimeters/);
    expect((await call("layers")).text.split("\n")[0]).toBe("name\ton\tfrozen\tlocked\tplot\tcolor\tlinetype\tentities\tcurrent");
    expect((await call("blocks", { withAttributes: true })).text).toBe("name\treferences\tattributes\tdynamic\tdescription\nTB-A1\t2\tSHEET_NO, TITLE, REV\tfalse\t");
    const tb = (await call("block_attributes", { block: "tb-a1" })).text.split("\n");
    expect(tb[0]).toBe("handle\tblock\tlayout\tSHEET_NO\tTITLE\tREV");
    expect(tb[2]).toBe("3A0\tTB-A1\tA-102\tA-102\tfirst floor plan\tA");
    expect((await call("text_search", { query: "door" })).text).toContain("4B2\tMText\tModel\tA-ANNO\t\t\tFIRE RATED DOOR 60 MIN");
    expect((await call("text_search", { query: "^A-10\\d$", regex: true })).text).toContain("Attribute");
    expect((await call("text_search", {})).isError).toBe(true);
    expect((await call("layouts")).text).toContain("A-101\t1\t\tDWG To PDF.pc3\tISO A1\t1\t9");
    expect((await call("xrefs")).text).toContain("A-GRID\tResolved\tOverlay");
    expect((await call("entity_counts", { by: "layer" })).text).toMatch(/^137 entities\nlayer\tcount\n0\t3/);
  });

  it("stages a title block change and a layer rename with a dry run, then applies them as one undo mark", async () => {
    const { call, changes, drawing, acad, conv } = await setup();
    const r = await call("set_attributes", { changes: [{ handle: "3a0", tag: "TITLE", value: "FIRST FLOOR PLAN" }, { handle: "FFF", tag: "TITLE", value: "x" }] });
    expect(r.isError).toBe(false);
    const out = JSON.parse(r.text) as { staged: string; notStaged: string };
    expect(out.staged).toContain("3A0\tBlock reference\tTB-A1\tTITLE\tfirst floor plan\tFIRST FLOOR PLAN");
    expect(out.notStaged).toMatch(/No block reference with handle FFF/);
    expect((await call("rename_layers", { items: [{ name: "A-DOOR", newName: "A-DOOR-NEW" }, { name: "0", newName: "zero" }] })).isError).toBe(false);
    expect((await call("rename_layers", { items: [{ name: "A-WALL", newName: "bad|name" }] })).text).toMatch(/not a valid layer name/);
    // The dry run changed nothing.
    expect(drawing.refs["3A0"]!.attributes.TITLE).toBe("first floor plan");
    expect(drawing.layers["A-DOOR"]).toBeDefined();
    const set = changes.open(conv, "autocad") as ChangeSet;
    expect(set.document).toMatchObject({ title: "A-101.dwg", path: "C:\\Projects\\Tower\\A-101.dwg", version: "2026" });
    expect(set.items.map((i) => [(i as AutocadChangeItem).field, (i as AutocadChangeItem).after])).toEqual([["TITLE", "FIRST FLOOR PLAN"], ["Name", "A-DOOR-NEW"]]);
    const applied = await changes.apply(set.id);
    expect(applied.state).toBe("applied");
    expect(applied.items.map((i) => i.status)).toEqual(["applied", "applied"]);
    expect(applied.undoName).toBe("T3Lab: 2 changes");
    expect(drawing.refs["3A0"]!.attributes.TITLE).toBe("FIRST FLOOR PLAN");
    expect(drawing.layers["A-DOOR-NEW"]).toBeDefined();
    expect(drawing.undoMarks).toEqual(["T3Lab: 2 changes"]);
    const sent = acad.seen.find((s) => s.method === "changes.apply")!.params;
    expect(sent).toMatchObject({ document: "C:\\Projects\\Tower\\A-101.dwg", ops: [{ kind: "setAttribute", handle: "3A0", expected: "first floor plan" }, { kind: "renameLayer", name: "A-DOOR", expected: "A-DOOR" }] });
    expect(typeof sent.notAfter).toBe("number");
  });

  it("skips a row whose value changed after the dry run, and refuses read-only drawings and calls without a change set", async () => {
    const { call, changes, drawing, server, conv } = await setup();
    await call("set_attributes", { changes: [{ handle: "2F1", tag: "REV", value: "C" }] });
    drawing.refs["2F1"]!.attributes.REV = "B1"; // someone edited it in AutoCAD
    const set = await changes.apply(changes.open(conv, "autocad")!.id);
    expect(set.items[0]).toMatchObject({ status: "conflict", message: expect.stringMatching(/changed after the dry run/) });
    expect(drawing.refs["2F1"]!.attributes.REV).toBe("B1");
    const noSet = await server.call("set_attributes", { changes: [{ handle: "2F1", tag: "REV", value: "C" }] }, { conversationId: "c", rootFolder: null });
    expect(noSet).toMatchObject({ isError: true, text: expect.stringMatching(/change set/) });
    await expect(changes.undo(set.id, set.items[0]!.id)).rejects.toThrow(/undone in AutoCAD/);
  });

  it("refuses to stage in a read-only drawing", async () => {
    const { call } = await setup({ readOnly: true });
    expect(await call("set_attributes", { changes: [{ handle: "2F1", tag: "REV", value: "C" }] })).toMatchObject({ isError: true, text: expect.stringMatching(/read-only/) });
  });

  it("says AutoCAD is busy and changes nothing when the plug-in does not answer Apply", async () => {
    const { call, changes, drawing, conv } = await setup({ timeoutMs: 200, silent: ["changes.apply"] });
    await call("set_attributes", { changes: [{ handle: "2F1", tag: "REV", value: "C" }] });
    const id = changes.open(conv, "autocad")!.id;
    await expect(changes.apply(id)).rejects.toThrow(/did not answer[\s\S]*Nothing was changed in the drawing/);
    expect(changes.get(id).state).toBe("open");
    expect(drawing.refs["2F1"]!.attributes.REV).toBe("B");
  });

  it("keeps Revit and AutoCAD apart on the one pipe", async () => {
    const { server } = await setup();
    await fakeRevit(bridge.path, "Tower-ARC", {});
    await until(() => bridge.sessions().length === 2);
    const revit = new RevitServer(bridge);
    expect(revit.info().detail).toBe("Connected: Tower-ARC (Revit 2025)");
    expect(server.info().detail).toBe("Connected: A-101.dwg (AutoCAD 2026)");
    expect((await server.call("layers", {}, { conversationId: "c", rootFolder: null })).isError).toBe(false);
  });
});

describe("AutoCAD plug-in install per user (bundle in ApplicationPlugins)", () => {
  function pc(years = ["2025", "2026"]) {
    const root = mkdtempSync(join(tmpdir(), "t3-acadi-"));
    const appData = join(root, "Roaming");
    const bundle = join(root, "bundle");
    for (const y of years) {
      mkdirSync(join(bundle, y), { recursive: true });
      writeFileSync(join(bundle, y, "T3Lab.AutoCAD.dll"), `dll ${y} v1`);
      writeFileSync(join(bundle, y, "T3Lab.AutoCAD.Core.dll"), `core ${y}`);
      writeFileSync(join(bundle, y, "T3Lab.AutoCAD.pdb"), "symbols");
    }
    writeFileSync(join(bundle, "addin.json"), JSON.stringify({ name: "T3Lab Harness", version: "0.1.0", years }));
    mkdirSync(join(appData, "Autodesk", "AutoCAD 2026"), { recursive: true });
    const plugins = join(appData, "Autodesk", "ApplicationPlugins", "T3Lab.AutoCAD.bundle");
    return { root, appData, bundle, plugins, env: { appData, programFiles: [join(root, "PF")] } };
  }

  it("writes PackageContents.xml with one component per AutoCAD series", () => {
    const xml = packageContentsXml("0.1.0", "0.1.0", ["2024", "2025", "2026", "2027"]);
    expect(xml).toContain('<ApplicationPackage SchemaVersion="1.0" AutodeskProduct="AutoCAD" ProductType="Application"');
    expect(xml).toContain('<RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="R24.3" SeriesMax="R26.0" />');
    expect(xml).toContain('SeriesMin="R25.1" SeriesMax="R25.1"');
    expect(xml).toContain('ModuleName="./Contents/0.1.0/2027/T3Lab.AutoCAD.dll"');
    expect(xml.match(/LoadOnAutoCADStartup="True"/g)?.length).toBe(4);
  });

  it("detects AutoCAD years, installs for the ones found, repairs, and uninstalls only our files", () => {
    const p = pc();
    const i = new AutocadInstaller({ bundleDir: p.bundle, env: p.env });
    expect(detectAutocad(p.env, "2026")).toEqual({ found: true, by: "AutoCAD's per-user settings" });
    expect(i.status()).toMatchObject({ available: true, version: "0.1.0", state: "not-installed", years: expect.arrayContaining([expect.objectContaining({ year: "2026", series: "R25.1", autocadFound: true, installed: false })]) });
    const r = i.install();
    expect(r).toMatchObject({ action: "installed", folder: "0.1.0", years: ["2026"] });
    expect(readFileSync(join(p.plugins, "Contents", "0.1.0", "2026", "T3Lab.AutoCAD.dll"), "utf8")).toBe("dll 2026 v1");
    expect(nodeFs.existsSync(join(p.plugins, "Contents", "0.1.0", "2026", "T3Lab.AutoCAD.pdb"))).toBe(false);
    expect(readPackageContents(p.plugins)).toEqual({ version: "0.1.0", folder: "0.1.0", years: ["2026"] });
    expect(r.status.state).toBe("current");
    expect(i.install().action).toBe("unchanged");
    nodeFs.rmSync(join(p.plugins, "Contents", "0.1.0", "2026", "T3Lab.AutoCAD.dll"));
    expect(i.status().state).toBe("broken");
    expect(i.install().action).toBe("updated");
    // Other bundles in ApplicationPlugins are not touched.
    mkdirSync(join(p.appData, "Autodesk", "ApplicationPlugins", "Other.bundle"), { recursive: true });
    expect(i.uninstall().action).toBe("removed");
    expect(nodeFs.existsSync(p.plugins)).toBe(false);
    expect(nodeFs.existsSync(join(p.appData, "Autodesk", "ApplicationPlugins", "Other.bundle"))).toBe(true);
  });

  it("installs side by side when AutoCAD has the old DLL open, and never with no AutoCAD", () => {
    const p = pc();
    new AutocadInstaller({ bundleDir: p.bundle, env: p.env }).install();
    writeFileSync(join(p.bundle, "2026", "T3Lab.AutoCAD.dll"), "dll 2026 v2");
    const lockedDll = join(p.plugins, "Contents", "0.1.0", "2026", "T3Lab.AutoCAD.dll");
    const lockErr = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    const fs: AddinFs = { ...nodeFs, copyFileSync: (s, d) => (String(d) === lockedDll ? (() => { throw lockErr(); })() : nodeFs.copyFileSync(s, d)), rmSync: (f, o) => (String(f) === lockedDll ? (() => { throw lockErr(); })() : nodeFs.rmSync(f, o)) };
    const r = new AutocadInstaller({ bundleDir: p.bundle, env: p.env, fs }).install();
    expect(r).toMatchObject({ action: "side-by-side", folder: "0.1.0-2", restartAutocad: true, leftover: [lockedDll] });
    expect(readFileSync(join(p.plugins, PACKAGE_FILE), "utf8")).toContain("./Contents/0.1.0-2/2026/T3Lab.AutoCAD.dll");
    const none = pc();
    nodeFs.rmSync(join(none.appData, "Autodesk", "AutoCAD 2026"), { recursive: true });
    expect(new AutocadInstaller({ bundleDir: none.bundle, env: none.env }).install()).toMatchObject({ action: "skipped", status: { state: "no-autocad" } });
    expect(new AutocadInstaller({ bundleDir: undefined, env: none.env }).status()).toMatchObject({ available: false, detail: expect.stringMatching(/does not include/) });
  });
});
