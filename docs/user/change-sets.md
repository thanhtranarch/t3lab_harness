# Change sets: review before anything is written

A **change set** holds the changes an agent wants to make, so that you can look at them first. Nothing in an open set reaches your files or your model until you press **Apply**. **Discard** throws the set away.

**In Auto (the default) and Accept edits you do not press Apply for most changes.** The assistant writes text files at once, and the change set keeps the old text for **Undo**. A Revit, AutoCAD or other host change is previewed and then applied by itself when the preview is clean: no errors and nothing deleted. Otherwise it waits for you. See [Permissions and approvals](permissions-and-approvals.md).

## Where to find it

After a run that changed something, the run summary in the chat has a **Review** button. The change bars in the chat also list the open sets. Press one to open **Change set review** beside the chat. A paired phone with the Approve scope can apply file and Revit change sets too, see [Phone](phone-pairing.md).

## Files

When a file write waits for review (for example from [several agents](several-agents.md), subagents or a weak model), it is **staged**: the new text waits in the change set and the project folder is not touched.

- Each file shows as **New** or **Changed**, with a text diff (changed lines with three lines around them) and the counts of added and removed lines.
- Untick a file to **leave it out**. It is not written.
- **Apply N files** writes the ticked files. Before it writes, the app checks that the file did not change on disk meanwhile: if it did, that file is **Not written: changed on disk**.
- **Apply to a copy...** writes the files into a copy folder instead (by default `<project>/_t3lab-copies/<set id>/`). The project files stay unchanged. It is not offered on a phone.
- **Discard** drops the set.

Model files (`.rvt`, `.rfa`, `.dwg`, `.ifc` and similar) are never copied into a change set. A file larger than 2,000,000 bytes, or one that is not text, is listed, but its old text is not kept, so its write cannot be undone.

You can turn staging off under **Settings → General → Change sets** (**Review file writes before they reach the folder**). It is on by default. When it is off, a write goes to the folder at once, after it asks if the chat's mode asks for it.

### Files an external agent already wrote

An external agent such as Codex writes with its own tools, straight after you allow it. The change set keeps the old text, so the review is **after** the write, not a preview. Each file shows **Written by the agent** and a **Undo** button that puts the old text back. The panel says so in plain words.

## Revit, AutoCAD, SketchUp, Archicad and Tekla

When the add-in or bridge for the program supports it (its status lists a dry run), a change tool is **previewed first**. The program runs the call, records what it would change, and rolls it back. The change set shows the rows: for each object the field and **before → after**, and warnings or errors the program gave.

- A preview shows **Run and rolled back** (the program ran it) or **Computed, not run** (the program worked it out from the current values; warnings only a real run gives are not known yet).
- **Apply** runs the same call once, as **one undo step** in the program. You can undo it there (in AutoCAD, type `U`).
- Apply is only done if the model has not changed since the preview. If it has, the card says why (for example "the model changed since the preview", "the preview is older than 15 minutes", "Revit or the add-in restarted since the preview") and offers **Preview again**.
- A preview is applied **whole**. You cannot leave rows out: to change less, ask the assistant to preview again with fewer objects.
- If the program would roll the change back (it would fail), the set cannot be applied and the errors are listed.
- After Apply, SketchUp, Archicad and Tekla read the change back. Rows that did not land are marked **Failed**. In Revit, the project's checks run after a successful Apply.
- For Archicad and Tekla the program checks only the objects the change touches. Changes elsewhere do not stop Apply.
- **Select in Revit** selects the elements of a row in the open model (Revit).
- Revit also shows a **Guide**: it groups the changes into stops to look at closely (for example deleted elements, new elements, a changed type, elements of another discipline) and routine ones.

Change sets of Revit or AutoCAD that were staged by the old add-ins inside this app can still be read and discarded, but not applied. The message says to make the change again.

If no preview is possible (an older add-in), each change is a direct write instead: it runs or asks as the chat's mode says, one undo step per call. See [Permissions and approvals](permissions-and-approvals.md).

## Two sets that touch the same thing

If another open change set changes the same elements or files, the review says **Also changed in: ...** and asks whether to **Apply anyway**. The other set may then be out of date.

## Export

The change set review can export its rows as CSV, PDF, BCF or XLSX (see [Issues](issues.md)).

## Not tested here

Written from the code and its tests. Applying changes to real Revit, AutoCAD, SketchUp, Archicad or Tekla sessions was not tried for this page: that needs Windows and the programs.
