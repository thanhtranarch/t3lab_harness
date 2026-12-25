# Features: turn functions on and off

Settings → Features has one switch for each function in T3Lab Harness. Use it to keep a function you do not need out of the way, or to stop it from running. This page says what is built in this version, what OFF does, and why a switch can be locked.

## The groups

The page lists the functions in seven groups. Parts of the assistant and its sources sit under their parent, with an indent.

| Group | Functions (switch on or off) |
|---|---|
| Assistant | Assistant (the whole Today view); Morning brief; Calendar strip; Team; This week; Quick add; Task helpers; Ask about cards; Updates tab; Inbox cards; Today on the phone; Phone notifications (off) |
| Sources | Project folder, Issues, Checks, Change sets, Outlook, Teams, To Do and Planner, Autodesk Docs, MCP servers, Excel register, Zalo, WhatsApp, Added by hand, Transcripts. Each is a sub-row of Assistant |
| Automation | Scheduled checks; Learning (off); Batch |
| Agents | Agent teams; External agents; Desktop control (off); Builder tools; Code mode |
| Connect | Web chats (off); Phones (off); Team sync (off); Teams posts; Agent CLI access (off) |
| Models and knowledge | Built-in model; Knowledge packs; Artifacts; Artifact scripts (off) |
| Advanced | Remote agents (A2A) (off); Group chat (off); Agent router (off); Vector map (off) |

"(off)" marks the functions that are off until you turn them on. Every other function is on.

The four Advanced features and Artifact scripts still keep their switch in the browser's Labs settings. Their row on the page opens that section instead of showing a switch. They move to the page in a later version.

Each row has a **Settings** button that opens that function's own settings, when it has some.

## What OFF does

When you turn a function off, the local Core refuses its calls. Turning it on again lets them through. Nothing is deleted: cards, files, chats and other stored data stay as they are.

What is built in this version:

- **It leaves the menus.** A function that is off has no entry in the left rail, in Go to (Ctrl+K), in the slash commands, in Settings, in Connections, in Builder or in the phone's tabs. A link that still points to it shows one card that says why it is off, with **Open Features**. A function with its own settings page (the assistant, Learning, Desktop control, Phones, Team sync, Web chats, the agent CLI) keeps that page, because it is set up, turned on and emptied there.
- **Calls are refused.** The Core checks the switch before it runs a request for the function. A refused call returns the message "Turned off in Settings → Features." If an IT policy turned the function off, the message is the policy's own.
- **The assistant stops.** With the assistant off, it reads no source and makes no brief, agents lose the `tasks` tool, and no card can be read, also not through a link. One job goes on: old mail and chat text is still removed after the days you set. **Delete what was read** in Settings → Assistant still works.
- **Nothing is deleted.** Stored data stays and comes back when you turn the function on.
- **Each change is logged.** A change that turns a function on or off adds one row, "Feature turned on or off", to [Activity (audit log)](audit-log.md).
- **A phone cannot change a switch.** A paired phone can read the switches. It cannot turn one on or off.

What is not built yet:

- **Background work of the other functions.** Scheduled checks still run at their times when their switch is off; only **Run now** and the other calls are refused. Stopping them is not built yet.
- **Parts of Today.** Turning off a part of the assistant (Team, Calendar strip, Task helpers and the others) makes the Core refuse it, but Today still shows its place, with the refusal message when you open it. The switch **This week** only turns the Monday plan and Friday wrap reminders on or off.
- **Sources.** A source switch that is off does not stop the assistant from reading that source yet, except for the sources you load by hand.

## Why a switch can be locked

A switch is locked when a higher rule turns the function off. A locked switch cannot be turned on from your PC. The row shows the reason as a small tag.

The order of the rules is: IT policy, then roles, then the parent function, then the project, then your switch, then the default. The first rule that says off wins.

| Reason on the row | What it means | In this version |
|---|---|---|
| Managed by your organization | The IT policy file turns this function off. If the policy gives a contact, the row also shows "Questions:" and the contact. Ask IT | Built |
| Needs: (name) | The parent function is off, so this part is off too. Turn the parent on first | Built |
| (Role) only, for example Lead only | Your role is below the lowest role for this function | Not built yet: the Core does not read the team's roles for switches yet |
| Off for the team | The Owner of the team turned this function off for everyone | Not built yet |
| Off for this project | The project's own settings turn this function off for that project | Not built yet |

A role is a team rule for work in a shared folder. On a PC you own, a role is not a lock: anyone with access to the PC can change a switch. Only the IT policy file is a real lock. See [IT deployment](../it-deployment.md) for the policy file.

## Where the switches are kept

Your switches are stored on this PC, in the local Core's data folder, in a file named `features.json`. A function that already had its own setting (for example the assistant's on or off setting) keeps it there, and the switch on this page reads and writes that same setting. Nothing is sent to a server.

## Defaults

A switch you never touched keeps its default. The defaults are the functions the app had before this page: all functions are on, except the ones marked "(off)" above.
