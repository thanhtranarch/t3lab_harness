# Agents: the Assistant, Your Codex, Your Claude Code and others

T3Lab Harness has one **built-in Assistant**. It uses the provider and model you pick in the chat (see [Add a model](models-and-providers.md)).

It can also start **external agents**: programs you install and sign in to yourself, such as Codex or Claude Code. They run with your own plan and your own terms. Open **Connections → AI services → Agents** to turn them on.

## How external agents run

- T3Lab starts the program over ACP in the project folder, **only when you send a message**. It never runs it unattended, never reads its login and never stores its tokens.
- The agent asks you before it changes anything, with the same approval card as the Assistant. See [Permissions and approvals](permissions-and-approvals.md).
- The agent can use the harness tools through the `t3lab` command and the servers of `mcp.json`. See [The t3lab command](t3lab-cli.md).

## Agents that are already listed

Each one is **off** until you turn it on. These are listed: Your Codex, Your Claude Code, Your Gemini CLI, Your OpenCode, Your goose, Your Qwen Code, Your GitHub Copilot CLI, Your Mistral Vibe and Your Auggie.

### Turn one on

1. Open Connections → AI services → Agents and pick the agent.
2. If the program is not installed, press **Install**. A dialog shows the exact commands first. T3Lab runs only the fixed install steps for that agent (for example `npm install -g ...`) and shows a live log. The sign-in step is **yours**: T3Lab shows the command (for example `codex login`) and you run it yourself. **Install missing** does it for every agent that is not installed yet.
3. Press the switch. A notice appears. Read it and press **I understand, turn on**. The notice says that your own sign-in, plan and its terms apply.
4. **Check version** shows the program's version. **Check all** checks every agent.

### Notices to know about

- **Your Codex:** for commercial or hosted use, sign Codex in with an OpenAI API key, not a ChatGPT plan. The notice says OpenAI has not permitted ChatGPT sign-in through the Codex app-server for such use.
- **Your Claude Code:** the notice lists Anthropic's conditions for running Claude Code inside another product, and says one question about the Claude Agent SDK is **not settled yet**. With an Anthropic API key this question does not arise.
- **Your Gemini CLI:** use a Gemini API key, not a Google account sign-in. Google's terms say its sign-in must not be used through other software. If you turn it on anyway, the Warning tag stays on, and the agent can never be given tasks by other agents.

## Other settings of an agent

- **Runtime**: a program path and environment variables passed to the agent's own program (for example `CLAUDE_CONFIG_DIR`). They are saved as plain text, so do not put keys here.
- **Can be delegated to**: when on, other agents may give it tasks (the Hub tool `agent_delegate`). You see these as "Asked ..." rows in the chat.
- **Used in 30 days**: runs, tokens in and out and errors. For plan limits, see your plan in the vendor's own program.

## Your own agents

- **Add a command agent (JSON)**: a program that takes one command per message. It is marked **Limited**: it has no harness tools and no approvals.
- Agents are kept in `agents.json`. If the file cannot be read, the panel shows an error.
- **Remote agent** (A2A) can be added only when **Remote agents (A2A)** is on in Settings → Features.

## Permission modes and agents

Both modes cover external agents too. Only **Auto** gives an external agent full access: it also turns off the agent's own sandbox and approvals. In **Accept edits** the agent keeps them, and its commands, network calls and file changes outside the project ask. An external agent that runs side by side with others (Compare, a parallel run with a judge, or a subagent) never gets full access: it asks before each edit or command of its own. See [Permissions and approvals](permissions-and-approvals.md).

## IT policy

`externalAgents` in the IT policy can turn external agents off, or allow only some of them. See [docs/it-deployment.md](../it-deployment.md).

## Not tested here

Written from the code. The install steps and the ACP adapters were not run against real installs on Windows for this page.
