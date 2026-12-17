# Import Model Checker check sets

If your company already checks Revit models with Autodesk Model Checker, T3Lab can read your check sets (the XML files made with the Model Checker Configurator) and turn the checks it understands into T3Lab rules. The rules then run with the other rule packs: same results, health score, issues and scheduled checks.

T3Lab ships no Autodesk check set. Only a file you own and put in the project folder is read.

## Import a check set

Put the `.xml` check set in the project folder. In a chat of the project, type `$model-checker-import` with the file's path (or ask "import our Model Checker checks from standards/Checks.xml"). The agent:

1. reads the file and shows the import report (`rules.import_preview`); nothing is written yet;
2. asks whether to import. When you approve, it writes a project knowledge pack to `.t3lab/packs/mc-<file name>/` (`rules.import`): `pack.json` and `rules.json`;
3. when a Revit model is open, runs the new pack (`rules.run`) and offers to file the failures as issues.

Each rule keeps the file's SHA-256 and the check's heading, section and name, so `rules.explain` shows where it came from. A check marked **Required** becomes a major rule, the others minor. A check that is not ticked in the file is imported switched off.

## The import report

Every check in the file is listed as one of:

- **mapped**: the rule tests the same thing;
- **mapped with a difference**, with what differs. For example, a category T3Lab does not know by its Revit id is kept as written; check that the add-in reads it. A check with only a category and "fail when elements match" fails when any element of the category exists;
- **not mapped**, with why.

What maps today:

| Check | Rule |
|---|---|
| One or more included categories, "fail when elements match", one parameter condition (equal, not equal, greater than, less than, contains, does not contain, begins with, ends with, wildcard, has a value, has no value) | Count of the elements that match must be 0 |
| Included categories, "fail when elements match", no parameter condition | No element of the category may exist |
| Included categories, "fail when no elements match" | At least one element must exist |

What is not mapped: filters combined with **Or**, excluded categories, filters on families, types, worksets, phases or API properties, more than one parameter condition in one check, and count or list checks that have no pass or fail. **Checks that are not mapped are not run by T3Lab**: keep running them in Model Checker.

## Limits

- The Model Checker XML format is not a published standard. The importer was written from the format as we know it and tested on T3Lab's own sample file, not yet on a real company check set. If your file gives "no checks found" or many checks not mapped, please report it with a sample file you are allowed to share.
- Units are not converted: a number condition compares the number in the file with the value the add-in reads. Check the first results of a condition on a length, area or angle.
- An imported pack is a draft. Read the report before you rely on it.
