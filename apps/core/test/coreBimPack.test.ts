import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyRuleOverrides, BUILTIN_DISCIPLINES, CORE_BIM_OVERRIDES, MODEL_HEALTH_SCHEMA, type CheckDef, type ModelHealthStats } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import type { RevitRead } from "../src/checks/checks.js";
import { IssueStore } from "../src/issues/store.js";
import { BUILTIN_GLOSSARY, withGlossaryFiles } from "../src/knowledge/rewrite.js";
import { PackRegistry } from "../src/packs/loader.js";
import { healthRunOf, healthScore, HealthStore, modelKey, movedRules } from "../src/rules/health.js";
import { runRulePackChecks } from "../src/rules/run.js";
import { RulesToolServer } from "../src/tools/rules.js";

/** The Core BIM pack (BK07) and the health score and history (BK08), against a fake Revit add-in. */

const BUILTIN = fileURLToPath(new URL("../src/knowledge/packs", import.meta.url));
const registry = new PackRegistry({ builtin: BUILTIN });
const core = () => registry.resolve("core-bim")!.pack;

/** The add-in tools of the pinned release: no model_health_stats yet (BK06 is not built). */
const TODAY_TOOLS = ["get_warnings", "query_elements", "list_sheets", "list_views", "list_links", "model_overview"];

const WARNINGS = { total: 412, groups: [{ message: "Highlighted walls overlap.", count: 30 }, { message: "There are identical instances in the same place.", count: 2 }, { message: "Line is slightly off axis.", count: 5 }, { message: "Room separation line overlaps a wall.", count: 1 }] };
const ELEMENTS = {
  Doors: [{ id: 1, category: "Doors", name: "D1", values: { Mark: "D-01" } }, { id: 2, category: "Doors", name: "D2", values: { Mark: "D-01" } }, { id: 3, category: "Doors", name: "D3", values: { Mark: "D-02" } }],
  Windows: [{ id: 4, category: "Windows", name: "W1", values: { Mark: "D-01" } }, { id: 5, category: "Windows", name: "W2", values: { Mark: "" } }],
};
const STATS: ModelHealthStats = {
  schema: MODEL_HEALTH_SCHEMA, fileSizeMb: 180, cadImports: 2, cadLinks: 4,
  links: [{ id: 11, name: "STR.rvt", path: "..\\STR.rvt", loaded: true, pinned: true, pathKind: "relative" }, { id: 12, name: "MEP.rvt", path: "C:\\Users\\an\\MEP.rvt", loaded: false, pinned: false, pathKind: "personal" }],
  inPlaceFamilies: 3, familySizes: [{ id: 21, name: "Chiller", sizeKb: 4200 }], purgeable: 150, groups: { types: 10, instances: 40, usedOnce: 3, nested: 1 },
  detailInModelViews: 120, views: { total: 420, notOnSheets: 130, withoutTemplatePercent: 10 }, sheets: { total: 60 }, worksets: [{ id: 1, name: "Shared Levels and Grids", elements: 20 }],
  designOptions: 0, phases: ["Existing", "New Construction"], rooms: [{ id: 31, name: "Office", number: "101", problem: "not_enclosed" }], areasUnplaced: 0,
  elementsOffLevel: [], datums: [{ id: 41, name: "Level 1", kind: "level", pinned: true }, { id: 42, name: "A", kind: "grid", pinned: false }],
  importedStyles: 12, startingView: { name: "Start", kind: "drafting" },
};

const json = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v) }] });
function fakeRevit(o: { stats?: ModelHealthStats; warnings?: unknown } = {}): { read: RevitRead; calls: string[] } {
  const calls: string[] = [];
  const read: RevitRead = async (name, args) => {
    calls.push(name);
    if (name === "get_warnings") return json(o.warnings ?? WARNINGS);
    if (name === "model_health_stats" && o.stats) return json(o.stats);
    if (name === "query_elements") {
      const cats = (args.categories as string[]) ?? [];
      return json({ elements: cats.flatMap((c) => ELEMENTS[c as keyof typeof ELEMENTS] ?? []) });
    }
    return { isError: true, content: [{ type: "text", text: `No tool ${name}` }] };
  };
  return { read, calls };
}
const def: CheckDef = { id: "h", name: "Health", enabled: true, kind: "rule_pack", pack: "core-bim", scope: "document" };
const byRule = (rs: Awaited<ReturnType<typeof runRulePackChecks>>) => Object.fromEntries(rs.map((r) => [r.rule!.ruleId, r]));

describe("Core BIM pack v1 (BK07)", () => {
  it("ships as a built-in knowledge pack with every rule of T.5.1 in our own words, and a glossary", () => {
    const [info] = registry.list().filter((p) => p.id === "core-bim");
    expect(info).toMatchObject({ id: "core-bim", layer: "builtin", problems: [], glossary: ["glossary/bim-terms.json"] });
    const pack = core();
    const ids = pack.rules.map((r) => r.id);
    for (const id of ["MH-001", "MH-002", "MH-003", "MH-010", "MH-020", "MH-021", "MH-022", "MH-023", "MH-030", "MH-031", "MH-032", "MH-040", "MH-041", "MH-050", "MH-051", "MH-053", "MH-060", "MH-061", "MH-062", "MH-070", "MH-071", "MH-080", "MH-081", "MH-082", "MH-090", "MH-091", "MH-100", "MH-110"]) expect(ids).toContain(id);
    for (const r of pack.rules) {
      expect(r.source.kind, r.id).toBe("own");
      expect(r.why && r.fix, r.id).toBeTruthy();
    }
    // Rules that need the project's own values start off.
    expect(pack.rules.filter((r) => !r.enabled).map((r) => r.id)).toEqual(["MH-060", "MH-090", "MH-120", "MH-121", "MH-130", "MH-131", "MH-140"]);
  });

  it("today, with the add-in's existing tools only: warnings and element rules run, model_health_stats rules are not checked", async () => {
    const f = fakeRevit();
    const rs = await runRulePackChecks([def], { packs: registry, read: f.read, available: async () => TODAY_TOOLS });
    const r = byRule(rs);
    expect(f.calls).not.toContain("model_health_stats");
    expect(r["MH-001"]!.rule).toMatchObject({ outcome: "warn", value: 412 });
    // Overlap, identical instances, off axis: 3 serious types (the room separation line overlap matches too: 4 > 3 fails).
    expect(r["MH-002"]!.rule).toMatchObject({ outcome: "fail", value: 4 });
    // D-01 is used twice by doors; the window with D-01 is in another category.
    expect(r["MH-080"]!.rule).toMatchObject({ outcome: "warn", value: 2 });
    expect(r["MH-080"]!.failures.map((x) => x.elementId)).toEqual([1, 2]);
    // 1 of 5 doors and windows has no Mark: 20 % > 5 %.
    expect(r["MH-081"]!.rule).toMatchObject({ outcome: "fail", value: 20 });
    expect(r["MH-020"]).toMatchObject({ status: "skipped" });
    expect(r["MH-020"]!.message).toMatch(/model_health_stats.*BK06.*not checked/);
    expect(r["MH-003"]).toMatchObject({ status: "skipped" });
    const s = healthScore(rs);
    expect(s.ran).toBe(4);
    expect(s.notChecked).toBe(rs.length - 4);
  });

  it("after BK06, with model_health_stats as documented: every enabled rule runs", async () => {
    const f = fakeRevit({ stats: STATS });
    const rs = await runRulePackChecks([def], { packs: registry, read: f.read, available: async () => [...TODAY_TOOLS, "model_health_stats"] });
    const r = byRule(rs);
    const notChecked = rs.filter((x) => !x.rule?.outcome).map((x) => x.rule!.ruleId);
    expect(notChecked).toEqual(["MH-003"]);
    expect(r["MH-020"]!.rule).toMatchObject({ outcome: "warn", value: 2 });
    expect(r["MH-022"]!.failures[0]).toMatchObject({ elementId: 12, name: "MEP.rvt" });
    expect(r["MH-023"]!.rule!.outcome).toBe("warn");
    expect(r["MH-031"]!.rule!.outcome).toBe("pass");
    expect(r["MH-050"]!.rule).toMatchObject({ outcome: "warn", value: 130 });
    expect(r["MH-062"]!.rule!.outcome).toBe("pass");
    expect(r["MH-070"]!.failures[0]).toMatchObject({ elementId: 31 });
    expect(r["MH-091"]!.rule!.outcome).toBe("warn");
    expect(r["MH-110"]!.rule!.outcome).toBe("pass");
  });

  it("an add-in that names the method model_health is found at run time", async () => {
    const calls: string[] = [];
    const read: RevitRead = async (name) => {
      calls.push(name);
      return name === "model_health" ? json(STATS) : json(WARNINGS);
    };
    const rs = await runRulePackChecks([{ ...def, rules: ["MH-020"] }], { packs: registry, read, available: async () => ["model_health", "get_warnings"] });
    expect(calls).toEqual(["model_health"]);
    expect(rs[0]!.rule).toMatchObject({ outcome: "warn", value: 2 });
  });

  it("a fact list whose items lack the field is an error, never a pass", async () => {
    const f = fakeRevit({ warnings: { total: 3, groups: [{ text: "Highlighted walls overlap.", n: 3 }] } });
    const rs = await runRulePackChecks([{ ...def, rules: ["MH-002"] }], { packs: registry, read: f.read });
    expect(rs[0]).toMatchObject({ status: "error" });
    expect(rs[0]!.message).toMatch(/has the field "message"/);
  });

  it("discipline profiles carry the pack's overrides: MEP turns on its system rules, ARC makes rooms a blocker", () => {
    const mep = applyRuleOverrides(core(), CORE_BIM_OVERRIDES.mep!);
    expect(mep.refused).toEqual([]);
    expect(mep.pack.rules.find((r) => r.id === "MH-120")!.enabled).toBe(true);
    const arc = applyRuleOverrides(core(), CORE_BIM_OVERRIDES.arc!);
    expect(arc.pack.rules.find((r) => r.id === "MH-070")!.severity).toBe("blocker");
    for (const d of BUILTIN_DISCIPLINES) {
      const c = d.checks.find((x) => x.kind === "rule_pack");
      expect(c, d.id).toMatchObject({ pack: "core-bim", enabled: false, scope: "document" });
      expect(applyRuleOverrides(core(), c?.kind === "rule_pack" ? c.overrides ?? [] : []).unknown, d.id).toEqual([]);
    }
  });

  it("the pack glossary joins the search glossary", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-gloss-"));
    writeFileSync(join(dir, "bad.json"), "{");
    const m = withGlossaryFiles(BUILTIN_GLOSSARY, [join(BUILTIN, "core-bim", "glossary", "bim-terms.json"), join(dir, "bad.json")]);
    expect(m.glossary.abbreviations.find((a) => a.abbr === "BEP")?.expansions).toContain("kế hoạch thực hiện BIM");
    expect(m.errors).toHaveLength(1);
    // A pack never replaces a built-in abbreviation.
    const tcvn = (g: typeof BUILTIN_GLOSSARY) => g.abbreviations.filter((a) => a.abbr === "TCVN").length;
    expect(tcvn(m.glossary)).toBe(tcvn(BUILTIN_GLOSSARY));
    JSON.parse(readFileSync(join(BUILTIN, "core-bim", "glossary", "bim-terms.json"), "utf8"));
  });
});

describe("health score, history and trend (BK08)", () => {
  const rule = (ruleId: string, severity: "info" | "minor" | "major" | "blocker", outcome?: "pass" | "warn" | "fail", value?: number) => ({
    checkId: `x:${ruleId}`, name: ruleId, kind: "rule_pack" as const, status: (outcome === "pass" ? "passed" : outcome ? "failed" : "skipped") as "passed" | "failed" | "skipped", message: "", failures: [], failed: 0, checked: 1, ranAt: "",
    rule: { pack: "core-bim", version: "1.0.0", ruleId, severity, ...(outcome ? { outcome } : {}), ...(value !== undefined ? { value } : {}) },
  });

  it("100 minus the points per failed rule, a warn counts half; not-checked rules do not count", () => {
    expect(healthScore([rule("a", "blocker", "fail"), rule("b", "major", "warn"), rule("c", "minor", "pass"), rule("d", "major")])).toEqual({ score: 82, ran: 3, notChecked: 1 });
    expect(healthScore(Array.from({ length: 10 }, (_, i) => rule(`r${i}`, "blocker", "fail"))).score).toBe(0);
    expect(healthScore([rule("a", "major", "fail")], () => ({ info: 0, minor: 1, major: 10, blocker: 20 })).score).toBe(90);
  });

  it("keeps one JSON line per run per model and lists the rules that moved", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-health-"));
    const store = new HealthStore(dir);
    store.append("p1", healthRunOf([rule("MH-001", "major", "fail", 1200), rule("MH-020", "major", "pass", 0)], { model: "C:/Jobs/Tower.rvt", trigger: "tool", at: "2026-12-01T00:00:00Z" }));
    store.append("p1", healthRunOf([rule("MH-001", "major", "pass", 120), rule("MH-020", "major", "fail", 7)], { model: "C:/Jobs/Tower.rvt", trigger: "tool", at: "2026-12-08T00:00:00Z" }));
    store.append("p1", healthRunOf([rule("MH-001", "major", "pass", 5)], { model: "Podium.rvt", trigger: "tool" }));
    const lines = readFileSync(join(dir, "p1", `${modelKey("C:/Jobs/Tower.rvt")}.jsonl`), "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    const h = store.history("p1");
    expect(h.map((m) => m.model).sort()).toEqual(["C:/Jobs/Tower.rvt", "Podium.rvt"]);
    const tower = h.find((m) => m.model === "C:/Jobs/Tower.rvt")!;
    expect(tower.runs.map((r) => r.score)).toEqual([94, 94]);
    expect(tower.moved.map((m) => [m.rule, m.change])).toEqual([["core-bim:MH-020", "worse"], ["core-bim:MH-001", "better"]]);
    expect(movedRules(undefined, tower.last!)).toEqual([]);
    expect(modelKey("Tower.rvt")).not.toBe(modelKey("C:/Other/Tower.rvt"));
  });

  it("two rules.run calls on a project's model show the trend, the rules that moved and MH-003", async () => {
    const health = new HealthStore(null);
    let warnings: unknown = { ...WARNINGS, total: 200 };
    const read: RevitRead = async (name, args) => {
      if (name === "get_warnings") return json(warnings);
      if (name === "query_elements") return json({ elements: ((args.categories as string[]) ?? []).flatMap((c) => ELEMENTS[c as keyof typeof ELEMENTS] ?? []) });
      return { isError: true, content: [{ type: "text", text: `No tool ${name}` }] };
    };
    const server = new RulesToolServer({ packs: registry, issues: new IssueStore(null), projectOf: () => "p1", revit: () => read, revitTools: async () => TODAY_TOOLS, revitDocument: async () => "Tower.rvt", health });
    const ctx = { conversationId: "c1", rootFolder: null as string | null, actorLabel: "Claude", runId: "r1" };
    const first = await server.call("run", { pack: "core-bim" }, ctx as never);
    expect(first.text).toMatch(/Health score of Tower\.rvt: \d+(\.\d)? \/ 100 \(4 rule\(s\) ran, \d+ not checked\); first run of this model/);
    warnings = { ...WARNINGS, total: 650 };
    const second = await server.call("run", { pack: "core-bim" }, ctx as never);
    expect(second.text).toMatch(/last run \d{4}-\d{2}-\d{2}: /);
    expect(second.text).toContain("core-bim:MH-001: pass 200 → warn 650 (worse)");
    // MH-003: 450 more warnings than the last run fails (limit 100).
    expect(second.text).toMatch(/\| MH-003 \| fail \|/);
    const h = health.history("p1");
    expect(h).toHaveLength(1);
    expect(h[0]!.runs).toHaveLength(2);
    expect(h[0]!.model).toBe("Tower.rvt");
    const text = await server.call("health", {}, ctx as never);
    expect(text.text).toMatch(/Tower\.rvt: 2 run\(s\)/);
    // A run of some rules only is not a health run.
    await server.call("run", { pack: "core-bim", rules: ["MH-001"] }, ctx as never);
    expect(health.history("p1")[0]!.runs).toHaveLength(2);
  });
});
