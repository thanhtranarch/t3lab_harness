# Appendix W — leaner chat and several agents at once

Owner request (2026-12-12): make the chat panel leaner, faster and easier to use, and let the user
pick several agents that work at the same time. This file is a plan only; nothing here is built.
Cards are **CX01–CX18** and owner questions **QCX1–QCX8**. (The ids W01–W16 belong to web chats,
Appendix F, so the cards here use CX.)

It builds on Appendix S (DL01–DL05), Appendix N (agent teams) and Appendix O (speed). It respects
**QN15**: the owner removed the Grid view (several chats side by side) on 2026-12-08. Nothing here
brings a grid back. Layout stays T3 Lattice ([DESIGN.md](../DESIGN.md), `design/t3lab-designsystem/tokens.css`);
the title bar, icon rail, sidebar and main pane stay where they are (owner's rule, 2026-12-11).

**Read this first.** The audit in W.1 comes from reading the code, not from a user test or a
profiler. Counts of controls are exact (the file and line are named). Statements about speed are
marked **(inferred)** until CX01 measures them.

## Tóm tắt (tiếng Việt)

- **Mục tiêu:** khung chat gọn hơn, nhanh hơn, dễ dùng hơn; người dùng **chọn nhiều agent chạy
  cùng lúc** ngay trong ô nhập.
- **Hiện trạng:** hàng dưới ô nhập có tới **13 nút / ô chọn** (agent, provider, model, effort,
  Only sources, Visual / CLI, chế độ quyền, context, giá, link, Stop, Send …). Mỗi câu trả lời có
  tới 7 nút. Trạng thái "đang chạy" hiện ở 5–6 chỗ khác nhau. `ChatView.tsx` dài 2.076 dòng, 66
  `useState`, chưa có danh sách ảo (virtual list).
- **Gọn hơn:** một chip "Agent · model" mở một popover; một menu "+" cho các tuỳ chọn ít dùng; một
  dòng trạng thái duy nhất; kết quả tool dài tự thu gọn; nút trên câu trả lời gom vào menu "…".
- **Nhanh hơn:** tách `ChatView` thành 3 phần, gõ phím không vẽ lại cả danh sách tin nhắn, danh
  sách dài chỉ vẽ phần đang thấy; có ngân sách đo được (W.3).
- **Nhiều agent cùng lúc — không phải Grid:** chọn 1–4 agent bằng chip hoặc `@tên`; **một luồng
  chat**, mỗi agent là một **dải (lane)** gọn, thu / mở được. Bốn chế độ: **Hỏi từng agent**,
  **So sánh** (cùng câu hỏi, chọn câu trả lời tốt nhất), **Lead chia việc**, **Nối tiếp** (pipeline).
- **An toàn:** chỉ **một agent được ghi** vào Revit / file mỗi lượt, các agent khác chỉ đọc; mọi
  thay đổi vẫn qua change set và review; **một hàng chờ phê duyệt** có tên agent trên từng thẻ.
- **Model local:** máy 32 GB chỉ giữ một model lớn trong RAM, nên các agent local chạy **lần
  lượt**; giao diện nói rõ "chờ 2 / 3". Chi phí cloud nhân theo số agent và hiện trước khi gửi.
- **Phần lõi đã có:** `parallel_judge` (2–4 agent + judge), `subagents_run` (1–6), `group_chat`,
  `pipeline_run`, team có lead. Kế hoạch này chủ yếu đưa chúng ra giao diện cho dễ dùng.
- **Cần owner trả lời:** QCX1 (thẻ So sánh có chạm QN15 không), QCX2–QCX8 ở mục W.7.

## W.1 Audit of today's chat panel

Source: `apps/desktop/src/views/ChatView.tsx` (2,076 lines) and the files it loads.

| # | Friction | Evidence | Kind |
|---|---|---|---|
| 1 | The composer foot row can hold 13 controls: agent picker, provider, model, Hand off, effort, Only sources, Visual / CLI (2 buttons), permission mode chip, context meter, cost, Copy as link, Stop / Queue / Send | `ChatView.tsx` 1914–2020 (`<div className="foot">`) | Counted |
| 2 | Three native `<select>` in a row (agent, provider, model) plus a fourth (effort). Names are cut short at 860 px (already noted in U05) | `AgentPicker.tsx` 15, `ChatView.tsx` 1941–1975; `roadmap/m-app-features.md` U05 | Counted |
| 3 | Up to 9 things can stack above the text box: change bars, help, a Hub dialog, memory form, skill form, composer menu, draft chips, images, queue stack, send error, link banner, plan lock, note | `ChatView.tsx` 1827–1885 | Counted |
| 4 | Five dialogs for multi-agent work, each opened by a different slash command with its own form: pipeline, parallel, group, handoff, recipe; teams add `/team` and `/plan` | `ChatView.tsx` 1829–1833; `core/composer.ts` 43–56 (14 commands) | Counted |
| 5 | An answer has up to 7 actions: Details, Copy, Remember this, Draft skill, Save run, vote up, vote down | `ChatView.tsx` 1692–1727 (shown on hover or focus) | Counted |
| 6 | "Running" is shown in several places: `RunProgress` (two variants), the queue-wait row, the running label in `RunSteps`, member chips in `TeamChatBar`, `ComposerLead`, Stop in the permission chip and Stop in the foot | `ChatView.tsx` 1774–1790, 1679, 1568, 1915, 1993, 2008 | Counted |
| 7 | Eight row types in the thread besides a plain turn: handoff note, team note, orchestration card, memory proposal, skill proposal, artifact card, compaction note, fallback note; then consent, question, permission and error cards at the end | `ChatView.tsx` 1612–1632, 1791–1822 | Counted |
| 8 | Cards inside cards: an orchestration card with child rows, a tool row above it, and a run summary line after the turn | `ChatView.tsx` 1684–1690, 1750–1763 | Counted; "feels nested" is a judgement |
| 9 | Only the first waiting approval of the chat is shown (`pendingPermission` returns one tool). With several agents the others wait unseen behind it | `core/thread.ts` 504; `ChatView.tsx` 1420, 1802 | Read |
| 10 | The whole chat is one component with 66 `useState`. The text box state (`text`, `caret`) lives in it, so each key press re-renders the message list too | `ChatView.tsx` 277–1425; no `memo(` in `ChatView.tsx`, `RunSteps.tsx`, `AnswerBlocks.tsx` | **Inferred**, not profiled |
| 11 | Every loaded message is rendered (`thread.messages.map`). No windowing, no `content-visibility` | `ChatView.tsx` 1612; a search for "virtual" in `apps/desktop/src` finds nothing | Read; cost **inferred** |
| 12 | Scroll: older events load when the user is near the top (`loadOlder`); whether the view keeps its place after the load was not tested here | `ChatView.tsx` 1587–1594, 969 | **Not verified** |
| 13 | Empty state: a greeting and three fixed starter tasks (drawings, model, RFI). They do not change with the connected host or discipline | `ChatView.tsx` 1529–1533, 2024–2046 | Read |
| 14 | Keyboard: Enter, Shift+Enter, Escape and Ctrl+B (panel) only | `ChatView.tsx` 876, 1410–1411 | Read |

What is already good and stays: event paging (O02), startup JS under budget with 32 lazy parts
(O10), smooth stream and stop-follow on scroll (DL01), one-row tool steps and the approval card
(DL03, in progress), the message queue (`QueueStack`), `@` mentions and `/` commands.

## W.2 Leaner chat

### W.2.1 Remove, merge, hide

| Today | Change | Why |
|---|---|---|
| Agent select + provider select + model select + effort select | **One chip** "Agent · model" that opens one popover: agents (grouped as `agentGroups.ts` does), then model and effort for a native agent | 4 controls become 1; long names fit in the popover |
| Only sources, Visual / CLI, Hand off, Copy as link, Attach | **One "+" menu** at the left of the text box. A setting that is on shows as a small chip in the foot (for example "Only sources ×") | Rare options leave the row; an active one stays visible |
| Context meter + cost estimate | One compact meter; the cost is in its tooltip and in the popover | One number in view |
| Stop in the permission chip and Stop in the foot | Stop only in the foot, where Send is | One place to stop |
| `/pipeline`, `/parallel`, `/group` dialogs | One agent bar in the composer (W.4). The commands stay as shortcuts that fill the bar | One way to pick agents |
| 7 answer actions | Copy stays; the rest go into one "…" menu; votes show only for rateable runs, as today | Less noise on hover |
| `RunProgress`, queue-wait, "still working", `ComposerLead` | **One status line** directly above the composer (W.2.2) | Status is read in one place |

Resulting foot row: `[+] [Agent · model ▾] [mode chip] ……… [meter] [Send]` — five controls, plus
one chip per active option. The permission mode chip stays as it is: it is a safety control.

### W.2.2 One status line

One line, 32 px, above the composer, with `role="status"`. It shows the most urgent state only, in
this order: approval waiting → question waiting → error → queued for a local model → running
(step sentence from DL03 with the DL02 shimmer, elapsed time) → idle (hidden). With several agents
it reads "3 agents · 2 working · 1 waiting for you" and opens the lanes (W.4.3).

### W.2.3 Compact messages and tool output

- Tool steps: the DL03 row (32 px, verb sentence, count, time). This plan adds nothing to it.
- Long output (script result, table, raw JSON): show 12 lines, then "Show all (n lines)". Tables
  over 20 rows open as an artifact, as `AnswerBlocks` already offers.
- One card level: a card never holds another bordered card. Child rows inside an orchestration
  are plain rows with a 1 px rule (DESIGN.md: tiles, hairlines, no shadows).
- Notes (handoff, team note, fallback, compaction) share one "note row" style: one muted line
  with an icon.

### W.2.4 Keyboard, slash commands, @mentions

| Key | Action | Note |
|---|---|---|
| Enter / Shift+Enter | Send / new line | As today |
| Ctrl+B | Chat list on / off | As today |
| Ctrl+N | New chat | New |
| Ctrl+. | Stop the run (Stop all when several agents run) | New |
| Ctrl+/ | Help: commands and keys | New (today `/help`) |
| Ctrl+Shift+A | Open the agent popover | New |
| Alt+↑ | Edit the last queued message | New |
| A / D | Allow once / Deny on a focused approval card | From DL03 |

Shortcuts must not clash with the Tauri shell or the WebView (to check in CX06).

- Slash menu in three groups: Chat (`/new`, `/search`, `/attach`, `/remember`, `/context`,
  `/stop`, `/help`), Agents (`/each`, `/compare`, `/lead`, `/pipeline`, `/handoff`), Work
  (`/recipe`, `/plan`). `/parallel` and `/team` stay as aliases of `/compare` and `/lead`.
- `@agent` works in every chat (today `member` and `team` suggestions are for team chats:
  `mentionKinds(inTeamChat)`). Picking an agent adds its chip to the agent bar; it does not stay
  as text. `@` for files, sheets and views is unchanged.

### W.2.5 Empty state and suggested BIM actions

The greeting stays. Under the composer: up to six suggestion chips chosen from what is connected,
not a fixed list of three. Source: the project's discipline, the connected hosts and the installed
skills (no new model call).

| When | Suggestions (examples) |
|---|---|
| Revit connected | "Check view and sheet names", "List doors without a fire rating", "Make the drawing set for level 2" |
| AutoCAD connected | "Check layer names", "Count blocks by name" |
| Clash report or BCF in the project | "Group the clashes by level", "Draft issues for the top 10" |
| Knowledge base present | "Ask the BEP", "Find the spec for …" |
| Nothing connected | "Connect Revit", "Add an AI account" (opens Connections) |

### W.2.6 Labels (English / Vietnamese)

| Key idea | English | Tiếng Việt |
|---|---|---|
| Agent bar | Agents | Agent |
| Mode: each answers | Ask each | Hỏi từng agent |
| Mode: same question, pick one | Compare | So sánh |
| Mode: lead splits the work | Lead decides | Lead chia việc |
| Mode: one after another | Pipeline | Nối tiếp |
| Writer mark | Can edit | Được ghi |
| Reader mark | Read only | Chỉ đọc |
| Stop | Stop all / Stop this agent | Dừng tất cả / Dừng agent này |
| Status | 2 working · 1 waiting for you | 2 đang chạy · 1 chờ bạn |
| Winner | Use this answer | Dùng câu trả lời này |

Terms such as agent, pipeline, lead, change set stay in English in the Vietnamese UI, as the app
does today. Sentence case, no exclamation marks (DESIGN.md).

## W.3 Faster

| Area | Today | Plan | Budget (to measure in CX01) |
|---|---|---|---|
| Typing | Key press re-renders `ChatView` (inferred, W.1 #10) | Composer owns its text state; message list is memoised (CX02) | Key press to paint ≤ 16 ms with 500 messages loaded |
| Long chats | All loaded messages rendered | Step 1: `content-visibility: auto` with an intrinsic size on turns. Step 2, only if the budget fails: a windowed list (CX09) | Open a chat with 2,000 events ≤ 300 ms; scroll at 60 fps on the bench laptop |
| Paging | Events replay in pages (O02), `loadOlder` near the top | Keep. Add a scroll anchor so the view does not jump when a page arrives | Shift after a page load ≤ 1 px |
| Streaming | 40 ms batches (DL01, `useSmoothStream.ts`) | Keep. Only the streaming message re-renders; markdown is parsed once when the stream ends, as today | Streaming one answer: ≤ 4 ms script time per batch |
| Several agents | — | Lanes get throttled status (4 updates per second per lane); a closed lane renders one row | 4 agents streaming: main thread stays under 50 % of a frame |
| Startup JS | Under the 175 KiB gzip budget (O10 ✅) | New parts (agent bar, lanes, compare card) are lazy parts | Startup JS does not grow; chat chunk grows ≤ 15 KiB gzip |
| Core | Child runs already stream as events | No change expected | — |

All budgets go into `apps/core/bench/bench.ts` or a desktop test, so they fail a build, not a review.

**Measured (CX01, 2026-12-14, owner's laptop: Core Ultra 7 155H, 32 GB; Node SSR, no paint).** Fixture
`apps/desktop/src/core/longChat.ts` (500 turns, 2,000 tool rows, 6,000 events); test
`apps/desktop/src/core/chatPerf.test.tsx` enforces a ceiling about 3× the measured value (skipped when `CI` is
set) until CX02 / CX09 land, then the ceilings drop to the budgets.

| Measure | Budget | Measured | Ceiling in the test |
|---|---|---|---|
| Open, 2,000 events (fold and draw) | 300 ms | 332 ms | 1,000 ms |
| Key press, list re-rendered | 16 ms | 496 ms | 1,800 ms |
| Key press, memoised props only (`runStepBlocks`) | 16 ms | 400 ms | 1,200 ms |
| Scroll, one screen (20 turns) | 16 ms | 15 ms | 100 ms |
| Stream, one batch through the reducer | 4 ms | 0.03 ms | 12 ms |
| Fold all 6,000 events | — | 3.8 s (grows faster than linear) | not budgeted |

Typing is far over budget: CX02 (composer owns its text) and CX09 come first.

## W.4 Several agents at once

### W.4.1 What exists in the Core today

| Piece | Where | Limits |
|---|---|---|
| `parallel_judge`: same task to several agents, a judge picks or merges; each child's writes staged apart, only the chosen answer's changes stay | `apps/core/src/hub/hub.ts` 806–940; UI `ParallelDialog` in `Hub2Parts.tsx` | 2–4 agents (`HUB2_DEFAULTS`), judge required, token budget split in equal parts |
| `subagents_run`: each subagent its own task, all answers return to the caller | `hub/tools.ts` 151; row `SubagentsRowView` | 1–6; started by an agent, **not by the user** |
| `group_chat`: one shared talk, one speaker at a time | `hub/tools.ts` 192 | 2–5 agents, 8 turns (max 20); Labs |
| `pipeline_run`: one after another | `hub/tools.ts` 112 | 8 steps |
| Agent teams: lead delegates to members; `readOnly` tool scope per member | `packages/protocol/src/agentTeams.ts`; Appendix N | 12 members, 4 at once (max 6); IT policy `agentTeamMaxParallel` |
| Inference queue: slots per local account | `apps/core/src/providers/queue.ts` | Default 1 request at a time per local account; cloud not queued |
| Change sets: one serial line per chat; overlap check between open sets | `apps/core/src/changesets/changesets.ts` 317, 280 | — |
| Approvals from other chats | `ApprovalsDock.tsx` (floats bottom-right) | One card per request |

Gap: the user cannot start "each agent answers" without a judge, cannot be the judge, and has to
open a dialog per mode. The work is mostly UI plus two small Core additions (CX10).

### W.4.2 Picking agents and the mode

- The agent chip becomes an **agent bar**: 1 to 4 chips. "+" or `@name` adds an agent: a preset,
  an external ACP agent, a team (adds its members, lead first) or the native agent on another model.
- With one chip the chat works as today. With two or more, a mode switch appears.
- The choice holds for the chat until changed; `@name` in one message adds that agent for that
  message only (QCX3).

| Mode | What happens | Core route | Who may write |
|---|---|---|---|
| **Ask each** (default for 2+) | Every agent gets the message and answers in its lane | New user-started fan-out (CX10) | The one agent marked "Can edit"; others read only |
| **Compare** | Same question to all; a compare card shows the answers; the user (or a judge agent) picks one | `parallel` with `judge: user` (CX10) or today's judge | All may stage, each apart; only the winner's change set stays (as today) |
| **Lead decides** | The first chip is the lead; it splits the work with `subagents_run` / `agent_delegate` | Team chat (N02); an ad hoc team when no saved team is picked | Per member `readOnly` scope; default: lead writes |
| **Pipeline** | Chips run left to right; each gets the previous output | `pipeline_run` | The last step by default |

### W.4.3 One thread, one lane per agent (not a grid)

Each multi-agent turn is one block in the thread: a header row (mode, count, total time, total
cost) and one **lane** per agent. A lane is one 32 px row when closed: status dot, agent name,
model, the current step sentence, time, tokens or cost, a stop button. Open, it shows that agent's
steps and answer in the normal message layout. One lane is open at a time by default; the others
stay as rows. "Open chat" goes to the agent's own chat, as `OrchestrationCard` does today.

This is not the Grid of N04b: there is one thread, one column, one composer. No pane holds a live
chat next to another.

### W.4.4 Safety rules

1. **One writer.** In Ask each, Lead and Pipeline, exactly one agent of the turn may call tools
   with risk above "read". The Core enforces it (tool scope `readOnly` for the others), not the UI.
2. **Everything is staged.** A multi-agent turn never writes to Revit or to files directly, in
   any permission mode: writes go to a change set for review. Auto mode is off for the turn
   (as teams already do: QN defaults, "no Auto in team").
3. **Compare stages apart.** Each agent's set is separate; picking a winner discards the others
   (today's `parallel` behaviour).
4. **One approval queue.** All requests of the turn go to one list above the composer, oldest
   first, each with the agent's name and avatar colour. Keys A / D act on the focused card only.
   There is no "Allow all" for write or execute tools.
5. **Stop.** Each lane has Stop; the foot has Stop all (Ctrl+.). Stopping one agent keeps the
   others and its staged changes.
6. **Limits.** At most 4 agents per message (QCX4); IT policy can lower it (reuse
   `agentTeamMaxParallel` or a new field, QCX5). Depth limit and token budget split as today.
7. **Host calls stay in line.** A Revit add-in answers one request at a time (assumption, to
   confirm in CX15); read calls from several agents are queued, and the lane shows "waiting for Revit".

### W.4.5 Local model and cost

| Case | Rule | What the user sees |
|---|---|---|
| Agents on cloud models | Run at once | Before send: "about 4 × the cost of one answer" (uses `nextRunCost` and the price table) |
| Agents on the **same** local model | The inference queue gives 1 slot (default), so they run one after another | Lanes show "waiting 2 of 3"; the mode label adds "in order" |
| Agents on **different** local models | A 32 GB laptop next to Revit holds one main model (Q.4.3 rule 2, slot manager LM19, not built). Refuse the mix, or run in order with a reload between (slow) | A note under the agent bar with a "Use one model for all" button |
| Mixed local + cloud | Cloud agents start at once; local ones queue | Per lane |
| Compare with a local judge | The judge waits for the slot | "Judge waits" in the header row |

Cost and model are shown per lane and summed in the header. The run's token budget is split in
equal parts between the agents (existing behaviour); the split is shown before send.

## W.5 Wireframes

Composer with the agent bar (two agents, mode switch, one active option):

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ ● 2 working · 1 waiting for you                                    00:42  ▾  │  status line
├──────────────────────────────────────────────────────────────────────────────┤
│ Check the door schedule against the fire strategy                            │
│                                                                              │
│ [+] [✎ BIM Coordinator · model A ×] [Checker · model B ×] [+ agent]          │
│     ( Ask each | Compare | Lead decides | Pipeline )   [Only sources ×]      │
│ [Ask first ▾]                                 ~2× cost  [ctx 12 %]  [ ↑ ]    │
└──────────────────────────────────────────────────────────────────────────────┘
   ✎ = the one agent that can edit · [Ask first ▾] = the permission mode chip, as today
```

Thread with agent lanes (Ask each; the second lane is open):

```text
 You   Check the door schedule against the fire strategy
 ┌ Ask each · 3 agents · 01:12 · 0.04 USD ───────────────────── [Stop all] ┐
 │ ● BIM Coordinator ✎  model A   Reading 214 doors in Revit   00:41   [■] │
 │ ✓ Checker            model B   Done · 3 findings            00:35    ▾  │
 │ ├ Read 214 doors in Revit · 1.2 s                                       │
 │ ├ Searched the fire strategy · 4 passages                               │
 │ │ 3 doors on level 2 have no fire rating: D-201, D-207, D-214 …         │
 │ │ [Copy] […]                                          [Open chat]       │
 │ ◌ Fire Engineer      local     Waiting 2 of 2 (local model)         [■] │
 └─────────────────────────────────────────────────────────────────────────┘
```

Compare card (tabs under 1,100 px; QCX1 decides whether columns are allowed when wider):

```text
 ┌ Compare · 3 answers · same question ─────────────────────────────────────┐
 │ [ BIM Coordinator ] [ Checker ] [ Fire Engineer ]     ( Show differences ) │
 │ ──────────────────────────────────────────────────────────────────────── │
 │ 3 doors on level 2 have no fire rating …                                  │
 │ model B · 1,840 tokens · 0.01 USD · 35 s · change set: 3 elements         │
 │ ──────────────────────────────────────────────────────────────────────── │
 │ [Use this answer]   [Ask a judge agent]   [Keep all as notes]             │
 └───────────────────────────────────────────────────────────────────────────┘
```

Approval queue (one list, agent name on each card, above the status line):

```text
 ┌ 2 approvals waiting ─────────────────────────────────────────────────────┐
 │ BIM Coordinator ✎  wants to set Fire Rating on 3 doors in Revit 2         │
 │   Scope: this change set · [Details]            [Allow once  A] [Deny  D] │
 │ Checker            wants to read "Fire strategy.pdf"       [Allow] [Deny] │
 └───────────────────────────────────────────────────────────────────────────┘
```

## W.6 Cards

Order: measure and slim first (CX01–CX09), then several agents (CX10–CX18). Size: S ≤ 1 day,
M 2–3 days, L about a week (estimates). "Needs" lists DL cards that must be merged first.

| Card | Title | What | Main files | Done when | Size | Needs |
|---|---|---|---|---|---|---|
| CX01 | Measure the chat | A long-chat fixture (500 turns, 2,000 tool rows) and timings for typing, open, scroll, stream; budgets of W.3 in the bench | `apps/core/bench/bench.ts`, a desktop test, demo fixture | Numbers written into W.3; budgets fail the build when broken | S | — |
| CX02 | Split `ChatView` | Three parts: `ChatHeader`, `MessageList` (memoised, takes the thread only), `Composer` (owns text, caret, menus, draft). No behaviour change | `ChatView.tsx`, new `MessageList.tsx`, `Composer.tsx` | Existing tests pass; a key press does not render `MessageList` (test with a render counter) | L | DL01, DL03 merged (same files) |
| CX03 | Slim composer foot | One "Agent · model" chip with a popover (agent, model, effort); "+" menu; active options as chips; one Stop | `Composer.tsx`, `AgentPicker.tsx`, `ComposerParts.tsx`, `agentGroups.ts`, i18n | Foot has at most 5 controls with no option on; works at 860 px, en / vi, light / dark; closes U05 "picker names cut short" | M | DL01 |
| CX04 | One status line | The line of W.2.2 replaces `RunProgress`, queue-wait, "still working" and `ComposerLead` | `ChatView.tsx`, `TeamChatParts.tsx`, `app.css`, i18n | One `role="status"` element in the chat; a screen reader hears each state once | M | DL02 |
| CX05 | Compact thread | Long output clamp, one note-row style, no card in a card, answer actions in a "…" menu | `MessageList.tsx`, `Hub2Parts.tsx`, `RunSummaryCard.tsx`, `app.css` | A 300-line tool result shows 12 lines + "Show all"; hover shows Copy and "…" only | M | DL03 |
| CX06 | Keyboard shortcuts | The keys of W.2.4, listed in `ComposerHelp`; no clash with the shell | `Composer.tsx`, `ComposerParts.tsx`, `App.tsx`, user guide | Each key has a test; help lists them in en and vi | S | — |
| CX07 | Slash and @ clean-up | Grouped slash menu, `/each` `/compare` `/lead`, aliases kept; `@agent` in every chat adds a chip | `core/composer.ts`, `Composer.tsx`, `apps/core/src/composer/*`, `RemoteChat.tsx` | Old commands still work; `@` an agent outside a team chat adds a chip | M | CX11 for the chip part |
| CX08 | Empty state for BIM | Suggestion chips from connected hosts, discipline and skills (W.2.5) | `ChatView.tsx`, a new `chatSuggestions.ts`, i18n | Suggestions change when Revit connects; nothing connected shows the two setup chips | M | DL04 (same wording as first run) |
| CX09 | Long chats stay smooth | `content-visibility` on turns; scroll anchor on page load; a windowed list only if CX01 budgets still fail | `MessageList.tsx`, `app.css` | CX01 budgets for open and scroll pass; no jump when older events load; find-in-chat (`historyTarget`) still scrolls to a message | M | CX02 |
| CX10 | Core: agent set and user fan-out | Protocol: `agents[]` (agent, model, `canEdit`) and `mode` on a send; user-started "each" run (coordinator kind next to pipeline / parallel / group); `parallel` with the user as judge | `packages/protocol/src/hub2.ts`, `apps/core/src/hub/hub.ts`, `orchestrator/runner.ts`, RPC | Tests: 3 agents answer one message; user picks a winner and the other sets are discarded; limits and policy refuse a fifth agent | L | — |
| CX11 | Agent bar and mode switch | Chips, "+ agent", `@` adds a chip, mode switch, "Can edit" mark, pre-send cost | `Composer.tsx`, `AgentPicker.tsx`, `Hub2Parts.tsx` (dialogs become presets of the bar), i18n | One to four agents can be picked without a dialog; the old dialogs are gone or open the bar filled in | M | CX03, CX10 |
| CX12 | Agent lanes | The block of W.4.3, built from `SubagentsRowView` / `OrchestrationCard`; per-lane stop, cost, model; throttled updates | `Hub2Parts.tsx`, `MessageList.tsx`, `core/thread.ts`, `app.css` | A 4-agent turn shows 4 rows; one opens at a time; Stop on a lane stops that run only | M | DL02, DL03, CX10 |
| CX13 | Compare card | Tabs per answer, "Show differences" (text diff with `packages/protocol/src/diff.ts`), change-set summary per answer, Use this answer, Ask a judge agent | new `CompareCard.tsx`, `Hub2Parts.tsx` | Picking an answer keeps one change set; the choice is in the audit log | M | CX10, QCX1 |
| CX14 | One approval queue | A list above the status line for all requests of the chat and its child runs, agent name on each; replaces the single `asking` card; `ApprovalsDock` stays for other chats | `PermissionCard.tsx`, `core/thread.ts` (`pendingPermission` → list), `ChatView.tsx` | Two agents asking at once show two cards; A / D act on the focused one | M | DL03 |
| CX15 | Writer rule in the Core | One `canEdit` agent per turn; others get a read-only tool scope; multi-agent turns always staged; host calls queued | `hub/hub.ts`, `orchestrator/runner.ts`, `apps/core/src/policy/*`, tests | A read-only agent's write call is refused with a clear message; test for two agents and one Revit element | M | CX10 |
| CX16 | Local model and cost guard | Rules of W.4.5: queue place per lane, refuse or warn on two local models, cost × N before send | `Composer.tsx`, `providers/queue.ts` (read only), `pricing/*` | With one local slot, lanes show "waiting n of m"; mixed local models show the note | S | CX11, CX12; LM19 later |
| CX17 | Phone and tablet | Agent bar as a sheet, lanes one open at a time, compare as tabs | `apps/desktop/src/remote/RemoteChat.tsx` | Works at 390 px wide in portrait | S | CX11–CX13 |
| CX18 | Words and guide | en / vi strings reviewed, `docs/user/` page "Several agents in one chat", DESIGN.md note on lanes | i18n, `docs/user/`, `DESIGN.md` | Both languages complete; page linked from the guide index | S | CX11–CX14 |

Shared files: `ChatView.tsx` is touched by DL01, DL03 and CX02–CX05. CX02 goes first after the DL
cards merge; CX03–CX05 then work in the split files and can run in parallel.

## W.7 Owner questions

**2026-12-12:** the owner gave Claude full authority. Answers and the questions that still need facts are in [decisions.md](decisions.md).

| ID | Question | Recommended default |
|---|---|---|
| QCX1 | **Touches QN15.** The compare card shows 2–4 finished answers. May it show them in columns when the window is wide, or tabs only? (It is one card in one thread, not live chats side by side.) | Tabs only; no columns |
| QCX2 | Are agent lanes in one thread (W.4.3) what you mean by "several agents at once", or do you want something else? | Lanes |
| QCX3 | Does the picked set of agents hold for the whole chat, or for one message? | The chat; `@name` adds one for one message |
| QCX4 | Most agents per message? | 4 (same as the team default and `parallelMax`) |
| QCX5 | IT policy: a new field for this limit, or reuse `agentTeamMaxParallel`? | Reuse |
| QCX6 | In Compare, who picks by default: the user or a judge agent? | The user; "Ask a judge agent" is a button |
| QCX7 | Two different local models in one message: refuse, or run in order with a reload? | Refuse, with "Use one model for all" |
| QCX8 | Remove the `/pipeline`, `/parallel` and `/group` dialogs once the agent bar ships, or keep both? Should slash commands have Vietnamese aliases (`/so-sanh`)? | Remove the dialogs, keep the commands; no Vietnamese aliases |

## W.8 Risks

| Risk | Effect | Answer |
|---|---|---|
| The lanes drift back into a grid | Breaks QN15 | One column, one open lane by default, QCX1 before CX13 |
| Clash with DL01–DL04 branches in `ChatView.tsx` | Merge pain, lost work | CX02 starts only after those merge; CX01, CX06, CX10 can start now |
| Splitting a 2,076-line component breaks behaviour | Regressions in queue, team chat, replay | CX02 changes no behaviour; existing tests plus a render-count test; one PR |
| Hidden options are not found | Users miss Only sources or CLI view | Active options show as chips; "+" menu has labels, not icons only; help lists them |
| Two agents change the same element | Wrong model data | One writer, always staged, overlap check (T26) at review |
| Approval fatigue with 4 agents | User allows without reading | One queue, agent name on each card, no bulk allow for writes |
| Cost surprise | 4 × tokens per message | Pre-send estimate, budget split, policy limit |
| Local model too slow in sequence | "At once" feels false on a laptop | Say "in order" in the UI; advise one local + cloud agents; LM19 later |
| A Revit add-in may not take parallel reads | Errors or a frozen host | Core queues host calls (CX15); to confirm with a host test on Windows |
| Budgets of W.3 are guesses | Wrong targets | CX01 measures first and may change the numbers, with a reason |
| Windowed list breaks find-in-chat, export and screen readers | Lost features | Try `content-visibility` first; windowing only if needed, with tests for each |
