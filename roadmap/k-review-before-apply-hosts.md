# Appendix K — Review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla (T36)

Design only, no code. Card: T36 in [b-task-cards.md](b-task-cards.md); host contract rule 5 in
B.4.4 of [b-bim-focus.md](b-bim-focus.md); host research in [c-host-research.md](c-host-research.md)
(C.1 SketchUp and Archicad, C.2 Tekla). Written 2026-12-07 against Harness `main` at `24c24e5` and
the host repositories at their v1.0.0 commits (read from fresh clones). The Revit side is task R01
in `thanhtranarch/t3lab_mcp-revit` (in progress: `preview_token` on write tools); this note makes
the other four programs follow **the same contract**.

### K.1 Summary

- **One contract** (K.3), taken from the Revit one: a write tool that lists `preview_token` takes
  `dry_run: true` and answers a change list plus a single-use token; the same call with the token
  applies it once, as one undo step, or is refused with `stale_preview` and nothing runs.
- **Four additions**, all optional for Revit: object ids may be text (`id`), the answer says how
  the preview was made (`preview_fidelity`: `executed` and rolled back, or `computed` without
  running), the apply answer carries a read-back check (`verify`), and the undo item's name
  (`undo_name`).
- **Harness side:** the Revit-only preview path becomes a host-neutral one, reached two ways: the
  TCP wire for Revit and AutoCAD (as today), and **MCP through the catalogue bridge** for SketchUp,
  Archicad and Tekla (how the Harness reaches them today). Six tasks (K.6).
- **Per program** (K.4): AutoCAD and SketchUp can run and roll back (`executed`); Archicad can too
  with Tapir 2.2.0's `ExecuteCommands` (`executed`), else `computed`; Tekla v1.0.0 commits every
  write, and the Open API gives no roll-back we can rely on, so Tekla previews are `computed`.

### K.2 What exists today

#### K.2.1 Harness (read in the code)

| Piece | Where | Today |
|---|---|---|
| Preview helpers | `apps/core/src/hosts/preview.ts` | `DRY_RUN = "dry_run"`, `PREVIEW_ARGS`, `STALE_PREVIEW`, `DRY_RUN_UNSUPPORTED`; `supportsPreview` (schema lists `preview_token`); `parsePreview` (needs `dry_run: true`, token `pv1:` + 64 hex, `can_apply`); `parseApply` (`applied_preview`); `previewRows`; `previewDocument` (Revit's `revit_document` pin). **`WireChange.elementId` is a number**: `num()` turns an AutoCAD handle or an Archicad GUID into `0`. |
| Wire client | `apps/core/src/hosts/client.ts` | `HostClient` for `HOST_ADDIN_IDS = ["revit", "autocad"]` (`packages/protocol/src/hostAddins.ts`) only. Reads `health.capabilities`; `callTool(..., { capability })` refuses with `no_capability` before sending. Always sends `lane: "person"`. |
| Tool server | `apps/core/src/hosts/tools.ts` | `HostToolServer.previewable()` is **Revit only** (`client.id === "revit"`), and so is the staged path in `call`. AutoCAD writes ask and run directly. |
| MCP servers | `apps/core/src/tools/mcp.ts` (`McpStdioServer`) | SketchUp, Archicad and Tekla join as catalogue bridge entries (`apps/core/src/tools/catalogEntries.ts`: `t3lab-sketchup`, `t3lab-archicad`, `t3lab-tekla`). Risk from MCP annotations; **no staging, no preview**: every write asks and runs. |
| Change sets | `packages/protocol/src/changesets.ts`, `apps/core/src/changesets/changesets.ts` | `ChangeSetTarget = "files" \| "revit" \| "autocad"`. `RevitPreview` (tool, args, port, token, can_apply, counts, warnings, errors) and `RevitChangeItem` (numeric `elementId`). Apply of a preview: `applyPreview` (Revit only); `stale_preview` marks the set stale, `repreview` makes a new one. `AutocadChangeItem` and Revit sets without a preview are legacy rows of the old in-repo add-ins: Apply is refused (`hostApplyRefused`). |
| Audit | `packages/protocol/src/audit.ts` (T01) | Staging gives a `tool_call` row with "staged in a change set"; `changeset.applied` / `changeset.discarded` give `changeset_applied` / `changeset_discarded` with target = document name and "<target> change set, N items". |
| Contract test | `apps/core/test/hostContract.test.ts`, `apps/core/test/fakeHostAddin.ts`, fixtures `revit-v1.0.0`, `revit-v1.2.0`, `autocad-v1.0.0` | The fake add-in follows the Revit preview contract (numeric ids). |

#### K.2.2 The host parts at v1.0.0 (read in their repositories)

| | AutoCAD (`t3lab_mcp-cad`) | SketchUp (`t3lab_mcp-sketchup`) | Archicad (`t3lab_mcp-archicad`) | Tekla (`t3lab_mcp-tekla`) |
|---|---|---|---|---|
| Host part | .NET add-in in AutoCAD | Ruby extension in SketchUp | **No process of ours**: the bridge calls Archicad's JSON API and Tapir over HTTP (19723+) | `T3LabTekla.exe`, out of process, Open API |
| Wire | TCP 48900–48908 | TCP 48920–48928 (`server.rb`) | none (bridge only) | TCP 48930–48938 (`Entry.cs`) |
| How the Harness reaches it | `HostClient` (native) and bridge | bridge only | bridge only | bridge only |
| Auth token on the wire | none found in `src/` | none in `health` | n/a (JSON API has none, C.1 B1) | none in `health` (`Rpc.cs`) |
| One write = | one top-level `Transaction` committed under `LockDocument` (`Rpc.cs`); README says one undo step | `start_operation("T3Lab: <title>", true)` / `commit_operation`, `abort_operation` on error (`server.rb`) | one Tapir or JSON API command per call (`move_elements`, `delete_elements`, `create_*`, `set_property_values` …) | handler then **one `Model.CommitChanges()`** (`Rpc.cs`) |
| `dry_run` today | report only, on `purge` and `replace_text` (no token) | none | none (Tapir commands accept `dryRun`, the bridge does not use it) | none |
| Fair-queue lanes | `person`/`lead`, `task`, `auto` (same `Conductor` as Revit) | same order (`conductor.rb`) | one lock file (`Slot`) | same `Conductor` |

Two findings to fix in the host repositories regardless of preview:

- **Tekla, partial write on error.** `CallTool` commits only after the handler returns. If a
  handler throws after some `Modify()` calls, nothing is committed, but **[ASSUMPTION — check in
  Tekla, C.2 A3]** those edits stay pending in the model and the next write's `CommitChanges()`
  commits them with it. TK01 must commit or discard explicitly on error.
- **No token on three wires.** AutoCAD, SketchUp and Tekla v1.0.0 answer anyone on 127.0.0.1. The
  Harness already speaks wire protocol 1 (`auth` field, `%APPDATA%\T3Lab<Host>\auth_token`) for
  Revit and AutoCAD. A token store that proves "the same caller previewed and applied" is weak
  without it. The contract asks for protocol 1 before `dry_run` is listed (K.3 rule 1).

### K.3 The contract (one for all five)

Taken from R01 (`src/T3LabRevit.Core/Preview.cs` and `PreviewTokens.cs` of the R01 work) and from
what the Harness parses (`preview.ts`). Additions are marked **new**.

1. **Capability.** `health` (with the token) lists `"dry_run"` in `capabilities`, and the host
   speaks wire protocol ≥ 1. A bridge-only host (Archicad) says the same in its `get_status`
   result (**new**: `capabilities: ["dry_run"]`).
2. **Which tools.** A write tool with review before apply lists both `dry_run` (boolean) and
   `preview_token` (string) in its `inputSchema`. A write tool without them has no preview, and
   `dry_run` / `preview_token` sent to it are refused with `dry_run_unsupported`
   (`nothing_ran: true`).
3. **Bridge guard (new).** A bridge forwards `dry_run` or `preview_token` only to a host part whose
   live `health` lists `dry_run`; otherwise it answers `dry_run_unsupported` itself. Reason: the
   v1.0.0 host parts do not refuse unknown arguments **[ASSUMPTION — read `Args.cs` /
   `tools.rb` of each; none rejects unknown keys in the code read]**, so an old host part would
   take `dry_run: true` as nothing and **write**.
4. **Dry run.** The call answers the tool's own result plus: `dry_run: true`, `tool`, `changes`
   (at most 5000 rows), `changes_total`, `warnings`, `errors`, `effects {created, modified,
   deleted}`, `can_apply`, `preview_token` (`pv1:` + 64 hex, random), and **new**
   `preview_fidelity: "executed" | "computed"`. A change row: `elementId` (Revit, number) or
   **new** `id` (text: AutoCAD handle, SketchUp persistent id, Archicad GUID, Tekla id), optional
   `uniqueId` (Tekla GUID, Revit UniqueId), `category`, `name`, `field`, `before`, `after`,
   optional `unit`. `field: "exists"` with `false → true` / `true → false` marks a created /
   deleted object, as for Revit.
5. **Fidelity (new).** `executed`: the host ran the tool and rolled it back, so its own checks
   and warnings happened. `computed`: the host read the current values and worked out the change
   without running it; warnings the program raises only on a real run are not known. The review
   panel says which.
6. **Token rules** (as R01): single use; expires after 15 minutes; bound to the tool, the SHA-256
   of the canonical arguments (keys lower-cased and sorted, nulls left out, numbers in one
   spelling; `dry_run`, `preview_token` and the document pin left out), the document key, and the
   **document state**. Kept in the host part's memory only, so a restart of the program or the
   host part ends every token.
7. **Document state.** Revit: a change counter fed by `DocumentChanged` (any commit, undo or redo,
   by anyone), plus a generation for close and reopen. Where a program has no such event, **new**:
   a **fingerprint**, the SHA-256 of the "before" values of every object the call touches plus the
   document key, read again at apply. A fingerprint catches changes to those objects only; the
   panel says "checked: the objects this change touches".
8. **Apply.** Same tool, same arguments, `preview_token`. The host part redeems the token, then
   runs the call **once, as one undo step**, and answers the tool's result plus
   `applied_preview: true`, its own `changes` / `warnings` / `errors`, **new** `undo_name` (the
   text the user sees in the program's undo list), and **new** `verify` (rule 10).
9. **Refusal.** Anything that does not match: `isError` with `error_code: "stale_preview"`,
   `reason` one of `unknown_token`, `expired`, `already_used`, `other_tool`, `arguments_changed`,
   `other_document`, `model_changed` (the words R01's `PreviewTokens.cs` sends), `nothing_ran: true`. The
   Harness keeps the set open and marks it stale (Preview again), as for Revit.
10. **Verify (new).** After apply, the host part reads every changed object again and compares it
    with the previewed `after`: `verify: { checked, matched, mismatched: [{id, field, expected,
    actual}] (≤ 200), outcome: "verified" | "partial" | "not_checked" }`. `partial` when some
    rows did not land (the outcome words follow tempalg1n's Tekla server, C.2 B1).
11. **Lanes.** The Harness sends `lane: "person"` for a chat and `"auto"` for a scheduled run
    (Appendix J); Apply from the review panel is always `person`.

What Revit (R01) would add to match: `preview_fidelity: "executed"` and `undo_name` (the
TransactionGroup name "T3Lab: …" it already sets), and `verify` if cheap. All optional: the
Harness treats a missing `preview_fidelity` as `executed` and a missing `verify` as
`not_checked`.

### K.4 Per program

#### K.4.1 AutoCAD (`thanhtranarch/t3lab_mcp-cad`)

- **Dry run** (`executed`): run the handler inside the same top-level transaction as today
  (`Rpc.cs`), collect the changes, then **abort** the transaction instead of committing.
  Collect added / modified / erased object ids with `Database.ObjectAppended`,
  `ObjectModified`, `ObjectErased` while the transaction is open, read the "after" values before
  the abort and the "before" values after it (the same trick as R01's `Preview.cs`).
  **[ASSUMPTION — check in the AutoCAD .NET reference (`Transaction.Abort`, `Database` events)
  and test in AutoCAD: the abort leaves no undo mark, and the events fire inside an open
  transaction.]**
- **Which tools.** Only tools that run in that one transaction (`def.Tx`) and do not send
  commands to the command line. `run_command` (execute) and tools that use AutoCAD commands get no
  preview. `purge` and `replace_text` keep their report-only `dry_run`, add `preview_token`, and
  give the contract fields.
- **One apply.** The same transaction committed under `LockDocument`, as today. The `undo_name`
  is the tool title. **[ASSUMPTION — the README says "one undo step"; check that one top-level
  transaction from the add-in's context is one `U` in AutoCAD, also with a regen.]**
- **Document key and state.** Key: the drawing's full path, or title + process for an unsaved
  drawing; background drawings (opened by `open_document` with background) by path. State: a
  counter fed by the three `Database` events and by undo / redo (`Document.CommandEnded` for
  `U` / `UNDO` / `REDO`), with the add-in's own dry runs not counted. **[ASSUMPTION — check that
  undo raises the `Database` events; else use the fingerprint of K.3 rule 7.]**
- **Verify.** Read the objects by handle again: layer, text, attribute values, geometry fields
  the tool changed.
- **Audit detail.** "autocad change set, N objects, tool replace_text, verified, undo 'T3Lab:
  Replace text'".

#### K.4.2 SketchUp (`thanhtranarch/t3lab_mcp-sketchup`)

- **Dry run** (`executed`): `start_operation("T3Lab: <title> (preview)", true)`, run the handler,
  read the entities the tool reports in its `Context` (created / changed / deleted, already
  tracked for Agent Cursors in `server.rb`) for the "after" values, then `abort_operation` and
  read them again for "before". `abort_operation` undoes the open operation (C.1 A4). **Rule:**
  a tool must not start its own operation (operations do not nest; a second `start_operation`
  closes the first, C.1 A4), or its dry run would commit.
- **One apply.** `start_operation("T3Lab: <title>", true)` / `commit_operation` as today: one
  undo item, which is the `undo_name`.
- **Document key and state.** Key: `model.path`, or title + process for an unsaved model. State:
  a counter fed by a `Sketchup::ModelObserver` (`onTransactionCommit`, `onTransactionUndo`,
  `onTransactionRedo`), not counting the extension's own preview abort. **[ASSUMPTION — check
  the callback names and when they fire at https://ruby.sketchup.com/Sketchup/ModelObserver.html.]**
- **Ids.** `persistent_id` as text (stable across sessions; the tools already use it).
- **Verify.** Read the entities by persistent id: transformation, tag, material, attributes,
  name, as the tool changed them.
- **Risks.** A large dry run blocks the UI thread like a real run (C.1 A4); keep the per-call
  deadline. An unsigned `.rbz` (C.1 A5) is unchanged by this work.

#### K.4.3 Archicad (`thanhtranarch/t3lab_mcp-archicad`)

- **Where.** In the bridge (`bridge/t3lab_archicad_bridge.py`), which is the host part. Tokens live
  in the bridge process. The Harness's native agent and the review panel's Apply go through the
  same `McpStdioServer` connection, so the same bridge process sees both. An external AI app runs
  its own bridge process and cannot redeem the Harness's token.
- **Dry run with Tapir ≥ 2.2.0** (`executed`): send the tool's commands through Tapir's
  `ExecuteCommands` with `dryRun`. Tapir's own definition (read 2026-12-07 in
  `docs/archicad-addon/command_definitions.js`, command version 2.2.0, tag `2.2.0` exists) says
  the batch "runs and answers as a real run does and is then rolled back", and without `dryRun`
  runs the commands "as one undo step" and rolls back everything when one fails. It covers element
  create / modify / move / delete, layer, property and classification commands only. **[ASSUMPTION
  — check that a Tapir 2.2.0 build exists for each Archicad version we support (release assets),
  and test the roll-back in Archicad 27 and 29 as the description claims.]**
- **Dry run without it** (`computed`): `SetPropertyValuesOfElements` has its own `dryRun`
  ("nothing is changed and no undo step is created"; answers `oldValue` / `newValue` per item, same
  source). Tools that use it get a `computed` preview; other tools get no preview.
- **One apply.** `ExecuteCommands` without `dryRun`: one undo step. A tool that would need more than
  one command outside `ExecuteCommands` has no preview (it would be several undo steps).
- **Document key and state.** Key: the project file path (or Teamwork project name) from the
  status call. State: the **fingerprint** of K.3 rule 7 (property values, positions or existence of
  the touched GUIDs), because the JSON API has no change counter **[ASSUMPTION — none found in
  C.1 B1 or the Tapir command list; Tapir's element change notifications might give one: check the
  "notification" commands in `command_definitions.js`]**. The JSON API has no auth (C.1 B1): any
  program can change the project between preview and apply; the fingerprint catches it only for
  the touched elements.
- **Teamwork.** Elements not reserved by this user cannot be changed: the dry run lists them in
  `errors` and sets `can_apply: false`. **[ASSUMPTION — check how Tapir reports "not reserved" in
  a dry run.]**
- **Verify.** Read the GUIDs again (`GetPropertyValuesOfElements`, details, bounding boxes for
  moves).
- **Ids.** GUID text.

#### K.4.4 Tekla Structures (`thanhtranarch/t3lab_mcp-tekla`)

- **Dry run** (`computed`): the tool reads the objects (`Tk.GetAll`) and works out the plan
  without calling `Modify`, `Insert`, `Delete`, `MoveObject` or `CopyObject`. Reason: the Open API
  pages read in C.2 give no way to roll back uncommitted edits, and the agent commits after every
  write. Each planned row: Tekla id, GUID as `uniqueId`, field, before, after. Created objects
  (`create_*`, `copy_objects`) are rows with `field: "exists"` and provisional ids. Numbering that
  would go out of date is a warning (`Operation.IsNumberingUpToDate`, C.2 A4).
- **Which tools first.** `set_user_properties`, `set_phase`, `modify_parts` (field changes, not
  geometry), `delete_objects`. Geometry (`move_objects`, `create_*`, `copy_objects`) later, after
  the computed plan is shown to match a real run on a copy model. `run_macro` (runs any Tekla macro)
  and `save_model` (writes the model files) never get a preview.
- **One apply.** All `Modify` / `Delete` calls, then **one `Model.CommitChanges()`**: one undo
  step (C.2 A3: "One commit is something that a user can later on undo"). **[ASSUMPTION — that
  several edits in one commit undo as one step is not verified (C.2 A3); test on a copy model.]**
  `undo_name`: the tool title (`CommitChanges(string)` may set a label, not verified, C.2 A3).
- **Document key and state.** Key: the model folder path (**[ASSUMPTION — the member that gives
  it; `ModelInfo.ModelPath` to check at developer.tekla.com]**). State: the fingerprint of K.3 rule
  7 (the touched objects' "before" values and existence). Tekla's model events might give a
  counter **[ASSUMPTION — check the `Tekla.Structures.Model.Events` class]**; the fingerprint is
  the safe default.
- **Multi-user models.** Objects locked by another user: listed in `errors` (how locks show in
  the API is not verified, C.2 C3).
- **Verify.** Read the objects again after the commit; `partial` when some did not change.
- **Ids.** `Identifier.ID` as text, GUID as `uniqueId` (ids can change across model sharing;
  the GUID is the stable one).

#### K.4.5 What the audit row records (all hosts)

| Step | Event | Row today (T01) | Row after K05 |
|---|---|---|---|
| Agent's staged call | `tool.call` with `staged` | `tool_call`, "staged in a change set" | same, plus `target` = document name for every host |
| Apply | `changeset.applied` | `changeset_applied`, "<target> change set, N items" | detail: "<host> change set, N objects, tool <name>, <fidelity>, <verify outcome>, undo '<undo_name>'"; `result: "error"` when `verify.outcome` is `partial` |
| Refused apply | (none today) | — | new `changeset_refused`, detail "stale_preview: <reason>" or "can_apply false" |
| Preview again | (none today) | — | no row (it changes nothing) |
| Discard | `changeset.discarded` | `changeset_discarded` | same |

The token itself is never written to the audit log or the CSV.

### K.5 Harness changes

1. **Protocol: host-neutral preview.** `ChangeSetTarget` gains `"sketchup" | "archicad" |
   "tekla"`. `RevitPreview` becomes `HostPreview` (same fields plus `fidelity`, `undoName`,
   `verify`, `via: "wire" | "mcp"`, and `server` for an MCP server id); `RevitPreview` stays as an
   alias so stored sets still load. A new `HostChangeItem` with `objectId: string` for the four
   programs; Revit rows stay `RevitChangeItem`. `changeSetKey` already builds
   `<target>:<document key>#<set id>`.
2. **Parsing.** `parsePreview` / `parseApply` / `previewRows` accept `id` (text) as well as
   `elementId`, and read `preview_fidelity`, `undo_name`, `verify`.
3. **Wire hosts.** `HostToolServer.previewable()` and the staged path in `call` work for any host
   whose running instance lists `dry_run` (AutoCAD next to Revit). `ChangeSets.applyPreview` and
   `repreview` call the set's host, not always `o.revit`.
4. **MCP hosts.** `McpStdioServer` marks a tool `staged` when its schema lists `preview_token`
   and the server is one of the T3Lab host bridges (`HOST_DRAWING_SERVERS` in
   `packages/protocol/src/cli.ts`). A staged call sends `dry_run: true` over MCP; the answer is
   parsed as above and staged; Apply sends `preview_token` over the same connection;
   `dry_run_unsupported` falls back to "ask, then run", as for Revit. The Harness never adds
   `dry_run` to a call for a server outside that list.
5. **Panel and audit.** The review panel shows the host name, "Undo it in <program>" with the
   `undo_name`, a "Computed, not run" note for `computed`, and the verify outcome. Audit rows as
   in K.4.5.
6. **Contract tests.** `fakeHostAddin.ts` gets text ids, `computed` previews and fingerprints;
   a fake MCP bridge for the MCP path; `hostContract.test.ts` checks each host's tools snapshot
   (a write tool that lists `preview_token` must list `dry_run` too) once a release with previews
   is pinned (T39 for SketchUp and Archicad; a Tekla pin task later).

### K.6 Proposed task cards (for the lead to add)

#### K.6.1 Harness (this repository, at most 6)

| Id | Title | Size | Tier | Depends on |
|---|---|---|---|---|
| K01 | Host-neutral preview types and parsing (pure) | M | sonnet | — |
| K02 | Review before apply for AutoCAD over the wire | M | sonnet | K01, AC01 released (tests use the fake add-in before that) |
| K03 | Review before apply over MCP for SketchUp, Archicad and Tekla | M | opus/fable | K01 |
| K04 | Review panel for every host | M | sonnet | K02 or K03 |
| K05 | Audit rows for host change sets | S | sonnet | K01 (T10 for the RPC) |
| K06 | Contract tests and pins per host | S | haiku | K02, K03, and each host's release |

##### K01 — Host-neutral preview types and parsing (pure)

- **Goal.** K.5 items 1 and 2, without behaviour changes for Revit.
- **Files.** `packages/protocol/src/changesets.ts`; `apps/core/src/hosts/preview.ts` and its test.
- **What to build.** `HostPreview`, `HostChangeItem`, new targets; `id` / `elementId` rows;
  `preview_fidelity`, `undo_name`, `verify` read with safe defaults.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run preview changesets` (old stored Revit sets
  still load; text ids kept; a missing fidelity reads as `executed`). STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `changesets.ts` (K02–K05).

##### K02 — Review before apply for AutoCAD over the wire

- **Goal.** K.5 item 3.
- **Files.** `apps/core/src/hosts/tools.ts`, `apps/core/src/changesets/changesets.ts`,
  `apps/core/test/fakeHostAddin.ts` and tests.
- **What to build.** `previewable()` per host by capability; staged AutoCAD calls; apply and
  repreview through the set's host client; the `autocad_document` pin in `previewDocument`.
- **Checks.** Fake AutoCAD add-in with `dry_run`: preview → apply → one call with the token;
  stale → Preview again; old add-in without the capability → asks and runs. STD.
- **Size / tier.** M / sonnet. **Depends on.** K01.
- **Files shared with.** `changesets.ts`.

##### K03 — Review before apply over MCP for SketchUp, Archicad and Tekla

- **Goal.** K.5 item 4.
- **Files.** `apps/core/src/tools/mcp.ts`, `apps/core/src/changesets/changesets.ts`, a new fake
  MCP host bridge under `apps/core/test/`.
- **What to build.** Staged tools on the T3Lab host bridges only; preview, apply and repreview
  over the server's MCP client; fallback on `dry_run_unsupported`; never `dry_run` to other servers.
- **Checks.** Fake bridge tests: `executed` and `computed` previews; apply with the token; stale;
  a server outside `HOST_DRAWING_SERVERS` with a `preview_token` property is not staged. STD.
- **Size / tier.** M / opus/fable. **Depends on.** K01.
- **Files shared with.** `changesets.ts`.

##### K04 — Review panel for every host

- **Goal.** K.5 item 5 (UI part), following `DESIGN.md`.
- **Files.** The change set panel in `apps/desktop/src/views/`; `en.ts` and `vi.ts`.
- **What to build.** Host name and object label per host (element, object, entity), "Computed,
  not run" note, verify outcome with the mismatched rows, "Undo it in <program>" with the name.
- **Checks.** Component tests per host and fidelity. STD.
- **Size / tier.** M / sonnet. **Depends on.** K02 or K03.
- **Files shared with.** I18N.

##### K05 — Audit rows for host change sets

- **Goal.** K.4.5.
- **Files.** `packages/protocol/src/audit.ts` and `audit.test.ts`; the `changeset.refused` event in
  `apps/core/src/changesets/changesets.ts`.
- **What to build.** The detail text, `changeset_refused`, `result: "error"` on `partial`; no token
  in any row.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run audit`. STD.
- **Size / tier.** S / sonnet. **Depends on.** K01.
- **Files shared with.** `audit.ts` (T10, J01).

##### K06 — Contract tests and pins per host

- **Goal.** K.5 item 6, once each host ships a release with previews.
- **Files.** `apps/core/test/hostContract.test.ts`, `apps/core/test/fixtures/addins/`,
  `packages/protocol/src/addins.lock.json` (AutoCAD).
- **What to build.** Snapshot rule "`preview_token` ⇒ `dry_run`" per host; the new snapshots.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run hostContract`. STD.
- **Size / tier.** S / haiku. **Depends on.** K02, K03, and each host's release.
- **Files shared with.** HOSTS.

#### K.6.2 Host repositories (other repositories; for their own task lists)

| Id | Repository | Title | Size | Tier | Depends on |
|---|---|---|---|---|---|
| AC01 | `t3lab_mcp-cad` | Wire protocol 1 (token), then `dry_run` / `preview_token` on transaction tools (K.4.1) | M | opus/fable | R01 contract text |
| SU01 | `t3lab_mcp-sketchup` | Wire protocol 1, then previews by abort_operation (K.4.2); bridge guard | M | opus/fable | R01 contract text |
| AR01 | `t3lab_mcp-archicad` | Previews through Tapir `ExecuteCommands` (≥ 2.2.0) and `SetPropertyValuesOfElements` `dryRun` (K.4.3) | M | opus/fable | Tapir 2.2.0 per Archicad version |
| TK01 | `t3lab_mcp-tekla` | Commit or discard on error (K.2.2 finding); wire protocol 1; computed previews for property tools (K.4.4); bridge guard | M | opus/fable | R01 contract text |

Each must be tested in its program by the owner (CI cannot run AutoCAD, SketchUp, Archicad or
Tekla; their AGENTS.md say "NEEDS VERIFICATION").

### K.7 Order

1. R01 lands and its `docs/review-before-apply.md` is the contract text; add the four optional
   fields of K.3 there.
2. K01 and K05 (pure, no host needed).
3. AC01 with K02 (AutoCAD is already reached over the wire); K03 against a fake bridge in parallel.
4. SU01, AR01, TK01 in their repositories; K04 when the first one ships.
5. K06 per host release.
