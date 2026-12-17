import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseKnowledgePackManifest, parseRulePack } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { IssueStore } from "../src/issues/store.js";
import { PackRegistry } from "../src/packs/loader.js";
import { evaluateRule } from "../src/rules/engine.js";
import { importCheckSet, importReportText, parseXml, readCheckSet } from "../src/rules/modelChecker.js";
import { RulesToolServer } from "../src/tools/rules.js";

/**
 * Model Checker import (BK16). The sample is T3Lab's own synthetic check set in the shape we know;
 * the owner's real check sets (QBK6) have not been seen, so these tests prove the mapping logic only.
 */

const SAMPLE = readFileSync(new URL("./fixtures/model-checker/sample-checkset.xml", import.meta.url), "utf8");
const BUILTIN = new URL("../src/knowledge/packs", import.meta.url).pathname;

describe("Model Checker XML reader", () => {
  it("reads headings, sections, checks and filters, with entities decoded", () => {
    const set = readCheckSet(SAMPLE);
    expect(set.name).toBe("T3Lab sample checks");
    expect(set.checks).toHaveLength(9);
    expect(set.checks[1]).toMatchObject({ name: 'No door named "Default"', heading: "Doors and windows", section: "Data", required: false, checked: true });
    expect(set.checks[2]).toMatchObject({ checked: false });
    expect(set.checks[0]!.filters).toEqual([
      { operator: "And", category: "Category", property: "OST_Doors", condition: "Included", value: "True" },
      { operator: "And", category: "Parameter", property: "Mark", condition: "HasNoValue", value: "" },
    ]);
  });

  it("refuses a file that is not a check set, and broken XML", () => {
    expect(() => readCheckSet("<ids/>")).toThrow(/expected <MCSettings>/);
    expect(() => parseXml("<a><b></a>")).toThrow(/does not close/);
    expect(() => parseXml("<a>")).toThrow(/not closed/);
  });
});

describe("Model Checker import (BK16)", () => {
  const imp = importCheckSet(SAMPLE, "standards/Sample Checks.xml");
  const row = (check: string) => imp.report.find((r) => r.check === check)!;

  it("reports every check as mapped, mapped with a difference, or not mapped with a reason", () => {
    expect(imp.counts).toEqual({ mapped: 4, difference: 1, unmapped: 4 });
    expect(row("Doors have a Mark")).toMatchObject({ state: "mapped", ruleId: "MC-001" });
    expect(row('No door named "Default"')).toMatchObject({ state: "mapped", ruleId: "MC-002" });
    expect(row("Window heads above 2100")).toMatchObject({ state: "mapped", ruleId: "MC-003" });
    expect(row("The model has rooms")).toMatchObject({ state: "mapped", ruleId: "MC-005" });
    expect(row("Detail items in the model")).toMatchObject({ state: "difference", ruleId: "MC-008" });
    expect(row("Detail items in the model").note).toMatch(/OST_DetailComponents/);
    expect(row("No in-place families")).toMatchObject({ state: "unmapped", note: expect.stringMatching(/no category/) });
    expect(row("Count of walls")).toMatchObject({ state: "unmapped", note: expect.stringMatching(/no pass or fail/) });
    expect(row("Walls or floors with a comment")).toMatchObject({ state: "unmapped", note: expect.stringMatching(/Or/) });
    expect(row("Sheet numbers start with A")).toMatchObject({ state: "unmapped", note: expect.stringMatching(/more than one parameter/) });
  });

  it("gives a valid imported rule pack: file hash, severity from Required, disabled when not checked", () => {
    const parsed = parseRulePack(imp.pack);
    expect(parsed.ok, parsed.ok ? "" : parsed.errors.join("; ")).toBe(true);
    expect(imp.pack.pack).toBe("mc-sample-checks");
    expect(imp.pack.rules.map((r) => r.id)).toEqual(["MC-001", "MC-002", "MC-003", "MC-005", "MC-008"]);
    for (const r of imp.pack.rules) expect(r.source).toMatchObject({ kind: "imported", hash: `sha256:${imp.sha256}` });
    const [mark, , head, rooms] = imp.pack.rules;
    expect(mark).toMatchObject({ reads: "elements.Doors", severity: "major", enabled: true, test: { op: "count_where", where: { field: "values.Mark", is: "empty" }, fail: 0 } });
    expect(mark!.source.ref).toBe("standards/Sample Checks.xml: Doors and windows / Data / Doors have a Mark");
    expect(head).toMatchObject({ severity: "minor", enabled: false, test: { where: { is: "lt", value: 2100 } } });
    expect(rooms).toMatchObject({ reads: "elements.Rooms", test: { op: "gte", fail: 1 } });
  });

  it("the converted rules run in the engine", () => {
    const [mark, named, , rooms] = imp.pack.rules;
    const doors = [
      { id: 1, name: "Single", values: { Mark: "D01", "Type Name": "Single 900" } },
      { id: 2, name: "Single", values: { Mark: "", "Type Name": "Default" } },
    ];
    const facts = { values: { elements: { Doors: doors, Rooms: [] } } };
    expect(evaluateRule(mark!, facts)).toMatchObject({ outcome: "fail", failed: 1 });
    expect(evaluateRule(named!, facts)).toMatchObject({ outcome: "fail", failed: 1 });
    expect(evaluateRule(rooms!, facts)).toMatchObject({ outcome: "fail" });
    expect(evaluateRule(rooms!, { values: { elements: { Rooms: [{ id: 9, name: "Room" }] } } })).toMatchObject({ outcome: "pass" });
  });

  it("maps the other conditions; an unknown condition is not mapped", () => {
    const xml = (cond: string, value: string) =>
      `<MCSettings Name="x"><Heading HeadingText="h"><Section SectionName="s"><Check CheckName="c" ResultCondition="FailMatchingElements"><Filter Operator="And" Category="Category" Property="OST_StructuralColumns" Condition="Included" Value="True"/><Filter Operator="And" Category="Parameter" Property="Comments" Condition="${cond}" Value="${value}"/></Check></Section></Heading></MCSettings>`;
    const where = (cond: string, value: string) => importCheckSet(xml(cond, value), "x.xml").pack.rules[0]?.test;
    expect(where("Equal", "A")).toMatchObject({ where: { is: "eq", value: "A" } });
    expect(where("NotEqual", "A")).toMatchObject({ where: { is: "ne", value: "A" } });
    expect(where("BeginsWith", "A.")).toMatchObject({ where: { is: "regex", value: "^A\\." } });
    expect(where("WildCard", "A*-?")).toMatchObject({ where: { is: "regex", value: "^A.*-.$" } });
    expect(where("HasValue", "")).toMatchObject({ where: { is: "filled" } });
    expect(where("GreaterThan", "abc")).toBeUndefined();
    const odd = importCheckSet(xml("Matches", "x"), "x.xml");
    expect(odd.report[0]).toMatchObject({ state: "unmapped", note: expect.stringMatching(/Matches/) });
    expect(importCheckSet(xml("Equal", "A"), "x.xml").pack.rules[0]!.reads).toBe("elements.Structural Columns");
    expect(parseRulePack(importCheckSet(xml("Equal", "A"), "x.xml").pack).ok).toBe(true);
  });

  it("the report lists unmapped checks and says what T3Lab does not run", () => {
    const text = importReportText(imp, "Sample Checks.xml");
    expect(text).toContain("9 check(s): 4 mapped, 1 mapped with a difference, 4 not mapped");
    expect(text).toContain("| Count of walls | Model / Content | not mapped |");
    expect(text).toContain("keep running them in Model Checker");
  });
});

describe("rules.import_preview and rules.import", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "t3-mc-"));
    mkdirSync(join(root, "standards"));
    writeFileSync(join(root, "standards", "Sample Checks.xml"), SAMPLE);
    const packs = new PackRegistry({ builtin: BUILTIN });
    const server = new RulesToolServer({ packs, issues: new IssueStore(null), projectOf: () => "p1" });
    return { root, packs, server, ctx: { conversationId: "c", rootFolder: root } };
  };

  it("preview writes nothing; import writes a project pack that the registry loads and rules.list shows", async () => {
    const { root, packs, server, ctx } = setup();
    const pre = await server.call("import_preview", { path: "standards/Sample Checks.xml" }, ctx);
    expect(pre.isError).toBe(false);
    expect(pre.text).toContain("4 mapped, 1 mapped with a difference, 4 not mapped");
    expect(pre.text).toContain(".t3lab/packs/mc-sample-checks/pack.json");
    expect(existsSync(join(root, ".t3lab"))).toBe(false);

    const done = await server.call("import", { path: "standards/Sample Checks.xml" }, ctx);
    expect(done.isError, done.text).toBe(false);
    const man = parseKnowledgePackManifest(JSON.parse(readFileSync(join(root, ".t3lab/packs/mc-sample-checks/pack.json"), "utf8")));
    expect(man.ok).toBe(true);
    const k = packs.list({ projectRoot: root }).find((p) => p.id === "mc-sample-checks")!;
    expect(k).toMatchObject({ layer: "project", problems: [], review: { state: "draft" } });
    const list = await server.call("list", { pack: "mc-sample-checks" }, ctx);
    expect(list.text).toContain("| MC-001 | major | revit | yes | Doors have a Mark |");
    expect(list.text).toContain("| MC-003 | minor | revit | no |");
  });

  it("refuses paths outside the project, other file types, and a file with no checks", async () => {
    const { root, server, ctx } = setup();
    expect((await server.call("import_preview", { path: "../x.xml" }, ctx)).text).toMatch(/outside the project/);
    expect((await server.call("import_preview", { path: "a.ids" }, ctx)).text).toMatch(/\.xml file/);
    expect((await server.call("import", { path: "standards/Sample Checks.xml", to: "../out" }, ctx)).text).toMatch(/outside the project/);
    writeFileSync(join(root, "empty.xml"), '<MCSettings Name="e"/>');
    const empty = await server.call("import_preview", { path: "empty.xml" }, ctx);
    expect(empty).toMatchObject({ isError: true, text: expect.stringMatching(/no checks found/) });
    const none = await server.call("import", { path: "empty.xml" }, ctx);
    expect(none).toMatchObject({ isError: true, text: expect.stringMatching(/nothing written/) });
  });

  it("import goes through staging when the chat stages writes", async () => {
    const { root, server, ctx } = setup();
    const staged: string[] = [];
    const out = await server.call("import", { path: "standards/Sample Checks.xml" }, { ...ctx, staging: { stage: async (p: string) => (staged.push(p), `Staged ${p}`), read: () => undefined, paths: () => staged } } as never);
    expect(out.isError).toBe(false);
    expect(staged).toEqual([".t3lab/packs/mc-sample-checks/pack.json", ".t3lab/packs/mc-sample-checks/rules.json"]);
    expect(existsSync(join(root, ".t3lab"))).toBe(false);
  });
});
