# Drawing-set skills

T3Lab Harness has seven built-in skills that make the views and sheets of a drawing set in Revit: overall plans, reflected ceiling plans, unit plans, toilet plans, staircase plans and 3D, enlarged plans by room name, and the door and window schedules. Each one reads the model, shows you a plan of what it will make, and makes nothing until you say yes.

They work through the T3Lab Revit add-in, so Revit must be open with the model and the add-in connected (see **Connections → Apps & MCP**).

## Start a set

1. In the chat composer, type `/` (or `$`) and the skill name, for example `/set-toilet-plans`, or pick it from the list. You can also just ask ("make the toilet enlarged plans") and the Assistant loads the matching skill.
2. A skill with arguments opens a small form. Every argument has a default, so you can send it as it is or change only what your office does differently.
3. The Assistant reads the levels and grids, the existing views and view templates, the title blocks and the sheets of the set's series. Nothing is changed yet.
4. It answers with a **plan**: one table of the views to make (name, made from, scale, template, crop box in mm) and one table of the sheets (number, name, title block, views on it). It ends with a question such as **Make these 6 views and 2 sheets?**
5. Say yes to go on, or ask for changes first. After your yes, each change in Revit still asks for approval as your permission mode says.

## What every set skill does

- **Never overwrites.** A view name or sheet number that already exists is shown in the plan as **exists, skipped**. New sheets take the next free number of the series (A-101, A-102 …).
- **Works in order.** Views first (name, scale and template in one step), then the crop box, then tags, then the sheets, then placing the views on the sheets.
- **Places views inside the title block.** It reads the title block on each new sheet and places the views in a grid inside it, at most `per_sheet` views on a sheet. When the title block cannot be read, it uses the add-in's default placement and says so.
- **Works in rounds of at most 20 views** and says after each round how many are done and how many remain, so you can stop it.
- **Checks and reports.** At the end it reads the new sheets again and answers with one table: sheet number, sheet name, views placed, and problems (a view not placed, a view with nothing in it).
- **Offers a PDF** of the new sheets, and exports one only if you ask.
- **Changes nothing else.** It never renames, moves or deletes an existing view, sheet or schedule, and never runs its own code in Revit.
- **Names are in capitals.** In a name pattern, `{LEVEL}`, `{UNIT}`, `{ROOM}` and `{MARK}` are filled in for each view.

## The seven skills

| Skill | Makes | View name (default) | Scale | First sheet | Tags |
|---|---|---|---|---|---|
| `set-overall-plans` | One floor plan per level | `{LEVEL} - OVERALL PLAN` | 1:100 | A-101 | Rooms, Doors, Windows |
| `set-ceiling-plans` | One reflected ceiling plan per level | `{LEVEL} - REFLECTED CEILING PLAN` | 1:100 | A-151 | Rooms |
| `set-unit-plans` | One plan per unit type (sections and elevations on request) | `UNIT {UNIT} - PLAN` | 1:50 | A-301 | Rooms, Doors, Windows |
| `set-toilet-plans` | One enlarged plan and four interior elevations per toilet or bathroom type | `{ROOM} - ENLARGED PLAN` | 1:25 | A-401 | Rooms, Plumbing Fixtures, Doors |
| `set-staircase-plans` | Per stair: a plan per level, one 3D view and a section | `STAIR {MARK} - {LEVEL} - PLAN`, `STAIR {MARK} - 3D` | 1:50 | A-501 | Stairs, Railings |
| `set-enlarged-plans` | One enlarged plan per room type picked by name | `{ROOM} - ENLARGED PLAN` | 1:50 | A-601 | Rooms, Doors, Windows |
| `set-door-window-schedules` | The door and window schedules, on one sheet | `DOOR SCHEDULE`, `WINDOW SCHEDULE` | — | A-901 | — |

### Overall plans and reflected ceiling plans

- `levels`: `all` (default) or level names separated by commas. One view per level.
- Crop box: the extents of the grids plus `margin_mm` (default 2000 mm) on every side.
- `grid_dimensions` (default `true`): one dimension line across the grids along X above the plan and one along Y to the left of it. The answer says when a view has fewer than two grids in a direction.
- If the crop box is too large for the title block at the scale, the plan says so and suggests 1:200. The skill does not change the scale by itself.
- One view per sheet by default (`per_sheet` 1). Sheet names default to the view names.

### Unit plans

- Rooms with the same value of `unit_parameter` (default `Department`) form one unit. Rooms with an empty value belong to no unit and are listed as such.
- With `type_from_name` `true` (default), a trailing number is dropped to get the unit type: A2 and A3 are type A.
- One plan per unit type, made from the first unit of the type on the lowest level. The other units of the type are listed as **same type** with their level and get no view.
- Crop box: the rooms of the unit plus `margin_mm` (default 1000 mm). Two views per sheet by default.
- The plan adds a third table: the area of each room of each unit, in m².

### Toilet plans

- Picks rooms whose name matches `name_pattern`. The default finds WC, TOILET, BATH, SHOWER, RESTROOM, VS, VỆ SINH and PHÒNG TẮM, in any case.
- Rooms with the same name and an area within 2 % of each other are one type, and each type gets one enlarged plan. The other rooms of the type are listed as **same type**.
- Crop box: the room plus `margin_mm` (default 600 mm). Four views per sheet; sheets are named `TOILET PLANS` by default.

### Enlarged plans by room name

- Works like toilet plans for any rooms you pick by name. The default `name_pattern` finds KITCHEN, LIFT LOBBY and BIN CENTRE; change it for the rooms you need.
- Scale 1:50, crop box the room plus 1000 mm, four views per sheet, sheets named `ENLARGED PLANS` by default.

### Staircase plans and 3D

- Reads the stairs with their Mark, Base Level and Top Level and groups them by Mark. A stair with an empty Mark is listed and left out until you give it a Mark.
- Per stair: one floor plan for each level from its base to its top, cropped to the stair plus `plan_margin_mm` (default 1000 mm), and one 3D view with a section box of the stair plus `section_box_margin_mm` (default 500 mm), visual style hidden.
- One sheet per stair (`STAIR {MARK} - PLANS AND 3D`); a stair with more than `per_sheet` (default 6) views gets more sheets.

### Door and window schedules

- Lists the schedules that exist first. A schedule whose name already exists is **exists, skipped** but still goes on the sheet.
- Makes the missing ones: doors with Mark, Family and Type, Width, Height, Fire Rating, Level, Comments; windows with Mark, Family and Type, Width, Height, Sill Height, Level, Comments. You can change both field lists.
- When a field does not exist in the model, the add-in lists the fields that do; the skill uses those that fit and says which field was replaced or left out.
- Both schedules go on one sheet, A-901 `DOOR AND WINDOW SCHEDULES` (or the next free number): doors on the left, windows on the right, or below when they do not fit. The final table also shows the number of rows in each schedule.

## Arguments you can change

Every name pattern, scale, margin, template, tag list, sheet series, sheet name, title block and views-per-sheet number is an argument with the default shown above. Common ones:

| Argument | Meaning | Default |
|---|---|---|
| `template` | View template to apply (it must exist in the model) | `none` |
| `title_block` | Title block type for new sheets | `default` |
| `series` | First sheet number of the series | per skill, see the table |
| `sheet_name_pattern` | Name of the new sheets | per skill |
| `tag_categories` | Categories to tag, separated by commas | per skill, see the table |
| `per_sheet` | Largest number of views on one sheet | 1, 2, 4 or 6 per skill |

To keep your office's values, copy the skill in the **Skills** view (built-in skills are copied to edit) and change the defaults in the copy.

## Interior elevations, sections and callouts

Three skills also make interior elevations or sections, when the installed Revit add-in can (its `create_view` tool offers the kinds `elevation` and `section`):

- `set-toilet-plans`: four interior elevations per type (`elevations`, default `true`).
- `set-staircase-plans`: one section along the longer side of each stair (`sections`, default `longer`).
- `set-unit-plans`: sections and interior elevations only if you ask (`sections` and `elevations`, default `none`).

With an older add-in these views are listed as **to make in Revit: update the Revit add-in**. `set-enlarged-plans` makes no elevations or sections, and no skill makes callouts. The skills place elevations and sections that already exist on the sheets only if you agree. They do not make missing ones another way.
