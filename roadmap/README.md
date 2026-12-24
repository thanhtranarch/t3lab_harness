# T3Lab Harness — Roadmap

**This folder is the only place for plans and progress.** It says what is done, what is being
built, what the owner must decide, and what comes next. Other docs describe how the product works.

| | |
|---|---|
| Updated | 2026-12-11 (rows synced with merged PRs #118, #122, #125, #136; owner items left) |
| Working branch | none; work goes to short branches off `main`, one PR each |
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
| [m-app-features.md](m-app-features.md) | Appendix M — app features and UI after all waves: Inbox, BCF import, project file, prompt links, fixes, UI review (F01–F04, U01–U04) |
| [n-agent-teams.md](n-agent-teams.md) | Appendix N — agent teams: team map with a lead, lead runs the team, planner session (N01–N03); grid view N04 dropped (QN15) |
| [n-agent-teams-plan.md](n-agent-teams-plan.md) | Appendix N plan (NP) — build-ready design for N01–N04: routes (RPC, events, Hub tools, UI), flows and state machines, data model, safety rules, build tasks N01a–N04e with model tiers, open questions |
| [k-review-before-apply-hosts.md](k-review-before-apply-hosts.md) | Appendix K — review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla (T36): one contract with Revit, cards K01–K06 and host-repository items (K.6) |
| [v-install-update.md](v-install-update.md) | Appendix V — install from the command line and update with one button: GitHub Releases as host, release workflow, automatic update with Restart to update, install scripts (V01–V05) |
| [o-rust-perf.md](o-rust-perf.md) | Appendix O — Rust for speed: measured hot spots, verdict per area (TypeScript fix first; a WASM module only after a Windows test), integration options, build tasks O01–O15, open questions QO1–QO8; O.9 (2026-12-12): Go and Rust in the right places with a local model, O16–O19, QO9–QO11 |
| [r-cloudflare-web.md](r-cloudflare-web.md) | Appendix R — web preview and product site on Cloudflare (Workers + Static Assets); Vercel removed; facts checked in Cloudflare docs, cards CF01–CF06, owner questions QCF1–QCF3 |
| [x-revizto.md](x-revizto.md) | Appendix X — Revizto MCP server: OAuth sign-in for URL MCP servers, Revizto preset, `revizto-clash-plan` skill, issues with a Revizto source; cards RZ01–RZ04, questions QRZ1–QRZ2 |
| [y-bim-harness.md](y-bim-harness.md) | Appendix Y — BIM Harness: recipe replay without a model, preview for `send_code_to_revit`, Revit families made in chat from a maker's spec; cards BH01–BH10, questions QBH1–QBH7 |
| [p-teams.md](p-teams.md) | Appendix P — Microsoft Teams: what exists (T22–T24), checked facts, phases A–E (auto-post, ask from Teams via outgoing webhook, Teams app or Copilot Studio, SharePoint files, tab); cards TM01–TM10, questions QP1–QP5 |
| [z-family-in-chat.md](z-family-in-chat.md) | Appendix Z — create a Revit family in chat: family spec `t3lab.familyspec/1`, `family` artifact form, `$revit-family` skill, builder (spike script, then `build_family_from_spec`), check after apply; cards FM01–FM09, spike results per Revit version |
| [u-host-adapter.md](u-host-adapter.md) | Appendix U — one HostAdapter for every T3Lab host: `t3lab-host.json` descriptor in each MCP repository, `WireTransport` (Revit, AutoCAD, SketchUp, Tekla) and `McpTransport` (Archicad); cards HA01–HA05 |
| [s-design-language.md](s-design-language.md) | Appendix S — design language: light motion tokens, run shimmer, tool and approval cards, first run in the sidebar, connector catalogue in the main pane (DL01–DL05) |
| [q-local-model.md](q-local-model.md) | Appendix Q — free local model on a 32 GB laptop: built-in runtime (no extra app), model packs downloaded in stages at first run, models per hardware tier (iGPU included), hybrid routing, improve without training, then QLoRA; model slots (one small model per function) and a Vision pack for OCR; self-improving loop like Hermes Agent (Q.7.1); cards LM01–LM28, questions QLM1–QLM12 |
| [t-bim-knowledge.md](t-bim-knowledge.md) | Appendix T — construction and BIM knowledge: five layers (RAG text, rules, skills, glossaries, evals), rule format and engine, model health checks with a score, ISO 19650 as features (naming, status codes, CDE), IDS, Model Checker import, knowledge packs (Core BIM, ISO 19650, Vietnam, company); licence of every source; cards BK01–BK20, questions QBK1–QBK9 |
| [w-chat-ux.md](w-chat-ux.md) | Appendix W — leaner chat and several agents at once: audit of today's chat panel, slimmer composer, one status line, faster long chats, agent bar with modes (Ask each, Compare, Lead decides, Pipeline) in one thread with lanes (no grid, QN15), one approval queue, one writer per turn; cards CX01–CX18, questions QCX1–QCX8 |
| [ws-web-shell.md](ws-web-shell.md) | Appendix WS — web shell at `/app` (installable PWA) with a local Core: pairing link, web token for one origin, keys through the Core to the OS keychain, Reload and Update now notices, Shell as a background Core host; cards WS01–WS07, decision QV7 |
| [ab-bim-assistant.md](ab-bim-assistant.md) | Appendix AB — BIM project assistant and task manager inside the Harness tabs, with the company Microsoft 365 account (owner 2026-12-17, AB.2.11; the separate PWA, own domain and cloud part are dropped): task cards and updates by zone (building, level, area × discipline) from the project folder, Outlook, Teams, Zalo (official routes only), Revizto, ACC and PM apps; ranking with a reason, daily brief and zone digest; own domain from the same repo (AB.2.3); cards BA01–BA45, questions QBA1–QBA14 |
| [ac-harness2.md](ac-harness2.md) | Appendix AC — Harness² (Google Research, 2026): frozen model, editable harness, Propose–Probe–Compose per task and a lesson library; verdict (port the method into Improve, not the Python code), safety rules for probes, cards HX01–HX11, questions QHX1–QHX5 |
| [ad-desktop-control.md](ad-desktop-control.md) | Appendix AD — desktop control on Windows, from Freefall (MIT): an agent sees the screen and uses the mouse and keyboard; dry run, Esc twice, one approval per session, IT policy; cards DC01–DC08 |
| [ae-less-text.md](ae-less-text.md) | Appendix AE — less text, buttons first, set up with one click: review of the UI text, rules, cards UX01–UX07 |
| [af-fewer-steps.md](af-fewer-steps.md) | Appendix AF — fewer steps in daily work: review by clicks and typing, rules, cards FS01–FS12 in three waves |
| [ag-one-mcp-repo.md](ag-one-mcp-repo.md) | Appendix AG — one repository, one installer and one server for the five T3Lab MCPs, usable without the Harness, and the set-up of each AI app: measurements, a trial, cards MR01–MR08, questions QMR1–QMR3 |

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
- **Ngày 2026-12-08:** mọi task Claude làm được đã build xong và **đã merge vào `main`** (PR gộp #63 và
  [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114); QX2: một PR cho cả harness). Vercel đã bỏ hẳn (2026-12-09); web chạy trên Cloudflare (Appendix R).
- **Add-in:** owner đã merge review before apply cho cả 5 add-in (Revit #9, CAD #15, SketchUp #3, Archicad #3,
  Tekla #2) và tạo section / mặt đứng nội thất trong Revit (#8). Release v1.0.0 của các add-in đã được đăng lại với code mới; K06 xong trong #114.
- **Còn chờ owner:** test review before apply trong từng phần mềm, test trên Windows thật (A04, A13 WebView2, D04, D11), `cargo test` trên Windows (trên Linux đã qua 69/69),
  tài khoản claude.ai / ChatGPT thật (W01), chạy thử artifact trên iPhone và Android (A18), Microsoft Store (D14).
  T50 chờ mở mã nguồn.
- **Không ký code, không chi tiền** (QX1); phần cần tiền đã bỏ. Web host: Cloudflare Workers free plan (Appendix R); Vercel đã bỏ.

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
| Subagents, welcome screen, project menu | ✅ #45 | T41, T43–T47, T54–T56 | Owner test on Windows |
| User guide (`docs/user/`) | ✅ 15 pages (#114) | T57 | A page with each new feature |
| Drawing sets (overall, unit, toilet, staircase …) | ✅ skills; ✅ Revit sections / elevations / callouts (t3lab_mcp-revit#8) | T53, S01–S05 | Revit release, then a Revit test |
| Disciplines, profiles, evals | ✅ | T03, T04, T07–T09, T30, T35, T60 | Owner: a real eval run (T60) |
| Audit log, Excel, approval, issues, Teams + tasks | ✅ (#63) | T01, T02, T05, T10–T29, T31–T33 | Owner test on Windows |
| Review before apply in the hosts | ✅ Harness side (#63); ✅ add-ins merged (Revit #9, CAD #15, SketchUp #3, Archicad #3, Tekla #2) | T12, T36, K01–K06, R01, AC01, SU01, AR01, TK01 | ✅ K06 (#114); owner tests in each host |
| Artifacts (as in Claude) | ✅ A01–A20 (#63, #114) | A01–A20 | Owner: WebView2 probe on Windows, phone probe |
| Web chats as a connector (claude.ai, ChatGPT, Gemini) | ✅ W02–W13, W15 · ✖ W16 | W01–W16, T49, T50 | ⏸ W01 owner accounts; T50 at the open-source release |
| Scheduled checks | ✅ J01–J08 | J01–J08, T34 | Owner test on Windows |
| Install without admin, no download warning | ✅ per-user installer, winget, free channels · ✖ paid signing (QX1) | D01–D14 | ⏸ D04, D11 on a clean Windows PC; D14 Store |
| Provider management: list and detail | ✅ | P01–P06 | — |
| Product site | ✅ check points · ❄ otherwise · Vercel removed, Cloudflare config in repo (CF01–CF04) | T42, T59, CF01–CF06 | ⏸ CF05 owner: connect the repo in Cloudflare |

## Next steps, in order

Owner request (2026-12-07): **build every task in this roadmap, wave by wave, and keep this folder up to date.**
All waves are built. Everything Claude can do is merged (#63) or in the one draft PR #114 (QX2).

| Wave | Tasks | Status |
|---|---|---|
| 1–7 | P, S, T, A01–A12, A15, A19, A20, W02–W09, W12, W13, W15, J01–J06, K01–K05, D05, D08–D10 | ✅ merged in #63 |
| 8–9 | A04, A13, A14, A16–A18, J07, J08, W10, W11, K06 | ✅ merged in #114 |
| Host repos | R01, S02, AC01, SU01, AR01, TK01 | ✅ merged by the owner in the add-in repositories |
| Last | T57, T59 | ✅ merged in #114; Vercel builds back on |
| 10 | F01–F04, U01–U04 (Appendix M), T50 (off); Store install D10–D14 on hold (owner) | ✅ main (#116) |
| 11 | U06–U08 (Appendix M); agent teams N01–N03 + phone team view (Appendix N; Grid dropped, QN15) | ✅ main (#117, #118) |
| 12 | BIM assistant BA03–BA09, BA27; hosts HA03–HA05; knowledge BK01–BK05, BK09, BK13, BK18, BK20; local model LM01, LM04, LM06, LM07, LM10, LM16, LM24–LM26; chat CX01, CX03, CX06, CX19; BH03, BH04, BH07, TM03, TM04, TM09, U05, O16 | ✅ main (#164) |

**Still needs the owner (cannot be done by Claude):** a test of the new previews in each host; real claude.ai /
ChatGPT accounts (W01); a clean Windows PC for D04, D11 and the WebView2 probes (A04, A13); one iPhone and one
Android phone for the A18 probe; `cargo test` on Windows (Linux run: 69/69 pass, 2026-12-08); the Microsoft Store listing (D14); a real eval run
(T60). T50 waits for the open-source release.

## Phases

| Phase | Until | Goal | Done when (details in B.6) | Status |
|---|---|---|---|---|
| Now | 2026-12 | First run and project tools: welcome screen, project menu, artifacts phase 1, provider pages, drawing-set skills; plans for web chats and signed installs | T43–T47 merged (#45); T49, T51, T52, T53 written (done); artifacts phase 1; P01–P06; S01 | 🟡 |
| 1 | 2026-12-21 | "The gateway can show its work": audit log, Excel read and write, discipline profiles and skills, discipline evals, docs in line with the code; web connector read-only | (a) one day's audit log as CSV with every Revit write and its approval; (b) "read `doors.xlsx` …" works in a chat; (c) `pnpm eval:bim --check` passes with 90 items; (d) 2 real rows in `RESULTS.md` | 🟡 wave 1 merged (#47–#51); T06–T11 next |
| 2 | 2027-01-18 | "Four teams, one model, one task list": one agent per discipline, issues as tasks, Excel and Teams out, review guide, Labs switch, Tekla in the catalogue, signed releases | `/discipline-review` gives one issue list with a discipline on each row; 10 issues assigned, exported and posted in under 5 minutes; Revit 1.2.0 pinned and tested | ⬜ |
| 3 | later | "The gateway works while you sleep": scheduled checks that wait for answers, scenario evals, BCF import, project file, review before apply for AutoCAD, SketchUp, Archicad and Tekla | A nightly check leaves questions in one list by morning | ⬜ |
