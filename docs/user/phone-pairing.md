# Phone: pair a device and approve from it

You can follow chats, answer approvals and review changes from a phone or another browser. There is no account and no T3Lab server: the phone talks only to your PC. **The PC must stay on, with the app open.** It is off until you pair a device.

Open **Settings → Devices**.

## Pair a device

1. Press **Pair a device**. A **pairing code** and a QR code appear. The code is valid for **10 minutes** and works **once**. A new code replaces the old one. **Cancel code** stops it.
2. Choose the route the phone will use (see below) so the QR code holds the right address.
3. On the phone, scan the QR code, or open the address and type the code. The code has letters and digits only, with no 0, O, 1, I or L.
4. The device appears under **Paired devices**.

The phone keeps a device token in its own browser storage. The PC keeps only a hash of it.

## How the phone reaches the PC

| Route | What it is |
|---|---|
| **This PC** | Always on. A browser on this PC. In Chrome or Edge you can pair and then use **Install app** in the browser menu for a window of its own. |
| **Wi-Fi / LAN** | Off by default. The Core also listens on this PC's network address (port 47382 by default). Windows may show a Firewall prompt: allow **Private networks** only. On an office network ask IT first, because the firewall may block it anyway. It is plain `http`: the phone can add a Home Screen shortcut but cannot install the app or keep it offline. Anyone on the network can load the page; only paired devices get data. |
| **Tailscale** | Your own tailnet, `https`, from anywhere. Needs Tailscale installed on this PC and your own account. **Run tailscale serve** runs the command for you, **Stop serving** ends it. T3Lab stores only this PC's Tailscale name. |

## What a device may do (scopes)

Each device has three switches. A new device gets all three. You can change them under **Paired devices**, and the change applies at once (its open connections close).

| Scope | Allows |
|---|---|
| **Read chats** | See conversations, their events, waiting approvals and change sets. |
| **Approve** | Answer permission requests, handoffs, agents' questions and cloud fallback cards. Accept memory proposals. Apply file and Revit change sets and batch writes. |
| **Send and stop** | Write prompts, pick the agent and model, run pipelines, parallel runs, group chats and batches, hand off a chat, stop a run. |

A phone **never** gets: settings, provider keys and accounts, tool servers and the MCP catalogue, run guards, permission rules and modes, the audit log, Improve, pairing and device management, the updater and the add-in install, editing pipelines, knowledge base management, editing or deleting issues, PDF upload, or the web connector's switches. These are at the PC only.

Some devices were paired before phones could run pipelines, batches and Revit changes. They keep their old scopes, so with Send and Approve they can do this now too. The app tells you once; change or revoke them if you do not want that.

## Team chats on the phone

A team chat ([Agent teams](agent-teams.md)) works on the phone like any other chat. If you open one and have **Send and stop**, you can write to it, and the lead answers. Approvals that members ask for appear in the **Approvals** tab, and you can answer them there if you have **Approve**. A phone cannot create or edit a team, and it cannot take a chat out of its team. The phone has no Teams list or team view yet, so it cannot start a team chat or change the lead of one. Handoff to another agent is refused in a team chat. Teams list and team view on the phone come in a later release.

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
