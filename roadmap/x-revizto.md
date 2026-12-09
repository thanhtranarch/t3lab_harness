# Appendix X — Revizto: clashes in, a fix plan out

Updated 2026-12-09. Status of each card is in [tasks.md](tasks.md) (ids RZ01–RZ04).

## X.1 What Revizto offers

Revizto publishes an MCP server ([product page](https://revizto.com/product/mcp-server)). Checked on 2026-12-09:

- Remote MCP, one endpoint per data region; the URLs are in the Help Center article *Connecting AI tools to Revizto MCP server* (not readable without a Revizto login) and set up by an IT lead in the Developer Portal.
- Users sign in with their Revizto account; the AI acts with that user's Revizto permissions.
- Reads issues, clashes and project data; can add comments and update issues "where supported".
- No public tool list, rate limits or price: the FAQ says no extra cost, the terms (section 17) say it may cost extra. Treat as unconfirmed.

So the Harness must not hard-code Revizto tool names: it discovers them at run time like any MCP server.

## X.2 Design

| Part | Where | What |
|---|---|---|
| OAuth for URL MCP servers | `apps/core/src/tools/mcpOAuth.ts`, `mcp.ts`, `extensions.ts` | MCP authorization (resource metadata, AS metadata, dynamic client registration, PKCE) through the SDK; loopback redirect `127.0.0.1:<port>/mcp/oauth/callback` open only during a sign-in; the browser opens only when the user presses Sign in; without a token the server waits in "Sign in needed" (no restart loop). |
| Where tokens live | Shell keychain `T3_MCP_OAUTH_<ID>` (`secrets.rs`, `core_process.rs`) | Core-writable only; names from `extensions.json` entries with `oauth: true`. Memory only in browser / dev mode. Never in `extensions.json`. |
| UI | Connections → MCP servers → Add → Fill in → **Revizto** | Fills id `revizto`, OAuth on; the user pastes the region URL. Rows show Sign in / Sign out. |
| Skill | `revizto-clash-plan` (built-in) | Read clashes → group by cause → check in Revit (read only) → one fix per group with office rules → table; then, on request, file issues, comment in Revizto, preview in Revit. |
| Issues | `issues.add` `external { system, id, url }` | Source kind `revizto` with the Revizto id; the same id is never filed twice; the board shows Revizto and an "Open in Revizto" link (https only). |

## X.3 Cards

- **RZ01** OAuth sign-in for URL MCP servers, Revizto preset, skill, issue source. Tests: `apps/core/test/mcpOAuth.test.ts` (fake OAuth MCP server: sign-in, keychain, restart without browser, refresh, refused sign-in, forged state), `issuesTool.test.ts`, `IssuesBoard.test.tsx`, `secrets.rs`.
- **RZ02** Owner: connect a real Revizto account (one region), run `revizto-clash-plan` on a project with clashes, report tool names and any sign-in problem. Needed before claiming Revizto works.
- **RZ03** After RZ02: if Revizto's tools are stable, a pinned prompt hint per tool (which reads clashes, which writes comments) and trusted read tools by default.
- **RZ04** Later: write the plan back as Revizto issue comments in one reviewed batch (a change set for an outside system), instead of one approval per comment.

## X.4 Open questions

- QRZ1: does Revizto's authorization server allow dynamic client registration with a loopback redirect? If not, Revizto must give T3Lab a client id (RZ02 finds out).
- QRZ2: is the MCP server included in every Revizto plan?
