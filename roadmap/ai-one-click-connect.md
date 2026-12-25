# Appendix AI — Connect Outlook, Teams, meetings and WhatsApp with one press

Owner request, 2026-12-24: connecting an outside service should be one press, "like Claude's Microsoft 365
connector", with no key and no Entra field to fill in. Two studies were made on 2026-12-24 (`main` at
`32ab542`): one read our code, one read the vendors' pages, and a separate checker read the 12 most
important outside claims again. This file is the merged result. Status of each card is in
[tasks.md](tasks.md) (ids CN01–CN14).

Marks: **[UNVERIFIED]** = not read on the vendor's own page. **[ASSUMPTION]** = our guess; a card tests it.
**Nothing in this file was tried on a real Microsoft tenant, a real Autodesk app or a real Revizto account.**

## AI.1 Verdict

**Yes, one press for the user is possible, for free. "Nobody else does anything" is not possible.**

How Claude's Microsoft 365 connector does it:

1. **Anthropic owns the app.** Two multi-tenant Entra apps registered by Anthropic. This is the only reason
   a user never types a key or an id.
2. **One Global Administrator approval per company.** "On every plan, a Microsoft Entra Global Administrator
   approves the connector for your Microsoft organization." It is done once, by a tick at sign-in or by one
   admin consent link per app.
3. **Then each user presses Connect** and signs in to Microsoft. No consent screen.

So "one click" can honestly mean this for us:

| Who | Does what | How often | Cost |
|---|---|---|---|
| The owner | Registers **one** T3Lab multi-tenant public client app in Entra (and one Autodesk app) | Once, ever | Free |
| The owner (optional) | Publisher verification, for the "verified" badge | Once | Free per Microsoft; needs a business account (AI.3.3) |
| Each company's IT | Presses **one** admin consent link | Once per company | Free |
| Each user | Presses **Connect** and picks the account | Once per PC | Free |

**No key and no Entra field for users.** No T3Lab server: the app is a public client (no secret), sign-in is
PKCE on a loopback address, the refresh token stays in the OS keychain. This is already how the Core works.

The sentence for the UI: **"Press Connect. If your company has not approved T3Lab Harness yet, send IT this
one link."**

What stays manual, because no official free route exists: personal WhatsApp and Zalo chats (share, paste or
export), and posting to Teams (a webhook address per project, [Appendix P](p-teams.md)).

## AI.2 What exists today

| Part | Fact | Where |
|---|---|---|
| Microsoft sign-in | Authorization code + PKCE, public client, redirect `http://localhost` on a free port, refresh token `T3_MS_REFRESH_TOKEN` in the keychain through the Shell | `apps/core/src/microsoft/auth.ts`, `apps/desktop/src-tauri/src/secrets.rs` |
| What the user types | The Application (client) ID and, if needed, the tenant. IT must first register an app by hand (6 steps in `docs/user/microsoft-365.md`). Or IT sets both in the policy file (FS12) | `apps/desktop/src/views/MicrosoftPanel.tsx:60-66`, `packages/protocol/src/itPolicy.ts:100-102` |
| Scopes | Read only, asked step by step: base, Outlook, Teams channels, chats, tasks. A full set-up is up to **5 browser trips** | `packages/protocol/src/microsoft.ts:22-32`, `auth.ts:352-356` |
| Refused consent | Shows the first line of Microsoft's error text. No "needs admin" case, no link for IT | `auth.ts:124, 435, 461` |
| Autodesk | Same kind of sign-in; the user types the Client ID of their own APS app; fixed callback port 47390 | `packages/protocol/src/aps.ts`, `apps/core/src/aps/auth.ts` |
| Remote MCP servers | OAuth with dynamic client registration (DCR), PKCE, loopback; nothing typed but the URL. Built for Revizto ([Appendix X](x-revizto.md)) | `apps/core/src/tools/mcpOAuth.ts` |
| Catalogue | 3 package entries and the T3Lab bridges. **No remote server with OAuth** | `apps/core/src/tools/catalog/builtin.json` |
| Meetings | Only Outlook calendar events of the next 14 days. No transcripts, recordings, Zoom or Google Meet anywhere | `apps/core/src/assistant/msGraph/calendar.ts` |
| WhatsApp, Zalo | Share, paste, and WhatsApp's "Export chat" import (BA18, BA40) | [AB.4.1, AB.4.2](ab-bim-assistant.md) |
| Tests | All against fakes (`fakeMicrosoft.ts`, `fakeAps.ts`, a fake OAuth MCP server). QBA1, RZ02 still open | [tasks.md](tasks.md) |

**Draft PR #227** (branch `claude/one-press-connect`, open, not merged) already holds cards **FS13–FS16**
([Appendix AF](af-fewer-steps.md)). This appendix does not repeat them:

| Card | What it does | What it still needs |
|---|---|---|
| FS14 | A release build carries T3Lab's own Microsoft and Autodesk app ids (`core/sign-in-apps.json`, from the repository variables `T3_MS_CLIENT_ID`, `T3_APS_CLIENT_ID`). Order: IT policy, user's own, build. One Sign in button | **The two ids do not exist yet** (CN01) |
| FS13 | T3Lab Lite row in Design apps | A try on a PC with Revit |
| FS15 | "Open in WhatsApp" (`wa.me`) on an assigned task; the person presses Send | — |
| FS16 | WhatsApp "Agents" | On hold. Rests on a third-party report only: **[UNVERIFIED]** (CN10) |

## AI.3 Facts checked (2026-12-24)

### AI.3.1 Claude's Microsoft 365 connector

| Fact | Source |
|---|---|
| Two Anthropic apps appear in the customer's tenant: "M365 MCP Client for Claude" and "M365 MCP Server for Claude" | [setup](https://claude.com/docs/connectors/microsoft/365-setup.md) |
| A Global Administrator approves once per tenant, on every plan. Link form: `https://login.microsoftonline.com/<tenant>/adminconsent?client_id=<app id>`; success shows `admin_consent=True`. On the route without a Claude account, the two service principals are created first with Graph Explorer | [setup](https://claude.com/docs/connectors/microsoft/365-setup.md), [support article](https://support.claude.com/en/articles/12542951-enabling-and-using-the-microsoft-365-connector) |
| Not approved yet: the user sees "Your Microsoft Entra admin needs to grant consent for Microsoft 365." | [setup](https://claude.com/docs/connectors/microsoft/365-setup.md) |
| All access is delegated: only what the user's own account can already read or change | [connector](https://claude.com/docs/connectors/microsoft/365.md) |
| A new permission later needs a new admin approval; reconnecting does not add it | same |
| "By default, Microsoft doesn't let apps access Teams meeting transcripts": a Teams admin must allow it | same |
| Personal accounts (Outlook.com) connect with no admin, but get only mail, calendar and OneDrive | same |
| The full scope list is only on the consent screen | **[UNVERIFIED]** |

Anthropic has a server part. We do not need one: a public client can call Microsoft Graph from the PC.

### AI.3.2 Who can consent (work or school account)

Three gates decide if a normal user can press Accept alone.

| Gate | Rule | Source |
|---|---|---|
| A. The permission | `ChannelMessage.Read.All` needs admin consent for everyone. `OnlineMeetingTranscript.Read.All`: admin consent **[UNVERIFIED]** (read on a mirror, not on Microsoft's page) | [permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference) |
| B. Risk-based step-up consent (on by default) | A newly registered multi-tenant app that is **not publisher verified** and asks for more than sign-in and profile goes to admin consent; the user sees AADSTS90094. It changes behaviour only where user consent is on. **Publisher verification removes this gate** | [step-up consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-risk-based-step-up-consent) |
| C. The tenant's user consent setting | See the next table | [consent policies](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies) (page updated 2026-12-07), [user consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent) |

| Tenant setting | Effect on our app |
|---|---|
| **"Let Microsoft manage your consent settings"** (the default for a **new** tenant) | Users may consent, **except** to a list Microsoft keeps. Today the list holds `Mail.Read`, `Calendars.Read`, `Chat.Read`, `Tasks.Read`, `OnlineMeetings.Read`, `People.Read`, `Files.Read.All`, `Sites.Read.All` and more. Only six named mail clients are exempt. The page names no exemption for verified publishers (it is an absence on the page, not a statement by Microsoft) |
| "Verified publishers, selected permissions" | Only verified publishers, and only permissions the admin marked "low impact" |
| "Allow user consent for apps" (older setting) | Users can consent to all that passes gates A and B |
| "Do not allow user consent" | Everything needs an admin |

An older tenant that chose another setting keeps it. So the rule below is for tenants on Microsoft's managed
setting, not for every tenant. When each permission joined the list is known only from a third-party blog
(**[UNVERIFIED]**); the list as it is today is confirmed.

**Result for our scopes, in a tenant on the managed setting:**

| Scope | User alone? | Why |
|---|---|---|
| `openid`, `profile`, `offline_access`, `User.Read` | **Yes** | Basic sign-in; passes gate B too |
| `Team.ReadBasic.All`, `Channel.ReadBasic.All` | Yes, **if T3Lab is publisher verified** | Not on the list; blocked by gate B while unverified |
| `Mail.Read`, `Calendars.Read`, `Chat.Read`, `Tasks.Read`, `OnlineMeetings.Read` | **No: admin once** | On Microsoft's list (gate C) |
| `ChannelMessage.Read.All` | **No: admin once** | Gate A |
| `OnlineMeetingTranscript.Read.All` | Treat as admin | Gate A **[UNVERIFIED]** |

This corrects AB.4.3, which said a user may consent alone to mail, calendar, chats and tasks. The row in
[ab-bim-assistant.md](ab-bim-assistant.md) is fixed; the code comment at `packages/protocol/src/microsoft.ts:29`
("A user may consent alone") is fixed by CN02.

### AI.3.3 Our own app registration

| Fact | Source |
|---|---|
| Registration type "Accounts in any organizational directory", platform "Mobile and desktop applications", "Allow public client flows" on. The client id is a GUID, not a secret | [reply URL rules](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url) (page updated 2026-12-18) |
| Loopback redirect: `http` is accepted and the port is ignored for `localhost`. **But** Microsoft now says `http` for localhost "should be used only during active local application development and testing", and recommends `127.0.0.1`; an `http://127.0.0.1` address cannot be typed in the portal box, only set in the manifest. Our code uses `http://localhost` today. CN01 must choose | same |
| Publisher verification is free ("Microsoft doesn't charge developers for publisher verification"). It needs: a verified Microsoft AI Cloud Partner Program account (the partner global account); the app registered with a work or school account; a publisher domain that is not `*.onmicrosoft.com` (`t3lab.space` can be it); the role Application Administrator or Cloud Application Administrator in Entra, and Partner Admin or Account Admin in Partner Center; MFA | [publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview) (updated 2026-12-05) |
| What verification buys: the badge, gate B gone, tenants on "verified publishers only" can let users in. What it does **not** buy: gate C stays | same, AI.3.2 |
| Partner Program enrolment checks email, employment and business details; a personal mailbox is refused; about 3–5 working days | [Partner Center](https://learn.microsoft.com/en-us/partner-center/verification-responses) (read through a search summary) |
| That the enrolment itself is free; that a one-person business without company papers passes; that an Entra tenant with a custom domain is free | **[UNVERIFIED]** |
| The link for IT has the same form Anthropic uses (AI.3.1). The Core knows the tenant id after the basic sign-in (`tid` claim, `auth.ts:116`), so it can build the exact link | AI.3.1 |
| That this link works for a public client with a loopback redirect, and creates the service principal by itself; the v2 form that approves only some scopes | **[UNVERIFIED]**: CN04 tests it |
| If the tenant has the admin consent workflow on, Microsoft's own prompt lets the user ask IT from the browser | [user consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent) |
| Entra accepts a client id that is a URL (CIMD, preview), but such clients get only scopes like `openid` and `User.Read` and cannot be verified. For Graph: a normal registered app | [Entra CIMD](https://learn.microsoft.com/en-us/entra/agent-id/client-id-metadata-documents) (updated 2026-12-08) |
| Signing in with the account Windows already has (WAM broker), and tenants that block device code | **[UNVERIFIED]**; not needed for the first steps |

### AI.3.4 Meetings

| Route | Official, free? | Who approves | Limits | Source |
|---|---|---|---|---|
| Calendar events with the Teams join link (`Calendars.Read`) | Yes, free | Admin once (managed setting) | Time, people, subject, body, join address. The events are read today; the join link is not used yet | AI.3.2 |
| Teams transcripts (`OnlineMeetingTranscript.Read.All`, with `OnlineMeetings.Read` to find the meeting) | Yes; Teams APIs are not metered since 25 Aug 2025 | Admin consent **[UNVERIFIED]**, **and** a tenant switch for Graph access to transcripts. Plan for the switch being **off** until an admin turns it on; when off the answer is 403 `GraphAccessToTranscriptsDisabled` | Someone must start transcription. All meeting types except live events. Not for personal accounts. The list of all transcripts covers only meetings the user organised. Can an attendee who is not the organiser read it: **[UNVERIFIED]** | [transcripts overview](https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/meeting-transcripts/overview-transcripts), [list transcripts](https://learn.microsoft.com/en-us/graph/api/onlinemeeting-list-transcripts?view=graph-rest-1.0) |
| A transcript file the user drops in (`.vtt`, `.docx` from the Teams recap) | Yes, free | **Nobody** | By hand. Whether attendees may download depends on a meeting policy **[UNVERIFIED]** | — |
| Zoom (OAuth) | API free; recordings and transcripts need a paid Zoom plan **[UNVERIFIED]** | Zoom reviews an app that other accounts use (forum report, not official) | A public client with no secret allowed? **[UNVERIFIED]** | [Zoom](https://developers.zoom.us/docs/integrations/create/) |
| Google Calendar / Meet | Verification free for "sensitive" scopes; "restricted" scopes need a paid yearly assessment | Google's review; an unverified app has a cap of 100 new users and a warning screen | Which class the calendar and Meet scopes are in: **[UNVERIFIED]** | [Google](https://support.google.com/cloud/answer/13463817), [Meet API](https://developers.google.com/workspace/meet/api/guides/overview) |

### AI.3.5 WhatsApp

| Fact | Source |
|---|---|
| No official API for a personal account | [AB.4.2](ab-bim-assistant.md) |
| `https://wa.me/<number>?text=…` and `https://wa.me/?text=…` (the user picks the contact) are official and free. The user presses Send. No group target, no reading | [WhatsApp FAQ](https://faq.whatsapp.com/5913398998672934) |
| Business Cloud API: priced per delivered message since 1 July 2025; from 1 Oct 2026 service replies are charged after 1,000 free a month per number. Without a payment method Meta still delivers inside the free tier and stops after it. It needs a public webhook that receives every message | [pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) (read through a page summary) |
| Keeping the WhatsApp Business app and adding the API ("coexistence"): only for a Solution Partner or Tech Provider; same webhook; "Group chats will not be synchronized" | [coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users) (page summary) |
| WhatsApp acts against unofficial clients and automation; the exact wording | [guidelines](https://www.whatsapp.com/legal/messaging-guidelines) **[UNVERIFIED]** (search summary) |

### AI.3.6 Remote MCP servers

| Fact | Source |
|---|---|
| MCP specification 2026-07-28: clients and authorization servers SHOULD support Client ID Metadata Documents (CIMD: the client id is an HTTPS address of a small JSON file). DCR is deprecated and stays at least twelve months. Order: registered client id, CIMD, DCR, typed details | [client registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration.md) |
| The file holds `client_id` (its own address), `client_name`, `redirect_uris` (loopback is in the spec's example), `token_endpoint_auth_method: "none"`. No secret | same |
| The client must check `iss` in the answer (RFC 9207) | [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) (**[UNVERIFIED]** by the checker) |
| Our MCP **client** does DCR only. Our MCP **server** side already accepts CIMD (W14) | `apps/core/src/tools/mcpOAuth.ts`, [Appendix L](l-chatgpt-tunnel-cimd.md) |
| A CIMD redirect must match exactly, so the loopback port must be fixed or from a short list (today it is any free port) | `mcpOAuth.ts:36` |
| Can the MCP SDK version we pin send a URL as client id? | Yes: 1.32.2 does, when the server's metadata says `client_id_metadata_document_supported` (CN07, against a fake server) |
| Revizto: DCR with a loopback redirect is unknown (QRZ1); the region addresses are behind a Revizto login | [X.4](x-revizto.md) |

## AI.4 Each service: today, target, who acts once

"Target clicks" counts what a normal user does after the one-time steps. "Today" is `main`; PR #227 is not merged.

| Service | Today's typing | Target clicks | Who must act once | Official and free? | Blocked by |
|---|---|---|---|---|---|
| **Outlook mail** | Client id (a GUID), maybe the tenant; then 2 browser trips | **Connect → pick account** (2 clicks, 0 typed) | Owner: the app (CN01). Company IT: the admin link (`Mail.Read` is on Microsoft's list) | Yes, free with the company's Microsoft 365 | CN01, FS14 (PR #227), CN02–CN04; never run on a real tenant (QBA1) |
| **Outlook calendar** | Same sign-in, same trip as mail | Same Connect, nothing more | Same link (`Calendars.Read`) | Yes, free | Same |
| **Teams chats** | Same sign-in + 1 more browser trip; tick chats | Same Connect; tick chats | Same link (`Chat.Read`) | Yes, free; a chat may be read once a day | Same; BA21 is on fake Graph |
| **Teams channels (reading)** | Same sign-in + 1 more trip; tick channels | Same Connect; tick channels | Same link (`ChannelMessage.Read.All` is admin-only by Microsoft's rule). The team and channel **list** works for the user alone once T3Lab is verified (CN06) | Yes, free; a channel may be read once a day | Same; BA14 is on fake Graph |
| **Teams posting and questions** | Paste a Workflows webhook address per project; for questions an HMAC key and a tunnel | **No change in this appendix** | A team owner makes the workflow | Yes, free | One press needs a Teams app and IT approval: TM08, QP1, QP3 ([P](p-teams.md)) |
| **Planner / To Do** | Same sign-in + 1 more trip; tick lists | Same Connect; tick lists | Same link (`Tasks.Read`) | Yes, free | Same; BA25 is on fake Graph |
| **Meetings (calendar)** | Nothing more than Outlook | Nothing more | Same link | Yes, free | Join link not used yet (CN11) |
| **Meeting transcripts** | Not built | Drop a `.vtt` / `.docx` file: 1 drag, nobody approves. Or automatic after approval: 0 clicks | For the automatic way: the same admin link with two more scopes, **and** a Teams admin turns on Graph access to transcripts | Yes, free | QCN2; CN11, CN12; a real tenant |
| **WhatsApp** | Reading: share, paste or "Export chat" file. Sending: copy and paste | Reading: the same (by hand). Sending: **1 click** "Open in WhatsApp", then Send in WhatsApp (FS15) | Nobody | The only official free route. No API for personal chats | Nothing for FS15. FS16 is [UNVERIFIED] |
| **Zalo** | Share or paste | The same (by hand) | Nobody | Share and paste: yes. Official Account API: paid, out (QX1). Bot platform: free plan, waits for a group test | QBA3 / QBA4, BA19 ([AB.4.1](ab-bim-assistant.md)) |
| **Zoom / Google Meet** | Not built | Now: drop a transcript file (CN11). A real connection: unknown | Zoom or Google must review a T3Lab app | Zoom: secret needed? [UNVERIFIED]. Google: free only if the scopes are not "restricted" [UNVERIFIED] | QCN3, then CN14 |
| **Autodesk (Docs, ACC)** | Client ID of the user's own APS app, maybe the port | **Sign in** (1 click, 0 typed) | Owner: one APS app (CN01). Each company's ACC account admin adds our Client ID under Custom Integrations (cannot be removed by us) | Yes, free | CN01, FS14; fixed port 47390 (CN09); not tried with a real APS app in this build |
| **Revizto** | Paste the region MCP address, then Sign in | Pick a region → Sign in | Revizto side: an IT lead sets it up in the Developer Portal ([X.1](x-revizto.md)) | Official; cost not confirmed (QRZ2) | RZ02, QRZ1; CN07, CN08 |
| **Other remote MCP servers** | Add by hand: id, address, tick OAuth; servers without DCR cannot sign in | Catalogue card → **Connect** → browser | Owner: nothing (one static file on our site) | Per vendor | CN07, CN08 |

**The honest limit.** In a tenant on Microsoft's managed setting there is no official way to read mail,
calendar, chats, tasks or meetings with no admin at all. This holds for Anthropic too. What we control: it is
**one link, pressed once per company**, and everything before the link (sign-in) works at once.

## AI.5 Rules

- **Fixed by the owner:** no money and no paid signing (QX1); keys, tokens and personal data stay on the PC in
  the local Core; no T3Lab server holds or passes a token; install per user, no admin rights on the PC;
  the company Microsoft 365 account.
- AE.2 and AF.2 still hold: one press never adds an AI key or opens the PC to the network.
- Official routes only. Nothing logs in as the user in WhatsApp or Zalo.
- All Microsoft scopes stay read-only. A new scope means IT approves again, so the scope list of the
  registration is set once, with care (CN01), and changed rarely.
- The basic sign-in must always work alone. A refused permission never signs the user out.
- IT keeps control: the policy file's `microsoftClientId` and `apsClientId` still win over the built-in ids.
- A static file on the site with no secret (the CIMD document) is allowed. A secret on the site is not.
- Say plainly in the UI what needs IT once and what works at once. Never show "Connected" for a source that waits for IT.
- One card, one pull request. No card claims "works with Microsoft" before CN04.

## AI.6 Routes we do not take

| Route | Why not | Source |
|---|---|---|
| Unofficial WhatsApp libraries (Baileys, whatsapp-web.js, whatsmeow) | Against WhatsApp's rules; the user's own number can be banned. Tempting because it would give one QR scan and group reading | AI.3.5, [AB.4.2](ab-bim-assistant.md) |
| WhatsApp Business Cloud API with a webhook | Needs a public server that receives every message (breaks "data stays on the PC"), partner status for coexistence, money after the free tier; sees only messages to a business number, never the team's groups | AI.3.5 |
| Meeting bots (Recall.ai and similar) | Paid: $0.50 per recorded hour plus $0.15 per hour of transcription; the audio goes to a cloud service | [Recall.ai pricing](https://recall.ai/pricing) |
| Meeting AI Insights (Copilot recap) | Needs a paid Microsoft 365 Copilot licence per user | [meeting insights](https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/meeting-transcripts/meeting-insights) |
| Microsoft Work IQ MCP server | An admin must enable Work IQ; all three permissions need admin consent; Work IQ API use is billed in Copilot Credits (0.1 per Tool API call; a price per MCP call is not published); no CIMD yet, so an Entra app is needed anyway. A company that already pays for Copilot can add it as an ordinary MCP server | [overview](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/mcp/overview), [permissions](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/permissions) |
| A T3Lab server that keeps a client secret or passes tokens (token proxy) | Fixed owner rule: keys and data stay on the PC. Not needed: a public client with PKCE calls Graph directly | AI.5 |
| Entra CIMD for Microsoft Graph | Such clients get only `openid` and `User.Read`, and cannot be publisher verified | AI.3.3 |
| Each company registers its own Entra app (today's way) as the main way | It is the "key Entra" pain. It stays as an option for IT (policy file, FS12) | AI.2 |

## AI.7 Cards

In build order. FS13–FS16 are in PR #227 and are not repeated.

| Id | What | Done when | Needs the owner |
|---|---|---|---|
| CN01 | **Owner: register the two T3Lab apps.** Entra: "T3Lab Harness", multi-tenant, Mobile and desktop, public client flows on, publisher domain `t3lab.space`, every read scope of AI.3.2 listed (the two meeting scopes only if QCN2 is yes). Loopback: choose `http://localhost` or `http://127.0.0.1` (AI.3.3); `127.0.0.1` needs the manifest and a small change to the redirect in `auth.ts:18`. APS: one public app with callback `http://127.0.0.1:47390/aps/callback` | Both ids are set as `T3_MS_CLIENT_ID` and `T3_APS_CLIENT_ID`; a build of PR #227 shows one Sign in button with no field | **Yes**: a free Entra tenant with a work account, DNS for `t3lab.space`, an Autodesk account (QCN4) |
| CN02 | **One Connect, true labels.** First sign-in asks the basic scopes only; then one request for all read scopes of the sources. Each source says "works after sign-in" or "needs your IT once". The comment at `microsoft.ts:29` and `docs/user/microsoft-365.md` say what AI.3.2 says | In an approved tenant (fake authority) a new user reaches Outlook, chats and tasks with at most 2 browser trips, not 5. [ASSUMPTION]: one mixed request can be made to pass in one trip; CN04 measures it | No |
| CN03 | **"Ask IT" card.** When Microsoft answers AADSTS65001, AADSTS90094 or `consent_required`: show which sources wait, **Copy link for IT** (built from the tenant id and the client id), a ready message in English and Vietnamese, and **Check again** | Tests with the fake authority: the card shows, the basic sign-in stays, Check again connects after approval | No |
| CN04 | **Owner test on a real tenant.** Sign in; open the admin link as an admin; then mail, calendar, chats, To Do / Planner, Teams channels | A written result per scope in this file; BA14, BA21, BA25 leave "fake Graph"; QBA1 is answered; the [UNVERIFIED] rows of AI.3.3 about the link are settled | **Yes**: a work account and a Global Administrator of that company |
| CN05 | **IT page: approve T3Lab Harness in one step.** In `docs/it-deployment.md`: the link, each permission with its reason, how to limit to a group ("Assignment required"), how to revoke, the transcript switch as "an admin must turn it on", and that tokens stay on the user's PC | The page exists and the "Ask IT" message links to it | No |
| CN06 | **Owner: publisher verification** | The consent screen shows the verified badge for the CN01 app | **Yes**: a Partner Program account with business details (QCN5). Without it everything still works after the admin link; only the Teams list before approval is lost |
| CN07 | **MCP client: CIMD first, DCR second, typed id last.** A static `client.json` on `harness.t3lab.space`; loopback port from a short fixed list; `iss` checked. First step: check that the pinned SDK can send a URL client id | A fake server without DCR signs in in `mcpOAuth.test.ts`; a DCR server still works | No |
| CN08 | **Catalogue entries for remote MCP servers with OAuth** (`url` kind, `oauth: true`); Revizto with a region picker | A catalogue card connects with Connect → browser → signed in, nothing typed | The Revizto region addresses (RZ02) |
| CN09 | **Autodesk: busy port and empty hubs.** Try a short list of callback ports; when the hub list is empty, show "ask your ACC admin" with the Client ID to add | A busy port 47390 no longer blocks; the text shows. [UNVERIFIED]: an APS public app accepts several callbacks | Add the extra callbacks to the APS app |
| CN10 | **WhatsApp and Zalo rows in Connections.** One row each: one sentence on what is possible, and the share / paste / export buttons. Read Meta's own manual on "WhatsApp Agents" before any FS16 code | The rows exist; FS16 has an official source or is closed. **Note 2026-12-24:** rows built (Connections → WhatsApp, Zalo). The "WhatsApp Agents" claim has no primary source (third-party report only): nothing was built on it, and FS16 stays on hold | The manual FS16 names, if the owner has it |
| CN11 | **Meetings without approval.** Join link and organiser from calendar events on the card; drop a transcript file (`.vtt`, `.docx`) from Teams, Zoom or Meet | A dropped transcript becomes cards with speaker, time and a link to the meeting | No |
| CN12 | **Teams transcripts through Graph**, after QCN2. Two more scopes in the registration (IT approves again). A tenant with the switch off shows one clear line, not an error | Fake Graph tests; then a real tenant result | **Yes**: QCN2; a Teams admin for the test |
| CN13 | **Personal Microsoft accounts**, after QCN1. Registration type "and personal accounts", authority `common`; the panel says what a personal account cannot do (no Teams, no transcripts) | A personal account reads mail and calendar on the fake authority | **Yes**: QCN1 |
| CN14 | **Zoom / Google Meet facts**, after QCN3. Research only: can Zoom work as a public client with no secret; which class Google's scopes are in; review time | A facts table in this file with a go or no-go | **Yes**: QCN3 |

Order: CN01 → (merge PR #227) → CN02 → CN03 → CN04 → CN05 → CN06 (waits on Microsoft, can run beside) →
CN07 → CN08 → CN09 → CN10 → CN11 → CN12–CN14 when the owner answers.

## AI.8 Risks

| Risk | Answer |
|---|---|
| Nothing has run against real Microsoft, Autodesk (this build) or Revizto | CN04 comes before any more Microsoft features; RZ02 before CN08's Revizto card |
| Microsoft changes its managed list again | The UI reads the real answer of each request (CN03); it does not keep a fixed list of what needs IT |
| The scope list changes after companies approved it | Every company's IT must approve again. Set the list once in CN01, with QCN2 answered first |
| The owner cannot pass the Partner Program check | The app still works after the admin link (AI.3.3). CN06 is optional |
| One T3Lab app id for every company | IT can limit it to a group, revoke it, or use its own app through the policy file |

## AI.9 Questions for the owner

| # | Question | Suggested |
|---|---|---|
| QCN1 | Allow personal Microsoft accounts (Outlook.com: mail and calendar only, no admin needed, no Teams)? | No for now; company accounts only, as the owner rule says. It also changes the registration type |
| QCN2 | Are Teams meeting transcripts wanted? It adds two scopes to what IT approves, and a Teams admin must turn a switch on | Start with "drop the transcript file" (CN11); decide before CN01 fixes the scope list |
| QCN3 | Do project teams use Zoom or Google Meet? | If not, nothing is built for them |
| QCN4 | Who registers the T3Lab Entra app, in which tenant and with which publisher domain? It must be a work or school account, not a personal one | The owner, in a T3Lab tenant with `t3lab.space` |
| QCN5 | Is there a registered business for the Partner Program (publisher verification, CN06)? | If not, skip CN06 |

QBA1 (will IT register an Entra app and grant consent?) becomes smaller with this plan: IT no longer registers
anything; it presses one link. QBA14, QRZ1 and QRZ2 stay as they are.
