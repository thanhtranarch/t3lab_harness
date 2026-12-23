# Several agents in one chat

You can ask two to four agents the same message in one chat. For example, ask the Assistant and Your Codex to check a schedule, compare their answers and keep the better one. Each agent answers in its own **lane** in the chat. There is still one chat, one column and one box to write in.

## Add agents to a message

The chat's agent (the one in the agent chip) is always the first agent.

- **+ → Add an agent to this chat** adds a second agent. Once the chat has two agents, the agent bar shows next to the agent chip, with **+ Agent** for a third and a fourth.
- **@name** in the message adds that agent **for this message only**. Its chip has a dashed border and goes away after you send.
- The **×** on a chip takes the agent out.

The agents stay on the bar for the chat until you change them. At most **4** agents answer one message. Your IT policy can set a lower limit; the bar then says so.

Agents that sign in with a Google account, and agents that are switched off for giving work to, are not offered.

## Pick how they work

With two or more agents, the bar shows four modes:

| Mode | What happens | Who may change things |
|---|---|---|
| **Ask each** (default) | Every agent gets the message and answers in its own lane. | One agent: the first, or the one you mark. |
| **Compare** | The same question to all. You compare the answers and keep one. | Every agent stages its changes apart; only the kept answer's changes stay. |
| **Lead decides** | The first agent leads and gives parts of the work to the others. | The lead, unless you mark another. |
| **Pipeline** | The agents work left to right; each gets the previous output. | The last agent, unless you mark another. |

Use the arrow keys to move between modes.

### Can edit

In Ask each, Lead decides and Pipeline, only **one** agent may change the model or files. The pencil on its chip shows which one; the others show an eye and read only. Click the eye on another chip to let that agent edit instead.

This is a rule of T3Lab, not of the screen: when an agent that reads only tries to write a file or change Revit, the call is refused and the agent is told why. Codex and Claude Code also run in their own "ask first" mode while they read only, and T3Lab refuses each edit or command they ask for.

Every change made with T3Lab's tools is staged: it is not written to Revit or to files until you review it in [Change sets](change-sets.md).

**Codex or Claude Code with the pencil is different.** What it edits with its own tools cannot be staged. In **Auto** it has full access, so those edits and its commands go straight to the project without asking. In **Accept edits** its file edits inside the project folder are written without asking too. If you want to review first, give the pencil to the Assistant. In **Compare** each external agent asks you before each edit or command of its own.

### Cost

Next to the modes the bar shows about how many answers the message costs, for example **About 3 × the cost of one answer**. In Ask each and Compare, the run's token limit is split in equal parts between the agents. The time limit is not split.

## Lanes

A message to several agents is one block in the chat: a header with the mode, the number of agents, the time and the tokens, then one row per agent.

- A row shows the agent, its model, what it does now ("Working", "Waiting 1 of 2 (local model)", "Done") and its time and tokens.
- Click a row to open it and read that agent's answer. One lane is open at a time.
- **Stop** on a row stops that agent only. **Stop all** (or **Ctrl+.**) stops the whole message.
- **Open chat** goes to the agent's own chat, with all its steps.

## Compare and keep one answer

In **Compare**, when the agents are done, a card shows one tab per answer.

- **Show differences** shows what is added and removed against another answer.
- Under the answer: its model, time, tokens and how many change sets it staged.
- **Use this answer** keeps it. The other answers' staged changes are discarded, each with a note that says why.
- **Ask a judge agent**: pick an agent and it picks an answer, with its reason. It runs only when you ask.
- **Keep all** keeps every answer and leaves all their change sets open for review.

The [Audit log](audit-log.md) records which answer was kept and how many change sets were discarded.

## Approvals

When several agents ask for approval, the requests are one list above the status line, oldest first. Each card names the agent that asks. **A** and **D** answer only the card that has focus. There is no "Allow all".

## Local models

This PC holds one local model at a time next to Revit.

- Agents on the **same** local model answer one after another. Their lanes show their place, for example "Waiting 2 of 3 (local model)", and the cost line says "in order".
- **Two different** local models in one message are refused. The bar shows a note with **Use one model for all**, which puts every agent on the first local model. You can also pick a cloud model for one of them.

## Commands

Type **/** for the commands. The menu is in three groups: Chat, Agents and Work.

| Command | What it does |
|---|---|
| `/each <task>` | Ask each agent of the bar. |
| `/compare <task>` | Compare: the same question to the agents of the bar. `/parallel` does the same. |
| `/lead [team]` | Lead decides. With a saved team's name (or `/team <name>`), the chat joins that team. |
| `/pipeline <task>` | With agents on the bar: they work in order. With one agent: run a saved pipeline. |

The command sets the mode and leaves your task in the box; press **Enter** to send. With only one agent on the bar, add a second one first.

## On a phone

On a paired phone, **+ → Several agents** opens the agent bar as a sheet. The lanes and the compare tabs fit a phone held upright. See [Phone](phone-pairing.md).

## Not in a message to several agents

- Files and pictures go to one agent. Remove them, or remove the other agents from the bar.
- A team chat already has its agents: the bar is not shown there. See [Agent teams](agent-teams.md).
- While a run is going, a message to several agents waits: wait for the run to end or stop it.
