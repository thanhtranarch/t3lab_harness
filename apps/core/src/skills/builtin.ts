/**
 * Built-in example skills (BIM). Users copy one to their own or the project's skills to change it.
 * Each is the text of a skill file (front matter + instructions), parsed like any other.
 */
export const BUILTIN_SKILLS: { slug: string; text: string }[] = [
  {
    slug: "check-sheet-naming",
    text: `---
name: "Check sheet naming"
description: "Checks every sheet number and name against the office standard and lists what breaks it."
arguments:
  - name: pattern
    description: "Regular expression a sheet number must match"
    default: "^[A-Z]{1,2}-\\\\d{3}$"
  - name: source
    description: "Where the sheets are: revit, autocad or pdf"
    default: "revit"
---
Check the sheet naming of this project against the office standard.

1. Get the full sheet list from {{source}}: for Revit use revit.list_sheets (all pages, offset / limit), for AutoCAD use autocad.list_layouts and the title block attributes (autocad.query_entities on the title block inserts, or autocad.get_texts), for a PDF set use drawings.sheets.
2. A sheet number must match the regular expression \`{{pattern}}\`. A sheet name must be in capitals, have no double spaces, no trailing punctuation and no abbreviation that is not in the project's glossary.
3. Also report duplicate numbers, gaps in a numbered series and names that differ only in case.
4. Answer with one table: number, name, problem, suggested fix. Sort by number. Put a one-line summary first (how many sheets, how many problems).
5. Do not change anything. If the user then asks for fixes, preview them first (revit.rename_elements with dry_run true) and make them only after the user agrees; each change asks for approval.`,
  },
  {
    slug: "summarise-spec-section",
    text: `---
name: "Summarise spec section"
description: "Summarises one section of the specification from the knowledge bases, with citations."
arguments:
  - name: section
    description: "Section number or title, e.g. 08 71 00 Door Hardware"
    required: true
  - name: audience
    description: "Who reads the summary"
    default: "the site team"
---
Summarise specification section {{section}} for {{audience}}.

- Search the project's knowledge bases with knowledge.search for the section number and its title; read enough passages to cover the whole section.
- Give: scope (2–3 lines), products and standards named (a list), submittals and tests required, and anything that affects drawings or the model (sizes, ratings, finishes).
- Cite every point with the citation of the passage it comes from, e.g. [Spec.pdf, p. 14]. Say clearly when the section was not found or only partly found; do not fill gaps from general knowledge.
- Keep it under 300 words.`,
  },
  {
    slug: "qa-schedule",
    text: `---
name: "QA a schedule"
description: "Checks a Revit schedule for empty, duplicate and inconsistent values."
arguments:
  - name: schedule
    description: "Exact schedule name in Revit"
    required: true
  - name: key
    description: "Column that must be unique, e.g. Mark"
    default: "Mark"
---
Quality-check the Revit schedule "{{schedule}}".

1. Read it with revit.get_schedule_data (schedule: "{{schedule}}"; raise max_rows until every row is read).
2. Report: rows where {{key}} is empty or duplicated; empty cells in columns that are filled in most rows; values that look like typos of another value in the same column (case, spaces, 0 and O); numbers outside the usual range of their column.
3. Answer with a short summary and one table: row, column, value, problem. Group by problem.
4. Do not change the model. If the user wants fixes, list them first and make them with revit.set_parameter only after the user agrees; each change asks for approval and is one Undo step in Revit.`,
  },
  {
    slug: "arc-door-fire-rating",
    text: `---
name: "ARC: door fire rating"
description: "Checks that doors and their host walls have a Fire Rating and that each door fits its wall."
arguments:
  - name: level
    description: "Level name, or all"
    default: "all"
---
1. Read the doors with revit.query_elements (categories ["Doors"], level {{level}} unless it is all, fields ["Mark", "Fire Rating", "Width", "Height"], detail summary). Page with offset / limit until every door is read. Read the walls the same way (categories ["Walls"], fields ["Fire Rating", "Unconnected Height"]).
2. For each door, find its host wall with revit.get_element_info (up to 50 doors per call) and compare the Fire Rating of the door with the Fire Rating of the wall.
3. Report: doors with an empty Fire Rating; walls that carry a door and have an empty Fire Rating; doors rated lower than their host wall; doors whose Height is more than the host wall height or whose Width is more than the wall length.
4. Answer with a one-line summary (how many doors, how many problems) and one table: door Mark, element id, level, host wall id, problem. Group by problem.
5. Do not change anything. If the user wants fixes, list them first, preview them with revit.set_parameter (dry_run true) and make them only after the user agrees; each change asks for approval.`,
  },
  {
    slug: "arc-room-data",
    text: `---
name: "ARC: room data check"
description: "Checks rooms for a number, a name and an area, and finds rooms that are not placed or not enclosed."
arguments:
  - name: level
    description: "Level name, or all"
    default: "all"
---
1. Read the rooms with revit.export_room_data (kind rooms; level {{level}} unless it is all; raise limit until every room is read). Look at Number, Name, Level and Area.
2. Report: rooms with an empty Number or Name; duplicate Numbers; rooms with Area 0 or empty (not placed, or not enclosed).
3. Read revit.get_warnings with contains "Room" and add the rooms named there as "not enclosed", "not placed" or "redundant".
4. Answer with a one-line summary and one table: Number, Name, Level, Area, problem. Sort by Level, then Number.
5. Do not change anything. If the user wants fixes, list them first; preview renames with revit.rename_elements (dry_run true) and make them only after the user agrees; each change asks for approval.`,
  },
  {
    slug: "cns-structural-marks",
    text: `---
name: "CnS: structural marks and material"
description: "Checks that structural columns, beams and foundations have a unique Mark and a Structural Material."
arguments:
  - name: level
    description: "Level name, or all"
    default: "all"
---
1. Read the elements with revit.query_elements for each category: Structural Columns, Structural Framing, Structural Foundations (level {{level}} unless it is all; fields ["Mark", "Structural Material"]; detail summary). Page with offset / limit until all are read.
2. Report: elements with an empty Mark; Marks used by more than one element (list every element of the group); elements with an empty Structural Material.
3. Count the problems per category and per level.
4. Answer with a one-line summary and one table: category, Mark, element id, level, problem. Group by problem.
5. Do not change anything. If the user wants fixes, list them first, preview them with revit.set_parameter (dry_run true) and make them only after the user agrees; each change asks for approval.`,
  },
  {
    slug: "cns-level-grid-check",
    text: `---
name: "CnS: level and grid check"
description: "Checks that structural elements sit on the right level and lists offsets over a limit."
arguments:
  - name: limit_mm
    description: "Largest offset from the level that is allowed, in mm"
    default: "50"
  - name: level
    description: "Level name, or all"
    default: "all"
---
1. Read the levels and grids with revit.list_datums. Read the structural elements with revit.query_elements (categories Structural Columns, Structural Framing, Structural Foundations; level {{level}} unless it is all; detail full; fields ["Base Offset", "Top Offset", "Start Level Offset", "Reference Level"]).
2. For each element compare its elevation (from the bounding box or its offset) with the elevation of its level. List elements where the distance is more than {{limit_mm}} mm.
3. Also list elements that belong to one level but sit closer to another level. Use the grid positions from step 1 to name the grid cell of each problem element.
4. Answer with a one-line summary and one table: category, element id, Mark, level, offset in mm, problem. Sort by offset, largest first.
5. Do not change anything. If the user wants fixes, list them first; preview them with revit.rehost_to_level (dry_run true) or revit.set_parameter (dry_run true) and make them only after the user agrees; each change asks for approval.`,
  },
  {
    slug: "mep-system-data",
    text: `---
name: "MEP: system and size data"
description: "Checks that ducts, pipes and mechanical equipment have a system name, a system classification and a size."
arguments:
  - name: level
    description: "Level name, or all"
    default: "all"
---
1. Read the elements with revit.query_elements for each category: Ducts, Pipes, Mechanical Equipment (level {{level}} unless it is all; fields ["System Name", "System Classification", "Size"]; detail summary). Page with offset / limit until all are read.
2. Report: elements with an empty System Name; elements with an empty System Classification; ducts and pipes with an empty Size; elements whose System Classification does not fit the System Name (for example a Supply Air duct in a return air system).
3. Count the problems per category and per System Name.
4. Answer with a one-line summary and one table: category, element id, System Name, System Classification, Size, problem. Group by problem.
5. Do not change anything. If the user wants fixes, list them first, preview them with revit.set_parameter (dry_run true) and make them only after the user agrees; each change asks for approval.`,
  },
  {
    slug: "mep-clash-triage",
    text: `---
name: "MEP: clash triage"
description: "Groups an imported clash set by grid and discipline pair and names the 10 worst places."
arguments:
  - name: set_id
    description: "Clash set id, or newest"
    default: "newest"
---
1. Read the clashes with clash.list (set_id {{set_id}} unless it is newest, then leave set_id out; status New first, then Active; limit 500). Use the list of tests to see the discipline pairs, for example Architecture vs MEP.
2. Group the clashes by grid and by discipline pair (the test name). Count the clashes in each group and note the largest penetration (the most negative distance).
3. Name the 10 worst groups: first by the number of clashes, then by the largest penetration. For each, give grid, level, discipline pair, count, worst distance and two example elements with their Revit ElementId.
4. Answer with a one-line summary (how many clashes, how many groups) and one table of the 10 groups. Say clearly if the set has more clashes than were read.
5. Do not change anything. Do not move or delete elements. If the user wants to act, list the groups they can send to the responsible discipline.`,
  },
  {
    slug: "prefab-assembly-marks",
    text: `---
name: "Prefab: assembly marks and data"
description: "Checks that assemblies and prefab parts have a unique Mark, a weight and dimensions."
arguments:
  - name: category
    description: "Category of the prefab parts"
    default: "Structural Framing"
  - name: weight_parameter
    description: "Parameter that holds the weight"
    default: "Weight"
---
1. Read the assemblies with revit.query_elements (categories ["Assemblies"], fields ["Assembly Name", "Mark", "{{weight_parameter}}"]). Then read the parts in the category {{category}} with fields ["Assembly Name", "Mark", "{{weight_parameter}}", "Length", "Width", "Height"]. Page with offset / limit until all are read.
2. Report: elements with an empty Mark; Marks used by more than one assembly or part; elements with an empty or zero {{weight_parameter}}; elements with an empty or zero Length, Width or Height.
3. List parts of {{category}} that belong to no assembly (empty Assembly Name).
4. Answer with a one-line summary and one table: Assembly Name, Mark, element id, problem. Group by problem.
5. Do not change anything. If the user wants fixes, list them first, preview them with revit.set_parameter (dry_run true) and make them only after the user agrees; each change asks for approval.`,
  },
  {
    slug: "prefab-shop-drawing-set",
    text: `---
name: "Prefab: shop drawing set"
description: "Checks that each prefab mark has one sheet, that the sheets follow the naming rule, and lists missing sheets."
arguments:
  - name: prefix
    description: "Sheet number prefix of the prefab set"
    default: "PF-"
  - name: pattern
    description: "Regular expression a prefab sheet number must match"
    default: "^PF-[A-Z0-9]+-\\\\d{2}$"
---
1. Read the marks to be drawn with revit.query_elements (categories ["Assemblies"], fields ["Assembly Name", "Mark"]). Read the sheets with revit.list_sheets (number_contains "{{prefix}}"; all pages, offset / limit).
2. A sheet number must match the regular expression \`{{pattern}}\`. A sheet name must contain the Mark it shows.
3. Match sheets to marks. Report: marks with no sheet; marks with more than one sheet; sheets whose number or name breaks the rule; sheets that show no mark in the set; sheets with no views placed.
4. Answer with a one-line summary and one table: Mark, sheet number, sheet name, problem. Sort by Mark.
5. Do not change anything. If the user wants fixes, list them first; preview renames with revit.rename_elements (dry_run true) and make them only after the user agrees; each change asks for approval. Missing sheets are made only on the user's request with revit.create_sheets, which asks for approval.`,
  },
  {
    slug: "set-overall-plans",
    text: `---
name: "Set: overall plans"
description: "Makes one overall floor plan per level, tagged and dimensioned on the grids, and puts them on new sheets."
arguments:
  - name: view_name_pattern
    description: "View name; {LEVEL} is filled per level"
    default: "{LEVEL} - OVERALL PLAN"
  - name: levels
    description: "Levels to draw: all, or level names separated by commas"
    default: "all"
  - name: scale
    description: "View scale denominator, e.g. 100 for 1:100"
    default: "100"
  - name: margin_mm
    description: "Margin around the grid extents, in mm"
    default: "2000"
  - name: template
    description: "View template name to apply, or none"
    default: "none"
  - name: tag_categories
    description: "Categories to tag, separated by commas"
    default: "Rooms, Doors, Windows"
  - name: grid_dimensions
    description: "Dimension the grids along X and Y (true or false)"
    default: "true"
  - name: series
    description: "First sheet number of the series"
    default: "A-101"
  - name: sheet_name_pattern
    description: "Sheet name; {LEVEL} is filled per level"
    default: "{LEVEL} - OVERALL PLAN"
  - name: title_block
    description: "Title block type name, or default"
    default: "default"
  - name: per_sheet
    description: "Largest number of views on one sheet"
    default: "1"
---
Make the overall floor plans of {{levels}} levels as views and sheets. {LEVEL} in a name pattern is filled by you for each view; it is not an argument.

1. Read first, and change nothing yet: the levels and grids with revit.list_datums; the existing views and view templates with revit.list_views (all pages, offset / limit) and revit.manage_view_templates (action list); the title blocks with revit.list_types (category Title Blocks); the sheets whose number starts with the series prefix of {{series}} with revit.list_sheets (number_contains).
2. Take the levels from the list: {{levels}} (all means every level that can have this plan). One view per level, named by the pattern {{view_name_pattern}}, at scale 1:{{scale}}, template {{template}} (none means no template; a template must exist in step 1). Crop box of each view = the extents of the grids + {{margin_mm}} mm on every side (x and y from the grids, z the level elevation).
3. Check the size: if the crop box divided by {{scale}} is larger than the drawing area of the title block, say so in the plan and suggest 1:200 (zones with dependent views are later work). Do not change the scale yourself.
4. Show the plan and stop. Table 1, the views: name, made from, scale, template, crop box in mm (min and max, model coordinates). Table 2, the sheets: number, name, title block, views on it. Say whether the grid dimensions will be made. A view name or sheet number that already exists is listed as "exists, skipped"; new sheets take the next free number of the series {{series}} (for example A-101, A-102). Names are in capitals. Then ask "Make these N views and M sheets?" (with the real numbers) and make nothing before the user says yes. Each write then still asks for approval as the user's mode says.
5. Make the views in this order, never overwriting. Views: revit.create_view with kind, level, name, scale and template in one call. Kind floor_plan.
6. Crop: revit.manage_view with crop true and crop_box set to the box of the plan table (model mm).
7. Tags: revit.tag_all_in_view for the categories {{tag_categories}} in each new view.
8. Sheets: revit.create_sheets once for all new sheets (number, name; title_block {{title_block}}). Then read the bounding box of the title block on each new sheet with revit.query_elements (categories Title Blocks, view = the sheet, detail full) and place the views in a grid inside it with revit.place_views_on_sheet (a point per view; at most {{per_sheet}} views on a sheet). When the title block cannot be read, use the tool's default placement and say so.
9. Work in rounds of at most 20 views. After each round say how many views are done and how many remain, so the user can stop.
10. Grid dimensions (when {{grid_dimensions}} is true): revit.create_annotation with kind dimension, view the new view and no element_ids, one dimension line across the grids along X, above the plan, and one along Y, to the left of it (items with start and end points outside the crop edge, so that the grids crossed are dimensioned). Say if a view has fewer than two grids in a direction.
11. Check: read the new sheets again with revit.list_sheets (number_contains the series prefix) and answer with one table: sheet number, sheet name, views placed, problems (a view not placed, a view with nothing in it).
12. Offer a PDF of the new sheets. Export (revit.export_documents, format pdf, sheets the new numbers) only if the user asks.
13. Never use revit.send_code_to_revit. Never rename, move or delete an existing view or sheet.`,
  },
  {
    slug: "set-ceiling-plans",
    text: `---
name: "Set: reflected ceiling plans"
description: "Makes one reflected ceiling plan per level, tagged with room names, and puts them on new sheets."
arguments:
  - name: view_name_pattern
    description: "View name; {LEVEL} is filled per level"
    default: "{LEVEL} - REFLECTED CEILING PLAN"
  - name: levels
    description: "Levels to draw: all, or level names separated by commas"
    default: "all"
  - name: scale
    description: "View scale denominator, e.g. 100 for 1:100"
    default: "100"
  - name: margin_mm
    description: "Margin around the grid extents, in mm"
    default: "2000"
  - name: template
    description: "View template name to apply, or none"
    default: "none"
  - name: tag_categories
    description: "Categories to tag, separated by commas"
    default: "Rooms"
  - name: grid_dimensions
    description: "Dimension the grids along X and Y (true or false)"
    default: "true"
  - name: series
    description: "First sheet number of the series"
    default: "A-151"
  - name: sheet_name_pattern
    description: "Sheet name; {LEVEL} is filled per level"
    default: "{LEVEL} - REFLECTED CEILING PLAN"
  - name: title_block
    description: "Title block type name, or default"
    default: "default"
  - name: per_sheet
    description: "Largest number of views on one sheet"
    default: "1"
---
Make the reflected ceiling plans of {{levels}} levels as views and sheets. {LEVEL} in a name pattern is filled by you for each view; it is not an argument.

1. Read first, and change nothing yet: the levels and grids with revit.list_datums; the existing views and view templates with revit.list_views (all pages, offset / limit) and revit.manage_view_templates (action list); the title blocks with revit.list_types (category Title Blocks); the sheets whose number starts with the series prefix of {{series}} with revit.list_sheets (number_contains).
2. Take the levels from the list: {{levels}} (all means every level that can have this plan). One view per level, named by the pattern {{view_name_pattern}}, at scale 1:{{scale}}, template {{template}} (none means no template; a template must exist in step 1). Crop box of each view = the extents of the grids + {{margin_mm}} mm on every side (x and y from the grids, z the level elevation).
3. Check the size: if the crop box divided by {{scale}} is larger than the drawing area of the title block, say so in the plan and suggest 1:200 (zones with dependent views are later work). Do not change the scale yourself.
4. Show the plan and stop. Table 1, the views: name, made from, scale, template, crop box in mm (min and max, model coordinates). Table 2, the sheets: number, name, title block, views on it. Say whether the grid dimensions will be made. A view name or sheet number that already exists is listed as "exists, skipped"; new sheets take the next free number of the series {{series}} (for example A-101, A-102). Names are in capitals. Then ask "Make these N views and M sheets?" (with the real numbers) and make nothing before the user says yes. Each write then still asks for approval as the user's mode says.
5. Make the views in this order, never overwriting. Views: revit.create_view with kind, level, name, scale and template in one call. Kind ceiling_plan.
6. Crop: revit.manage_view with crop true and crop_box set to the box of the plan table (model mm).
7. Tags: revit.tag_all_in_view for the categories {{tag_categories}} in each new view.
8. Sheets: revit.create_sheets once for all new sheets (number, name; title_block {{title_block}}). Then read the bounding box of the title block on each new sheet with revit.query_elements (categories Title Blocks, view = the sheet, detail full) and place the views in a grid inside it with revit.place_views_on_sheet (a point per view; at most {{per_sheet}} views on a sheet). When the title block cannot be read, use the tool's default placement and say so.
9. Work in rounds of at most 20 views. After each round say how many views are done and how many remain, so the user can stop.
10. Grid dimensions (when {{grid_dimensions}} is true): revit.create_annotation with kind dimension, view the new view and no element_ids, one dimension line across the grids along X, above the plan, and one along Y, to the left of it (items with start and end points outside the crop edge, so that the grids crossed are dimensioned). Say if a view has fewer than two grids in a direction.
11. Check: read the new sheets again with revit.list_sheets (number_contains the series prefix) and answer with one table: sheet number, sheet name, views placed, problems (a view not placed, a view with nothing in it).
12. Offer a PDF of the new sheets. Export (revit.export_documents, format pdf, sheets the new numbers) only if the user asks.
13. Never use revit.send_code_to_revit. Never rename, move or delete an existing view or sheet.`,
  },
  {
    slug: "set-unit-plans",
    text: `---
name: "Set: unit plans"
description: "Makes one 1:50 plan per unit type, grouped by a room parameter, with an area table, and puts them on new sheets."
arguments:
  - name: view_name_pattern
    description: "View name; {UNIT} is filled per unit type"
    default: "UNIT {UNIT} - PLAN"
  - name: unit_parameter
    description: "Room parameter whose value names the unit"
    default: "Department"
  - name: type_from_name
    description: "Drop a trailing number from the value to get the unit type (true or false)"
    default: "true"
  - name: scale
    description: "View scale denominator, e.g. 50 for 1:50"
    default: "50"
  - name: margin_mm
    description: "Margin around the rooms of the unit, in mm"
    default: "1000"
  - name: template
    description: "View template name to apply, or none"
    default: "none"
  - name: tag_categories
    description: "Categories to tag, separated by commas"
    default: "Rooms, Doors, Windows"
  - name: series
    description: "First sheet number of the series"
    default: "A-301"
  - name: sheet_name_pattern
    description: "Sheet name; {UNIT} is filled per unit type"
    default: "UNIT {UNIT} - PLAN"
  - name: title_block
    description: "Title block type name, or default"
    default: "default"
  - name: per_sheet
    description: "Largest number of views on one sheet"
    default: "2"
---
Make one plan per unit type (apartment, hotel room, office suite) as views and sheets. {UNIT} in a name pattern is filled by you for each view; it is not an argument.

1. Read first, and change nothing yet: the levels and grids with revit.list_datums; the existing views and view templates with revit.list_views (all pages, offset / limit) and revit.manage_view_templates (action list); the title blocks with revit.list_types (category Title Blocks); the sheets whose number starts with the series prefix of {{series}} with revit.list_sheets (number_contains).
2. Read the rooms with revit.export_room_data (kind rooms, fields ["{{unit_parameter}}"]; raise limit until every room is read). Rooms with the same value of {{unit_parameter}} form one unit; rooms with an empty value belong to no unit and are listed as such. When {{type_from_name}} is true, the unit type is the value without a trailing number (for example "A2" and "A3" are type "A"). Get each room's bounding box with revit.query_elements (categories Rooms, detail full).
3. One plan per unit type, named by the pattern {{view_name_pattern}}, made from the first unit of the type on the lowest level (the floor plan of that level), scale 1:{{scale}}, template {{template}} (none means no template). Crop box = the bounding box of that unit's rooms + {{margin_mm}} mm. The other units of the same type are listed as "same type" with their level; they get no view.
4. Show the plan and stop. Table 1, the views: name, made from, scale, template, crop box in mm (min and max, model coordinates). Table 2, the sheets: number, name, title block, views on it. Add a third table, the area of each unit: room, area in m² (from step 2). A view name or sheet number that already exists is listed as "exists, skipped"; new sheets take the next free number of the series {{series}} (for example A-101, A-102). Names are in capitals. Then ask "Make these N views and M sheets?" (with the real numbers) and make nothing before the user says yes. Each write then still asks for approval as the user's mode says.
5. Make the views in this order, never overwriting. Views: revit.create_view with kind, level, name, scale and template in one call. Kind floor_plan, level of the first unit of the type; when a level holds several units, the crop box alone selects the unit.
6. Crop: revit.manage_view with crop true and crop_box set to the box of the plan table (model mm).
7. Tags: revit.tag_all_in_view for the categories {{tag_categories}} in each new view.
8. Sheets: revit.create_sheets once for all new sheets (number, name; title_block {{title_block}}). Then read the bounding box of the title block on each new sheet with revit.query_elements (categories Title Blocks, view = the sheet, detail full) and place the views in a grid inside it with revit.place_views_on_sheet (a point per view; at most {{per_sheet}} views on a sheet). When the title block cannot be read, use the tool's default placement and say so.
9. Work in rounds of at most 20 views. After each round say how many views are done and how many remain, so the user can stop.
10. Interior elevations and sections: list the ones that already exist for this set with revit.list_views (type Elevation or Section, name_contains the room, unit or stair name) and place them on the sheets only if the user agrees. List the missing ones in the answer as "to make in Revit (a later add-in release will make them)"; do not make them another way.
11. Check: read the new sheets again with revit.list_sheets (number_contains the series prefix) and answer with one table: sheet number, sheet name, views placed, problems (a view not placed, a view with nothing in it).
12. Offer a PDF of the new sheets. Export (revit.export_documents, format pdf, sheets the new numbers) only if the user asks.
13. Never use revit.send_code_to_revit. Never rename, move or delete an existing view or sheet.`,
  },
  {
    slug: "set-toilet-plans",
    text: `---
name: "Set: toilet plans"
description: "Makes one 1:25 enlarged plan per toilet or bathroom type and puts them on new sheets, four to a sheet."
arguments:
  - name: view_name_pattern
    description: "View name; {ROOM} is filled per room type"
    default: "{ROOM} - ENLARGED PLAN"
  - name: name_pattern
    description: "Regular expression a room name must match"
    default: "(?i)\\\\b(WC|TOILET|BATH|SHOWER|RESTROOM|VS|VỆ SINH|PHÒNG TẮM)\\\\b"
  - name: scale
    description: "View scale denominator, e.g. 25 for 1:25"
    default: "25"
  - name: margin_mm
    description: "Margin around the room, in mm"
    default: "600"
  - name: template
    description: "View template name to apply, or none"
    default: "none"
  - name: tag_categories
    description: "Categories to tag, separated by commas"
    default: "Rooms, Plumbing Fixtures, Doors"
  - name: series
    description: "First sheet number of the series"
    default: "A-401"
  - name: sheet_name_pattern
    description: "Sheet name; {ROOM} is filled per room type"
    default: "TOILET PLANS"
  - name: title_block
    description: "Title block type name, or default"
    default: "default"
  - name: per_sheet
    description: "Largest number of views on one sheet"
    default: "4"
---
Make enlarged plans of the toilets and bathrooms as views and sheets. {ROOM} in a name pattern is filled by you for each view; it is not an argument.

1. Read first, and change nothing yet: the levels and grids with revit.list_datums; the existing views and view templates with revit.list_views (all pages, offset / limit) and revit.manage_view_templates (action list); the title blocks with revit.list_types (category Title Blocks); the sheets whose number starts with the series prefix of {{series}} with revit.list_sheets (number_contains).
2. Read the rooms with revit.export_room_data (kind rooms; raise limit until every room is read) and keep the rooms whose name matches the regular expression \`{{name_pattern}}\`. Rooms with the same name and an area within 2 % of each other are one type. One enlarged plan per type, made from the floor plan of the first room of the type, named by the pattern {{view_name_pattern}}, scale 1:{{scale}}, template {{template}} (none means no template). Get each room's bounding box with revit.query_elements (categories Rooms, detail full); crop box = that box + {{margin_mm}} mm. The other rooms of a type are listed as "same type" with their level and number.
3. Show the plan and stop. Table 1, the views: name, made from, scale, template, crop box in mm (min and max, model coordinates). Table 2, the sheets: number, name, title block, views on it. Sheets hold at most {{per_sheet}} views. A view name or sheet number that already exists is listed as "exists, skipped"; new sheets take the next free number of the series {{series}} (for example A-101, A-102). Names are in capitals. Then ask "Make these N views and M sheets?" (with the real numbers) and make nothing before the user says yes. Each write then still asks for approval as the user's mode says.
4. Make the views in this order, never overwriting. Views: revit.create_view with kind, level, name, scale and template in one call. Kind floor_plan.
5. Crop: revit.manage_view with crop true and crop_box set to the box of the plan table (model mm).
6. Tags: revit.tag_all_in_view for the categories {{tag_categories}} in each new view.
7. Sheets: revit.create_sheets once for all new sheets (number, name; title_block {{title_block}}). Then read the bounding box of the title block on each new sheet with revit.query_elements (categories Title Blocks, view = the sheet, detail full) and place the views in a grid inside it with revit.place_views_on_sheet (a point per view; at most {{per_sheet}} views on a sheet). When the title block cannot be read, use the tool's default placement and say so.
8. Work in rounds of at most 20 views. After each round say how many views are done and how many remain, so the user can stop.
9. Interior elevations (four per type) and sections: list the ones that already exist for this set with revit.list_views (type Elevation or Section, name_contains the room, unit or stair name) and place them on the sheets only if the user agrees. List the missing ones in the answer as "to make in Revit (a later add-in release will make them)"; do not make them another way.
10. Check: read the new sheets again with revit.list_sheets (number_contains the series prefix) and answer with one table: sheet number, sheet name, views placed, problems (a view not placed, a view with nothing in it).
11. Offer a PDF of the new sheets. Export (revit.export_documents, format pdf, sheets the new numbers) only if the user asks.
12. Never use revit.send_code_to_revit. Never rename, move or delete an existing view or sheet.`,
  },
  {
    slug: "set-staircase-plans",
    text: `---
name: "Set: staircase plans and 3D"
description: "Makes a plan per level and a 3D view with a section box for every stair, grouped by Mark, and puts them on new sheets."
arguments:
  - name: plan_name_pattern
    description: "Plan view name; {MARK} and {LEVEL} are filled per view"
    default: "STAIR {MARK} - {LEVEL} - PLAN"
  - name: view3d_name_pattern
    description: "3D view name; {MARK} is filled per stair"
    default: "STAIR {MARK} - 3D"
  - name: scale
    description: "View scale denominator, e.g. 50 for 1:50"
    default: "50"
  - name: plan_margin_mm
    description: "Margin around the stair in plan, in mm"
    default: "1000"
  - name: section_box_margin_mm
    description: "Margin of the 3D section box, in mm"
    default: "500"
  - name: template
    description: "View template name to apply, or none"
    default: "none"
  - name: tag_categories
    description: "Categories to tag, separated by commas"
    default: "Stairs, Railings"
  - name: series
    description: "First sheet number of the series"
    default: "A-501"
  - name: sheet_name_pattern
    description: "Sheet name; {MARK} is filled per stair"
    default: "STAIR {MARK} - PLANS AND 3D"
  - name: title_block
    description: "Title block type name, or default"
    default: "default"
  - name: per_sheet
    description: "Largest number of views on one sheet"
    default: "6"
---
Make the plans and a 3D view of every staircase as views and sheets. {MARK} and {LEVEL} in a name pattern are filled by you for each view; they are not arguments.

1. Read first, and change nothing yet: the levels and grids with revit.list_datums; the existing views and view templates with revit.list_views (all pages, offset / limit) and revit.manage_view_templates (action list); the title blocks with revit.list_types (category Title Blocks); the sheets whose number starts with the series prefix of {{series}} with revit.list_sheets (number_contains).
2. Read the stairs with revit.query_elements (categories Stairs, detail full, fields ["Mark", "Base Level", "Top Level"]; page until all are read). Group them by Mark; a stair with an empty Mark is listed and left out until the user gives it a Mark. Take the levels from step 1 and list for each stair the levels from its Base Level to its Top Level.
3. Per stair: one floor plan per level from base to top, named by the pattern {{plan_name_pattern}}, scale 1:{{scale}}, template {{template}} (none means no template), crop box = the stair bounding box + {{plan_margin_mm}} mm; and one 3D view named by {{view3d_name_pattern}} with a section box = the stair bounding box + {{section_box_margin_mm}} mm and visual style hidden.
4. Show the plan and stop. Table 1, the views: name, made from, scale, template, crop box in mm (min and max, model coordinates). Table 2, the sheets: number, name, title block, views on it. One sheet per stair, named by {{sheet_name_pattern}}; a stair with more than {{per_sheet}} views gets more sheets. A view name or sheet number that already exists is listed as "exists, skipped"; new sheets take the next free number of the series {{series}} (for example A-101, A-102). Names are in capitals. Then ask "Make these N views and M sheets?" (with the real numbers) and make nothing before the user says yes. Each write then still asks for approval as the user's mode says.
5. Make the views in this order, never overwriting. Plans: revit.create_view with kind floor_plan, level, name, scale and template in one call. 3D view: revit.create_view with kind 3d, name, scale and template in one call.
6. Crop and section box: plans with revit.manage_view (crop true, crop_box); the 3D view with revit.manage_view (section_box, section_box_active true, display hidden).
7. Tags: revit.tag_all_in_view for the categories {{tag_categories}} in each new plan.
8. Sheets: revit.create_sheets once for all new sheets (number, name; title_block {{title_block}}). Then read the title block bounding box on each new sheet with revit.query_elements (categories Title Blocks, view = the sheet, detail full) and place the views of the stair in a grid inside it with revit.place_views_on_sheet (at most {{per_sheet}} views on a sheet). When the title block cannot be read, use the tool's default placement and say so.
9. Work in rounds of at most 20 views. After each round say how many views are done and how many remain, so the user can stop.
10. Sections: list the sections that already exist for each stair with revit.list_views (type Section, name_contains the Mark) and place them only if the user agrees. List the missing ones as "to make in Revit (a later add-in release will make them)"; do not make them another way.
11. Check: read the new sheets again with revit.list_sheets (number_contains the series prefix) and answer with one table: sheet number, sheet name, views placed, problems (a view not placed, a view with nothing in it).
12. Offer a PDF of the new sheets. Export (revit.export_documents, format pdf, sheets the new numbers) only if the user asks.
13. Never use revit.send_code_to_revit. Never rename, move or delete an existing view or sheet.`,
  },
  {
    slug: "set-enlarged-plans",
    text: `---
name: "Set: enlarged plans by room name"
description: "Makes one 1:50 enlarged plan per room type picked by a name pattern (kitchen, lift lobby, bin centre) and puts them on new sheets."
arguments:
  - name: view_name_pattern
    description: "View name; {ROOM} is filled per room type"
    default: "{ROOM} - ENLARGED PLAN"
  - name: name_pattern
    description: "Regular expression a room name must match"
    default: "(?i)\\\\b(KITCHEN|LIFT LOBBY|BIN CENTRE)\\\\b"
  - name: scale
    description: "View scale denominator, e.g. 50 for 1:50"
    default: "50"
  - name: margin_mm
    description: "Margin around the room, in mm"
    default: "1000"
  - name: template
    description: "View template name to apply, or none"
    default: "none"
  - name: tag_categories
    description: "Categories to tag, separated by commas"
    default: "Rooms, Doors, Windows"
  - name: series
    description: "First sheet number of the series"
    default: "A-601"
  - name: sheet_name_pattern
    description: "Sheet name; {ROOM} is filled per room type"
    default: "ENLARGED PLANS"
  - name: title_block
    description: "Title block type name, or default"
    default: "default"
  - name: per_sheet
    description: "Largest number of views on one sheet"
    default: "4"
---
Make enlarged plans of rooms picked by name (kitchen, lift lobby, bin centre and so on) as views and sheets. {ROOM} in a name pattern is filled by you for each view; it is not an argument.

1. Read first, and change nothing yet: the levels and grids with revit.list_datums; the existing views and view templates with revit.list_views (all pages, offset / limit) and revit.manage_view_templates (action list); the title blocks with revit.list_types (category Title Blocks); the sheets whose number starts with the series prefix of {{series}} with revit.list_sheets (number_contains).
2. Read the rooms with revit.export_room_data (kind rooms; raise limit until every room is read) and keep the rooms whose name matches the regular expression \`{{name_pattern}}\`. Rooms with the same name and an area within 2 % of each other are one type. One enlarged plan per type, made from the floor plan of the first room of the type, named by the pattern {{view_name_pattern}}, scale 1:{{scale}}, template {{template}} (none means no template). Get each room's bounding box with revit.query_elements (categories Rooms, detail full); crop box = that box + {{margin_mm}} mm. The other rooms of a type are listed as "same type" with their level and number.
3. Show the plan and stop. Table 1, the views: name, made from, scale, template, crop box in mm (min and max, model coordinates). Table 2, the sheets: number, name, title block, views on it. Sheets hold at most {{per_sheet}} views. A view name or sheet number that already exists is listed as "exists, skipped"; new sheets take the next free number of the series {{series}} (for example A-101, A-102). Names are in capitals. Then ask "Make these N views and M sheets?" (with the real numbers) and make nothing before the user says yes. Each write then still asks for approval as the user's mode says.
4. Make the views in this order, never overwriting. Views: revit.create_view with kind, level, name, scale and template in one call. Kind floor_plan.
5. Crop: revit.manage_view with crop true and crop_box set to the box of the plan table (model mm).
6. Tags: revit.tag_all_in_view for the categories {{tag_categories}} in each new view.
7. Sheets: revit.create_sheets once for all new sheets (number, name; title_block {{title_block}}). Then read the bounding box of the title block on each new sheet with revit.query_elements (categories Title Blocks, view = the sheet, detail full) and place the views in a grid inside it with revit.place_views_on_sheet (a point per view; at most {{per_sheet}} views on a sheet). When the title block cannot be read, use the tool's default placement and say so.
8. Work in rounds of at most 20 views. After each round say how many views are done and how many remain, so the user can stop.
9. Interior elevations and sections: list the ones that already exist for this set with revit.list_views (type Elevation or Section, name_contains the room, unit or stair name) and place them on the sheets only if the user agrees. List the missing ones in the answer as "to make in Revit (a later add-in release will make them)"; do not make them another way.
10. Check: read the new sheets again with revit.list_sheets (number_contains the series prefix) and answer with one table: sheet number, sheet name, views placed, problems (a view not placed, a view with nothing in it).
11. Offer a PDF of the new sheets. Export (revit.export_documents, format pdf, sheets the new numbers) only if the user asks.
12. Never use revit.send_code_to_revit. Never rename, move or delete an existing view or sheet.`,
  },
  {
    slug: "set-door-window-schedules",
    text: `---
name: "Set: door and window schedules"
description: "Makes the door and window schedules that are missing and puts both on one sheet."
arguments:
  - name: door_schedule_name
    description: "Name of the door schedule"
    default: "DOOR SCHEDULE"
  - name: window_schedule_name
    description: "Name of the window schedule"
    default: "WINDOW SCHEDULE"
  - name: door_fields
    description: "Door schedule fields in order, separated by commas"
    default: "Mark, Family and Type, Width, Height, Fire Rating, Level, Comments"
  - name: window_fields
    description: "Window schedule fields in order, separated by commas"
    default: "Mark, Family and Type, Width, Height, Sill Height, Level, Comments"
  - name: series
    description: "Sheet number for the schedules"
    default: "A-901"
  - name: sheet_name
    description: "Sheet name"
    default: "DOOR AND WINDOW SCHEDULES"
  - name: title_block
    description: "Title block type name, or default"
    default: "default"
---
Make the door and window schedules and put both on one sheet.

1. Read first, and change nothing yet: the schedules that exist, with revit.get_schedule_data (no schedule given) and, for the two names below, with schedule set; the title blocks with revit.list_types (category Title Blocks); the sheets whose number starts with the series prefix of {{series}} with revit.list_sheets (number_contains).
2. Plan: the schedules to make are "{{door_schedule_name}}" (category Doors, fields {{door_fields}}) and "{{window_schedule_name}}" (category Windows, fields {{window_fields}}). A schedule whose name exists is "exists, skipped" (it is still put on the sheet). The sheet is {{series}} (or the next free number of the series when it is taken), named "{{sheet_name}}", title block {{title_block}}.
3. Show the plan and stop. Table 1, the schedules: name, category, fields, made or exists. Table 2, the sheet: number, name, title block, schedules on it. Then ask "Make these N schedules and M sheet?" (with the real numbers) and make nothing before the user says yes. Each write then still asks for approval as the user's mode says.
4. Make the schedules with revit.create_schedule (category, fields, name), one call each. When a field is unknown, the tool lists the fields that exist: use those that fit, and say which field was replaced or left out.
5. Make the sheet with revit.create_sheets (number, name; title_block {{title_block}}). Read the title block bounding box with revit.query_elements (categories Title Blocks, view = the sheet, detail full) and place both schedules on it with revit.place_views_on_sheet (the doors on the left, the windows on the right, or below when they do not fit). When the title block cannot be read, use the tool's default placement and say so.
6. Check: read the sheet again with revit.list_sheets (number_contains the series) and read each schedule with revit.get_schedule_data (max_rows 20). Answer with one table: sheet number, sheet name, schedules placed, rows in each schedule, problems (a schedule not placed, a schedule with no rows, a field that was replaced).
7. Offer a PDF of the new sheet. Export (revit.export_documents, format pdf) only if the user asks.
8. Never use revit.send_code_to_revit. Never rename, move or delete an existing schedule or sheet.`,
  },
  {
    slug: "excel-to-revit-parameters",
    text: `---
name: "Excel to Revit parameters"
description: "Compares a worksheet of parameter values with the model, shows only the differences, and writes them after you say yes."
arguments:
  - name: file
    description: "Workbook path, relative to the project folder"
  - name: sheet
    description: "Sheet name"
  - name: id_column
    description: "Header of the column that holds the Revit element id"
    default: "ElementId"
---
Put the parameter values of {{sheet}} in {{file}} into the Revit model, after the user has seen the differences.

1. Read the header with excel.sheets (path {{file}}). Check that the sheet "{{sheet}}" exists and that its header row has the column "{{id_column}}". Every other header cell is a parameter name. When the sheet or the id column is missing, list what exists and stop.
2. Read the rows with excel.read (path {{file}}, sheet {{sheet}}) in pages: read the whole sheet, and continue with offset until the last line says "0 more rows". Keep the Excel row number of each row. Empty cells mean "leave as is", never "clear".
3. Read the current values in Revit, change nothing yet. Send the ids in groups of 50 to revit.get_element_info (element_ids; parameters true; include_type true when a name is not found on the instance). An id that does not return an element is unknown. A parameter that does not exist on an element, or that the tool shows as read-only, is read-only or missing for that row.
4. Compare cell by cell. Numbers are in the units the tools use (mm, m2, m3, degrees): compare after the same unit and ignore text spacing and case only for yes/no values. Show two tables and nothing else. Table 1, the differences only: Excel row, element id, parameter, current value, new value (rows and cells that are equal are not listed; say how many were equal). Table 2, skipped: Excel row, element id, parameter, reason (unknown id, read-only parameter, parameter not found, empty id, a duplicate id with a different value).
5. Stop and ask "Set N values on M elements?" (with the real numbers). Write nothing before the user says yes. revit.set_parameter has no preview (no dry_run, no preview_token), so this table is the review, and each write then still asks for approval as the user's mode says. Do not say that the changes are in a change set.
6. After "yes", write with revit.set_parameter using changes [{element_id, parameter, value}], in batches of up to 100 changes. A batch is one Undo step in Revit. Elements that fail are listed by the tool: add them to the skipped table with the reason it gives. Do not retry a failed value with another form of the same value.
7. Check: read the changed elements again with revit.get_element_info and answer with one line (set, unchanged, failed) and the final skipped table. Never edit the workbook, never use revit.send_code_to_revit, and never write a parameter that is not in the differences table.`,
  },
  // Tekla Structures (catalogue MCP server t3lab-tekla). Read tools only: the tool-name guard in
  // skills.test.ts checks them against test/fixtures/tekla/tekla-v1.0.0.tools_snapshot.json.
  {
    slug: "cns-tekla-part-data",
    text: `---
name: "CnS: Tekla part data"
description: "Checks in Tekla Structures that every part has a profile, a material and a class."
arguments:
  - name: phase
    description: "Phase number, or all"
    default: "all"
---
1. Read the model state with t3lab-tekla.get_status (open model, current phase). Read the parts with t3lab-tekla.query_objects (type part; phase {{phase}} unless it is all; detail summary). First call it with detail count to know the total, then page with offset / limit until every part is read.
2. For parts whose profile, material or class is missing in the rows, read them again with t3lab-tekla.get_report_properties (properties ["PROFILE", "MATERIAL", "CLASS_ATTR", "NAME", "ASSEMBLY_POS"]; up to 200 ids per call) before you report them.
3. Report: parts with an empty profile; parts with an empty or undefined material; parts with an empty class. Count the problems per name and per phase (t3lab-tekla.list_phases gives the phase names).
4. Answer with a one-line summary and one table: part id, name, assembly mark, profile, material, class, problem. Group by problem.
5. Do not change the model. Do not create, modify, move, copy, delete or select anything, do not run macros or reports and do not save. If the user wants fixes, list them so they can make them in Tekla Structures.`,
  },
  {
    slug: "prefab-tekla-assembly-marks",
    text: `---
name: "Prefab: Tekla assembly marks"
description: "Checks in Tekla Structures that assemblies are numbered and that one assembly mark is not shared by different assemblies."
arguments:
  - name: phase
    description: "Phase number, or all"
    default: "all"
---
1. Read the model state with t3lab-tekla.get_status. Read the assemblies with t3lab-tekla.query_objects (type assembly; phase {{phase}} unless it is all; detail summary). Page with offset / limit until every assembly is read.
2. Read their marks with t3lab-tekla.get_report_properties (properties ["ASSEMBLY_POS", "ASSEMBLY_PREFIX", "PROFILE", "MATERIAL", "LENGTH", "WEIGHT"]; up to 200 ids per call).
3. Numbering: an assembly whose ASSEMBLY_POS is empty or contains "?" is not numbered or its numbering is out of date. The tools cannot read Tekla's numbering status itself, so say that a clean result does not replace Tekla's own numbering check.
4. Marks: in Tekla identical assemblies share a mark. Report a mark used by assemblies that differ in PROFILE, MATERIAL, LENGTH (more than 1 mm) or WEIGHT (more than 1 %), and list every assembly of that mark. Also report marks whose prefix does not match ASSEMBLY_PREFIX.
5. Answer with a one-line summary and one table: assembly mark, assembly id, profile, material, length, weight, problem. Sort by mark.
6. Do not change the model. Do not number, create, modify, move, copy, delete or select anything, do not run macros or reports and do not save. If the user wants fixes, list them so they can make them in Tekla Structures.`,
  },
  {
    slug: "prefab-tekla-uda-check",
    text: `---
name: "Prefab: Tekla user-defined attributes"
description: "Checks in Tekla Structures that the required user-defined attributes are filled on parts or assemblies."
arguments:
  - name: attributes
    description: "Required user-defined attribute names, separated by commas"
    required: true
  - name: object_type
    description: "Objects to check: part or assembly"
    default: "assembly"
  - name: phase
    description: "Phase number, or all"
    default: "all"
---
1. The required attributes are: {{attributes}}. Read the objects with t3lab-tekla.query_objects (type {{object_type}}; phase {{phase}} unless it is all; detail summary). Page with offset / limit until every object is read.
2. Read the attributes with t3lab-tekla.get_report_properties (properties: each required attribute, plus "ASSEMBLY_POS" and "NAME"; up to 200 ids per call). If an attribute name is unknown to the model (empty on every object), say so once instead of listing every object.
3. Report each object where a required attribute is empty, blank or 0. Count the gaps per attribute.
4. Answer with a one-line summary (objects read, objects with gaps) and one table: object id, assembly mark, name, missing attributes. Sort by assembly mark.
5. Do not change the model. Do not set user properties, create, modify, move, copy, delete or select anything, do not run macros or reports and do not save. If the user wants fixes, list them so they can make them in Tekla Structures.`,
  },
  {
    slug: "prefab-tekla-drawing-set",
    text: `---
name: "Prefab: Tekla drawing set"
description: "Checks in Tekla Structures that each assembly mark has one drawing and lists missing drawings."
arguments:
  - name: drawing_type
    description: "Drawing type that holds one assembly mark"
    default: "assembly"
  - name: phase
    description: "Phase number, or all"
    default: "all"
---
1. Read the assemblies with t3lab-tekla.query_objects (type assembly; phase {{phase}} unless it is all; detail summary; page with offset / limit until all are read) and their marks with t3lab-tekla.get_report_properties (properties ["ASSEMBLY_POS", "NAME"]; up to 200 ids per call). Keep each mark once.
2. Read the drawings with t3lab-tekla.list_drawings. Raise limit until fewer rows come back than the limit. Keep the drawings of type {{drawing_type}} (Tekla can show the type as a letter, for example A for assembly).
3. Match drawings to marks by the drawing mark. Report: marks with no drawing; marks with more than one drawing; drawings whose mark is no longer in the model; assemblies with no mark (numbering not run), which cannot be matched.
4. Answer with a one-line summary (marks, drawings, missing) and one table: assembly mark, drawing name, drawing mark, problem. Sort by mark.
5. Do not change the model. Do not create drawings, modify, move, copy, delete or select anything, do not run macros or reports and do not save. If the user wants the missing drawings, list them so they can make them in Tekla Structures.`,
  },
];
