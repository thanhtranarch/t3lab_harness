# Notes for AI agents working on this repo

## Commits and pull requests
- Do not add "Generated with ..." lines, session links or Co-Authored-By trailers to commits, PR titles, PR descriptions or comments.
- Write commit messages and PR descriptions about the change only.
- One feature per branch and per draft PR. Never push to main, never merge.

## Design
- Follow DESIGN.md (T3 Lattice) for any UI work. The source of truth is the T3Lab design system repo (thanhtranarch/t3lab-designsystem); its files the app loads are pinned in design/t3lab-designsystem/ (tokens.css, harness.css). Never edit those copies: change the design-system repo, then run node scripts/sync-design-system.mjs <ref>.
- Every UI string goes into apps/desktop/src/i18n/en.ts AND vi.ts (follow i18n/GLOSSARY.md).

## Repo
- pnpm workspace: packages/protocol (shared types), packages/assistant-core (shared code of the BIM assistant), apps/core (Node Core), apps/cli (t3lab CLI for external agents), (the Revit and AutoCAD add-ins live in thanhtranarch/t3lab_mcp-revit and t3lab_mcp-cad; installs take their newest GitHub release; packages/protocol/src/addins.lock.json is only the offline fallback), apps/desktop (React UI + Tauri shell in src-tauri), evals/bim (offline BIM eval set).
- The plan, the status and every task are in the folder roadmap/, the only place for plans. Read roadmap/README.md and the task card your task links to (find it with grep on the task id) before coding. How the product is built is in docs/architecture.md.
- Before tests or typecheck, build the protocol package: pnpm --filter @t3lab/protocol build.
- Checks that must pass before a PR: pnpm typecheck, pnpm test, and cargo test in apps/desktop/src-tauri.
- Never hard-code model ids; list models from each provider at run time.
- Never weaken a test, a budget or an eval answer to make something pass.
- When a task changes state, edit only its row in roadmap/tasks.md (add a row to roadmap/done.md when it is pushed or merged) and, when a feature is done, CHANGELOG.md (section [Unreleased]). New plans, designs and research for planned work go into roadmap/ as a new letter file, never into a new file under docs/.
- If the docs are unclear or a decision is needed, stop and ask instead of guessing.
