/**
 * The fake Revit add-in (fakeHostAddin.ts) for scenario evals (src/evals/scenario.ts): started with a
 * scenario's JSON model, protocol 1 with a token, review before apply on. Used by the scenario
 * tests and by `pnpm eval:bim --scenario`.
 *
 * The tool list: without `addin` the fake's own short list (DRY_RUN_TOOLS). With `addin` the list of
 * a real add-in build, so the schemas are the real ones: "pinned" is the older add-in, v1.0.0 as
 * first published (fixtures/addins/revit-v1.0.0-3e7c5c2.tools_snapshot.json: create_view without
 * the kinds section, elevation and callout; the re-published v1.0.0 the lock now names has them),
 * and "s02" the S02 build's (see fixtures/revit-s02/README.md). The drawing tools work on the model as
 * described at the top of fakeDrawing.ts.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { WireTool } from "../src/hosts/client.js";
import type { ScenarioAddin, ScenarioElement, StartAddin } from "../src/evals/scenario.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel } from "./fakeHostAddin.js";

/** The drawing-set tools the fake add-in serves besides its own list. */
const DRAWING_TOOLS = ["list_datums", "list_views", "manage_view_templates", "list_types", "list_sheets", "export_room_data", "create_view", "manage_view", "tag_all_in_view", "create_sheets", "place_views_on_sheet"];

const S02_FILE = fileURLToPath(new URL("./fixtures/revit-s02/tools_snapshot.json", import.meta.url));
const s02Snapshot = () => (JSON.parse(readFileSync(S02_FILE, "utf8")) as { tools: WireTool[] }).tools;
/** The Revit add-in v1.0.0 as first published, before the drawing-set kinds and review before apply. */
export const OLDER_ADDIN_FILE = fileURLToPath(new URL("./fixtures/addins/revit-v1.0.0-3e7c5c2.tools_snapshot.json", import.meta.url));
export const olderAddinSnapshot = () => (JSON.parse(readFileSync(OLDER_ADDIN_FILE, "utf8")) as { tools: WireTool[] }).tools;

const ownTools = DRY_RUN_TOOLS.filter((t) => t.name !== "user_edit");

/** The add-in tools a scenario may offer (the fake's `user_edit` is a person's edit, never offered). */
export const SCENARIO_ADDIN_TOOLS: WireTool[] = [...ownTools, ...s02Snapshot().filter((t) => DRAWING_TOOLS.includes(t.name))];

export const startScenarioAddin: StartAddin = async ({ model, tools, token, addin: build }): Promise<ScenarioAddin> => {
  const m = fakeModel(Object.fromEntries(Object.entries(model.elements).map(([id, e]) => [Number(id), e])));
  m.warnings = model.warnings ?? 0;
  if (model.cascade) m.cascade = structuredClone(model.cascade);
  const snapshot = build === "pinned" ? olderAddinSnapshot() : build === "s02" ? s02Snapshot() : undefined;
  const served = (snapshot ?? SCENARIO_ADDIN_TOOLS).filter((t) => tools.includes(t.name));
  const addin = await fakeAddin(0, { tools: served, model: m, version: "1.2.0", token, activeDocument: model.document ?? "Scenario.rvt" });
  return {
    port: addin.port,
    tools: [...served, ...SCENARIO_ADDIN_TOOLS.filter((t) => !served.some((s) => s.name === t.name))],
    calls: addin.calls,
    snapshot: () => Object.fromEntries([...m.elements].map(([id, e]) => [String(id), { ...e.params }])),
    elements: () => Object.fromEntries([...m.elements].map(([id, e]): [string, ScenarioElement] => [String(id), structuredClone(e)])),
    revision: () => m.changes,
    close: () => addin.close(),
  };
};
