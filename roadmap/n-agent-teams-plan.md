# Appendix N plan — agent teams: routes, flows, data, safety, build tasks (2026-12-08)

Build-ready design for [n-agent-teams.md](n-agent-teams.md) (N01 Team map, N02 Lead runs the team,
N03 Planner session, N04 Grid view). Builders work from this file, task by task (NP.5). Every
architecture decision is made here; a builder who finds a gap asks, and does not decide alone.

Read with: `docs/architecture.md` 4.3 (vendor rules), 5.4 (Hub), 5.6 (patterns and run guards), 9.7
(remote clients), `DESIGN.md`, [e-artifacts.md](e-artifacts.md), [m-app-features.md](m-app-features.md) (F01 Inbox, U07 view shell, U08 phone).

Sections: NP.0 decisions and names · NP.1 routes · NP.2 flows and state machines · NP.3 data model ·
NP.4 safety rules · NP.5 build breakdown · NP.6 open questions.

> **Update 2026-12-08 (QN15):** the owner removed the Grid view. N04b and N04d are dropped and the grid parts of NP.1, NP.2.9 and NP.5 no longer apply. N04a (`watchChat`) and the phone team view N04c (one member chat at a time) stay.

## NP.0 Decisions and names (read first)

Three things are already called "team" in the code. The new feature must not reuse their names:

| Existing | Where | Meaning |
|---|---|---|
| `team.get` / `team.set` / `team.sync` …, `TeamSettings.tsx`, `apps/core/src/team/` | Team sync | Shared folder for skills and checks |
| `notify.teams.*`, `TeamsPanel.tsx`, **`teams.json`** in the data folder | Teams posts | Microsoft Teams webhooks |
| "the four teams" (CnS, ARC, MEP, Prefab) | docs | Disciplines |

So Appendix N's `teams.json` and `teams.list` cannot be used as written. **Names in this plan:**

| Thing | Name |
|---|---|
| Data file | `agent-teams.json` (data folder) |
| Protocol files | `packages/protocol/src/agentTeams.ts`, `packages/protocol/src/planner.ts` |
| RPC namespaces | `agentTeams.*` (team definitions), `teamChat.*` (a chat's team), `planner.*` (planner sessions) |
| Core folder | `apps/core/src/agentTeams/` (`store.ts`, `service.ts`, `template.ts`, `runs.ts`, `brief.ts`, `status.ts`), `apps/core/src/planner/` (`store.ts`, `service.ts`, `prompt.ts`) |
| RPC files | `apps/core/src/api/agentTeamsRpc.ts`, `apps/core/src/api/plannerRpc.ts` |
| Desktop components | `AgentTeamsPanel.tsx`, `AgentTeamMap.tsx`, `AgentTeamMemberForm.tsx`, `TeamChatParts.tsx`, `PlannerParts.tsx`, `GridView.tsx`, `GridPane.tsx` (all in `apps/desktop/src/views/`); `remote/RemoteTeams.tsx`, `remote/RemoteTeamView.tsx` |
| i18n key prefixes | `ateam.` (Builder → Team), `tchat.` (team chat), `planner.`, `grid.` |
| UI words (en / vi, add to `i18n/GLOSSARY.md`) | Team / Nhóm agent · Lead / Trưởng nhóm · Member / Thành viên · Role / Vai trò · Plan with a team / Lập kế hoạch với nhóm · Grid / Lưới |

Decisions that shape everything else:

| # | Decision |
|---|---|
| D1 | A **team** is data: a name, 2–12 **members**, one of them the **lead**. A member is one agent of `agents.list` (native Assistant, preset, ACP, process, remote) with a role, a short brief, and optional limits (model, tools, knowledge bases). **An agent is in a team at most once.** The same Assistant in two roles is done with two agent presets (the wizard), never with two members of one agent id. |
| D2 | **A chat belongs to at most one team.** The binding is stored on the conversation row (`team_json`) and its history is events in the chat. The team's roster is read **live** from `agent-teams.json` at each run start, and written into `run.started.team`. |
| D3 | **No new orchestration engine.** The lead is an ordinary chat run. It gives work with the existing Hub tools `agent_delegate` (one member, waits) and `subagents_run` (several members at once). The Hub only **narrows** who may be a target. Members' answers are the tool results the lead already gets. |
| D4 | **Members never delegate.** In a team run every Hub tool that starts another agent is refused for a member. Depth stays 0 (lead) → 1 (member). |
| D5 | **One durable child chat per (team chat, member).** `agent_delegate` and `subagents_run` in a team chat both use it (today `subagents_run` makes a fresh chat per run, and the Hub's child-chat map is lost at restart). This chat is what the map, the member strip and the grid open. |
| D6 | **Writes and approvals stay as today.** A delegate's writes go to the team chat's change sets; a parallel member's writes are isolated in its own chat's change sets. Every approval is a `permission.requested` in the team chat with `via`. Nothing is applied without the user. |
| D7 | **The planner is a chat plus a Core driver.** The planner agent (a native agent) only talks and calls one tool, `plan_propose`. After the user accepts, **Core code** (not a model) sends the plan's steps to the lead one by one and records the result. The planner never delegates and never applies. |
| D8 | **The grid shows existing chats.** A pane is the phone's `RemoteChat` component with all three scopes; no second chat renderer. It needs no new RPC. |
| D9 | **Scopes:** team definitions are edited at the PC only. A paired phone may list teams, start a team chat, change the lead, view status, answer approvals, accept an unchanged plan and pause / resume / stop it. The CLI token gets nothing new. |
| D10 | **A Google sign-in agent is never in a team**, as lead or member (4.3 rule 9). |

## NP.1 Routes

### NP.1.1 RPC methods

Scope words: **UI** = the desktop's UI token only (in `USER_ONLY_METHODS` and `DEVICE_NEVER_METHODS`).
**UI + send / read** = also a device with that scope (`DEVICE_SCOPE_METHODS`). **CLI**: none of these is
added to `CLI_METHODS`. Errors use the existing `RpcError` codes; the message is the English text
below (translated in `i18n/coreErrors.ts`). When the IT policy has `agentTeams: "off"`, every method
marked ⛔ answers `forbidden` with `POLICY_OFF_MESSAGE`.

Types used below are in NP.3.1.

**Team definitions (N01)**

| Method | Params → result | Scope | Errors |
|---|---|---|---|
| `agentTeams.list` | `{}` → `AgentTeamInfo[]` (sorted by name) | UI + send. A device gets members without `brief`, `tools` and `knowledge` | — |
| `agentTeams.save` ⛔ | `{ team: AgentTeamInput }` → `AgentTeamInfo` | UI | `not_found` "Unknown agent: <id>" / "Unknown provider account: <id>" / "Team not found" (an `id` that is not saved); `bad_request` "<name> signs in with a Google account and cannot be in a team." / "The lead must be one of the members." / "An agent can be in a team once." / "<name> has its own model; a model can be set only for the Assistant." / "At most 50 teams." |
| `agentTeams.remove` | `{ id: string }` → `{ ok: boolean; chats: number }` (`chats`: team chats that still name it) | UI | — (unknown id: `ok: false`) |
| `agentTeams.templates` | `{}` → `AgentTeamTemplate[]` | UI | — |
| `agentTeams.fromTemplate` ⛔ | `{ templateId: string; accountId: string; model: string; name?: string }` → `{ team: AgentTeamInfo; presets: AgentPreset[] }` | UI | `not_found` "Unknown template" / "Unknown provider account"; `bad_request` "The model "<m>" is not in the model list of this account. Pick one from the list." (the same check as `disciplines.makeAgents`) |

**A chat's team (N02)**

| Method | Params → result | Scope | Errors |
|---|---|---|---|
| `conversation.create` (changed) ⛔ when `teamId` is set | adds `teamId?: string` → `Conversation` (with `team`) | UI + send (as today) | `not_found` "Team not found"; `bad_request` "<team> cannot run: <problem>" (lead missing or unavailable) |
| `conversation.list` (changed) | result rows gain `team?: ConversationTeam` | as today | — |
| `teamChat.attach` ⛔ | `{ conversationId: string; teamId: string; clientRequestId?: string }` → `Conversation` | UI + send | `not_found` chat / team; `bad_request` "Something is still running in this chat. Wait for it or press Stop first." / "This chat already belongs to a team." / "A member's chat or a planning chat cannot get a team." / "<team> cannot run: <problem>" |
| `teamChat.detach` | `{ conversationId: string }` → `Conversation` | UI | `not_found`; `bad_request` chat busy / "This chat is part of a running plan. Stop the plan first." / "Only the team's own chat can leave its team." (member and planner chats) |
| `teamChat.setLead` ⛔ | `{ conversationId: string; agentId: string; note?: string (≤ 4000); clientRequestId?: string }` → `{ conversation: Conversation; handoffTokens: number }` | UI + send | `not_found`; `bad_request` chat busy / "<name> is not in team <team>." / "<name> already leads this chat." / "<name> is not available: <detail>" / "This chat is part of a running plan. Pause the plan first." |
| `teamChat.status` | `{ conversationId?: string; projectId?: string }` → `TeamChatStatus[]` (all team chats with role `lead`, newest first, at most 100; one chat when `conversationId` is given). **After the first call the Core pushes `{ type: "team", status }`** on every change, to this socket | UI + read | `not_found` chat |
| `chat.send` (changed) | adds `memberId?: string` (the agent id of a member the message is addressed to with `@`) | as today | New `bad_request`: "This chat belongs to team <team>: its lead <lead> answers. Change the lead to talk to <agent>." (an `agentId` that is not the lead) / "<name> is not in team <team>." (`memberId`) / "<team> cannot run: <problem>" / "Team <id> no longer exists. Pick another team or take this chat out of the team." / "The plan is running. Pause it to write to the lead." |
| `composer.suggest` (changed) | adds `kinds?: ("file" \| "knowledge" \| "agent" \| "team")[]` (default: all). Result union gains `{ kind: "agent"; agentId; name; role?: string; ready: boolean }` and `{ kind: "team"; teamId; name; leadName; members: number; usable: boolean }` | UI + send (as today) | — |
| `chat.handoff` (changed) | — | as today | New `bad_request`: "This chat belongs to a team. Use Change lead." |
| `pipeline.run`, `parallel.run`, `group.run` (changed) | — | as today | New `bad_request` in a team chat when an agent is not a member: "<name> is not in team <team>." |
| `approvals.subscribe` (changed) | result gains `plans: BusEvent<PlannerProposedPayload>[]` (proposals waiting for Accept) | as today | — |
| `inbox.list` (changed) | result gains `plans: InboxPlan[]`; `inbox.seen` also takes `InboxPlan.id` | UI | — |

**Planner sessions (N03)**

| Method | Params → result | Scope | Errors |
|---|---|---|---|
| `planner.start` ⛔ | `{ projectId?: string; conversationId?: string; teamId?: string }` → `{ session: PlannerSession; conversation: Conversation }`. Without `conversationId` a new chat "Plan: New plan" is made. `teamId` is a hint the planner is told to prefer | UI + send | `not_found`; `bad_request` chat busy / "This chat already has a plan in progress." / "A team chat cannot become a planning chat." |
| `planner.get` | `{ sessionId: string }` or `{ conversationId: string }` → `PlannerSession` | UI + read | `not_found` |
| `planner.list` | `{ projectId?: string; active?: boolean }` → `PlannerSession[]` (newest first, at most 100) | UI + read | — |
| `planner.accept` ⛔ | `{ sessionId: string; revision: number; team: { kind: "existing"; teamId: string } \| { kind: "new"; team: AgentTeamInput }; mode?: "auto" \| "step"; budgetTokens?: number \| null; clientRequestId?: string }` → `{ session: PlannerSession; teamConversation: Conversation }` | UI + send. **Device check:** only `kind: "existing"` with the team the proposal names (a phone cannot make or change a team); anything else `forbidden` "Change the team at the PC." | `not_found`; `bad_request` "The plan changed. Read it again." (`revision` is old) / "This plan is not waiting for you." (state is not `proposed`) / the `agentTeams.save` errors / "<team> cannot run: <problem>" |
| `planner.control` | `{ sessionId: string; action: "pause" \| "resume" \| "next" \| "retry" \| "skip" \| "stop"; clientRequestId?: string }` → `PlannerSession` | UI + send | `not_found`; `bad_request` "Not possible now: the plan is <state>." (the transition table in NP.2.8) |

`chat.send`, `teamChat.attach`, `teamChat.setLead`, `planner.accept` and `planner.control` are in
`IDEMPOTENT_METHODS` (a phone that retries with the same `clientRequestId` gets the first answer).

**Grid (N04):** no RPC. It uses `conversation.list`, `teamChat.status`, `events.subscribe` and the
chat methods a pane already calls.

### NP.1.2 Events

Stored events (in a chat, replayed by `events.subscribe`; added to `EVENT_TYPES`):

| Event | Chat | Payload | When |
|---|---|---|---|
| `team.attached` | team chat | `{ teamId; teamName; leadAgentId; members: { agentId; name; role }[]; by: "user" \| "planner"; plannerSessionId? }` | `conversation.create` with `teamId`, `teamChat.attach`, `planner.accept` |
| `team.detached` | team chat | `{ teamId; teamName }` | `teamChat.detach` |
| `team.lead_changed` | team chat | `{ teamId; fromAgentId; fromLabel; toAgentId; toLabel; note?; summary: string; tokens: number }` | `teamChat.setLead` |
| `planner.proposed` | planner chat | `{ sessionId; revision; title; steps: { id; title; memberAgentId? }[]; team: PlanTeam; artifactId; artifactVersion }` | the `plan_propose` tool |
| `planner.accepted` | planner chat | `{ sessionId; revision; teamId; teamName; teamConversationId; mode; budgetTokens? }` | `planner.accept` |
| `planner.step` | planner chat | `{ sessionId; stepId; index; total; title; state: PlanStepState; runId?; summary?; error?: { code; message } }` | a step starts, ends, is skipped |
| `planner.state` | planner chat | `{ sessionId; state: PlannerState; reason?: PlannerReason; done: number; total: number }` | every state change after `proposed` |
| `run.started` (changed) | any | gains `team?: { teamId; teamName; role: "lead" \| "member"; leadAgentId; members: string[]; unavailable?: { agentId; problem: TeamMemberProblem }[] }` and `planner?: { sessionId; stepId? }` | every run in a team chat, a member chat or a planner chat |

Pushes to clients (`ServerMessage`):

| Message | To | Content |
|---|---|---|
| `{ type: "event" }` | subscribers of the chat (desktop and phone) | all events above |
| `{ type: "approval" }` | every client after `approvals.subscribe` (desktop, phone with read) | unchanged events, plus `planner.proposed`, `planner.accepted`, `planner.state` (added to `APPROVAL_EVENTS`) so the phone's Approvals tab and the desktop Inbox learn of plans in any chat |
| `{ type: "team"; status: TeamChatStatus }` **new** | every socket that called `teamChat.status` (UI, device with read) | the whole status of one team chat, at most one push per chat per 250 ms |
| `{ type: "inbox"; event }` | desktop after `inbox.list` | now also `planner.proposed` and `planner.state` |
| `{ type: "policy" }` | desktop | unchanged; carries the new policy fields |

No new ephemeral event: member status is the `team` push, not a bus event.

### NP.1.3 Hub tools in team and planner runs

`RunInfo` gains `team?: TeamRunContext` and `planner?: { sessionId: string }` (NP.3.4). All rules
below are checked in the Core, in `apps/core/src/hub/hub.ts`; the tool list a model sees is unchanged
except `plan_propose`.

| Tool | Lead run (`team.role === "lead"`) | Member run (`team.role === "member"`) |
|---|---|---|
| `agents_list` | Lists **only the members** (not the lead), each with `role` and the first 200 characters of `brief`; unavailable members are listed with the reason. First line: "You lead team "<name>". Only these members can take work." No pipelines, no "open yourself" note, no model lists | "You work in team "<name>" as <role>. You cannot give work to other agents; answer the lead." and an empty list |
| `agent_delegate` | Target must be a member (`Hub.targets` is filtered to `team.memberIds`). Refusal for anyone else: `"<name> is not in team <team>. You may give work only to: <ids>."` The child runs in the member's durable chat (D5); the prompt starts with the member's role and brief (NP.3.4); a member's `model` is used for a `choosesModel` agent | Refused: "Not delegated: you work in team <team> as <role>. Give your result back to the lead." |
| `subagents_run` | Same membership check for every entry. Extra refusals: the same member twice ("Each member takes one task at a time."), more entries than `team.maxParallel` ("At most <n> members at once in this team."), the lead itself (no "open yourself" in a team). `model` in an entry is ignored; the member's own setting counts. Each child runs in the member's durable chat with isolated writes | Refused, as above |
| `pipeline_run`, `parallel_judge`, `group_chat` | Allowed; every agent named (steps, judge, moderator, participants) must be a member, by the same `Hub.target` check. A saved pipeline with a non-member step is refused with the member message | Refused, as above |
| `handoff` | Refused: "Not handed off: this chat belongs to team <team>. Only the user changes the lead." | Refused (already: only the chat's own run may hand off) |
| `ask_user`, `knowledge_search`, `memory_search`, `memory_save`, `history_search`, `skill_propose`, artifact tools | Unchanged. Limits "per chat run, delegates included" stay | Unchanged, within the member's tool scope |
| `plan_propose` **new** | Refused outside a planner run: "plan_propose works only in a "Plan with a team" chat." | Refused |

`plan_propose` (risk `write`, self-approving because it only proposes, like `memory_save` and
`skill_propose`; Hub tool id `hub__plan_propose`; in `HUB_TOOLS`, `HUB_TOOL_DEFS` and the MCP list):

```ts
// args
{
  title: string;                    // 1–120
  summary?: string;                 // ≤ 1000, shown above the steps
  steps: { title: string;           // 1–120
           detail: string;          // ≤ 2000: what the lead should get done in this step
           memberAgentId?: string;  // a hint: who should do it
         }[];                       // 1–20
  team: { teamId: string }                                   // an existing team (preferred)
      | { name: string; leadAgentId: string;
          members: { agentId: string; role: string; brief?: string }[] };  // 2–12, lead included
}
// result text (ok): "Plan "<title>" proposed (revision <n>, <k> steps, team <name>). The user now accepts or edits it. End your turn."
```

It (1) checks the session state (`drafting` or `proposed`; else "The plan is already running. The
user can stop it and plan again."), (2) checks the team exactly like `agentTeams.save` (unknown or
Google sign-in agents are refused with the same texts, so the model can fix its call), (3) writes the
plan as a **markdown artifact** in the planner chat through the artifact service, with the calling run
as author (create on revision 1, `update` with a full replace afterwards; same limits as
`artifacts__create`), (4) stores the proposal on the session (`revision + 1`, state `proposed`), (5)
publishes `planner.proposed`. At most 5 proposals per chat run.

**Planner run scope** (`RunInfo.planner` set): the tools offered and run are only risk-`read` tools,
`ask_user`, `agents_list`, `memory_search`, `history_search`, the artifact tools and `plan_propose`.
In a planner run `agents_list` lists every agent a team may contain (ready, not a Google sign-in) and
the saved teams (`id`, `name`, lead, members with roles), and no delegation hint.

### NP.1.4 UI routes

**Desktop**

| Screen | Where | How the user gets there |
|---|---|---|
| Team list and team map | Builder (rail "Agents") → new tab **Team**, second tab (Agents · **Team** · Disciplines · Tools · Pipelines). `ListDetail` layout: teams at the left, the map of the chosen team at the right | Rail → Agents → Team. Also "Open team map" in a team chat's header menu |
| Member form | A side form inside the Team tab (role, brief, model, tools, knowledge bases); the tools and knowledge parts are the wizard's steps from `AgentPresetsPanel.tsx`, reused | Click a member card, or "+ Add member" → pick an agent of `agents.list`, or "New agent…" which opens the agent wizard and comes back with the new agent added |
| Template dialog | Team tab → "From template" → BIM coordination → pick provider account and model (live list) | Team tab header |
| Team chat | The Chat view. A chat with a team shows a **team bar** under the chat title: team name, "Lead: <name> ▾", one chip per member with a status dot and the last tool | (a) Team tab → "Start chat"; (b) chat list → "New chat ▾" → "Team chat" → a team; (c) composer `@` → Teams → a team (attaches the open chat); (d) `/team <name>` |
| Change lead | Team bar → "Lead: <name> ▾" → a member → confirm dialog with an optional note | Team chat |
| Member's chat | The member's durable child chat, opened in the Chat view; its header says "<role> in <team>" with a link back to the team chat | Click a member chip in the team bar, a member card on the map, or "Review in its chat" on the subagents row |
| `@` menu | The composer menu gets two more groups after Files and Knowledge: **Agents** and **Teams** | Type `@` |
| Planner chat | The Chat view with a mode banner "Plan with a team". Shows the plan proposal card (plan artifact, proposed team, Accept / Edit team / ask for changes by writing) and the progress card (steps, Pause / Resume / Next / Retry / Skip / Stop, "Open team chat", "Open in grid") | Chat list → "New chat ▾" → "Plan with a team"; `/plan [goal]`; Team tab → "Plan with this team" |
| Grid | New rail view **Grid** (`View` id `grid`, after Inbox), built on `ViewShell` with `fill`. Header: size 2 / 4 / 6 (`Segmented`), "Add chat", "Team ▾" (fills the panes with a team chat and its members) | Rail; "Open in grid" in the team bar, on the map, on the plan progress card, in the chat list's row menu |
| Inbox | Existing view (F01). New kind **Plans**: "Plan waiting for you" (Accept in the planner chat) and "Plan finished / failed / paused". Approvals and questions of members are already there; their "where" line now also names the team and the member's role | Rail → Inbox |
| Settings | No new page. `docs/it-deployment.md` documents the two policy fields; the Team tab and the planner entry show the managed note (`PolicyNote`) when the policy turns teams off | — |

**Paired phone and tablet** (the web app in `apps/desktop/src/remote/`, after U08)

| Screen | Where | How |
|---|---|---|
| Teams list | Chats tab → a `Segmented` "Chats · Teams" at the top. Teams shows every team chat with its state, "<k> working · <n> waiting for you" | Chats tab |
| Team view | Opened from the Teams list: header (team, state, Stop, "Lead ▾"), a **pane switcher** (one chip per member with its status dot; the lead first), then one chat pane (`RemoteChat`) | Tap a team chat |
| Two panes | The same Team view on a screen at least 900 px wide **and** in landscape: two panes side by side; a tap on a chip puts that member in the pane that was not used last | Turn a tablet |
| Approvals | The existing Approvals tab (cards say "<role> in <team>"); the same card also shows inside the pane of the member that asks. Plan proposals show as a card with Accept (when the team is unchanged) or "Change the team at the PC" | Approvals tab, or in a pane |
| Start | Chats tab → New → "Team chat" → pick a team; "Plan with a team" | needs `send` |

### NP.1.5 Deep links

One addition to prompt links (F04, `apps/desktop/src/core/promptLink.ts`):
`t3lab://new?prompt=…&team=<team id or name>`. Like `agent`, **`team` is only a hint**: the banner
above the draft says "This link suggests the team <name>" with a button "Use this team" that calls
`teamChat.attach` when the user clicks it. Unknown or ambiguous names are ignored with a note
(`LinkNote` codes `team-unknown`, `team-ambiguous`). A link never attaches a team, never starts a plan
and never sends. No link opens the grid or a planner session, and the phone web app gets no new URL
route.

## NP.2 Flows

Each flow lists the normal steps, then the failure paths (F). "Core" means the Core process;
"Runner" and "Hub" are its parts.

### NP.2.1 Create and edit a team

From scratch:

1. Builder → Team → "New team". The panel shows an empty map with a name field.
2. "+ Add member" lists `agents.list` (ready first; agents with a Google sign-in are shown disabled with the `delegationLocked` text). The first member added becomes the lead.
3. For each member the user sets a role (required) and may set a brief, a model (Assistant only), a tool scope and knowledge bases.
4. Moves: drag a card, or focus a card and press Alt + ← / → (order among members); "Make lead" (button, or the key L on a focused card) swaps the lead. The order is the order of `members`.
5. Save → `agentTeams.save`. The Core validates (NP.3.2) and returns the team with live member info.
6. Edit later: the same panel; Save sends the whole team with its `id`; `revision` goes up by 1.
7. Remove: "Remove team" → confirm → `agentTeams.remove`. The dialog says how many chats still name the team.

F: an agent id is unknown → `not_found`, the member card shows the error. · Fewer than 2 members → the
Save button is disabled with "A team needs a lead and at least one member". · A member's agent is
removed later (preset deleted) → the team still loads; that card shows "Missing agent" and
`usable` is false when it is the lead. · The file `agent-teams.json` is broken → the store starts
empty and leaves the file as it is until the next save (the `PipelineStore` rule).

From the BIM coordination template:

1. Team tab → "From template" → "BIM coordination". The dialog explains: five agents are made (Coordinator as lead, Clash, Naming and standards, Schedule QA, Spec reader) and asks for a provider account and a model from that account's live list.
2. `agentTeams.fromTemplate`. The Core checks the model against the live list, saves five agent presets (ids `preset-team-bim-coordinator`, `-clash`, `-naming`, `-schedule-qa`, `-spec-reader`; an existing one keeps what the user changed on it except name, instructions and model, as `disciplines.makeAgents` does), then saves the team `team-bim-coordination` (`-2`, `-3` … when taken) with `origin: "template"`.
3. The panel opens the new team's map. The user may edit it like any team.

F: model not in the live list → `bad_request`, the dialog stays open. · A preset id is used by another
kind of agent → `bad_request` "The id "<id>" is already used by another agent"; nothing is saved
(presets are checked first, saved second). · The policy turns off the chosen cloud account → the
existing `savePreset` refusal.

### NP.2.2 Start a team chat

1. The user picks a team (the routes in NP.1.4).
2. `conversation.create { teamId }` (new chat) or `teamChat.attach` (the open chat, idle, without a team).
3. The Core checks the team is usable (lead known, ready, not managed by policy), writes `team_json` `{ role: "lead", teamId, leadAgentId }` and publishes `team.attached`.
4. The chat shows the team bar. The agent picker in the composer is replaced by "Lead: <name>"; for a lead that chooses its model (the Assistant) the model picker stays.
5. The user sends a message → `chat.send` without `agentId`. The Runner resolves the team (NP.3.4), runs the lead with the roster brief, `run.started.team` set.

F: team not usable → `bad_request` "<team> cannot run: its lead <name> is not available (<detail>)";
the Team tab link is offered. · Chat busy → the attach is refused. · Policy `agentTeams: "off"` →
`forbidden`; the entries are hidden behind the managed note.

Team run state (one per team chat, derived, never stored; `TeamChatStatus.state`):

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> running: lead run starts
  running --> waiting_user: an approval or ask_user question is open in the team chat
  waiting_user --> running: answered
  running --> idle: lead run finished
  running --> failed: lead run failed (guard, error)
  running --> stopped: user pressed Stop
  failed --> running: Continue / next message
  stopped --> running: next message
  idle --> broken: team removed, or lead missing / unavailable
  broken --> idle: team fixed, lead changed, or chat detached
```

### NP.2.3 The lead delegates, members report back, approvals

1. The lead's run starts with the roster (NP.3.4). It decides who does what.
2. One member: the lead calls `agent_delegate { agentId, task, context?, expectedOutput? }`. Several: `subagents_run { subagents: [{ agentId, task }], context? }`.
3. The Hub checks, in this order: depth, one pattern at a time, budget left (`canStartChildren`); then for each target: known, no Google sign-in, **is a member**, no cycle, "Can be delegated to" on, ready, a model when it needs one.
4. The Hub finds or makes the member's durable chat (title `↳ <role> · <agent name>`, `team_json` role `member`) and starts the child run there with the member prompt (role, brief, task). Events `agent.delegated` / `subagents.started` go to the team chat as today.
5. Member status goes Idle → Running (the `team` push); the chip shows the tool it runs.
6. A member's write tool: the Permission Engine asks as today. The `permission.requested` event is published **in the team chat** with `via` (member, its chat, its run). It shows (a) in the team chat, (b) in the Inbox with "<role> in <team>", (c) on the phone's Approvals tab, (d) in the member's pane in the grid. The member's status is "Waiting for approval"; the team state is `waiting_user`. The first answer wins, whichever client gives it.
7. The member ends. Its last answer and run summary are the tool result the lead reads ("<name> answered: …" / "k of n subagents finished …"). Status → Idle, with the last tool kept on the chip.
8. The lead answers the user. Staged writes: a delegate's are in the team chat's change sets; a parallel member's are in that member's chat ("Review in its chat").

F: a non-member is named → the tool result is the refusal; the lead tries again or tells the user. ·
The member's chat is busy (the user is talking to that member directly) → "Not delegated: <name> is
still answering in its chat."; the lead waits or does it itself. · The member's run fails → the tool
result says why (`endMessage`); with `subagents_run` the others go on. · The user denies an approval →
the member's tool call gets the denial text; it reports that back. · An approval is not answered →
the run waits (the wall clocks of the whole chain pause, as today).

Member status (per member, derived, in `TeamChatStatus.members[].state`):

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> queued: run waits for a slot
  queued --> running
  idle --> running: the lead gives it work
  running --> waiting_approval: permission.requested via this member
  running --> waiting_question: ask_user by this member
  waiting_approval --> running: answered
  waiting_question --> running: answered or timeout
  running --> idle: run ended (lastEnd: finished, failed or cancelled)
  idle --> offline: agent unavailable, off, managed by policy, or not delegatable
  offline --> idle: available again
  idle --> missing: agent id no longer in agents.list
```

### NP.2.4 Change the lead mid-chat

1. Team bar → "Lead: <name> ▾" → a member → dialog "Make <name> the lead of this chat?" with an optional note.
2. `teamChat.setLead`. The Core checks: chat idle, the agent is a member, ready, not already the lead, no running plan.
3. The Core builds the handoff summary with the existing code (`context.handoff`, about 2,000 tokens: last compaction summary, last 3 turns, open change sets, memories), publishes `team.lead_changed` with it, sets `leadAgentId` in `team_json`, and closes the old lead's session in this chat (`Runner.closeSession`).
4. The chat shows a note: "Lead changed: <old> → <new>" (with the note text). The old lead is now an ordinary member; member chats stay linked.
5. **No run starts.** The next `chat.send` runs the new lead; that first run gets the summary (`SendInput.preamble` for an external agent; a native agent reads the chat itself) and `run.started.handoff`.
6. The team's default lead in `agent-teams.json` is not changed. To change it for new chats: Team tab → "Make lead".

F: a run is going → `bad_request`; the dialog offers "Stop and change lead": `run.cancel`, wait for
the run's end event, then `teamChat.setLead` again. · The new lead is not ready → `bad_request` with
its `detail`. · The chat is the team chat of a running plan → pause the plan first.

### NP.2.5 A member is missing or offline

1. At every run start in a team chat the Runner asks `TeamRuns.forChat` (NP.3.4). It reads the team and checks each member against the agent registry.
2. **Lead** missing, unavailable or managed by policy → the send is refused (`bad_request`, the texts in NP.1.1). The team state is `broken`; the team bar shows the reason with "Change lead" and "Open Connections".
3. **Member** missing, unavailable, managed, or with "Can be delegated to" off → the run starts. The member is left out of `team.memberIds`, listed in `run.started.team.unavailable`, and named in the roster brief as "not available now: <reason>". Its chip shows Offline or Missing.
4. If the lead still names it, the Hub refuses: "<name> cannot take a task now (<detail>)." (the existing `Hub.target` text).
5. A member's process dies during its run → the child run fails → the lead gets the error as the tool result (step 7 F in NP.2.3).
6. The team was removed → the next send is refused with "Team <id> no longer exists…"; the team bar offers "Pick another team" (`teamChat.detach` then `teamChat.attach`) and "Take out of the team".

### NP.2.6 Budget or turns run out

The guards are the existing ones (5.6); nothing is added per team.

1. The lead's run has the user's guard limits (`guards.json`: tokens, cost, wall clock, model turns).
2. Each child gets what is left (`RunGuard.childLimits`); parallel members split what is left in equal parts with the lead (`budgetShare`, n + 1 parts). A child's tokens and cost are added to the lead's guard when it returns.
3. A member stops on its share → its tool result says so; the lead goes on with what it has.
4. Nothing left before a delegation → the Hub refuses: "Not delegated: the run's token budget is used up." (`RunGuard.exhausted`).
5. The lead's own guard trips → `run.failed` with the guard's code (`budget`, `max_steps`, `run_timeout` …), children are aborted. Team state `failed`. The chat shows the existing buttons **Continue** and **Choose another model**.
6. In a plan: the step is `failed` with the guard's code; the session goes to `failed` (NP.2.8). "Retry" sends the step again as a new run with fresh guards. The session's own `budgetTokens` (optional) is checked before each step: spent ≥ budget → `failed` with reason `budget` before anything is sent.

### NP.2.7 The user stops or pauses

| Action | Where | What happens |
|---|---|---|
| **Stop** in a team chat | The composer's Stop, "Stop" in the team bar, the phone's Team view | `run.cancel` on the lead's run: the whole tree is aborted (linked abort signals), every member's run ends `cancelled`, open approvals are closed. Team state `stopped`. Staged change sets stay for review. |
| Stop one member | Stop in the member's chat or pane | `run.cancel` on the child run. The lead's tool call returns "<name> did not finish the task: stopped"; the lead goes on. |
| **Stop everything** | Activity panel (existing `ops.cancelAll`) | Every run, including teams and plan steps; a running plan goes to `paused`, reason `stopped_run`. |
| **Pause** a plan | Plan progress card, phone | `planner.control pause`: nothing new starts; the step that runs goes on to its end (`pausing` → `paused`). |
| Stop a plan | Plan progress card, phone | `planner.control stop`: the running step's run is cancelled; the session is `stopped` (terminal). |

A team chat without a plan has no Pause: a run cannot be frozen, only stopped. The user can queue
messages (the chat queue) as in any chat.

### NP.2.8 The planner session

1. **Start.** "Plan with a team" → `planner.start`. The Core makes the planner chat (`team_json` role `planner`), a session in state `drafting`, and returns both. The composer's agent picker offers native agents only (the Assistant and presets).
2. **Talk.** The user describes the goal. Each `chat.send` in this chat runs the picked agent as a planner run: `RunInfo.planner` set, the planner instructions added (NP.3.5), the planner tool scope (NP.1.3). The planner asks questions (plain text or `ask_user`) and reads the project (read tools, knowledge).
3. **Propose.** The planner calls `plan_propose`. The Core writes the plan artifact, stores the proposal (revision n), state `proposed`, event `planner.proposed`. The chat shows the proposal card: the artifact card, the steps, the team (an existing team by name, or a new one drawn as a small map). The Inbox and the phone's Approvals tab show "Plan waiting for you".
4. **Change.** The user writes what to change → the planner proposes again (revision n + 1; the artifact gets a new version). Or the user presses "Edit team": the card opens the member editor (the Team tab's components) on a copy.
5. **Accept.** `planner.accept` with the revision, the team (existing id, or the edited new team), the mode (`auto`: steps follow each other; `step`: the session pauses after each step until "Next"; forced to `step` when the lead is an external agent, NP.4.4) and an optional token budget. The Core: saves a new team with `origin: "planner"` (`agentTeams.save` rules); makes the team chat "Team · <plan title>" bound to the team with `plannerSessionId`; publishes `team.attached` (there) and `planner.accepted` (planner chat); state `starting`.
6. **Run.** The driver (Core code) takes the first step in state `todo`, marks it `running`, publishes `planner.step`, and sends the step prompt (NP.3.5) to the team chat with `Runner.send` (lead, `startedExtra.planner`). State `running`.
7. **Follow.** The driver listens to `Runner.onRunEnded` for that run id. `finished` → the step is `done`, its summary is the first 500 characters of the lead's last answer, `planner.step`, then the next step (or, in `step` mode, `paused` with reason `step_mode`). All steps done → state `done`, `planner.state`, an Inbox item.
8. **Progress.** The planner chat's progress card shows each step's state, the lead's summary, links to the team chat and "Open in grid", and "Waiting for approval (n)" from `TeamChatStatus.waiting`. Approvals themselves are in the team chat, the Inbox and the phone (NP.2.3 step 6).
9. **Done / failed.** `done`: the card lists what is staged for review (open change sets of the team chat and member chats, from `changeset.list`). Nothing was applied. `failed`: the card shows the step's error with Retry, Skip and Stop.

F: the planner never calls `plan_propose` → the session stays `drafting`; it is an ordinary chat with
a banner. · `plan_propose` names an unknown agent or team → the tool refuses with the reason; the
model fixes its call. · The user accepts an old revision → `bad_request`. · The team is not usable at
accept → `bad_request`, state stays `proposed`. · The lead's run fails → step `failed`, session
`failed`. · The user stops the lead's run in the team chat → the step goes back to `todo`, session
`paused` with reason `stopped_run`. · The user writes in the team chat while the plan runs → refused
("Pause it to write to the lead"); paused, failed or ended plans leave the chat free. · The Core
restarts → sessions in `starting`, `running` or `pausing` become `paused` with reason `restart`; a
step that was `running` goes back to `todo`. Nothing starts by itself. · The session budget is used
up → `failed`, reason `budget`. · The policy turns teams off while a plan runs → the next step is not
sent; `failed`, reason `policy`.

Planner session state (`PlannerSession.state`, stored):

```mermaid
stateDiagram-v2
  [*] --> drafting: planner.start
  drafting --> proposed: plan_propose
  proposed --> proposed: plan_propose (revision + 1)
  proposed --> starting: planner.accept
  starting --> running: first step sent
  running --> running: step done, next step sent (mode auto)
  running --> paused: step done (mode step) / the user stopped the lead's run / Core restart
  running --> pausing: control pause
  pausing --> paused: the running step ended
  pausing --> failed: the running step failed
  paused --> running: control resume / next
  running --> failed: step failed / budget / policy
  failed --> running: control retry / skip
  running --> done: last step done
  pausing --> done: the running step was the last and finished
  drafting --> stopped: control stop
  proposed --> stopped: control stop
  running --> stopped: control stop
  pausing --> stopped: control stop
  paused --> stopped: control stop
  failed --> stopped: control stop
  done --> [*]
  stopped --> [*]
```

`planner.control` transition table (anything else is `bad_request`):

| Action | Allowed in | Effect |
|---|---|---|
| `pause` | `running` | → `pausing` (or `paused` at once when no step runs) |
| `resume` | `paused` | → `running`; sends the first `todo` step |
| `next` | `paused` with reason `step_mode` | the same as `resume` |
| `retry` | `failed` (not reason `policy`) | the failed step → `todo`, then as `resume` |
| `skip` | `failed`, `paused` | the failed step (or the first `todo` step) → `skipped`, then as `resume`; `done` when none is left |
| `stop` | every state except `done`, `stopped` | cancels the running step's run; → `stopped` |

Plan step state: `todo → running → done | failed`; `failed → todo` (retry); `todo | failed → skipped`;
`running → todo` (the run was stopped by the user or by a restart).

After `done` or `stopped` the chat is an ordinary chat again; "Plan again" calls `planner.start` with
the same `conversationId` (one active session per chat; old sessions stay listed).

### NP.2.9 The grid

1. **Open a team in the grid.** "Open in grid" (team bar, map, progress card) calls `openGrid(ids)` on the app state with the team chat first, then the member chats that exist (`TeamChatStatus.members[].conversationId`), in member order. The size becomes the smallest of 2 / 4 / 6 that fits them (at most 6; more members: the first five and a "+n" chip row in the header that swaps a member into the focused pane).
2. **Open chats one by one.** Grid → "Add chat" (a picker over `conversation.list` of the project, with search) fills the first empty pane; a pane's own "Change" button replaces its chat. A chat is in at most one pane.
3. **Layout.** 2 = two columns; 4 = 2 × 2; 6 = 3 × 2. Under 1100 px the 6 grid is 2 × 3 and scrolls; under 860 px one pane shows with the pane switcher (the phone's rule). The layout (`size`, pane chat ids, focused pane) is kept per project in the browser's `localStorage`, not in the Core.
4. **Pane.** Header: status dot and state word (from `teamChat.status` for team chats and member chats; from the chat's own run events otherwise), title, "<role> in <team>" when it is a member's chat, buttons "Open in Chat" (leaves the grid), "Change", "Close". Body: `RemoteChat` with scopes read + approve + send: messages, its **own composer** (text, `/` commands of `PHONE_COMMANDS`, `@`, model pick), Stop, change-set review, artifacts.
5. **Focus.** One pane is focused: a 2 px `--t3-focus` outline, and it gets the keys. Click or Tab into a pane focuses it; Ctrl + 1…6 focuses pane n and puts the caret in its composer; Ctrl + Alt + arrows moves the focus by position. Typing never goes to a pane that is not focused. Sheets a pane opens (model picker, change-set review, artifact) open over the whole window, as on the phone.
6. **Approvals.** A pane shows the approval cards of its own chat (as `RemoteChat` does), **and** the approvals that other chats hold for it: requests in the app's waiting list (`InboxContext`) whose `via.conversationId` is this pane's chat. So a member's request can be answered in the member's pane or in the lead's pane; the first answer wins and the card leaves both. The rail's Inbox badge and the approvals dock work as in every view.

F: a pane's chat was deleted → the pane shows "This chat is gone" with Close. · A pane's chat is also
open in the Chat view → both work (shared subscription, N04a). · More chats than panes → the header's
chip row. · The Core connection drops → each pane shows the existing retry state and re-subscribes
from its last seq.

### NP.2.10 The phone and the tablet

1. **View team status.** Chats tab → Teams. The list comes from `teamChat.status {}` (read scope) and updates from the `team` push. Each row: team name, chat title, state, "<k> working", "<n> waiting for you".
2. **Open a team.** The Team view opens on the lead's pane. The pane switcher shows every member chip with its status dot; a tap switches the pane to that member's chat (or says "No work yet" when the member has no chat).
3. **Answer approvals.** In the Approvals tab (all chats, as today) or inside the pane of the member that asks (the same card, filtered by `via.conversationId`). Needs the `approve` scope.
4. **Stop, change lead, send.** With `send`: Stop (`run.cancel` on the lead's run from the status), "Lead ▾" (`teamChat.setLead`), the composer of the open pane.
5. **Two panes on a tablet.** Width ≥ 900 px and landscape (`@media (min-width: 900px) and (orientation: landscape)`): two panes, each with its own composer. The left pane starts on the lead, the right on the first member that is not idle (else the first member). Portrait or narrower: one pane.
6. **Plans.** A plan proposal shows in the Approvals tab: title, steps, team. Accept is offered when the proposal names an existing team; otherwise "Change the team at the PC". A running plan's card (in the planner chat) has Pause / Resume / Next / Stop.

F: `remoteClients: "off"` → no phone at all (existing). · The device has no `send` → no composer, no
Stop, no lead change; status and approvals still work with `read` + `approve`. · The device was paired
before this feature → it keeps its scopes and so gains the new methods; the device list says so once
(the existing "Phones can now …" note gets one more sentence).

## NP.3 Data model and storage

### NP.3.1 Schemas (`packages/protocol/src/agentTeams.ts`)

The file imports `ModelChoiceSchema` (`hub2.ts`), `AgentPresetToolsSchema` and
`AgentPresetKnowledgeSchema` (`agentPresets.ts`); it must not import `api.ts` (which spreads its
request schemas).

```ts
export const AGENT_TEAM_LIMITS = {
  teams: 50, minMembers: 2, maxMembers: 12,      // members include the lead
  roleChars: 60, briefChars: 2000,
  maxParallelDefault: 4, maxParallelMax: 6,       // = HUB2_DEFAULTS.subagentsMax
  statusChats: 100, statusPushMs: 250,
} as const;
export const AGENT_TEAM_ID_RE = /^team-[a-z0-9][a-z0-9_-]{0,47}$/;

export const AgentTeamMemberSchema = z.object({
  agentId: z.string().min(1).max(100),            // an id of agents.list
  role: z.string().trim().min(1).max(60),         // "Clash", "Schedule QA"
  brief: z.string().max(2000).default(""),        // what this member is for, in the team
  model: ModelChoiceSchema.optional(),            // only for an agent with caps.choosesModel
  tools: AgentPresetToolsSchema.optional(),       // narrows the agent's own tool scope
  knowledge: AgentPresetKnowledgeSchema.optional(), // narrows its knowledge bases
});

export const AgentTeamInputSchema = z.object({
  id: z.string().regex(AGENT_TEAM_ID_RE).optional(),   // made by the Core on the first save
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).default(""),
  leadAgentId: z.string().min(1).max(100),
  members: z.array(AgentTeamMemberSchema).min(2).max(12),  // order = order on the map
  maxParallel: z.number().int().min(1).max(6).default(4),
}).superRefine(/* agent ids unique; leadAgentId is one of them */);

export type AgentTeam = z.infer<typeof AgentTeamInputSchema> & {
  id: string; origin: "user" | "template" | "planner"; templateId?: string;
  revision: number; createdAt: string; updatedAt: string;
};

export type TeamMemberProblem = "missing" | "unavailable" | "policy" | "not_delegatable" | "google_login";
export interface AgentTeamMemberInfo extends AgentTeamMember {
  name: string; kind?: AgentKind; vendor?: string; isLead: boolean;
  ready: boolean; problem?: TeamMemberProblem; detail?: string;
  modelLabel?: string;            // the member's model, or the preset's fixed model / "Auto"
}
export interface AgentTeamInfo extends Omit<AgentTeam, "members"> {
  members: AgentTeamMemberInfo[];
  usable: boolean;                // the lead is known, ready and allowed
  problem?: string;               // why not, in one sentence
}

export interface AgentTeamTemplate {
  id: string; name: string; description: string;
  members: { key: string; role: string; name: string; description: string; instructions: string;
             lead?: true; tools: AgentPresetTools }[];
}

/** What a conversation row says about teams (the `team_json` column). */
export const ConversationTeamSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("lead"), teamId: z.string(), leadAgentId: z.string(), plannerSessionId: z.string().optional() }),
  z.object({ role: z.literal("member"), teamId: z.string(), parentConversationId: z.string(), memberAgentId: z.string() }),
  z.object({ role: z.literal("planner"), plannerSessionId: z.string() }),
]);

export type TeamRunState = "idle" | "running" | "waiting_user" | "failed" | "stopped" | "broken";
export type TeamMemberState = "idle" | "queued" | "running" | "waiting_approval" | "waiting_question" | "offline" | "missing";
export interface TeamMemberStatus {
  agentId: string; name: string; role: string; isLead: boolean;
  state: TeamMemberState; detail?: string;
  conversationId?: string;        // the team chat for the lead; the member's chat once it exists
  runId?: string; since?: string;
  tool?: { name: string };        // running now
  lastTool?: { name: string; at: string };
  lastEnd?: "finished" | "failed" | "cancelled";
}
export interface TeamChatStatus {
  conversationId: string; title: string; projectId: string | null;
  teamId: string; teamName: string; leadAgentId: string;
  state: TeamRunState; problem?: string;
  runId?: string;                 // the lead's active run
  members: TeamMemberStatus[];    // the lead first, then the team's order
  waiting: number;                // open approvals and questions whose chat is this team chat
  plannerSessionId?: string;
  updatedAt: string;
}
```

The BIM coordination template (`AGENT_TEAM_TEMPLATES`, id `bim-coordination`). Tool scopes use only
`mode: "all"` and `readOnly`, so no tool server id is guessed; the user narrows them on the map:

| Key | Role and preset name | Lead | `readOnly` | Instructions (the builder writes 5–10 lines from this) |
|---|---|---|---|---|
| `coordinator` | Coordinator | yes | no | Splits a coordination request among the members, checks their answers against each other, gives the user one list of findings and staged changes |
| `clash` | Clash | | yes | Reads clash sets and the model; groups clashes by cause; proposes who fixes what. Makes no change |
| `naming` | Naming and standards | | no | Checks names of views, sheets, families and parameters against the project's naming rule; stages renames for review |
| `schedule-qa` | Schedule QA | | yes | Checks schedules and quantities for empty, doubled and out-of-range values; reports rows with element ids |
| `spec-reader` | Spec reader | | yes | Finds the requirement in the specification and other knowledge bases; quotes it with its citation |

Status rules (`teamChatStatus(...)` in `apps/core/src/agentTeams/status.ts`, a pure function of the
binding, the team, the agent registry, `Runner.opsRuns()`, the open approvals and questions, and the
last run ends it remembers):

- **Lead:** the active run in the team chat with no parent → `queued` (waits for a slot),
  `waiting_approval` / `waiting_question` (an open request of that run), else `running` (detail
  "delegating" while a child runs). No active run → `idle`.
- **Member:** `missing` (id not in the registry); `offline` (not ready, managed by policy, or "Can
  be delegated to" off; `detail` says which); else its active run, found as the run of that agent
  whose chat is the member's chat or whose parent chain ends in the team chat → `queued` /
  `waiting_approval` (an open `permission.requested` with `via.runId` of that run) /
  `waiting_question` / `running`; else `idle`.
- **Team state:** `broken` (team gone, or lead `missing` / `offline`) · `waiting_user` (any open
  approval or question whose event is in the team chat) · `running` (lead run active) · else by the
  lead's last run end: `failed`, `stopped` (`cancelled`), `idle`.

`packages/protocol/src/planner.ts`:

```ts
export const PLANNER_LIMITS = { steps: 20, titleChars: 120, detailChars: 2000, summaryChars: 500,
  proposalsPerRun: 5, listed: 100 } as const;
export type PlannerState = "drafting" | "proposed" | "starting" | "running" | "pausing" | "paused" | "failed" | "done" | "stopped";
export type PlannerReason = "user" | "step_mode" | "stopped_run" | "restart" | "step_failed" | "budget" | "policy" | "team";
export type PlanStepState = "todo" | "running" | "done" | "failed" | "skipped";
export type PlanTeam = { kind: "existing"; teamId: string; teamName: string }
                     | { kind: "new"; team: AgentTeamInput };
export interface PlanStep {
  id: string;                     // "s1" … "s20"
  title: string; detail: string; memberAgentId?: string;
  state: PlanStepState; runId?: string; startedAt?: string; endedAt?: string;
  summary?: string; error?: { code: string; message: string };
}
export interface PlannerSession {
  id: string;                     // pls_<ulid>
  projectId: string | null;
  conversationId: string;         // the planner chat
  state: PlannerState; reason?: PlannerReason;
  title?: string; summary?: string;
  revision: number;               // 0 until the first proposal
  artifactId?: string; artifactVersion?: number;
  team?: PlanTeam;                // the proposal's team; after accept always kind "existing"
  teamConversationId?: string;
  mode: "auto" | "step";
  steps: PlanStep[];
  budgetTokens?: number | null; spentTokens: number;
  createdAt: string; updatedAt: string;
}
export interface InboxPlan {      // inbox.list
  id: string;                     // "<sessionId>:<kind>:<revision>", what inbox.seen marks
  sessionId: string; conversationId: string; title: string;
  kind: "proposed" | "done" | "failed" | "paused";
  done: number; total: number; at: string;
}
```

### NP.3.2 Files, tables, migrations

| What | Where | Notes |
|---|---|---|
| Teams | `agent-teams.json` in the data folder: `{ teams: AgentTeam[] }`. `AgentTeamStore` copies `PipelineStore` (`apps/core/src/hub/store.ts`): parse each entry with the schema, skip broken ones, write through a `.tmp` file and rename; memory only in tests | No migration. `teams.json` stays the Teams-posts file |
| A chat's team | SQLite migration (append to `MIGRATIONS` in `apps/core/src/db/database.ts`, task N02a): `ALTER TABLE conversation ADD COLUMN team_json TEXT;` | `Conversation.team?: ConversationTeam` is read from it in `getConversation` / `listConversations` / `createConversation`. The unused column `orchestration_json` is left alone |
| Planner sessions | SQLite migration (task N03a, after N02a's): `CREATE TABLE planner_session (id TEXT PRIMARY KEY, project_id TEXT REFERENCES project(id) ON DELETE CASCADE, conversation_id TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE, team_conversation_id TEXT REFERENCES conversation(id) ON DELETE SET NULL, state TEXT NOT NULL, body_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL); CREATE INDEX planner_session_conversation ON planner_session(conversation_id, created_at);` | `body_json` is the whole `PlannerSession`; the columns are for queries. Deleting the planner chat deletes its sessions |
| Plan text | An artifact (type `markdown`) in the planner chat, one version per proposal | Existing tables |
| Inbox "seen" | Existing `inbox_seen` table, ids of `InboxPlan` | No migration |
| Member status, last tool | Memory only (`TeamStatusService`); empty after a restart | Derived |
| Grid layout | Browser `localStorage`, key `t3lab.grid.<projectId>`: `{ size: 2 \| 4 \| 6; panes: (string \| null)[]; focus: number }` | Desktop only; the phone keeps its pane choice in component state |
| Policy | Two fields in the IT policy file (NP.4.6) | `ItPolicySchema`, `IT_POLICY_FIELDS`, `LOCKED_POLICY`, and `FIELDS` in `apps/desktop/src-tauri/src/policy.rs` (22 → 24) |

New `Store` methods (`apps/core/src/bus/store.ts`): `setConversationTeam(id, team | null)`,
`teamMemberChat(parentConversationId, agentId): Conversation | undefined` (a `json_extract` query on
`team_json`), `teamChats(projectId?, limit): Conversation[]` (role `lead`, newest first), and
`createConversation(title, projectId, team?)`. A team chat is named by its first message like any
chat; a member chat's title is set when it is made.

`AgentTeamService.save` validation (also used by `plan_propose` and `planner.accept`), in order:
at most 50 teams (new team) · an `id`, when given, names a saved team · every `agentId` is in the
agent registry · none has `googleLogin` · `model` only on a `caps.choosesModel` agent, and its
account exists · unique ids and lead membership (the schema). Agents that are not ready **can** be
saved (a team may be built before an agent is installed); they show as a problem in `AgentTeamInfo`.

### NP.3.3 How a chat records its team and lead, and lead changes

- **Current state:** `conversation.team_json` with `role: "lead"`: `teamId`, `leadAgentId` (this
  chat's lead: it starts as the team's `leadAgentId` and may differ after `teamChat.setLead`), and
  `plannerSessionId` when a plan made the chat.
- **History:** stored events in the chat: `team.attached` (with the member list at that moment),
  `team.lead_changed` (old and new lead, the note, the handoff summary text), `team.detached`. The
  column and the event are written together. The events are the audit trail and what the chat shows
  as notes.
- **Per run:** `run.started.team` records the roster the run really had (team id and name, role,
  lead, the members that could take work, unavailable members with the reason). The audit log and
  the run summary read it; a later edit of the team does not change what a past run shows.
- **Detach:** `team_json` becomes NULL; member chats keep their link and stay readable.

### NP.3.4 How child chats link to members; the run context

- A member's chat has `team_json` `{ role: "member", teamId, parentConversationId, memberAgentId }`.
  `Hub.childChat` makes it the first time the lead gives that member work in that team chat, and
  finds it again with `Store.teamMemberChat(parent, agentId)`, also after a restart. One chat per
  (team chat, member): the member keeps its context across tasks.
- The existing links stay: `agent.delegated` / `subagents.child` events in the team chat carry
  `childConversationId` and `childRunId`; the child's `run.started.parent` names the lead's run.
- A message the **user** types in a member's chat (the grid's composer) is a run of that member in
  that chat with no parent: `team.role` is `member`, so the member's scope and the "no delegation"
  rule apply, and approvals show in that chat. The lead is not told; the composer's hint says so.

`TeamRuns` (`apps/core/src/agentTeams/runs.ts`), given to the Runner as `RunnerOptions.teams`:

```ts
export interface ResolvedMember { agentId: string; name: string; role: string; brief: string;
  model?: ModelChoice; allowsTool?: (t: ToolInfo) => boolean; knowledgeBases?: string[] }
export interface TeamRunContext {
  teamId: string; teamName: string;
  conversationId: string;                 // the team chat
  role: "lead" | "member";
  leadAgentId: string;
  memberIds: string[];                    // members that can take work now (never the lead)
  members: Record<string, ResolvedMember>;// every member, by agent id
  unavailable: { agentId: string; problem: TeamMemberProblem; detail?: string }[];
  maxParallel: number;                    // min(team.maxParallel, policy agentTeamMaxParallel)
}
export interface TeamRuns {
  /** For a run that has no parent. Throws SendError (the NP.1.1 texts). undefined: not a team chat. */
  forChat(conv: Conversation, input: { agentId?: string; memberId?: string; plannerStep?: boolean }):
    { agentId: string; team?: TeamRunContext; planner?: { sessionId: string };
      instructionsExtra?: string; preamble?: string;
      allowTool?: (t: ToolInfo) => boolean; knowledgeBases?: string[] } | undefined;
}
```

Runner changes (`apps/core/src/orchestrator/runner.ts`, task N02a):

1. `Runner.send`, when `input.parentRunId` is unset: call `teams.forChat`. Its `agentId` replaces
   `input.agentId`; `team` and `planner` go on `RunInfo`; `instructionsExtra` goes to the session's
   prompt input (a new field; `agents/native.ts` appends it to the harness instructions in
   `instructionsFor`); for an external agent the same text is joined in front of `input.preamble`.
   A scheduled run in a team, member or planner chat is refused ("A scheduled run cannot use a team
   chat").
2. A child run (`parentRunId` set) of a parent with `team`: `info.team = { ...parent.team, role:
   "member" }`, and the member's limits are applied.
3. Scope: `info.allowTool` is the AND of the agent's own scope (`runScope`), the member's `tools`
   (`presetAllowsTool`), and for a planner run the planner scope. `info.knowledgeBases` is the
   intersection of the agent's and the member's (a member's `mode: "all"` changes nothing). For an
   external agent this limits the Harness tools it reaches through the Hub, not its own tools; the
   member form says "Applies to Harness tools".
4. `run.started` gets `team` / `planner` from `RunInfo`.
5. `Runner.coordinate` (a pipeline, parallel run or group chat the user starts) in a team chat:
   `info.team` with role `lead`, so its children are members and the membership check applies.
6. `RunEndInfo` gains `spentTokens: number` (the run guard's `spent`, children included) for the
   plan's budget.

The lead's roster brief (`apps/core/src/agentTeams/brief.ts`, one function, plain English text):

```text
You lead the team "<team name>" in T3Lab Harness. The user talks to you. You give work to your
members and you answer the user.
Members (agent id — name — role: brief):
- <agentId> — <name> — <role>: <first 200 characters of brief>
- <agentId> — <name> — <role>: not available now (<reason>)
Give one task with agent_delegate, or several at once with subagents_run (at most <n> at once).
Only these members can take work. Members cannot give work to others; they answer you.
Every change is staged for the user's review. Never say a change was applied.
Before you call a tool, say in one sentence whom you give work to.
[The user addressed this message to <name> (<role>). Give it to them.]   ← only with chat.send memberId
```

The member prompt is the existing delegate or subagent prompt with two lines in front:
`You are "<role>" in the team "<team name>", led by <lead name>.` and the member's `brief` (when not
empty).

### NP.3.5 Planner prompts and the driver

Planner instructions (`apps/core/src/planner/prompt.ts`, added as `instructionsExtra` to every run in
a planner chat while the session is `drafting` or `proposed`):

```text
This is a "Plan with a team" chat. Your job: understand what the user wants, then propose a plan
and a team with the plan_propose tool. You do not do the work and you cannot give work to agents.
1. Ask what you need to know. Read the project with the read tools when it helps.
2. Call agents_list to see the agents and the saved teams. Prefer a saved team that fits.
3. Call plan_propose with 1–20 steps. A step is one piece of work the team's lead can finish and
   report on. Say in each step what "done" means.
4. After plan_propose, end your turn. The user accepts, edits or asks for changes.
[The user suggests the team "<name>" (<teamId>).]   ← planner.start teamId
```

In any other session state the extra text is one line with the plan's title, state and step counts,
so the agent can answer questions about progress; `plan_propose` is then refused.

The step prompt the driver sends to the lead:

```text
Plan "<title>", step <i> of <n>: <step title>
<step detail>
[Suggested member: <name> (<role>).]
Steps of the plan: 1. <title> — done · 2. <title> — now · 3. <title> — to do …
Results so far: <step 1 summary, at most 200 characters> …
Do this step with your team. Then answer with: what was done, what is staged for the user's
review, and what is still open.
```

The driver (`PlannerService`, `apps/core/src/planner/service.ts`) is a state machine over the stored
session: every transition saves the session, then publishes its event. It holds no timers. It reacts
to `plan_propose`, `planner.accept`, `planner.control`, `Runner.onRunEnded` (for the run id of the
step that is `running`), the Core's start (the restart rule) and a policy reload. A step run is
`Runner.send({ conversationId: teamChat, text: stepPrompt, startedExtra: { planner } })` with the
internal `plannerStep` marker that lets `TeamRuns.forChat` accept a send into a team chat whose plan
is running. The marker is never set from `chat.send`.

## NP.4 Safety rules in this design

### NP.4.1 Review before apply

- No new write path. Leads, members and planners write only through the Runner's one tool path;
  staging (`changeset.settings().stageWrites`, always on for isolated runs) and the Permission Engine
  decide as today.
- A team or a plan never calls `changeset.apply`, `batch.apply` or a host's apply. Those stay the
  user's actions (the UI token, or a device with `approve`).
- The planner run has a read-only tool scope plus `plan_propose` and the artifact tools: it cannot
  write project files or host models at all.
- "Done" in a plan means "the lead reported". The progress card lists what is **staged for review**
  and never says "applied".
- Auto-approve stays what the chat's permission mode says, capped by the policy (`maxMode`,
  `autoApprove`). A team chat made by a plan starts in the project's default mode; a plan never
  raises a mode.

### NP.4.2 The lead may delegate only to members

- Enforced in the Core (`Hub.targets` filtered by `RunInfo.team`), not by the prompt. It covers every
  Hub tool that starts an agent, because all of them check their targets through `Hub.target`.
- Members cannot delegate (D4), so the depth limit (2) is never reached in a team and no cycle is
  possible; the existing depth and cycle checks stay as a second line.
- The user's own pipeline, parallel and group runs in a team chat are held to the same membership.
- The lead of a chat changes only by the user's `teamChat.setLead`; the `handoff` tool is refused.
- The tests must prove: a non-member is refused by each of the five tools; a member is refused each
  of them; a team edit between two runs changes the next run's targets and not the running one's.

### NP.4.3 No public link

- Nothing here opens a listener, a tunnel or a URL. Phones reach the new screens over the existing
  routes only (the Wi-Fi listener or Tailscale, 9.7); pairing is unchanged.
- The grid and the Team view are pages of the same web app, behind the device token.
- The only link is the `team=` hint of prompt links, which never acts by itself (NP.1.5).

### NP.4.4 Vendor rules (4.3) for external agents

| Rule | In this design |
|---|---|
| 1–3: no sign-in relay, no token reading, only the vendor's own program | A lead or member that is an external agent is started only by `Runner.send` through its existing agent connection (ACP, process, A2A). There is no new way to start an agent |
| 4: kill switch | A switched-off path makes the agent unavailable; the team shows it Offline (NP.2.5) |
| 5: notice before first use | An agent whose notice is not accepted is `unavailable`, so `Runner.send` refuses it; a team cannot go around that |
| 6: no unattended bulk automation on subscription paths | A scheduled run can never be a team run or a plan step. A plan is started by a person (Accept) and is bounded (at most 20 steps). **When the team's lead is an external agent, `planner.accept` forces `mode: "step"`:** a person presses Next for every step (NP.6 Q4) |
| 7: no paying or reselling | Unchanged: every member runs on the user's own key or plan |
| 8: no vendor names in product names | The template and its presets use role names only ("Coordinator", "Clash" …). The user's own team names are theirs |
| 9: Google sign-in agents | Never in a team: refused by `agentTeams.save`, `plan_propose` and `planner.accept`, disabled in the Add member list, left out of the planner's `agents_list` |

Remote (A2A) agents keep "Can be delegated to" off by default (their work leaves this PC); such a
member is Offline with reason `not_delegatable` until the user turns the switch on in Connections.

### NP.4.5 Guards inherited

- The lead's run has the user's run guards; each member gets what is left (time, tokens, cost,
  turns); parallel members split it. Stop cancels the tree. Waiting for the user pauses the clocks of
  the whole chain. All of this is the existing `RunGuard` code: **no guard is relaxed or added.**
- The run limits (`ops.json`: 6 runs, 2 per external agent, 4 per cloud account) hold for teams; a
  member that waits for a slot is `queued`.
- A plan adds only upper bounds: 20 steps, an optional session token budget, and the rule that a
  failed step stops the plan.
- `ask_user` keeps its 10-minute timeout; `memory_save` (3) and `skill_propose` (1) keep their caps
  per chat run, members included.

### NP.4.6 The IT policy caps

Existing fields that already bind teams: `externalAgents` (a managed agent cannot run: Offline,
reason `policy`), `cloudProviders` and `cloudFallback`, `maxMode` / `autoApprove`, `remoteClients` /
`lanListener` (the phone screens), `schedules`, `cliAccess`.

Two new optional fields (`ItPolicySchema` is strict, so both must be added to it):

| Field | Values | Effect |
|---|---|---|
| `agentTeams` | `"on"` (default) / `"off"` | Off: the methods marked ⛔ in NP.1.1 answer `forbidden`; a send into a team chat is refused with the policy message until the chat is taken out of the team; running plans fail with reason `policy`; the Team tab, the team entries and "Plan with a team" show the managed note. Reading (`agentTeams.list`, `teamChat.status`, `planner.get`, `planner.list`) and `teamChat.detach` still work. `LOCKED_POLICY` sets it `"off"` |
| `agentTeamMaxParallel` | integer 1–6 | Caps `maxParallel` of every team at run time (`TeamRunContext.maxParallel`). 1: members work one at a time |

Token scopes: team definitions, templates and `teamChat.detach` are for the UI token only; the CLI
token gets no team or planner method; `plan_propose` cannot be called through `tools.call` (Hub
tools are refused there already); a Hub token still opens only the Hub.

## NP.5 Build breakdown

Rules for every task: B.7.1; UI follows `DESIGN.md` (tokens only, status colours from the status
tokens, never red for an avatar, the view shell of `ViewShell.tsx`); every UI string in `en.ts`
**and** `vi.ts`; build the protocol first (`pnpm --filter @t3lab/protocol build`), then
`pnpm typecheck` and `pnpm test`; `cargo test` when `policy.rs` changes. Never a model id in the
code. Tiers: **opus** = orchestration, Runner, Hub, state machines; **sonnet** = well-specified UI
and CRUD; **haiku** = docs.

| Id | Task | Files to touch | Tests to write | Needs | Tier |
|---|---|---|---|---|---|
| **N01a** | **Contract for all of N** (types, schemas, lists, stubs; no behaviour). Protocol: `agentTeams.ts`, `planner.ts` (NP.3.1) with their request and result maps spread into `api.ts`; `ServerMessage` `team`; `Conversation.team`; `chat.send.memberId`, `conversation.create.teamId`, `composer.suggest.kinds` and the two suggestion kinds; the new result fields of `approvals.subscribe` and `inbox.list`; `IDEMPOTENT_METHODS`; `EVENT_TYPES` and payload types; the `run.started` fields; `plan_propose` in `HUB_TOOLS`; `DEVICE_SCOPE_METHODS` / `DEVICE_NEVER_METHODS`; the two policy fields; the template data. Core: `USER_ONLY_METHODS`, `APPROVAL_EVENTS`, one dispatch line in `server.ts` to `agentTeamsRpc.ts` and `plannerRpc.ts` (which answer `internal` "Not built yet"), `HUB_TOOL_IDS`. Desktop: empty marked sections in `en.ts`, `vi.ts` and `app.css`, one per task that adds strings or styles | `packages/protocol/src/{agentTeams,planner,api,devices,events,hub,hub2,inbox,composer,itPolicy,index}.ts`, `apps/core/src/api/{server,agentTeamsRpc,plannerRpc}.ts`, `apps/core/src/hub/hub.ts`, `apps/desktop/src-tauri/src/policy.rs`, `apps/desktop/src/i18n/{en,vi}.ts`, `apps/desktop/src/app.css` | `agentTeams.test.ts`, `planner.test.ts` (limits, unique agents, lead in members, id pattern, union of `ConversationTeam`); the device list tests (every new method is in a scope or in the never list, as NP.1.1 says); `itPolicy.test.ts`; `cargo test` (field count) | — | opus |
| **N01b** | **Team store, service, template, RPC.** `AgentTeamStore`; `AgentTeamService` (the validation of NP.3.2, `AgentTeamInfo` with live member info, `usable`); `fromTemplate` (presets through the existing `savePreset(…, { create: true })`); the five `agentTeams.*` methods; the trimmed list for a device; the policy check; wiring in `app.ts` | `apps/core/src/agentTeams/{store,service,template}.ts`, `apps/core/src/api/agentTeamsRpc.ts`, `apps/core/src/app.ts`, `apps/core/src/api/server.ts` (deps only) | `apps/core/test/agentTeams.test.ts`: round trip, broken file, each validation error, a Google sign-in agent refused, a missing agent tolerated, the template makes five presets and a team and can be run twice. `agentTeamsRpc.test.ts`: UI ok; CLI and device refused for save, remove, templates; the device's list is trimmed; policy off | N01a | sonnet |
| **N01c** | **Builder → Team tab.** Team list (`ListDetail`); the map (lead card on top, member cards below, connector lines, `role="list"`); drag and keyboard moves (Alt + ← / →, L = make lead) on a pure reducer in `core/agentTeamMap.ts`; member form (reuses the wizard's tools and knowledge steps: export them from `AgentPresetsPanel.tsx` without changing them); Add member picker; "New agent…" through the wizard; template dialog; Remove; managed note. "Start chat" calls `conversation.create { teamId }` and opens the chat | `apps/desktop/src/views/{AgentTeamsPanel,AgentTeamMap,AgentTeamMemberForm,BuilderView,AgentPresetsPanel}.tsx`, `apps/desktop/src/core/agentTeamMap.ts`, i18n `ateam.*`, `app.css` section N01c | `AgentTeamsPanel.test.tsx` (list, add, the save payload, errors shown, a Google agent disabled, template dialog), `agentTeamMap.test.ts` (reorder, make lead, removing the lead makes the next member lead), a keyboard test; `vi-render.test.tsx` passes | N01a (mock client); N01b for a real run | sonnet |
| **N01d** | **Docs for N01.** `docs/user/agent-teams.md` (new: teams, the template), a row in `docs/user/README.md`, `i18n/GLOSSARY.md` terms, `docs/it-deployment.md` (the two policy fields), `docs/architecture.md` 11 (Builder tabs) | those files | — | N01b, N01c | haiku |
| **N02a** | **Chat binding and the Runner.** The `team_json` migration; `Store` methods; `Conversation.team`; `TeamRuns.forChat` and `brief.ts`; Runner changes 1–6 of NP.3.4; `instructionsExtra` in `agents/runtime.ts` and `agents/native.ts`; `RunEndInfo.spentTokens` | `apps/core/src/db/database.ts`, `apps/core/src/bus/store.ts`, `apps/core/src/agentTeams/{runs,brief}.ts`, `apps/core/src/orchestrator/runner.ts`, `apps/core/src/agents/{runtime,native}.ts`, `apps/core/src/app.ts` | `apps/core/test/teamRuns.test.ts`: the lead is forced; another `agentId` is refused; a missing lead is refused; an unavailable member is left out and listed in `run.started.team`; a removed team; the member scope is the AND of both scopes; the knowledge intersection; a child inherits role member; a scheduled run is refused; a snapshot of the brief. A migration test (an old database opens) | N01a, N01b | opus |
| **N02b** | **Hub limits for teams.** `targets`, `canStartChildren`, `agentsList`, the `target` texts, `childChat` (the durable member chat), `runChild` (member prompt, member model), the `subagents` rules, the `handoffTool` and `handoffByUser` refusals, membership in `startPipeline` / `startParallel` / `startGroup` | `apps/core/src/hub/hub.ts`, `apps/core/src/hub/tools.ts` (descriptions only) | `apps/core/test/hubTeam.test.ts` with the offline mock: each of the five tools refuses a non-member; a member is refused each of them; `subagents_run` duplicates and `maxParallel`; the member chat is reused across runs and by a new `Hub` instance; approvals land in the team chat with `via`; a delegate's writes are in the team chat's change set and a parallel member's in its own; Stop cancels all; handoff refused. `hub.test.ts` and `hub2.test.ts` stay green unchanged | N02a | opus |
| **N02c** | **`teamChat.*`, status, suggestions.** `teamChat.attach` / `detach` / `setLead` / `status`; `TeamStatusService` (the pure `teamChatStatus` and a bus subscription with the 250 ms push); `conversation.create.teamId`; `chat.send.memberId` passed to the Runner; `composer.suggest` for agents and teams; idempotency; device checks | `apps/core/src/api/agentTeamsRpc.ts`, `apps/core/src/agentTeams/status.ts`, `apps/core/src/api/server.ts` (the three changed cases and the push hook), `apps/core/src/composer/attachments.ts` | `teamChat.test.ts`: the attach, detach and setLead rules and events; a lead change writes the summary and closes the old session. `teamStatus.test.ts`: the states of NP.2.2 and NP.2.3 from fake runs and approvals, table-driven; the push is held to one per 250 ms. Additions to `deviceRun.test.ts` (scopes) | N01b, N02a | sonnet |
| **N02d** | **Team chat on the desktop.** `core/teamStatus.ts` (`useTeamStatus`, one subscription for the whole app); the team bar with member chips; the change-lead dialog with "Stop and change lead"; notes for the `team.*` events (`core/thread.ts`); "New chat ▾ → Team chat"; `/team`; the `@` groups Agents and Teams in `ComposerParts.tsx`; the member chat's header; the broken-team banner; the `team=` hint of prompt links. `ChatView.tsx` gets mount points only; the parts live in `TeamChatParts.tsx` | `apps/desktop/src/views/{TeamChatParts,ChatView,ComposerParts,ChatHistory,PromptLinkBanner}.tsx`, `apps/desktop/src/core/{teamStatus,thread,composer,promptLink,client}.ts`, i18n `tchat.*`, `app.css` section N02d | `TeamChatParts.test.tsx` (bar, a chip per state, lead menu, banner), additions to `thread.test.ts`, `composer.test.ts` (`/team`, the `@` groups) and `promptLink.test.ts` (`team` notes), `teamStatus.test.ts` (a push is applied) | N01a (mock); N02c for a real run | sonnet |
| **N02e** | **Live status on the map.** The member cards in Builder → Team show the state and last tool from the team's newest team chat (a small chat picker when there are several); a click opens the member's chat | `apps/desktop/src/views/{AgentTeamMap,AgentTeamsPanel}.tsx`, i18n `ateam.*` | additions to `AgentTeamsPanel.test.tsx` | N01c, N02d | sonnet |
| **N02f** | **Docs for N02.** `docs/architecture.md` 5.4 ("Built: teams"), 5.6 (a pattern row "Team"), 9.7 (device methods); `docs/user/agent-teams.md` (team chat, change lead, status); `docs/user/phone-pairing.md` | those files | — | N02b, N02c, N02d | haiku |
| **N03a** | **Planner core.** The `planner_session` migration; `PlannerStore`; `PlannerService` (the state machine of NP.2.8, the driver, the restart rule, budget, policy, the send lock on a team chat whose plan runs); the `planner.*` RPC; events; `approvals.subscribe.plans`; `inbox.list.plans` and the inbox pushes | `apps/core/src/planner/{store,service,prompt}.ts`, `apps/core/src/api/{plannerRpc,inboxRpc,server}.ts`, `apps/core/src/db/database.ts`, `apps/core/src/agentTeams/runs.ts` (the lock and the planner context), `apps/core/src/app.ts` | `apps/core/test/planner.test.ts`: every row of the transition table and every refused action; steps follow `onRunEnded`; step mode; the user stops the run → paused; a restart → paused and the running step → todo; budget; policy; accept with an old revision; a new team is saved with origin `planner`; an external lead forces step mode; a device may accept only an unchanged existing team. Additions to `inbox.test.ts` | N02a, N02c | opus |
| **N03b** | **`plan_propose` and the planner run.** The tool definition (native tool host and the MCP list); the `Hub.call` case; the session checks; artifact create and update through the artifact service; the planner scope and `agents_list` in a planner run; the planner instructions | `apps/core/src/hub/{hub,tools}.ts`, `apps/core/src/planner/{service,prompt}.ts`, `apps/core/src/agentTeams/runs.ts` | `apps/core/test/plannerTool.test.ts` with the offline mock: a proposal makes artifact version 1 and the event; a second one makes version 2 and revision 2; a bad team is refused with the save texts; refused outside a planner chat and after accept; a planner run cannot call a write tool or `agent_delegate`; 5 per run | N03a, N02b | opus |
| **N03c** | **Planner on the desktop.** The "Plan with a team" entry and `/plan`; the mode banner; the proposal card (artifact card, steps, the team as a compact `AgentTeamMap`, Accept with mode and budget, "Edit team" on a copy); the progress card with the controls of the transition table; the `planner.*` cases in `core/thread.ts`; the Inbox kind Plans (`core/inbox.ts`, `InboxView.tsx`); the composer's lock text in a team chat whose plan runs | `apps/desktop/src/views/{PlannerParts,ChatView,InboxView,ChatHistory}.tsx`, `apps/desktop/src/core/{thread,inbox,inboxState,composer}.ts`, i18n `planner.*`, `app.css` section N03c | `PlannerParts.test.tsx` (the cards per state, the buttons per state, the accept payload, the old-revision error), additions to `thread.test.ts` and `InboxView.test.tsx` | N01c, N02d, N03a (mock until merged) | sonnet |
| **N03d** | **Scenario test and demo data.** One end-to-end scenario with the offline mock: template → team chat → the lead gives work to two members → an approval → change lead → a plan of two steps → done. Record the demo fixture again (`scripts/record-demo.mjs`) with one team, one team chat and one finished plan | `apps/core/test/scenarioTeams.test.ts`, `apps/desktop/src/demo/fixture.json`, `scripts/record-demo.mjs` (the methods to record) | the scenario; `demo/socket.test.ts` stays green | N02b, N02c, N03b | opus |
| **N03e** | **Docs for N03.** `docs/user/agent-teams.md` (the planner), `docs/architecture.md` 5.6 and 11, `CHANGELOG.md` | those files | — | N03c | haiku |
| **N04a** | **Shared chat subscription.** `CoreClient.watchChat(conversationId, cb): Promise<() => void>`, counted per chat. A watcher gets the full replay and then live events, each event once (a last seq per watcher; events without a seq always pass). When the server subscription already exists (the Chat view's `subscribe`, or another watcher), the replay for the new watcher comes from `conversation.events { afterSeq: 0 }` and goes to that watcher only. `subscribe` while watchers exist calls `events.subscribe { afterSeq: 0 }` again (watchers drop what they have seen); `unsubscribe` keeps the server subscription while watchers remain. `RemoteChat` uses `watchChat`; `ChatView` is not changed | `apps/desktop/src/core/client.ts`, `apps/desktop/src/remote/RemoteChat.tsx` | `client.test.ts`: two watchers on one chat; a watcher and `subscribe` in both orders; the unsubscribe orders; a reconnect resumes from the last seq; streaming deltas reach both | — | sonnet |
| **N04b** | **Grid view on the desktop.** The `View` id `grid` (rail, icon, `VIEWS`, kept mounted); `core/gridState.ts` (a pure reducer: set size, put, replace, close, focus, open a list; `localStorage` per project); `GridView.tsx` (`ViewShell` with `fill`, header controls, chat picker, breakpoints); `GridPane.tsx` (header, its own `OpenChatContext`, `RemoteChat` with all scopes, the approvals strip from `InboxContext` by `via.conversationId`, focus outline, keys); `AppState.openGrid(ids)` | `apps/desktop/src/views/{GridView,GridPane,RailIcons}.tsx`, `apps/desktop/src/core/{gridState,appState}.ts`, `apps/desktop/src/App.tsx`, i18n `grid.*`, `app.css` section N04b | `gridState.test.ts` (every action; a chat is in one pane only; sizes), `GridView.test.tsx` (2 / 4 / 6; focus keys; typing goes to the focused pane only; a deleted chat; the approval strip answers with `permission.respond`); `appCss.test.ts` passes | N04a | sonnet |
| **N04c** | **Phone and tablet.** The Chats tab's `Segmented` Chats · Teams; `RemoteTeams.tsx` (the list from `teamChat.status` and the `team` push); `RemoteTeamView.tsx` (header, Stop, lead sheet, pane switcher, one pane; two panes at ≥ 900 px in landscape); approval cards inside a pane by `via.conversationId`; the plan proposal card and plan controls; New → Team chat / Plan with a team | `apps/desktop/src/remote/{RemoteApp,RemoteChats,RemoteTeams,RemoteTeamView,RemoteApprovals,RemoteParts}.tsx`, `apps/desktop/src/core/client.ts` (the `team` message, if N02d has not added it), i18n `tchat.*` / `phone.*`, `app.css` section N04c | additions to `RemoteParts.test.tsx`: the list rows per state; the switcher; two panes under the media query (a `matchMedia` mock); no composer without `send`; Accept hidden for a new team | N04a, N02c; N03a for the plan cards; **U08 merged first** | sonnet |
| **N04d** | **"Open in grid" buttons.** Team bar, team map, plan progress card, the chat list's row menu → `openGrid`; the grid header's "Team ▾" | `apps/desktop/src/views/{TeamChatParts,AgentTeamsPanel,PlannerParts,ChatHistory,GridView}.tsx` | additions to those components' tests | N04b, N02d (N03c for the progress card) | sonnet |
| **N04e** | **Docs for N04.** `docs/user/grid.md` (new), `docs/user/phone-pairing.md` (Teams, two panes), `docs/architecture.md` 11 | those files | — | N04b, N04c | haiku |

### NP.5.1 Order, and what can run in parallel

```text
Wave 0   N01a                          ‖  N04a
Wave 1   N01b  ‖  N01c                 ‖  N04b
Wave 2   N02a                          ‖  N01d
Wave 3   N02b  ‖  N02c  ‖  N02d
Wave 4   N03a  ‖  N02e  ‖  N04c  ‖  N04d (team bar and map)
Wave 5   N03b  ‖  N03c  ‖  N02f
Wave 6   N03d  ‖  N04d (progress card)  ‖  N03e  ‖  N04e
```

`‖` = no common file, given the wave before is merged. N04a and N04b need nothing from N01–N03 and
can be built at any time; only N04c and N04d wait for N02.

### NP.5.2 Merge hotspots

| File | Who touches it | Rule |
|---|---|---|
| `packages/protocol/src/api.ts`, `devices.ts`, `events.ts`, `itPolicy.ts` | **N01a only** | Every later task imports and none edits. A missing type is a fix to N01a's files, merged before the task goes on |
| `apps/core/src/api/server.ts` | N01a (lists, dispatch), N01b (deps), N02c (three cases, the push hook), N03a (`approvals.subscribe`, `inbox.list`) | New methods live in `agentTeamsRpc.ts` and `plannerRpc.ts`. Each task's `server.ts` diff stays under about 30 lines; N02c before N03a |
| `apps/core/src/db/database.ts` | N02a, then N03a | Append only, one array entry each, in this order. Rebase on the working branch before merge: another branch may have appended too |
| `apps/core/src/orchestrator/runner.ts` | N02a only | N03a uses `onRunEnded` and `send` as they are |
| `apps/core/src/hub/hub.ts` | N01a (one id), N02b, then N03b | Serial. N03b adds one `case` and one private method |
| `apps/core/src/agentTeams/runs.ts` | N02a, then N03a, then N03b | Serial (the plan lock, then the planner scope) |
| `apps/core/src/api/agentTeamsRpc.ts` | N01a (stub), N01b, then N02c | Serial |
| `apps/core/src/app.ts` | N01b, N02a, N03a | One wiring block each; rebase |
| `apps/desktop/src/views/ChatView.tsx` (1,800 lines) | N02d, then N03c | Mount points only (a few lines each); the logic is in `TeamChatParts.tsx` and `PlannerParts.tsx`. Serial |
| `apps/desktop/src/core/thread.ts` | N02d, then N03c | One block of reducer cases each |
| `apps/desktop/src/app.css` | N01c, N02d, N03c, N04b, N04c | N01a adds one marked section per task at the end of the file; a task writes only in its section. Tokens only (`design/t3lab-designsystem/tokens.css`); `appCss.test.ts` must pass |
| `apps/desktop/src/i18n/en.ts`, `vi.ts` | every UI task | N01a adds the marked sections (`ateam`, `tchat`, `planner`, `grid`); a task adds keys only in its section, the same keys in both files (`i18n.test.ts` checks) |
| `apps/desktop/src/demo/fixture.json` | **N03d only** | One line of recorded JSON: never merge it by hand; record it again |
| `apps/desktop/src/App.tsx`, `core/appState.ts`, `views/RailIcons.tsx` | N04b only | — |
| `apps/desktop/src/remote/*` | N04a (`RemoteChat.tsx`), N04c | U08 (`claude/responsive-remote`) is being built in the same files. N04c starts after U08 is in the working branch; N04a's change to `RemoteChat.tsx` is about 10 lines and rebases easily |
| `apps/desktop/src/core/client.ts` | N04a, then N02d or N04c (the `team` message) | N04a first; the `team` handler is added by whichever of N02d / N04c merges first and reused by the other |
| `apps/desktop/src-tauri/src/policy.rs` | N01a only | `cargo test` in `apps/desktop/src-tauri` |

## NP.6 Open questions for the owner

Each has a default. Builders use the default unless the owner answers otherwise (then the row moves
to [decisions.md](decisions.md)).

| # | Question | Recommended default (used in this plan) |
|---|---|---|
| Q1 | Appendix N says `teams.json` and `teams.*`. But `teams.json` is already the Teams-posts file and `team.*` is Team sync. Other names? | **Yes: `agent-teams.json`, `agentTeams.*`, `teamChat.*`.** The UI still says "Team" |
| Q2 | Team size. The post that started this talks about 20 agents | **12 members at most; 4 at once by default, 6 at most** (the `subagents_run` limit and the run limits of `ops.json`). Raise it after real use |
| Q3 | May a member give work to another member (a sub-lead)? | **No.** Members answer the lead: simpler to review, no depth or cycle questions |
| Q4 | A plan sends steps one after another without a person typing. For a lead that is an external agent on a subscription (4.3 rule 6), is that allowed? | **Step mode is forced for an external lead** (a person presses Next for each step); automatic steps only for a native lead. External members are fine: the lead gives them work as `agent_delegate` does today |
| Q5 | Who may be the planner? | **Native agents only** (the Assistant or a preset): the Core can then hold it to read tools and `plan_propose`. An external agent's own tools cannot be limited this way |
| Q6 | A.6 P5 also had "Auto inside a team" (routing table, then a fast decision model, then the lead). Appendix N does not list it | **Not in N.** In a team chat the lead always answers, and the `auto` agent id is ignored there. A later card if wanted |
| Q7 | The phone: may it make or edit teams, or accept a plan with a new team? | **No.** As with pipelines: a phone runs, the PC edits. A phone may start a team chat, change the lead, accept a plan that uses an existing team, pause and stop |
| Q8 | Changing the lead while the lead is working | **Refused until the run ends; the dialog offers "Stop and change lead".** The other way (apply it after the run) hides when it takes effect |
| Q9 | When a plan is done, should the planner agent write a closing summary (one more model run)? | **No.** The progress card shows each step's summary from the lead, at no extra cost. A "Summarise" button can come later |
| Q10 | The user writes in a member's chat (the grid's composer). Tell the lead? | **No.** It is a direct message to that member, and the composer hint says so |
| Q11 | New IT policy fields `agentTeams` (on / off) and `agentTeamMaxParallel` (1–6) | **Add both**; default on and no cap. A broken machine policy turns teams off |
| Q12 | The grid as its own rail view, or a layout switch inside the Chat view? | **Its own rail view "Grid".** The Chat view is one 1,800-line component with its own side panels, so a grid inside it would be a rewrite. The grid reuses the phone's chat pane, so a pane can do less than the Chat view (no inspector, no file upload from disk); "Open in Chat" is one click |
| Q13 | The template: five agent presets on the model the user picks once, or five roles on the Assistant? | **Five presets** (as "Make agents" does for disciplines): each role has its own instructions and can be used outside the team |
| Q14 | Does removing a team also remove the presets the template made? | **No.** They stay in Builder → Agents; the dialog says so |
