# Appendix Z — Create a Revit family in chat (cards FM01–FM09)

Updated 2026-12-11. Status: **design card for the owner's review** (FM01). Nothing here is built yet.
Status of each card will live in [tasks.md](tasks.md) (ids FM01–FM09) once the owner approves this card.

| | |
|---|---|
| Asked by | Owner, 2026-12-11: "tạo Revit family trong chat" — an artifact UI pops up when the user asks for a family, the manufacturer's spec is looked up for accurate sizes, and the family gets a parameter set so its sizes can be changed |
| Owner decisions (2026-12-11, yes to all) | One big tool `build_family_from_spec`; `.rfa` saved to `<project>/families/`; Plumbing Fixtures first; spec from a PDF datasheet first, web search through a search MCP |
| Rules that hold | Works on **every** Revit version the add-in supports (2022–2027), never one chosen version. The app keeps its layout (icon rail, sidebar, main pane): the family form is the artifact panel inside `<main>` (E.6.1), nothing new outside it |
| Related | Artifacts (Appendix E), review before apply (T12, `preview_token`), Code Mode, `send_code_to_revit` in [t3lab_mcp-revit](https://github.com/thanhtranarch/t3lab_mcp-revit) |

## Z.1 What the user sees

1. The user writes "tạo family lavabo Kohler K-2210 600 mm" (or attaches the PDF datasheet).
2. The **family form** opens in the artifact panel at once, empty, with "Looking for the spec…".
3. The agent reads the datasheet (PDF first, else the web through a search MCP). Each size fills in
   with its source (file + page, or URL). A size the agent had to guess is marked **assumed** (yellow).
4. The form shows every parameter (name, mm, type or instance, formula, source), the types
   (e.g. 600 / 800 / 1000), and a plan and a front elevation drawn from the spec.
5. The user edits any cell. Each edit is a new artifact version, author "user".
6. The user presses **Build preview**. The add-in builds the family in memory, flexes every type and
   closes it without saving. The form shows the result: parameters, types, flex errors.
7. The user presses **Apply**: the `.rfa` is saved under `<project>/families/` (a new file, never an
   overwrite). Optional second step: load it into the open model and place it (both already have review before apply).
8. **Check after apply**: the Harness reads the loaded types back and compares them with the spec.
   A length more than 0.5 mm off is an error on the form.

## Z.2 Design

**Principle:** the model only writes the **family spec** (JSON). A deterministic builder in the
add-in makes the `.rfa`. So sizes can be checked, the family changes size through its parameters,
a web page cannot inject Revit code, and building is the same every time.

### Z.2.1 The spec `t3lab.familyspec/1` (FM03)

`packages/protocol/src/familySpec.ts`, zod schema, all lengths in mm.

```json
{
  "schema": "t3lab.familyspec/1",
  "name": "Basin 600",
  "category": "PlumbingFixtures",
  "template": null,
  "product": { "maker": "…", "model": "…", "datasheet": { "file": "datasheet.pdf", "page": 2 } },
  "parameters": [
    { "name": "Width", "kind": "length", "scope": "type", "value_mm": 600,
      "source": { "file": "datasheet.pdf", "page": 2 } },
    { "name": "Depth", "kind": "length", "scope": "type", "value_mm": 450,
      "source": { "url": "https://…", "quote": "depth 450 mm" } },
    { "name": "Height", "kind": "length", "scope": "type", "value_mm": 850, "source": { "assumed": true } },
    { "name": "Bowl Width", "kind": "length", "scope": "type", "formula": "Width - 100" }
  ],
  "planes": [ { "name": "Left", "axis": "x", "at": "-Width / 2" }, { "name": "Right", "axis": "x", "at": "Width / 2" } ],
  "solids": [ { "kind": "extrusion", "profile": ["Left", "Right", "Front", "Back"], "from": 0, "to": "Height", "void": false } ],
  "types": [ { "name": "600", "values_mm": { "Width": 600 } }, { "name": "800", "values_mm": { "Width": 800 } } ]
}
```

| Field | Rule (validator) |
|---|---|
| `category` | One of the category keys the builder knows. v1: `PlumbingFixtures` (first), `GenericModels`; later `Furniture`, `SpecialtyEquipment` |
| `template` | `null` = the Generic Model template of the running Revit, found by the add-in; or a full path |
| `parameters[]` | Unique names; `kind` v1 = `length`, `angle`, `yesno`, `integer`, `material`; `scope` type or instance; a value or a `formula`, not both |
| `formula` | Only parameter names of this spec, numbers, `+ - * / ( )`, `if`, `min`, `max`, `abs`; no cycles |
| `source` | Every `value_mm` has one: `file`+`page`, `url`+`quote`, `assumed`, or `user` (set by a form edit) |
| `planes[]`, `solids[]` | v1: extrusions and voids between planes; no sweep or blend (design spec non-goal) |
| `types[]` | At least one; every value inside the parameter's range; names unique |

### Z.2.2 The `family` artifact type (FM05)

Artifacts are inert today (frame CSP `connect-src 'none'`), so the form is **not** an `html`
artifact. It is a new type `family` whose text is the spec JSON, drawn by the app like `code` and
`csv` (not in the frame). The app draws: the parameter table (editable), the types table, the
source column (assumed = yellow, `--t3` warning colour), and two SVG views (plan, front) computed
from the spec. **Build preview** and **Apply** are buttons of the app, pressed by the user; the
artifact itself never calls a tool. An edit saves a new version with author `user` through the
existing `artifact.*` RPCs.

Protocol: add `"family"` to `ARTIFACT_TYPES`, not to `ARTIFACT_FRAME_TYPES`; size limit 64 KB;
`checkArtifactText` also runs the FM03 validator for this type.

### Z.2.3 The skill `$revit-family` (FM06)

A built-in skill (`apps/core/src/skills/builtin.ts`). Description says it matches "tạo family",
"create family", "làm family", "family … từ datasheet". Steps: (1) call `artifacts__create` with type
`family` and the skeleton spec **before anything else**; (2) find the spec: attached PDF through
the drawings / knowledge tools, else web search through a search MCP; (3) fill values with a
source each, `assumed` where nothing was found; (4) stop and ask the user to check the form; it
never builds by itself.

### Z.2.4 Spec lookup (FM08)

- PDF datasheet first: `drawings.find`, `drawings.page_text`, knowledge search; the source is file + page.
- Web second: the catalogue has **no search MCP today**. FM08 adds one catalogue entry (owner picks
  which one, see Z.5) and the skill names it. Web reading is risk `network`, so it asks, and the
  run becomes tainted as today (`runner.ts`, `auto.tainted`).
- Every value keeps a source; the form shows it. The builder never reads web text.

### Z.2.5 The builder

| Step | How | Card |
|---|---|---|
| Spike now | A fixed IronPython template, [`scripts/revit/fm02-box-family.py`](../scripts/revit/fm02-box-family.py), run with `send_code_to_revit` and `transaction=false` (a family document is opened and saved outside the project's transaction) | FM02 |
| Bridge | The Core fills `SPEC` in that template from the form and sends it; the model never writes this code | FM04 |
| Target | Add-in tool `build_family_from_spec { spec, dry_run, preview_token, save_to }` in t3lab_mcp-revit: new family document from the template, reference planes, labelled dimensions and EQ, extrusions / voids aligned and locked to planes, types, flex every type, then close (dry run) or save (apply). Returns parameters, types, flex results and `preview_token` (hash of spec + Revit version). Revit API 2022+ only (`ForgeTypeId`, `GroupTypeId`), one code path for 2022–2027 | FM07 |

Saving goes to `<project>/families/`. The add-in does not know the Harness project, so the Core
passes `save_to`; for the spike the default is the folder of the open `.rvt` + `families`, else
`%TEMP%\T3Lab\families`.

### Z.2.6 Permissions

| Call | Risk | Approval |
|---|---|---|
| `artifacts__create` / `update` with type `family` | as today (no approval) | — |
| Web search through the search MCP | `network` | asks; run tainted |
| `send_code_to_revit` (FM02 / FM04) | `execute` | asks every time |
| `build_family_from_spec` dry run | `read` (nothing is saved) | no prompt; result shown on the form |
| `build_family_from_spec` apply | `write` (new file only) | change set + Apply with `preview_token` |
| `load_family`, `place_family_instance` | as today | review before apply |

## Z.3 Cards

| Id | Title | Repo | Tier | Depends on | Done when |
|---|---|---|---|---|---|
| FM01 | This design card | harness | opus | — | Owner approves (Monday question 17) |
| FM02 | Spike: box family Width / Depth / Height, 3 types, from the template script | owner + Revit | owner | FM01 | On **every** Revit version installed (2022–2027): `.rfa` saved, loads into a project, the 3 types flex with no error and ≤ 0.5 mm off. Results in Z.6 (Monday question 19) |
| FM03 | Schema `t3lab.familyspec/1` and validator | harness | sonnet | FM01 | Tests: parse, formula check, cycles, every value has a source, limits |
| FM04 | Core: spec → IronPython from the FM02 template, sent with `send_code_to_revit` (`transaction=false`) | harness | sonnet | FM02, FM03 | Fake add-in test gets the exact script for a spec; no model text in it |
| FM05 | Artifact type `family`: form, types, sources, plan / front SVG, Build preview / Apply buttons | harness (UI) | opus | FM03 | Opens by itself when created; an edit makes a user version; assumed values yellow; layout unchanged |
| FM06 | Skill `$revit-family` + eval group: 5 "tạo family…" prompts (2 in Vietnamese) | harness | sonnet | FM05 | All 5 call `artifacts__create` with type `family` as the first tool call |
| FM07 | Add-in tool `build_family_from_spec` with `dry_run` and `preview_token` | t3lab_mcp-revit | opus | FM02 | Builds for 2022–2027; snapshot test; Harness stages it like the 18 preview tools |
| FM08 | Spec lookup: PDF first, search MCP catalogue entry, sources on every value | harness | sonnet | FM06, owner pick (Z.5) | Eval: a datasheet PDF gives the right sizes with file + page |
| FM09 | Check after apply: read loaded types back, ≤ 0.5 mm, errors on the form | harness | sonnet | FM07 | Fake add-in test with one wrong size fails the check |

Order: FM01 → FM02 (owner) → FM03 → FM05 + FM06 → FM04 → FM07 → FM08 → FM09.
Monday questions: 17 = FM01, 18 = the decisions above, 19 = FM02, 20 = FM03 + FM05 + FM06.

## Z.4 Risks

| Risk | Effect | What we do |
|---|---|---|
| Template names differ by language and year ("Metric Generic Model.rft", "Generic Model.rft", localised names) | Builder cannot start | The spike searches the Family Templates folders by regex; if none, the error asks for `template` as a full path |
| API differences between Revit 2022 and 2027 | Builder works on some versions only | Use only APIs present since 2022 (`AddParameter` with `ForgeTypeId`, `GroupTypeId.Geometry`, `SpecTypeId.Length`); FM02 is run on each version before FM07 |
| Locked alignments or EQ fail to flex | Wrong sizes after a type change | Flex every type in its own transaction, measure the solid, 0.5 mm limit; failures come back as text |
| Web datasheet values wrong or old | Wrong family | Source on every value, assumed in yellow, the user checks the form before Build |
| Prompt injection from a maker's page | Unwanted actions | Model writes only the spec; taint rule; the builder never reads web text |
| IronPython on Revit's UI thread cannot be killed | Revit busy during a long build | v1 geometry is small (extrusions); the spike reports time per run |

## Z.5 Open for the owner (not blocking FM02)

1. Which search MCP goes into the catalogue for FM08 (the catalogue has none today)?
2. Category keys after Plumbing Fixtures: Furniture or Specialty Equipment next?

## Z.6 FM02 results (filled from the owner's runs)

How to run: in a chat with the Revit tools (the Harness, or Claude Code with `t3lab-revit-mcp`),
open a scratch project in Revit, then ask: *"Run scripts/revit/fm02-box-family.py unchanged with
send_code_to_revit, transaction false, purpose 'FM02 box family spike'."* To also test loading,
set `LOAD_INTO_PROJECT = True` at the top first. Paste the JSON result back.

| Revit | Template found | `.rfa` saved | Flex 3 types | Loads into project | Notes |
|---|---|---|---|---|---|
| 2022 | | | | | |
| 2023 | | | | | |
| 2024 | | | | | |
| 2025 | | | | | |
| 2026 | | | | | |
| 2027 | | | | | |
