import { describe, expect, it } from "vitest";
import { CheckDefSchema } from "./checks.js";
import { applyRuleOverrides, parseRulePack, RULES_SCHEMA, RULES_SCHEMA_HASH, rulesSchemaHash, type RulePack } from "./rules.js";

const MH020 = {
  id: "MH-020",
  title: "No imported CAD files",
  host: "revit",
  reads: "model_health_stats.cadImports",
  test: { op: "lte", warn: 0, fail: 5 },
  severity: "major",
  disciplines: ["ARC", "CnS", "MEP", "Prefab"],
  why: "Imported CAD makes files heavy and brings bad line styles. Link the file instead.",
  fix: "Delete the import and link the DWG, or redraw it with Revit lines.",
  source: { kind: "own", ref: "T3Lab model health checklist 1.0" },
  reviewed: "2026-12-12",
};

const pack = (rules: unknown[], extra: Record<string, unknown> = {}) => ({ schema: RULES_SCHEMA, pack: "core-bim", version: "1.0.0", rules, ...extra });
const rule = (over: Record<string, unknown>) => ({ ...MH020, ...over });
const errors = (input: unknown) => {
  const r = parseRulePack(input);
  return r.ok ? [] : r.errors;
};

describe("parseRulePack", () => {
  it("reads the example of T.3.1 and fills the defaults", () => {
    const r = parseRulePack(pack([MH020]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pack.rules[0]!.enabled).toBe(true);
    expect(r.pack.rules[0]!.test).toEqual({ op: "lte", warn: 0, fail: 5 });
  });

  it("reads every kind of test", () => {
    const tables = { disciplines: ["A", "S", "M"] };
    const rules = [
      rule({ id: "a1", test: { op: "gte", warn: 10, fail: 2 } }),
      rule({ id: "a2", reads: "get_revit_context.units", test: { op: "eq", value: "mm" } }),
      rule({ id: "a3", reads: "list_sheets.sheets", field: "number", test: { op: "regex", pattern: "^[A-Z]\\d{3}$", flags: "i" } }),
      rule({ id: "a4", reads: "list_sheets.sheets", field: "discipline", test: { op: "in_table", table: "disciplines", warn: 0, fail: 20 } }),
      rule({ id: "a5", reads: "list_views.views", field: "template", test: { op: "filled", warn: 20, fail: 50, unit: "percent" } }),
      rule({ id: "a6", reads: "doors.items", field: "Mark", test: { op: "unique", within: "category" } }),
      rule({ id: "a7", reads: "files.names", test: { op: "fields", separator: "-", fields: [{ name: "project", type: "pattern", pattern: "^[A-Z0-9]{2,6}$" }, { name: "discipline", type: "table", table: "disciplines" }, { name: "number", type: "number", digits: 4 }, { name: "form", type: "list", values: ["M3", "DR"] }] } }),
      rule({ id: "a8", reads: "list_links.links", test: { op: "count_where", where: { field: "loaded", is: "eq", value: false } } }),
    ];
    const r = parseRulePack(pack(rules, { tables }));
    expect(r.ok ? [] : r.errors).toEqual([]);
    if (r.ok) expect(r.pack.rules.map((x) => x.test.op)).toEqual(["gte", "eq", "regex", "in_table", "filled", "unique", "fields", "count_where"]);
  });

  it("refuses a wrong schema, pack id, version or an empty pack", () => {
    expect(errors({ ...pack([MH020]), schema: "t3lab.rules/2" })[0]).toMatch(/^schema/);
    expect(errors({ ...pack([MH020]), pack: "Core BIM" })[0]).toMatch(/^pack/);
    expect(errors({ ...pack([MH020]), version: "1.0" })[0]).toMatch(/^version/);
    expect(errors(pack([]))[0]).toMatch(/^rules/);
  });

  it("refuses keys it does not know, so a typo is not read as nothing", () => {
    expect(errors(pack([rule({ severty: "major" })])).join()).toMatch(/Unrecognized key/);
    expect(errors(pack([rule({ test: { op: "lte", fail: 5, script: "x()" } })])).join()).toMatch(/Unrecognized key/);
    expect(errors({ ...pack([MH020]), extra: 1 }).join()).toMatch(/Unrecognized key/);
  });

  it("refuses tests that are not in the list (no code runs from a rule)", () => {
    expect(errors(pack([rule({ test: { op: "js", code: "1" } })]))[0]).toMatch(/^rules\.0\.test\.op/);
  });

  it("refuses bad limits, regular expressions and where clauses", () => {
    expect(errors(pack([rule({ test: { op: "lte", warn: 9, fail: 5 } })]))[0]).toMatch(/warn must not be more than fail/);
    expect(errors(pack([rule({ test: { op: "gte", warn: 1, fail: 5 } })]))[0]).toMatch(/warn must be at least fail/);
    expect(errors(pack([rule({ test: { op: "lte", fail: -1 } })]))[0]).toMatch(/^rules\.0\.test\.fail/);
    expect(errors(pack([rule({ test: { op: "filled", fail: 150, unit: "percent" } })]))[0]).toMatch(/percent/);
    expect(errors(pack([rule({ test: { op: "regex", pattern: "([" } })]))[0]).toMatch(/regular expression/);
    expect(errors(pack([rule({ test: { op: "regex", pattern: "x", flags: "g" } })]))[0]).toMatch(/Flags/);
    expect(errors(pack([rule({ test: { op: "count_where", where: { field: "x", is: "in", value: "a" } } })]))[0]).toMatch(/needs a list/);
    expect(errors(pack([rule({ test: { op: "count_where", where: { field: "x", is: "gt" } } })]))[0]).toMatch(/needs a value/);
  });

  it("refuses bad ids, reads, hosts and severities", () => {
    expect(errors(pack([rule({ id: "../x" })]))[0]).toMatch(/^rules\.0\.id/);
    expect(errors(pack([rule({ reads: "Model.x" })]))[0]).toMatch(/^rules\.0\.reads/);
    expect(errors(pack([rule({ reads: "a..b" })]))[0]).toMatch(/^rules\.0\.reads/);
    expect(errors(pack([rule({ host: "excel" })]))[0]).toMatch(/^rules\.0\.host/);
    expect(errors(pack([rule({ severity: "critical" })]))[0]).toMatch(/^rules\.0\.severity/);
  });

  it("refuses repeated rule ids and tables the pack does not have", () => {
    expect(errors(pack([MH020, MH020])).join()).toMatch(/Two rules have the id "MH-020"/);
    expect(errors(pack([rule({ test: { op: "in_table", table: "nope" } })])).join()).toMatch(/Table "nope" is not in the pack/);
  });

  it("needs a source, a hash for an import and a review date for a standard", () => {
    const { source: _s, ...noSource } = MH020;
    expect(errors(pack([noSource]))[0]).toMatch(/^rules\.0\.source/);
    expect(errors(pack([rule({ source: { kind: "imported", ref: "checks.xml" } })])).join()).toMatch(/hash/);
    expect(errors(pack([rule({ source: { kind: "imported", ref: "checks.xml", hash: `sha256:${"a".repeat(64)}` } })]))).toEqual([]);
    const { reviewed: _r, ...noReview } = MH020;
    expect(errors(pack([{ ...noReview, source: { kind: "standard", ref: "ISO 19650-2 5.1" } }])).join()).toMatch(/reviewer/);
  });
});

describe("applyRuleOverrides", () => {
  const p = (parseRulePack(pack([MH020, rule({ id: "MH-001", test: { op: "lte", warn: 300, fail: 1000 } })])) as { ok: true; pack: RulePack }).pack;

  it("changes limits, severity and on/off, and leaves the pack it was given as it was", () => {
    const r = applyRuleOverrides(p, [
      { rule: "MH-020", fail: 10, severity: "minor", reason: "Old project with many imports" },
      { rule: "MH-001", off: true, reason: "Checked by hand" },
    ]);
    expect(r.applied).toHaveLength(2);
    expect(r.pack.rules[0]!.test).toEqual({ op: "lte", warn: 0, fail: 10 });
    expect(r.pack.rules[0]!.severity).toBe("minor");
    expect(r.pack.rules[1]!.enabled).toBe(false);
    expect(p.rules[0]!.test).toEqual({ op: "lte", warn: 0, fail: 5 });
  });

  it("lists unknown rules and refuses limits that break the test", () => {
    const r = applyRuleOverrides(p, [{ rule: "MH-999", off: true, reason: "x" }, { rule: "MH-020", warn: 50, reason: "y" }]);
    expect(r.unknown).toEqual(["MH-999"]);
    expect(r.refused[0]).toMatchObject({ rule: "MH-020" });
    expect(r.pack.rules[0]!.test).toEqual({ op: "lte", warn: 0, fail: 5 });
  });
});

describe("rule_pack check", () => {
  it("is a check kind with a pack, a rule subset and overrides", () => {
    const c = CheckDefSchema.parse({ id: "health", name: "Model health", kind: "rule_pack", pack: "core-bim", rules: ["MH-020"], overrides: [{ rule: "MH-020", fail: 9, reason: "r" }] });
    expect(c).toMatchObject({ kind: "rule_pack", scope: "changed", enabled: true });
    expect(CheckDefSchema.safeParse({ id: "h", name: "h", kind: "rule_pack", pack: "core-bim", overrides: [{ rule: "MH-020", off: true }] }).success).toBe(false);
  });
});

describe("schema hash", () => {
  it("is pinned: a change to the format must update RULES_SCHEMA_HASH on purpose", () => {
    expect(rulesSchemaHash()).toBe(RULES_SCHEMA_HASH);
  });
});
