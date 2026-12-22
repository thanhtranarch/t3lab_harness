# Desktop control

An agent can look at your screen and use your mouse and keyboard, for programs that have no other tool. It works in the Windows app only and is **off** until you turn it on.

Use the other tools first when they fit: the Revit and AutoCAD add-ins, files and Excel are faster and can be undone. A click on the screen cannot be undone by T3Lab.

## Turn it on

Open **Settings → Desktop control** and pick:

| Mode | What agents may do |
|---|---|
| **Off** (default) | Nothing. Agents do not get the tools. |
| **Dry run** | See the screen and plan each step. Nothing is clicked or typed. |
| **Live** | Ask for a session that uses the real mouse and keyboard. Dry runs work too. |

Start with **Dry run** to see what an agent would do.

You need a model that reads images. A model without image input gets no picture and cannot work this way.

## A session

1. Ask in a chat, for example "Open the print dialog in Bluebeam and pick A3. Show me a dry run first."
2. T3Lab asks before the session starts, **also in Auto**. The card shows the goal and whether the session is a dry run or live. Press **Allow once** or **Deny**.
3. The agent takes a screenshot, does up to 20 steps, and looks again.
4. The session ends when the agent stops it, when the chat run ends, after 2 minutes without a step, or after 30 minutes.

One approval covers the whole session: single clicks do not ask again. Only one session runs at a time. Scheduled runs, remote A2A callers, websites and the `t3lab` CLI cannot start one.

A rule you write yourself in **Settings → Permissions** that allows the tool `desktop_control__start` by name lets sessions start without a card. Do not add one unless you want that.

## Stop it

- Press **Esc twice** (within a second), in any program. The session and the chat run stop.
- Move the mouse, click or type: the current step stops, and the agent is told to ask you.
- Press **Stop** in the chat, or **Stop now** in Settings → Desktop control.

## What it cannot reach

The helper refuses to click or type in:

- T3Lab Harness itself, so an agent cannot press its own Allow button;
- terminals and script hosts (Command Prompt, PowerShell, Windows Terminal …);
- Windows system tools (Settings, Registry Editor, Task Manager …);
- password managers and Windows sign-in windows;
- a window whose program cannot be read, such as one that runs as administrator.

It also refuses Win+R, Win+X and Win+L.

## Limits you should know

- **Pictures go to the model.** Each screenshot shows a whole display. It is sent to the model of the chat (a cloud model gets it over the Internet) and is kept in the chat's history on this PC. So is the text the agent types. Close mail, passwords and client data first.
- **T3Lab does not know what a button does.** The agent is told to ask before it sends, deletes, buys or shares something, but nothing checks that on each click. Watch a live session, and do not leave the PC during one.
- **The screen can mislead a model.** A web page or a file can show text that looks like an order. The agent is told to ignore it. That is not a guarantee.
- **A paired phone can approve.** A phone with the Approve right can answer the card, also when nobody is at the PC. Deny it there if you are away.
- A password field in an ordinary program or web page is not recognised.

## For IT

`"desktopControl": "off"` in `policy.json` turns it off for every user. See [IT deployment](../it-deployment.md).
