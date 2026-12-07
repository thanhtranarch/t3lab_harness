# Review: OpenMausBot — what T3Lab Harness should take

Date: 2026-12-02. Source: one social post with five screenshots of OpenMausBot, a multi-agent
desktop app presented as a replacement for "GrokBot". We only saw three of the screenshots
(settings, chat with onboarding, team map) and did not run the app. Nothing here was measured by
us. We take ideas for functions and layout only; we do not copy its look, names or texts. Our UI
follows DESIGN.md (T3 Lattice).

## 1. What the screenshots show

| Screen | What it does |
|---|---|
| **Team map** | Bots grouped by department (General, Technical, Marketing). Each card: name, role, model. A "Chief of Staff" bot leads, with an arrow to the bots it manages. Drag to arrange (with a keyboard shortcut), "Show screens" toggle, "+ Add" |
| **Chat and inbox** | An Inbox in the side bar; the lead bot introduces itself as the one who manages the other bots and routes tasks. A first-run dialog "Move from Grok Bot: bring your bots here, with their skills, routines and memories". "Connect apps" and "Connect your phone" shortcuts |
| **Settings** | Left list in groups (You / AI / Devices / Account) with a search box. "Decision and extraction": a cheap, fast model (a free tier) decides who answers in rooms: "In rooms set to Auto, picks the bot that fits each message nobody @mentioned. When unsure or unreachable, the room's lead answers." Key fields with Save / Test and a "Get a key" link; "Coming soon" badges |

## 2. Where we already are

| Idea | Our status |
|---|---|
| Named agents with their own model, instructions and tools | Agent wizard: presets in `agent-presets.json` (`packages/protocol/src/agentPresets.ts`, Builder → Agents) |
| A lead that hands work to others | Hub `agent_delegate`, `handoff`, pipelines, parallel runs (`apps/core/src/hub/hub.ts`) |
| Several agents in one conversation, someone picks the speaker | Group chat: 2–5 agents, moderator round-robin or a moderator agent (`group.run`, `/group`, `group_chat`) |
| Auto picks the agent per message | Agent router: `chat.send` with the Auto agent picks a target from the routing table per task tag (`apps/core/src/routing/service.ts`, `api/server.ts`) |
| Bring things over from another tool | Claude Code skills and commands are read as they are (`apps/core/src/skills/skills.ts`) |
| Connect apps, connect a phone | Connections → "Use T3Lab in other apps" (14 apps), Settings → Devices |
| Approvals that do not get lost | `ApprovalsDock` (approvals from chats not on screen and from CLI agents) |
| What runs now | `runs.active` (`runId`, `conversationId`, `agentId`, `startedAt`), live graph per run |

## 3. Gaps worth closing (ranked by value for BIM users)

### P1 — Import Claude Code subagents as agent presets (small)

We read Claude Code's skills and commands, but not its subagents (`.claude/agents/*.md` in the
project and in the home folder; none of our code reads them today). A BIM team that already wrote
subagents in Claude Code should get them as presets in one step.

- Core: `apps/core/src/agents/claudeAgents.ts` reads both folders, reusing the frontmatter reader
  of `skills.ts`. Fields: `name`, `description`, body → `instructions`; `tools` → read only when
  every listed tool only reads, otherwise all tools (writes still wait for approval); `model` is
  never mapped to a model id in code: the wizard's model step picks from the live list (Auto by
  default). Frontmatter fields and tool names [VERIFY against Claude Code's docs before coding].
- API: `agentPresets.importScan` (candidates, mapping, warnings) and `agentPresets.import`. An
  import is a copy that remembers its source path; it does not follow later edits.
- UI: Builder → Agents → "Import from Claude Code": pick, preview, save.

### P2 — Team map: agents in teams with a lead (medium)

Presets have no team or lead today, and external (Codex, Claude Code) and A2A agents cannot be
grouped at all.

- Data: `teams.json` in the data folder: `{ id, name, leadId, memberIds, order }`. Members are any
  `agents.list` ids (presets, external, remote), so teams are not a preset field.
- API: `teams.list`, `teams.save`, `teams.remove`.
- UI: Builder tab "Team" (`type Tab` in `BuilderView.tsx`). One tile per team, one card per
  agent: name, role (description), model mode and model, tool scope (read only or with writes),
  knowledge bases, kind (native, external, remote). The lead first, with a badge. Drag between
  teams, with keyboard moves (Alt + ↑ / ↓, "Move to team…"). "+ Add" opens the wizard with the
  team set.
- Template "BIM coordination": a Coordinator (lead), Clash checker, Naming and standards checker,
  Schedule QA and Spec reader, read only, built on tools we have (clashes, project checks,
  knowledge search), Auto models from the live lists.

### P3 — Live status on the team map ("show screens") (medium, after P2)

- From `runs.active`, plus: waiting for an approval, and the last tool or Revit document of the run.
  A `runs.changed` event, or a refresh every few seconds while the map is open.
- Each card: Idle / Running · chat · document / Waiting for approval. A click opens the chat.

### P4 — Inbox: what needs you (medium)

- Core: `inbox.list` over pending approvals, `ask_user` questions, proposed memories, finished
  batch runs and requests from other apps (`agents.ask`), with an `inbox.changed` event.
- UI: an "Inbox (n)" row at the top of the chat list (`ChatHistory.tsx`); approve or deny in place
  with `PermissionCard`, open the chat. `ApprovalsDock` stays for what is urgent.

### P5 — @agent, Auto inside a team, the lead as fallback (large, after P2)

- Composer: the `@` menu also lists agents and teams (today: files, knowledge documents, skills);
  picking an agent sets the message's `agentId`.
- A chat can belong to a team (`conversation.teamId`). On Auto: the routing table when its target
  is a member; else a fast decision model picks from the members' descriptions; else the lead
  answers. The chat shows "Answered by X (Auto: why)".
- Fast decision model: a model slot of its own, off by default (the lead answers); a cloud model
  asks first, as the page reader does. Model ids come from the live lists only.
- The lead's `agent_delegate` is limited to the team's members; delegate guards stay as they are.
  A team's lead is the default moderator of a group chat with that team.

### P6 — Settings in groups, with search (small, last)

- `group` on `Section` (`Sections.tsx`) and a search box over section names and keywords.
  Settings has six sections today, so this waits until it grows.

## 4. What not to copy

- Their look, names, texts and icons: we build our own in T3 Lattice.
- A cloud account for the app ("MausBot Cloud", organization, backups in their cloud): we stay
  local-first; team sharing is the shared-folder team sync (12.3).
- A free cloud tier as the default decision model: nothing leaves the PC before the user picks a
  model and accepts the notice.

## 5. Suggested order

One small PR each: P1 (import, and this document) → P2 (teams and team map) → P3 (live status)
→ P4 (inbox) → P5 (@agent and Auto in a team) → P6 (settings). P3 and P5 need P2.
Later: share teams and presets through team sync (a new team item kind), and the inbox on phones.

## 6. Status (2026-12-02)

| Item | State | Where |
|---|---|---|
| P1 import Claude Code subagents | Not started | — |
| P2 team map | Not started | — |
| P3 live status on the map | Not started | — |
| P4 inbox | Not started | — |
| P5 @agent and Auto in a team | Not started | — |
| P6 settings groups and search | Not started | — |

The roadmap rows are in roadmap/a-product-status.md, A.6 ("Later — agent teams").
