# Ask a project from a Teams channel

People in a Microsoft Teams team can ask a project in T3Lab Harness a question with an @mention, for example `@Harness how many doors on level 2 have no fire rating?`. Harness answers on your PC, **read-only**, and posts the answer to the channel as a card.

Tiếng Việt: [Hỏi dự án từ một kênh Teams](teams-questions-vi.md).

> **Not tried in a real team yet.** This works with what Microsoft documents for outgoing webhooks. The first real test (signature, tunnel, private channels) is still open. If something on this page does not match what Teams shows you, tell T3Lab.

## How it works

1. A team owner adds an **outgoing webhook** to the team. Teams gives it a name (the one people @mention) and shows a **security key** once.
2. When someone @mentions the webhook, Teams sends the message to this PC, through the public address of Harness's **Desktop remote** (your own tunnel, for example Tailscale Funnel or a Cloudflare tunnel).
3. Harness checks that Teams signed the message with the project's key. It refuses a message it already answered and a message that is too old.
4. Within a few seconds it answers in the thread: "Working on it".
5. The Assistant answers the question in the project's **Microsoft Teams** chat, with read tools only. Nothing is ever changed from Teams: no write tool is offered, and the chat counts as a read-only caller.
6. The answer goes to the channel as a card through the project's **Workflows webhook URL** (the same one used for Post to Teams). The card says which model answered and which tools it used. Folder paths are shortened to file names.

## What you need

- A project in Harness.
- The project's **Workflows webhook URL** saved in **Connections → Teams** (see the top of that page). Answers are posted through it.
- **Desktop remote** turned on with a public address (**Connections → Desktop remote**). Teams calls this PC through that address. See [Desktop remote](web-chats.md).
- A model the Assistant can use (see below).
- A team owner who may add an outgoing webhook. Your company's Teams settings may not allow outgoing webhooks; ask IT if the menu entry is missing.

## Set it up

1. In Harness, open **Connections → Teams** and choose the project.
2. Under **Questions from Teams**, copy the **Callback URL**. It ends in `/teams/outgoing`. If it says to set the public address first, do that in **Connections → Desktop remote**.
3. In Teams, open the team, then **Manage team → Apps → Create an outgoing webhook**. Enter a name (for example `Harness`), paste the callback URL, add a short description, and press **Create**.
4. Teams shows a **security key**. Copy it now: Teams does not show it again.
5. Back in Harness, paste the key under **Security key** and press **Save key**. The state changes to **Set** with today's date.
6. In a standard channel of that team (not a private one), write `@Harness` and your question.

The key is a secret: anyone who has it can send questions to your PC. Harness keeps it in the Windows keychain (Credential Manager) or the macOS Keychain, never in a settings file, and never shows it again. In the browser without the desktop app, the key lives in memory only until the Core stops.

## Which model answers

Harness never picks a model on its own. In this order it uses:

1. the model of the last message you sent in the project's **Microsoft Teams** chat (open that chat in Harness and send one message with the model you want; the chat appears after the first question),
2. **Auto**, if you picked models for it in **Improve → Agent router**,
3. the model of the newest chat of the project.

If none of these exists, the card says that Harness has no model to answer with.

## Limits

- One question per project at a time; a second one gets "still answering, ask again in a minute".
- At most 6 questions per project per minute.
- A turn stops after 5 minutes.
- If a read tool needs an approval, the approval waits at the PC as usual. Nobody can approve from Teams.
- The answer card is cut at about 12,000 characters. The whole answer is in the project's **Microsoft Teams** chat in Harness.

## Stop or remove

- To stop one project: **Connections → Teams → Questions from Teams → Remove** (it asks once). The key leaves the keychain.
- To stop everything at once: turn **Desktop remote** off. Teams then gets no answer.
- In Teams, a team owner can delete the outgoing webhook in **Manage team → Apps**.

## For IT

- Policy field `teamsInbound`: `"off"` turns questions from Teams off and refuses saving a key. `teamsPosts: "off"` turns them off too. `webConnector: "off"` closes the listener they use. See the IT deployment guide.
- The listener binds `127.0.0.1:47383` only; the user's tunnel forwards to it. Requests whose signature does not match count as wrong tokens (5 in 10 minutes from one address, then that address waits).
- Nothing about the request (key, header, body) is written to a log.

## If something does not work

| Problem | What to try |
|---|---|
| Teams says the webhook did not respond | Check that Desktop remote is on and the tunnel runs. Open the callback URL's address without `/teams/outgoing` in a browser: a short `not_found` answer means the tunnel reaches Harness. |
| Teams shows an error right after the mention | The key may be wrong. Create the webhook again in Teams, then paste the new key and press **Save key**. |
| "Working on it" shows, but no answer card | Check the Workflows webhook URL with **Send test card** at the top of Connections → Teams. |
| The card says Harness has no model | Open the project's **Microsoft Teams** chat in Harness and send one message with a model. |
| It works in one channel but not in a private one | Microsoft does not offer outgoing webhooks in private channels, and shared channels are not documented; use a standard channel. |
