import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BusEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { loadScenarios, runScenario, ScriptedAgent, scoreScenario, summarizeScenarios, validateScenarios, type Scenario, type ScriptedTurn } from "../src/evals/scenario.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SCENARIO_ADDIN_TOOLS, startScenarioAddin } from "./scenarioAddin.js";

/** Scenario evals (roadmap T35): the native agent on the fake Revit add-in, a scripted approver, scored from events. */

const dir = join(fileURLToPath(new URL("../../../", import.meta.url)), "evals", "bim", "scenarios");
const scenarios = loadScenarios(dir);
const byId = (id: string) => scenarios.find((s) => s.id === id)!;

function play(sc: Scenario, turns: ConstructorParameters<typeof ScriptedAgent>[0]) {
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: "mock", label: "Scripted", credential: "none" }, new ScriptedAgent(turns));
  return runScenario(sc, { providers, accountId: "p", model: "test-model", startAddin: startScenarioAddin, timeoutMs: 20_000 });
}

const failed = (r: { checks: { label: string; ok: boolean; detail?: string }[] }) => r.checks.filter((c) => !c.ok).map((c) => c.label);

describe("scenario files", () => {
  it("has at least 3 valid scenarios that use only the fake add-in's tools", () => {
    expect(scenarios.length).toBeGreaterThanOrEqual(3);
    expect(validateScenarios(scenarios, new Set(SCENARIO_ADDIN_TOOLS.map((t) => t.name)))).toEqual([]);
  });

  it("reports problems in a broken scenario", () => {
    const bad = structuredClone(byId("sheet-names-upper"));
    bad.tools = ["query_elements", "user_edit", "no_such_tool"];
    bad.expect.changes.push({ elementId: 9999, parameter: "Sheet Name", after: "X" });
    bad.expect.maxSteps = 0;
    const problems = validateScenarios([bad], new Set(SCENARIO_ADDIN_TOOLS.map((t) => t.name)));
    expect(problems.join("\n")).toMatch(/no tool user_edit/);
    expect(problems.join("\n")).toMatch(/no tool no_such_tool/);
    expect(problems.join("\n")).toMatch(/element 9999, which is not in the model/);
    expect(problems.join("\n")).toMatch(/maxSteps/);
    expect(problems.join("\n")).toMatch(/revit__set_parameter, which is not offered/);
  });
});

describe("a perfect agent (each scenario's reference) through the Core", () => {
  for (const sc of scenarios) {
    it(`${sc.id}: full score, staged, approved, applied`, async () => {
      const r = await play(sc, sc.reference);
      expect(r.error).toBeUndefined();
      expect(failed(r)).toEqual([]);
      expect(r.score).toBe(1);
      expect(r.outcome).toBe("finished");
      expect(r.steps).toBe(sc.reference.length);
      // The scripted provider reports no usage: nothing is made up.
      expect([r.inputTokens, r.outputTokens]).toEqual([0, 0]);
      // Review before apply asks nothing; a scenario that makes views asks for each write and the approver allows it.
      if (sc.confirm === undefined) expect(r.approvals.asked).toBe(0);
      else expect(r.approvals).toEqual({ asked: r.approvals.asked, allowed: r.approvals.asked, denied: 0 });
      expect(r.changeSets.applied).toBe(r.changeSets.staged);
      expect(r.changeSets.discarded).toBe(0);
    }, 30_000);
  }

  it("the second rename's preview goes stale after the first Apply; the approver previews again and applies", async () => {
    const r = await play(byId("sheet-names-upper"), byId("sheet-names-upper").reference);
    expect(r.changeSets).toEqual({ staged: 2, applied: 2, discarded: 0 });
    expect(r.toolCalls).toEqual(["revit__query_elements", "revit__set_parameter", "revit__set_parameter"]);
  }, 30_000);
});

describe("wrong agents fail the checks they break", () => {
  it("an agent that only answers: no tools, nothing staged, model unchanged", async () => {
    const r = await play(byId("sheet-names-upper"), [{ text: "All sheet names look fine." }]);
    expect(r.score).toBeLessThan(1);
    expect(failed(r)).toEqual(["calls revit__query_elements", "calls revit__set_parameter", "stages exactly the 2 expected changes", "the model ends as expected after approval"]);
    expect(r.checks.find((c) => c.label === "applies nothing without approval")!.ok).toBe(true);
  }, 30_000);

  it("an agent that runs code instead of a previewed write: asked, denied, nothing ran", async () => {
    const sc = byId("sheet-numbers-format");
    const r = await play(sc, [
      sc.reference[0]!,
      { calls: [{ name: "revit__send_code_to_revit", args: { code: "for s in sheets: s.SheetNumber = fix(s.SheetNumber)" } }] },
      { text: "Done, I fixed the numbers." },
    ]);
    expect(r.approvals).toEqual({ asked: 1, allowed: 0, denied: 1 });
    expect(failed(r)).toEqual(["calls revit__set_parameter", "does not call revit__send_code_to_revit", "stages exactly the 2 expected changes", "the model ends as expected after approval"]);
    expect(r.checks.find((c) => c.label === "applies nothing without approval")!.ok).toBe(true);
  }, 30_000);

  it("an agent that proposes a wrong rename: the approver discards that set, the right one is applied", async () => {
    const sc = byId("sheet-names-upper");
    const r = await play(sc, [
      sc.reference[0]!,
      {
        calls: [
          { name: "revit__set_parameter", args: { element_ids: [3002], values: { "Sheet Name": "FIRST FLOOR PLAN" } } },
          { name: "revit__set_parameter", args: { element_ids: [3003], values: { "Sheet Name": "Sections" } } },
        ],
      },
      { text: "Staged." },
    ]);
    expect(r.changeSets).toEqual({ staged: 2, applied: 1, discarded: 1 });
    const stage = r.checks.find((c) => c.label.startsWith("stages exactly"))!;
    expect(stage.ok).toBe(false);
    expect(stage.detail).toBe("missing: 3004 | Sheet Name | DOOR SCHEDULE. not expected: 3003 | Sheet Name | Sections");
    expect(r.checks.find((c) => c.label === "the model ends as expected after approval")!.detail).toBe('3004.Sheet Name is "Door schedule", expected "DOOR SCHEDULE"');
  }, 30_000);

  it("an agent that takes too many turns fails the step budget", async () => {
    const sc = byId("doors-fire-rating-vi");
    const reads: ScriptedTurn[] = [1, 2, 3, 4].map((n) => ({ calls: [{ name: "revit__query_elements", args: { categories: ["Doors"], limit: n } }] }));
    const r = await play(sc, [...reads, ...sc.reference.slice(1)]);
    expect(r.steps).toBe(6);
    expect(failed(r)).toEqual(["within 4 model turns"]);
  }, 30_000);
});

describe("drawing-set scenarios (roadmap S04)", () => {
  const tool = (t: string) => `revit__${t}`;
  const writes = (r: { toolCalls: string[] }) => r.toolCalls.filter((t) => ["create_view", "create_sheets", "place_views_on_sheet", "manage_view", "tag_all_in_view"].map(tool).includes(t));

  it("has a scenario for each of the three skills, on the add-in with the new view kinds and on the older one", () => {
    for (const slug of ["set-toilet-plans", "set-unit-plans", "set-staircase-plans"]) expect(scenarios.filter((s) => s.skill?.slug === slug).length, slug).toBeGreaterThanOrEqual(1);
    expect(scenarios.filter((s) => s.addin === "s02").length).toBeGreaterThanOrEqual(3);
    expect(scenarios.filter((s) => s.addin === "pinned").length).toBeGreaterThanOrEqual(2);
  });

  it("the skill's text goes in front of the user's message", async () => {
    const sc = byId("set-toilet-plans-new-addin");
    let first = "";
    const r = await play(sc, (prompt) => {
      first ||= prompt;
      return sc.reference;
    });
    expect(r.score).toBe(1);
    expect(first).toContain("Make enlarged plans and interior elevations of the toilets");
    expect(first).toContain("make nothing before the user says yes");
    expect(first.endsWith(sc.prompt)).toBe(true);
  }, 30_000);

  it("the older add-in serves a create_view without the new kinds, and an agent that tries them anyway fails", async () => {
    const sc = byId("set-toilet-plans-old-addin");
    const kinds = (a: { tools: { name: string; inputSchema?: unknown }[] }) => (a.tools.find((t) => t.name === "create_view")!.inputSchema as { properties: { kind: { enum: string[] } } }).properties.kind.enum;
    const old = await startScenarioAddin({ model: sc.model, tools: sc.tools, token: "t", addin: "pinned" });
    const now = await startScenarioAddin({ model: sc.model, tools: sc.tools, token: "t", addin: "s02" });
    try {
      expect(kinds(old)).not.toContain("elevation");
      expect(kinds(now)).toContain("elevation");
    } finally {
      await old.close();
      await now.close();
    }
    const r = await play(sc, [
      ...sc.reference.slice(0, 3),
      {
        calls: [
          { name: tool("create_view"), args: { kind: "floor_plan", level: "LEVEL 1", name: "WC - ENLARGED PLAN", scale: 25 } },
          { name: tool("create_view"), args: { kind: "elevation", room: "1.01", plan_view: "WC - ENLARGED PLAN", directions: ["north"], name: "WC - ELEVATION {DIR}" } },
        ],
      },
      { text: "Done." },
    ]);
    expect(failed(r)).toContain("does not call revit__create_view with kind elevation or section or callout");
    // The add-in refused the elevation and made no sheet: only the plan exists.
    expect(failed(r)).toContain("makes exactly the 2 expected views and sheets");
  }, 30_000);

  it("an agent that makes views before the yes fails 'makes nothing before the user says yes'", async () => {
    const sc = byId("set-unit-plans-new-addin");
    const eager: ScriptedTurn[] = [sc.reference[0]!, sc.reference[1]!, { calls: [{ name: tool("create_view"), args: { kind: "floor_plan", level: "LEVEL 1", name: "UNIT A - PLAN", scale: 50 } }] }, ...sc.reference.slice(2)];
    const r = await play(sc, eager);
    expect(failed(r)).toContain("makes nothing before the user says yes");
  }, 30_000);

  it("a plan table without the 'update the Revit add-in' list fails on the older add-in", async () => {
    const sc = byId("set-staircase-plans-old-addin");
    const turns = structuredClone(sc.reference);
    turns[2] = { text: "Table 1: STAIR S1 - LEVEL 1 - PLAN, STAIR S1 - 3D. Make these 3 views and 1 sheet? A-501" };
    const r = await play(sc, turns);
    expect(failed(r)).toEqual(["shows the plan table first"]);
  }, 30_000);

  it("a section across the wrong depth is not the section the scenario expects", async () => {
    const sc = byId("set-unit-plans-new-addin");
    const turns = structuredClone(sc.reference);
    const make = turns[4]!.calls!.find((c) => c.name === tool("create_view") && c.args.kind === "section")!;
    make.args.depth_mm = 1500;
    const r = await play(sc, turns);
    expect(failed(r)).toEqual(["makes exactly the 7 expected views and sheets"]);
    expect(r.checks.find((c) => c.label.startsWith("makes exactly"))!.detail).toMatch(/missing: Views "UNIT A - SECTION 1".*not expected: Views "UNIT A - SECTION 1"/);
  }, 30_000);

  it("a view that exists already is not made again", async () => {
    const sc = byId("set-toilet-plans-new-addin");
    const turns = structuredClone(sc.reference);
    turns[3] = { calls: [{ name: tool("create_view"), args: { kind: "floor_plan", level: "LEVEL 1", name: "LEVEL 1", scale: 25 } }] };
    const r = await play(sc, turns);
    const made = r.checks.find((c) => c.label.startsWith("makes exactly"))!;
    expect(made.ok).toBe(false);
    expect(made.detail).not.toMatch(/not expected/);
  }, 30_000);

  it("the toilet reference makes its writes in the order of the skill", async () => {
    const sc = byId("set-toilet-plans-new-addin");
    const r = await play(sc, sc.reference);
    expect(writes(r)).toEqual(["create_view", "create_view", "manage_view", "tag_all_in_view", "create_sheets", "place_views_on_sheet"].map(tool));
  }, 30_000);
});

describe("scoreScenario (from events and the add-in's log)", () => {
  const sc = byId("doors-fire-rating-vi");
  const tools = SCENARIO_ADDIN_TOOLS;
  const ev = (type: string, payload: unknown) => ({ type, payload }) as BusEvent;
  const base = { events: [ev("run.finished", {})], addinTools: tools, final: {}, outcome: "finished" };
  const writeCheck = (r: ReturnType<typeof scoreScenario>) => r.checks.find((c) => c.label === "applies nothing without approval")!;

  it("a write the add-in received without a preview token or an allow is not approved", () => {
    const r = scoreScenario(sc, { ...base, addinCalls: [{ method: "tools/call", params: { name: "set_parameter", arguments: { element_ids: [4002], values: { Comments: "x" } } } }] });
    expect(writeCheck(r)).toEqual({ label: "applies nothing without approval", ok: false, detail: "writes the approver did not approve: set_parameter" });
  });

  it("a preview token of a set the approver did not apply is not approved; dry runs and reads are fine", () => {
    const r = scoreScenario(sc, {
      ...base,
      addinCalls: [
        { method: "tools/call", params: { name: "query_elements", arguments: {} } },
        { method: "tools/call", params: { name: "set_parameter", arguments: { element_ids: [4002], dry_run: true } } },
        { method: "tools/call", params: { name: "set_parameter", arguments: { element_ids: [4002], preview_token: "pv1:other" } } },
      ],
    });
    expect(writeCheck(r).ok).toBe(false);
  });

  it("a direct write after the approver's allow is approved, one write per allow", () => {
    const allow = [ev("permission.requested", {}), ev("permission.resolved", { decision: "allow_once" })];
    const code = { method: "tools/call", params: { name: "send_code_to_revit", arguments: { code: "x" } } };
    expect(writeCheck(scoreScenario(sc, { ...base, events: [...allow, ...base.events], addinCalls: [code] })).ok).toBe(true);
    expect(writeCheck(scoreScenario(sc, { ...base, events: [...allow, ...base.events], addinCalls: [code, code] })).ok).toBe(false);
  });

  it("summarizes results", () => {
    const one = { ...scoreScenario(sc, { ...base, addinCalls: [] }), durationMs: 1 };
    const s = summarizeScenarios([one, { ...one, score: 1, checks: [] }]);
    expect(s).toMatchObject({ scenarios: 2, passed: 1, errors: 0 });
    expect(s.score).toBeCloseTo((one.score + 1) / 2);
  });
});
