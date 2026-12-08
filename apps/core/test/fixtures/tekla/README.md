# Tekla tool snapshot

`tekla-v1.0.0.tools_snapshot.json` is a copy of a recent known release of the Tekla MCP: a
byte-for-byte copy of `bridge/tools_snapshot.json` from
[`thanhtranarch/t3lab_mcp-tekla`](https://github.com/thanhtranarch/t3lab_mcp-tekla), tag `v1.0.0`
(commit `cd0c4fb`).

- SHA-256: `a36edc99df317882d0294ed797218fded0784f655778f66a06e3d65971e69ff3`
- 23 tools. That repository's CI checks the file against the agent's own tool registry.

It is a contract test for the tool names of the built-in Tekla skills, nothing more:
`apps/core/test/skills.test.ts` checks that those skills name only read tools that exist in it.

It is not what users get. T3Lab installs the newest release of each MCP, with no fixed pin; the
catalogue entry `t3lab-tekla` (`apps/core/src/tools/catalogEntries.ts`) downloads the latest
release. Tekla is not in `addins.lock.json` or `HOST_ADDIN_IDS`.

## Refresh

Refresh the copy when the Tekla MCP adds or renames tools:

1. Check out the newest release tag of `t3lab_mcp-tekla`.
2. Copy its `bridge/tools_snapshot.json` here unchanged as `tekla-v<version>.tools_snapshot.json`
   and delete the old file.
3. Change the file name in `skills.test.ts` and the tag, commit and SHA-256 (`sha256sum`) above.
4. Run `pnpm --filter @t3lab/core exec vitest run skills`. If a tool a skill uses was renamed,
   removed or became a write tool, fix the skill.
