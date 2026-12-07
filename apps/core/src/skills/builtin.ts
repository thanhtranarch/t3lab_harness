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
    slug: "discipline-review",
    text: `---
name: "Discipline review"
description: "Opens one read-only agent per discipline, merges their findings and files them as issues with the discipline set."
arguments:
  - name: disciplines
    description: "Discipline profile ids, comma separated"
    default: "arc,cns,mep,prefab"
  - name: scope
    description: "What to review"
    default: "the active Revit document"
---
Run a discipline review of {{scope}} for these disciplines: {{disciplines}}.

1. Call agents_list. For each wanted discipline id find the agent whose id is \`preset-disc-<id>\` (for example preset-disc-arc). If one is missing, say "make the agents in Builder > Disciplines" and name the missing discipline, then stop. Do not review it yourself and do not use another agent in its place.
2. Tell the user in one short sentence which agents you open. Call subagents_run once, with one entry per discipline (agentId \`preset-disc-<id>\`) and no model, so every agent runs on its own model. Each task is: "Run your discipline's checks (your categories and your saved checks) on {{scope}}. Read only. Answer as a table: element id, category, problem, suggested fix. Put the Revit ElementId in the first column and add nothing else after the table."
3. Read every answer. Keep the rows that have an element id and a real problem; drop duplicates and rows that only repeat a note. If an agent failed, say so in the final table and do not invent its findings.
4. File the findings with issues.add: one call per discipline, at most 50 issues per call (split more over several calls). For each issue set the title (problem and category, short), the description (what is wrong, where, the suggested fix), the priority, \`elements\` (element_id from the table), \`discipline\` (the discipline id, lower-case, for example "arc") and \`labels\` with the same discipline id and "discipline-review". The user approves each call.
5. End with one table: discipline, findings, worst 3 (the three most serious problems, with element ids). Say how many issues were filed and how many were skipped as already filed.
6. Never call a write tool in the model: no revit.set_parameter, revit.rename_elements, revit.create_sheets or any other tool that changes the model or a file. The only thing this skill writes is issues.add. If the user wants fixes, list them and let them ask for each one.`,
  },
];
