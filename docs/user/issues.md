# Issues: a task board for problems in a model

An **issue** is one problem found in a model or a drawing: a clash, a failed check, a review note. Issues belong to a project. They can be listed, changed, exported and, when they name Revit elements, selected in Revit.

Open them in **Models, Autodesk Docs and clashes** (rail), tab **Issues**. Pick the project first.

## Where issues come from

- **Clashes.** In the **Clashes** tab, select clashes and press **Make issues** (or **Make issue** on one clash). The tab says how many were made and how many were skipped.
- **Agents.** An agent can file findings with the tool `issues.add`: up to 50 issues in one call. Because it writes, you approve the whole call once on the approval card, which says how many issues it files and names the first titles. An issue with the same title and the same elements as one already filed is skipped. An agent can read the list with `issues.list`.
- Issues keep their source: **Clash**, **Agent** or **Made by hand** (older or other sources show as **Other**).

## The board

There is one column per status: **Open**, **In progress**, **Resolved**, **Closed**. Each card shows the title, the discipline, the priority (only High and Critical are tagged), the owner, the due date (marked when it is past) and how many elements it names. Change the status with the select on the card.

Filters on top: **Discipline**, **Owner** (also "No owner") and **Source**. The counter shows "shown of total". The refresh button reads the issues again.

Press a title to open the form of the issue:

| Field | Notes |
|---|---|
| Title | Required, up to 300 characters |
| Description | Up to 20,000 characters |
| Status, Priority | Priority: Low, Normal, High, Critical |
| Owner | Free text, a name or an e-mail, up to 120 characters |
| Discipline | A lower-case id such as `arc`, `str` or `mep` (letters, digits and `-`) |
| Due date | A real day, written `2026-12-20` |

**Save changes** saves. **Select N in Revit** selects the issue's elements in the open Revit model (an issue made from a clash selects the clash's elements). If the issue has no Revit ElementId, the button is off.

## Export

**Export issues** gives a file in four formats:

- **CSV** (opens in Excel).
- **PDF** to send to the team.
- **BCF** (2.1) for Revit, Navisworks, BIMcollab or Solibri: one topic per issue, with the element.
- **XLSX**: an Excel workbook with the sheet *Issues* and the sheet *Summary* (counts by status and discipline).

The file is downloaded and the note under the buttons says how many items it holds and where a copy was saved. In the export, an issue that is Resolved or Closed shows as **Closed**; Open and In progress show as **Open**.

## Phones and the CLI

A paired phone can list issues but cannot edit or delete them: that is done at the PC only.

## Not tested here

The BCF files were written to the BCF 2.1 format, but not opened in Navisworks, BIMcollab or Solibri for this page.
