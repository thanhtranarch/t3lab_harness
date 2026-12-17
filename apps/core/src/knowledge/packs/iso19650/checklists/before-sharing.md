# Checklist: before information moves from WIP to Shared

T3Lab's own checklist, in our words. It is not the text of ISO 19650. `$iso19650-share` runs the checks that T3Lab can run and marks the others for a person.

| Id | Check | How T3Lab checks it |
|---|---|---|
| ISO-SH-01 | Each file to share is named by the project's naming template | `naming.check` on the files (field by field) |
| ISO-SH-02 | Each file carries a status code that belongs to the Shared state, and a revision of the Shared form | `naming.cde` (status and revision fields of the project file) |
| ISO-SH-03 | The model passes the agreed health rules, or the failures are explained | `rules.run` with the Core BIM pack, and the health score |
| ISO-SH-04 | The IFC export meets the IDS files of the project | `ids.check` |
| ISO-SH-05 | The model is checked for clashes with the other disciplines, as the BEP says | A person, or the clash tools |
| ISO-SH-06 | The person responsible (responsibility matrix) has reviewed the content | A person: T3Lab never approves |
| ISO-SH-07 | Nothing is written to a Published or Archived file | T3Lab refuses such writes (CDE states in the project file) |
