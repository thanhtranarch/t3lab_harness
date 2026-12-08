# Appendix B — BIM focus plan: one gateway for all disciplines

Moved here from `docs/plan-bim-focus.md` on 2026-12-07. Inside this appendix, "section 7.3"
means B.7.3. The status of each task is in [tasks.md](tasks.md), not here; the cards are in [b-task-cards.md](b-task-cards.md).

| | |
|---|---|
| Date | 2026-12-07 |
| Written from | This repo on branch `claude/admiring-euler-cc4xux` (the `subagents_run` work is in draft PR #45), and the T3 Code fork at commit `0df5a442` (2026-12-07) |
| Method | I read the docs named in section 5.3 and checked the code where the docs could be old. I did **not** run the app, the tests or T3 Code. |
| Builds on | [docs/review-t3code.md](../docs/review-t3code.md) (2026-11-26). Nothing from it is repeated here. |
| Rule | Ideas only from T3 Code. No source, no names, no logos. |

Labels: **[READ]** = I read it in the file named. **[ASSUMPTION]** = a guess; check before you rely
on it. **[DECISION NEEDED]** = a choice for the owner.

---

### B.1 Summary

1. The target is the owner's picture "with one layer": the teams **CnS, ARC, MEP and Prefab** all
   work through **one gateway** (the Harness). The gateway holds **shared skills, approval and an
   audit log**, and reaches **Revit, AutoCAD, PDF + Excel, and Teams + tasks**.
2. Most of the gateway exists: approval (permission engine, change sets), shared skills (Team
   sync), Revit, AutoCAD and PDF tools, and a full event log.
3. Four boxes of the picture are weak or missing: **disciplines** (no such idea in the code),
   **audit log** (data exists, no view or export), **Excel** (read only inside knowledge bases,
   no write) and **Teams + tasks** (nothing for Microsoft Teams; issues have no owner or due date).
4. One blocker is outside this repo: Revit review-before-apply needs add-in **1.2.0**, which is
   not released and not pinned. Until then the "approval" box is weak for Revit writes.
5. Phase 1 (2 weeks): audit log, Excel read and write, discipline profiles and skills, a
   discipline eval group. Phase 2 (6 weeks): one agent per discipline with `subagents_run`,
   tasks (issues with owner and due date), Teams posts, review guides.
6. From T3 Code we take six new ideas: questions that wait in one list, review guides, eval rules
   (case before fix, baseline), tool-row noise levels, project file in the folder, prompt links.
7. Freeze what does not serve BIM work: A2A, group chat, vector map, router screen, more coding
   agents. They stay in the code but get no new work and move behind a "Labs" switch.
8. The gateway must also reach **Tekla, SketchUp and Archicad** (owner, 2026-12-07). SketchUp and
   Archicad are already in the code as "not released yet" servers with their own repositories;
   Tekla is not in the code at all. Section 4.4 gives the plan: every program joins through the
   same host contract, and each discipline gets the programs it uses (CnS and Prefab: Tekla).
9. The task list has 40 tasks: 35 for sonnet, 2 for haiku, 3 for opus/fable.
10. Wave 1 is six tasks with no shared files: T01 audit model, T02 Excel read tool, T03
    discipline skills, T04 discipline eval group, T05 XLSX writer, T38 Tekla research note.
11. Eight questions for the owner are in section 9. The most urgent: release Revit add-in 1.2.0,
    say what "Teams + tasks" means, and say which programs each team uses (Q7).

---

### B.2 Fit with the one-gateway picture

One row per box of the owner's diagram. "Today" comes from the code, not only from the docs.

| Box | Today in the code | Missing | Tasks |
|---|---|---|---|
| **CnS, ARC, MEP, Prefab** (the four teams) | No discipline idea. The word appears only in clash data (`packages/protocol/src/issues.ts`, `apps/core/src/clash/parse.ts`) and in eval text [READ, grep]. Named agents exist: `packages/protocol/src/agentPresets.ts`, `apps/core/src/agents/presets.ts` (`agent-presets.json`), Builder → Agents. | A discipline profile: instructions + skills + checks + Revit categories per team. One click to make the four agents. A discipline label on issues and audit rows. | T03, T07, T08, T09, T14, T15, T29 |
| **Shared skills** | `apps/core/src/skills/` (3 built-in BIM skills, user and project skills, Claude Code skills read as they are). Team sync through a shared folder: skills, checks, knowledge settings, prices, extensions (`packages/protocol/src/team.ts`, `apps/core/src/team/sync.ts`) [READ]. | Skills per discipline. Agent presets and discipline profiles are not shared by Team sync (status row "v2: Team sync", Not done) [READ]. | T03, T08 (profiles as a Team sync kind is a later item, L3) |
| **Approval** | Permission engine with risk classes and stored rules, modes per chat (`PermissionModeChip.tsx` is in `ChatView.tsx`), file change sets, Revit change sets (dry run → review → one undo item), phone approvals, IT policy file [READ status table + code]. | Revit change sets need add-in **1.2.0**; `addins.lock.json` pins **1.1.1** and `apps/core/test/hostContract.test.ts` says "1.2.0 (unreleased) … not pinned yet" [READ]. No check when two agents change the same element. No guide for a large change set. AutoCAD change sets are off with the external add-in (CHANGELOG 0.2.0) [READ]. | T12, T13, T26, T27, T28 |
| **Audit log** | Every chat event is kept for ever in SQLite (`apps/core/src/bus/store.ts`; `recentEvents(types, since)` reads across chats). Two small audit tables: `device_audit`, `a2a_audit` (`apps/core/src/db/database.ts`), RPC `devices.audit` [READ]. | No "who did what" view across chats. No export. Events do not carry the device or the Windows user (status row "Phone…", Not done: "device id on chat events") [READ]. | T01, T10, T11, T25 (publish to the team folder: L4) |
| **Revit** | External add-in `thanhtranarch/t3lab_mcp-revit`, installed from the app, read tools, select / zoom, several documents, batch runs, checks after Apply, apply to a copy [READ status table]. | The 1.2.0 release. A test inside a real Revit (many rows say so). | T12, owner |
| **AutoCAD** | External plug-in `t3lab_mcp-cad` 1.6.0 pinned; tools reach the assistant through the catalogue [READ lock file]. | Review-before-apply for AutoCAD writes (needs a `dry_run` in the CAD add-in, other repo). | T36, later (L5) |
| **SketchUp** (owner, 2026-12-07) | Catalogue entry `t3lab-sketchup`, marked `planned` (`apps/core/src/tools/catalogEntries.ts`); repo `thanhtranarch/t3lab_mcp-sketchup` exists with no release; research and design in Appendix C.1 (C1); the drawing rule and `HOST_DRAWING_SERVERS` in `packages/protocol/src/cli.ts` already name it [READ]. | A first release of the extension and bridge (other repo), then the pin. Review-before-apply. | T36, T39, owner |
| **Archicad** (owner, 2026-12-07) | Catalogue entry `t3lab-archicad`, `planned`; repo `thanhtranarch/t3lab_mcp-archicad` exists with no release; design: a sidecar on the Archicad JSON API and the Tapir add-on (Appendix C.1, part C2) [READ]. | A first release (other repo), then the pin, plus a pinned Tapir per Archicad version. Review-before-apply. | T36, T39, owner |
| **Tekla** (owner, 2026-12-07) | Nothing [READ: grep for "tekla" finds no code or doc]. No repository. | Research, a repository `t3lab_mcp-tekla`, a catalogue entry, the drawing rule, skills for CnS and Prefab. | T37, T38, T40, T36, owner (Q7, Q8) |
| **PDF** | `drawings.*` (sheet index, title blocks, OCR, vision reading), `pdf.info/export/combine`, tables as CSV (`apps/core/src/tools/`) [READ]. | Revision compare (status row "Drawings", Not done). | Later |
| **Excel** | Reading XLSX exists **only** for knowledge bases: `readXlsx`, `chunkXlsx` in `apps/core/src/knowledge/office.ts`. Outputs are CSV: `issuesCsv`, `batch.csv`, tables [READ]. | No tool to read a workbook in a chat. No XLSX writer. No XLSX attachment in the composer (status row "Composer", Not done). | T02, T05, T19, T20, T21 |
| **Teams** | Nothing for Microsoft Teams [READ: grep for "teams", "graph.microsoft", "webhook" finds no such code]. "Team" in the code means the shared-folder sync. | A way to post a result (issue list, run summary) to a channel. | T22, T23, T24 [DECISION NEEDED] |
| **Tasks** | `Issue` (title, status, priority, labels, elements; `packages/protocol/src/issues.ts`), `IssueStore` with `list` and `add` only (`apps/core/src/issues/store.ts`), RPC `issues.list`; issues are made only from clashes (`clash.makeIssues`); export as CSV / PDF / BCF 2.1 (`apps/core/src/reports/`). Event types `board.item` and `board.message` are declared and unused [READ]. | Owner, discipline and due date on an issue. Update an issue. A tool so an agent can file issues. A board view. BCF import. | T16, T17, T18, later L2 |

**How the pieces join (the first full flow a coordinator can run):** open the model in Revit →
`/discipline-review` → the Assistant opens one agent per discipline with `subagents_run` on the
same model (read only) → each agent files issues with its discipline → the coordinator reviews
the board, assigns owners and due dates → exports Excel or BCF, or posts to Teams → the audit log
shows who ran what and who approved what.

**[ASSUMPTION]** "One gateway" does not mean one server for the whole office. Each PC runs its
own Harness next to Revit (non-goal in `architecture.md` 1.3: "Not a cloud service"). The teams
share the same skills, checks and discipline profiles through the Team sync folder. See
question Q2.

---

### B.3 Where the Harness is today

Source: status table in Appendix A.1 (dated 2026-11-30), `CHANGELOG.md` 0.2.0
(2026-12-02) and the code. "Half done" lists only what matters for BIM work.

| Area | Done | Half done / open | Note |
|---|---|---|---|
| Install, update | Per-user installer, portable zip, updates, offline pack, MSI + policy file | Code signing; a run on a locked company PC; real MSI install | [READ] |
| Providers | Anthropic, OpenAI-compatible, Gemini, Bedrock, Vertex, Azure, local servers with a queue, fallback, Auto model | Live checks with company accounts | [READ] |
| Revit | Read tools, several documents, batch runs, checks, apply to a copy | **Change sets wait for add-in 1.2.0** (not released); no test in a real Revit | Code is ahead of the release [READ] |
| AutoCAD | Plug-in from its own repo, tools through the catalogue | Review before apply | [READ] |
| Drawings and PDF | Sheet index, OCR, vision reading in parts, title blocks, scanned tables, PDF export and combine | Revision compare; positions of vision text | [READ] |
| Knowledge | PDF, DOCX, XLSX, DXF, IFC ingest; hybrid search; rerank; citations; vector map | Local reranker; OCR during ingest | [READ] |
| IFC, clash, APS | IFC viewer, clash import (Navisworks XML / HTML, CSV), issues from clashes, BCF 2.1 export, APS sign-in | BCF import; real APS / ACC run; large IFC | [READ] |
| Change sets and checks | Files and Revit sets, checks after Apply, issue report CSV / PDF / BCF | Snapshot before external-agent runs; overlap of two sets | [READ] |
| Agents | Native loop, ACP agents (Codex, Claude Code), presets, pipelines, parallel + judge, group chat, handoff, router, A2A in and out | **`subagents_run` is in draft PR #45** (not merged); replay fixtures from real agents | [READ git log] |
| Run control | Run guards. Also in the code but **not in the status table**: run scheduler with limits, chat queue, Activity data (`packages/protocol/src/ops.ts`, `apps/core/src/orchestrator/scheduler.ts`), MCP health (`mcpHealth.ts`), agent install | Docs are behind the code | [READ code] |
| Skills, commands | Skills as in Claude, Markdown commands, skill proposals, 3 built-in BIM skills | Skills per discipline | [READ] |
| Team and IT | Team sync by shared folder, IT policy, proxy and TLS | Signing of shared items; presets not shared | [READ] |
| Phone | Pairing, approvals, chat, runs | A test on a real phone; device id on events | [READ] |
| Evals | `evals/bim`: 78 items, 8 groups, rule-checked; `pnpm eval:bim` | **`evals/bim/RESULTS.md` says "No runs yet"**; hardware guide has no numbers | [READ] |
| UI | Vietnamese and English, light and dark, demo mode, site | — | [READ] |
| Excel | XLSX into knowledge bases | Read in chat, write, attach | Section 2 |
| Disciplines, audit view, Teams, tasks | — | Not started | Section 2 |
| SketchUp, Archicad, Tekla | SketchUp and Archicad: catalogue entries marked "not released yet", research done | No release of either; Tekla not started | Section 4.4 |

Places where the docs were behind the code (T06, fixed 2026-12-07):

- Fixed: Appendix A.1 has a "Run control and queues" row for the run scheduler, chat queue,
  Activity data, MCP health and agent install (the status table itself is still dated 2026-11-30).
- Fixed: the "Memory and context" row no longer lists the "Compact" button as not done; the
  "Compact now" button is in `apps/desktop/src/views/ContextPanel.tsx`.
- Fixed: the "v1: risk classes…" row no longer lists the per-chat mode switch as not done;
  `PermissionModeChip` is used in `apps/desktop/src/views/ChatView.tsx`.
- Fixed in `[Unreleased]`: the 0.2.0 sentence "Revit change sets are back with T3Lab Revit MCP 1.2.0"
  is not yet true for Install. `packages/protocol/src/addins.lock.json` pins 1.0.0 (not 1.1.1), so
  the next release note says the pin must move to 1.2.0 first. The released 0.2.0 text is unchanged.

---

### B.4 BIM focus: strengthen, keep, freeze

#### B.4.1 Strengthen

| What | Why |
|---|---|
| Disciplines as a first-class idea | The owner's picture starts with four teams. Today every user gets the same generic assistant. |
| Audit log view and export | A gateway that changes shared models must answer "who changed this, and who approved it". The data is already stored. |
| Excel in and out | BIM teams live in Excel: schedules, parameter lists, issue lists, quantity sheets. CSV is not enough for Vietnamese text and several sheets. |
| Tasks (issues) with owner, discipline, due date | A check result has value only when someone owns the fix. |
| Teams posts | The result must reach people where they already talk. Small first step: one webhook. |
| Revit review before apply | It is the heart of "approval". Needs the add-in release (owner) and then T12. |
| BIM evals with real runs | `RESULTS.md` is empty. Without numbers, no one can pick a local model or see that a change made things worse. |
| Review of large change sets | 500 parameter changes in one table are not reviewable. Group them and mark the risky ones. |

#### B.4.2 Keep as is

| What | Why |
|---|---|
| Ask before any write; change sets | Core decision. A wrong write in a shared model is expensive. |
| Keys in the OS keychain; no vendor sign-in in our UI; rule 9 in 4.3 (no Google consumer sign-in for delegated agents) | Legal and security decisions already made. |
| Model lists at run time, never ids in code | Repo rule. |
| Local models, queue, fallback with consent | Offline and private work is a hard need for offices. |
| Drawings, OCR, vision reading, knowledge bases | Daily BIM value; they work. |
| Phone approvals, Team sync, IT policy | They are parts of the "gateway" (approval and shared skills). |
| Codex and Claude Code as engines, and `subagents_run` | They let a user with a plan run the BIM tools. They are engines, not the product. |
| English and Vietnamese for every UI string | Repo rule. |

#### B.4.3 Freeze or hide

"Freeze" = keep the code and its tests, fix bugs only, no new features. "Hide" = move behind a
**Labs** switch in Settings (T31), off by default, so the first screens show only BIM work.
All of these are **[DECISION NEEDED]** (question Q4).

| What | Action | Why |
|---|---|---|
| A2A client and A2A publishing (`a2a.ts`, `a2aPublish.ts`) | Freeze + hide | No BIM tool speaks A2A today. Two protocols, an HTTP server and key handling cost upkeep. |
| Group chat (`group.run`) | Freeze + hide | `subagents_run` and pipelines cover the BIM cases with a clearer result. |
| Agent router screen (`RouterPanel.tsx`) | Hide | Auto model already picks models for the user. The table is for developers. |
| Vector map and query probe (`KnowledgeMap.tsx`) | Hide | A debug view for search quality, not for an engineer. |
| Builder → HTTP and script tools | Freeze | Useful for a power user, but the sandbox work on Windows is open and risky. Revit and AutoCAD add-ins are the right place for new tools. |
| "Connect 14 apps" list (`OtherApps.tsx`) | Freeze at the current list | Each app changes its config format; keep the ones BIM users have (Claude Desktop, Claude Code, Codex, VS Code, LM Studio). |
| More coding agents as built-in entries | Freeze | Any agent can be added as a Local ACP command. |
| macOS and Linux builds | Freeze | No Revit, AutoCAD or Tekla there. SketchUp and Archicad run on macOS, but their T3Lab entries are Windows only (`platforms: ["win32"]`); revisit if an office uses them on a Mac. Keep the build green; spend no test time. |
| Product site (`apps/site`) | Freeze | Not product work. Update only at a release. |
| Self-improvement profile screen (`ImproveView.tsx`), Mermaid export | Freeze | They work; no BIM user asked for more. |
| "Later — agent teams" items P2, P3, P5, P6 in Appendix A.6 | Replace | Discipline profiles (this plan) are the BIM form of the "team map". P4 (Inbox) stays, as later item L1. |

#### B.4.4 More host programs: Tekla, SketchUp, Archicad

The owner added these three to the gateway on 2026-12-07. The rule: **every program joins the
same way**, so approval, audit and skills work for all of them without special code.

**One host contract** (what Revit and AutoCAD already do, `README.md` "T3Lab MCP servers", and
what Appendix C.1 asks of SketchUp and Archicad):

1. The program part lives in **its own repository** (`thanhtranarch/t3lab_mcp-<host>`), not here.
2. A small bridge (`%APPDATA%\T3Lab<Host>\bridge.py`) speaks MCP to the Harness and the T3Lab
   wire to the program part: 127.0.0.1 only, one JSON object per line, a token, a `health` answer.
3. Read tools run at once; tools that change the open model wait for approval. Agents draw in the
   open model with the program's tools, never by writing its files (`HOST_DRAWING_RULE` in
   `packages/protocol/src/cli.ts`).
4. The Harness installs only a release pinned in `addins.lock.json` (tag, SHA-256, size, tool
   snapshot), and `hostContract.test.ts` checks the snapshot. Until a repository has a release,
   its catalogue entry is `planned` ("not released yet").
5. Later, review before apply: each write tool takes a dry run, and one apply is one undo step in
   the program. Design for all four non-Revit programs in T36.

| Program | Teams (default) | Today | Program part | Next step | Main risk |
|---|---|---|---|---|---|
| **Tekla Structures** | **CnS** (steel, concrete, rebar), **Prefab** (precast, assemblies, shop drawings) | Nothing | **[ASSUMPTION — check in T38]** A small .NET process that connects to the running Tekla through the Tekla Open API (`Tekla.Structures.Model`), plus the usual Python bridge. No add-in inside Tekla. | T38 research note → owner makes the repository (Q8) → T37 catalogue entry → first release → T40 skills | **[ASSUMPTION]** The Open API is tied to the Tekla version (a build per yearly version), needs a running, licensed Tekla, and may have no undo for API writes. T38 must confirm each point. |
| **Archicad** | **ARC** | `planned` entry, repository with no release, design C2 | A Python sidecar on the Archicad JSON API (port 19723+) and the Tapir add-on (Appendix C.1, part C2) | First release (owner, other repo) → T39 pin | The Archicad JSON API has no auth; Tapir is a third-party add-on with weekly releases (pin it per Archicad version). |
| **SketchUp** | **ARC** (early design, massing) | `planned` entry, repository with no release, design C1 | A Ruby extension (`.rbz`) inside SketchUp (Appendix C.1, part C1) | First release (owner, other repo) → T39 pin | An unsigned `.rbz` does not load under "Identified Extensions Only". |

**Order [DECISION NEEDED, Q7].** My proposal: (1) start the Tekla research now (T38, a new doc
only, in wave 1), because Tekla serves two of the four teams (CnS and Prefab) and nothing exists
yet; (2) finish the SketchUp and Archicad first releases in their own repositories, since the
design is done; (3) build the Tekla repository after T38 and Q8. If the office does not use
Archicad or SketchUp, drop them to "later" and spend the time on Tekla.

**Disciplines and programs.** A discipline profile (T07) names the programs its agent may use
(`hosts`). Default: ARC → Revit, Archicad, SketchUp, AutoCAD; CnS → Revit, Tekla, AutoCAD; MEP →
Revit, AutoCAD; Prefab → Tekla, Revit, AutoCAD. The owner corrects this in Q5 and Q7.

---

### B.5 What to learn from T3 Code now (ideas only)

#### B.5.1 What changed since the review of 2026-11-26

New user docs that the first review did not list [READ: file names in `docs/user/` against
section 10 of the review]: `workflows.md`, `activity-log.md`, `guest-links.md`,
`html-renders.md`, `snap-shot.md`, `question-attachments.md`, `prompt-links.md`, `t3-json.md`,
`project-settings.md`, `triage.md`, `tools.md`, `secrets*.md`, `voice-input.md`. New top-level
folders: `evals/` (six evals) and `skills/t3-workflows/`. New packages: `issue-tracker-jira`,
`issue-tracker-linear`, more `source-control-*` hosts. New server folders (names only, source not
read): `scheduledTasks`, `workflows`, `review`, `guest`, `issue`, `milestones`, `triage`.
**[ASSUMPTION]** Some of these existed on 2026-11-26 and were only not read then.

#### B.5.2 Ideas, each tied to a BIM use

| # | T3 Code idea | Where I read it | BIM use in the Harness | Task |
|---|---|---|---|---|
| I1 | A delegated subagent **can never exceed its parent's permission mode**; Stop on the parent stops the children; the child's approvals also show in the parent | `docs/user/subagents.md` | One agent per discipline on one model must not get more rights than the coordinator's chat. Write these as tests for `subagents_run`. | T13 |
| I2 | Workflows: `ask(...)` puts a **question with fixed choices** in one "Needs you" list; the answer records `answeredBy` and `answeredAt`; runs **pause and resume** | `docs/user/workflows.md` | A nightly model check can stop at "12 sheets break the naming rule — rename?" and wait for the BIM coordinator. The answer record feeds the audit log. | T34 (design), L1 |
| I3 | **Review guide**: an ordered tour of a change, with "Look closely" spots first and mechanical changes grouped at the end | `docs/user/source-control.md` ("Review guides (beta)") | A Revit change set with hundreds of rows: group by category, level and parameter; put deletes, type changes and elements of another discipline first. | T27, T28 |
| I4 | Eval rules: a case comes from a real bad experience; **add the case before the fix**; compare with a **baseline on the same model**; never copy prompts into an eval, import them | `evals/README.md` | Our `evals/bim` checks answers already. Add the baseline compare and the "case before fix" rule so a prompt or skill change can be proved. | T30, T04 |
| I5 | **Tool calls in chat**: Show all / Hide successful / Hide all / Zen. Approvals, questions and errors are always shown | `docs/user/activity-log.md` | A BIM engineer wants the answer and the approval card, not 40 `revit.get_elements` rows. | T32 |
| I6 | `t3.json`: a **project file checked into the folder** that every user of the project gets; settings resolve in a fixed order (project override → setting → file → default) | `docs/user/t3-json.md` | `.t3lab/project.json` in the BIM project folder: discipline defaults, naming rule, checks. The project folder is already shared by the team. | L3 |
| I7 | **Prompt links**: a link opens a prefilled draft and **never sends by itself** | `docs/user/prompt-links.md` | A BIM manager posts "Run the door check" as a link in Teams or in the BEP. Each engineer opens it in their own Harness and still approves. | L6 |
| I8 | **Issue tracker packages** behind one registry (Linear, Jira), with "link an issue to a thread" | `docs/user/source-control.md` ("Issues"), package names | Take only the shape: one small "issue sink" interface with BCF, Excel and Teams as sinks. ACC Issues later. | T16–T19, T22–T24 |
| I9 | **Files in question answers**: attach a file to an answer of `ask` | `docs/user/question-attachments.md` | Answer an agent's question with a marked-up PDF or a site photo. | Later, no task yet |
| I10 | **Guest links**: one thread shared read-only; a guest's message waits for the owner's approval | `docs/user/guest-links.md` | A reviewer from another discipline watches a review chat. Needs their cloud relay, which we do not have. Only over LAN or Tailscale, if ever. | Not planned [DECISION NEEDED if wanted] |
| I11 | **SnapShots**: capture any window with its title and text into the draft | `docs/user/snap-shot.md` | "What is wrong in this Navisworks view?" The Revit add-in can already export a view; other apps cannot. | Later, no task yet |

Ideas from this round that we do **not** take: durable TypeScript workflow scripts (too much for
our users; our pipelines are data), webhooks into the Core (no inbound server on a company PC),
voice input, built-in browser, more Git hosts, MCP Apps (our `t3ui` blocks cover tables and
element lists).

#### B.5.3 What I read

T3 Code: `README.md`, `AGENTS.md` (skimmed), `docs/README.md`, `docs/user/` files named in 5.1
and 5.2, `evals/README.md`, folder listings of `apps/server/src`, `packages/`, `evals/`,
`skills/`. Not read: source files, `docs/internals/*` (covered by the first review).

Harness: `AGENTS.md`, `CLAUDE.md`, `CHANGELOG.md` (Unreleased, 0.2.0), `docs/architecture.md`
(1, 12.2 with the status table), `docs/review-t3code.md`, `evals/bim/README.md`, `RESULTS.md`,
`set.json`, and these code files in part: `packages/protocol/src/{events,hub,hub2,issues,issueReport,checks,agentPresets,team,ops,clash,api,index}.ts`,
`addins.lock.json`, `apps/core/src/{bus/store,db/database,knowledge/office,skills/builtin,issues/store,evals/bim}.ts`,
`apps/core/test/hostContract.test.ts`, the file lists of `apps/core/src`, `apps/core/test` and
`apps/desktop/src`.

---

### B.6 Roadmap

| Phase | Goal | How we measure it |
|---|---|---|
| **1 — next 2 weeks** (to 2026-12-21): "the gateway can show its work" | Audit log, Excel read and write, discipline profiles with skills, a discipline eval group, docs in line with the code, the Tekla research note | (a) A BIM engineer exports the audit log of one day as CSV and finds every Revit write with its approval. (b) "Read `doors.xlsx` and list doors without a fire rating" works in a chat with no knowledge base. (c) `pnpm eval:bim --check` passes with the new group (90 items). (d) `evals/bim/RESULTS.md` has at least 2 real rows (1 cloud model, 1 local model) — the owner runs them. |
| **2 — next 6 weeks** (to 2027-01-18): "four teams, one model, one task list" | One agent per discipline with `subagents_run`; issues become tasks; Excel and Teams out; review guide; Labs switch; Tekla in the catalogue; SketchUp and Archicad pinned when their repositories release | (a) On a sample Revit model, `/discipline-review` gives one issue list with a discipline on every row, and nothing is written to the model. (b) A coordinator assigns 10 issues, exports them to Excel and posts a summary to Teams in under 5 minutes. (c) Eval: no group drops more than 5 points against the phase 1 baseline on the same model (`--baseline`). (d) Revit add-in 1.2.0 is pinned and a change set is applied in a real Revit (owner test). |
| **3 — later**: "the gateway works while you sleep" | Scheduled model checks that wait for an answer, scenario evals against a fake Revit, BCF import, project file, audit to the team folder, review before apply for AutoCAD, SketchUp, Archicad and Tekla, Tekla skills | (a) A nightly check on a project folder leaves questions in one list in the morning. (b) A scenario eval "fix sheet names with approval" passes on one cloud model and reports a score for one local model. |

---

### B.7 Task list

#### B.7.1 Rules for every task

- Read `AGENTS.md` first. One task = one branch = one draft PR. Never push to `main`.
- **STD checks** (run all before the PR; a task's own checks come first):
  `pnpm --filter @t3lab/protocol build && pnpm typecheck && pnpm test`, and
  `cargo test` in `apps/desktop/src-tauri`.
- One test file: `pnpm --filter @t3lab/core exec vitest run <name>` (also `@t3lab/protocol`,
  `@t3lab/desktop`).
- **Hot files** — many tasks touch them, so merge those PRs one at a time and keep both sides in
  a conflict: `apps/desktop/src/i18n/en.ts` + `vi.ts` (**I18N**), `packages/protocol/src/api.ts`
  and `index.ts` (**API**), `apps/core/src/app.ts` and `apps/core/src/api/server.ts` (**WIRE**),
  `roadmap/` + `CHANGELOG.md` (**DOCS**). The "files shared with" line names them.
  Host tasks (T12, T37, T39) also share `addins.lock.json`, `apps/core/src/tools/catalogEntries.ts`
  and the README table "T3Lab MCP servers" (**HOSTS**): merge them one at a time.
- To keep API conflicts small, follow the pattern of `packages/protocol/src/ops.ts` +
  `apps/core/src/api/opsRpc.ts`: request schemas and result types live in the feature's own
  protocol file; `api.ts` gets one import and one spread line.
- A new RPC method must be given a scope for paired devices in `packages/protocol/src/devices.ts`
  (or be UI only). Run `pnpm --filter @t3lab/core exec vitest run v1Scopes`. **[ASSUMPTION]** that
  test lists every method; if it does not, say in the PR which scope you chose.
- UI text: every string in `en.ts` **and** `vi.ts`, in the task's own namespace; follow
  `apps/desktop/src/i18n/GLOSSARY.md` and `DESIGN.md`.
- DOCS: when the feature is done, set the task's row in `roadmap/tasks.md` (and
  the area row in `roadmap/README.md` if it changes) and add a line under `[Unreleased]` in `CHANGELOG.md`.
  **Wave 1 tasks are the exception:** they put the two lines in the PR text, and T06 writes them.
- Never put a model id in code or tests (use `"test-model"` with the mock provider). Never weaken
  a test or an eval answer. If something is unclear, stop and ask.
- Files of the `subagents_run` work in progress — do not touch before it is merged:
  `packages/protocol/src/{events,hub,hub2,runSummary,graph}.ts`, `apps/core/src/hub/*`,
  `apps/desktop/src/views/Hub2Parts.tsx`. Tasks that need them say "after SUB".

Sizes: **S** = under 1 hour for an agent, **M** = a few hours. Tiers: **haiku** = mechanical;
**sonnet** = normal feature work in one area; **opus/fable** = design-heavy.

#### B.7.2 Overview

| Id | Title | Size | Tier | Depends on | Phase |
|---|---|---|---|---|---|
| T01 | Audit log model (pure) | M | sonnet | — | 1 |
| T02 | Excel read tool | M | sonnet | — | 1 |
| T03 | Built-in skills per discipline | S | sonnet | — | 1 |
| T04 | Eval group "disciplines" | M | sonnet | — | 1 |
| T05 | XLSX writer (pure) | M | sonnet | — | 1 |
| T06 | Docs sync after wave 1 | S | haiku | T01–T05 | 1 |
| T07 | Discipline profile schema | M | sonnet | — | 1 |
| T08 | Discipline store, RPC, "make agents" | M | sonnet | T07 | 1 |
| T09 | Disciplines tab in Builder | M | sonnet | T08 | 1 |
| T10 | Audit RPC in the Core | M | sonnet | T01 | 1 |
| T11 | Audit log view and CSV export | M | sonnet | T10 | 1 |
| T12 | Pin Revit add-in 1.2.0 | S | haiku | owner release | 1 |
| T13 | Rule tests for `subagents_run` | S | sonnet | SUB | 1 |
| T14 | `/discipline-review` skill | S | sonnet | SUB, T03, T08, T17 | 2 |
| T15 | Discipline badge and group in the agent lists | S | sonnet | SUB, T08 | 2 |
| T16 | Issues as tasks: fields and `issues.update` | M | sonnet | — | 2 |
| T17 | `issues.add` tool for agents | M | sonnet | T16 | 2 |
| T18 | Issues board view | M | sonnet | T16 | 2 |
| T19 | Excel export tool and report format | M | sonnet | T05 | 2 |
| T20 | Skill "Excel → Revit parameters" | S | sonnet | T02 | 2 |
| T21 | XLSX and DOCX as chat attachments | M | sonnet | — | 2 |
| T22 | Teams card builder (pure) | S | sonnet | T16 | 2 |
| T23 | Teams webhook sender and settings | M | sonnet | T22, Q1 | 2 |
| T24 | Teams in the UI | M | sonnet | T23 | 2 |
| T25 | Who on events: device and Windows user | M | sonnet | SUB, T01 | 2 |
| T26 | Overlap of open change sets | M | sonnet | — | 2 |
| T27 | Review guide for change sets (pure) | M | sonnet | — | 2 |
| T28 | Review guide in the Revit change set panel | M | sonnet | T27 | 2 |
| T29 | Discipline check packs in project checks | S | sonnet | T07 | 2 |
| T30 | Eval baseline compare | S | sonnet | — | 2 |
| T31 | Labs switch for non-BIM screens | M | sonnet | Q4 | 2 |
| T32 | Tool rows in chat: all / failed / none | S | sonnet | — | 2 |
| T33 | Run summary: naming checks and discipline | S | sonnet | SUB, T08 | 2 |
| T34 | Design: scheduled model checks with questions | M | opus/fable | — | 3 |
| T35 | Scenario eval harness on the fake Revit add-in | M | opus/fable | — | 3 |
| T36 | Design: review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla | M | opus/fable | — (better after T38) | 3 |
| T37 | Tekla in the host lists (planned entry, drawing rule) | S | sonnet | Q7, Q8 | 2 |
| T38 | Research note: Tekla Open API for `t3lab_mcp-tekla` | M | sonnet | — | 1 |
| T39 | Pin the first SketchUp and Archicad releases | M | sonnet | owner releases | 2 |
| T40 | Built-in Tekla skills for CnS and Prefab | S | sonnet | T03, a Tekla release | 3 |

"SUB" = the `subagents_run` PR is merged. "Q1", "Q4" = the owner answered that question.

#### B.7.3 Tasks

The task cards T01–T40 are in [b-task-cards.md](b-task-cards.md).

#### B.7.4 Later items without a full task yet

| Id | Item | Note |
|---|---|---|
| L1 | Inbox: one list of approvals, questions and finished subagent runs across chats | Already item P4 in Appendix A.6 "Later — agent teams"; do after T34's design |
| L2 | BCF import (issues from other tools) | Needs T16 |
| L3 | `.t3lab/project.json` in the project folder (discipline defaults, naming rule); discipline profiles as a Team sync kind | Idea I6 |
| L4 | Publish the audit log to the team folder | [DECISION NEEDED] Q2: privacy and who may read it |
| L5 | Review before apply for AutoCAD, SketchUp, Archicad and Tekla | After T36 and work in each program's repository |
| L6 | Prompt links `t3lab://new?prompt=…` that never send by themselves | Idea I7; touches the Tauri shell |

---

### B.8 Wave 1

Six tasks. No two touch the same file, none touches a file of the `subagents_run` work, none
touches I18N or DOCS (T06 does the docs after). `packages/protocol/src/index.ts` is touched by
T01 only; `apps/core/src/app.ts` by T02 only.

| Task | Tier | Why in wave 1 |
|---|---|---|
| **T01** Audit log model (pure) | sonnet | Starts the "audit log" box; new files only, so it cannot break anything. |
| **T02** Excel read tool | sonnet | The fastest visible win for BIM users: ask about a schedule workbook in a chat. |
| **T03** Built-in skills per discipline | sonnet | Makes the four teams visible on day one; one source file and its test. |
| **T04** Eval group "disciplines" | sonnet | Gives the measure for all later discipline work; only `evals/bim` and one test. |
| **T05** XLSX writer (pure) | sonnet | Unblocks every Excel output in phase 2; two new files. |
| **T38** Tekla research note | sonnet | Starts Tekla for CnS and Prefab; one new doc, no code. |

Run T06 (haiku) when the five code tasks are merged (T38 adds no status row). T07 can start at the same time as wave 1 if a sixth
agent is free; it shares only one line of `index.ts` with T01.

---

### B.9 Open questions for the owner

| # | Question | Why it matters |
|---|---|---|
| Q1 | **Teams + tasks:** is "Teams" Microsoft Teams? Is a channel **webhook** (one URL per project, post only) enough for the first version, or do you need Planner / To Do tasks through Microsoft Graph (needs an app registration by IT)? Or do tasks live elsewhere (ACC Issues, Excel, Jira)? | Decides T22–T24 and what "tasks" sync to. This plan assumes: webhook for posts, tasks = Harness issues with Excel / BCF export. |
| Q2 | **One gateway:** one Harness per PC with shared skills, checks and profiles through the team folder (this plan), or one Harness on a shared machine that all four teams reach? And may the audit log be published to the team folder (L4)? | A shared server breaks the "local, next to Revit" design and needs sign-in for users. |
| Q3 | **Releases:** when will Revit add-in 1.2.0 be released in `t3lab_mcp-revit`? And the first releases of `t3lab_mcp-sketchup` and `t3lab_mcp-archicad`? | Without 1.2.0, Revit writes have no review-before-apply (T12 is blocked). T39 waits for the SketchUp and Archicad releases. |
| Q4 | **Freeze and hide:** do you agree with the list in 4.3 (A2A, group chat, router screen, vector map behind "Labs"; Builder script tools, macOS / Linux, the site frozen)? | Decides T31 and where agents may spend time. |
| Q5 | **Disciplines:** are the four right as built-ins — ARC, CnS (construction + structure in one, or two profiles?), MEP (one, or M / E / P apart?), Prefab? Which Revit categories and parameter names does each team own in your office standard? | T07 ships guesses for categories, parameters and naming letters; real ones make the checks useful. |
| Q6 | **Eval runs:** can you run `pnpm eval:bim` on one cloud model and on the office's local model this week, and add 10 real (cleaned) questions from T3Lab work? | `RESULTS.md` is empty; phase 1 and 2 measures need a baseline. |
| Q7 | **Programs per team:** which programs does each team really use (for example CnS and Prefab: Tekla; ARC: Revit or Archicad; SketchUp only for early design)? Which Tekla and Archicad versions? Which program comes first? | Sets the `hosts` defaults in T07 and the order in 4.4. If no team uses Archicad or SketchUp, they move to "later". |
| Q8 | **Tekla repository:** may I plan a new repository `thanhtranarch/t3lab_mcp-tekla` (you create it), in the same form as the SketchUp and Archicad ones? | T37 needs its URL; the Tekla program part must not live in this repo. |
