# T3Lab Harness — Plugins, Skills and the Add-in Builder

> **Note (2026-11-30):** the Revit and AutoCAD add-ins no longer live in this repo and no longer use a
> named pipe. They are thanhtranarch/t3lab_mcp-revit and thanhtranarch/t3lab_mcp-cad (TCP on
> 127.0.0.1, see docs/architecture.md 6.7). Where this draft talks about "the T3Lab add-in" and its
> pipe, read it as background for the design, not as the current implementation.

| | |
|---|---|
| Status | Draft v0.1 (a design, not a description of the app). Since then skills (`.t3lab/skills/`) and Builder script and HTTP tools were built in a simpler form: see [features.md](features.md); plugins and the add-in builder are not built |
| Date | 2026-11-26 |
| Audience | Owner, developers, UI designer, company BIM admins |
| Depends on | [architecture.md](architecture.md) sections 3, 5, 6, 7, 9, 10, 11, 12 |

Labels are the same as in `architecture.md`: **[DECISION]**, **[ASSUMPTION]**, **[VERIFY]**.
This document adds one more: **[UNSURE]** — a statement about another product (Claude, Revit)
that we believe but could not confirm from memory. Check it before building on it.

Two systems that share one library, one signing model and one approval flow: (1) **plugins and
skills** — skills, commands, agents, hooks and MCP servers bundled and shared, modelled on Claude
Code plugins; (2) the **add-in builder** — tools that run *inside* Revit (later AutoCAD, Civil 3D,
Navisworks), written by a user or an agent, tested, approved, signed and rolled out.

## 1. Goals and non-goals

### 1.1 Goals

| # | Goal |
|---|---|
| P1 | A BIM engineer can write a **skill** ("how we dimension precast column sheets") once, and every agent uses it only when it is relevant, without filling the context window. |
| P2 | Skills, commands, agents, hooks and MCP servers can be **bundled into one plugin** and installed with one click. |
| P3 | Plugins can be shared at four levels: **Mine, Shared with me, Team, Company**, with versions and enable/disable. |
| P4 | Every plugin **declares the permissions it needs**; the user sees them before install and again when they grow. |
| T1 | A user or an agent can create a **Revit tool** (for example "PC sheet dims") and test it on a connected Revit **without restarting Revit** in most cases. |
| T2 | Model-changing tools always run in **one named transaction**, support **dry-run/preview**, and can be undone. |
| T3 | Tools move through **draft → testing → approved → released → retired**; only an admin can approve; released packs are **signed and hash-checked** on every machine. |
| T4 | Admins can see **which PC runs which tool pack version**, and can **roll back** in minutes. |
| T5 | Agents call released tools as normal **MCP tools**, with the same permission prompts as other tools. |

### 1.2 Non-goals

- Not a public app store and no T3Lab cloud service: the marketplace is a signed index on a
  company share or static HTTPS folder (keeps architecture §1.3).
- Not a real sandbox for in-process code: controls are review, signing, permissions and host
  API limits, not isolation (§9).
- Not a pyRevit or Dynamo replacement; no compiled C# tools in the first builder release (§11).
- No automatic "learning" that changes skills without a human accepting it.

### 1.3 Tension with `architecture.md` [ASSUMPTION]

`architecture.md` §1.3 says "not a team product in v1", but Team/Company sharing, approvals
and telemetry need a shared place and an identity. This design stays serverless: a **company
feed folder** (SMB share or static HTTPS) plus **signing keys** as identity. If a T3Lab account
or company server comes later (architecture 13.2 #2–3), the feed moves there unchanged.

## 2. Concepts and vocabulary

| Term | Meaning |
|---|---|
| **Library** | Everything a user can use: agents, skills, commands, workflows, tools. One screen, one data model. |
| **Plugin** | A folder (or `.t3plugin` zip) with a `plugin.json` manifest that bundles skills, commands, agents, hooks, MCP server entries and tool packs. The unit of install, version and sharing. |
| **Skill** | A folder with `SKILL.md` (frontmatter `name`, `description` + Markdown body) and optional extra files. Loaded into context only when relevant. |
| **Command** | A Markdown prompt file run with `/name args`. Same idea as `COMMAND` in `architecture.md` §7.1. |
| **Agent** | An `AgentProfile` (architecture §5.2) defined in a Markdown file: prompt, model, tools, skills, limits. An agent can be a **team** of sub-agents. |
| **Workflow** | A saved orchestration (pipeline / parallel + judge, architecture §5.6) of agents and commands. Can run on a **schedule**. |
| **Hook** | A rule that runs on a bus event (before a tool call, after a run...) and can block or annotate. |
| **Tool** (host tool) | Code or a recipe that runs inside a host app (Revit) through the T3Lab add-in. Exposed to agents as an MCP tool. |
| **Tool pack** | A signed zip of tools + `pack.json` for one host, one host version range and one `host_api` version. The unit of approval and rollout. |
| **Host runtime** | The part of the T3Lab add-in that loads tools, runs them on the UI thread, manages transactions, preview and undo. |
| **host_api** | Integer version of the contract between tools and the host runtime (`T3Lab.Host.Api`). Breaking change = new number. |
| **Channel** | Where a pack version is visible: `dev` (author only), `pilot` (approved; approver + pilot PCs), `stable` (released; all PCs of that host version). |
| **Feed** | The company folder or URL that holds signed indexes, plugins, packs and telemetry heartbeats. |
| **Publisher key / policy** | A person's Ed25519 key pair. The signed `policy.json` in the feed lists admin keys, publishers, approval rules, channels and the telemetry switch. |

## 3. What we learn from Claude plugins

Only what we use. Things marked **[UNSURE]** must be re-checked in the current Claude Code docs.

| Claude Code concept | What we are sure of | What we take |
|---|---|---|
| Plugin manifest | A plugin is a folder with `.claude-plugin/plugin.json` (`name` required; `version`, `description`, `author` optional). | One JSON manifest per plugin. We add permissions, signatures and host targets. |
| Components | At the plugin root: `commands/`, `agents/`, `skills/`, `hooks/hooks.json`, `.mcp.json`. | Same folder idea, our own names. |
| Skills | A folder with `SKILL.md`, YAML frontmatter `name` and `description`. Only name + description are loaded at start; the body is read when the skill is relevant; extra files and scripts are read only when needed ("progressive disclosure"). | Exactly this three-level loading. |
| Commands | Markdown files; file name = command name; `$ARGUMENTS` is replaced by what the user typed; optional frontmatter like `description`, `argument-hint`, `allowed-tools`. Recent versions merge commands into skills **[UNSURE]**. | Markdown command files with frontmatter. We keep commands separate from skills because users understand "/command" better. |
| Subagents | Markdown files with frontmatter (`name`, `description`, `tools`, `model`) and a prompt body; each runs in its own context window. | Agent files in the same style; "team" is our addition. |
| Hooks | Events such as `PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `Stop`, `SessionStart`; a hook command gets JSON on stdin and can block the action. | Same event idea on our bus; script hooks only later. |
| Marketplace | A git repo or folder with `.claude-plugin/marketplace.json` listing plugins; added with `/plugin marketplace add`, installed with `/plugin install name@marketplace`. | A signed `index.json` in a feed folder. |
| Scopes | Settings at user, project, local and enterprise-managed level. | Mine / Shared with me / Team / Company. |
| Signing | We do not know of plugin signing in Claude Code **[UNSURE]**. | We add Ed25519 signing because our plugins can change BIM models. |

## 4. Plugin and skill format

### 4.1 Folder layout

```
pc-precast-sheets/                    plugin root (or pc-precast-sheets-1.3.0.t3plugin = zip)
  plugin.json                         manifest (required)
  SIGNATURES.json                     added by signing; never edited by hand
  README.md                           shown on the plugin page
  icon.png
  skills/pc-sheet-dimensioning/      SKILL.md (required) + rules.md, examples/ (loaded on demand)
  skills/cast-unit-json/SKILL.md
  commands/dim-sheets.md              -> /dim-sheets
  agents/precast-drawing-team.md      team agent; agents/sheet-checker.md ...
  workflows/morning-survey.json
  hooks/hooks.json
  mcp/servers.json                    MCP catalogue entries (architecture §6.2 format)
  toolpacks/revit-2027-hostapi2/      source of a tool pack (built into a signed zip, see §7.5)
```

Rules:

- Names are lowercase `a-z0-9-`, max 64 characters; the full id is `<publisher>/<name>`.
- Everything is text (except icons, samples and built packs), so diffs and review work. All
  folders are optional; a plugin may contain only skills.

### 4.2 Manifest `plugin.json`

```json
{
  "schema": "t3lab.plugin/1",
  "id": "acme-bim/pc-precast-sheets",
  "name": "PC precast sheets",
  "version": "1.3.0",
  "description": "Skills, commands and Revit tools for precast column (PC) shop drawings.",
  "publisher": { "name": "ACME BIM team", "keyId": "ed25519:7Q3k...Zp" },
  "license": "company-internal",
  "harness": { "min": "1.2.0" },
  "contents": {
    "skills": ["skills/*"], "commands": ["commands/*.md"], "agents": ["agents/*.md"],
    "workflows": ["workflows/*.json"], "hooks": "hooks/hooks.json", "mcpServers": "mcp/servers.json",
    "toolPacks": [{ "id": "acme-bim/pc-sheet-tools", "range": "^0.7.0" }]
  },
  "permissions": {
    "mcpTools": [
      { "tool": "mcp:revit/get_*", "risk": "read" },
      { "tool": "mcp:revit/tool.acme-bim.pc-sheet-*", "risk": "write" },
      { "tool": "hub:knowledge_search", "risk": "read" }
    ],
    "files": { "scope": "project", "write": false }, "network": { "hosts": [] },
    "hostWrite": ["revit"], "scripts": false, "secrets": []
  },
  "defaults": { "enabled": true, "skillsAutoLoad": true }
}
```

- `permissions` is a ceiling: an agent using the plugin never gets more, and the normal prompts
  (architecture §9.3) still apply inside it. `scripts: true` is needed for script hooks/skills.
- A new version that asks for more is **not** auto-enabled; the user sees a diff ("now also
  asks: network → api.example.com") and accepts or stays on the old version.

### 4.3 Skill file `SKILL.md`

```markdown
---
name: pc-sheet-dimensioning
description: >
  How ACME dimensions precast column (PC) shop drawing sheets in Revit: which views get
  dimension chains, offsets, and which tool to call. Use when the user asks to dimension,
  check or fix dimensions on PC sheets.
version: 1.3.0
tags: [revit, precast, sheets]
uses-tools: [mcp:revit/tool.acme-bim.pc-sheet-dims]
files: [rules.md, examples/column-C12.json]
---

# PC sheet dimensioning

1. Find PC sheets: sheet number starts with `PC-`. Each has an elevation view and a section view.
2. Before any change, run `pc-sheet-dims` with `"mode": "preview"` and show the summary.
3. Dimension chains: overall height first, then openings and inserts, offset 8 mm paper space.
4. For edge cases (corbels, column heads) read `rules.md` before acting.
5. Never dimension sheets whose status parameter is `Issued`.
```

- Required: `name`, `description` (max 500 characters; must say **what** and **when** — it is all
  the model sees until the skill loads). Optional: `version`, `tags`, `uses-tools` (checked
  against plugin permissions), `files` (extra files the model may read), `agents` (restrict use).
- Keep the body under about 3,000 tokens; longer material goes into extra files.

### 4.4 Command file

```markdown
---
description: Add dimension chains to PC sheets (preview first)
argument-hint: "<sheet numbers or 'selected'>"
agent: precast-drawing-team
skills: [pc-sheet-dimensioning]
---

Dimension these PC sheets: $ARGUMENTS

Follow the pc-sheet-dimensioning skill. Run a preview first, show me the summary table
(sheet, view, chains to add), and wait for my OK before the real run.
```

`$ARGUMENTS` is the full text after the command; `$1`, `$2` are words. The `/` menu in Chat
(architecture §11, screen 2) lists commands from all enabled plugins, grouped by plugin.

### 4.5 Agent file (with team)

```markdown
---
name: precast-drawing-team
description: Makes and checks precast column shop drawings in Revit.
based-on: t3lab/revit-assistant
model: claude-sonnet          # resolved through the provider layer, architecture §4
effort: medium
max-steps: 60
skills: [pc-sheet-dimensioning, cast-unit-json]
tools: [mcp:revit/*, hub:knowledge_search]
team:
  - { agent: drawing-maker,    role: "creates sheets and views" }
  - { agent: model-builder,    role: "places families from cast-unit JSON" }
  - { agent: kb-reader,        role: "answers from the precast knowledge base" }
  - { agent: sheet-checker,    role: "reviews each sheet, max 3 rounds" }
---
You lead a team. Split the work, use agent_delegate (Hub) for each member, and give the user
one summary with links to the sheets.
```

A team is a normal agent whose `team` list becomes the allowed targets of `agent_delegate`
(architecture §5.4). Depth and budget limits still apply.

### 4.6 Hooks `hooks/hooks.json`

```json
{ "hooks": [
  { "on": "tool.before", "match": "mcp:revit/tool.*", "kind": "rule", "message": "Run a preview before applying.",
    "rule": { "denyIf": { "arg": "mode", "equals": "apply" }, "unless": "previewDoneInRun" } },
  { "on": "run.finished", "kind": "prompt", "prompt": "List any sheet you changed that has no checker review yet." }
] }
```

Hook kinds: `rule` (declarative, safe, MVP), `prompt` (adds a message to the agent, MVP),
`script` (Node or Python with JSON on stdin, timeout 10 s, needs `scripts: true`, later).
Events: `run.started`, `message.before_send`, `tool.before`, `tool.after`, `run.finished`,
`context.compacted` — names match bus event types in architecture §5.3.

## 5. Discovery and context loading

### 5.1 Where plugins are found

| Order | Source | Folder / location | Scope label |
|---|---|---|---|
| 1 | Company policy "required" list | feed `plugins/` | Company (cannot be disabled by user if policy says `required`) |
| 2 | Team feeds the user subscribed to | feed `teams/<team>/plugins/` | Team |
| 3 | Shared with me | `data\plugins\shared\` (installed from a `.t3plugin` someone sent, or from feed with the user on its allow-list) | Shared with me |
| 4 | Mine | `data\plugins\mine\` | Mine |
| 5 | Project | `<project root>\.t3lab\plugins\` | Project (lives with the project folder) |
| 6 | Dev folders | any folder the user adds in dev mode | Dev (unsigned allowed, banner shown) |

On a name clash the narrower scope wins (Project > Mine > Shared > Team > Company), except
`required` company plugins. The Core watches these folders, checks signatures and indexes
every item in SQLite (`PLUGIN`, `PLUGIN_ITEM`, `PLUGIN_STATE`); the UI reads only the index.

### 5.2 Three loading levels

| Level | What goes into context | When | Budget |
|---|---|---|---|
| L1 index | `name` + `description` of every skill enabled for this agent and project | Every model call, in the stable (cached) part of the prompt | Max 60 skills or 4K tokens; over the cap, the Core keeps the best matches by embedding similarity to the project and shows "12 skills hidden" in the Context Inspector |
| L2 body | `SKILL.md` body | When the model calls Hub tool `skill_load(name)`, or when a command lists the skill | One body max 3K tokens; max 5 bodies per run before asking the model to drop one |
| L3 files | Extra files listed in `files` | Model calls `skill_read(name, path)` | Normal tool result limits; large files paged |

Where it fits in the context pipeline (architecture §7.3): L1 is a fixed block after tool specs
and before project instructions (so it is cached). L2 and L3 arrive as tool results and are
trimmed first when over budget, like other old tool results.

### 5.3 Native vs external agents

- **Native agents:** the Core controls the context; all three levels work as above.
- **External ACP agents** manage their own context. They get Hub tools `skills_list`,
  `skill_load`, `skill_read` and a one-line hint in the first prompt. Optional: copy skills into
  the agent's project skill folder (for Claude Code, `.claude/skills/`) **[UNSURE: check each
  CLI's rules; never write user-level folders without asking]**.

### 5.4 Enable / disable

Three switches in `PLUGIN_STATE`: per plugin, per project, per agent. A disabled plugin adds
nothing to L1, the `/` menu, hooks or MCP lists; files and versions stay.

## 6. Sharing, versions and marketplace

### 6.1 Scopes

| Scope | Who sees it | How it gets there | Who can change it |
|---|---|---|---|
| **Mine** | Only me | Created in the Library or imported | Me |
| **Shared with me** | Me + the people the author named | Author clicks Share → picks people (Windows user names from the company directory, or exports a `.t3plugin` file) | Author only; I can Duplicate to make my own |
| **Team** | Members of a team feed | Author publishes to `teams/<team>/` (needs team publisher key in policy) | Team publishers |
| **Company** | Everyone | Admin publishes to `plugins/` after approval | Admins |

**[ASSUMPTION]** "Shared with me" via the feed is an allow-list in the feed entry — a convenience,
not access control; real secrecy needs share folder permissions (IT) or a server later.

### 6.2 Versions

- Every save creates a **revision** (1, 2, 3 ...; "version 11" of an agent), kept locally with
  view, diff and restore. Publishing creates a **semver release** of the plugin (`1.3.0`); only
  releases are shared.
- Installed plugins pin a version; updates are offered, not forced, unless policy marks a
  version `required`. Duplicate records `basedOn: <id>@<version>` to show "upstream has 1.4.0".

### 6.3 Marketplace (local and company)

```
\\fileserver\t3lab-feed\               (or https://bim.example.com/t3lab-feed/)
  policy.json        policy.json.sig   company policy, signed by the company root key
  index.json         index.json.sig    list of plugins + tool packs + channels
  plugins\acme-bim\pc-precast-sheets\1.3.0.t3plugin
  teams\precast\index.json ...
  toolpacks\acme-bim\pc-sheet-tools\0.7.0\revit-2027-hostapi2.zip
  telemetry\<machine>.json             heartbeats (§7.8), if policy allows
```

- `index.json` entry: id, versions, sha256 per file, publisher key, approvals, channel, scope,
  minimum Harness version, permissions summary. The **local marketplace** uses the same format
  in `data\marketplace\` for first-party plugins shipped with the app.
- The Core polls the feed at start and every 30 minutes; offline, the cached index is used and
  installed items keep working. SMB uses the user's Windows rights; HTTPS uses the proxy
  settings in architecture §6.3.

### 6.4 Signing of plugins

- `SIGNATURES.json` = `{path, sha256}` for every file + Ed25519 signatures (roles `publisher`,
  `approver`, optional `t3lab`) over the canonical JSON (sorted keys, UTF-8, LF) of that list
  and `plugin.json` — the same idea as the updater signature in architecture §10.2.
- Checked on install, at every Core start (hashes only) and before any script runs. A failure
  disables the plugin and says why.
- Trust labels: **First-party**, **Company approved**, **Team**, **Colleague**, **Unsigned
  (dev)**; unsigned plugins load only from dev folders. Personal keys live in Credential
  Manager (architecture §9.1); the company root key stays **offline** and signs only `policy.json`.

## 7. Add-in builder (host tools)

### 7.1 Tool kinds

| Kind | What it is | Good for | Hot-load | Risk |
|---|---|---|---|---|
| **recipe** | JSON/YAML steps that call host primitives: `collect`, `filter`, `forEach`, `getParam`, `setParam`, `placeDimension`, `report`. Interpreted by the host runtime. | Simple, repeatable edits; tools made by agents | Always | Lowest: only primitives we wrote; limits enforced exactly |
| **python** | A Python script run by an embedded engine inside Revit, with a `ctx` object from the host. | Most user tools, e.g. "PC sheet dims" | Always (script is read again each run) | Medium: full Revit API reach from the script |
| **dotnet** | Compiled C# assembly against `T3Lab.Host.Api` and the Revit API. | Heavy or fast tools, UI, complex geometry | Limited, see §7.4 | Medium–High: full .NET reach |

**[DECISION]** Recipes and Python first; `dotnet` after the pack and approval flow is stable.

**Python engine [ASSUMPTION, VERIFY in spike]:** IronPython 3.4 (pure managed, no native DLL,
same engine for .NET Framework 4.8 and .NET 8). Alternative: CPython via pythonnet (full
Python 3 and numpy), but other add-ins (for example Dynamo or pyRevit) may load their own
`Python.Runtime` in the same process, and version conflicts are a known pain **[UNSURE how
bad it is today]**. Check that IronPython 3.4 runs inside Revit 2025+ on .NET 8.

### 7.2 Tool definition `tool.json`

```json
{
  "id": "pc-sheet-dims",
  "title": "PC sheet dims",
  "description": "Add dimension chains to precast column sheets (elevation + section views).",
  "kind": "python", "entry": "pc_sheet_dims.py", "risk": "write", "scope": "document",
  "limits": { "maxElementsChanged": 2000, "timeoutSec": 120 }, "supportsPreview": true,
  "input": {
    "type": "object",
    "properties": {
      "sheets": { "type": "array", "items": { "type": "string" }, "description": "Sheet numbers, or empty for selected sheets" },
      "offsetMm": { "type": "number", "default": 8 },
      "mode": { "enum": ["preview", "apply"], "default": "preview" }
    }
  },
  "output": { "type": "object", "properties": { "summary": { "type": "string" }, "rows": { "type": "array" } } }
}
```

The `input` schema becomes the MCP tool `inputSchema`. `risk` uses the classes in
architecture §9.3.

Sketch of the script (illustrative, not tested; `ctx.*` helpers are ours, `NewDimension` is the
public Revit API call — check its signature for the target year):

```python
# pc_sheet_dims.py — runs on the Revit UI thread, inside a transaction opened by the host
def run(ctx, args):
    for sheet in ctx.sheets(args["sheets"]):            # empty list = selected sheets
        for view in ctx.views_on(sheet):
            refs = ctx.column_references(view)          # returns a ReferenceArray
            line = ctx.chain_line(view, args["offsetMm"])
            ctx.document.Create.NewDimension(view, line, refs)
            ctx.report.add(sheet=sheet.SheetNumber, view=view.Name, chains=1)
    return ctx.report.result()
```

The script never opens its own `Transaction`; the host does (§7.3). Recipes cannot; for Python
this is a review rule and a static check, not a hard block.

### 7.3 Host runtime inside the T3Lab Revit add-in

Parts, inside `Revit.exe`: **loader → host runtime (`host_api` 2) → tool registry (recipe
interpreter, Python engine, dotnet tools) and executor → transaction policy**. The Core side
has the built-in Revit MCP server and a tool pack manager; both reach the loader through the
Shell's bridge host and the named pipe of architecture §6.7.

1. **Loader** (`T3Lab.Revit.Loader.dll`) is the only file named in the `.addin` manifest: small,
   Authenticode-signed, rarely changed. In `OnStartup` it opens the pipe, creates **one**
   `ExternalEvent`, registers one dockable pane "T3Lab Tools" and loads the host runtime. Tools
   appear as rows in this pane (and as MCP tools), so no ribbon buttons are added at run time.
   **[UNSURE]** dockable panes can only be registered at startup; we design as if this is true.
2. **Executor.** Requests are queued; `IExternalEventHandler.Execute(UIApplication)` runs one at
   a time on the UI thread. During a modal dialog or command the request waits, and the Core
   gets "Revit is busy" after the timeout (architecture §6.7).
3. **Transaction policy.**
   - `apply`: **one `Transaction`** named `T3Lab: <tool title>`, committed at the end. The user
     sees this name in Revit's Undo list and can press Ctrl+Z.
   - `preview` (dry-run): a `TransactionGroup`; the tool runs in an inner transaction; the host
     collects added / modified / deleted ids and an optional view image, then calls `RollBack()`
     on the group, so the document is unchanged. **[VERIFY]** that `Application.DocumentChanged`
     reports the inner commit before the rollback; if not, use the tool's own `ctx.report`.
   - An `IFailuresPreprocessor` collects warnings; errors roll back and return the messages.
     In workshared models, writes to elements owned by others fail and are reported by id.
4. **Undo from the Harness** is a **compensating transaction**: the host keeps a journal per run
   (created ids, old parameter values) and on request deletes the created elements and restores
   the values in `T3Lab: undo <tool>`. For other changes (moved geometry, deletions) the UI says
   "Use Ctrl+Z in Revit". We do not post Revit's own Undo command **[UNSURE if possible/safe]**.
5. **Limits:** elements changed per run (checked after commit via `DocumentChanged`; over the
   limit the host offers undo and flags the tool), timeout (cooperative cancel via
   `ctx.cancelled` — code stuck on the UI thread cannot be killed, Revit would hang), output size.

### 7.4 Hot-loading: what needs a restart

The honest limit: **.NET Framework 4.8 cannot unload an assembly** from the default AppDomain,
and Revit API objects cannot practically cross into a second AppDomain. **.NET 8 can unload**
through a *collectible* `AssemblyLoadContext`, but only when nothing holds a reference to its
types (event handlers, static caches, `ExternalEvent`s, `IUpdater`s, WPF windows).

| Change | Revit ≤ 2024 (.NET Framework 4.8) | Revit 2025+ (.NET 8) |
|---|---|---|
| Recipe or Python tool, new version | No restart | No restart |
| dotnet tool, new version | No restart: load with `Assembly.Load(byte[])` under a new identity; the old copy **stays in memory** until Revit closes. After 10 reloads per session the pane asks for a restart. | No restart: each pack version gets its own collectible ALC; old one unloaded. If unload does not finish (a reference is held), mark "restart recommended". |
| Host runtime update, same `host_api` | Restart | Host runtime in its own ALC → reload possible **[VERIFY: Revit API types must resolve from the default context]** |
| `host_api` major change | Restart | Restart (safer) |
| Loader or `.addin` change | Restart | Restart |
| Tool that registers Revit events, updaters or new ribbon items | Not allowed in tool packs (MVP); only the host may register | Same |

**[VERIFY]** Revit 2026+ may isolate add-in dependencies in its own load contexts; check how this
meets our ALCs. **[VERIFY]** the .NET runtime of Revit 2027. dotnet tools reference only
`T3Lab.Host.Api` and the Revit API (both from the default context); other dependencies ship in
the tool folder and load into the tool's ALC (.NET 8) or via `AssemblyResolve` with exact
versions (4.8).

### 7.5 Tool pack format

One pack = **one host + one runtime family + one `host_api`**. The builder produces several
zips from one source when a team supports several Revit years.

```
pc-sheet-tools-0.7.0-revit-2027-hostapi2.zip
  pack.json
  SIGNATURES.json
  tools/
    pc-sheet-dims/     tool.json  pc_sheet_dims.py
    pc-sheet-markers/  tool.json  markers.recipe.json
    pc-sheet-move/     tool.json  move.py
    pc-sheet-tags/     tool.json  bin/AcmeTags.dll  bin/AcmeTags.pdb
  tests/cases.json     inputs + expected summaries for test runs
  CHANGELOG.md
```

```json
{
  "schema": "t3lab.toolpack/1", "id": "acme-bim/pc-sheet-tools", "version": "0.7.0",
  "host": "revit", "hostVersions": ["2027"], "runtime": "net8", "hostApi": 2,
  "tools": ["pc-sheet-dims", "pc-sheet-markers", "pc-sheet-move", "pc-sheet-tags"],
  "permissions": { "risk": "write", "network": false, "files": "none" },
  "provenance": {
    "uploadedBy":  { "user": "ACME\\an.nguyen", "key": "ed25519:4f..", "at": "2026-11-20T09:12:00Z" },
    "approvedBy":  { "user": "ACME\\b.tran",    "key": "ed25519:9a..", "at": "2026-11-21T14:03:00Z" },
    "releasedBy":  { "user": "ACME\\b.tran",    "key": "ed25519:9a..", "at": "2026-11-24T08:30:00Z" }
  },
  "sha256": "c1d2...e9"
}
```

`provenance` is filled by the feed tooling, not by the author. `sha256` is the hash of the
canonical file list (`{path, sha256}` entries, without signatures), shown in the UI as the pack
hash; it does not change when approvers add signatures.

### 7.6 Lifecycle

Each **tool** has a working state: `draft`, then `tested` once its test thresholds (§7.7) are
met. Each **pack version** follows the diagram below; it can be approved only when all its
tools are `tested`.

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> testing: author submits for test
  testing --> draft: test fails or author edits
  testing --> approved: admin approves and signs
  testing --> draft: admin rejects with comments
  approved --> released: admin releases to stable
  approved --> retired: admin drops it
  released --> retired: admin retires it
  released --> released: rollback to this version
  retired --> released: admin re-releases
  retired --> [*]
```

| State | Where it runs | Who can do it |
|---|---|---|
| `draft` | Author's own Revit, dev channel, unsigned, yellow banner "DEV TOOL" in the pane | Author or an agent working for the author |
| `testing` | Author's Revit + any tester who joins the test; test runs are recorded | Author submits; testers run |
| `approved` | `pilot` channel: approver's own PCs + pilot machines named in policy | Admin |
| `released` | `stable` channel: every PC with a matching Revit year and `host_api` | Admin with `release` role |
| `retired` | Nowhere new; machines that run it switch to the version the channel points to | Admin |

Rules: a published version is **immutable** (any change = new version). "Rollback" re-points the
`stable` channel to an older released or retired version (the self-loop above). Only one version
per channel per host year is active. Agents drafting tools can never move them past `testing`.

### 7.7 Testing, approval and signing

1. **Test runs.** Every run in `testing` is recorded: document title, Revit build, input, preview
   summary, result, warnings, duration, optional image. Cases in `tests/cases.json` run with one
   click on an open sample model. A tool is `tested` after 2 good previews and 1 good apply
   **[ASSUMPTION: thresholds set in policy]**.
2. **Approvals queue.** The admin sees the diff against the previous version (code, manifests,
   permissions), test records, static checks (no `Transaction(` in scripts, no network or file
   imports in Python, dotnet references only allowed assemblies) and Authenticode status of DLLs.
3. **Approve** = admin's key signs `SIGNATURES.json`; version goes to `pilot`. **Release** = a
   second signature (same admin if policy allows) and the `stable` pointer. Policy option:
   author cannot approve own pack.
4. **dotnet DLLs** are also Authenticode-signed (architecture §10.3). Revit's unsigned-add-in
   warning covers assemblies named in `.addin` files **[UNSURE]**; our tool DLLs are loaded by
   the signed loader, so the Ed25519 check is *our* gate.
5. **Check on load.** The Core verifies signature chain → policy → hashes before copying a pack
   to `data\toolpacks\<id>\<version>\`; the loader checks hashes again before loading.

### 7.8 Rollout, rollback and telemetry

Path: feed `index.json` → Core on each PC polls → verifies → copies to `data\toolpacks\` →
sends `packs.changed` over the pipe → host runtime swaps at idle.

- **Channel pointers** in `index.json`: `{"revit-2027-hostapi2": {"stable": "0.7.0", "pilot": "0.7.1"}}`;
  only pilot machines and the approver's PCs use `pilot`.
- **Swap** happens between runs, never during one (dotnet per §7.4). If a restart is needed the
  pane shows "Restart Revit to finish update" and keeps the old version until then.
- **Rollback:** `stable` points to the previous version; PCs pick it up at the next poll (30 min;
  "Push now" makes Cores poll every minute for 10 minutes **[ASSUMPTION]**). The last 3 versions
  stay cached locally, so the switch needs no download.
- **Telemetry (company, opt-in by policy, shown to the user in Settings):** every 15 minutes
  and after each pack change the Core writes `telemetry\<machine>.json`:

```json
{ "machine": "BIM-PC-07", "user": "ACME\\an.nguyen", "harness": "1.2.3", "at": "2026-11-26T08:15:00Z",
  "hosts": [ { "app": "revit", "year": "2027", "hostApi": 2, "packs": [ { "id": "acme-bim/pc-sheet-tools",
    "version": "0.7.0", "state": "loaded", "runs24h": 31, "errors24h": 1, "restartPending": false } ] } ] }
```

No document names, no model data, no chat text. This gives the "Runs on: <PC names>" list and
error counts per version. With an HTTPS feed that is read-only, telemetry is off (no server).

### 7.9 Other hosts (later)

- **AutoCAD:** `.bundle` plug-in (architecture §6.7), document context, lock the document for
  writes; same unload limits (.NET Framework before 2025, .NET 8 from 2025).
- **Civil 3D:** AutoCAD host + Civil API; `host: civil3d`.
- **Navisworks:** .NET plug-in, mostly read tools (clash, properties) **[VERIFY threading and
  .NET version per year]**.
- `host_api` is versioned per host (`revit/2`, `autocad/1`); a pack always names one host.

## 8. How agents use plugins and tools at run time

- At run start the Orchestrator resolves the agent's enabled plugins → skill index (L1),
  commands, hooks, MCP servers.
- The built-in Revit MCP server lists released tools of each connected Revit as MCP tools named
  `tool.<publisher>.<tool-id>` and sends `notifications/tools/list_changed` when a pack changes.
- With several Revit instances (architecture §6.7) tools take a `target`. One agent at a time
  holds the **writer** role per document (shown in the chat header); others are readers.

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant O as Orchestrator
  participant M as Model
  participant H as Hub MCP
  participant R as Revit MCP server
  participant RV as Revit host runtime

  U->>O: /dim-sheets PC-101 PC-102
  O->>O: build context with skill index and command text
  O->>M: prompt
  M->>H: skill_load pc-sheet-dimensioning
  H-->>M: SKILL.md body
  M->>R: tool.acme-bim.pc-sheet-dims mode=preview target=Revit-1
  R->>RV: run request over named pipe
  Note over RV: ExternalEvent on UI thread, TransactionGroup then RollBack
  RV-->>R: preview 2 sheets, 6 chains, 0 warnings, image
  R-->>M: preview result
  M-->>U: summary table and request to apply
  U->>O: OK, apply
  O->>M: user message
  M->>O: tool call mode=apply
  O->>U: permission prompt with preview summary
  U-->>O: Allow once
  O->>R: tool.acme-bim.pc-sheet-dims mode=apply
  R->>RV: run request
  Note over RV: one Transaction named T3Lab PC sheet dims
  RV-->>R: done, 6 elements created, undo journal id
  R-->>M: result
  M-->>U: done, with Undo button
```

All tool calls pass through the Orchestrator (permissions, hooks, events); the preview call is
drawn directly to keep the diagram short. Hooks run at `tool.before` (step 13) and
`tool.after`; the rule hook from §4.6 would deny step 13 if no preview was made in this run.

## 9. Security model and permissions

### 9.1 Layers

Four layers, for plugins and host tools alike: **who made it** (signatures: publisher, plus
approver and releaser for packs), **what it may do** (`plugin.json` permissions as a ceiling;
`tool.json` risk, scope and limits), **each use** (permission prompt, architecture §9.3, with a
preview summary for host tools), **integrity and audit** (hash checks in Core and add-in loader,
bus events, test run records, telemetry).

### 9.2 Prompts for model-changing tools

- `read` tools, and any tool in `preview` mode (the host rolls back): allowed by default.
- `write`: ask, showing tool, pack version, trust label, target Revit and document, counts from
  the last preview ("adds 6 dimensions on 2 sheets") and a thumbnail. "Always allow" exists
  only for `released` tools, per project.
- `destructive` (deletes, moves many elements): ask every time; apply is refused if no preview
  was made in the same run.
- `draft` and `testing` tools: always ask, never "always allow", yellow DEV label.
- Read-only conversation mode (architecture §9.3) blocks all `write` host tools.

### 9.3 What we cannot protect against (say it clearly)

- Python and dotnet tools run **inside `Revit.exe` with full rights of the user**. They can read
  files, open network sockets and call any Revit API. Signing and review decide *who* we trust;
  they do not limit *what* trusted code can do. Recipes are the only truly limited kind.
- A tool looping on the UI thread hangs Revit; cooperative cancel helps only if the tool checks it.
- Write access to the feed lets someone replace files but not forge signatures (hash check
  catches it). Read access lets anyone read every plugin.
- If an admin's private key leaks, the attacker can approve packs. Mitigation: keys in
  Credential Manager, optional second approver, `policy.json` can revoke a key, and Cores
  re-check all installed packs against the revocation list on each poll.
- A malicious skill can attempt prompt injection; permission prompts are the real defence
  (architecture §9.5), and skills from unknown sources are labelled and off by default.

## 10. UI surfaces for the designer

These extend architecture §11 (screens 6, 14, 15). Names in `code` are the shared object names
for `packages/protocol`.

| # | Screen | Key data | Key actions |
|---|---|---|---|
| L1 | **Library** (tabs: All kinds, Agents, Skills, Commands, Workflows, Tools) with filter Mine / Shared with me / Team / Company / All | `LibraryItem`: kind, name, description, plugin, scope, version, trust label, enabled, last used | Search, filter, enable/disable, open, duplicate, new |
| L2 | **Tools sub-tabs**: System tools, Revit tools, Libraries, Approvals, Tool packs | Revit tools: `HostTool` title, kind, state chip (draft / testing / tested / approved / released), pack, last test run | Open, test, submit |
| L3 | **Plugin page** | Manifest, README, contents list, permissions, versions, signatures, "used by" agents | Install / update / disable / remove, share, view diff |
| L4 | **Install / update consent** (modal) | Permissions list, diff vs installed version, trust label, publisher | Accept, keep old version, cancel |
| L5 | **Skill editor** | Frontmatter fields with character counters, Markdown body, extra files, token estimate of body, "test trigger" box (type a request, see if the skill would be picked) | Save (new revision), publish, versions |
| L6 | **Agent editor** | Picture, name, description, based on, who can use it, model, effort, permissions, instructions, max steps, skills, enabled toggle, **Team** tab (sub-agents with roles), revision number | Save, share, versions, duplicate, delete, test chat |
| L7 | **Tool editor** | `tool.json` form, code editor (Python) or recipe step editor, input schema preview, connected Revit instances picker, test console with preview table and image, test run history | Run preview, run apply, undo, submit for test / approval |
| L8 | **Approvals queue** | Packs waiting: author, time, diff, permissions diff, static check results, test records | Approve and sign, reject with comment, open diff |
| L9 | **Tool packs** | Per pack version: state, target ("Revit 2027 · host_api 2"), uploaded / approved / released by + time + hash, "Runs on" machine list with state and errors | Upload pack, release, retire, roll back, push now |
| L10 | **Machines** (admin) | From telemetry: machine, user, Harness version, Revit years, pack versions, restart pending, last seen | Filter by pack/version, export CSV |
| L11 | **Marketplace** | Feeds (company, teams, local), entries with publisher, trust, scope, versions | Add feed, install, subscribe to team |
| L12 | **Schedules** (later) | Workflow, cron text in plain words ("every weekday at 08:00"), target folder, last runs with summary, enabled by admin | Create, enable (admin), open run conversation |
| L13 | **Chat additions** | Tool-call row with pack version, preview thumbnail, Undo button state; writer/reader role per Revit instance; skills loaded in this run (in Context Inspector) | Undo, open tool, open skill |
| L14 | **Policy** (admin) | Admin keys, publishers, pilot machines, thresholds, telemetry switch, required plugins, revoked keys | Edit and sign policy (needs company root key, offline) |

## 11. MVP vs later

This fits the roadmap in [roadmap/a-product-status.md](../roadmap/a-product-status.md) (Appendix A): plugins and skills land in **v1** (next to
Commands); the add-in builder is the core of **v2** "builder". Inside that, the order is:

| Phase | Scope | Not yet |
|---|---|---|
| **A. Skills & plugins, local** (v1) | Plugin folder + `plugin.json`; skills with L1/L2/L3 loading; commands; agent files incl. team; enable/disable; revisions; import/export `.t3plugin`; scopes Mine + Project; rule and prompt hooks; Library screen | Feeds, signing, script hooks |
| **B. Revit tools, own machine** (v2 start) | Host runtime with ExternalEvent executor, transaction policy, preview, undo journal; `python` and `recipe` kinds; tool editor and test console; dev channel; MCP exposure; Revit 2024 (net48) and 2025+ (net8) | Packs, approvals, dotnet |
| **C. Company flow** | Feed on SMB share; `policy.json`; Ed25519 signing; tool packs; approvals queue; pilot/stable channels; rollback; telemetry; scopes Shared with me / Team / Company; plugin marketplace | HTTPS feed with telemetry, staged % rollout |
| **D. Later** | `dotnet` tools with ALC hot-load; script hooks; AutoCAD / Civil 3D / Navisworks hosts; schedules; review rounds and "turn review comments into rules" (a skill update proposed by an agent, accepted by a human); staged rollout by percent; optional company server | — |

Spike before phase B (about 1 week): IronPython 3.4 inside Revit 2024 and 2025; preview with
`TransactionGroup.RollBack` + `DocumentChanged`; compensating undo for created elements;
collectible ALC load/unload of a tiny dotnet tool in Revit 2025.

## 12. Risks

| # | Risk | Impact | What we do |
|---|---|---|---|
| X1 | A released tool damages many models (wrong dimensions, deleted elements) | High | Preview first, one transaction, element limits, pilot channel before stable, fast rollback, compensating undo |
| X2 | In-process code is not sandboxed | High | Say it in the UI; recipes for agent-made tools; review + static checks; signatures; key revocation |
| X3 | .NET 4.8 cannot unload; memory grows with dotnet reloads | Medium | Python/recipe first; reload counter and restart prompt; dotnet only in phase D |
| X4 | ALC unload silently fails on .NET 8 (held references) | Medium | Tools may not register events; host checks `WeakReference` to the ALC after unload and shows "restart recommended" |
| X5 | Python engine conflicts with other add-ins (Dynamo, pyRevit) | Medium | IronPython in its own assembly names; spike on PCs with Dynamo + pyRevit installed |
| X6 | Revit version spread (2023–2027) and two .NET families multiply test work | Medium–High | One pack per runtime family; test cases in pack; CI builds both targets |
| X7 | Feed on a file share: slow, offline, wrong permissions | Medium | Local cache, last-known index, clear "feed not reachable" state |
| X8 | Too many skills fill the context; skill text used for prompt injection | Medium | L1 cap with ranking, hidden skills shown in Context Inspector; trust labels, unknown skills off by default |
| X9 | Admin bottleneck: approvals wait days | Medium | Several admins in policy, queue notifications, pilot channel lets the approver keep using the tool |

## 13. Open questions

1. **Identity:** are Windows domain names + personal Ed25519 keys enough, or is a T3Lab account / SSO needed?
2. **Feed location:** SMB share, internal HTTPS, or a git repo? Telemetry needs write access.
3. **Python:** is IronPython (Python 3.4 syntax, no numpy) acceptable, or is CPython a must (risk X5)?
4. **Revit years:** which years at launch? Is Revit 2027 the first target, and on which .NET?
5. **Approval rule:** one admin, author ≠ approver, or two approvers for `destructive` tools?
6. **Existing code:** which pyRevit scripts or C# commands should become the first packs?
7. **Telemetry:** may machine and Windows user names be stored on the share (privacy, local law)?
8. **Agent-made tools:** may agents write `python` tools, or only `recipe` tools?
9. **Company root key:** who holds it, and where is it kept offline?
10. **Outside the company:** will plugins ever be shared between companies (needs T3Lab signing and review)?
