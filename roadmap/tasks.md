# Tasks

One row per task. **To change a status, edit only that row** (and add a line to [done.md](done.md)
when the work is pushed or merged). Marks: see [README.md](README.md). Card = where the full task
is written. "SUB" = PR #45 (`subagents_run`) is merged. Tiers: haiku = mechanical, sonnet = normal
feature work, opus/fable = design-heavy.

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T01 | Audit log model (pure) | 1 | sonnet | — | ✅ | [#47](https://github.com/thanhtranarch/t3lab_harness/pull/47) | [B.7.3](b-task-cards.md) |
| T02 | Excel read tool | 1 | sonnet | — | ✅ | [#48](https://github.com/thanhtranarch/t3lab_harness/pull/48) | [B.7.3](b-task-cards.md) |
| T03 | Built-in skills per discipline | 1 | sonnet | — | ✅ | [#49](https://github.com/thanhtranarch/t3lab_harness/pull/49) | [B.7.3](b-task-cards.md) |
| T04 | Eval group "disciplines" | 1 | sonnet | — | ✅ | [#50](https://github.com/thanhtranarch/t3lab_harness/pull/50) | [B.7.3](b-task-cards.md) |
| T05 | XLSX writer (pure) | 1 | sonnet | — | ✅ | [#51](https://github.com/thanhtranarch/t3lab_harness/pull/51) | [B.7.3](b-task-cards.md) |
| T06 | Docs sync after wave 1 | 1 | haiku | T01–T05 merged | 🟢 | `claude/bim-t06-docs-sync`, [#57](https://github.com/thanhtranarch/t3lab_harness/pull/57) | [B.7.3](b-task-cards.md) |
| T07 | Discipline profile schema | 1 | sonnet | — | 🟢 | `claude/bim-t07-discipline-schema`, [#64](https://github.com/thanhtranarch/t3lab_harness/pull/64) | [B.7.3](b-task-cards.md) |
| T08 | Discipline store, RPC, "make agents" | 1 | sonnet | T07 | 🟢 | `claude/bim-t08-discipline-store`, [#78](https://github.com/thanhtranarch/t3lab_harness/pull/78) | [B.7.3](b-task-cards.md) |
| T09 | Disciplines tab in Builder | 1 | sonnet | T08 | 🟢 | `claude/bim-t09-t15-disciplines-ui`, [#93](https://github.com/thanhtranarch/t3lab_harness/pull/93) | [B.7.3](b-task-cards.md) |
| T10 | Audit RPC in the Core | 1 | sonnet | T01 | 🟢 | `claude/bim-t10-audit-rpc`, [#60](https://github.com/thanhtranarch/t3lab_harness/pull/60) | [B.7.3](b-task-cards.md) |
| T11 | Audit log view and CSV export | 1 | sonnet | T10 | 🟢 | `claude/bim-t11-audit-view`, [#65](https://github.com/thanhtranarch/t3lab_harness/pull/65) (on #60) | [B.7.3](b-task-cards.md) |
| T12 | Pin a Revit MCP release with review before apply (`preview_token`) | 1 | haiku | R01, owner release | 🟢 | `claude/bim-t12-review-before-apply`, [#101](https://github.com/thanhtranarch/t3lab_harness/pull/101) | [B.7.3](b-task-cards.md) |
| T13 | Rule tests for `subagents_run` | 1 | sonnet | SUB | 🟢 | `claude/bim-t13-subagent-rules`, [#59](https://github.com/thanhtranarch/t3lab_harness/pull/59) | [B.7.3](b-task-cards.md) |
| T14 | `/discipline-review` skill | 2 | sonnet | SUB, T03, T08, T17 | 🟢 | `claude/bim-t14-discipline-review`, [#105](https://github.com/thanhtranarch/t3lab_harness/pull/105) | [B.7.3](b-task-cards.md) |
| T15 | Discipline badge and group in the agent lists | 2 | sonnet | SUB, T08 | 🟢 | `claude/bim-t09-t15-disciplines-ui`, [#93](https://github.com/thanhtranarch/t3lab_harness/pull/93) | [B.7.3](b-task-cards.md) |
| T16 | Issues as tasks: fields and `issues.update` | 2 | sonnet | — | 🟢 | `claude/bim-t16-issues-tasks`, [#76](https://github.com/thanhtranarch/t3lab_harness/pull/76) | [B.7.3](b-task-cards.md) |
| T17 | `issues.add` tool for agents | 2 | sonnet | T16 | 🟢 | `claude/bim-t17-t18-issues-tool-board`, [#92](https://github.com/thanhtranarch/t3lab_harness/pull/92) | [B.7.3](b-task-cards.md) |
| T18 | Issues board view | 2 | sonnet | T16 | 🟢 | `claude/bim-t17-t18-issues-tool-board`, [#92](https://github.com/thanhtranarch/t3lab_harness/pull/92) | [B.7.3](b-task-cards.md) |
| T19 | Excel export tool and report format | 2 | sonnet | T05 | 🟢 | `claude/bim-t19-excel-export`, [#61](https://github.com/thanhtranarch/t3lab_harness/pull/61) | [B.7.3](b-task-cards.md) |
| T20 | Skill "Excel → Revit parameters" | 2 | sonnet | T02 | 🟢 | `claude/bim-t20-excel-to-revit`, [#58](https://github.com/thanhtranarch/t3lab_harness/pull/58) (on #56) | [B.7.3](b-task-cards.md) |
| T21 | XLSX and DOCX as chat attachments | 2 | sonnet | — | 🟢 | `claude/bim-t21-office-attachments`, [#79](https://github.com/thanhtranarch/t3lab_harness/pull/79) | [B.7.3](b-task-cards.md) |
| T22 | Teams card builder (pure) | 2 | sonnet | T16 | 🟢 | `claude/bim-t22-t24-teams`, [#102](https://github.com/thanhtranarch/t3lab_harness/pull/102) | [B.7.3](b-task-cards.md) |
| T23 | Teams webhook sender and settings | 2 | sonnet | T22 | 🟢 | `claude/bim-t22-t24-teams`, [#102](https://github.com/thanhtranarch/t3lab_harness/pull/102) | [B.7.3](b-task-cards.md) |
| T24 | Teams in the UI | 2 | sonnet | T23 | 🟢 | `claude/bim-t22-t24-teams`, [#102](https://github.com/thanhtranarch/t3lab_harness/pull/102) | [B.7.3](b-task-cards.md) |
| T25 | Who on events: device and Windows user | 2 | sonnet | SUB, T01 | 🟢 | `claude/bim-t25-who-on-events`, [#62](https://github.com/thanhtranarch/t3lab_harness/pull/62) (on #60) | [B.7.3](b-task-cards.md) |
| T26 | Overlap of open change sets | 2 | sonnet | — | 🟢 | `claude/bim-t26-t27-changeset-review`, [#83](https://github.com/thanhtranarch/t3lab_harness/pull/83) | [B.7.3](b-task-cards.md) |
| T27 | Review guide for change sets (pure) | 2 | sonnet | — | 🟢 | `claude/bim-t26-t27-changeset-review`, [#83](https://github.com/thanhtranarch/t3lab_harness/pull/83) | [B.7.3](b-task-cards.md) |
| T28 | Review guide in the Revit change set panel | 2 | sonnet | T27 | 🟢 | `claude/bim-t28-review-guide-panel`, [#90](https://github.com/thanhtranarch/t3lab_harness/pull/90) | [B.7.3](b-task-cards.md) |
| T29 | Discipline check packs in project checks | 2 | sonnet | T07 | 🟢 | `claude/bim-t29-t33-checks-summary`, [#89](https://github.com/thanhtranarch/t3lab_harness/pull/89) | [B.7.3](b-task-cards.md) |
| T30 | Eval baseline compare | 2 | sonnet | — | 🟢 | `claude/bim-t30-eval-baseline`, [#73](https://github.com/thanhtranarch/t3lab_harness/pull/73) | [B.7.3](b-task-cards.md) |
| T31 | Labs switch for non-BIM screens | 2 | sonnet | — | 🟢 | `claude/bim-t31-labs-switch`, [#81](https://github.com/thanhtranarch/t3lab_harness/pull/81) | [B.7.3](b-task-cards.md) |
| T32 | Tool rows in chat: all / failed / none | 2 | sonnet | — | 🟢 | `claude/bim-t32-tool-rows`, [#75](https://github.com/thanhtranarch/t3lab_harness/pull/75) | [B.7.3](b-task-cards.md) |
| T33 | Run summary: naming checks and discipline | 2 | sonnet | SUB, T08 | 🟢 | `claude/bim-t29-t33-checks-summary`, [#89](https://github.com/thanhtranarch/t3lab_harness/pull/89) | [B.7.3](b-task-cards.md) |
| T34 | Design: scheduled model checks with questions | 3 | opus/fable | — | 🟢 | `claude/design-t34-t36`, [#87](https://github.com/thanhtranarch/t3lab_harness/pull/87) | [B.7.3](b-task-cards.md) |
| T35 | Scenario eval harness on the fake Revit add-in | 3 | opus/fable | — | 🟢 | `claude/bim-t35-scenario-evals`, [#96](https://github.com/thanhtranarch/t3lab_harness/pull/96) | [B.7.3](b-task-cards.md) |
| T36 | Design: review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla | 3 | opus/fable | T38 (done) | 🟢 | `claude/design-t34-t36`, [#87](https://github.com/thanhtranarch/t3lab_harness/pull/87) | [B.7.3](b-task-cards.md) |
| T37 | Tekla in the host lists (planned entry, drawing rule) | 2 | sonnet | — | ✅ | [#46](https://github.com/thanhtranarch/t3lab_harness/pull/46) | [B.7.3](b-task-cards.md) |
| T38 | Research note: Tekla Open API | 1 | sonnet | — | ✅ Appendix C.2 | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [B.7.3](b-task-cards.md) |
| T39 | Pin the first SketchUp and Archicad releases | 2 | sonnet | owner releases | ✅ released entries with install commands (no SHA pin; the lock covers Revit and AutoCAD only) | #53 | [B.7.3](b-task-cards.md) |
| T40 | Built-in Tekla skills for CnS and Prefab | 3 | sonnet | T03, a Tekla release | 🟢 | `claude/bim-t40-tekla-skills`, [#68](https://github.com/thanhtranarch/t3lab_harness/pull/68) | [B.7.3](b-task-cards.md) |
| T41 | Hub tool `subagents_run` and its chat row | — | — | — | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | Appendix A.1, row "Subagents" |
| T42 | Site: three check points under the hero | — | — | — | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | — |
| T43 | Welcome screen: Core (`project.discover`, `hostName`, `welcomeDone`) | Now | sonnet | — | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.1](d-welcome-project-menu.md) |
| T44 | Welcome screen: UI | Now | sonnet | T43 | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.1](d-welcome-project-menu.md) |
| T45 | Project menu: protocol types | Now | — | — | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.2](d-welcome-project-menu.md) |
| T46 | Project menu: Core RPCs | Now | sonnet | T45 | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.2](d-welcome-project-menu.md) |
| T47 | Project menu: UI | Now | sonnet | T45 | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.2](d-welcome-project-menu.md) |
| T48 | Artifacts: design and task list | Now | fable | — | ✅ Appendix E | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [E](e-artifacts.md) |
| T49 | Design: Harness as a connector for web chats (claude.ai, ChatGPT, Gemini) | Now | fable | — | ✅ Appendix F | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [F](f-web-chats.md) |
| T50 | "Sign in with ChatGPT" in Connections (OpenAI's official route) | 2 | sonnet | open-source release, OpenAI registration | ⏸ open-source release | — | [F](f-web-chats.md) |
| T51 | Plan: install without admin rights and without download warnings (study T3 Code) | Now | fable | — | ✅ Appendix G | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [G](g-deploy.md) |
| T52 | Design: provider management as list and detail (Providers and Agents) | Now | fable | — | ✅ Appendix H | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [H](h-providers.md) |
| T54 | Welcome page: **Open sign-in page** button per agent (opens the vendor page only) | Now | sonnet | — | 🟢 | `claude/welcome-t54-t56`, [#85](https://github.com/thanhtranarch/t3lab_harness/pull/85) | [D.3](d-welcome-project-menu.md) |
| T55 | Welcome page: **Install all** for the agents T3Lab can install | Now | sonnet | — | 🟢 | `claude/welcome-t54-t56`, [#85](https://github.com/thanhtranarch/t3lab_harness/pull/85) | [D.3](d-welcome-project-menu.md) |
| T56 | Welcome page: `t3lab` CLI on PATH, **Add to PATH** per user | Now | sonnet | — | 🟢 | `claude/welcome-t54-t56`, [#85](https://github.com/thanhtranarch/t3lab_harness/pull/85) | [D.3](d-welcome-project-menu.md) |
| T57 | User guide (`docs/user/`): Welcome page, then one page per feature as it ships | Now | haiku / sonnet | — | 🟡 1 page | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [docs/user/README.md](../docs/user/README.md) |
| T58 | Install the newest MCP release by default (QM1): latest + GitHub digest; the lock only as offline fallback | Now | sonnet | — | 🟢 | `claude/mcp-latest-release`, [#72](https://github.com/thanhtranarch/t3lab_harness/pull/72) | [QM1](decisions.md) |
| T59 | Vercel builds paused (`git.deploymentEnabled: false` in `apps/desktop/vercel.json`); remove it when all tasks are done | Now | haiku | all open tasks | ⏸ all tasks | `claude/admiring-euler-cc4xux` | owner request 2026-12-07 |
| R01 | Revit add-in: review before apply (`preview_token`) on the write tools (in `t3lab_mcp-revit`) | 1 | opus/fable | — | 🟢 (needs a Revit test + release) | `claude/revit-r01-preview-token`, [t3lab_mcp-revit#9](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/9) | [Q3](decisions.md) |
| T60 | Draft 10 real BIM questions for `pnpm eval:bim`; the owner runs them on a local model (Q6) | 1 | sonnet + owner | — | 🟢 | `claude/bim-t60-eval-questions`, [#82](https://github.com/thanhtranarch/t3lab_harness/pull/82) | [Q6](decisions.md) |
| J01 | Schedule and question model (pure) | 3 | sonnet | — | 🟢 | `claude/sched-j01-model`, [#99](https://github.com/thanhtranarch/t3lab_harness/pull/99) | [J](j-scheduled-checks.md) |
| J02 | Schedule and question store | 3 | sonnet | J01 | 🟢 | `claude/sched-j02-store`, [#106](https://github.com/thanhtranarch/t3lab_harness/pull/106) | [J](j-scheduled-checks.md) |
| J03 | Schedule service: timer, preconditions, catch-up, tray | 3 | opus/fable | J02 | 🔵 | `claude/sched-j03-service`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); Rust not compiled | [J](j-scheduled-checks.md) |
| J04 | Scheduled run: read-only tool set, `ask_later`, lane `auto` | 3 | opus/fable | J02 | 🟢 | `claude/sched-j04-run`, [#112](https://github.com/thanhtranarch/t3lab_harness/pull/112) | [J](j-scheduled-checks.md) |
| J05 | Checks step without a model | 3 | sonnet | J02, T29 | 🟢 | `claude/sched-j05-checks`, [#113](https://github.com/thanhtranarch/t3lab_harness/pull/113) | [J](j-scheduled-checks.md) |
| J06 | Answers and follow-up runs, RPC and scopes | 3 | sonnet | J04, T25 | 🔵 | `claude/sched-j06-answers`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [J](j-scheduled-checks.md) |
| J07 | Schedules editor and "Needs you" list | 3 | sonnet | J06 | ⬜ | — | [J](j-scheduled-checks.md) |
| J08 | End-to-end night run test and user guide page | 3 | sonnet | J03, J05, J07 | ⬜ | — | [J](j-scheduled-checks.md) |
| K01 | Host-neutral preview types and parsing (pure) | 3 | sonnet | — | 🟢 | `claude/k01-host-preview-types`, [#100](https://github.com/thanhtranarch/t3lab_harness/pull/100) | [K](k-review-before-apply-hosts.md) |
| K02 | Review before apply for AutoCAD over the wire | 3 | sonnet | K01, AC01 | 🔵 | `claude/k02-autocad-previews`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [K](k-review-before-apply-hosts.md) |
| K03 | Review before apply over MCP for SketchUp, Archicad and Tekla | 3 | opus/fable | K01 | 🟢 | `claude/k03-mcp-host-previews`, [#110](https://github.com/thanhtranarch/t3lab_harness/pull/110) | [K](k-review-before-apply-hosts.md) |
| K04 | Review panel for every host | 3 | sonnet | K02 or K03 | 🔵 | `claude/k04-review-panel`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [K](k-review-before-apply-hosts.md) |
| K05 | Audit rows for host change sets | 3 | sonnet | K01, T10 | 🔵 | `claude/k05-host-audit`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [K](k-review-before-apply-hosts.md) |
| K06 | Contract tests and pins per host | 3 | haiku | K02, K03, host releases | ⬜ | — | [K](k-review-before-apply-hosts.md) |
| AC01 | `t3lab_mcp-cad`: wire token, then `dry_run` / `preview_token` on transaction tools | 3 | opus/fable | R01 | 🟢 | `claude/ac01-preview-token`, [t3lab_mcp-cad#15](https://github.com/thanhtranarch/t3lab_mcp-cad/pull/15) | [K](k-review-before-apply-hosts.md) |
| SU01 | `t3lab_mcp-sketchup`: wire token, previews by `abort_operation`, bridge guard | 3 | opus/fable | R01 | 🟢 | `claude/su01-previews`, [t3lab_mcp-sketchup#3](https://github.com/thanhtranarch/t3lab_mcp-sketchup/pull/3) | [K](k-review-before-apply-hosts.md) |
| AR01 | `t3lab_mcp-archicad`: previews through Tapir `ExecuteCommands` (≥ 2.2.0) | 3 | opus/fable | R01 | 🟢 | `claude/ar01-previews`, [t3lab_mcp-archicad#3](https://github.com/thanhtranarch/t3lab_mcp-archicad/pull/3) | [K](k-review-before-apply-hosts.md) |
| TK01 | `t3lab_mcp-tekla`: commit or discard on error, wire token, computed previews, bridge guard | 3 | opus/fable | R01 | 🟢 | `claude/tk01-previews`, [t3lab_mcp-tekla#2](https://github.com/thanhtranarch/t3lab_mcp-tekla/pull/2) | [K](k-review-before-apply-hosts.md) |
| A01 | Artifacts: protocol types, limits, patch, events | Now | sonnet | — | 🟢 | `claude/artifacts-a01-protocol`, [#69](https://github.com/thanhtranarch/t3lab_harness/pull/69) | [E.8.2](e-artifacts.md) |
| A02 | Artifacts: Markdown to safe HTML (pure) | Now | sonnet | — | 🟢 | `claude/artifacts-a02-a03-a05`, [#71](https://github.com/thanhtranarch/t3lab_harness/pull/71) | [E.8.2](e-artifacts.md) |
| A03 | Artifacts: CSV parser (pure) | Now | haiku | — | 🟢 | `claude/artifacts-a02-a03-a05`, [#71](https://github.com/thanhtranarch/t3lab_harness/pull/71) | [E.8.2](e-artifacts.md) |
| A04 | Artifacts: frame shell in the Core + WebView proof | Now | opus/fable | — | 🟢 (WebView2 proof on Windows open) | `claude/artifacts-a04-frame-shell`, [#84](https://github.com/thanhtranarch/t3lab_harness/pull/84) | [E.8.2](e-artifacts.md) |
| A05 | Artifacts: frame theme values (pure) | Now | haiku | — | 🟢 | `claude/artifacts-a02-a03-a05`, [#71](https://github.com/thanhtranarch/t3lab_harness/pull/71) | [E.8.2](e-artifacts.md) |
| A06 | Artifacts: Core store, service and tool server | Now | sonnet | A01 | 🟢 | `claude/artifacts-a06-core`, [#77](https://github.com/thanhtranarch/t3lab_harness/pull/77) | [E.8.2](e-artifacts.md) |
| A07 | Artifacts: RPC, route wiring and device scopes | Now | sonnet | A04, A06 | 🟢 | `claude/artifacts-a07-rpc`, [#98](https://github.com/thanhtranarch/t3lab_harness/pull/98) | [E.8.2](e-artifacts.md) |
| A08 | Artifacts: `ArtifactFrame` component | Now | sonnet | A01, A04, A05 | 🟢 | `claude/artifacts-a08-frame`, [#104](https://github.com/thanhtranarch/t3lab_harness/pull/104) | [E.8.2](e-artifacts.md) |
| A09 | Artifacts: panel and card components, strings | Now | sonnet | A02, A03, A08 | 🟢 | `claude/artifacts-a09-panel`, [#109](https://github.com/thanhtranarch/t3lab_harness/pull/109) | [E.8.2](e-artifacts.md) |
| A10 | Artifacts: thread state and `ChatView` wiring | Now | sonnet | A07, A09 | 🔵 | `claude/artifacts-a10-thread`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); adds `artifact.restore` | [E.8.2](e-artifacts.md) |
| A11 | Artifacts: Mermaid in the frame | Now | sonnet | A04, A08, QA3 | 🔵 | `claude/artifacts-a11-mermaid`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); mermaid 12.3.0 | [E.8.2](e-artifacts.md) |
| A12 | Artifacts: security tests (another agent) | Now | opus/fable | A04, A08 | 🔵 | `claude/artifacts-a12-security`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); fixed 2 holes | [E.8.2](e-artifacts.md) |
| A13 | Artifacts: sandbox probe in Diagnostics | Now | sonnet | A10, A12 | ⬜ | — | [E.8.2](e-artifacts.md) |
| A14 | Artifacts: docs sync for phase 1 | Now | haiku | A01–A13 | ⬜ | — | [E.8.2](e-artifacts.md) |
| A15 | Artifacts: Hub tools for external agents | 2 | sonnet | A06 | 🟢 | `claude/artifacts-a15-a19`, [#91](https://github.com/thanhtranarch/t3lab_harness/pull/91) | [E.8.2](e-artifacts.md) |
| A16 | Artifacts: "Open as artifact" on code blocks | 2 | sonnet | A10 | ⬜ | — | [E.8.2](e-artifacts.md) |
| A17 | Artifacts: export through the change set, PDF | 2 | sonnet | A06, A10 | ⬜ | — | [E.8.2](e-artifacts.md) |
| A18 | Artifacts: phone view | 2 | sonnet | A10, A13 | ⬜ | — | [E.8.2](e-artifacts.md) |
| A19 | Artifacts: run summary and audit rows | 2 | sonnet | A06, T01 | 🟢 | `claude/artifacts-a15-a19`, [#91](https://github.com/thanhtranarch/t3lab_harness/pull/91) | [E.8.2](e-artifacts.md) |
| A20 | Artifacts: delete removes text from stored tool calls | 2 | opus/fable | A06 | 🟢 | `claude/artifacts-a20-delete-scrub`, [#88](https://github.com/thanhtranarch/t3lab_harness/pull/88) | [E.8.2](e-artifacts.md) |
| W01 | Web connector: proof with real accounts and a tunnel (note) | Now | sonnet + owner | owner accounts (QW3, QW4 answered) | ⏸ owner accounts | — | [F.10.2](f-web-chats.md) |
| W02 | Web connector: protocol (settings, grants, tool filter, verdict, limits) | 1 | sonnet | — | 🟢 | `claude/web-w02-w04-protocol`, [#66](https://github.com/thanhtranarch/t3lab_harness/pull/66) | [F.10.2](f-web-chats.md) |
| W03 | Web connector: OAuth server and grant store | 1 | opus/fable | W02 | 🟢 | `claude/web-w03-oauth`, [#86](https://github.com/thanhtranarch/t3lab_harness/pull/86) | [F.10.2](f-web-chats.md) |
| W04 | Web connector: IT policy field `webConnector` | 1 | haiku | — | 🟢 | `claude/web-w02-w04-protocol`, [#66](https://github.com/thanhtranarch/t3lab_harness/pull/66) | [F.10.2](f-web-chats.md) |
| W05 | Web connector: public address helpers (Funnel, self-test) | 1 | sonnet | — | 🟢 | `claude/web-w05-public-address`, [#70](https://github.com/thanhtranarch/t3lab_harness/pull/70) | [F.10.2](f-web-chats.md) |
| W06 | Web connector: listener and MCP endpoint (read tools) | 1 | sonnet | W02, W03, W04 | 🟢 | `claude/web-w06-listener`, [#103](https://github.com/thanhtranarch/t3lab_harness/pull/103) | [F.10.2](f-web-chats.md) |
| W07 | Web connector: service, RPC and wiring | 1 | sonnet | W05, W06 | 🟢 | `claude/web-w07-service`, [#108](https://github.com/thanhtranarch/t3lab_harness/pull/108) | [F.10.2](f-web-chats.md) |
| W08 | Web connector: "Web chats" panel and strings | 1 | sonnet | W07 | 🔵 | `claude/web-w08-panel`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W09 | Web connector: security tests (another agent) | 1 | opus/fable | W06, W07 | 🔵 | `claude/web-w09-security`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); fixed 3 bugs | [F.10.2](f-web-chats.md) |
| W10 | Web connector: writes (Ask, approval, change set, `harness_status`) | 2 | sonnet | W07, W09 (Revit writes: T12) | ⬜ | — | [F.10.2](f-web-chats.md) |
| W11 | Web connector: docs sync for phase 1 | 1 | haiku | W01–W09 | ⬜ | — | [F.10.2](f-web-chats.md) |
| W12 | Research note: ChatGPT Secure MCP Tunnel, IP ranges, CIMD | 3 | sonnet | W01 | 🟢 | `claude/web-w12-research`, [#95](https://github.com/thanhtranarch/t3lab_harness/pull/95) | [F.10.2](f-web-chats.md) |
| W13 | Web connector: Gemini custom apps (pre-registered client id and secret made at the PC, setup steps, user guide page) | 1 | sonnet | W03, W06, W08 | 🔵 | `claude/web-w13-gemini`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); needs a real US Google account to test | [QW9](decisions.md), [F.2.3](f-web-chats.md) |
| W14 | Web connector: CIMD client ids and RFC 9207 `iss` (W03 and W06 changes) | 1 | opus/fable | W03, W06 | 🟢 | `claude/web-w14-cimd`, [#111](https://github.com/thanhtranarch/t3lab_harness/pull/111) | [L](l-chatgpt-tunnel-cimd.md) |
| W15 | Web connector: optional OpenAI IP range filter, off by default | 3 | sonnet | W01, W06 | 🔵 | `claude/web-w15-ip-filter`, to merge into [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); panel switch still to add | [L](l-chatgpt-tunnel-cimd.md) |
| W16 | Spike: ChatGPT Secure MCP Tunnel | — | — | — | ✖ dropped (QX1: needs a paid workspace) | — | [L](l-chatgpt-tunnel-cimd.md) |
| D01 | Signature audit of every shipped PE file | 1 | sonnet | — | ✖ dropped (QX1) | `claude/deploy-d01-d02-signing`, [#67](https://github.com/thanhtranarch/t3lab_harness/pull/67) | [G.6](g-deploy.md) |
| D02 | General `signCommand` signing mode | 1 | sonnet | — | ✖ dropped (QX1) | `claude/deploy-d01-d02-signing`, [#67](https://github.com/thanhtranarch/t3lab_harness/pull/67) | [G.6](g-deploy.md) |
| D03 | Choose the publisher and buy the OV certificate (owner) | 1 | owner | QD1, QD2, QD3 | ✖ dropped (QX1) | — | [G.6](g-deploy.md) |
| D04 | First unsigned release, tested end to end on a clean PC (owner, release PC) | 2 | sonnet | — | ⬜ | — | [G.6](g-deploy.md) |
| D05 | Download page: unsigned build, what you will see (SmartScreen "More info → Run anyway"), channels | 2 | sonnet | — | 🟢 | `claude/deploy-d05-download-page`, [#97](https://github.com/thanhtranarch/t3lab_harness/pull/97) | [G.6](g-deploy.md) |
| D06 | Microsoft Store build (EXE listing) | 2 | sonnet | D04, QD4 | ✖ dropped (QX1: EXE listing needs our signature) | — | [G.6](g-deploy.md) |
| D07 | Store account (only if free) and the MSIX no-warning proof (owner) | 2 | owner | D09 | ✖ merged into D14 | — | [G.6](g-deploy.md) |
| D08 | winget manifest script (the pull request is the owner's) | 2 | sonnet | — | 🟢 | `claude/deploy-d08-d09-free-channels`, [#80](https://github.com/thanhtranarch/t3lab_harness/pull/80) | [G.6](g-deploy.md) |
| D09 | Design: Store MSIX package | 3 | opus/fable | — | 🟢 | `claude/deploy-d08-d09-free-channels`, [#80](https://github.com/thanhtranarch/t3lab_harness/pull/80) | [G.6](g-deploy.md) |
| D10 | Docs sync: unsigned install and free channels | 2 | haiku | D05, D14 | ⏸ D14 | — | [G.6](g-deploy.md) |
| D11 | Spike: MSIX by hand on Windows 11 (app, Core, add-in install options, loopback, side by side with NSIS); go or no-go in G.8.8 | 2 | owner | D09 | ⏸ owner Windows PC with Revit | — | [G.8](g-deploy.md) |
| D12 | `scripts/build-msix.ps1`, `AppxManifest.xml` template, Store Tauri config, version rule (QD9) | 2 | sonnet | D11 = go | ⏸ D11 | — | [G.8](g-deploy.md) |
| D13 | Packaged build: detection, updater off, data folder outside AppData, chosen add-in install path | 2 | sonnet | D11 = go | ⏸ D11 | — | [G.8](g-deploy.md) |
| D14 | Store account (free), listing, first submission, no-warning proof on a clean PC (owner) | 2 | owner | D12, D13 | ⏸ D12, D13 | — | [G.8](g-deploy.md) |
| P01 | Providers: `ListDetail` component and status helper | Now | sonnet | — | 🟢 | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) | [H.6](h-providers.md) |
| P02 | Providers: Core rename an account, runtime settings of an agent | Now | sonnet | — | 🟢 | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) | [H.6](h-providers.md) |
| P03 | Providers section: list and detail | Now | sonnet | P01 | 🟢 | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) | [H.6](h-providers.md) |
| P04 | Agents section: list and detail | Now | sonnet | P01 | 🟢 | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) | [H.6](h-providers.md) |
| P05 | Providers: display name, Runtime group, use numbers | Now | sonnet | P02, P03, P04 | 🟢 | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) | [H.6](h-providers.md) |
| P06 | Providers: docs sync | Now | haiku | P03, P04, P05 | 🟢 | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) | [H.6](h-providers.md) |
| T53 | Design: drawing-set skills (toilet, staircase, unit, overall …) | Now | opus | — | ✅ Appendix I | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [I.5](i-drawing-sets.md) |
| S01 | Drawing-set skills: seven built-in skills and a tool-name guard test | Now | sonnet | T03 | 🟢 | `claude/bim-drawing-set-skills`, [#56](https://github.com/thanhtranarch/t3lab_harness/pull/56) | [I.5](i-drawing-sets.md) |
| S02 | Revit add-in: create sections, interior elevations and callouts (in `t3lab_mcp-revit`) | 2 | sonnet + owner | — | 🟢 (needs a Revit test + release) | `claude/revit-s02-sections`, [t3lab_mcp-revit#8](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/8) | [I.5](i-drawing-sets.md) |
| S03 | Drawing-set skills make interior elevations and stair sections | 2 | sonnet | S01, S02 pinned | 🟢 | `claude/bim-s03-sections-elevations`, [#94](https://github.com/thanhtranarch/t3lab_harness/pull/94) | [I.5](i-drawing-sets.md) |
| S04 | Eval scenarios for drawing sets on the fake Revit add-in | 3 | sonnet | S01, T35 | 🟢 | `claude/bim-s04-drawing-set-evals`, [#107](https://github.com/thanhtranarch/t3lab_harness/pull/107) | [I.5](i-drawing-sets.md) |
| S05 | Drawing sets: docs sync | Now | haiku | S01 | 🟢 | `claude/bim-s05-drawing-sets-docs`, [#74](https://github.com/thanhtranarch/t3lab_harness/pull/74) | [I.5](i-drawing-sets.md) |

**Later, no full task yet** ([b-bim-focus.md](b-bim-focus.md), B.7.4): L1 Inbox · L2 BCF import · L3 project file
`.t3lab/project.json` · L4 audit log to the team folder · L5 review before apply for AutoCAD,
SketchUp, Archicad, Tekla · L6 prompt links. From the older plan ([a-product-status.md](a-product-status.md), A.6): P1 "Import
Claude Code subagents" is still open; P4 (Inbox) became L1; P2, P3, P5 and P6 are replaced by the
discipline profiles (B.4.3).
