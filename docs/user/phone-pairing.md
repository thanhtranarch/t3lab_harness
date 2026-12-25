# Phone: pair a device and approve from it

You can follow chats, answer approvals and review changes from a phone or another browser. There is no account and no T3Lab server: the phone talks only to your PC. **The PC must stay on, with the app open.** It is off until you pair a device.

Open **Settings → Devices**.

## Connect a phone

1. Press **Connect a phone**. If no way to this PC is open yet, the app says what opening one means and waits for your answer. It suggests Tailscale when it is installed, else Wi-Fi; you can switch to the other one.
2. Press **Open and show the code**. A **pairing code** and a QR code appear. The code is valid for **10 minutes** and works **once**. A new code replaces the old one. **Cancel code** stops it.
3. On the phone, scan the QR code, or open the address and type the code. The code has letters and digits only, with no 0, O, 1, I or L.
4. The device appears under **Paired devices**.

For a browser on this PC, press **Pair a browser on this PC**: nothing is opened to the network.

When the PC is signed in to Microsoft 365 and allows it, the phone's pairing page shows **Pair with Microsoft account** first, above the code ([Microsoft 365](microsoft-365.md#pair-a-phone-with-the-microsoft-account)). Otherwise the page shows only the code.

The phone keeps a device token in its own browser storage. The PC keeps only a hash of it.

## How the phone reaches the PC

Open **How the phone reaches this PC** to see or turn off each way.

| Route | What it is |
|---|---|
| **This PC** | Always on. A browser on this PC. In Chrome or Edge you can pair and then use **Install app** in the browser menu for a window of its own. |
| **Wi-Fi / LAN** | Off by default. The Core also listens on this PC's network address (port 47382 by default). Windows may show a Firewall prompt: allow **Private networks** only. On an office network ask IT first, because the firewall may block it anyway. It is plain `http`: the phone can add a Home Screen shortcut but cannot install the app or keep it offline. Anyone on the network can load the page; only paired devices get data. |
| **Tailscale** | Your own tailnet, `https`, from anywhere. Needs Tailscale installed on this PC and your own account. **Run tailscale serve** runs the command for you, **Stop serving** ends it. T3Lab stores only this PC's Tailscale name. |

## What a device may do (scopes)

Under **Paired devices** three short rows say what a device may send, what it may approve and what it never gets. The ⓘ next to **Paired devices** has the full list.

Each device has three switches. A new device gets all three. You can change them under **Paired devices**, and the change applies at once (its open connections close).

| Scope | Allows |
|---|---|
| **Read chats** | See conversations, their events, waiting approvals and change sets. |
| **Approve** | Answer permission requests, handoffs, agents' questions and cloud fallback cards. Accept memory proposals. Apply file and Revit change sets and batch writes. |
| **Send and stop** | Write prompts, pick the agent and model, ask several agents in one message, run pipelines, group chats and batches, hand off a chat, stop a run. |

A phone **never** gets: settings, provider keys and accounts, tool servers and the MCP catalogue, run guards, permission rules and modes, the audit log, Improve, pairing and device management, the updater and the add-in install, editing pipelines, knowledge base management, editing or deleting issues, PDF upload, or the web connector's switches. These are at the PC only.

Some devices were paired before phones could run pipelines, batches and Revit changes. They keep their old scopes, so with Send and Approve they can do this now too. The app tells you once; change or revoke them if you do not want that.

## Chat and device preferences

In chat, **+** opens the camera, photo picker, project file mentions and available chat actions. Camera and photos send PNG, JPEG or WebP images with a message. To attach a document, use **Project files** to mention a file from the workstation’s project folder.

Under **Device → This device**, use **Language** to choose English or Vietnamese and **Appearance** to choose light or dark. These preferences stay in the browser on your phone.

## Teams on the phone

**Chats** and **Teams** have separate navigation icons. The team chats ([Agent teams](agent-teams.md#team-chats)) work on the phone as described here. The scopes decide what you can do.

- **Teams list.** Each row shows the team chat, its state, its lead, and how many members are working and how many wait for you (for example "2 working, 1 waiting for you"). The project filter applies to this list too. It needs **Read chats**.
- **Start a team chat.** With **Send and stop**, the **Team chat** button starts a chat with a saved team. Only a team that can run can be picked. A team that cannot run shows its problem and cannot be picked. The chat opens at once, and the team's lead answers. Teams are made and edited at the PC only.
- **Team view.** The header shows the team name, its state, how many wait for you, and the lead. With **Send and stop** it also has **Lead: <name> ▾** and **Stop**. Below it is a row of member chips, the lead first, each with its state. Tap a chip to see that member's chat. Only one member's chat is shown at a time.
- **Member approvals.** A permission request or question from a member shows in that member's chat, below the messages. With **Approve** you can answer it there. Without it the pane says that this device may not approve.
- **No work yet.** A member that has no chat yet shows "has no work yet". Its chat is made when the lead gives it work.
- **Change the lead.** With **Send and stop**, **Lead ▾** lists the members. The current lead, and a member that is offline or missing, cannot be picked. The rules are the same as at the PC: a lead that is working cannot be changed until you **Stop and change lead**. See [Agent teams](agent-teams.md#change-the-lead).
- **Stop.** With **Send and stop**, **Stop** stops the lead's run and the member runs that it started.
- **A team that cannot run.** The header shows **Cannot run**, with the reason. The screen says "Change the team at the PC." A chat whose team was removed says that the team no longer exists.
- **`@` on the phone.** In a team chat, `@` lists the members, not the lead. In any other chat, `@` lists the teams. Picking a team joins the chat to it. These need **Send and stop**.
- **Without Send and stop.** The phone has no composer, no **Stop**, no **Lead ▾**, no **Team chat** button and no `@`. You can still read the lists and the chats, and answer approvals if you have **Approve**.
- **Wide screens.** On a screen 720 px wide or more, the list stays on the left and the open chat is on the right. The team view has one pane. It does not show several member chats side by side.

A phone cannot create, edit or delete a team, and it cannot take a chat out of its team. A broken team is changed at the PC. Handoff to another agent is still refused in a team chat.

**Plans** ([Plan with a team](agent-teams.md#plan-with-a-team)) show as cards in the team view and in the planner chat. The proposal card has **Accept** only when the proposal names a saved team; a proposal with a new team says "Change the team at the PC." With **Send and stop**, Accept starts the plan with that saved team. The progress card has **Pause**, **Resume**, **Step** and **Stop**. Retry and Skip are at the PC. Without **Send and stop** the cards are read only, and their buttons are greyed out.

## Revoke and expiry

- **Revoke** (then **Revoke now**) stops a device at once.
- A device that is not used for **30 days** stops working and must pair again.
- You can **rename** a device.

**Device activity** lists what each device did (paired, revoked, renamed, access changed, expired, and its actions: sent a message, stopped a run, answered an approval, applied or discarded a change set, and so on). Prompt text is not kept there. The same actions appear in the [Audit log](audit-log.md).

## What to tell your users

A paired phone holds project text: messages, tool results, file names. Whoever holds an unlocked paired phone can apply changes to the Revit model and start runs. Revoke a lost phone at once.

## IT policy

`remoteClients: "off"` in the policy file turns phone pairing off: no pairing, paired devices are refused, no Wi-Fi/LAN listener and no `tailscale serve` from the app. `lanListener: "off"` turns off only the Wi-Fi/LAN listener. See [docs/it-deployment.md](../it-deployment.md).

## Not tested here

Written from the code. Pairing from a real phone over Wi-Fi, over Tailscale and the install of the app on a phone were not tried for this page.
