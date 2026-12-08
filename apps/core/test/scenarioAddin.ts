/**
 * The fake Revit add-in (fakeHostAddin.ts) for scenario evals (src/evals/scenario.ts): started with a
 * scenario's JSON model, protocol 1 with a token, review before apply on. Used by the scenario
 * tests and by `pnpm eval:bim --scenario`.
 */
import type { ScenarioAddin, StartAddin } from "../src/evals/scenario.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel } from "./fakeHostAddin.js";

/** The add-in tools a scenario may offer (the fake's `user_edit` is a person's edit, never offered). */
export const SCENARIO_ADDIN_TOOLS = DRY_RUN_TOOLS.filter((t) => t.name !== "user_edit");

export const startScenarioAddin: StartAddin = async ({ model, tools, token }): Promise<ScenarioAddin> => {
  const m = fakeModel(Object.fromEntries(Object.entries(model.elements).map(([id, e]) => [Number(id), e])));
  m.warnings = model.warnings ?? 0;
  const served = SCENARIO_ADDIN_TOOLS.filter((t) => tools.includes(t.name));
  const addin = await fakeAddin(0, { tools: served, model: m, version: "1.2.0", token, activeDocument: model.document ?? "Scenario.rvt" });
  return {
    port: addin.port,
    tools: SCENARIO_ADDIN_TOOLS,
    calls: addin.calls,
    snapshot: () => Object.fromEntries([...m.elements].map(([id, e]) => [String(id), { ...e.params }])),
    close: () => addin.close(),
  };
};
