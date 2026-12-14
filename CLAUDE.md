# Notes for AI agents working on this repo

## Commits and pull requests
- Do not add "Generated with Claude Code" (or any "Generated with ..." line) to commit messages, PR titles, PR descriptions or comments.
- Do not add session links (for example `https://claude.ai/code/session_...`) or a `Claude-Session:` trailer to commits or PRs.
- Do not add a `Co-Authored-By: Claude ...` trailer.
- Write commit messages and PR descriptions about the change only.

## Design
- Follow `DESIGN.md` (T3 Lattice) for any UI work. The source of truth is the T3Lab design system repo (thanhtranarch/t3lab-designsystem); its files the app loads are pinned in `design/t3lab-designsystem/` (tokens.css, harness.css). Never edit those copies: change the design-system repo, then run `node scripts/sync-design-system.mjs <ref>`.

## Repo
- pnpm workspace: `packages/protocol` (shared types), `apps/core` (Node Core), `apps/cli` (`t3lab` CLI for external agents), (the Revit and AutoCAD add-ins live in `thanhtranarch/t3lab_mcp-revit` and `thanhtranarch/t3lab_mcp-cad`; installs take their newest GitHub release; `packages/protocol/src/addins.lock.json` is only the offline fallback), `apps/desktop` (React UI + Tauri shell in `src-tauri`).
- Before tests or typecheck, build the protocol package: `pnpm --filter @t3lab/protocol build`.
- Checks: `pnpm typecheck`, `pnpm test`, `cargo test` in `apps/desktop/src-tauri`.
- Never hard-code model ids; list models from each provider at run time.

## Plans and status
- The folder `roadmap/` is the only place for plans, status and tasks. Start at `roadmap/README.md`.
- When a task changes state, edit only its row in `roadmap/tasks.md` (and add a row to `roadmap/done.md` when it is pushed or merged). Search for an id instead of reading whole files.
- Do not add a new plan, design or research file under `docs/`: add a letter file to `roadmap/` (e.g. `j-<topic>.md`) and a row in the Files table of `roadmap/README.md`.
