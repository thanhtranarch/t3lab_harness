# Add-in tool snapshots

Copies of the add-ins' own `bridge/tools_snapshot.json`, byte for byte. Do not edit them by hand.

| File | Source |
|---|---|
| `revit-v1.0.0.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-revit` release `v1.0.0` (the fallback in `packages/protocol/src/addins.lock.json`) |
| `autocad-v1.0.0.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-cad` release `v1.0.0` (the fallback in `packages/protocol/src/addins.lock.json`) |
| `revit-r01-5057a38.tools_snapshot.json` | from unreleased branch claude/revit-r01-preview-token, commit 5057a38 (`5057a389d13e8ba19820245704970667a1850c6b`, PR #9 of `thanhtranarch/t3lab_mcp-revit`): review before apply (`dry_run` and `preview_token`, `docs/review-before-apply.md` in that repository). SHA-256 `6b098f054f74f9567be1714e4c90931ea3663bc0cb946265b47cf156325e03be`. Not a release: no tag has it yet, so the lock file does not name it. |

`test/hostContract.test.ts` checks the Harness against these files. When the review-before-apply
add-in is released, `scripts/addins-bump.mjs` adds the release's own snapshot (`revit-<tag>…`);
then replace the R01 file and this row with it.
