# Appendix AL — Feature switches, task cards and the assistant

Plan of 2026-12-25. Owner request: develop the task part and the BIM assistant further, and let
functions be switched on and off ("cho phép bật tắt các chức năng"). This file is the plan; no code
is changed by it. Status of each card is in [tasks.md](tasks.md) (ids FT01–FT14, TK11–TK22,
BA46–BA49). Marks: `[UNVERIFIED]` = not checked on a real PC, phone or tenant; `[ASSUMPTION]` = a
choice of this plan that nobody has confirmed.

Source: three read-only studies of `main` at `f8d0dfa` (tasks, assistant, switches) and one critic
pass over them. The demo UI was looked at (`VITE_DEMO=1`). No real Core, phone, Windows PC or
Microsoft tenant was used, and no test was run.

## AL.1 Goal and fixed limits

**Goal.**

1. One page, **Settings → Features**, where every function has one switch.
2. One rule for what OFF means, the same for every function, held by the Core.
3. Task cards a user can edit, close once and find again.
4. The assistant's missing parts: ask box, reply draft, reasons in the user's language.

**Fixed owner limits that this plan keeps.**

- No paid service.
- AI keys and personal data stay on the PC in the local Core. No server-side secret or proxy.
- Install per user, no admin.
- No hard-coded model id.
- BIM assistant features live inside the existing Harness tabs. No separate app (owner 2026-12-17).
- **IT policy wins over roles. Roles win over user switches.**

**Card ids.** `TK01` is taken (Tekla, Appendix K), so the task cards start at `TK11`. The highest
assistant card was `BA45`, so the new ones start at `BA46`. `FT` is new.

## AL.2 What exists today

Paths are relative to the repository root.

| Part | State | Where |
|---|---|---|
| IT policy | One JSON file, machine-wide wins over per-user. A broken file means everything off. Read again while running | `packages/protocol/src/itPolicy.ts`, `apps/core/src/policy/policy.ts` |
| Roles | `roles/roles.json` in the team folder. One table from method to action, asked once per RPC. It gates actions (apply, publish, install), not features. No `assistant.*` method is in the table | `packages/protocol/src/roles.ts`, `apps/core/src/api/roleGate.ts` |
| User switches | No common place. Each feature has its own store and RPC. Two live in the browser's localStorage only (`t3.labs`, `t3.artifactScripts`) | `apps/desktop/src/core/labs.ts`, `artifactPrefs.ts` |
| One choke point | `handle()` runs the CLI, device, user-only, remote-policy and role gates for every RPC | `apps/core/src/api/server.ts` (about line 1004) |
| Live stop on a policy change | `policy.onChange` stops schedules, sessions, listeners and tool servers | `apps/core/src/app.ts` |
| Assistant | 54 `assistant.*` request methods. One user switch for the whole assistant (`enabled`), plus retention days and cloud | `packages/protocol/src/assistant.ts`, `apps/core/src/assistant/service.ts`, `apps/core/src/api/assistantRpc.ts` |
| Today | Zone list, Tasks / Updates / Closed, quick add, Team, This week, card detail, Start task | `apps/desktop/src/views/TodayView.tsx`, `TaskCard.tsx`, `TodayBasics.tsx`, `TodayTeam.tsx`, `TaskHelpers.tsx` |
| Sources | Folder, issues, checks, change sets, Outlook, Teams, To Do / Planner, Autodesk Docs, Excel register, MCP servers, pasted Zalo and WhatsApp, transcripts. Microsoft sources are proven on a fake Graph only | `apps/core/src/assistant/*Source*.ts`, `msGraph/*.ts` |
| Demo | Answers only `assistant.cards` and `assistant.card`. Team, This week, helpers, Settings → Assistant and Models → Zones show a red demo error | `apps/desktop/src/demo/today.ts` |

**Gaps.**

1. No feature registry and no `features.*` RPC. Schedules and agent teams have no user switch at all.
2. Three kinds of "off" with three behaviours. Policy off: the Core refuses. Labs off: the UI hides,
   the Core still answers. Assistant user switch off: the Core refuses most calls, the UI still
   shows an empty Today.
3. **Off is not fully off in the Core.** `assistantRpc.ts` lets `assistant.card` and
   `assistant.zoneMap` through when the assistant is off, so a card link still returns colleagues'
   text. The methods handled before that check are never refused. `assistant.brief.get` builds the
   brief from open cards with no on-check.
4. Turning the assistant on or off writes no audit row.
5. The assistant's timers still tick when the user turns it off. They do nothing. Whether the tray's
   "keep running" count includes them was not checked `[UNVERIFIED]`.
6. A card cannot be edited: no RPC for title, due date or a step. `assistant.correct` (zone,
   discipline) and `assistant.order` (pin, order) exist in the Core, and no desktop file calls them.
7. A task closed at its source stays open in Today. Done in Today does not touch the linked issue.
8. No task from a chat. The only chat tool is `tasks.ask`, read only.
9. No list across projects on the desktop. No filter for mine, overdue or waiting on. No search.
10. "Why here" is English in the Vietnamese UI, with a raw ISO date.
11. "Ask about cards" has no place in Today. The reply draft and "Make issue" of Appendix AB are not built.
12. The owner reviews in the demo, and the demo cannot show most of the assistant.

## AL.3 Design of the feature switches

### AL.3.1 Registry

One list in `packages/protocol/src/features.ts`. One entry per function:

```ts
{ id: "schedules", group: "automation", defaultOn: true,
  policy: (p) => policyAllowsSchedules(p),   // reuses the helpers of itPolicy.ts
  minRole: undefined,                        // lowest role that may turn it on; undefined = everyone
  needs: undefined,                          // parent id: off when the parent is off
  projectScoped: true,                       // may be turned off for one project
  store: "features",                         // or "own": the feature's existing setting
  methods: ["schedules.", "questions."],     // RPC name prefixes the gate refuses when off
  staysOn: ["schedules.list"],               // methods that answer when off (settings, delete)
  views: ["schedules"], settings: [], tools: [] }
```

A test fails when an RPC name group belongs to no feature and is not on a short "core, never off"
list (`core.*`, `policy.get`, `features.*`, settings, permissions, audit).

**First list.** Defaults keep today's behaviour, so an update changes nothing.

| Group | Features (default) |
|---|---|
| Assistant | `assistant` (on). Parts, each with `needs: "assistant"`: `assistant.brief`, `assistant.calendar`, `assistant.team`, `assistant.week`, `assistant.quickAdd`, `assistant.helpers` (context, who to ask, specs), `assistant.ask`, `assistant.updates`, `assistant.inboxCards`, `assistant.phoneToday` (all on), `assistant.push` (as stored) |
| Assistant sources | `assistant.source.<family>` for folder, issue, check, changeset, outlook, teams, planner, acc, mcp, excel, zalo, whatsapp, manual, transcript (all on; a connected source still needs its own sign-in) |
| Automation | `schedules` (on), `learning` (as stored, off), `batch` (on) |
| Agents | `agentTeams` (on), `externalAgents` (on), `desktopControl` (as stored, off), `userTools` (on), `codeMode` (as stored) |
| Connect | `webConnector` (as stored, off), `phones` (as stored), `teamSync` (as stored, off), `teamsPosts` (on), `cli` (as stored) |
| Models and knowledge | `localModel` (on), `knowledgePacks` (on), `artifacts` (on), `artifactScripts` (off) |
| Advanced (today's Labs) | `a2a`, `groupChat`, `router`, `vectorMap` (all off) |

Safety settings are not features and stay where they are: run guards, "Review file writes",
permissions, RAM guard, proxy.

### AL.3.2 Precedence

`resolveFeature(id, { policy, role, team, project, user })` gives `{ on, lockedBy?, contact? }`.

| Order | Layer | Effect | `lockedBy` |
|---|---|---|---|
| 1 | IT policy | Off in the policy: off and locked. Nobody on the PC can turn it on | `policy` |
| 2 | Role | Role below `minRole`, or the id is in the Owner's team-wide off list (FT12): off and locked | `role` |
| 3 | Parent | `needs` is off: off | `parent` |
| 4 | Project | The id is in the project's off list (FT11): off for that project only | `project` |
| 5 | User | The user's own switch | — |
| 6 | Default | `defaultOn` | — |

A lower layer can only narrow. No layer can turn on what a higher layer turned off.

**Paired devices** are a separate check that already runs first (`deviceMayCall`,
`packages/protocol/src/devices.ts`). A phone can never do more than its device scope. A phone may
read `features.get`. It cannot call `features.set`. A feature that is off is refused for the phone
too.

**Honest limit**, the same as Appendix AJ: on a PC the user owns, a role is governance and audit,
not security. Only the machine-wide policy file is a real lock.

### AL.3.3 What OFF means

One rule. One generated test per feature proves it.

1. **Hidden.** No rail entry, no Go to (Ctrl+K) row, no slash command, no Settings section, no
   Connections panel, no phone tab. A deep link shows one card: "Turned off in Settings →
   Features", with a button to the page. A locked feature says why: "Managed by your organization"
   with the IT contact, "Lead only", "Needs: Assistant" or "Off for this project".
2. **Refused by the Core.** The gate in `handle()` asks the registry before the method runs. Reads
   are refused too. Error `forbidden` with the Features text or the existing policy text. Only the
   methods in `staysOn` answer: the feature's own settings, and for the assistant
   `assistant.sources` and `assistant.sources.forget`, so "Delete what was read" still works.
3. **Background stops.** Timers stop, listeners close, tool servers leave the agent's tool list.
   The same listeners that `policy.onChange` uses. One timer stays: the assistant's retention
   clean-up, because it is a privacy promise.
4. **Nothing is deleted.** Stored signals, cards, files and rows stay and are hidden. ON shows them
   again and starts the timers. Deleting is a separate button.
5. **One audit row per change:** who, which feature, from, to. It shows in Settings → Activity.

### AL.3.4 Storage

The studies proposed two stores. This plan chooses one rule: **one switch per thing, in the Core.**

- New `features.json` in the Core's data folder (like `ui.json`). It holds only the user's
  switches for features with `store: "features"`.
- A feature that already has a setting keeps it as the only source of truth (`store: "own"`):
  `assistant.settings.enabled`, `desktop.set`, `webConnector.setEnabled`, `team.set.enabled`,
  `learning.enabled`, the week plan and wrap (`assistant.week.set`), the brief
  (`assistant.brief.set`). The Features page reads and writes it through the registry. No copy, no
  migration.
- The policy's `assistantPush` stays the policy layer of `assistant.push`.
- Per-project source settings stay as the per-project detail: `assistant.outlook.set` (mail,
  calendar, Teams, Planner) and the per-server `on` of `assistant.taskSources.set`. A source is
  read only when the policy allows the family, **and** `assistant.source.<family>` is on, **and**
  the project's own setting is on.
- The two browser switches move into the Core once (FT09), then the localStorage keys are removed.
- Nothing is stored on a server.

## AL.4 Cards

Size: S = up to a day, M = two to three days, L = a week. Tier: haiku = mechanical and docs, sonnet
= normal feature work, opus = Core enforcement or design-heavy.

### AL.4.1 Feature switches (FT)

| Id | What | Files | Done when | Size | Tier |
|---|---|---|---|---|---|
| FT01 | Registry and resolver: the list of AL.3.1, `resolveFeature()`, `featureOfMethod()`, the off message, RPC schemas `features.get` / `features.set`. All six layers of AL.3.2 are in the resolver from the start. No behaviour change yet | new `packages/protocol/src/features.ts` + test, `index.ts`, `api.ts` | A table test of (policy, role, parent, project, user) → `{on, lockedBy}` for every feature. A test fails when an RPC name group has no feature and is not on the "never off" list | M | opus |
| FT02 | Core store and gate: `FeatureStore` (`features.json`), adapters for `store: "own"`, `FeatureSwitches` with `onChange`, one check in `handle()` before the role gate, `features.get` (UI and device), `features.set` (UI only, refused when locked), one audit row per change, a push to the UI on a policy change | new `apps/core/src/features/{store,switches}.ts`, `apps/core/src/api/server.ts`, `apps/core/src/app.ts` | A Core test generated from the registry: off → one write and one read method answer `forbidden`; `staysOn` methods, `features.get` and `policy.get` answer; on → they answer again; data files are unchanged; an audit row exists; a device's `features.set` is refused. Needs FT01 | M | opus |
| FT03 | The assistant off is really off: close the holes of AL.2 gap 3 (`assistant.card`, `assistant.zoneMap`, `assistant.cards`, `assistant.brief.get`, `assistant.phone.today` and the methods before the old check); stop the scan and brief timers, keep the retention clean-up; remove the `tasks` tool server and add it back on ON; an audit row for `assistant.settings.set {enabled}`; check the tray count | `apps/core/src/assistant/service.ts`, `apps/core/src/api/assistantRpc.ts`, `apps/core/src/app.ts` (tasks tool server only) | Core test with a fake clock: after off, every `assistant.*` method outside `staysOn` is refused, the tool list has no `tasks` tool, no scan runs; after on, all return and the card count in SQLite is the same. Needs FT02 | M | opus |
| FT04 | Settings → Features page: groups, rows, switch, lock chip with its reason, a link to the feature's own settings, parts and sources as sub-rows under their parent, search index entry; hook `useFeature(id)`; demo data for `features.get` | new `apps/desktop/src/views/FeaturesSettings.tsx` + test, new `apps/desktop/src/core/features.ts`, `SettingsView.tsx`, `views/settingsIndex.ts`, new `demo/features.ts` (one line in `demo/socket.ts`), `i18n/en.ts`, `vi.ts` | Render test with four states (free, policy, role, parent): each lock shows its reason. i18n key test passes. Screenshot of `/demo` → Settings → Features, light and dark. Needs FT02 | M | sonnet |
| FT05 | Hide everywhere: `<FeatureGate>`; the rail, Ctrl+1..9, Go to, slash commands, Connections panels, Settings sections and the phone's tabs filter by the registry; the deep-link card; Today reads the user's switch, not only the policy | `apps/desktop/src/App.tsx`, `core/composer.ts`, `ConnectionsView.tsx`, `SettingsView.tsx` (filter only), `ViewShell.tsx`, `remote/RemoteApp.tsx` | A UI test generated from the registry: for each feature with a view, off → no rail id and no Go to row. With the assistant off, no Today on the desktop and the phone. Screenshot with schedules and agent teams off. Needs FT04 | M | sonnet |
| FT06 | The master switches that are missing: `schedules`, `agentTeams`, `userTools`, `externalAgents`, `localModel`, `knowledgePacks`, `teamsPosts`, `batch`. Their timers and listeners stop on off and start on on | `apps/core/src/schedules/service.ts`, `api/agentTeamsRpc.ts`, `packs/service.ts`, `providers/localModel.ts`, `apps/core/src/app.ts` | A Core test per feature: off → the background tick does nothing (fake clock) and Run now is refused with the Features text; on → schedules, teams and packs are still listed. Needs FT02 | M | sonnet |
| FT07 | Assistant sources, one list: a switch per source family (`assistant.source.<family>`). `sourceAllowed()` = policy and user switch and the project's own setting. Off pauses reading and keeps what was read; "Delete what was read" stays a separate button; the sources table shows the state | `apps/core/src/assistant/service.ts`, `store.ts`, `assistantRpc.ts`, `packages/protocol/src/assistant.ts` (`AssistantSourceRow`), `apps/desktop/src/views/AssistantSettings.tsx` | Core test: `folder` off → `assistant.scan` makes no new signal and the old ones stay; on → they are read. A family the policy forbids shows locked. Needs FT03, FT04 | M | sonnet |
| FT08 | Assistant parts: brief line, calendar strip, Team, This week, quick add, helpers, Updates tab, Inbox cards, phone Today. The Core refuses the RPC of a part that is off. Today, the card detail, the Inbox and the phone hide it. One quiet line with a link to the switch where a part was | `apps/core/src/assistant/service.ts`, `assistantRpc.ts`, `TodayView.tsx`, `TodayBasics.tsx`, `TodayTeam.tsx`, `TaskHelpers.tsx`, `core/inboxState.ts`, `remote/RemoteToday.tsx` | Vitest: with `assistant.team` off, Today renders no Team block and `assistant.team` is refused; the week plan switch on the page and in Settings → Assistant are the same value. Needs FT03, FT04 | M | sonnet |
| FT09 | Labs moves into the Core: four features (`a2a`, `groupChat`, `router`, `vectorMap`) and `artifactScripts`. `t3.labs` and `t3.artifactScripts` are read once, written through `features.set`, then removed. The Labs section goes | `apps/desktop/src/core/labs.ts`, `artifactPrefs.ts`, `LabsSettings.tsx` (deleted), `SettingsView.tsx` (the Labs section only), `ChatView.tsx`, `ImproveView.tsx`, `KnowledgeView.tsx`, `AgentsPanel.tsx` | Test: a browser with `t3.labs` on → after the first start all four are on in `features.get` and the key is gone. `group.run` is refused when `groupChat` is off. A group chat made before still opens after on. Needs FT04 | M | sonnet |
| FT10 | IT policy for every feature: one field `features: { <id>: "on" \| "off" }` for the features with no field today; the locked policy covers them; one policy line per feature from the registry; the Rust list kept equal; the IT guide's table checked against the registry | `packages/protocol/src/itPolicy.ts` + test, `features.ts` (the policy function only), `apps/desktop/src-tauri/src/policy.rs`, `PolicyNote.tsx`, `docs/it-deployment.md` §5 | `itPolicy.test.ts`: every registry id is a policy field or in `features`. A doc test compares the table with the registry. `cargo test` passes. Needs FT02 | M | sonnet |
| FT11 | Per-project off list: `features: { disable: [ids] }` in `.t3lab/project.json` (same shape as `checks`). It only narrows. Only for `projectScoped` features. The page shows "Off for this project" | `packages/protocol/src/projectFile.ts`, `apps/core/src/assistant/service.ts`, `schedules/service.ts`, `ProjectSettings.tsx` | Core test: two projects, one with `disable: ["assistant"]` → a scan reads only the other; the global switch is unchanged; an unknown id gives a note, not an error. Needs FT06, FT08 | S | sonnet |
| FT12 | Roles reach features and the assistant, built on the assumption of QFT1: `minRole` in force; an Owner's team-wide `features` off list in `roles/roles.json`; assistant methods in the role table (a Viewer reads only; a Member may accept, finish and snooze cards and quick add; a Lead may assign, nudge, change sources and zones); lock + "Lead only" on refused buttons. Without a roles file nothing changes | `packages/protocol/src/roles.ts`, `apps/core/src/api/roleGate.ts`, `apps/core/src/team/roles.ts`, `TaskCard.tsx`, `demo/roles.ts` | Core test with a fake roles file: a Viewer's `assistant.assign` and `features.set` for desktop control are refused, a Lead's pass; policy off still wins; one test per matrix row. Needs FT02, FT08 | M | opus |
| FT13 | User guide page for Features, the row in the guide's index, and the root README | new `docs/user/features.md`, `docs/user/README.md`, `README.md` | The page names each group, what OFF means and each lock reason. No claim that was not built | S | haiku |
| FT14 | **Owner:** check on a real Windows PC with a machine-wide `policy.json`, and on a real tenant: each lock shows the contact; schedules and the assistant off lower the tray's "keep running" count; Outlook and Teams sources off | — | The owner's screenshots; a note in [done.md](done.md) | S | owner |

### AL.4.2 Task cards (TK)

"Switch" = the feature id the card registers or sits behind.

| Id | What | Files | Done when | Size | Tier | Switch |
|---|---|---|---|---|---|---|
| TK11 | Demo data for the whole assistant: answers for brief, calendar, team, week, digest, people, context, who to ask, specs, inbox, settings, sources, task sources, zones, zone map and a signed-out Microsoft status. Two sample cards from Outlook and one pasted from Zalo, labelled as samples. Fix the dead `revizto-clash-plan` step link. Accept, Done and Snooze change the card in memory | `apps/desktop/src/demo/today.ts`, `demo/socket.ts`, `demo/socket.test.ts` | On `/demo`: Today, the card detail, Settings → Assistant and Models → Zones show no "This is a demo…" error. A test lists the faked methods | M | sonnet | — |
| TK12 | Edit a card: new `assistant.edit` (title, due date, tick a step; marked `by: "user"`). Steps become checkboxes, the due tag opens a date input, progress "2 / 3" on the row. A user edit survives the next scan | `packages/protocol/src/assistant.ts`, `packages/assistant-core/src/cards.ts`, `apps/core/src/assistant/service.ts`, `assistantRpc.ts`, new `apps/desktop/src/views/CardDetail.tsx` (moved out of `TodayView.tsx`), `TaskCard.tsx` | Core test: an edited title and a ticked step are kept after a scan. UI test for the checkbox and the date. Screenshot of the detail in edit | M | sonnet | `assistant` |
| TK13 | Fix zone and discipline, pin and move: the zone and discipline chips are editable and call `assistant.correct`, with the offered alias as Yes / No. A pin button and "move up / down" (keyboard reachable) call `assistant.order`. "Reset order" per zone | `CardDetail.tsx`, `TaskCard.tsx`, `apps/desktop/src/core/today.ts` | Vitest: picking a zone calls `assistant.correct` and the card moves group; a pinned card renders first with the pin icon | S | sonnet | `assistant` |
| TK14 | The detail has the row's actions, plus my note: Snooze, Assign, Mark done and Pin in the detail. A "Note" field adds the user's own line to the timeline (source `manual`) | `CardDetail.tsx`, `apps/core/src/assistant/service.ts`, `assistantRpc.ts` | UI test: every row action exists in the detail; a note shows in the timeline and survives a scan | S | sonnet | `assistant` |
| TK15 | Closed at the source closes the card: when every work signal of a task is **reported closed** by its source (issue resolved, register row closed, MCP item closed, a To Do or Planner task read back as completed), the card goes to Done with a history line and an Undo. Never because an item is missing from a read: a deleted task, an unpicked list or a failed read closes nothing. Never for a card the user reopened by hand | `apps/core/src/assistant/cards.ts`, `localSources.ts`, `msGraph/tasks.ts`, `service.ts`, tests `assistantCards.test.ts`, `assistantTaskSources.test.ts`, `features.ts` (one entry) | Tests: an issue set to resolved moves its card to Closed; a To Do task read as completed does the same; a task that is only missing, and a failed read, leave the card open; a manual reopen is kept. To Do and Planner on the fake Graph only `[UNVERIFIED]` | M | sonnet | `assistant.closeAtSource` (on) |
| TK16 | One Done for card and issue: Done on a card with `links.issueId` offers "Also resolve the issue" (one press, remembered per project). The issue board row gets "Open task" | `apps/core/src/assistant/service.ts`, `apps/core/src/issues/store.ts`, `TodayView.tsx`, `IssuesBoard.tsx` | Test: Done with the option on sets the issue to resolved and writes one audit row. UI test for "Open task" | S | sonnet | `assistant` |
| TK17 | Task from chat: tool `tasks.add` (risk "write", staged: the user sees title, due and zone before the card is made; chat text is fenced as data). "Make a task" in the answer menu and the slash list. The card keeps `links.conversationId`; the chat shows a chip that opens the card. A Viewer is refused | `apps/core/src/tools/projectTasks.ts`, `apps/core/src/assistant/service.ts`, `AnswerMenu.tsx`, `ChatView.tsx`, `core/composer.ts`, `features.ts` (one entry) | Tool test: `tasks.add` makes one card with the chat's id and needs approval; off → the tool is not in the list. UI test for the menu item. Screenshot of the chip | M | opus | `assistant.chatTasks` (on) |
| TK18 | My tasks across projects: Today with no project, and an "All projects" choice, lists every project's open tasks grouped by project, as the phone already does. Opening a card switches the project | `apps/core/src/assistant/service.ts` (`cards` with no project), `TodayView.tsx`, `core/today.ts`, `demo/today.ts` | Core test: `assistant.cards {projectId: null}` returns the open tasks of two projects in rank order. Screenshot of the grouped list | S | sonnet | `assistant` |
| TK19 | Quick filters and search in Today: chips Mine, Overdue, Due this week, Waiting on, Unassigned; a search box over title and ids (RFI-031); group by zone or by due date | `apps/desktop/src/core/today.ts`, `TodayView.tsx`, `TodayView.test.tsx` | A pure test per filter. Screenshot at 960 px with the chips on one line | S | sonnet | `assistant` |
| TK20 | First-run guide and a true lead text: a project with no zones, or no source beyond the folder, shows up to four steps with one button each (Propose zones, Connect Microsoft 365, Pick a To Do list or Planner plan, Add the first task). The lead names the sources that are really on | `TodayView.tsx`, `i18n/en.ts`, `vi.ts` | UI test: a project with no zones shows the steps and each button opens the right screen. Screenshot | S | sonnet | `assistant` |
| TK21 | **Owner decision first (QTK1):** shared tasks through the team folder. A new team item kind `task`: an assigned card is written to the team folder with `by.account`; the assignee sees it in the Inbox; Accept, Decline and Done are written back | `packages/protocol/src/team.ts`, `apps/core/src/team/sync.ts`, `service.ts`, `InboxView.tsx` | Test with two Cores on one temp folder: assign on A appears on B, accept on B shows on A. Then a real OneDrive or SharePoint folder with two accounts (owner) | L | opus | `assistant.sharedTasks` (off) |
| TK22 | **Owner decision first (QTK2):** write back to To Do and Planner. Done completes the task at Microsoft; Add can create one in a chosen list. Needs `Tasks.ReadWrite` in place of `Tasks.Read` | `apps/core/src/assistant/msGraph/tasks.ts`, `microsoft/auth.ts`, `MicrosoftPanel.tsx` | A fake Graph test for PATCH and POST, then a real tenant (CN01, CN04) | M | sonnet | `assistant.writeBack` (off) |

### AL.4.3 Assistant (BA)

| Id | What | Files | Done when | Size | Tier | Switch |
|---|---|---|---|---|---|---|
| BA46 | "Why here" in the user's language: rank reasons as codes with values (`{code: "dueWeekday", date, from}`) beside the text. The UI formats them with i18n and the locale's date | `packages/assistant-core/src/rank.ts`, `packages/protocol/src/assistant.ts` (`rankWhy`), `TaskCard.tsx`, `i18n/en.ts`, `vi.ts` | Vitest in `vi`: "Vì sao: Hạn Chủ nhật (…)", no raw ISO date | S | sonnet | `assistant` |
| BA47 | Ask box in Today: one input above the cards that calls `assistant.ask` and shows the sentences with numbered citations. A click opens the cited card | new `apps/desktop/src/views/TodayAsk.tsx` + test, `TodayView.tsx` (one mount), `i18n` | Vitest: an answer renders citations; a click opens the card; off → no box | S | sonnet | `assistant.ask` |
| BA48 | Reply draft, "Make issue" and "Make task": "Draft reply" on a card whose newest line is a question or a request. The text is rule-built from the card's cited lines (no model needed), shown in a box with Copy, and never sent. "Make issue" files a Harness issue linked to the card. "Make task" turns an update into a task | new `packages/assistant-core/src/reply.ts` + test, `apps/core/src/assistant/service.ts`, `assistantRpc.ts`, `packages/protocol/src/assistant.ts`, `CardDetail.tsx`, `InboxView.tsx`, `features.ts` (one entry) | Unit test: every draft sentence cites a signal id. Core test: Make issue sets `issueId` on the card. No send call exists | M | opus | `assistant.replyDraft` (on) |
| BA49 | User guide and README for the new Today: check the lines wave 3 wrote (edit, pin, filters, all projects), add task from chat, ask box, reply draft | `docs/user/project-assistant.md`, `docs/user/issues.md`, `README.md` | Each built card of AL.4.2 and AL.4.3 has its lines in the guide. No claim that was not built | S | haiku | — |

**Not new cards.** The real-tenant test of Outlook, Teams and Planner is BA14 and CN04. Zalo OA and
Revizto signals are BA19 and BA23. Shared UI parts are BA35 (design-system repo first).

## AL.5 Order of work

Four waves. One scope and one draft PR per wave. In a stage, groups touch different files. The
shared files (`i18n/en.ts`, `vi.ts`, `app.css`, `packages/protocol/src/index.ts`) get small
targeted edits only.

| Wave | Branch | Stage → groups (tier) |
|---|---|---|
| 1. Switches: registry, gate, page | `claude/feature-switches-core` | 1: FT01 (opus). 2: FT02 (opus); TK11 demo data (sonnet). 3: FT03 (opus); FT04 (sonnet). 4: FT05 (sonnet); FT13 docs (haiku) |
| 2. Switches for everything | `claude/feature-switches-all` | 1: FT06 (sonnet); FT07 + FT08 (sonnet); FT09 (sonnet). 2: FT10 (sonnet); FT11 (sonnet); FT12 (opus) |
| 3. Task cards | `claude/today-task-cards` | 1: TK12 + TK13 + TK14 (sonnet). 2: TK15 (sonnet). 3: TK16 + TK18 + TK19 + TK20, with their lines in the user guide (sonnet) |
| 4. Chat and ask | `claude/assistant-chat-and-ask` | 1: TK17 (opus); BA46 (sonnet). 2: BA48 (opus); BA47 (sonnet). 3: BA49 docs (haiku) |

Why this order: tasks and assistant cards register their own switch, so the registry comes first.
TK11 is in wave 1 because the owner reviews in the demo and cannot see the assistant's settings
there today.

## AL.6 Risks and what was not checked

| Risk | Answer |
|---|---|
| People read a switch or a role as security | The honest limit of AL.3.2 is in the guide (FT13). Only the machine policy is a lock |
| The new gate refuses a method the UI needs at start | FT01's "never off" list and `staysOn`; FT02's generated test calls both kinds |
| Two switches for one thing | AL.3.4: a feature with its own setting keeps it; the page writes through it |
| A card closes by mistake | TK15 closes only on a positive "closed" from the source, with Undo |
| Colleagues' text leaves the PC | TK21 is not built before the owner says yes (QTK1) |
| A lean first run is wanted | Defaults keep today's behaviour; a different default is one line per feature (QFT2) |

Not checked: the phone UI and the web shell were not run; the tray's "keep running" count; that
`handle()` has no caller that skips it; any real Graph call; the Vietnamese UI beyond one
screenshot. Line numbers in the studies were not re-checked one by one. The Board in
[README.md](README.md) still lists some branches as waiting that are merged in `main` (#231–#238);
this plan did not correct those lines.

## AL.7 Questions for the owner

| # | Question | Suggested |
|---|---|---|
| QFT1 | Roles and features: which role may turn on which feature, and may the Owner turn a feature off for the whole team? | A Viewer cannot turn on desktop control, web chats, external agents, Builder tools, agent teams or team sync. A Viewer only reads cards; a Member works on cards; a Lead assigns, nudges and changes sources. The Owner may keep a team-wide off list |
| QFT2 | Defaults: keep today's behaviour, or a lean first run (agent teams, batch and Improve off for a new BIM user)? | Keep today's behaviour |
| QFT3 | Labs: four switches (A2A agents, group chat, router, vector map) or one "Advanced" switch for all four? | Four switches in one "Advanced" group |
| QTK1 | Shared tasks: may an assigned task, with its excerpt of a colleague's mail or chat, be written to the shared team folder so the assignee sees it? | Not now. Assign stays a private note until a team asks |
| QTK2 | Write back: may Done in Today complete the task in To Do or Planner? It needs a write permission from IT, and today's rule is "never written back" | Not now. Decide after the real-tenant test (CN04) |
