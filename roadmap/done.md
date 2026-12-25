# Done log (newest first)

**Rule:** add one row when work **that has a task id** is pushed or merged. A fix or a small change without
a task id gets no row here; it is in [CHANGELOG.md](../CHANGELOG.md) and in the PR list. The task's status is in [tasks.md](tasks.md).

In the Commit column, 🟢 "this PR" means the row was written in the PR that brings the work; put the PR link there after the merge.

## 2026-12-25 — Task from chat, ask box, reply draft, reasons in the user's language (TK17, BA46–BA49)

Tested with an in-memory Core, fakes and the demo UI only: no real Windows PC, phone or Microsoft tenant. The approval card of `tasks.add` was tested through the Core's WebSocket, not seen in a browser. The demo fakes the ask box, the reply draft, Make issue and Make task with sample answers.

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | TK17 | Chat tool `tasks.add` (risk "write", on the hard list as `CHAT_TASK_TOOL`: it asks in every mode, also after an "Allow for this chat" rule; a Viewer is refused). One card with `links.conversationId` and the approved title, due date and zone; a text about an existing card adds a line there. "Make a task" in the answer menu and `/task <text>` call the tool with no model; the approval card shows title, due and zone. Chips above the composer open the card. Switch `assistant.chatTasks` (on; IT policy key, project off list): off takes the tool, the menu item, `/task` and the chips away |
| 🟢 `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | BA46 | `rankCards` sets `rankCodes` (a code with its values) beside the unchanged `rankWhy` text. The task row and the card detail say them with i18n and the locale's date, with no arrow or middle dot; a card with no codes keeps its text. The demo's cards carry codes |
| 🟢 `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | BA47 | New `TodayAsk.tsx`: one input above quick add that calls `assistant.ask` and shows the sentences with numbered citations; a click opens the cited card. Mounted only when `assistant.ask` is on for the project |
| 🟢 `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | BA48 | New `reply.ts` (rules, no model: every sentence cites a signal) and `assistant.replyDraft`, `assistant.makeIssue` (sets `links.issueId`; the issue's own signal goes on the card, so the next scan makes no second card), `assistant.makeTask` (an update becomes a proposed task). New `CardReply.tsx` in Today's card detail and the Inbox: an editable box with Copy, and no send call. Switch `assistant.replyDraft` (on); the two writes need the role action `workCards`; device-never and user-only |
| 🟢 `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | BA49 | `docs/user/project-assistant.md` (ask box, task from chat, draft reply, Make issue, Make task, Why here, in English and Vietnamese), one bullet in `docs/user/issues.md`, the README row |

## 2026-12-25 — Task cards: edit, pin, note, close at the source, Done with the issue, all projects, filters, first-run steps (TK12–TK16, TK18–TK20)

Tested with an in-memory Core, a fake Graph and the demo UI only: no real Windows PC, phone or Microsoft tenant. The demo fakes edit, note, pin, move and the zone fix in memory.

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | TK12 | `assistant.edit` sets a task's title, its due date (or removes it) and a step's tick; `titleBy` / `dueBy` keep the person's title and date when the card is built again from its signals. New `CardDetail.tsx` (moved out of `TodayView.tsx`) with the title form, a date input behind the due tag and step checkboxes; the row shows "2 / 3" once a step is ticked. Device-never and user-only like the other card calls; a Viewer is refused (`workCards`) |
| 🟢 `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | TK13 | The detail's zone and discipline selects call `assistant.correct`, with Yes / No for the words the Core offers to learn. Pin and Move up / down as icon buttons on the row and buttons in the detail call `assistant.order`; "Reset order" per zone group. Moving is offered only in the zone view with no search or filter |
| 🟢 `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | TK14 | The detail has Snooze, Assign, Mark done, Pin and Move. `assistant.note` adds the person's line (200 characters) to the timeline as a `manual` signal: it is kept when the card is built again, and refused when the manual source is off |
| 🟢 `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | TK15 | A scan moves an open task to Done when every work signal's item is reported closed by what was just read (issue resolved or closed, register row closed, MCP item closed, a To Do or Planner task read back as completed). The history line has `by: "source"`; the card says why it closed, and Reopen undoes it and is never undone by a later scan. A missing item, an unpicked list and a failed read close nothing. Switch `assistant.closeAtSource` (on; Features page, IT policy key, project file). To Do costs one more read per list (completed tasks, one page) |
| 🟢 `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | TK16 | `assistant.setState` takes `resolveIssue`: Done then sets the card's open issue to Resolved, named in the same audit row. "Also resolve the issue" is a checkbox beside Mark done in the detail, off by default and remembered per project on this PC; the row's Done follows it. The issue board row has "Open task" |
| 🟢 `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | TK18 | `assistant.cards {projectId: null}` returns the open tasks of every project in rank order (projects whose file turns the assistant off are left out). Today with no project, and the "All projects" button, list them grouped by project; opening a card switches the project. No pin, move or assign in that list |
| 🟢 `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | TK19 | Search over title, lines and ids ("rfi 31" finds RFI-031, accents ignored), chips Mine, Overdue, Due this week, Waiting on, Unassigned, and group by zone or due date. All in `core/today.ts`, a pure test per filter |
| 🟢 `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | TK20 | A project with no zones, or no source beyond the folder, issues and checks, shows up to four steps with one button each (Propose zones, Connect Microsoft 365, Pick a list or plan, Add the first task). The lead under Today names the source families that are on |

## 2026-12-25 — Feature switches for every function: master switches, sources and parts, Labs, IT policy (FT06–FT10)

FT11 (per-project off list) and FT12 (roles) are built in part on the same branch and stay ⏸ in [tasks.md](tasks.md). Tested with an in-memory Core and fakes, seen in the demo UI only.

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | FT06 | Off stops the background work, on starts it again with what was stored: the schedule timer and its running runs (missed times are not caught up, no schedule is disabled), a running team plan pauses and a new team chat is refused, the Builder tool server and the artifact tool server leave the agents, external agent sessions close, no automatic Teams post or Teams question, the daily pack check, the built-in model and pack downloads. Batch is refused by the gate. Also: A2A off serves no published agent, the router off keeps its table and does not route. Not stopped: a batch that already runs; installed packs are still used by checks and glossaries |
| 🟢 `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | FT07 | One switch per source family (`assistant.source.<family>`): a source is read only when the policy allows it, its switch is on and the project's own setting is on. Off: the folder is not listed, the Microsoft families are not asked for, MCP, Autodesk Docs and the register are skipped, adding by hand, a shared chat and a transcript are refused; what was read stays. `AssistantSourceRow.off`, shown as "off" with a link in Settings → Assistant |
| 🟢 `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | FT08 | The parts of the assistant: the Core refuses the RPC of a part that is off (the brief is not made, This week is the same switch as the two reminders in Settings → Assistant, the phone's quick add, the chat's `tasks.ask`). Today names the parts that are off in one quiet line with a link to Features, has no Updates tab, and the card detail and the phone say where the helpers, brief and quick add were. The Inbox shows no assistant cards |
| 🟢 `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | FT09 | Labs is gone: `a2a`, `groupChat`, `router`, `vectorMap` and `artifactScripts` are switches in the Core. `t3.labs` and `t3.artifactScripts` are written through `features.set` once and removed; a locked switch or a Core error keeps the key. Without a key, an install that used one of the four gets all four on, one that used none gets them stored off; until the app has decided, the Core answers as before. `#labs` opens Features |
| 🟢 `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | FT10 | IT policy for every feature: `features: { <id>: "on" \| "off" }` for the 19 ids with no field of their own; an unknown id, or one that has its own field, locks the file; the locked policy turns all off; the Rust list is kept equal by a test; one "Managed by your organization" line per function; the IT guide's table is checked against the registry by a test. `features.learning: "off"` stops the review of runs |

## 2026-12-25 — Feature switches: registry, Core gate, assistant really off, Features page, demo data (FT01–FT05, FT13, TK11)

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | FT01 | `packages/protocol/src/features.ts`: the list of features (assistant and its parts, one per source family, automation, agents, connect, models, today's Labs), `resolveFeature()` with all six layers (IT policy > role and the Owner's list > parent > project > user > default), `featureOfMethod()`, `featureRefusing()`, the off messages, and the schemas of `features.get` / `features.set`. A test fails when an RPC name group has no feature and is not on the never-off list. The read `assistant.week` answers while that part is off: its switch is the Monday plan and Friday wrap reminders, and people who turned both off still read This week (FT08 hides the block) |
| 🟢 `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | FT02 | `apps/core/src/features/{store,switches}.ts`: `features.json` holds only the user's switches of `store: "features"`; a feature with its own setting is read and written there. One check in `handle()` before the role gate; `features.get` for the desktop and a paired device, `features.set` for the desktop only and refused while locked; one row per change in `feature_audit`, shown in Activity as "Feature turned on or off"; a push `{type: "features"}` after a switch, a feature's own setting or the IT policy changed. The role and project layers get no input yet (FT12, FT11). The four Labs features answer until their switch is decided in the Core (FT09) |
| 🟢 `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | FT03 | The assistant off (user or IT policy): every `assistant.*` method outside `staysOn` is refused, also by `assistantRpc` itself; the scan and brief timers stop and a running scan ends, the retention clean-up goes on; the agents' `tasks` tool server leaves and comes back; `assistant.settings.set {enabled}` writes an audit row. Cards and signals stay |
| 🟢 `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | FT04 | Settings → Features (`FeaturesSettings.tsx`): groups, one row and switch per feature, parts and sources under the assistant, a tag with the lock reason, a link to the feature's own settings, a search entry; `useFeature()`; the demo keeps switches in memory and refuses the calls of a function turned off there, as the Core does. Labs and Artifact scripts have a link, not a switch, until FT09 |
| 🟢 `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | FT05 | Off hides: the rail, Ctrl+1..9, Go to, `/lead` `/team` `/plan`, the Settings sections Local model and Knowledge packs, Connections → Teams, the Builder tabs Agent teams and Tools, Models → Zones, Connections → WhatsApp, Zalo and the Outlook sources (with the assistant), the phone's Today and Teams tabs and its Batch link. A link to a hidden place shows one card with the reason and **Open Features**. A feature with its own setting keeps its Settings section, where it is turned on and emptied |
| 🟢 `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | FT13 | `docs/user/features.md`, the guide's index and the root README: the groups, what OFF does, each lock reason, and what is not built yet |
| 🟢 `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | TK11 | The demo answers the assistant's reads (brief, calendar, team, week, digest, people, helpers, inbox, settings, sources, task sources, zones, zone map, a signed-out Microsoft status), has two sample Outlook cards and one Zalo card, and changes a card in memory on Accept, Start, Done, Dismiss, Reopen, read and Snooze. The `revizto-clash-plan` step link opens |

## 2026-12-24 — One Connect for Microsoft 365, the "Ask IT" card, IT page (CN02, CN03, CN05)

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/microsoft-one-connect`, [#239](https://github.com/thanhtranarch/t3lab_harness/pull/239) | CN02 | **Connect** replaces Sign in (`microsoft.signIn` with `connect: true`): the base scopes first, then the Core sends the same browser tab to one request for every read scope (`apps/core/src/microsoft/auth.ts`). A refused, cancelled or unanswered second request leaves the user signed in; **Allow all sources** asks again; the per-source Allow buttons stay. The card lists each source (`MS_SOURCES` in the protocol) as **Works after sign-in**, **Needs your IT once** or **Ready** (only when Microsoft granted its scopes). The consent comments in `microsoft.ts` and `docs/user/microsoft-365.md` now say what AI.3.2 says. Tests on the fake authority: two trips reach Outlook, chats, tasks and channels. **Not tried on a real tenant:** that one mixed request passes in one trip is still the card's assumption (CN04) |
| 🟢 `claude/microsoft-one-connect`, [#239](https://github.com/thanhtranarch/t3lab_harness/pull/239) | CN03 | AADSTS65001, AADSTS90094 or `consent_required`, on the redirect or on the code exchange while signed in, sets `askIt.adminConsentUrl` in the status (signed-in tenant id and client id; kept across restarts; cleared when every read scope is granted, at sign-out, or when another tenant signs in). The card shows the waiting sources, **Copy link for IT**, **Copy message** in English and Vietnamese, and **Check again**. A user who says no gets no card. **Limits:** when Microsoft's own "Need admin approval" page does not send the browser back, no card shows (the user presses Cancel and stays signed in); a refusal of the basic sign-in itself shows only the error; the link has no `redirect_uri`, so what the admin sees after approving is unchecked. Fake authority only (CN04) |
| 🟢 `claude/microsoft-one-connect`, [#239](https://github.com/thanhtranarch/t3lab_harness/pull/239) | CN05 | `docs/it-deployment.md` section 5a "Approve T3Lab Harness in one step (Microsoft 365)": the link form, each permission the app asks for with its reason, limit to a group, revoke, the transcript switch, tokens stay on the PC. The "Ask IT" message carries the address of that section (a test checks the anchor against the heading). The [UNVERIFIED] marks of AI.3 are kept (the link for a public client, the menu path for "Assignment required", the revoke steps); rewrite after CN01 and CN04 |

CN10 is partly done on the same branch and has no row yet: **Connections → Accounts → WhatsApp, Zalo** has a row each with one sentence on the limit, **Paste** (opens Today's quick add with that source), **Share from phone (Android)**, and for WhatsApp the chat import and **Open in WhatsApp**. Its second half is open: no primary source was found for "WhatsApp Agents", so FS16 is neither confirmed nor closed and waits for Meta's own manual.

## 2026-12-24 — Set-up doctor, bench rows, Rust notes (O20–O23)

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/setup-doctor-and-bench`, [#238](https://github.com/thanhtranarch/t3lab_harness/pull/238), this PR | O20 | **Check set-up** in the Shell (`apps/desktop/src-tauri/src/setup_check.rs`): six checks (Core, port, web pairing, start at sign-in, the bundled Node, free disk under 1 GB), each failed one with one Fix (restart the Core, pair again, turn start-up on, unblock `node.exe`, get the installer, free up space). It needs no Core. Opened from the tray, from the "Core did not start" screen, from Settings → Diagnostics, and from the web app's set-up screen through the link `t3lab://check` when the page does not connect. **Not as the card says:** `/app` does not show the list itself "through the Core" (with no Core nothing can serve it); the link opens the list in the Shell's window. Unit tests for every check (`cargo test`, 115) and for the table (vitest). **Not compiled for Windows and not tried on a Windows PC**: the registry query, the "from the internet" mark on `node.exe` and `ms-settings:` are written from the documentation. Not detected: start-up turned off in Task Manager; a stale pairing saved in the browser. The tray label is English only, like the other tray items |
| 🟢 `claude/setup-doctor-and-bench`, [#238](https://github.com/thanhtranarch/t3lab_harness/pull/238), this PR | O21 | Study in [o-rust-perf.md](o-rust-perf.md) O.11: seven steps of the add-in install that can fail for OS reasons, each with where to fix it (`t3lab_mcp` or the Harness Core). **No-go for a shell helper.** Read from the code only (`install.ts`, `t3lab_mcp` at `26af198`); nothing was run on Windows, Revit or AutoCAD. No code |
| 🟢 `claude/setup-doctor-and-bench`, [#238](https://github.com/thanhtranarch/t3lab_harness/pull/238), this PR | O22 | `node apps/core/bench/cold-start.mjs --o11 --node <node.exe> --entry <main.mjs> [--excel] [--drawings] [--clash]` prints one markdown table: first and second start, RSS at ready and after 60 minutes (`--idle-min`), and the three real files read with the Core's own code (sizes and times, no file name). "How to run O11" is in O.6 of [o-rust-perf.md](o-rust-perf.md). The old usage and its JSON line are unchanged. Tested on Linux with a stand-in Core and small made files; **not run on Windows nor with a real Core**. Gate O11 itself stays open: the owner runs the command |
| 🟢 `claude/setup-doctor-and-bench`, [#238](https://github.com/thanhtranarch/t3lab_harness/pull/238), this PR | O23 | Two rows for QO12 in [decisions.md](decisions.md): Rattle = not usable (x86-64 Linux only, research preview, link to its README), Bun = not now. They stand in the open table as **PROPOSED**, not under Answered, until the owner confirms |

## 2026-12-24 — MCP sign-in with CIMD, meetings without approval (CN07, CN11)

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/mcp-cimd-and-meetings`, [#237](https://github.com/thanhtranarch/t3lab_harness/pull/237), this PR | CN07 | The MCP client says who it is in this order: a Client ID Metadata Document (`https://harness.t3lab.space/oauth/client.json`, a static file of the site with no secret), then dynamic client registration, then a client id typed for that server (`oauthClientId`, the **Client ID (optional)** field of the server form). The pinned MCP SDK (1.32.2) can send a URL as client id. The loopback redirect uses 127.0.0.1 ports 47384–47387, the same four `client.json` lists; when all are busy it registers with a free port, and a server that only takes the document gets a clear error. `iss` (RFC 9207) is checked on success and error answers before any code is sent; a missing `iss` is refused only when the server says it always sends one. Registrations made before stay valid. Tested against a fake authorization server only; no real vendor. The site must be deployed before a Core with this ships |
| 🟢 `claude/mcp-cimd-and-meetings`, [#237](https://github.com/thanhtranarch/t3lab_harness/pull/237), this PR | CN11 | A calendar event's card has **Join: …** (the online meeting link, else the calendar entry) under Resources and "organised by …" in its first line; https resources are links and show their host. Today's quick add takes a transcript file, `.vtt` (Teams, Zoom) or `.docx` (three assumed layouts), by button or drop: sentences about work become cards with speaker and time; the meeting's link is added when the file name contains the subject of a stored calendar event. New source `transcript` (IT policy `assistantSources`, kept only for the retention period, desktop only). Not tried with a real tenant, real Teams / Zoom / Meet exports or a drop on Windows |

CN08 is partly built on the same branch and has no row yet: a catalogue file can list remote MCP servers with OAuth (`remote`: an https address and `oauth: true`), **Connect** opens the browser sign-in with nothing typed, **Disconnect** forgets it, the sign-in comes back from the keychain after a restart, and external agents are not handed these servers. No real entry ships: no address is verified, and the Revizto card with its region picker waits for RZ02.

## 2026-12-24 — Roles, wave 2 (RL07, RL08)

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/roles-wave-2`, [#236](https://github.com/thanhtranarch/t3lab_harness/pull/236) | RL07 | A `people` block in `.t3lab/project.json` (`leads`, `viewers`, `applyNeeds`). It only narrows the team role, in that project: a person in `viewers` only reads there; where `leads` is not empty, a team Lead who is not named is a Member there. It holds for tool calls, the permission mode and change-set Apply and Undo. The Owner is not narrowed (assumption), and nothing is narrowed without a roles file in force. No agent writes `.t3lab/project.json`, in Auto neither (files tools and ACP writes; a shell command is not caught). Changing `people` through `projectFile.write` needs a Lead of that project or the Owner; a save without the block keeps it. Not in it: `applyNeeds: "lead"` is stored and not acted on (RL09); group ids match nobody until RL06; no screen edits the people, and the role chip, mode chip and locks still show the team role. |
| 🟢 `claude/roles-wave-2`, [#236](https://github.com/thanhtranarch/t3lab_harness/pull/236) | RL08 | One chip, **Read**, **Propose** or **Apply**, on each design app row, Autodesk Docs, each catalogue and own MCP server, and each web chat connection; Outlook and the Teams channels of Microsoft 365 always say Read. The ceiling is the cap the Core already enforces (IT policy, then team role); a server with only read tools says Read, an untrusted server at most Propose, a web chat Read or Propose. English and Vietnamese. No Core change. Not in it: the project's people (the rows are not per project), the Teams posting page, a place beside the scope tier of Appendix AI (it does not exist yet). Seen in the demo UI only. |

RL11 is partly built on the same branch and has no row yet: Settings → Audit log is now **Activity**, also lists the `web_audit` and `a2a_audit` trails, and has a Role column while a roles file is in force (today's role, not the role at the time). The export to the team folder waits for QRL4.

## 2026-12-24 — Roles, wave 1 (RL02–RL05, RL10)

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | RL02 | A team item and an offer to the lead carry `by.account` (Entra object id and username) while this PC is signed in to Microsoft 365. Items without it still read. |
| 🟢 `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | RL03 | `roles/roles.json` in the team folder: strict schema, loader, `tests` block checked on load. No file, a broken file or a failed test: everyone is a Member, nothing is limited, and Settings → Team shows the note. RPC `team.roles` (desktop app only) gives my role, the teams I lead, why, and `inForce`. `groups` is read and kept, and used only from RL06. |
| 🟢 `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | RL04 | A PC that follows takes a team item only when `by.account` is a Lead or Owner in `roles.json`. Other items are listed as "Not from a lead" and not applied; what the PC already has stays. A Lead's own items from before the account was written are written again with the account at the next sync. Company knowledge packs are not gated. |
| 🟢 `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | RL05 | Role ceiling in the Core (`apps/core/src/api/roleGate.ts`, `capByRole`): a Viewer's PC is read-only, for every agent and the pencil agent too; a Member cannot turn Publish on or add a server that is not in the catalogue or offered by the team; a Viewer's phone can deny, not approve. Refusals read "Lead only", "Owner only" or "Member only". The IT policy still wins. No agent writes `roles/roles.json`, also while the file is missing. One test per row of the matrix. Not in it, because nothing exists to gate yet: approving another PC's change set (RL09), "own discipline" (an item has no discipline), project people (RL07). |
| 🟢 `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | RL10 | Role chip (for example **Lead · MEP**) in Settings → Team and beside the Microsoft 365 account; **People** list in Settings → Team, changed only by the Owner through `team.setPerson`, which keeps at least one Owner; a lock with two words on Apply (change sets, batches), add-in install, connector connect and add, Teams post and test, Publish, skills and knowledge packs; a Viewer's read-only mode says it is a team rule, not IT policy. English and Vietnamese. No **Ask lead** button (RL09). The phone shows no locks; the Core's refusal is shown there. Seen in the demo UI only. |

## 2026-12-24 — UI review, wave 2 (UI10–UI14, UI15 a)

| Commit | Task | What |
|---|---|---|
| 🟢 `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | UI10 | No ⓘ stands alone on a line: every plain `<Info>` in the views now sits inside the heading, label or row it explains (Connections, Network, Devices, Desktop remote, Language, Knowledge, Schedules and 20 more files). A popover opened from a capitals label reads in body text; the one in a side-list head opens inside the panel. A test fails when a view puts a plain ⓘ on its own line. |
| 🟢 `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | UI11 | Connections, Desktop remote, Sessions: both tables sit in a box that scrolls sideways (`.web-table`), and their column names break between words only. At 960 px **Revoke** is in view and the calls table scrolls to "From". |
| 🟢 `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | UI12 | Settings, Devices: the grey paragraph under Paired devices is a list of three short rows (Send and stop, Approve, Never). The full text is behind the ⓘ on **Paired devices**; the Never row stays in view. |
| 🟢 `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | UI13 | Phone pairing page: sentence-case title, "open Settings, then Devices" without arrows, and **Pair with Microsoft account** as the first, bordered button only when the PC offers it. For that, the pairing page asks the PC (`{probe:true}` on the Microsoft pairing start route, same checks as pairing); the answer is yes or no, and no code is requested from Microsoft. Not tried on a real phone or tenant. |
| 🟢 `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | UI14 | Skills: a primary **Use in chat** button on a skill opens Chat with `/name ` at the start of the box and keeps what was already written. One click. |
| 🟢 `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | UI15 (a) | the Vietnamese meta of the welcome step is "Mọi bản", step names may wrap and the meta is never cut. Part (b), the middle dot rule, waits for QUI1. |

## 2026-12-24 — One-click install, wave 1 (OC01–OC06, OC15)

| Commit | Task | What |
|---|---|---|
| 🟢 claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | OC01 | Web shell asks for the browser's loopback permission only after a click: `/app` reads `permissions.query({name:'loopback-network'})` by feature detection and, with `prompt` or an unknown state and no saved pairing, sends nothing to `127.0.0.1` until **Use on desktop** or **Connect**; one line says to choose Allow; `denied` shows "The browser is blocking the connection" with the steps for Chrome, Edge and Firefox and **Open in a window**. Tested with a faked permission; the real prompt and the menu wording wait for OC10. |
| 🟢 claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | OC02 | `/release.json` on the site: the Worker reads GitHub's release list without a token, gives the newest stable and beta with file names, sizes and SHA-256, keeps it 5 minutes at the edge and serves the last good answer for a day. `/app`, `install.ps1` and `install.sh` read it instead of `api.github.com`; without a version the scripts take the newest beta while there is no stable release; "could not reach" and "not published" are told apart. Not deployed; `install.ps1` was not run (no PowerShell here). |
| 🟢 claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | OC03 | Installer download keeps the user gesture: the file is fetched with its progress, then the user clicks **Save** (a plain link; **Download from GitHub** when the site could not get it). The steps name Edge's hold (⋯, Keep, Show more, Keep anyway) and the Windows question (More info, Run anyway); on Edge the command block is open. The exact Edge steps are corrected after OC10. |
| 🟢 claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | OC04 | **Install as app** in the connected web shell's notice: shown only when the browser offers it (`beforeinstallprompt`) and the app is not installed; closing the notice hides it for good. Not seen in a real browser prompt. |
| 🟢 claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | OC05 | Mac: `/app` says "T3Lab for Mac is not published yet" before any click while no release has a `.dmg`, and says to use Chrome or Edge; the site serves `/install.sh`; the `curl … \| sh` line shows only once a release has a `.dmg`. Not tried on a Mac. |
| 🟢 claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | OC06 | `docs/it-deployment.md` section 6: Edge, Chrome and Firefox policy lines for `https://harness.t3lab.space`, the AppLocker publisher rule for `node.exe`, the managed installer note with its two options and the Constrained Language Mode note, each with its source. Not tried on a Windows PC; the Chrome policy names are [UNVERIFIED]. |
| 🟢 claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | OC15 | Web app links: the web build's manifest registers `web+t3lab` (`/app?link=%s`); the installed web shell offers **Copy as web app link**; the link opens as a draft and never sends. Not tried in an installed web app. |

## 2026-12-24 — UI review, wave 1 (UI01–UI07)

| Commit | Task | What |
|---|---|---|
| 🟢 claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | UI01 | Connections, AI services: a long "Failed" status no longer pushes the status and the arrow of every row out of the window (seen at 960 px). |
| 🟢 claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | UI02 | Connections, Microsoft 365 is never an empty page: a loading row, then "Microsoft 365 did not answer", the reason and **Check again** when the Core fails or takes over 8 s. |
| 🟢 claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | UI03 | Web shell with the app running but not connected: the button says **Connect**, has no underline, the code field shows all 6 digits and the sixth digit sends the code. |
| 🟢 claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | UI04 | Web shell first screen: a full page with the T3 mark, a display title, the three steps, version and size, and EN / VI and light / dark switches. |
| 🟢 claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | UI05 | Web shell "Open the installer": a numbered list of one-line steps (the Keep line on Windows only), two secondary buttons, the PowerShell command folded. |
| 🟢 claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | UI06 | Inputs inside a card sit one surface step up (`--t3-surface-3`), so Teams and Microsoft 365 fields show their box; the Microsoft 365 cards get padding. |
| 🟢 claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | UI07 | Today: the source picker of quick add uses `t3-select`. |

## 2026-12-24 — Roadmap put in order; plans AH (one-click install), AI (one-press connect), AJ (roles), AK (UI review), O.10 (Rust, Rattle)

| Commit | Task | What |
|---|---|---|
| 🟢 this PR | RL01; plans for OC01–OC15, CN01–CN14, RL02–RL14, UI01–UI15, O20–O23 | Roadmap put in order: the task rows, the open questions (two tables) and this log match the merged PRs. New plan files: Appendix AH (install and connect with one click), AI (connect Outlook, Teams, meetings and WhatsApp with one press), AJ (roles and sharing rights in a team), AK (UI review of 2026-12-24); new section O.10 in Appendix O (Rust in the shell, Rattle, Bun). Plans and rows only, no code. |

## 2026-12-24 — One MCP repository: plan, and Connect for each AI app (MR01)

| Commit | Task | What |
|---|---|---|
| [#228](https://github.com/thanhtranarch/t3lab_harness/pull/228) | MR01 | Connect writes to the config each AI app reads (Claude Desktop from the Microsoft Store, VS Code Insiders, `COPILOT_HOME`, Antigravity's folders) and keeps a backup. Plan for one repository, installer and server: Appendix AG. |
| [t3lab_mcp#1](https://github.com/thanhtranarch/t3lab_mcp/pull/1) | MR02 | The five MCPs and their history in one repository, shared files once; same zips as 1.2.4. |
| [t3lab_mcp#2](https://github.com/thanhtranarch/t3lab_mcp/pull/2) | MR03, MR05, MR06 | 1.3.0: one PowerShell line installs every MCP without the Harness, `t3lab-mcp` commands, 14 AI apps, one release; the updater reads the new repository. |
| [t3lab_mcp#3](https://github.com/thanhtranarch/t3lab_mcp/pull/3) | QMR2 | MIT License for the whole repository; [v1.3.0](https://github.com/thanhtranarch/t3lab_mcp/releases/tag/v1.3.0) published. |
| [#229](https://github.com/thanhtranarch/t3lab_harness/pull/229) | MR03 | The Harness installs from t3lab_mcp; fallback and tool snapshots at 1.3.0; add-ins matched by id, not by repository. |
| [t3lab_mcp#4](https://github.com/thanhtranarch/t3lab_mcp/pull/4) | MR05 | [v1.3.1](https://github.com/thanhtranarch/t3lab_mcp/releases/tag/v1.3.1): the install line works in PowerShell 7 too. |
| [revit#31](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/31), [cad#33](https://github.com/thanhtranarch/t3lab_mcp-cad/pull/33), [sketchup#20](https://github.com/thanhtranarch/t3lab_mcp-sketchup/pull/20), [archicad#20](https://github.com/thanhtranarch/t3lab_mcp-archicad/pull/20), [tekla#19](https://github.com/thanhtranarch/t3lab_mcp-tekla/pull/19) | MR04 | Last release (1.3.0) in the five old repositories: an installed 1.2.4 updates to it and then follows t3lab_mcp. |

## 2026-12-23 — Web shell: install on Windows with a PowerShell command (WS10)

| Commit | Task | What |
|---|---|---|
| [#201](https://github.com/thanhtranarch/t3lab_harness/pull/201) | WS10 | `/app` on Windows shows a PowerShell install command to copy; the site serves `/install.ps1`; the page says how to keep a file that the browser held back. |

## 2026-12-23 — Fewer steps in daily work, wave 3 (FS09–FS12)

| Commit | Task | What |
|---|---|---|
| [#206](https://github.com/thanhtranarch/t3lab_harness/pull/206) | FS09–FS12 | Ctrl+K and search in Settings; checks that name themselves, Duplicate, Ask in chat from Knowledge; accept and export scanned tables together; Microsoft and Autodesk app ids from the IT policy. |

## 2026-12-23 — Fewer steps in daily work, wave 2 (FS05–FS08)

| Commit | Task | What |
|---|---|---|
| [#204](https://github.com/thanhtranarch/t3lab_harness/pull/204) | FS05–FS08 | Status read again on focus, links to the right account; first key and agent inside the set-up; Retry, edit and resend; Run again for batches and recipes. |

## 2026-12-23 — Fewer steps in daily work, wave 1 (FS01–FS04)

| Commit | Task | What |
|---|---|---|
| [#202](https://github.com/thanhtranarch/t3lab_harness/pull/202) | FS01–FS04 | Focused message box, last project and model, lazy new chat; row actions in Today, answers in the Inbox, phone approvals badge; select failed elements and leave out a stop; tick all clashes, export some issues, bulk edit. |

## 2026-12-22 — Improve the harness: the Improve view, and measuring it (HX05, HX11 code)

| Commit | Task | What |
|---|---|---|
| [#199](https://github.com/thanhtranarch/t3lab_harness/pull/199) | HX05 | Cost line and token limit, changes with evidence, hidden part column, apply with undo, audit rows, Measure 3 times. |

## 2026-12-22 — Improve the harness around the model: core loop (HX01–HX04, HX07)

| Commit | Task | What |
|---|---|---|
| [#198](https://github.com/thanhtranarch/t3lab_harness/pull/198) | HX01–HX04, HX07 | Bundle with guidance per tool, two proposers, probes, contrast per fault, composer that must cite evidence, hidden check part. |

## 2026-12-22 — Connect a phone with one button (UX07)

| Commit | Task | What |
|---|---|---|
| [#197](https://github.com/thanhtranarch/t3lab_harness/pull/197) | UX07 | One button suggests Tailscale or Wi-Fi, asks once, opens it and shows the QR code; browser on this PC stays separate. |

## 2026-12-22 — Install agents without Node.js or uv, open a terminal for sign-in (UX05)

| Commit | Task | What |
|---|---|---|
| [#196](https://github.com/thanhtranarch/t3lab_harness/pull/196) | UX05 | Agents install with the app's own npm and uv into the data folder when the PC has none; Open terminal shows the sign-in command. |

## 2026-12-22 — Shorter notes in the other views (UX04)

| Commit | Task | What |
|---|---|---|
| [#195](https://github.com/thanhtranarch/t3lab_harness/pull/195) | UX04 | Batch, Scheduled checks, Today, Memory, Improve and the phone app: one short line per note. |

## 2026-12-22 — Empty states with the button that fixes them (UX06)

| Commit | Task | What |
|---|---|---|
| [#194](https://github.com/thanhtranarch/t3lab_harness/pull/194) | UX06 | A missing server, model, OCR, folder or agent shows its fix as a button; several fix it in place. |

## 2026-12-22 — Less text beside controls in Settings (UX03)

| Commit | Task | What |
|---|---|---|
| [#193](https://github.com/thanhtranarch/t3lab_harness/pull/193) | UX03 | Hints beside fields and checkboxes are behind ⓘ; ⓘ works in a disabled group and in a label. |

## 2026-12-22 — Less text, buttons first

| Commit | Task | What |
|---|---|---|
| [#192](https://github.com/thanhtranarch/t3lab_harness/pull/192) | UX01, UX02 | Explanations behind an ⓘ button; Set up everything also adds the model servers of this PC and is in Settings → General. |

## 2026-12-22 — Desktop control on Windows

| Commit | Task | What |
|---|---|---|
| [#191](https://github.com/thanhtranarch/t3lab_harness/pull/191) | DC01–DC04 | An agent sees the screen and uses the mouse and keyboard (dry run or live), from Freefall: helper crate, Core session and tools, Settings, IT policy, guides. Not tried on a real Windows PC yet (DC05). |

## 2026-12-19 — Web shell: connect with a code

| Commit | Task | What |
|---|---|---|
| [#189](https://github.com/thanhtranarch/t3lab_harness/pull/189) | WS09 | Connect the web app with a 6-digit code shown on this PC, for a web app installed from a browser that is not the default one. |

## 2026-12-18 — Providers and apps as one list (P08)

| Commit | Task | What |
|---|---|---|
| [#188](https://github.com/thanhtranarch/t3lab_harness/pull/188) | P08 | Providers and apps: one line per account or app with live status; a double-click opens its settings. |

## 2026-12-18 — Connections: Usage tab

| Commit | Task | What |
|---|---|---|
| [#187](https://github.com/thanhtranarch/t3lab_harness/pull/187) | P07 | Usage tab under AI services: tokens, calls or runs, trend and cost per model account and agent, last 5 hours and 7 days; used only, no plan limits. |

## 2026-12-18 — roadmap run on Windows

| Commit | Task | What |
|---|---|---|
| [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | LM28, TM02, BA02, BA14, BA21, BA16, BA25, LM27, D04, V05 | Team learning through the team folder; Teams and outside facts checked; assistant reads Teams channels and pinned chats, To Do and Planner; the helper model sorts unsorted cards (cloud only with consent); `eval:bim --skill` proposes better skill text; Mac CI job by hand only; Windows build fixes (beta skips the MSI, release-local takes this version's files, portable zip with `/`); install cycle tested on the dev PC |

## 2026-12-18 — local model, Connections Remove, Teams questions

| Commit | Task | What |
|---|---|---|
| [#178](https://github.com/thanhtranarch/t3lab_harness/pull/178) | U11, U12, TM05, TM06 | Remove asks once everywhere in Connections; DESIGN.md colours match the tokens; questions from a Teams channel through an outgoing webhook (read-only), IT policy field `teamsInbound` |
| [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | O18, LM03, LM05, LM08, LM09, LM11, LM14, LM15, LM17, LM19–LM23 | Built-in local model runtime, model packs (online and offline), local-first and local-only projects, model slots, small-model profile, built-in reranker, local vision page reader, OCR evals and per-slot scores, learning review on the helper, training-data export with hold-out, user guide |

## 2026-12-18 — BIM knowledge packs

| Commit | Task | What |
|---|---|---|
| [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | BK07, BK08, BK10–BK12, BK14–BK17, BK19, BH09 | Core BIM pack and model health score; ISO 19650 container naming and CDE states; IDS check, IDS to Revit and IDS writer; ISO 19650 pack (draft); pack review and freshness; Model Checker import; Vietnam BIM pack (draft); evals per pack; revit-family skill |

## 2026-12-18 — chat: faster thread and several agents in one chat

| Commit | Task | What |
|---|---|---|
| [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | CX02, CX04, CX05, CX07–CX18 | ChatView split, one status line, compact thread, BIM empty state, smooth long chats; agent set and fan-out in the Core, one writer per turn, agent bar, lanes, compare card, one approval queue, local-model guard, phone layout, guide |

## 2026-12-18 — BIM assistant wave A: company Microsoft 365 account

| Commit | Task | What |
|---|---|---|
| [#173](https://github.com/thanhtranarch/t3lab_harness/pull/173) | WS08 | The app page offers the newest beta while there is no stable release; a beta sorts before its release; knowledge worker handles EPIPE on its stdin |
| [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | BA10, BA11, BA15, BA17, BA18, BA20, BA22, BA24, BA25 (part), BA26, BA33, BA34, BA36–BA44 | Project assistant in the Harness tabs: zones and zone map, safety, Settings → Assistant, Inbox; Today quick add, snooze, assign, calendar; Zalo and WhatsApp import; brief, digest, quiet hours, phone Today, Web Push; team view, assign from chat, Monday plan, Friday wrap; context, who to ask, specs; tasks in Chat; MCP, Autodesk Docs and register sources; evals |
| [#172](https://github.com/thanhtranarch/t3lab_harness/pull/172) | BA12, BA13, BA45 | Microsoft 365 sign-in in Connections (PKCE, loopback, refresh token in the keychain); Outlook mail and calendar as assistant signals; pairing a phone with the same Microsoft account (device code, PC confirms). Roadmap AB.2.11: the assistant lives in the Harness tabs; BA28–BA32 dropped. |

## 2026-12-17 — web shell at /app with a local Core

| Commit | Task | What |
|---|---|---|
| [#171](https://github.com/thanhtranarch/t3lab_harness/pull/171) | WS08 | Version 0.2.1-beta.1 for testing on real PCs; CI builds no MSI for a pre-release version. |
| [#170](https://github.com/thanhtranarch/t3lab_harness/pull/170) | WS08 | Mac (Apple silicon): `/app` offers the .dmg and Mac steps; the Shell starts at login with a LaunchAgent and sits in the menu bar; macOS release job and CI job. Core ports moved off the LAN, web connector and APS ports. |
| [#170](https://github.com/thanhtranarch/t3lab_harness/pull/170) | WS08 | Mac (Apple silicon): `/app` offers the .dmg and Mac steps; the Shell starts at login with a LaunchAgent and sits in the menu bar; macOS release job and CI job. Core ports moved off the LAN, web connector and APS ports. |
| [#169](https://github.com/thanhtranarch/t3lab_harness/pull/169) | WS01, WS02, WS03, WS04, WS05, WS06 | The app's screens as an installable web app at `/app`, paired with the local Core; keys through the Core to the OS keychain; Reload and Update now notices; the Shell runs in the background as the Core host; Use on desktop links to `/app`. Long chat fixture test given a CI-safe timeout. |

## 2026-12-17 — Use on desktop on the site, Set up everything in the app (V06, V07)

| Commit | Task | What |
|---|---|---|
| [#167](https://github.com/thanhtranarch/t3lab_harness/pull/167) | V06, V07 | Set up everything: add-ins, file reader and search model in one click on the set-up screen. Use on desktop on the site: a dialog with the newest per-user installer from GitHub and `t3lab://open` (the dialog was replaced by `/app` in WS06). Version 0.2.1. |

## 2026-12-15 — build wave 12: BIM assistant, Today view, host review, knowledge packs

| Commit | Task | What |
|---|---|---|
| [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | CX19 | Spare agent session on the new-chat screen (`agents.warm` with a projectId), taken by the first chat in that folder. |
| [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | U05, O16, TM03, TM04, TM09, BH03, BH04, BH07, HA03, HA04, HA05, LM01, LM04, LM06, LM07, LM10, LM16, LM24, LM25, LM26, BK01, BK02, BK03, BK04, BK05, BK09, BK13, BK18, BK20, CX01, CX03, CX06, BA03, BA04, BA05, BA06, BA07, BA08, BA09, BA27 | Assistant core, signals, cards and Today view; one review path for hosts and SketchUp/Tekla/Archicad from their descriptor; knowledge packs and rules; local-model guards; slimmer composer, Auto and Accept edits modes; Apps & MCP in one list. All tests pass on Windows; installer built and installed locally. |

## 2026-12-14 — plan: BIM project assistant (Appendix AB)

| Commit | Task | What |
|---|---|---|
| [#156](https://github.com/thanhtranarch/t3lab_harness/pull/156) | BA01–BA44 | Plan only: Appendix AB (BIM project assistant: tasks by zone from the project folder, Outlook, Teams, Zalo, Revizto, ACC and PM apps; daily brief, Monday plan and Friday wrap, morning push, who to ask, spec suggestions; own PWA with an optional Harness bridge); questions QBA1–QBA14; the assistant UI icon set; done-log row for #155. |

## 2026-12-12 — plans: free local model, BIM knowledge, chat, Go and Rust

| Commit | Task | What |
|---|---|---|
| [#155](https://github.com/thanhtranarch/t3lab_harness/pull/155) | — | Plans only: Appendix Q (free local model, packs, slots, self-improving loop; LM01–LM28), Appendix T (BIM knowledge, rules, model health, ISO 19650, IDS; BK01–BK20), Appendix W (leaner chat, several agents at once; CX01–CX18), O.9 (Go and Rust; O16–O19). Choice questions answered under the owner's full authority (decisions.md). |

## 2026-12-11 — CI retry, uv in CI, roadmap sync

| Commit | Task | What |
|---|---|---|
| `claude/ci-sandbox-roadmap-sync` | — | CI retries the apt install, installs uv so the Python sandbox tests run, and fails if they cannot; locally those tests skip when uv cannot fetch Python. Roadmap rows for N03, V04, U10, RZ01, CF08, CF09 and wave 11 marked done; open Teams and Revizto questions listed in decisions.md. |

## 2026-12-11 — one HostAdapter for every T3Lab host

| Commit | Task | What |
|---|---|---|
| `4c69518` | HA02 | Host specs from each MCP release's `t3lab-host.json` (built-in copy and installed file), `HostClient` for SketchUp and Tekla too, `HostAdapter` with `WireTransport` and `McpTransport`. |

## 2026-12-12 — Connections in three groups

| Commit | Task | What |
|---|---|---|
| `2bd668f` | U11 | Connections grouped AI, Tools, Sharing; Design apps and MCP servers as separate rows; each T3Lab bridge once, under Design apps; Remove asks once everywhere. Draft PR [#145](https://github.com/thanhtranarch/t3lab_harness/pull/145). |

## 2026-12-14 — Controls follow the design system

| Commit | Task | What |
|---|---|---|
| `5721d80` | U12 | Controls follow the T3Lab design system: pills, borderless inputs, cyan switch, grey chips, tinted approval card, solid composers; two CSS variable fixes; DESIGN.md colours match tokens.css. Draft PR [#159](https://github.com/thanhtranarch/t3lab_harness/pull/159). |

## 2026-12-10 — plan: Microsoft Teams (Appendix P)

| Commit | Task | What |
|---|---|---|
| [#134](https://github.com/thanhtranarch/t3lab_harness/pull/134) | TM01 | Plan only: Appendix P (Teams phases A–E, security, owner questions QP1–QP5). |

## 2026-12-10 — paired phone and website walkthrough

| Commit | Task | What |
|---|---|---|
| `c27426d` | U10 | Four phone navigation icons, glass chat composer, per-device language and appearance controls, and an animated pairing walkthrough on the website. |

## 2026-12-10 — demo issues from Revizto clash groups

| Commit | Task | What |
|---|---|---|
| `claude/peaceful-feynman-99ahnr` | — | Demo: Models → Issues shows three issues made by the `revizto-clash-plan` skill from Revizto clash groups (duct vs beam, pipe vs ceiling, cable tray vs duct), each with a fix, the clash count, owner, due date and the elements to select in Revit. Source "Revizto", no link. |

## 2026-12-10 — demo sample drawing set, valid favicon

| Commit | Task | What |
|---|---|---|
| `claude/peaceful-feynman-99ahnr` | — | Demo: a 4-sheet sample set (`apps/desktop/public/demo-files/Drawings/Riverside - Architecture.pdf`: ground and first floor plans, sections, door schedule, door D-104 on every sheet, marked "sample sheet, not for construction"). The demo viewer opens it from `/demo-files/` (`setDemoFiles` in `core/client.ts`), so Drawings shows a real sheet instead of "Failed to fetch". `icons/icon.svg` was invalid XML (`--` inside a comment), so browsers showed no SVG favicon. |

## 2026-12-10 — site hero labels to the edges, scroll transition

| Commit | Task | What |
|---|---|---|
| `claude/peaceful-feynman-99ahnr` | — | Site hero and top bar: the logo, menu, labels, side links and bottom row reach the window edges; the stacked t3/lab word keeps its place and size, its "b" no longer cut by its mask. Scrolling down parts the two halves and blurs them while the statement rises in. Nothing moves with reduce motion. |

## 2026-12-10 — site redesign in the guide's cyan, demo favicon

| Commit | Task | What |
|---|---|---|
| `claude/peaceful-feynman-99ahnr` | — | Site: the cyan accent of the user guide, How it works, 6 feature cards (similar features merged: design apps, drawings and knowledge, skills and scheduled checks), numbered download steps. Claims checked against the code: Windows only for now, real installer name, `/releases` link (only a pre-release exists), Store on hold, more providers and agents. Demo page: favicon.ico and PNG icon fallback. |
| `claude/peaceful-feynman-99ahnr` | — | Site hero: text left, a small animated chat right (ask, tool call, results with sources, a change approved), sections fade up on scroll; all still with reduced motion. The five `t3lab_mcp-<app>` repositories listed under Download. App: Connections → MCP services is one list: design apps are the T3Lab MCP servers, named by their repository, not repeated in the catalogue; Revit and AutoCAD keep a Windows only row on macOS and Linux; the demo lists SketchUp, Archicad and Tekla too. |
| `claude/peaceful-feynman-99ahnr` | — | Site type and layout: a minimal editorial hero (stacked t3/lab word in Space Grotesk whose edges dissolve into a slow-moving blur, small mono labels at the corners and along the bottom, vertical side links), a centred statement with the buttons, the animated chat over the corner of the app window, square uppercase buttons, mono section labels, Space Grotesk headings; Inter up to 900, bold left-aligned section headings with line labels. |
| `claude/peaceful-feynman-99ahnr` | — | Connections tidied. AI services: no second status beside each part heading; agents that are not installed folded into one "Not installed (n)" line; Other apps lists only apps on this PC and names the rest in one line; the Local models block (a copy of Ollama under Providers) removed; Agent CLI folded. Desktop remote: Connections before Tools; Gemini custom apps, the OpenAI address filter and Recent calls folded. |
| `claude/peaceful-feynman-99ahnr` | — | Connections pages fit one screen: sections can have tabs (a link to an anchor opens its tab). AI services: Providers, Agents, Other apps as tabs; Agents' Check all on the lead row. Desktop remote: Setup (steps side by side, the accepted notice folded to one line), Connections (with Recent calls), Tools (two columns), More (Gemini and the OpenAI filter); a waiting sign-in card shows above every tab. |
| `claude/peaceful-feynman-99ahnr` | — | DeepSeek as a key provider (`DEEPSEEK_API_KEY`, kept in the keychain like the others): an OpenAI-compatible cloud account at api.deepseek.com, models listed from its `/models`. |
| `claude/peaceful-feynman-99ahnr` | — | AI services: Other apps and the Agent CLI joined the Providers list as one more group ("Providers and apps" tab), so the page has 2 tabs and the right pane is never empty. |
| `claude/peaceful-feynman-99ahnr` | — | Providers list grouped by vendor: Claude (API key, Claude Desktop, Claude Code), OpenAI (key, Codex, Azure), Google (key, Gemini CLI, Antigravity, Vertex), DeepSeek, Amazon, Local servers, Other apps; each entry has a kind tag (API key, Desktop app, CLI, Editor, Cloud, Server). |

## 2026-12-10 — five views on the side-list layout, shorter copy, site logo

| Commit | Task | What |
|---|---|---|
| `claude/peaceful-feynman-99ahnr` | — | Inbox, Memory, Skills, Builder (Agents) and Improve use the side-list layout of Knowledge, Scheduled checks and Connections: Inbox filters, Memory states + Context, the skill list, the Builder sections and the Improve pages are in the side list. Long hints moved to tooltips (Context settings, Improve cost, AI services key), row actions are icon buttons, shared empty states. About 30 leads across the other views start with one short sentence (en + vi). Site: PNG favicon, apple-touch-icon, a 1200×630 link-preview card (`apps/site/img/og.png`) and the mark in the footer. |
| `claude/peaceful-feynman-99ahnr` | — | Connections → AI services: lead and Check all on one row, no duplicate status row, Get a key in the key row, empty BIM eval and ChatGPT headings hidden. MCP servers: one list (on this PC, then available to install) instead of tabs; only catalogue rows load. |

## 2026-12-10 — preflight green on Windows

| Commit | Task | What |
|---|---|---|
| `claude/windows-tests` | — | `scripts/preflight.mjs` passes on the Windows release PC: Windows-safe paths in 5 core tests and the install.sh test, `CliPathService` joins and splits PATH by the platform it checks, the MSIX manifest template comment no longer uses the placeholder syntax (the template test failed on Linux too, unseen in CI). |

## 2026-12-09 — Revizto clash plan, demo back button, web docs

| Commit | Task | What |
|---|---|---|
| `claude/amazing-galileo-uxfnmx` | RZ01 | OAuth sign-in for URL MCP servers (keychain `T3_MCP_OAUTH_<ID>`), Revizto preset in Extensions, skill `revizto-clash-plan`, `issues.add` `external` (source Revizto, no duplicates), "Open in Revizto" link. |
| `claude/amazing-galileo-uxfnmx` | CF08 | Demo note: a clear "← Back to site" button. |
| `claude/amazing-galileo-uxfnmx` | CF09 | User guide on the web at `/docs` (scripts/build-docs.mjs, built from docs/user at `pnpm build:web`); Docs links on the site. |

## 2026-12-09 — web on Cloudflare

| Commit | Task | What |
|---|---|---|
| `claude/sweet-hypatia-zzngr2` | CF07 | Site at `/`, demo at `/demo`, pairing page at `/pair`; old links 301, other paths 404. |
| `claude/sweet-hypatia-zzngr2` | CF01–CF04 | Vercel removed (`apps/desktop/vercel.json`); Cloudflare Worker with static assets (`wrangler.jsonc`, `pnpm build:web`), redirect `/` → `/site/` and security headers, tests. |

## 2026-12-07 — draft PRs from "proceed all"

| Commit | Task | What |
|---|---|---|
| [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) | P01–P06 | Providers and agents as list and detail. |
| [#56](https://github.com/thanhtranarch/t3lab_harness/pull/56) | S01 | Seven drawing-set skills and the tool-name guard test. |
| [#57](https://github.com/thanhtranarch/t3lab_harness/pull/57) | T06 | Docs sync after wave 1 (CHANGELOG, A.1, B.3). |
| [#58](https://github.com/thanhtranarch/t3lab_harness/pull/58) | T20 | Skill `excel-to-revit-parameters` (stacked on #56). |
| [#59](https://github.com/thanhtranarch/t3lab_harness/pull/59) | T13 | Six rule tests for `subagents_run`; all five rules were already enforced. |
| [#60](https://github.com/thanhtranarch/t3lab_harness/pull/60) | T10 | `audit.list` and `audit.export` (CSV in `reports/`); UI only, not for devices or the CLI. |
| [#61](https://github.com/thanhtranarch/t3lab_harness/pull/61) | T19 | XLSX issue reports and the `excel.export` tool; the change set keeps binary files. |
| [#62](https://github.com/thanhtranarch/t3lab_harness/pull/62) | T25 | `EventMeta.via` (device, Windows user, PC name); phones never get the Windows user or PC name (stacked on #60). |
| [#64](https://github.com/thanhtranarch/t3lab_harness/pull/64) | T07 | Discipline profile schema; four built-in profiles (ARC, CNS, MEP, PRE) as data. |
| [#65](https://github.com/thanhtranarch/t3lab_harness/pull/65) | T11 | Settings → Audit log: filters, export with "Open folder", click opens the chat (stacked on #60). |
| [#66](https://github.com/thanhtranarch/t3lab_harness/pull/66) | W02, W04 | Web connector protocol (sets, never-list, 39-tool cap, limits) and IT policy field `webConnector`. |
| [#67](https://github.com/thanhtranarch/t3lab_harness/pull/67) | D01, D02 | Signature audit of shipped PE files; general `signCommand` signing mode. |
| [#68](https://github.com/thanhtranarch/t3lab_harness/pull/68) | T40 | Four read-only Tekla skills; Tekla MCP v1.0.0 tool snapshot as a contract-test fixture. |
| [#69](https://github.com/thanhtranarch/t3lab_harness/pull/69) | A01 | Artifacts protocol: types, limits, `applyReplace`, events, frame messages, file names. |
| [#70](https://github.com/thanhtranarch/t3lab_harness/pull/70) | W05 | Public address check, Funnel helpers (flags are assumptions until W01), self-test. |
| [#71](https://github.com/thanhtranarch/t3lab_harness/pull/71) | A02, A03, A05 | Safe Markdown (45 hostile inputs), CSV parser, frame theme from `tokens.css`. |
| [#72](https://github.com/thanhtranarch/t3lab_harness/pull/72) | T58 | Install the newest MCP release (GitHub digest); `addins.lock.json` only the offline fallback (QM1). |
| [#73](https://github.com/thanhtranarch/t3lab_harness/pull/73) | T30 | Eval baseline compare: `--baseline`, `--max-drop`, fails when a group drops. |
| [#74](https://github.com/thanhtranarch/t3lab_harness/pull/74) | S05 | User guide for the seven drawing-set skills; README skill list; docs test (on #56). |
| [#75](https://github.com/thanhtranarch/t3lab_harness/pull/75) | T32 | Setting for tool rows in chat: all, only failed, none. |
| [#76](https://github.com/thanhtranarch/t3lab_harness/pull/76) | T16 | Issue owner, discipline, due date; `issues.update`, `issues.remove`; CSV and BCF export. |
| [#77](https://github.com/thanhtranarch/t3lab_harness/pull/77) | A06 | Artifacts store, service, `artifacts` tool server (on #69). |
| [#78](https://github.com/thanhtranarch/t3lab_harness/pull/78) | T08 | Discipline store, `disciplines.*` RPCs, make agents (on #64). |
| [#79](https://github.com/thanhtranarch/t3lab_harness/pull/79) | T21 | XLSX and DOCX as chat attachments (drop or `@`), cut to the model limits. |
| [t3lab_mcp-revit#8](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/8) | S02 | `create_view` makes sections, interior elevations, callouts (compiled for Revit 2022–2027, not run in Revit). |
| [#80](https://github.com/thanhtranarch/t3lab_harness/pull/80) | D08, D09 | winget manifest script for the unsigned per-user installer; Store MSIX design (G.8). |
| [#81](https://github.com/thanhtranarch/t3lab_harness/pull/81) | T31 | Labs switch hides A2A, publishing, group chat, router, vector map (nothing deleted). |
| [#82](https://github.com/thanhtranarch/t3lab_harness/pull/82) | T60 | 10 draft daily-work eval items (ARC, CnS, MEP, Prefab); local-model run guide. |
| [#83](https://github.com/thanhtranarch/t3lab_harness/pull/83) | T26, T27 | Overlap warning before Apply; pure review guide for change sets. |
| [#84](https://github.com/thanhtranarch/t3lab_harness/pull/84) | A04 | Artifact frame shell, CSP and headers; Chromium sandbox checks; WebView2 steps in the PR (on #69). |
| [#85](https://github.com/thanhtranarch/t3lab_harness/pull/85) | T54, T55, T56 | Welcome page: Open sign-in page, Install all, `t3lab` on the user PATH. |
| [#86](https://github.com/thanhtranarch/t3lab_harness/pull/86) | W03 | OAuth 2.1 server and grant store for the web connector; pre-registered clients for Gemini (on #66). |
| [t3lab_mcp-revit#9](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/9) | R01 | Review before apply (`dry_run` + `preview_token`) on 18 Revit write tools (compiled 2022–2027, not run in Revit). |
| [#87](https://github.com/thanhtranarch/t3lab_harness/pull/87) | T34, T36 | Design notes J (scheduled checks with questions) and K (review before apply for AutoCAD, SketchUp, Archicad, Tekla). |
| [#88](https://github.com/thanhtranarch/t3lab_harness/pull/88) | A20 | Artifact delete removes the text from tool-call events and the database file. |
| [#89](https://github.com/thanhtranarch/t3lab_harness/pull/89) | T29, T33 | Discipline check packs in the project dialog; naming and discipline rows in the run summary. |
| [#90](https://github.com/thanhtranarch/t3lab_harness/pull/90) | T28 | Review guide stops in the change set panel: filter, select, exclude by stop. |
| [#91](https://github.com/thanhtranarch/t3lab_harness/pull/91) | A15, A19 | Hub artifact tools for external agents; artifacts in run summary and audit log. |
| [#92](https://github.com/thanhtranarch/t3lab_harness/pull/92) | T17, T18 | Agents file issues through an approved tool; Issues board with columns, filters and edit form. |
| [#93](https://github.com/thanhtranarch/t3lab_harness/pull/93) | T09, T15 | Disciplines tab in Builder; discipline badge and group in agent lists. |
| [#94](https://github.com/thanhtranarch/t3lab_harness/pull/94) | S03 | Drawing-set skills add elevations and sections when the add-in supports them; fallback table otherwise. |
| [#95](https://github.com/thanhtranarch/t3lab_harness/pull/95) | W12 | Research note on ChatGPT Secure MCP Tunnel (dropped), IP ranges (optional filter) and CIMD (do now). |
| [#96](https://github.com/thanhtranarch/t3lab_harness/pull/96) | T35 | Scenario evals: whole BIM tasks on the fake Revit add-in, scored from events. |
| [#97](https://github.com/thanhtranarch/t3lab_harness/pull/97) | D05 | Download page and site section: SmartScreen steps, checksum check, honest channel status. |
| [#98](https://github.com/thanhtranarch/t3lab_harness/pull/98) | A07 | Artifact list/get/delete RPCs with device scopes; frame route. |
| [#99](https://github.com/thanhtranarch/t3lab_harness/pull/99) | J01 | Schedule and question model: schemas, nextDue with DST rules, questionKey, audit actions. |
| [#100](https://github.com/thanhtranarch/t3lab_harness/pull/100) | K01 | Host-neutral preview types; text object ids, fidelity, undo name and verify parsed. |
| [#101](https://github.com/thanhtranarch/t3lab_harness/pull/101) | T12 | Revit review before apply by capability, using the R01 snapshot; stale and unsupported cases handled. |
| [#102](https://github.com/thanhtranarch/t3lab_harness/pull/102) | T22, T23, T24 | Teams posting: Adaptive Card builder, webhook sender with keychain URL and rate limits, Connections and Post dialog. |
| [#103](https://github.com/thanhtranarch/t3lab_harness/pull/103) | W06 | Web connector listener (loopback, limits, OAuth routes) and stateless MCP endpoint through the Runner. |
| [#104](https://github.com/thanhtranarch/t3lab_harness/pull/104) | A08 | ArtifactFrame component, off-by-default scripts switch with warning, best-effort WebRTC guard. |
| [#105](https://github.com/thanhtranarch/t3lab_harness/pull/105) | T14 | Built-in /discipline-review skill: one read-only agent per discipline, findings filed as issues. |
| [#106](https://github.com/thanhtranarch/t3lab_harness/pull/106) | J02 | Schedule, run and question tables with dedup, mute, expiry and run cleanup. |
| [t3lab_mcp-archicad#3](https://github.com/thanhtranarch/t3lab_mcp-archicad/pull/3) | AR01 | Archicad previews through Tapir ExecuteCommands dryRun, single-use tokens, version gate. |
| [t3lab_mcp-sketchup#3](https://github.com/thanhtranarch/t3lab_mcp-sketchup/pull/3) | SU01 | SketchUp wire token, abort_operation previews, preview tokens, bridge guard. |
| [#107](https://github.com/thanhtranarch/t3lab_harness/pull/107) | S04 | Drawing-set scenarios (toilet, unit, staircase; new and old add-in) scored on plan, confirm and created views. |
| [#108](https://github.com/thanhtranarch/t3lab_harness/pull/108) | W07 | Web connector service, RPC and wiring |
| [#109](https://github.com/thanhtranarch/t3lab_harness/pull/109) | A09 | Artifact card and panel components |
| [#110](https://github.com/thanhtranarch/t3lab_harness/pull/110) | K03 | Review before apply over MCP for SketchUp, Archicad, Tekla |
| [t3lab_mcp-cad#15](https://github.com/thanhtranarch/t3lab_mcp-cad/pull/15) | AC01 | AutoCAD auth token, dry_run and preview_token |
| [t3lab_mcp-tekla#2](https://github.com/thanhtranarch/t3lab_mcp-tekla/pull/2) | TK01 | Tekla wire token, commit on error, computed previews |
| [#111](https://github.com/thanhtranarch/t3lab_harness/pull/111) | W14 | Web connector CIMD client ids and RFC 9207 iss |
| [#112](https://github.com/thanhtranarch/t3lab_harness/pull/112) | J04 | Scheduled runs with read-only tools, ask_later, lane auto |
| [#113](https://github.com/thanhtranarch/t3lab_harness/pull/113) | J05 | Schedule checks step without a model |
| [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | all (QX2) | Merged to main 2026-12-08. Combined: #55–#113 closed into #63; then J03, J06, K02, K04, K05, A10–A12, W08, W09, W13, W15 merged with J03–J05 wiring, AutoCAD host panel, IP filter UI, composer wrap |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | A16 | "Open as artifact" on html, svg, mermaid, markdown and csv code blocks |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | A17 | Artifact export through the change set, and markdown as PDF |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | J07 | Scheduled checks view: Needs you list and schedule editor |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | W10 | Web connector writes in Ask mode, staged in a change set |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | J08 | Night run end-to-end test, user guide page; checks-step questions now announced |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | W11 | Web connector docs: user guide, architecture 9.9, IT policy field |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | A13 | Artifact sandbox probe in Settings → Diagnostics (Chromium proven; WebView2 run is the owner's) |
| [t3lab_mcp-revit#9](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/9) | R01 | Revit review before apply merged to the add-in's main |
| [t3lab_mcp-revit#8](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/8) | S02 | Revit sections, interior elevations and callouts merged |
| [t3lab_mcp-cad#15](https://github.com/thanhtranarch/t3lab_mcp-cad/pull/15) | AC01 | AutoCAD wire token and previews merged |
| [t3lab_mcp-sketchup#3](https://github.com/thanhtranarch/t3lab_mcp-sketchup/pull/3) | SU01 | SketchUp previews merged |
| [t3lab_mcp-archicad#3](https://github.com/thanhtranarch/t3lab_mcp-archicad/pull/3) | AR01 | Archicad previews merged (settings reload fix) |
| [t3lab_mcp-tekla#2](https://github.com/thanhtranarch/t3lab_mcp-tekla/pull/2) | TK01 | Tekla previews merged |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | A14 | Artifacts docs: architecture 5.9, events, risk classes, user page |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | A18 | Artifacts on a paired phone: cards, full-screen view, html scripts off |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | T57 | User guide: nine more pages (providers, agents, approvals, change sets, issues, audit log, phone, CLI, diagnostics) |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | T59 | Vercel git deployments back on (owner: proceed, 2026-12-08) |
| (check) | — | `cargo test` in `apps/desktop/src-tauri` on Linux (Ubuntu 24.04, GTK/WebKit dev libs installed) at #114's head: 69 passed, 0 failed. Windows-only code paths (`cfg(windows)`) are not compiled here. |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | K06 | Host contract tests for all five hosts; lock re-pinned to the republished v1.0.0 assets (Revit 504ff75, AutoCAD aa05142) |
| [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | A04, A13, A14, A16–A18, J07, J08, W10, W11, K06, T57, T59 | Merged to main by the owner 2026-12-08. Vercel git deployments back on. |
| 4478fe6 | D12 | MSIX: build-msix.ps1, manifest template, Store config, version rule 0.2.0 → 1.2.0.0 (unrun until D11) |

| Task | What | Branch | Date |
|---|---|---|---|
| U01 | Artifacts: desktop frame fills panel without scripts, Open as artifact finds existing artifact by text hash after reload, vi labels for sandbox check rows | `claude/u01-artifact-fixes` → working branch | 2026-12-08 |
| U03 | Schedules: live Core events (run, changed, question closed/expired) replace polling; Select in Revit, AutoCAD, SketchUp, Archicad, Tekla from pinned tool names | `claude/u03-schedules-live` → working branch | 2026-12-08 |
| F01 | Inbox: approvals, scheduled-check and agent questions, unseen subagent runs in one list with a rail badge; inbox.list / inbox.seen (desktop only) | `claude/f01-inbox` → working branch | 2026-12-08 |
| F02 | BCF 2.1/3.0 import to the issue board (safe zip and XML), re-import updates by topic GUID, export round trip | `claude/f02-bcf-import` → working branch | 2026-12-08 |
| F04 | t3lab://new?prompt=… links open a draft (never sent), banner, Copy as link; deep-link + single-instance plugins (Windows registration untested) | `claude/f04-prompt-links` → working branch | 2026-12-08 |
| U02 | Web connector: change a connection's mode after Allow; website issues.add staged in the change set | `claude/u02-web-mode-issues` → working branch | 2026-12-08 |
| F03 | .t3lab/project.json: schema, watched loader, Project settings panel, defaults used by new chats, Settings → Project defaults, live push | `claude/f03-project-file`, `claude/f03-defaults` → working branch | 2026-12-08 |
| T50 | Sign in with ChatGPT: PKCE loopback sign-in, ID token check, Responses adapter, signed kill switch, no unattended runs; off without a client id ([VERIFY] items need a real account; open-source apps may use dynamic_agent_client) | `claude/t50-sign-in-chatgpt` → working branch | 2026-12-08 |
| U04 | UI review: light-theme contrast, token radii/fonts/shadow, fade-only panel, vi terms per GLOSSARY, no middle-dot separators, CSS and i18n guard tests (open items in the PR) | `claude/u04-ui-review` → working branch | 2026-12-08 |
| U06 | Connections list: three groups, one status rule, status logic fixes, cached last known status | `claude/conn-list` → #116, cache in `claude/view-shell` | 2026-12-08 |
| U07 | View shell for all rail views (fixed 56 px header, 1200 px column, 248 px side list, stable gutter), keep-alive with timers paused while hidden | `claude/view-shell` → working branch | 2026-12-08 |
| U08 | Paired web app responsive on phone and iPad: 44 px targets, 16 px fields, safe-area insets, keyboard-aware height, two-pane chats and batches at ≥720 px, stacked pairing screens (Playwright: 600 → 0 problem screens; real-device check open) | `claude/responsive-remote` → #117 | 2026-12-08 |
| NP | Build plan for agent teams N01–N04: routes, flows, state machines, data model, safety, 20-task breakdown with model tiers (`roadmap/n-agent-teams-plan.md`) | `claude/n-plan` → #117 | 2026-12-08 |
| N04a | Shared chat subscription `CoreClient.watchChat` (counted per chat, per-watcher seq dedupe); phone chat pane uses it | `claude/n04a-watchchat` → #117 | 2026-12-08 |
| N01a | Agent-teams contract: protocol types and schemas (`agentTeams.ts`, `planner.ts`), events, device scopes, policy fields `agentTeams` / `agentTeamMaxParallel` (TS + Rust), RPC stubs, marked i18n/CSS sections | `claude/n01a-contract` → #117 | 2026-12-08 |
| N04b | ✖ Reverted (QN15) — Grid rail view: 2/4/6 panes of live chats, focus keys, approvals strip per pane, layout saved per project | `claude/n04b-grid` → working branch, then reverted | 2026-12-08 |
| N01b | Team store (`agent-teams.json`), `AgentTeamService` validation and live member info, BIM coordination template (five presets + team), `agentTeams.*` RPC with policy gate and trimmed device list | `claude/n01b-store` → #117 | 2026-12-08 |
| N01c | Builder → Team tab: team list, lead/member map (drag, Alt+←/→, L), member form, add-member picker, BIM coordination template dialog, remove dialog | `claude/n01c-team-tab` → #117 | 2026-12-08 |
| N01d | Docs for teams: `docs/user/agent-teams.md`, IT policy fields, Builder → Team in architecture, glossary terms | `claude/n01d-docs` → #117 | 2026-12-08 |
| N02a | Team chat binding: `team_json` migration, Store methods, `TeamRuns.forChat`, lead/member briefs, Runner rules (lead forced, members filtered, scope AND, knowledge intersection, scheduled runs refused), `RunEndInfo.spentTokens` | `claude/n02a-runner` → #117 | 2026-12-08 |
| N02b | Hub limits for teams: lead gives work only to members, members start no agents, durable member chat, `subagents_run` caps, handoff refused in team chats | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N02c | `teamChat.attach` / `detach` / `setLead` / `status`, `TeamStatusService` with the `team` push (≤ 1 per 250 ms), `auto` goes to the lead, `memberId`, `@` agents and teams | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N02d | Team chat on the desktop: team bar with member chips, Lead ▾ menu, change-lead dialog with Stop and change lead, broken-team banner, team notes, New chat ▾ → Team chat, `/team`, `@` Agents and Teams, `team=` link hint | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N02e | Live member status on the team map: state + now/last tool per card, open the member chat, "Live status from" picker when a team has several chats | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N02f | Docs for team chats: user guide section, architecture 5.4/5.6/9.7, phone pairing note; stale "later release" texts fixed in it-deployment and AgentTeamsPanel | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| OP | Appendix O: Rust for speed. Verdict: no Rust now; TypeScript fixes O01–O10 first, WASM only after a Windows gate | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O08 | Myers O(ND) line diff in `packages/protocol/src/diff.ts`: 2,000 lines 39 → 2.5 ms; 20,000 lines with 200 edits gives a real diff in ~10 ms (cap MAX_D 4000) | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N04c | Phone and tablet team view: Chats · Teams switch, team list, New → Team chat, team view with member switcher and one pane, member approvals, Stop, change lead; `@` members and teams; plan slot for N03 | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O01 | Perf benchmarks in `apps/core/bench/perf.ts` and `cold-start.mjs`: events, Excel, clash XML, vectors, walk + hash, PDF text, Core cold start and RSS (budgets = O.2 + 30%) | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N04e | Docs for the phone team view: phone-pairing "Teams on the phone", agent-teams "On a phone or tablet", architecture 9.7 | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O09 | Large MCP results: stdio `maxBufferSize` 256 MB (SDK default 10 MB closed the connection); text cut at the profile `toolResultChars`; over-limit message gives a clear error and the server restarts | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N03a | Planner core: `planner_session` migration, nine-state machine, driver following run ends, step mode, restart rule, budget/policy/team checks, accept (new team origin `planner`), plan lock in the team chat, `planner.*` RPC, inbox and approvals | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O05 | PDF text cache on disk by SHA-256 (`drawings/textCache.ts`, 1 GB LRU, format version); reopen of 300 sheets after a restart 455 ms (was ~4 s); sheet label matching memoised | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O04 | Faster Core start: launcher `main.mjs` turns on the V8 compile cache under `<data>/cache/v8`, then loads `core.mjs`; Bedrock SDK loads on first use; bundled start ~850–980 → 470–660 ms on a loaded VM (target 380 ms to re-check on a quiet machine) | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O03 | One XML scanner (`util/xmlScan.ts`) for Office and clash XML; `tableGroups` without rebuilding tables; clash results streamed: Excel read 2.3 s → ~0.65 s, chunk 4.4 → ~0.9 s, clash 1.8 → ~0.6 s (best runs on a loaded VM) | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O06 | One folder walker (`util/walk.ts`) for knowledge, drawings, clash, projects; `sha256File` streams over 16 MB: walk 433 → 20–57 ms, hash 377 → 817–1,108 MB/s | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O02 | Event replay in pages: `limit` + `beforeSeq` on `conversation.events` / `events.subscribe` (no `limit` = all, for old clients); state events pinned on the first page; desktop and phone load older on scroll; `synchronous=NORMAL`; last-seq cache. 20,000-event chat: 48 MB → 4.8 MB on the wire, RSS growth 829 → 68 MB over ten opens | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O10 | Desktop startup JS 297 → 173 KiB gzip (budget 175 KiB kept): chat dialogs and panels load on demand (`lazyPart`), i18n catalogue split at build into startup and idle halves (`i18nSplit.ts`), pure-annotated protocol schemas | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N03b | `plan_propose` tool (Hub, MCP list), checks and exact refusals, plan artifact per revision, 5 proposals per run, planner run scope (read, ask, `agents_list`, artifacts, `plan_propose`), `AgentTeamService.check()` | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N03c | Planner UI: New chat ▾ → Plan with a team and `/plan`, banner, proposal card (Accept, existing team, Revise), progress card with the six controls per the state table, lock text in the team chat, Inbox kind Plans, phone plan cards in the team view slot | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O02+ | Paging follow-up: first page pins events of unfinished runs; load older keeps streaming text; Hub child chats stay unpaged (summaries need whole chats) | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O07 | Knowledge index: one transaction per batch, faster `fold`, files read four at a time, unchanged chunks keep their vectors (a one-line change embeds 1 chunk); ONNX threads = half the physical cores, 1–4, env overrides. Keyword index of 86 MB: 14.3 → 5.7–6.4 s (quiet), CPU 8.3 → 5.5 s | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N03e | Planner docs (user guide, architecture, IT policy); the agentTeams policy now also refuses runs in a planning chat | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| N03d | Team scenario test over the socket on the mock (template team, subagents, approval, lead change, plan propose/accept/run); `record-demo.mjs --teams`; demo fixture gains one team, one team chat and one finished plan | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O15 | Performance docs: native parts and why, event paging, storage speed, large MCP results, knowledge index speed, cache folders and thread env vars; CHANGELOG | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| O10b | Startup JS back under budget, 177 → 168 KiB gzip (175): 15 namespaces cut by key (`STARTUP_KEYS`); the test checks the key list and that both parts equal the whole catalogue. Not done: zod (~15 KiB) needs a protocol split of helpers from schemas | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | 2026-12-08 |
| V03 | Install scripts: `irm …/install.ps1 \| iex` (per user, `/S`, or portable) and `curl …/install.sh \| sh` (macOS dmg, Linux AppImage or `--deb`); latest or a version; SHA-256 against `SHA256SUMS.txt`; tests against a fake release. Not run on Windows or macOS | [#121](https://github.com/thanhtranarch/t3lab_harness/pull/121) | 2026-12-09 |
| V01 | `release.yml` on `v*` tags: check (stops without the updater key), Windows build with updater signatures, publish to GitHub Releases with `latest.json`, `SHA256SUMS.txt` and the install scripts; beta tags also feed the moving `channel-beta` release. Updater: GitHub endpoints, beta channel, release-asset links. Beta builds have no MSI (WiX). Not run on GitHub yet | [#121](https://github.com/thanhtranarch/t3lab_harness/pull/121) | 2026-12-09 |
| V02 | "Update automatically" (on by default; off stays off): Rust schedule checks 30 s after start and then daily, downloads and verifies in the background, then shows "Restart to update" in the rail and in Settings → Updates; waits for running agent runs; IT policy `updates: "off"` turns it off. Portable only checks. Not run on Windows or against a real endpoint | [#121](https://github.com/thanhtranarch/t3lab_harness/pull/121) | 2026-12-09 |
| U09 | Connections is five rows: **AI services** (providers, agents, other apps on one page), **MCP services** (design apps, MCP servers), Teams, All tools, **Desktop remote** (was Web chats). One summary per row: the worst problem first, else the parts that are set up; old links open the right part. Docs and menu-path text updated. Not seen in a real window | [#121](https://github.com/thanhtranarch/t3lab_harness/pull/121) | 2026-12-09 |
| V04 | Docs for install and update: new user page `docs/user/install-and-update.md`, README Install section, release.md (GitHub Releases flow and owner setup), it-deployment.md (silent per-user install, `updates` policy), features.md and architecture.md (automatic update), CHANGELOG Unreleased. Release builds are Windows only for now: the docs say the macOS and Linux files are not built yet | `claude/v04-docs` → working branch | 2026-12-09 |
| U07+ | View arrangement: single views start at the rail edge, a tab row under the header (`ViewTabs`), header actions hold buttons only, `ViewSplit` list/even/aside (Inbox, Builder, Improve, Skills, Memory, Models, Schedules) | `claude/view-arrange` → #117 | 2026-12-08 |

## 2026-12-07 — in draft PR #45 (`claude/admiring-euler-cc4xux`)

| Commit | Task | What |
|---|---|---|
| #45 | T38, T41–T49, T51–T53, T57 | Merged by the owner: subagents, site check points, welcome screen, project menu, the roadmap folder, designs E–I, user guide. |
| #47, #48, #49 | T01, T02, T03 | Merged by the owner: audit log model, Excel read, eight discipline skills. |
| #50 | T04 | Merged by the owner: eval group "disciplines" (+12 items, 90 in all). |
| #51 | T05 | Merged by the owner: XLSX writer. |
| d0c1a29 | P06 | Docs: architecture 4.4 and 5.5, README, GLOSSARY, CHANGELOG for the providers and agents pages. |
| 2930ef4 | S01 | The skill tool test reads the pinned Revit snapshot from `addins.lock.json`, so it passes with v1.1.1 and with v1.0.0 (main). |
| 64fa896 | P05 | Display name, Runtime group (stored values never shown), "Used in 30 days"; 453 desktop tests. |
| #52, #53 | T39 | Owner: all five T3Lab MCP released as v1.0.0; Revit and CAD MCP v1.0.0 pinned; SketchUp, Archicad and Tekla entries get install commands. Merged into PR #45 (8e872d3). |
| (merge) | T57 | User guide started: `docs/user/README.md` (index) and `docs/user/welcome-page.md`, written from the code (every limit traced to its line). |
| (merge) | T37 | `main` merged into this branch: #46 put Tekla (`t3lab-tekla`, planned bridge) in the MCP catalogue and the host drawing rule. |
| (this commit) | — | The roadmap is a folder: `roadmap/` with README, tasks, decisions, done and one file per appendix. `ROADMAP.md` only points here. |
| (this commit) | T49, T51, T52, T53 | Designs merged as Appendices F (web connector, W01–W12), G (deploy without admin and warnings, D01–D10), H (providers as list and detail, P01–P06) and I (drawing-set skills, S01–S05). |
| a45f0f3, 206424d, de19e53 | T44, T46, T47 | Merged: welcome screen UI (d08c52e), project menu Core (abc5bcd) and UI (45fa92f). The UI now checks the Core's exact policy message. |
| 5f02fc1 | T48 | One roadmap file (now this folder). `docs/plan-bim-focus.md`, `docs/sketchup-archicad.md`, `docs/architecture.md` §12.2, the Tekla note (T38) and the artifacts design (T48) moved into it. |
| ac6b3c5 | T43 | `cleanRemote` also drops the query and fragment of a git remote URL (no tokens in "Find my projects"). |
| 1189289, a9fc2f2 | T43 | `project.discover` ("Find my projects"): reads the Claude Code and Codex session history on this PC for project folders and their git remote only, within fixed limits. |
| 0c579f8 | T45 | Project menu protocol types: openers (File Explorer, VS Code, terminal), project scripts, limits and rules. |
| 7752fb2 | T43 | Welcome screen base: `welcome.ts` types, `core.info.hostName` (the PC name), the `welcomeDone` setting (an install with chats counts as done). |
| edb2faf | — | BIM-focus plan (now Appendix B). |
| 5dc9edc | — | Hub test reads only the agent list from `agents_list` (it now also lists models). |
| 5a7c5b4 | T42 | Site: three check points under the hero. |
| 4b83b18 | T41 | Hub tool `subagents_run`: 1–6 agents at once, each on its own task, in fresh child chats with isolated writes; compact row in the chat. |

Checks after the merge of T44, T46 and T47: typecheck passes; desktop 403 tests, protocol 252 tests and the related Core tests (`projectMenu`, `projectDiscover`, `uiLanguage`, `devices`, `v1Scopes`, `hub`: 91) pass.

## 2026-12-07 — wave 1 in five draft PRs, and branches without a PR

| Task | Branch / PR | Commit | What |
|---|---|---|---|
| T01 | `claude/bim-t01-audit-model`, [#47](https://github.com/thanhtranarch/t3lab_harness/pull/47) | 6be648f | `packages/protocol/src/audit.ts`: `buildAuditLog` (who did what, with whose approval; never tool output) and `auditCsv` (BOM, CRLF, formula-safe cells). |
| T02 | `claude/bim-t02-excel-read`, [#48](https://github.com/thanhtranarch/t3lab_harness/pull/48) | 3237177 | `apps/core/src/tools/excel.ts`: tools `excel.sheets` and `excel.read` in a chat, no knowledge base needed. |
| T03 | `claude/bim-t03-discipline-skills`, [#49](https://github.com/thanhtranarch/t3lab_harness/pull/49) | 9a835f4 | Eight built-in BIM skills for ARC, CnS, MEP and Prefab. |
| T04 | `claude/bim-t04-discipline-evals`, [#50](https://github.com/thanhtranarch/t3lab_harness/pull/50) | ed58fba | `evals/bim/disciplines.json`: 12 items; eval set version 2 (90 items in 9 groups). |
| T05 | `claude/bim-t05-xlsx-writer`, [#51](https://github.com/thanhtranarch/t3lab_harness/pull/51) | ac20a09 | `apps/core/src/reports/xlsx.ts`: `writeXlsx` (several sheets, bold header, numbers as numbers). |
| S01 | `claude/bim-drawing-set-skills` (on top of T03) | e4d0194 | Seven drawing-set skills in `builtin.ts` (overall, ceiling, unit, toilet, staircase, enlarged, door and window schedules) and `skillTools.test.ts` (every `revit.` tool exists in the pinned add-in; every `{{argument}}` is declared). Skill tests: 47 pass. |
| T38 | `claude/bim-t38-tekla-research` | ff59154 | Tekla research. Its text is now Appendix C.2, so this branch needs no PR. |
| T48 | `claude/artifacts-design` | 732e464 | Artifacts design. Its text is now Appendix E, so this branch needs no PR. |

Wave 1 (T01–T05, T38) was merged together on a test branch and checked: typecheck passes; the
eval check says "90 items in 9 groups"; protocol 261 tests pass; Core 1008 pass. The only failures
are the known ones below.

**Known test failures in the cloud container** (they also fail on `main` at 281c8c6, so they are
not caused by this work): `apps/cli/test/mcp.test.ts` "finds the Core again…",
`apps/core/test/mcpSupervisor.test.ts` (2 MB stderr), and three tests in
`apps/core/test/scriptSandbox.test.ts` (bundled uv). `cargo test` cannot run there (no WebKit).

## Before 2026-12-07

On `main`, release 0.2.0 (2026-12-02): the MVP (steps 1–17), v1 (complete except the measured
hardware guide), and most of v2 (builder, group chat, agent router, A2A client and server,
Bedrock / Vertex / Azure, script sandbox, Team sync, IT policy and MSI, macOS and Linux builds,
Auto model, CLI mode and Code Mode, learning from use). The full table with files is Appendix
A.1 ([a-product-status.md](a-product-status.md)); the user-facing list is [CHANGELOG.md](../CHANGELOG.md).
