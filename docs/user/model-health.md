# Model health

Model health checks a Revit model against a list of rules that a machine can test: how many warnings it has, whether CAD files are imported, whether links are loaded and pinned, whether marks are unique, and so on. No AI model decides the result. The rules run on facts read from Revit and always give the same answer for the same model. The agent only explains the results.

The rules come from the **Core BIM** knowledge pack, which ships with the app (Settings, **Knowledge packs**). T3Lab wrote them; they are starting values. Your BIM manager can change a limit or turn a rule off for a project, always with a reason.

## Run it

In a chat of the project, with the model open in Revit, type `$model-health` (or ask "check the health of this model"). The agent runs the rules with `rules.run` and answers with:

- the **health score** of the model, from 0 to 100, and how it moved since the last run;
- a table of the rules that warned or failed, with the value found and the limit;
- for each failed rule, why it matters and how to fix it, with the rule id and the pack version as the source;
- the rules that were **not checked**, in one line. A rule that could not read its facts is never counted as passed.

Nothing in the model is changed. If you want the failures as issues, ask for it: the agent uses `rules.file_issues` (in **Auto**, the default, the call runs without an approval card).

## The score

The score starts at 100. Each failed rule takes away points by its severity: blocker 15, major 6, minor 2, info 0. A warning takes away half. The score never goes below 0. A pack may set its own points.

The score is a trend for one model. It is shown per model, never per person, and it must not be used to compare people or teams.

## The trend

Each run of the whole pack on a model adds one line to the model's history (in the app's data folder, `health/<project>/<model>.jsonl`). Open **Project settings…** (the project bar menu) to see, for each model:

- the score of the last runs as a line, and the same numbers in a table;
- the rules that moved in the last run: better, worse, a new value, or no longer checked.

The agent can show the same with the `rules.health` tool ("how did the health of this model change?").

## The rules (Core BIM 1.0.0)

| Id | Rule | Warn / fail at | Needs |
|---|---|---|---|
| MH-001 | Warnings count | 300 / 1000 | the add-in today |
| MH-002 | Serious warning types (overlaps, duplicates, rooms not enclosed, off-axis lines) | more than 0 / 3 types | the add-in today |
| MH-003 | Warnings grew since the last check | 20 / 100 more | a previous run |
| MH-010 | File size | 300 / 600 MB | model_health_stats |
| MH-020 | Imported CAD files | 0 / 5 | model_health_stats |
| MH-021 | Linked CAD files | 20 / 50 | model_health_stats |
| MH-022 to MH-024 | Revit links not loaded, with a personal or absolute path, not pinned | 0 / 1 | model_health_stats |
| MH-030, MH-031, MH-032 | In-place families, families over 2 MB, content Purge would remove (a count only) | see the pack | model_health_stats |
| MH-040, MH-041 | Model groups, detail elements in model views | see the pack | model_health_stats |
| MH-050, MH-051, MH-053 | Views not on a sheet, views with no template, total views | see the pack | model_health_stats |
| MH-061, MH-062 | Design options, phases beyond the agreed list | see the pack | model_health_stats |
| MH-070, MH-071 | Rooms not placed, not enclosed or redundant; areas not placed | 0 / 10 | model_health_stats |
| MH-080 | Duplicate Mark values of doors and windows | 0 / 20 | the add-in today |
| MH-081 | Doors and windows with no Mark | 0 / 5 % | the add-in today |
| MH-082, MH-091 | Elements off their level; levels and grids not pinned | see the pack | model_health_stats |
| MH-100, MH-110 | Styles from imports; a light starting view | info | model_health_stats |

Off by default, turned on by a project or a discipline: MH-060 (worksets not in the agreed list), MH-090 (base and survey point as agreed), MH-120 and MH-121 (MEP systems and open connectors), MH-130 and MH-131 (rebar hosts, analytical model), MH-140 (assembly marks).

## Not checked yet: model_health_stats

Most rules read one new method of the Revit add-in, `model_health_stats`, which gives all the counts in one fast pass over the model. **The add-in does not have it yet** (it is planned in the add-in's own repository). Until it does, those rules show as "not checked" and only MH-001, MH-002, MH-080 and MH-081 run. The app looks at the add-in's tool list each time, so the rules start to run as soon as an add-in with the method is installed; nothing else needs to change.

## Disciplines

Each discipline profile (**Builder → Disciplines**) has a "Model health (Core BIM pack)" check with its own changes: ARC makes MH-070 (rooms) a blocker; CnS turns on MH-130 and MH-131 and makes MH-091 a blocker; MEP turns on MH-120 and MH-121; Prefab makes MH-080 a blocker and turns on MH-140. The check is off after each change set (a whole-model run is slow on big models), but its changes apply whenever the agent runs the pack in that project.

## Glossary

The pack also adds English and Vietnamese BIM terms (BEP, EIR, CDE, MIDP, TIDP, LOIN …) to the knowledge search, so a question with "kế hoạch thực hiện BIM" also finds "BEP".
