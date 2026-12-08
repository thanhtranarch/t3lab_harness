# Permissions and approvals

Every tool an agent uses has a **risk class**. The permission **mode** and your **rules** decide whether a call runs, asks you first, or is refused. This is the same for the built-in Assistant and for external agents such as Codex and Claude Code.

## The three modes

| Mode | What happens |
|---|---|
| **Ask** (default for new chats) | Reads run. Every other tool asks first. |
| **Read-only** | Only tools that read run. Every write, command and network call is refused. |
| **Auto-approve** | Every tool of every agent runs without asking. Only your **Deny** rules still stop a call. |

Set the default under **Settings → Permissions**. Each project can start its chats in another mode (**Default for chats in a project**). A single chat has its own mode in the composer (the mode box); the chat's own mode wins over the project's, and the project's over the default.

## Risk classes

Read, write, destructive, execute (runs a command, a script or another agent) and network. Settings → Permissions lists every tool with its class, what happens now, and why.

In **Ask**:

- Read runs.
- Write asks.
- Destructive (deletes or overwrites), execute and network ask **every time**.
- Tools that work on files in Revit or AutoCAD (open, save, export), MCP tools whose server does not say what they do, and some unclassified actions of an agent also always ask.

## The approval card

When a call needs your answer, a card shows the tool, its arguments and why it asks. Choices:

- **Allow once**.
- **Allow for this chat** and **Always allow in this project**: offered only for ordinary writes. They add a rule (see below). Destructive, execute, network and the always-ask calls get only **Allow once** and **Deny**.
- **Deny**.

The card shows in the chat. If the chat is not on screen, or the call comes from an agent using the `t3lab` command, it floats at the bottom right (**Waiting for your approval**). A paired phone with the Approve scope can answer too, see [Phone](phone-pairing.md).

A call from a website through the [web connector](web-chats.md) is answered once: nothing is remembered from it.

## Rules

Under Settings → Permissions → **Rules** you can add a rule: **Allow**, **Ask** or **Deny** for a tool (`files__write`, or a glob such as `revit__*`) or a risk class, in one project or everywhere, optionally only when an argument matches a pattern (for example `path` matches `docs/**`).

- The narrowest place wins: this chat, then the project, then everywhere. In one place **Deny** beats **Ask** beats **Allow**.
- Rules are saved in `permissions.json`. **Only the app can change rules**: not the CLI, not a phone.
- A rule cannot allow a destructive tool unless it names that tool or the class destructive. The form warns you.
- A rule that allows network or execute tools still asks when the run has already read outside content (a PDF, a web page, an MCP result, or Revit or AutoCAD text).

## Protected files

In Ask and Read-only, an agent may not write these at all (the call is refused, not asked): the folders `.git`, `.claude`, `.codex`, `.agents`; the files `mcp.json`, `permissions.json`, `policy.json`; and model files (`.rvt`, `.dwg`, `.dxf`, `.ifc`, `.nwd`). Agents work in the open Revit or AutoCAD document instead.

## Auto-approve

Auto-approve is for experts. In a chat with Auto-approve on:

- **Every** tool of **every** agent runs without asking, with no exceptions: writes, deletes, commands, the network, Revit and AutoCAD changes without a preview. The protected files above are not protected either.
- An external agent's own sandbox and approvals are switched off too.
- Only your **Deny** rules still stop a call.
- The chip **Auto-approve on** shows in the composer, with **Stop** while a run goes. The run summary lists the calls as **Auto-approved (N)**.
- Text-file writes made with T3Lab's own file tool keep the old text in a change set, so you can press **Undo** on the run summary or in the change set. Nothing else is undone from here.

Auto-approve does **not** apply to: scheduled runs (always read-only), websites using the web connector, remote A2A callers, and a `t3lab` call that names another chat (that call is decided as in Ask).

## IT policy

The IT policy can cap the mode (`maxMode`, for example Read-only) and can turn Auto-approve off (`autoApprove`). A capped mode is greyed out in the app with the reason. See [docs/it-deployment.md](../it-deployment.md).
