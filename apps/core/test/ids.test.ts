import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRulePack } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { IssueStore } from "../src/issues/store.js";
import { Formats } from "../src/knowledge/formats.js";
import { idsCheckResults, idsFacetText, idsFromRules, idsFromTable, idsPackId, idsProblems, idsRuleId, idsToRevitPack, idsWrite, type EirRow, type IdsCheck, type IdsDocument } from "../src/rules/ids.js";
import { IdsServer } from "../src/tools/ids.js";

/** What the worker's ids_check gives for a small model (shape of apps/knowledge-py ids.py). */
const CHECK: IdsCheck = {
  ids: { title: "Clinic requirements" },
  ids_sha256: "a".repeat(64),
  ifc_schema: "IFC4",
  counts: { pass: 1, fail: 1, not_checked: 1, skipped: 1 },
  checker: "t3lab-ids/1 (T3Lab's own IDS 1.0 checker; not ifctester)",
  specifications: [
    { name: "Walls have a fire rating", identifier: "FR-01", status: "pass", applicable: 3, passed: 3, failed_count: 0, failed: [], unsupported: [] },
    {
      name: "Every wall is EI60", identifier: null, status: "fail", applicable: 3, passed: 2, failed_count: 1,
      failed: [{ guid: "1yBqq4QA93NhwVgYNfmDA6", ifc_class: "IfcWall", name: "Wall 3", id: 34, reasons: ["property Pset_WallCommon.FireRating = EI60: Pset_WallCommon.FireRating = 'EI30'"] }],
      unsupported: [],
    },
    { name: "Unknown facet", status: "not_checked", applicable: 0, passed: 0, failed_count: 0, failed: [], unsupported: ["facet <geometry>"] },
    { name: "Old schema", status: "skipped", reason: "the specification is for IFC2X3; the file is IFC4", applicable: 0, passed: 0, failed_count: 0, failed: [], unsupported: [] },
  ],
};

const DOC: IdsDocument = {
  title: "Clinic requirements",
  sha256: "a".repeat(64),
  specifications: [
    {
      name: "External walls", identifier: "EXT", ifcVersion: ["IFC4"], minOccurs: 1, maxOccurs: null,
      applicability: [{ facet: "entity", name: { simple: "IFCWALL" } }, { facet: "property", propertySet: { simple: "Pset_WallCommon" }, baseName: { simple: "IsExternal" }, value: { simple: "true" } }],
      requirements: [{ facet: "property", propertySet: { simple: "Pset_WallCommon" }, baseName: { simple: "FireRating" }, value: { base: "xs:string", enumeration: ["EI60", "EI90"] }, dataType: "IFCLABEL" }],
    },
  ],
};

describe("IDS results (BK14)", () => {
  it("one check result per specification; not checked and skipped are never a pass", () => {
    const r = idsCheckResults(CHECK, "req/Clinic IDS.ids", "models/A.ifc");
    expect(r.map((x) => [x.rule?.ruleId, x.status, x.rule?.outcome])).toEqual([["FR-01", "passed", "pass"], ["S02", "failed", "fail"], ["S03", "skipped", undefined], ["S04", "skipped", undefined]]);
    expect(r[1]!.failures[0]).toMatchObject({ ifcGuid: "1yBqq4QA93NhwVgYNfmDA6", name: "Wall 3", category: "IfcWall", path: "models/A.ifc" });
    expect(r[1]!.rule).toMatchObject({ pack: "ids-clinic-ids", version: "aaaaaaaaaaaa" });
    expect(r[2]!.message).toMatch(/Not checked: this checker does not support facet <geometry>/);
    expect(idsPackId("x/Ü.ids")).toBe("ids-file");
    expect(idsRuleId({ identifier: "bad id with spaces" }, 4)).toBe("S05");
  });
  it("facets in words", () => {
    expect(DOC.specifications[0]!.requirements.map(idsFacetText)).toEqual(["property Pset_WallCommon.FireRating = EI60 | EI90 [IFCLABEL]"]);
    expect(idsFacetText({ facet: "partOf", relation: "IFCRELAGGREGATES", entity: { facet: "entity", name: { simple: "IFCBUILDINGSTOREY" } }, cardinality: "optional" })).toBe("part of IFCBUILDINGSTOREY by IFCRELAGGREGATES (optional)");
    expect(idsFacetText({ facet: "geometry", unknown: true })).toBe("<geometry> (not supported)");
  });
});

describe("ids tools", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "t3-ids-"));
    mkdirSync(join(root, "req"));
    mkdirSync(join(root, "models"));
    writeFileSync(join(root, "req", "Clinic IDS.ids"), "<ids/>");
    writeFileSync(join(root, "models", "A.ifc"), "ISO-10303-21;");
    const calls: string[] = [];
    const worker = {
      request: (async (method: string) => {
        calls.push(method);
        return method === "ids_read" ? DOC : CHECK;
      }) as never,
      hasExtra: () => true,
    };
    const issues = new IssueStore(null);
    const server = new IdsServer({ formats: new Formats({ worker }), issues, projectOf: () => "p1" });
    return { root, server, issues, calls, ctx: { conversationId: "c1", rootFolder: root } };
  };

  it("ids.read lists the specifications", async () => {
    const s = setup();
    const out = await s.server.call("read", { path: "req/Clinic IDS.ids" }, s.ctx);
    expect(out.isError).toBe(false);
    expect(out.text).toContain("| EXT | External walls | IFC4 | IFCWALL; property Pset_WallCommon.IsExternal = true | property Pset_WallCommon.FireRating = EI60 / EI90 [IFCLABEL] | required |");
  });

  it("ids.check reports per specification and file_issues files one issue per failed specification, with the GlobalIds", async () => {
    const s = setup();
    const out = await s.server.call("check", { ids: "req/Clinic IDS.ids", ifc: "models/A.ifc" }, s.ctx);
    expect(out.text).toMatch(/1 pass, 1 fail, 1 not checked, 1 skipped/);
    expect(out.text).toContain("1yBqq4QA93NhwVgYNfmDA6 IfcWall Wall 3");
    expect(s.calls).toEqual(["ids_check"]);
    const filed = await s.server.call("file_issues", {}, s.ctx);
    expect(filed.text).toMatch(/filed iss_\w+: Every wall is EI60 \(1 element\(s\)\)/);
    const list = s.issues.list("p1");
    expect(list).toHaveLength(1);
    expect(list[0]!.elements[0]).toMatchObject({ guid: "1yBqq4QA93NhwVgYNfmDA6", file: "models/A.ifc" });
    // A second filing updates, never copies.
    await s.server.call("file_issues", {}, s.ctx);
    expect(s.issues.list("p1")).toHaveLength(1);
  });

  it("refuses files outside the project and of the wrong kind", async () => {
    const s = setup();
    expect((await s.server.call("check", { ids: "../x.ids", ifc: "models/A.ifc" }, s.ctx)).isError).toBe(true);
    expect((await s.server.call("check", { ids: "req/Clinic IDS.ids", ifc: "models/A.rvt" }, s.ctx)).text).toMatch(/not an .ifc file/);
    expect((await s.server.call("file_issues", {}, { conversationId: "other", rootFolder: s.root })).text).toMatch(/Call ids.check first/);
  });
});

describe("IDS to Revit rules (BK15)", () => {
  const doc: IdsDocument = {
    title: "Mapping test",
    sha256: "b".repeat(64),
    specifications: [
      {
        name: "Walls", identifier: "W", ifcVersion: ["IFC4"], minOccurs: 0, maxOccurs: null,
        applicability: [{ facet: "entity", name: { simple: "IFCWALL" } }, { facet: "property", propertySet: { simple: "Pset_WallCommon" }, baseName: { simple: "IsExternal" }, value: { simple: "true" } }],
        requirements: [
          { facet: "property", propertySet: { simple: "Pset_WallCommon" }, baseName: { simple: "FireRating" }, value: { base: "xs:string", enumeration: ["EI60", "EI90"] } },
          { facet: "property", propertySet: { simple: "Pset_WallCommon" }, baseName: { simple: "AcousticRating" } },
          { facet: "property", propertySet: { simple: "Qto_WallBaseQuantities" }, baseName: { simple: "Length" }, value: { base: "xs:double", minInclusive: "1" } },
          { facet: "attribute", name: { simple: "Name" }, value: { base: "xs:string", pattern: ["W-[0-9]{3}"] } },
          { facet: "material", cardinality: "required" },
          { facet: "property", propertySet: { simple: "Pset_WallCommon" }, baseName: { simple: "Combustible" }, cardinality: "optional" },
        ],
      },
      { name: "Proxies", ifcVersion: ["IFC4"], minOccurs: 0, maxOccurs: null, applicability: [{ facet: "entity", name: { simple: "IFCANNOTATION" } }], requirements: [{ facet: "attribute", name: { simple: "Name" } }] },
    ],
  };

  it("maps what it can and lists every other facet with the reason", () => {
    const m = idsToRevitPack(doc, "req/Mapping.ids", { parameters: { "Pset_WallCommon.AcousticRating": "Acoustic Rating" } });
    expect(m.pack.rules.map((r) => [r.id, r.reads, r.field, r.test.op])).toEqual([
      ["W.1", "elements.Walls", "values.Fire Rating", "in_table"],
      ["W.2", "elements.Walls", "values.Acoustic Rating", "filled"],
      ["W.4", "elements.Walls", "name", "regex"],
    ]);
    expect(m.pack.tables).toEqual({ "ids-mapping-w-1": ["EI60", "EI90"] });
    expect(m.pack.rules[0]!.source).toEqual({ kind: "imported", ref: "req/Mapping.ids: Walls", hash: `sha256:${"b".repeat(64)}` });
    expect(parseRulePack(m.pack).ok).toBe(true);
    const notes = m.items.map((i) => `${i.state}: ${i.facet}: ${i.note ?? ""}`);
    expect(notes).toContain("difference: property Pset_WallCommon.IsExternal = true: applicability filter not applied: the rules check every Walls element");
    expect(notes.some((n) => /^unmapped: property Qto_WallBaseQuantities.Length = ≥ 1: the value has minInclusive/.test(n))).toBe(true);
    expect(notes.some((n) => /^unmapped: material: material facets have no Revit rule yet/.test(n))).toBe(true);
    expect(notes.some((n) => /^unmapped: .*Combustible \(optional\): optional facets have no Revit rule yet/.test(n))).toBe(true);
    expect(notes.some((n) => /^unmapped: IFCANNOTATION: no Revit category for IFCANNOTATION/.test(n))).toBe(true);
    expect(m.counts).toEqual({ mapped: 4, difference: 1, unmapped: 5 });
  });

  it("an assumed parameter name is a difference, said in the report", () => {
    const m = idsToRevitPack(doc, "req/Mapping.ids");
    expect(m.items.find((i) => i.ruleId === "W.2")).toMatchObject({ state: "difference", note: 'assumed Revit parameter "AcousticRating" (same name as the IFC property)' });
  });

  it("a mapped rule runs on element values like any rule", async () => {
    const m = idsToRevitPack(doc, "req/Mapping.ids");
    const { evaluatePack } = await import("../src/rules/engine.js");
    const facts = { values: { elements: { Walls: [{ id: 1, name: "W-001", values: { "Fire Rating": "EI60", AcousticRating: "Rw 45" } }, { id: 2, name: "Wall", values: { "Fire Rating": "EI30", AcousticRating: "" } }] } } };
    const out = evaluatePack(m.pack, facts);
    expect(out.map((o) => [o.rule.id, o.outcome, o.failures.map((f) => f.elementId)])).toEqual([["W.1", "fail", [2]], ["W.2", "fail", [2]], ["W.4", "fail", [2]]]);
  });
});

describe("the IDS writer (BK15)", () => {
  const rows: EirRow[] = [
    { element: "Walls", property: "Pset_WallCommon.FireRating", value: ["EI30", "EI60"], stage: "Stage 4" },
    { element: "IfcDoor", property: "FireRating" },
    { element: "Doors", property: "Pset_DoorCommon.AcousticRating", stage: "Stage 4" },
    { element: "Topography", property: "Name" },
  ];
  it("writes an EIR table as IDS 1.0; the fixture file is the writer's output (the Python checker reads it)", () => {
    const { doc, unused } = idsFromTable(rows, { title: "EIR test", date: "2026-12-17" });
    expect(unused).toEqual([{ row: rows[3], why: 'no IFC class for "Topography"' }]);
    expect(idsProblems(doc)).toEqual([]);
    const text = idsWrite(doc);
    expect(text).toBe(readFileSync(join(import.meta.dirname, "fixtures", "ids", "eir.ids"), "utf8"));
    expect(text).toContain('<specification name="IFCWALL at Stage 4" ifcVersion="IFC4" description="Information required at Stage 4.">');
    expect(text).toContain('<baseName><simpleValue>FireRating</simpleValue></baseName>');
    expect(text).toContain('<propertySet><simpleValue>Pset_DoorCommon</simpleValue></propertySet>');
  });

  it("refuses an invalid document and escapes XML", () => {
    const bad: IdsDocument = { title: "", specifications: [{ name: "x", ifcVersion: ["IFC5"], minOccurs: 2, maxOccurs: 1, applicability: [{ facet: "entity", name: { simple: "IfcWall" } }], requirements: [{ facet: "property", baseName: { simple: "A" } }] }] };
    expect(idsProblems(bad)).toEqual([
      "info: a title is required",
      "specification 1 (x): ifcVersion IFC5 is not one of IFC2X3, IFC4, IFC4X3_ADD2",
      "specification 1 (x): maxOccurs is below minOccurs",
      "specification 1 (x): entity name: an IFC class in upper case, e.g. IFCWALL",
      "specification 1 (x): property propertySet: required",
    ]);
    expect(() => idsWrite(bad)).toThrow(/not valid/);
    const ok: IdsDocument = { title: "A & B <test>", specifications: [{ name: 'say "hi"', ifcVersion: ["IFC4"], minOccurs: 0, maxOccurs: null, applicability: [{ facet: "entity", name: { simple: "IFCWALL" } }], requirements: [] }] };
    expect(idsWrite(ok)).toContain("<title>A &amp; B &lt;test&gt;</title>");
    expect(idsWrite(ok)).toContain('name="say &quot;hi&quot;"');
  });

  it("writes the parameter rules of a pack (the Core BIM Mark rule) and lists the rest", () => {
    const pack = parseRulePack(JSON.parse(readFileSync(join(import.meta.dirname, "..", "src", "knowledge", "packs", "core-bim", "rules", "model-health.json"), "utf8")));
    if (!pack.ok) throw new Error(pack.errors.join());
    const { doc, unused } = idsFromRules(pack.pack, { title: "From Core BIM" });
    expect(doc.specifications.map((s) => [s.identifier, s.applicability[0]!.name?.simple, idsFacetText(s.requirements[0]!)])).toEqual([
      ["MH-081", "IFCDOOR", "property Pset_DoorCommon.Mark"],
      ["MH-081", "IFCWINDOW", "property Pset_DoorCommon.Mark"],
    ].map(([id, cls]) => [id, cls, cls === "IFCDOOR" ? "property Pset_DoorCommon.Mark" : "property Pset_WindowCommon.Mark"]));
    expect(unused.find((u) => u.rule === "MH-080")?.why).toBe("a unique test has no IDS form");
    expect(unused.find((u) => u.rule === "MH-001")?.why).toBe("it does not test a parameter of elements");
    expect(idsProblems(doc)).toEqual([]);
  });

  it("ids.write writes the file into the project folder; ids.to_revit gives the report", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-idsw-"));
    writeFileSync(join(root, "req.ids"), "<ids/>");
    const worker = { request: (async () => ({ ...doc2, sha256: "c".repeat(64) })) as never, hasExtra: () => true };
    const server = new IdsServer({ formats: new Formats({ worker }), issues: new IssueStore(null), projectOf: () => "p1" });
    const ctx = { conversationId: "c", rootFolder: root };
    const w = await server.call("write", { path: "out/eir.ids", title: "EIR test", rows: rows.slice(0, 3) }, ctx);
    expect(w.text).toMatch(/Wrote out\/eir.ids. 3 specification\(s\), checked against the IDS 1.0 structure/);
    expect(readFileSync(join(root, "out", "eir.ids"), "utf8")).toContain("<ids xmlns=");
    expect((await server.call("write", { path: "out/x.txt", title: "t", rows: rows.slice(0, 1) }, ctx)).isError).toBe(true);
    const m = await server.call("to_revit", { path: "req.ids" }, ctx);
    expect(m.text).toMatch(/→ 1 Revit rule\(s\) in pack "ids-req"/);
    expect(m.text).toContain('"reads": "elements.Doors"');
  });
});

const doc2: IdsDocument = {
  title: "x",
  specifications: [{ name: "Doors", ifcVersion: ["IFC4"], minOccurs: 0, maxOccurs: null, applicability: [{ facet: "entity", name: { simple: "IFCDOOR" } }], requirements: [{ facet: "property", propertySet: { simple: "Pset_DoorCommon" }, baseName: { simple: "FireRating" } }] }],
};
