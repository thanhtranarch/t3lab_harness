# T3Lab Harness — Roadmap

**This folder is the only place for plans and progress.** It says what is done, what is being
built, what the owner must decide, and what comes next. Other docs describe how the product works.

| | |
|---|---|
| Updated | 2026-12-07 (wave 5) |
| Working branch | `claude/admiring-euler-cc4xux` (restarted from `main` after #45 merged) |
| Last release | 0.2.0 (2026-12-02), see [CHANGELOG.md](../CHANGELOG.md) |

## Files

Read this page first. Open another file only when you need it.

| File | What is in it |
|---|---|
| [tasks.md](tasks.md) | Every task in one table: status, branch / PR, where its card is |
| [decisions.md](decisions.md) | Questions for the owner: open (most urgent first) and answered |
| [done.md](done.md) | Done log, newest first |
| [a-product-status.md](a-product-status.md) | Appendix A — product status up to 2026-11-30, the first 18 steps, MVP / v1 / v2 scope |
| [b-bim-focus.md](b-bim-focus.md) | Appendix B — BIM focus plan, task rules (B.7.1), owner questions Q1–Q8 (B.9) |
| [b-task-cards.md](b-task-cards.md) | Appendix B.7.3 — task cards T01–T40 |
| [c-host-research.md](c-host-research.md) | Appendix C — SketchUp and Archicad (C.1), Tekla (C.2) |
| [d-welcome-project-menu.md](d-welcome-project-menu.md) | Appendix D — welcome screen and project menu (T43–T47) |
| [e-artifacts.md](e-artifacts.md) | Appendix E — artifacts as in Claude, cards A01–A20 (E.8.2) |
| [f-web-chats.md](f-web-chats.md) | Appendix F — claude.ai and ChatGPT use the Harness as a connector, cards W01–W12 (F.10.2) |
| [g-deploy.md](g-deploy.md) | Appendix G — install without admin and without download warnings, cards D01–D10 (G.6) |
| [h-providers.md](h-providers.md) | Appendix H — provider management as list and detail, cards P01–P06 (H.6) |
| [l-chatgpt-tunnel-cimd.md](l-chatgpt-tunnel-cimd.md) | Appendix L — research note W12: ChatGPT Secure MCP Tunnel, OpenAI egress ranges, CIMD; proposes W13–W15 |
| [../docs/user/](../docs/user/README.md) | User guide (how to use the app, one page per feature) — not a plan |
| [i-drawing-sets.md](i-drawing-sets.md) | Appendix I — drawing-set skills (overall, unit, toilet, staircase …), cards S01–S05 (I.5) |
| [j-scheduled-checks.md](j-scheduled-checks.md) | Appendix J — scheduled model checks that leave questions in one list (T34), cards J01–J08 (J.6) |
| [k-review-before-apply-hosts.md](k-review-before-apply-hosts.md) | Appendix K — review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla (T36): one contract with Revit, cards K01–K06 and host-repository items (K.6) |

"Appendix X.n" anywhere in the repo means section X.n of the file above that starts with that letter.

## Rules (keep each update small)

- **A task changes state:** edit its one row in [tasks.md](tasks.md); add one row to
  [done.md](done.md) when it is pushed or merged. Edit the area row below only if the area changes.
- **The owner answers a question:** move its row to "Answered" in [decisions.md](decisions.md).
- **New plan, design or research:** a new letter file here (`j-<topic>.md`) and one row in the
  Files table. Never a plan file under `docs/`.
- **Find, don't read everything:** search for an id (`grep -n "T07" roadmap/*.md`) and read only
  that card.
- These stay where they are, because they describe the product, not the plan:
  [docs/architecture.md](../docs/architecture.md), [docs/plugins-and-addins.md](../docs/plugins-and-addins.md),
  [docs/it-deployment.md](../docs/it-deployment.md), [docs/release.md](../docs/release.md),
  [README.md](../README.md), [DESIGN.md](../DESIGN.md). The dated reviews (`docs/review-*.md`)
  are background.

| Mark | Meaning |
|---|---|
| ✅ | Done and merged into `main` |
| 🟢 | Done, in a PR (waits for the owner's review) |
| 🔵 | Built and tested on a local branch, not pushed yet |
| 🟡 | Being built or written now |
| ⏸ | Blocked: waits for what the row names |
| ⬜ | Not started |
| ❄ | Frozen: kept in the code, no new work |
| ✖ | Dropped (the row names the decision) |

## Tóm tắt (tiếng Việt)

- **Mục tiêu:** T3Lab Harness là **một cổng (gateway)** cho 4 nhóm **CnS, ARC, MEP, Prefab**: dùng
  chung skills, phê duyệt (approval) và nhật ký (audit log); nối tới Revit, AutoCAD, Tekla,
  SketchUp, Archicad, PDF + Excel, Teams + tasks.
- **Trên `main`:** sản phẩm nền (release 0.2.0). Chi tiết: Phụ lục A.
- **Đã merge (#45):** subagents, check point trên site, welcome screen, project menu, và toàn bộ kế
  hoạch (folder `roadmap/` này).
- **Wave 1 đã merge hết:** audit log model #47, đọc Excel #48, 8 skill theo bộ môn #49, eval
  "disciplines" #50, ghi XLSX #51. Tiếp theo: T06 (docs), T10 (audit RPC), T19, T20 (Excel).
- **Bộ skill làm bộ bản vẽ (mới, Phụ lục I):** overall, unit (căn hộ), toilet, staircase, enlarged
  plan theo tên phòng, ceiling (RCP), door/window schedule. Lập bảng kế hoạch trước, chỉ tạo
  view/sheet khi người dùng đồng ý. Đã build xong 7 skill trên branch local (S01), chờ push thành PR. Section và mặt đứng nội thất cần thêm tool
  vào add-in Revit (S02, chờ QS2).
- **Web chats:** owner chọn **(a) connector**: claude.ai / ChatGPT gọi tool của Harness qua remote
  MCP. Thiết kế xong (Phụ lục F), 12 task W01–W12; W01 cần tài khoản thật của owner (QW3, QW4).
- **Deploy không cần admin:** installer per-user. Không ký code, không chi tiền (QX1), nên bản tải về vẫn
  có cảnh báo SmartScreen. Kênh miễn phí không cảnh báo: MSIX qua Microsoft Store (D09), winget (D08). Phụ lục G.
- **Quản lý provider kiểu danh sách + chi tiết:** thiết kế xong (Phụ lục H), P01–P06; P01–P06 đã
  xong và test trên branch local `claude/providers-list-detail`, chờ owner đồng ý push thành PR.
- **Artifacts giống Claude:** thiết kế xong (Phụ lục E), chờ QA1–QA6 rồi build A01–A05.
- **BIM programs:** cả 5 MCP (Revit, AutoCAD, Tekla, SketchUp, Archicad) đã release v1.0.0 và có trên `main` (#52, #53). Revit v1.0.0 có 67 tool nhưng chưa có review before apply (`preview_token`) → T12 vẫn chờ Q3.
- **Open source:** sẽ mở mã nguồn khi sản phẩm hoàn thiện (QW2); đến lúc đó repo vẫn private. T50 "Sign in with ChatGPT" và ký code miễn phí qua SignPath (QD8) chờ tới lúc mở.
- **Quyết định 2026-12-07:** không ký code, không chi tiền cho bất kỳ khoản nào (QX1); phần cần tiền bị loại bỏ. Các câu hỏi còn lại owner giao toàn quyền cho Claude, đã trả lời hết trong [decisions.md](decisions.md).

## Goal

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

One Harness runs on each PC, next to Revit. The teams share skills, checks and discipline profiles
through the Team sync folder (assumption; question Q2). Every program joins through the same host
contract (B.4.4).

## Status at a glance

| Area | Status | Tasks | Next |
|---|---|---|---|
| Base product: install, providers, chat, agents, knowledge, drawings, change sets, phone, IT policy, team sync | ✅ release 0.2.0 (Appendix A) | — | Owner tests on a real Windows PC with Revit |
| Subagents (`subagents_run`) | ✅ #45 | T41, T13 | T13 rule tests |
| Welcome screen, project menu | ✅ #45 · user guide page ✅ · ⬜ gaps vs T3 Code (D.3) | T43–T47, T54–T57 | Owner test on Windows; T54–T56 |
| Drawing sets (overall, unit, toilet, staircase …) | ✅ design (I) · 🔵 seven skills built | T53, S01–S05 | S01 as a PR (owner OK to push); QS1, QS2 |
| Disciplines (CnS, ARC, MEP, Prefab) | ✅ skills #49, evals #50 · ⬜ profiles | T03, T04, T07–T09 | T07 |
| Audit log | ✅ model #47 · ⬜ RPC, view, export | T01, T10, T11, T25 | T10 |
| Excel | ✅ read #48, XLSX writer #51 · ⬜ export tool, attachments | T02, T05, T19–T21 | T19, T20 |
| Approval | ✅ engine · ⏸ Revit writes need a release with `preview_token` | T12, T13, T26–T28 | Q3 |
| Revit | ✅ Revit MCP v1.0.0 pinned (67 tools, #52) · ⏸ review before apply | T12, S02 | Q3, QS2 |
| AutoCAD | ✅ CAD MCP v1.0.0 pinned (#52) · ⬜ review before apply | T36, L5 | — |
| Tekla | ✅ released, catalogue entry with install (#52) · ✅ research (C.2) · ⬜ skills | T37, T38, T40 | T40 |
| SketchUp, Archicad | ✅ released, catalogue entries with install (#53); research (C.1) | T39 | Skills per discipline (later) |
| PDF | ✅ | — | Revision compare (later) |
| Teams + tasks | ⬜ | T16–T18, T22–T24 | Q1 |
| Evals | ✅ 90 items (+12 discipline items, #50) · ⏸ no real runs yet | T04, T30, T35 | Q6 |
| Artifacts (as in Claude) | ✅ design (E) · ⬜ build | T48, A01–A20 | QA1–QA6, then A01–A05 |
| Web chats as a connector (claude.ai, ChatGPT) | ✅ API keys · ✅ connector design (F) · ⬜ build · ⏸ Sign in with ChatGPT until the open-source release | T49, W01–W12, T50 | W01 with the owner (QW3, QW4); W02, W04, W05 |
| Install without admin, no download warning | ✅ per-user installer · ✅ plan (G) · ⬜ signing | T51, D01–D10 | D01, D02; QD1–QD5 |
| Provider management: list and detail | ✅ design (H) · 🔵 P01–P06 built and tested on `claude/providers-list-detail` | T52, P01–P06 | One draft PR (owner OK to push) |
| Product site | ✅ check points (#45) · ❄ otherwise | T42 | — |

## Next steps, in order

Owner request (2026-12-07): **build every task in this roadmap, wave by wave, and keep this folder up to date.**
Each wave starts the tasks whose inputs are done or in a PR (stacked on that PR's branch). Tasks that wait for an
owner answer (⏸ Q…) or a Windows PC stay blocked and are listed below. Vercel builds are paused (T59).

| Wave | Tasks | Status |
|---|---|---|
| 1–4 (done) | P01–P06, S01, T06, T07, T10, T11, T13, T19, T20, T25, T40, A01–A03, A05, W02, W04, W05, D01, D02, T58 | 🟢 draft PRs #55–#72 |
| 5 (now) | A04 (code), T08, W03, A06, T16, T21, T26, T27, T30, T32, S05, T54–T56 | 🟡 being built |
| 6 | T09, T15, T17, T18, T22, T29, T33, A07, A15, A19, A20, W06, T28 | ⬜ after wave 5 |
| 7 | T14, T24, A08–A11, W07–W09, W13, T34, T35, T36 design notes | ⬜ |
| 9 | J01–J08, K01–K06, AC01, SU01, AR01, TK01 (from T34, T36) | ⬜ |
| 8 | A12–A14, A16–A18, W10, W11, W12, S04, T23, T24, T31, R01, S02, T60, D05, D08, D09, D10 | ⬜ |

**Decisions (2026-12-07):** QX1 — no code signing and no paid services; anything that needs money is removed
(D01–D03, D06 dropped; #67 closed). The owner gave Claude full authority on every other question; all are answered
in [decisions.md](decisions.md). New tasks: R01 (review before apply in the Revit add-in, answers Q3) and T60 (eval
questions, Q6). Unblocked: T23, T31, W10, S02, D04, D05, D07–D10.

**Still needs the owner (cannot be done by Claude):** a release of `t3lab_mcp-revit` after R01 and S02 (then T12,
S03); real claude.ai / ChatGPT accounts for W01; running the eval on a local model (T60); a clean Windows PC for D04,
D07 and the A04 WebView proof; `cargo test` for Rust changes; T50 waits for the open-source release.

## Phases

| Phase | Until | Goal | Done when (details in B.6) | Status |
|---|---|---|---|---|
| Now | 2026-12 | First run and project tools: welcome screen, project menu, artifacts phase 1, provider pages, drawing-set skills; plans for web chats and signed installs | T43–T47 merged (#45); T49, T51, T52, T53 written (done); artifacts phase 1; P01–P06; S01 | 🟡 |
| 1 | 2026-12-21 | "The gateway can show its work": audit log, Excel read and write, discipline profiles and skills, discipline evals, docs in line with the code; web connector read-only | (a) one day's audit log as CSV with every Revit write and its approval; (b) "read `doors.xlsx` …" works in a chat; (c) `pnpm eval:bim --check` passes with 90 items; (d) 2 real rows in `RESULTS.md` | 🟡 wave 1 merged (#47–#51); T06–T11 next |
| 2 | 2027-01-18 | "Four teams, one model, one task list": one agent per discipline, issues as tasks, Excel and Teams out, review guide, Labs switch, Tekla in the catalogue, signed releases | `/discipline-review` gives one issue list with a discipline on each row; 10 issues assigned, exported and posted in under 5 minutes; Revit 1.2.0 pinned and tested | ⬜ |
| 3 | later | "The gateway works while you sleep": scheduled checks that wait for answers, scenario evals, BCF import, project file, review before apply for AutoCAD, SketchUp, Archicad and Tekla | A nightly check leaves questions in one list by morning | ⬜ |
