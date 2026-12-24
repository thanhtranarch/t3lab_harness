# Add-in tool snapshots

Copies of the add-ins' own `bridge/tools_snapshot.json`, byte for byte. Do not edit them by hand.

File names: `<host>-<tag>-<sha7>.tools_snapshot.json`, where `<sha7>` is the first 7 hex digits of
the SHA-256 of the release asset the copy comes from. A run started by hand can replace the
assets of a tag, so the tag alone does not name one build.
`scripts/addins-bump.mjs` writes the same names.

| File | Source | SHA-256 of the file |
|---|---|---|
| `revit-v1.3.0-1cb046d.tools_snapshot.json` | `thanhtranarch/t3lab_mcp` release `v1.3.0` (asset `T3LabRevitMCP.zip`, SHA-256 `1cb046d0d9c0f5f1a2b6bd36e7102e838f373cb36142aeee549d819e952d89e2`). Review before apply. The fallback in `packages/protocol/src/addins.lock.json`. | `c57c954c4e645ed0a6e3e7fe0f3cef268584796af271b6b2733c502e74677510` |
| `autocad-v1.3.0-5b8361b.tools_snapshot.json` | `thanhtranarch/t3lab_mcp` release `v1.3.0` (asset `T3LabCAD.zip`, SHA-256 `5b8361be2b9f06c1ca101d332bd3775038602ab0d5b7749c1cebe072138ecdd0`). Review before apply. The fallback in `packages/protocol/src/addins.lock.json`. | `2afb2ee83f5b0c72e60e87a962976ba3d7499c606708a4b56f189ffd1be0ae1d` |
| `sketchup-v1.3.0-9eca4d3.tools_snapshot.json` | `thanhtranarch/t3lab_mcp` release `v1.3.0` (asset `T3LabSketchUp.zip`, SHA-256 `9eca4d3a32301c811cab9d2b51a8410d1bc9c7e8ee749b8c220661cda3b0c4e2`). Review before apply over MCP. | `990971076193f05663d14f70882fd8594793c69e60b80c78023efb758c6badb7` |
| `archicad-v1.3.0-4b67694.tools_snapshot.json` | `thanhtranarch/t3lab_mcp` release `v1.3.0` (asset `T3LabArchicad.zip`, SHA-256 `4b67694a92437930e2e2880322a065ba8c1046e473fae0bdb7b0439f3719ff9e`). Review before apply over MCP. | `68f551268615961cc83a04d20994410f2d74236c7d1cbca4623bb8c7c3e35af6` |
| `tekla-v1.3.0-fa4f769.tools_snapshot.json` | `thanhtranarch/t3lab_mcp` release `v1.3.0` (asset `T3LabTekla.zip`, SHA-256 `fa4f769cb9de889fc3efc50ab6f72e6e1130fe599cff06b5ba4683947874ecb7`). Review before apply over MCP. | `1d3a343f6530354effa803715b37fd8cdadc035cfde4d3e50a0410c81d2935bc` |
| `revit-v1.0.0-3e7c5c2.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-revit` release `v1.0.0` as first published (asset SHA-256 `3e7c5c2ec303dac673bbaeaebbc9f3a8de554b8f3f6b1fe1a5494f55d800b19a`): before review before apply (no `preview_token`). Kept to check that such an add-in stays on direct writes that ask. | `73922c7f169e9d69c5b943ae30dc35bfd65410b56737827c3e10108a7209601b` |
| `autocad-v1.0.0-357900a.tools_snapshot.json` | `thanhtranarch/t3lab_mcp-cad` release `v1.0.0` as first published (asset SHA-256 `357900a2cd5c12ec7c55703d7aeceecbe800a47648eed267d2d97e522e6ecee4`): before review before apply. Kept for the same check. | `f7d9379e8ece7057eaf10897b2068901c534b6b678d70ca496efa605440ca7cc` |

`test/hostContract.test.ts` checks the Harness against these files, including the SHA-256 in the
last column. SketchUp, Archicad and Tekla are not in the lock (their catalogue entries install the
newest release); their rows are a contract test of a known release only. `../tekla/` keeps the
older Tekla copy that `test/skills.test.ts` uses.
