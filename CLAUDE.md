# Notes for AI agents working on this repo

## Commits and pull requests
- Do not add "Generated with Claude Code" (or any "Generated with ..." line) to commit messages, PR titles, PR descriptions or comments.
- Do not add session links (for example `https://claude.ai/code/session_...`) or a `Claude-Session:` trailer to commits or PRs.
- Do not add a `Co-Authored-By: Claude ...` trailer.
- Write commit messages and PR descriptions about the change only.

## Design
- Follow `DESIGN.md` (T3 Lattice) for any UI work. The CSS source of truth is `design/design-system/tokens.css`.

## Repo
- pnpm workspace: `packages/protocol` (shared types), `apps/core` (Node Core), `apps/cli` (`t3lab` CLI for external agents), (the Revit and AutoCAD add-ins live in `thanhtranarch/t3lab_mcp-revit` and `thanhtranarch/t3lab_mcp-cad`; `packages/protocol/src/addins.lock.json` pins their releases), `apps/desktop` (React UI + Tauri shell in `src-tauri`).
- Before tests or typecheck, build the protocol package: `pnpm --filter @t3lab/protocol build`.
- Checks: `pnpm typecheck`, `pnpm test`, `cargo test` in `apps/desktop/src-tauri`.
- Never hard-code model ids; list models from each provider at run time.

## Plans and status
- `ROADMAP.md` is the only file for plans, status and tasks. Update its rows when a task changes state.
- Do not add a new plan, design or research file under `docs/`: add an appendix to `ROADMAP.md`.
