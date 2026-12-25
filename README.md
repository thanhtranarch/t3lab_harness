# T3Lab Harness

A desktop app for BIM engineers. You chat with AI agents that read PDF drawings, search project
knowledge and work on live Revit, AutoCAD, SketchUp, Archicad and Tekla models. Every write is
shown for review before it happens.

- **Version:** 0.2.1-beta.4 in this repository, a beta that has no tag and no published installer yet. The newest published build is the pre-release `v0.2.1-beta.3`. There is no stable release yet ([CHANGELOG.md](CHANGELOG.md))
- **Try it in the browser:** [harness.t3lab.space](https://harness.t3lab.space) has a demo with sample data, the download and the user guide
- **Platforms:** Windows 10/11. macOS (Apple silicon) and Linux can be built from the source; the current release has no files for them
- **Builds are unsigned:** Edge or Windows SmartScreen may warn about the downloaded installer; the command below downloads it without the browser and checks its SHA-256
- **Status and plans:** [roadmap/](roadmap/README.md) is the one place for what is done, what is next and what the owner must decide. What is planned but not built is listed under [Planned, not built yet](#planned-not-built-yet)

## Install

Windows, in PowerShell (no admin rights):

```powershell
$env:T3LAB_VERSION='0.2.1-beta.4'; irm https://harness.t3lab.space/install.ps1 | iex
```

[harness.t3lab.space/app](https://harness.t3lab.space/app) always shows this command for the newest version, and a button that downloads the installer. Without `T3LAB_VERSION` the script on `main` takes the newest stable release, or the newest beta while there is no stable one; it reads that from the site's `/release.json`, which exists once this version of the site is deployed. Until the tag `v0.2.1-beta.4` is published, the command above finds no installer: use `0.2.1-beta.3`, the newest published build.

The app then keeps itself up to date: it downloads a newer version in the background and shows **Restart to update**. Options, the plain installer, SmartScreen, the beta channel, the portable build, macOS and Linux are in [Install and update](docs/user/install-and-update.md).

If the app or the page does not connect, **Check set-up** in the tray menu lists what is wrong on this PC (the Core, its port, the pairing, start at sign-in, Node, free disk) with one button for each fix: [Diagnostics](docs/user/diagnostics.md#check-set-up). It is not yet tried on a real Windows PC.

## What it does

This describes the `main` branch. What is newer than the current beta is under *Unreleased* in the [changelog](CHANGELOG.md).

| Area | What you get | Read more |
|---|---|---|
| **Chat and models** | Streaming chat with cloud providers (Anthropic, OpenAI, Gemini, Bedrock, Vertex, Azure), local servers (Ollama, llama.cpp, vLLM, LM Studio) and an offline mock. Auto model switches models per message to save tokens. `/` commands, `@` mentions, `$` skills, file attachments. Stop an answer at any time, also one that went quiet, **Retry** a failed one, edit the last message, and go to any project, chat or view with Ctrl+K. | [Chat](docs/user/chat.md), [Models and providers](docs/user/models-and-providers.md), [Local model](docs/user/local-model.md) |
| **Several agents in one chat** | Up to four agents on one message: Ask each, Compare, Lead decides or Pipeline. Only one of them may write, except in Compare; what it changes with T3Lab's tools waits for your review. | [Several agents](docs/user/several-agents.md) |
| **Project assistant (Today)** | Mail, Teams, To Do, Planner, meeting transcripts you drop in and other task sources become cards by zone and discipline, with due dates, a morning brief and a weekly digest. Search, quick filters and one list across projects; a task can be edited, pinned and noted, and closes when its source says it is done. It reads and suggests; it sends nothing. | [Project assistant](docs/user/project-assistant.md), [Microsoft 365](docs/user/microsoft-365.md) |
| **BIM hosts** | The T3Lab MCP add-ins for Revit and AutoCAD install with one click (newest GitHub release). SketchUp, Archicad and Tekla MCP servers come from the catalogue. Any other MCP server can be added under Connections → Apps & MCP → MCP servers. | [Plugins and add-ins](docs/plugins-and-addins.md) |
| **Drawings and knowledge** | PDF sheet viewer and drawing register, OCR of scanned sheets, title blocks and handwriting. Knowledge bases with hybrid search, rerank and inline citations. Excel and Word files in the chat. Scanned tables are reviewed, then exported to one Excel file. | [Drawing-set skills](docs/user/drawing-set-skills.md) |
| **Review before apply** | Writes to files and to host models are staged as change sets with a dry run, then applied or discarded. In a parallel run, Codex and Claude Code ask before each edit of their own, which cannot be staged; an agent that reads only is refused. Risk classes, permission rules, checks after each change set and an audit log of who did what. | [Change sets](docs/user/change-sets.md), [Permissions](docs/user/permissions-and-approvals.md), [Audit log](docs/user/audit-log.md) |
| **Agent teams** | Save a team with a lead and members. In a team chat the lead hands work to the members, you can change the lead, and you see each member's status. A planner chat drafts a plan and a team; nothing runs until you accept it. | [Agent teams](docs/user/agent-teams.md), [Agents](docs/user/agents.md) |
| **Other agents** | Subagents (what they, and the agents they start, change with T3Lab's tools waits for your review), external agents (Claude Code, Codex) over ACP, agents calling each other through the Hub, and A2A in both directions (off by default). **Connect** adds the T3Lab tools to 14 other AI apps, such as Claude Desktop, Codex, Cursor and VS Code. | [Agents](docs/user/agents.md), [Use T3Lab from other apps](docs/user/t3lab-cli.md) |
| **Issues and checks** | Issue board with owners, disciplines and due dates; reports as CSV, PDF, BCF and XLSX; BCF 2.1/3.0 import. Model health, IDS and ISO 19650 naming checks. Scheduled checks with questions you answer later. One Inbox for approvals, questions and unseen runs. | [Issues](docs/user/issues.md), [Model health](docs/user/model-health.md), [IDS](docs/user/ids.md), [Naming and CDE](docs/user/naming-and-cde.md), [Scheduled checks](docs/user/scheduled-checks.md) |
| **Artifacts** | An agent can make a report, table, chart, diagram, small page or script as an artifact with versions, shown in a panel beside the chat. | [Artifacts](docs/user/artifacts.md) |
| **Improve the harness** | A model reads the eval runs that went wrong and proposes better instructions and tool guidance, with evidence. Nothing changes until you press **Apply**. | [Improve the harness](docs/user/improve-harness.md) |
| **Desktop control** | Windows, off by default: an agent can see the screen and, when you allow it, use the mouse and keyboard for programs with no other tool. It asks before every session. | [Desktop control](docs/user/desktop-control.md) |
| **Phone and web** | Pair a phone or tablet over Wi-Fi or Tailscale and use chats, approvals and teams from it. Desktop remote lets web chats (claude.ai, ChatGPT, Gemini) use one project's tools, off and read-only by default. | [Phone pairing](docs/user/phone-pairing.md), [Desktop remote](docs/user/web-chats.md) |
| **Projects** | Project folder and instructions, `.t3lab/project.json` defaults, memories, `t3lab://` prompt links, team sync through a shared folder, and skills or memories offered to the team lead. | [Project file](docs/user/project-file.md), [Team learning](docs/user/team-learning.md), [Prompt links](docs/user/prompt-links.md) |
| **CLI** | The `t3lab` CLI lets external agents use the Harness tools; CLI mode with Code Mode saves tokens. | [t3lab CLI](docs/user/t3lab-cli.md) |
| **Features** | **Settings → Features** has one switch for each function. Off takes the function out of the menus, the Core refuses its calls, and nothing is deleted. IT policy can lock a switch; the page shows why. On this branch, not merged or released, and seen with a test Core and the demo only. Background work stops too, parts of Today and each source have a switch, and a project file can turn the assistant and scheduled checks off for one project. With a team roles file, a role or the team's Owner can lock a switch. IT can turn off every function in the policy file. | [Features](docs/user/features.md) |
| **IT deployment** | Machine policy file (with the Microsoft 365 and Autodesk sign-in apps), per-machine MSI, proxy and TLS settings, offline pack. | [IT deployment](docs/it-deployment.md) |

Start with the [user guide](docs/user/README.md). The long feature notes that used to be in this
file are in [docs/features.md](docs/features.md).

## Planned, not built yet

These are plans of 2026-12-24 and 2026-12-25. None of them is in the app today, and none was tried on a real PC, Mac or company tenant.

| Plan | What it is about | What is true today |
|---|---|---|
| [Install and connect with one click](roadmap/ah-one-click-install.md) | Fewer clicks from the site to a connected app; a release index on the site; an **Install as app** button; later a Microsoft Store route | You install with the command above or the installer from [harness.t3lab.space/app](https://harness.t3lab.space/app). Builds are unsigned, so Edge or SmartScreen may warn. There is no Store listing and no published Mac build. Wave 1 (ask for the browser's permission after the click, the release index, the **Save** step, **Install as app**, the Mac notice, the IT page) is built on the branch `claude/one-click-install-wave-1` and not merged or deployed; it was tested with a faked browser permission and fake servers, not on a Windows PC or a Mac |
| [Connect Microsoft 365 with one press](roadmap/ai-one-click-connect.md) | One T3Lab sign-in app, one approval link for each company's IT, one **Connect** button per user, no key to paste | Sign-in needs an app id from your IT (policy file or Settings): see [Microsoft 365](docs/user/microsoft-365.md). Draft PR [#227](https://github.com/thanhtranarch/t3lab_harness/pull/227) is the first step and is not merged. On branch `claude/microsoft-one-connect`, not merged either: one **Connect** button, an **Ask IT** card with the approval link for a company's IT, and a page for IT. T3Lab's own sign-in app is not registered yet, and none of this ran against a real company tenant |
| [Roles in a team](roadmap/aj-roles.md) | Owner, Lead, Member, Viewer and Agent, kept in the Team folder. On a PC the user owns, roles are for governance and the audit log, not a security lock | The Core reads `roles/roles.json` and applies the limits: Leads and Owners publish, others follow, a Viewer only reads. Without the file nothing changes. A role chip, Settings → Team → People (only the Owner changes it) and a lock on the main actions show it; no **Ask lead** button yet. A project file can narrow a role for one project (`people`), connector rows show Read, Propose or Apply, and Settings → Activity lists who did what with a Role column |
| [UI review](roadmap/ak-ui-review.md) | 15 small fixes to screens (narrow windows, empty pages, the web shell's first screen) | The first 7 are built on the branch `claude/ui-review-wave-1` and not merged or released; they were seen in the demo UI only. The other 8 are not started |
| [Feature switches, task cards and the assistant](roadmap/al-tasks-assistant-switches.md) | Task cards you can edit, close once, filter and make from a chat. An ask box and a reply draft in Today. The Features page (see above) is the first step of this plan | The first wave is built on the branch `claude/feature-switches-core` and not merged: the Features page, the Core's refusal, the assistant really off, hiding, and sample data for the whole assistant in the demo. On the branch `claude/today-task-cards`, not merged: cards you can edit, pin, move and note, a card that closes when its source says done, Done with its issue, search and quick filters, all projects and first-run steps, seen with tests and the demo only. On the branch `claude/assistant-chat-and-ask`, not merged: a task from a chat (it always asks first), the ask box in Today, the reply draft with Make issue and Make task, and "Why here" in the app's language, seen with tests and the demo only. Not checked on a real PC, phone or tenant |

The order of work and what only the owner can do are on the [roadmap board](roadmap/README.md).

## Repository

| Path | What it is |
|---|---|
| `packages/protocol` | Shared types: provider interface, events, WebSocket API with zod schemas |
| `packages/assistant-core` | Rules of the project assistant (zones, disciplines, tasks) |
| `apps/core` | Node Core: local WebSocket API (127.0.0.1, per-start token), SQLite event store, agent loop, tools, Hub, teams, planner |
| `apps/desktop` | React UI (`src`) and the Tauri 2 shell (`src-tauri`) |
| `apps/cli` | The `t3lab` CLI for external agents |
| `apps/knowledge-py` | Python worker: OCR, embeddings, CAD and IFC formats |
| `apps/site` | Product site; `pnpm build:web` builds it with the demo and the user guide for harness.t3lab.space |
| `evals/bim` | BIM eval set |
| `roadmap/` | Plans, status, tasks and decisions |

The Revit and AutoCAD add-ins and the SketchUp, Archicad and Tekla servers live in
[t3lab_mcp](https://github.com/thanhtranarch/t3lab_mcp). They also install and work without the Harness.

## Run it (development)

Needs Node 22.13+, pnpm 10 and, for the desktop shell, Rust and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
pnpm install
pnpm --filter @t3lab/protocol build
pnpm --filter @t3lab/core build

# Desktop app (starts the Core itself)
pnpm dev:app

# Or in a browser: the Core on a fixed dev port, then the UI
cp .env.example .env          # add keys if you have them
pnpm dev:core                 # ws://127.0.0.1:47321, token "dev"
pnpm dev:web                  # http://127.0.0.1:5173
```

- Without any key, choose **Offline mock** in the chat.
- With Ollama running, its models appear under **Ollama (this PC)**.
- `pnpm dev:core` stops when its stdin closes; run it in a terminal, not detached.

## Build the Windows installer

```powershell
pwsh -File scripts/build-windows.ps1            # add -Portable or -Msi as needed
```

It checks the tools first and prints where the setup.exe is. The installer is per user (no admin)
and ships its own Node runtime. Releases, updates, macOS and Linux builds:
[docs/release.md](docs/release.md). If the installed window stays empty, see
"If the window stays empty or black" in [docs/features.md](docs/features.md).

## Check it

```bash
pnpm --filter @t3lab/protocol build
pnpm typecheck
pnpm test
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

CI (`.github/workflows/ci.yml`) runs these on Linux, the Core tests on Windows and the Python worker tests, and builds an unsigned Windows installer. The Mac job runs only when CI is started by hand.

## Docs

| Doc | For |
|---|---|
| [docs/user/README.md](docs/user/README.md) | Using the app |
| [docs/architecture.md](docs/architecture.md) | Stack, processes, protocols |
| [docs/plugins-and-addins.md](docs/plugins-and-addins.md) | Plugins, skills and the host add-ins |
| [docs/it-deployment.md](docs/it-deployment.md) | Policy file, MSI, network settings |
| [docs/release.md](docs/release.md) | Versions, releases, hosting, updates |
| [DESIGN.md](DESIGN.md) | The T3 Lattice design system |
| [roadmap/README.md](roadmap/README.md) | Status, plans, tasks, decisions |
| [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md) | Rules for AI agents working on this repo |

## License

[GNU General Public License v3.0 or later](LICENSE) (`GPL-3.0-or-later`).

Copyright © 2026 T3Lab. Third-party software shipped with the app and the parts it downloads keep their own licences: see `THIRD_PARTY_NOTICES.txt` in the install folder, or Settings → About → Licences (built by `node scripts/third-party.mjs`).
