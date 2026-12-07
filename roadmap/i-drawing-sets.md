# Appendix I — Drawing-set skills: overall, unit, toilet, staircase … (T53)

Owner request (2026-12-07): "BỔ SUNG CÁC SKILL LÀM CÁC BỘ BẢNG VẼ NHƯ TOILET, STAIRCASE, UNIT,
OVERAL,...". Task status is in [tasks.md](tasks.md).

## I.1 What a drawing-set skill is

A built-in skill (like the eight of T03) that makes the views and sheets of one kind of drawing
set in Revit. It uses only tools of the pinned Revit MCP (v1.0.0, 67 tools; earlier 1.1.1 had 64 of them):

| Need | Tool |
|---|---|
| Levels, grids | `revit.list_datums` |
| Existing views, templates | `revit.list_views`, `revit.manage_view_templates` (action list / apply) |
| Title blocks | `revit.list_types` (category Title Blocks) |
| Rooms, stairs and their bounding boxes | `revit.query_elements` (detail full), `revit.export_room_data` |
| New plan, ceiling plan, 3D view, duplicate | `revit.create_view` (kind, level, mode, name, scale, template) |
| Crop box, section box, scale | `revit.manage_view` |
| Tags | `revit.tag_all_in_view` |
| Grid dimensions | `revit.create_annotation` (kind dimension) |
| Sheets, placing views | `revit.create_sheets`, `revit.place_views_on_sheet`, `revit.list_sheets` |
| Schedules | `revit.create_schedule`, `revit.get_schedule_data` |
| PDF of the new sheets (on request only) | `revit.export_documents` |

**Not possible with the add-in today:** sections, interior elevations and callouts (`create_view`
has no such kind). Task S02 adds them to the add-in; until then a skill lists the elevations and
sections a set needs, places the ones that already exist, and says which are missing. It does not
use `revit.send_code_to_revit` for this.

## I.2 Rules for every set skill

1. **Read first:** levels and grids, existing views and templates, title blocks, and the sheets
   whose number starts with the set's prefix.
2. **Plan table, then stop.** One table of the views to make (name, made from, scale, template,
   crop box in mm) and one of the sheets (number, name, title block, views on it). Ask "Make these N
   views and M sheets?" and make nothing before the user says yes. Each write then still asks for
   approval as the user's mode says.
3. **Never overwrite.** A view name or sheet number that exists is shown as "exists, skipped"; new
   sheets take the next free number of the series.
4. **Order:** views (`create_view` with name, scale and template in one call), then crop
   (`manage_view`: crop on, `crop_box` = bounding box of the elements + margin, in model mm), then
   tags (`tag_all_in_view`), then sheets (`create_sheets` in one call), then placing
   (`place_views_on_sheet`).
5. **Layout:** at most `per_sheet` views on a sheet. Read the title block's bounding box on the new
   sheet (`query_elements` category Title Blocks, view = the sheet, detail full) and place the views
   in a grid inside it; when it cannot be read, use the tool's default placement and say so.
6. **Check and report:** read the sheets again (`list_sheets` with the prefix) and answer with one
   table: sheet number, sheet name, views placed, problems (a view not placed, a view with nothing
   in it). Offer a PDF of the new sheets (`export_documents`); export only if the user asks.
7. **Elevations and sections:** list existing ones that belong to the set (`list_views` type
   Elevation or Section, name containing the room, unit or stair name); place them only if the user
   agrees; list the missing ones as "to make in Revit (S02 will make them)".
8. **Size:** at most 20 views per round; report progress between rounds so the user can stop.
9. **Arguments:** every name pattern, scale, series, margin, template and title block below is a
   skill argument with the default shown, so an office changes them without editing the skill.

## I.3 Default names (QS1 can change them)

`{LEVEL}`, `{UNIT}`, `{ROOM}`, `{MARK}` are filled per view. Sheet numbers are the series prefix and
the next free number (A-101, A-102 …). Names are in capitals.

| Set | Skill slug | View name | Scale | Sheets | Tags |
|---|---|---|---|---|---|
| Overall plans | `set-overall-plans` | `{LEVEL} - OVERALL PLAN` | 1:100 | A-101 … | Rooms, Doors, Windows |
| Reflected ceiling plans | `set-ceiling-plans` | `{LEVEL} - REFLECTED CEILING PLAN` | 1:100 | A-151 … | Rooms |
| Unit plans | `set-unit-plans` | `UNIT {UNIT} - PLAN` | 1:50 | A-301 … | Rooms, Doors, Windows |
| Toilet plans | `set-toilet-plans` | `{ROOM} - ENLARGED PLAN` | 1:25 | A-401 … | Rooms, Plumbing Fixtures, Doors |
| Staircase plans and 3D | `set-staircase-plans` | `STAIR {MARK} - {LEVEL} - PLAN`, `STAIR {MARK} - 3D` | 1:50 | A-501 … | Stairs, Railings |
| Enlarged plans by room name | `set-enlarged-plans` | `{ROOM} - ENLARGED PLAN` | 1:50 | A-601 … | Rooms, Doors, Windows |
| Door and window schedules | `set-door-window-schedules` | `DOOR SCHEDULE`, `WINDOW SCHEDULE` | — | A-901 | — |

## I.4 What each skill reads, groups and makes

- **Overall plans.** Argument `levels` (all, or names). One floor plan per level. Crop = the extents
  of the grids + 2000 mm. Option `grid_dimensions` (default true): one dimension line across the
  grids along X above the plan and one along Y left of it (`create_annotation` kind dimension, no
  element ids). If the crop is larger than the title block at the scale, say so and suggest 1:200
  (zones with dependent views are later work).
- **Ceiling plans.** As overall plans, with `create_view` kind ceiling_plan.
- **Unit plans.** Argument `unit_parameter` (default `Department`): rooms with the same value form a
  unit. A unit type is the value without a trailing number when `type_from_name` is true. One plan
  per unit type, made from its first unit on the lowest level; the other units of the type are
  listed as "same type". Crop = the bounding box of the unit's rooms + 1000 mm. The answer adds an
  area table per unit (room, area m²) from `export_room_data`.
- **Toilet plans.** Argument `name_pattern` (default
  `(?i)\b(WC|TOILET|BATH|SHOWER|RESTROOM|VS|VỆ SINH|PHÒNG TẮM)\b`). Rooms with the same name and an
  area within 2 % are one type; one enlarged plan per type. Crop = room bounding box + 600 mm. At
  most 4 views per sheet. Interior elevations: rule I.2.7 (four per type).
- **Staircase plans and 3D.** Stairs from `query_elements` (category Stairs, detail full, fields
  Mark, Base Level, Top Level), grouped by Mark. Per stair: one plan per level from base to top
  (levels from `list_datums`), crop = stair bounding box + 1000 mm; one 3D view with a section box =
  bounding box + 500 mm, visual style hidden. One sheet per stair, more when it has more than
  `per_sheet` (default 6) views. Sections: rule I.2.7.
- **Enlarged plans by room name.** As toilet plans with any `name_pattern` (kitchen, lift lobby,
  bin centre …), scale 1:50, margin 1000 mm.
- **Door and window schedules.** Lists the schedules first (`get_schedule_data` without a name).
  Makes the missing ones with `create_schedule`: doors — Mark, Family and Type, Width, Height, Fire
  Rating, Level, Comments; windows — Mark, Family and Type, Width, Height, Sill Height, Level,
  Comments. When a field is unknown, the tool lists the ones that exist; use those and say so. Both
  go on one sheet.

## I.5 Tasks

##### S01 — Seven drawing-set skills and a tool-name guard test

- **Goal.** The seven skills of I.3 and I.4, following I.2, as built-in skills.
- **Files.** `apps/core/src/skills/builtin.ts` (after the eleven of T03), `apps/core/test/skills.test.ts`
  (the slug list), a new `apps/core/test/skillTools.test.ts`, `CHANGELOG.md` (`[Unreleased]`).
- **What to build.** Seven skill texts in the format of the existing ones (front matter with
  arguments and defaults, numbered steps). The new test checks, for every built-in skill: every
  `revit.<tool>` named exists in the pinned add-in's tool snapshot
  (the fixture that `packages/protocol/src/addins.lock.json` names in `snapshotFixture`, today `revit-v1.0.0.tools_snapshot.json`), and every `{{argument}}` used
  is declared in the front matter.
- **Branch.** `claude/bim-drawing-set-skills` from `claude/bim-t03-discipline-skills`; the PR is
  stacked on #49.
- **Checks.** `pnpm --filter @t3lab/protocol build`, `pnpm typecheck`, the Core skill tests.
- **Size / tier.** M / sonnet. **Depends on.** T03. **Files shared with.** T03 (same file).

##### S02 — Revit add-in: sections, interior elevations and callouts

- **Goal.** `create_view` kinds `section` (a line or an element's bounding box, depth, far clip),
  `elevation` (the four interior elevations of a room) and `callout` (parent view + box).
- **Where.** The add-in repository `thanhtranarch/t3lab_mcp-revit`; then the Harness pins the
  release (as T12). **Depends on.** QS2. **Tier.** sonnet + owner (release and test in Revit).

##### S03 — Skills make interior elevations and stair sections

- **Goal.** Toilet, unit and staircase skills get `elevations` / `sections` arguments that use the
  S02 kinds; the snapshot fixture is updated to the new add-in. **Depends on.** S01, S02 pinned.

##### S04 — Eval scenarios for drawing sets

- **Goal.** Three scenarios (overall, toilet, staircase) on the fake Revit add-in: the plan table
  comes first, nothing is made before "yes", names and numbers follow I.3. **Depends on.** S01,
  T35. **Tier.** sonnet.

##### S05 — Docs sync

- **Goal.** `README.md` (built-in skills list), `CHANGELOG.md`, the S rows in
  [tasks.md](tasks.md). **Depends on.** S01. **Tier.** haiku.

## I.6 Questions

QS1 (naming) and QS2 (add-in tools) are in [decisions.md](decisions.md).
