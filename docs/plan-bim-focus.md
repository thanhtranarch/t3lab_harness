# Plan: T3Lab Harness with a BIM focus — one gateway for all disciplines

| | |
|---|---|
| Date | 2026-12-07 |
| Written from | This repo on branch `claude/admiring-euler-cc4xux` (the `subagents_run` work is in draft PR #45), and the T3 Code fork at commit `0df5a442` (2026-12-07) |
| Method | I read the docs named in section 5.3 and checked the code where the docs could be old. I did **not** run the app, the tests or T3 Code. |
| Builds on | [review-t3code.md](review-t3code.md) (2026-11-26). Nothing from it is repeated here. |
| Rule | Ideas only from T3 Code. No source, no names, no logos. |

Labels: **[READ]** = I read it in the file named. **[ASSUMPTION]** = a guess; check before you rely
on it. **[DECISION NEEDED]** = a choice for the owner.

---

## 1. Summary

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

## 2. Fit with the one-gateway picture

One row per box of the owner's diagram. "Today" comes from the code, not only from the docs.

| Box | Today in the code | Missing | Tasks |
|---|---|---|---|
| **CnS, ARC, MEP, Prefab** (the four teams) | No discipline idea. The word appears only in clash data (`packages/protocol/src/issues.ts`, `apps/core/src/clash/parse.ts`) and in eval text [READ, grep]. Named agents exist: `packages/protocol/src/agentPresets.ts`, `apps/core/src/agents/presets.ts` (`agent-presets.json`), Builder → Agents. | A discipline profile: instructions + skills + checks + Revit categories per team. One click to make the four agents. A discipline label on issues and audit rows. | T03, T07, T08, T09, T14, T15, T29 |
| **Shared skills** | `apps/core/src/skills/` (3 built-in BIM skills, user and project skills, Claude Code skills read as they are). Team sync through a shared folder: skills, checks, knowledge settings, prices, extensions (`packages/protocol/src/team.ts`, `apps/core/src/team/sync.ts`) [READ]. | Skills per discipline. Agent presets and discipline profiles are not shared by Team sync (status row "v2: Team sync", Not done) [READ]. | T03, T08 (profiles as a Team sync kind is a later item, L3) |
| **Approval** | Permission engine with risk classes and stored rules, modes per chat (`PermissionModeChip.tsx` is in `ChatView.tsx`), file change sets, Revit change sets (dry run → review → one undo item), phone approvals, IT policy file [READ status table + code]. | Revit change sets need add-in **1.2.0**; `addins.lock.json` pins **1.1.1** and `apps/core/test/hostContract.test.ts` says "1.2.0 (unreleased) … not pinned yet" [READ]. No check when two agents change the same element. No guide for a large change set. AutoCAD change sets are off with the external add-in (CHANGELOG 0.2.0) [READ]. | T12, T13, T26, T27, T28 |
| **Audit log** | Every chat event is kept for ever in SQLite (`apps/core/src/bus/store.ts`; `recentEvents(types, since)` reads across chats). Two small audit tables: `device_audit`, `a2a_audit` (`apps/core/src/db/database.ts`), RPC `devices.audit` [READ]. | No "who did what" view across chats. No export. Events do not carry the device or the Windows user (status row "Phone…", Not done: "device id on chat events") [READ]. | T01, T10, T11, T25 (publish to the team folder: L4) |
| **Revit** | External add-in `thanhtranarch/t3lab_mcp-revit`, installed from the app, read tools, select / zoom, several documents, batch runs, checks after Apply, apply to a copy [READ status table]. | The 1.2.0 release. A test inside a real Revit (many rows say so). | T12, owner |
| **AutoCAD** | External plug-in `t3lab_mcp-cad` 1.6.0 pinned; tools reach the assistant through the catalogue [READ lock file]. | Review-before-apply for AutoCAD writes (needs a `dry_run` in the CAD add-in, other repo). | T36, later (L5) |
| **SketchUp** (owner, 2026-12-07) | Catalogue entry `t3lab-sketchup`, marked `planned` (`apps/core/src/tools/catalogEntries.ts`); repo `thanhtranarch/t3lab_mcp-sketchup` exists with no release; research and design in `docs/sketchup-archicad.md` (C1); the drawing rule and `HOST_DRAWING_SERVERS` in `packages/protocol/src/cli.ts` already name it [READ]. | A first release of the extension and bridge (other repo), then the pin. Review-before-apply. | T36, T39, owner |
| **Archicad** (owner, 2026-12-07) | Catalogue entry `t3lab-archicad`, `planned`; repo `thanhtranarch/t3lab_mcp-archicad` exists with no release; design: a sidecar on the Archicad JSON API and the Tapir add-on (`docs/sketchup-archicad.md` C2) [READ]. | A first release (other repo), then the pin, plus a pinned Tapir per Archicad version. Review-before-apply. | T36, T39, owner |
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

## 3. Where the Harness is today

Source: status table in `docs/architecture.md` 12.2 (dated 2026-11-30), `CHANGELOG.md` 0.2.0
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

Places where the docs are behind the code (fix in T06):

- The status table date is 2026-11-30; the run scheduler, chat queue, MCP health and agent
  install are missing from it.
- Row "Memory and context" lists the "Compact" button as not done; CHANGELOG 0.2.0 has "Compact now".
- Row "v1: risk classes…" lists the per-chat mode switch as not done; `PermissionModeChip` is in `ChatView.tsx`.
- CHANGELOG 0.2.0 says "Revit change sets are back with T3Lab Revit MCP 1.2.0"; the lock file still pins 1.1.1.

---

## 4. BIM focus: strengthen, keep, freeze

### 4.1 Strengthen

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

### 4.2 Keep as is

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

### 4.3 Freeze or hide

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
| "Later — agent teams" items P2, P3, P5, P6 in `architecture.md` 12.2 | Replace | Discipline profiles (this plan) are the BIM form of the "team map". P4 (Inbox) stays, as later item L1. |

### 4.4 More host programs: Tekla, SketchUp, Archicad

The owner added these three to the gateway on 2026-12-07. The rule: **every program joins the
same way**, so approval, audit and skills work for all of them without special code.

**One host contract** (what Revit and AutoCAD already do, `README.md` "T3Lab MCP servers", and
what `docs/sketchup-archicad.md` asks of SketchUp and Archicad):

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
| **Archicad** | **ARC** | `planned` entry, repository with no release, design C2 | A Python sidecar on the Archicad JSON API (port 19723+) and the Tapir add-on (`docs/sketchup-archicad.md` C2) | First release (owner, other repo) → T39 pin | The Archicad JSON API has no auth; Tapir is a third-party add-on with weekly releases (pin it per Archicad version). |
| **SketchUp** | **ARC** (early design, massing) | `planned` entry, repository with no release, design C1 | A Ruby extension (`.rbz`) inside SketchUp (`docs/sketchup-archicad.md` C1) | First release (owner, other repo) → T39 pin | An unsigned `.rbz` does not load under "Identified Extensions Only". |

**Order [DECISION NEEDED, Q7].** My proposal: (1) start the Tekla research now (T38, a new doc
only, in wave 1), because Tekla serves two of the four teams (CnS and Prefab) and nothing exists
yet; (2) finish the SketchUp and Archicad first releases in their own repositories, since the
design is done; (3) build the Tekla repository after T38 and Q8. If the office does not use
Archicad or SketchUp, drop them to "later" and spend the time on Tekla.

**Disciplines and programs.** A discipline profile (T07) names the programs its agent may use
(`hosts`). Default: ARC → Revit, Archicad, SketchUp, AutoCAD; CnS → Revit, Tekla, AutoCAD; MEP →
Revit, AutoCAD; Prefab → Tekla, Revit, AutoCAD. The owner corrects this in Q5 and Q7.

---

## 5. What to learn from T3 Code now (ideas only)

### 5.1 What changed since the review of 2026-11-26

New user docs that the first review did not list [READ: file names in `docs/user/` against
section 10 of the review]: `workflows.md`, `activity-log.md`, `guest-links.md`,
`html-renders.md`, `snap-shot.md`, `question-attachments.md`, `prompt-links.md`, `t3-json.md`,
`project-settings.md`, `triage.md`, `tools.md`, `secrets*.md`, `voice-input.md`. New top-level
folders: `evals/` (six evals) and `skills/t3-workflows/`. New packages: `issue-tracker-jira`,
`issue-tracker-linear`, more `source-control-*` hosts. New server folders (names only, source not
read): `scheduledTasks`, `workflows`, `review`, `guest`, `issue`, `milestones`, `triage`.
**[ASSUMPTION]** Some of these existed on 2026-11-26 and were only not read then.

### 5.2 Ideas, each tied to a BIM use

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

### 5.3 What I read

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

## 6. Roadmap

| Phase | Goal | How we measure it |
|---|---|---|
| **1 — next 2 weeks** (to 2026-12-21): "the gateway can show its work" | Audit log, Excel read and write, discipline profiles with skills, a discipline eval group, docs in line with the code, the Tekla research note | (a) A BIM engineer exports the audit log of one day as CSV and finds every Revit write with its approval. (b) "Read `doors.xlsx` and list doors without a fire rating" works in a chat with no knowledge base. (c) `pnpm eval:bim --check` passes with the new group (90 items). (d) `evals/bim/RESULTS.md` has at least 2 real rows (1 cloud model, 1 local model) — the owner runs them. |
| **2 — next 6 weeks** (to 2027-01-18): "four teams, one model, one task list" | One agent per discipline with `subagents_run`; issues become tasks; Excel and Teams out; review guide; Labs switch; Tekla in the catalogue; SketchUp and Archicad pinned when their repositories release | (a) On a sample Revit model, `/discipline-review` gives one issue list with a discipline on every row, and nothing is written to the model. (b) A coordinator assigns 10 issues, exports them to Excel and posts a summary to Teams in under 5 minutes. (c) Eval: no group drops more than 5 points against the phase 1 baseline on the same model (`--baseline`). (d) Revit add-in 1.2.0 is pinned and a change set is applied in a real Revit (owner test). |
| **3 — later**: "the gateway works while you sleep" | Scheduled model checks that wait for an answer, scenario evals against a fake Revit, BCF import, project file, audit to the team folder, review before apply for AutoCAD, SketchUp, Archicad and Tekla, Tekla skills | (a) A nightly check on a project folder leaves questions in one list in the morning. (b) A scenario eval "fix sheet names with approval" passes on one cloud model and reports a score for one local model. |

---

## 7. Task list

### 7.1 Rules for every task

- Read `AGENTS.md` first. One task = one branch = one draft PR. Never push to `main`.
- **STD checks** (run all before the PR; a task's own checks come first):
  `pnpm --filter @t3lab/protocol build && pnpm typecheck && pnpm test`, and
  `cargo test` in `apps/desktop/src-tauri`.
- One test file: `pnpm --filter @t3lab/core exec vitest run <name>` (also `@t3lab/protocol`,
  `@t3lab/desktop`).
- **Hot files** — many tasks touch them, so merge those PRs one at a time and keep both sides in
  a conflict: `apps/desktop/src/i18n/en.ts` + `vi.ts` (**I18N**), `packages/protocol/src/api.ts`
  and `index.ts` (**API**), `apps/core/src/app.ts` and `apps/core/src/api/server.ts` (**WIRE**),
  `docs/architecture.md` + `CHANGELOG.md` (**DOCS**). The "files shared with" line names them.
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
- DOCS: when the feature is done, add or change its row in the status table of
  `docs/architecture.md` 12.2 and add a line under `[Unreleased]` in `CHANGELOG.md`.
  **Wave 1 tasks are the exception:** they put the two lines in the PR text, and T06 writes them.
- Never put a model id in code or tests (use `"test-model"` with the mock provider). Never weaken
  a test or an eval answer. If something is unclear, stop and ask.
- Files of the `subagents_run` work in progress — do not touch before it is merged:
  `packages/protocol/src/{events,hub,hub2,runSummary,graph}.ts`, `apps/core/src/hub/*`,
  `apps/desktop/src/views/Hub2Parts.tsx`. Tasks that need them say "after SUB".

Sizes: **S** = under 1 hour for an agent, **M** = a few hours. Tiers: **haiku** = mechanical;
**sonnet** = normal feature work in one area; **opus/fable** = design-heavy.

### 7.2 Overview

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

### 7.3 Tasks

#### T01 — Audit log model (pure)

- **Goal.** Turn stored chat events into audit rows: who did what, to what, and with whose
  approval. A pure function, like `summarizeRun`. No Core or UI change in this task.
- **Files.** New `packages/protocol/src/audit.ts`, `packages/protocol/src/audit.test.ts`. One
  line in `packages/protocol/src/index.ts` (`export * from "./audit.js";`).
- **What to build.** `buildAuditLog(events: BusEvent[]): AuditRow[]` and
  `auditCsv(rows: AuditRow[]): string`. `AuditRow`: `ts`, `conversationId`, `runId?`,
  `who: { kind: "user" | "agent" | "system"; id: string; label?: string }` (from `event.from`),
  `action` (one of `tool_call`, `tool_failed`, `approval_allowed`, `approval_denied`,
  `mode_changed`, `changeset_applied`, `changeset_discarded`, `consent_given`, `consent_refused`,
  `delegated`, `question_answered`), `tool?`, `risk?`, `target?` (Revit document or file path
  when the payload has one), `result: "ok" | "error" | "denied"`, `detail?` (short text, at most
  200 characters, never tool output). Source events: `tool.call` joined with its `tool.result` /
  `tool.error` (same call id), `permission.resolved`, `permission.mode`, `changeset.applied`,
  `changeset.discarded`, `consent.resolved`, `agent.delegated`, `question.answered`. Read the
  payload types in `events.ts` (read only) to pick the fields. Read-class tool calls are left
  out unless `opts.includeReads` is true. CSV: UTF-8 with BOM, CRLF, and the same formula guard
  as `csvCell` in `issueReport.ts` (copy the rule: a leading `= + - @` gets a quote mark).
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run audit` passes with tests for: one
  write tool call with approval gives 2 rows in time order; a denied call has `result: "denied"`;
  a read call is left out by default; a cell that starts with `=` is guarded; Vietnamese text
  survives. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `index.ts`: T07, T22, T27 (API). No others.

#### T02 — Excel read tool

- **Goal.** Let the assistant read a workbook from the project folder in a chat, without a
  knowledge base. BIM use: door schedules, parameter lists, quantity sheets.
- **Files.** New `apps/core/src/tools/excel.ts`, new `apps/core/test/excelTools.test.ts`. Register
  the server in `apps/core/src/app.ts` next to `PdfServer`.
- **What to build.** A `ToolServer` (copy the shape and the path guard of
  `apps/core/src/tools/pdf.ts`; types in `tools/types.ts`) with server id `excel` and two
  **read** tools: `sheets` (`path`) → sheet names, row and column counts, the header row of
  each; `read` (`path`, `sheet?`, `range?` like `A1:F200`, `offset?`, `limit?` default 200 rows)
  → a Markdown table with the Excel row number in the first column and a last line that says how
  many rows are left. Use `readXlsx` from `apps/core/src/knowledge/office.ts` (do not change that
  file). Files outside the project folder, files over 50 MB and `.xls` (old format) get a clear
  error text. The tool description must tell the model to cite `[file, sheet, row N]`.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run excelTools` passes (make the workbook
  with the helper `apps/core/test/fixtures/makeOffice.ts`): two sheets listed; `read` with
  `limit: 2` returns 2 rows and "n more rows"; a date cell is ISO text; a path outside the
  project is refused; both tools have the `read` class. `pnpm --filter @t3lab/core exec vitest run tools`
  still passes. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `app.ts`: T08, T10, T17, T19, T23 (WIRE).

#### T03 — Built-in skills per discipline

- **Goal.** Give each of the four teams two ready skills, so a new user sees BIM work for their
  own discipline at once. Skills only read; any fix goes through a preview and approval.
- **Files.** `apps/core/src/skills/builtin.ts`, `apps/core/test/skills.test.ts`.
- **What to build.** Add 8 entries to `BUILTIN_SKILLS`, in the same form as the three there
  (front matter with `name`, `description`, `arguments`; numbered steps; the last step says
  "Do not change anything…"). Slugs and content:
  `arc-door-fire-rating` (doors and walls: Fire Rating filled and door ≤ host wall),
  `arc-room-data` (rooms: number, name, area > 0, no unplaced or unbounded rooms),
  `cns-structural-marks` (columns, beams, foundations: Mark unique and filled, material filled),
  `cns-level-grid-check` (structural elements on the right level; list offsets over a limit),
  `mep-system-data` (ducts, pipes, equipment: system name and classification filled, size filled),
  `mep-clash-triage` (group an imported clash set by grid and discipline pair with `clash.list`, name the worst 10),
  `prefab-assembly-marks` (assemblies or parts: mark unique, weight and dimensions filled),
  `prefab-shop-drawing-set` (sheets of a prefab set: one sheet per mark, naming rule, missing sheets).
  Use only tool names that exist: look them up in
  `apps/core/test/fixtures/addins/revit-v1.2.0.tools_snapshot.json` and in `apps/core/src/tools/`.
  Update the expected slug list in `skills.test.ts` (the three old ones stay first).
- **Checks.** `pnpm --filter @t3lab/core exec vitest run skills` passes; the test renders every
  built-in skill without an error. Every `revit.*`, `clash.*`, `drawings.*` name in the new text
  is found by `grep` in the snapshot or in `apps/core/src/tools/`. Then STD.
- **Size / tier.** S / sonnet (the text needs BIM sense; not haiku). **Depends on.** —
- **Files shared with.** `builtin.ts`: T14, T20.

#### T04 — Eval group "disciplines"

- **Goal.** Measure whether a model can do one small task per discipline. This is the number
  behind "is this local model good enough for the MEP team".
- **Files.** New `evals/bim/disciplines.json`; `evals/bim/set.json` (add the file, set
  `version` to 2); `evals/bim/README.md` (table row, "90 items in 9 task groups");
  `apps/core/src/evals/bim.test.ts` (the expected "78/78" text becomes "90/90"; group count).
- **What to build.** 12 items, 3 per discipline (ARC, CnS, MEP, Prefab), in the item format of
  `evals/bim/model-data.json` and `schedules.json` (`id`, `prompt`, `context`, `checks`,
  `reference`). All data synthetic. Examples: ARC — doors whose rating is lower than the wall's
  (`set` check on marks); CnS — beams with a duplicate Mark (`set`); total concrete volume of
  listed columns (`number` with tolerance); MEP — ducts with no system name (`set`); largest
  pipe size on Level 2 (`exact`); Prefab — panels over a crane limit in kg (`set`); total weight
  of a truck load (`number`). At least 2 of the 12 in Vietnamese. Each answer must be decidable by
  the existing check kinds; add no new check kind.
- **Checks.** `pnpm eval:bim --check` passes (every reference passes its own checks; an empty
  reply fails). `pnpm --filter @t3lab/core exec vitest run bim` passes. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `evals/bim/README.md`: T30.

#### T05 — XLSX writer (pure)

- **Goal.** Write a real Excel file (several sheets, Vietnamese text, numbers as numbers), so
  reports no longer depend on CSV. No tool or UI in this task.
- **Files.** New `apps/core/src/reports/xlsx.ts`, new `apps/core/test/xlsxWriter.test.ts`.
- **What to build.** `writeXlsx(sheets: { name: string; header: string[]; rows: (string | number | null)[][]; widths?: number[] }[]): Buffer`.
  Minimal OOXML parts: `[Content_Types].xml`, `_rels/.rels`, `xl/workbook.xml`,
  `xl/_rels/workbook.xml.rels`, `xl/styles.xml` (one bold style for the header),
  `xl/worksheets/sheetN.xml` with inline strings. Use the zip writer in
  `apps/core/src/reports/zip.ts` (read it first; do not change it). Escape XML, drop control
  characters, cut sheet names to 31 characters and remove `[]:*?/\`. A string that starts with
  `=` stays a string (never a formula). No new dependency.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run xlsxWriter` passes: a round trip through
  `readXlsx` (from `knowledge/office.ts`) gives back the sheet names, header and rows for 2
  sheets; `"Cửa đi"` survives; `12.5` comes back as a number; `"=1+1"` comes back as text; a
  40-character sheet name is cut. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** None (T19 uses it, does not edit it).

#### T06 — Docs sync after wave 1

- **Goal.** Bring `docs/architecture.md` and `CHANGELOG.md` in line with the code and with the
  wave 1 PRs, in one place, so wave 1 has no docs conflicts.
- **Files.** `docs/architecture.md` (12.2 status table), `CHANGELOG.md` (`[Unreleased]`).
- **What to do.** (1) Add the status rows and changelog lines that the PR texts of T01–T05
  give. (2) Fix the four stale points listed at the end of section 3 of this plan; check each one
  in the code first and write only what you can see there. (3) Add one row "BIM focus plan" that
  links to this file. Change no other text.
- **Checks.** `git diff --stat` shows only the two files. Every new table row names a file that
  exists (`ls` each path). Then STD.
- **Size / tier.** S / haiku. **Depends on.** T01–T05 merged; best also after SUB.
- **Files shared with.** DOCS: every later task.

#### T07 — Discipline profile schema

- **Goal.** Make "discipline" a typed thing: a profile with instructions, skills, checks and
  Revit categories. Four built-in profiles as **data**: ARC, CnS, MEP, Prefab.
- **Files.** New `packages/protocol/src/disciplines.ts` and `disciplines.test.ts`; one export
  line in `index.ts`; `packages/protocol/src/agentPresets.ts` (one optional field).
- **What to build.** `DisciplineProfileSchema` (zod): `id` (`/^[a-z0-9][a-z0-9-]{0,23}$/`),
  `code` (2–6 upper-case letters, shown as the badge: `ARC`, `CNS`, `MEP`, `PRE`), `name`,
  `description`, `instructions` (max 8,000 characters), `categories: string[]` (Revit category
  names the team owns), `skills: string[]` (skill slugs), `checks: CheckDef[]` (reuse
  `CheckDefSchema` from `checks.ts`), `hosts: ("revit" | "autocad" | "sketchup" | "archicad" |
  "tekla")[]` (the programs whose tools the discipline agent gets; defaults in section 4.4),
  `readOnly: boolean` (default true: the discipline agent gets read tools only). `BUILTIN_DISCIPLINES`: four profiles with real text — skills are the
  slugs of T03 for that discipline; checks: one `revit_parameters` check per profile (ARC: Doors
  and Walls → "Fire Rating"; CnS: Structural Columns, Structural Framing → "Mark"; MEP: Ducts,
  Pipes → "System Name"; Prefab: Assemblies → "Mark") and one `revit_naming` check for sheets
  with the discipline letter. `disciplinePresetId(id)` → `preset-disc-<id>`.
  `disciplinePreset(profile, { accountId, model })` → an `AgentPreset` input (name = profile
  name, instructions = profile instructions + a line listing its categories, tools read-only when
  `readOnly`). In `agentPresets.ts` add `discipline: z.string().max(24).optional()` to
  `AgentPresetBaseSchema`. No model id anywhere: `accountId` and `model` are arguments.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run disciplines` passes: the four
  built-in profiles parse; every check in them parses with `CheckDefSchema`; `disciplinePreset`
  output parses with `AgentPresetSchema` and carries `discipline`; ids are unique; every
  built-in profile has at least one host, and CnS and Prefab include `tekla`.
  `pnpm --filter @t3lab/core exec vitest run agentPresets` still passes. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** — (uses T03 slugs as plain strings).
- **Files shared with.** `index.ts`: T01, T22, T27. `agentPresets.ts`: none.

#### T08 — Discipline store, RPC and "make agents"

- **Goal.** Keep discipline profiles in the data folder and turn them into agents with one call.
  The model comes from the provider's live list that the user picks.
- **Files.** New `apps/core/src/disciplines/store.ts`, new `apps/core/src/api/disciplinesRpc.ts`,
  new `apps/core/test/disciplines.test.ts`; request schemas in
  `packages/protocol/src/disciplines.ts`; one spread line in `api.ts`; wiring in `app.ts` /
  `server.ts`; scopes in `devices.ts`.
- **What to build.** `DisciplineStore` on `disciplines.json` (same write-through-temp-file way as
  `apps/core/src/orchestrator/opsStore.ts`); when the file is missing, the built-in four.
  RPC: `disciplines.list`, `disciplines.save` (one profile), `disciplines.remove`,
  `disciplines.reset` (back to built-in), `disciplines.makeAgents`
  (`{ ids: string[]; accountId: string; model: string }`): for each id, save or update the preset
  `preset-disc-<id>` through the existing preset store (`apps/core/src/agents/presets.ts`), and
  return the presets. `makeAgents` refuses a model that is not in the account's live list (use the
  same check the preset save uses). UI token only for save / remove / reset / makeAgents;
  `disciplines.list` may be read by a paired device.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run disciplines` passes: list gives four
  built-ins with no file; save then list keeps a change; `makeAgents` with the mock provider
  makes four presets with `discipline` set and read-only tools; a second call updates, not
  duplicates; an unknown model is refused. `v1Scopes` passes. Then STD and DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T07.
- **Files shared with.** API, WIRE, DOCS. `disciplines.ts`: T29.

#### T09 — Disciplines tab in Builder

- **Goal.** A screen where the BIM manager sees the four disciplines, edits their text, and makes
  the four agents by picking one account and one model.
- **Files.** New `apps/desktop/src/views/DisciplinesPanel.tsx` and `DisciplinesPanel.test.tsx`;
  `apps/desktop/src/views/BuilderView.tsx` (one tab); I18N (`disciplines` namespace).
- **What to build.** List of profiles (badge with `code`, name, number of skills and checks).
  Edit form: name, description, instructions, categories (comma list), skills (multi-select from
  `skills.list`), read-only switch. Button "Make agents": account and model pickers filled from
  the live model lists (reuse the pickers of `AgentPresetsPanel.tsx`), then
  `disciplines.makeAgents`. "Reset to built-in" asks first. Follow `DESIGN.md` and
  `design/design-system/tokens.css`; no new colours.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run DisciplinesPanel` passes: the four
  profiles render; "Make agents" is disabled until a model is picked; a save calls
  `disciplines.save`. `pnpm --filter @t3lab/desktop exec vitest run i18n` passes (en and vi have
  the same keys). Then STD and DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T08.
- **Files shared with.** I18N, DOCS. `BuilderView.tsx`: T31.

#### T10 — Audit RPC in the Core

- **Goal.** Serve audit rows across all chats for a time range, and write them as a CSV file.
- **Files.** New `apps/core/src/api/auditRpc.ts`, new `apps/core/test/auditRpc.test.ts`;
  `apps/core/src/bus/store.ts` (one read method if `recentEvents` is not enough); request
  schemas at the end of `packages/protocol/src/audit.ts`; one spread line in `api.ts`; wiring in
  `server.ts`; scopes in `devices.ts`.
- **What to build.** `audit.list` `{ since: ISO; until?: ISO; projectId?: string; includeReads?: boolean; limit ≤ 5000 }`
  → `{ rows: AuditRow[]; truncated: boolean }`, each row also with the chat title and project
  name. `audit.export` (same filter) → `{ file: string; rows: number }`: writes
  `audit-<from>-<to>.csv` into the data folder's `exports/` (use the folder the report export
  already uses; see `apps/core/src/reports/reports.ts`). Add the rows of the `device_audit`
  table for the same range as rows with `who.kind = "device"` (read `apps/core/src/remote/devices.ts`).
  UI token only (not for paired devices, not for the CLI).
- **Checks.** `pnpm --filter @t3lab/core exec vitest run auditRpc` passes: after a mock run with
  one approved write, `audit.list` has the tool call and the approval; `projectId` filters;
  `audit.export` writes a file whose first bytes are the UTF-8 BOM; a device token is refused.
  `v1Scopes` passes. Then STD and DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T01.
- **Files shared with.** API, WIRE, DOCS. `audit.ts`: T25.

#### T11 — Audit log view and CSV export

- **Goal.** Settings → Audit log: a table of who did what, with filters and an Export button.
- **Files.** New `apps/desktop/src/views/AuditLogPanel.tsx` and `AuditLogPanel.test.tsx`;
  `apps/desktop/src/views/SettingsView.tsx` (one section); I18N (`audit` namespace).
- **What to build.** Filters: date range (today, 7 days, 30 days, custom), project, "include
  read tools". Columns: time, who, action, tool, target, result, chat (click opens the chat at
  that message). Export calls `audit.export` and shows the file path with "Open folder" (reuse
  the helper in `apps/desktop/src/core/shell.ts`). Empty state text. No auto refresh; a Refresh
  button.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run AuditLogPanel` passes: rows render
  from a fake client; changing the range calls `audit.list` again; Export calls `audit.export`.
  `i18n` test passes. Then STD and DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T10.
- **Files shared with.** I18N, DOCS. `SettingsView.tsx`: T24, T31, T32.

#### T12 — Pin Revit add-in 1.2.0

- **Goal.** Make review-before-apply for Revit work out of the box, by pinning the add-in
  release that has `dry_run`.
- **Files.** `packages/protocol/src/addins.lock.json`, `apps/core/test/hostContract.test.ts`,
  fixtures under `apps/core/test/fixtures/addins/`.
- **What to do.** Only when the tag `v1.2.0` exists in `thanhtranarch/t3lab_mcp-revit` (if not,
  stop and report). Follow the `_comment` in the lock file: run `node scripts/addins-bump.mjs`
  (read its usage first), check the SHA-256, copy the release's `tools_snapshot.json` over the
  1.2.0 fixture, and change the test block "the Revit 1.2.0 snapshot (… not pinned yet)" so it
  now expects the pinned fixture. Do not loosen any other assertion.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run hostContract hostInstall hostCatalogEntries revitPreview`
  passes. Then STD and DOCS (remove the "not pinned" notes).
- **Size / tier.** S / haiku (sonnet if the test block needs real changes). **Depends on.** The
  owner publishes add-in 1.2.0 (Q3).
- **Files shared with.** DOCS only.

#### T13 — Rule tests for `subagents_run`

- **Goal.** Lock the safety rules of subagents with tests, before disciplines build on them
  (idea I1 from T3 Code).
- **Files.** New `apps/core/test/subagentsRules.test.ts`. Core source only if a rule is missing;
  then stop and report first.
- **What to test.** (1) An agent that signs in with a Google consumer account (rule 9 in
  `architecture.md` 4.3) is refused as a subagent, with a clear message. (2) A subagent's
  permission mode is never wider than the parent chat's. (3) Stop on the parent run stops every
  subagent. (4) Each subagent's writes are staged in its own chat's change set; nothing is
  applied. (5) More than `subagentsMax` agents is refused. Use the test helpers of
  `apps/core/test/hub2.test.ts`.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run subagentsRules hub2` passes. Then STD.
  If a rule fails, do not change the test: open the PR with the failing case marked and ask.
- **Size / tier.** S / sonnet. **Depends on.** SUB.
- **Files shared with.** None.

#### T14 — `/discipline-review` skill

- **Goal.** One command that opens one read-only agent per discipline on the same model and
  merges their findings into issues. This is the first full "four teams, one gateway" flow.
- **Files.** `apps/core/src/skills/builtin.ts`, `apps/core/test/skills.test.ts`.
- **What to build.** A built-in skill `discipline-review` (arguments: `disciplines`, default
  `arc,cns,mep,prefab`; `scope`, default "the active Revit document"). Steps for the Assistant:
  call `agents_list`; for each wanted discipline find the agent whose id is
  `preset-disc-<id>`; if one is missing, say "make the agents in Builder → Disciplines" and
  stop; call `subagents_run` once with one entry per discipline, each task = "run your
  discipline's checks on <scope>, read only, answer as a table: element id, category, problem,
  suggested fix"; then file every finding with `issues.add` (T17) with the discipline as a label;
  end with one table: discipline, findings, worst 3. It must say: never call a write tool.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run skills` passes with the new slug in the
  list and a render test. A new test in `apps/core/test/hub2.test.ts` or a new file runs the mock
  provider through the skill text and sees one `subagents_run` call with 4 agents. Then STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** SUB, T03, T08, T17.
- **Files shared with.** `builtin.ts`: T03, T20. DOCS.

#### T15 — Discipline badge and group in the agent lists

- **Goal.** Show which agent belongs to which discipline: a small code badge (ARC, CNS, MEP,
  PRE) in the agent picker, in the "N subagents" row and in the audit view.
- **Files.** `apps/desktop/src/views/agentGroups.ts`, `AgentPicker.tsx`,
  `apps/desktop/src/views/Hub2Parts.tsx` (the subagents row), new small `DisciplineBadge.tsx`,
  tests next to them; I18N.
- **What to build.** `agentGroups.ts`: a first group "Disciplines" for presets that have
  `discipline`. Badge = the profile's `code` in the neutral chip style of `DESIGN.md`.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run Hub2Parts AgentPicker agentGroups`
  passes with a case for a discipline preset. Then STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** SUB, T08.
- **Files shared with.** I18N, DOCS. `Hub2Parts.tsx`: SUB only.

#### T16 — Issues as tasks: fields and `issues.update`

- **Goal.** An issue becomes a task: it has an owner, a discipline and a due date, and it can be
  changed after it was made.
- **Files.** `packages/protocol/src/issues.ts`, `packages/protocol/src/clash.ts` (where
  `issues.list` lives: add the new methods there), `apps/core/src/issues/store.ts`, the RPC
  handler of `issues.list` (find it with `grep -rn '"issues.list"' apps/core/src`), new
  `apps/core/test/issues.test.ts`; `packages/protocol/src/issueReport.ts` (3 new CSV columns);
  `devices.ts`.
- **What to build.** Optional fields on `Issue`: `assignee?: string` (free text, max 120),
  `discipline?: string` (a profile id), `dueDate?: string` (`YYYY-MM-DD`), `updatedAt?`.
  `IssueStore.update(projectId, id, patch)` and `remove`. RPC `issues.update`
  (`status`, `priority`, `assignee`, `discipline`, `dueDate`, `title`, `description`, `labels`)
  and `issues.remove`. Old stored issues without the fields must still load. Add "Assignee",
  "Discipline", "Due" at the **end** of `ISSUE_CSV_COLUMNS`. BCF export: write `AssignedTo` and
  `DueDate` when set (see `apps/core/src/reports/bcf.ts`; keep the schema test green).
- **Checks.** `pnpm --filter @t3lab/core exec vitest run issues clash checksReports bcfSchema`
  passes: update changes only the given fields; a bad date is refused; an old issue file loads.
  `v1Scopes` passes. Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `issues.ts`, `issueReport.ts`: T17, T19, T22. DOCS.

#### T17 — `issues.add` tool for agents

- **Goal.** Let an agent file its findings as issues, so a check ends in tasks and not only in
  chat text.
- **Files.** New `apps/core/src/tools/issues.ts`, new `apps/core/test/issuesTool.test.ts`;
  register in `app.ts`.
- **What to build.** Tool server `issues` with `list` (**read**: project issues, filter by
  status, discipline) and `add` (**write**: up to 50 issues per call; each with title,
  description, priority, labels, discipline, elements by Revit ElementId or IFC GUID). `add`
  asks for approval like any write tool (one card for the whole call, showing the count and the
  first titles). `createdBy` = the agent's label. Source `{ kind: "agent", conversationId, runId }`.
  The same finding (same title + same element ids) is not added twice.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run issuesTool` passes: `add` without
  approval adds nothing; with approval, `issues.list` RPC shows the issues; duplicates are
  skipped; 51 issues are refused. `permissionRules` tests still pass. Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T16.
- **Files shared with.** WIRE, DOCS.

#### T18 — Issues board view

- **Goal.** One screen for the coordinator: all issues of a project by status, with filters for
  discipline and owner, and quick edits.
- **Files.** New `apps/desktop/src/views/IssuesBoard.tsx` and test; the place that opens the
  Clashes panel (find `ClashesPanel` in `App.tsx` / `ModelsView.tsx`) gets an "Issues" entry;
  I18N (`issues` namespace; check for an existing one first).
- **What to build.** Columns Open / In progress / Resolved / Closed; a card shows title,
  discipline badge, owner, due date (red when past), element count. Click → side form with
  `issues.update`. Filters: discipline, owner, source. Buttons: Export (opens the existing
  `IssueExport.tsx`), "Select in Revit" for an issue with element ids (reuse the call the
  Clashes panel uses). No drag and drop in this task; a status select is enough.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run IssuesBoard` passes: issues land in
  the right column; a status change calls `issues.update`; the discipline filter works.
  `i18n` passes. Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T16.
- **Files shared with.** I18N, DOCS.

#### T19 — Excel export tool and report format

- **Goal.** Excel as an output everywhere CSV is one today: issue reports, change set reports,
  batch reports, and a tool for the assistant.
- **Files.** `packages/protocol/src/issueReport.ts` (format `xlsx`), `apps/core/src/reports/reports.ts`,
  `apps/core/src/tools/excel.ts` (add `export`), `apps/desktop/src/views/IssueExport.tsx`
  (one more format button), tests `checksReports.test.ts`, `excelTools.test.ts`; I18N.
- **What to build.** `ReportFormat` gets `"xlsx"` (MIME
  `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, ext `xlsx`); the report
  service writes sheet 1 "Issues" with the CSV columns and sheet 2 "Summary" (counts by status,
  by discipline). Tool `excel.export` (**write**, staged in the file change set like
  `files.write`): `path` ending in `.xlsx` inside the project folder, `sheets` (name, header,
  rows; at most 20 sheets, 50,000 rows in all).
- **Checks.** `pnpm --filter @t3lab/core exec vitest run checksReports excelTools changesets`
  passes: `report.export` with `xlsx` gives a file that `readXlsx` reads with 2 sheets;
  `excel.export` stages a file and writes nothing before Apply. Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T05 (and T02 for the tool file).
- **Files shared with.** `excel.ts`: T02. `issueReport.ts`: T16. I18N, DOCS.

#### T20 — Skill "Excel → Revit parameters"

- **Goal.** The common round trip: a team fills parameters in Excel, and the Harness puts them
  into the model through a reviewed change set.
- **Files.** `apps/core/src/skills/builtin.ts`, `apps/core/test/skills.test.ts`.
- **What to build.** Built-in skill `excel-to-revit-parameters` (arguments: `file`, `sheet`,
  `id_column` default "ElementId"). Steps: read the header with `excel.sheets`; read rows with
  `excel.read` in pages; compare with the model's current values (the Revit read tool for
  parameters; take the name from the 1.2.0 snapshot); show a table of differences only; stop and
  ask; only after "yes" call the Revit write tool for parameters with `dry_run` so the changes
  land in a change set. Rows with unknown ids or read-only parameters go into a "skipped" table.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run skills` passes; every tool name in the
  text exists (grep as in T03). Then STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** T02.
- **Files shared with.** `builtin.ts`: T03, T14. DOCS.

#### T21 — XLSX and DOCX as chat attachments

- **Goal.** Drop a workbook or a Word file on the composer and ask about it (status row
  "Composer", Not done: DOCX / XLSX).
- **Files.** `apps/core/src/composer/attachments.ts`, `apps/core/test/composer.test.ts`,
  `packages/protocol/src/composer.ts` (allowed types), the composer's file filter in
  `apps/desktop/src/views/ComposerParts.tsx`; I18N if a new message is needed.
- **What to build.** In the same way as "PDF text": XLSX → Markdown tables per sheet through
  `readXlsx` / `tableGroups`; DOCX → text through `readDocx` (both in `knowledge/office.ts`).
  Respect the model-aware limits already used for PDF text (cut with a note "first N rows").
- **Checks.** `pnpm --filter @t3lab/core exec vitest run composer limits` passes with one XLSX
  and one DOCX case from `test/fixtures/makeOffice.ts`. Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** I18N, DOCS.

#### T22 — Teams card builder (pure)

- **Goal.** Build the message for a Teams channel from an issue report or a run summary, as
  plain data. No network in this task.
- **Files.** New `packages/protocol/src/teamsCard.ts` and `teamsCard.test.ts`; export line in
  `index.ts`.
- **What to build.** `issueReportCard(report, { title, maxRows = 10 })` and
  `runSummaryCard(summary, { chatTitle })` → an Adaptive Card JSON object (version 1.4) wrapped
  in the message envelope `{ type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content }] }`.
  Content: title, counts by status and by discipline, the first `maxRows` issues (title, owner,
  due), "and N more". No element ids over 20 per row, no file paths outside the project name,
  total size under 24 KB (cut rows until it fits). **[ASSUMPTION]** This envelope is what a Teams
  "Workflows" webhook accepts; T23 checks it against Microsoft's current page.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run teamsCard` passes: 30 issues give 10
  rows and "20 more"; the JSON is under 24 KB with 500 issues; Vietnamese text is kept; no key
  holds a value that looks like a path with a drive letter. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** T16 (fields).
- **Files shared with.** `index.ts`: T01, T07, T27.

#### T23 — Teams webhook sender and settings

- **Goal.** Post a card to one Teams channel per project through a webhook URL the user pastes.
  Every post asks first.
- **Files.** New `apps/core/src/notify/teams.ts`, new `apps/core/src/api/notifyRpc.ts`, new
  `apps/core/test/notifyTeams.test.ts`; schemas in `packages/protocol/src/teamsCard.ts`;
  `packages/protocol/src/itPolicy.ts` (one switch `teamsPosts`, default allowed) and its test;
  API, WIRE, `devices.ts`.
- **What to build.** The webhook URL is a secret: keep it in the OS keychain through the
  existing secret source (see how custom server keys are kept; `apps/desktop/src/core/secrets.ts`
  and the Core's `SecretSource`), never in a JSON file and never in an event. RPC
  `notify.teams.status` (is a URL set, for which project), `notify.teams.test`,
  `notify.teams.post` (`{ projectId, source: ReportSource | { kind: "run"; runId } }`). The post
  goes through the app's proxy settings (`apps/core/src/net`), has a 15 s timeout, and allows
  only `https` hosts that end in `.webhook.office.com`, `.logic.azure.com` or
  `.powerplatform.com` **[ASSUMPTION — check Microsoft's current docs and list the hosts you
  found in the PR]**. Add the call to the "Network calls" list (architecture 9.6) and its test.
  A paired phone may not post.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run notifyTeams itPolicy network` passes
  against a local fake HTTPS or HTTP test server: a post sends the card; a URL on another host
  is refused; the policy switch off refuses; the URL never appears in events or logs (assert on
  the masker). Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T22 and the owner's answer to Q1.
- **Files shared with.** API, WIRE, DOCS. `itPolicy.ts`: T31.

#### T24 — Teams in the UI

- **Goal.** Connections → Teams (paste the webhook URL, Test), and a "Post to Teams" button
  where reports are exported.
- **Files.** New `apps/desktop/src/views/TeamsPanel.tsx` and test; `ConnectionsView.tsx` (one
  section); `IssueExport.tsx` (one button); I18N (`teamsPost` namespace — not `team`, which is
  the shared folder).
- **What to build.** The URL field is write-only (shows "set" or "not set"). "Post to Teams"
  opens a confirm dialog that shows the card text before it is sent. Clear error texts for
  "refused by policy", "host not allowed", "no URL".
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run TeamsPanel` passes; `i18n` passes.
  Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T23.
- **Files shared with.** I18N, DOCS. `IssueExport.tsx`: T19. `ConnectionsView.tsx`: none.

#### T25 — Who on events: device and Windows user

- **Goal.** The audit log must say which person and which device acted, not only "user".
- **Files.** `packages/protocol/src/events.ts` (`EventMeta`), `apps/core/src/api/server.ts`
  (where `chat.send`, `permission.respond`, `changeset.apply`, `consent.respond` make events),
  `packages/protocol/src/audit.ts` (use the new fields), tests `deviceRun.test.ts`,
  `audit.test.ts`.
- **What to build.** `EventMeta.via?: { device?: { id: string; name: string }; osUser?: string; machine?: string }`.
  The Core fills `osUser` and `machine` once at start (`os.userInfo().username`,
  `os.hostname()`), and `device` when the call came with a device token. Only events a person
  causes get `via` (message from the user, permission answer, apply, discard, consent). The
  audit row's `who` shows "name (device)" when set. Old events without `via` still work.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run deviceRun auditRpc` and
  `pnpm --filter @t3lab/protocol exec vitest run audit` pass, with a case where a paired device
  approves and the row names the device. Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** SUB (it edits `events.ts`), T01, T10.
- **Files shared with.** `events.ts`: SUB. `audit.ts`: T10. WIRE, DOCS.

#### T26 — Overlap of open change sets

- **Goal.** When two agents (for example two discipline agents) staged changes to the same Revit
  element or the same file, say so before Apply.
- **Files.** `packages/protocol/src/changesets.ts` (pure function + test file
  `changesets.test.ts`, new), `apps/core/src/changesets/` (call it in apply), `ChangeBars.tsx`
  or `RevitChangeSetPanel.tsx` (one warning line), I18N.
- **What to build.** `changeSetOverlaps(sets: ChangeSet[]): { key: string; kind: "element" | "file"; setIds: string[] }[]`
  over open sets of one project: same Revit document + same element id, or same file path.
  `changeset.apply` refuses with a clear code when the set overlaps another open set, unless the
  call says `acceptOverlap: true`; the UI shows "also changed in: <chat title>" and asks.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run changesets` and
  `pnpm --filter @t3lab/core exec vitest run changesets revitPreview` pass, with: two sets, one
  shared element → one overlap; apply refused, then allowed with the flag. Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `changesets.ts`: T27. `RevitChangeSetPanel.tsx`: T28. I18N, DOCS.

#### T27 — Review guide for change sets (pure)

- **Goal.** Turn a long change set into an ordered tour (idea I3): risky things first, routine
  things grouped.
- **Files.** New `packages/protocol/src/reviewGuide.ts` and `reviewGuide.test.ts`; export line
  in `index.ts`.
- **What to build.** `buildReviewGuide(set: ChangeSet, opts?: { ownCategories?: string[] }): ReviewStop[]`.
  A stop: `title`, `level: "look_closely" | "normal" | "routine"`, `itemIds`, `why`. Rules, in
  this order: deleted elements; created elements; changes to type or family; changes to elements
  whose category is not in `ownCategories` (another discipline's elements); a parameter whose
  new value is empty; then one stop per (category, parameter) with the count and 3 examples;
  stops with the same old → new value on over 20 elements are `routine`. No model call. Read the
  Revit item shape in `changesets.ts` first (read only).
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run reviewGuide` passes: a set with 1
  delete and 200 equal renames gives 2 stops in that order; every item id is in exactly one
  stop; an empty set gives no stops. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `index.ts`: T01, T07, T22.

#### T28 — Review guide in the Revit change set panel

- **Goal.** Show the tour: a "Guide" switch above the table that lists the stops; a click on a
  stop filters the table and selects the elements in Revit.
- **Files.** `apps/desktop/src/views/RevitChangeSetPanel.tsx` and its test; I18N.
- **What to build.** Stops as a list with a level mark ("Look closely" first). "Exclude this
  stop" unticks its items through the existing `changeset.exclude`. `ownCategories` come from
  the chat's agent when it has a discipline (else none).
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run RevitChangeSetPanel` passes with a
  guide case; `i18n` passes. Then STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** T27.
- **Files shared with.** `RevitChangeSetPanel.tsx`: T26. I18N, DOCS.

#### T29 — Discipline check packs in project checks

- **Goal.** One button adds a discipline's checks to a project, so "checks after Apply" match
  the team that works in it.
- **Files.** `apps/desktop/src/views/ProjectChecks.tsx` and a test; I18N.
- **What to build.** "Add checks of a discipline" → list from `disciplines.list` → merges that
  profile's `checks` into the project's checks through `checks.set`; a check with the same id is
  not added twice (ids are prefixed with the discipline id).
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run ProjectChecks` passes: adding MEP
  twice gives its checks once. `i18n` passes. Then STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** T07, T08.
- **Files shared with.** I18N, DOCS.

#### T30 — Eval baseline compare

- **Goal.** Prove that a prompt, skill or tool-text change did not make BIM answers worse
  (idea I4).
- **Files.** `apps/core/bench/eval-bim.ts`, `apps/core/src/evals/bim.ts` and `bim.test.ts`,
  `evals/bim/README.md`.
- **What to build.** `pnpm eval:bim … --baseline <results file>`: after the run, print one line
  per group "now / before / change", and the ids of items that passed before and fail now. Exit
  code 1 when any group dropped by more than `--max-drop` points (default 5). The compare
  function is pure and tested. Refuse to compare different set versions or different models. Add
  a README part "Rules for items": an item comes from a real case; add it before the fix; never
  loosen an item to pass.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run bim` passes with compare cases (equal,
  one drop, other version). `pnpm eval:bim --check` passes. Then STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** — (merge after T04 to avoid a README conflict).
- **Files shared with.** `evals/bim/README.md`, `bim.test.ts`: T04. DOCS.

#### T31 — Labs switch for non-BIM screens

- **Goal.** New users see BIM work first. Screens that do not serve it move behind one switch.
- **Files.** `apps/desktop/src/core/chatPrefs.ts` or the settings store that holds per-PC UI
  choices (find where the theme choice is kept: `apps/desktop/src/core/theme.ts`),
  `SettingsView.tsx`, `BuilderView.tsx`, `ConnectionsView.tsx`, `KnowledgeView.tsx`, tests,
  I18N; `packages/protocol/src/itPolicy.ts` only if the owner wants IT to force it off.
- **What to build.** Settings → "Labs" with one switch "Show advanced agent features" (off by
  default for new installs, **on** for an install that already used one of them — check for
  saved A2A agents, group chats or a routing table). When off, hide: A2A remote agents and
  "Publish agents", Group chat entry, Router panel, vector map and query probe. Nothing is
  deleted; RPCs still work.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run Sections Placeholders RunViews`
  and a new `Labs.test.tsx` pass: off hides the four entries, on shows them. `i18n` passes. Then
  STD, DOCS.
- **Size / tier.** M / sonnet. **Depends on.** Owner's answer to Q4.
- **Files shared with.** `SettingsView.tsx`: T11, T24, T32. `BuilderView.tsx`: T09. I18N, DOCS.

#### T32 — Tool rows in chat: all / failed / none

- **Goal.** Less noise for engineers (idea I5): show every tool row, only failed ones, or none.
  Approvals, questions and errors always show.
- **Files.** `apps/desktop/src/core/chatPrefs.ts` and test, `apps/desktop/src/views/RunSteps.tsx`,
  `SettingsView.tsx` (one select), I18N.
- **What to build.** A per-PC choice `toolRows: "all" | "failed" | "none"` (default `all`). In
  `failed` and `none`, a running tool shows as one "Working…" line. Live graph and Sequence are
  not changed.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run chatPrefs steps` passes with the
  three modes; an approval card renders in every mode. `i18n` passes. Then STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** —
- **Files shared with.** `SettingsView.tsx`: T11, T24, T31. I18N, DOCS.

#### T33 — Run summary: naming checks and discipline

- **Goal.** The run summary card shows the naming-rule result (status row "Run summary", Not
  done) and the discipline of the agent that ran.
- **Files.** `packages/protocol/src/runSummary.ts` and test, `RunSummaryCard.tsx`, I18N.
- **What to build.** Read the check results stored on the applied change set (kind
  `revit_naming`) into a row "Naming: n pass / m fail"; add `discipline?` from the agent preset.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run runSummary` and
  `pnpm --filter @t3lab/desktop exec vitest run RunSummaryLine` pass. Then STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** SUB (it edits `runSummary.ts`), T08.
- **Files shared with.** `runSummary.ts`: SUB. I18N, DOCS.

#### T34 — Design: scheduled model checks with questions

- **Goal.** Write the design (no code) for runs that start on a timer, run a discipline's checks
  on a project folder or an open model, and **stop at a question** that waits in one list
  (ideas I2 and the planned Inbox). It must keep rule 9 (no Google-login agents in schedules) and
  "ask before any write".
- **Files.** New `docs/design-scheduled-checks.md` only.
- **What to write.** Data model (schedule, run, question with fixed choices, answer with who and
  when), how it reuses batch runs (`apps/core/src/batch/batch.ts`) and `ask_user`, what happens
  when the PC or Revit is off, limits, the audit rows it adds, and a task list of at most 8
  tasks in the format of this plan.
- **Checks.** The file exists; it has the sections above; every code path it names exists
  (`ls`). No other file changes.
- **Size / tier.** M / opus or fable. **Depends on.** —
- **Files shared with.** None.

#### T35 — Scenario eval harness on the fake Revit add-in

- **Goal.** Measure a whole task, not one answer: "find the sheets that break the rule, propose
  renames, wait for approval, apply". This is the "task a BIM engineer can finish" measure.
- **Files.** New `apps/core/src/evals/scenario.ts` and test, new `evals/bim/scenarios/*.json`
  (3 scenarios), `apps/core/bench/eval-bim.ts` (`--scenario`), `evals/bim/README.md`.
- **What to build.** A runner that starts the Core's native agent against
  `apps/core/test/fakeHostAddin.ts` with a scripted approver, and scores from **events**: right
  tools called, a change set with the expected items, nothing applied without approval, steps
  and tokens used. The design choices (how the fake model state is described in JSON, how
  approval scripts work) are the hard part; write them at the top of `scenario.ts`.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run scenario` passes with the mock
  provider playing a perfect and a wrong agent. `pnpm eval:bim --scenario --check` passes. STD,
  DOCS.
- **Size / tier.** M / opus or fable (then more scenarios are sonnet work). **Depends on.** —
- **Files shared with.** `eval-bim.ts`, README: T30. DOCS.

#### T36 — Design: review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla

- **Goal.** Say what each program part (other repositories) must offer so its writes get the
  same approval and audit as Revit, and what changes here. One contract for all four, with a
  short section per program for what differs.
- **Files.** New `docs/design-host-review.md` only.
- **What to write.** Read `apps/core/src/hosts/preview.ts`, `apps/core/src/hosts/client.ts`, the
  Revit protocol notes they name, `ChangeSetTarget` in `packages/protocol/src/changesets.ts`
  (today `"files" | "revit" | "autocad"`), `docs/sketchup-archicad.md` and T38's `docs/tekla.md`
  if it exists. For each program: what a dry run returns, what one apply is (SketchUp:
  `start_operation` / `commit_operation`, one undo step; Archicad: Tapir commands; Tekla: what
  T38 found about commits and undo), how a write is checked after apply, and what the audit row
  (T01) records. Then the Harness tasks (at most 6) in the format of this plan.
- **Checks.** The file exists; names only code that exists. No other file changes.
- **Size / tier.** M / opus or fable. **Depends on.** — (better after T38).
- **Files shared with.** None.

#### T37 — Tekla in the host lists (planned entry, drawing rule)

- **Goal.** Show Tekla in Connections as "not released yet", like SketchUp and Archicad, and
  apply the drawing rule to Tekla tools from day one.
- **Files.** `packages/protocol/src/cli.ts` and `cli.test.ts`; `apps/core/src/tools/catalogEntries.ts`
  and its test (find it with `grep -rl t3lab-archicad apps/core/test`); `README.md` table "T3Lab
  MCP servers".
- **What to build.** (1) Add `"t3lab-tekla"` to `HOST_DRAWING_SERVERS`, and add Tekla to
  `HOST_DRAWING_RULE` (draw in the open Tekla model with its tools; never create or open Tekla
  model files or IFC files to draw). Keep every current sentence. (2) A catalogue entry
  `t3lab-tekla` in the form of `t3lab-archicad`: `planned: true`, `platforms: ["win32"]`,
  `repoUrl` = the repository the owner named in Q8, `hostPart` from T38's recommendation,
  `bridge: ["T3LabTekla", "bridge.py"]`, `install.command: ""` with the "not released yet" note.
  (3) One README row. Change no Revit, AutoCAD, SketchUp or Archicad text.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run cli` passes with Tekla added to the
  host tests; the catalogue test passes with the new entry shown as planned. Then STD and DOCS.
- **Size / tier.** S / sonnet. **Depends on.** Q7 and Q8 (the owner wants Tekla and has made
  the repository); best after T38.
- **Files shared with.** HOSTS (T12, T39), `README.md`.

#### T38 — Research note: Tekla Open API for `t3lab_mcp-tekla`

- **Goal.** Do for Tekla what `docs/sketchup-archicad.md` did for SketchUp and Archicad: prior
  art, the API's limits, and a recommended shape for the T3Lab program part.
- **Files.** New `docs/tekla.md` only.
- **What to write.** Web research only; install and run nothing. Follow the form and the rules
  of `docs/sketchup-archicad.md` (a date, the source of every point, "not verified" where you
  could not confirm). Answer: (1) how an outside process connects to a running Tekla Structures
  (Open API, `Model`, connection status) and whether it needs a licence or a running UI; (2) how
  the API is tied to Tekla versions (packages, a build per version or not), and which .NET it
  needs; (3) threads, long calls and whether API writes can be undone or grouped (commit,
  undo); (4) reading: selection, filters, parts, assemblies, numbering, user-defined attributes,
  report properties, drawings; (5) existing MCP servers or AI tools for Tekla, with licence and
  activity; (6) licence terms for building and shipping a tool on the Open API. Then a
  recommendation in the form of section C there: the shape (a .NET process on the T3Lab wire
  with the Python bridge, or something else), a first tool list (read first, writes with a dry
  run), and the risks.
- **Checks.** The file exists; every point has a source link or says "not verified"; no other
  file changes.
- **Size / tier.** M / sonnet (needs web access). The owner reviews the recommendation.
  **Depends on.** —
- **Files shared with.** None.

#### T39 — Pin the first SketchUp and Archicad releases

- **Goal.** When `t3lab_mcp-sketchup` or `t3lab_mcp-archicad` publishes its first release, make it
  a real, one-click install like Revit and AutoCAD.
- **Files.** `packages/protocol/src/addins.lock.json`, `apps/core/test/hostContract.test.ts`,
  fixtures under `apps/core/test/fixtures/addins/`, `apps/core/src/tools/catalogEntries.ts`,
  `README.md` table.
- **What to do.** Only for a repository that has a release tag (if none, stop and report). Follow
  the lock file's `_comment` and T12's steps: add the host with tag, SHA-256, size, versions and
  snapshot fixture; remove `planned` from its catalogue entry and put the install command from
  its README. For Archicad, also pin the Tapir release per Archicad version as
  `docs/sketchup-archicad.md` C2 asks; if the lock file has no place for it, add one optional
  field and test it. Do not loosen any assertion.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run hostContract hostInstall hostCatalogEntries`
  passes. Then STD and DOCS.
- **Size / tier.** M / sonnet. **Depends on.** The owner publishes a release (Q3).
- **Files shared with.** HOSTS (T12, T37), `README.md`.

#### T40 — Built-in Tekla skills for CnS and Prefab

- **Goal.** Give the CnS and Prefab teams ready checks in Tekla, as T03 does in Revit.
- **Files.** `apps/core/src/skills/builtin.ts`, `apps/core/test/skills.test.ts`.
- **What to build.** Up to 4 skills in the form of T03: `cns-tekla-part-data` (profile, material
  and class filled), `prefab-tekla-assembly-marks` (numbering up to date, marks unique),
  `prefab-tekla-uda-check` (required user-defined attributes filled; the list is an argument),
  `prefab-tekla-drawing-set` (one drawing per assembly mark, missing drawings). Use only tool
  names from the pinned Tekla tool snapshot. Read only; the last step says "Do not change
  anything…". Add the slugs to the CnS and Prefab profiles of T07.
- **Checks.** As T03, against the Tekla snapshot. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** T03, T07 and a pinned Tekla release.
- **Files shared with.** `builtin.ts`: T03, T14, T20.

### 7.4 Later items without a full task yet

| Id | Item | Note |
|---|---|---|
| L1 | Inbox: one list of approvals, questions and finished subagent runs across chats | Already item P4 in `architecture.md` 12.2 "Later — agent teams"; do after T34's design |
| L2 | BCF import (issues from other tools) | Needs T16 |
| L3 | `.t3lab/project.json` in the project folder (discipline defaults, naming rule); discipline profiles as a Team sync kind | Idea I6 |
| L4 | Publish the audit log to the team folder | [DECISION NEEDED] Q2: privacy and who may read it |
| L5 | Review before apply for AutoCAD, SketchUp, Archicad and Tekla | After T36 and work in each program's repository |
| L6 | Prompt links `t3lab://new?prompt=…` that never send by themselves | Idea I7; touches the Tauri shell |

---

## 8. Wave 1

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

## 9. Open questions for the owner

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
