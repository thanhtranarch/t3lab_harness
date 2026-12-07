# T3Lab Harness — Roadmap

**This is the only file for plans and progress.** It says what is done, what is being built, what
the owner must decide, and what comes next. Other docs describe how the product works; this file
says where the work stands.

| | |
|---|---|
| Updated | 2026-12-07 |
| Working branch | `claude/admiring-euler-cc4xux`, draft PR [thanhtranarch/t3lab_harness#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) |
| Last release | 0.2.0 (2026-12-02), see [CHANGELOG.md](CHANGELOG.md) |

**How to read it.** Part 1 (sections 0–7) takes five minutes: start at section 2. Part 2 holds the
details. Open an appendix only when you work on that task.

| Part 2 | What is in it |
|---|---|
| Appendix A | Product status up to 2026-11-30: what was built (with files), the first 18 steps, MVP / v1 / v2 scope |
| Appendix B | BIM focus plan: fit with the one-gateway picture, task rules (B.7.1), task cards T01–T40 (B.7.3), owner questions |
| Appendix C | Research for host programs: SketchUp and Archicad (C.1), Tekla (C.2) |
| Appendix D | Welcome screen and project menu (T43–T47) |
| Appendix E | Artifacts: design and task cards A01–A20 (E.8.2), questions QA1–QA6 |
| Appendix F | Web chats without their apps: what the vendor terms allow, the connector design (T49) |
| Appendix H | Provider management: list and detail (T52) — being written |
| Appendix G | Install without admin and without download warnings: what T3 Code does, signing options, plan (T51) — being written |

| Mark | Meaning |
|---|---|
| ✅ | Done and merged into `main` |
| 🟢 | Done, in a draft PR (waits for the owner's review) |
| 🔵 | Built and tested on a local branch, not pushed yet |
| 🟡 | Being built or written now |
| ⏸ | Blocked: waits for what the row names |
| ⬜ | Not started |
| ❄ | Frozen: kept in the code, no new work |

**Rules for this file**

- When a task changes state, change its row in section 7 (and section 2 if the area changes) and
  the date above, in the same PR as the work.
- New plans, designs for future work and research for planned work go into this file as an
  appendix. Do not add a new plan or design file under `docs/`.
- These stay where they are, because they describe the product, not the plan:
  [docs/architecture.md](docs/architecture.md) (how it is built),
  [docs/plugins-and-addins.md](docs/plugins-and-addins.md),
  [docs/it-deployment.md](docs/it-deployment.md), [docs/release.md](docs/release.md),
  [README.md](README.md), [DESIGN.md](DESIGN.md). The dated reviews (`docs/review-*.md`) are
  background; what we took from them is in this file.

---

# Part 1 — Status and plan

## 0. Tóm tắt (tiếng Việt)

- **Mục tiêu:** T3Lab Harness là **một cổng (gateway)** cho 4 nhóm **CnS, ARC, MEP, Prefab**:
  dùng chung skills, phê duyệt (approval) và nhật ký (audit log); nối tới Revit, AutoCAD, Tekla,
  SketchUp, Archicad, PDF + Excel, Teams + tasks.
- **Đã xong trên `main`:** sản phẩm nền — MVP, v1 và phần lớn v2 (release 0.2.0). Chi tiết ở
  Phụ lục A.
- **Đã xong, đang ở draft PR #45:** `subagents_run` (mở nhiều agent cùng lúc), 3 check point trên
  site, kế hoạch BIM (nay là Phụ lục B), phần Core của màn hình chào ("Find my projects"), kiểu dữ
  liệu của project menu, nghiên cứu Tekla (Phụ lục C.2), **màn hình chào (welcome screen) đầy
  đủ** (T43, T44) và **project menu** (tên PC, mở thư mục bằng File Explorer / VS Code / terminal,
  project scripts) (T45–T47).
- **Đã build và test trên branch local (chưa push):** Wave 1 — audit log model (T01), đọc Excel
  (T02), 8 skill theo bộ môn (T03), nhóm eval "disciplines" (T04), ghi XLSX (T05).
- **Artifacts giống Claude:** thiết kế xong (T48, Phụ lục E): 6 loại (markdown, code, csv, svg,
  mermaid, html), chạy trong frame cách ly (sandbox), 20 task A01–A20. Chờ owner trả lời QA1–QA6
  rồi build wave A (A01–A05).
- **Dùng Claude.ai, ChatGPT, Gemini trên web, không cần tải app (yêu cầu mới, Phụ lục F):**
  đăng nhập tài khoản claude.ai hay Gemini *bên trong* Harness thì điều khoản của vendor **không cho
  phép**. Các cách được phép: (1) API key tạo trên web (đã chạy được); (2) Harness làm **connector**
  (remote MCP) cho claude.ai và ChatGPT: chat trên web bằng gói của mình, web gọi tool Revit/PDF/Excel
  của Harness — đang thiết kế (T49); (3) "Sign in with ChatGPT" chính thức của OpenAI — chờ quyết định
  open source (T50).
- **Cài không cần quyền admin, tải từ web không bị cảnh báo (yêu cầu mới, Phụ lục G):** đang
  nghiên cứu cách T3 Code deploy và các cách ký code (code signing) cho SmartScreen (T51).
- **Quản lý provider kiểu danh sách + chi tiết (yêu cầu mới, Phụ lục H):** danh sách bên trái
  (trạng thái, công tắc bật/tắt), chi tiết bên phải (trạng thái, tên hiển thị, cài đặt runtime).
  Đang thiết kế (T52). Không lấy "Usage access" (đọc thông tin đăng nhập của vendor, bị cấm) và
  không dùng logo vendor.
- **Owner cần quyết (mục 4):** push Wave 1 thành 5 draft PR? Khi nào release Revit add-in 1.2.0?
  "Teams + tasks" nghĩa là gì? Mỗi nhóm dùng phần mềm nào? Có tạo repo Tekla không? Artifacts
  QA1–QA6. Web chats QW1 (connector hay model) và QW2 (open source hay thương mại).
- **Làm tiếp (mục 5):** Artifacts wave A → thiết kế web chats (T49) và deploy (T51) → Wave 1 PR →
  giai đoạn 1.

## 1. Goal

The owner's picture "with one layer":

```text
        CnS        ARC        MEP        Prefab          (the four teams)
          \          \        /          /
     ┌──────────────────────────────────────────────┐
     │  T3Lab Harness — one gateway                 │
     │  shared skills · approval · audit log        │
     └──────────────────────────────────────────────┘
          /       /       |        \          \
   Revit  AutoCAD  Tekla  SketchUp  Archicad   PDF + Excel   Teams + tasks
```

One Harness runs on each PC, next to Revit. The teams share skills, checks and discipline
profiles through the Team sync folder (assumption; question Q2). Every program joins through the
same host contract (Appendix B.4.4).

## 2. Status at a glance (2026-12-07)

| Area | Status | Tasks | Next |
|---|---|---|---|
| Provider management: list and detail | 🟡 design | T52 | Appendix H |
| Install without admin, no download warning | ✅ per-user installer · ⬜ code signing · 🟡 plan | T51 | Appendix G |
| Base product: install, providers, chat, agents, knowledge, drawings, change sets, phone, IT policy, team sync | ✅ release 0.2.0 (Appendix A) | — | Owner tests on a real Windows PC with Revit; code signing |
| Subagents (`subagents_run`) | 🟢 PR #45 | T41 | Owner review, then T13 |
| Welcome screen (first run) | 🟢 PR #45 | T43, T44 | Owner review |
| Project menu (PC name, Open in, project scripts) | 🟢 PR #45 | T45–T47 | Owner test of the script commands on a real Windows PC |
| Artifacts (as in Claude) | 🟢 design (Appendix E) · ⬜ build | T48, A01–A20 | QA1–QA6, then wave A (A01–A05) |
| Disciplines (CnS, ARC, MEP, Prefab) | 🔵 skills and evals · ⬜ profiles | T03, T04, T07–T09 | Decision D1, then T07 |
| Approval | ✅ engine · ⏸ Revit writes need add-in 1.2.0 | T12, T13, T26–T28 | Q3 |
| Audit log | 🔵 model · ⬜ RPC, view, export | T01, T10, T11, T25 | D1, then T10 |
| Revit | ✅ add-in 1.1.1 pinned · ⏸ 1.2.0 | T12 | Q3 |
| AutoCAD | ✅ plug-in 1.6.0 pinned · ⬜ review before apply | T36, L5 | — |
| Tekla | 🟢 research (Appendix C.2) · ⏸ repository | T37, T38, T40 | Q7, Q8 |
| SketchUp, Archicad | ⏸ "not released yet" entries; research done (Appendix C.1) | T39 | Q3 |
| PDF | ✅ | — | Revision compare (later) |
| Excel | 🔵 read tool and XLSX writer · ⬜ export tool, attachments | T02, T05, T19–T21 | D1 |
| Teams + tasks | ⬜ | T16–T18, T22–T24 | Q1 |
| Evals | ✅ 78 items · 🔵 +12 discipline items · ⏸ no real runs yet | T04, T30, T35 | Q6 |
| Web chats (Claude.ai, ChatGPT, Gemini) without their apps | ✅ API keys · 🟡 connector design · ⏸ Sign in with ChatGPT | T49, T50 | Appendix F; QW1, QW2 |
| Product site | 🟢 check points in PR #45 · ❄ otherwise | T42 | — |

## 3. Done log (newest first)

### 3.1 2026-12-07 — in draft PR #45 (`claude/admiring-euler-cc4xux`)

| Commit | Task | What |
|---|---|---|
| a45f0f3, 206424d, de19e53 | T44, T46, T47 | Merged: welcome screen UI (d08c52e), project menu Core (abc5bcd) and UI (45fa92f). The UI now checks the Core's exact policy message. |
| 5f02fc1 | T48 | One roadmap: this file. `docs/plan-bim-focus.md`, `docs/sketchup-archicad.md`, `docs/architecture.md` §12.2, the Tekla note (T38) and the artifacts design (T48) moved into it. |
| ac6b3c5 | T43 | `cleanRemote` also drops the query and fragment of a git remote URL (no tokens in "Find my projects"). |
| 1189289, a9fc2f2 | T43 | `project.discover` ("Find my projects"): reads the Claude Code and Codex session history on this PC for project folders and their git remote only, within fixed limits. |
| 0c579f8 | T45 | Project menu protocol types: openers (File Explorer, VS Code, terminal), project scripts, limits and rules. |
| 7752fb2 | T43 | Welcome screen base: `welcome.ts` types, `core.info.hostName` (the PC name), the `welcomeDone` setting (an install with chats counts as done). |
| edb2faf | — | BIM-focus plan (now Appendix B). |
| 5dc9edc | — | Hub test reads only the agent list from `agents_list` (it now also lists models). |
| 5a7c5b4 | T42 | Site: three check points under the hero. |
| 4b83b18 | T41 | Hub tool `subagents_run`: 1–6 agents at once, each on its own task, in fresh child chats with isolated writes; compact row in the chat. |

Checks after the merge of T44, T46 and T47: typecheck passes; desktop 403 tests, protocol 252 tests and the related Core tests (`projectMenu`, `projectDiscover`, `uiLanguage`, `devices`, `v1Scopes`, `hub`: 91) pass.

### 3.2 2026-12-07 — built on local branches, not pushed

| Task | Branch | Commit | What |
|---|---|---|---|
| T01 | `claude/bim-t01-audit-model` | 6be648f | `packages/protocol/src/audit.ts`: `buildAuditLog` (who did what, with whose approval; never tool output) and `auditCsv` (BOM, CRLF, formula-safe cells). |
| T02 | `claude/bim-t02-excel-read` | 3237177 | `apps/core/src/tools/excel.ts`: tools `excel.sheets` and `excel.read` in a chat, no knowledge base needed. |
| T03 | `claude/bim-t03-discipline-skills` | 9a835f4 | Eight built-in BIM skills for ARC, CnS, MEP and Prefab. |
| T04 | `claude/bim-t04-discipline-evals` | ed58fba | `evals/bim/disciplines.json`: 12 items; eval set version 2 (90 items in 9 groups). |
| T05 | `claude/bim-t05-xlsx-writer` | ac20a09 | `apps/core/src/reports/xlsx.ts`: `writeXlsx` (several sheets, bold header, numbers as numbers). |
| T38 | `claude/bim-t38-tekla-research` | ff59154 | Tekla research. Its text is now Appendix C.2, so this branch needs no PR. |
| T48 | `claude/artifacts-design` | 732e464 | Artifacts design. Its text is now Appendix E, so this branch needs no PR. |

Wave 1 (T01–T05, T38) was merged together on a test branch and checked: typecheck passes; the
eval check says "90 items in 9 groups"; protocol 261 tests pass; Core 1008 pass. The only failures
are the known ones below.

**Known test failures in the cloud container** (they also fail on `main` at 281c8c6, so they are
not caused by this work): `apps/cli/test/mcp.test.ts` "finds the Core again…",
`apps/core/test/mcpSupervisor.test.ts` (2 MB stderr), and three tests in
`apps/core/test/scriptSandbox.test.ts` (bundled uv). `cargo test` cannot run there (no WebKit).

### 3.3 Before 2026-12-07

On `main`, release 0.2.0 (2026-12-02): the MVP (steps 1–17), v1 (complete except the measured
hardware guide), and most of v2 (builder, group chat, agent router, A2A client and server,
Bedrock / Vertex / Azure, script sandbox, Team sync, IT policy and MSI, macOS and Linux builds,
Auto model, CLI mode and Code Mode, learning from use). The full table with files is Appendix
A.1; the user-facing list is [CHANGELOG.md](CHANGELOG.md).

## 4. Decisions needed from the owner

Most urgent first. Full text of Q1–Q8: Appendix B.9.

| # | Question | Blocks | Default if no answer |
|---|---|---|---|
| D1 | Push the five wave-1 code branches (T01–T05) as five draft PRs, one feature each? | T06, T07 onward, T10 | Wait |
| Q3 | When will Revit add-in **1.2.0** be released? And the first SketchUp and Archicad releases? | T12, T39; review before apply for Revit writes | — |
| Q1 | "Teams + tasks": is a Microsoft Teams channel webhook enough at first? Where do tasks live? | T22–T24 | Webhook posts; tasks are Harness issues with Excel and BCF export |
| Q7 | Which programs does each team use, which versions, which first? | T07 (`hosts`), T37 | ARC → Revit, Archicad, SketchUp, AutoCAD; CnS → Revit, Tekla, AutoCAD; MEP → Revit, AutoCAD; Prefab → Tekla, Revit, AutoCAD |
| Q8 | May we plan the repository `thanhtranarch/t3lab_mcp-tekla` (the owner creates it)? | T37, T40 | — |
| Q2 | One Harness per PC, or one shared server? May the audit log go to the team folder? | L4 | One per PC; audit stays on the PC |
| Q4 | Agree with the freeze list (A2A, group chat, router screen, vector map behind "Labs")? | T31 | Freeze as in Appendix B.4.3 |
| Q5 | Are the four disciplines right? Which Revit categories and parameters does each team own? | T07, T29 | Our guesses |
| Q6 | Can you run `pnpm eval:bim` on one cloud and one local model, and add 10 real questions? | Phase 1 measure (d) | — |
| QW1 | Web chats: is the goal (a) to chat on claude.ai / chatgpt.com with your own plan and let the site use the Harness tools (connector), or (b) to pick those plans as a model inside the Harness? (b) is not allowed for Claude and Gemini (Appendix F) | T49 | (a) |
| QW2 | Is T3Lab Harness open source or a commercial product? (open since 2026-12-02; you lean to open source) | T50, the ChatGPT plan through Codex | Open source |
| QA1 | Artifacts: may `html` artifacts run model-written JavaScript inside the sandbox? | A04, A08 | Yes, with a Settings switch |
| QA2 | Artifacts: should the tools ask before making an artifact? | A06 | No, in every mode; a deny rule still works |
| QA3 | Artifacts: is Mermaid worth about 3 MB more in the installer? | A11 | Yes, loaded only when a diagram is shown |
| QA4 | Artifacts: per chat, or one list per project from the start? | A06 | Per chat now (project id is stored) |
| QA5 | Artifacts: keep the word "Artifact" in Vietnamese? | A09 | Keep "Artifact" |
| QA6 | Artifacts: add Playwright as a dev-only tool to run the probe in CI? | A13 | Not now; probe by hand before each release |

## 5. Next steps, in order

1. **Owner test** of the welcome screen and the project menu on a real Windows PC (the script
   commands with Windows Terminal and with Command Prompt, Appendix D.2).
2. **Artifacts wave A** (Appendix E.8.3): A01–A05 share no file. A04 starts with a spike in a real
   WebView2; if the spike fails, A04 stops and asks. Best after QA1–QA6.
3. **T49 web chats design** and **T51 deploy plan** (fable, running): then build tasks W01… and
   D01…
4. **After D1:** push T01–T05 as draft PRs; then T06 (haiku): set T01–T05 to ✅ here, add their
   CHANGELOG lines, and fix the four stale points of Appendix B.3.
5. **Phase 1, can start now:** T07 (discipline schema) → T08 → T09.
   **After T01 merges:** T10 → T11.
6. **After PR #45 merges ("SUB"):** T13, then T15, T25, T33.
7. **Owner items:** Q3 releases → T12, T39; Q7 and Q8 → T37; Q6 eval runs.

## 6. Phases

| Phase | Until | Goal | Done when (details in Appendix B.6) | Status |
|---|---|---|---|---|
| Now | 2026-12 | First run and project tools: welcome screen, project menu, artifacts phase 1; plans for web chats and signed installs | T43–T47 in PR #45 (done); artifacts phase 1 done (Appendix E.7); T49 and T51 written | 🟡 |
| 1 | 2026-12-21 | "The gateway can show its work": audit log, Excel read and write, discipline profiles and skills, discipline evals, docs in line with the code, Tekla research | (a) one day's audit log as CSV with every Revit write and its approval; (b) "read `doors.xlsx` …" works in a chat; (c) `pnpm eval:bim --check` passes with 90 items; (d) 2 real rows in `RESULTS.md` | 🔵 wave 1 built |
| 2 | 2027-01-18 | "Four teams, one model, one task list": one agent per discipline, issues as tasks, Excel and Teams out, review guide, Labs switch, Tekla in the catalogue | `/discipline-review` gives one issue list with a discipline on each row; 10 issues assigned, exported and posted in under 5 minutes; Revit 1.2.0 pinned and tested | ⬜ |
| 3 | later | "The gateway works while you sleep": scheduled checks that wait for answers, scenario evals, BCF import, project file, review before apply for AutoCAD, SketchUp, Archicad and Tekla | A nightly check leaves questions in one list by morning | ⬜ |

## 7. All tasks

Card = where the full task is written. "SUB" = PR #45 (`subagents_run`) is merged. Tiers: haiku =
mechanical, sonnet = normal feature work, opus/fable = design-heavy.

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T01 | Audit log model (pure) | 1 | sonnet | — | 🔵 | `claude/bim-t01-audit-model` | B.7.3 |
| T02 | Excel read tool | 1 | sonnet | — | 🔵 | `claude/bim-t02-excel-read` | B.7.3 |
| T03 | Built-in skills per discipline | 1 | sonnet | — | 🔵 | `claude/bim-t03-discipline-skills` | B.7.3 |
| T04 | Eval group "disciplines" | 1 | sonnet | — | 🔵 | `claude/bim-t04-discipline-evals` | B.7.3 |
| T05 | XLSX writer (pure) | 1 | sonnet | — | 🔵 | `claude/bim-t05-xlsx-writer` | B.7.3 |
| T06 | Docs sync after wave 1 | 1 | haiku | T01–T05 merged | ⏸ D1 | — | B.7.3 |
| T07 | Discipline profile schema | 1 | sonnet | — | ⬜ | — | B.7.3 |
| T08 | Discipline store, RPC, "make agents" | 1 | sonnet | T07 | ⬜ | — | B.7.3 |
| T09 | Disciplines tab in Builder | 1 | sonnet | T08 | ⬜ | — | B.7.3 |
| T10 | Audit RPC in the Core | 1 | sonnet | T01 | ⬜ | — | B.7.3 |
| T11 | Audit log view and CSV export | 1 | sonnet | T10 | ⬜ | — | B.7.3 |
| T12 | Pin Revit add-in 1.2.0 | 1 | haiku | owner release | ⏸ Q3 | — | B.7.3 |
| T13 | Rule tests for `subagents_run` | 1 | sonnet | SUB | ⏸ SUB | — | B.7.3 |
| T14 | `/discipline-review` skill | 2 | sonnet | SUB, T03, T08, T17 | ⬜ | — | B.7.3 |
| T15 | Discipline badge and group in the agent lists | 2 | sonnet | SUB, T08 | ⬜ | — | B.7.3 |
| T16 | Issues as tasks: fields and `issues.update` | 2 | sonnet | — | ⬜ | — | B.7.3 |
| T17 | `issues.add` tool for agents | 2 | sonnet | T16 | ⬜ | — | B.7.3 |
| T18 | Issues board view | 2 | sonnet | T16 | ⬜ | — | B.7.3 |
| T19 | Excel export tool and report format | 2 | sonnet | T05 | ⬜ | — | B.7.3 |
| T20 | Skill "Excel → Revit parameters" | 2 | sonnet | T02 | ⬜ | — | B.7.3 |
| T21 | XLSX and DOCX as chat attachments | 2 | sonnet | — | ⬜ | — | B.7.3 |
| T22 | Teams card builder (pure) | 2 | sonnet | T16 | ⬜ | — | B.7.3 |
| T23 | Teams webhook sender and settings | 2 | sonnet | T22, Q1 | ⏸ Q1 | — | B.7.3 |
| T24 | Teams in the UI | 2 | sonnet | T23 | ⬜ | — | B.7.3 |
| T25 | Who on events: device and Windows user | 2 | sonnet | SUB, T01 | ⬜ | — | B.7.3 |
| T26 | Overlap of open change sets | 2 | sonnet | — | ⬜ | — | B.7.3 |
| T27 | Review guide for change sets (pure) | 2 | sonnet | — | ⬜ | — | B.7.3 |
| T28 | Review guide in the Revit change set panel | 2 | sonnet | T27 | ⬜ | — | B.7.3 |
| T29 | Discipline check packs in project checks | 2 | sonnet | T07 | ⬜ | — | B.7.3 |
| T30 | Eval baseline compare | 2 | sonnet | — | ⬜ | — | B.7.3 |
| T31 | Labs switch for non-BIM screens | 2 | sonnet | Q4 | ⏸ Q4 | — | B.7.3 |
| T32 | Tool rows in chat: all / failed / none | 2 | sonnet | — | ⬜ | — | B.7.3 |
| T33 | Run summary: naming checks and discipline | 2 | sonnet | SUB, T08 | ⬜ | — | B.7.3 |
| T34 | Design: scheduled model checks with questions | 3 | opus/fable | — | ⬜ | — | B.7.3 |
| T35 | Scenario eval harness on the fake Revit add-in | 3 | opus/fable | — | ⬜ | — | B.7.3 |
| T36 | Design: review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla | 3 | opus/fable | T38 (done) | ⬜ | — | B.7.3 |
| T37 | Tekla in the host lists (planned entry, drawing rule) | 2 | sonnet | Q7, Q8 | ⏸ Q7, Q8 | — | B.7.3 |
| T38 | Research note: Tekla Open API | 1 | sonnet | — | 🟢 Appendix C.2 | PR #45 | B.7.3 |
| T39 | Pin the first SketchUp and Archicad releases | 2 | sonnet | owner releases | ⏸ Q3 | — | B.7.3 |
| T40 | Built-in Tekla skills for CnS and Prefab | 3 | sonnet | T03, a Tekla release | ⏸ Q8 | — | B.7.3 |
| T41 | Hub tool `subagents_run` and its chat row | — | — | — | 🟢 | PR #45 | Appendix A.1, row "Subagents" |
| T42 | Site: three check points under the hero | — | — | — | 🟢 | PR #45 | — |
| T43 | Welcome screen: Core (`project.discover`, `hostName`, `welcomeDone`) | Now | sonnet | — | 🟢 | PR #45 | D.1 |
| T44 | Welcome screen: UI | Now | sonnet | T43 | 🟢 | PR #45 | D.1 |
| T45 | Project menu: protocol types | Now | — | — | 🟢 | PR #45 | D.2 |
| T46 | Project menu: Core RPCs | Now | sonnet | T45 | 🟢 | PR #45 | D.2 |
| T47 | Project menu: UI | Now | sonnet | T45 | 🟢 | PR #45 | D.2 |
| T48 | Artifacts: design and task list | Now | fable | — | 🟢 Appendix E | PR #45 | E |
| T49 | Design: Harness as a connector for web chats (claude.ai, ChatGPT, Gemini) | Now | fable | — | 🟡 | `claude/web-chats-design` | F |
| T50 | "Sign in with ChatGPT" in Connections (OpenAI's official route) | 2 | sonnet | QW2, OpenAI registration | ⏸ QW2 | — | F |
| T51 | Plan: install without admin rights and without download warnings (study T3 Code) | Now | fable | — | 🟡 | `claude/deploy-plan` | G |
| T52 | Design: provider management as list and detail (Providers and Agents) | Now | fable | — | 🟡 | `claude/providers-design` | H |
| A01 | Artifacts: protocol types, limits, patch, events | Now | sonnet | — | ⬜ | — | E.8.2 |
| A02 | Artifacts: Markdown to safe HTML (pure) | Now | sonnet | — | ⬜ | — | E.8.2 |
| A03 | Artifacts: CSV parser (pure) | Now | haiku | — | ⬜ | — | E.8.2 |
| A04 | Artifacts: frame shell in the Core + WebView proof | Now | opus/fable | — | ⬜ | — | E.8.2 |
| A05 | Artifacts: frame theme values (pure) | Now | haiku | — | ⬜ | — | E.8.2 |
| A06 | Artifacts: Core store, service and tool server | Now | sonnet | A01 | ⬜ | — | E.8.2 |
| A07 | Artifacts: RPC, route wiring and device scopes | Now | sonnet | A04, A06 | ⬜ | — | E.8.2 |
| A08 | Artifacts: `ArtifactFrame` component | Now | sonnet | A01, A04, A05 | ⬜ | — | E.8.2 |
| A09 | Artifacts: panel and card components, strings | Now | sonnet | A02, A03, A08 | ⬜ | — | E.8.2 |
| A10 | Artifacts: thread state and `ChatView` wiring | Now | sonnet | A07, A09 | ⬜ | — | E.8.2 |
| A11 | Artifacts: Mermaid in the frame | Now | sonnet | A04, A08, QA3 | ⬜ | — | E.8.2 |
| A12 | Artifacts: security tests (another agent) | Now | opus/fable | A04, A08 | ⬜ | — | E.8.2 |
| A13 | Artifacts: sandbox probe in Diagnostics | Now | sonnet | A10, A12 | ⬜ | — | E.8.2 |
| A14 | Artifacts: docs sync for phase 1 | Now | haiku | A01–A13 | ⬜ | — | E.8.2 |
| A15 | Artifacts: Hub tools for external agents | 2 | sonnet | A06 | ⬜ | — | E.8.2 |
| A16 | Artifacts: "Open as artifact" on code blocks | 2 | sonnet | A10 | ⬜ | — | E.8.2 |
| A17 | Artifacts: export through the change set, PDF | 2 | sonnet | A06, A10 | ⬜ | — | E.8.2 |
| A18 | Artifacts: phone view | 2 | sonnet | A10, A13 | ⬜ | — | E.8.2 |
| A19 | Artifacts: run summary and audit rows | 2 | sonnet | A06, T01 | ⬜ | — | E.8.2 |
| A20 | Artifacts: delete removes text from stored tool calls | 2 | opus/fable | A06 | ⬜ | — | E.8.2 |

**Later, no full task yet** (Appendix B.7.4): L1 Inbox · L2 BCF import · L3 project file
`.t3lab/project.json` · L4 audit log to the team folder · L5 review before apply for AutoCAD,
SketchUp, Archicad, Tekla · L6 prompt links. From the older plan (Appendix A.6): P1 "Import
Claude Code subagents" is still open; P4 (Inbox) became L1; P2, P3, P5 and P6 are replaced by the
discipline profiles (Appendix B.4.3).

---

# Part 2 — Details

## Appendix A — Product status before 2026-12-07 (from architecture.md §12.2)

Moved here unchanged from `docs/architecture.md` §12.2 on 2026-12-07. Step numbers ("step 14")
are the ones the code comments and other docs use. New status goes into Part 1, not here.

### A.1 Status on 2026-11-30 — what is DONE

| Area | Done (in the repo, with tests) |
|---|---|
| Shell | Tauri 2 shell that starts the Node Core as a sidecar and passes port and token to the UI. Keys in Windows Credential Manager |
| Install (step 1) | Per-user NSIS installer and portable zip built in CI, with a pinned Node runtime (SHA-256 checked), the Core and the `t3lab` CLI bundled as single files, and third-party notices. CI installs silently for the current user and smoke-tests the installed Core. Portable mode via `portable.flag`. Test "no outbound connection without a user action" and the Settings page "Network calls". **Not done:** code signing, a test on a locked-down company PC |
| API | WebSocket JSON-RPC on `127.0.0.1` with a new token at each start, zod schemas in `packages/protocol` |
| Events | SQLite append-only event store, `seq` per conversation, replay with "events after seq N" |
| Providers | Anthropic (official SDK), OpenAI-compatible (OpenAI, Ollama, LM Studio), Gemini API (API key, plain fetch on v1beta: streaming, tools, images, thought summaries; thought signatures kept and sent back), offline mock. Models are listed from each provider at run time. Streaming, reasoning, token counts, cancel |
| Chat history and skill drafts | Chat searches saved message text in the selected project using local SQLite FTS5 and opens the matching message. The index includes existing messages and excludes attachments, reasoning and tool results. Search is desktop-only. A completed assistant reply can open an editable draft in Skills. Saving requires a user action, checks for shortcut collisions and uses the existing `$` skill flow. **Not done** — agent-initiated skill updates and automatic recall across conversations. |
| Desktop startup | Separate desktop and paired-device entry points, one catalogue per startup, and lazy loading for secondary screens, diagrams and the PDF renderer. The benchmark checks all JavaScript needed to reach desktop Chat. **Not done** — cold-start measurements from installed Windows and macOS releases. |
| v2: Builder HTTP and script tools | `packages/protocol/src/userTools.ts` and `apps/core/src/tools/userTools.ts`, `userToolRun.ts`. Builder → Tools makes two kinds of tool, kept in `user-tools.json` in the data folder and served by the built-in tool server `user` (`user__<id>` for the model, `user.<id>` for the CLI and MCP). **HTTP tool:** title, description, JSON input schema, method, URL, header and body templates with `{{input.x}}` and `{{secret.NAME}}` (URL and form values percent-encoded, JSON values escaped inside strings and written as JSON values outside, line breaks in headers refused), time limit, largest response, optional JSON pointer. Only http and https; the host must be written out, so the input cannot change where a request goes; the Core's own API, Hub and LAN ports on this PC are refused, also after a redirect (at most 5, checked one by one): the host is resolved and every address checked (loopback, 0.0.0.0, `::`, the PC's own addresses, IPv4-mapped IPv6 normalised), and the request connects only to the checked addresses (pinned, no DNS rebinding). A redirect to another origin drops Authorization, Proxy-Authorization, Cookie and every header whose template uses a key; a body with a key is never sent to another origin (the run fails). Risk `network`: asks and may be allowed by a rule; the CLI may call it, but each CLI call asks (`cliAsk`). **Script tool:** Python (bundled uv, Python and cache in `<data>/runtimes`) or Node (the Core's own Node, ES module) with the input as JSON on stdin and the answer on stdout; time limit and output cap; runs in a fresh temporary folder (not the project folder) with a clean environment (a short list of system variables, its own variables and only the keys it names); the process tree is killed on stop and at the time limit. **Sandbox (9.4):** `sandbox` settings per tool (memory MB, CPU seconds, network `none` / `allowed`; defaults 1024, 60, none) shown in the editor; Windows: a Job Object through the Shell's exe (`--t3-sandbox-run`, `src-tauri/src/sandbox.rs`) caps memory and CPU of all its processes together (Node: the heap cap plus 256 MB), at most 64 processes, kill on close, no breakaway, no clipboard; Linux: `RLIMIT_CPU` / `RLIMIT_DATA` per process, and with bubblewrap no network, the home folder hidden and writes only in the run's folder; macOS: `RLIMIT_CPU`, `sandbox-exec` without network. Python gets the same caps as Node. Each test lists what was enforced and which limit stopped it. Risk `execute`: asks every time unless the user adds an explicit rule. **Keys** are named by the tool and never written to `user-tools.json`: the desktop saves each in Windows Credential Manager as `T3_TOOL_KEY_<TOOL>__<NAME>` and the Shell passes the ones listed in `user-tools.json` to the Core at start (`secrets.rs`); in the browser they stay in the Core's memory. The SecretMasker learns every key. **Test** runs the form's tool once with sample input (request and response or stdout and stderr, time, what the model gets; keys masked); Save, Delete, on / off. RPCs `userTools.*` are UI token only (`USER_ONLY_METHODS`, `DEVICE_NEVER_METHODS`). **Not done:** per-project tools in `<project>/.t3lab/tools/`; an AppContainer or low-integrity sandbox for script tools (9.4: on Windows the network and files are not limited; the script runs as the user); the Job Object runner has not been run on a Windows PC (type-checked and its settings unit-tested only); the approval card shows the tool's arguments, not the full URL it will call; tests on a Windows PC (taskkill of the tree, uv Python download) |
| v2: Bedrock, Vertex AI and Azure OpenAI | Runtime discovery, streamed chat, tool calls and usage. Connections → Providers in English and Vietnamese. Dev environment variables and Windows Credential Manager via the Shell, with non-secret settings on disk. Loopback HTTP and HTTP/2 tests cover discovery, authentication and streaming. **Not done:** validation against live enterprise accounts |
| Agent loop | Native tool loop with a step limit and safe handling of stopped runs |
| Permissions | Permission engine: `read` runs, `write` asks — allow once / allow for this chat / deny. The full risk classes, stored rules and modes of 9.3 are in the v1 row "risk classes, permission rules, checks, apply to a copy, issue reports" below |
| Tools | Built-in Files tools limited to the project folder. MCP servers over stdio from `mcp.json`, with `readOnlyHint` / `trustedReadTools` |
| Projects | Projects with instructions and a project folder |
| Revit read (step 2) | Add-in for Revit 2024–2027 over a named pipe, `revit.*` read tools, select and zoom in Revit. **Replaced 2026-11-30** by the external add-ins (row "External Revit and AutoCAD add-ins") |
| Drawings (step 3) | Sheet index per PDF from page labels, bookmarks and title block text (pdf.js in the Core, cached per file); `drawings.*` read tools whose results carry sheet refs; PDF served to the UI from the project folder (UI token, byte ranges); viewer with pan, zoom, sheet list, properties card, highlight of a hit, mark a region and send it to the chat as an image (`chat.send` takes images). **Not done:** citations inside answer text (step 10), revision compare |
| OCR (2.7, step 2 of the ladder) | Python knowledge worker `apps/knowledge-py` (RapidOCR 3.10, PP-OCRv6 small, onnxruntime, pypdfium2), installed only on request by the bundled, pinned `uv` into the data folder; started on demand, low priority, idle stop. Tiled detection at 200 dpi, lines read at full size, boxes in text-layer coordinates. `drawings.ocr` tool and RPC, OCR text cached per file version. Search ignores diacritics. Measured: about 8 s and 800 MB per A1 sheet on 4 cores. **Done later:** vision-model OCR (ladder step 3) for tables (row "Scanned tables") and for whole pages, handwriting and title blocks (row "Vision OCR: whole pages, handwriting and title blocks"). **Not done:** a larger model for Vietnamese |
| Agent runtime (step 4) | `AgentRuntime` / `AgentSession` seam (5.2); the native tool loop is now `NativeAgent`; the Runner keeps the run lifecycle, one session per conversation and agent, and the shared tool and permission path. `chat.send` takes `agentId`; `agents.list`. No change for users |
| Self-improvement | Versioned native-agent profile (model, reasoning, instructions, turn and tool-result limits) with undo; offline BIM eval set (10 cases, rule checks, throw-away chats, writes refused); optimizer (built-in one-change-at-a-time search, or a model that writes candidates) that proposes and never applies by itself; real-use stats per model and per tool from the event store. Code loop: `pnpm --filter @t3lab/core bench` with budgets, and a weekly workflow where Claude Code opens one draft PR with before/after numbers when a key is set. **Not done:** real T3Lab questions in the eval set (question 19 below), cost in money (needs prices the user enters) |
| Generic ACP client (step 5) | `AcpAgent` on the official `@agentclientprotocol/sdk` 2.6.0 (ACP v1 over stdio); agents are data in `agents.json` ("Local ACP command"); passive health (program lookup only). initialize, session/new in the project folder, session/prompt per message, session/cancel on Stop. Session updates become events (text and thought chunks stream, tool calls become rows, plans become `plan.updated`). `session/request_permission` and `fs/write_text_file` go to the Permission Engine (never the agent's "always" options); fs reads and writes only inside the project folder; no terminals advertised; auth-required and usage-limit errors named; a dead agent restarts on the next message; every end path closes open tool calls. Agent picker in the chat. Tests with a fake ACP agent built on the same SDK; `T3_ACP_RECORD` records traffic. **Not done:** replay fixtures recorded from real Codex / Claude Code (needs a machine with them signed in), Windows Job Object for child processes |
| External agents in the UI (step 6) | Pre-filled known entries (your Codex, your Claude Code via their `@agentclientprotocol/*-acp` adapters), off until the user turns them on and accepts a notice; per-agent switch saved in `agents-state.json` that also stops running turns and ends sessions; Google-sign-in entries (Gemini CLI, Antigravity) get the strongest warning and are off by default; passive health (program lookup, `--version` on request); agents start with `T3_CORE_PORT` / `T3_CORE_TOKEN` (CLI token) and the bundled `t3lab` on PATH, get the CLI note in their first message, and get the stdio servers of mcp.json in `session/new`; Agents table in Connections; chat picker lists only agents that are on. **Not done:** the remote kill switch from a signed catalogue (rule 4 of 4.3 B), the owner decision on the Claude Code adapter [VERIFY] |
| Run guards (step 7) | The watchdog of 5.6: one guard object per run in the Runner, given to every agent. Native agent: tool loop (same call 3 times in a row, same failing call twice), repeating text and reasoning (cheap tail check every 256 characters), reasoning without answer, idle stream (first token / after), token budget per run. Runner: tool timeout per call (Revit tools longer; the tool's signal is aborted), wall clock that pauses while the user is asked. ACP agents: idle (no `session/update`), action timeout and wall clock, ending with `session/cancel`. Each stop is `run.failed` with its own code and aborts the provider request; never retried. Settings in `guards.json` (`guards.get` / `guards.set`, UI token only), with a per-account switch for the model guards; Settings → Run guards; the chat shows the stop with **Continue** and **Choose another model**. **Done later:** a cost budget per run (`budgetCost`, from the user's model prices; models without a price count as free; delegated runs get what is left, parallel children a share). The wall clock also pauses while a request waits in a server queue (step 13) |
| File change sets (step 8) | The change set core of 5.8 (`ChangeSet` with items, target `files`; `revit` comes in step 9), one open set per chat, stored in `data/changesets/<conversationId>/<setId>/` (`set.json`, overlay `files/`, old text `before/`). With staging on (default, Settings → Change sets) `files.write` of the native agent stages instead of writing and does not ask (Apply is the user's approval); reads and listings in the chat see the overlay. Apply writes the items not left out and refuses an item whose file changed on disk since staging (hash check); Discard drops the overlay. ACP `fs/write_text_file` writes (after approval) keep a snapshot first (old text or "did not exist"; no copy over 2 MB or of model files) and can be undone if the file did not change since. Events `changeset.updated` / `applied` / `discarded` with the whole set; RPCs `changeset.*` for the UI token only. UI: change bar above the composer, review panel with a line diff (own LCS diff in `packages/protocol`), include/exclude, Apply, Discard, Undo; tool rows say "Staged for review". **Not done:** folder snapshot before each external-agent run (writes with the agent's own tools), "apply anyway" on a conflict, CLI tool calls still ask and write at once. **Done later:** issue report export (v1) |
| Revit change sets (step 9) | Item kind `revit` in the change set core (one open set per chat and target, `files` / `revit`; a Revit set is for one document; now one open set per document, see "Several Revit documents and batch runs" below). Write tools `revit.set_parameters` (instance parameters by name: text, numbers in project units converted to internal units, Yes/No, element ids; read-only, type parameters, unknown names and wrong types refused) and `revit.rename` (sheet number and name, view name) are risk `write` but only stage, without asking, also for CLI calls and with file staging off. They call the add-in's `changes.preview`: each operation in a transaction inside a transaction group that is always rolled back, with before / after values, the raw before value and Revit warnings (recorded and dismissed by a failures preprocessor). Apply (`changeset.apply`) sends one `changes.apply`: the add-in checks the active document and that Revit is not in an edit, refuses a request older than `notAfter` (half the bridge timeout, so a busy Revit cannot apply it later), skips a row whose raw value is no longer the dry run's "before" (conflict), runs the rest in one transaction group named "T3Lab: N changes" and assimilates it (one Undo item); then the Core selects the changed elements. `changeset.select` selects the set's elements (UI token only). Tool results are JSON with a `warnings` list for the run summary. UI: change bar with change and element counts and the document, review table (element id, category, name, parameter, before → after, warnings, state) with include / exclude, Select in Revit, Apply, Discard, and "You can undo it in Revit" after Apply. Tests with a fake add-in; the add-in builds for Revit 2024–2027. **Not done:** created / deleted elements, a test inside a real Revit. **Done later:** apply to a copy and issue reports (v1 row "risk classes, permission rules, checks…") |
| Run summary and timeline (step 14) | `summarizeRun(events)` in `packages/protocol`: a pure function of one run's events that gives agent or model, status and end code, wall time, model turns with tokens (sum over turns), tool calls (count, by tool, failed, not allowed, did not finish, run time without the approval wait), approvals (asked, allowed, denied, waiting time), the change set items the run staged or wrote (with their latest state), sources (sheet refs of tool results and `knowledge.result` refs, deduplicated), checks (Revit warning counts first and last seen in JSON tool results; the guard stop) and timeline spans. Works for native runs, external agents (times from timestamps) and CLI calls. UI: a quiet Run summary card after the last message of each ended run (label / value rows, Review for an open change set, sources open the Drawings view) with a Timeline (rows for model, tools and approvals on a time axis, and a table with the same data). Computed in the UI from the replayed events, so it survives a reload. **Not done:** naming-rule results (no tool reports them yet), a `run.summary` RPC. **Done later:** the live view and sequence diagram (v1 row "live agent graph, sequence diagram…") |
| Inference queue (step 13) | The queue of 4.5: one `InferenceQueue` per local account (this PC or office network; cloud accounts and the offline mock are not queued), owned by the `ProviderRegistry`, and every model call goes through `providers.chat(account, request, priority)`. Max concurrent requests per account (default 1) in `queue.json`; priority chat > agent > background (the Runner's `priority`: user chats are `chat`, eval runs and the optimizer model `background`), first come first served within a priority. A request stopped while it waits leaves the line at once and never reaches the server; a running one is aborted upstream and gives its slot back on the abort, even if the adapter is slow to end. Events: `model.queued` (server, priority, N ahead; sent again when the place changes), `model.request` (queue wait) and `model.response` (queue wait, time to first token, duration, tokens, output tokens per second, how it ended), never the text. The run's wall clock pauses while queued, and the idle guard starts when the request is sent. RPCs `queue.list` / `queue.set` (UI token only). UI: "Waiting for <server> · N ahead" in the chat, the numbers under each answer, a Queue column with editable max concurrent in Connections → Providers, and queue wait, first token and tokens/s per model in Improve → Real use. **Done later:** fallback server (v1). **Not done:** the embedding job as a background caller (step 11), no "agent" caller yet (Hub delegation, step 18) |
| T3Lab MCP catalogue | Built-in catalogue (6.2) with T3Lab Revit MCP (`t3lab-revit-mcp`) and T3Lab CAD MCP (`t3lab-autocad`) as data in `catalogEntries.ts`. Passive detection of `%APPDATA%\T3LabRevitMCP\bridge.py` / `%APPDATA%\T3LabCAD\bridge.py` and of Python (embedded first for Revit, then `py -3`, `python`, `python3` on PATH; nothing is run). Connect starts `<python> -I <bridge.py>` as a normal stdio MCP server without a restart, tool risk from `readOnlyHint`; Disconnect stops it. Choices in `mcp-catalog.json`; connected servers also go to external agents in `session/new`. RPCs `mcpCatalog.list` / `.connect` / `.disconnect`, UI token only. Connections → T3Lab MCP servers with Copy install command (the app never runs installers) and "Bridge elsewhere"; Windows only. **Not done:** health probe (Revit `bridge.py --check`, `get_status`), `tools/list_changed` from the bridges, installing from the app |
| Knowledge 1 (step 10) | Knowledge bases per project in SQLite (`kb`, `kb_document`, `kb_chunk`; migration 4), sources are files or folders of the project folder. Background ingestion with status per document (queued, reading, indexed, error); unchanged files skipped by size and date, then SHA-256; changed files read again, gone files removed. PDFs through the drawing index (text layer plus cached OCR text; scanned pages counted), text files (txt, md, csv, json…). Chunking per 8.2: headings first (Markdown, numbered, `Điều` / `Chương`, larger type, bookmarks), then paragraphs, at most 800 tokens with 12% overlap; PDF chunks stay on one page and keep line boxes; CSV rows grouped with the header. Keyword search with FTS5 and bm25 over folded text (no diacritics, `đ` as `d`), all words then any word, prefix match for words of 3+ letters, snippets with marks. `knowledge.search` read tool with citations `[document, p. N]` / `[document, line N]` and sheet refs that open the page with the lines highlighted. `knowledge.*` RPCs (UI token only); Knowledge view with knowledge bases, add files or folder, re-index, remove, document status and a test search whose hits open in the Drawings view. **Not done:** the `PROJECT_KB` link table (a knowledge base belongs to one project), OCR during ingestion (scans must be read in the Drawings view first). **Done later:** embeddings and hybrid search (Knowledge 2), DOCX / XLSX and citations as chips inside answer text (Knowledge 3) (scans must be read in the Drawings view first) |
| Knowledge 2 (step 11) | Optional embedding model per knowledge base (provider account + model id from the provider's list, kept in `kb.embedding_json`; migration 5), chosen at creation or later; existing bases stay keyword-only until the user picks one. `embed()` on the provider adapters: OpenAI-compatible `POST /embeddings` (OpenAI, Ollama, LM Studio, custom servers) and Gemini `batchEmbedContents` (100 per call; Gemini lists embedding models by method). Background embedding after reading, 32 chunks per request, status `embedding` / `embedded`, vectors count per document, errors keep the document keyword searchable; another model drops all vectors and embeds again. Vectors behind a `VectorStore` interface: float32 BLOBs in SQLite (`kb_vector`) with brute-force cosine search (see 2.5). Hybrid search: keyword top 30 + vector top 30, reciprocal rank fusion (k = 60), hits marked keyword / meaning / both; `knowledge.search` tool and RPC use it when a base has vectors, keyword only if the query cannot be embedded. Chunk table (8.4 MVP) with text, page and vector filters (`knowledge.chunks`). RPCs `knowledge.embeddingModels` / `setEmbedding` / `embed` / `chunks`, UI token only. The UI says where text goes (this PC / office network / internet). **Not done:** quality hints, a similarity floor for weak vector hits. **Done later:** local embeddings and the reranker (Knowledge 3), the 2D map and query probe (v1), the inference queue (step 13) |
| Memory and context (step 16) | Memories in SQLite (`memory`, migration 6): kind (fact, preference, decision, term), status (proposed, active, archived), scope (project or global), link to the source message. The user adds, edits, archives and deletes them in the Memory view, or confirms "Remember this" on a chat message (`memory.write` event); nothing is saved without the user, and the memory RPCs are for the UI token only. Context assembly of 7.3 in one module (`apps/core/src/context`) for the native agent: harness instructions, project instructions, active memories, summary, then the chat; token estimate per block (about 4 characters per token, 1000 per image) and the window from `ModelInfo.contextWindow` (cached from the model list, or a user override in `context.json`). Composer context meter (used / window, %, yellow near the threshold, red over the window) and a light Context Inspector (blocks and tokens of the next request, `context.inspect`, no provider call). Compaction (7.4) at 80% of the window: older turns (cut only between turns, so tool calls keep their results) are replaced by a summary from the same model, or a plain extract for the offline mock or when the call fails; used only when it makes the request smaller; `context.compacted` event with the summary and covered seq; the chat shows the one-line note with the summary and greys the summarised messages; nothing is deleted. **Done later:** agent-proposed memories (`memory_save`, Hub 2). **Not done:** pinned memories and similarity retrieval, Markdown export, provider token counting and the 10% margin, the "Compact" button, trimming old tool results first (step 1 of 7.4), the cache boundary, message pinning |
| Composer (step 17) | `/` commands as data in one list (`apps/desktop/src/core/composer.ts`): `/new`, `/search <query>` (runs `knowledge.search` and attaches the passages with their citations and sheet refs), `/attach` (file picker), `/remember <text>` (opens the memory form; saved only on Save), `/context` (Context Inspector), `/stop`, `/help`; they run in the UI or through existing RPCs and never reach the model. Keyboard list: arrow keys, Enter or Tab to pick, Esc to close. `@` mentions anywhere in the text: `composer.suggest` lists project files (same path rules and ignore list as the files tool: dot names and `node_modules` skipped; text types and PDFs) and the knowledge documents of the project; a pick adds a chip and `@name` to the text. The UI sends attachments as references (`AttachmentRef`: `file`, `knowledge`, `text`); the Core resolves them in `apps/core/src/composer` on `chat.send` and refuses a path outside the project folder (also through a link) whatever the UI sent. Text files: content cut at 20,000 characters with a note (files over 5 MB and binary files refused). PDFs in the project folder: text layer through the drawing index (OCR text included), one header per page; scans get a note pointing to OCR in the Drawings view. Knowledge documents: a reference with the base name, page count and citation form, and a pointer to `knowledge.search`. From disk (picker or drop): images as before, text files up to 2 MB, PDFs up to 10 MB (their text layer, read by `composer.resolve` without the drawing index); larger files are refused with a message; chips show name, size and estimated tokens. The resolved attachments are stored in `message.created` (`attachments`), so the history, compaction (summaries skip attachment blocks), the thread view after a reload and the run summary sources (attached PDFs and search hits) all use them. Context assembly puts each attachment as a tagged text block before the question and counts sent ones as an "Attachments" block; `context.inspect` takes the draft attachments and counts them as "Attachments, not sent yet", so the meter moves before sending. External ACP agents get a project file as an embedded `resource` block (file URI and text) when the agent reports `promptCapabilities.embeddedContext`, otherwise the same tagged text block; knowledge references and disk files always go as text. `composer.suggest` and `composer.resolve` are UI token only (not in `CLI_METHODS`). The offline mock names the attachments it got. **Not done:** (`$` skills: built in v1, see the last row) `@` sheets, Revit selection, agents or models (11, screen 2), mentions do not see staged change-set text (they read the folder), DOCX/XLSX, PDF uploads are text only (no PDF input to providers that take PDFs), no OCR for PDFs dropped from disk, attachments are not editable after sending. **Done later:** command files (`commands/<name>.md` in `.t3lab/` or `.claude/` of the project, the data folder and `~/.claude/`) are read as skills with `command: true`: `/name text` fills `$ARGUMENTS` and `$1` … `$9`; a skill of the same name wins. The composer draft is kept per chat (`draft.get`/`draft.save` key `desktop:<chat>`). |
| Custom model servers (step 12) | Add any OpenAI-compatible server by base URL (+ optional key) in Connections: `provider.addServer` / `removeServer` / `testServer`, listed by `providers.list` with `baseUrl` and `where` (this PC / office network / cloud, from the address; a name we cannot place counts as cloud; the user can mark it office network). Local = this PC or office network. Saved in `accounts.json` without keys; adding calls nothing, Test and Check connection call `GET /models`; models always come from the server. Built-in accounts carry `where` too. Settings → Network calls lists each server and its address. The CLI token cannot add or remove servers. Keys across restarts: see the row "Decisions: model-aware limits…" (OS keychain). **Done later:** the queue (step 13) |
| UI | Chat with streaming, tool rows with "open sheet" buttons, image, file and knowledge attachments, `/` commands and `@` mentions, and approval card; project picker; Drawings view; Connections view (providers, tool servers, tools) |
| Agent CLI | Opt-in CLI in `apps/cli` for external agents: `guide`, `tools`, `help <tool>`, `call <tool> key=value…`. Same Core and Permission Engine; output cut by default (`--max-chars`), `--json`; finds the Core from `T3_CORE_PORT` / `T3_CORE_TOKEN` or from `core.json` when CLI access is on (5.5) |
| Phone and installable app (remote clients, 9.7) | Settings → Devices: one-time pairing code and QR (10 minutes, single use, rate-limited), device token kept by the phone, only its SHA-256 in SQLite (migration 7: `device`, `device_audit`); rename, scopes (default read + approve + send), revoke (closes sockets), 30-day expiry, audit trail (`device.paired`, `device.revoked`, …, and every device action). Allow-list per scope (`DEVICE_SCOPE_METHODS`) checked on every call; settings, providers, keys, accounts, tool servers, catalogue, guards, Improve, memory, knowledge and drawings refused; Revit change sets applied only at the PC; the CLI token unchanged. Routes: browser on this PC (preferred port 47381), Wi-Fi / LAN listener (off by default, chosen address, port 47382, Firewall note, UI token refused), Tailscale (`tailscale serve` shown and run only on click). Core serves the built UI at `/` with a strict CSP, `Host` and `Origin` checks, 30-second WebSocket tickets. PWA: manifest, icons from the mark, a service worker that caches only hashed files and the app page, registered only in a secure context. Phone layout: chat list, chat with Stop, approvals tab, file change set review, device tab; the desktop rail becomes a bottom bar under 640 px. Browser check with Playwright (iPhone 13 profile in Chromium). **Not done:** IT policy switch, device id on chat events, https on the LAN, per-device "allow destructive" switch, a test on a real phone |
| Several Revit documents and batch runs | **Documents:** the add-in reports every open document per window (not linked models) in `hello` and on open, close, save-as and activation (title, path, workshared, read-only, family, active); `HostBridge` keeps the list per session (`locate`, `findDocument` by key). Every Revit tool and add-in method takes `document` (path, file name, title) next to `target`; `revit.status` lists all documents; new `revit.warnings`. **Change sets per document** (5.8): `changeSetKey` = path, or title and window when unsaved; `stageRevit` opens one set per document instead of refusing a second one; each set has its own change bar, review panel, Apply (one undo item in that document, also when it is not active) and Discard; Apply refuses a closed document; selection only in the active document, else a note "Open B.rvt in Revit to see the selection"; linked, read-only and family documents refused. `summarizeRun` gives `changes.sets` (per set: target, document, counts, elements) with totals; the run summary card has one Changes row per document with its own Review; the UI reducer keeps the latest set per key. **Batch runs:** `BatchService` (`apps/core/src/batch`) with tasks `check` (counts, warnings, sheets, views, levels, naming by regex) and `write` (setParameter by category with an optional where, rename sheets / views by regex), add-in `batch.inspect` / `open` / `close` / `closeAll` (Batch.cs), one file at a time through the ExternalEvent queue, detached opening of workshared files for checks, refusal of workshared writes, newer files and (unless allowed) older files, per-file time limit, Cancel, per-file failure isolation, review then Apply with "save a copy to <folder>" (default) or "save in place", reports and CSV in `data/batches`, pushed progress (`batch.subscribe`). `batch.start` and `batch.apply` are user-only RPCs (`USER_ONLY_METHODS`; the CLI token gets no `batch.*` at all); agents propose with `revit.propose_batch`, and the proposal waits for the user's Start. UI: change bars per document (`ChangeBars`), Batch view with history, setup, live report table, per-file details, review with include / exclude, Apply and Export CSV. Tests: fake add-in with many documents and closed files (`fakeRevitApp`), per-document sets, two Applies, non-active writes, linked / read-only / family refusals, closed document, unsaved documents in two windows, batch progress, cancel, time-out, per-file failure, upgrade policy, workshared write refusal, save copy vs in place, CLI token refused; desktop reducer and run-row tests; the add-in builds for Revit 2024–2027. **Not done:** a test inside a real Revit (document events, `OpenDocumentFile` with detach, `SaveAs`, `BasicFileInfo` on real files, undo items in a non-active document are untested), dismissing Revit dialogs during a background open, writes to workshared models (detach and save as a new central), "apply to a copy" for open documents, one Apply for several documents, more check types, a batch spread over several Revit windows |
| Releases and updates | One version everywhere (`scripts/bump-version.mjs`) and `CHANGELOG.md`. `.github/workflows/release.yml` on a tag `vX.Y.Z` (or by hand): checks the tag against every version field, the updater public key (not the placeholder) and the update address; builds the Revit add-in 2024–2027 as zips, and the installer and portable zip with the same composite action as CI (`.github/actions/windows-build`) plus updater artifacts signed with `TAURI_SIGNING_PRIVATE_KEY`; writes `latest.json` (static format, `windows-x86_64`, notes from CHANGELOG.md or the tag message, plus page, installer, portable and add-in URLs with SHA-256), `SHA256SUMS.txt` and a static download page in T3 Lattice styling (`scripts/release-manifest.mjs`); uploads to any S3-compatible bucket from secrets and variables, or attaches the files as an artifact and says why. App: `tauri-plugin-updater` 2.14.1 behind Shell commands (`update_info`, `update_set_daily`, `update_check`, `update_download`, `update_install`, `update_open_link`; links only HTTPS on the update host), `requireSignedVersion`, passive per-user install that stops the Core after the package is verified and restarts the app. Settings → About and updates: version, channel, address, last checked, result, notes, Check for updates, Download and install (asks the Core `runs.active` first, Wait or Stop), "Check once a day" (off by default, listed in Network calls), portable link instead of install, "Revit add-in is older than the app" from the hello's `addinVersion` (`hosts` in `tools.servers`). Tests: release scripts (node --test), Rust (`check_due`, config, links, settings), UI states. **Not done:** a beta channel, a real end-to-end Windows release and update (needs the owner's key and host). Later: the signing choice, the uninstall question and the licence list are in the row "Decisions: uninstall asks, registry detection, licences, Vietnamese PDF font, BCF XSD" |
| Hub MCP server (step 18) | The Hub of 5.4 in `apps/core/src/hub/`: `agents_list`, `agent_delegate`, `knowledge_search`, `ask_user`. External agents get it in ACP `session/new` as a stdio MCP server, `t3lab hub`, a relay to a second loopback listener where the official MCP SDK `Server` runs; the native agent gets the tools from the tool host. A Hub token per agent session, acting only for the session's active run, scoped to the four tools and the run's project, deleted with the session; the UI, CLI and device tokens do not open the Hub and the CLI token gains nothing. Delegation: child run in a linked child chat (`run.started.parent`, `agent.delegated` / `agent.returned`), answer plus run summary back to the caller; depth limit 2, no cycles, one delegate at a time, the child inherits the parent's remaining wall clock, token budget and turns, Stop cancels the child; native children queue as `agent`; the child's writes land in the parent chat's change sets and its approvals are asked in the parent chat "via <agent>". `ask_user`: question card (one primary button), `question.respond` (UI only, never a permission answer), 10-minute timeout, Stop ends it. Connections → Agents: "Can be delegated to" (agents-state.json), locked off for Google sign-ins (4.3 rule 9). Chat: "Asked <agent>: <task>" rows with live state, the delegate's messages and a link to its chat; the run summary shows delegations and the child as a nested timeline lane. No migration. Tests: Hub over the real relay with a fake ACP agent (list, delegate, depth, cycle, one at a time, inherited guards, Stop, change set and approvals in the parent chat, ask_user answer, timeout and cancel, token scope and revocation, CLI token), `summarizeRun` with nested runs, reducer tests. **Done later:** pipeline and parallel + judge patterns, handoff across runtimes, `memory_search` / `memory_save` (Hub 2), router agent (agent router). **Not done:** `agent_message`, questions from other chats in the approvals dock, per-agent permissions inside the Hub, hiding an ACP agent's own report of a Hub call |
| Knowledge 3: rerank, citations, grounded mode, more sources, local embeddings, query rewrite | **Rerank** per knowledge base after the hybrid fusion (top 20): a rerank model from a server's own list on its `/rerank` endpoint (Jina / Cohere v2 / vLLM / llama.cpp shape, TEI's native shape as a fallback; checked against their docs, see 8.3) or the helper chat model scoring short passages in one strict-JSON prompt at background priority; "reranked by <model>" on hits; minimum relevance 0.2 for reranked passages, a 0.75 × best similarity cutoff for meaning-only hits without rerank, both per base, dropped count reported; the pickers say when passages leave this PC. **Citations:** `knowledge.search` (same input; also the Hub's `knowledge_search`) returns passages numbered per run and asks the model to cite `[n]`; the numbered passages go into `tool.result.knowledge`; the chat turns markers into chips with a popover (passage, document, page or cell range, section, Open sheet / Open file / Open page), unknown markers stay text as "unverified citation"; run summary sources keep them. **Only from sources** per chat (composer toggle, stored on the user message; a base can make it the default): grounding rules in the native agent's instructions, a forced search before the first turn, "Not found in the sources." without a model call when nothing passes the floors, "no source" marks on uncited sentences; ACP agents get the rules as text only. Two grounded cases in the BIM eval set. **Sources:** DOCX (heading styles, outline levels, `Điều` / `Chương`, tables with the header repeated) and XLSX (per sheet, Markdown rows with the header repeated, `Sheet!A12:F30` citations) read in the Core without a new package; web pages by address, fetched only on Add or Refresh (robots.txt, 5 redirects, 20 s, 5 MB, readability-style text, address and date kept), listed in Settings → Network calls. **Local embeddings:** multilingual-e5-small (ONNX int8, pinned commit and SHA-256 per file, 118 MB, installed on the user's click into `data/models`) run by the knowledge worker with onnxruntime and `sentencepiece==0.2.3`, with e5's query / passage prefixes; "On this PC (built-in)" in the embedding picker. **Query rewrite:** up to 3 queries (the question, a glossary rewrite with Vietnamese building-code abbreviations and synonyms from `glossary.json` plus the user's `knowledge-glossary.json`, an LLM rewrite at background priority or a variant without diacritics), fused with RRF; shown in the tool result and the chat's tool row. RPCs `knowledge.retrieve` / `setSettings` / `addUrl` / `refreshUrl` / `localModel` / `installLocalModel` / `network`, UI token only (not in `CLI_METHODS`, not in the device scopes). Migration 8 (only adds columns to `kb`, `kb_document`, `kb_chunk`). Tests: rerank with a fake `/rerank` server and a fake LLM, floors, citation numbering and the event map, grounded instructions and the not-found path, DOCX / XLSX fixtures written in the test, web fetch against a local HTTP fixture, glossary and rewrite fusion, the model download against a local fixture (SHA-256 refusal), the network test; desktop marker parsing, chips, unverified markers, sentence check; Python tokenizer, pooling and (with `T3_E5_DIR`) the real model. **Not done:** a local cross-encoder reranker, the reranker through the inference queue, the "no source" check by meaning (it only looks for markers), web pages that need a sign-in or JavaScript, crawling, DOCX images / footnotes / comments, XLSX merged cells and charts, highlighting inside Word / Excel files (Open file shows the document's passages), ACP agents cannot be forced to search or cite, e5 not tested on Windows yet, the default e5 vs. a server model not measured on a Vietnamese test set |
| Installer installs the Revit add-in; signing; R2 | The installer ships the add-in for 2024–2027 (`resources/revit-addin`: DLLs per year, `addin.json`, `install.mjs`) and installs it per user into `%APPDATA%\Autodesk\Revit\Addins\<year>\` for each Revit year found (NSIS `installerHooks`: post-install installs, pre-uninstall removes, not on an update's uninstall step); the same code in the Core behind Connections → Revit add-in (Install / repair, Remove; `revitAddin.*` user-only RPCs) for the portable build and repair. Versioned folder `T3Lab\<version>\`, side by side when Revit has the DLL locked, "restart Revit", Revit never closed, fixed `AddInId`, uninstall removes only recorded files. CI and release build the add-in before the installer and check on Windows that the hook installs into a stand-in year folder and the uninstaller removes only ours; add-in zips stay as extra downloads. Optional Authenticode signing from secrets (PFX via `certificateThumbprint`, or Azure Trusted Signing via `signCommand` and `artifact-signing-cli`), DLLs signed before packaging, signatures checked, unsigned builds say so in the summary and on the download page. Cloudflare R2 documented step by step as the default host (code stays host-agnostic); upload sets `immutable` on versioned files and `no-cache` on `latest.json` and `index.html`. Tests: install logic (Vitest, temp folders, simulated locked DLL), RPC scopes, signing config (node --test), NSIS hooks compiled with makensis. **Not done:** a signed build, the hook with a real Revit, and a side-by-side update while Revit runs have not run on Windows yet |
| Hub 2: pipeline, parallel + judge, handoff, memory tools | Hub tools `pipeline_run`, `parallel_judge`, `handoff`, `memory_search`, `memory_save` (MCP and native tool host) and the UI entries `/pipeline`, `/parallel`, `/handoff`, "Hand off to…" and Connections → Agents → Pipelines (editor, Run, delegate model). Pipelines and parallel runs started by the user are coordinator runs (`Runner.coordinate`) with the delegate guards (depth, cycles checked per step, inherited and split budget, Stop for the tree, approvals in the parent chat). Parallel children stage their writes in their own chat (`RunInfo.isolated`); the judge's choice keeps one child's change sets open and discards the others with a note; nothing is applied. Handoff: `agent.handoff` with a budgeted summary from the step 16 compaction code (summary or extract, last 3 turns, open change sets, memories), the next agent continues in the same chat; an agent's handoff asks the user every time. `memory_save` makes proposed memories only (3 per chat run) with an inline Accept / Edit / Reject card; `memory_search` reads the project's and global active memories. Step 18 answers: Hub token per session kept; `question.respond` added to the device approve scope, phone Approvals tab shows questions, handoff confirmations and memory proposals (read-only); depth 2, 10-minute ask timeout and child-chat reuse kept; delegate model setting (`hub.json`). Run summary: orchestrations, handoff, lanes `pipeline` / `parallel` / `judge`. No migration: `pipelines.json`, `hub.json`, events. Not done: see the end of 5.4 |
| Subagents (2026-12-07) | Hub tool `subagents_run` (5.4 "Built: subagents"): 1–6 agents at once, each on its own task, in fresh child chats with isolated writes; a native subagent on any live model, the native Assistant also on itself; `agents_list` shows the live model lists; events `subagents.started` / `.child` / `.finished`; run summary lanes and graph groups; the compact chat row "Worked for … ›, avatars, n subagents · n working" with the list on demand (en, vi). Tests: `apps/core/test/hub2.test.ts` ("subagents"), `apps/desktop/src/core/hub2.test.ts`, `Hub2Parts.test.tsx`. **Not done:** starting subagents from the composer or a phone, per-subagent budgets |
| v2: group chat | `group.run` (UI, `/group` and the Group chat dialog on the PC and the phone, devices with send, idempotent) and the Hub tool `group_chat` (execute, self-approving). 2–5 agents (native or external, never a Google sign-in, "Can be delegated to" on), moderator `round-robin` or an agent, `maxTurns` 1–20 (default 8). A coordinator run (`hub:group`); each turn the moderator agent (a child run) answers `NEXT: <id>` or `NEXT: DONE`, parsed strictly with a round-robin fallback; the speaker is a child run that gets the shared transcript (`groupTranscript`, about 2,000 tokens, newest turns first). Stops on DONE, `maxTurns`, guards, a failed turn or Stop. Each moderator call and each turn has a fresh child chat (its session closed after it), so a child reads only the budgeted transcript. The moderator's answer may name a participant by id or display name, with markdown or trailing punctuation around it. The user writes to a running group chat with `group.say` (UI and devices with send, idempotent; the composer on the PC and the phone sends there while the group chat runs): shown at once (`group.said`), in the transcript before the next turn. Children's tokens and now also their cost count for the parent run's budget (every Hub pattern). Events `group.started`, `group.moderated` (every moderator run with its own status), `group.turn`, `group.said`, `group.finished`; the chat card shows each turn and what the user wrote, the run summary has `group` / `moderator` lanes (every moderator run, DONE included, with its real status), the live graph a group chat box with one band per participant and the moderator, the sequence diagram notes for each pick and the user's messages. English and Vietnamese strings. Tests: protocol helpers (lenient moderator parsing, user entries) and summary / graph / sequence, Core with fake ACP agents and the mock (round-robin, fresh chats per turn and the transcript budget, moderator with a bad answer, the user writing during a turn, agent tool, Stop, token and cost guard stops, refusals), desktop reducer, card, dialog and labels. Not done: turns run one at a time (no parallel speakers); the dialog has no per-agent model choice (the RPC takes `models`, as for parallel runs); the user's messages are text only (no attachments) and one sent during the last turn is in the conversation but no agent answers it |
| Phones run everything | The owner's decision of 2026-11-27 ("a paired phone may run everything"): `DEVICE_SCOPE_METHODS` grew. `send`: agent / provider account / live model picker (lists without program paths, server addresses or key references), `pipeline.list` / `pipeline.run`, `parallel.run`, `chat.handoff`, `batch.start` (saved or recent configuration only) / `list` / `get` / `subscribe` / `cancel`, `composer.suggest` / `resolve` (project folder, no PDF upload), `knowledge.search` / `chunks`, `drawings.open` and the PDF route with the device token. `approve`: Revit change set apply / select / exclude / discard, memory proposal accept (with an edit) / reject (proposals only), batch write exclude / apply (default copy folder or in place) / discard. `DEVICE_NEVER_METHODS` and its test; the CLI token and Hub tokens unchanged; `batch.start` / `batch.apply` left `USER_ONLY_METHODS` (UI token or device). `approvals.subscribe` returns waiting memory proposals. Every new device action is audited. Phone UI at 375 px: model picker sheet, "⋯" sheet (Run pipeline, Run in parallel, Hand off to…), `/` and `@` in the composer, citation chips with the passage and Open sheet (pdf.js loaded on demand), memory proposal cards, Revit change set review as cards per element, batch write review, a Batch entry (list, Start / Run again, progress, report); the device list says once "Phones can now run pipelines, batches and Revit changes". Confirmed defaults: judge merge keeps the base answer's sets; 3 proposals per run, 2,000-token handoff summary, 8 pipeline steps. Server tests (`deviceRun.test.ts`: Revit apply with the fake add-in, memory proposals, pipeline / parallel / handoff, batches, cited sheet), scope tests (`devices.test.ts`), desktop tests (`RemoteParts.test.tsx`), Playwright check (iPhone 13 profile over the LAN listener). **Desktop-only on purpose:** active memory editing, pipeline editing, new batch files and folders, other copy folders, files from the phone, settings and secrets |
| v1: DXF, IFC and table extraction, vector map and query probe | **Optional parts of the knowledge worker** (2.4): `formats` (ezdxf 1.4.5 MIT, ifcopenshell 0.9.0.post1 LGPL-3.0-or-later in its own process, pdfplumber 0.11.10 MIT) and `umap` (umap-learn 0.6.0 BSD), exact pins in the same `uv.lock` with hashes, installed only when the user ticks them in Connections → Knowledge worker (the panel was "OCR engine"), with the download for this PC and the disk use (`extras.json`, generated from the lock; a test fails without a CPython 3.12 wheel for win_amd64 and manylinux x86_64). `ocr.install` takes the full set of parts. **DXF** and **IFC** are knowledge sources (`kind` dxf / ifc): DXF chunks per layout and layer with title blocks, cited `[A-101.dxf, layout A1, layer A-ANNO]`; IFC chunks per storey and class with a line per element (GlobalId, type, property sets, quantities), cited `[Model.ifc, IfcWall 2O2Fr$t4X7Zf8NOew3FLOH]` when the match is on an element. DWG is refused with a note (DXF export or the AutoCAD plug-in). **Tables** of text-layer PDFs become markdown chunks with the page and the table's box; the document row shows "N tables" and a table view; scanned pages are listed, not guessed. Worker extracts are cached by file hash in `<data>/formats`; progress lines from the worker show as a bar on the document; limits 200 MB DXF, 300 MB IFC, 50,000 elements with properties. **Tools** (risk read, normal rules, no new RPC for the CLI or devices): `dxf.inspect`, `ifc.inspect`, `ifc.query`, `tables.extract` (CSV). **Vector map and query probe** (8.4): `knowledge.vectorMap` and `knowledge.probe` (UI token only); PCA with numpy or UMAP in the worker, k-means clusters, near-duplicates above 0.98, outliers, documents without vectors; cached by a hash of model, chunk ids and vectors in `<data>/vecmap` (no migration); SVG scatter coloured by document, type or cluster, hover passage, click opens the chunk; the probe embeds the query with the base's model, places it (PCA axes in the Core, UMAP `transform` in the worker) and marks the top-k neighbours and the hybrid hits with ranks and scores, with the same data in a table. Tests: worker (DXF, IFC and PDF made in the test with ezdxf, ifcopenshell and reportlab; PCA / UMAP shapes, cache, transform; wheels per platform), Core with a fake worker and, in CI, the real one (`T3_TEST_WORKER=1`), desktop map and probe components, network test. **Not done:** tables on scanned pages, DWG, geometry, lasso select and "exclude chunk" in the map, rerank scores in the probe; Windows run of the worker parts |
| v1: APS/ACC, model viewer, clash import | **APS sign-in:** OAuth 2.0 PKCE for a public client (the user's own APS app Client ID, no secret), loopback redirect `http://127.0.0.1:<port>/aps/callback` served by the Core only while a sign-in waits (fixed port, default 47390, because APS matches the callback exactly), `state` and Host checks, scopes `data:read viewables:read`; access token in memory, refresh token rotated and saved in the keychain through the Shell's new `T3_SECRET_SET` stdout line (memory only without the Shell), used at the next user action, never at start-up; sign-out revokes both tokens. Endpoints checked against Autodesk's docs (6.7). Every APS call recorded and listed in Settings → Network calls. **Autodesk Docs** (Models → Autodesk Docs): hubs → projects → top folders → contents → versions, folder search, read-only; Download asks with the name, size and target `aps/<file>` and never replaces without a tick (signed S3 URL without a token, 2 GB cap). Agent tools `aps.list`, `aps.search` (read) and `aps.download` (new risk `network`: asks, chat runs only, refused for the CLI before any prompt); RPCs `aps.*` for the UI token, devices may list only. **Model viewer:** local IFC with web-ifc 0.0.79 (MPL-2.0, WASM bundled) and three.js 0.187.0 (MIT) in a lazy chunk: spatial tree with filter, pick in 3D or tree, properties and property sets, select by GlobalId with a camera flight and a red clash sphere; the IFC is served from the project folder with the UI token (`/models/file`). Cloud models in the **APS Viewer 7.131.1** from Autodesk's CDN inside a Core-served frame with its own CSP (the app keeps "no remote scripts"; Tauri adds only `frame-src http://127.0.0.1:*`). **Clash import:** Navisworks XML, HTML (Tabular) best-effort and generic CSV (a small XML reader, no DTD or entities); clash sets as JSON in `data/clashes`; Clashes view with text, status and test filters, group by test, Show in model (IFC by GlobalId), Show in Revit (ElementId through the bridge's `revit.select`), Make issues into the shared `Issue` type (`packages/protocol/src/issues.ts`, JSON in `data/issues`); agent tool `clash.list`. No migration. Tests: PKCE, the sign-in against a fake APS on localhost (state, Host, denied sign-in, wrong verifier), refresh with rotation and the 401 retry, saved sign-in used on demand, sign-out revoke, Data Management listing and search, download with confirm and overwrite, the tools and CLI refusals, the viewer page CSP, the IFC route, the Shell secret line; clash XML / HTML / CSV parsing and clash → issues; the network test with APS RPCs; desktop: the IFC model wrapper on a generated IFC4 file (tree, properties, meshes), the APS Viewer message bridge, the clash view reducer; Rust: the secret line and the UI refusal; a Playwright run with a fake APS (screenshots). **Not done:** a run against real APS and ACC, the real Viewer in the frame (tested with a stub), large IFC files (geometry is streamed once, no web worker), BCF export (the issue export step), select by ElementId in the IFC viewer, IFC from a Revit link |
| v1: live agent graph, sequence diagram, replay, fallback server, more ACP agents | **Run views (5.7):** Chat / Live graph / Sequence tabs over every chat; `buildGraph` + `layoutGraph` (actors with live status, edges with last message and count, delegate / pipeline / parallel groups, layered SVG, no graph library) and `buildSequence` + `toMermaid` (participants, arrows, notes, `par` per parallel child; Mermaid entity escaping; copy and save as `.mmd`) in `packages/protocol`, tested on event fixtures recorded from real runs; child chats followed live; replay of a finished run (play, pause, step, scrubber, speed) that drives the chat, graph and sequence and never calls the Core. **Fallback server (4.5):** ordered fallback list per account (account + model from the live list) and queue wait limit in `fallback.json`, Connections → Providers → Set fallback; moves only before output on unreachable, retryable error or queue wait; local → cloud asks once per chat with "Always for this project" stored, else fails with `fallback_refused`; `model.fallback` in events, run summary, timeline, chat note and graph. **ACP agents (5.5):** pre-filled Gemini CLI (`--acp`, Google rule kept), OpenCode, goose, Qwen Code, Copilot CLI, Mistral Vibe, Auggie, each checked against vendor docs; the limited process (JSON) agent type (json / stream-json, timeout, Stop kills the process tree, templates, `process-agents.json`). New RPCs are UI token only; the CLI token and devices gain no mutating RPC. No migration |
| v1: risk classes, permission rules, checks, apply to a copy, issue reports | **Permissions (9.3):** risk classes `read` / `write` / `destructive` / `execute` / `network` on every tool (built-in, Revit, Hub; MCP from annotations, `write` without them, `toolRisk` in mcp.json; ACP kinds); stored allow / ask / deny rules per tool, glob or class, scoped global / project / chat, with an argument glob; chat > project > global, deny > ask > allow, destructive guard (only an explicit Settings rule for the tool or the class auto-approves); modes Ask / Read-only / Auto-approve writes in project, capped by `policy.json` (IT policy hook); `permissions.json` in the data folder; approval card adds "Always allow in this project" (not for destructive / execute; a phone's counts as Allow once); `tool.call` records the verdict and reason; Settings → Permissions (mode, rules list / add / edit / delete, every tool with its class and why). **Checks after each change set (5.8):** `checks/<projectId>.json` edited in the project settings; Revit warnings before / after, naming rule, parameters filled (changed elements or whole model, new add-in method `elements.values`); JSON / YAML parse (`yaml` 2.9.1, ISC) and Markdown links; results on the set, in the review panel and as `summarizeRun` check rows with element ids. **Apply to a copy:** files into `<project>/_t3lab-copies/<setId>/` (or a chosen folder, never over the originals); Revit through the add-in's `changes.applyToCopy` (copy the saved file, open in the background, apply, check, save, close; workshared refused unless detached, unsaved changes refused); state `applied-to-copy` with the path. **Issue reports:** `report.export` from a change set, a batch, check results or the project's stored issues (`Issue` of issues.ts, e.g. from clash import; every element a BCF component) as CSV, PDF (own writer in the Core, standard fonts) or BCF 2.1 (markup + viewpoint per topic, IfcGuid where known, no snapshot); buttons in the change set panels, the batch report and the run summary. RPCs `permissions.*`, `checks.set`, `changeset.applyToCopy` are UI only (`USER_ONLY_METHODS`); devices get only `checks.get` and `report.export` (read scope); the CLI token gains nothing. No migration. Tests: rule precedence, guard, modes, policy, argument globs, prompt rules, risk classes of every built-in tool, MCP / ACP mapping, Runner verdicts, file and Revit checks after Apply with the run summary, files and Revit apply-to-copy with the fake add-in (workshared, detached, unsaved), CSV / PDF / BCF content with the zip and 2.1 element order checked, IFC GUID from UniqueId, CLI and device refusals; desktop rules UI, approval card, export buttons, check rows, checks editor; browser check with Playwright; the add-in builds for Revit 2024–2027. **Not done:** a test inside a real Revit (`elements.values`, `changes.applyToCopy`: File.Copy of an open model, detached save as new central, IfcGUID values), a Unicode font in the PDF, vendored BCF XSDs, Select in Revit for check failures outside the set, per-chat mode switch in the chat UI (RPC exists), the IT policy file itself (v2) |
| v1: MCP catalogue uvx/npx, AutoCAD plug-in, skills, beta channel and offline pack | **MCP catalogue (6.2):** package entries `uvx` (bundled uv, private venv, `uv pip install --require-hashes`) and `npx` (bundled Node and its npm, `npm ci --ignore-scripts`), validated JSON in `apps/core/src/tools/catalog/builtin.json`: Filesystem (`@modelcontextprotocol/server-filesystem` 1.0.0), Fetch (`mcp-server-fetch` 2026.11.11, network internet) and Git (`mcp-server-git` 2026.11.11), each with exact version, package hash and a lock with a hash for every dependency (`scripts/catalog-lock.mjs`); Install only on a click after showing the exact commands (`mcpCatalog.install`, user only), into `<data>/runtimes/mcp`; project servers run in the project folder; read-only tools of an internet server are risk class `network`. Signed catalogue files in `<data>/catalogs` (Ed25519 over the bytes, keys in the app or `catalog-keys.json`, `scripts/catalog-sign.mjs`), built-in fallback. **AutoCAD plug-in (6.7):** `apps/autocad-addin` (testable bridge core + thin host for AutoCAD 2024–2027 against Autodesk's `AutoCAD.NET` reference packages, built on Linux in CI), same pipe and hello as Revit; `autocad.*` read tools and staged `set_attributes` / `rename_layers` (change set target `autocad`, dry run, one undo group, conflicts skipped); per-user `ApplicationPlugins` bundle installed by the NSIS hook and Connections → Autodesk (`autocadAddin.*`). **Skills (`$`):** Markdown skills in `.t3lab/skills/`, `<data>/skills/` and 3 built-in BIM examples; `$` picker and argument form; sent as a tagged skill attachment through context assembly; Skills view to create and edit (user only); phones list and send. **Updates (10.2):** Stable / Beta switch (`<base>/beta/latest.json`, release.yml by tag suffix, never a downgrade); offline pack (installer, add-ins, uv cache, Python, e5 model, signed SHA256SUMS) and Install from offline pack in the Shell. Tests: Core (catalogue validation and signatures, uvx/npx install with stub uv/npm, fake AutoCAD bridge, installer, skills), C# bridge tests, release-script tests, Rust offline-pack and channel tests. Not run inside AutoCAD or on Windows end to end yet |
| Decisions: phone consent, workshared batch copies, batch dialog handling | The owner's decisions of 2026-11-27 (b). **Phone consent (4.5, 9.7):** `consent.respond` / `consent.pending` moved from `USER_ONLY_METHODS` into the device `approve` scope; open cards come with `approvals.subscribe` (`consents`) and are pushed with the approval events; the card shows in the phone chat and the Approvals tab (count included); "Always for this project" from a phone is stored like the PC's; each answer is a `device.action` audit row (`consentId`, `decision`) and `consent.resolved.byDevice` names the device; `fallback.*` stays UI only; the CLI token gains nothing. **Workshared batch writes (6.7):** staged and applied in a document opened detached with worksets kept; Apply saves a new central model in the copy folder (`WorksharingSaveAsOptions.SaveAsCentral`, then `RelinquishOwnership` on the new central), `savedAs: "newCentral"` and the path in the report; save in place refused in the Core and the add-in; review note `BATCH_WORKSHARED_NOTE` on the PC and the phone. **Batch dialogs:** `BatchDialogs.cs` (`UIApplication.DialogBoxShowing`, `Application.FailuresProcessing`, hooked per batch request only): unresolved references ignored (CommandLink2), warnings dismissed, delete-elements errors rolled back and the file failed, unknown dialogs cancelled and the file failed with id and text; new add-in method `batch.dialogs`; `BatchFile.dialogs` in the report, details table and CSV. **Confirmed, unchanged:** phones browse Autodesk Docs (`aps.browse` / `aps.search` in `read`), loopback port 47381, Wi-Fi access stays on across restarts, "allow upgrade" also for read-only checks of older files, and "apply to a copy" keeps refusing Revit documents with unsaved changes. Tests: device consent flow (device answer, audit, stored project consent, read-only device and CLI refused), scope lists, workshared fake (detached open, new central path, original untouched, in place refused), dialog log from fake dialogs (link ignored, unknown → failed, delete elements → cancelled), phone consent card and workshared review views; browser check with Playwright (iPhone 13 profile: the phone answers a consent card); the add-in builds for Revit 2024–2027. **Not done:** a test inside a real Revit (detached open and `SaveAs` central, `RelinquishOwnership`, which dialogs reach `DialogBoxShowing` during `OpenDocumentFile`, the exact dialog ids and button order), more dialog ids with a known safe answer (for example missing third-party updaters), a Docs browser screen on the phone |
| Decisions: uninstall asks, registry detection, licences, Vietnamese PDF font, BCF XSD | **Uninstall** (10.1): an interactive uninstall asks before it removes the Revit and AutoCAD add-ins (MessageBox in `NSIS_HOOK_PREUNINSTALL`, default Yes); `/S` and `/P` remove them; an update never does; compiled with makensis. **Registry detection:** `apps/core/src/addin/registry.ts` reads HKLM and HKCU with `reg query` only (reg.exe without a shell, Windows only, cached a minute): `SOFTWARE\Autodesk\Revit\<year>\REVIT-…`, `SOFTWARE\Autodesk\AutoCAD\R24.3|R25.0|R25.1|R26.0\ACAD-…` (HKCU: `CurVer`) and the uninstall entries' `DisplayName` (Autodesk Revit / AutoCAD / Civil 3D <year>), after the folder checks of `detectRevit` / `detectAutocad`; a pure parser tested on reg.exe-shaped fixtures; never writes. **Licences:** `scripts/third-party.mjs` walks the production dependency trees of the Core, the CLI and the UI (web-ifc MPL-2.0, three MIT, pdfjs-dist Apache-2.0, qrcode-generator MIT…) with their licence texts, adds Node.js, uv and the fonts, and lists the parts downloaded on a click (every non-dev package of `apps/knowledge-py/uv.lock` with its licence from `scripts/third-party/downloaded.json`, ifcopenshell LGPL-3.0 with how to replace it, CPython, the e5 model MIT, the MCP catalogue, the APS Viewer under Autodesk's terms from Autodesk's CDN); `THIRD_PARTY_NOTICES.txt` and Settings → About → Licences (searchable, full texts, loaded from the app's own `third-party-licenses.json`); CI fails on a missing licence, GPL/AGPL, LGPL shipped, or LGPL downloaded in-process. **PDF:** Noto Sans Regular and Bold (OFL 1.1) subsets embedded as CIDFontType2 with ToUnicode; Vietnamese round-trips through pdf.js. **BCF XSD:** not vendored (licence unclear: no LICENSE on `release_2_1`, CC BY-ND 4.0 on `main`); CI fetches them at a pinned commit and validates the export with xmllint. **Signing:** docs only (Trusted Signing not open to Vietnam; OV PFX or cloud HSM); PR CI stays unsigned. **Not done:** the uninstall question and registry detection on a real Windows PC with Revit and AutoCAD |
| Decisions: model-aware limits, native PDF input, keychain keys for custom servers, PCA without the worker | Owner's decisions of 2026-11-27 ("open everything according to the limits of the model / AI client"). **Capabilities** (4.2): `ModelInfo` gains `inputModalities`, `maxImages`, `pdfLimits` and `windowFrom`, filled from the existing model list only: Anthropic Models API, Gemini Model resource, and the extra fields llama.cpp (`meta.n_ctx_train`, router `memory.effective.n_ctx`, `architecture.input_modalities`), vLLM (`max_model_len`), OpenRouter, Groq, Mistral and LM Studio add to `GET /models`; provider-documented defaults per kind in `packages/protocol/src/limits.ts` with the doc links; an unknown window is assumed (8K for local servers) for limits only. **Limits** (7.3, 7.4): attachments about 50% of the free window together, 25% of the window per file, count from the window (at most 16), enforced in `chat.send`, shown on the chip ("this file is about N tokens; this model allows M") and in the Context Inspector with a per-model editor (window, max attachment share, PDF choice) and a global "Max attachment share" in Memory → Context; compaction at 80% keeps as many recent turns as fit in 30% of the window (at least 2); tool definitions counted, with a Context Inspector warning under 16K (no deferred tools: the native loop has no load-on-demand step). **Native PDF** (7.3): Anthropic document blocks, Gemini `inlineData` `application/pdf`, OpenAI file parts (user opt-in per model), bytes kept by sha-256 in `<data>/blobs`, text layer as the fallback for every other model and adapter; images over the model's per-request limit left out oldest first. **Keychain** (4.5): custom server keys are saved by the UI in the OS keychain as `T3_SERVER_KEY_<ID>` (secrets.rs allows that pattern only, never read back), removed with the server, and passed by the Shell at start from the ids in `accounts.json`; never written to `accounts.json`; browser/dev mode keeps them in memory with a note; such a server shows "Key in Windows Credential Manager". **PCA without the worker** (8.4): TypeScript PCA, k-means and quality hints in the Core with the worker's output and cache file. **Confirmed, no change:** rerank outside the queue, DOCX / XLSX / web in the Core, grounded mode answers "Not found in the sources." at once. **Not built:** tables on scanned pages (item 21; explained to the owner). CLI and device tokens gain nothing (no new methods). Tests: capability parsing per provider from recorded shapes, derived limits for small and large windows, keepTurns, native PDF blocks per provider with the text fallback, blob storage for project and dropped PDFs, PCA vs numpy (fixture from the worker's `pca`) and a randomised 3072-dim case, `cargo test` for the server key pattern and the `accounts.json` names, UI tests for the chip note and the inspector warning. **Not done:** chips resolved before a model change keep the old limit until sent (the send re-checks); provider token counting; OpenAI PDF input is opt-in per model because its model list does not say; llama.cpp's runtime context outside router mode is only in `/props`, which is not called (the training context is used, the user can set the real one). **Used later by** the page reader (row "Vision OCR: whole pages, handwriting and title blocks"): image input, `maxImages`, `contextWindow` and `maxOutput` from these capabilities decide whether a page can be sent and how long the answer may be |
| Scanned tables: OCR grid + AI vision verification | **Stage 1 (local, offline, `ocr`):** `ocr_page` also returns the page's tables (`scan_tables.py`, OpenCV from the existing lock): ruling lines by morphology, cells from the areas they close (merged cells), deskew by the angle of long lines, line art without text dropped; borderless tables from whitespace columns of the OCR rows; OCR boxes to cells by overlap with crop re-reads for straddling, inky-but-empty and low-score cells; vertical text and tables scanned sideways; header rows (first row, merged header, bold); confidence per cell (OCR score x overlap). `scan_tables` finds them from cached OCR lines for pages read earlier; on mixed pages only the scanned area counts. **Stage 2 (`ocr+ai`, the user's choice):** a Table reader model per base or document from the live lists filtered to image input (`supportsImages`, `/models` hints, Ollama `/api/show`), crop by the worker clamped per provider, strict JSON schema, background priority, merge (agree raises confidence, disagree keeps the model's cell as AI-corrected with the OCR text in `alt`, invalid JSON keeps the draft with a note), page and table limits with the "N tables on M pages; estimated tokens X" plan; local readers run without asking, cloud readers need consent with the host named ("Page images leave this PC"), void when the host changes. **Stage 3:** review panel in Drawings and Knowledge (crop beside grid, warn tint for cells below 80%, AI tag, edit, accept, reject, CSV); accepted tables and drafts above the threshold become chunks, drafts below only when searchable (`[draft]`). `tables.extract` returns scanned tables with method, confidence and `[file, p. N, table K]`; `tables.verify` (network; the CLI only after the user approves each call). `tables.scan.*` RPCs: settings and runs USER_ONLY, devices list, accept and reject. JSON by content hash in `<data>/scan-tables`, no migration. Measured on four synthetic scans: stage 1 74% of cells exact (79% folded), all spans; stage 2 with a fake vision model 95/97. Tests: worker (grid, skew, borderless, assignment, header, sideways, crop, accuracy floor, protocol), Core (merge rules, strict JSON, pipeline, consent, queue priority, cost guard, chunk threshold, detect, tools, CLI approval and device scopes over the API, network test), desktop (review panel), browser check with a fake OpenAI-compatible vision server. Whole pages and title blocks: the next row. **[VERIFY on real T3Lab scanned schedules]** |
| Vision OCR: whole pages, handwriting and title blocks | Step 3 of the 2.7 ladder beyond tables (8.1 "Vision OCR of pages and title blocks"). A **Page reader model** per project from the live lists filtered to image input (shared code with the table reader in `apps/core/src/tables/readers.ts`; no model id in the code), with the table reader's privacy rules: nothing sent before the user turns it on, local readers without asking, cloud readers after "Page images leave this PC" with the host, stored with the host and void when it changes. Mode `page`: the whole page rendered by the worker's crop path, clamped per provider, a strict JSON prompt for the text in reading order with handwritten lines marked (and the title block fields); mode `title-block`: only the right strip of the sheet, for number, title, revision and the register fields. Answers cached by content hash + page + mode + model in `<data>/vision-ocr` and applied as text of source `vision`: `drawings.find` (`[vision]`, no box), `page_text`, `sheets`, `register` (text fields win, the model fills the gaps) and the knowledge base (re-read after a run). Cost guard: plan with pages, cached pages, limit (default 10 per run), estimated tokens and cost, image size; blocked for a model without images or a window smaller than a page; one image per request, `maxOutput` cap, background priority, the Run guards token and cost budget. UI: Drawings → **Read with AI** (this page, all scans without text, title blocks of sheets without number or title) with the reader settings, consent and plan; "Read by AI (model)" and an **AI** tag; English and Vietnamese. Agent tool `drawings.read_page` (network; the CLI only after the user approves each call); `drawings.vision.*` RPCs USER_ONLY. Tests: request and strict answer, local run at background priority with the page limit, search / page text / sheets / knowledge on vision text, handwriting mark, cache across a restart, invalid JSON, token budget, cloud consent and host change, title block fill with the register, the tool and its CLI approval, CLI and device refusal over the API, network test, desktop plan card and settings. **Done later:** tiling of large sheets (`tiles`, on by default). **Not done:** positions of vision lines, the phone, other title block areas than the right strip, several pages per request, runs started from Knowledge. **[VERIFY with real vision models on T3Lab scans and handwriting]** |
| v1: Vietnamese UI | **i18n decision:** no library. A typed catalogue in `apps/desktop/src/i18n/`: `en.ts` is the source of truth, `vi.ts` is typed against it (`Catalogue`), so a missing or extra key fails typecheck; keys are `namespace.key` literals. `t()` / `useT()` (re-renders on a change through `useSyncExternalStore`, no reload), `t.rich()` for values that are React nodes, `{name}` interpolation, plurals `{ one, other }` picked with `Intl.PluralRules` (Vietnamese has one form). `Intl` formatting for `en` / `vi-VN`: numbers, dates, durations ("1,2 giây", "3 phút 05 giây"), relative times. Protocol enums (`RISK_LABEL`, `WHERE_LABEL`, device scopes, modes, check kinds, fallback reasons) keep their English maps for the Core and the CLI and get UI labels in `i18n/labels.ts`; the English labels that `summarizeRun`, `buildGraph` and `buildSequence` build are mapped to the UI language in `i18n/flow.ts` (timeline, live graph, sequence SVG and its Mermaid export). **Settings → Language:** English / Tiếng Việt / Follow the system, kept by the Core for the user in `ui.json` (`ui.settings` / `ui.setSettings`, UI token only: not in `CLI_METHODS`, in `DEVICE_NEVER_METHODS`) and remembered in the browser for the first paint; a paired phone picks its own language in its Device tab, kept in its browser only (no new device method). **Agent answers in:** same as my message (default) / Vietnamese / English, a separate setting in `ui.json`; Vietnamese or English adds one line to the native agent's harness instructions; the UI language never changes it; external agents are not changed. **Translated:** every view, dialog, empty state and UI-made error of the desktop and the phone, the `/` command descriptions (keywords stay), approval cards, run summary, change set panels, Settings, Connections, Knowledge, Memory, Batch, Models / Clashes, Skills, Devices, Updates, Licences, Scanned tables; terms kept in English per `i18n/GLOSSARY.md`. Fonts: Inter, Barlow Condensed and JetBrains Mono from @fontsource already ship the `vietnamese` subset (U+1EA0–1EF9). Layout: rows of buttons wrap, tags and side labels end in an ellipsis, the phone's buttons wrap at 480 px; no type below the scale. Tests: every key used in the code exists, `vi` has every key with the same placeholders and plural shape (also at run time), NFC diacritics, formatting, five components rendered in Vietnamese; the Core keeps `ui.json` and adds the answer line only when picked. **Done later:** the common RPC errors of the Core are shown in Vietnamese by pattern (`apps/desktop/src/i18n/coreErrors.ts`, values kept as sent; unknown messages stay English). **Not done:** permission reasons, check and add-in messages, and text that goes to the model stay English; no error codes yet. |
| v2: agent router (from the OpenCode / HarnessRouter review, `docs/review-opencode-harnessrouter.md` P1) | `packages/protocol/src/routing.ts`: route targets (native account + model, marked local or cloud, or an external agent), task tags (`naming`, `revit`, `search`, `sheets`, `files`, `knowledge`, `other`), `classifyTask` (English and Vietnamese keyword rules, no model call), `proposeRoutes` (per tag: error-free targets at least 80 % accurate and within 5 points of the best; local first, then measured tokens, then time; a fallback only if its mean reaches the bar) and `chooseRoute`. `apps/core/src/routing/service.ts`: `routing.evaluate` runs the Improve eval cases on 1–6 targets in throw-away chats (`runCase` now also runs an external agent), scores per tag and proposes a table; `routing.apply` saves the accepted table in `routing.json`; nothing applies by itself. `chat.send` with `agentId: "auto"` routes the message and returns the decision (`route`). UI: Improve → Agent router (targets, comparison, scores, proposal, current table) and "Auto (router)" in the chat's agent picker once a table exists. UI token only. Revit tasks are measured too: 4 eval cases with the `revit` tag run the real Revit tools on a sample model answered in process (`improve/sampleRevit.ts`). Cost in money (added later): the user's model prices (Settings → Model prices, `prices.json`, `prices.get` / `prices.set`, UI token only) give native targets a cost per case; the ranking is local, then priced by money, then tokens only, then unknown. Auto model (added later) reads the last comparison's scores per tag, with real outcomes blended in (see the Auto model row). **Not done:** measured comparisons of Claude Code and Codex (they report no tokens, so they rank last on cost). |
| Secret masking, idempotency, draft journal (review P2–P4) | **P2:** `SecretMasker` per Core learns every secret it reads (provider and cloud keys through the wrapped `SecretSource`, custom server keys, the UI, CLI and Hub tokens; values under 8 characters are skipped) and the bus masks event payloads before they are stored or sent, so exports, replay and phones never see them. **P3:** optional `clientRequestId` on `chat.send`, `changeset.apply` / `undo`, `pipeline.run`, `parallel.run` and `batch.start`; the Core keeps results 10 minutes per caller across connections, shares a request in flight, refuses the same key with other parameters and forgets failures; the desktop and phone client add a key and resend once with it when the socket drops before the answer. **P4:** `draft.get` / `draft.save` (UI token only, `draft` table, migration 11) keep the composer draft (text, chips, images up to 6 MB) half a second after each change and give it back at the next start. **Not done:** masking of a secret split across two streamed deltas (the stored message is masked), drafts per chat and on phones. |
| Generative BIM UI blocks (review P5) | `packages/protocol/src/uiBlocks.ts`: a fenced `t3ui` block with one JSON object — `elements` (Revit ids with Select in Revit through the read tool `revit.select`), `sheets` (Open sheet in the viewer), `table`, `steps` — validated with zod; `splitAnswer` keeps invalid blocks as text. The native agent gets one instruction line about the format only when Revit or drawing tools are present. **Not done:** diagrams as blocks (Mermaid stays an export), blocks from external agents are drawn but they are not told the format. |
| Extensions: MCP servers for Revit, AutoCAD and others, added in the app | `packages/protocol/src/extensions.ts`: `parseMcpSnippet` reads Claude Desktop / Cursor (`mcpServers`), VS Code (`servers`, also under `mcp`), this app's `mcp.json`, one server object or a command line (quoted Windows paths kept); trailing commas tolerated; `url` entries (with `headers`) become URL extensions, entries without a command or URL are reported; `guessHost` (Revit / AutoCAD / other) and `toExtensionId`. `apps/core/src/tools/extensions.ts`: `ExtensionStore` in `extensions.json` (mode 600), `extensions.test` starts the server once under a throw-away id with a 30 s limit and lists tools with their risk, `extensions.save` adds and starts it at once (ids used by `mcp.json` or the catalogue are refused), `restart`, `remove`; external agents get extensions in ACP session/new. All `extensions.*` RPCs are UI token only and in `DEVICE_NEVER_METHODS`. `McpStdioServer.stop()` now also closes a transport whose handshake never finished. UI: Connections → Extensions (host, paste or command form with templates, test, tick tools that run without asking, add anyway for servers that need Revit open; list with status, restart, edit, remove). URL extensions (added later): MCP over Streamable HTTP with an SSE fallback, with headers; header and env values go to the secret masker; external agents get stdio extensions only. **Not done:** a curated list of community Revit / AutoCAD servers with pinned versions (they can be added as signed catalogue files, 6.2). |
| v2: macOS and Linux builds (without Autodesk desktop bridges) | `.github/workflows/release-unix.yml`, called by `release.yml` (tags and its manual run only; `ci.yml` and pull requests stay Windows only): **Linux** x86_64 AppImage and .deb on `ubuntu-22.04`, **macOS** Apple silicon .dmg and updater `.app.tar.gz` on `macos-15`, with the pinned Node and uv of `runtime.json` (`package-resources.mjs --target linux-x64 / darwin-arm64`). No Intel Mac build: `onnxruntime` and `sentencepiece` in `uv.lock` have no macOS x86_64 wheel. Data, logs and keys use each platform's folders and keychain (3.4; Secret Service on Linux, Keychain on macOS); the machine policy is read from `/etc/t3lab` and `/Library/Application Support/T3Lab`. **Autodesk:** the Core reports the external Revit and AutoCAD add-ins as `windowsOnly` off Windows (`hostAddins.status`: no install, no folders touched) and Connections → Revit and AutoCAD add-ins shows "Windows only"; APS / ACC works. **Updates:** `latest.json` gets `linux-x86_64(-appimage)`, `linux-x86_64-deb` and `darwin-aarch64(-app)` entries with their own signatures and a `downloads` list with SHA-256 (the Shell shows the sum of its own file); the Windows fields are unchanged; the download page lists the files and the first-start steps. **macOS signing and notarization** are optional secrets (`APPLE_*`), skipped with a notice; the bundled `node` is signed with JIT entitlements (`src-tauri/macos/node.entitlements`). **Smoke tests:** `smoke-core.mjs` on the packaged and installed Core, `scripts/smoke-app.mjs` starts the built app (xvfb on Linux), waits for its Core, checks `/health` and that the Core stops with the app. Tests: `scripts/test/unix.test.mjs` (latest.json, page, manifest, workflow wiring), Core Windows-only tests, the UI note, the per-platform SHA-256 in `updates.rs`. **Run:** the Linux .deb and AppImage were built and started on Ubuntu 24.04 under xvfb (the UI mounted, the Core started and stopped with the app). **Not done:** macOS was not built or run (no Mac here), the GitHub jobs have not run yet, and a real update from one Linux or macOS version to the next |
| v2: remote agents over A2A (client) | Agent kind `remote` for an A2A **1.0** agent added by URL (5.5 "Remote agents over A2A"): a strict hand-written JSON-RPC client over `fetch` (no new dependency) in `apps/core/src/agents/a2a.ts`, card and data model schemas in `packages/protocol/src/a2a.ts`. Agent Card from `/.well-known/agent-card.json` or a `.json` URL, only on Test / Add; summary (skills, streaming, security schemes, where it runs, warnings) and the first JSONRPC 1.x interface saved in `a2a-agents.json`, so start-up fetches nothing (the network privacy test now starts with a cloud remote agent turned on). Off until the user accepts a notice naming the host. Bearer or header API key: in memory, or Windows Credential Manager as `T3_A2A_KEY_<ID>` passed by the Shell, taken out of the Core's environment, learned by the masker, sent only to the saved endpoint. `SendMessage` or `SendStreamingMessage` (SSE) with deltas and progress, `GetTask` polling, `CancelTask` on Stop and guard stops, `contextId` (and `taskId` while input or auth is required) kept per chat across restarts, the chat so far on the first message, task states and JSON-RPC / HTTP errors mapped to `run.failed` codes, idle / wall clock / own timeout guards. Hub delegation allowed but off by default. UI: Connections → Agents → Add remote agent (A2A) with Test, card summary, key and enable switch; Set key and Remove in the list; Settings → Network calls row; English and Vietnamese. Tests: fake A2A server (`apps/core/test/fakeA2a.ts`, node http) for card fetch, send, stream, polling, cancel, keys, errors, masking and the idle guard; protocol schema tests; UI helper tests; Rust test for the keychain names. Publishing a Harness agent as an A2A server is its own row below. **Not done:** gRPC and HTTP+JSON bindings; the 0.3 wire format; push notifications, `SubscribeToTask`, `ListTasks`, the extended card; OAuth 2.0 / OpenID Connect / mTLS sign-in; card signature checks; files the agent returns are shown as links or sizes, not saved; a live test against a real A2A agent; `cargo test` of the Shell change could not run in the build container (GTK missing), the secrets module tests were run on their own. |
| v2: publishing agents over A2A (server) | 9.8: the native Assistant published as an A2A **1.0** agent, off by default, on the Core's loopback, LAN and Tailscale routes under `/a2a/<id>/`: Agent Card (bearer key scheme, one JSONRPC 1.0 interface, streaming), `SendMessage`, `SendStreamingMessage` (SSE), `GetTask`, `CancelTask`. Caller keys shown once and kept as SHA-256 (migration 12), revocable (running tasks cancelled), per-key calls per minute and tasks at once. Each task is a run in a chat of its own; Read-only by default, Ask at most, capped by the user's default mode and `maxMode`; in remote chats every non-read tool asks at the PC whatever the rules (Allow once / Deny only, nothing remembered) and Hub tools are denied. Every call audited (key, agent, method, outcome, tokens, address; no text; masked errors). IT policy field `a2aPublish` (also in `policy.rs` and the shared fixtures). UI: Connections → Publish agents (A2A): switch, agents with the card address and Copy, model from the live list, keys with limits and Revoke, the key shown once, last calls; the approval card names the A2A caller; English and Vietnamese. Tests: card parsed by the client's own parser, no key / wrong / revoked key / app tokens refused, Origin and Host checks, send, contexts per key, stream, cancel, task cap, rate limit, revoke and switch-off stop tasks, policy off, a write that waits for approval in Ask (even with an allow rule) and is denied in Read-only, the audit, and the A2A client of the previous row talking to this server end to end (two Cores). **Not done:** https on the LAN (a company certificate), other agents than the native one (agent presets are not published), file parts in and out, `SubscribeToTask` / `ListTasks` / push notifications, tasks kept across a restart, per-key projects, a test with a third-party A2A client. |
| v2: IT deployment (policy file and MSI) | **Policy file** (docs/it-deployment.md): `ItPolicySchema` in `packages/protocol/src/itPolicy.ts` (strict zod, every field documented) with `maxMode`, `remoteClients`, `lanListener`, `externalAgents` (off or ids), `cliAccess`, `extensions`, `mcpCatalog` (off or ids), `cloudProviders` (off, kinds or account ids), `cloudFallback`, `updates` (off / stable / beta), `proxy` (system or manual, no-proxy list, root certificate file, PC certificate store) and `contact`. Read at start, and again whenever a file changes (`PolicyWatcher`, fs.watch plus a 10 s content compare; every field applied live, on → off and off → on, tested per field in `apps/core/test/policyReload.test.ts`; UI push `{ type: "policy" }`), from `%ProgramData%\T3Lab\policy.json` (macOS `/Library/Application Support/T3Lab`, Linux `/etc/t3lab`; `T3_POLICY_FILE` overrides), which wins over the per-user `policy.json`; a broken file fails closed (`LOCKED_POLICY`: everything off, Read-only). Enforced in the Core (`apps/core/src/policy/policy.ts`): RPC dispatch and the phone routes (pair, ticket, socket, PDF route, LAN listener restore, `tailscale serve`), the CLI token at the socket, `core.json` and the agents' CLI environment, the agent registry (managed agents never start or get delegated to), `extensions.*` and `mcp.json`, the MCP catalogue (connect, install, saved connections), the provider registry (accounts not allowed are never added; `provider.addServer` / `saveCloudSettings` refused), fallback (cloud targets skipped), and the Shell for `updates` (`src-tauri/src/policy.rs`, the same rules, tested against the shared `packages/protocol/fixtures/it-policy-cases.json`). Errors: "Turned off by your organization's policy." (Vietnamese in `coreErrors.ts`). `policy.get` (UI token only). UI: "Managed by your organization" notes with the contact in Settings (summary, Permissions, Devices, Updates) and Connections (providers, fallback, agents, MCP catalogue, extensions, CLI), controls disabled where the policy decides; English and Vietnamese. **MSI:** `tauri.msi.conf.json` (per-machine WiX, fixed upgrade code, no in-app updater), built, installed with `msiexec /qn`, smoke-tested with a machine policy (`scripts/smoke-policy.mjs`) and removed in `release.yml`; config checked against the Tauri 2.12.6 schema in `scripts/test/msi.test.mjs`. **Not done:** a real MSI build and install on Windows (CI is down; nothing ran on `windows-latest` yet), installing the Revit / AutoCAD add-ins from the MSI (documented per-machine layout instead), the MSI on the download page, a policy field for the in-app add-in install, NTLM / Kerberos proxy sign-in and PAC scripts, and a check of the proxy and certificate store on a real domain PC. **Proxy (10.4):** Settings → Network (system / manual proxy, no-proxy, root certificate), applied live to the Core's fetch (undici dispatcher), Bedrock, child programs and the updater; tested with a local proxy in `apps/core/test/proxy.test.ts`. The policy is a guard for normal use, not a lock against a local administrator |
| v2: agent wizard (Builder → Agents) | `packages/protocol/src/agentPresets.ts`: `AgentPresetSchema` (name, description, provider account + model from the provider's live list, reasoning level, harness instructions, tool list, knowledge bases, optional `maxSteps`), `presetAllowsTool`, `presetIdFor`. `apps/core/src/agents/presets.ts`: `AgentPresetStore` (`agent-presets.json` in the data folder, memory only in tests) and `PresetAgent`, a native agent (`kind: "native"`, `source: "preset"`) that wraps `NativeAgent` with a fixed model. **Decision:** `caps.choosesModel` is false, so the preset always runs with its own model and reasoning level (no per-message override; the chat hides its model picker, the Hub, pipelines and parallel runs give it no model, and `run.started` records its account and model); its instructions replace the Assistant's profile instructions, its turn limit overrides the profile's and the tool-result length is the profile's. Each preset is listed by `agents.list` (chat agent picker, Hub `agents_list` / `agent_delegate`, pipelines, parallel + judge, router targets, per-agent run guards) and is never blocked by the IT policy's `externalAgents` (it is not an external agent; the provider rules apply to its account). **Enforcement in the Core:** an `AgentScope` on the runtime (`allowsTool`, `knowledgeBases`) becomes the run's `allowTool` / `knowledgeBases` in the Runner: `TurnContext.tools()` offers the model only allowed tools, `runTool` refuses a call to any other ("Not allowed: … may not use …", the tool never runs; also for Hub tools of delegated runs), and `knowledge.search` gets `knowledgeBases` in its call context and `KnowledgeService.retrieve` reads only those bases (`kbIds`). Tool lists are "all" (default) or "only" servers and single tool ids, with "read tools only" on top; knowledge is "all of the chat's project" (default) or picked bases. RPCs `agentPresets.list` / `save` / `remove` / `test` are `USER_ONLY_METHODS` and on `DEVICE_NEVER_METHODS`; a phone can still pick a preset in its agent list and chat with it (`agents.list`, `chat.send` in the `send` scope). `agentPresets.test` runs the saved preset once in a new chat ("Test: <name>", in a chosen project) with read tools only and no Hub, and returns the answer, the tools used and the error. UI: Builder gets tabs **Agents** (`AgentPresetsPanel.tsx`: list, edit, remove, and a five-step wizard model → instructions → tools → knowledge → test), **Tools** and **Pipelines**; English and Vietnamese strings (`apreset.*`). Tests: `apps/core/test/agentPresets.test.ts` (a disallowed tool is not offered and a call to it is refused without running; read-only lists; the fixed model, reasoning and instructions; the turn limit; knowledge search limited to the chosen bases or none; store; RPCs and token scopes; delegation through the Hub), `apps/desktop/src/views/AgentPresetsPanel.test.tsx`. **Not done:** a per-message model override for presets; image input is assumed (no check of the chosen model's caps); knowledge bases are picked by id, so a preset moved to another project needs new picks; no export / import of presets, no "publish to project"; the wizard test waits for the whole run (no Stop button in the wizard; Stop it from the test chat); not tried with a real provider on Windows yet |
| v2: Team sync (shared folder) | Settings → Team (English and Vietnamese) and `team.get` / `team.set` / `team.sync` / `team.conflict` / `team.addExtension` (UI token only). A shared folder (network share or OneDrive / SharePoint) with `t3lab-team.json` and one envelope per item in `items/<kind>/<key>.json` (format, version, SHA-256 of the canonical JSON, Windows user and PC, time); no shared index. Kinds: user skills, checks of linked projects, knowledge-base search settings (no models, no embeddings), the price table, extensions (names of env and header keys only; offered, added by a click). Follow never writes; Publish pushes on save (debounced) and on the timer; three-way compare with the state at the last sync, last writer wins by file time against the envelope time, the losing version kept in `<data>/team-conflicts`. Refuses to write an item holding a secret the Core read, a key-like value or a folder of this PC; broken, foreign (sync-program copies), mismatched-hash or invalid files are skipped and listed. IT policy `teamSync` (on / off / follow) and `teamFolder`, also checked by the Shell (`policy.rs`, shared fixture). Tests: two simulated PCs on a temp folder (`apps/core/test/teamSync.test.ts`). **Not done:** signing items (anyone who can write to the folder can change them), chats and memories, agent presets and routing tables, project skills (they travel with the project folder), the embeddings, a folder picker dialog, file-system watching instead of the timer, a real test over SMB and OneDrive on Windows, and clock skew between PCs (last writer wins trusts each PC's clock) |
| External Revit and AutoCAD add-ins (2026-11-30) | The add-ins moved to their own repositories (thanhtranarch/t3lab_mcp-revit, t3lab_mcp-cad); `apps/revit-addin`, `apps/autocad-addin`, `apps/core/src/addin`, the named-pipe bridge, the NSIS hooks and the add-in parts of packaging, release and the offline pack are removed, and CI builds no add-in (Windows build only on main and non-draft PRs, docs-only PRs skipped). `addins.lock.json` pins each release (tag, asset, SHA-256, supported versions); one-click Install / Check / Update / Remove in Connections (`hostAddins.*`, user only) downloads the pinned zip, checks hash and contents and runs its installer; the Core talks to the running add-ins over their TCP wire (port scan, health, tools/list, tools/call, auth token) and offers their tools through the Permission Engine with risk from MCP annotations; contract test against the pinned snapshots; `addins-bump.yml` keeps the lock in step. Degraded: Revit / AutoCAD change set Apply, project checks after Apply, batch runs (see 6.7). Not tested on Windows with the real zips yet. |
| Revit change sets with the external add-in (2026-11-30) | With T3Lab Revit MCP ≥ 1.2.0 and its `dry_run` capability (5.8, 6.7): Revit write tools that list `preview_token` are previewed with `dry_run` and staged as one change set per call (rows from the add-in's `changes`, created / deleted elements kept, warnings and errors, `can_apply`); Apply sends the same arguments with `preview_token` (one Undo step); `stale_preview` → Preview again (`changeset.repreview`); `can_apply: false` → Apply off with the reasons; project checks after Apply through `get_warnings` and `query_elements`. Without `dry_run` (older add-in, AutoCAD) or on `dry_run_unsupported`: direct write after asking, as before. Tests against a fake add-in that follows the contract, and the contract test against the 1.2.0 snapshot. **Not verified:** the roll-back and apply inside a real Revit; 1.2.0 is not released or pinned yet. |
| v2: Auto model (the owner's request of 2026-11-30, after the agent wizard) | See 5.2 "Auto model". `packages/protocol/src/autoModel.ts` (pool, settings and savers schemas, price order, `profileTask`, `fitsWindow`, `chooseAutoModel`, `nextStronger`, `blendScore` and decay, `narrowTools`, `trimToolResults`, `compactMessages`, escalation checks, `model.switched` payload); `AgentPresetSchema` gains `modelMode` (`auto` / `fixed`; none = Fixed) and `pool`; events `model.switched` and `run.started.autoModel`; run summary `switches`. Core: `AutoModelService` (`auto-model.json`, `auto-learning.json`), `AutoRun`, the cascade in `NativeAgent.turn`, `Runner` (`autoModel` option, `SendInput.autoModel`, `AgentRuntime.autoPool`), the router keeps its last scores (`routing-scores.json`), Anthropic top-level prompt caching. RPCs `autoModel.get` / `set` / `stats` / `feedback` (UI token only, on `DEVICE_NEVER_METHODS`); `chat.send` takes `autoModel`. UI: the chat's provider list starts with Auto (the default once the Assistant has a pool), each answer keeps its model line, switch chips, thumbs up / down on answers of our own models; the agent wizard's model step has Auto (default) / Fixed with the pool picker (`AutoPool.tsx`, filtered by tools, images and window); Improve → Agent router edits the Assistant's pool and shows "Learned from N real runs", per-tag rows and savings; English and Vietnamese (`auto.*`). Tests: `packages/protocol/src/autoModel.test.ts`; `apps/core/test/autoModel.test.ts` with fake providers and model lists (pick by scores and by heuristic, capability and window filters, every trigger, the cap, the cost budget stop, the IT policy, the summary on a switch to a smaller window, tool narrowing and escape, result trimming and read-on, compaction with a stable prefix, measured savings on the built-in tools, learning, votes and decay, Auto and Fixed presets, RPCs, the Anthropic cache flag); `apps/desktop/src/views/AutoPool.test.tsx`. **Decisions:** the Assistant's pool starts empty, so the chat keeps the picked model until a pool is set (then Auto is the default); a pool that includes cloud models is the user's consent where the Core cannot ask, otherwise the fallback consent card is used; savers apply to Auto runs only, so Fixed runs send exactly what they sent before. **Not done:** escalation inside an external agent's run (Auto is for native agents); a model the provider does not list is assumed to call tools; prompt caching for Bedrock (`cachePoint`) and Gemini explicit caches; token counts are estimates (4 characters per token); no eval run is started by itself (learning uses real runs only); tool narrowing uses fixed server lists per tag, MCP extension tools need the escape |
| Learning from use (2026-12-02) | Skill proposals (`skills.propose`, Hub `skill_propose`, `skill_proposal` table, migration; cards with a diff in the chat and Skills; Apply through `skills.save` + `proposalId`); "Save this run as a skill" (`skillDraftFromRun`); post-run learning review (7.6, `apps/core/src/improve/learning.ts`); `history_search` (5.4); pinned + top-k memory retrieval with a budget and Consolidate (7.3, 7.5; `memory.pinned` column); safety scanner (9.5). Tests: protocol (scanner cases, triggers, answer parsing, patch, run draft, selection), Core (`learning.test.ts`: proposals over the Hub and native, one per run, never `.claude/skills`, flagged Apply; review off by default, correction, thumbs-down, never for ACP; history scope; top-k and pinned in the Context Inspector; Consolidate; project instructions), team sync hold, desktop reducer and cards. Not done: a model picker in Memory → Consolidate (it uses the learning review's model or folds duplicates), editing a proposal before Apply (Apply, then edit the saved skill), embeddings from cloud models |
| v2: CLI mode and Code Mode (the owner's request of 2026-12-01) | See 5.2 "CLI mode and Code Mode". `packages/protocol/src/lean.ts` and `codeMode.ts` (specs, instructions, limits, `schemaType`, `toolSignature`, `searchTools`, `toolIndex`, `formatScriptResult`); `chat.send.lean`, `MessageCreatedPayload.lean`, `parentCallId` on tool and permission payloads, `ToolResultPayload.script`; `AutoModelSettings.codeMode`; IT policy `codeMode`. Core: `apps/core/src/code/sandbox.ts` and `worker.ts` (QuickJS 0.32, MIT, a worker per script), `TurnContext.runTool(…, { parent })` and `toolRisk`, the Code Mode branch of `NativeAgent.turn`, `AutoRun.afterScript`. UI: the Visual / CLI control, script rows with nested calls, the switch in Improve → Agent router. Tests: `packages/protocol/src/codeMode.test.ts`, `apps/core/test/codeSandbox.test.ts` (no ambient authority, limits, watchdog, stop), `codeMode.test.ts` (nesting, approvals, refusals, read-only, fallback, loop guard, cancel, measured), `leanMode.test.ts`, the thread reducer. **Not done:** Code Mode for external agents through the Hub; limits as user settings; a check on a real Windows PC with Revit tools. |

### A.2 Next steps, in order (each one is one small PR)

| # | Step | Contents | Why here |
|---|---|---|---|
| 1 | **Installer packaging** (DONE, see above) | Bundle Node and the Core, per-user installer + portable zip, test on a standard (non-admin) Windows account. CI test "no outbound connection without a user action" and the Settings page "Network calls" (9.6) | First, because no BIM engineer can try anything next to Revit without an installable build |
| 2 | **Revit bridge, read** (DONE, see above) | Add-in + named pipe + built-in Revit tool server with read tools on two Revit versions: levels and grids, categories, families and types, element parameters, sheets and views with title block data, schedules, current selection; "select / isolate in Revit" | The reason to install the app. Read tools first because they are safe |
| 3 | **Drawing / PDF sheet viewer** (DONE, see above) | Open a PDF drawing set from the project folder: sheet list from page labels and title block text, zoom and pan, jump from a citation or a tool row to the page and region, send a marked region to the chat as an image (DESIGN.md "Viewer") | Drawings are the daily material of AEC work; answers must point to a sheet, not only to text |
| 4 | **Agent runtime seam** (DONE, see above) | Put the native loop behind the `AgentRuntime` interface (5.2). `chat.send` can name an agent. `agents.list` API. No change for users | Needed by every later agent step |
| 5 | **Generic ACP client** (DONE, see above) | Strict ACP over stdio (5.5). "Local ACP command" agents from a config file. Session updates → events; the agent's permission requests → our Permission Engine. A fake ACP agent and replay fixtures in CI | Small, and it opens all ACP agents at once |
| 6 | **External agents in the UI** (DONE, see above) | Agents list in Connections: detect Codex and Claude Code, passive health, "uses your own plan" notice, off by default, kill switch per agent, Google warning for user-added Gemini CLI / Antigravity. Start agents with `T3_CORE_PORT` / `T3_CORE_TOKEN` so they can use the CLI. Pass our MCP tool servers in the ACP session | **Moved up from v1**: it is the owner's first request (use existing subscriptions). The agents are only **engines**; they come after the first BIM tools so that they have Revit and drawing tools to use from day one |
| 7 | **Run guards (watchdog)** (DONE, see above) | Tool-loop detection, repeating-output and no-answer detection, idle-stream and tool timeouts, optional token / cost budget per run, clear stop messages with Continue / Choose another model (5.6) | Small, and it protects money and the GPU before agents get more tools. External agents get the idle and wall-clock guards |
| 8 | **File change sets** (DONE, see above) | Staging overlay for the Files write tools, change bar, review panel with text diff, apply / discard. Snapshot + undo for external agents (5.8) | The review pattern must exist **before** the first Revit write tool (risk R6). Also used for schedules, reports and naming lists written to the project folder |
| 9 | **Revit change sets** (DONE, see above) | A few safe write tools as operations (set parameters, rename sheets and views), dry run with roll-back, review table (element id, category, parameter, before → after), highlight changed elements in Revit, apply as one undo item | The BIM review flow that makes model writes safe. Depends on steps 2 and 8 |
| 10 | **Knowledge 1** (DONE, see above) | PDF with text layer + text files: ingest, chunk, keyword search (SQLite FTS), `knowledge_search` tool, citations | Daily value: ask the spec, the code, the BIM execution plan. Keyword search first keeps the PR small; hits open in the sheet viewer |
| 11 | **Knowledge 2** (DONE, see above) | Embeddings (local or API), LanceDB, hybrid search, chunk table | Completes section 8 for the MVP |
| 12 | **Custom model servers** (DONE, see above) | Add an OpenAI-compatible account by base URL (+ optional key): llama.cpp, vLLM, LM Studio on another port, an office GPU server on the LAN. Label where it runs; flag local / cloud (4.5) | Local-first users need more than the two fixed local servers; needed before the queue |
| 13 | **Inference queue** (DONE, see above) | Queue per local server with max concurrent requests, priority chat > agents > background jobs, "waiting, N ahead" state, cancel on stop, per-request timing in events (4.5) | After Knowledge 2, because from then on embeddings and chat compete for one GPU |
| 14 | **Run summary and timeline** (DONE, see above) | Summary card per run (duration, tokens, tools, change set, checks such as Revit warnings before / after and naming-rule results, sources) and a simple run timeline | Pure function of events; makes agent work easy to trust |
| 15 | **Gemini API adapter** (DONE, see above) | Gemini API key, streaming, tools, images | After knowledge: three providers and local models already cover chat |
| 16 | **Memory and context** (DONE, see above) | Manual memories, basic context meter, simple compaction | After knowledge, because both feed the same context assembly (7.3) |
| 17 | **Composer** (DONE, see above) | `/` commands, `@` project files and knowledge documents, attachments (image, PDF text) | Needs commands, knowledge and memory to point at |
| 18 | **Hub MCP server** (DONE, see above) | `agents_list`, `agent_delegate`, `knowledge_search`, `ask_user` for external agents | First v1 step: agents can now call each other |
**Focus: AEC and BIM.** The product value is BIM tools, BIM context and BIM review flows. The
order follows that, with one line of reason per block:

| Block | Steps | Reason for its place |
|---|---|---|
| Install + Revit read + sheet viewer | 1–3 | The model and the drawings are the work. Nothing else matters until an engineer can ask about the open model and see the sheet. |
| External agents as engines | 4–6 | They let users with a Claude or ChatGPT plan drive the BIM tools without an API key. They are engines, not the product, so they come after the first BIM tools. |
| Run guards | 7 | Cheap protection before agents can write. |
| Change sets (files, then Revit) | 8–9 | The BIM review flow: see element, parameter, before → after, then apply as one undo item. |
| Knowledge | 10–11 | Specs, codes and BIM execution plans, with answers that open the right page. |
| Local servers and queue | 12–13 | From here embeddings and chat share one GPU with Revit. |
| Run summary, Gemini adapter, memory, composer | 14–17 | They improve a chat that already does BIM work. |

Order of the four named blocks: **Revit bridge → knowledge → Gemini adapter → memory**.
Steps 7, 12 and 13 come from the M3 Code review (run guards, custom servers, queue).

**Model viewer:** in the MVP, Revit itself is the model viewer: the bridge selects, isolates
and highlights elements (steps 2 and 9). An in-app 3D view (IFC or APS Viewer) is v1, together
with APS, and is not needed for the review flow.

### A.3 MVP — "one useful chat with Revit" (target: smallest thing a BIM engineer would keep open)

The MVP is complete after step 17. Scope:

| Area | In MVP |
|---|---|
| Install | Per-user installer + portable zip, signed if possible, manual update check |
| Providers | Anthropic key, OpenAI key, Gemini key, Ollama, LM Studio / any OpenAI-compatible server by URL (also an office GPU server). Queue per local server. Streaming, tools, images |
| Chat | Projects, project instructions, conversations, attachments (image, PDF text), manual memories, basic context meter, simple compaction, run summary card, run guards |
| Agents | Native agents (model + prompt + tools) **and external agents through the generic ACP client** (Codex and Claude Code tested; off by default; see 4.3) |
| Events | Event store from day one + simple run timeline |
| MCP | Manager with built-in servers only: **Revit (read tools + a few safe write tools)**, PDF, Files. Health check. Permission prompts |
| Change sets | Review before apply for project files and for Revit (5.8) |
| Knowledge | One knowledge base type: PDF with text layer + text files, local or API embeddings, hybrid search, citations, chunk browser (table) |
| Security | Credential Manager, localhost + token, permission rules, no telemetry (9.6) |
| UI | Onboarding, Chat, Projects, Providers, Connections (with Agents), Drawing / PDF sheet viewer, Change set review, Knowledge sources, Settings |

Not in MVP: agent-to-agent delegation (Hub), remote clients, sequence diagrams, vision-model OCR, vector
map, builder, AutoCAD, APS, auto-update.

Why this cut: it proves the hard and special parts early (no-admin install, Revit bridge,
provider layer, event store) and gives daily value ("ask about my model and my spec PDF"). The
one change from draft v0.1 is that external agents are inside the MVP, in a narrow form: one
generic ACP client, no vendor-specific code, off by default. They serve as engines for the BIM
tools; they are not a goal of their own.

### A.4 v1 — "many agents, visible"

- Hub MCP server, delegate / pipeline / parallel patterns (not for Google-login agents).
- Handoff across runtimes inside a thread (budgeted summary, 5.6).
- **Remote clients**: phone web UI over a private tunnel, pairing, scopes, device list (9.7).
- **Fallback server** for model accounts, with the consent rule for local → cloud (4.5). One PR.
- **Offline BIM eval set** (`evals/bim/`, runner command, results table) — one PR (DONE, see 4.6); then eval
  badges in Providers and the measured CPU-only / GPU hardware guide (4.6) — one PR.
- More ACP agents as pre-filled entries; the limited "non-interactive JSON" fallback (5.5).
- Live agent graph and sequence diagram with Mermaid export, replay.
- Python worker on demand: OCR, DXF, IFC, table extraction (DONE, see above).
- Vector map (PCA + UMAP), query probe (DONE, see above).
- MCP catalogue with `uvx` / `npx` servers, AutoCAD plug-in, APS / ACC with OAuth PKCE, in-app
  model view (IFC or APS Viewer), clash result import (for example from a Navisworks report).
- Commands and skills in the composer (`/`, `$`), Context Inspector, proposed memories.
- Full risk classes and stored permission rules (9.3); checks that run after each change set (DONE, see above).
- Change sets: "apply to a copy", issue report export (CSV / PDF, then BCF) (DONE, see above).
- Auto-update, beta channel, offline pack.
- Vietnamese UI (DONE, see above).

v1 is complete except for the second half of one bullet: the **offline BIM eval set** is in the repo
(`evals/bim/`: 78 items in the 8 task groups of 4.6, rule-checked, every item with a reference reply that the
tests run through the scorer; `pnpm eval:bim` runs it against any account or a server URL and writes
`evals/bim/results/*.json` and the table in `evals/bim/RESULTS.md`). Connections → Providers displays
task score badges from complete, error-free runs bundled with the build for the current set version.
The **measured hardware guide** still needs measured CPU-only and GPU runs.

### A.5 v2 — "builder and beyond one machine"

- Builder: pipeline editor and workflow duplication (built), HTTP and script tools (built, see the status table), agent wizard (built: named native agent presets with their own model, instructions, tool list and knowledge bases, see the status table row "v2: agent wizard").
- Group chat orchestration (DONE: `group.run`, `group_chat` and `/group`, see the status table), router agent (DONE as the agent router, see the status table), cost budgets (DONE: model prices and `budgetCost`).
- A2A for remote agents (DONE as a client for A2A 1.0 over JSON-RPC, see "v2: remote agents over A2A" in the status table and 5.5); share an agent on the LAN (DONE as the A2A server, off by default, with caller keys: "v2: publishing agents over A2A (server)" in the status table and 9.8).
- Reranker (DONE in Knowledge 3: a server's `/rerank` model or the helper chat model, see the status row "Knowledge 3: rerank, ..."; a local cross-encoder reranker and the reranker through the inference queue are still open), vision OCR (DONE for tables: "Scanned tables: OCR grid + AI vision verification", and for whole pages, handwriting and title blocks: "Vision OCR: whole pages, handwriting and title blocks" in the status table and 8.1; tiling of large sheets is still open), title-block extractor (DONE for text and OCR'd sheets: `readTitleBlockFields` reads project, project no, client, scale, date, drawn / checked / approved by, status and paper size with English and Vietnamese labels; the read tool `drawings.register` gives the drawing register of one or every set as a table or CSV; DONE with a vision model too: Drawings → Read title block with AI / `drawings.read_page` mode `title-block` fills what the text did not give), Revit model export to knowledge (DONE: Knowledge → "Add the open Revit model" / `knowledge.importRevit`, UI token only, reads the open model through the add-in's read methods and writes `T3Lab/Revit export/<model>.md` with document facts, levels, grids, counts per category, the main categories with Mark / Name / Number / Area / Fire Rating / Comments (first 1000 per category), sheets and views; the base indexes it like any file; press again to refresh; not tested in a real Revit yet).
- Bedrock / Vertex / Azure adapters (implemented, see 4.3 and the status table).
  Live Windows validation remains: save each connection, restart the Core, use **Check connection**
  to load the catalog, then send a chat with a model or deployment from that list.
- Stronger sandbox for script tools: built (9.4: Job Object on Windows, rlimits and bubblewrap on
  Linux, per-tool memory, CPU and network settings); still open: AppContainer or low-integrity on
  Windows for network and files, and a run on a Windows PC. Optional team sync: first version DONE (12.3, status row "v2: Team sync"). IT deployment (MSI, policy file that can
  cap permission modes, turn off remote clients, external agents and CLI access, set the proxy, and
  is applied live when it changes) and proxy / TLS-inspection settings are DONE, see
  the status table row "v2: IT deployment" (a real MSI install on a company PC is still open).
- macOS/Linux builds (without Autodesk desktop bridges) (DONE for Linux x86_64 and macOS on Apple
  silicon, see the status table row "v2: macOS and Linux builds"; macOS not run yet).

### A.6 Later — agent teams (from the OpenMausBot review, 2026-12-02)

Not started. Details, sources and what not to copy: [review-openmausbot.md](docs/review-openmausbot.md).
One small PR each, in this order; P3 and P5 need P2.

| # | Step | Contents |
|---|---|---|
| P1 | **Import Claude Code subagents** | `.claude/agents/*.md` (project and home) → agent presets: name, description, instructions, read-only or all tools; the model is picked from the live list in the wizard. `agentPresets.importScan` / `agentPresets.import`, Builder → Agents → "Import from Claude Code" |
| P2 | **Team map** | `teams.json` (`teams.list` / `save` / `remove`): teams of any `agents.list` agents with a lead. Builder tab "Team": cards with role, model, tool scope and knowledge bases, drag and keyboard moves, "+ Add" through the wizard. Template "BIM coordination" (Coordinator, Clash, Naming and standards, Schedule QA, Spec reader) |
| P3 | **Live status on the map** | From `runs.active` plus waiting-for-approval and the last tool or Revit document: Idle / Running / Waiting for approval; a click opens the chat |
| P4 | **Inbox** | `inbox.list` and `inbox.changed` over approvals, `ask_user` questions, proposed memories, finished batch runs and `agents.ask` requests; "Inbox (n)" at the top of the chat list |
| P5 | **@agent and Auto inside a team** | `@` lists agents and teams; a chat can belong to a team; Auto uses the routing table, then an optional fast decision model (off by default, cloud asks first), then the lead. The lead delegates only to members and moderates the team's group chat |
| P6 | **Settings in groups, with search** | `group` on settings sections and a search box; waits until Settings has more sections |

## Appendix B — BIM focus plan: one gateway for all disciplines

Moved here from `docs/plan-bim-focus.md` on 2026-12-07. Inside this appendix, "section 7.3"
means B.7.3. The status of each task is in section 7 of Part 1, not here.

| | |
|---|---|
| Date | 2026-12-07 |
| Written from | This repo on branch `claude/admiring-euler-cc4xux` (the `subagents_run` work is in draft PR #45), and the T3 Code fork at commit `0df5a442` (2026-12-07) |
| Method | I read the docs named in section 5.3 and checked the code where the docs could be old. I did **not** run the app, the tests or T3 Code. |
| Builds on | [docs/review-t3code.md](docs/review-t3code.md) (2026-11-26). Nothing from it is repeated here. |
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

Places where the docs are behind the code (fix in T06):

- The status table date is 2026-11-30; the run scheduler, chat queue, MCP health and agent
  install are missing from it.
- Row "Memory and context" lists the "Compact" button as not done; CHANGELOG 0.2.0 has "Compact now".
- Row "v1: risk classes…" lists the per-chat mode switch as not done; `PermissionModeChip` is in `ChatView.tsx`.
- CHANGELOG 0.2.0 says "Revit change sets are back with T3Lab Revit MCP 1.2.0"; the lock file still pins 1.1.1.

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
  `ROADMAP.md` + `CHANGELOG.md` (**DOCS**). The "files shared with" line names them.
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
- DOCS: when the feature is done, set the task's status in section 7 of `ROADMAP.md` (and
  section 2 if the area changes) and add a line under `[Unreleased]` in `CHANGELOG.md`.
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

##### T01 — Audit log model (pure)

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

##### T02 — Excel read tool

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

##### T03 — Built-in skills per discipline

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

##### T04 — Eval group "disciplines"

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

##### T05 — XLSX writer (pure)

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

##### T06 — Docs sync after wave 1

- **Goal.** Bring `ROADMAP.md` and `CHANGELOG.md` in line with the code and with the
  wave 1 PRs, in one place, so wave 1 has no docs conflicts.
- **Files.** `ROADMAP.md` (sections 2, 3 and 7; Appendix A.1 for the stale points), `CHANGELOG.md` (`[Unreleased]`).
- **What to do.** (1) Add the status rows and changelog lines that the PR texts of T01–T05
  give. (2) Fix the four stale points listed at the end of section 3 of this plan; check each one
  in the code first and write only what you can see there. (3) Set T01–T05 to ✅ in section 7.
  Change no other text.
- **Checks.** `git diff --stat` shows only the two files. Every new table row names a file that
  exists (`ls` each path). Then STD.
- **Size / tier.** S / haiku. **Depends on.** T01–T05 merged; best also after SUB.
- **Files shared with.** DOCS: every later task.

##### T07 — Discipline profile schema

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

##### T08 — Discipline store, RPC and "make agents"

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

##### T09 — Disciplines tab in Builder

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

##### T10 — Audit RPC in the Core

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

##### T11 — Audit log view and CSV export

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

##### T12 — Pin Revit add-in 1.2.0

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

##### T13 — Rule tests for `subagents_run`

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

##### T14 — `/discipline-review` skill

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

##### T15 — Discipline badge and group in the agent lists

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

##### T16 — Issues as tasks: fields and `issues.update`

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

##### T17 — `issues.add` tool for agents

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

##### T18 — Issues board view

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

##### T19 — Excel export tool and report format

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

##### T20 — Skill "Excel → Revit parameters"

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

##### T21 — XLSX and DOCX as chat attachments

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

##### T22 — Teams card builder (pure)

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

##### T23 — Teams webhook sender and settings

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

##### T24 — Teams in the UI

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

##### T25 — Who on events: device and Windows user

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

##### T26 — Overlap of open change sets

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

##### T27 — Review guide for change sets (pure)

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

##### T28 — Review guide in the Revit change set panel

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

##### T29 — Discipline check packs in project checks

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

##### T30 — Eval baseline compare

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

##### T31 — Labs switch for non-BIM screens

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

##### T32 — Tool rows in chat: all / failed / none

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

##### T33 — Run summary: naming checks and discipline

- **Goal.** The run summary card shows the naming-rule result (status row "Run summary", Not
  done) and the discipline of the agent that ran.
- **Files.** `packages/protocol/src/runSummary.ts` and test, `RunSummaryCard.tsx`, I18N.
- **What to build.** Read the check results stored on the applied change set (kind
  `revit_naming`) into a row "Naming: n pass / m fail"; add `discipline?` from the agent preset.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run runSummary` and
  `pnpm --filter @t3lab/desktop exec vitest run RunSummaryLine` pass. Then STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** SUB (it edits `runSummary.ts`), T08.
- **Files shared with.** `runSummary.ts`: SUB. I18N, DOCS.

##### T34 — Design: scheduled model checks with questions

- **Goal.** Write the design (no code) for runs that start on a timer, run a discipline's checks
  on a project folder or an open model, and **stop at a question** that waits in one list
  (ideas I2 and the planned Inbox). It must keep rule 9 (no Google-login agents in schedules) and
  "ask before any write".
- **Files.** A new appendix in `ROADMAP.md` only (no new file under `docs/`).
- **What to write.** Data model (schedule, run, question with fixed choices, answer with who and
  when), how it reuses batch runs (`apps/core/src/batch/batch.ts`) and `ask_user`, what happens
  when the PC or Revit is off, limits, the audit rows it adds, and a task list of at most 8
  tasks in the format of this appendix.
- **Checks.** The appendix exists; it has the sections above; every code path it names exists
  (`ls`). No other file changes.
- **Size / tier.** M / opus or fable. **Depends on.** —
- **Files shared with.** None.

##### T35 — Scenario eval harness on the fake Revit add-in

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

##### T36 — Design: review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla

- **Goal.** Say what each program part (other repositories) must offer so its writes get the
  same approval and audit as Revit, and what changes here. One contract for all four, with a
  short section per program for what differs.
- **Files.** A new appendix in `ROADMAP.md` only (no new file under `docs/`).
- **What to write.** Read `apps/core/src/hosts/preview.ts`, `apps/core/src/hosts/client.ts`, the
  Revit protocol notes they name, `ChangeSetTarget` in `packages/protocol/src/changesets.ts`
  (today `"files" | "revit" | "autocad"`), Appendix C.1 and the Tekla research (Appendix C.2). For each program: what a dry run returns, what one apply is (SketchUp:
  `start_operation` / `commit_operation`, one undo step; Archicad: Tapir commands; Tekla: what
  T38 found about commits and undo), how a write is checked after apply, and what the audit row
  (T01) records. Then the Harness tasks (at most 6) in the format of this plan.
- **Checks.** The appendix exists; names only code that exists. No other file changes.
- **Size / tier.** M / opus or fable. **Depends on.** — (better after T38).
- **Files shared with.** None.

##### T37 — Tekla in the host lists (planned entry, drawing rule)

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

##### T38 — Research note: Tekla Open API for `t3lab_mcp-tekla`

- **Goal.** Do for Tekla what Appendix C.1 did for SketchUp and Archicad: prior
  art, the API's limits, and a recommended shape for the T3Lab program part.
- **Files.** Done 2026-12-07: the note is Appendix C.2 of `ROADMAP.md`.
- **What to write.** Web research only; install and run nothing. Follow the form and the rules
  of Appendix C.1 (a date, the source of every point, "not verified" where you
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
- **Checks.** The appendix exists; every point has a source link or says "not verified"; no other
  file changes.
- **Size / tier.** M / sonnet (needs web access). The owner reviews the recommendation.
  **Depends on.** —
- **Files shared with.** None.

##### T39 — Pin the first SketchUp and Archicad releases

- **Goal.** When `t3lab_mcp-sketchup` or `t3lab_mcp-archicad` publishes its first release, make it
  a real, one-click install like Revit and AutoCAD.
- **Files.** `packages/protocol/src/addins.lock.json`, `apps/core/test/hostContract.test.ts`,
  fixtures under `apps/core/test/fixtures/addins/`, `apps/core/src/tools/catalogEntries.ts`,
  `README.md` table.
- **What to do.** Only for a repository that has a release tag (if none, stop and report). Follow
  the lock file's `_comment` and T12's steps: add the host with tag, SHA-256, size, versions and
  snapshot fixture; remove `planned` from its catalogue entry and put the install command from
  its README. For Archicad, also pin the Tapir release per Archicad version as
  Appendix C.1, part C2 asks; if the lock file has no place for it, add one optional
  field and test it. Do not loosen any assertion.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run hostContract hostInstall hostCatalogEntries`
  passes. Then STD and DOCS.
- **Size / tier.** M / sonnet. **Depends on.** The owner publishes a release (Q3).
- **Files shared with.** HOSTS (T12, T37), `README.md`.

##### T40 — Built-in Tekla skills for CnS and Prefab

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

## Appendix C — Research for host programs

C.1 moved here from `docs/sketchup-archicad.md` (2026-12-02); C.2 is the T38 note (2026-12-07).
"Part A/B/C" and "C1", "C2" below are each note's own parts.

### C.1 SketchUp and Archicad: prior art for t3lab_mcp-sketchup and t3lab_mcp-archicad

Research date: 2026-12-02. All pages below were read on 2026-12-02 unless noted. The research was web only: nothing was installed, downloaded or run.
"Not verified" means I could not confirm the point from a primary page. GitHub star counts are as shown on 2026-12-02.

---

#### Part A: SketchUp

##### A1. mhyrr/sketchup-mcp (the original)

| Item | Finding |
|---|---|
| Repo | https://github.com/mhyrr/sketchup-mcp |
| Licence | MIT |
| Stars / forks | about 585 / 101 |
| Activity | 8 commits in total. Most of the work was on 13-14 Mar 2025. One later fix landed on 25 Apr 2026 ("fix FastMCP kwarg and harden response parsing"). There are no GitHub Releases. In practice it is **dormant** (https://github.com/mhyrr/sketchup-mcp/commits/main). |
| PyPI | `sketchup-mcp`. The latest listed version is **0.1.17**, and every version from 0.1.0 to 0.1.17 was published on 13 Mar 2025. The metadata still has placeholders ("Your Name", `github.com/yourusername/...`) (https://pypi.org/project/sketchup-mcp/). Re-uploads such as `mseep-sketchup-mcp` and `iflow-mcp_sketchup-mcp` are mirrors, not separate projects. |
| Host link | The Ruby extension calls `TCPServer.new('127.0.0.1', 9876)` and polls it with `UI.start_timer(0.1, true)`, using `IO.select` with a 0 timeout and `accept_nonblock`. It then calls a **blocking `client.gets`**, so a client that never sends a newline stalls SketchUp's UI. The message format is JSON-RPC-like (`tools/call`), with a legacy `command` field also accepted. (https://raw.githubusercontent.com/mhyrr/sketchup-mcp/main/su_mcp/su_mcp/main.rb) |
| Auth | **None.** The only protection is the loopback bind. |
| Tools (README) | Read: `get_scene_info`, `get_selected_components`. Write: `create_component`, `delete_component`, `transform_component`, `set_material`, `export_scene` (writes a file). **Eval: `eval_ruby`** runs `eval(params["code"], binding)` with no gate. The Ruby side has more handlers than the README lists: `boolean_operation`, `chamfer_edges`, `fillet_edges`, `create_mortise_tenon`, `create_dovetail`, `create_finger_joint`. |
| Install | Build or download a `.rbz`, then Window > Extension Manager > Install Extension, restart, and choose Extensions > SketchupMCP > Start Server. The client config runs `uvx sketchup-mcp`. The README covers macOS only (`brew install uv`). |
| Windows | Not documented. It should work, since it uses plain Ruby sockets, but this is not verified. |
| SketchUp versions | Not stated. |
| Forks | About 101 forks. Names that suggest real changes are AcrossWorksAPI/aw-sketchup-mcp, Serguei75/sketchup-mcp-max and awojtas/sketchup-mcp-2017. I could not see activity data for any of them (https://github.com/mhyrr/sketchup-mcp/network/members). The only fork with real, visible maintenance is zinin/sketchup-mcp2 (A2). |

##### A2. zinin/sketchup-mcp2 (the active, hardened fork)

| Item | Finding |
|---|---|
| Repo | https://github.com/zinin/sketchup-mcp2. The default branch is `master`. |
| Licence | MIT. There is also a NOTICE file. |
| Stars / forks | about 83 / 14. It has 416 commits. |
| Origin | Forked from mhyrr at v0.0.1 and "substantially rewritten". |
| Releases | v0.0.1 (7 May 2026), v0.1.0 (17 May), v0.2.0 (30 May), v0.3.0 (4 Jul), v0.3.1 (29 Aug), v0.4.0 (20 Oct) and **v0.5.0 (20 Nov 2026)**. **Actively maintained.** The release assets are `mcp_for_sketchup_vX-signed.rbz`. v0.2 and v0.3 also shipped a `-warehouse.rbz` (https://github.com/zinin/sketchup-mcp2/releases). |
| PyPI | `sketchup-mcp2`, latest **0.5.0** (20 Nov 2026). It needs Python 3.10 or later (https://pypi.org/project/sketchup-mcp2/). Version 0.5.0 on each side rejects 0.4.x on the other, so the plugin and the server must be upgraded together. |
| Host link | A Ruby extension listens on TCP, by default **127.0.0.1:9876**, with the host and port settable in the extension's Settings. Calls from several clients are serialized onto SketchUp's UI thread. Each mutating tool is **one undo step**. The default timeout is 60 s. Flood, malformed-peer and write-deadline protections were added in 0.5.0. The exact framing (newline JSON or length-prefixed) is **not verified**; the changelog mentions "small frames only before the handshake" (https://github.com/zinin/sketchup-mcp2/blob/master/CHANGELOG.md). |
| Auth | **Yes, a token.** A 32-byte token is created on first start and stored at `%APPDATA%\MCPforSketchUp\auth_token`. There is a **mutual HMAC challenge over fresh nonces**, so the token never travels on the wire. Auth applies on loopback too. The client reads `SKETCHUP_MCP_TOKEN`. Traffic is not encrypted, and an SSH tunnel is advised for remote use. |
| Tools | Read: `get_model_info`, `list_components`, `get_component_info`, `find_components`, `list_layers`, `get_selection`, `get_version`, `get_viewport_screenshot` (needs SketchUp 2026 or later). Write: `create_component` (cube, cylinder, cone, sphere, in mm), `delete_component`, `transform_component`, `set_material`, `boolean_operation`, `chamfer_edge`, `fillet_edge`, `create_mortise_tenon`, `create_layer`, `undo`, and `export_scene` (SKP, OBJ, DAE, STL, PNG, JPG to disk). **Eval: `eval_ruby` is ON by default.** It can be turned off in Settings, and turning it back on asks for confirmation. The README warns that it gives full filesystem, network and shell access. |
| Install | Install the `.rbz` from Releases with Extension Manager, restart, choose Extensions > MCP Server > Start Server, copy the token from Settings, then add a `uvx sketchup-mcp2` entry with `SKETCHUP_MCP_TOKEN` to the MCP config. |
| Windows | Yes. The README gives Windows paths and mentions Windows 10/11 OpenSSH. |
| SketchUp versions | Release notes say most tools work on 2017 and later, and the screenshot tool needs 2026 or later. Live testing is reported on 2026 and 2026.1. |

##### A3. Other SketchUp items

- **darwin/supex** (https://github.com/darwin/supex): MIT, about 60 stars. It uses JSON-RPC 2.0 over TCP between a Python driver and a Ruby bridge, offers `eval_ruby` and `eval_ruby_file`, and has a "VCAD" parametric layer. It is **tested on macOS only** and **SketchUp 2026 only**, with a Ruby 3.2.2 pin. It is good reading but a poor base for a Windows product.
- **Official Trimble "SketchUp Connector for Claude"**: announced 28 Apr 2026 (https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling), with a Trimble blog post on 8 May 2026 (https://sketchup.trimble.com/en/blog/article/sketchup-claude-connector) and Architosh coverage on 11 May 2026 (https://architosh.com/2026/05/sketchup-adds-anthropics-claude-ai-powered-3d-modeling/). It is an MCP connector enabled from Claude's connector directory and needs a **Trimble ID** and a SketchUp entitlement (the free entitlement covers 30 saved models). It builds geometry in a **cloud SketchUp session** and returns a downloadable .skp with a thumbnail. **It does not drive the user's open SketchUp desktop model**, and the pages describe no developer API or third-party access. Engineering.com reports Trimble calling Claude the only third-party AI assistant it officially supports; that article returned a 403, so I could not verify this. Conclusion: **there is no official live-desktop MCP and no official AI API for SketchUp desktop.**

##### A4. SketchUp Ruby API constraints (for the design)

- **Threads:** SketchUp's embedded Ruby has no usable background threads. A Ruby `Thread` blocks or starves without a UI tick. The standard pattern is a repeating `UI.start_timer` that polls a non-blocking socket with `accept_nonblock`/`read_nonblock` and rescues `IO::WaitReadable`, keeping each tick short (forum consensus: https://forums.sketchup.com/t/success-comunicating-with-external-app-using-tcpsocket/33552). All model access must stay on that UI thread. Both mhyrr and zinin follow this pattern.
- **`UI.start_timer(seconds, repeat=false) -> id` and `UI.stop_timer(id)`:** The docs give no minimum interval or precision. Before SketchUp 2023.1, opening a modal window from a non-repeating timer could make it fire repeatedly (https://ruby.sketchup.com/UI.html). Do not open modal dialogs inside the poll tick.
- **Undo and transactions:** Use `model.start_operation(name, disable_ui=true)` with `commit_operation`, and `abort_operation` in `rescue`. Operations cannot be nested: starting a new one implicitly closes the open one. `next_transparent` is deprecated. Never abort a transparent operation. It raises if called inside `Entities#build` (https://ruby.sketchup.com/Sketchup/Model.html). This maps directly onto T3Lab's rule of one Revit undo step per change.
- **Ruby version:** SketchUp 2024 and later bundle Ruby 3.2.x. supex pins 3.2.2 for SketchUp 2025 and 2026. The exact per-release versions are not verified here.

##### A5. Extension signing and loading policy

- Extension Manager > gear icon > **Loading Policy** has three modes: **Identified Extensions Only** (only extensions signed by a registered SketchUp developer load), **Approve Unidentified Extensions** (the user is asked at startup and the choice is remembered), and **Unrestricted** (everything loads; the least secure mode). Changing the mode needs a restart to unload extensions (https://help.sketchup.com/en/extensions-loading-policy). Search snippets say "Unrestricted" is the default, but the part of the help page I read does not state a default, so this is **not verified**.
- **Signing:** You upload the `.rbz` to SketchUp's signing portal or Extension Warehouse with a developer account (Trimble ID). The server adds a signature file and can optionally encrypt the `.rb` files to `.rbe`; the root `.rb` is never encrypted. Encrypted files must be loaded with `Sketchup.require` (https://help.sketchup.com/en/extension-warehouse/extension-encryption-and-signing). Signing does not require a Warehouse listing. A community forum thread describes scripting the signing call behind a Trimble ID login and reports problems with it (https://forums.sketchup.com/t/sign-a-rbz-requiring-trimble-id-log-in-from-a-script/82424). Any change to a signed file breaks the signature.

---

#### Part B: ArchiCAD

##### B1. Graphisoft's official JSON API and the `archicad` Python package

- **Transport:** HTTP POST of JSON to `http://127.0.0.1:19723`. Each further running Archicad instance takes the next port (19724, 19725, ...). Community tools scan **19723-19743 or 19723-19744**, and a Graphisoft forum post says the ports are assigned serially and can be taken by other applications. Sources: the Tapir repo README (https://github.com/ENZYME-APD/tapir-archicad-automation), the Boti-Ormandi/archicad-mcp README, and Graphisoft community posts, which returned 403 when fetched; I saw them only as search snippets.
- **Auth:** **None documented.** No source mentions a token or key; every source describes the API as localhost only. Any local process can drive it. Whether it binds only to 127.0.0.1 is **not verified**: Graphisoft points to a "Secure communication via Graphisoft products" article for port details, and it returned 403. Browser use hits CORS.
- **Request envelope:** `{"command": "API.<Name>", "parameters": {...}}`. Add-on commands go through `API.ExecuteAddOnCommand` with `addOnCommandId {commandNamespace, commandName}` and `addOnCommandParameters`.
- **What the built-in API can write** (https://archicadapi.graphisoft.com/archicadPythonPackage/archicad.html, partly read): `SetPropertyValuesOfElements`, `SetClassificationsOfElements`, navigator, layout and view-map edits (`CreateLayout`, `CreateLayoutSubset`, `CreateViewMapFolder`, `MoveNavigatorItem`, `RenameNavigatorItem`, `DeleteNavigatorItems`, `CloneProjectMapItemToViewMap`, `SetLayoutSettings`), and attribute folder commands. **It has no command that creates model elements such as walls or slabs.** Everything else is `Get*` reads such as elements by type or classification, property values, bounding boxes, attributes and the navigator tree.
- **PyPI `archicad`:** official, Apache-2.0. The latest is **30.3000 (7 Oct 2026)**; earlier releases are 29.3000 (1 Oct 2025) and 28.3000 (3 Oct 2024). It needs Archicad 24 or later and Python 3.7 or later (https://pypi.org/project/archicad/).

##### B2. Tapir add-on (ENZYME-APD/tapir-archicad-automation)

| Item | Finding |
|---|---|
| Repo | https://github.com/ENZYME-APD/tapir-archicad-automation. Docs are at https://archicad-api.com/archicad-addon/ (the page renders with JavaScript, so I could only partly read it). |
| Licence | MIT. The project is independent of Graphisoft. |
| Stars / forks | about 259 / 100. It has about 6,580 commits. |
| Releases | **2.0.2 (30 Nov 2026)**, 2.0.1 (23 Nov), 2.0.0 (9 Nov), 1.8.0 (2 Nov), and 1.7.x through October. That is **roughly weekly releases, very active**. The release pages show no year; I infer 2026 because tapir-archicad-mcp 0.7.2, published 1 Dec 2026 on PyPI, pins Tapir 2.0.2 (https://github.com/ENZYME-APD/tapir-archicad-automation/releases). |
| Per-version builds | Yes, there is **one add-on binary per Archicad version and OS**. The 2.0.2 assets visible to me are AC25-AC29 for Windows (`.apx`, 12-17 MB) and macOS (`.zip`). The repo README and the 2.0.0 notes say the commands cover **AC25-30**, but I could not see an AC30 binary among the visible assets. Six assets were collapsed, so AC30 support is **not verified at the binary level**. The **Windows installer `TapirInstaller_Win.exe` is not code-signed**, as the release notes say. |
| Mechanism | It registers JSON commands in the `TapirCommand` namespace, called through `API.ExecuteAddOnCommand` on the same 19723+ port. It adds no new listener and no auth. Mutating commands accept `"dryRun": true`. |
| Command count | 641 to 789 in 2.0.0, then 831 and later about 836 in 2.0.2. multiconn_archicad wraps 848 commands, which includes the official ones. |
| Write and create commands (confirmed names) | `CreateWalls`, `CreateSlabs`, `CreateColumns`, `CreateObjects`, `CreatePolylines`, `CreateZones`, `CreateStairs`, `CreateWindows`, `CreateDoors`, `CreateOpenings`, `CreateRoofs`, `CreateSections`, `CreateInteriorElevations`, `CreateLayout`, `CreateKeynoteFolders`/`Items`, `DeleteElements`, `MirrorElements`, `SetPropertyValuesOfElements`, `ModifyRadialDimensions` (2.0.2), `DuplicateAttributes`, `SetStories`, `InsertStory`, `ModifyStory`, `DeleteStory` (dryRun, optional element deletion), project-info Create/Rename/Delete/Move, `DeleteGhostRecords` (not undoable), `QuitArchicad`, `SetArchicadVisibility`, `TeamworkSend`, and more. Sources: archicad-api.com, context7 mirror, Glama listing, and the first 100 KB of `docs/archicad-addon/command_definitions.js` (the file is about 2 MB). |
| Arbitrary code | I saw no command that runs arbitrary code in the part I read. All commands take inputs defined by a schema. Tapir also has a palette that runs Python scripts, and a marketplace of scripts. |
| Install | The Tapir Installer (Windows `.exe` or macOS `.zip`) detects the Archicad versions present and installs the matching add-on. The manual route is Options > Add-On Manager > Edit List of Available Add-Ons > Add. Windows and macOS are both supported. |

##### B3. MCP servers built on the JSON API and Tapir

| Project | Licence | State (2026-12-02) | How it works | Tools | Package |
|---|---|---|---|---|---|
| **SzamosiMate/tapir-archicad-MCP** https://github.com/SzamosiMate/tapir-archicad-MCP | MIT | about 144 stars, 149 commits. PyPI **0.7.2 (1 Dec 2026)**, 0.7.1 (1 Dec), 0.7.0 (19 Nov). **Very active.** | A stdio MCP server that uses **multiconn_archicad** for port discovery, multiple instances and typed wrappers around official and Tapir commands. Tapir is **required**. Windows and macOS. Python 3.12 to below 3.15. | **5 meta-tools**: find instances, search and browse commands, schema lookup, **execute command** (any of 848), and check long-running jobs. Through execute command it can create, modify and delete elements, export files and use Teamwork. It has **no read-only mode or confirmation** and advises working on a copy. It has no arbitrary-code tool, but it can run any command. | `tapir-archicad-mcp` 0.7.2. There is also a `tapir-archicad.mcpb` bundle. |
| **SzamosiMate/multiconn_archicad** https://github.com/SzamosiMate/multiconn_archicad | MIT | PyPI **0.10.2 (1 Dec 2026)** | A library, not an MCP server. It manages connections to several instances, has `unified` Pydantic-typed wrappers for official and Tapir commands plus a `core` raw JSON layer, can open and switch projects, and handles some dialogs on Windows. It needs Tapir for instance identification. | n/a | `multiconn-archicad` 0.10.2 |
| **Boti-Ormandi/archicad-mcp** https://github.com/Boti-Ormandi/archicad-mcp | MIT | 8 stars. PyPI **0.2.2 (31 Aug 2026)**. Small and quiet. | stdio. Uses the official JSON API with optional Tapir. Scans ports 19723-19743. | `list_instances` (read), `get_docs` (read), `get_properties` (read, needs Tapir), and **`execute_script`, which runs arbitrary Python against the instance without a sandbox**. | `archicad-mcp` 0.2.2. Also has `uvx archicad-mcp setup` and `doctor`. |
| **lgradisar/archicad-mcp** https://github.com/lgradisar/archicad-mcp | MIT | 41 stars, 8 commits, no releases. Ships Tapir **1.5.9** definitions, which are about 25 releases behind. **Stale.** | Generates one tool per Tapir command (250). The default search mode exposes only `TestConnection`, `search_tools` and `call_tool`. The port is auto-detected or set with `ARCHICAD_PORT`. Supports AC25-29. | Reads and writes through Tapir. | Not on PyPI; installed with `uvx` from git. |
| Others seen only in directories, not verified | tiagoengdigital/archicad-mcp-claude and 3d-mcp/archicad-mcp (both on LobeHub and Glama) | | | | |

##### B4. Graphisoft official MCP and AI Assistant

- **Archicad 30**, released in early October 2026 (https://community.graphisoft.com/t5/Graphisoft-Insights/Release-Timeline-for-2026/ba-p/691819), introduces the **AI Assistant (Beta)** and a **Public Archicad MCP (Beta) Server** for desktop AI clients such as Claude Desktop and Cursor (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/ManageElementsMCP.html).
- **Transport:** stdio. The config runs a **Node binary shipped inside the Archicad 30 install** with `MCPServer/mcp-node-app.js`. You get the values from Options > Desktop AI Tool Connection. It can list every running Archicad instance and its projects. The page mentions no token (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/public_mcp_connection.html).
- **Licence gate:** **Archicad Collaborate or Archicad Max subscriptions only.** Archicad Studio, perpetual licences and AC25-29 do not get it.
- **Tools** (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/SupportedMCPTools.html). The help page lists 10 groups, not tool names. Read groups: Model Query, Data Extraction & Analytics, Element Inspection, Model Health & QA. Write groups: Batch Edits & Parameter Operations, Teamwork reserve and release, Favorites and attribute application, Property and Classification management, Keynote management. Command Execution runs Archicad **menu commands**. The page does not describe element *creation* such as walls or slabs, and it mentions no arbitrary-code tool. "All model-changing actions remain subject to explicit user approval", with one undo step each. The limitations page says MCP can only do what the Archicad API exposes.

---

#### Part C: Recommendations

##### C1. t3lab_mcp-sketchup: write our own and borrow the design from zinin/sketchup-mcp2 (do not fork mhyrr)

- **Base:** Do not fork mhyrr. It is dormant, has no auth, can block the UI on `gets`, has an ungated `eval_ruby`, and its PyPI metadata is a placeholder. **zinin/sketchup-mcp2** is the reference implementation to study: MIT, monthly releases, a UI-thread serializer, one undo step per tool, a token with mutual HMAC, flood protection, and signed `.rbz` files. Because MIT allows reuse with attribution, copy individual pieces such as the geometry helpers, boolean/chamfer code and screenshot logic, keeping the copyright and NOTICE. **Write the transport and dispatcher ourselves** to match the T3Lab wire:
  - a Ruby `TCPServer` on 127.0.0.1 with a T3Lab port, **not 9876**, so it does not clash with sketchup-mcp2 when both are installed;
  - a repeating `UI.start_timer` (about 0.05-0.1 s) that uses `accept_nonblock`/`read_nonblock` and line buffering, and never calls a blocking `gets`;
  - one JSON object per line, a token check, and a `health` answer giving the SketchUp version, model path, extension version and UI-busy state;
  - every write wrapped in `start_operation(name, true)` / `commit_operation`, with `abort_operation` on error;
  - a code-eval tool (the equivalent of `send_code_to_revit`) that is **off by default** or always goes through T3Lab approval.
  - The Python stdio bridge can follow the existing Revit and AutoCAD bridge pattern. Use mm units and world coordinates to match zinin 0.5.0 and T3Lab's Revit conventions.
- **Fork instead?** Only if we accept its wire. sketchup-mcp2's HMAC-nonce handshake and framing differ from the T3Lab JSON-lines plus token wire, and the two sides must be upgraded together. Keeping a long-lived fork of a project that ships monthly costs more than a clean extension of about 1-2k lines.
- **Risks:**
  - **Unsigned extension.** Users on "Identified Extensions Only" cannot load it, and "Approve Unidentified" prompts at every startup. Mitigation: register a SketchUp developer account (Trimble ID) and sign each `.rbz` through the signing portal. Optionally encrypt to `.rbe`, which then requires `Sketchup.require`. Signing goes through a portal that sits behind a login, and scripting it is reported as fragile, which fits the release-from-this-PC workflow but is a manual step.
  - **UI-thread stalls.** A long tool blocks SketchUp. Keep a per-call deadline and chunk heavy work.
  - **Supported versions.** Target SketchUp 2024 and later (Ruby 3.2). Screenshots need 2026 or later via `View#write_image` with the newer options (per zinin).
  - **Overlap with the official Trimble connector.** Low. Trimble's connector is cloud-only and does not touch the open desktop model.
  - **Licence.** MIT code that we copy needs its copyright notice kept.

##### C2. t3lab_mcp-archicad: no C++ add-on of our own; build a sidecar on the JSON API and Tapir

- **Base:** Do **not** fork Tapir or write a C++ add-on. Tapir already ships about 830 commands, including element creation (`CreateWalls`, `CreateSlabs`, `CreateColumns`, `CreateObjects`, `CreateZones`, `CreateStairs`, `DeleteElements`, `SetPropertyValuesOfElements`, ...), and the Tapir team carries the per-version C++ build load: AC25-29 confirmed, AC30 claimed, weekly releases. A T3Lab add-on would need its own build per Archicad version per OS with the Graphisoft API DevKit, plus a rebuild every October.
- **Shape:** Make the "add-in" a small **sidecar process** that T3Lab ships and starts. Python fits, reusing the bridge stack. It listens on the **T3Lab wire** (127.0.0.1, JSON-lines, token, `health`) and forwards to Archicad over HTTP on 19723+.
  - Use `multiconn-archicad` (MIT, typed wrappers, multiple instances) or the raw JSON as the client library. Pin a version: it needs Python 3.12 or later.
  - `health` reports the instances found (port, project, AC version) and the Tapir version from `GetAddOnVersion`, or "Tapir missing".
  - Curate a T3Lab tool list in the same style as the Revit tools: `query_elements`, `get_element_info`, `set_parameter` mapped to `SetPropertyValuesOfElements`, `create_walls`, `create_slabs`, `create_columns`, `delete_elements` with `dryRun` first, and so on. Add one gated generic `run_command(name, params)` as the escape hatch. Copy the useful ideas (port scan, instance listing, command search) from tapir-archicad-MCP (MIT), but **do not expose its unrestricted execute-any-command meta-tool** without T3Lab approval. Do **not** copy Boti-Ormandi's unsandboxed `execute_script`.
- **Relation to Graphisoft's MCP:** On AC30 Collaborate or Max, the official Public MCP server sits alongside ours. Do not depend on it, since it is gated by plan, Beta, and its tools are not published by name. Optionally detect it and mention it in the UI.
- **Risks:**
  - **The Archicad JSON API has no auth.** Any local process can drive Archicad on 19723+, and the bind address is not verified. T3Lab's token protects only our sidecar hop, not Archicad itself. Document this. Keep the sidecar on 127.0.0.1 and never proxy the Archicad port onto the LAN.
  - **Tapir is a third-party dependency.** It is MIT and not Graphisoft, and its Windows installer is **not code-signed**, so SmartScreen will warn. Pin and verify a Tapir release per Archicad version in `addins.lock.json`, using a digest as is already done for Revit and AutoCAD. Expect fast change (weekly releases, command renames), so pin command schemas.
  - **Per-version binaries.** Each Archicad version needs its own Tapir `.apx`. The AC30 binary is not confirmed in the assets. Without Tapir, only the official API works, and it cannot create elements.
  - **Port contention.** Ports 19723-19744 are shared by instances and can be taken by other applications. Always scan and identify instances (multiconn uses Tapir for this).
  - **Licences.** Tapir, multiconn-archicad and tapir-archicad-MCP are MIT; the `archicad` package is Apache-2.0. All are compatible with shipping inside T3Lab, provided notices are kept.

---

#### Source list (all read on 2026-12-02)

- https://github.com/mhyrr/sketchup-mcp ; /commits/main ; /network/members ; raw su_mcp/su_mcp/main.rb
- https://pypi.org/project/sketchup-mcp/
- https://github.com/zinin/sketchup-mcp2 ; /releases ; /blob/master/README.md ; /blob/master/CHANGELOG.md
- https://pypi.org/project/sketchup-mcp2/
- https://github.com/darwin/supex
- https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling (search result)
- https://sketchup.trimble.com/en/blog/article/sketchup-claude-connector (dated 8 May 2026)
- https://architosh.com/2026/05/sketchup-adds-anthropics-claude-ai-powered-3d-modeling/ (dated 11 May 2026)
- https://www.engineering.com/now-sketchup-has-an-mcp-server-for-claude-based-3d-modeling/ (403, not read)
- https://ruby.sketchup.com/Sketchup/Model.html ; https://ruby.sketchup.com/UI.html
- https://help.sketchup.com/en/extensions-loading-policy ; https://help.sketchup.com/en/extension-warehouse/extension-encryption-and-signing
- https://forums.sketchup.com/t/success-comunicating-with-external-app-using-tcpsocket/33552 ; https://forums.sketchup.com/t/sign-a-rbz-requiring-trimble-id-log-in-from-a-script/82424 (search snippets)
- https://github.com/ENZYME-APD/tapir-archicad-automation ; /releases ; /releases/latest ; /releases/tag/2.0.0 ; raw docs/archicad-addon/command_definitions.js (first 100 KB)
- https://archicad-api.com/ ; https://archicad-api.com/archicad-addon/ ; https://context7.com/websites/enzyme-apd_github_io_tapir-archicad-automation_archicad-addon
- https://github.com/ENZYME-APD/archicad-api
- https://pypi.org/project/archicad/ ; https://archicadapi.graphisoft.com/archicadPythonPackage/archicad.html (partly read)
- https://pypi.org/project/tapir-archicad-mcp/ ; https://github.com/SzamosiMate/tapir-archicad-MCP
- https://pypi.org/project/multiconn-archicad/
- https://pypi.org/project/archicad-mcp/ ; https://github.com/Boti-Ormandi/archicad-mcp
- https://github.com/lgradisar/archicad-mcp
- https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/public_mcp_connection.html ; .../SupportedMCPTools.html ; .../ManageElementsMCP.html ; .../LimitationsMCP.html (snippet)
- https://community.graphisoft.com/t5/Graphisoft-Insights/Release-Timeline-for-2026/ba-p/691819 (search result) ; Graphisoft community JSON-API threads (403, snippets only)

Not verified: zinin's wire framing; the SketchUp default loading policy; an AC30 Tapir binary in the 2.0.2 assets; whether the Archicad JSON API binds to loopback only; Graphisoft's MCP tool names.

### C.2 Tekla Structures: Open API and prior art for t3lab_mcp-tekla (T38)

Research date: 2026-12-07. All pages below were read on 2026-12-07 unless noted. The research was web only: nothing was installed, downloaded or run.
"Not verified" means I could not confirm the point from a primary page. GitHub star counts are as shown on 2026-12-07.
Several Tekla reference pages for 2026 are labelled "alpha" in search results; the 2024 and 2025 pages were used to cross-check them.

---

#### Part A: How the Tekla Open API works

##### A1. Connecting from an outside process

| Question | Finding | Source |
|---|---|---|
| How do I connect? | Create `new Tekla.Structures.Model.Model()`, then call `GetConnectionStatus()`. It returns `true` when the connection works. You must do this before you use any other Open API object. | https://developer.tekla.com/documentation/check-connection-between-application-and-tekla-structures ; https://developer.tekla.com/doc/tekla-structures/2026/get-connection-status-method-71952 |
| Must Tekla run, with a model open? | Yes. Tekla Structures must be running and a model must be open. The page says an application cannot assume Tekla is already running, so check at start. | same page as above |
| Licence for the user's Tekla? | The connection page does not mention a licence. A running Tekla is needed, so it is licensed in practice. Whether the external process needs anything extra at run time is **not verified**. | same page |
| Licence for the developer? | "You need a Tekla Structures license to develop with the Tekla Open API." Options: a student licence, a 30-day trial, or the Tekla Partners Program Suite licence. | https://developer.tekla.com/documentation/get-started-tekla-structures-open-api |
| Out of process (own .exe) or inside Tekla? | Both are supported. The setup page describes a console, WinForms or WPF application and says: for deployment, copy applications into the Tekla extensions folder. A separate exe that is started by the user also works, because the connection page assumes an outside process. Plug-ins (code that runs inside Tekla and shows in the UI) are described in the `CommitChanges` page as "dependent" and "non-dependent". | https://developer.tekla.com/documentation/check-connection-between-application-and-tekla-structures ; https://developer.tekla.com/doc/tekla-structures/2025/commit-changes-method-52949 |
| Which wire does it use? | Not documented in the pages I read. The packages depend on `Trimble.Remoting`, and a community MCP project mentions "non-default pipe names", so it is probably remoting over a named pipe. This is an inference. **Not verified.** | https://www.nuget.org/packages/Tekla.Structures ; https://github.com/tempalg1n/tekla-mcp-server/releases |
| Several Tekla instances? | One MCP project says it cannot choose between several running Tekla instances of the same version. So expect "one instance per version". How the API picks an instance is **not verified**. | https://raw.githubusercontent.com/tempalg1n/tekla-mcp-server/main/README.md |
| Lost connection | A search snippet for the drawing API says there is no way to re-establish a lost connection. One MCP project (v0.8.0) added "recovery after Tekla restarts" but says reconnect is not active on 2024 and later. Treat a Tekla restart as "start the process again". | https://developer.tekla.com/doc/tekla-structures/2024/get-drawings-method-23441 (snippet) ; https://github.com/tempalg1n/tekla-mcp-server |

##### A2. Versions, NuGet and .NET

| Point | Finding | Source |
|---|---|---|
| NuGet per version | The packages are published per Tekla year: `Tekla.Structures.Model` has 2024.0.0 to 2024.0.4, 2025.0.0 and later builds, and 2026.0.0 to **2026.0.4 (25 Nov 2026)**. The first number is the Tekla year. This is my reading of the version list; there is no stated policy on the page. | https://www.nuget.org/packages/Tekla.Structures.Model |
| One build per year? | Practice says yes. Release notes for 2025 say the developer kit "contains changes that break binary compatibility. However, source compatibility is preserved", so you must recompile. A community MCP project went from a "universal build" to **one build per Tekla version (2021-2026)** in v0.6.0. Whether one build can run on two Tekla years is **not verified**. | https://developer.tekla.com/documentation/tekla-structures-2025-open-api-release-notes ; https://github.com/tempalg1n/tekla-mcp-server/releases |
| Assembly binding | 2024 notes: the Open API assemblies are no longer registered in the GAC, and COM support was removed. The setup page tells you to add the `TSAppConfigPatcherTask` NuGet package and a `Directory.Build.props` file, so that the right `exe.config` (binding redirects) is created. Tekla creates the matching `exe.config` for applications in the extensions folder when it starts. | https://developer.tekla.com/documentation/tekla-structures-2024-open-api-release-notes ; https://developer.tekla.com/documentation/check-connection-between-application-and-tekla-structures |
| .NET for 2024 | .NET Framework 4.8 or newer is required to compile tools against the 2024 libraries. ".NET 6, 7, and 8 are not yet supported to compile tools." | https://developer.tekla.com/documentation/tekla-structures-2024-open-api-release-notes |
| .NET for 2025 and 2026 | The connection page (the 2024 version of the text) says: target .NET Framework 4.8 or higher. The 2026 NuGet packages differ: `Tekla.Structures` ships `net48` and `netstandard2.0`; `Tekla.Structures.Model` 2026.0.4 ships `netstandard2.0` only; `Tekla.Structures.CommonObjects` 2026.0.4 ships `net48` and `net8.0-windows7.0`. This suggests that a .NET 8 process may be able to use the Model API from 2026, but **no primary page says so, and the 2025 and 2026 release notes that I read do not mention .NET 8. Not verified.** Safe choice: .NET Framework 4.8, 64-bit. | https://www.nuget.org/packages/Tekla.Structures ; https://www.nuget.org/packages/Tekla.Structures.Model ; https://www.nuget.org/packages/Tekla.Structures.CommonObjects ; https://developer.tekla.com/documentation/tekla-structures-2026-open-api-release-notes |
| 64-bit | 2026 notes: "Extensions that use Tekla Open API now support only 64-bit platforms." | https://developer.tekla.com/documentation/tekla-structures-2026-open-api-release-notes |
| Older versions (2023 and earlier) | Not covered here. Not verified. |  |

##### A3. Threads, long calls, commit and undo

- **Threads.** I found no Tekla page on thread safety, so "is it safe to call the Model API from several threads" is **not verified**. Design rule: one worker thread owns the `Model` object and runs one call at a time. A Tekla support page says only that Tekla itself uses several threads internally (https://support.tekla.com/article/tekla-structures-and-central-processing-unit-cpu-usage). The Model API tips and FAQ download that might answer this is behind a sign-in (https://developer.tekla.com/documentation/download-tekla-model-api-tips-and-faq), so I could not read it.
- **Long calls.** No documented timeout was found (not verified). One MCP project says large whole-model scans need paging because of client timeouts and has tuned for 400,000-object models (https://github.com/tempalg1n/tekla-mcp-server). Plan for paging and a per-call deadline in our own wire.
- **`Model.CommitChanges()`.** The reference says: it "commits the changes made to the model database so far. One commit is something that a user can later on undo with the undo command." So one commit is one undo step. It also says a commit "launches the drawing of the changed product model to the visible views" (a redraw cost). It warns that a dependent plug-in should never commit, and that non-dependent plug-ins need a separate commit when they create objects. The overload `CommitChanges(string)` exists; what the string does (for example an undo label) is **not verified**. Sources: https://developer.tekla.com/doc/tekla-structures/2025/commit-changes-method-52949 ; https://developer.tekla.com/doc/tekla-structures/2025/commit-changes-method-string-52950.
- **What this means for T3Lab.** Several `Insert`/`Modify` calls followed by one `CommitChanges()` should be one user-visible undo step, which matches "one apply is one undo step". That follows from the quote above but I did not find a page that states it for a batch, and I did not verify whether an uncommitted `Modify` is visible to a read in the same session. **Not verified; to be tested on a copy model.** The user's undo in the Tekla UI is described at https://support.tekla.com/doc/tekla-structures/2025/mod_undo_history (not read).
- **`Operation.BeginMassOperation` / `EndMassOperation`.** I could not find the reference page, so their effect on commits and speed is **not verified**.
- **Drawings are separate.** The Drawing API has its own `CommitChanges`. One MCP project reports that drawing edits that say "committed" are not saved to disk until a save call, and that Tekla drops unsaved drawing edits when the model is reopened. Treat drawing writes as a later phase. Sources: https://developer.tekla.com/api/28/guid/bc26a611-bd6a-535a-4461-943b8bf5351c ; https://github.com/tempalg1n/tekla-mcp-server.

##### A4. Reading the model

| Need | API (class or method) | Notes and source |
|---|---|---|
| All objects, or by filter | `ModelObjectSelector.GetAllObjects()`, `GetObjectsByFilter(FilterExpression)`, `GetObjectsByFilterName(string)` (a named Tekla filter), `GetFilteredObjectsWithType` | Returns an enumerator. Filters are built with `BinaryFilterExpression` (for example part name, `StringOperatorType.IS_EQUAL`) and combined with a `FilterExpressionCollection`. Community post reports the docs are thin. https://developer.tekla.com/doc/tekla-structures/2025/model-object-selector-class-53042 ; https://developer.tekla.com/doc/tekla-structures/2026/get-objects-filter-method-72048 ; https://benkoshy.github.io/2024/07/09/how-to-filter-tekla-model-objects-by-part-position.html |
| Test one object against a filter | `Operation.ObjectMatchesToFilter(ModelObject, FilterExpression)` | https://developer.tekla.com/doc/tekla-structures/2026/object-matches-filter-method-model-object-filter-expression-73262 |
| What the user selected | The UI selector (`Tekla.Structures.Model.UI.ModelObjectSelector`, `GetSelectedObjects()`) | I did not open this page. **Not verified.** |
| Parts and assemblies | Part classes such as `Beam` come back from the selector (the class page's sample casts to `Beam`). How to reach the assembly and its main part from a part (`GetAssembly()`) is **not verified**. | https://developer.tekla.com/doc/tekla-structures/2025/model-object-selector-class-53042 |
| Numbering state | `Operation.IsNumberingUpToDate(ModelObject)` (assembly, part, rebar; the 2024 page also lists surface treatment, pour object, break), `Operation.IsNumberingUpToDateAll()` (whole model, "much faster" than one by one), `Operation.IsNumberingAllowed()`. | https://developer.tekla.com/doc/tekla-structures/2026/numbering-date-all-method-73255 ; https://developer.tekla.com/doc/tekla-structures/2026/numbering-allowed-method-73253 |
| Numbering side effect | In 2026, `CreateNCFilesFromSelected` now returns `false` when numbering is out of date. | https://developer.tekla.com/documentation/tekla-structures-2026-open-api-release-notes |
| User-defined attributes (UDA) | `ModelObject.GetUserProperty(name, ref value)` (double, int, string overloads), `GetAllUserProperties(ref Hashtable)`, `SetUserProperty(...)`, `SetUserProperties(...)`. A change needs `Modify()` and a commit (the exact rule is **not verified**). | https://developer.tekla.com/doc/tekla-structures/2026/get-user-property-method-72011 ; https://developer.tekla.com/doc/tekla-structures/2026/get-all-user-properties-method-71993 ; https://developer.tekla.com/doc/tekla-structures/2026/set-user-properties-method-72022 |
| Report properties (weight, profile, material, ...) | The `ModelObject` class page says the correct report-property names are found in the Template Editor. The exact method names (`GetReportProperty` and the "all" variant) are **not verified**. | https://developer.tekla.com/doc/tekla-structures/2025/model-object-class-52987 |
| Drawings | `DrawingHandler.GetDrawings()` returns a `DrawingEnumerator`; `DrawingHandler.GetDrawingSelector().GetSelected()` gives the drawings selected in the drawing list; `DrawingObjectSelector.GetSelected()` gives objects inside an open drawing; `DrawingUpToDateStatus` is an enum. A drawing connection also needs Tekla running with a model open. | https://developer.tekla.com/doc/tekla-structures/2024/get-drawings-method-23441 ; https://developer.tekla.com/doc/tekla-structures/2024/get-selected-method-25590 ; https://developer.tekla.com/doc/tekla-structures/2024/drawing-date-status-enumeration-23505 |

---

#### Part B: Prior art and licence

##### B1. Existing MCP servers and AI tools for Tekla

| Project | Licence | State (2026-12-07) | How it works | Tools |
|---|---|---|---|---|
| **teknovizier/tekla_mcp_server** https://github.com/teknovizier/tekla_mcp_server | **GPL-3.0** | about 77 stars, 27 forks, 479 commits. Last commit 1 Dec 2026 (adds an HTTP transport; 0.2.4 on 30 Nov). **No GitHub releases.** | Python 3.13 or later. A `tekla_path` setting points to the Tekla `bin` folder. For 2026 it needs `<tekla_path>\Net48Runtime`. The note about a `clr` package conflict suggests pythonnet; the README does not say so (inference). Tekla must be running with a model open. Tested on Tekla 2022 and 2026. | Toolset groups: Selection, View, Properties, Components, Operations, Drawings, Modeling. The tool list is in a separate Reference file (not read). A read-only mode exists. No statement about undo. |
| **tempalg1n/tekla-mcp-server** https://github.com/tempalg1n/tekla-mcp-server | **MIT**, "not affiliated with Trimble" | about 9 stars, 8 forks, 114 commits. **v0.9.0 on 19 Oct 2026**, v0.8.1 on 1 Oct, v0.8.0 on 30 Sep, v0.7.0 on 23 Jul, v0.6.0 on 8 Jul (the release page omits the year; 2026 is implied by the changelog links and the commit dates). Labelled "early development". | stdio MCP server on the same PC as Tekla, no network calls. **One zip per Tekla version (2021-2026).** It uses the Open API. The language of the host process is not stated in the pages I read. | 120 tools in 7 toolsets: core 4, model 42, analytics 10, files 3, drawings 54 (experimental), scripting 5, visual 2. Read-only mode. Writes default to `apply=false` (a plan only); each write reports `planned`, `committed`, `partial` or `unknown`; Tekla's Ctrl+Z can undo committed model changes. A checked C# script tool runs read-only unless the user approves the exact source. Versions 2021 and 2023 were run on live models; 2025 and 2026 are in field use; 2022 and 2024 are built but not yet run. |
| Others seen only in directory listings (not verified) | YuriyKirillov's server (Glama, pythonnet, example for Tekla 2023); pawellisowski/tekla-api-mcp (npm, serves API docs, no live model); a "martin9020" server on PulseMCP (about 80 tools). I did not open any of them. | | | |
| **Trimble, official** | Not applicable | Tekla Structures 2026 has an "AI Model and Drawing Assistant", described as an **early preview feature distributed through Trimble Labs** for modelling by natural language (article of 13 Mar 2026). I found **no official Trimble MCP server for Tekla**. The only Trimble MCP news in my searches was for SketchUp. | In-app assistant, not an open API for outside agents. | https://constructionmanagement.co.uk/trimble-announces-tekla-2026-updates/ ; https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling |

Sources for the table: the two repository pages and their README, `/commits/main` and `/releases` pages (tempalg1n only). The GitHub API returned 403, so activity dates come from the commit and release pages. The teknovizier tool count of 23 that appeared in a search snippet is old and probably out of date; I did not confirm it.

What we can learn: the live projects both use the Open API from a separate process, both make writes a dry run first, and one needed a separate build per Tekla year. Neither is a base to copy: one is GPL-3.0 and Python, and the other is early and very large (120 tools).

##### B2. Licence and terms for building and shipping a tool

| Point | Finding | Source |
|---|---|---|
| Own use | "You can develop Tekla Structures, Tekla PowerFab, Tekla Tedds and Tekla Structural Designer applications for your own use." | https://developer.tekla.com/policy |
| Distribute or sell | "if you want to distribute and sell those applications for third parties you will need to be member of Tekla Partners Program." Trimble may grant or reject the application. Membership has an annual fee. | https://developer.tekla.com/policy |
| Partner terms | Clause 3.3 allows distribution of Applications (free or paid) after prior written notice to Trimble and payment of the Annual Fees. The partner licence is for the Partner Program only; the Software may not be used to develop other software except the Applications; no reverse engineering; no claim of Trimble endorsement; you own your application's IP. The Partner Suite software cannot be used for commercial modelling, detailing or fabrication. | https://developer.tekla.com/special-terms-and-conditions-tekla-partners-program |
| Redistribute Tekla DLLs | The pages I read **do not address redistributing Open API assemblies**. They forbid distributing "the Software" itself. The NuGet page for `Tekla.Structures.Model` gives no licence type, only a "License Info" link that I did not read. **Not verified.** The EULA (2024) defines an "Application" as code that uses the Open API (https://tekla.com/assets/documents/TrimbleTeklaEULA2024%20(eng-us).pdf, only seen in search snippets). |  |
| Safe approach | Do not ship Tekla DLLs. Resolve them from the user's own Tekla installation at run time (teknovizier does this with `tekla_path`), or reference the public NuGet packages only at build time. The owner should ask Trimble or a lawyer before T3Lab distributes anything outside the office. | inference |

---

#### Part C: Recommendation

##### C1. Shape of the T3Lab program part

**Build a small .NET Framework 4.8 (x64) console process, `T3LabTekla.exe`, that connects to the running Tekla through the Open API and speaks the T3Lab wire; add the usual Python `bridge.py`. Do not write a Tekla plug-in.** Repository: `thanhtranarch/t3lab_mcp-tekla`.

Reasons:
- **Same contract as the other hosts.** `bridge.py` in `%APPDATA%\T3LabTekla\` speaks MCP to the Harness and the T3Lab wire to the .NET process: 127.0.0.1 only, one JSON object per line, a token, and a `health` answer. Nothing special is needed in the Core.
- **Open API is made for outside processes.** The official sample is a console application that creates a `Model` and checks `GetConnectionStatus()`. A crash in our code does not take Tekla down.
- **A plug-in is worse for us.** It runs inside Tekla, is tied to Tekla's UI and extension loading, needs a per-year build anyway, and the docs warn plug-ins about committing (it would break the user's undo). An out-of-process tool decides itself when to commit.
- **.NET Framework 4.8 is the only target the primary pages confirm** (2024). Do not use .NET 8 until it is confirmed for 2025 and 2026 (A2).
- **Threads.** One thread owns the `Model`; the wire listener queues requests and the worker runs them one by one with a per-call deadline and paging for big results.
- **Per-year builds.** Build one set per supported Tekla year, selected by the NuGet package version. Package or load: either a zip per year (what tempalg1n does) or one launcher that picks the build from the Tekla installation found. The launcher choice is open; test whether one build can run on two years before deciding.
- **No DLLs shipped.** Use `Tekla.Structures*` NuGet packages at build time and resolve DLLs from the user's Tekla folder at run time, to stay clear of redistribution questions (B2). The `TSAppConfigPatcherTask` package gives the right `exe.config` for development; for a release, test how the config is created when the exe starts outside the extensions folder (**not verified**).
- **`health`** answers: the connection status (`GetConnectionStatus()`), the Tekla year and build we are bound to, the model name (names of the API members **not verified**), the tool-part version, and "busy" while a call runs. If Tekla is not running or no model is open: `ok:false` with a plain message.

##### C2. First tool list (Revit-tool style)

Read tools run at once; write tools wait for approval and take `dryRun`.

| Tool | Type | Does | Main API |
|---|---|---|---|
| `tekla_status` | read | Connection, Tekla year, model, numbering state, UI busy | `Model`, `Operation.IsNumberingUpToDateAll()` |
| `query_objects` | read | Find objects by type, name, profile, material, class, phase or a named filter. Paged. Returns id, type, name, position, profile | `ModelObjectSelector`, `BinaryFilterExpression`, `GetObjectsByFilterName` |
| `get_object_properties` | read | Geometry basics and report properties of one or more objects | `ModelObject` report properties (names to check) |
| `get_udas` | read | All UDAs of objects | `GetAllUserProperties` |
| `get_selection` | read | What the user selected in the model | UI `ModelObjectSelector` (check) |
| `get_assembly` | read | Assembly, main part, secondary parts, sub-assemblies | assembly API (check) |
| `numbering_status` | read | Up to date or not, whole model or per object | `IsNumberingUpToDate`, `IsNumberingUpToDateAll` |
| `list_drawings` | read | Drawings with name, type, mark and up-to-date status; selected drawings | `DrawingHandler.GetDrawings()`, `DrawingUpToDateStatus` |
| `set_uda` | write, dry run | Set one UDA on many objects; the dry run lists old and new values | `SetUserProperty`, `Modify`, one `CommitChanges` |
| `set_part_properties` | write, dry run | Name, class, material, profile, phase, finish (allow-list) | `Modify`, one `CommitChanges` |
| `run_code` (later, gated) | write | Equivalent of the other hosts' eval tool: always asks, or off by default. | |

Rules that follow T3Lab's host contract: agents change the open model only through these tools, never by writing the model folder or drawing files (`HOST_DRAWING_RULE`). Insert, delete, numbering runs and drawing creation or edits are **phase 2**. Numbering runs change many objects and can be long; drawings need their own save step (A3).

##### C3. Review before apply

1. The agent calls a write tool with `dryRun: true` (the default). The .NET process reads the objects, makes no change, and returns a plan: for each object the id, the field, the old value, the new value, and a count. Objects with a numbering state of "not up to date", or objects locked by another user in a multi-user model (how locks show in the API is **not verified**), are listed as skipped with a reason.
2. The Harness shows the plan in the same approval card as other hosts. After approval the agent repeats the call with `apply: true` and the plan's hash. If the model changed in between, the hash fails and the user sees a new plan.
3. The tool applies all `Modify` calls and then **one `CommitChanges()`**. The audit row stores the plan, the result and the object ids. The user can undo the whole change with Ctrl+Z in Tekla (to be tested, see A3). T3Lab should not offer its own undo for Tekla.
4. After apply, the tool reads the objects again and compares them with the plan. A mismatch gives `partial` and the list of failed objects. This matches the `planned`/`committed`/`partial` outcome words that tempalg1n uses; that is a sensible convention to copy.

##### C4. Supported Tekla versions

Target **Tekla Structures 2024, 2025 and 2026** (NuGet packages exist for all three, and 2026.0.4 is current as of 25 Nov 2026). Test first on 2026 and the version the CnS and Prefab teams run today (the owner's question Q7; not known). Versions 2023 and older: not verified, not planned. Tekla releases a new year in about February to March (2026.0.0 was published on 11 Feb 2026), so plan a rebuild each spring. The first release should say which years it supports.

##### C5. Risks

| Risk | Detail | Mitigation |
|---|---|---|
| **Licence to ship** | Own use is free; distributing to third parties needs Tekla Partners Program membership with an annual fee, and Trimble can refuse. DLL redistribution is not addressed in the pages I read. | Ask the owner what the audience is. For the first release keep to internal use; do not ship Tekla DLLs; get Trimble's or a lawyer's answer before any public release. |
| **Version tie** | Binary compatibility can break between years; NuGet packages are per year; 2024 removed the GAC and COM; 2026 is 64-bit only. | One build per year, a `health` field with the Tekla year, a pin per year in `addins.lock.json`, a rebuild each spring. |
| **.NET target** | .NET 8 support for 2025 and 2026 is unconfirmed; the 2026 package targets are mixed. | Stay on .NET Framework 4.8 until a primary page says otherwise. |
| **Undo and commit** | One commit equals one undo step, but batch behaviour, visibility of uncommitted edits and `BeginMassOperation` are not verified. A commit also redraws views, so very many commits are slow. | Always one commit per apply; test on a copy of a real model; keep dry run on by default. |
| **Threads and big models** | No thread-safety statement; models of 400,000 objects need paging. | One worker thread, per-call deadline, page size limit, return counts first. |
| **Single instance, no reconnect** | A Tekla restart drops the connection; several instances of one version are not handled well by existing tools. | Report `ok:false`, restart the process on the next call; pick the instance by process id (not verified). |
| **Teams' real use** | Rebar, numbering and drawings are the heavy parts of CnS and Prefab. The read tools above cover little of drawings, and drawing edits are only experimental in the community tools. | Ship read tools first; ask the teams for the top five tasks (plan Q7). |
| **Third-party code** | GPL-3.0 (teknovizier) cannot be copied into a T3Lab part; tempalg1n is MIT but early. | Read for ideas only; write our own code. |

---

#### Source list (all read on 2026-12-07 unless noted)

- https://developer.tekla.com/documentation/check-connection-between-application-and-tekla-structures
- https://developer.tekla.com/documentation/get-started-tekla-structures-open-api
- https://developer.tekla.com/documentation/how-tekla-open-api-works
- https://developer.tekla.com/documentation/tekla-structures-2024-open-api-release-notes ; .../tekla-structures-2025-open-api-release-notes ; .../tekla-structures-2026-open-api-release-notes
- https://developer.tekla.com/doc/tekla-structures/2026/get-connection-status-method-71952 (search result)
- https://developer.tekla.com/doc/tekla-structures/2025/commit-changes-method-52949 ; .../commit-changes-method-string-52950 (search result)
- https://developer.tekla.com/doc/tekla-structures/2025/model-object-selector-class-53042 ; 2026 pages for `GetObjectsByFilter`, `ObjectMatchesToFilter`, `IsNumberingUpToDate(All)`, `IsNumberingAllowed`, user-property methods; 2024 pages for `GetDrawings`, `DrawingSelector.GetSelected`, `DrawingUpToDateStatus` (all search results, not opened in full)
- https://developer.tekla.com/policy ; https://developer.tekla.com/special-terms-and-conditions-tekla-partners-program
- https://tekla.com/assets/documents/TrimbleTeklaEULA2024%20(eng-us).pdf (search snippet only)
- https://www.nuget.org/packages/Tekla.Structures ; /Tekla.Structures.Model ; /Tekla.Structures.CommonObjects
- https://help.trimble.com/doc/tekla-structures/2026/sys_tekla_open_api (thin page; no .NET or licence detail)
- https://support.tekla.com/article/tekla-structures-and-central-processing-unit-cpu-usage ; https://support.tekla.com/doc/tekla-structures/2025/mod_undo_history (search results, not read)
- https://developer.tekla.com/documentation/download-tekla-model-api-tips-and-faq (sign-in, not read)
- https://github.com/teknovizier/tekla_mcp_server ; /commits/main ; raw README.md ; raw docs/quickstart.md
- https://github.com/tempalg1n/tekla-mcp-server ; /releases ; /commits/main ; raw README.md
- https://benkoshy.github.io/2024/07/09/how-to-filter-tekla-model-objects-by-part-position.html (search result)
- https://constructionmanagement.co.uk/trimble-announces-tekla-2026-updates/ ; https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling (search result); the Trimble Tekla 2026 press release returned 403
- https://api.github.com/... (403, not read)

Not verified: the wire and process model behind the Open API; Tekla versions older than 2024; whether a .NET 8 process can use the Model API in 2025 or 2026; thread safety; `CommitChanges(string)`, `BeginMassOperation`, and whether several edits in one commit undo as one step; whether uncommitted edits are visible to reads; UI selection and assembly API names; report-property method names; how model locks appear in multi-user models; redistribution of Open API DLLs and the NuGet licence; whether one build runs on two Tekla years; the tool list of teknovizier's server; the other servers named only in directories.

## Appendix D — Welcome screen and project menu (T43–T47)

Asked by the owner on 2026-12-07 ("add this function, as T3 Code"), from screenshots of another
app. We take the ideas only: no names, logos or text from that app.

### D.1 Welcome screen (first run): T43, T44

**What the user sees.** A page in the chat's place until they press Start:

- **Agents.** The native Assistant with "Details"; a grid "Add more agents" where each agent has
  "Turn on" (or "Set up" when it needs a program first); "More agents" opens Connections → Agents.
- **BIM programs.** The T3Lab add-ins (Revit, AutoCAD, …) with "Set up", which opens Connections at
  the add-ins.
- **Projects.** "Find my projects" lists folders the user worked in with Claude Code or Codex; the
  user ticks the ones to add as projects. "Or choose a folder" picks one by hand.
- **Phone.** Pair a phone over Wi-Fi or Tailscale: a QR code, a pairing code and short steps.
- **Start** and **Start without an agent.** Both close the page. Settings → General has "Show the
  welcome screen" to open it again.

**Decisions.**

- No "share usage stats" checkbox: it would mean reading other apps' sign-in data, which the
  vendor terms forbid (`docs/architecture.md` 4.3).
- No vendor logos and no other product's names or text.
- Phone pairing uses the existing pairing (Settings → Devices) over Wi-Fi or Tailscale. No cloud
  sign-in.
- Shown once: the `welcomeDone` UI setting. An install that already has chats counts as done, so
  current users do not see it.

**"Find my projects" (`project.discover`, Core).** Reads the session history that Claude Code
(`~/.claude/projects/*/*.jsonl`, or under `CLAUDE_CONFIG_DIR`) and Codex
(`~/.codex/sessions/**/rollout-*.jsonl`, or under `CODEX_HOME`) keep on this PC,
only to learn the folders and each folder's git remote. Limits: 3000 files per source, the first
64 KiB of each file, 200 folders. It returns folder, name, sources, session count, last used,
whether the folder exists, the Harness project that already has it, and the git remote without
user name, password, query or fragment. No prompts, answers or sign-in data are kept or returned,
and nothing leaves the PC. UI only: phones and the CLI cannot call it (`DEVICE_NEVER_METHODS`).

**Files.** `packages/protocol/src/welcome.ts`, `ui.ts` (`welcomeDone`), `api.ts`
(`project.discover`, `core.info.hostName`); `apps/core/src/projects/discover.ts`,
`apps/core/src/ui/settings.ts`; `apps/desktop/src/views/WelcomeView.tsx`, `WelcomeParts.tsx`,
`App.tsx`, `core/appState.ts`, `SettingsView.tsx`, `app.css`, `i18n/en.ts`, `i18n/vi.ts`. Tests:
`apps/core/test/projectDiscover.test.ts`, `uiLanguage.test.ts`,
`apps/desktop/src/views/WelcomeView.test.tsx`.

### D.2 Project menu (title bar): T45, T46, T47

**What the user sees.** The folder chip in the title bar opens a menu with:

- the PC name and the project folder;
- **Open in** File Explorer (Finder, the file manager), VS Code or a terminal, as a split item: the
  main button uses the last program, the arrow lists the others. Only programs found on this PC
  are offered;
- **project scripts:** "+ Add project script" saves a named command (for example a pyRevit or
  Dynamo command, or a build); a click runs it.

**Rules.**

- The Core opens only the project's own folder, never a path from the request.
- A script runs only on the user's click, in a new, visible terminal window in the project folder.
  Agents never see or run scripts; paired phones and the CLI cannot call any project menu method.
- The IT policy `userTools: "off"` turns scripts off (no save, no run).
- Limits: 20 scripts per project, name 60 characters, command 2000 characters, one line.

**RPCs.** `project.openers`, `project.openIn`, `project.scripts`, `project.saveScript`,
`project.removeScript`, `project.runScript`. Scripts are kept in `project-scripts.json` in the data
folder; deleting a project drops its scripts.

**Open points.** The Windows command forms (Windows Terminal and Command Prompt quoting) are
tested in code only; a test on a real Windows PC is still needed.

**Files.** `packages/protocol/src/projectMenu.ts`; `apps/core/src/projects/menu.ts`,
`apps/core/src/api/server.ts`, `apps/core/src/app.ts`; `apps/desktop/src/views/ProjectMenu.tsx`,
`ProjectBar.tsx`, `app.css`, `i18n/en.ts`, `i18n/vi.ts`, `i18n/GLOSSARY.md`. Tests:
`apps/core/test/projectMenu.test.ts`, `apps/desktop/src/views/ProjectMenu.test.tsx`.

## Appendix E — Artifacts, as in Claude (T48 design, tasks A01–A20)

Written in T48 on 2026-12-07 (owner request: "cho t3lab harness hỗ trợ tạo artifact như claude").
Inside this appendix, "section 5.2" means E.5.2. Task status is in section 7 of Part 1.

| | |
|---|---|
| Status | Design, 2026-12-07. No code yet. Owner request: "cho t3lab harness hỗ trợ tạo artifact như claude". |
| Written from | Branch `claude/admiring-euler-cc4xux`. Files named here were checked with grep; new files are marked "new". |
| Task rules | The rules, STD checks, hot-file names (I18N, API, WIRE, DOCS), sizes and tiers are those of Appendix B.7.1. Task ids here are A01, A02 …; owner questions are QA1 … |
| Labels | **[DECISION]** = decided here. **[ASSUMPTION]** = believed, must be proved by the named task. **[DECISION NEEDED]** = the owner answers (section 9). |

### E.1 Summary

1. An **artifact** is one standalone piece of content that an agent makes in a chat: a report
   page, a chart, a diagram, a schedule table, a small calculator. It shows in a panel next to the
   chat, has versions, and can be copied or saved.
2. Six types first: `markdown`, `code`, `csv`, `svg`, `mermaid`, `html`. No React type.
3. Agents use four tools: `artifacts.create`, `artifacts.update`, `artifacts.read`,
   `artifacts.list`. They never ask the user: an artifact changes nothing outside the app.
4. Text lives in SQLite next to the events, per chat, with every version kept. Events
   `artifact.created` / `artifact.updated` / `artifact.deleted` carry no text.
5. **Security is the main part.** Model-written content never touches the app page. It is drawn in
   a frame with an opaque origin, two layers deep, with a CSP that allows no network at all. The
   app's own CSP and the Tauri capabilities do **not** get wider.
6. Phase 1: native agent, the six types, panel, versions, copy, save from the UI. Phase 2: Hub
   tools for Claude Code and Codex, "Open as artifact" on code blocks, export to the project
   folder, phone. 20 tasks; wave 1 has five that share no file.

### E.2 What an artifact is

#### E.2.1 Examples for BIM users

| The user asks | Artifact | Type |
|---|---|---|
| "Report the doors without a fire rating" | A page with a summary and a table | `markdown` |
| "Door schedule for level 2" | A table that copies into Excel in one click | `csv` |
| "Wall area per type as a chart" | A bar chart drawn as SVG | `svg` |
| "Draw our RFI workflow" | A flow diagram | `mermaid` |
| "A calculator for stair risers" | A small page with inputs and a result | `html` |
| "A pyRevit script that renames sheets" | Code with a Copy button | `code` |
| "Issue report for the client" | A styled one-page report | `html` (no scripts needed) |

An artifact is **not** a `t3ui` block. `t3ui` blocks (`packages/protocol/src/uiBlocks.ts`,
`apps/desktop/src/views/UiBlocks.tsx`) stay inline in the answer and act on Revit ("Select in
Revit", "Open sheet"). An artifact is inert content: it cannot call any tool.

#### E.2.2 Types **[DECISION]**

| Type | Text is | Drawn by | Scripts |
|---|---|---|---|
| `markdown` | Markdown (headings, lists, tables, code, bold, italic, links as text) | App turns it into safe HTML; shown in the frame | Never |
| `code` | Source text plus `language` | App, with `CodeBlock` (`AnswerBlocks.tsx`): plain text nodes, no frame | Never |
| `csv` | CSV with a header row | App, with `AnswerTable`; Copy uses `copyRows` (`core/clipboard.ts`), so it pastes into Excel | Never |
| `svg` | One `<svg>` element | The frame, scripts off | Never |
| `mermaid` | Mermaid text | Mermaid runs inside the frame; result shown scripts off | Only the bundled library |
| `html` | A full page or a fragment, with inline CSS and JS | The frame, scripts on | Model-written JS, in the sandbox only |

- **React: never as its own type.** It needs a compiler and a package source at run time. Both
  mean a CDN or a large bundled tool chain, and the Harness is offline-first. Plain HTML and JS
  cover calculators and charts. Revisit only if the owner asks.
- **Why `csv`:** BIM people live in Excel. The app already has the table view and the
  copy-as-table code. It costs one small parser.
- The chat has no Markdown renderer and no HTML sanitizer today (answers are text, code blocks
  and tables). This design does not add a sanitizer to the app page. See 5.1.

#### E.2.3 Limits **[DECISION]**

| Limit | Value | Where |
|---|---|---|
| Text of one version | 256 KB of UTF-8 (`mermaid`: 32 KB) | Refused by the tool with a clear error |
| Title | 120 characters, one line | Tool |
| Versions kept per artifact | 50; the oldest are dropped, version numbers never reused | Store |
| Artifacts per chat | 200 | Tool |
| `csv` shown | First 5 000 rows, 50 columns; the note says how many are hidden | UI |
| Images | Only `data:` and `blob:` URLs, counted inside the 256 KB | Frame CSP |

Constants go in the new `packages/protocol/src/artifacts.ts`.

### E.3 How agents make and update artifacts

#### E.3.1 Tools for the native agent **[DECISION]**

A new built-in tool server `artifacts` (new `apps/core/src/tools/artifacts.ts`, added in
`apps/core/src/app.ts` next to `FilesServer`). Model-facing names come from `toolId`
(`apps/core/src/tools/host.ts`): `artifacts__create` and so on.

| Tool | Arguments | Result (short text) |
|---|---|---|
| `artifacts.create` | `title`, `type`, `text`, `language?` (for `code`) | `Created artifact art_… v1 "<title>"` |
| `artifacts.update` | `id`, then **either** `text` (full) **or** `replace: [{ old, new }]`; optional `title`, `baseVersion` | `Updated art_… to v3` |
| `artifacts.read` | `id`, `version?` | The text, with its version |
| `artifacts.list` | — | Ids, titles, types and versions of this chat |

- **Replace patch.** Each `old` must occur **exactly once** in the latest text. If one does not,
  nothing changes and the error names the entry. This keeps updates cheap in tokens.
- `baseVersion` is optional; when given and not the latest, the call fails with the latest number.
- A tool sees only the artifacts of its own chat (`CallContext.conversationId`).
- No model id appears anywhere. Tests use `"test-model"` with the mock provider.
- The tool descriptions are the only instruction. No new line in the system prompt in phase 1.

#### E.3.2 Risk class and approvals **[DECISION]**

`create` and `update`: `risk: "write"`, `selfApproval: true`. `read` and `list`: `risk: "read"`.

- The result: no approval card in any mode, and they also run in **Read-only**
  (`decidePermission` in `packages/protocol/src/permissions.ts` lets `selfApproval` calls
  through). A deny rule written by the user still stops them.
- Reason: an artifact is a form of answer. It writes no file, no model, no memory. Asking would
  train users to click Allow without reading.
- The safety is not in the approval. It is in the frame (section 5).
- The tools do not set `externalContent`: they only return text the run wrote itself.
- **Credential check.** `create` and `update` run `scanText` (`packages/protocol/src/scan.ts`).
  A `credential` finding refuses the call ("the text holds what looks like a key"). Other
  finding kinds are ignored, because `hidden_html` would flag every HTML page.

#### E.3.3 External agents (Claude Code, Codex over ACP) — phase 2

- **Hub tools** `artifact_create`, `artifact_update`, `artifact_read` are added to
  `HUB_TOOL_DEFS` (`apps/core/src/hub/tools.ts`). They call the same service. A Hub token acts
  only for its run's chat, as today.
- **"Open as artifact"** — a user action. A code block with language `html`, `svg`, `mermaid`,
  `markdown` or `csv` in **any** agent's answer gets a button. It calls the RPC `artifact.create`
  with `from.kind: "user"`. This works with agents that never heard of the tools.

#### E.3.4 Fenced blocks in plain answers **[DECISION]**

A fenced block does **not** become an artifact by itself. Reasons: no surprise panel while
reading, no second parser path for the security review, and `splitAnswer` / `splitBlocks` stay
as they are. The user's button (3.3) covers the need.

### E.4 Storage, versions and events

#### E.4.1 Where **[DECISION]**

SQLite, one new migration at the end of `MIGRATIONS` in `apps/core/src/db/database.ts`:

| Table | Columns |
|---|---|
| `artifact` | `id` (`art_` + ULID), `conversation_id` (FK, delete cascades), `project_id` (nullable), `title`, `type`, `language`, `latest_version`, `created_at`, `updated_at`, `deleted_at` |
| `artifact_version` | `artifact_id`, `version`, `text`, `bytes`, `sha256`, `created_at`, `run_id`, `event_id`, `author_kind`, `author_id`, `author_label` |

- Why not files in the data folder: one transaction with the event, deleted with the chat, same
  backup as the chat.
- **Per chat.** `project_id` is stored so a project-wide list can come later without a migration.
- A version row never changes. "Restore v2" makes a new version with the text of v2.

#### E.4.2 Events

Three new types in `EVENT_TYPES` (`packages/protocol/src/events.ts`): `artifact.created`,
`artifact.updated`, `artifact.deleted`. Payload: `{ artifactId, title, type, version, bytes,
sha256 }`. **No text**, like the change set events. `from` is the agent (or the user for "Open
as artifact" and delete); `causedBy` is the `tool.call`.

- **Replay and reload:** the UI builds cards from the events and loads text with
  `artifact.get { id, version }`. Version rows never change, so a replay shows the right text.
- **Run summary** (phase 2): `summarizeRun` gets `artifacts: { id, title, type, version,
  action }[]`; `RunSummaryCard.tsx` shows a row "Artifacts (N)".
- **Audit log** (phase 2, after the plan's T01 is merged; `audit.ts` is not on this branch):
  actions `artifact_created`, `artifact_updated`, `artifact_deleted`, `artifact_exported`.

#### E.4.3 Deleting

`artifact.delete { id }` is a user action at the PC. It sets `deleted_at` and empties `text` of
all versions. The events stay; the card shows "Deleted". Deleting the chat removes the rows.

**[ASSUMPTION]** The `tool.call` event of `create` / `update` still holds the text in `args`
(`apps/core/src/orchestrator/runner.ts` publishes `call.args`). Task A20 replaces it by a marker
if the model history allows it. Until then "Delete" hides the artifact but the chat's events
still hold the text.

#### E.4.4 Copy, save, export

| Action | Who | How | Approval |
|---|---|---|---|
| Copy | User | `copyText` / `copyRows` | None |
| Save as file | User | A download from a `Blob`, as `exportMarkdown` in `ChatView.tsx` does. Extensions: `.md`, `.csv`, `.svg`, `.mmd`, `.html`, or the language's own for `code` | None (the user picks the place) |
| Save as PDF (phase 2) | User | `markdown` only, through `documentPdf` (`apps/core/src/reports/docPdf.ts`) | None |
| Export to the project folder (phase 2) | Agent | New tool `artifacts.export { id, path }`: `risk: "write"`, `staged: true`, `fileWrite: { args: ["path"], undo: true }` — the same path as `files.write`, so it lands in the **change set** and the user reviews it | Change set review |

- An exported `.html` gets, as the first element of `<head>`, a `<meta http-equiv=
  "Content-Security-Policy">` with the frame's content rules (5.3), and the save dialog says:
  "An AI model wrote this page. It runs scripts when you open it in a browser."
- **Print:** not in phase 1. The frame has no `allow-modals`, so `print()` does nothing, and the
  app cannot print a frame of another origin. Save, then print from the browser or use the PDF.
- **Open in the browser: no button. [DECISION]** A browser tab gives the page a real address
  bar and the network. That is the phishing case in 5.6.

### E.5 Rendering and security

#### E.5.1 The threat and the rule

The app page holds the Core token (from `core_endpoint` / `core_status` in
`apps/desktop/src-tauri/src/lib.rs`). With it a script can apply Revit change sets, read keys
through tools, and change settings. The artifact text is written by a model that may have read a
poisoned PDF or web page (9.5 of `docs/architecture.md`).

**Rule: model-written markup is never parsed in the app's document.** Not as `innerHTML`, not
through a sanitizer, not as an `<img src>` of an SVG. In the app page, artifact text only ever
becomes a React text node (`code`, `csv`, View source). Everything else goes to the frame. So
one boundary holds all the risk, and one test set proves it.

#### E.5.2 The frame: two layers **[DECISION]**

```
App page (tauri origin, has the Core token)
 └─ <iframe sandbox="allow-scripts" allow="" referrerpolicy="no-referrer"
            src="http://127.0.0.1:<core port>/artifact-frame">      ← layer 1: the shell
      • static page from the Core, same bytes for everyone, no data, no token
      • opaque origin (no allow-same-origin, plus "sandbox" in its own CSP header)
      • gets the content by postMessage from the app
      └─ <iframe sandbox="allow-scripts" | sandbox="" srcdoc="…">   ← layer 2: the content
           • inherits the shell's CSP; a <meta> CSP makes it tighter per type
           • allow-scripts only for type html
```

- **Why a page from the Core and not `srcdoc` in the app:** a `srcdoc` frame inherits the
  **app's** CSP (`script-src 'self' 'wasm-unsafe-eval'`). Inline scripts of an `html` artifact
  would be blocked, and allowing them would mean `'unsafe-inline'` for the whole app. A page
  loaded from the network brings its own CSP. This is the pattern `ApsViewer.tsx` and
  `apps/core/src/aps/viewerPage.ts` already use (but that frame has `allow-same-origin`; this
  one must never have it).
- **Why two layers:** `connect-src` does not stop a page from **navigating itself**
  (`location = "http://…?data"`). The shell's CSP has `frame-src 'none'`, and a frame's
  navigations are checked against its parent's `frame-src`. So the content frame cannot go
  anywhere. The second gain: the shell keeps a heartbeat that the content cannot stop.
- **[ASSUMPTION]** WebView2 allows a `srcdoc` frame under `frame-src 'none'` (it is a local
  document, not a network load) and blocks every later navigation of it. Task A04 must prove
  this in a real WebView2 first. If it does not hold, the fall-back is one layer (the shell
  writes the content into itself) and A04 stops to ask.
- `sandbox` on the outer frame is exactly `allow-scripts`. Never `allow-same-origin`,
  `allow-forms`, `allow-popups`, `allow-modals`, `allow-downloads`, `allow-top-navigation*`.

#### E.5.3 The shell's headers (new `apps/core/src/artifacts/framePage.ts`)

```
content-security-policy:
  default-src 'none';
  script-src 'unsafe-inline' http://127.0.0.1:<port>/artifact-frame/;
  style-src 'unsafe-inline';
  img-src data: blob:;  font-src data:;  media-src data: blob:;
  connect-src 'none';  frame-src 'none';  child-src 'none';  worker-src 'none';
  object-src 'none';  base-uri 'none';  form-action 'none';
  frame-ancestors 'self' tauri://localhost http://tauri.localhost https://tauri.localhost
                  http://127.0.0.1:* http://localhost:*;
  sandbox allow-scripts
permissions-policy: camera=(), microphone=(), geolocation=(), clipboard-read=(),
                    clipboard-write=(), display-capture=(), usb=(), serial=(), bluetooth=()
x-content-type-options: nosniff      referrer-policy: no-referrer      cache-control: no-store
```

- `script-src` names the Core's own origin and path (the Core knows its port when it answers).
  `'self'` is not used, because the shell's origin is opaque. The path holds two files only:
  `shell.js` and, from A11, `mermaid.js`.
- The content frame gets a `<meta>` CSP as the first element of its `srcdoc`. For `markdown`,
  `svg` and the Mermaid result: `script-src 'none'` plus `sandbox=""`. For `html`: the inherited
  policy.
- The route is static and needs no token. It is served to local and remote callers. It never
  reads a query string and never returns artifact text.

#### E.5.4 Messages

| Direction | Message | Check |
|---|---|---|
| App → shell | `{ t3art: 1, kind: "render", type, html, scripts, theme }` | Shell reads it only when `event.source === window.parent` |
| Shell → app | `{ t3art: 1, kind: "ready" \| "beat" \| "size" \| "error", height?, text? }` | App reads it only when `event.source === frame.contentWindow`, and the shape passes a zod schema; `height` is clamped; `text` is shown as text |

The content frame can call `top.postMessage` itself. Its `source` is not the shell's window, so
the app drops it. No message from the frame ever triggers an RPC, a navigation or a clipboard
write. There is no "open link" message: **links in artifacts do not open**.

#### E.5.5 What each type goes through

| Type | Path |
|---|---|
| `markdown` | New pure function `markdownToHtml` (app side): escapes all text first, then adds a fixed set of tags. Raw HTML in the Markdown is shown as text. Links become `<span>` with the URL visible. Images only when the URL is `data:image/…`. The result goes to the frame, scripts off. Even a bug in this function lands in the sandbox. |
| `svg` | The text goes to the frame as is, scripts off. The app never draws it itself. |
| `mermaid` | The shell loads `mermaid.js` from the Core (bundled npm package, exact version, MIT, listed in the licences panel). It renders with `securityLevel: "strict"` and no HTML labels, then shows the SVG in the content frame, scripts off. Offline; no CDN. |
| `html` | The text goes to the content frame with `allow-scripts`. |
| `code`, `csv` | No frame. Text nodes in the app. |

Theme: the app sends a few colour and font values from `design/design-system/tokens.css`
(night or paper). The shell puts them into a base stylesheet as CSS variables, so `markdown`
looks like T3 Lattice and `html` pages may use `var(--t3-…)`. The frame cannot load the app's
fonts; it uses the system UI font. **[ASSUMPTION]** acceptable.

#### E.5.6 What can go wrong

| Attack | What stops it |
|---|---|
| Script reads the Core token or calls the Core | Opaque origin: no access to the parent, its storage or cookies. `connect-src 'none'`: no `fetch`, XHR, WebSocket, EventSource, beacon. The Core needs a token on every call anyway. |
| Script calls Tauri commands (`core_endpoint`, `secret_set`) | The frame is not the app's origin and `capabilities/default.json` lists no remote URL. **[ASSUMPTION]** Tauri 2 refuses app commands from such a frame; the probe in A13 proves it. Rule: never add `remote` to a capability; a test in A12 reads the file. |
| Data leaves by an image, font, CSS `url()`, prefetch, form, link, `window.open`, redirect, `<meta refresh>` | `default-src 'none'`, `img-src data: blob:`, `form-action 'none'`, no `allow-forms`, no `allow-popups`, `base-uri 'none'`, `frame-src 'none'` on the shell |
| A phishing page: "Your session ended. Enter your API key." | It can draw the form but cannot send what is typed. The app draws a fixed bar above every `html` artifact, outside the frame: agent name + "Written by an AI model. Not part of T3Lab. Do not type passwords or keys here." No `prompt()` / `alert()` (no `allow-modals`). No "Open in browser". |
| A page that looks like an approval card ("Click Allow") | Clicks stay inside the frame. Real approvals are only in `ApprovalsDock.tsx` and the chat; the frame never overlaps them (no full-window overlay; full screen keeps the app's title row and the warning bar). |
| Heavy script (endless loop, huge DOM) | The shell sends `beat` every second. Five missed beats: the app removes the frame and shows "The page stopped responding" with Reload. The frame exists only while the panel shows that artifact. A Stop button removes it at once. **[ASSUMPTION]** WebView2 runs the frame in its own process (other site than the app), so the app stays usable; A13 checks. |
| A secret copied into an artifact, then exported | `scanText` credential check at `create` / `update` (3.2) |
| The page changes after the user checked it | Versions never change; the panel shows the version number and the author of each |
| The saved `.html` opened in a browser | The `<meta>` CSP still blocks loads and forms. It can navigate the tab; the save dialog warns. Accepted. |

Settings (phase 1): one switch "Run scripts in HTML artifacts" (default on). Off means `html`
is shown with `sandbox=""`. An IT policy field for it is a later item.

#### E.5.7 App CSP and Tauri: what changes

| File | Change |
|---|---|
| `apps/desktop/src-tauri/tauri.conf.json` | **None.** `frame-src http://127.0.0.1:*` already allows the shell. `script-src` stays without `'unsafe-inline'`. No `blob:` or `data:` in `frame-src`. |
| `apps/desktop/src-tauri/capabilities/default.json` | **None.** No new permission, no `remote` block. |
| `apps/core/src/api/web.ts` (phone page) | Phase 2: add `frame-src 'self'` to `contentSecurityPolicy` to make it explicit. Nothing else. |
| `apps/core/src/api/server.ts` | One line that calls `serveArtifactFrame` before the token check, next to `serveViewerPage`. |

#### E.5.8 Phone web app

- Phase 1: the phone shows the card (title, type, version) and "View source" as text. No frame.
- Phase 2: the frame, from the same origin as the web app (still opaque through `sandbox`).
  `html` runs with scripts **off** on phones ("Scripts run on the PC only") until the probe
  (A13) passes on Safari and on Chrome for Android.
- Scopes (`packages/protocol/src/devices.ts`): `artifact.list` and `artifact.get` in `read`;
  `artifact.delete` and `artifact.create` in `DEVICE_NEVER_METHODS`.

#### E.5.9 How tests prove it

| Layer | What | Task |
|---|---|---|
| Unit (vitest) | The CSP string equals the text in 5.3, directive by directive. The outer `sandbox` attribute is exactly `allow-scripts`. The message handlers drop a wrong `source` and a wrong shape. `markdownToHtml` output has no tag outside the allowed set for 40 attack inputs. The shell route ignores query strings and answers the same bytes. | A04, A02, A08 |
| Security tests by another agent | Written from sections 5.2–5.6 only, **without reading** the code of A04 / A08. A list of attack artifacts (fixtures) and the expected refusal for each. Reads `tauri.conf.json` and `capabilities/default.json` and fails on `'unsafe-inline'` in `script-src`, on `blob:` / `data:` in `frame-src`, and on any `remote` block. | A12 |
| Real WebView probe | Settings → Diagnostics → "Artifact sandbox check". Loads a fixed probe page as an `html` artifact. It tries each attack of 5.6 and reports by the `error` message; the Core counts hits on a canary route (must be 0). Shows a pass/fail table. The owner runs it on Windows before a release, and on a phone for phase 2. | A13 |

Never weaken one of these tests to make a feature pass.

### E.6 UI

#### E.6.1 Where

`ChatView.tsx` already shows one side panel at a time inside `<main>`: `ChangeSetPanel`,
`SourcePanel`, `ContextPanel`. The new `ArtifactPanel` joins that slot. Order when several want
it: change set review, then artifact, then source, then context.

| Part | Behaviour |
|---|---|
| **Card in the chat** (new `ArtifactCard.tsx`) | Shown where the `artifacts__create` / `update` tool row is. Icon by type (codicon), title, type tag, "v3", agent name. Click opens the panel on that version. A deleted artifact shows a muted card. |
| **Panel** (new `ArtifactPanel.tsx`) | Opens by itself when an artifact is created (remembered switch, like `loadPanelOpen` in `core/chatPrefs.ts`). Close button and `Esc`. Width: 480 px default, the chat keeps at least 420 px; below that the panel covers the chat. Full screen button: the panel fills `<main>`; the title row and the warning bar stay. |
| **Head row** | Title · type tag · version switcher (`‹ v3 of 5 ›`, with author and time) · `Segmented` Preview / Source · Copy · Save · Delete (in a menu). |
| **Preview** | The frame (new `ArtifactFrame.tsx`) or the in-app view for `code` / `csv`. A skeleton while loading (`ViewSkeleton.tsx`). |
| **Source** | The text in `CodeBlock`. For an older version: a "Restore" button (makes a new version). |
| **Warning bar** | Only for `html`. One line, `--t3` warning colour, not dismissable. |

#### E.6.2 T3 Lattice

- Follow `DESIGN.md`: tile surface (`t3-tile`), 1 px lines, no shadow stack, labels in the
  condensed face, data in the mono face. Buttons are `t3-btn t3-btn--sm`.
- Light and dark: the app parts use tokens; the frame gets the theme values (5.5). The frame's
  background is the tile colour, so an empty frame is not a white flash in Night.
- Motion: the panel slides like the chats panel (`panel-anim`), under 260 ms.

#### E.6.3 Strings (namespace `artifact`, in `en.ts` and `vi.ts`)

| Key | English | Vietnamese |
|---|---|---|
| `artifact.open` | Open | Mở |
| `artifact.preview` / `.source` | Preview / Source | Xem trước / Mã nguồn |
| `artifact.version` | v{n} of {total} | v{n} / {total} |
| `artifact.save` | Save as file | Lưu thành file |
| `artifact.restore` | Restore this version | Khôi phục phiên bản này |
| `artifact.deleted` | Deleted | Đã xoá |
| `artifact.warn` | Written by an AI model. Not part of T3Lab. Do not type passwords or keys here. | Do mô hình AI viết. Không thuộc T3Lab. Đừng nhập mật khẩu hay khoá ở đây. |
| `artifact.stopped` | The page stopped responding. | Trang không còn phản hồi. |
| `artifact.linksOff` | Links in artifacts do not open. | Liên kết trong artifact không mở được. |

The word "Artifact" stays in Vietnamese **[DECISION NEEDED] QA5**; A09 adds it to
`apps/desktop/src/i18n/GLOSSARY.md`.

### E.7 Phases

| Phase | Content | Done when |
|---|---|---|
| **1 — small and safe** | Native agent tools; six types; SQLite store; events; panel, card, versions, source, copy, save from the UI; the frame; security tests and the probe | (a) "Make a door schedule as a table" gives a `csv` artifact that pastes into Excel. (b) "Change the title" gives v2 with a replace patch. (c) The probe passes on Windows: every attack row refused, canary 0. (d) STD checks pass. |
| **2 — everyone and out** | Hub tools for external agents; "Open as artifact"; `artifacts.export` through the change set; PDF for Markdown; phone view; run summary and audit rows; delete removes text from events | (a) Claude Code over ACP makes and updates an artifact. (b) An exported report waits in the change set. (c) The phone shows a Mermaid diagram. |
| **Later** | Project-wide artifact list; IT policy switch for scripts; share through the team folder; artifacts from pipelines and batches; drag to resize; React only if asked | — |

### E.8 Task list

Rules: Appendix B.7.1 (STD checks, hot files, API pattern of `ops.ts` +
`opsRpc.ts`, scopes for new RPCs, strings in both languages, no model ids). Wave 1 tasks put
their DOCS lines in the PR text; A14 writes them.

#### E.8.1 Overview

| Id | Title | Size | Tier | Depends on | Phase |
|---|---|---|---|---|---|
| A01 | Protocol: types, limits, patch, events | M | sonnet | — | 1 |
| A02 | Markdown to safe HTML (pure) | M | sonnet | — | 1 |
| A03 | CSV parser (pure) | S | haiku | — | 1 |
| A04 | Frame shell in the Core + WebView proof | M | opus/fable | — | 1 |
| A05 | Frame theme values (pure) | S | haiku | — | 1 |
| A06 | Core store, service and tool server | M | sonnet | A01 | 1 |
| A07 | RPC, route wiring and device scopes | M | sonnet | A04, A06 | 1 |
| A08 | `ArtifactFrame` component | M | sonnet | A01, A04, A05 | 1 |
| A09 | Panel and card components, strings | M | sonnet | A02, A03, A08 | 1 |
| A10 | Thread state and `ChatView` wiring | M | sonnet | A07, A09 | 1 |
| A11 | Mermaid in the frame | M | sonnet | A04, A08 | 1 |
| A12 | Security tests (another agent) | M | opus/fable | A04, A08 | 1 |
| A13 | Sandbox probe in Diagnostics | M | sonnet | A10, A12 | 1 |
| A14 | Docs sync for phase 1 | S | haiku | A01–A13 | 1 |
| A15 | Hub tools for external agents | M | sonnet | A06 | 2 |
| A16 | "Open as artifact" on code blocks | S | sonnet | A10 | 2 |
| A17 | Export: change set tool, PDF | M | sonnet | A06, A10 | 2 |
| A18 | Phone view | M | sonnet | A10, A13 | 2 |
| A19 | Run summary and audit rows | S | sonnet | A06, plan T01 | 2 |
| A20 | Delete removes text from stored tool calls | M | opus/fable | A06 | 2 |

#### E.8.2 Tasks

##### A01 — Protocol: types, limits, patch, events

- **Goal.** The shared contract. Pure code, no Core or UI change.
- **Files.** New `packages/protocol/src/artifacts.ts`, `artifacts.test.ts`. One line in
  `packages/protocol/src/index.ts`. Three entries in `EVENT_TYPES` in `events.ts`.
- **What to build.** `ARTIFACT_TYPES`, the limits of 2.3, `ARTIFACT_FRAME_ROUTE =
  "/artifact-frame"`, zod schemas for `Artifact`, `ArtifactVersionInfo`, the tool arguments
  (3.1), the event payload (4.2), the frame messages (5.4) and `ArtifactRequestSchemas` /
  `ArtifactResults` for `artifact.list`, `.get`, `.delete` (pattern of `ops.ts`; do **not**
  touch `api.ts`). `applyReplace(text, edits)` returns the new text or an error naming the
  entry that matched 0 or 2+ times. `artifactFileName(title, type, language?)`.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run artifacts`: a patch with one match
  works; 0 and 2 matches fail and change nothing; edits apply in order; 256 KB + 1 byte fails;
  Vietnamese title gives a safe file name. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `index.ts`, `events.ts`: no other A task (API hot file; plan tasks T01,
  T07 also add one line to `index.ts`).

##### A02 — Markdown to safe HTML (pure)

- **Goal.** Turn Markdown into HTML that holds only a fixed set of tags.
- **Files.** New `apps/desktop/src/core/artifactMarkdown.ts`, `artifactMarkdown.test.ts`.
- **What to build.** `markdownToHtml(md: string): string`. Escape `& < > " '` first. Then
  headings, paragraphs, lists, tables, fenced and inline code, bold, italic, rules, quotes.
  Links: `<span class="link">text (url)</span>`. Images: only `data:image/(png|jpeg|gif|webp)`.
  No attribute except `class` and that `src`. No dependency.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run artifactMarkdown`: a table and a
  nested list render; 40 attack strings (`<script>`, `<img onerror>`, `javascript:` links, SVG
  in data URLs, broken fences) give output with no tag or attribute outside the set (check with
  a regex over the output). Then STD.
- **Size / tier.** M / sonnet. **Depends on.** — **Files shared with.** None.

##### A03 — CSV parser (pure)

- **Goal.** CSV text to rows for `AnswerTable`.
- **Files.** New `apps/desktop/src/core/artifactCsv.ts`, `artifactCsv.test.ts`.
- **What to build.** `csvToRows(text, { maxRows, maxCols })` → `{ rows: string[][]; hiddenRows:
  number; hiddenCols: number }`. Quotes, doubled quotes, commas and line breaks inside quotes,
  CRLF, a leading BOM, `;` as separator when the first line has no comma.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run artifactCsv` with those cases and
  Vietnamese text. Then STD.
- **Size / tier.** S / haiku. **Depends on.** — **Files shared with.** None.

##### A04 — Frame shell in the Core + WebView proof

- **Goal.** The static shell page, its headers and its script; and proof that the two-layer
  frame works in WebView2.
- **Files.** New `apps/core/src/artifacts/framePage.ts`, `apps/core/test/artifactFrame.test.ts`.
  Not `server.ts` (A07 wires it).
- **What to build.** First a throw-away spike in a real WebView2 (`pnpm tauri dev` on Windows)
  for the **[ASSUMPTION]** in 5.2: `srcdoc` under `frame-src 'none'` loads; `location =`,
  `<meta refresh>` and a link click in it are blocked. Write the result in the PR. If it fails,
  stop and ask. Then: `artifactFrameCsp(origin)`, `ARTIFACT_FRAME_HEADERS`,
  `serveArtifactFrame(req, res)` (returns `true` when it answered; GET only; routes
  `/artifact-frame` and `/artifact-frame/shell.js`; ignores the query string). The shell script:
  reads `render` messages from `window.parent` only, builds the `srcdoc` (meta CSP first, base
  stylesheet with the theme values, then the content), sets `sandbox` by `scripts`, sends
  `ready`, `beat` every second and `size`. Until A01 is merged, keep the route text as a local
  constant with a comment; A07 swaps it for `ARTIFACT_FRAME_ROUTE`.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run artifactFrame`: the CSP has every
  directive of 5.3 and no other source; no `'self'`, no `*`, no `https:`; the headers are on
  both routes; POST is refused; the page text holds no token and no port other than its own.
  Then STD.
- **Size / tier.** M / opus/fable. **Depends on.** — **Files shared with.** None.

##### A05 — Frame theme values (pure)

- **Goal.** The colours and fonts the app sends to the frame.
- **Files.** New `apps/desktop/src/core/artifactTheme.ts`, `artifactTheme.test.ts`.
- **What to build.** `frameTheme(mode: "light" | "dark")` → a flat record of 10–14 values
  (background, text, muted text, line, accent, warning, table stripe, mono and UI font stacks),
  copied from `design/design-system/tokens.css`. `frameBaseCss(theme)` → a stylesheet string
  with them as CSS variables and plain rules for `body`, `table`, `code`, `h1`–`h3`. Every value
  is checked against `^[#a-zA-Z0-9 ,.()%'-]+$` so no value can close the style block.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run artifactTheme`: both modes give all
  keys; a value with `<` or `}` throws. Then STD.
- **Size / tier.** S / haiku. **Depends on.** — **Files shared with.** None.

##### A06 — Core store, service and tool server

- **Goal.** The native agent can create, update, read and list artifacts.
- **Files.** `apps/core/src/db/database.ts` (one migration at the end). New
  `apps/core/src/artifacts/store.ts`, `service.ts`, `apps/core/src/tools/artifacts.ts`,
  `apps/core/test/artifacts.test.ts`. `apps/core/src/app.ts` (`tools.add`, service wiring).
- **What to build.** Tables of 4.1. `ArtifactService`: `create`, `update` (full or
  `applyReplace`), `get`, `list`, `remove`; limits; the `scanText` credential check; version
  pruning at 50; one transaction per write; publishes the events of 4.2 on the bus. Tool server
  `artifacts` with the four tools and the risk flags of 3.2.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run artifacts`: create → event without
  text; update by patch → v2; a bad patch changes nothing; a key-like text is refused; another
  chat cannot read the artifact; a mock-provider run (`"test-model"`) in Read-only mode creates
  one without an approval event; a user deny rule stops it. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A01.
- **Files shared with.** `app.ts`: A07 (WIRE). `database.ts`: no A task.

##### A07 — RPC, route wiring and device scopes

- **Goal.** The UI can list, read and delete; the Core serves the shell.
- **Files.** New `apps/core/src/api/artifactsRpc.ts`, `apps/core/test/artifactsRpc.test.ts`.
  `packages/protocol/src/api.ts` (one import, one spread), `apps/core/src/api/server.ts`,
  `apps/core/src/app.ts`, `packages/protocol/src/devices.ts`.
- **What to build.** `artifact.list`, `artifact.get`, `artifact.delete` (pattern of
  `opsRpc.ts`). `serveArtifactFrame` in `server.ts` before the token check, for local and remote
  callers. Scopes as in 5.8; `artifact.delete` is desktop only.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run artifactsRpc v1Scopes`: a device with
  `read` lists and reads; it cannot delete; the CLI token cannot call any; the shell route
  answers without a token and with the headers. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A04, A06.
- **Files shared with.** `api.ts`, `server.ts`, `app.ts` (API, WIRE), `devices.ts`: A16, A17.

##### A08 — `ArtifactFrame` component

- **Goal.** The one React component that owns the frame.
- **Files.** New `apps/desktop/src/views/ArtifactFrame.tsx`, `ArtifactFrame.test.tsx`.
- **What to build.** Props: `origin` (the Core's, as `ApsViewer.tsx` gets it), `type`, `html`,
  `scripts`, `theme`. Renders the `<iframe>` of 5.2 with the exact attributes. Sends `render`
  after `ready`. Message handler with the checks of 5.4. Heartbeat: 5 missed beats → unmount,
  `onStopped()`. Height from `size`, clamped. A Stop action. No other file may create an
  artifact `<iframe>`.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run ArtifactFrame`: `sandbox` equals
  `allow-scripts`; `allow` is empty; a message from another window is dropped; a bad shape is
  dropped; no beat for 5 s unmounts the frame (fake timers). Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A01, A04, A05. **Files shared with.** None.

##### A09 — Panel and card components, strings

- **Goal.** The visible parts, not yet wired into the chat.
- **Files.** New `apps/desktop/src/views/ArtifactPanel.tsx`, `ArtifactCard.tsx`,
  `ArtifactPanel.test.tsx`. `apps/desktop/src/i18n/en.ts`, `vi.ts`, `GLOSSARY.md`,
  `apps/desktop/src/app.css`.
- **What to build.** Section 6. The panel takes the artifact, its version list, the loaded text
  and callbacks. Preview by type: `markdownToHtml` + frame; `csvToRows` + `AnswerTable`;
  `CodeBlock`; frame for `svg`, `html`; `mermaid` shows the source until A11. Save uses a `Blob`
  download and `artifactFileName`; `.html` gets the meta CSP and the warning text (4.4).
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run ArtifactPanel i18n`: each type picks
  the right view; the warning bar shows only for `html`; the version switcher calls back; the
  saved `.html` starts its head with the meta CSP. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A02, A03, A08.
- **Files shared with.** I18N: A13, A16, A17, A18. `app.css`: A13.

##### A10 — Thread state and `ChatView` wiring

- **Goal.** Artifacts appear in the chat and open in the panel.
- **Files.** `apps/desktop/src/core/thread.ts`, `thread.test.ts`,
  `apps/desktop/src/views/ChatView.tsx`, `apps/desktop/src/core/chatPrefs.ts`.
- **What to build.** The thread reducer keeps `artifacts` (id → title, type, versions, deleted)
  from the three events. `ChatView` shows `ArtifactCard` at the tool row, holds "which artifact
  and version is open", loads text with `artifact.get`, puts `ArtifactPanel` in the side slot
  (order of 6.1), opens it on `artifact.created` when the remembered switch is on.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run thread`: created, updated, deleted
  give the right state; a replay of stored events gives the same. Manual: the two phase 1
  examples of section 7. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A07, A09.
- **Files shared with.** `ChatView.tsx`, `thread.ts`: A16 (merge one at a time).

##### A11 — Mermaid in the frame

- **Goal.** `mermaid` artifacts draw offline.
- **Files.** `apps/core/package.json`, `pnpm-lock.yaml`, `apps/core/src/artifacts/framePage.ts`,
  `apps/core/test/artifactFrame.test.ts`, `ArtifactPanel.tsx`.
- **What to build.** Add the `mermaid` npm package at an exact version. Route
  `/artifact-frame/mermaid.js` streams its browser bundle. **[ASSUMPTION]** it can ship with the
  packaged Core the way `pdfjs-dist` does; read `docs/release.md` first and say in the PR how.
  The shell loads it only for a `mermaid` render, with `securityLevel: "strict"`, HTML labels
  off, then shows the SVG with `sandbox=""`. A parse error is sent as `error` text. Add the
  licence where `LicensesPanel.tsx` reads its list.
- **Checks.** Core test: the route answers with a script type and the frame headers. Manual in
  the app: a flowchart and a sequence diagram draw; a broken diagram shows the error text.
  Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A04, A08. **Files shared with.** `framePage.ts`,
  `ArtifactPanel.tsx`: after A04 and A09 are merged.

##### A12 — Security tests (another agent)

- **Goal.** An independent proof of section 5. **The agent must not be the one that wrote A04 or
  A08, and writes the tests from sections 5.2–5.6 before it reads their code.**
- **Files.** New `apps/core/test/artifactSecurity.test.ts`,
  `apps/desktop/src/views/ArtifactSecurity.test.tsx`, fixtures under
  `apps/core/test/fixtures/artifacts/`.
- **What to build.** (1) Config guards: parse `tauri.conf.json` and
  `capabilities/default.json`; fail on `'unsafe-inline'` or `'unsafe-eval'` in `script-src`, on
  `blob:` / `data:` / `*` in `frame-src`, on a `remote` key, on a window other than `main`.
  (2) Header guards: the parsed CSP of the shell allows no network source in any directive.
  (3) Source guard: no file under `apps/desktop/src` except `ArtifactFrame.tsx` and
  `ApsViewer.tsx` holds `<iframe`; none holds `dangerouslySetInnerHTML` or `innerHTML`.
  (4) 20 attack artifacts (one per row of 5.6, several variants) as fixtures with the expected
  outcome, used by A13's probe. (5) Message tests: a forged `render`, `size` with a huge height,
  an `error` with markup (must show as text).
- **Checks.** Both test files pass; each guard fails when the agent breaks the config on purpose
  (say so in the PR, then restore). Then STD.
- **Size / tier.** M / opus/fable. **Depends on.** A04, A08. **Files shared with.** None.

##### A13 — Sandbox probe in Diagnostics

- **Goal.** A check in the real WebView that a person can run.
- **Files.** `apps/desktop/src/views/DiagnosticsSettings.tsx`, new
  `apps/desktop/src/core/artifactProbe.ts` and test, `apps/core/src/artifacts/framePage.ts`
  (canary route), I18N, `docs/release.md` (one checklist line).
- **What to build.** A button "Artifact sandbox check". It renders the probe page (built from
  A12's fixtures) in `ArtifactFrame`. The probe tries: read `parent.document`, `localStorage`,
  `document.cookie`; `fetch`, WebSocket, image, form, `window.open`, `location =`, `top.location
  =` to the canary route `/artifact-frame/canary`; Tauri `invoke("core_endpoint")`; `prompt()`;
  clipboard; a 3-second busy loop. It reports each as blocked or not. The app asks the Core for
  the canary count (must be 0) and shows a table. No result is trusted from the frame alone: a
  row passes only when the frame says blocked **and** the canary saw nothing.
- **Checks.** Unit test of the result table logic. Manual on Windows: all rows pass; screenshot
  in the PR. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A10, A12. **Files shared with.** I18N,
  `framePage.ts`.

##### A14 — Docs sync for phase 1

- **Goal.** The docs say what was built.
- **Files.** `docs/architecture.md` (5.3 event table, 9.3 risk classes, 9.5, a new short section
  on artifacts), `ROADMAP.md` (status of A01–A13), `CHANGELOG.md`.
- **What to build.** Copy the facts from the merged PRs. No new decisions.
- **Checks.** Every file and function named exists (grep). Then STD.
- **Size / tier.** S / haiku. **Depends on.** A01–A13. **Files shared with.** DOCS.

##### A15 — Hub tools for external agents

- **Goal.** Claude Code and Codex over ACP make artifacts.
- **Files.** `apps/core/src/hub/tools.ts`, `apps/core/test/hub.test.ts`.
- **What to build.** `artifact_create`, `artifact_update`, `artifact_read` in `HUB_TOOL_DEFS`,
  calling `ArtifactService` for the token's active run and chat. Same limits and checks.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run hub`: a Hub token creates one in its
  chat; a call between runs is refused; the CLI token gains nothing. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A06. **Files shared with.** `hub/tools.ts`: plan
  tasks that add Hub tools.

##### A16 — "Open as artifact" on code blocks

- **Goal.** Any agent's fenced `html`, `svg`, `mermaid`, `markdown`, `csv` block can become an
  artifact by a click.
- **Files.** `apps/desktop/src/views/AnswerBlocks.tsx`, `ChatView.tsx`, `artifactsRpc.ts`,
  `packages/protocol/src/artifacts.ts`, `devices.ts`, I18N.
- **What to build.** RPC `artifact.create` (UI token only; `from.kind: "user"`). A button on
  `CodeBlock` for those languages.
- **Checks.** RPC test: a device and the CLI token are refused. Component test: the button shows
  only for the five languages. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** A10. **Files shared with.** `ChatView.tsx`, I18N.

##### A17 — Export: change set tool, PDF

- **Goal.** An artifact becomes a file in the project folder with review.
- **Files.** `apps/core/src/tools/artifacts.ts`, `artifactsRpc.ts`, `ArtifactPanel.tsx`, I18N,
  tests of each.
- **What to build.** Tool `artifacts.export { id, path }` with the flags of 4.4; it goes through
  `ctx.staging` / `ctx.undoWrite` exactly as `files.write` in `apps/core/src/tools/files.ts`.
  `.html` gets the meta CSP. RPC `artifact.exportPdf { id }` for `markdown` through
  `documentPdf`; the UI saves the bytes as a download.
- **Checks.** Core test: the export waits in the change set in Ask mode; a path outside the
  project is refused; a protected path is refused. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A06, A10. **Files shared with.** I18N, API.

##### A18 — Phone view

- **Goal.** A paired phone sees artifacts.
- **Files.** `apps/desktop/src/remote/RemoteChat.tsx`, `RemoteParts.tsx`,
  `apps/core/src/api/web.ts`, I18N, tests.
- **What to build.** The card and a full-screen view with `ArtifactFrame` (origin = the page's
  own). `html` with scripts off and the note of 5.8. `frame-src 'self'` in
  `contentSecurityPolicy`.
- **Checks.** `RemoteParts.test.tsx` cases; the probe (A13) run by hand on one iPhone and one
  Android phone, results in the PR. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A10, A13. **Files shared with.** I18N.

##### A19 — Run summary and audit rows

- **Goal.** Artifacts show in the run summary and the audit log.
- **Files.** `packages/protocol/src/runSummary.ts`, its test, `RunSummaryCard.tsx`; the plan's
  `audit.ts` when T01 is merged.
- **What to build.** As 4.2.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run runSummary audit`. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** A06, plan T01. **Files shared with.**
  `runSummary.ts` (plan T33).

##### A20 — Delete removes text from stored tool calls

- **Goal.** After Delete, the artifact text is not in the database any more.
- **Files.** `apps/core/src/orchestrator/runner.ts`, `apps/core/src/artifacts/service.ts`, tests.
- **What to build.** Read first how the model history is rebuilt from events. Then choose and
  write down: store `args.text` of `artifacts` calls as a marker `{ stored: "art_… v2", bytes }`
  from the start, or rewrite the events on delete. Stop and ask if the history needs the text.
- **Checks.** A test that greps the database file for a unique string after delete. Then STD.
- **Size / tier.** M / opus/fable. **Depends on.** A06. **Files shared with.** `runner.ts`
  (hot; one PR at a time).

#### E.8.3 Wave 1

Five tasks. No two touch the same file; none touches I18N, DOCS, `api.ts`, `app.ts` or
`server.ts`. `index.ts` and `events.ts` are touched by A01 only.

| Task | Tier | Why in wave 1 |
|---|---|---|
| **A01** Protocol: types, limits, patch, events | sonnet | Every other task imports it. |
| **A02** Markdown to safe HTML | sonnet | Pure, two new files, the longest test list. |
| **A03** CSV parser | haiku | Pure and small. |
| **A04** Frame shell + WebView proof | opus/fable | The security core; its spike can change the design, so it must be first. |
| **A05** Frame theme values | haiku | Pure and small. |

Then: A06 and A08 in parallel; A07 and A09; A10, A11, A12; A13; A14. **Hot files:**
`ChatView.tsx` and `thread.ts` (A10, A16), `framePage.ts` (A04, A11, A13), `ArtifactPanel.tsx`
(A09, A11, A17), I18N (A09, A13, A16, A17, A18), API / WIRE (A07, A16, A17). Merge those PRs one
at a time.

### E.9 Open questions for the owner

| # | Question | Recommended default |
|---|---|---|
| QA1 | May `html` artifacts run model-written JavaScript (inside the sandbox of section 5), or should phase 1 show HTML with scripts off? | **Run scripts**, with the Settings switch. Calculators and interactive charts need it, and the sandbox gives the script nothing to reach. |
| QA2 | Should the tools ask before making an artifact? | **No**, in every mode, also Read-only. It changes nothing outside the app. A deny rule still works. |
| QA3 | Is Mermaid worth about 3 MB more in the installer? | **Yes**, loaded only when a diagram is shown. If not, drop A11; `mermaid` artifacts then show their source with Copy. |
| QA4 | Artifacts per chat (this design), or one list per project from the start? | **Per chat** now; the project id is stored, so a project list is a later screen without a migration. |
| QA5 | The Vietnamese word: keep "Artifact", or a Vietnamese term (for example "Bản dựng")? | **Keep "Artifact"**: users know it from Claude. |
| QA6 | May a dev-only browser test tool (Playwright, about 120 MB on dev machines and CI, not in the installer) be added to run the probe in CI? | **Not now.** Unit tests in CI plus the Diagnostics probe by hand before each release. Add it when a release once ships a failed probe. |

## Appendix F — Claude.ai, ChatGPT and Gemini on the web, without their apps (T49, T50)

Asked by the owner on 2026-12-07: "connect to claude.ai, Gemini and ChatGPT on the web without
downloading the app". Today the Harness uses a plan (subscription) only by starting the vendor's
own program (Claude Code, Codex CLI), which the user must install.

### F.1 What the vendor terms allow

From `docs/architecture.md` 4.3 (vendor pages read on 2026-11-26 and 2026-12-02; not legal
advice). T49 checks each point again.

| Way | Claude | ChatGPT | Gemini |
|---|---|---|---|
| Sign in with the website account **inside the Harness**, so the Harness uses the plan as a model | ❌ Not allowed: third-party apps may not offer Claude.ai login or route requests through plan credentials | ⏸ Only through OpenAI's official "Sign in with ChatGPT" (open-source projects register themselves; commercial apps only as selected partners). Needs QW2 and a change to rule 1 of 4.3 → T50 | ❌ Not allowed: Google's terms forbid consumer sign-in through third-party software |
| Read the website's cookies or session from the browser | ❌ Never (rule 2 of 4.3) | ❌ Never | ❌ Never |
| An API key made on the vendor's website (no app to install) | ✅ Works today (Connections → Providers) | ✅ Works today | ✅ Works today (key from Google AI Studio) |
| The **website's chat uses the Harness tools as a connector** (remote MCP): the user chats on the website with their own plan, and the site calls the Harness's Revit, PDF and Excel tools | ✅ Custom connectors are a feature of claude.ai (to confirm in T49: plans, limits) | ✅ Connectors in ChatGPT developer mode (to confirm in T49) | Not verified |

### F.2 Plan

- **T49 (fable, design):** the connector route. The website's servers call the connector over the
  internet, so the Harness on the PC needs a public HTTPS address (a tunnel) and a sign-in (OAuth)
  that only the owner's website account passes. Read tools first; writes still wait for approval
  in the Harness (PC or phone) and land in a change set. The IT policy can turn it off. The design
  and its build tasks (W01, W02, …) will replace this section.
- **T50 (sonnet):** "Sign in with ChatGPT" in Connections, only after QW2 and OpenAI's registration.
- **Not planned:** Claude.ai or Gemini website sign-in inside the Harness, and anything that reads
  browser cookies or stored sign-in files.
