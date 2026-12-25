# Features: turn functions on and off

Settings → Features has one switch for each function in T3Lab Harness. Use it to keep a function you do not need out of the way, or to stop it from running. This page says what is built in this version, what OFF does, and why a switch can be locked.

## The groups

The page lists the functions in seven groups. Parts of the assistant and its sources sit under their parent, with an indent.

| Group | Functions (switch on or off) |
|---|---|
| Assistant | Assistant (the whole Today view); Morning brief; Calendar strip; Team; This week; Quick add; Task helpers; Ask about cards; Updates tab; Close a task when its source says done; Tasks from chat; Reply, issue and task from a card; Inbox cards; Today on the phone; Phone notifications (off) |
| Sources | Project folder, Issues, Checks, Change sets, Outlook, Teams, To Do and Planner, Autodesk Docs, MCP servers, Excel register, Zalo, WhatsApp, Added by hand, Transcripts. Each is a sub-row of Assistant |
| Automation | Scheduled checks; Learning (off); Batch |
| Agents | Agent teams; External agents; Desktop control (off); Builder tools; Code mode |
| Connect | Web chats (off); Phones (off); Team sync (off); Teams posts; Agent CLI access (off) |
| Models and knowledge | Built-in model; Knowledge packs; Artifacts; Artifact scripts (off) |
| Advanced | Remote agents (A2A) (off); Group chat (off); Agent router (off); Vector map (off) |

"(off)" marks the functions that are off until you turn them on. Every other function is on.

Each Advanced feature has its own switch on this page (the Labs section of Settings is gone; an install that had Labs on keeps those four on). The row of Artifact scripts opens Settings → General, where the switch warns before it turns on.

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
- **Background work stops.** Scheduled checks stop their timer; what was due while off is not caught up. The daily knowledge pack check stops, local model downloads pause and the built-in model ends. Builder tools and the artifact tools leave the agents, external agent sessions close and a running team plan pauses. No automatic post goes to Teams. With Remote agents (A2A) off, no published agent answers. With Agent router off, the saved routing table is kept and not used.
- **Parts of Today.** Today shows one line that names the parts that are off, such as "Off: Team, This week", with **Open Features**. The Updates tab and the assistant's Inbox cards are gone. **This week** is the same switch as the Monday plan and Friday wrap reminders in Settings → Assistant: with both reminders off, Today has no This week block.
- **Close a task when its source says done.** Off: no task is closed because of what a source reports. Tasks already closed stay closed.
- **Tasks from chat.** Off: agents lose the `tasks.add` tool, and the chat has no **Make a task**, no `/task` and no task chips. Tasks already made stay in Today.
- **Reply, issue and task from a card.** Off: a card has no **Draft reply**, **Make issue** or **Make task**. Issues and tasks already made stay.
- **Sources.** A source that is off is not read. What was already read stays. Settings → Assistant marks the source "off".

What is not built yet:

- **A batch that already runs** goes on to its end when Batch is turned off; stop it in the Batch view.
- **Knowledge packs off** stops the update check and the pack settings. Packs that are installed are still used by checks and glossaries.
- **Group chat off** refuses a new group chat; one that already runs finishes its turn.

## Off for one project

A project's settings file (`.t3lab/project.json`, see [Project file](project-file.md#off-for-this-project)) can turn off the assistant, its parts and sources, and scheduled checks for that project only. It can only turn off, never on. Tick them under **Off for this project** in the project menu → **Project settings…**. In that project, Today then says "The assistant is off for this project", the project's schedules do not run, and its cards leave the lists that span projects (Inbox, the phone's Today, the morning brief). The Features page does not show a project's list.

Not built yet: the other functions (agent teams, Teams posts, knowledge packs, artifacts) cannot be turned off for one project; an id of that kind in the file is ignored with a note.

## Why a switch can be locked

A switch is locked when a higher rule turns the function off. A locked switch cannot be turned on from your PC. The row shows the reason as a small tag.

The order of the rules is: IT policy, then roles, then the parent function, then the project, then your switch, then the default. The first rule that says off wins.

| Reason on the row | What it means | In this version |
|---|---|---|
| Managed by your organization | The IT policy file turns this function off. If the policy gives a contact, the row also shows "Questions:" and the contact. Ask IT | Built |
| Needs: (name) | The parent function is off, so this part is off too. Turn the parent on first | Built |
| (Role) only, for example Member only | Your role is below the lowest role for this function. With a team roles file ([Team learning](team-learning.md)), a Viewer cannot have desktop control, web chats, external agents, Builder tools or agent teams on | Built. Without a roles file nothing is locked |
| Off for the team | The Owner of the team turned this function off for everyone, in the roles file | Built, except for team sync, phones, agent CLI access, learning and the week reminders, which the list does not hold |
| Off for this project | The project file turns this function off for that project | Built: Today and the Core's message say so; the Features page does not show it |

A role is a team rule for work in a shared folder. On a PC you own, a role is not a lock: anyone with access to the PC can change a switch. Only the IT policy file is a real lock. IT can turn off every function on this page; see [IT deployment](../it-deployment.md#features).

## Where the switches are kept

Your switches are stored on this PC, in the local Core's data folder, in a file named `features.json`. A function that already had its own setting (for example the assistant's on or off setting) keeps it there, and the switch on this page reads and writes that same setting. Nothing is sent to a server.

## Defaults

A switch you never touched keeps its default. The defaults are the functions the app had before this page: all functions are on, except the ones marked "(off)" above.
