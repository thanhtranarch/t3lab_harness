# Notes for AI agents working on this repo

## Commits and pull requests
- Do not add "Generated with ..." lines, session links or Co-Authored-By trailers to commits, PR titles, PR descriptions or comments.
- Write commit messages and PR descriptions about the change only.
- One feature per branch and per draft PR. Never push to main, never merge.

## Design
- Follow DESIGN.md (T3 Lattice) for any UI work. The CSS source of truth is design/design-system/tokens.css.
- Every UI string goes into apps/desktop/src/i18n/en.ts AND vi.ts (follow i18n/GLOSSARY.md).

## Repo
- pnpm workspace: packages/protocol (shared types), apps/core (Node Core), apps/cli (t3lab CLI for external agents), (the Revit and AutoCAD add-ins live in thanhtranarch/t3lab_mcp-revit and t3lab_mcp-cad; packages/protocol/src/addins.lock.json pins their releases), apps/desktop (React UI + Tauri shell in src-tauri), evals/bim (offline BIM eval set).
- The plan and status are in docs/architecture.md (section 12, "v1" and "v2", and the status table). Read the sections a task links to before coding.
- Before tests or typecheck, build the protocol package: pnpm --filter @t3lab/protocol build.
- Checks that must pass before a PR: pnpm typecheck, pnpm test, and cargo test in apps/desktop/src-tauri.
- Never hard-code model ids; list models from each provider at run time.
- Never weaken a test, a budget or an eval answer to make something pass.
- When a feature is done, update docs/architecture.md (status table and "Not done") and CHANGELOG.md (section [Unreleased]).
- If the docs are unclear or a decision is needed, stop and ask instead of guessing.
