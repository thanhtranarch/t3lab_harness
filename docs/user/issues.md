# Issues: a task board for problems in a model

An **issue** is one problem found in a model or a drawing: a clash, a failed check, a review note. Issues belong to a project. They can be listed, changed, exported and, when they name Revit elements, selected in Revit.

Open them in **Models, Autodesk Docs and clashes** (rail), tab **Issues**. Pick the project first.

## Where issues come from

- **Clashes.** In the **Clashes** tab, select clashes and press **Make issues** (or **Make issue** on one clash). The tab says how many were made and how many were skipped.
- **Agents.** An agent can file findings with the tool `issues.add`: up to 50 issues in one call. In **Auto** (the default) and **Accept edits** the call runs without asking. When your organization's policy sets **Ask**, you approve the whole call once on the approval card, which says how many issues it files and names the first titles. An issue with the same title and the same elements as one already filed is skipped. An agent can read the list with `issues.list`.
- **Today.** On an open task in [Today](project-assistant.md), **Make issue** files an issue for it and links the two. The task then shows **Open task** on the board.
- **BCF files.** Press **Import BCF** on the board (see below).
- **Revizto.** With the Revizto MCP server connected (see [Revizto: clashes and a fix plan](revizto.md)), an agent can mirror Revizto issues and clash groups on the board. Each keeps its Revizto id, so the same Revizto issue is never filed twice.
- Issues keep their source: **Clash**, **Agent**, **BCF file**, **Revizto** or **Made by hand** (older or other sources show as **Other**).

## The board

There is one column per status: **Open**, **In progress**, **Resolved**, **Closed**. Each card shows the title, the discipline, the priority (only High and Critical are tagged), the owner, the due date (marked when it is past) and how many elements it names. Change the status with the select on the card.

Filters on top: **Discipline**, **Owner** (also "No owner") and **Source**. The counter shows "shown of total". The refresh button reads the issues again.

An issue that has a task in [Today](project-assistant.md) shows **Open task** on its card. Marking that task done can also resolve the issue.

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
- **BCF** (2.1) for Revit, Navisworks, BIMcollab or Solibri: one topic per issue, with its status, priority, labels, owner, due date, comments, elements and camera. Import it again with **Import BCF** to get the same issues back.
- **XLSX**: an Excel workbook with the sheet *Issues* and the sheet *Summary* (counts by status and discipline).

The file is downloaded and the note under the buttons says how many items it holds and where a copy was saved. In the CSV, PDF and XLSX, an issue that is Resolved or Closed shows as **Closed**; Open and In progress show as **Open**. In the BCF the topic keeps its own status: Open, In Progress, Resolved or Closed.

## Import BCF

**Import BCF** (next to the export buttons) reads a BCF file from another tool: BCF 2.1 or 3.0, as a `.bcfzip` (or `.bcf` or `.zip`) file up to 25 MB. When it is done the board shows how many issues were new, updated, unchanged and skipped.

What comes in from each topic:

| BCF | Issue |
|---|---|
| Title, description | Title, description (cut to 300 and 20,000 characters) |
| Status | Open, In progress, Resolved or Closed. Words such as New, Active, Fixed or Completed are mapped; an unknown word becomes Open, with a note |
| Priority | Low, Normal, High or Critical (Minor, Major, Urgent and similar words are mapped; no priority is Normal) |
| Labels | Labels |
| Assigned to, due date | Owner, due date (the day) |
| Comments | Comments, with author and date |
| Viewpoint components | The elements: the IFC GUID, and the Revit ElementId when the file names Revit as its authoring system |
| Viewpoint camera | The camera (position, direction, up, field of view or scale) |

- **Importing the same file again does not copy anything.** Each topic keeps its BCF GUID, so a second import updates the issue it made before. The issue keeps its discipline and its creation time; a topic that did not change is counted as unchanged. This also works for a file you exported from this project: the issues it came from are updated.
- A topic with no title, or with a GUID that appears twice in the file, is skipped and the board says so.
- **Snapshots are not kept.** The issue board stores no pictures, so the snapshot images in the file are left out; the board says how many.
- Other viewpoint parts (lines, clipping planes, hidden or coloured elements) and the discipline are not part of an issue and are not kept. The discipline is not in BCF, so an export and import loses it for a new project.
- The file is read safely: it is only read, never unpacked to disk; names that leave the folder (`..`, absolute paths) are ignored; the unpacked size is limited; and an XML file with a DOCTYPE or an entity is refused, so nothing is fetched from your disk or the network.

## Phones and the CLI

A paired phone can list issues but cannot edit, delete or import them: that is done at the PC only.

## Not tested here

The BCF files were written to the BCF 2.1 format, but not opened in Navisworks, BIMcollab or Solibri for this page. The import was tested on files made by the app itself and on hand-written BCF 2.1 and 3.0 samples, not on files from Navisworks, BIMcollab or Solibri.
