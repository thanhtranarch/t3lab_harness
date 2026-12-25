# Decisions

Questions for the owner, and the owner's decisions. **When one is answered, move its row to "Answered"** with the date and the
answer, and change the rows it blocks in [tasks.md](tasks.md). Full text of Q1–Q8:
[b-bim-focus.md](b-bim-focus.md), B.9.

"Open" has two tables:

- **Blocks work now**: a task waits for this answer. Only the owner, the company's IT or a vendor can give it.
- **Built on an assumption**: Claude built, or will build, on the assumption in the row. Answer only if the assumption is wrong.

The Teams questions are numbered QP1–QP5 in [p-teams.md](p-teams.md), P.7. They are written "Teams QP1" here; that is a different set from the answered Providers QP1–QP6.

## Open: blocks work now

Most urgent first. The order is Claude's judgement, not an owner decision.

| # | Question | Blocks |
|---|---|---|
| QCN4 | Who registers the T3Lab Entra app, in which tenant and with which publisher domain (a work or school account, not a personal one)? **Suggested:** the owner, in a T3Lab tenant with `t3lab.space` ([ai-one-click-connect.md](ai-one-click-connect.md), AI.9) | CN01, FS14, then CN04, CN06, CN09 |
| QCN2 | Are Teams meeting transcripts wanted? It adds two scopes to what each company's IT approves, and a Teams admin must turn a switch on. **Suggested:** start with dropping the transcript file (CN11); answer before CN01 fixes the scope list | CN01 scope list, CN12 |
| QOC1 | Go for the Store route now: take D11–D14 off hold (owner said "Store later" on 2026-12-08)? It is the only free route Microsoft documents as free of SmartScreen warnings. **Proposed:** yes, the D11 spike first ([ah-one-click-install.md](ah-one-click-install.md), AH.7) | OC08, D11–D14 |
| QOC2 | Store account: the free **Company** account needs a work email on the company domain and business papers or a D-U-N-S number (an Individual account is not for business work and cannot be converted). Which legal name is the publisher, and can the owner give these? (also QD1) | OC08, D14 |
| QOC5 | When can a clean Windows 11 PC (Smart App Control on, then off) be used for one day, and a Mac later? One session covers D04, OC07 and OC10 | OC07, OC10, D04, D11 |
| QBA1 | Will IT register an Entra app and grant admin consent for Teams channel messages? (with Teams QP1, QP2.) With the T3Lab app of Appendix AI (CN01) the question becomes smaller: IT registers nothing and presses one admin consent link ([ai-one-click-connect.md](ai-one-click-connect.md)). Never tried on a real tenant [UNVERIFIED] | The real-tenant test of BA12–BA14 (built on a fake Graph), CN04, RL06, RL13 |
| QOC4 | Pairing after install: may the Core pair by itself with the tab that started the install (one-time code made by the page), or must there always be a confirm on the PC? **Proposed:** auto-pair only for that tab, within a few minutes; every other browser gets one native "Connect?" click | OC13 |
| QOC3 | May one consent screen at first connect also install the Revit and AutoCAD add-ins (today "only on the user's click")? **Proposed:** yes, when the screen names each part and installs only for hosts found on the PC | OC14 |
| Teams QP5 | Are outgoing webhooks allowed in the company tenant? | TM07 (the owner's try in a real team; TM05, TM06 are built) |
| Teams QP1 | Can company IT register an Entra app and an Azure Bot, and allow a custom Teams app? | Teams phase C (TM08) |
| Teams QP3 | Does the company already pay for Copilot Studio? (If yes, C′ may be faster than C.) | Teams phase C (TM08) |
| Teams QP2 | Will IT grant `Sites.Selected` for one SharePoint site? | Teams phase D step 2 (TM10) |
| QRZ1 | Does Revizto's authorization server allow dynamic client registration with a loopback redirect? If not, Revizto must give T3Lab a client id. | RZ02 finds out; RZ03, RZ04 |
| QRZ2 | Is the Revizto MCP server included in every Revizto plan? | RZ03, RZ04 |
| QBA3 / QBA4 | Company Zalo Official Account (free? admin?) and whether project talks are in personal Zalo groups. **Assumed:** share / paste only (BA18) | BA19 |
| QCN5 | Is there a registered business for the Microsoft AI Cloud Partner Program (publisher verification)? **Suggested:** if not, skip CN06; the app still works after the admin link | CN06 |
| QUI1 | Middle dots: DESIGN.md:633 says no middle dots as separators, but `apps/desktop/src/views/Dots.tsx` is a shared helper for that dot and is used widely. Keep the dot and change DESIGN.md (in the design-system repo first), or keep DESIGN.md and replace dots with commas? ([ak-ui-review.md](ak-ui-review.md), AK.7). **Assumed:** no change until answered | UI15 (b) |
| QO4 | How big are your real files? Largest schedule (rows), largest drawing set (sheets), largest clash report, largest knowledge base (files, MB) ([o-rust-perf.md](o-rust-perf.md), O.8). Sent together with the O11 bench | O11 and the rows gated on it |
| QTK1 | Shared tasks: may an assigned task, with its excerpt of a colleague's mail or chat, be written to the shared team folder so the assignee sees it? Today assign is a private note on one PC ([al-tasks-assistant-switches.md](al-tasks-assistant-switches.md), AL.7). **Suggested:** not now | TK21 |
| QTK2 | Write back: may Done in Today complete the task in To Do or Planner? It needs `Tasks.ReadWrite` from each company's IT, and today's rule is "never written back". **Suggested:** not now; decide after the real-tenant test (CN04) | TK22 |
| QOC7 | Will the owner send the winget pull request (a public catalogue entry; QD5)? **Proposed:** after the first stable tag (V05) | OC09 |
| QOC6 | If the OC07 spike says go: is a second install shape (light Core, no tray, beta) worth its test and update cost? **Proposed:** yes as beta, only if the Store route is no-go or slow | OC11, OC12 |

## Open: built on an assumption, confirm when you can

Nothing here stops work. The second column says what was built, or what waits, on the assumption.

| # | Question and assumption | Built or waiting on it |
|---|---|---|
| QBA6 | Which PM apps are really used (at most two for phase 3)? **Default in AB.12:** Revizto + Excel | BA22, BA24, BA25 are built (MCP mapping, ACC / Docs, Planner / To Do on a fake Graph); BA23 waits for RZ02 |
| QBA13 | Who may see each teammate's tasks in the team view, and are nudges fine? **Assumed:** all channel members, workload only, no scoring | BA37, BA38 built |
| QBA14 | WhatsApp groups for site talk? A company WhatsApp Business number? **Assumed:** share / export only (W1) | BA40 built |
| QLM1 / QLM2 | Real laptops (RAM, GPU) and Revit RAM in daily use. **Assumed until answered:** 32 GB, no discrete GPU, Revit uses 12 GB | LM04 advice built; LM02 (measure on real laptops) waits for the owner |
| QBK1 | Has the company bought ISO 19650 (parts, English or TCVN)? **Assumed:** no; we ship only our own checklists | BK12 built |
| QBK2 | 2–3 real BEPs or naming documents (a request for material). **Assumed:** ISO 19650 / UK fields as the default template | BK10, BK11 built |
| QBK3 | Most used Vietnamese documents and a Vietnamese reviewer (a request for material and a person). No assumption: the Vietnam pack is a draft | BK17 built as a draft |
| QBK4 | Who is the BIM manager who approves rule packs? **Assumed:** the owner, until a name is given | BK07, BK19 built |
| QBK6 | Model Checker XML check sets in use, if any (a request for material). No assumption is written down | BK16 built |
| QBK7 | 2–3 sample models per discipline (one clean, one with known problems): a request for material | BK19 built; BK06 waits for the Revit side |
| QBK8 | Do clients ask for IDS, COBie or a classification? **Assumed:** IDS first | BK14, BK15 built |
| Teams QP4 | Should approvals ever be allowed inside Teams, or always in Harness? **Default:** always in Harness | Nothing waits |
| QBH1 | Must a recipe show its preview on its first run in each document, even when the chat is in Auto-approve? ([y-bim-harness.md](y-bim-harness.md), Y.5). No assumption is written down | BH04 built; what it does on a first run was not re-checked [UNVERIFIED] |
| QBH7 | Should recipes go in the Team sync folder, or stay per machine first? **Proposed:** per machine first, share once BH03–BH04 run well | Sharing recipes (not started) |
| QCF2 | Keep `X-Robots-Tag: noindex` on the product site, or let search engines index the site at `/`? ([r-cloudflare-web.md](r-cloudflare-web.md), R.4). **Assumed:** keep `noindex` | Built: the Worker sends `noindex` (`apps/desktop/cloudflare/routes.mjs`) |
| QCF3 | Builds by Cloudflare (Workers Builds, no secret in GitHub) or by GitHub Actions with `wrangler-action` (needs an API token secret)? **Assumed:** Workers Builds | CF05 is ✅ (the owner connected the repository); which build runs today is [UNVERIFIED] |
| QHX2 | Harness²: which model writes the candidates, the local model only, or also an API model you pick? ([ac-harness2.md](ac-harness2.md), AC.7). **Assumed:** local model only; an API model is optional, with a cost cap | Phase 1 built (HX01–HX05, HX07) |
| QHX3 | Harness²: may a bundle change skills and memories, or only instructions and tool guidance? **Assumed:** instructions and tool guidance only in phase 1 | Phase 1 built |
| QHX5 | Harness²: share library entries with the team (HX10)? **Assumed:** later, after HX11 | HX10 waits for the HX11 numbers |
| QMR3 | One MCP server: make the short tool list the default? ([ag-one-mcp-repo.md](ag-one-mcp-repo.md)). **Assumed:** only if the evals of MR07 hold | MR07 (not started) |
| QHA1 | Host descriptor: may a newer installed descriptor raise the wire protocol range beyond `addins.lock.json`, or only within it? ([u-host-adapter.md](u-host-adapter.md)). **As built:** HA02 keeps the lock | HA02 built |
| QRL1 | Roles ([aj-roles.md](aj-roles.md), AJ.13): are the five role names right (Owner, Lead, Member, Viewer, Agent; Chủ / Trưởng nhóm / Thành viên / Xem), and who is the Owner? **Assumed:** yes; the BIM manager, one or two people | RL03, RL10 (not started) |
| QRL2 | Roles: may a Member apply a change on the own PC without a Lead? **Assumed:** yes, as today (`applyNeeds: "self"`) | RL05, RL07 (not started) |
| QRL3 | Roles: is "Ask lead" (a Lead approves another PC's change set through the team folder) wanted at all? It adds clicks. **Assumed:** not now | RL09 is built only on a yes |
| QRL4 | Roles: may the activity list ("who did what") be exported to the shared team folder? **Assumed:** no by default; each Owner turns it on | RL11 (export part) |
| QFT1 | Features and roles ([al-tasks-assistant-switches.md](al-tasks-assistant-switches.md), AL.7): which role may turn on which feature, and may the Owner turn a feature off for the whole team? **Assumed:** a Viewer cannot turn on desktop control, web chats, external agents, Builder tools, agent teams or team sync, and only reads cards; a Member works on cards; a Lead assigns, nudges and changes sources; the Owner may keep a team-wide off list | FT12 (not started); the `minRole` values of FT01 |
| QFT2 | Features: keep today's behaviour as the default of every switch, or a lean first run (agent teams, batch and Improve off for a new BIM user)? **Assumed:** keep today's behaviour | FT01 (not started) |
| QFT3 | Features: the four Labs items (A2A agents, group chat, router, vector map) as four switches, or one "Advanced" switch? **Assumed:** four switches in one group | FT09 (not started) |
| QCN1 | Allow personal Microsoft accounts (Outlook.com: mail and calendar only, no admin, no Teams)? **Assumed:** no, company accounts only ([ai-one-click-connect.md](ai-one-click-connect.md)) | CN13 is built only on a yes; registration type in CN01 |
| QCN3 | Do project teams use Zoom or Google Meet? **Assumed:** no; nothing is built for them | CN14 is built only on a yes |
| QO12 | **PROPOSED, not decided** (Rattle): not usable for the Harness. Its [README](https://github.com/anthropics/rattle) says x86-64 Linux only, research preview, not maintained, not for production ([o-rust-perf.md](o-rust-perf.md), O.10.2). Confirm? **Assumed:** yes | O23 |
| QO12 | **PROPOSED, not decided** (Bun): not now; check again only if the start time of Node becomes a real complaint ([o-rust-perf.md](o-rust-perf.md), O.10.3). Confirm? **Assumed:** yes | O23 |

## Answered

| # | Question | Answer | Date |
|---|---|---|---|
| QMR6 | Change `t3lab-revit-api` (MCP Control) for the move to the one repository `t3lab_mcp`? | **Owner: no.** MCP Control stays as it is; no change there for the move | 2026-12-24 |
| QMR5 | Must a user have the Harness to install a T3Lab MCP? | **Owner: no.** The T3Lab MCPs must install without the Harness. Done in `t3lab_mcp` 1.3.0: one PowerShell line installs every MCP (MR03, MR05; Appendix AG) | 2026-12-24 |
| QX7 | When is the README updated? | **Owner: always update the README**, with each change that touches what it says | 2026-12-23 |
| QCX9 | In a message to several agents, does the agent with the pencil (the one allowed to edit) ask before its own edits in Auto? | **Owner: no, it keeps full access.** Edits made with its own tools go straight to the project; asking first was offered and declined. This covers only the pencil agent: a read-only agent cannot edit, and parallel or subagent runs stage their writes for review (#218–#224) | 2026-12-23 |
| QX6 | How does work land: one PR, or one per wave? | **Owner: one branch and one draft PR per wave.** Claude may create and push `claude/...` branches. Claude does not merge; the owner reviews and merges each PR. Replaces QX2 ("one PR") | 2026-12-22 |
| QDC1 | Desktop control: build DC06–DC08 now? | **Owner: no.** DC06–DC08 wait until the owner has tried DC05 on a real Windows PC | 2026-12-22 |
| QHX4 | Harness²: spend the half-day WSL spike on `harness2-demo` first? | Not done: it needs the Harness² repository, and the paper's prompts were enough (Claude; [ac-harness2.md](ac-harness2.md), AC.8) | 2026-12-22 |
| QBA12 | Assistant cloud part (AB.2.2): may a team turn on the Cloudflare part (free plan, excerpts only, 90 days)? Who decides for a project? | Dropped with BA30: the assistant lives inside the Harness tabs and has no cloud part (owner, see QBA2) | 2026-12-17 |
| QCF1 | Web: your own domain on Cloudflare, or the free `*.workers.dev` address? | **Own domain**, `harness.t3lab.space` (CF06 ✅) ([r-cloudflare-web.md](r-cloudflare-web.md), R.4) | 2026-12-09 |
| QMR1 | Create the public repository `t3lab_mcp` for the five MCPs, and freeze the five old ones during the move? | **Owner: yes to the repository**, created it and asked to combine the five in it. Freeze: yes; after v1.3.0 is published each old repository gets one last release (MR04), so that installed 1.2.4 copies find the update (Claude, the owner left it to Claude). | 2026-12-24 |
| QMR2 | One version number for all five hosts? | Yes, from 1.3.0 (Claude, the owner left the open choices to Claude) | 2026-12-24 |
| QMR4 | License of `t3lab_mcp`? | MIT for the whole repository, as Revit had; libraries in the zips keep their own (Claude, the owner left it to Claude) | 2026-12-24 |
| QHX1 | Harness² (Appendix AC): go for phase 1 (HX01–HX05, HX07, HX11)? | **Owner: yes, phase 1**, built and tested with fake models. Stop before HX11's paid runs on real models. | 2026-12-22 |
| QBA2 | Project assistant: separate app or inside the Harness? | **Owner (2026-12-17): inside the Harness tabs, with the company Microsoft 365 account; no separate app** (replaces the 2026-12-12 answer "its own app, PWA first, with a Harness bridge"); see AB.2.11. Phone pairing with the same account, PC confirms (way B, BA45) | 2026-12-17 |
| QBA11 | Same repo? A relay if ever needed? | Same repo; the user's own tunnel first; a Cloudflare Worker (free plan, owner's account) only if a source cannot work through the tunnel (Claude, owner's full authority) | 2026-12-12 |
| QBA5 | Read private Teams chats? | Channels only by default; pinned chats only when the user turns them on (BA21) (Claude, owner's full authority) | 2026-12-12 |
| QBA7 | Read Planner? | Read-only is allowed; no Planner sync or write (Claude, owner's full authority) | 2026-12-12 |
| QBA8 | Keep excerpts how long; cloud model? | 90 days on the PC; a cloud model sees them only with the user's consent per source (Claude, owner's full authority) | 2026-12-12 |
| QBA9 | Default order of work, who sets zones? | STR → ARC → MEP → fit-out as the default, editable per project; the BIM coordinator sets zones and milestones (Claude, owner's full authority) | 2026-12-12 |
| QBA10 | Cards shared or personal? | Personal per PC first; sharing through Team sync later (Claude, owner's full authority) | 2026-12-12 |
| QLM3 | Use approved chat runs as training data? | Yes, per-user opt-in (off by default), scrubbed, export stays on a T3Lab machine (Claude, owner's full authority) | 2026-12-12 |
| QLM4 | Licence policy for local models? | Apache-2.0 and MIT only; Gemma / Llama custom terms not used for now (Claude, owner's full authority) | 2026-12-12 |
| QLM5 | Distil from paid cloud models? | No, until each provider's terms are read and allow it; train only on runs a person approved (Claude, owner's full authority) | 2026-12-12 |
| QLM6 | Install Ollama for the user? | No extra app by default (built-in runtime, Q.4.1); Ollama only when already installed, plus a link (Claude, owner's full authority) | 2026-12-12 |
| QLM7 | Scrubbed data to a free cloud GPU? | No company data on a cloud GPU; train on a T3Lab machine; Colab only with synthetic or public data (Claude, owner's full authority) | 2026-12-12 |
| QLM8 | Local only or hybrid? | Hybrid, with a per-project "local only" switch (Claude, owner's full authority) | 2026-12-12 |
| QLM9 | Where do model packs come from? | Each model's official Hugging Face repository at a pinned commit, plus import from the Team sync folder (Claude, owner's full authority) | 2026-12-12 |
| QLM10 | Start packs automatically at first run? | Starter starts at once when the user picks Local or Both; Standard asks once (Claude, owner's full authority) | 2026-12-12 |
| QLM11 | Voice commands (speech slot)? | Not now; the slot stays empty (Claude, owner's full authority) | 2026-12-12 |
| QLM12 | Learning review on by default with a local helper? Who reviews team skills? | On by default when a free local helper exists (proposals still need a person); one lead per team reviews shared skills (Claude, owner's full authority) | 2026-12-12 |
| QO9 | Office server (the one place for Go)? | No server, so no Go; packs from Hugging Face or the shared folder (Claude, owner's full authority) | 2026-12-12 |
| QO10 | Local model host: Python worker or Rust shell? | Python worker (LM15) first; switch only if the O17 spike clearly wins (Claude, owner's full authority) | 2026-12-12 |
| QO11 | Scan-to-BIM as a Harness feature? | Not now; O19 stays gated (Claude, owner's full authority) | 2026-12-12 |
| QBK5 | Who sees the health score? | The project team, per model; never per person, never a ranking (Claude, owner's full authority) | 2026-12-12 |
| QBK9 | Pack updates from the Internet? | Yes, from GitHub release files, and from the Team sync folder; IT policy can pin a version (Claude, owner's full authority) | 2026-12-12 |
| QCX1 | Compare card: columns or tabs? | Tabs only (keeps QN15) (Claude, owner's full authority) | 2026-12-12 |
| QCX2 | Several agents = lanes in one thread? | Yes (Claude, owner's full authority) | 2026-12-12 |
| QCX3 | Agent set per chat or per message? | Per chat; `@name` adds an agent for one message (Claude, owner's full authority) | 2026-12-12 |
| QCX4 | Most agents per message? | 4 (Claude, owner's full authority) | 2026-12-12 |
| QCX5 | New IT policy field? | No; reuse `agentTeamMaxParallel` (Claude, owner's full authority) | 2026-12-12 |
| QCX6 | Who picks the Compare winner? | The user; a judge agent only when the user asks (Claude, owner's full authority) | 2026-12-12 |
| QCX7 | Two different local models in one message? | Refuse, with a clear message, until the slot manager (LM19) exists (Claude, owner's full authority) | 2026-12-12 |
| QCX8 | Old /pipeline /parallel /group dialogs? | Remove the dialogs once the agent bar ships; keep the commands; no Vietnamese aliases (Claude, owner's full authority) | 2026-12-12 |
| QBH2 | Who saves a recipe? | Only the user, with "Save as recipe"; the agent never saves one (combined list, question 16) | 2026-12-11 |
| QBH3 | `build_family_from_spec`: one large tool or 5–6 small ones? | One large tool (question 18) | 2026-12-11 |
| QBH4 | Where do new .rfa files go? | `<project>/families/` (question 18) | 2026-12-11 |
| QBH5 | Where does the maker's spec come from? | A PDF datasheet first; web search through a search MCP server (question 18) | 2026-12-11 |
| QBH6 | Which family category first? | Plumbing Fixtures (question 18) | 2026-12-11 |
| QD9 | Store package version: the Store forbids a first number of 0. Use `<major+1>.<minor>.<patch>.0` for ever? | Yes (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QA7 | Artifacts: an `html` artifact with scripts on can send data out over WebRTC (STUN/TURN); CSP cannot stop it (found in A04) | "Run scripts in HTML artifacts" is **off by default**; turning it on shows a warning that the page can send data out; a best-effort script removes the WebRTC objects (A08). Revisit if WebView2 offers a WebRTC switch (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QX2 | One PR or many? | **One PR** (replaced on 2026-12-22 by QX6: one draft PR per wave). On 2026-12-08 the owner asked to combine every open draft PR into one. All task branches are merged into `claude/admiring-euler-cc4xux` and land through [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63). The other draft PRs are closed as superseded; their branches stay. New tasks are merged into the same branch instead of opening new PRs. Add-in repos keep their own PRs (they are other repositories) | 2026-12-08 |
| QX3 | Build the MSIX pieces before the Windows spike? | **Yes.** On 2026-12-08 the owner asked to build every roadmap task first and test later. D12 and D13 are built now with the recommended defaults of G.8 (marked `[ASSUMPTION]` where D11 must confirm); D11 (the spike on Windows), D14 (Store) and D10 (docs after D14) follow. If D11 says no-go, D12 and D13 stay unused. | 2026-12-08 |
| QX4 | Build T50 before the open-source release? | **Yes, switched off.** Same request as QX3. The code is built and tested, but it stays off until the owner registers the app with OpenAI and puts in the client id (after the open-source release, QW2). No client id ships in the repo. | 2026-12-08 |
| QX5 | Bring GitHub Actions CI back? | **Yes, Linux and Windows.** Owner request 2026-12-08 ("build CI"). `ci.yml` runs the Linux checks and an unsigned Windows build (setup exe, MSI, portable zip as a run artifact) on pull requests, including drafts, and on main. GitHub-hosted runners within the free minutes; no paid runners (QX1). Release workflows stay removed: releases are still built on the release PC (2026-12-02 decision). | 2026-12-08 |
| QX1 | Code signing and paid services? | **No code signing and no money for anything.** T3Lab Harness is open source; any part that needs money is removed completely (OV certificate, signed EXE Store listing, paid signing). The owner gave Claude full authority on every other open question | 2026-12-07 |
| Q3 | When will a Revit MCP release with **review before apply** come out (`preview_token` on write tools)? v1.0.0, pinned on `main`, has only report-only `dry_run` on 7 tools. | We build review before apply ourselves: `preview_token` on the write tools of `t3lab_mcp-revit` (task R01, a PR in that repository). The owner publishes the release; the Harness installs the newest release (QM1); then T12 (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QU1 | Welcome page: import past Claude Code / Codex conversations (not only project folders)? It means reading their session files next to their sign-in files (vendor rule 2). | Default: No; projects only (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QS1 | Drawing sets: what is the office naming for view names and sheet numbers? (I.3) | Default: Defaults in I.3; every skill takes them as arguments (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QS2 | May we add section, interior elevation and callout creation to the Revit add-in (`t3lab_mcp-revit`), and in which release? | Yes. Built by us in `t3lab_mcp-revit` (S02, a PR there); released by the owner (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QW3 | Web connector: which public address first: Tailscale Funnel, own domain with Cloudflare Tunnel, or a company reverse proxy? | Tailscale Funnel (free) plus the field "an address I have" (W05 as built) (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QW4 | Web connector: which plans will you test with? (ChatGPT: Pro is read only, Business has writes, Plus not verified) | No plan is bought. Claude with the plan the owner already has first; ChatGPT read tools only with the plan the owner has. W01 still needs the owner accounts (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QP1 | Providers page: one list for model accounts and agents together, or two sections with the same layout? | Default: Two sections (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QP3 | Providers page: may it start checks by itself when it opens? | Default: No; on a click ("Check all") (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QP4 | Agent runtime: generic "program path + environment variables", or named rows per vendor program? | Default: Generic rows only (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QP5 | Do you need plan limits or "credits left" on the providers page? | Default: No (vendor rule 2); we show our own run and token numbers (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QD1 | Publisher shown to users: the company (legal name) or you as an individual? | Dropped by QX1 (no signing) | 2026-12-07 |
| QD2 | Budget per year for code signing? | Dropped by QX1: budget is zero | 2026-12-07 |
| QD3 | Signing key on a USB token at the release PC, or the CA's cloud signing? | Dropped by QX1 (no signing) | 2026-12-07 |
| QD4 | List the app in the Microsoft Store? | Only the free route: MSIX through the Store, which Microsoft signs (D09 design first). The EXE listing needs our own signature, so D06 is dropped. Store account only if it is free [ASSUMPTION: free for individual developers; check before D07] (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QD5 | May the installer be listed in winget (public) while the repository is private? | Yes: winget for unsigned releases (free). Risk: the antivirus scan may refuse an unsigned file (decided by Claude under the owner's full delegation) | 2026-12-07 |
| Q1 | "Teams + tasks": is a Microsoft Teams channel webhook enough at first? Where do tasks live? | Teams channel webhook (free) first; tasks are Harness issues with Excel and BCF export. [ASSUMPTION: Office 365 connector webhooks are being replaced by Workflows webhooks; T23 supports the Workflows URL] (decided by Claude under the owner's full delegation) | 2026-12-07 |
| Q7 | Which programs does each team use, which versions, which first? | Default: ARC → Revit, Archicad, SketchUp, AutoCAD; CnS → Revit, Tekla, AutoCAD; MEP → Revit, AutoCAD; Prefab → Tekla, Revit, AutoCAD (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QA1 | Artifacts: may `html` artifacts run model-written JavaScript inside the sandbox? | Default: Yes, with a Settings switch (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QA2 | Artifacts: should the tools ask before making an artifact? | Default: No, in every mode; a deny rule still works (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QA3 | Artifacts: is Mermaid worth about 3 MB more in the installer? | Default: Yes, loaded only when a diagram is shown (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QA4 | Artifacts: per chat, or one list per project from the start? | Default: Per chat now (project id is stored) (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QA5 | Artifacts: keep the word "Artifact" in Vietnamese? | Default: Keep "Artifact" (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QA6 | Artifacts: add Playwright as a dev-only tool to run the probe in CI? | Default: Not now; probe by hand before each release (decided by Claude under the owner's full delegation) | 2026-12-07 |
| Q2 | One Harness per PC, or one shared server? May the audit log go to the team folder? | Default: One per PC; audit stays on the PC (decided by Claude under the owner's full delegation) | 2026-12-07 |
| Q4 | Agree with the freeze list (A2A, group chat, router screen, vector map behind "Labs")? | Default: Freeze as in B.4.3 (decided by Claude under the owner's full delegation) | 2026-12-07 |
| Q5 | Are the four disciplines right? Which Revit categories and parameters does each team own? | Default: Our guesses (decided by Claude under the owner's full delegation) | 2026-12-07 |
| Q6 | Can you run `pnpm eval:bim` on one cloud and one local model, and add 10 real questions? | Local model only (free, e.g. Ollama on the owner PC); no paid cloud runs. Claude drafts the 10 questions (task T60); the owner runs the eval and checks the answers (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QW5 | May a website ever propose changes, or read-only for good? | Default: Read-only now; writes later, Ask only (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QW6 | May a paired phone approve a website's write? (A new connection is always allowed at the PC only) | Default: Yes (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QW7 | Web connector: which tool sets are on at first? | Default: Knowledge, drawings/PDF, Excel, issues on; project files and Revit read off (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QW8 | Web connector: daily data limit per connection | Default: 2,000,000 characters (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QW9 | Gemini: wait, or work on it now? | **Work on it now (owner, 2026-12-07).** The web connector supports Gemini custom apps: pre-registered client credentials made at the PC (Gemini asks for them by hand when there is no DCR), besides DCR for Claude and ChatGPT. Task W13. Still no Google sign-in (rules 1 and 9); the Gemini API key route stays | 2026-12-07 |
| QW10 | Web connector: name in the UI | Default: "Web chats" / "Chat trên web" (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QP2 | Should a model account have an on/off switch too (keep the key, hide it from the model picker)? | Default: Not now (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QP6 | Per-project provider settings (the "for project … on PC …" line)? | Default: Later, with L3; now a caption with the PC name (decided by Claude under the owner's full delegation) | 2026-12-07 |
| QD6 | Also a PowerShell one-line install for the desktop app? | **Yes, also on `/app`** (owner, 2026-12-23: Edge holds back the unsigned installer). Before: No (decided by Claude, 2026-12-07) | 2026-12-23 |
| QD7 | Is there a group legal entity in a country that Artifact Signing accepts? | Not used (paid signing, QX1) | 2026-12-07 |
| QD8 | When the repository opens: apply to SignPath Foundation (free signing for open source)? | No (QX1: no code signing at all) | 2026-12-07 |
| QM1 | Pin each T3Lab MCP to one release, or install the newest? | Install the **newest release** of each MCP repo (Revit, AutoCAD, SketchUp, Archicad, Tekla), tracked continuously; no fixed pin. Safety kept: GitHub's published SHA-256 digest, zip checks, the protocol handshake. `addins.lock.json` stays only as the offline / no-network fallback. Task T58 | 2026-12-07 |
| QL1 | Sign in to T3Lab with a Google account? | No. The app stays local with no T3Lab user accounts and no T3Lab sign-in (the assistant signs in with the company Microsoft 365 account since 2026-12-17, see QBA2). Gemini keeps using an API key (no vendor sign-in, rules 1 and 9). Revisit only if a shared server (Q2) is chosen | 2026-12-07 |
| Q3a | First releases of SketchUp, Archicad and Tekla MCP? | Released; all five T3Lab MCP are v1.0.0 (#52, #53). Q3 now asks only about review before apply | 2026-12-07 |
| QW2 | Is T3Lab Harness open source or a commercial product? | **Open source.** The repository is public, with the GPL-3.0-or-later licence (`LICENSE`, [#126](https://github.com/thanhtranarch/t3lab_harness/pull/126), merged 2026-12-09; public state checked 2026-12-24). The first answer (2026-12-07) was "opened when the product is finished; until then the repository stays private" | 2026-12-07, corrected 2026-12-24 |
| Q8 | May we plan the repository `thanhtranarch/t3lab_mcp-tekla`? | Yes: the repository exists; its catalogue entry (T37) is on `main` through #46 | 2026-12-07 |
| D1 | Push the five wave-1 code branches (T01–T05) as five draft PRs? | Yes: PRs #47–#51 | 2026-12-07 |
| QW1 | Web chats: (a) chat on claude.ai / chatgpt.com and let the site use the Harness tools (connector), or (b) pick those plans as a model inside the Harness? | (a) connector. Design in Appendix F; build W01–W12 | 2026-12-07 |
| QN1–QN14 | Agent teams open questions (n-agent-teams-plan.md NP.6) | Full delegation: all 14 recommended defaults taken (names `agent-teams.json`/`agentTeams.*`/`teamChat.*`/`planner.*`; 12 members, 4 at once, 6 max; no sub-leads; step mode forced for an external lead; native planner only; no Auto in team; phone runs, PC edits; lead change refused while working; no closing summary; no lead notice for member-chat messages; add `agentTeams` and `agentTeamMaxParallel` policy fields; Grid is its own rail view; template = five presets; removing a team keeps presets). Owner may override any | 2026-12-08 |
| QN15 | Keep the Grid view (N04b, N04d)? | No: owner removed Grid; agent teams stay (N01–N03, the shared chat subscription N04a, and the phone team view N04c with one member chat at a time). The Grid commit is reverted on the working branch | 2026-12-08 |
| QO1–QO8 | Rust for speed (o-rust-perf.md O.8) | Full delegation, defaults taken: TypeScript fixes O01–O10 first, Rust only after the Windows gate O11 (QO1); if Rust, one WASM module in the Core, no napi or sidecar (QO2); chat events use `synchronous=NORMAL` (QO3); startup JS: fix the code, keep the 175 KiB budget (QO5); Rust in CI only when O12 starts (QO6); keyword index first, embeddings in background plus O07 (QO7); no PDFium DLL in the Core, disk cache instead (QO8). QO4 (real file sizes) waits for the owner, with O11 | 2026-12-08 |
| QV1–QV5 | Install from the CLI and automatic updates (v-install-update.md V.2) | Full delegation, defaults taken (2026-12-09): GitHub Releases of this public repository host installers and `latest.json` (QV1); a release workflow on `v*` tags replaces "no release workflows" because minutes are free on a public repository (QV2); check at start and daily, on by default, background download, one click **Restart to update**, policy can turn it off (QV3); `irm …/install.ps1 \| iex` and `curl …/install.sh \| sh`, per user (QV4); owner adds the updater key and pushes the first tag (QV5) | 2026-12-09 |
| QV6 | Web app with keys on the Worker, or desktop only? (v-install-update.md V.5) | Owner: desktop only. AI keys and all work stay on the PC; the website is the site, demo, docs and the Use on desktop way in | 2026-12-17 |
| QV7 | How should "Use on desktop" work? (ws-web-shell.md) | Owner: the app is a web app at `/app` that you pin like a desktop app; it is only the shell, and Use on desktop downloads and sets up the local Core. New UI ships on deploy, updates are easy to announce. Keys and work data stay on the PC (QV6 kept for that); replaces the "desktop only" part of QV6 | 2026-12-17 |
