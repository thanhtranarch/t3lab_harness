# Permissions and approvals

Every tool an agent uses has a **risk class**. The permission **mode** and your **rules** decide whether a call runs, asks you first, or is refused. This is the same for the built-in Assistant and for external agents such as Codex and Claude Code.

## The two modes

| Mode | What happens |
|---|---|
| **Auto** (default for new chats) | Every tool of every agent runs without asking. It asks only before deletes, Sync with Central, saving over a model file, Purge, starting [desktop control](desktop-control.md), making a task from a chat, and the tools of an MCP server you marked untrusted. Your **Deny** rules still stop a call. |
| **Accept edits** | Reads run. Edits run without asking: changes to the open Revit or AutoCAD document, file writes inside the project folder, change sets. It asks before commands and code, network calls, file writes outside the project folder, Revit or AutoCAD tools that work on files (export, save), MCP tools whose server does not say what they do, and everything Auto asks about. |

Set the default under **Settings → Permissions**. Each project can start its chats in another mode (**Default for chats in a project**). A single chat has its own mode in the composer; the chat's own mode wins over the project's, and the project's over the default.

### The mode chip

The chip in the composer shows the chat's mode with a small icon. Click it to open **Permission mode**: each mode with a line on what it does, and a check on the current one. While the list is open, press **1** for Accept edits or **2** for Auto. **Esc** closes it. In Auto, **Stop** shows next to the chip while a run goes.

If your organization's policy holds every chat at **Ask** or **Read-only**, the chip shows that level with a lock and cannot be opened. Its tooltip names the policy file. In **Ask** every call that is not a read asks; in **Read-only** only tools that read run.

### Modes saved by an older version

The app reads the old modes and saves them under the new names: **Auto-approve** becomes **Auto**; **Ask** and **Read-only** become **Accept edits**. This is for your own settings, a project's default and each chat's mode. The IT policy keeps its Ask and Read-only.

## Risk classes

Read, write, destructive, execute (runs a command, a script or another agent) and network. Settings → Permissions lists every tool with its class, what happens now, and why.

In **Accept edits**:

- Read runs.
- Write runs, when it is an edit: a change to the open document, a file inside the project folder, a change set. A file write outside the project folder asks.
- Destructive (deletes or overwrites), execute and network ask **every time**.
- Tools that work on files in Revit or AutoCAD (open, save, export), MCP tools whose server does not say what they do, MCP tools of an untrusted server, some unclassified actions of an agent (such as moving files) and writes from a weak model also always ask.

In **Ask** (only when your organization's policy sets it), reads run and every other call asks.

## The approval card

When a call needs your answer, a card shows the tool, its arguments and why it asks. Choices:

- **Allow once**.
- **Allow for this chat** and **Always allow in this project**: offered only for ordinary writes. They add a rule (see below) that counts for 30 days. A rule for a Revit or AutoCAD tool also stops counting when the add-in version changes. Destructive, execute, network and the always-ask calls get only **Allow once** and **Deny**.
- **Deny**.

The card shows in the chat. If the chat is not on screen, or the call comes from an agent using the `t3lab` command, it floats at the bottom right (**Waiting for your approval**). A paired phone with the Approve scope can answer too, see [Phone](phone-pairing.md).

A call from a website through [Desktop remote](web-chats.md) is answered once: nothing is remembered from it.

## Rules

Under Settings → Permissions → **Rules** you can add a rule: **Allow**, **Ask** or **Deny** for a tool (`files__write`, or a glob such as `revit__*`) or a risk class, in one project or everywhere, optionally only when an argument matches a pattern (for example `path` matches `docs/**`).

- The narrowest place wins: this chat, then the project, then everywhere. In one place **Deny** beats **Ask** beats **Allow**.
- Rules are saved in `permissions.json`. **Only the app can change rules**: not the CLI, not a phone.
- A rule cannot allow a destructive tool unless it names that tool or the class destructive. The form warns you.
- A rule that allows network or execute tools still asks when the run has already read outside content (a PDF, a web page, an MCP result, or Revit or AutoCAD text).

## Protected files

In every mode, Auto included, an agent may not change a file in a **Published** or **Archived** folder of the CDE.

In Accept edits (and in the policy's Ask and Read-only), an agent may not write these at all (the call is refused, not asked): the folders `.git`, `.claude`, `.codex`, `.agents`; the files `mcp.json`, `permissions.json`, `policy.json`; and model files (`.rvt`, `.dwg`, `.dxf`, `.ifc`, `.nwd`). Agents work in the open Revit or AutoCAD document instead.

## Auto

In a chat in Auto:

- **Every** tool of **every** agent runs without asking: writes, commands, the network, Revit and AutoCAD changes. The protected files above are written too, except model files and Published or Archived files.
- It still asks before deletes, Sync with Central, saving over a model file, Purge, starting [desktop control](desktop-control.md), making a task from a chat, and the tools of an MCP server you marked untrusted.
- If you set a lowest score under **Settings → Permissions → Writes from a weak model**, writes from a model below it are previewed and ask, in Auto too.
- An external agent's own sandbox and approvals are switched off too. In Accept edits they stay on.
- Only your **Deny** rules still stop a call.
- **Stop** shows next to the chip while a run goes. The run summary lists the calls as **Ran without asking (N)**.
- Text-file writes made with T3Lab's own file tool keep the old text in a change set, so you can press **Undo** on the run summary or in the change set. This is the same for edits in Accept edits. Nothing else is undone from here.

Auto and Accept edits do **not** apply to: scheduled runs (always read-only), websites using Desktop remote, messages to [several agents](several-agents.md), remote A2A callers, and a `t3lab` call that names another chat (that call is decided as in Ask).

Agents that work side by side (subagents, team members with tasks at the same time, and the answers a judge agent compares) are a partial exception: the file and model changes they make with T3Lab's tools wait in their own change sets, and a change that cannot be staged asks you. Their other tools follow the chat's mode. An external agent (Codex, Claude Code) asks you before each edit or command of its own tools, also in Auto; an edit you allow is written at once.

In a message to several agents, an external agent with the pencil keeps what the chat's mode gives its own tools: full access in Auto. See [Several agents](several-agents.md#can-edit).

## IT policy

The IT policy can cap the mode (`maxMode`: Auto, Accept edits, Ask or Read-only) and can turn Auto off (`autoApprove`, which caps every chat at Accept edits). A capped mode is greyed out in the app with the reason; a cap at Ask or Read-only locks the chip. See [docs/it-deployment.md](../it-deployment.md).
