import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { batchIssues, compressGuid, expandGuid, ifcGuidFromUniqueId, isIfcGuid, issuesCsv, summarizeRun, type Actor, type BatchRun, type BusEvent, type CheckDef, type ReportFile, type RevitChangeItem } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { HostBridge } from "../src/bridge/hostBridge.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { ChecksStore } from "../src/checks/checks.js";
import { openDatabase } from "../src/db/database.js";
import { guidFrom } from "../src/reports/bcf.js";

import { issuesPdf, wrap } from "../src/reports/pdf.js";
import { readPdfText } from "../src/drawings/pdf.js";
import { ReportService } from "../src/reports/reports.js";
import { IssueStore } from "../src/issues/store.js";
import { readZip } from "../src/reports/zip.js";
import { RevitServer } from "../src/tools/revit.js";
import { fakeRevitApp, until, type FakeDoc } from "./fakeRevit.js";

const AGENT: Actor = { kind: "agent", id: "native", label: "Model" };
const RUN = "run_1";

function filesSetup(checks?: CheckDef[]) {
  const root = mkdtempSync(join(tmpdir(), "t3-chk-"));
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const project = store.createProject("P", "", root);
  const conv = store.createConversation("C", project.id);
  const checksStore = new ChecksStore(null);
  if (checks) checksStore.set(project.id, checks);
  const changes = new ChangeSets({ dir: null, bus, rootFor: () => root, checks: checksStore, projectFor: () => project.id });
  const events: BusEvent[] = [];
  bus.subscribe(conv.id, (e) => events.push(e));
  return { root, store, bus, conv, changes, checksStore, project, events };
}

describe("checks after a file change set (5.8)", () => {
  it("default checks: JSON and YAML parse, Markdown links; results on the set and in the run summary", async () => {
    const s = filesSetup();
    writeFileSync(join(s.root, "exists.md"), "# here");
    await s.changes.stage(s.conv.id, "data/ok.json", '{"a": 1}', AGENT, RUN);
    await s.changes.stage(s.conv.id, "data/bad.json", '{"a": 1,\n"b": }', AGENT, RUN);
    await s.changes.stage(s.conv.id, "conf.yaml", "a: 1\na: 2\n", AGENT, RUN);
    await s.changes.stage(s.conv.id, "docs/readme.md", "See [here](../exists.md), [gone](missing.md#x), [web](https://example.com) and [top](#top).\n", AGENT, RUN);
    const set = await s.changes.apply(s.changes.open(s.conv.id)!.id);
    expect(set.state).toBe("applied");
    const byKind = Object.fromEntries(set.checks!.map((c) => [c.kind, c]));
    expect(byKind.json_parse).toMatchObject({ status: "failed", failed: 1, checked: 2, failures: [{ path: "data/bad.json" }] });
    expect(byKind.yaml_parse).toMatchObject({ status: "failed", failures: [{ path: "conf.yaml" }] });
    expect(byKind.yaml_parse!.failures[0]!.message).toMatch(/Not valid YAML/);
    expect(byKind.markdown_links).toMatchObject({ status: "failed", failed: 1, failures: [{ path: "docs/readme.md", line: 1, message: "Broken link: missing.md#x" }] });
    // Revit's warning check does not run on a file set.
    expect(byKind.revit_warnings).toBeUndefined();

    // The run summary lists them under checks, with the files.
    const sum = summarizeRun(s.events, { runId: RUN, latest: s.changes.list(s.conv.id) })!;
    const checks = sum.checks.filter((c) => c.kind === "changeset");
    expect(checks).toHaveLength(3);
    expect(checks.map((c) => c.kind === "changeset" && c.result.status)).toEqual(["failed", "failed", "failed"]);
  });

  it("checks are data per project: disabled ones and other targets do not run; bad definitions are refused", async () => {
    const s = filesSetup([{ id: "j", name: "JSON", enabled: false, kind: "json_parse", glob: "**/*.json" }, { id: "m", name: "Links", enabled: true, kind: "markdown_links", glob: "docs/**" }]);
    await s.changes.stage(s.conv.id, "a.json", "{", AGENT, RUN);
    await s.changes.stage(s.conv.id, "docs/a.md", "[x](a.md)", AGENT, RUN);
    const set = await s.changes.apply(s.changes.open(s.conv.id)!.id);
    expect(set.checks).toMatchObject([{ checkId: "m", status: "passed", checked: 1 }]);
    expect(() => s.checksStore.set(s.project.id, [{ id: "x", name: "x", kind: "revit_naming", target: "sheets", field: "number", pattern: "([" }])).toThrow(/regular expression/);
    expect(() => s.checksStore.set(s.project.id, [{ id: "x", name: "a", kind: "json_parse" }, { id: "x", name: "b", kind: "yaml_parse" }])).toThrow(/Two checks/);
    expect(s.checksStore.get("other").defaults).toBe(true);
  });
});

describe("apply to a copy: files", () => {
  it("writes the changed files under _t3lab-copies/<setId>/ and leaves the originals alone", async () => {
    const s = filesSetup();
    writeFileSync(join(s.root, "a.txt"), "old");
    await s.changes.stage(s.conv.id, "a.txt", "new", AGENT, RUN);
    await s.changes.stage(s.conv.id, "sub/b.json", "{", AGENT, RUN);
    const open = s.changes.open(s.conv.id)!;
    const set = await s.changes.applyToCopy(open.id);
    const dest = join(s.root, "_t3lab-copies", open.id);
    expect(set).toMatchObject({ state: "applied-to-copy", copy: { path: dest } });
    expect(set.items.map((i) => i.status)).toEqual(["copied", "copied"]);
    expect(readFileSync(join(s.root, "a.txt"), "utf8")).toBe("old");
    expect(existsSync(join(s.root, "sub", "b.json"))).toBe(false);
    expect(readFileSync(join(dest, "a.txt"), "utf8")).toBe("new");
    // Checks run on the copy.
    expect(set.checks!.find((c) => c.kind === "json_parse")).toMatchObject({ status: "failed", failures: [{ path: "sub/b.json" }] });
    expect(s.events.at(-1)!.type).toBe("changeset.applied");
    const sum = summarizeRun(s.events, { runId: RUN, latest: s.changes.list(s.conv.id) })!;
    expect(sum.changes!.sets[0]).toMatchObject({ copied: 2, applied: 0, copy: dest });
  });

  it("a folder the user picks; never the project folder, a folder above it, or a project subfolder; no overwrite", async () => {
    const s = filesSetup();
    await s.changes.stage(s.conv.id, "a.txt", "new", AGENT, RUN);
    const id = s.changes.open(s.conv.id)!.id;
    await expect(s.changes.applyToCopy(id, s.root)).rejects.toThrow(/not the project folder/);
    await expect(s.changes.applyToCopy(id, join(s.root, ".."))).rejects.toThrow(/not the project folder/);
    await expect(s.changes.applyToCopy(id, join(s.root, "sub"))).rejects.toThrow(/_t3lab-copies/);
    const elsewhere = mkdtempSync(join(tmpdir(), "t3-copy-"));
    writeFileSync(join(elsewhere, "a.txt"), "theirs");
    const set = await s.changes.applyToCopy(id, elsewhere);
    expect(set.items[0]).toMatchObject({ status: "failed", message: expect.stringMatching(/not overwritten/) });
    expect(readFileSync(join(elsewhere, "a.txt"), "utf8")).toBe("theirs");
    await expect(s.changes.applyToCopy(id)).rejects.toThrow(/already applied-to-copy/);
  });
});

/* ---------- Revit ---------- */

const UID = "60f91daf-3dd7-4283-a86d-24137b73f3da-0001fd0b";
const model = () => ({
  1001: { category: "Walls", name: "Basic Wall", uniqueId: UID, params: { Comments: { value: null }, Mark: { value: "W1" } } },
  1002: { category: "Walls", name: "Basic Wall", ifcGuid: "2GQr2XAwz2MuCrN8ARBKq7", params: { Comments: { value: "x" }, Mark: { value: "W2", warning: "Elements have duplicate Mark values." } } },
  2001: { category: "Sheets", name: "Sheet", params: { "Sheet Number": { value: "A101" }, "Sheet Name": { value: "Plan" } } },
  2002: { category: "Sheets", name: "Sheet", params: { "Sheet Number": { value: "bad" }, "Sheet Name": { value: "Sections" } } },
});
const DOCS = (): FakeDoc[] => [
  { title: "A", path: "C:\\P\\A.rvt", active: true, elements: model(), warnings: [{ text: "Room is not enclosed", count: 2 }] },
  { title: "B", path: "C:\\P\\B.rvt", elements: model() },
  { title: "W", path: "C:\\P\\W.rvt", workshared: true, elements: model() },
  { title: "WD", path: "C:\\P\\WD.rvt", workshared: true, detached: true, elements: model() },
  { title: "M", path: "C:\\P\\M.rvt", modified: true, elements: model() },
];
const REVIT_CHECKS: CheckDef[] = [
  { id: "warn", name: "Warnings do not grow", enabled: true, kind: "revit_warnings", maxNew: 0 },
  { id: "sheets", name: "Sheet numbers", enabled: true, kind: "revit_naming", target: "sheets", field: "number", pattern: "^[A-Z]\\d{3}$", scope: "document" },
  { id: "filled", name: "Walls have Mark and Comments", enabled: true, kind: "revit_parameters", categories: ["Walls"], parameters: ["Mark", "Comments"], scope: "changed" },
];

let bridge: HostBridge;
afterEach(() => bridge?.stop());

async function revitSetup() {
  bridge = new HostBridge(join(mkdtempSync(join(tmpdir(), "t3-rc-")), "b.sock"), { timeoutMs: 2000 });
  await bridge.start();
  const revit = await fakeRevitApp(bridge.path, { docs: DOCS() });
  await until(() => bridge.sessions().length === 1);
  const root = mkdtempSync(join(tmpdir(), "t3-rcp-"));
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const project = store.createProject("P", "", root);
  const conv = store.createConversation("C", project.id);
  const checks = new ChecksStore(null);
  checks.set(project.id, REVIT_CHECKS);
  const changes = new ChangeSets({ dir: null, bus, rootFor: () => root, revit: bridge, checks, projectFor: () => project.id });
  const server = new RevitServer(bridge);
  const events: BusEvent[] = [];
  bus.subscribe(conv.id, (e) => events.push(e));
  const stage = async (args: Record<string, unknown>) => {
    const out = await server.call("set_parameters", args, { conversationId: conv.id, rootFolder: root, revitStaging: { stage: (doc, rows) => changes.stageRevit(conv.id, doc, rows, AGENT, RUN) } });
    expect(out.isError, out.text).toBe(false);
    return changes.list(conv.id).find((x) => x.state === "open" && x.document?.title === (args.document ?? "A"))!;
  };
  return { revit, changes, conv, events, stage, root, project };
}

describe("checks after a Revit change set", () => {
  it("warnings before / after, naming over the document, parameters on the changed elements, with element ids and IFC GUIDs", async () => {
    const s = await revitSetup();
    await s.stage({ ids: [1001], parameter: "Comments", value: "Checked" });
    const set = await s.stage({ changes: [{ id: 1002, parameter: "Mark", value: "" }] });
    const done = await s.changes.apply(set.id);
    expect(done.state).toBe("applied");
    const by = Object.fromEntries(done.checks!.map((c) => [c.checkId, c]));
    expect(by.warn).toMatchObject({ status: "failed", before: 2, after: 3, message: "1 new Revit warning (2 → 3)" });
    expect(by.sheets).toMatchObject({ status: "failed", failed: 1, checked: 2, failures: [{ elementId: 2002, category: "Sheets", message: 'Sheet number "bad" does not match ^[A-Z]\\d{3}$' }] });
    expect(by.filled).toMatchObject({ status: "failed", checked: 2, failures: [{ elementId: 1002, message: "Empty: Mark", ifcGuid: "2GQr2XAwz2MuCrN8ARBKq7" }] });
    // The add-in was asked for the changed elements only, and for the whole document for the naming rule.
    const asks = s.revit.seen.filter((x) => x.method === "elements.values").map((x) => x.params);
    expect(asks).toEqual([
      { document: "C:\\P\\A.rvt", categories: ["OST_Sheets"], parameters: [] },
      { document: "C:\\P\\A.rvt", categories: ["Walls"], parameters: ["Mark", "Comments"], ids: [1001, 1002] },
    ]);
    expect(s.revit.methods().filter((m) => m === "warnings.list")).toHaveLength(2);
    const sum = summarizeRun(s.events, { runId: RUN, latest: s.changes.list(s.conv.id) })!;
    const ids = sum.checks.flatMap((c) => (c.kind === "changeset" ? c.result.failures.map((f) => f.elementId) : []));
    expect(ids).toEqual([2002, 1002]);
    expect(sum.checks.find((c) => c.kind === "changeset")).toMatchObject({ name: "A.rvt" });
  });
});

describe("apply to a copy: Revit", () => {
  it("saves a copy with the changes and closes it; the open document is unchanged", async () => {
    const s = await revitSetup();
    const set = await s.stage({ ids: [1001, 1002], parameter: "Comments", value: "Copy", document: "B" });
    const done = await s.changes.applyToCopy(set.id);
    const path = join(s.root, "_t3lab-copies", set.id, "B.rvt");
    expect(done).toMatchObject({ state: "applied-to-copy", copy: { path } });
    expect(done.note).toMatch(/open document is unchanged/);
    expect(done.items.map((i) => (i as RevitChangeItem).status)).toEqual(["copied", "copied"]);
    const b = s.revit.docs.find((d) => d.title === "B")!;
    expect(b.elements[1001]!.params.Comments!.value).toBeNull();
    expect(s.revit.saved).toMatchObject([{ from: "C:\\P\\B.rvt", mode: "applyToCopy", to: path }]);
    expect(s.revit.saved[0]!.elements[1001]!.params.Comments!.value).toBe("Copy");
    // Its checks read the copy before it closed.
    const call = s.revit.seen.find((x) => x.method === "changes.applyToCopy")!.params;
    expect(call).toMatchObject({ document: "C:\\P\\B.rvt", warnings: true, inspect: [{ key: "sheets" }, { key: "filled", ids: [1001, 1002] }] });
    expect(done.checks!.map((c) => [c.checkId, c.status])).toEqual([["warn", "passed"], ["sheets", "failed"], ["filled", "passed"]]);
    expect(s.revit.methods()).not.toContain("changes.apply");
  });

  it("refuses workshared (unless detached), unsaved changes; a folder the user picks", async () => {
    const s = await revitSetup();
    const w = await s.stage({ ids: [1001], parameter: "Comments", value: "x", document: "W" });
    await expect(s.changes.applyToCopy(w.id)).rejects.toThrow(/workshared.*Detach from Central.*open document was not changed/s);
    expect(s.changes.get(w.id).state).toBe("open");
    const m = await s.stage({ ids: [1001], parameter: "Comments", value: "x", document: "M" });
    await expect(s.changes.applyToCopy(m.id)).rejects.toThrow(/unsaved changes/);
    const wd = await s.stage({ ids: [1001], parameter: "Comments", value: "x", document: "WD" });
    const ok = await s.changes.applyToCopy(wd.id, "D:\\Copies");
    expect(ok.copy?.path).toBe("D:\\Copies\\WD.rvt");
  });
});

/* ---------- exports ---------- */

/** A tiny XML reader: elements with attributes, children and text (enough to check BCF shapes). */
interface X { name: string; attrs: Record<string, string>; children: X[]; text: string }
function parseXml(s: string): X {
  const body = s.replace(/^<\?xml[^>]*\?>\s*/, "");
  const re = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  const root: X = { name: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  for (const m of body.matchAll(re)) {
    const top = stack.at(-1)!;
    if (m[5] !== undefined) {
      top.text += m[5].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
      continue;
    }
    if (m[1]) {
      const done = stack.pop()!;
      if (done.name !== m[2]) throw new Error(`Mismatched </${m[2]}> for <${done.name}>`);
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? "").matchAll(/([\w:.-]+)="([^"]*)"/g)) attrs[a[1]!] = a[2]!;
    const el: X = { name: m[2]!, attrs, children: [], text: "" };
    top.children.push(el);
    if (!m[4]) stack.push(el);
  }
  if (stack.length !== 1) throw new Error("Unclosed element");
  if (root.children.length !== 1) throw new Error("One root element expected");
  return root.children[0]!;
}

/** Children in schema order: each name appears in `order`, in that order, with min / max counts. */
function sequence(el: X, order: [string, number, number][]) {
  const names = el.children.map((c) => c.name);
  let i = 0;
  for (const [n, min, max] of order) {
    let k = 0;
    while (names[i] === n) i++, k++;
    expect(k, `${el.name}/${n}`).toBeGreaterThanOrEqual(min);
    expect(k, `${el.name}/${n}`).toBeLessThanOrEqual(max);
  }
  expect(names.slice(i), `${el.name}: unexpected children`).toEqual([]);
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INF = 1e9;

describe("issue report export (CSV / PDF / BCF 2.1)", () => {
  it("IFC GUIDs: compress / expand and Revit's UniqueId rule", () => {
    expect(compressGuid("00000000-0000-0000-0000-000000000000")).toBe("0000000000000000000000");
    expect(compressGuid("ffffffffffffffffffffffffffffffff")).toBe("3$$$$$$$$$$$$$$$$$$$$$");
    const g = "60f91daf3dd74283a86d24137b73f3da";
    expect(expandGuid(compressGuid(g))).toBe(g);
    const ifc = ifcGuidFromUniqueId(UID)!;
    expect(isIfcGuid(ifc)).toBe(true);
    // The last 8 hex digits are XORed with the element id 0001fd0b.
    expect(expandGuid(ifc)).toBe(`60f91daf3dd74283a86d2413${((0x7b73f3da ^ 0x0001fd0b) >>> 0).toString(16).padStart(8, "0")}`);
    expect(ifcGuidFromUniqueId("not-a-unique-id")).toBeUndefined();
  });

  it("a Revit change set with check failures as CSV, PDF and a BCF 2.1 zip", async () => {
    const s = await revitSetup();
    await s.stage({ ids: [1001], parameter: "Comments", value: "Kiểm tra → Đã xong" });
    const set = await s.stage({ changes: [{ id: 1002, parameter: "Mark", value: "" }] });
    await s.changes.apply(set.id);
    const dir = mkdtempSync(join(tmpdir(), "t3-rep-"));
    const reports = new ReportService({ dir, changes: s.changes, author: "Tester" });
    const file = (r: ReportFile) => Buffer.from(r.base64, "base64");

    const csv = reports.export({ kind: "changeset", id: set.id }, "csv");
    expect(csv).toMatchObject({ mime: "text/csv;charset=utf-8", issues: 5 });
    expect(csv.name).toMatch(/^Change_set_A.rvt-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = file(csv).toString("utf8");
    expect(text.startsWith("\uFEFF#,Title,Status,Type,Where,Element id,IFC GUID")).toBe(true);
    const lines = text.trim().split("\r\n");
    expect(lines).toHaveLength(6);
    expect(lines[1]).toContain("Walls 1001: Comments (empty) → Kiểm tra → Đã xong");
    expect(lines.find((l) => l.includes("Empty: Mark"))).toContain("2GQr2XAwz2MuCrN8ARBKq7");
    expect(lines.find((l) => l.includes("Sheet numbers"))).toContain(",2002,");
    expect(readFileSync(csv.file!, "utf8")).toBe(text);

    const pdf = file(reports.export({ kind: "changeset", id: set.id }, "pdf"));
    const p = pdf.toString("latin1");
    expect(p.startsWith("%PDF-1.4")).toBe(true);
    expect(p.trimEnd().endsWith("%%EOF")).toBe(true);
    // Every xref offset points at its object.
    const start = Number(/startxref\n(\d+)/.exec(p)![1]);
    const xref = p.slice(start).split("\n");
    const n = Number(xref[1]!.split(" ")[1]);
    for (let i = 1; i < n; i++) expect(p.slice(Number(xref[2 + i]!.slice(0, 10)), Number(xref[2 + i]!.slice(0, 10)) + 10)).toMatch(new RegExp(`^${i} 0 obj`));
    // The text layer (pdf.js) has the full text, Vietnamese marks and the arrow included.
    const pdfText = (await readPdfText(new Uint8Array(pdf))).pages.map((pg) => pg.items.map((it) => it.str).join(" ")).join("\n");
    expect(pdfText).toContain("Change set: A.rvt");
    expect(pdfText).toContain("Walls have Mark and Comments");
    expect(pdfText).toContain("Kiểm tra -> Đã xong"); // Noto Sans has no arrows
    expect(p).not.toMatch(/without their accents/);

    const bcf = readZip(file(reports.export({ kind: "changeset", id: set.id }, "bcf")));
    expect(parseXml(bcf.get("bcf.version")!.toString("utf8"))).toMatchObject({ name: "Version", attrs: { VersionId: "2.1" }, children: [{ name: "DetailedVersion", text: "2.1" }] });
    const proj = parseXml(bcf.get("project.bcfp")!.toString("utf8"));
    sequence(proj, [["Project", 0, 1], ["ExtensionSchema", 1, 1]]);
    const topics = [...bcf.keys()].filter((k) => k.endsWith("/markup.bcf")).map((k) => k.split("/")[0]!);
    expect(topics).toHaveLength(5);
    expect([...bcf.keys()].sort()).toEqual(["bcf.version", "project.bcfp", ...topics.flatMap((t) => [`${t}/markup.bcf`, `${t}/viewpoint.bcfv`])].sort());
    let withIfc = 0;
    for (const t of topics) {
      expect(t).toMatch(GUID);
      const m = parseXml(bcf.get(`${t}/markup.bcf`)!.toString("utf8"));
      expect(m.name).toBe("Markup");
      sequence(m, [["Header", 0, 1], ["Topic", 1, 1], ["Comment", 0, INF], ["Viewpoints", 0, INF]]);
      const topic = m.children.find((c) => c.name === "Topic")!;
      expect(topic.attrs.Guid).toBe(t);
      expect(["Open", "Closed", "Info"]).toContain(topic.attrs.TopicStatus);
      sequence(topic, [["ReferenceLink", 0, INF], ["Title", 1, 1], ["Priority", 0, 1], ["Index", 0, 1], ["Labels", 0, INF], ["CreationDate", 1, 1], ["CreationAuthor", 1, 1], ["ModifiedDate", 0, 1], ["ModifiedAuthor", 0, 1], ["DueDate", 0, 1], ["AssignedTo", 0, 1], ["Stage", 0, 1], ["Description", 0, 1]]);
      expect(topic.children.find((c) => c.name === "CreationAuthor")!.text).toBe("Tester");
      expect(Date.parse(topic.children.find((c) => c.name === "CreationDate")!.text)).not.toBeNaN();
      const header = m.children.find((c) => c.name === "Header");
      if (header) sequence(header, [["File", 0, INF]]);
      const vps = m.children.find((c) => c.name === "Viewpoints")!;
      expect(vps.attrs.Guid).toMatch(GUID);
      sequence(vps, [["Viewpoint", 0, 1], ["Snapshot", 0, 1], ["Index", 0, 1]]);
      expect(vps.children[0]!.text).toBe("viewpoint.bcfv");
      const v = parseXml(bcf.get(`${t}/viewpoint.bcfv`)!.toString("utf8"));
      expect(v.name).toBe("VisualizationInfo");
      expect(v.attrs.Guid).toBe(vps.attrs.Guid);
      sequence(v, [["Components", 0, 1], ["OrthogonalCamera", 0, 1], ["PerspectiveCamera", 0, 1], ["Lines", 0, 1], ["ClippingPlanes", 0, 1], ["Bitmap", 0, INF]]);
      const comps = v.children[0]!;
      sequence(comps, [["ViewSetupHints", 0, 1], ["Selection", 0, 1], ["Visibility", 1, 1], ["Coloring", 0, 1]]);
      for (const c of comps.children.find((x) => x.name === "Selection")?.children ?? []) {
        expect(c.name).toBe("Component");
        sequence(c, [["OriginatingSystem", 0, 1], ["AuthoringToolId", 0, 1]]);
        if (c.attrs.IfcGuid) {
          expect(isIfcGuid(c.attrs.IfcGuid)).toBe(true);
          withIfc++;
        }
      }
      // No snapshot: there is no image.
      expect(bcf.has(`${t}/snapshot.png`)).toBe(false);
    }
    // 1001 (from its UniqueId) twice: the change and nothing else; 1002 (IfcGUID parameter): the change and the check.
    expect(withIfc).toBe(3);
    expect(guidFrom("a")).toBe(guidFrom("a"));
  });

  it("check results only, a batch report, and a set without checks", async () => {
    const s = filesSetup();
    await s.changes.stage(s.conv.id, "a.json", "{", AGENT, RUN);
    const open = s.changes.open(s.conv.id)!;
    const reports = new ReportService({ dir: null, changes: s.changes, batches: { get: () => BATCH } as never });
    expect(() => reports.export({ kind: "checks", id: open.id }, "csv")).toThrow(/No checks have run/);
    await s.changes.apply(open.id);
    const r = reports.build({ kind: "checks", id: open.id });
    expect(r.issues).toMatchObject([{ type: "Check", status: "Open", path: "a.json", title: "JSON files parse: a.json:1" }]);
    expect(() => reports.export({ kind: "changeset", id: "cs_NOPE" }, "csv")).toThrow(/not found/);
    const b = reports.build({ kind: "batch", id: "b1" });
    expect(b.issues.map((i) => i.title)).toEqual(["A.rvt: naming sheet A1", "A.rvt: 3 Revit warnings", "A.rvt: Walls 7 Comments (empty) → ok", "B.rvt: failed"]);
    // A cell that Excel would run as a formula gets a quote mark first.
    expect(issuesCsv({ ...b, issues: [{ ...b.issues[0]!, title: "=HYPERLINK(1)" }] })).toContain("'=HYPERLINK(1)");
    expect(issuesPdf(b).subarray(0, 8).toString()).toBe("%PDF-1.4");
    expect(batchIssues(BATCH)).toHaveLength(4);
  });
});

const BATCH: BatchRun = {
  id: "b1", title: "Nightly", state: "done", proposedBy: "You", createdAt: "2026-11-27T00:00:00Z",
  task: { kind: "check", checks: ["warnings", "naming"] } as never, options: {} as never,
  files: [
    { path: "C:\\P\\A.rvt", name: "A.rvt", status: "done", values: [{ check: "warnings", metric: "count", value: 3 }], details: [{ check: "naming", item: "sheet A1", value: "=cmd" }], rows: [{ op: { kind: "setParameter", elementId: 7, parameter: "Comments", value: "ok" }, elementId: 7, category: "Walls", elementName: "W", parameter: "Comments", before: null, after: "ok", beforeRaw: null, warnings: [], status: "pending" }] },
    { path: "C:\\P\\B.rvt", name: "B.rvt", status: "failed", message: "The file is damaged." },
  ],
};

it("exports a project's stored issues (clash import) with both elements as BCF components", () => {
  const issues = new IssueStore(null);
  issues.add("p1", [{
    title: "Duct vs beam", description: "Hard clash 120 mm", status: "open", priority: "high", labels: ["Clash"],
    elements: [{ guid: "2GQr2XAwz2MuCrN8ARBKq7", elementId: 5, file: "MEP.rvt" }, { guid: "1kTvXnbbzCWw8lcMd1dR4o" }],
    location: { grid: "B/3", level: "L2" }, source: { kind: "manual" }, createdBy: "You",
  }]);
  const reports = new ReportService({ dir: null, issues });
  const r = reports.build({ kind: "issues", id: "p1" });
  expect(r.issues).toMatchObject([{ title: "Duct vs beam", status: "Open", where: "MEP.rvt", elementId: 5, ifcGuid: "2GQr2XAwz2MuCrN8ARBKq7", category: "Clash", more: [{ ifcGuid: "1kTvXnbbzCWw8lcMd1dR4o" }] }]);
  const zip = readZip(Buffer.from(reports.export({ kind: "issues", id: "p1" }, "bcf").base64, "base64"));
  const vp = [...zip.entries()].find(([k]) => k.endsWith("viewpoint.bcfv"))![1].toString("utf8");
  expect(vp.match(/<Component IfcGuid=/g)).toHaveLength(2);
  expect(vp).toContain("<AuthoringToolId>5</AuthoringToolId>");
});

it("keeps report files in data/reports", () => {
  const dir = mkdtempSync(join(tmpdir(), "t3-rd-"));
  mkdirSync(join(dir, "x"));
  const reports = new ReportService({ dir: join(dir, "reports"), batches: { get: () => BATCH } as never });
  const r = reports.export({ kind: "batch", id: "b1" }, "bcf");
  expect(r.file!.startsWith(join(dir, "reports"))).toBe(true);
  expect(r.name.endsWith(".bcfzip")).toBe(true);
  expect(readZip(readFileSync(r.file!)).size).toBe(2 + 2 * 4);
});

describe("PDF with Vietnamese text (embedded Noto Sans)", () => {
  const VI = "Kiểm tra bản vẽ — Điều 5: Phòng cháy chữa cháy";
  type Rows = Parameters<typeof issuesPdf>[0]["issues"];
  const report = (title: string, issues: Rows) => ({ id: "r1", title, source: { kind: "issues", id: "p" } as const, createdAt: "2026-11-27T10:00:00Z", author: "Người kiểm tra", issues });
  const textOf = async (pdf: Buffer) => (await readPdfText(new Uint8Array(pdf))).pages.map((pg) => pg.items.map((it) => it.str).join(""));

  it("round-trips through pdf.js with every diacritic, in the regular and the bold font", async () => {
    const pdf = issuesPdf(report(VI, [{ key: "a", title: VI, status: "Open", type: "Check", description: "Ưu tiên: ỹ ỷ ỵ ữ ự ằ ẳ ẵ ặ ấ ầ ẩ ẫ ậ đ Đ ơ Ơ ư Ư", where: "Tầng 2" }]));
    const pages = await textOf(pdf);
    expect(pages).toHaveLength(1);
    const flat = pages[0]!.normalize("NFC");
    expect(flat.split(VI).length - 1).toBeGreaterThanOrEqual(2); // the bold title and the issue cell
    expect(flat).toContain("Ưu tiên: ỹ ỷ ỵ ữ ự ằ ẳ ẵ ặ ấ ầ ẩ ẫ ậ đ Đ ơ Ơ ư Ư");
    expect(flat).toContain("Tầng 2");
    expect(flat).toContain("Người kiểm tra");
    const p = pdf.toString("latin1");
    // Two embedded CIDFontType2 fonts with a ToUnicode map, no standard fonts and no "accents lost" note.
    expect(p.match(/\/Subtype \/CIDFontType2/g)).toHaveLength(2);
    expect(p.match(/\/FontFile2 /g)).toHaveLength(2);
    expect(p.match(/\/ToUnicode /g)).toHaveLength(2);
    expect(p).toContain("/BaseFont /TLABVR+NotoSans-Regular");
    expect(p).toContain("/BaseFont /TLABVB+NotoSans-Bold");
    expect(p).not.toMatch(/Helvetica|WinAnsiEncoding|accents/);
    // The title in the document info is UTF-16 too.
    expect(p).toContain("/Title <FEFF");
  });

  it("wraps on real glyph widths and cuts long words; unknown letters become ?", async () => {
    const lines = wrap(`${VI} ${"Đ".repeat(80)}`, 120, 8);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.join(" ").replace(/\s+/g, " ")).toContain("Phòng cháy chữa cháy");
    const pages = await textOf(issuesPdf(report("中文 ≤ 5", [])));
    expect(pages[0]).toContain("?? <= 5");
    expect(pages[0]).toContain("No issues.");
  });
});
