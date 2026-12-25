# Activity (audit log)

Activity answers: who did what, in which chat, to what, and with whose approval. Open **Settings → Activity** (it was called Audit log before).

It is built from the events stored with each chat. It covers every chat of every project, and also the actions of paired phones, of web chat connections and of remote agents that call an agent you published. It is read only: you cannot edit or delete a row here.

## What is in it

Each row has a **time**, **who** (you, an agent, the system or a device), the **action**, the **tool** with its risk class, the **target** (for a change set, the document's file name, never its folder; for a tool call, the path its arguments name), the **result** (OK, Error or Denied) and the **chat**.

The actions are:

- Tool call and Tool failed
- Approved and Denied (approval cards)
- Permission mode changed
- Change set applied, Change set discarded and Apply refused
- Consent given and Consent refused (for example cloud fallback)
- Delegated (one agent gave a task to another) and Question asked / Question answered
- Device action (a paired phone: sent a message, stopped a run, answered an approval, applied or discarded a change set, and so on)
- Artifact created, updated, deleted and exported
- Scheduled check changed and Scheduled check run
- Answer kept (from several agents), Rule pack run and File state changed
- Skill change applied, Skill rolled back and Assistant profile changed
- Feature turned on or off: a switch you changed in [Settings → Features](features.md), or the assistant's own switch
- Assistant source changed, Assistant read a source, Assistant card made, Assistant card changed, Assistant sorted with a cloud model and Assistant notification sent

- Web chat tool call and Web chat access (access given, refused, changed or taken back)
- Remote agent call (a message to, or a cancel of, an agent you published; a refused call too)

With a roles file in the team folder ([Roles in the team](team-learning.md#roles-in-the-team)) there is also a **Role** column: Owner, Lead, Member or Viewer for you and your phone, Agent for everything else that acts. It is the role as the file says **now**, not the role at the time of the action. Without a roles file the column is not shown.

**What it never holds:** the text a tool returned. Rows record that a call happened, not what came back.

## Filters

- **Range:** Today, 7 days, 30 days or Custom (a start and an end day; the end must not be before the start).
- **Project:** all projects or one. The actions of phones, web chats and remote agents belong to no project, so they are left out when you pick one project.
- **Include read tools:** read-only tool calls are left out unless you tick this. The same holds for a web chat's read calls and a remote agent's status requests.

Press a row's chat link to open the chat at that message.

## How many rows

The list shows at most **1,000** rows (oldest first). If there are more, a note says "Showing the first 1,000 rows. Pick a shorter range to see the rest."

## Export CSV

**Export CSV** saves a file named `audit-<first day>-<last day>.csv` and shows its path, with **Open folder**. The export is not cut at 1,000: it holds up to **5,000** rows. The columns are Time, Chat, Run, Who kind, Who, Action, Tool, Risk, Target, Result, Detail and Role (Role is new and last; it is empty without a roles file). The file is UTF-8 with a byte-order mark, so Excel reads accented text.

## Who can read it

Only the PC's own app. A paired phone and the `t3lab` command cannot read or export it.

## Not tested here

Written from the code and its tests, not from a long-running install.
