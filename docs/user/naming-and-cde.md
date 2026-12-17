# File naming and CDE states (ISO 19650)

Teams that work to ISO 19650 name each file (an "information container") from a fixed list of fields, such as project, originator, zone, level, type, role and number, joined by a separator: `RVO-T3L-ZZ-02-DR-A-0102`. They also keep files in a common data environment (CDE), where each file is in one state: work in progress (WIP), Shared, Published or Archived.

T3Lab checks names against your project's template and keeps its hands off published files. It never renames a file by itself.

## Check names

In a chat of the project, type `$iso19650-naming` (or ask "check the file names in the Shared folder"). The agent uses the `naming.check` tool and answers with:

- how many names fit the template and how many do not;
- for each name that does not fit, the field that is wrong and why (for example `Field "Number" is "102": it is not a 4-digit number`);
- a **suggested fix** when only the form is wrong: lower case, `_` or spaces instead of `-`, a missing leading zero, a file extension. When a code itself is wrong or unknown, there is no suggestion: only the team chooses codes.

It can check:

- the **files** of the project folder (all of them, or one folder);
- **sheets** of the open Revit model (the Sheet Number, or another parameter you name);
- **views** of the open Revit model (the view name);
- names you paste into the chat.

## The naming template

The template is part of the project file, `.t3lab/project.json`, under `naming.containers`, so everyone who opens the project folder uses the same one. Edit it in the project menu, **Project settings**, **File naming template**. It is JSON:

```json
{
  "separator": "-",
  "fields": [
    { "name": "Project", "type": "list", "values": ["RVO"] },
    { "name": "Originator", "type": "table", "table": "originators" },
    { "name": "Functional breakdown", "type": "pattern", "pattern": "^(ZZ|XX|[A-Z0-9]{2})$" },
    { "name": "Spatial breakdown", "type": "pattern", "pattern": "^(ZZ|XX|[A-Z0-9]{2})$" },
    { "name": "Form", "type": "table", "table": "forms" },
    { "name": "Discipline", "type": "table", "table": "disciplines" },
    { "name": "Number", "type": "number", "digits": 4 }
  ],
  "tables": {
    "originators": ["T3L: T3Lab"],
    "forms": ["DR: drawing", "M3: 3D model"],
    "disciplines": ["A: architect", "S: structural engineer"]
  },
  "example": "RVO-T3L-ZZ-02-DR-A-0102"
}
```

A field is one of:

- `list`: one of the values given;
- `table`: a code of one of the `tables` (write `CODE` or `CODE: meaning`);
- `pattern`: a regular expression;
- `number`: exactly that many digits.

**Without a template**, T3Lab uses a default with the seven fields above, which only checks the form of each field (letters and digits, the length, the number of digits). It has no code lists. The code lists of the UK National Annex belong to BSI and are not included: copy the codes your BEP agrees into the template's tables.

## CDE states

Map the project's folders to CDE states in the project file:

```json
{
  "cde": {
    "folders": [
      { "folder": "01 WIP", "state": "wip" },
      { "folder": "02 Shared", "state": "shared" },
      { "folder": "03 Published", "state": "published" },
      { "folder": "04 Archived", "state": "archived" }
    ],
    "statusCodes": [
      { "code": "S1", "state": "shared", "description": "for coordination" },
      { "code": "A1", "state": "published" }
    ],
    "revisions": { "shared": "^P\\d{2}$", "published": "^C\\d{2}$" },
    "statusField": "Status",
    "revisionField": "Revision"
  }
}
```

- `folders` is relative to the project folder. The longest matching folder wins, so a `Published/Superseded` folder can be archived inside a published one.
- `statusCodes` and `revisions` are your project's own. T3Lab ships none.
- `statusField` and `revisionField` name the fields of the naming template that hold the status code and the revision. Add those fields to the template if your file names carry them.

**Published and Archived files are locked.** Any write to a file in such a folder is refused, by every agent (the Assistant, Codex, Claude Code, the CLI) and in every permission mode, Auto included. The agent is told to work on a copy in a WIP folder and issue a new revision. Reading the files is not limited.

Ask "which files are in which CDE state?" or use `naming.cde`: it lists the files by state and the problems found, such as a status code that belongs to another state or a revision without the state's form.

## What this is not

- T3Lab is not a CDE. It reads the states from your folders; moving a file between states is still done in your CDE or file system.
- The templates and texts are T3Lab's own, written from the general field order of ISO 19650 naming. They have not been checked against a bought copy of the standard or its annexes.
