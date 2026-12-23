# IDS: information requirements on IFC models

An IDS (Information Delivery Specification, a buildingSMART standard) is an XML file that lists what a model must contain: "every wall has a fire rating", "external walls are EI60 or EI90", "every space is part of a storey". Clients and BIM managers send IDS files with their requirements; many BIM tools can read them.

T3Lab reads IDS 1.0 files, checks IFC exports with them, turns them into rules for the open Revit model, and writes new IDS files from your own requirements. Checking changes nothing in your model or files.

To check IFC files, turn on **CAD/IFC formats** in Connections → Apps & MCP, Knowledge worker (a one-time download). Reading and writing IDS files does not need it.

## Check an IFC export

Put the `.ids` file and the `.ifc` export in the project folder. In a chat of the project, type `$ids-check` with the two paths (or ask "check Model.ifc against the client's IDS"). The agent:

1. reads the IDS (`ids.read`) and says what it holds;
2. checks the IFC file (`ids.check`) and answers with how many specifications **pass**, **fail**, are **not checked** or **skipped**, and a table of the failed ones with how many elements fail;
3. offers to file the failures as issues (`ids.file_issues`). Each failed specification becomes one issue with the IFC GlobalIds of the failing elements, so the BCF export opens them in a viewer. Checking again updates the same issues; a specification that passes now resolves its issue.

- **Not checked** is never a pass: the specification uses something the checker does not support yet (see below).
- **Skipped** means the specification is for another IFC version than the file.
- Lengths, areas and volumes are compared in metres, square metres and cubic metres, as IDS 1.0 says, whatever unit the IFC file uses.

## Use an IDS on the open Revit model

Ask "turn the client's IDS into Revit rules" (`ids.to_revit`). T3Lab maps each IFC class to a Revit category (IfcWall to Walls, IfcDoor to Doors …) and each IFC property to a Revit parameter (FireRating to Fire Rating …), and makes rules the Revit rule engine runs. The answer lists **every** requirement as:

- **mapped**;
- **mapped with a difference**, with what differs. For example: an applicability filter such as "only external walls" is not applied, so the rule checks every wall; or a property has no known Revit parameter, so T3Lab assumes a parameter with the same name. Give your own names with `parameters`, for example `{"Pset_WallCommon.AcousticRating": "Acoustic Rating"}`;
- **not mapped**, with why: number ranges, optional and prohibited requirements, classification, material and part-of requirements, and IFC classes without a category in the table. Check those on an IFC export.

The rules come as a rule pack (JSON). Save it in the project's `.t3lab/packs/` folder to run it with `rules.run`, like any pack.

## Write an IDS

Ask "write an IDS from this table" with a table of element, property, value and stage, or "write an IDS from the rules of pack X" (`ids.write`). The element can be an IFC class (IfcDoor) or a Revit category (Doors); the property is `Pset.Name`, or just the name (then the element's common property set is used, for example `Pset_DoorCommon`). A value can be one value or a list of allowed values. Rows or rules that have no IDS form are listed, not written.

Before the file is written, T3Lab checks it against the structure of IDS 1.0 (required parts, IFC version names, upper-case IFC classes, value forms). The file goes into the project folder: in **Auto** (the default) and **Accept edits** it is written at once and you can Undo it; when your organization's policy sets **Ask**, it waits in the change set until you press Apply.

## What the checker supports

T3Lab's own IDS checker, written from the published IDS 1.0 documentation, runs on your PC in the knowledge worker. It supports:

- facets: entity (with predefined type), attribute, property (property sets and quantity sets, with data type), classification, material and part of (aggregation, spatial containment, nesting);
- values: a single value, a list, patterns, number ranges and text lengths;
- how many elements must or must not exist (minOccurs / maxOccurs).

It does not yet support other part-of relations (voids, fills), attribute names given as patterns, or patterns that Python's regular expressions read differently from XML Schema. Those are reported as not checked. It has been tested on T3Lab's own test files, not yet on the buildingSMART test suite or on real project files, so treat a result that surprises you with care and say so to us.

The IDS standard and its schema are © buildingSMART International (CC BY-ND 4.0). T3Lab does not ship their files; the checker, the writer and the test files are T3Lab's own.
