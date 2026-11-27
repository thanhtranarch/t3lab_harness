# Review: T3 Code — what T3Lab Harness should learn from it

| | |
|---|---|
| Date | 2026-11-26 |
| Reviewed | T3 Code by T3 Tools, Inc. (`pingdotgg/t3code`, branch `main`, server package version 0.1.12) |
| Method | Read the README, the user docs and the internal docs in the repo, the package manifests, and the vendors' policy pages. I did **not** run T3 Code and did **not** read its source files line by line. |
| Result | We take **ideas and test methods**, not code. Changes to our plan are in `architecture.md` (sections 4.1, 4.3, 4.5, 4.6, 5.5, 5.6, 5.8, 9.6, 9.7, 11, 12.2, 13, Appendix B). |

Labels: **[READ]** = I read it on the page named in section 10. **[UNVERIFIED]** = I could not
confirm it; treat it as a guess. **[DECISION]** = a choice for our plan.

---

## 1. Summary in ten lines

1. T3 Code is **not a harness**. It says so itself. It is a control room that drives other
   companies' agents (Claude Code, Codex, Antigravity and more). It has no tool loop of its own
   and no local models. We are different: we have our own loop, local models and BIM tools.
2. Its best idea for us is the **work flow**: one thread = one isolated work area → the agent
   works → the user reviews the changes → one button applies them. We copy this flow for
   project files and for Revit (section 4).
3. It uses the user's own subscriptions by driving **the vendor's own agent program**. It never
   asks for the user's Claude or Google password itself. This matches our rule in 4.3.
4. **Policy:** driving the user's own, unmodified, logged-in Claude Code is allowed by
   Anthropic's current text, with conditions. Offering "Sign in with Claude" in our own app is
   **not** allowed. Details in section 3.
5. **[DECISION]** External agents through ACP move **up** from v1 into the MVP, right after
   the Revit read tools and the sheet viewer. They are **engines** that use the owner's
   subscriptions; the product value is BIM tools, BIM context and BIM review flows.
6. **[DECISION]** Remote clients (phone approvals) are adopted as a design, built in v1, with
   Tailscale or LAN only and **no cloud relay**.
7. **[DECISION]** We do not copy T3 Code source. Its stack (Electron + Effect + Expo) does not
   fit ours (Tauri + plain Node Core).
8. **Name problem:** T3 Code's command line program is also called `t3`, and "T3" is their
   trademark. Our new CLI must not be installed as `t3` on the user's `PATH`. See section 7.
9. T3 Code's default permission mode for new threads is "Full access". That is wrong for BIM.
   We keep "ask before write".
10. Their internal docs list real traps for agent adapters. We reuse that list as a test plan.

---

## 2. What T3 Code is and how it works

### 2.1 Product facts

| Topic | What I found | Source |
|---|---|---|
| Purpose | "The open-source control plane for coding agents." Runs agents on your machine, one UI. | README [READ] |
| Agents | Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any ACP agent | README [READ] |
| Local models | **Not supported.** "T3 Code focuses on frontier coding agents." | FAQ [READ] |
| Money | Free. "T3 Code does not resell tokens." T3 Connect is free for 3 host machines; more with a paid T3 Chat plan | README, FAQ [READ] |
| Licence | MIT for source code only. Name, logos and icons are **not** covered | LICENSE, TRADEMARK.md [READ] |
| Clients | Desktop (macOS, Windows, Linux), iOS and Android apps, hosted web app, `t3` CLI | README [READ] |
| Size | About 80 thousand GitHub stars and 14 thousand commits on the day I looked | GitHub page [READ] |
| Telemetry | Sends basic usage events (provider, model, token totals) by default; can be turned off | FAQ [READ] |

### 2.2 Stack (and why it matters for reuse)

| Part | T3 Code | T3Lab Harness |
|---|---|---|
| Desktop shell | **Electron** (`electron`, `electron-builder`, `electron-updater`) | Tauri 2 (Rust) |
| Server | Node, written with the **Effect** library everywhere (`effect`, `@effect/platform-node`) | Node, plain TypeScript + zod |
| Mobile | React Native / Expo app | none planned; a web page from the Core is enough |
| Agent adapters | `packages/provider-*`; ACP through `effect-acp`; Codex through `effect-codex-app-server` | to build: one thin ACP client |
| Cloud | Relay on Cloudflare, sign-in with Clerk (for T3 Connect only) | none |
| Terminal | `node-pty` | none (BIM users do not need one) |

Source: `apps/server/package.json`, `apps/desktop/package.json`, `apps/mobile/package.json`,
`pnpm-workspace.yaml` [READ].

### 2.3 How it talks to each agent

| Agent | How | Source |
|---|---|---|
| **Claude** | The server depends on `@anthropic-ai/claude-agent-sdk`. A comment in the workspace file says: "The SDK always receives the user's Claude executable, so its bundled binaries are unused." So: Agent SDK as the protocol layer, the **user's installed Claude Code** as the program, the user's own `claude auth login` as the login. | `apps/server/package.json`, `pnpm-workspace.yaml`, `docs/user/providers-claude.md` [READ] |
| **Codex** | `codex app-server` (OpenAI's documented JSON-RPC interface for rich clients). Either "Connect with ChatGPT" in settings (Codex itself runs the OAuth flow) or an existing `codex login`. | `docs/user/providers-codex.md`, dev dependency `effect-codex-app-server` [READ] |
| **Antigravity** | Google's official Antigravity **ACP** agent, downloaded and updated by T3 Code, signed in through Google's browser flow. Also accepts a Gemini API key or Vertex. | `docs/user/providers-antigravity.md` [READ] |
| **Cursor, OpenCode, Muse** | Vendor SDKs (`@cursor/sdk`, `@opencode-ai/sdk`, `@muse-code/sdk`) | manifests [READ] |
| **Any other agent** | Generic **ACP**: from the official ACP Registry, or a "Local ACP command" (program + arguments). ACP v2 preview when the agent supports it, else v1. | `docs/user/providers-acp.md` [READ] |

Rules they set for themselves (internal doc `03_providers.md`) [READ]. These are good rules for
us too:

- The generic ACP adapter follows the ACP specification **strictly**. No special cases per
  agent, no private vendor calls, **no reading of a vendor CLI's credentials or history**.
- "Declare only what the provider actually supports." If an agent cannot roll back or fork,
  the UI hides that feature.
- "Never emulate missing permission modes." Do not fake a mode by auto-answering approvals.
- Health checks must be passive: a status check must never open a session, start MCP servers
  or start a login.
- Attachments stay outside the project folder.
- Test adapters with **replay fixtures recorded from the real agent**, not hand-written frames.
- A list of traps that broke several adapters: options that appear only after a session opens;
  "Default" is not a model id; Stop pressed before the agent registered the prompt; work that
  continues after the turn ended; every end path must close open tool calls; quota errors need
  their own class (`usage_limit`) with a reset time.

### 2.4 Server, events and sync

| Topic | How T3 Code does it | Source |
|---|---|---|
| Ownership | The **server** owns agent processes, Git, files and state. Every client (desktop too) is only a remote control over authenticated RPC. | `01_architecture.md` [READ] |
| State | Commands → events → saved projections, all in one database transaction. Side effects run **after** commit from an outbox. | same [READ] |
| Event log | Keeps only a **bounded replay window**. State cannot be rebuilt from the log alone. | same [READ] |
| Checkpoints | Workspace snapshots as **hidden Git refs**, so they add no commits to the user's branch. A revert is refused if the agent cannot roll back its own conversation. | same [READ] |
| Turn end | "Agent finished" and "follow-up work finished" (checkpoint, diff) are two separate moments. | same [READ] |
| Agent → T3 tools | The server gives each thread an authenticated MCP server, so agents can call T3 tools such as `delegate_task`. | `03_providers.md`, `subagents.md` [READ] |

Our design is close already: an append-only event store with `seq`, and "events after seq N"
for clients. One difference is good for us: we keep the **whole** log, so replay and sequence
diagrams work for old runs.

### 2.5 Remote access and auth

| Topic | How | Source |
|---|---|---|
| Routes | T3 Connect (cloud relay + tunnel), LAN, Tailscale HTTPS, SSH, public URL. The client picks the fastest working route. | `docs/user/remote-access.md` [READ] |
| Pairing | One-time pairing link or QR code. Paired devices stay signed in while active; 30 days unused → pair again. | same [READ] |
| Scopes | A session has scopes, for example `orchestration:read`, `filesystem:read`, `filesystem:write`, `terminal:operate`. Pairing can make a grant narrower, never wider. | `04_environment-auth.md` [READ] |
| Per-call check | A successful WebSocket handshake gives no rights. **Every RPC** declares and checks its scope. | same [READ] |
| Tokens | Long-lived tokens never appear in socket URLs: clients get a short-lived ticket over HTTP first. Tokens can be bound to a client key (DPoP). | same [READ] |
| Relay | With T3 Connect, traffic goes through a Cloudflare tunnel; the relay brokers the link and is "not in the data path". Optional approval of each new device. | `06_t3-connect.md`, FAQ [READ] |
| Honest limit | "An environment … is not a sandbox." A full-scope session equals a shell as the server's OS user. | SECURITY.md [READ] |
| Company control | A **managed policy** file (via MDM/GPO) can cap the permission mode, limit client types, turn off telemetry. | `docs/user/managed-policy.md` [READ] |

### 2.6 Approvals

- Four modes per thread: **Supervised**, **Auto-accept edits**, **Auto**, **Full access**.
  The default for new threads is **Full access** [READ `permission-modes.md`].
- The agent's own approval request is passed through unchanged. Each agent enforces modes in
  its own way, and the doc lists the differences per agent.
- For generic ACP agents T3 Code answers the agent's permission requests according to the
  thread mode (show in chat, or approve automatically).
- The phone shows the same approval card (README picture: Allow once / Allow session /
  Decline). Codex's app-server has matching answers: `accept`, `acceptForSession`, `decline`,
  `cancel` [READ OpenAI app-server page].
- A good detail: when a T3 tool itself needs approval (for example pushing with Git hooks),
  the agent adapter may **never** answer for the person, in any mode.

### 2.7 Git flow

- A thread can run in its **own Git worktree** (own branch and folder). Threads that share a
  checkout share a branch. The same prompt can be sent to several models; each gets its own
  thread and worktree [READ `thread-sidebar.md`].
- The Diff pane has three sources: changes of **one turn**, uncommitted changes, and the whole
  branch against the base branch. The user can send line comments back to the agent
  [READ `diffs.md`].
- "Commit, push & PR" in one button, with generated title and text [READ README, t3.codes].

### 2.8 Composer and threads

- `/` commands, `$` skills, `@` for files, threads and models. `@model-name` in a prompt tells
  the agent which model to delegate to, without changing the thread's model [READ `composer.md`].
- Messages sent while the agent works are either **queued** or **steered** into the running turn.
- **Portable handoff:** when the user switches provider inside a thread, T3 Code sends a
  budgeted part of the history to the new agent (default 16,000 tokens): the first request,
  recent turns and key results. Reasoning and raw tool state are not copied
  [READ `portable-handoffs.md`].
- Two kinds of sub-agents: started by T3's `delegate_task` tool (other provider, own worktree,
  even another machine), or started inside the vendor agent (read-only for the user)
  [READ `subagents.md`].
- Sidebar groups: Pinned, Active, Working, Snoozed, Settled.

### 2.9 What I could not verify

- The source code of the adapters (`packages/provider-*`, `apps/server/src`). The GitHub API
  was not available in my session; I read raw files only. I know **which** libraries are used,
  not every detail of how.
- Whether the Claude adapter for generic ACP (`claude-agent-acp`, named in their docs) is the
  path used for the built-in Claude provider. The manifests point to the Agent SDK directly.
- The exact labels in the README screenshot ("Worked for 2m 14s", the result table). They come
  from the owner's description of the picture. I did not find a doc page for the run summary.
- OpenAI's "Sign in with ChatGPT" developer docs (`learn.chatgpt.com/docs/siwc/...`) returned
  **404**. I read only the terms page and the app-server page.
- No T3 Code release date. The Releases block on the GitHub page was empty in my fetch.

---

## 3. The policy question: may we use the user's subscription?

Read on **2026-11-26**. This is not legal advice. Texts change often; check again before each
release.

### 3.1 Anthropic (Claude Pro / Max)

| Question | Answer from Anthropic's text | Page |
|---|---|---|
| May our app offer "Sign in with Claude" (claude.ai login) itself? | **No.** "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." | Claude Code "Legal and compliance" |
| May we read or store the user's Claude tokens? | **No.** "developers may not collect, store, or intermediate Claude.ai credentials or session tokens" | same |
| May our app start the user's own, logged-in Claude Code? | **Yes, with conditions.** The rules do not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code". | same |
| Conditions for "running Claude Code in your products" | (1) Agree to the **Commercial Terms of Service**. (2) "The Claude Code binary must not be modified", and we may not remove or restrict any of its sign-in methods. (3) We "may not pay for, resell, or intermediate Claude usage"; each user signs in with their own key or plan. | same |
| Branding | We may say in plain text that our product "runs Claude Code". We may not use the Claude Code name or logo in our own product or feature name. | same |
| Agents built **on the Agent SDK** | "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." Use API keys. | Agent SDK overview |
| Does such use count against the plan? | Yes. With a Claude plan login, the Agent SDK and `claude -p` "still draw from your subscription's usage limits". A planned separate credit was **paused** (note dated 2026-06-15; update 2026-10-07). | Support article 15036540 |
| Limits | "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK." Anthropic may enforce "without prior notice". | Legal and compliance |

**What this means for us.**

| Path | Status |
|---|---|
| A. The Harness starts the user's own installed Claude Code (unmodified), the user has logged in there, we talk to it through a documented interface | **Allowed by the current text**, if we accept the Commercial Terms and keep the three conditions. This is what we planned in 4.3. |
| B. The Harness shows a "Sign in with Claude" button, or runs the OAuth flow, or passes plan tokens to the Messages API | **Forbidden.** We never build this. |
| C. The Harness embeds the Agent SDK as a library and lets it use the plan login of the user's Claude Code | **Grey.** T3 Code does this and its FAQ says it "stays within the TOS". But the SDK page says SDK-based products should use API keys unless approved. **[UNVERIFIED]** whether T3 Code has an approval. |

**[DECISION]** We use path A only. Path C needs a written answer from Anthropic first. One
detail to check in that question: the usual ACP adapter for Claude Code is itself built on the
Agent SDK, so "path A through ACP" may technically be path C. Until Anthropic answers, the
Claude Code agent ships **off by default**, and the documented `claude -p` JSON mode is the
fallback that is clearly "the unmodified binary".

### 3.2 OpenAI (ChatGPT plans, Codex)

| Fact | Page |
|---|---|
| `codex login` with a ChatGPT account is the default sign-in for Codex CLI. | Codex auth page |
| `codex app-server` is "the interface Codex uses to power rich clients". Use it "when you want a deep integration inside your own product." | Codex app-server page |
| Auth mode `chatgpt`: "Codex owns the ChatGPT OAuth flow, persists tokens, and refreshes them automatically." Our app never sees the token. | same |
| Clients should set `clientInfo.name`. For company-wide integrations: "please contact OpenAI to get it added to a known clients list." | same |
| "Sign in with ChatGPT" terms (effective 2026-11-04): use the plan "only for the application they connected"; requests must start from the user's own runtime; no account rotation, no pooling or resale; users must be able to use their plan in the app without paying the developer. | SIWC terms page |

**What this means for us.** This is the **most open** of the three vendors. Driving the user's
own Codex through app-server or ACP is the documented use. **[UNVERIFIED]** whether we must
register as a "Sign in with ChatGPT" developer when we only start the user's Codex program (the
developer docs returned 404). One rule matters if the Harness is ever sold: users must be able
to use their ChatGPT plan in the app without paying us for that feature.

### 3.3 Google (Gemini CLI, Antigravity)

| Fact | Page |
|---|---|
| Antigravity terms, section 6: "Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth) is a breach of this Agreement." It may lead to "suspension or termination of your Antigravity and/or Gemini CLI accounts." There is **no written exception** for ACP clients. | antigravity.google/terms |
| Gemini CLI terms page says the same about third-party software with Gemini CLI OAuth. | gemini-cli `tos-privacy.md` |
| A Google forum reply (2026-10-26) says using T3 Code with a personal Antigravity plan "is permitted for your own single-user, interactive development" when the client runs the official `antigravity-acp` binary from the ACP Registry with Google's own sign-in. The same reply says Google suspends accounts that extract or proxy tokens, **wrap the CLI in third-party agent loops**, or rotate accounts. It also says "social media posts aren't official policy". | Google AI forum thread 192027 |
| Other forum replies say that wrapping `agy` inside other coding agents, or behind an MCP server for Claude Code or Codex, is **not** permitted. Staff answers are not consistent across threads. | forum search results (titles and summaries only) |

**What this means for us.** The written terms say no; a forum reply says yes for one narrow
shape. Our earlier text "no supported integration for Antigravity" is now too strong: an
official ACP binary exists. But the risk is still the **highest** of the three.

**[DECISION]** Google-login agents (Gemini CLI, Antigravity) are possible only as a generic
ACP agent that the user adds, **off by default**, with a strong warning, and with one extra
rule: they are **never a target of agent-to-agent delegation** and never run in pipelines or
schedules. A person types each prompt. The Gemini **API key** stays the recommended path.

### 3.4 Summary table

| Vendor | Start the user's own logged-in CLI | Offer the vendor login in our UI | Risk | Our default |
|---|---|---|---|---|
| Anthropic | Allowed with conditions (written) | Forbidden (written) | Medium | Off; turn on after the Commercial Terms check |
| OpenAI | Documented use | Codex runs its own login; we may open that flow | Low–Medium | On after one test release |
| Google | Forbidden in the terms; allowed in one forum reply for interactive ACP use | Forbidden | High | Off, warning, no delegation |

---

## 4. Fit for a BIM harness

**How to read this section.** T3Lab Harness is for **AEC and BIM** work: Revit and AutoCAD
models, APS / ACC, IFC, clash results, PDF drawing sets, specs, schedules, sheet and view
naming. T3 Code is for software coding. So every idea below is judged by one question: *does
it help an engineer with a model, a drawing or a spec?* An idea that only helps coders is
either **translated** into its BIM form or **dropped**, and the table says which.

### 4.1 What fits and what does not

| T3 Code feature | Verdict | BIM form, or why dropped |
|---|---|---|
| Git worktree per thread | **Translate** | A **change set** per conversation: staging for project files, dry run for Revit (4.2, 4.3) |
| Review diff | **Translate** | Review table: element id, category, parameter, before → after; text diff for schedules and reports; highlight in Revit |
| Commit | **Translate** | "Apply to model" as one item in Revit's Undo list |
| Push / open PR | **Translate** | "Save as new revision", "Export issue report" (CSV / PDF, later BCF) for the coordination meeting. Synchronize with Central stays a human action |
| CI checks in the run summary (unit tests, typecheck, bundle size) | **Translate** | BIM checks: Revit warnings before / after, sheet and view names against the naming rule (for example ISO 19650 fields), empty required parameters, clash count from an imported report |
| `@` files, `$` skills, `/` commands | **Translate** | `@` sheet, view, level, grid, family, current Revit selection, spec section; `$` BIM skills (sheet naming, schedule check); `/` commands such as "draft RFI" |
| Drive the user's own agent programs (Claude Code, Codex) | **Keep, as engines** | They bring the user's subscription. They get our BIM tools through MCP or the CLI. They are not the product |
| Strict generic ACP client + "Local ACP command" | **Keep** | One small client instead of a long list of coding agents |
| Long list of coding agents (Cursor, OpenCode, Grok, Kiro, Pi, …) | **Drop** | No value for BIM work. Any of them can still be added by the user as an ACP command |
| Phone approvals, many clients on one server | **Keep, later and smaller** | An engineer on site or in a meeting can approve a parameter change. v1 (4.5) |
| Switch model inside a thread; hand a task to another agent | **Keep** | For example a cheap local model for sheet naming, a stronger model for a spec question. Not for Google-login agents |
| Capabilities as data, honest permission modes | **Keep** | Same rule as for providers |
| Managed policy file for IT | **Keep, later** | Company PCs are our normal case |
| Replay fixtures and the trap list | **Keep** | Keeps the engine adapters stable (risk R4) |
| Git hosting integrations, PR review, CI watching, issue trackers | **Drop** | The BIM equivalents are APS / ACC issues and BCF, already planned separately |
| Terminal, built-in browser, port forwarding, dev-server preview | **Drop** | Our users are engineers, not developers. The "preview" of BIM work is the sheet viewer and Revit itself |
| "Full access" as default mode | **Drop** | A wrong write in a shared Revit model is expensive. We keep "ask" |
| Cloud relay with accounts (T3 Connect) | **Drop** | No T3Lab server. Company networks would block or forbid it |
| "No local models" | **Opposite** | Local-first and offline is a hard requirement for us |
| Linking several machines, load balancing of threads | **Drop** | Revit runs on one PC |

### 4.2 Change sets for project files (our "worktree")

Problem: a Git worktree is cheap because Git shares objects. A BIM project folder has no Git
and may hold many gigabytes. A full copy per thread is not possible, and Windows has no
copy-on-write that works for normal users on NTFS.

**[DECISION]** One **change set** per conversation, built in two ways:

| Who writes | How we isolate | Review |
|---|---|---|
| **Our own Files tools** (native agents, and external agents that call our tools through MCP or the CLI) | **Staging overlay.** A write does not touch the project folder. It goes to `…/data/changesets/<conversationId>/files/`. Reads look in the overlay first, then in the project folder. | Diff of overlay against the project folder. |
| **An external agent's own file tools** (it writes directly in its working folder) | **Snapshot before each run.** We record path, size, time and hash of files in the project folder, and keep a copy of small text files (size limit, model files such as `.rvt`, `.dwg`, `.nwd`, `.ifc` are never copied). After the run we compare. | Diff of "now" against the snapshot. **Undo** restores the kept copies. Large files are only reported as "changed". |

- The change set is a first-class object with events: `changeset.updated`, `changeset.applied`,
  `changeset.discarded`.
- **Apply** copies the overlay into the project folder after a check that the target files did
  not change in the meantime (compare hashes; if changed, ask).
- Honest limit: the snapshot way gives review and undo **after** the write, not real isolation.
  The UI must say "this agent writes directly to the folder".
- **[ASSUMPTION]** Hashing a normal project folder before each run is fast enough when we skip
  large files and use size + time first. Measure on a real T3Lab project.

### 4.3 Change sets for Revit

Revit facts that shape the design **[ASSUMPTION — prove in the Revit spike]**:

- Our add-in runs code through `ExternalEvent`. All transactions and transaction groups must
  be **closed** before the handler returns. So we cannot keep a transaction open while the user
  thinks.
- A `TransactionGroup` can join many transactions into **one named undo item** (`Assimilate`),
  or cancel them all (`RollBack`).

**[DECISION]** "Preview, then apply":

| Step | What happens |
|---|---|
| 1. Propose | A write tool does not change the model at once. It adds an **operation** (tool + arguments + target element ids) to the conversation's change set. |
| 2. Dry run | The add-in opens a transaction group, runs the operations, records what changed (element ids, parameter old → new, created and deleted elements, warnings), then **rolls back**. The model is untouched. |
| 3. Review | The UI shows the change set as a table (element, parameter, before, after) with filters, plus "select in Revit". |
| 4. Apply | The add-in runs the same operations again inside one transaction group named for example `T3Lab: <change set title>` and assimilates it. The user sees **one** entry in Revit's Undo list. If the dry-run result and the real result differ, stop and roll back. |
| 5. Record | `changeset.applied` event with the element ids and the Revit document path and version. |

Options for larger jobs, all started by the user, never by the agent:

| T3 Code action | Our action |
|---|---|
| Review diff | Review change set (table; later 3D highlight) |
| Commit | **Apply to model** (one undo item) |
| Commit to a new branch | **Apply to a copy**: "Save as new revision" first, or open a detached copy for workshared models, then apply there |
| Push | **Synchronize with Central** — only the user does this in Revit. No tool for it. |
| Open PR | **Export issue report**: the change set as CSV / PDF, later BCF, to send to the team |
| Revert checkpoint | Revit Undo (one item), or discard the change set before apply |

Small, safe writes (for example one comment parameter) may skip the dry run when the user
chose "Auto-approve writes in project". Destructive operations never skip it.

### 4.4 Run summary with checks

T3 Code ends a run with a short summary and results of checks. For BIM:

| Row | Example |
|---|---|
| Duration | Worked for 2 m 14 s |
| Model use | 3 model calls, tokens in / out, cost if known |
| Tools | 12 tool calls, 2 asked for approval, 0 failed |
| Changes | Change set: 4 walls, 6 parameters, 2 sheets renamed — **Review** |
| Checks | Revit warnings before / after; sheet and view names against the naming rule; rule checks from a skill (for example "all walls on Level 2 have a fire rating", "no door without a mark"); clash count if a report was imported |
| Sources | 5 knowledge chunks used |

It is a pure function of the run's events, like the sequence diagram. Checks are tools marked
`check` in a project setting ("run after each change set"); the rows show pass / fail / number.

### 4.5 Remote clients (phone approvals)

What we already have: an append-only event log with `seq`, "subscribe after seq N", and a
permission engine where the first answer wins. A second client is therefore mostly an **auth
and network** question.

| Need | Design |
|---|---|
| Client | The same React UI, served by the Core as a web page with a phone layout. No native app. |
| Network, first choice | **Tailscale Serve** (or another private tunnel the company already uses) pointing to the Core's loopback port. The Core still binds to `127.0.0.1`, so there is **no Windows Firewall prompt** and no admin right is needed. Tailscale gives HTTPS. |
| Network, second choice | Direct LAN bind. Needs an inbound firewall rule, so it needs IT. Plain HTTP on a LAN is weak; only with a company certificate. |
| Cloud relay | **None by default.** Never a T3Lab server. |
| Pairing | One-time code or QR shown in the desktop app, valid 10 minutes. Exchange it for a device token. Store only the token hash. List and revoke devices in Settings. |
| Scopes | `read` (see threads and events), `approve` (answer permission requests), `send` (write prompts). Default for a phone: `read` + `approve`. No scope for settings, secrets, MCP config or providers. |
| Per-call check | Every RPC method declares the scope it needs. The loopback UI token keeps full rights. |
| Token transport | No long-lived token in the WebSocket URL for remote clients: get a short ticket over HTTPS first. (Today the Core accepts `?token=`; that is fine on loopback only.) |
| Limits | A remote device may approve `write`. `destructive` and `execute` need the desktop, unless the user changes this. |
| Company control | A policy switch "remote clients: off", default **off**. |

Security effects on company networks: a paired phone can read project text and approve model
changes, so it is company data on a personal device. The PC must stay on with Revit open. IT may
forbid Tailscale. That is why this is opt-in, off by default, and v1, not MVP.

### 4.6 Composer: `@`, `$`, `/`

| Key | T3 Code | T3Lab Harness |
|---|---|---|
| `/` | commands of T3 and of the agent | our commands (`commands/*.md`), plus commands an external agent reports |
| `$` | skills | skills from plugins (`plugins-and-addins.md` section 4.3) |
| `@` | files, threads, models | project files, knowledge documents, drawing sheets, Revit selection ("@selection"), agents and models (for delegation) |

### 4.7 In-thread model switch and handoff

| Case | What we do |
|---|---|
| Native → native (two API models) | Works today. The history is in our event store; the next `chat.send` names another account and model. Provider-only data (`opaque` reasoning blocks) is dropped when the provider changes. |
| Native ↔ external agent, or external ↔ external | **Portable handoff**, as T3 Code does: start a new agent session and send a budgeted summary (first request, recent turns, key tool results, open change set). Tell the user in one line that context was shortened. |
| Agent asks another agent | Hub `agent_delegate` (5.4). The event `agent.handoff` exists already. |

---

## 5. Should external agents move into the MVP?

| Point | For moving up | Against |
|---|---|---|
| Owner's first request | "Connect subscriptions of Claude, Antigravity, local AI." Local AI is done. Subscriptions are the missing half. | — |
| Effort | One ACP client over stdio is a known, small job. The `AgentRuntime` interface is designed (5.2). The event types exist. | The Runner is native-only today; it needs a small split first. |
| Value | Users with a Claude or ChatGPT plan can work with **no API key**. External agents can use our BIM tools through MCP or the new CLI. | Our own loop already covers API keys and local models. |
| Policy | Anthropic and OpenAI now have written text that allows the "start the user's own program" shape. | Google is still risky. Anthropic needs the Commercial Terms and a check of the ACP adapter question. |
| Risk to the plan | Three small PRs. Revit work is not blocked by it. | Scope (R9). Adapter churn (R4). |

**[DECISION]** Yes, move it up, in a narrow form:

1. A generic, strict ACP client with "Local ACP command" (the user gives a program and
   arguments). No vendor-specific code.
2. First tested agents: **Codex** and **Claude Code**. Gemini CLI and Antigravity work only as
   a user-added ACP command with the Google warning.
3. Off by default, notice before first use, kill switch per agent, no schedules, no bulk runs.
4. It comes **after** installer, Revit read tools and the sheet viewer, and before change sets
   and knowledge. Reason: our focus is AEC and BIM. A coding agent is only an engine here. It is
   worth having as soon as there are BIM tools for it to use, and not before.

---

## 6. Reuse code or only ideas?

| Question | Answer |
|---|---|
| May we copy the code? | Yes by licence (MIT, keep the copyright notice). The **name and logos are not included**. |
| Does it fit? | **No.** The server and adapters are written in Effect (services, layers, schemas). Our Core is plain TypeScript with zod. Copying an adapter means copying `provider-core`, `contracts`, `shared` and the Effect runtime, or rewriting it. |
| Desktop / mobile | Electron and Expo. We use Tauri and one web UI. Nothing to reuse. |
| What we reuse | **Ideas and tests:** the adapter rules and trap list (2.3), replay fixtures, the scope model and ticket idea (2.5), turn-level diffs (2.7), portable handoff budget (2.8), the managed policy idea. |
| What we build | A small ACP client on the official ACP TypeScript library **[UNVERIFIED: check the current package name and licence]**, or directly on JSON-RPC over stdio. |

**[DECISION]** Ideas only. No T3 Code source in our repo. If a developer reads their code to
learn a protocol detail, note it in the PR so the licence notice can be added if text is copied.

---

## 7. Name and trademark

- T3 Tools, Inc. claims the names **T3 Code**, **T3 Connect**, **T3 Tools** and "the **T3**
  wordmark". Their CLI is the npm package and command **`t3`** [READ TRADEMARK.md,
  `apps/server/package.json`].
- Our product is "T3Lab Harness". Our new agent CLI is planned as `t3` with `T3_*` variables.

Problems:

1. **Technical:** a developer PC can have both. `t3 call …` would start T3 Code's CLI, or ours
   would hide theirs. Agents would get confusing errors.
2. **Brand:** two "T3" tools that both manage AI agents. Users and the other company may see
   them as related.

**[DECISION — needs the owner]** Do not put a program named `t3` on the user's `PATH`.
Proposal: name the CLI **`t3lab`**, and use it by full path or through the variables the Harness
injects when it starts an agent. Keep the UI text clear that T3Lab Harness is not related to
T3 Code. The owner should decide whether the product name itself needs legal advice.

---

## 8. M3 Code — a local-model fork of T3 Code

The owner shared a post about **M3 Code** (`MiaAI-Lab/m3code`). I read its `README.md`,
`MIA_CHANGELOG.md` and `docs/user/network-calls.md` on 2026-11-26. I did not run it.

### 8.1 Claims from the post, checked against the repo

| Claim | Result | What the repo says |
|---|---|---|
| Zero telemetry | **Confirmed (as the fork's own statement)** | README: "ALL TELEMETRY HAS BEEN REMOVED" — analytics, usage data, crash reporting, OpenTelemetry export and install / device / account ids are "deleted from the code, not merely disabled". Remaining traffic: prompts to the providers you set up, T3 Connect tunnel traffic if you link, explicit update checks. The mobile push-notification service is the one server-side exception. I did not audit the code. |
| Local AI: Ollama, llama.cpp, LM Studio, TensorFold | **Confirmed**, plus vLLM, SGLang and any OpenAI-compatible server | README "Inference servers" |
| Connects OpenCode, Pi and Codex | **Confirmed.** These three can be linked to a local server (Codex "experimental"). The other upstream agents still exist | README |
| Inference gateway that queues and spreads requests | **Partly.** It **queues** per server ("Max concurrent requests"), chat goes before background writing, and a waiting thread shows "Waiting for <server> · N ahead". I found **no load balancing** across servers; the fallback server is "not for overflow" | README "The inference gateway" |
| Watchdog that stops looping or hanging agents | **Confirmed**, for model replies: stops a reply that repeats the same text, reasons for about 128 KB without answering, or sends nothing for 5 minutes before the first token (2 minutes after). Can be turned off per server | README |
| Fallback server | **Confirmed.** A server can name another one for when it is down. A started request is never moved | README |
| Remote machines over SSH | **Confirmed.** Hosts from `~/.ssh/config`; the app installs its own server there | README "Projects on any machine" |
| Offline evals for local models | **Confirmed**, for coding: sample projects and tests, and `evals/mcp-tool-use` that compares tool-call validity, tokens and time to first token. The README also says "Benchmarks not run: no local inference server was reachable" | README |
| Merges upstream daily | **Partly.** The changelog names a workflow `upstream-sync.yml` "for nightly syncs" and one large catch-up merge on 2026-11-25. I could not see whether the nightly job really runs | `MIA_CHANGELOG.md` |
| Runs on CPU only? (a commenter's question) | **[UNVERIFIED]** I found no statement about CPU-only use in the files I read. It depends on the model server, not on M3 Code | — |

Other facts worth knowing:

- The fork is very young: based on an upstream commit of 2026-11-06, with changelog entries
  from 2026-11-24 and 2026-11-25 [READ]. The build text covers a Linux AppImage only;
  **[UNVERIFIED]** whether a Windows build exists.
- It renamed itself and states that it is unofficial, as upstream's trademark policy asks.
  That is the pattern to follow if anyone forks T3 Code.
- Its changelog says it **removed** from upstream code "OS keyring / Windows Credential Manager
  OAuth token extraction", a spoofed User-Agent and undocumented internal Google quota calls
  used for the Antigravity usage display, "for ToS compliance". **[UNVERIFIED]** — I did not
  read the upstream file. If true, it means T3 Code's usage display did read a vendor token, which
  is exactly what our rule 2 in 4.3 forbids. It is one more reason not to copy code blindly
  and not to take "stays within the TOS" from a FAQ as proof.
- A good privacy rule from the fork: "Never quietly cloud" — a thread set to a local server
  waits for it instead of falling back to a cloud login.

### 8.2 What we take for a BIM harness

| Idea | Take? | How, for us |
|---|---|---|
| **No telemetry** | **Yes, now** | We already said "no telemetry by default". Section 9.6 now says it as a promise that can be tested: nothing leaves the PC without consent, a list of every kind of network call, no hidden flag, a CI test. Company IT will ask for exactly this list. |
| **Watchdog** | **Yes, early (roadmap step 7)** | We have only the 16-step limit. Add: same tool + same arguments repeated, repeating text, reasoning without an answer, idle stream timeout, tool timeout, token / cost budget per run. Each stop has a clear message with Continue / Choose another model. Section 5.6. |
| **Queue in front of one GPU** | **Yes, in the MVP (step 13)** | One BIM workstation has one GPU, shared with Revit. Queue per local server, default one request at a time, interactive chat first, embeddings and titles last, "waiting, N ahead" in the UI. Section 4.5. |
| **Per-request numbers** (queue wait, time to first token, tokens per second) | **Yes, with the queue** | Stored in events, never the text. Helps users see if their hardware is enough. |
| **Office GPU workstation** | **Yes, simple form (step 12)** | Add any OpenAI-compatible server by URL. That covers a GPU PC on the LAN or VPN. |
| **SSH to remote machines** | **No** | M3 Code installs its own server over SSH to run *agents* there. Our agents must run next to Revit. For a model server behind SSH, the user can open a tunnel and add `127.0.0.1:<port>`. |
| **Fallback server** | **Yes, v1** | Only for "server is down". Local → cloud never happens silently: a per-project switch plus a visible line in the chat. Projects set to "local only" refuse it. Cloud → local is allowed but announced. |
| **Load balancing over many servers** | **No** | M3 Code does not do it either. Not a BIM office problem. |
| **Offline evals** | **Yes, v1, translated** | M3 Code's evals test coding. Ours test BIM work: spec and code lookup, sheet and view naming against a naming rule, schedule questions, model data with IFC GUIDs, clash report grouping, RFI drafts, tool use, Vietnamese. About 10 items per group, answers checked by code. It picks a local model per task and gives a measured answer to "CPU only?". Section 4.6. |
| **Lean tool set for small local models** ("about 40% fewer prompt tokens") | **Yes, as a principle** | Same goal as the opt-in CLI (5.5) and the skill loading levels: small models need short tool lists. No new work item yet. |
| **Vision check with test images** | **Later** | We already plan a capability probe (4.2). An image probe is a cheap addition when drawings are sent to local models. |

Why the watchdog comes before the queue: a runaway run costs money or blocks the GPU today,
with one agent. The queue matters only when several jobs compete, which starts with
embeddings (Knowledge 2).

## 9. Decisions for our plan

| # | Decision | Where in `architecture.md` |
|---|---|---|
| D1 | Two ways to reach a model stay separate: provider API adapters, and external agent runtimes that use the user's own login. A subscription is used only through the second way. | 4.1 |
| D2 | We never offer a vendor login, never read vendor tokens, only start the vendor's unmodified program. New: accept Anthropic's Commercial Terms; do not use "Claude Code" in our feature names. | 4.3 |
| D3 | External agents through a strict generic ACP client move up from v1 into the MVP, as engines, right after Revit read tools and the sheet viewer. Off by default. | 12.2 |
| D4 | Google-login agents: user-added ACP only, strong warning, never a delegation target. | 4.3, 5.4 |
| D5 | Change sets: staging overlay for our file tools, snapshot + undo for external agents, dry run + one undo item for Revit. Review before apply. | 5.8 |
| D6 | External agents reach our tools in two ways: Hub MCP (default) or the opt-in CLI (fewer tokens). | 5.5 |
| D7 | Remote clients: adopted, v1, Tailscale / LAN only, scoped device tokens, default off, no relay. | 9.7 |
| D8 | Run summary card, composer `@ $ /`, portable handoff when the runtime changes. | 11, 5.6 |
| D9 | Default mode stays "Ask". No "Full access" mode in the MVP. | 9.3 (unchanged) |
| D10 | No T3 Code source in our repo. Reuse its adapter rules, trap list and replay-fixture tests. | 13 (R4) |
| D11 | The CLI must not be installed as `t3`. | 5.5, 13 |
| D12 | Telemetry: none by default, written as a testable promise with a list of all network calls. | 9.6 |
| D13 | Run guards (watchdog): tool-loop, repeating output, idle stream, tool timeout, budget. | 5.6 |
| D14 | Custom OpenAI-compatible servers by URL (office GPU server on the LAN) and a queue per local server with chat priority. | 4.5 |
| D15 | Fallback server in v1; local → cloud only with the user's consent and a visible note. No built-in SSH. | 4.5 |
| D16 | Offline BIM eval set and measured CPU-only guidance, in v1. | 4.6 |
| D17 | AEC / BIM focus: roadmap starts with installer, Revit read tools and the drawing / PDF sheet viewer. Coder-only ideas are translated or dropped (table in 4.1). | 12.2, 11 |

---

## 10. Sources (all read on 2026-11-26)

T3 Code, from `https://raw.githubusercontent.com/pingdotgg/t3code/main/…` unless a full URL is
given:

- `README.md`, `LICENSE`, `TRADEMARK.md`, `SECURITY.md`, `docs/README.md`
- `docs/internals/01_architecture.md`, `03_providers.md`, `04_environment-auth.md`,
  `05_remote.md`, `06_t3-connect.md`
- `docs/user/faq.md`, `remote-access.md`, `permission-modes.md`, `subagents.md`,
  `outside-agents.md`, `composer.md`, `diffs.md`, `thread-sidebar.md`, `portable-handoffs.md`,
  `usage.md`, `managed-policy.md`, `source-control.md` (first part), `install.md` (provider lines)
- `docs/user/providers-claude.md`, `providers-codex.md`, `providers-antigravity.md`,
  `providers-acp.md`
- `apps/server/package.json`, `apps/desktop/package.json`, `apps/mobile/package.json`,
  `packages/provider-acp/package.json`, `pnpm-workspace.yaml`
- <https://github.com/pingdotgg/t3code> (repo page) and <https://t3.codes> (home page)

M3 Code, from `https://raw.githubusercontent.com/MiaAI-Lab/m3code/main/…`:

- `README.md`, `MIA_CHANGELOG.md`, `docs/user/network-calls.md`; `docs/user/local-models.md`
  was only searched for "CPU" and "Windows" (no match)
- <https://github.com/MiaAI-Lab/m3code>

Anthropic:

- Claude Code, Legal and compliance: <https://code.claude.com/docs/en/legal-and-compliance>
- Agent SDK overview: <https://code.claude.com/docs/en/agent-sdk/overview>
- Support, "Use the Claude Agent SDK with your Claude plan":
  <https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan>

OpenAI:

- Codex authentication: <https://learn.chatgpt.com/docs/auth> (redirect from `developers.openai.com/codex/auth`)
- Codex app-server: <https://learn.chatgpt.com/docs/app-server>
- Sign in with ChatGPT terms: <https://openai.com/policies/sign-in-with-chatgpt-terms/>
- Not readable (404): `https://learn.chatgpt.com/docs/siwc` and
  `https://learn.chatgpt.com/docs/siwc/token-sharing-open-source/codex-app-server`

Google:

- Antigravity terms: <https://antigravity.google/terms>
- Gemini CLI terms and privacy: <https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md>
- Forum, T3 Code and the Antigravity ACP agent:
  <https://discuss.ai.google.dev/t/tos-clarification-is-t3-code-official-antigravity-acp-agent-permitted-under-the-antigravity-terms-of-service/192027>
- Forum search results on wrapping `agy` (titles and summaries only, threads not opened), for
  example <https://discuss.ai.google.dev/t/is-using-the-official-agy-cli-through-a-local-mcp-server-with-third-party-ai-agents-permitted/184829>

Note on method: most pages were read through a fetch tool that returns a summary with short
quotes. The T3 Code files were read as raw text. Quotes in this document are short and exact
as returned; read the original page before relying on one in a legal question.
