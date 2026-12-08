# Appendix N — Agent teams with a lead, planner session, grid view (2026-12-08)

Owner request (2026-12-08), after comparing with a post about "20 coding agents in one team, a lead
that assigns roles, an outside chat that plans and makes teams, phone control of all teams": **add all
of it.** This takes A.6 P2, P3 and P5 of [a-product-status.md](a-product-status.md) (P4, the Inbox, is
done as F01) and adds a planner session and a grid view.

Kept as decided before:
- **No public link.** Phones reach the PC over Wi-Fi or Tailscale only ([l-chatgpt-tunnel-cimd.md](l-chatgpt-tunnel-cimd.md));
  no `trycloudflare.com`-style public URL.
- **Review before apply.** A team or a planner never applies changes on its own: writes are staged and
  approvals are asked as today. Lead and members keep the existing run guards (depth, budget, turns).
- External agents are started only through the existing agent connections (no sign-in relay, `docs/architecture.md` 4.3).

| Id | Title | Contents | Needs | Size | Tier |
|---|---|---|---|---|---|
| N01 | **Team map** (P2) | `teams.json` with `teams.list` / `save` / `remove` (UI only): a team is a name, a lead and members taken from `agents.list` (native and external), each with a role, an optional model, a tool scope and knowledge bases. Builder → Team tab: cards, add through the wizard, keyboard and drag moves. Template "BIM coordination" (Coordinator lead, Clash, Naming and standards, Schedule QA, Spec reader) | — | M | fable |
| N02 | **Lead runs the team** (P3, P5) | A chat can belong to a team; `@` lists agents and teams. The lead gets the team roster and may delegate only to members (Hub `agent_delegate` / `subagents_run` limited to the team); members report back to the lead. **Change lead** in the team (also mid-chat, noted in the chat). Live status per member on the map and in the chat: Idle / Running / Waiting for approval, last tool; a click opens the member's child chat | N01 | M | fable |
| N03 | **Planner session** | A chat mode "Plan with a team": the planner talks with the user, writes a plan (an artifact), proposes a team (from existing agents, using N01) for the user to accept or edit, then starts the lead and follows it until the plan's steps are done, reporting progress in the planner chat and the Inbox. Stop / pause at any time | N01, N02 | M | fable |
| N04 | ✖ **Grid view** (dropped, QN15; the phone team view stays as N04c) | Show several chats side by side (2, 4 or 6 panes; a team's member chats as one click), each with its own composer and status; on the paired phone and tablet (U08) one pane at a time with a pane switcher, two panes on a tablet in landscape | — (team button needs N01) | M | sonnet |
