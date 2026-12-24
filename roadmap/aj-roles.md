# Appendix AJ — Roles and sharing rights in a team

Study of 2026-12-24: how a team that uses the Harness can share rights ("chia quyền") with no paid
server. This file is the plan; no code is changed by it. Status of each card is in
[tasks.md](tasks.md) (ids RL01–RL14). Marks: `[UNVERIFIED]` = not checked on a primary source or on a
real PC or tenant; `[ASSUMPTION]` = a choice of this plan that nobody has confirmed.

## AJ.1 Verdict and the honest limit

**The honest limit.** On a PC that the user owns, a role is **governance and audit, not security**.
A user who can change the program's files can ignore any role. The repo already says this about the
policy file ([docs/it-deployment.md](../docs/it-deployment.md), "What the policy is not").
The only real locks that cost nothing are outside the app:

| Real lock | Who enforces it | State |
|---|---|---|
| Write permission of the Team folder (SharePoint library or file server) | Microsoft / Windows | Supported in Microsoft's pages for SharePoint; **not tested** on a real library, and no vendor page was found for the file-server case `[UNVERIFIED]` (AJ.3, row 12) |
| Machine policy file `%ProgramData%\T3Lab\policy.json`, which a non-admin user cannot edit | Windows | Exists today; it wins over every role |
| Microsoft sign-in (who this person is) | Microsoft | Exists today (company Microsoft 365 account) |

**The plan.**

- One roles file in the Team sync folder: `roles/roles.json`.
- "Who am I" comes from the Microsoft 365 sign-in that already exists. No new permission.
- Five roles: **Owner, Lead, Member, Viewer, Agent** (AJ.4).
- Three words for every connector and tool: **Read, Propose, Apply** (AJ.6).
- One chip in the UI, for example **Lead · MEP** (AJ.8).
- Entra app roles are an optional later source, only if IT registers the app (QBA1).

Fixed owner limits that this plan keeps: no money and no paid signing (QX1); keys and personal data
stay on the PC in the local Core, no server-side key proxy; install per user, no admin; company
Microsoft 365 account; one scope per pull request.

## AJ.2 What exists today

Repo facts were read in the study on 2026-12-24 (paths relative to the repository root). The outside
fact checker did not check them again.

| Area | What it does today | Where |
|---|---|---|
| Permission modes | A user picks Accept edits or Auto per chat; `ask` and `read-only` can only be set by IT policy. A hard list (deletes, Sync with Central, overwrite a model file, Purge) always asks | `packages/protocol/src/permissions.ts` |
| Permission rules | allow / ask / deny in `permissions.json`; card rules end after 30 days; a phone cannot store a project rule | `apps/core/src/tools/permissions.ts` |
| IT policy file | Wins over the per-user file; read again while running; a broken file fails closed | `apps/core/src/policy/policy.ts` |
| Policy fields that act like roles | `maxMode`, `teamSync: "follow"`, `externalAgents`, `extensions`, `mcpCatalog`, `assistantSources` | `docs/it-deployment.md` |
| Team sync folder | Items: skill, checks, knowledge, prices, extension. Two roles only, `follow` and `publish`, and **each PC chooses its own** | `packages/protocol/src/team.ts` |
| Author of a team item | `by` = Windows user name + PC name, a plain string. "Nothing is signed in v1." The SHA-256 only finds half-synced or hand-edited files | `packages/protocol/src/team.ts`, `apps/core/src/team/sync.ts` |
| Team learning (LM28) | A member offers a skill to `proposals/`; a "lead" is any PC set to Publish | `apps/core/src/team/learning.ts` |
| Signing code | Detached Ed25519 signature for MCP catalogue files; the built-in key list is still empty | `apps/core/src/tools/catalogSign.ts` |
| Microsoft 365 sign-in | Public client with PKCE; base scopes `openid profile offline_access User.Read`; the account has name, username, tenant id and object id | `packages/protocol/src/microsoft.ts`, `apps/core/src/microsoft/auth.ts` |
| Phone pairing | Device scopes `read` / `approve` / `send`; `approve` includes applying change sets. With a Microsoft account, the phone must be the same account as the PC | `packages/protocol/src/devices.ts`, `apps/core/src/microsoft/pairing.ts` |
| Web-chat connector | Tool sets `knowledge, drawings, excel, issues, files, revit, writes`; modes Read-only and Ask (stage only; Apply is at the PC) | `packages/protocol/src/webConnector.ts` |
| Connector trust | An MCP server with `trust: "untrusted"` makes every tool ask; `trustedReadTools` and `toolRisk` set a tool's class | `apps/core/src/tools/mcp.ts` |
| Agent teams | A lead and members; each has a free-text `role`, a brief and tool limits (`readOnly`) | `packages/protocol/src/agentTeams.ts` |
| Change sets | Every action carries `by: Actor`; a refused Apply is logged | `apps/core/src/changesets/changesets.ts` |
| Audit tables | `device_audit`, `a2a_audit`, `web_audit`, `assistant_audit`: four tables, no single "who did what" view | `apps/core/src/db/database.ts` |
| Project file | `.t3lab/project.json`: discipline, naming, CDE, checks. **No people in it** | `packages/protocol/src/projectFile.ts` |

**Gaps.**

1. A team item has no person, only a Windows user name.
2. Publish is self-chosen.
3. There is no roles file and no people per project.
4. A lead cannot approve a change set of another PC.
5. Four audit tables, none shared with the team.
6. The scope words differ per feature (risk classes, device scopes, web modes, tool sets).

## AJ.3 Facts checked (2026-12-24)

A separate checker read the vendor pages that day. "Confirmed" means the vendor page says it.
**Nothing was tested on a real tenant, SharePoint library or PC, and no code was run.**

**How others do it.**

| Tool | Fact | Lesson for us | Source |
|---|---|---|---|
| Claude Code | `managed-settings.json` in a system folder (Windows `C:\Program Files\ClaudeCode\`) has the highest precedence. Nuances: for a short list of restrictive keys a stricter value from a lower level is still used; Windows also has registry sources; the old `C:\ProgramData\ClaudeCode\` path is no longer read; the page itself says a local administrator can edit the managed source. The file route needs no paid plan | Same shape as our `policy.json`, and the same honest limit | https://code.claude.com/docs/en/managed-settings , https://code.claude.com/docs/en/settings |
| Claude Code | Server-managed settings are for Team and Enterprise plans only | Needs a paid plan, so not for us | https://code.claude.com/docs/en/server-managed-settings |
| VS Code | Policies come through Windows Registry Group Policy (ADMX); computer level beats user level. The page says policies take effect for new instances and that a running one may need a restart. It does **not** say "read at start-up only" | Our policy is read again while running. That this is better than VS Code is a fair guess, not a documented fact | https://code.visualstudio.com/docs/enterprise/policies |
| Cursor | Team rules are made in a web dashboard, on Team and Enterprise plans; the option "Enforce this rule" makes a rule required and a member cannot switch it off. **Source moved:** the Cursor link answered with a redirect to a page branded "Grok Build" with the same text. The product name must be checked again before it is quoted anywhere `[UNVERIFIED]` | A "required" mark on team items (skills, checks). Their source is a paid server; ours is the folder | https://cursor.com/docs/rules (redirects to https://docs.grok.com/build/agents-window/rules ) |
| Tailscale | The policy file is HuJSON and can live in Git; the GitOps action runs the ACL tests and updates the ACLs only if they pass | One roles file with a `tests` block, checked on load | https://tailscale.com/kb/1306/gitops-acls-github |
| GitHub CODEOWNERS | "Require review from Code Owners"; an approval from any one owner is enough. GitHub's server enforces it | Map a discipline to approvers; one approver is enough. We have no server, so it is a rule plus a record | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners |
| Obsidian | Not searched `[UNVERIFIED]` | — | — |

**Microsoft Entra and SharePoint.**

| # | Fact | Verdict | Source |
|---|---|---|---|
| 7 | `GET /me/memberOf` works with the delegated scope `User.Read`, which the Harness already asks for. Objects the app may not read come back with id and type only. Direct membership only. Extra limits: work or school accounts only; groups with hidden membership need `Member.Read.Hidden` (admin consent); nested groups need `transitiveMemberOf` | Confirmed on the page; not tested on a tenant | https://learn.microsoft.com/en-us/graph/api/user-list-memberof?view=graph-rest-1.0 |
| 8 | App roles are defined on the app registration. For an app that signs users in, the `roles` claim is in the ID token. Creating and assigning roles needs at least Cloud Application Administrator. Assignment is per tenant, so each company repeats it | Confirmed | https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-app-roles-in-apps |
| 9 | Assigning a **group** to an application needs Entra ID P1; a free tenant cannot. A JWT holds at most 200 groups (SAML 150, implicit flow 6). Assigning single **users** to app roles is not said to need P1 | Confirmed | https://learn.microsoft.com/en-us/security/zero-trust/develop/configure-tokens-group-claims-app-roles |
| 10 | `GroupMember.Read.All` (delegated) needs admin consent; so does `Group.Read.All`. Group **names** and nested groups cannot be read without IT; only ids through row 7 | Confirmed | https://learn.microsoft.com/en-us/graph/permissions-reference |
| 11 | User consent. The default is that users can consent to permissions that do not need admin consent. With the setting "verified publishers, for selected permissions", users may consent to apps from verified publishers **and to apps registered in their own tenant**, and only for permissions the admin marked as low impact. So an app that IT registers in its own tenant (QBA1) can still get user consent for low-impact permissions; an unverified multi-tenant app cannot. Microsoft recommends this setting, so expect it often | Corrected: the study's "needs admin consent in any case" was too strong | https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent |
| 12 | SharePoint allows unique permissions below a library (stop inheritance on an item); no extra licence is named. A user needs "Contribute permissions or higher" to sync "in more than read-only mode", so a read-only `roles/` folder should sync down read-only | Partly. **Not known:** what the OneDrive sync client does with a local edit in that folder, and the file-server (NTFS) case `[UNVERIFIED]` | https://learn.microsoft.com/en-us/sharepoint/understanding-permission-levels , https://support.microsoft.com/en-us/onedrive/restrictions-and-limitations-in-onedrive-and-sharepoint |

Row 12 matters most: the folder permission is the one real lock in this design, and it is still
untested. RL14 tests it on one real library before any guide calls it a lock.

One repo fact that limits the design: the Harness reads the id_token claims **without checking the
signature**, because the token comes straight from Microsoft over TLS
(`apps/core/src/microsoft/auth.ts`). That is fine for "who am I on this PC". It is not a proof that
one PC can show to another PC.

## AJ.4 The five roles

| Role | Who | Notes |
|---|---|---|
| **Owner** | The BIM manager, one or two people | Edits the roles file |
| **Lead** | One per discipline team (ARC, CnS, MEP, Prefab) | Approves and publishes for the own discipline |
| **Member** | Everyone who is signed in | The default, and what everyone is when there is no roles file |
| **Viewer** | Project manager, client side, trainee | Reads only |
| **Agent** | Anything that is not a person: AI agent, web chat, Teams question, CLI | Always under a human; never more than that human |

Vietnamese names for the chip `[ASSUMPTION]`, see QRL1: Chủ / Trưởng nhóm / Thành viên / Xem.

## AJ.5 Permission matrix

| Action | Owner | Lead | Member | Viewer | Agent |
|---|---|---|---|---|---|
| Read model, drawings, knowledge | Yes | Yes | Yes | Yes | Yes |
| Propose a change (change set) | Yes | Yes | Yes | No | Yes |
| Apply a change on the own PC | Yes | Yes | Yes (asks a Lead if the project says so) | No | Only the pencil agent, in its human's mode |
| Approve someone else's change set | Yes | Yes, own discipline | No | No | No |
| Install an add-in (Revit, AutoCAD) | Yes | Yes | Yes | No | No |
| Add a connector or MCP server | Yes | Yes | From the allowed list only | No | No |
| Edit own skills and checks | Yes | Yes | Yes | No | Proposes |
| Publish team skills, checks, prices | Yes | Yes, own discipline | Offers (LM28) | No | No |
| Read own mail / Teams source | Yes | Yes | Yes | Yes | Read, on this PC only |
| Approve from the own phone | Yes | Yes | Yes | No | No |
| Post to a Teams channel | Yes | Yes | Yes, with a click | No | No (draft only) |
| Edit the roles file, project people | Yes | Project people only | No | No | No |

Three things hold in every role:

- Nobody reads another person's mail. Keys and personal data stay on each PC.
- The IT policy wins over every role.
- Hard-list actions still ask.

## AJ.6 Read / Propose / Apply per connector

One vocabulary over what exists today:

| Word | Meaning | Maps to today |
|---|---|---|
| **Read** | Tools that only read may run | risk `read`, `trustedReadTools`, web mode Read-only, device scope `read` |
| **Propose** | Changes are staged in a change set; nothing changes until Apply | web mode Ask, staged tools, `ask` |
| **Apply** | Changes run, under the chat's mode and the hard list | Accept edits / Auto, device scope `approve` |

- Each connector row (Revit, AutoCAD, Outlook, Teams, Revizto, an MCP server, a web chat) shows one
  chip with the highest word allowed.
- The role gives the ceiling. The user can lower it, never raise it.
- Outlook and Teams sources stay Read only: the Graph scopes are read scopes
  (`packages/protocol/src/microsoft.ts`).

**Ties to Appendix AI (connectors).** The two answer different questions, and both show on the same row:

| Question | Answered by | Example |
|---|---|---|
| Can this connector be turned on here? | Appendix AI: the connector's **scope tier** (works after sign-in, or needs IT once) | A source that needs IT once stays off until IT approves it (which sources: see Appendix AI) |
| What may it do once it is on? | This appendix: Read / Propose / Apply, capped by the role | A Viewer's Revit connector is Read |

- A role never lifts a tier: a Lead still cannot read a source that IT has not approved.
- A tier never lifts a role: an approved connector on a Viewer's PC stays Read.
- Who-am-I and group ids (RL06) need only `User.Read`, the basic sign-in tier. So roles work even
  when IT has approved nothing else. This rests on the connectors study of the same day
  (basic sign-in scopes need no admin in a tenant with default settings); Appendix AI holds the
  source and the detail. Not tested on a tenant `[UNVERIFIED]`.

**Ties to the pencil-agent decision (owner, 2026-12-23).** In a message to several agents, the one
agent with the pencil keeps full access in Auto and does not ask before its own edits; readers are
refused; parallel and subagent runs ask first. This plan keeps that decision and puts one ceiling
above it:

- Role **Agent** = Read + Propose by default.
- The pencil agent in Auto gets **its human's** Apply, no more.
- On a Viewer's PC every agent is Read, the pencil agent too.
- Web chats and Teams questions are Agents; they are already read-only or stage-only.

## AJ.7 Design

**Where the role comes from.**

| Source | New permission | Admin needed | Good | Bad |
|---|---|---|---|---|
| a1. Username and object id from the sign-in, looked up in the roles file | None | No, with default tenant settings (row 11) | Works today | Roles live in our file |
| a2. Entra **group ids** from `/me/memberOf`, mapped to roles in the roles file | None (`User.Read`) | No new consent | IT manages people in groups it already has | Direct groups only; someone copies group ids into the file |
| a3. Entra **app roles** (`roles` claim in the ID token) | None | Yes: IT registers the app and assigns people; groups need P1 | IT is the source of truth | Blocked by QBA1; each company sets it up |

All three only tell **this PC** what role its user has.

**The roles file.** `<team folder>/roles/roles.json`, small and strict; an unknown field means the
file is not used (the rule of `policy.json`).

```json
{ "version": 1,
  "owners": ["owner@company.com"],
  "teams": {
    "mep": { "leads": ["lead.mep@company.com"], "groups": ["<entra group id>"] },
    "arc": { "leads": ["lead.arc@company.com"] } },
  "viewers": ["pm@company.com"],
  "default": "member",
  "tests": [{ "who": "lead.mep@company.com", "team": "mep", "is": "lead" }] }
```

- People are matched by Entra object id when known, else by username in lower case.
- Team ids are the discipline profile ids (`arc`, `cns`, `mep`, `prefab`).
- The `tests` block is checked on load (the Tailscale lesson).

**Project people.** A `people` block in `.t3lab/project.json`: `leads`, `viewers` (accounts or
group ids) and `applyNeeds: "self" | "lead"`. A project role can only **narrow** the team role.
The project file must be on the agents' protected-file list, like `policy.json` and `mcp.json`;
whether it is there today is `[UNVERIFIED]`.

**Delegation.**

| Case | Rule |
|---|---|
| Who approves a change set | Default `applyNeeds: "self"`: the modeller applies on the own PC, as today |
| `applyNeeds: "lead"` | **Ask lead** writes a small request file (summary, counts, change-set hash, no model data) to `<team folder>/approvals/`, and a Teams card when posting is on. The Lead presses Approve in their Harness; an approval file with the Lead's account and the same hash comes back; Apply turns on. It is a record, not a lock |
| Phone | A phone is the same person as the PC and gets at most that person's role. A Lead approves from the Lead's own phone, paired with the Lead's own PC |
| Not built | "The lead's phone approves on a member's PC". It would open the member's PC to another person |

## AJ.8 UI in few words

Follows [DESIGN.md](../DESIGN.md) and [Appendix AE](ae-less-text.md).

| Place | What shows |
|---|---|
| Beside the account name | One chip: **Lead · MEP**. Tooltip: "From the team file." |
| Settings → Team → **People** | A list: name, team, role menu. Only the Owner changes it; others see it read-only |
| A locked action | Stays in its place with a lock and two words, **Lead only**, and one button, **Ask lead** |
| A connector row | One chip: **Read**, **Propose** or **Apply** |
| Not signed in to Microsoft | Chip **Member** and a "Sign in" link |
| No roles file | No chip at all |
| Activity | One list "who did what": person, role, action, time, from the audit tables that exist |

## AJ.9 Rules

1. **Say what it is.** Text in the app and the guides calls roles "team rules", never "security".
   The limit of AJ.1 is written where IT reads it (RL14).
2. **Fail soft.** No file or a bad file means everyone is Member, which is today's behaviour, and
   a note says so. Failing closed would stop work when OneDrive is late.
3. **The policy wins.** A role never loosens `policy.json`, and never the hard list.
4. **Narrow only.** A project narrows the team role; a user lowers a connector's word; nothing raises.
5. **An agent is never more than its human.**
6. **Check on the other PC where we can.** A follower does not take a team item whose author is not
   a Lead or Owner in `roles.json` (RL04). This is the one check that runs on a PC other than the
   actor's, so it has real value even with no signature.
7. **Nothing leaves the PC by itself.** Roles need no server. Request and approval files hold a
   summary and a hash, no model data, no mail, no keys.
8. **No money.** No paid plan, no Entra P1 as a must, no paid signing (QX1).
9. **One card, one pull request.**

**The optional signature (RL12).** `roles.json` can be signed with the catalogue signer (Ed25519,
`<file>.sig`). The public key sits in the machine `policy.json` or is pinned on first use. Limits:
a user can replace the pinned key on the own PC; the private key is on the Owner's PC with no HSM;
a lost key means every PC pins again. It shows hand edits to honest PCs. It does not stop the owner
of a PC.

## AJ.10 Cards

| Id | What | Done when | Needs the owner |
|---|---|---|---|
| RL01 | This file and questions QRL1–QRL4 | The file and its README row exist | Answers to QRL1 and QRL2 |
| RL02 | Person in team items: `by.account` (username, object id) when signed in | New envelopes carry it; old ones still read; tests | No |
| RL03 | `roles/roles.json`: schema, loader, `tests` block, fail soft to Member | A `team.roles` RPC returns my role and why; a bad file shows a note | No |
| RL04 | Publish gate on followers: take a team item only when its author is a Lead or Owner in `roles.json` | A Member's item is listed as "not from a lead" and not applied | No |
| RL05 | Role ceiling in the Core: Viewer → read-only mode; a Member cannot Publish or add a connector off the list; Agent ≤ human | Refusals read "Lead only" / "Owner only"; the policy still wins; one test per matrix row | No |
| RL06 | Entra group ids through `/me/memberOf` (`User.Read`) as a source for `groups` | A role resolves from a group id on a real tenant | Yes: a tenant test (same blocker as BA12 / QBA1) |
| RL07 | Project people in `.t3lab/project.json` (`leads`, `viewers`, `applyNeeds`), and the file on the protected list | The project role narrows the team role; agents cannot write the file | No |
| RL08 | One chip Read / Propose / Apply per connector and per web chat, next to the scope tier of Appendix AI | Every connector row shows one chip; the role sets the ceiling | No |
| RL09 | Ask lead: request and approval records through the team folder (and a Teams card when on) | With `applyNeeds: "lead"`, Apply turns on only after a Lead's record with the same hash | Yes: QRL3 |
| RL10 | UI: role chip, Settings → Team → People, lock + "Lead only", English and Vietnamese text | Screens follow DESIGN.md; a Viewer sees no dead button without a reason | No |
| RL11 | One Activity view over the four audit tables, with person and role; optional daily export to the team folder | The Owner can read who applied or approved what, per PC | Yes: QRL4 |
| RL12 | Optional: sign `roles.json` with the catalogue signer; key in the machine policy or pinned | An unsigned or wrong-key file shows "not signed by the owner" | Yes: the owner makes and keeps the key |
| RL13 | Optional, later: Entra app roles (`roles` claim) as a source | The role comes from the ID token when IT has set app roles | Yes: QBA1 (IT registers the app) |
| RL14 | `docs/it-deployment.md` and the user guide: what roles are and are not, how to lock the `roles/` folder in SharePoint | The guide is tested on one SharePoint library, with a local edit in the read-only folder tried (AJ.3, row 12) | Yes: a SharePoint test |

## AJ.11 Order of work

| Step | Cards | Why here |
|---|---|---|
| 1 | RL01 | The decision note; no code |
| 2 | RL02, RL03 | Person and roles file: everything else reads them |
| 3 | RL04, RL05, RL10 | The first use the user sees: gate, ceiling, chip |
| 4 | RL08 | One vocabulary on the connector rows |
| 5 | RL07 | People per project |
| 6 | RL11 | Activity view |
| 7 | RL06 | Needs a real tenant |
| 8 | RL09 | Only if QRL3 is yes |
| 9 | RL12, RL13, RL14 | Optional parts and the guide. RL14's SharePoint test can run earlier, as soon as the owner has a library; until it passes, no text calls the folder a lock |

Steps 2 to 6 need no tenant and nothing from IT.

## AJ.12 Risks and what was not checked

| Risk | Answer |
|---|---|
| People read "roles" as security | Rule 1; the limit is in the guide (RL14) and in the People page |
| The folder lock does not behave as hoped in OneDrive sync | RL14 tests it first; the publish gate (RL04) works without it |
| A late or broken `roles.json` stops work | Fail soft to Member (rule 2) |
| More clicks for the modeller | `applyNeeds` is `"self"` by default; Ask lead is built only on a yes to QRL3 |
| Activity export shows who did what to the whole team | Off by default; QRL4 |

Not checked: Obsidian; the Cursor page was read through its redirect only; the behaviour of a local
edit in a read-only synced folder; the file-server case; whether `.t3lab/project.json` is on the
protected-file list; the full method list a paired device may call. No code was run and no real
Microsoft tenant was used.

## AJ.13 Questions for the owner

| # | Question | Suggested |
|---|---|---|
| QRL1 | Are the five role names right (Owner, Lead, Member, Viewer, Agent; Chủ / Trưởng nhóm / Thành viên / Xem), and who is the Owner? | Yes; the Owner is the BIM manager, one or two people |
| QRL2 | May a Member apply a change on the own PC without a Lead? | Yes, as today (`applyNeeds: "self"`) |
| QRL3 | Is "Ask lead" (a Lead approves another PC's change set, through the team folder) wanted at all? It adds clicks | Not now; build RL09 only when a project asks for it |
| QRL4 | May the activity list ("who did what") be exported to the shared team folder? | No by default; each Owner turns it on |
