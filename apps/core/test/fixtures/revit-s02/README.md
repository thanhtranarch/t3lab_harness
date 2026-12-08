# Revit add-in tool snapshot from the unreleased S02 branch

`tools_snapshot.json` is an unchanged copy of `bridge/tools_snapshot.json` from
`thanhtranarch/t3lab_mcp-revit`, branch `claude/revit-s02-sections` (PR #8), commit
`088fee43effb5bda7f4b4c551d4bafc914a67702` ("create_view: section, interior elevation and callout
kinds"). SHA-256 of the copy: `430cc8f8fc81e84ab06a9892d064332443ba99ae3eec3d733f63aca1ea8dbbc3`.

That branch is **not released**: it has no tag, so `packages/protocol/src/addins.lock.json` does not
pin it and this file is not under `fixtures/addins/` (those are copies of pinned releases). It is the
1.0.0 tool list with one change: `create_view` gains the kinds `section`, `elevation` and `callout`
and their arguments.

Used by `apps/core/test/skillTools.test.ts` (roadmap task S03): every `revit.create_view` kind and
argument a built-in skill names must exist here, and a skill that uses a kind the pinned release
lacks must also say what to do when the installed add-in does not list it.

When a release with these kinds is pinned, the guard test checks the pinned snapshot as well; this
copy can then be removed and the test pointed at the pinned fixture.
