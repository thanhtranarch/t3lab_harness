import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { guardCsvText, type ClashSet, type ClashSetWithClashes, type Issue, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { clashStatus, columnFor, parseClashCsv, parseClashReport, parseCsvRows, parseNavisworksHtml, parseNavisworksXml, parsePoint, splitGrid } from "../src/clash/parse.js";
import { ClashService } from "../src/clash/service.js";
import { parseXml } from "../src/clash/xml.js";
import { IssueStore } from "../src/issues/store.js";
import { loadConfig } from "../src/config.js";
import { ToolHost } from "../src/tools/host.js";
import { ClashToolServer } from "../src/tools/clash.js";

const FIX = fileURLToPath(new URL("./fixtures/clash/", import.meta.url));
const read = (f: string) => readFileSync(join(FIX, f), "utf8");

describe("Navisworks XML clash report", () => {
  const r = parseNavisworksXml(read("navisworks-report.xml"));

  it("reads tests, results, status, distance, point, grid, level and both objects", () => {
    expect(r.format).toBe("navisworks-xml");
    expect(r.units).toBe("m");
    expect(r.tests).toEqual([
      { name: "ARC vs STR", count: 2, type: "hard", tolerance: 0.01 },
      { name: "MEP vs STR", count: 2, type: "clearance", tolerance: 0.05 },
    ]);
    expect(r.warnings).toEqual([]);
    expect(r.clashes.map((c) => c.id)).toEqual(["ARC vs STR/Clash1", "ARC vs STR/Clash2", "MEP vs STR/Clash1", "MEP vs STR/Clash2"]);
    expect(r.clashes[0]).toEqual({
      id: "ARC vs STR/Clash1", test: "ARC vs STR", name: "Clash1", guid: "0b5c7a4e-1f1e-4a39-9a0c-0c4f3f1a0001",
      status: "new", distance: -0.049, description: "Hard", grid: "B-2", level: "Level 1", point: [2.5, 0.1, 1.2], found: "2026-11-20T09:12:03",
      a: { guid: "2O2Fr$t4X7Zf8NOew3FLOH", layer: "Level 1", path: ["Hospital-ARC.ifc", "Level 1", "IfcWall", "Basic Wall: Exterior 200"], file: "Hospital-ARC.ifc", name: "Basic Wall: Exterior 200", type: "IfcWall" },
      b: { guid: "1hOSvn6df7F8_7GcBWlRGQ", layer: "Level 1", path: ["Hospital-ARC.ifc", "Level 1", "IfcColumn", "Concrete Column 400"], file: "Hospital-ARC.ifc", name: "Concrete Column 400", type: "IfcColumn" },
    });
    const mep = r.clashes[2]!;
    expect(mep.a).toMatchObject({ elementId: 356712, name: "Rectangular Duct & Fittings", type: "Ducts", file: "Hospital-MEP.nwc" });
    expect(mep.b).toMatchObject({ elementId: 298114, file: "Hospital-STR.nwc" });
    expect(r.clashes[3]).toMatchObject({ status: "resolved", distance: 0.01, description: "Clearance < 50 mm", grid: "C-4" });
  });

  it("refuses files that are not clash reports, and never expands entities from a DOCTYPE", () => {
    expect(() => parseNavisworksXml("<html><body/></html>")).toThrow(/no <exchange>/);
    const evil = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><exchange><batchtest><clashtests><clashtest name="T"><clashresults><clashresult name="&xxe;" status="new"/></clashresults></clashtest></clashtests></batchtest></exchange>`;
    const p = parseNavisworksXml(evil);
    expect(p.clashes[0]!.name).toBe("&xxe;");
    expect(p.warnings[0]).toMatch(/0 clash object/);
  });

  it("parses XML pieces: entities, CDATA, comments, self-closing tags", () => {
    const d = parseXml(`<a x='1' y="&lt;2&gt;"><!-- c --><b/>t&#65;<![CDATA[<raw>]]></a>`);
    const a = d.children[0]!;
    expect(a.attrs).toEqual({ x: "1", y: "<2>" });
    expect(a.children.map((c) => c.name)).toEqual(["b"]);
    expect(a.text).toBe("tA<raw>");
  });
});

describe("Navisworks HTML (tabular) and CSV reports", () => {
  it("reads the HTML table with Item 1 / Item 2 columns and the test name", () => {
    const r = parseNavisworksHtml(read("navisworks-report.html"));
    expect(r.format).toBe("navisworks-html");
    expect(r.tests).toEqual([{ name: "MEP vs STR", count: 2 }]);
    expect(r.clashes[0]).toMatchObject({
      id: "MEP vs STR/Clash1", status: "new", distance: -0.03, grid: "C-3", level: "Level 1", point: [12.3, 4.5, 3.1],
      a: { elementId: 356712, layer: "Level 1", name: "Rectangular Duct & Fittings", type: "Ducts" },
      b: { elementId: 298114, layer: "Level 1", name: "W12x26", type: "Structural Framing" },
    });
    expect(r.clashes[1]).toMatchObject({ status: "resolved", description: "Clearance\npipe" });
    expect(() => parseNavisworksHtml("<html><table><tr><td>x</td></tr></table></html>")).toThrow(/No clash table/);
  });

  it("reads a generic CSV with ; and decimal commas, quotes and A / B columns", () => {
    const r = parseClashCsv(read("clashes.csv"));
    expect(r.tests).toEqual([{ name: "ARC vs STR", count: 2 }, { name: "MEP vs STR", count: 1 }]);
    expect(r.clashes[0]).toMatchObject({ id: "ARC vs STR/C-001", status: "active", distance: -0.045, grid: "B-2", level: "Level 1", point: [2.5, 0.1, 1.2], a: { guid: "2O2Fr$t4X7Zf8NOew3FLOH", layer: "Walls", name: "Basic Wall; Exterior 200" }, b: { guid: "1hOSvn6df7F8_7GcBWlRGQ" } });
    expect(r.clashes[1]).toMatchObject({ status: "approved", b: { elementId: 412233, name: 'Column "C1"' } });
    expect(r.clashes[2]).toMatchObject({ status: "new", a: { elementId: 356712 }, b: { elementId: 298114 } });
    expect(r.clashes[2]).not.toHaveProperty("point");
    expect(() => parseClashCsv("a,b\n1,2")).toThrow(/No clash name/);
    // A CSV this app exported: the apostrophe that guards a formula cell is not part of the name.
    expect(parseClashCsv(guardCsvText('Clash,Distance\n"-A1, B2",-0.045')).clashes[0]).toMatchObject({ name: "-A1, B2", distance: -0.045 });
  });

  it("maps headers, statuses, points and grid text", () => {
    expect(columnFor("Item 1 GUID")).toEqual({ side: "a", el: "guid" });
    expect(columnFor("element_b_id")).toEqual({ side: "b", el: "id" });
    expect(columnFor("ElementId2")).toEqual({ side: "b", el: "elementId" });
    expect(columnFor("Clash Name")).toEqual({ field: "name" });
    expect(columnFor("Grid Location")).toEqual({ field: "gridlevel" });
    expect(clashStatus("Reviewed")).toBe("reviewed");
    expect(clashStatus("Closed")).toBe("resolved");
    expect(clashStatus("")).toBe("new");
    expect(parsePoint("x:1.5, y:-2, z:3e1")).toEqual([1.5, -2, 30]);
    expect(splitGrid("C-3 : Level 1")).toEqual({ grid: "C-3", level: "Level 1" });
    expect(splitGrid("C-3")).toEqual({ grid: "C-3" });
    expect(parseCsvRows('a,"b,c"\r\n"x""y",2')).toEqual([["a", "b,c"], ['x"y', "2"]]);
  });

  it("picks the parser by file type", () => {
    expect(parseClashReport("r.XML", read("navisworks-report.xml")).format).toBe("navisworks-xml");
    expect(parseClashReport("r.htm", read("navisworks-report.html")).format).toBe("navisworks-html");
    expect(parseClashReport("r.csv", read("clashes.csv")).format).toBe("csv");
    expect(() => parseClashReport("r.txt", "hello")).toThrow(/Unknown report type/);
  });
});

describe("Clash sets and issues", () => {
  it("imports a report from the project folder, filters, and makes one issue per clash", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-clash-"));
    copyFileSync(join(FIX, "navisworks-report.xml"), join(root, "report.xml"));
    const data = mkdtempSync(join(tmpdir(), "t3-clashdata-"));
    const issues = new IssueStore(join(data, "issues"));
    const svc = new ClashService({ dir: join(data, "clashes"), issues });
    const set = await svc.import("p1", root, "report.xml");
    expect(set).toMatchObject({ projectId: "p1", file: "report.xml", format: "navisworks-xml", count: 4, units: "m" });
    expect(set).not.toHaveProperty("clashes");
    expect(svc.sets("p1").map((s) => s.id)).toEqual([set.id]);
    expect(svc.sets("p2")).toEqual([]);
    expect(svc.list("p1", set.id, { test: "MEP vs STR", status: "resolved" }).clashes.map((c) => c.name)).toEqual(["Clash2"]);
    await expect(svc.import("p1", root, "../outside.xml")).rejects.toThrow(/outside the project folder/);
    await expect(svc.import("p1", root, "report.pdf")).rejects.toThrow(/Pick a Navisworks/);

    const made = svc.makeIssues("p1", set.id, ["ARC vs STR/Clash1", "MEP vs STR/Clash1", "MEP vs STR/Clash2"], "You");
    expect(made.skipped).toBe(0);
    expect(made.created).toHaveLength(3);
    const [i1, i2, i3] = made.created as [Issue, Issue, Issue];
    expect(i1).toMatchObject({
      projectId: "p1", title: "ARC vs STR: Clash1 — Basic Wall: Exterior 200 × Concrete Column 400", status: "open", priority: "normal", labels: ["clash", "ARC vs STR"],
      elements: [{ guid: "2O2Fr$t4X7Zf8NOew3FLOH", file: "Hospital-ARC.ifc", layer: "Level 1", name: "Basic Wall: Exterior 200" }, { guid: "1hOSvn6df7F8_7GcBWlRGQ" }],
      location: { point: [2.5, 0.1, 1.2], grid: "B-2", level: "Level 1" },
      source: { kind: "clash", clashSetId: set.id, clashId: "ARC vs STR/Clash1", test: "ARC vs STR", file: "report.xml" }, createdBy: "You",
    });
    expect(i1.description).toMatch(/Distance -0.049 m\. At B-2, Level 1\./);
    expect(i2.elements.map((e) => e.elementId)).toEqual([356712, 298114]);
    expect(i3.status).toBe("resolved");
    // Again: no duplicates.
    expect(svc.makeIssues("p1", set.id, ["ARC vs STR/Clash1", "ARC vs STR/Clash2"], "You")).toMatchObject({ skipped: 1, created: [expect.objectContaining({ priority: "high" })] });
    expect(new IssueStore(join(data, "issues")).list("p1")).toHaveLength(4);
    expect(svc.delete("p1", set.id)).toBe(true);
    expect(() => svc.get("p1", set.id)).toThrow(/not found/);
    expect(() => svc.get("p1", "../../etc")).toThrow(/not found/);
  });

  it("clash.list (agent tool) reads the newest set of the chat's project", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-clashtool-"));
    writeFileSync(join(root, "c.csv"), read("clashes.csv"));
    const svc = new ClashService({ dir: null, issues: new IssueStore(null) });
    const tool = new ClashToolServer(svc, (c) => (c === "conv1" ? "p1" : null));
    expect((await tool.call("list", {}, { conversationId: "conv1", rootFolder: root })).text).toMatch(/No clash report/);
    await svc.import("p1", root, "c.csv");
    const out = await tool.call("list", { status: "approved" }, { conversationId: "conv1", rootFolder: root });
    expect(out.isError).toBe(false);
    expect(out.text).toMatch(/1 clash\(es\) match/);
    expect(out.text).toMatch(/\| ARC vs STR \| C-002 \| approved \| -0.002 \| A-1 : Level 2 \|/);
    expect(out.text).toMatch(/id 412233/);
    expect((await tool.call("list", {}, { conversationId: "other", rootFolder: null })).isError).toBe(true);
  });
});

describe("Clash RPCs", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  it("imports, lists, makes issues; the CLI token and Revit-less select are refused", async () => {
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", tools: new ToolHost(), apsTools: true });
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=ui`);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once("open", r));
    let id = 0;
    const call = async <T,>(method: string, params: unknown = {}): Promise<T> => {
      const my = ++id;
      ws.send(JSON.stringify({ id: my, method, params }));
      for (let i = 0; i < 300; i++) {
        const m = inbox.find((x) => "id" in x && x.id === my);
        if (m) return "result" in m ? (m.result as T) : Promise.reject(new Error((m as { error: { message: string } }).error.message));
        await new Promise((r) => setTimeout(r, 5));
      }
      throw new Error("timeout");
    };
    const root = mkdtempSync(join(tmpdir(), "t3-clashrpc-"));
    copyFileSync(join(FIX, "navisworks-report.xml"), join(root, "Hospital clashes.xml"));
    writeFileSync(join(root, "readme.md"), "x");
    const project = await call<{ id: string }>("project.create", { name: "H", rootFolder: root });
    expect((await call<{ path: string }[]>("clash.files", { projectId: project.id })).map((f) => f.path)).toEqual(["Hospital clashes.xml"]);
    const set = await call<ClashSet>("clash.import", { projectId: project.id, path: "Hospital clashes.xml" });
    expect((await call<ClashSet[]>("clash.sets", { projectId: project.id })).map((s) => s.id)).toEqual([set.id]);
    const list = await call<ClashSetWithClashes>("clash.list", { projectId: project.id, setId: set.id, status: "new" });
    expect(list.clashes.map((c) => c.id)).toEqual(["ARC vs STR/Clash1", "MEP vs STR/Clash1"]);
    const made = await call<{ created: Issue[] }>("clash.makeIssues", { projectId: project.id, setId: set.id, clashIds: ["MEP vs STR/Clash1"] });
    expect((await call<Issue[]>("issues.list", { projectId: project.id })).map((i) => i.id)).toEqual(made.created.map((i) => i.id));
    await expect(call("clash.showInRevit", { projectId: project.id, setId: set.id, clashId: "ARC vs STR/Clash1" })).rejects.toThrow(/no Revit ElementId/);
    await expect(call("clash.showInRevit", { projectId: project.id, setId: set.id, clashId: "MEP vs STR/Clash1" })).rejects.toThrow(/Revit is not running with the T3Lab Revit MCP add-in/);
    ws.close();
  });
});
