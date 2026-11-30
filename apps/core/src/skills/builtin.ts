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
];
