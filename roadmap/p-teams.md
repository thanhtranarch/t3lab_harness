# Appendix P — Microsoft Teams: from one-way posts to a two-way gate

Updated 2026-12-10. Status of each card is in [tasks.md](tasks.md) (ids TM01–TM10).

## P.1 What exists today (T22–T24, done)

| Part | Where | What |
|---|---|---|
| Card builder | `packages/protocol/src/teamsCard.ts` | Adaptive Card 1.4, issue report or run summary, EN/VI, kept under 24 KB (Teams refuses over 28 KB). |
| Sender | `apps/core/src/notify/teams.ts` | One Workflows webhook URL per project, kept in the OS keychain (`T3_TEAMS_HOOK_<PROJECT>`); `teams.json` holds only ids, hosts and times; URL masked in logs; rate limit; RPCs are USER_ONLY after a preview and a confirm. |
| UI | `apps/desktop/src/views/TeamsPanel.tsx` | Connections → Teams. |
| IT policy | `teamsPosts` (`docs/it-deployment.md`) | `"off"` refuses posts and saving URLs; only `https` URLs on `*.environment.api.powerplatform.com` or `*.logic.azure.com`. |
| Decision | [decisions.md](decisions.md) Q1 | Teams channel webhook (free) first; tasks stay Harness issues with Excel and BCF export. |

So Teams can already **receive** Harness output. It cannot yet **ask** the Harness anything, and nothing is posted unless a person clicks.

## P.2 Facts checked (2026-12-10)

- Office 365 connectors (old "Incoming Webhook") were switched off in Teams in May 2026 ([MC1181996](https://mc.merill.net/message/MC1181996)); Workflows webhooks are the replacement. Our sender already uses Workflows only.
- **Outgoing webhooks** still exist ([Microsoft Learn](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-outgoing-webhook)): a team owner adds one per team; an @mention sends a POST with an HMAC in the `Authorization` header (key is Base64, shown once); the service must answer within **5 seconds**. No Azure and no app upload needed.
- **Bots** need a Teams app package; users cannot talk to a Bot Framework bot without one. IT controls "Upload custom apps" per policy, team owners can block it per team, and an org-wide switch overrides both; changes take up to 24 h ([Manage custom apps](https://learn.microsoft.com/en-us/microsoftteams/upload-custom-apps)).
- **Copilot Studio** can use an existing MCP server as a tool (Streamable HTTP; SSE dropped after Aug 2025) and publish the agent to Teams after admin approval ([MCP in Copilot Studio](https://learn.microsoft.com/en-us/microsoft-copilot-studio/agents-experience/tools-add-mcp-server)). Needs a Copilot Studio licence. One public report (Jul 2026) of an MCP consent prompt stuck in Teams only.

### P.2.1 Facts checked by TM02 (2026-12-18)

- **Azure Bot is free for Teams.** The F0 tier has unlimited messages on standard channels, and Microsoft Teams is a standard channel; only premium channels (Direct Line, Web Chat) are capped ([pricing](https://azure.microsoft.com/en-us/pricing/details/bot-services/)). It still needs an Azure subscription (a free account is enough). New multi-tenant bots cannot be created after 31 Jul 2025: phase C uses a single-tenant bot or a user-assigned managed identity ([quickstart](https://learn.microsoft.com/en-us/azure/bot-service/abs-quickstart), 2026-09-01). Not confirmed: whether the free Azure account asks for a card.
- **Workflows "post card and wait for a response".** The Teams connector is a Standard connector, so the Microsoft 365 seeded licence covers it (low profile, about 10,000 Power Platform requests per 24 h) ([connector](https://learn.microsoft.com/en-us/connectors/teams/), 2026-12-12; [limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config), 2026-12-16). The wait ends with the 30-day run limit. The first response continues the flow, later ones are ignored, and any channel member can respond ([adaptive cards](https://learn.microsoft.com/en-us/power-automate/overview-adaptive-cards), 2026-10-29): it is not an approver list, so P.3 stands (Teams never approves). Flow bot: 25 non-GET calls per 300 s per connection, cards up to about 28 KB, the Workflows app must be allowed in the Teams admin center. It posts in shared channels but **not in private channels**. Not confirmed: the wait action in a flow started by "When a Teams webhook request is received" (TM07 tests it).
- **Outgoing webhooks: standard channels only.** They are not available in private channels or personal scope; shared channels are not mentioned, so treat them as not supported until TM07 tries one ([outgoing webhook](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-outgoing-webhook), 2026-11-23). The reply may hold text, images and Adaptive or Hero cards; the only card action is `openURL`. No retirement was announced.
- **Workflows URLs.** A community answer (Nov 2025) says trigger URLs on `*.logic.azure.com` were retired on 30 Nov 2025 for `*.environment.api.powerplatform.com`; no official page found. The policy check above keeps both until TM07 confirms.

## P.3 Design rule

**Teams is a door, not a second gate.** Every write still stops at the Harness approval card (desktop or paired phone, `/pair`) and lands in a change set. Teams may show the card and a link; it does not approve, unless the owner later says yes to QP4.

Everything inbound reuses the web connector ([f-web-chats.md](f-web-chats.md)): the user's own tunnel (Tailscale Funnel, Cloudflare tunnel or a company proxy), no T3Lab relay, IT policy can switch it off.

## P.4 Phases

| Phase | What the user gets | How | Needs from IT | Cost |
|---|---|---|---|---|
| **A. Richer one-way** | Scheduled check results and "approval waiting" cards appear in the project channel without a click | Scheduled runs (J01–J04) may auto-post a run summary if the project opts in; an approval card shows what is waiting and an "Open in Harness" link (desktop deep link and `/pair`) | Nothing new (same Workflows URL) | Free |
| **B. Ask from Teams** | `@Harness how many doors have no material on L2?` in a channel gets an answer | Outgoing webhook → user's tunnel → Core endpoint `/teams/outgoing`: check HMAC, answer "working…" within 5 s, run a **read-only** agent turn, post the result as a card through the Workflows URL. Writes are never started from here | Team owner adds the outgoing webhook; tunnel allowed | Free |
| **C. Real Teams app** | Personal chat with Harness, buttons on cards (Refresh, Open issue), proactive messages to one person | Entra app registration + Azure Bot, Teams app manifest, messaging endpoint through the tunnel, `Action.Execute` with the user's Entra id mapped to a Harness member | Custom app upload or org catalog approval; Azure subscription (single-tenant bot) | Free (Azure Bot F0, Teams is a standard channel; P.2.1) |
| **C′. Copilot Studio route** | Same chat, built by IT, no T3Lab bot code | Copilot Studio agent with the Harness MCP web connector as a tool, published to Teams | Copilot Studio licence; admin approval | Paid |
| **D. Teams files as knowledge** | SharePoint/Teams files used as project sources | Step 1: OneDrive "Sync" folder added as a knowledge source (no code). Step 2: Graph API with `Sites.Selected` (one site, not the whole tenant) | Step 2: admin consent for one site | Free |
| **E. Teams tab** | Harness board inside a channel tab | Tab hosts the paired web UI (`/pair`) | Custom app (same as C) | Free |

Order: A → B → (C or C′, by QP1/QP3) → D → E. Planner sync stays out (Q1); issues export to Excel/BCF as today.

## P.5 Security

- Outgoing webhook key and bot secret live in the keychain (`T3_TEAMS_OUT_<PROJECT>`, `T3_TEAMS_BOT`), never in JSON or logs.
- `/teams/outgoing` checks the HMAC over the raw body before parsing, refuses replays (message id seen in the last 10 min), and has its own rate limit.
- Answers from Teams are read-only and redact paths outside the project; the reply says which model and which data it used.
- Who may ask: the Teams sender's AAD id must be on the project's member list (phase C) or the channel must be the one tied to the project (phase B).
- New IT policy fields: `teamsInbound` (`"off"` default), `teamsAutoPost` (`"off"` default). `teamsPosts: "off"` also turns both off.

## P.6 Cards

- **TM01** Plan (this file). Done when merged.
- **TM02** ✅ Check the facts still open in P.2 (Azure Bot free tier, Workflows wait-for-response limits, outgoing webhook in private/shared channels). Done: P.2.1. Phase B works in standard channels only.
- **TM03** Phase A: scheduled-run auto-post (project opt-in, policy `teamsAutoPost`), tests with a fake Workflows endpoint.
- **TM04** Phase A: "approval waiting" card with deep link and `/pair` link; no approve button.
- **TM05** Phase B: `/teams/outgoing` endpoint (HMAC, replay guard, 5 s ack, read-only turn, reply via Workflows). Tests with signed and forged bodies.
- **TM06** Phase B: UI to save the outgoing webhook key per project + setup guide in `docs/user/` (EN/VI).
- **TM07** Owner: try B in a real team; report HMAC and tunnel result. Also try a shared channel, the wait action from the webhook trigger, and whether a `logic.azure.com` URL still works (P.2.1).
- **TM08** Phase C design after QP1/QP3: manifest, identity map, `Action.Execute` handlers.
- **TM09** Phase D step 1: guide for adding the OneDrive sync folder as a knowledge source.
- **TM10** Phase D step 2: Graph `Sites.Selected` source (after QP2).

## P.7 Owner questions

- **QP1** Can company IT register an Entra app and an Azure Bot, and allow a custom Teams app? (Decides C.)
- **QP2** Will IT grant `Sites.Selected` for one SharePoint site? (Decides D step 2.)
- **QP3** Does the company already pay for Copilot Studio? (If yes, C′ may be faster than C.)
- **QP4** Should approvals ever be allowed inside Teams, or always in Harness? (Default: always in Harness.)
- **QP5** Are outgoing webhooks allowed in the company tenant? (Decides B.)
