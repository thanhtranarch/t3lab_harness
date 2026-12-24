# Appendix AG — One repository, one installer and one server for the T3Lab MCPs

Owner request, 2026-12-24: try putting the MCP packages in one repository, and make installing them
and setting them up for each AI app easier. The example was OmniBridge MCP (one install command, one
server for every CAD app). Status of each card is in [tasks.md](tasks.md) (ids MR01–MR08).

## AG.1 Verdict

**Yes, one repository is better**, for the five T3Lab MCPs (Revit, AutoCAD, SketchUp, Archicad, Tekla).
But for the user the repository is the small part. What the user feels is **one installer** (AG.4) and
**one server entry** (AG.5). The Harness stays in its own repository.

**Must (owner, 2026-12-24): people can install and use the MCPs without the Harness.** The installer, the
updates, the connection to the AI apps and the server come from the MCP repository alone and never ask for the
Harness, nor for T3Lab in Revit. The Harness is an extra on top. This comes right after the move (MR05, MR06).

## AG.2 What was measured (2026-12-24, `main` of each repository)

| Fact | Number |
|---|---|
| Files that are the same, byte for byte, in all 5 repositories | 10 (5,870 lines each time) |
| Lines in the 5 repositories, before → after sharing those 10 files | 101,811 → 78,331 (−23,480) |
| `register_mcp.py` (about 1,009 lines, five copies) | Differs only in the server name, the old names and the comments on them |
| C# in Revit and AutoCAD, after the product name | `CursorLayout`, `T3Style` the same; `Conductor`, `Json`, `Log`, `Server`, `Auth` differ in 2–10 lines |
| Releases | All five carry the tags v1.2.2, v1.2.3 and v1.2.4: they are already released together |
| Tools listed by the five add-ins | 224 (68 + 68 + 40 + 25 + 23), 250,000 characters of JSON, roughly 60,000 tokens (at 4 characters a token) |
| Server entries when all five are installed | 5 in each AI app |
| Ways to install | 4: `irm` on `main` (Revit), `irm` on the release (Tekla), `git clone` and a script (SketchUp, Archicad), .NET SDK build (AutoCAD) |
| Without the Harness today | All five can be installed, one repository at a time. AutoCAD is the hard one: its script needs the .NET 10 SDK, or T3Lab MCP Control inside Revit, and by itself it registers Claude Desktop only |
| AI apps set up | 9 by the add-ins, 14 by the Harness; two separate lists that had drifted apart (AG.6) |

**Trial.** The five repositories were put in one folder (`shared/` + `hosts/<id>/`), and a script
assembled each host again. All five assembled trees were identical to the originals. Every Python test
and bridge smoke test passed, the same as before. The SketchUp and Archicad packages had the same
content. **Not tried:** the .NET builds and packages of Revit, AutoCAD and Tekla (no .NET SDK there),
the Ruby tests, and any real host program or Windows PC.

## AG.3 The repository: `t3lab_mcp`

```text
t3lab_mcp/
  VERSION                 one version for all
  install.ps1             one installer (AG.4)
  INSTALL_FOR_AI.md       what an AI agent follows; one file for all five
  clients.json            the AI apps: where each keeps its config, and its shape (AG.6)
  shared/                 bridge base, register, update, settings, agent bar, shared tests
  shared-cs/              Conductor, Json, Log, Server, CursorLayout, T3Style (linked source files)
  hosts/revit|autocad|sketchup|archicad|tekla/
  tools/stage.py          puts shared/ and hosts/<id>/ together in build/<id>/ for tests and packages
```

- **One release, five zips**, with the asset names of today. `releases/latest` then answers for all of them.
- CI builds a host only when its folder or `shared*/` changed; a release builds all.
- History comes along: each repository is merged in under `hosts/<id>/` with its commits.
- The first step moves files only. Sharing the C# code is a later card, because a mistake there breaks a host.

**Moving without breaking installed copies.** `t3lab_update.py` has the old repository names in it, so an
installed copy keeps asking the old repository. Each old repository therefore gets one last release that
knows the new address. Then it is archived, not deleted: old links and downloads keep working.

| Must change together | Where |
|---|---|
| `addins.lock.json`, `hostAddins.ts`, `scripts/addins-bump.mjs`, `catalogEntries.ts`, docs | t3lab_harness |
| `HOSTS` in `t3lab_update.py`, the install links | t3lab_mcp |
| `addin_installer.py` (MCP Control downloads `releases/latest`), as named in the add-ins' CI files; not read for this plan | t3lab-revit-api |

## AG.4 One installer

```powershell
irm https://github.com/thanhtranarch/t3lab_mcp/releases/latest/download/install.ps1 | iex
```

1. Finds Revit, AutoCAD, SketchUp, Archicad and Tekla, and the AI apps on this PC. Shows both lists.
2. Installs the ticked ones from the release zips (SHA-256 checked). No Harness, no Revit for the others, no admin, no git,
   no .NET SDK; Python is downloaded when there is none, as the Revit installer does today.
3. Adds one server to each ticked AI app, then checks it, and says which programs to restart.

Then the same words for every host: `t3lab-mcp status | install | connect | doctor | update | remove`.
`doctor` tests the whole line: config → bridge → token → host program, and names the broken step.
`update` asks GitHub itself. For those who do have the Harness, **Set up everything** offers all five hosts instead of Revit and AutoCAD only.

Prompt for an AI agent with a shell on the PC, like the one in the example:

> Set up T3Lab MCP on this PC: https://github.com/thanhtranarch/t3lab_mcp. Follow INSTALL_FOR_AI.md.

## AG.5 One server, few tools

One server `t3lab-mcp` in front of the five bridges, in Python's standard library as today.

| Tool | What it does |
|---|---|
| `t3lab_apps` | Which hosts are installed, running, and with which document |
| `t3lab_find` | Finds tools by words and host, with their arguments |
| `t3lab_read` | Runs a tool that only reads; refuses any other |
| `t3lab_change` | Runs a tool that changes the model; dry run and `preview_token` as today |

- **Why not OmniBridge's way** (five tools, the model writes scripts for everything): our 224 named tools
  have units, one undo step, dry run, delete guard and review before apply. A script has none of these.
  We take its short tool list, not its scripts. `send_code_to_revit` and the like stay `experimental`.
- Read and change are two tools, so an AI app can allow the first and ask for the second.
- `--tools=full` lists every tool, for apps that load tools only when needed.
- `t3lab mcp` (the Harness's server) has the same long list and gets the same short mode.
- An app connected to the Harness does not need the direct server too. Connect and `doctor` say so when
  both are there: every tool would be listed twice.

## AG.6 Set-up for each AI app

One list, `clients.json`, is read by the installer and copied into the Harness as the host descriptors are;
a test on each side checks the copy.

| AI app | Config | Take care |
|---|---|---|
| Claude Desktop | `claude_desktop_config.json` | The Microsoft Store build reads a private copy under `Packages`; the app writes its config again when it quits, so quit it first |
| Claude Code | `~/.claude.json` (user scope) | New session or `/mcp` |
| Codex | `~/.codex/config.toml` (`CODEX_HOME`) | TOML |
| Cursor, Windsurf, Gemini CLI, Kiro, Amazon Q, LM Studio | own JSON, `mcpServers` | LM Studio's folder can be moved |
| Antigravity | `mcp_config.json` | Three possible folders |
| VS Code (Copilot) | `mcp.json`, `servers` | Stable and Insiders have separate files |
| Cline, Copilot CLI, OpenCode | own shapes | `COPILOT_HOME`; OpenCode takes one command list |
| claude.ai, ChatGPT in a browser | cannot start a program on the PC | Through the Harness web connector ([Appendix F](f-web-chats.md)), never an open tunnel without sign-in |

**Fixed with this plan (MR01).** The Harness's Connect wrote only the shared Claude Desktop config, so with the
Microsoft Store build it said Connected while the app saw nothing. It also missed VS Code Insiders,
`COPILOT_HOME` and Antigravity's other folders, kept no copy of the file, turned a linked config into a plain
file and could loosen its access rights.

## AG.7 Cards

| Id | Wave | What | Done when |
|---|---|---|---|
| MR01 | 0 | Harness Connect writes to the file each AI app really reads, with a backup | Tests for each case |
| MR02 | 1 | Repository `t3lab_mcp`: history of the five, `shared/`, `hosts/`, `stage.py`, one CI | Each host's tests pass and its zip has the same content as the v1.2.4 zip built from its old repository |
| MR03 | 1 | One release with five zips; Harness, updater and MCP Control read it | Install and update tested on a Windows PC, from an installed 1.2.4 too |
| MR05 | 1 | One installer, `t3lab-mcp` commands, one `INSTALL_FOR_AI.md` | One line sets up AutoCAD and one more host with two AI apps on a clean PC with no Harness, no T3Lab in Revit and no SDK |
| MR06 | 1 | `clients.json` for all 14 apps, shared with the Harness | One list; both sides test their copy |
| MR04 | 1 | Last release in the old repositories, then archive them | An installed 1.2.4 updates to the new repository |
| MR07 | 2 | One server with four tools, `--tools=full`; short mode for `t3lab mcp` | Tool list under 5,000 characters; the BIM evals do not score lower than with the full list |
| MR08 | 2 | Shared C# source for the hosts | Same tests; a check in Revit, AutoCAD and Tekla |

One pull request per card. MR02 changes nothing for the user.

## AG.8 Risks

| Risk | Answer |
|---|---|
| Installed copies lose their updates | MR04 before archiving; old repositories stay readable |
| A shared file breaks five hosts at once | Shared changes run the tests of all five; today the same file is copied by hand five times |
| A short tool list makes weak models miss tools | MR07 is measured with the evals first; `full` stays |
| Work in the old repositories during the move | Freeze them from the start of MR02 to the end of MR04 |

## AG.9 Questions for the owner

| # | Question | Suggested |
|---|---|---|
| QMR1 | Create the public repository `t3lab_mcp`, and freeze the five during the move? | Yes |
| QMR2 | One version number for all five hosts? | Yes, as it is in practice today; start at 1.3.0 |
| QMR3 | Make the short tool list the default? | Only if the evals of MR07 hold |
