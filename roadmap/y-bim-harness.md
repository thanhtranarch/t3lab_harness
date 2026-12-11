# Appendix Y — BIM Harness: recipe replay, code preview, families in chat

Updated 2026-12-11. Status of each card is in [tasks.md](tasks.md) (ids BH01–BH10). Owner
questions are in [decisions.md](decisions.md) (QBH1–QBH7).

## Y.1 Summary

The Harness does not need a rewrite: the agent loop, Permission Engine, change sets with a dry run
in Revit, Code Mode and artifacts are already in `main`. Three layers are missing:

- **Recipe replay:** run a task that worked again without calling a model.
- **Preview for free-form code:** `send_code_to_revit` gets a dry run like the other write tools.
- **Family creation in chat:** a form for a Revit family, sizes from the maker's spec with sources,
  and a family that keeps its parameters.

Position: an R&D and cross-app layer (Revit, AutoCAD, Tekla, SketchUp, Archicad, PDF, Excel). It does
not replace the company's own harness or the BIM Dev team's tools. Rule kept: every write goes through
the Permission Engine and a change set; the model never applies on its own.

## Y.2 What exists (2026-12-11)

| Idea | In the repo | Missing |
|---|---|---|
| Read-only apart from writes | 3 modes per chat: Read-only, Ask, Auto-approve (`decidePermission`, architecture §9.3); IT policy `maxMode` | — |
| Self-check and Stop / rollback | Revit write tools take a `preview_token`: dry run, rollback, Apply = one Undo step (§5.8); 18 of 67 Revit tools have a preview; Stop cancels the run | `send_code_to_revit` has no dry run, it only asks (risk `execute`) |
| Deterministic replay (recipe) | Event replay is read-only; "recipe" is only a plan in `docs/plugins-and-addins.md` §7.1 | Save a run that worked and run it again without a model |
| Cost guidance | `budgetCost`, `budgetTokens` in guards; run summary shows tokens per turn; Auto model switches model to save cost | A cost estimate before the run, compared with a recipe (0 tokens) |
| Code that saves tokens | Code Mode: a QuickJS script calls tools (−84 % tokens on one 30-file task) | The script is gone after the run |
| Families | `load_family`, `place_family_instance`, `manage_types` | No family editor tool (.rft → .rfa, extrusion, reference plane, parameter, formula) |

## Y.3 Goals and non-goals

Goals:

1. A repeated BIM task (sheet names, filling parameters, a door check) runs again from a recipe with
   0 tokens and the same result as the first run on the same data.
2. Every write to the model, IronPython code included, has a preview before Apply, and Stop leaves
   no half-done model (rollback).
3. The user sees a cost estimate before a run and knows when a recipe beats asking the model again.
4. A Revit family is made in chat: a form for its sizes, values from the maker's spec with sources,
   and parameters that still change the size later.
5. Recipes and the family flow work from outside agents (Claude Code, Codex) through the Hub and the
   `t3lab` CLI, not only in the app.

Non-goals:

- No replacement of the company harness or BIM Dev work; nothing is released company-wide.
- No `dotnet` tool pack or company feed (phases C/D of `docs/plugins-and-addins.md`).
- No auto-apply: a recipe goes through change sets and asks like any tool call.
- No complex family geometry (sweeps, multi-profile blends) in the first version: extrusions and
  voids cover the common fixtures.

## Y.4 Layers

Recipe store and family spec live in the Core, so they work with every host. The Revit add-in adds
one tool, `build_family_from_spec`. The agent loop is plan → generate → self-check → approve →
execute → verify, with one repair round. A recipe skips the first two steps and still goes through
approve, execute and verify.

## Y.5 Tools and permissions

`decidePermission` and the 5 risk classes (read, write, destructive, execute, network) stay. Three
additions:

| Part | Now | Proposed |
|---|---|---|
| `send_code_to_revit` | Risk `execute`, asks every time, runs one transaction, no preview | The add-in takes `dry_run: true`: runs the code in a `TransactionGroup`, rolls back, returns `changes`, `warnings` and `preview_token` (hash of code + document). The Harness stages it like the 18 tools with a preview |
| Static check for code | None | Before the dry run: block a self-opened `Transaction(`, network or file imports, `doc.Delete` when the risk is not destructive; errors go back to the model, never to Revit |
| Recipe | None | Risk = highest risk of its steps. A read-only recipe runs in Read-only mode. Each write step still goes through `runTool`, so it is previewed and staged |
| Double runs | `clientRequestId` for `chat.send`, `changeset.apply` | `clientRequestId` for `recipe.run`; Revit writes are already serial through the add-in's `ExternalEvent` queue |
| Check after Apply | Warnings before / after, naming regex, parameter not empty | A recipe carries `expect` (for example elements changed ≤ N, warnings do not grow); a miss stops before the next step |
| Stop | Stop cancels the run; preview always rolls back | Stop in a recipe: a step in preview is dropped, an applied step stays (one Undo step each). IronPython on the UI thread cannot be killed, only cancelled cooperatively |

Auto-approve, as changed on 2026-12-11 (combined list, questions 1–2): adds and edits still run
without asking, but deletes, Sync with Central, overwriting a saved .rvt and Purge always ask; in
Revit the dry run still runs and Apply follows only when `can_apply` and no errors. Whether a recipe
must also show its preview on the first run in each document stays open (QBH1).

## Y.6 Recipe replay

A recipe is the Code Mode script of a run that worked, saved with a typed input schema, and run again
in the same QuickJS sandbox without a model. It reuses `code/sandbox.ts` and `TurnContext.runTool`,
so permissions, preview and change sets apply exactly as with the model.

Why Code Mode: its scripts are already deterministic JavaScript (no files, network or timers) that
only call `tools.<server>.<name>(args)`. The host-side recipe of `docs/plugins-and-addins.md` §7.1
needs a new runtime inside Revit; a Core-side recipe works now for all 5 hosts.

Life cycle:

1. **Save:** the run summary shows "Save as recipe" when the run has at least one successful
   `harness__code_run` (or one applied `send_code_to_revit`). Only the user saves (QBH2).
2. **Parameterize:** one model call proposes which literals become inputs (sheet prefix, level,
   category); the user confirms them in a form. No model after this.
3. **Pin:** store the name and `inputSchema` hash of every tool the script calls, the add-in `app`
   and the wire protocol.
4. **Run:** `recipe.run { id, inputs, clientRequestId }` runs the script as actor `recipe:<id>`. The
   run summary says "Recipe · 0 tokens".
5. **Drift:** a missing tool or changed schema stops the run; the UI shows "Recipe needs a fix" and
   "Repair with AI" (one model run that gets the script and the error).
6. **Share:** recipes live in the project's `.t3lab/recipes/`. Proposed: per machine first, and
   share through the Team sync folder once the recipe core runs well (QBH7, open).

```json
{
  "schema": "t3lab.recipe/1",
  "id": "door-fire-rating-check",
  "title": "Check door Fire Rating",
  "risk": "read",
  "inputs": { "type": "object", "properties": { "level": { "type": "string" } } },
  "script": "const rows = await tools.revit.query_elements({ category: 'Doors', level: input.level, fields: ['Mark', 'Fire Rating'] }); ...",
  "pins": { "revit__query_elements": "sha256:..." },
  "host": { "app": "T3LabRevit", "protocol": [1, 1] },
  "expect": { "maxElementsChanged": 0 },
  "provenance": { "runId": "...", "model": "...", "savedAt": "2026-12-14" }
}
```

A recipe is also a tool: `recipe__<id>` for agents in the app, outside agents through the Hub, the
`t3lab` CLI, and `/recipe` in the composer. Deterministic means same script and same input; the
result still depends on the Revit model at run time, so the preview stays.

## Y.7 Family creation in chat

The model only writes a **family spec** (JSON); a deterministic builder in the add-in makes the .rfa
from it. So sizes can be checked, the family resizes through parameters, and the build step is a
ready-made recipe.

Constraint from the repo: artifacts are inert content and cannot call tools (CSP `connect-src
'none'`). So the form is not an HTML artifact but a new artifact type `family` drawn by the app (like
`csv` and `code`). Build is the user's action, not the artifact's.

1. **Intent:** skill `$revit-family` matches "create family", "tạo family", "làm family…" and makes
   the model create the `family` artifact before anything else.
2. **Popup:** the artifact panel already opens for an artifact the running turn creates. The form
   shows at once with empty fields and "looking for the spec".
3. **Maker's spec:** first a PDF datasheet the user gives (the existing `drawings` and knowledge
   tools); otherwise web search through a search MCP server (risk network, asks the user, taint rule
   on after reading the web) (QBH5). Every value carries a `source`: URL + page, or `assumed`.
4. **Form:** each parameter with its value in mm, type or instance, formula and source; `assumed`
   values are yellow. An edit in the form is a new artifact version written by the user. Plan and
   elevation SVG drawn from the spec.
5. **Build preview:** `build_family_from_spec` with `dry_run`: the add-in opens a family document from
   the .rft template, adds reference planes, parameters, extrusions / voids locked to the planes and
   the types, flexes each type (switch type, regenerate, catch errors), and closes without saving.
   Returns the parameter table, type count, flex errors and `preview_token`. One large tool, not 5–6
   small ones (QBH3).
6. **Apply:** saves the .rfa in `<project>/families/` (a new file, never an overwrite) (QBH4), then
   `load_family` and `place_family_instance` (both previewed) if the user wants it in the model.
7. **Check after Apply:** read the parameters back from the loaded family and compare with the spec
   (a length off by more than 0.5 mm is an error).

| Spec field | Content |
|---|---|
| `category`, `template` | For example Plumbing Fixtures, `Metric Generic Model.rft`. Plumbing Fixtures first (QBH6) |
| `product` | Maker, model, datasheet URL |
| `parameters[]` | Name, kind (Length, Angle, Yes/No, Material), type / instance, value in mm, formula, `source` |
| `planes[]` | Reference planes driven by parameters (Left / Right from Width…) |
| `solids[]` | Extrusion or void: profile by parameter names, start and end plane |
| `types[]` | Type name and its own values (for example 600, 800, 1000 mm) |

The spike does not wait for the new tool: the Core builds an IronPython script from the spec with a
fixed template (not written by the model) and calls `send_code_to_revit` with `transaction=false`,
because a family document lives outside the project transaction. It runs on every Revit version the
Harness supports.

## Y.8 Risks

The biggest risk is that the Revit dry run has not been tested in real Revit: recipes and families
both rest on it.

| Risk | Impact | Mitigation |
|---|---|---|
| Rollback in Revit not tested in real Revit (Core tests use a fake add-in) | High | Test the 18 previewed tools in real Revit before building on them (BH02) |
| IronPython opens its own `Transaction` or blocks the UI thread | High | Static check before the dry run; a timeout only warns, it cannot kill |
| A recipe runs on another model than the one it was saved on (other level names, categories, template) | Medium | Typed inputs, preview on the first run per document, `expect` stops later steps |
| An add-in update changes a tool schema (Install always takes the newest release, QM1) | Medium | Pin schema hashes; on drift stop and offer a repair |
| Spec values from the web are wrong or old | Medium | Each value has a source; `assumed` in yellow; the user checks the form before Build |
| Prompt injection from a maker's web page | Medium | Existing taint rule; the model only writes the spec, the deterministic builder does the Revit part |
| .rft templates differ by Revit year and language | Low | The spec picks the category; the add-in finds the template in the Revit folder and fails clearly if it is missing |
| Overlap with BIM Dev or the company harness | Low | Keep it a personal open-source project, not released internally |

## Y.9 Cards

| Id | Task | Repo | Done when |
|---|---|---|---|
| BH01 | This file and the BH01–BH10 rows in tasks.md | harness | File and rows on a branch |
| BH02 | Real Revit test of review before apply: `set_parameter`, `rename_elements`, `create_walls`: preview, Apply, Ctrl+Z | owner + Revit | Results for the 3 tools written down; model unchanged after preview |
| BH03 | Schema `t3lab.recipe/1` (`packages/protocol/src/recipes.ts`) and store `.t3lab/recipes/` | harness | Tests for parse, validate, schema hash pins |
| BH04 | `recipe.run`: script in the Code Mode sandbox, no model call, actor `recipe:<id>`, `clientRequestId`, drift check | harness | Test with the fake add-in: 2 runs give the same result, 0 model calls |
| BH05 | "Save as recipe" in the run summary and the input form | harness (UI) | A recipe saved from one real Code Mode run |
| BH06 | `dry_run` + `preview_token` for `send_code_to_revit`, with the static check | t3lab_mcp-revit | Tool snapshot has `preview_token`; `hostContract.test.ts` stages the tool |
| BH07 | Schema `t3lab.familyspec/1` and artifact type `family` drawn in the app (form + plan / elevation SVG) | harness | Artifact opens on its own; a form edit makes a new version by the user |
| BH08 | Spike: IronPython builder from a spec through `send_code_to_revit` (box family Width / Depth / Height, 3 types) | owner + Revit | .rfa loads, 3 types flex without errors, on every supported Revit version |
| BH09 | Skill `$revit-family`: intent, artifact first, spec with sources | harness | 5 "create family…" items in `evals/bim` all open the form |
| BH10 | Cost estimate before a run and "Recipe · 0 tokens" in the run summary | harness (UI) | Composer shows the estimate when the model has a price |

BH02 and BH08 need real Revit on the owner's machine; the rest can be built on branches.
