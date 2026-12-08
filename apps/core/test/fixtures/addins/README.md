# Add-in tool snapshots

Copies of the add-ins' own `bridge/tools_snapshot.json`, byte for byte. Do not edit them by hand.

File names: `<host>-<tag>-<sha7>.tools_snapshot.json`, where `<sha7>` is the first 7 hex digits of
the SHA-256 of the release asset the copy comes from. The add-in repositories re-publish the same
tag on every merge to main (the assets are replaced), so the tag alone does not name one build.
`scripts/addins-bump.mjs` writes the same names.

| File | Source | SHA-256 of the file |
|---|---|---|
| `revit-v1.0.0-504ff75.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-revit` release `v1.0.0` as re-published 2026-12-08 (asset `T3LabRevitMCP.zip`, SHA-256 `504ff75ddee12d71ce18cd781d777a6ec94000a329d82b0d4f08dec053ff54cd`; same bytes as `main` at `0eae7e82719725418501756386467837ffc64eea`). Review before apply. The fallback in `packages/protocol/src/addins.lock.json`. | `0ceee292fc83b421683a8b055be4a452c467ac9607241321e3ff5454dc1240db` |
| `autocad-v1.0.0-aa05142.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-cad` release `v1.0.0` as re-published 2026-12-08 (asset `T3LabCAD.zip`, SHA-256 `aa05142c7eae64266901c75c102de9c1d5f3431a0a25da6c73123e803e1ff128`; same bytes as `main` at `af1c2aad57cc69eacbe1207dc95e3f8a27b2e093`). Review before apply. The fallback in `packages/protocol/src/addins.lock.json`. | `2afb2ee83f5b0c72e60e87a962976ba3d7499c606708a4b56f189ffd1be0ae1d` |
| `sketchup-v1.0.0-4518799.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-sketchup` release `v1.0.0` as re-published 2026-12-08 (asset `T3LabSketchUp.zip`, SHA-256 `45187991276f916c8c72db91a98bff3d945ce8376425244da12f65918af7839e`; same bytes as `main` at `b8930994b160a585b3ba734ab6598a9fc3a5652c`). Review before apply over MCP. | `990971076193f05663d14f70882fd8594793c69e60b80c78023efb758c6badb7` |
| `archicad-v1.0.0-b52553c.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-archicad` release `v1.0.0` as re-published 2026-12-08 (asset `T3LabArchicad.zip`, SHA-256 `b52553c27d4c930a0a3a1d8d4be331c9378e66162929869529b3577de5187f5a`; same bytes as `main` at `3861b96c79e60c897cdd67a660cbb24b04888b9f`). Review before apply over MCP. | `68f551268615961cc83a04d20994410f2d74236c7d1cbca4623bb8c7c3e35af6` |
| `tekla-v1.0.0-b43d885.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-tekla` release `v1.0.0` as re-published 2026-12-08 (asset `T3LabTekla.zip`, SHA-256 `b43d885a1166540c9e442381a9118ed2006235d9c9c2a28533880579f8967acd`; same bytes as `main` at `15c4873a2e4eb1baa411930ca6d7032dd54d0d05`). Review before apply over MCP. | `1d3a343f6530354effa803715b37fd8cdadc035cfde4d3e50a0410c81d2935bc` |
| `revit-v1.0.0-3e7c5c2.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-revit` release `v1.0.0` as first published (asset SHA-256 `3e7c5c2ec303dac673bbaeaebbc9f3a8de554b8f3f6b1fe1a5494f55d800b19a`): before review before apply (no `preview_token`). Kept to check that such an add-in stays on direct writes that ask. | `73922c7f169e9d69c5b943ae30dc35bfd65410b56737827c3e10108a7209601b` |
| `autocad-v1.0.0-357900a.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-cad` release `v1.0.0` as first published (asset SHA-256 `357900a2cd5c12ec7c55703d7aeceecbe800a47648eed267d2d97e522e6ecee4`): before review before apply. Kept for the same check. | `f7d9379e8ece7057eaf10897b2068901c534b6b678d70ca496efa605440ca7cc` |

`test/hostContract.test.ts` checks the Harness against these files, including the SHA-256 in the
last column. SketchUp, Archicad and Tekla are not in the lock (their catalogue entries install the
newest release); their rows are a contract test of a known release only. `../tekla/` keeps the
older Tekla copy that `test/skills.test.ts` uses.
