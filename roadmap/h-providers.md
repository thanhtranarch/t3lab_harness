# Appendix H — Provider management: list and detail (T52)

### H.1 What the owner asked

On 2026-12-07 the owner sent a screenshot of the Providers page of another product and wrote
"Update the provider management like this". That page has a list of providers on the left (name,
one status line with a coloured dot, an on/off switch) and the settings of the selected provider
on the right (status, display name, a "Runtime" group of rows). It also has a "check all" control
with the time of the last check, and a line that says which project and which PC the settings are
for. We take the ideas only: no code, names, text, icons or logos from that product. This appendix
is the design and the task list. Nothing is built yet.

### H.2 Decisions

- **[DECISION] H-1 Scope: both sections, one shared component, still two sections.** Connections →
  Providers and Connections → Agents both get the list + detail layout, built from one component
  (`ListDetail`). They stay two sections. Why: `docs/architecture.md` 4.1 says there are exactly
  two ways to reach a model. A **model provider** is an API key or a server; the Harness runs the
  loop and the user pays per use. An **agent runtime** is the vendor's own program with its own
  sign-in and plan; rules 1–9 of 4.3 (notice, no stored sign-in, no delegation to Google sign-ins)
  apply only there. One mixed list would hide who pays and whose rules apply. The other product
  can mix them because its entries are all agent runtimes.
- **[DECISION] H-2 Groups in the list.** Providers: "API keys" (Claude, OpenAI, Gemini: always
  listed, so the row is also the place to add the key), "Local and own servers", "Cloud accounts"
  (Bedrock, Vertex AI, Azure OpenAI). Agents: "Ready", "Installed, off", "Not installed", as
  `agentGroups.ts` does today, so this page and the chat's agent picker stay the same.
- **[DECISION] H-3 The switch.** Agent rows have the on/off switch (it exists:
  `agents.setEnabled`). Model accounts get **no** switch now: the Core has no "account off" state,
  and removing the key or the server already does it. See QP2.
- **[DECISION] H-4 The top line: one caption now, the rest later.** Accounts, keys and agents are
  kept in the Core's data folder, so they are for **this PC** and for all projects. We show one
  plain caption: "These settings are for this PC: <PC name>" (`core.info.hostName` exists). No
  project menu and no PC menu: there is one Core per PC, and a paired phone is a remote control of
  this PC, not another PC. The one per-project value of today (projects that allow a cloud
  fallback) stays in its own block under the card. Per-project overrides wait for L3
  (`.t3lab/project.json`).
- **[DECISION] H-5 Check all, on a click only.** A button "Check all" next to the heading runs
  `provider.health` (then `provider.models`) for every account, or `agents.check` for every
  installed agent, at most 4 at a time. Next to it: "Checked just now", later "Checked 14:32".
  Opening the page starts no check, as today: a check is a network call, so the user starts it.
- **[DECISION] H-6 Status line.** One line under each name: the dot, a short state, then " · " and
  the detail. Always text, never colour alone. The classes exist in
  `design/t3lab-designsystem/harness.css`:

  | State | Class | English | Tiếng Việt |
  |---|---|---|---|
  | Account not checked | `t3-status--ring` | Not checked | Chưa kiểm tra |
  | Checking, installing | `t3-status--run` | Checking… / Installing… | Đang kiểm tra… / Đang cài… |
  | Account answered | `t3-status--ok` | Connected · 12 models | Đã kết nối · 12 model |
  | Account failed | `t3-status--err` | Failed · (the Core's text) | Lỗi · (câu của Core) |
  | API key not set | `t3-status--ring` | No key | Chưa có key |
  | Agent ready | `t3-status--ok` | Ready | Sẵn sàng |
  | Agent on, not answering | `t3-status--warn` | Unavailable · (detail) | Không dùng được · (chi tiết) |
  | Agent off | `t3-status--ring` | Off | Tắt |
  | Agent not installed | `t3-status--ring` | Not installed | Chưa cài |
  | Off by IT policy | `t3-status--ring` | Turned off by IT policy | Bị tắt theo chính sách IT |

  Error text from the Core is shown as it comes (GLOSSARY: not translated). Most of these strings
  exist already (`conn.notChecked`, `conn.connected`, `conn.ready`, `settings.notInstalled`, …).
- **[DECISION] H-7 Icons (changed 2026-12-18 by the owner: "dùng logo của nhà sản xuất AI").** Providers and apps shows each vendor's own logo (src/assets/vendor-logos, MIT, LobeHub); an entry with no logo keeps its neutral kind icon. Was: No vendor logos (rule 8 of 4.3). Each row has a neutral square with a
  codicon for its kind: key, server, cloud, terminal (a program on this PC), globe (remote agent).
- **[DECISION] H-8 Keyboard and screen readers.** The list is a `<ul>` of rows. Each row holds one
  button (name + status line, `aria-current="true"` when selected, like the section list in
  `Sections.tsx`) and, for agents, a separate `role="switch"` button with `aria-checked` and the
  label "Switch for (name)". It is not a listbox: an option may not hold a switch. Tab moves
  through the rows; Up and Down move between row buttons; Enter or Space selects. The detail pane
  is a region named after the item, with an `<h2>`. In two panes the focus stays in the list on
  select. In one pane the focus moves to the detail heading; Back (or Escape) returns it to the row.
- **[DECISION] H-9 Narrow windows.** When the section body is under about 640 px wide (a window
  under about 900 px, because Connections has its own 248 px section list), show one pane: the
  list, then the detail with a "Back" button on top. The selected item is kept for the session.
- **[DECISION] H-10 Strings.** New namespace `prov` in `en.ts` and `vi.ts`. Existing `conn.*`,
  `agents.*`, `remote.*` and `pick.*` keys are reused, not copied. Main new keys: `prov.forThisPc`
  (Các thiết lập này dành cho máy này: {name}), `prov.checkAll` (Kiểm tra tất cả),
  `prov.checkedNow` (Vừa kiểm tra), `prov.checkedAt` (Đã kiểm tra lúc {time}), `prov.back` (Quay
  lại), `prov.groupKeys` (API key), `prov.groupServers` (Máy chủ cục bộ và máy chủ riêng),
  `prov.groupCloud` (Tài khoản đám mây), `prov.status` (Trạng thái), `prov.noKey` (Chưa có key),
  `prov.displayName` (Tên hiển thị), `prov.reset` (Đặt lại), `prov.runtime` (Chương trình),
  `prov.programPath` (Đường dẫn chương trình), `prov.env` (Biến môi trường), `prov.usage` (Đã dùng
  trong 30 ngày), `prov.add` (Thêm).

**What the Core stores today, and what is new.**

| Setting | Today | New |
|---|---|---|
| Account name | Set once in `provider.addServer` (`label`). Key, local and cloud accounts have a fixed label. No rename. | `provider.rename` (P02); names kept in a small file in the data folder. |
| Agent program and environment | Process agents: `agents.saveProcess` saves `command`, `args`, `env`. ACP agents: `command`, `args`, `env` only by hand in `agents.json`; known agents use the program found on this PC. | `agents.setRuntime` (P02): a program path and environment variables per ACP agent, kept next to the switches (`apps/core/src/agents/state.ts`). |
| Agent on/off, notice, delegation | `agents.setEnabled`, `agents.setDelegatable` | — |
| Queue limit, fallback, cloud settings, keys | `queue.set`, `fallback.*`, `provider.saveCloudSettings`, `provider.setKey` | — |
| Use numbers | `perf.stats`: runs, tokens in and out, errors per model or agent, from our own events (shown in Improve). | Shown in the detail pane (P05). No new RPC. |

### H.3 Layout

```
 Connections  | Providers                                     [Check all]  Checked 14:32
              | These settings are for this PC: BIM-PC-07
 Providers  < | +-------------------------------+---------------------------------------------+
 Design apps  | | API KEYS                      | Office server                      [Remove] |
 MCP servers  | | [key] Claude                  |                                             |
 Agents       | |       o No key                | Status        * Connected · 3 models [Check]|
 Other apps   | | [key] OpenAI                  | Display name  [ Office server      ] [Reset]|
 Tools        | |       * Connected · 41 models | Runs on       Office network · 192.168.1.20 |
              | | LOCAL AND OWN SERVERS         | Key           From T3_SRV_KEY               |
              | | [srv] Ollama (this PC)        |                                             |
              | |       o Not checked           | QUEUE                                       |
              | |#[srv] Office server  (shaded)#| Now           1 running, 2 waiting          |
              | |#      * Connected · 3 models #| At once       [ 2 ]                         |
              | | CLOUD ACCOUNTS                |                                             |
              | | [cld] Azure OpenAI            | FALLBACK                                    |
              | |       x Failed · 401 ...      | When it fails Ollama (this PC)       [Edit] |
              | |                               |                                             |
              | | [+ Add]  server, cloud account| USED IN 30 DAYS  214 runs · 1.2M in · 90k out|
              | +-------------------------------+---------------------------------------------+
              | Projects that allow a cloud fallback ...          BIM eval badges ...
```

Agents use the same card. A row adds the switch on the right. The detail pane shows, in this
order: name; Status with "Check version"; the notice and warning box when the user turns the
agent on; "Can be delegated to"; **Program** (the path found, Install or "How to install", the
last install log); **Runtime** (program path, environment variables: new); then Edit, Set key and
Remove. The list ends with "+ Add": command agent, remote agent, "Install missing agents".
"Publish agents" stays under the card. Sizes, colours and radii come from `tokens.css`; the
selected row uses the same shade as the selected item of the section list.

### H.4 Mapping: current action → new place

| Today | Kind | New place |
|---|---|---|
| Row: name, where the key comes from, "Runs on" | all accounts | List row (name, status). Detail: "Runs on", "Key" |
| Check connection, model count | all accounts | Detail: Status row with "Check"; the count is in the status line. Also "Check all" |
| Set fallback (form), fallback summary, "after N s in the queue" | all accounts | Detail: group "Fallback" with the summary and "Edit" (the same `FallbackForm`, in the pane) |
| Queue: running, waiting, max at once | local servers | Detail: group "Queue" |
| Remove, with confirm | custom server | Detail header: Remove, the same two-step confirm |
| Add server (test, where it runs, key) | custom server | "+ Add" → the same form in the detail pane |
| API key: set, replace, remove (`KeyProviders`) | Claude, OpenAI, Gemini | Detail of that row: group "Key"; the "get a key" link is kept |
| Cloud form: settings, credentials, save, remove, restart note | Bedrock, Vertex AI, Azure | Detail of that row (the same `CloudProviderForm` fields); "+ Add" → cloud account |
| Projects that allow a cloud fallback; BIM eval badges; policy notes; "servers not loaded" notice | page | Policy notes and notices above the card; the other two under it, unchanged |
| Switch; notice and warning before first use (`TurnOn`) | ACP, process, remote agents | Switch in the row and in the detail header; the notice opens in the detail pane and takes the focus |
| Details: program path, Check version | ACP, process agents | Detail: Status row and "Program" |
| Install, "Install missing agents", "How to install", install step, last log | ACP agents | Detail: "Program" (the dialog is unchanged); "Install missing agents" in "+ Add"; the step is the status line |
| "Can be delegated to" (locked for Google sign-ins) | all agents | Detail: its own row, the same lock text |
| Warning tag; Limited tag and note | agents | Tags in the row; the full text in the detail |
| Edit, Remove (`ProcessAgentForm`) | process agent | Detail: Edit opens the form in the pane; Remove in the header |
| Host, where it runs, streaming, skills, key set; Set key; Remove | remote A2A agent | Detail: group "Remote agent"; Set key in the pane; Remove in the header |
| Add command agent, Add remote agent | agents | "+ Add" at the end of the list; the forms open in the detail pane |
| Open at one agent from the chat picker (`requestAgentFocus`); links `#agents`, `#publish`, `#autodesk` | page | Kept: the agent is selected and its detail is shown |
| `agents.json` path and load error; Publish agents | page | Lead text and notice above the card; Publish under it |

`ModelsView.tsx` is the BIM model viewer. It is not part of this work.

### H.5 What we do not take, and why

| Their idea | Why not | What we show instead |
|---|---|---|
| "Usage access": read the vendor program's session history and sign-in, to show plan limits and reset credits | Rule 2 of 4.3: the Harness never reads, copies or sends a vendor's stored sign-in. Asking the vendor for limits with that sign-in is the same breach. We also dropped "share usage stats" on the welcome screen (D.1). | "Used in 30 days": runs, tokens in and out, and errors from **our own** events (`perf.stats`), with a link to Improve. A cost only when the user has set a price (`prices.json`) **[VERIFY in P05]**. For plan limits the text says: see your plan in the vendor's own program. |
| Vendor logos | Rule 8 of 4.3, changed by the owner 2026-12-18. | The vendor's own logo in Providers and apps (H-7); a kind icon where there is none. |
| "Usage providers", "Add hub", "Add HTTP source" | **[ASSUMPTION]** from the names only: extra sources of usage numbers, such as a shared team server or an HTTP address that reports use. We have no such source and need none: our numbers come from the event store on this PC. | Nothing. Team-wide numbers, if wanted, belong to L4 (audit log to the team folder). |
| Vendor rows such as a config folder path or "auto-compact after" | We may not read or edit a vendor's files. Compaction is the vendor program's own setting. A row per vendor would also put a vendor name in our labels. | One generic **Runtime** group: "Program path" and "Environment variables" (name and value). They are passed to the vendor's own, unmodified program when it starts (rule 3); the Core never opens the folders they point to. The help text names `CLAUDE_CONFIG_DIR` and `CODEX_HOME` as examples. Values are saved as plain text, so the help text says: do not put keys here. |
| Project and PC menus in the top line | One Core per PC; no per-project provider settings yet (H-4). | The caption with the PC name. |
| The "+" next to the display name | Its meaning is not clear from the picture. | One text field and "Reset" (back to the default name). |

### H.6 Tasks

Rules, STD checks, hot-file names (I18N, API, WIRE, DOCS), sizes and tiers: Appendix B.7.1. Ids are
P01–P06 (not the old P1–P6 of Appendix A.6). **Wave 1: P01 and P02 in parallel.** Then P03 and
P04 can be written in parallel, but both touch I18N and `app.css`: merge one at a time. Then P05,
then P06.

##### P01 — `ListDetail` component and status helper

- **Goal.** One list + detail component for both sections, and one pure function for the status
  line. No screen changes yet.
- **Files.** New `apps/desktop/src/views/ListDetail.tsx`, `ListDetail.test.tsx`, `connStatus.ts`,
  `connStatus.test.ts` (same folder). A CSS block `.ld-*` in `apps/desktop/src/app.css`.
- **What to build.** `ListDetail` props: `label`, `groups` (label; items with id, title, icon,
  status node and an optional `end` node for the switch), `selected`, `onSelect`, `detail`,
  `footer`. Behaviour of H-8 and H-9: two panes; one pane with Back when narrow; Up and Down; the
  focus rules; the selection kept in `sessionStorage` as `Sections.tsx` does. `connStatus.ts`:
  `accountStatus(health, modelCount, hasKey)` and `agentStatus(agent, job)` return
  `{ cls, key, detail? }` for the table in H-6. Its own strings (`prov.back`) go in the new
  `prov` namespace; all other text comes in as props.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run ListDetail connStatus`: selecting a
  row sets `aria-current`; the switch is not inside the row button; Down moves the focus; in
  narrow mode a select shows the detail and Back returns the focus to the row; every row of the
  H-6 table has a case. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** I18N; `app.css`: P03, P04.

##### P02 — Core: rename an account, runtime settings of an agent

- **Goal.** Store a display name per provider account, and a program path and environment
  variables per ACP agent.
- **Files.** New `packages/protocol/src/connSettings.ts` (+ test) and
  `apps/core/src/api/connSettingsRpc.ts`; `apps/core/src/providers/registry.ts` and `servers.ts`;
  `apps/core/src/agents/state.ts` and the file that starts ACP agents (`acp.ts` or `spawn.ts`);
  `packages/protocol/src/agents.ts` (one optional field), `devices.ts`; one import and one spread
  line in `api.ts`; wiring in `server.ts`. New `apps/core/test/connSettings.test.ts`.
- **What to build.** Follow `ops.ts` + `opsRpc.ts`. `provider.rename { accountId, label }` (at
  most 80 characters; an empty label goes back to the default) → `ProviderAccount`; names survive
  a restart. `agents.setRuntime { id, program?, env? }` for ACP agents only: at most 20 variables;
  names match `[A-Z_][A-Z0-9_]*`; a value has at most 2000 characters; `PATH`, `NODE_OPTIONS` and
  names that start with `T3_` are refused. It returns the `AgentDescriptor` with a new optional
  `runtime` field. The values are used when the agent starts and by `agents.check`; an empty call
  clears them. Both methods are UI only (`DEVICE_NEVER_METHODS`). The Core passes the variables
  on and never opens the folders they point to.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run connSettings v1Scopes`: a rename is kept
  after a reload; reset works; a refused variable name gives a clear error; the started program
  gets the variables (a fake program in the test); a paired device is refused. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** API, WIRE.

##### P03 — Providers section: list and detail

- **Goal.** Connections → Providers uses `ListDetail`, with every action of H.4.
- **Files.** New `apps/desktop/src/views/ProvidersPanel.tsx` (+ test). `ConnectionsView.tsx` (the
  `providers()` block moves out), `KeyProviders.tsx`, `CloudProviderForm.tsx` (so that one kind
  can show in the detail pane), `app.css`, I18N.
- **What to build.** The groups of H-2; a detail pane per kind as in H.3 and H.4; the "+ Add"
  menu; the caption of H-4; "Check all" with the time (H-5); policy notes and notices above the
  card; project consents and BIM eval badges under it. No new RPC.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run ProvidersPanel`: each group shows its
  accounts; Check changes the status line and the model count; the queue field calls `queue.set`;
  Remove needs the second click; a key row without a key shows "No key" and the key field;
  "Check all" calls `provider.health` once per account. The other Connections tests still pass
  (change selectors only, never the expected behaviour). Then STD.
- **Size / tier.** M / sonnet. **Depends on.** P01.
- **Files shared with.** I18N; `app.css` and `ConnectionsView.tsx`: P04.

##### P04 — Agents section: list and detail

- **Goal.** Connections → Agents uses `ListDetail`, with every action of H.4.
- **Files.** `apps/desktop/src/views/AgentsPanel.tsx`, `AgentsPanel.test.tsx`, `app.css`, I18N.
  `ProcessAgentForm.tsx`, `RemoteAgentForm.tsx`, `AgentInstallDialog.tsx`: only where they mount.
- **What to build.** Groups from `agentGroups.ts`; the row switch; the detail pane in the order
  of H.3; `TurnOn` and the forms open in the pane; `requestAgentFocus` selects the agent; "Check
  all" runs `agents.check` for installed agents. `AgentRow`, `TurnOn`, `isOn` and `acceptNotice`
  are also used by `WelcomeParts.tsx`, `WelcomeView.tsx` and `AgentPicker.tsx`: keep them working.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run AgentsPanel WelcomeView
  AgentInstallDialog`: turning on an agent with a notice shows the notice, and only its button
  sends `acceptNotice`; the switch of an agent that IT turned off is disabled; the delegation
  switch of a Google sign-in agent is locked; Install opens the dialog; a process agent can be
  edited and removed; a remote agent's key can be set. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** P01.
- **Files shared with.** I18N; `app.css`: P03.

##### P05 — Display name, Runtime group, use numbers

- **Goal.** The three new blocks of the detail pane.
- **Files.** `ProvidersPanel.tsx`, `AgentsPanel.tsx`, new `apps/desktop/src/views/RuntimeForm.tsx`
  (+ test), I18N.
- **What to build.** "Display name" with "Reset" on accounts (`provider.rename`). "Runtime" on ACP
  agents: the program path (placeholder: the program found) and a name / value table for
  environment variables, with the help text of H.5; Save calls `agents.setRuntime`; "Reset" clears
  it. "Used in 30 days" from `perf.stats` (match rows by model or agent key; show nothing when
  there is no row); a cost only if a price is set. No row for one vendor and no vendor name in a
  label.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run RuntimeForm ProvidersPanel
  AgentsPanel`: rename and reset; a bad variable name shows the Core's error; no use block when
  there are no runs. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** P02, P03, P04.
- **Files shared with.** I18N.

##### P06 — Docs sync

- **Goal.** The docs say what the page does now.
- **Files.** `docs/architecture.md` (4.4: display name; 5.5: runtime settings and the rule "passed
  to the program, never read"), `apps/desktop/src/i18n/GLOSSARY.md` (Display name, Environment
  variable), `README.md` if it describes the page, `CHANGELOG.md`, the rows in `roadmap/tasks.md`.
- **What to build.** Text only.
- **Checks.** Links resolve; no model id anywhere; STD.
- **Size / tier.** S / haiku. **Depends on.** P03, P04, P05.
- **Files shared with.** DOCS.

### H.7 Questions for the owner

| # | Question | Blocks | Recommended default |
|---|---|---|---|
| QP1 | One list for model accounts and agents together, or two sections with the same layout? | P03, P04 | **Two sections** (H-1): it keeps "who pays, whose rules" clear. |
| QP2 | Should a model account have an on/off switch too (keep the key, hide the account from the model picker)? | — (a later task) | **Not now.** It needs a new Core state; removing the key already works. |
| QP3 | May the page start checks by itself when it opens? | P03, P04 | **No.** Checks start on a click ("Check all"), as today. |
| QP4 | Runtime: is "program path + environment variables" enough, or do you want named rows per vendor program? | P02, P05 | **Generic rows only.** Named rows put vendor names in our labels (rule 8) and need upkeep per vendor. |
| QP5 | Do you need plan limits or "credits left" on this page? | P05 | **No.** We cannot read them without the vendor's sign-in (rule 2). We show our own run and token numbers. |
| QP6 | Per-project provider settings (the "for project … on PC …" line)? | — | **Later**, with L3 (`.t3lab/project.json`). Now: a caption with the PC name. |
