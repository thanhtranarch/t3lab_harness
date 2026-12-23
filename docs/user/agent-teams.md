# Agent teams: a lead, its members and the BIM coordination template

An **agent team** is a group of agents that work on one job. One agent is the **lead**. It gives out the work and checks the answers. The other agents are **members**. Each member has a role and a short brief that says what it is for.

You make and edit teams in **Builder → Team**. Teams are saved on this PC. You can also work in a **team chat**: you write to the lead, and the lead gives the work to the members. See [Team chats](#team-chats) below.

You can also let a planner draft the steps and the team for a job. See [Plan with a team](#plan-with-a-team).

## What a team is

- **Lead.** One agent. The lead is also a member, so it counts toward the member limit.
- **Members.** Each member has a **role** (required, for example "Clash") and an optional **brief** that says what it does in the team.
- **Narrowed tools and knowledge.** For each member you can narrow its tools and its knowledge bases. Narrowing only takes away what the agent may use; it never adds to it.
- **Model.** Only the built-in Assistant takes a model in a team. Other agents use their own model.

## Make a team

1. Open **Builder → Team** and press **New team**.
2. Type a **Team name**. The description is optional.
3. Press **+ Add member** and pick an agent. The first member you add becomes the lead.
4. Give each member a **Role**. You can also write a **Brief**, pick a **Model** (Assistant only) and narrow its tools or knowledge.
5. Put the members in the order you want (see the map below).
6. Press **Save team**.

**Save team** stays off until the team has a name, a lead, at least one member, and a role for every member.

**New agent…** opens the agent wizard (the same one as Builder → Agents). The agent it saves is added to the team once.

The pick list shows the agents that are not in the team yet. Ready agents come first. An agent that signs in with a Google account is shown greyed out, with the reason.

A team can be saved with an agent that is not ready yet, such as one that is not installed. The card shows the problem. The team shows **Cannot run** until its lead is ready.

## The team map

The map shows the lead first, then the members in order. Each member is a card with its role, its status and its buttons.

- **Change the order:** drag a card, or click it and press **Alt + ←** or **Alt + →**. Alt does not move the lead.
- **Make a member the lead:** press **Make lead** on its card, or focus the card and press **L**. The old lead stays in the team as a member.
- **Move left, Move right:** the arrow buttons on a card do the same as Alt + ← and Alt + →.
- **Take out of the team:** the close button on a card removes that member. The agent itself is not removed.
- **Open a member's form:** click the card, or focus it and press Enter or Space. The form opens beside the map.

Below the map, **Members working at once** (1 to 6, default 4) sets how many members the lead may give work to at the same time. Your IT policy can set a lower cap for all teams.

## Limits

- A team has **2 to 12 members**, the lead included. **+ Add member** and **New agent…** are off at 12.
- **An agent is in a team once.** An agent that is already in the team is not in the pick list. To use the same assistant in two roles, make two agents with the wizard.
- **The lead is one of the members.** A team with no lead cannot be saved.
- **Up to 50 saved teams.**
- **Members at once:** the lead may give work to at most 6 members at the same time. A team sets its own number (1 to 6, default 4). A member takes one task at a time.
- **No second level of leads.** A member cannot give work to another agent. Members answer the lead.
- **An agent that signs in with a Google account cannot be in a team**, as lead or as member. Google's written terms do not allow these sign-ins to be used through other software, and a team passes work from one agent to another. The app keeps these agents out of teams for that reason. To use Gemini in a team, use the Assistant with a Gemini API key. See [Agents](agents.md).

## Edit and remove a team

- Open the team in the list, change it and press **Save team**. **Revert** drops your unsaved changes.
- **Remove team** asks first. It says that the agents stay and that the presets made for the team are not removed. Chats keep their history.

## The BIM coordination template

Press **From template…**, pick a provider account, pick one model from that account's list and press **Make the team**. The template makes five agents, all on the model you picked, and one team:

- **Coordinator** (the lead). Splits a coordination request among the members and gives you one list of findings, with element ids.
- **Clash**. Groups clashes by cause and proposes who fixes what. It only reads.
- **Naming and standards**. Checks names of views, sheets, families and parameters against the project's naming rule. It can stage renames for your review.
- **Schedule QA**. Checks schedules and quantities for empty, doubled and out-of-range values. It only reads.
- **Spec reader**. Finds the requirement in the specification and quotes it with its citation. It only reads.

Each agent is saved as an agent preset with its name. You can change any of them later in **Builder → Agents**.

If you press **From template…** again, the five agents are updated. They keep what you changed, except their name, instructions and model. A second team is saved as well, with its own id (for example `team-bim-coordination-2`). Rename it in the map if you want two different names.

If the model you pick is not in the account's list, nothing is made.

**Remove team** on a template team keeps its five agents.

Changes that members make depend on how the lead gives the work. With one task to one member, they follow the mode of the team chat: in **Auto** (the default) and **Accept edits** most are applied at once, otherwise they wait for your review. With several tasks at once, file and model changes made with T3Lab's tools wait for your review, in every mode. See [Change sets](change-sets.md).

## Team chats

A team chat is a normal chat with a team attached. You write to the **lead**. The lead gives the work to the members, and the members report back to the lead. Members do not answer you in the team chat.

### Start a team chat

Use any of these:

- **Team tab:** pick a saved team and press **Start chat**. The button is off until the team is saved (**Save the team first.**) and while you have unsaved changes.
- **New chat ▾ → Team chat:** the arrow next to the new chat button opens the menu. Pick a team. **Chat** in the same menu starts a plain chat.
- **`@` in an open chat:** type `@` and pick a team under **Teams**. The open chat joins the team. This works when the chat has no team and nothing is running in it. In a new chat that you have not sent yet, the chat starts with the team when you send your first message.
- **`/team <name>`:** type the team's name after `/team`. An exact name wins. If more than one team matches, the chat asks you to type more of the name. `/team` with no name opens the list of teams.

A team that cannot run is not attached. The chat shows the reason (see [When a member or the lead is missing or offline](#when-a-member-or-the-lead-is-missing-or-offline)). A chat that belongs to a team cannot join another one. To leave a team, press **Take out of the team** in the team bar.

### What the lead does

- The lead sees the list of its members, with their roles and briefs.
- It decides who does the work. It gives one task to one member, or several tasks at once up to the team's limit.
- Each member works on its task in its own chat. The member's chat is titled with its role and agent name, and it keeps its history.
- A member's answer goes back to the lead. The lead gives you the answer.
- When the lead gives one task to one member, the member's changes follow the mode of the team chat. In **Auto** and **Accept edits** most are applied at once; otherwise they are **staged for your review**, and the lead does not apply them.
- When the lead gives several tasks at once, each member's file and model changes are **staged in that member's own chat** in every mode, so members do not write over each other. Open the member's chat to review and apply them. A change that cannot be staged, such as a PDF export, asks you first. An external agent such as Codex asks you before each edit or command of its own tools; an edit you allow goes straight to the folder. See [Change sets](change-sets.md).

### The team bar

Under the chat title, the team bar shows the team name, **Lead: <name> ▾**, and one chip for each member. Each chip has a status dot and the last tool that member used (**now:** while it works, **last:** when it is idle). Press a chip to open that member's chat. **Open team map** in the menu opens the team in Builder.

The team bar shows the state of the whole team:

| Label | What it means |
|---|---|
| **Ready** | Nothing is running. Your next message goes to the lead. |
| **Working** | The lead is working. |
| **Waiting for you** | An approval or a question for you is open. |
| **Failed** | The last run failed. Your next message starts a new run. |
| **Stopped** | You stopped the last run. |
| **Cannot run** | The team cannot run now. The bar gives the reason. |

Each member chip shows one of these states:

| Label | What it means |
|---|---|
| **Idle** | No work now. |
| **Queued** | Waiting for a free run slot. |
| **Working** | Doing its task. |
| **Waiting for approval** | Its tool asks for your approval. |
| **Waiting for an answer** | It asked a question that is still open. |
| **Offline** | It cannot take work now. The chip gives the reason, for example "not ready", "turned off by your organization's policy" or "\"Can be delegated to\" is off". |
| **Missing** | The agent was removed. |

### Write to one member with @

Type `@` in a team chat and pick a member under **Agents**. The lead still answers. It is told that you addressed the message to that member, and it gives the task to that member.

To talk to a member directly, open its chip and write in its own chat. The member answers in that chat. The lead does not get a note of what you wrote there.

### Change the lead

You can change the lead of one chat. The team's default lead does not change.

1. Press **Lead: <name> ▾** in the team bar and pick a member.
2. In the dialog **Make <name> the lead of this chat?**, add an optional note for the new lead.
3. Press **Make lead**.

The new lead gets a short summary of the chat. The old lead stays in the team as a member, and its chat stays. The chat shows a note, **Lead changed: <old> → <new>**, with your note. Nothing runs until you write. Your next message goes to the new lead.

You can change the lead only when the lead is not working. If it is working, the dialog offers **Stop and change lead**. That stops the run and then changes the lead. If the run has not stopped yet, the dialog asks you to try again in a moment.

### When a member or the lead is missing or offline

- **A member is missing, offline or turned off.** The run still starts without that member. The lead is told that the member is not available now, and the chip shows why. If the lead still names that member, the lead gets the answer that the member cannot take a task now.
- **The lead is missing, offline or turned off.** You cannot send a message. The chat says, for example, "<team> cannot run: its lead <name> is not available (not ready)." The team bar shows **Cannot run** and a banner with **Change lead**, **Open Connections**, **Pick another team** and **Take out of the team**.
- **The team was removed.** The chat says that the team no longer exists. Use **Pick another team** or **Take out of the team**. The chat keeps its history.
- **Your organization turned teams off.** You cannot send in a team chat. **Take out of the team** still works.

### Stop

- **Stop** on the chat (the button that shows while a run is going) stops the lead's run. The member runs that the lead started stop too. The team shows **Stopped**. Changes that were already staged stay for your review.
- To stop one member, open its chat and press **Stop** there. The lead gets the answer that the member stopped, and it goes on with what it has.
- A team chat has no pause. A run can only be stopped. A plan that runs in a team chat can be paused. See [Plan with a team](#plan-with-a-team).

### Limits

- A team chat has one lead, and the lead is the only agent that answers in the chat.
- Members cannot give work to other agents. There are no sub-leads.
- The run limits you have set (time, tokens, cost and steps) apply to the lead's run. Its members get what is left of them. Members that work in parallel share it.

## Plan with a team

A planner chat is a chat in which an agent drafts a plan and a team for a job. You read the plan, accept it, and the team does the work. The planner does not do the work. Nothing runs until you accept.

### Start a planner chat

- **New chat ▾ → Plan with a team.** The arrow next to the new chat button opens the menu. This starts a new chat named "Plan: New plan". The item is greyed out when your IT policy turns teams off.
- **`/plan [goal]`** in an open chat. The open chat becomes the planner chat. The goal goes into the composer. Press Send to start. With no chat open, `/plan` starts a new planner chat.
- **On a phone or tablet:** **Plan with a team** in the Chats tab. It needs **Send and stop**. See [Phone](phone-pairing.md#teams-on-the-phone).

A team chat cannot become a planner chat. A chat can have only one plan at a time (see [Plan limits](#plan-limits)).

### What the planner may do

The planner asks you questions, reads the project, lists the agents and saved teams, and proposes a plan. It can use:

- read tools, memory search and history search;
- questions to you (ask_user), and the list of agents and saved teams (agents_list);
- the chat's own artifacts, except export;
- the proposal tool (plan_propose).

It cannot change files, start an agent or give work to one. It cannot delegate. The planner runs on the built-in Assistant or on an agent preset. An external agent cannot plan.

### The proposal card

The proposal card shows the title, an optional summary, the numbered steps, and the team. A step can name a member as a suggestion. The team is either a saved team, by name, or a new team with its lead and members. The card shows the revision number.

Below the steps:

- **How the steps run.** **Automatic**: the steps follow each other. **Step by step**: the plan pauses after each step. See [Step mode](#step-mode).
- **Token budget (optional).** A whole number of tokens for the plan. See [Budget and policy stops](#budget-and-policy-stops).

Buttons:

- **Accept.** Starts the plan with the team as proposed. A new team is saved when you accept.
- **Accept with existing team.** Pick a saved team from the list and start the plan with it. The list shows only the teams that can run now. If none can run, the list says so.
- **Revise.** Moves the cursor to the chat box. Write what to change. The planner proposes again, with a new revision.

**Accept** works only for the revision on the screen. If the plan changed since you read it, the Core says "The plan changed. Read it again." A team that cannot run cannot be accepted. The Core says why.

When you accept, the Core makes a team chat named "Team · <plan title>". That chat is bound to the team. The first step goes to the team's lead. The plan is also saved as a markdown artifact in the planner chat.

### The progress card

After Accept, the planner chat shows the progress card. It shows the state, a bar with the number of steps done, the reason when the plan is paused or failed, and each step with its state: To do, Running, Done, Failed or Skipped. A done step shows the start of the lead's last answer. A failed step shows its error. When the plan has a budget, the card shows the tokens used.

A step is done when the lead's run for it ends with an answer. The Core does not check the work. The lead says what it did, what is staged for your review and what is still open. The results of the done steps go into the prompt of the next step.

The buttons are below the bar. A button that does not apply now is greyed out.

| Button | When it works | What it does |
|---|---|---|
| **Pause** | The plan is running. | If a step is running, the plan pauses after that step ends. If that step fails, the plan fails instead. |
| **Resume** | The plan is paused. | Sends the next step to do. |
| **Step** | The plan is paused after a step in step mode. | Runs the next step, then pauses again. |
| **Retry** | The plan failed, and not because of the IT policy. | Puts the failed steps back to do, and goes on. |
| **Skip** | The plan failed or is paused. | Skips the failed step, or the next step to do if none failed, and goes on. |
| **Stop** | The plan has started and is not done or stopped. | Stops the step's run. The step goes back to do. The plan is stopped. |

A phone shows Pause, Resume, Step and Stop only. Retry and Skip are at the PC.

**Plan again** appears when the plan is done or stopped. It starts a new plan in the same chat. After a failure, press **Stop** first. A failed or paused plan must end before you can plan again in that chat.

When the plan is done, the card says "Review the changes in the team chat. Staged ones wait there for Apply." In Auto and Accept edits most changes were already applied, except those of members that worked at the same time: they wait in each member's chat. See [Change sets](change-sets.md).

### Step mode

With **Step by step**, the plan pauses after each finished step. The card says "Paused after a step. Press Step to go on." Press **Step** to run the next step.

A lead that is not a native agent always runs step by step. The choice on the card does not change that.

### The team chat during a plan

While the plan is starting, running or pausing, the team chat's composer is locked. It says "The plan is running. Pause it to write to the lead." You cannot change the lead of that chat or take it out of the team either. The lock is on the lead's chat. Member chats are not locked.

If you press **Stop** in the team chat while a step runs, the step goes back to do and the plan pauses. The card says "You stopped the lead's run." Press **Resume** to run the step again.

### Restart

If the PC's Core restarts while a plan is starting, running or pausing, the plan is paused. The card says "The Core restarted. Nothing starts by itself." The step that was running goes back to do. Press **Resume** to run it again.

### Budget and policy stops

The plan checks its token budget before each step. A step that is running is not stopped by the budget. When the budget is used up before a step, the plan fails with "The token budget is used up." Retry stops again at once, because the budget is still used up. Press **Stop**, then plan again with a new budget.

If your IT policy turns teams off, you cannot start a plan or accept one. A running plan fails before its next step, with "Teams are turned off by your IT policy." Retry is off for this reason. Press **Stop**, then plan again when teams are on. A paused plan that you resume while teams are off fails at once with the same reason. See [IT deployment](../it-deployment.md).

If the team is removed while the plan runs, the plan fails before its next step with "The team cannot run." Retry stops again for the same reason. Press **Stop**, then plan again.

### Inbox

The Inbox has a **Plans** filter. It lists a proposal that waits for Accept, with the note "Accept it in the planner chat", and a plan that finished, failed or paused. Opening a finished, failed or paused plan marks it as seen. A stopped plan is not listed.

### Plan limits

- A plan has **1 to 20 steps**.
- A team has **2 to 12 members**, the lead included. A step's suggested member must be a member of that team.
- The planner may propose at most **5 plans in one reply**. Ask for changes in a new message to get another proposal.
- A planner chat has **one plan at a time**.

## On a phone or tablet

A paired phone or tablet can list the teams and their state, start a team chat with a saved team, change the lead of a chat and stop a run. It can also start a plan and pause, resume, step or stop it. It cannot make or change a team. It shows one member's chat at a time. Which of these you can do depends on the device's scopes. See [Phone: pair a device and approve from it](phone-pairing.md#teams-on-the-phone).

## When your organization turns teams off

If your IT policy turns agent teams off, the Team tab shows this note:

> Your organization turned agent teams off. You can read teams here but not save or start them.

You can still see the saved teams. **New team**, **From template…**, **Save team** and **Remove team** are off. See [IT deployment](../it-deployment.md).
