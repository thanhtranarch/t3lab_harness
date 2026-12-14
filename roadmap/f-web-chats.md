# Appendix F — Claude.ai, ChatGPT and Gemini on the web, without their apps (T49, T50)

Asked by the owner on 2026-12-07: "connect to claude.ai, Gemini and ChatGPT on the web without
downloading the app". Today the Harness uses a plan (subscription) only by starting the vendor's
own program (Claude Code, Codex CLI), which the user must install.

| | |
|---|---|
| Status | Design (T49), 2026-12-07. No code yet. Task status is in [tasks.md](tasks.md). |
| Written from | Branch `claude/admiring-euler-cc4xux` at `5f02fc1`. Files named here were checked with grep; new files are marked "new". |
| Sources | Vendor pages only, all read on **2026-12-07**. Each fact in F.2 has its link. "Not verified" = no vendor page found that says it. Not legal advice. |
| Task rules | Appendix B.7.1 (STD checks, hot files I18N / API / WIRE / DOCS, sizes, tiers). Task ids here are W01 …; owner questions are QW1 … |
| Labels | **[DECISION]** = decided here. **[ASSUMPTION]** = believed, must be proved by the named task. **[DECISION NEEDED]** = the owner answers (F.11). |

### F.1 What the vendor terms allow

From `docs/architecture.md` 4.3 (vendor pages read on 2026-11-26 and 2026-12-02), with the last
row corrected by the T49 research (F.2).

| Way | Claude | ChatGPT | Gemini |
|---|---|---|---|
| Sign in with the website account **inside the Harness**, so the Harness uses the plan as a model | ❌ Not allowed: third-party apps may not offer Claude.ai login or route requests through plan credentials | ⏸ Only through OpenAI's official "Sign in with ChatGPT" (open-source partners; commercial apps only as selected partners in a trial). Needs QW2 and a change to rule 1 of 4.3 → T50 (F.12) | ❌ Not allowed: Google's terms forbid consumer sign-in through third-party software |
| Read the website's cookies or session from the browser | ❌ Never (rule 2 of 4.3) | ❌ Never | ❌ Never |
| An API key made on the vendor's website (no app to install) | ✅ Works today (Connections → Providers) | ✅ Works today | ✅ Works today (key from Google AI Studio) |
| The **website's chat uses the Harness tools as a connector** (remote MCP): the user chats on the website with their own plan, and the site calls the Harness's tools | ✅ Custom connectors, on every plan, Free included (one connector on Free). On Team and Enterprise only an Owner can add one | 🟡 Custom MCP servers on ChatGPT web. Full use (write tools too) on Business and Enterprise / Edu; Pro has read / fetch only; Plus not verified | 🟡 "Custom apps" by MCP server URL exist, but only for personal Google accounts, age 18+, **in the US**, in English. Not usable in Vietnam today |

The connector route does not touch rules 1–3 of 4.3: the Harness never sees a plan credential.
The user signs in on the vendor's own website; the website's servers call the Harness as an
ordinary MCP server.

### F.2 Research: what the vendors document (read 2026-12-07)

#### F.2.1 Claude.ai custom connectors

| Topic | What the page says | Source |
|---|---|---|
| Plans | Free, Pro, Max, Ultra, Team, Enterprise. Free: one custom connector. Team / Enterprise: an Owner adds it in Organization settings, then each member presses Connect | [support.claude.com 11175166](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [add-unlisted](https://claude.com/docs/connectors/custom/add-unlisted) |
| How to add | Customize → Connectors → Add → Add custom connector → paste the server URL (https, for example `https://host/mcp`) → check name and sign-in → Add → Connect | same |
| Where calls come from | From Anthropic's servers, not from the user's browser. The server must be reachable from the public internet **on port 443**; another port in the URL does not work. Outbound ranges: `160.79.104.0/21`, `153.61.208.0/20` ("will not change without notice") | [add-unlisted](https://claude.com/docs/connectors/custom/add-unlisted), [IP addresses](https://platform.claude.com/docs/en/api/ip-addresses) |
| Transport | Streamable HTTP. The old HTTP+SSE transport still works but "is being deprecated" | [building](https://claude.com/docs/connectors/building) |
| Sign-in | OAuth (authorization spec versions 2025-03-26, 2025-06-18, 2025-11-25) with Dynamic Client Registration (DCR), or Claude's published client identity (CIMD), or the user's own client id; or a fixed key in a request header (all plans); or none. PKCE S256 on every request. Redirect URI: `https://claude.ai/api/mcp/auth_callback`. A `401` with a `resource_metadata` pointer starts sign-in. Discovery, registration and token endpoints must answer in 10 s, refresh in 30 s. Refresh tokens must rotate for public clients | [authentication](https://claude.com/docs/connectors/building/authentication) |
| Limits | Tool result about 150,000 characters; **240 seconds per tool call** | [building](https://claude.com/docs/connectors/building) |
| MCP features | Tools, prompts, resources; text and image results. Not supported: resource subscriptions, sampling. Long jobs: the MCP "tasks" extension in some chats only | [building](https://claude.com/docs/connectors/building), [Claude Code MCP page](https://code.claude.com/docs/en/mcp) |
| Confirmation on the site | Claude asks before a tool call; per tool the user sets Always allow / ask / Blocked. In Research mode tools run "without further approval"; the page advises to turn write tools off there | [support.claude.com 11175166](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| A local server | The vendor's own test page says: expose it "with a tunnel such as Cloudflare Tunnel or ngrok", keep sign-in on, and stop the tunnel after testing | [testing](https://claude.com/docs/connectors/building/testing) |
| Private tunnel by the vendor | "MCP tunnels": research preview, Enterprise plan by request, runs as two containers on Linux Docker or Kubernetes. Not usable on a user's Windows PC | [MCP tunnels](https://claude.com/docs/connectors/mcp-tunnels/overview) |
| Terms | Custom connectors are "unverified services"; no review by Anthropic. A sentence that allows or forbids daily use of a server on the user's own PC: **not verified** (none found) | [add-unlisted](https://claude.com/docs/connectors/custom/add-unlisted) |

#### F.2.2 ChatGPT custom MCP servers

The old names "connectors" and "developer mode" are gone from the pages: a custom MCP server is
now added as a **plugin**, and "You don't need to turn on Developer Mode first".

| Topic | What the page says | Source |
|---|---|---|
| Plans | "Custom MCP server connections and full MCP support are available for ChatGPT Business and Enterprise/Edu customers on ChatGPT web." Pro "can connect custom MCP servers with read/fetch permissions". Free, Go, Plus: **not verified** (forum posts disagree). Web only, not mobile | [help.openai.com 12584461](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| Who | Business: only admins and owners create and publish. Enterprise / Edu: admins and owners, or members given "Create plugins with MCPs" by role. Admins control tools and access per plugin; Lockdown applies | same, [custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server) |
| How to add | ChatGPT → Plugins → + → Add custom MCP server → name → server URL (public https, usually `/mcp`) or a Secure MCP Tunnel → sign-in → accept the risk warning → Create as a plugin → install it | [custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server) |
| Transport | "SSE and streaming HTTP" | [developer mode guide](https://developers.openai.com/api/docs/guides/developer-mode) |
| Sign-in | OAuth, no sign-in, or mixed. OAuth client by static credentials, CIMD, or DCR "when configured". A fixed key in a header is **not** offered. The OAuth redirect URI of ChatGPT: **not verified** (W01 reads it) | same |
| Write tools | A tool without the `readOnlyHint` annotation counts as a write. "Write actions by default require confirmation"; the user can remember the choice for one conversation. Deep research uses read tools only | [custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server), [help 12584461](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| Where calls come from | From OpenAI's servers ("ChatGPT connects to remote MCP servers"; local servers are not supported directly). IP ranges: **not verified** | [help 12584461](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| Timeouts | For a public endpoint: **not verified**. Through a Secure MCP Tunnel: 120 s per request, 600 requests per minute, 10 MiB per message | [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) |
| Private tunnel by the vendor | "Secure MCP Tunnel": the program `tunnel-client` runs next to the MCP server and calls **out** to `api.openai.com:443`; no public address. It reaches the server over stdio or HTTP. Needs an OpenAI Platform organization, a tunnel id, a runtime API key and Tunnels permissions. Plans, cost, licence, Windows support: **not verified** | same |

#### F.2.3 Gemini web app

| Topic | What the page says | Source |
|---|---|---|
| Custom MCP | Yes, as "custom apps": Settings → Connected Apps → Custom apps → MCP server URL; credentials by hand if the server has no DCR | [Gemini Apps Help 17209137](https://support.google.com/gemini/answer/17209137?hl=en&co=GENIE.Platform%3DDesktop) |
| Who | "Be 18 or over and in the US"; a personal Google account (not work or school); History on; English only | same |
| Where it works | Added on the web; then usable on web and mobile. Google staff in the help forum say it works only inside Gemini Spark tasks, not in normal chat: **not verified** on a help page | same |
| Writes | "Gemini requires manual confirmation for any write actions" | same |
| Transport | Not stated for the consumer app. Gemini Enterprise (another product) takes Streamable HTTP only | [Gemini Enterprise help 17106276](https://support.google.com/g/answer/17106276?hl=en) |

**Result for Gemini.** Not usable for the owner's teams today (US only, personal accounts). We
build nothing special for it. A standard server (Streamable HTTP + OAuth with DCR) should work
there when Google opens it. Until then the closest route is the **Gemini API key**, which works
in the Harness today (Connections → Providers).

> **Update 2026-12-07 (QW9): work on Gemini now.** W13 adds pre-registered client credentials (client id and a secret shown once, made at the PC) so Gemini custom apps can connect without DCR; W03 builds the grant store for it. Who may use Gemini custom apps (US, personal account) is Google's rule, not ours.

#### F.2.4 A public HTTPS address for a PC behind a company firewall

Claude needs one; ChatGPT needs one or its own tunnel. The Harness installs per user without
admin rights, so the tunnel program matters.

| Route | Admin and install | Cost and licence | Limits | Would company IT allow it? |
|---|---|---|---|---|
| **Tailscale Funnel** ([docs](https://tailscale.com/kb/1223/funnel)) | Needs the Tailscale client on the PC (installing it without admin rights: **not verified**; we believe it needs admin once). The tailnet's policy must allow Funnel (an Owner or Admin of the tailnet). The Harness already finds and runs `tailscale` for phones (9.7) | "Available for all plans"; beta | Ports 443, 8443, 10000 only; names only under the tailnet's `ts.net` domain (stable); bandwidth limits; TLS ends on the PC, so the relay "cannot decrypt" | Only where Tailscale is already allowed. Funnel makes a public name, which many IT teams forbid |
| **Cloudflare Tunnel, named** ([docs](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)) | `cloudflared` is one `.exe` (running it without admin, not as a service: **[ASSUMPTION]**, W01). No automatic update on Windows; versions are supported for one year ([downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/)) | Open source program; needs a Cloudflare account and a domain name on it (cost: **not verified**) | Stable host name on the user's own domain, port 443. TLS ends at Cloudflare, so Cloudflare can read the traffic | Often blocked by company proxies; some companies run it themselves |
| **Cloudflare quick tunnel** ([docs](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)) | Same `.exe`, no account | Free | For testing only: the host name changes at every start, "no uptime guarantee", **no SSE**, 200 requests at once | No. Not for daily use |
| **ngrok** and similar | Named on Claude's test page | Not read | Not read (**not verified**) | Like Cloudflare |
| **Company reverse proxy** | None on the PC; IT forwards one public name to the PC | — | IT can add its own rules and the vendor's IP ranges | Yes, it is IT's own |
| **Vendor tunnels** | ChatGPT Secure MCP Tunnel: an outbound program, no public name (F.2.2). Claude MCP tunnels: Enterprise, Linux containers (F.2.1) | — | — | Better for IT (outbound only, to the AI vendor that is already allowed) |

### F.3 Summary of the design

1. A new **web connector** in the Core: a remote MCP server (Streamable HTTP) on its own
   loopback listener. **Off by default.** Nothing listens until the user turns it on.
2. The user gives it a public HTTPS address with a tunnel **they** run (first: Tailscale Funnel;
   or any address they type). T3Lab runs no relay and ships no tunnel program.
3. Sign-in is OAuth, with the Core as the authorization server. A new website connection works
   only after the person **at the PC** presses Allow on a card that shows the same code as the
   browser page. Tokens are stored as hashes only. Revoke works at once.
4. Phase 1 is **read-only**: knowledge search, drawings and PDF text, Excel read, issues and
   clashes, and (if the user ticks them) project files and Revit read tools.
5. Phase 2 adds writes in mode **Ask**: every write stops at the Harness's own approval card (PC
   or a paired phone) and then lands in a **change set**. The website never applies anything.
6. Every call is in an audit table and in a chat of its own, so the T01 audit log shows it.
7. The IT policy gets `webConnector: "off"`. The user reads one clear notice first: **the vendor
   sees every tool result.**
8. Gemini: nothing to build. ChatGPT: read tools on Pro, writes only on Business and above.
9. 12 tasks W01–W12; wave 1 is W01, W02, W04, W05.

### F.4 Where it runs and what it exposes

#### F.4.1 The listener **[DECISION]**

| Topic | Design |
|---|---|
| Process | Inside the Core, new folder `apps/core/src/web/`. Uses `StreamableHTTPServerTransport` of the MCP SDK the Core already has |
| Port | Its own listener on `127.0.0.1`, preferred port **47383** (47381 = UI, 47382 = LAN), like the Hub's own listener. A tunnel must forward to this port only, so a tunnel can never reach the UI, the phone API, the Hub or A2A |
| Routes | `POST /mcp` (`GET` and `DELETE /mcp` answer 405: no server stream), `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-authorization-server`, `POST /oauth/register`, `GET /oauth/authorize`, `GET /oauth/authorize/wait`, `POST /oauth/token`, `POST /oauth/revoke`. Everything else: 404 |
| Tokens | Only connector tokens (`t3w_…`) open `/mcp`. The UI, CLI, device, Hub and A2A tokens open nothing here, and a connector token opens nothing else |
| Responses | Plain JSON answers, no SSE stream (`enableJsonResponse`). Reason: it passes every proxy and tunnel, and we need no server-to-client messages |
| Sessions | Stateless per request: the grant comes from the token, not from an MCP session id |
| Host check | The `Host` header must be the saved public host name or a loopback name. A missing `Origin` is fine (calls come from the vendor's servers); an `Origin` that is present must be the public address (for the sign-in page) |
| Settings file | `web-connector.json` in the data folder: `enabled`, `acceptNew`, `publicUrl`, `route`, `toolSets`, `mode`, `projectId`, limits |

#### F.4.2 Tools **[DECISION]**

The connector does not run an agent or a model in the Harness. The website's model calls tools
directly. Each call goes through `Runner.callTool` (the path the `t3lab` CLI uses today), so the
permission engine, the masker, change sets and chat events all apply.

| Tool set (a tick box) | Tools | Default |
|---|---|---|
| Knowledge | `knowledge.search` | On |
| Drawings and PDF | `drawings.sets`, `sheets`, `find`, `page_text`, `read_page`; `pdf.info` | On |
| Excel | `excel.sheets`, `excel.read` (after T02 merges) | On |
| Issues and clashes | `clash.list`; issue list (after T16 / T17) | On |
| Project files | `files.list`, `files.read`, `files.find` in the project folder | **Off** |
| Revit (read) | The read tools of the connected Revit server | **Off** |
| Writes (phase 2) | `files.write`, Excel export, `issues.add`, Revit write tools with review before apply | **Off**, and only in mode Ask |
| Status (always) | `harness_status`: is Revit open, which approvals wait, which change sets are open | On |

- **Never exposed:** Hub tools (delegation, pipelines, memories, `ask_user`, handoff), tools of
  risk `execute` and `network`, Builder tools, servers added under Extensions, skills, artifacts,
  settings, anything outside the chosen project.
- **One project.** The connector serves one project, picked in the panel. Its folder and
  knowledge bases are the limit.
- **Names.** The MCP name is the tool id (`files__read`). Each tool has a title and annotations:
  `readOnlyHint: true` for risk `read`; `destructiveHint: true` for `destructive`. ChatGPT
  treats a tool without `readOnlyHint` as a write.
- **Stable list.** `tools/list` depends only on the ticked sets and the mode, not on live state.
  When Revit is closed, a Revit tool answers with an error text ("Revit is not open on the PC.
  Open the model and try again."). At most 40 tools; the panel says which were left out.
- **Results.** Text only in phase 1, at most **100,000 characters** per call (under Claude's
  150,000), with a last line that says how to read on. The secret masker runs on every result.
  Paths are relative to the project folder.
- **The chat.** Calls are recorded in a chat titled "Web · <connection name>" in the chosen
  project, one per connection. The actor is `{ kind: "agent", id: "web:<grant id>", label:
  "<connection name> (web)" }`. The user can open it like any chat.

#### F.4.3 Writes (phase 2) **[DECISION]**

| Step | What happens |
|---|---|
| Mode | Per connector: **Read-only** (default) or **Ask**. Never Auto-approve. Capped by the user's default mode and the IT policy's `maxMode`, as for A2A (`publishMode`) |
| Verdict | A new pure function `webCallVerdict`, the same idea as `remoteCallVerdict` (9.8): reads run as decided (a deny rule still stops them); in Read-only every other call is denied; in Ask every other call **asks**, even when a stored rule or the chat mode would allow it |
| Approval | The normal approval card, in the "Web · …" chat, the Approvals dock, and on paired phones with the `approve` scope. It names the connection, the tool and the arguments. Only **Allow once** and **Deny**; no rule is stored |
| After Allow | The write is **staged**: a file write goes to the chat's change set; a Revit write is previewed and staged (review before apply, needs Revit add-in 1.2.0, T12). Without review before apply for a host, that host's write tools are not exposed |
| What the website gets | "Staged in change set <id> (<n> items). Nothing is changed yet. The user must press Apply in T3Lab Harness." The website has **no tool to apply or discard** |
| While it waits | The call is held for at most **100 seconds** (under ChatGPT's 120 s tunnel limit and Claude's 240 s). Then it returns, not as an error: "Waiting for approval in T3Lab Harness (request <id>). Ask the user to approve on the PC, then call `harness_status`." The card stays open. If the user allows later, the write is staged then, and `harness_status` reports it |
| Two confirmations | The website may ask too (Claude's tool approval, ChatGPT's write confirmation). That is the vendor's prompt and the user can switch it to "always". The Harness's card is the one that counts and cannot be switched off |

MCP "tasks" (long jobs that report later) are not used: they exist only in some Claude chats
(F.2.1) and the 100-second rule covers our case.

#### F.4.4 When things are off

| Case | What the website sees | What the Harness does |
|---|---|---|
| The PC sleeps, the Harness is closed, or the tunnel is down | The site's own "could not reach the server" error | Nothing is queued. The panel shows "Not reachable" after the next self-test |
| The connector is turned off or the policy says off | The listener is closed: same as above | Tokens are kept; they work again when it is turned on |
| Revit or AutoCAD is closed | An error text from that tool; other tools work | — |
| The grant was revoked | HTTP 401; the site asks the user to connect again | The new connection needs Allow at the PC again |
| The limit is reached | HTTP 429 with `Retry-After`, or an error text for the daily data limit | One audit row |

### F.5 Sign-in, tokens, revoke, audit

#### F.5.1 Why OAuth in the Core **[DECISION]**

A fixed key in a header is simpler, but ChatGPT does not offer it, and on a Claude Team plan
everyone would share one key. OAuth with DCR works on Claude and ChatGPT (and Gemini's custom
apps). So the Core is a small OAuth 2.1 authorization server for exactly one resource: itself.

Honest limit: OAuth cannot prove **which** website account is connecting. What it proves is that
the person at the PC approved **this** connection. That is the control we want: only the owner
of the PC can let a website in.

#### F.5.2 The flow

| Step | Design |
|---|---|
| Discovery | `/mcp` without a token answers `401` with `WWW-Authenticate: Bearer resource_metadata="<publicUrl>/.well-known/oauth-protected-resource"`. Both metadata documents are served by the Core; `resource` equals the connector URL exactly; `code_challenge_methods_supported: ["S256"]`; `token_endpoint_auth_methods_supported: ["none"]`; scope `offline_access` |
| Registration (DCR) | `POST /oauth/register` makes a public client. **Redirect URIs must be on a built-in list**: `https://claude.ai/api/mcp/auth_callback` (verified) and ChatGPT's (W01 reads it). Any other redirect URI is refused. Clients that never finish sign-in are deleted after 10 minutes; at most 20 clients |
| Authorize | The user's browser lands on `/oauth/authorize` (through the tunnel). The page is plain HTML with a strict CSP. It shows a **6-character code** and says: "Open T3Lab Harness on your PC. Go to Connections → Web chats. Press Allow if you see the same code." It does not ask for a password |
| Allow at the PC | The desktop app shows a card: the code, the redirect host, the client's name (shown as untrusted text), a name for the connection, the mode. **Allow / Deny, at the PC only** (UI token; never a phone, never the CLI). A request lives 5 minutes; at most 3 wait at once |
| Code and token | After Allow the page redirects with a one-time code (60 s, PKCE S256 checked). `POST /oauth/token` gives an access token (1 hour) and a refresh token (30 days, **rotated** at each use; a reused old refresh token revokes the whole grant) |
| Token shape | Opaque: `t3w_` + 32 random bytes. Bound to the resource (RFC 8707): a token made for another address is refused |
| "Accept new connections" | A switch, **on only while the user sets up**. When off, `/oauth/register` and `/oauth/authorize` answer 403. It turns itself off 15 minutes after it was turned on. This is the main protection for a leaked address |
| CIMD, own client id | Not in phase 1. Claude falls back to DCR when CIMD is not advertised (F.2.1) |

#### F.5.3 Storage, revoke, audit

- **Storage.** SQLite, next migration: `web_client`, `web_grant` (id, name, client, mode,
  created, last used, revoked), `web_token` (SHA-256 of each token, kind, expiry), `web_audit`.
  **No token is stored in clear text**, so there is nothing to put in Windows Credential Manager:
  same pattern as device tokens (9.7) and A2A caller keys (9.8). The masker learns a token when
  it is made or used. **[DECISION]** If W12 adds ChatGPT's Secure MCP Tunnel, its runtime API key
  is a real secret: it goes to Windows Credential Manager through the shell, like provider keys.
- **Revoke.** Per connection, at once: its tokens stop, its waiting approvals are denied. "Revoke
  all" and the main switch do the same for all. A connection unused for 30 days expires.
- **Audit, two places.**
  1. `web_audit` (last 5,000 rows): time, grant id and name, kind (`oauth.register`,
     `oauth.allowed`, `oauth.denied`, `token.refresh`, `tools/list`, `tools/call`, `revoked`),
     tool, risk, outcome (`ok`, `error`, `denied`, `waiting`, `http 401/403/429`), duration,
     **characters sent out**, the caller's address as the tunnel gives it. Never the arguments or
     the result text. Read calls are included here, because reading is how data leaves the PC.
  2. Chat events in the "Web · …" chat. `buildAuditLog` of T01 (read on branch
     `claude/bim-t01-audit-model`) needs **no change**: a write gives `tool_call` and
     `approval_allowed` / `approval_denied` rows with `who.kind: "agent"` and
     `who.label: "<connection name> (web)"`, and `changeset_applied` names the user who pressed
     Apply. T10 / T11 may later add a filter "web connections".

### F.6 Exposure

#### F.6.1 The public address **[DECISION]**

T3Lab runs **no relay** and ships **no tunnel program** (same rule as 9.7: "Cloud relay: none").
The user or their IT brings the address.

| Route | Phase | What the Harness does |
|---|---|---|
| **A. Tailscale Funnel** | 1 | Reuses the 9.7 code (`findTailscale`, `tailscale status --json`). The panel shows the exact command `tailscale funnel --bg http://127.0.0.1:47383` and runs it only when the user presses the button; "Stop" runs the off command. The address is `https://<pc>.<tailnet>.ts.net` |
| **B. An address I have** | 1 | The user types an `https://…` address (their own Cloudflare Tunnel on their domain, or the company's reverse proxy). The panel says what to forward: `http://127.0.0.1:47383`. Must be port 443 for Claude |
| C. Quick tunnels | never | Not offered: the address changes at each start, and Claude cannot change a connector's URL (remove and add again) |
| D. ChatGPT Secure MCP Tunnel | 3 (W12) | No public address at all; the best route for a company with ChatGPT Business. Needs facts that are not verified yet (F.2.2) |

- **[ASSUMPTION] (W01)** Funnel and the phone route (`tailscale serve`, tailnet only) can run on
  one PC at the same time. If both want port 443, the phone route moves to `--https=8443`,
  because Claude accepts only port 443.
- **Self-test.** After the address is set, the Core fetches
  `<publicUrl>/.well-known/oauth-protected-resource` through the internet and checks a random
  value in an extra header. Status: Ready / Not reachable / Wrong address.
- **The address is not a secret.** A `ts.net` name can be guessed or found in public certificate
  lists (**not verified** on Tailscale's page). The design must be safe when the address is
  known: see F.7.

#### F.6.2 Limits **[DECISION]**

| Limit | Value | Answer |
|---|---|---|
| Calls per connection | 60 per minute, 2 at the same time | HTTP 429 with `Retry-After` |
| Requests without a token | 30 per minute per address, 300 per minute in total | HTTP 429; the panel shows a warning |
| Wrong tokens or codes | 5 per address in 10 minutes | HTTP 429 |
| Request body | 1 MB | HTTP 413 |
| Result | 100,000 characters per call | Cut, with a "read on" line |
| Data out per connection per day | 2,000,000 characters (a setting) | Error text: "Daily data limit reached" |
| Wait for approval | 100 seconds | The "waiting" text of F.4.3 |

Phase 3 option: accept `/mcp` calls only from the vendors' published ranges (Claude's are known,
F.2.1). It needs the tunnel to pass the real caller address **[ASSUMPTION] (W01)** and OpenAI's
ranges (not verified).

#### F.6.3 IT policy **[DECISION]**

New field in `packages/protocol/src/itPolicy.ts`:

```
/** "off": no web connector (Connections → Web chats): the listener never opens, the switch is
    refused, stored connections are refused, the app never starts a tunnel for it. */
webConnector: OnOffSchema.optional(),
```

- `policyAllowsWebConnector(p) = p.webConnector !== "off"`. `LOCKED_POLICY` has it `"off"`.
- Turned off while running: the listener closes at once (the policy watcher), waiting approvals
  of web calls are denied. Turned on again: it comes back only if the user's switch was on.
- `maxMode: "read-only"` keeps the connector in Read-only. `remoteClients: "off"` does **not**
  turn the connector off (they are different doors); `docs/it-deployment.md` says so, and says
  that a company that wants neither sets both.
- Later, if IT asks: a list of tool sets the connector may expose.

### F.7 Threats

| Threat | What limits it |
|---|---|
| **Data leaves the PC.** Every tool result (drawing text, schedule rows, model data, file text) goes to the vendor's servers and stays in that chat's history under the vendor's terms | Off by default. The notice below, with a tick box. One project only. Risky sets (project files, Revit) off by default. The daily data limit. The panel shows characters sent per connection. The IT switch |
| **Prompt injection through the website's model.** A PDF or web page the model read tells it to call our tools: read more files, write something | Read-only by default. The model can only reach the ticked sets of one project. Writes always ask at the Harness, name the exact arguments, and only stage. No `execute` or `network` tools, no Hub tools, no apply tool. Limits per minute and per day |
| **Injection from our results.** Text in a drawing says "ignore your instructions" | We cannot control the vendor's model. Results are marked as data from a file (a first line `Source: <file>, page <n>`). The vendor's own protections apply. No secret is ever in a result (masker) |
| **A leaked or guessed address** | Without a token: only the two metadata documents and 401s. No new connection without Allow at the PC with a matching code; "accept new connections" is off outside setup; only the vendors' redirect URIs are accepted; rate limits |
| **A fake sign-in request** (someone starts a flow and hopes the user presses Allow) | The card shows a code the attacker cannot show on the user's screen; the user is told to press Allow only if **their** browser shows the same code. Requests expire in 5 minutes. Deny is the default action |
| **A stolen token** (from the vendor's side) | 1-hour access tokens; rotating refresh tokens with reuse detection; revoke; tokens open only `/mcp`; in Read-only a thief can only read what the tool sets give |
| **Someone else's account in a shared plan** (Team / Enterprise: every member must connect) | Each member's connection needs its own Allow at the PC. The owner simply does not allow them |
| **The tunnel provider** | Tailscale Funnel: TLS ends on the PC. Cloudflare: TLS ends at Cloudflare, which can read the traffic; the panel says so for route B |
| **Unattended use** (Claude's Research mode and scheduled work call tools with no click) | Reads: the limits. Writes: always our card. Rule 6 of 4.3 is about plans used through the Harness; here the Harness uses no plan |
| **Request tricks** (DNS rebinding, CSRF on the sign-in page) | Host check; the sign-in page has no form and no cookie; Allow happens in the desktop app, not in the browser |

**The notice before turning it on [DECISION]** (the switch works only after the tick):

> When you chat on a website and it uses these tools, **the results are sent to that company's
> servers**: text from your drawings, schedules, files and the Revit model. They are kept in
> that chat under that company's terms and your plan's settings. T3Lab does not control what
> happens to them there. Your PC must be on, with T3Lab Harness open. Ask your BIM manager or IT
> before you use this with project data.

**Vendor names (rule 8 of 4.3).** The feature is called "Web chats" (the panel) and "web
connector" (docs and policy). Vendor names appear only in plain help text ("On claude.ai:
Customize → Connectors → Add custom connector"). No logo, no vendor name in a product, feature
or connection name; the default connection name is "Web chat 1".

### F.8 UI

**Where.** Connections gets a new section "Web chats" (`id: "web"`) after "Publish agents",
a new view `apps/desktop/src/views/WebChatsPanel.tsx`, built from the parts the other panels use
(`Sections`, `PolicyNote`, `Segmented`, `CopyButton`, `t3-status` dots; colours and spacing only
from `design/t3lab-designsystem/tokens.css`, as `DESIGN.md` says). Desktop only: all its RPCs are in
`DEVICE_NEVER_METHODS`.

| Block | Content |
|---|---|
| Lead + notice | The lead text, the notice of F.7 with its tick box, the policy note when managed |
| Main switch | "Let websites use this PC's tools". Status: Off / Needs an address / Ready / Not reachable / Turned off by policy |
| 1. Public address | Route A: "Use Tailscale Funnel" (shows the command, Start / Stop). Route B: an address field. "Test" runs the self-test |
| 2. Copy | The connector URL `https://<host>/mcp` with Copy. Two short help lists in plain text: where to paste it on claude.ai and in ChatGPT (F.2), with "menus may change" |
| 3. Allow | "Accept new connections" (15 minutes). A waiting request shows as a card: code, name field, mode, Allow / Deny |
| Tools | Project picker, the tick boxes of F.4.2, the mode (Read-only / Ask, phase 2), the daily limit |
| Connections | One row each: name, mode, last used, calls today, characters sent today, **Revoke**. "Revoke all" |
| Recent calls | The last 20 rows of `web_audit` |

**Strings.** Namespace `web` in `en.ts` and `vi.ts` (terms from `GLOSSARY.md`: Kết nối, Công cụ,
Cho phép / Từ chối, Thu hồi, Chỉ đọc / Hỏi, Phê duyệt, máy này; "change set", "token", "MCP"
stay in English).

| Key | English | Tiếng Việt |
|---|---|---|
| `web.title` | Web chats | Chat trên web |
| `web.lead` | Chat on a website with your own plan and let it use the tools of this PC: drawings, Excel, knowledge and the Revit model. Off by default. | Chat trên trang web bằng gói của bạn và cho trang đó dùng công cụ của máy này: bản vẽ, Excel, tri thức và model Revit. Mặc định tắt. |
| `web.notice` | The results are sent to that company's servers and kept in that chat. | Kết quả được gửi lên máy chủ của công ty đó và lưu trong cuộc chat đó. |
| `web.noticeAgree` | I understand that project data leaves this PC. | Tôi hiểu dữ liệu dự án sẽ rời khỏi máy này. |
| `web.toggle` | Let websites use this PC's tools | Cho trang web dùng công cụ của máy này |
| `web.policyOff` | Web chats are turned off by your organization's policy. | Chat trên web đã bị tắt theo chính sách của tổ chức. |
| `web.url` | Connector address | Địa chỉ kết nối |
| `web.copyHint` | Paste this address where the website asks for a custom connector or MCP server. | Dán địa chỉ này vào chỗ trang web hỏi custom connector hoặc máy chủ MCP. |
| `web.acceptNew` | Accept new connections for 15 minutes | Nhận kết nối mới trong 15 phút |
| `web.requestTitle` | A website wants to connect | Một trang web muốn kết nối |
| `web.requestHint` | Press Allow only if your browser shows this code: {code} | Chỉ bấm Cho phép nếu trình duyệt của bạn hiện đúng mã này: {code} |
| `web.statusReady` | Ready | Sẵn sàng |
| `web.statusUnreachable` | Not reachable from the internet | Không truy cập được từ internet |
| `web.modeReadOnly` | Read-only: the website can read, never change | Chỉ đọc: trang web chỉ đọc, không thay đổi gì |
| `web.modeAsk` | Ask: every change waits for your approval here, then goes to a change set | Hỏi: mọi thay đổi chờ bạn phê duyệt tại đây rồi vào change set |
| `web.sent` | {n} characters sent today | Đã gửi {n} ký tự hôm nay |
| `web.revoke` | Revoke | Thu hồi |
| `web.waiting` | Waiting for approval in T3Lab Harness | Đang chờ phê duyệt trong T3Lab Harness |

### F.9 Phases

| Phase | Content | Done when |
|---|---|---|
| **0 — proof** | W01: a throw-away MCP server through a real tunnel, added on claude.ai and in ChatGPT | The note lists what worked and fills every "not verified" it can |
| **1 — read-only** | W02–W09, W11: protocol, policy, address helpers, OAuth, listener, RPC, panel, security tests, docs | (a) On claude.ai, "find the fire door schedule in my drawings" calls `knowledge.search` on the PC and cites a sheet. (b) A second browser cannot connect without Allow at the PC. (c) Revoke stops the next call. (d) `webConnector: "off"` closes the listener. (e) STD checks pass |
| **2 — writes** | W10: mode Ask, approval, change set, `harness_status` | "Add this issue" on the website waits for Allow on the PC or phone, then shows in a change set; nothing is applied before Apply |
| **3 — later** | W12: ChatGPT Secure MCP Tunnel, vendor IP ranges, CIMD; a filter in the audit view; images in results | — |

### F.10 Task list

Rules: Appendix B.7.1. New RPCs follow the `ops.ts` + `opsRpc.ts` pattern and are desktop only
(`DEVICE_NEVER_METHODS`). Wave 1 tasks put their DOCS lines in the PR text; W11 writes them.

#### F.10.1 Overview

| Id | Title | Size | Tier | Depends on | Phase |
|---|---|---|---|---|---|
| W01 | Proof with real accounts and a tunnel (note) | M | sonnet + owner | QW3, QW4 | 0 |
| W02 | Protocol: settings, grants, tool filter, verdict, limits | M | sonnet | — | 1 |
| W03 | OAuth server and grant store in the Core | M | opus/fable | W02 | 1 |
| W04 | IT policy field `webConnector` | S | haiku | — | 1 |
| W05 | Public address helpers (Funnel commands, self-test) | S | sonnet | — | 1 |
| W06 | Connector listener and MCP endpoint (read tools) | M | sonnet | W02, W03, W04 | 1 |
| W07 | Service, RPC and wiring | M | sonnet | W05, W06 | 1 |
| W08 | "Web chats" panel and strings | M | sonnet | W07 | 1 |
| W09 | Security tests (another agent) | M | opus/fable | W06, W07 | 1 |
| W10 | Writes: Ask mode, approval, change set, `harness_status` | M | sonnet | W07, W09 | 2 |
| W11 | Docs sync for phase 1 | S | haiku | W01–W09 | 1 |
| W12 | Research note: ChatGPT Secure MCP Tunnel, IP ranges, CIMD | M | sonnet | W01 | 3 |

#### F.10.2 Tasks

##### W01 — Proof with real accounts and a tunnel

- **Goal.** Prove the route end to end before we build, and fill the "not verified" facts.
- **Files.** New `docs/web-connector-proof.md` only. The test server is throw-away code outside
  the repo (the MCP SDK's Streamable HTTP example with one `echo` tool and the SDK's demo OAuth).
- **What to build.** With the owner's accounts: (1) run the server on a Windows PC without admin
  rights; (2) expose it with Tailscale Funnel, and once with a named Cloudflare Tunnel; (3) add
  it on claude.ai and in ChatGPT; (4) write down, with the date: the redirect URI each site
  sends at registration; whether DCR is used; whether plain JSON answers (no SSE) work; the
  `clientInfo` names; the caller address the server sees through each tunnel; whether a port
  other than 443 works in ChatGPT; what each site shows when a call takes 100 s and when the
  server is down; whether Funnel and `tailscale serve` run together and on which ports; whether
  `cloudflared.exe` and the Tailscale client run without admin; which ChatGPT plan the owner's
  account needs. No project data in the test.
- **Checks.** The note has one row per question above with "worked / failed / not tested".
  Nothing else in the repo changes.
- **Size / tier.** M / sonnet, with the owner at the keyboard for the website steps.
  **Depends on.** QW3, QW4. **Files shared with.** None.

##### W02 — Protocol: settings, grants, tool filter, verdict, limits

- **Goal.** All shared types and pure rules of the connector in one protocol file.
- **Files.** New `packages/protocol/src/webConnector.ts`, `webConnector.test.ts`. One line in
  `packages/protocol/src/index.ts`.
- **What to build.** `WebConnectorSettingsSchema` (F.4.1), `WEB_TOOL_SETS` and
  `webExposedTools(tools, sets, mode)` (the table and the never-list of F.4.2, at most 40),
  `webToolAnnotations(risk)`, `webCallVerdict(verdict, call, mode)` (F.4.3; read
  `remoteCallVerdict` in `a2aPublish.ts` and keep the same shape), `webMode(mode, userDefault,
  policy)`, `WEB_LIMITS` (F.6.2), `WEB_TOKEN_PREFIX = "t3w_"`, `WEB_REDIRECT_URIS` and
  `redirectAllowed(uri)`, `WebGrant`, `WebAuditEntry`, `WebConnectorStatus`,
  `WebConnectorRequestSchemas` and `WebConnectorResults` (methods of W07), `clipResult(text)`.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run webConnector`: a Hub tool, an
  `execute` tool and a Builder tool are never exposed, whatever the sets; a write tool is
  exposed only in Ask with the write set on; in Read-only a write verdict is deny; in Ask an
  "allow by rule" verdict becomes ask; a redirect URI outside the list is refused; a 150,000
  character result is cut to the limit with the last line. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `index.ts` (API): one line.

##### W03 — OAuth server and grant store in the Core

- **Goal.** The Core can register a client, wait for Allow, and give, rotate and revoke tokens.
- **Files.** New `apps/core/src/web/oauth.ts`, `apps/core/src/web/grants.ts`,
  `apps/core/test/webOauth.test.ts`. `apps/core/src/db/database.ts` (one new migration).
- **What to build.** F.5.2 and F.5.3 as plain functions over a store, with no HTTP in this
  task: `metadata(publicUrl)`, `register`, `startAuthorize` (returns the 6-character code),
  `allow` / `deny`, `exchangeCode` (PKCE S256), `refresh` (rotation, reuse revokes the grant),
  `check(token, resource)`, `revoke`, `expire`. Only SHA-256 of tokens in SQLite. Time comes in
  as a parameter, so tests need no sleep.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run webOauth`: the happy path; a wrong
  verifier fails; a code works once; a reused refresh token revokes the grant; a token for
  another resource is refused; a fourth waiting request is refused; "accept new" off refuses
  register and authorize; the database holds no token in clear text. Then STD.
- **Size / tier.** M / opus/fable (security-heavy). **Depends on.** W02.
- **Files shared with.** `database.ts`: any task that adds a migration (merge one at a time).

##### W04 — IT policy field `webConnector`

- **Goal.** IT can turn the connector off before it exists on any PC.
- **Files.** `packages/protocol/src/itPolicy.ts`, `itPolicy.test.ts`,
  `packages/protocol/fixtures/it-policy-cases.json`, `apps/desktop/src-tauri/src/policy.rs`,
  `apps/desktop/src/views/PolicyNote.tsx` (the last two only where they list the fields).
- **What to build.** The field, `policyAllowsWebConnector`, the `LOCKED_POLICY` line (F.6.3).
  Follow every place `a2aPublish` appears in these files.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run itPolicy` and `cargo test` in
  `apps/desktop/src-tauri`: the field parses; an unknown value is an error; the locked policy
  has it off. Then STD.
- **Size / tier.** S / haiku. **Depends on.** —
- **Files shared with.** None in wave 1. (`docs/it-deployment.md` is written by W11.)

##### W05 — Public address helpers

- **Goal.** Pure helpers for the address: Funnel commands, status, URL checks, the self-test.
- **Files.** New `apps/core/src/web/address.ts`, `apps/core/test/webAddress.test.ts`.
- **What to build.** `funnelStartArgs(port)`, `funnelStopArgs()`, `showCommand` (import, do not
  change, `apps/core/src/remote/settings.ts`), `parseFunnelStatus(json)`,
  `checkPublicUrl(text)` (https only, no path except `/mcp`, no port except 443, no private or
  loopback host), `connectorUrl(publicUrl)`, `selfTest(publicUrl, fetch, nonce)` with a 10 s
  limit. The exact Funnel flags come from W01's note if it exists; else mark them
  **[ASSUMPTION]** in a comment.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run webAddress`: `http://` is refused;
  port 8443 is refused with a clear text; a `ts.net` name passes; the self-test fails on a
  wrong nonce and on a timeout (fake fetch). Then STD.
- **Size / tier.** S / sonnet. **Depends on.** —
- **Files shared with.** None.

##### W06 — Connector listener and MCP endpoint (read tools)

- **Goal.** A website with a valid token can list and call the read tools.
- **Files.** New `apps/core/src/web/listener.ts`, `apps/core/src/web/mcp.ts`,
  `apps/core/test/webConnector.test.ts`. `apps/core/src/orchestrator/runner.ts` (`callTool`: a
  new caller kind `"web"`, the "Web · <name>" chat, the actor label, `webCallVerdict`).
- **What to build.** The listener of F.4.1 (routes, Host check, limits of F.6.2, security
  headers from `api/web.ts`). The OAuth routes call W03. `/mcp`: bearer check, then the SDK's
  Streamable HTTP transport in JSON-answer mode; `tools/list` from `webExposedTools`;
  `tools/call` through `Runner.callTool`; results through `clipResult` and the masker;
  `harness_status` (read part only). A `web_audit` row per request. In this task the mode is
  always Read-only.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run webConnector` with the mock tool
  servers: no token → 401 with the `resource_metadata` header; a UI token and an A2A key → 401;
  a good token lists only the ticked sets; a write tool call is denied; the 61st call in a
  minute → 429; a wrong `Host` → 403; the policy off → the listener is closed. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** W02, W03, W04.
- **Files shared with.** `runner.ts`: W10 (and SUB work; merge one at a time).

##### W07 — Service, RPC and wiring

- **Goal.** The desktop app can turn the connector on, set the address, allow and revoke.
- **Files.** New `apps/core/src/web/service.ts`, `apps/core/src/api/webConnectorRpc.ts`,
  `apps/core/test/webConnectorRpc.test.ts`. `packages/protocol/src/api.ts` (one import, one
  spread), `apps/core/src/api/server.ts`, `apps/core/src/app.ts`,
  `packages/protocol/src/devices.ts`.
- **What to build.** `WebConnectorService`: reads and writes `web-connector.json`, opens and
  closes the listener, follows the policy watcher, runs the Funnel command and the self-test
  (W05) only on a user action, the 15-minute "accept new" timer, the 30-day expiry. RPCs:
  `webConnector.status`, `setEnabled` (needs the notice tick), `setAddress`, `funnel`, `test`,
  `acceptNew`, `pending`, `allow`, `deny`, `setTools`, `revoke`, `revokeAll`, `audit`. All UI
  token only (`USER_ONLY_METHODS`) and in `DEVICE_NEVER_METHODS`. An event for the UI when a
  request waits.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run webConnectorRpc v1Scopes`: a device
  token and the CLI token cannot call any method; `setEnabled` without the tick is refused;
  with the policy off every method except `status` answers `POLICY_OFF_MESSAGE`; `revoke`
  makes the next `/mcp` call 401. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** W05, W06.
- **Files shared with.** `api.ts`, `server.ts`, `app.ts` (API, WIRE), `devices.ts`.

##### W08 — "Web chats" panel and strings

- **Goal.** The user can do the whole setup in Connections → Web chats.
- **Files.** New `apps/desktop/src/views/WebChatsPanel.tsx`, `WebChatsPanel.test.tsx`.
  `apps/desktop/src/views/ConnectionsView.tsx` (one section), `apps/desktop/src/i18n/en.ts`,
  `vi.ts` (namespace `web`), `apps/desktop/src/i18n/coreErrors.ts` (if a new error text needs
  it), `apps/desktop/src/demo/fixture.json` (demo data).
- **What to build.** The blocks and strings of F.8. The notice with its tick before the switch.
  The request card with the code. Vendor names only in the two help lists, as plain text.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run WebChatsPanel i18n vi-render`: the
  switch is disabled until the tick; the policy note shows when managed; Revoke calls the RPC;
  every `web.*` key exists in both languages. A screenshot in the PR. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** W07.
- **Files shared with.** `en.ts`, `vi.ts` (I18N), `ConnectionsView.tsx`.

##### W09 — Security tests (another agent)

- **Goal.** An agent that did not write W03, W06 or W07 tries to break them.
- **Files.** New `apps/core/test/webConnectorSecurity.test.ts`. Fixes go to the owning task's
  files in a separate PR.
- **What to build.** Tests for every row of F.7 that code can check: a leaked address gives
  nothing but metadata and 401; a redirect URI outside the list; a code for another client; a
  replayed refresh token; a token on the UI listener and a UI token on this listener; a `Host`
  of another name; a body over 1 MB; a tool outside the sets called by its exact id; a path
  that leaves the project folder; a result that holds a provider key (masked); the daily limit;
  the policy turned off in the middle of a call.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run webConnectorSecurity` passes; each
  finding is a failing test first, then a fix. Then STD.
- **Size / tier.** M / opus/fable. **Depends on.** W06, W07. **Files shared with.** None.

##### W10 — Writes: Ask mode, approval, change set, `harness_status`

- **Goal.** A website can propose a change; the user decides in the Harness.
- **Files.** `apps/core/src/web/mcp.ts`, `apps/core/src/orchestrator/runner.ts`,
  `apps/core/test/webWrites.test.ts`, `apps/desktop/src/views/WebChatsPanel.tsx` (the mode
  control), `apps/desktop/src/views/PermissionCard.tsx` (the "from a website" line), `en.ts`,
  `vi.ts`.
- **What to build.** F.4.3: the mode Ask (capped by `webMode`); the approval card with Allow
  once / Deny only and no stored rule; staging on (file change set, Revit preview) for every
  web write; the 100-second wait and the "waiting" answer; `harness_status` with waiting
  requests and open change sets of this connection; phones with `approve` may answer. Revit
  write tools are listed only when review before apply is available.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run webWrites` (fake timers, the fake
  Revit add-in): Allow stages and changes no file; Deny gives a denied result; no answer in
  100 s gives the waiting text and a later Allow still stages; a stored "always allow" rule
  does not skip the card; `buildAuditLog` on the chat's events gives the call and the approval
  rows (after T01 merges; else compare events). Then STD.
- **Size / tier.** M / sonnet. **Depends on.** W07, W09; Revit writes also need T12.
- **Files shared with.** `runner.ts`: W06. `WebChatsPanel.tsx`: W08. I18N.

##### W11 — Docs sync for phase 1

- **Goal.** The docs say what was built.
- **Files.** `docs/architecture.md` (new section 9.9 "Web connector", one row in 9.2 and one
  sentence in 4.3 that the connector uses no plan credential), `docs/it-deployment.md` (the
  field and its effects), `README.md`, `CHANGELOG.md`, `roadmap/tasks.md` (status,
  Appendix F "not verified" rows from W01's note).
- **What to build.** Text only, from this appendix and the merged code. No model ids.
- **Checks.** Every file and RPC named in the docs exists (grep). Then STD.
- **Size / tier.** S / haiku. **Depends on.** W01–W09. **Files shared with.** DOCS.

##### W12 — Research note: ChatGPT Secure MCP Tunnel, IP ranges, CIMD

- **Goal.** Decide whether phase 3 gives ChatGPT users a route with no public address.
- **Files.** New `docs/web-connector-phase3.md` only.
- **What to build.** From vendor pages and one test: which plans may use a Secure MCP Tunnel;
  the licence, Windows build and admin needs of `tunnel-client`; whether it can forward to
  `http://127.0.0.1:47383/mcp`; where its runtime API key is stored (plan: Windows Credential
  Manager through the shell); OpenAI's outbound IP ranges; whether the tunnels pass the real
  caller address; what CIMD support would cost. End with a yes / no and at most three tasks.
- **Checks.** Every fact has a link and a date; "not verified" where none.
- **Size / tier.** M / sonnet. **Depends on.** W01. **Files shared with.** None.

#### F.10.3 Wave 1

**W01, W02, W04, W05** share no file and can run at the same time (W01 needs the owner). Then
W03; then W06; then W07; then W08 and W09 in parallel; W11; later W10 and W12. **Hot files:**
`runner.ts` (W06, W10), `database.ts` (W03), API / WIRE (W02, W07), I18N (W08, W10),
`WebChatsPanel.tsx` (W08, W10). Merge those PRs one at a time.

### F.11 Open questions for the owner

QW1 and QW2 are in [decisions.md](decisions.md). Suggested new text for them:

- **QW1** — Web chats: the goal is (a) to chat on claude.ai or chatgpt.com with your own plan
  and let the site use the Harness tools. T49 shows this is possible: on every Claude plan; in
  ChatGPT read tools on Pro, write tools only on Business and above; not for Gemini outside the
  US. Go ahead with W01? **Default: yes.**
- **QW2** — unchanged (open source or commercial); it now blocks only T50, not the connector.

**[DECISION NEEDED]**

| # | Question | Blocks | Recommended default |
|---|---|---|---|
| QW3 | Which public address first: Tailscale Funnel (you already use Tailscale for phones), or your own domain with Cloudflare Tunnel, or a company reverse proxy? | W01, W05 | **Tailscale Funnel**, plus the field "an address I have" |
| QW4 | Which plans will you test with? Claude: any. ChatGPT: Plus (not verified), Pro (read only) or Business (writes too) | W01 | **Claude first**; ChatGPT with the plan you have, read tools only |
| QW5 | May a website ever propose changes (phase 2), or should the connector stay read-only? | W10 | **Read-only now**; writes later, mode Ask only, never Auto-approve |
| QW6 | May a paired phone approve a website's write? (Allowing a **new website connection** stays at the PC in every case) | W10 | **Yes**, as for other approvals |
| QW7 | Which tool sets are on at first? | W02 | Knowledge, drawings and PDF, Excel, issues: **on**. Project files and Revit read: **off** until ticked |
| QW8 | The daily data limit per connection | W02 | **2,000,000 characters**, changeable in the panel |
| QW9 | Gemini: wait, or spend time on it now? | — | **Wait.** Keep the Gemini API key route; test the same address when Google opens custom apps outside the US |
| QW10 | The name in the UI | W08 | **"Web chats" / "Chat trên web"** |

### F.12 Is T50 ("Sign in with ChatGPT") still worth doing?

**Yes, but later and smaller.** The two routes do different jobs. The connector lets the
website's chat use the Harness tools; the chat, its history and its limits stay on the website.
T50 would do the opposite: a ChatGPT plan becomes a **model inside the Harness**, with the
Harness's own chats, agents, change set panels and audit. Today the Codex CLI already gives that
for open-source use, but it must be installed; T50 removes the install. It needs: QW2 answered
"open source" (commercial apps get plan use only as selected partners in a limited trial);
a client id from OpenAI's open-source registration; a **narrow change to rule 1 of 4.3** (the
Harness would run OpenAI's official OAuth flow with PKCE itself, for this vendor only); the
token in Windows Credential Manager through the shell; a provider adapter that sends "eligible
Responses API requests" with that token and lists models at run time; a remote kill switch
(rule 4), the notice (rule 5) and no unattended runs (rule 6); and the IT policy's
`cloudProviders` list must cover it. Not verified: the date and full text of the terms, the
redirect rules for a desktop app, which models and limits a plan gives
([Sign in with ChatGPT quickstart](https://developers.openai.com/siwc/quickstart), read
2026-12-07). **Recommended order:** connector phase 1 first; then T50 as a design task of its
own. Claude.ai and Gemini website sign-in inside the Harness stay **not planned**, and so does
anything that reads browser cookies or stored sign-in files.
