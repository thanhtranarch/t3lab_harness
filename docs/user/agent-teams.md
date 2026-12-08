# Agent teams: a lead, its members and the BIM coordination template

An **agent team** is a group of agents that work on one job. One agent is the **lead**. It gives out the work and checks the answers. The other agents are **members**. Each member has a role and a short brief that says what it is for.

You make and edit teams in **Builder → Team**. Teams are saved on this PC.

> **Not in this release:** team chats, the lead running a team, and planning with a team ("Plan with a team") come in later releases. The **Start chat** button is on the Team tab, but it does not start a chat yet. Today you can make, edit and remove teams, and make one from the BIM coordination template.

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

Below the map, **Members working at once** (1 to 6, default 4) sets how many members the lead may give work to at the same time. It takes effect when team runs come in a later release.

## Limits

- A team has **2 to 12 members**, the lead included. **+ Add member** and **New agent…** are off at 12.
- **An agent is in a team once.** An agent that is already in the team is not in the pick list. To use the same assistant in two roles, make two agents with the wizard.
- **The lead is one of the members.** A team with no lead cannot be saved.
- **Up to 50 saved teams.**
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

Changes that members make are staged for your review, as in the rest of the app. See [Change sets](change-sets.md).

## When your organization turns teams off

If your IT policy turns agent teams off, the Team tab shows this note:

> Your organization turned agent teams off. You can read teams here but not save or start them.

You can still see the saved teams. **New team**, **From template…**, **Save team** and **Remove team** are off. See [IT deployment](../it-deployment.md).
