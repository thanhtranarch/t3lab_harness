# The t3lab command: let other agents use T3Lab tools

`t3lab` is a small command-line program. It lets an agent that runs in a shell (Claude Code, Codex, Gemini CLI) use the T3Lab Harness tools without loading every tool description, which saves tokens. It also lets other apps (Claude Desktop, Cursor, and others) use T3Lab as an MCP server. To put `t3lab` on your PATH, see the [Welcome page](welcome-page.md).

The app must be running. Every call goes to the running app with its own access token, and **a tool that changes data follows the permission mode of the Agent CLI chat**: in **Auto** (the default) it runs without asking, except deletes and the other calls that always ask. See [Permissions and approvals](permissions-and-approvals.md).

## Turn it on

Open **Connections → AI services → Providers and apps**. In the group **Other apps**, the entry **Agent CLI** shows whether CLI access is on.

- **On.** The app has written a file `core.json` in its data folder with the port and a token. The `t3lab` command reads it. Agents that the app starts get the port and token from their environment instead (`T3_CORE_PORT`, `T3_CORE_TOKEN`).
- **Off.** Press **Connect** for an app in the list (it turns CLI access on), or start the Core with `T3_CLI_ACCESS=1`.

If `core.json` is stale (the app is not running), the command says so.

The calls of the CLI appear in the project's **Agent CLI** chat.

## Commands

| Command | What it does |
|---|---|
| `t3lab guide` | A short note to paste into an agent's `CLAUDE.md` or `AGENTS.md`. The same note is under **Note for the agent's CLAUDE.md or AGENTS.md** in the app, with a **Copy** button. |
| `t3lab tools [--server ID]` | One line per tool: name, access (`read` or `ASKS`) and a short summary. |
| `t3lab help <tool>` | The arguments of one tool (`*` marks required ones). |
| `t3lab call <tool> key=value ...` | Runs a tool. Values are JSON when valid (`5`, `true`, `["a"]`), otherwise text. For long or nested input use `--input JSON`, or `--input -` and pipe JSON on stdin. |
| `t3lab projects` | The projects and their folders. |
| `t3lab status` | The app's version and its tool servers. |
| `t3lab hub` | Started by the app for the agents it runs (the Hub). You do not run it yourself. |
| `t3lab mcp` | An MCP server over stdio for other apps. See below. |

Options: `--project ID|NAME`, `--client NAME`, `--max-chars N` (default 4000), `--offset N`, `--json`.

Output is cut at 4,000 characters. The note says how to continue with `--offset`. Exit codes: 0 ok, 1 tool error or denied, 2 bad usage, 3 the app is not reachable.

For every tool marked `ASKS` the command prints "Waiting for approval in the T3Lab app", also when the permission mode runs it at once. When the tool does ask, the command waits for your answer. If you deny it, the agent should stop and ask you.

## Use T3Lab from other apps

The **Other apps** group (Connections → AI services → Providers and apps) has a **Connect** button for each app found on this PC: Claude Desktop, Claude Code, Codex, Antigravity, Gemini CLI, Cursor, VS Code (Copilot), Cline, Windsurf, GitHub Copilot CLI, OpenCode, Kiro, Amazon Q and LM Studio. Apps that are not installed have no entry; one line names them (**Not found on this PC: …**). **Connect** adds a `t3lab mcp` entry to that app's own settings; **Disconnect** removes it. After connecting, restart the app. Quit Claude Desktop before you press **Connect**: it writes its settings again when it quits, which can remove the new entry.

The settings file as it was is kept next to it, with `.t3lab.bak` at the end of the name. When an app has two editions on this PC (Claude Desktop from the Microsoft Store and from the website, VS Code and VS Code Insiders), both get the entry.

Through `t3lab mcp` the app gets the T3Lab tools (Revit, drawings, knowledge, PDF, skills) and the T3Lab agents: it can give the Assistant, Codex or Claude Code a task. That task runs in a chat named after the app, and changes follow the permission mode of that chat. `T3_PROJECT` in the environment sets the project.

Each app keeps its own sign-in and plan.

## What the command cannot do

The CLI token may call only a short list: the app's info, projects, tools (list and call), and agents (list, ask, result). It cannot change settings, rules, providers, devices or change sets, and it cannot read the audit log. Those are at the app only.

## IT policy

`cliAccess: "off"` in the policy file turns the CLI off. See [docs/it-deployment.md](../it-deployment.md).

## Not tested here

Written from the code and its tests. The one-click connect was not tried against each of the listed apps on Windows for this page.
