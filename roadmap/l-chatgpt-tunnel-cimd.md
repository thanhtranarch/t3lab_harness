# Appendix L — ChatGPT Secure MCP Tunnel, OpenAI egress ranges, CIMD (W12)

Research note for task W12 of [f-web-chats.md](f-web-chats.md). Task status is in
[tasks.md](tasks.md). Facts were read on 2026-12-07 and 2026-12-08 from vendor pages and
standards; each row has its link. Anything not on a page is marked **[ASSUMPTION]**. Context:
the web connector runs in the desktop Core, is exposed by Tailscale Funnel (QW3), and the
owner has no paid ChatGPT plan to test with (QW4 / QX1).

## L.1 Answer in short

| Topic | Is it free? | Fits Core behind Funnel? | Verdict |
|---|---|---|---|
| ChatGPT Secure MCP Tunnel | Cost **not stated** on the page; needs an OpenAI Platform organization and a ChatGPT workspace that allows custom MCP servers (Business / Enterprise / Edu in practice) | Technically yes (it forwards to `http://127.0.0.1:47383/mcp`), but it is a **second program** the user must run, Windows support is **not stated**, and our own OAuth server is **not tunneled** | **No for phases 1 and 2. Keep an optional spike (W16)**, only when someone has a Business workspace and a Platform org |
| OpenAI egress IP ranges | Free (public JSON files) | Only as an **extra layer**: Funnel does not document passing the real caller address, and OpenAI says ranges change and are not authentication | **Optional, off by default (W15)**. Never the only gate |
| CIMD (OAuth Client ID Metadata Documents) | Free (an HTTPS URL we fetch) | Yes. Claude and ChatGPT both use it when advertised; it removes the need for a ChatGPT redirect-URI allowlist | **Yes. Add to W03 and W06 now (W14)**; keep DCR as the fallback |

## L.2 ChatGPT Secure MCP Tunnel

### What it is

| Topic | What the page says | Source (read) |
|---|---|---|
| Idea | `tunnel-client` runs inside the user's network, makes **outbound** HTTPS calls to OpenAI, long-polls for queued MCP requests, forwards them to the MCP server and returns the answers. No inbound port, no public name. For private connections only; public plugin submission still needs a public https endpoint | [secure-mcp-tunnels](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) (2026-12-07) |
| Target | A local stdio command (`--mcp-command`) or an HTTP MCP URL (`--mcp-server-url`); streamed answers supported | same |
| Accounts | A Platform organization (a personal account has a personal Platform organization). The tunnel must be linked to the ChatGPT workspace that lists it; a tunnel tied only to a personal Platform org does not appear in an Enterprise / Edu workspace. The workspace admin must allow custom MCP servers. Roles: Tunnels Read + Manage to create, Read + Use to run; new roles can take 30 minutes | same |
| Plans, price | **Not stated.** No plan is named; no price. [ASSUMPTION] it needs the same plans as custom MCP servers (Business, Enterprise / Edu; Pro read only; Plus not verified, F.2.2), plus a Platform organization | same; [help 12584461](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| Limits | 600 requests per minute per tunnel and calling app; 10 MiB per envelope; 120 s from queue to final answer; 1,000 pending requests; 1,000 tunnels per workspace | same |
| Runtime key | `tunnel-client` authenticates with a **runtime API key** (`CONTROL_PLANE_API_KEY`). Ways to give it: environment variable, or `control_plane.api_key: file:/path/to/runtime.key` in the profile (file mode 0600). A separate admin key (`OPENAI_ADMIN_KEY`) is for admin commands only and must not run the daemon | [github.com/openai/tunnel-client](https://github.com/openai/tunnel-client) (2026-12-08) |
| Licence | Apache License 2.0 | same |
| Platforms | macOS (Homebrew is the supported path; downloaded ZIPs not notarized); Linux amd64 / arm64 archives and Docker images. **Windows is not listed as supported.** The README mentions Windows binary names and a bundled `cloudflared` for Windows, so builds may exist: **not verified** | same |
| Release assets | Per-platform ZIPs, SBOM, SHA256SUMS, sigstore provenance | same |
| Real caller address | **Not addressed** on the page. [ASSUMPTION] the MCP server sees `tunnel-client` (loopback), not a vendor address | secure-mcp-tunnels |
| OAuth | "OAuth discovery can pass through the tunnel, but the authorization server itself is not tunneled. If it's unreachable from the internet and the client host, OAuth can fail." | secure-mcp-tunnels |
| Auth choices in ChatGPT | OAuth, none, or mixed. A fixed key in a header is **not** offered | [custom-mcp-server](https://developers.openai.com/api/docs/guides/custom-mcp-server) (2026-12-07) |

### Does it fit our Core?

- **Forwarding:** yes. `tunnel-client` can target `http://127.0.0.1:47383/mcp` over HTTP.
- **OAuth is the problem.** Our authorization server is the same listener (F.5.2) and
  `/oauth/authorize` must be opened by the user's browser. With a tunnel there is no public
  address, so the browser cannot reach it, and the page says OAuth "can fail" in that case. Two
  ways out, both a design change: (a) run the tunnel with **no authentication** and let the
  tunnel (workspace and Platform org permissions) be the only gate, which drops our
  Allow-at-the-PC card for ChatGPT and breaks the rule of F.5; or (b) keep OAuth and also keep a
  public address, which removes the point of the tunnel. **[ASSUMPTION]** (a) could be made safe
  by asking Allow at the PC per tool call; untested.
- **Extra program.** T3Lab ships no tunnel program (F.6.1). The user installs and runs
  `tunnel-client` themselves, and its runtime key is a real secret. F.5.3 already says such a
  key goes to Windows Credential Manager through the shell; the profile's `file:` form means the
  Harness would write a 0600 file at start and delete it after, or pass the env var to a child
  process it launches. Either is new code.
- **Cost for the owner:** unknown, and there is no Business workspace to test with (QW4).
- **Windows:** **not verified.** This alone blocks a promise in phase 2.

**Decision: no.** Funnel (route A) and "an address I have" (route B) stay the only routes. Row D
of F.6.1 stays "later, only when an owner or customer has a Business workspace". W16 is the
spike that would settle it.

## L.3 OpenAI egress IP ranges

| Topic | What the page says | Source (read) |
|---|---|---|
| Files | ChatGPT integrations (plugins, connectors, GPT Actions): `https://openai.com/chatgpt-connectors.json`. Codex cloud: `https://openai.com/chatgpt-agents.json`. Format: `creationTime` and a `prefixes` array | [ip-addresses](https://developers.openai.com/api/docs/guides/ip-addresses.md) (2026-12-08) |
| Stability | "The ranges can change as OpenAI infrastructure changes"; fetch regularly and update the allowlist automatically | same |
| Not authentication | An allowlist "doesn't identify a specific user or workspace, and it doesn't replace authentication"; use mTLS to authenticate ChatGPT, OAuth 2.1 for the user | same |
| In practice | Forum posts report calls from addresses missing from the file, later refreshed; one non-staff reply calls the ranges best effort (**unverified**; only the search-result summaries were read, the threads were not opened) | [community 1372382](https://community.openai.com/t/whitelisted-openai-ips-from-chatgpt-connectors-json-but-seeing-calls-from-other-ips-when-i-call-my-app/1372382), [1368080](https://community.openai.com/t/how-stable-is-chatgpt-s-published-egress-ip-ranges-for-apps/1368080) (2026-12-08) |
| Claude's ranges | F.2.1 lists `160.79.104.0/21` and `153.61.208.0/20`; the authentication page now names only `160.79.104.0/21` | [claude auth page](https://claude.com/docs/connectors/building/authentication) (2026-12-08) |

Fit with Funnel:

- Funnel's page says the relay hides the **device's** address. It **does not describe** how the
  caller's address reaches the service or which header is set
  ([Funnel](https://tailscale.com/kb/1223/funnel), 2026-12-08). F.6.2 already carries this as
  **[ASSUMPTION] (W01)**. Without the real caller address a filter in the Core cannot work.
  The page lists "Use the PROXY protocol" as a resource but gives no detail: **not verified**.
- Funnel: beta, all plans, ports 443 / 8443 / 10000 only, bandwidth limits not configurable
  ([Funnel](https://tailscale.com/kb/1223/funnel)). Price per plan is on Tailscale's pricing
  page, which was **not read**: **[ASSUMPTION]** free on the personal plan.
- Value is low. The ranges are shared by all ChatGPT users, so they only cut random scans;
  OAuth plus "Accept new connections" do the real work. A stale file would lock out a real user.

**Decision:** an optional, off-by-default filter, built only if W01 shows a header or PROXY
address through Funnel. Never the only gate. On a failed refresh it fails **closed** with a clear
panel message and a one-click switch off.

## L.4 CIMD

| Topic | What it says | Source (read) |
|---|---|---|
| What | The client uses an HTTPS URL as its `client_id`; the URL serves a JSON document (`client_id`, `client_name`, `redirect_uris`, ...). The authorization server fetches it; no registration call | [MCP authorization 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) (2026-12-07) |
| Status | IETF draft `draft-ietf-oauth-client-id-metadata-document-03`, oauth WG, updated 2 Nov 2026, expires 6 May 2027. Not an RFC. The MCP spec cites `-00` | [datatracker](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/) (2026-12-08) |
| MCP wording | Servers and clients **SHOULD** support CIMD; DCR is **MAY** and "for backwards compatibility". Client priority: pre-registered, then CIMD (if `client_id_metadata_document_supported: true`), then DCR | MCP authorization |
| Server duties (draft) | Fetch only HTTP 200 and **never follow redirects**; `client_id` equals the URL by plain string compare; https, no userinfo, non-root path, no fragment; filter `grant_types` / `response_types`; no `client_secret` or private key in the document; read about 5 KB at most; respect cache headers with a min and max; do not cache errors; **SSRF: never fetch a URL that resolves to a special-use address (RFC 6890)**; fail closed (do not redirect back to the client) | datatracker |
| redirect_uri | Exact match against the fetched document; the server may restrict further (for example to the origin of `client_id`) | datatracker |
| Claude | Uses CIMD only when the metadata has both `client_id_metadata_document_supported: true` and `"none"` in `token_endpoint_auth_methods_supported`; else falls back to DCR. Redirect `https://claude.ai/api/mcp/auth_callback`. The page says DCR makes a new client at every fresh connection | [claude auth page](https://claude.com/docs/connectors/building/authentication) (2026-12-08) |
| ChatGPT | `client_id` is `https://chatgpt.com/oauth/client.json` when our server meets RFC 9207 (`iss` returned in every authorization response and `authorization_response_iss_parameter_supported: true`), else `https://chatgpt.com/oauth/{callback_id}/client.json`. Token auth: `none` (public PKCE) or `private_key_jwt`. Redirect: stable `https://chatgpt.com/connector_platform_oauth_redirect` (RFC 9207 case) or `https://chatgpt.com/connector/oauth/{callback_id}`; the exact URI is shown on the server's management page. Adds `resource` to authorize and token requests; needs `S256` | [OpenAI plugin auth](https://developers.openai.com/plugins/build/auth) (2026-12-08), [custom-mcp-server](https://developers.openai.com/api/docs/guides/custom-mcp-server) (2026-12-07) |
| Free? | Yes: no service, no key; only outbound fetches to the vendor's own HTTPS host | — |

### Fit with the desktop Core

- It **fixes a gap in F.5.2**: the DCR design keeps a built-in redirect list that needs
  "ChatGPT's redirect URI", and that URI is now known to vary (`connector_platform_oauth_redirect`
  vs `connector/oauth/{callback_id}`). With CIMD the redirect URIs come from the vendor's own
  document, and the Allow card can show the client's HTTPS host (`claude.ai`, `chatgpt.com`),
  better text for the user than an untrusted DCR name.
- It **removes the DCR flood** (up to 20 clients, 10-minute cleanup): a CIMD client needs no
  stored registration, only a cached copy.
- **Risk: SSRF.** The Core would fetch a URL chosen by whoever reaches `/oauth/authorize` on a
  public address. Mitigation: a **host allowlist** in code (`claude.ai`, `chatgpt.com`) on top
  of the draft's rules (https, no redirects, 5 KB cap, short timeout, no private / loopback /
  link-local address after DNS, connect to the checked address, cache one hour at most). With
  our own allowlist most of the generic CIMD SSRF surface goes away.
- Claude Code has its own CIMD (`https://claude.ai/oauth/claude-code-client-metadata`, loopback
  redirects, see the Claude page above). We do **not** accept it for the web connector: Claude
  Code uses the CLI / API key route (T49).
- **`private_key_jwt`** (Claude's `/confidential_client`, ChatGPT's JWKS) is not needed. We
  advertise only `none`, as in F.5.2. [ASSUMPTION] both vendors then pick `none`.
- **DCR stays** as the fallback; Claude falls back by itself.
- **RFC 9207 `iss`** is cheap (one parameter and one metadata flag) and gives ChatGPT the stable
  redirect URI. It must be exact, or ChatGPT rejects the response.
- **Standards risk.** The draft still moves (-03 now, the MCP spec cites -00). Parse only the
  fields we need; keep the code small.

## L.5 What to change in W03 and W06

### W03 (OAuth server and grant store)

1. `metadata(publicUrl)` adds `client_id_metadata_document_supported: true` and
   `authorization_response_iss_parameter_supported: true`; keeps `"none"` as the only token auth
   method and `["S256"]`.
2. `startAuthorize` accepts a `client_id` that is an `https://` URL (CIMD) as well as a DCR id.
   The fetch is a **function passed in** (like `selfTest` in W05), so W03 stays free of HTTP and
   tests need no network. Rules: host on the allowlist, plain-string `client_id` match, no
   redirect, 5 KB, timeout, cache (time passed in as a parameter), refuse documents with secrets,
   `redirect_uri` must be in the document and **exactly** equal.
3. The authorize redirect, success and error, carries `iss=<issuer>` (RFC 9207).
4. `web_client` gets a `kind` (`dcr` or `cimd`) and the document hash; a CIMD client does not
   count in the "20 clients" limit but does count in the "3 waiting requests" limit.
5. The Allow card shows the client's HTTPS host and the redirect host.
6. Tests: wrong `client_id` in the document, a redirect answer, a 6 KB body, a host not on the
   list, a private address after DNS, `iss` present and exact, an unlisted `redirect_uri`.

### W06 (listener)

1. Serve the metadata above.
2. Give W03 a safe fetch: https only, `redirect: "manual"`, size cap, short timeout, address
   check after DNS (RFC 6890 special-use) and connect to the checked address.
3. The limits of F.6.2 also cover the CIMD fetch (a fixed number per minute), so the listener
   cannot be used as a request cannon. The "Accept new connections" switch still gates
   `/oauth/authorize`, so no fetch happens while it is off.
4. `resource` binding (RFC 8707) stays as designed; both vendors send it.
5. Leave a hook before the bearer check for the optional range filter (W15), off by default.

W04 and W05 do not change.

## L.6 Proposed tasks

Ids W14 to W16 follow `tasks.md` (W13 is Gemini, QW9). W16 is dropped under QX1 (no paid services).

##### W14 — CIMD in the OAuth server (and RFC 9207 `iss`)

- **Goal.** Claude and ChatGPT can connect without DCR, and ChatGPT gets its stable redirect URI.
- **Files.** `apps/core/src/web/oauth.ts`, new `apps/core/src/web/cimd.ts`,
  `apps/core/test/webOauth.test.ts`, new `apps/core/test/webCimd.test.ts`; the real fetch is
  wired in `apps/core/src/web/listener.ts` (W06).
- **What to build.** L.5: W03 items 1 to 6 and W06 items 1 to 3. The allowed hosts are one
  constant. Client documents are read at run time, not copied into code.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run webCimd webOauth`: the cases of W03
  item 6; a good Claude-style and ChatGPT-style document; a cache hit needs no second fetch;
  DCR still works. Then STD.
- **Size / tier.** M / opus/fable (security-heavy: SSRF). **Depends on.** W03, W06.
- **Files shared with.** `oauth.ts` (W03), `listener.ts` (W06): merge after both.

##### W15 — Optional vendor IP range filter

- **Goal.** A user or IT can ask the listener to accept `/mcp` only from OpenAI's and
  Anthropic's published ranges.
- **Files.** New `apps/core/src/web/ranges.ts`, `apps/core/test/webRanges.test.ts`; a switch in
  the Web chats panel (W08).
- **What to build.** Parse `chatgpt-connectors.json` and Anthropic's list; refresh daily (time as
  a parameter); CIDR match; fail closed with a visible panel message. The caller address comes
  from the header or PROXY value that W01 proves for Funnel. If W01 finds none, **do not build
  this task**.
- **Checks.** `vitest run webRanges`: in range passes, out of range 403, a file older than 24 h
  warns and refuses, a malformed file keeps the last good copy. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** W01, W06. **Files shared with.** `listener.ts`.

##### W16 — Secure MCP Tunnel spike (only with a Business workspace)

- **Goal.** Decide with a real test whether route D is worth building.
- **Files.** A note only: add section L.7 to this file.
- **What to build.** With a Platform org and a Business or Enterprise workspace: does a Windows
  build of `tunnel-client` exist; does it forward to `http://127.0.0.1:47383/mcp`; does the MCP
  server see any caller address; does ChatGPT accept a no-auth tunnel server; what the plan and
  Platform org cost; how the runtime key can be held (Credential Manager plus a temporary 0600
  file, or a child-process env var).
- **Checks.** Every fact has a link or a dated test note.
- **Size / tier.** S / sonnet + owner. **Depends on.** an owner with such a workspace (a new
  answer to QW4). **Files shared with.** None.

## L.7 Open items

- ChatGPT's redirect URI, and whether our server meets RFC 9207, need one real test (W01).
- Whether Funnel can show the real caller address (W01).
- Tunnel cost, plans and Windows support (W16).
- Tailscale's pricing page was not read.
