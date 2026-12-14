import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRulePack, RULES_SCHEMA, type Actor, type CheckDef, type RulePack, type RuleTest, type ScheduleWho } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { ChecksStore, type RevitRead } from "../src/checks/checks.js";
import { openDatabase } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { evaluatePack, evaluateRule, nameProblem, type Facts } from "../src/rules/engine.js";
import { readRevitFacts, RulePackStore, runRulePackChecks } from "../src/rules/run.js";
import { runChecksStep } from "../src/schedules/checksStep.js";
import { ScheduleStore } from "../src/schedules/store.js";
import type { CallContext } from "../src/tools/types.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel, freePorts, type FakeAddin } from "./fakeHostAddin.js";

/** Rule packs (roadmap/t-bim-knowledge.md T.3.1, BK03): the engine, and rule_pack checks after a change set and in a scheduled run, with no model. */

const own = { kind: "own", ref: "test" } as const;
const r = (id: string, reads: string, test: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ id, title: id, host: "revit", reads, test, severity: "major", source: own, ...extra });
function packOf(rules: unknown[], extra: Record<string, unknown> = {}): RulePack {
  const p = parseRulePack({ schema: RULES_SCHEMA, pack: "core-bim", version: "1.0.0", rules, ...extra });
  if (!p.ok) throw new Error(p.errors.join("; "));
  return p.pack;
}
const one = (rule: unknown, values: Record<string, unknown>, extra: Record<string, unknown> = {}, o = {}) => {
  const p = packOf([rule], extra);
  return evaluateRule(p.rules[0]!, { values }, p.tables ?? {}, o);
};

const STATS = { cadImports: 3, cadLinks: 2, links: [{ id: 11, name: "Str.rvt", loaded: false }, { id: 12, name: "MEP.rvt", loaded: true }] };
const SHEETS = { sheets: [{ id: 1, name: "Plan", number: "A101" }, { id: 2, name: "Sect", number: "X1" }, { id: 3, name: "Elev", number: "A102" }] };

describe("rule engine", () => {
  it("lte and gte give pass, warn and fail bands", () => {
    const lte = (n: number) => one(r("MH-020", "model_health_stats.cadImports", { op: "lte", warn: 0, fail: 5 }), { model_health_stats: { cadImports: n } });
    expect(lte(0)).toMatchObject({ outcome: "pass", value: 0, failed: 0 });
    expect(lte(3)).toMatchObject({ outcome: "warn", value: 3, failed: 1 });
    expect(lte(3).message).toMatch(/^Warning: 3, above 0/);
    expect(lte(6)).toMatchObject({ outcome: "fail", value: 6 });
    const gte = one(r("g", "s.n", { op: "gte", warn: 10, fail: 5 }), { s: { n: 7 } });
    expect(gte).toMatchObject({ outcome: "warn", value: 7 });
    // A list counts as its length.
    expect(one(r("n", "model_health_stats.links", { op: "lte", fail: 1 }), { model_health_stats: STATS })).toMatchObject({ outcome: "fail", value: 2 });
  });

  it("eq on a value and on each item", () => {
    expect(one(r("u", "ctx.units", { op: "eq", value: "mm" }), { ctx: { units: "mm" } })).toMatchObject({ outcome: "pass" });
    expect(one(r("u", "ctx.units", { op: "eq", value: "mm" }), { ctx: { units: "ft" } })).toMatchObject({ outcome: "fail", value: "ft" });
    const links = one(r("l", "stats.links", { op: "eq", value: true }, { field: "loaded" }), { stats: STATS });
    expect(links).toMatchObject({ outcome: "fail", failed: 1, checked: 2 });
    expect(links.failures[0]).toMatchObject({ elementId: 11, name: "Str.rvt" });
  });

  it("regex, in_table and filled test each item and keep the element ids", () => {
    const re = one(r("MH-052", "list_sheets.sheets", { op: "regex", pattern: "^A\\d{3}$" }, { field: "number" }), { list_sheets: SHEETS });
    expect(re).toMatchObject({ outcome: "fail", failed: 1, checked: 3, value: 1 });
    expect(re.failures).toEqual([{ elementId: 2, name: "Sect", message: 'number: "X1" does not match ^A\\d{3}$' }]);
    const tab = one(r("t", "list_sheets.sheets", { op: "in_table", table: "codes" }, { field: "number" }), { list_sheets: SHEETS }, { tables: { codes: ["A101", "A102"] } });
    expect(tab).toMatchObject({ outcome: "fail", failed: 1 });
    const filled = one(r("f", "v.views", { op: "filled", warn: 20, fail: 50, unit: "percent" }, { field: "template" }), { v: { views: [{ id: 1, template: "T" }, { id: 2, template: "" }, { id: 3, template: "T" }, { id: 4, template: "T" }] } });
    expect(filled).toMatchObject({ outcome: "warn", value: 25 });
  });

  it("unique finds repeated values, per group", () => {
    const items = [{ id: 1, category: "Doors", Mark: "D1" }, { id: 2, category: "Doors", Mark: "D1" }, { id: 3, category: "Windows", Mark: "D1" }, { id: 4, category: "Doors", Mark: "" }];
    const res = one(r("MH-080", "e.items", { op: "unique", within: "category" }, { field: "Mark" }), { e: { items } });
    expect(res).toMatchObject({ outcome: "fail", failed: 2 });
    expect(res.failures.map((f) => f.elementId)).toEqual([1, 2]);
    expect(res.failures[0]!.message).toMatch(/"D1" is used 2 times in category "Doors"/);
  });

  it("fields says which field of a name is wrong", () => {
    const test = { op: "fields", separator: "-", fields: [{ name: "project", type: "pattern", pattern: "^[A-Z]{3}$" }, { name: "discipline", type: "table", table: "disc" }, { name: "number", type: "number", digits: 4 }] } as const;
    const p = packOf([r("n", "files.names", test)], { tables: { disc: ["AR", "ST"] } });
    const t = p.rules[0]!.test as Extract<RuleTest, { op: "fields" }>;
    expect(nameProblem("ABC-AR-0001", t, p.tables!)).toBeUndefined();
    expect(nameProblem("ABC-XX-001", t, p.tables!)).toBe('"ABC-XX-001": field 2 "discipline" is "XX": not in table disc; field 3 "number" is "001": is not a 4-digit number');
    expect(nameProblem("ABC-AR", t, p.tables!)).toMatch(/has 2 fields, expected 3 \(project-discipline-number\)/);
    expect(evaluateRule(p.rules[0]!, { values: { files: { names: ["ABC-AR-0001", "abc-AR-0001"] } } }, p.tables!)).toMatchObject({ outcome: "fail", failed: 1, checked: 2 });
  });

  it("count_where counts the items that match", () => {
    const res = one(r("MH-022", "stats.links", { op: "count_where", where: { field: "loaded", is: "eq", value: false } }), { stats: STATS });
    expect(res).toMatchObject({ outcome: "fail", failed: 1, value: 1 });
    expect(res.failures[0]).toMatchObject({ elementId: 11 });
    const gt = one(r("big", "f.families", { op: "count_where", where: { field: "mb", is: "gt", value: 2 }, warn: 0, fail: 5 }), { f: { families: [{ mb: 3 }, { mb: "1.5" }, { mb: "4" }] } });
    expect(gt).toMatchObject({ outcome: "warn", value: 2 });
  });

  it("item rules look at the changed elements only when asked; counts do not", () => {
    const rule = r("MH-052", "list_sheets.sheets", { op: "regex", pattern: "^A\\d{3}$" }, { field: "number" });
    expect(one(rule, { list_sheets: SHEETS }, {}, { changedIds: [1, 3] })).toMatchObject({ outcome: "pass", checked: 2 });
    expect(one(rule, { list_sheets: SHEETS }, {}, { changedIds: [2] })).toMatchObject({ outcome: "fail", checked: 1 });
    expect(one(r("c", "list_sheets.sheets", { op: "lte", fail: 1 }), { list_sheets: SHEETS }, {}, { changedIds: [1] })).toMatchObject({ outcome: "fail", value: 3 });
  });

  it("skips rules without facts and reports facts of the wrong shape", () => {
    expect(one(r("a", "nope.x", { op: "lte", fail: 0 }), {})).toMatchObject({ outcome: "skipped", message: "No facts from nope" });
    expect(one(r("a", "s.missing", { op: "lte", fail: 0 }), { s: {} })).toMatchObject({ outcome: "skipped" });
    expect(one(r("a", "s.x", { op: "lte", fail: 0 }), { s: { x: { y: 1 } } })).toMatchObject({ outcome: "error" });
    const p = packOf([r("a", "s.x", { op: "lte", fail: 0 })]);
    expect(evaluateRule(p.rules[0]!, { values: {}, errors: { s: "timeout" } })).toMatchObject({ outcome: "skipped", message: "s could not be read: timeout" });
  });

  it("runs only enabled rules of the host and the ones picked", () => {
    const p = packOf([r("a", "s.x", { op: "lte", fail: 0 }), r("b", "s.x", { op: "lte", fail: 0 }, { enabled: false }), r("c", "s.x", { op: "lte", fail: 0 }, { host: "ifc" }), r("d", "s.x", { op: "lte", fail: 0 })]);
    const facts: Facts = { values: { s: { x: 0 } } };
    expect(evaluatePack(p, facts, { host: "revit" }).map((o) => o.rule.id)).toEqual(["a", "d"]);
    expect(evaluatePack(p, facts, { host: "revit", only: ["d"] }).map((o) => o.rule.id)).toEqual(["d"]);
  });
});

/** A fake add-in read: answers per tool, records the calls. */
function fakeRead(answers: Record<string, unknown>): { read: RevitRead; calls: { name: string; args: Record<string, unknown> }[] } {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  return {
    calls,
    read: async (name, args) => {
      calls.push({ name, args });
      if (!(name in answers)) return { content: [{ type: "text", text: JSON.stringify({ error_code: "unknown_tool", message: `No tool ${name}` }) }], isError: true };
      return { content: [{ type: "text", text: JSON.stringify(answers[name]) }] };
    },
  };
}

const HEALTH = packOf([
  r("MH-020", "model_health_stats.cadImports", { op: "lte", warn: 0, fail: 5 }),
  r("MH-022", "model_health_stats.links", { op: "count_where", where: { field: "loaded", is: "eq", value: false } }),
  r("MH-052", "list_sheets.sheets", { op: "regex", pattern: "^A\\d{3}$" }, { field: "number", severity: "minor" }),
]);
const PACK_CHECK: CheckDef = { id: "health", name: "Model health", enabled: true, kind: "rule_pack", pack: "core-bim", scope: "changed" };

describe("runRulePackChecks", () => {
  it("reads each fact source once, with the document pin, and gives one result per rule", async () => {
    const packs = new RulePackStore(null);
    packs.add(HEALTH);
    const f = fakeRead({ model_health_stats: STATS, list_sheets: SHEETS });
    const out = await runRulePackChecks([PACK_CHECK, { ...PACK_CHECK, id: "again" }], { packs, read: f.read, pin: { revit_document: "A.rvt" } });
    expect(f.calls).toEqual([{ name: "model_health_stats", args: { revit_document: "A.rvt" } }, { name: "list_sheets", args: { revit_document: "A.rvt" } }]);
    expect(out.map((x) => [x.checkId, x.status, x.rule?.outcome])).toEqual([
      ["health:MH-020", "failed", "warn"],
      ["health:MH-022", "failed", "fail"],
      ["health:MH-052", "failed", "fail"],
      ["again:MH-020", "failed", "warn"],
      ["again:MH-022", "failed", "fail"],
      ["again:MH-052", "failed", "fail"],
    ]);
    expect(out[0]).toMatchObject({ kind: "rule_pack", name: "MH-020 MH-020", rule: { pack: "core-bim", version: "1.0.0", ruleId: "MH-020", severity: "major", value: 3 } });
  });

  it("applies the check's overrides and rule list", async () => {
    const packs = new RulePackStore(null);
    packs.add(HEALTH);
    const f = fakeRead({ model_health_stats: STATS, list_sheets: SHEETS });
    const out = await runRulePackChecks([{ ...PACK_CHECK, rules: ["MH-020", "MH-022"], overrides: [{ rule: "MH-020", warn: 5, fail: 10, reason: "Old project" }, { rule: "MH-022", off: true, reason: "Links checked by hand" }] }], { packs, read: f.read });
    expect(out.map((x) => [x.checkId, x.status])).toEqual([["health:MH-020", "passed"]]);
    expect(f.calls.map((c) => c.name)).toEqual(["model_health_stats"]);
  });

  it("never calls a tool that is not a known read-only fact source", async () => {
    const f = fakeRead({ delete_elements: {} });
    const facts = await readRevitFacts(["delete_elements", "list_sheets"], f.read);
    expect(f.calls.map((c) => c.name)).toEqual(["list_sheets"]);
    expect(facts.errors).toMatchObject({ delete_elements: "not a known read-only fact source", list_sheets: expect.stringMatching(/No tool list_sheets/) });
  });

  it("reports a pack that is not installed and a missing Revit", async () => {
    expect(await runRulePackChecks([PACK_CHECK], { packs: new RulePackStore(null), read: fakeRead({}).read })).toMatchObject([{ checkId: "health", status: "error", message: 'Rule pack "core-bim" is not installed.' }]);
    const packs = new RulePackStore(null);
    packs.add(HEALTH);
    expect(await runRulePackChecks([PACK_CHECK], { packs })).toMatchObject([{ checkId: "health", status: "skipped" }]);
  });

  it("loads packs from a folder and refuses a broken one", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-rules-"));
    writeFileSync(join(dir, "core-bim.json"), JSON.stringify(HEALTH));
    writeFileSync(join(dir, "broken.json"), JSON.stringify({ ...HEALTH, pack: "broken", rules: [] }));
    const store = new RulePackStore(dir);
    expect(store.list()).toEqual(["broken", "core-bim"]);
    expect(store.get("core-bim")?.rules).toHaveLength(3);
    expect(store.get("broken")).toBeUndefined();
    expect(store.get("../x")).toBeUndefined();
    expect(() => store.add({ schema: RULES_SCHEMA })).toThrow(/Not a valid rule pack/);
  });
});

describe("rule_pack in a scheduled run", () => {
  it("runs on the whole model with no model call, and files a question per failing rule", async () => {
    const db = openDatabase(":memory:");
    const store = new ScheduleStore(db, () => new Date("2026-03-02T02:00:00.000Z"));
    db.prepare("INSERT INTO project (id, name, created_at) VALUES ('p1', 'P1', 'x')").run();
    const checks = new ChecksStore(null);
    checks.packs = new RulePackStore(null);
    (checks.packs as RulePackStore).add(HEALTH);
    checks.set("p1", [PACK_CHECK]);
    const who: ScheduleWho = { kind: "user", id: "user", label: "You" };
    const schedule = store.save({ projectId: "p1", title: "Nightly", enabled: true, when: { kind: "daily", time: "02:00", days: [1] }, target: { kind: "model", host: "revit", document: "A.rvt" }, checks: "all", limits: { maxTokens: 1000, maxMinutes: 5, maxQuestionsPerRun: 10 }, catchUp: "once" }, who);
    store.setConversation(schedule.id, "c1");
    const f = fakeRead({ model_health_stats: { ...STATS, cadImports: 0 }, list_sheets: SHEETS });
    const run = store.createRun({ scheduleId: schedule.id, dueAt: "2026-03-02T02:00:00.000Z", state: "running" });
    const out = await runChecksStep({ store, checks, projectRoot: () => undefined, revit: f.read }, { schedule: store.get(schedule.id)!, scheduleRunId: run.id });
    expect(out.results.map((x) => [x.checkId, x.status])).toEqual([["health:MH-020", "passed"], ["health:MH-022", "failed"], ["health:MH-052", "failed"]]);
    // Scope "document" on a schedule: every sheet is looked at.
    expect(out.results[2]).toMatchObject({ checked: 3, failed: 1 });
    expect(out.counts).toEqual({ passed: 1, failed: 2, errors: 0 });
    expect(out.filed).toHaveLength(2);
    expect(f.calls.map((c) => [c.name, c.args.revit_document])).toEqual([["model_health_stats", "A.rvt"], ["list_sheets", "A.rvt"]]);
  });
});

describe("rule_pack after a change set", () => {
  let open: FakeAddin[] = [];
  afterEach(async () => {
    await Promise.all(open.map((a) => a.close()));
    open = [];
  });

  it("runs after Apply on the changed elements, reading facts through the add-in", async () => {
    const TOKEN = "c".repeat(64);
    const ports = await freePorts(1);
    const model = fakeModel();
    const stats = { ...STATS, walls: [{ id: 1001, name: "Wall 1001", Mark: "bad" }, { id: 7, name: "Other", Mark: "also bad" }] };
    const addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model, version: "1.0.0", token: TOKEN, onCall: (name) => (name === "model_health_stats" ? stats : { tool: name }) });
    open.push(addin);
    const dir = mkdtempSync(join(tmpdir(), "t3-rp-"));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "auth_token"), TOKEN);
    const client = () => new HostClient("revit", { ports, tokenFile: join(dir, "auth_token") });
    const server = new HostToolServer(client());
    await server.refresh();
    const store = new Store(openDatabase(":memory:"));
    const project = store.createProject("P", "", dir);
    const conv = store.createConversation("C", project.id);
    const checks = new ChecksStore(null);
    const packs = new RulePackStore(null);
    packs.add(packOf([HEALTH.rules[0], HEALTH.rules[1], r("MH-033", "model_health_stats.walls", { op: "regex", pattern: "^W\\d+$" }, { field: "Mark" })]));
    checks.packs = packs;
    checks.set(project.id, [PACK_CHECK]);
    const changes = new ChangeSets({ dir: null, bus: new EventBus(store), rootFor: () => dir, revit: client(), checks, projectFor: () => project.id, projectConversations: () => [conv.id], conversationTitle: () => "C" });
    const AGENT: Actor = { kind: "model", id: "claude", label: "Claude" };
    const ctx: CallContext = { conversationId: conv.id, rootFolder: dir, actorLabel: "Claude", hostPreview: { stage: (doc, p, rows) => changes.stagePreview(conv.id, doc, p, rows, AGENT, "run_1") } };
    const { changeSet } = JSON.parse((await server.call("set_parameter", { element_ids: [1001], values: { Mark: "X" } }, ctx)).text) as { changeSet: string };
    const set = await changes.apply(changeSet);
    expect(set.state).toBe("applied");
    const byId = Object.fromEntries(set.checks!.map((c) => [c.checkId, c]));
    expect(byId["health:MH-020"]).toMatchObject({ status: "failed", rule: { outcome: "warn", value: 3 } });
    // Scope "changed": item rules look only at changed elements (links 11 and 12 were not changed; wall 7 neither).
    expect(byId["health:MH-022"]).toMatchObject({ status: "passed", checked: 0 });
    expect(byId["health:MH-033"]).toMatchObject({ status: "failed", checked: 1, failed: 1, failures: [{ elementId: 1001 }] });
    const calls = addin.calls.filter((c) => c.method === "tools/call").map((c) => c.params!.name);
    // One read of the facts, no other call: no model, no write.
    expect(calls).toEqual(["set_parameter", "set_parameter", "model_health_stats"]);
  });
});
