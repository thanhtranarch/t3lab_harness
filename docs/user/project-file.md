# Project file: settings the team shares

A project file keeps the settings a team agrees on for one project. It is one small file, `.t3lab/project.json`, inside the project folder. The project folder is already shared by the team (a network drive, a synced folder or a Git repository), so everyone who opens the folder in T3Lab Harness gets the same settings. There is nothing to install or sync.

## What it holds

| Setting | What it does |
|---|---|
| Default discipline | The discipline profile (ARC, CnS, MEP, Prefab or one your office added) the project starts with. |
| Sheet number rule and view name rule | A pattern that sheet numbers and view names must match. It becomes a check that runs after each change set, next to your other checks. |
| Checks that run | Switch single checks on or off for this project. |
| Default agent preset | The agent preset the project starts with. |
| File naming template and CDE folders | How files are named and which folders are locked. See [File naming and CDE states](naming-and-cde.md). |
| Zones | The zones the project assistant sorts tasks by. See [Project assistant](project-assistant.md). |

## Which value wins

Each setting is resolved in a fixed order:

1. **Project file**, if it sets the value.
2. **Your setting**, the value you chose for yourself.
3. **Default.**

Your organization's IT policy still limits everything, whatever the file says. The project menu shows, for every value, where it comes from (**Project file**, **Your setting** or **Default**).

## What the file can never do

A project file only chooses between things that already exist: a discipline, a saved agent preset, a check. It cannot set permissions, tool rules, the permission mode, MCP servers or project scripts. If the file contains a key of that kind (for example `permissions`, `autoApprove`, `tools`, `mcpServers` or `scripts`), the key is ignored and the project menu says so. Opening a project never runs anything from the file. It never widens what an agent may do, and the IT policy and your own permission mode decide that, as always.

## Open and change it

1. Click the folder chip in the title bar to open the project menu.
2. Choose **Project settings…**.
3. Change the values. Each row shows its source.
4. Click **Create project file** (or **Save to project file** when the file exists).

Nothing is written until you click that button. T3Lab Harness never creates or changes the file by itself. The button writes only `.t3lab/project.json` in the project folder. The project needs a folder first (use **Change folder…** in the same menu).

You can also edit the file by hand, for example in Visual Studio Code, and commit it with the project. The app reads the change within a moment, also while a panel is open.

## The file

```json
{
  "version": 1,
  "discipline": "arc",
  "naming": {
    "sheets": { "pattern": "^A-\\d{3}$", "example": "A-101" },
    "views": { "pattern": "^ARC_" }
  },
  "checks": { "enable": [], "disable": ["json"] },
  "agentPreset": "preset-disc-arc"
}
```

- `discipline`: the id of a discipline profile (lower-case letters, digits and `-`).
- `naming.sheets`, `naming.views`: `pattern` is a regular expression; `example` is shown to the team.
- `checks.enable`, `checks.disable`: ids of checks (see **Checks** in the project settings of a project).
- `agentPreset`: the id of a saved agent preset.

Every key is optional.

### People of the project

```json
{ "people": { "leads": ["lead.mep@company.com"], "viewers": ["pm@company.com"], "applyNeeds": "self" } }
```

This block counts only while the team has a roles file ([Roles in the team](team-learning.md#roles-in-the-team)). It can only narrow a person's team role, in this project:

- A person in `viewers` only reads in this project. So do their agents.
- When `leads` names people, a team Lead who is not in the list works as a Member in this project.
- The Owner is never narrowed. Nobody gets a higher role from this block.

Write the Microsoft 365 username (or the Entra object id). Group ids are kept but match nobody yet, so a `leads` list with only group ids makes every team Lead a Member here. `applyNeeds` is kept for a later version; today only `"self"` has an effect.

There is no screen for this block yet: edit the file by hand. **Save to project file** keeps the block as it is. No agent can write `.t3lab/project.json`, in any permission mode; a shell command an agent runs is not checked for this.

### Off for this project

`features.disable` lists functions that are off in this project only. It can only turn off: a function that is off in **Settings → Features**, or locked by IT or a role, stays off.

```json
{ "features": { "disable": ["schedules", "assistant.source.outlook"] } }
```

What a project can turn off: `assistant` (Today and everything under it), a part of it (such as `assistant.team` or `assistant.ask`), a source (`assistant.source.<name>`), and `schedules`. The ids are the ones in the table of [IT deployment](../it-deployment.md#features). In **Project settings…**, **Off for this project** has a tick for Assistant and Scheduled checks, and for each part or source the file already names; write other ids in the file by hand. An id the app does not know, or one a project cannot turn off, is ignored and the project menu says so.

## When the file has a problem

If the file is not valid JSON or a value is wrong, T3Lab Harness does not stop and does not guess. It ignores the file, uses your own settings, and the project menu lists the errors. Fix the file, or open **Project settings…** and save a new one (the app asks you to confirm that it replaces the broken file). A file larger than 256 KB is not read.

## Where your own settings are

Your own checks are the ones in the project's check list; the project file only switches them on or off for this project. Your own default discipline and agent preset are set in **Settings → General → Project defaults**. That is the **Your setting** layer: the project menu shows it with that tag whenever the project file does not set the value. Choose **Not set** to clear one.

## What a new chat starts with

When you start a new chat in a project, the agent picker starts on the project's default:

1. The default **agent preset**, if there is one (from the project file, else your setting).
2. Otherwise the agent made from the default **discipline**.
3. Otherwise the usual start.

You can still pick another agent in that chat. A chat that already exists keeps its own agent. If the preset or discipline no longer exists (it was deleted, or its agent is not ready), the chat simply starts as usual, with no error.

## Changes show without reopening

If the project file changes while the app is open (you save it, a teammate's change arrives through the shared folder, or you edit it by hand), an open **Project settings** panel and the defaults for the next new chat update at once. Edits you have typed in the panel and not saved are kept. Changing your own defaults in Settings updates the panel the same way.
