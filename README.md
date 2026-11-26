# T3Lab Harness

A Windows desktop app for BIM engineers: chat with AI agents that read PDF drawings, search project knowledge and work on live Revit models. Design docs:

- [docs/architecture.md](docs/architecture.md): stack, processes, protocols, roadmap
- [docs/plugins-and-addins.md](docs/plugins-and-addins.md): plugin/skill system and the Revit add-in builder
- [DESIGN.md](DESIGN.md): the T3 Lattice design system (for people and agents)

## What works now (MVP scaffold)

| Part | Path | State |
|---|---|---|
| Shared types | `packages/protocol` | Provider interface, event envelope, WebSocket API with zod schemas |
| Core | `apps/core` | Local WebSocket API on 127.0.0.1 with a per-start token, SQLite event store (WAL), agent bus, chat runner with cancel, providers: Anthropic (official SDK, models listed from the API), OpenAI and Ollama/LM Studio (OpenAI-compatible), offline mock |
| UI | `apps/desktop/src` | React + Vite on the design tokens: chat with streaming, reasoning, token counts and stop; provider check; other views are placeholders |
| Shell | `apps/desktop/src-tauri` | Tauri 2: starts the Core, passes its port and token to the UI, stores keys in Windows Credential Manager, per-user NSIS installer config |

Not built yet: tools and MCP, the Revit bridge, the drawing viewer, knowledge search, memory, Gemini, the installer packaging of Node and the Core. See the roadmap in `docs/architecture.md` section 12.2.

## Run it

Needs Node 22.13+, pnpm 10 and, for the desktop shell, Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
pnpm install
pnpm --filter @t3lab/protocol build
pnpm --filter @t3lab/core build

# Desktop app (starts the Core itself)
pnpm dev:app

# Or in a browser: Core on a fixed dev port, then the UI
cp .env.example .env          # add keys if you have them
pnpm dev:core                 # ws://127.0.0.1:47321, token "dev"
pnpm dev:web                  # http://127.0.0.1:5173
```

Without any key, choose **Offline mock** in the chat. With Ollama running on this PC, its models appear under **Ollama (this PC)**.

## Check it

```bash
pnpm typecheck
pnpm test                                     # protocol, Core and UI tests
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```
