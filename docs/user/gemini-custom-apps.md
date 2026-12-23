# Gemini custom apps (Desktop remote)

Gemini on the web can call the tools of this PC through **Connections → Desktop remote**, the same web connector that claude.ai and ChatGPT use. Gemini calls it a "custom app". Gemini does not register itself with the connector, so you make a **client ID** and a **client secret** here and paste them into Gemini by hand.

This page covers only the Gemini part. Turning on Desktop remote, the public address, the tools, the modes (Read-only and Ask) and Revoke are the same for every website: see [Desktop remote](web-chats.md). The Gemini steps have not been tried with a real Gemini account yet.

**T3Lab Harness never signs you in to Google.** Nothing here uses your Google account. Gemini signs in to *this PC's connector*, and only after you press **Allow** at the PC.

## Who can use it

These are Google's rules, not T3Lab's. On 2026-12-08 the Gemini help page said that custom apps need:

- an age of 18 or over, and the US;
- a personal Google account (not a work or school account);
- Gemini Apps activity (history) turned on;
- English. Custom apps work in the Gemini web app and the Gemini mobile app.

If your account does not meet them, Gemini does not offer custom apps. You can still use Gemini models in the Harness with a **Gemini API key** (Connections → AI services → Providers and apps).

## Before you start

In **Connections → Desktop remote**:

1. Read the notice, tick it and turn on **Let websites use this PC's tools**. The results of each tool go to Google's servers and stay in that Gemini chat.
2. Set the public address (**1. Public address**) and press **Test address** until it shows **Ready**.
3. Under **Tools**, pick the project and the tool sets Gemini may use.

## Set up Gemini

The **Gemini (custom apps)** part of Desktop remote (tab **More**) shows these steps, the connector address with a **Copy** button, and the clients you made.

1. **Make the client.** Type a name (default **Gemini**) and press **Make a client ID and secret**. A card shows the **Client ID** and the **Client secret**, each with **Copy**.
2. **Copy both now.** The secret is shown **only once**. T3Lab keeps only a hash of it. When you have copied it, press **I copied it** to hide it. If you lose the secret, delete the client and make a new one.
3. **Accept new connections.** Turn on **Accept new connections for 15 minutes** (**3. Allow the website**). It turns itself off after 15 minutes.
4. **Add the app in Gemini.** On gemini.google.com: **Settings → Connected Apps → Custom apps → Add a custom app**. Paste the **connector address** (it ends in `/mcp`).
5. **Enter the credentials.** Next to **Advanced features**, press **Show more**. Paste the client ID and the client secret, then press **Next**.
6. **Allow at the PC.** A T3Lab page opens in the browser with a 6-character code. In T3Lab Harness, the card **A website wants to connect** shows a code too. Press **Allow** only if the two codes are the same. Otherwise press **Deny**.

The connection then shows in the tab **Sessions**, under **Connections**, with the name you gave it, and each call shows under **Recent calls**.

Gemini's menus may change. If a menu above has another name, look for "Connected Apps" or "Custom apps" in Gemini's settings.

## What happens behind the steps

- The client ID starts with `t3m_` and the secret with `t3s_`. The secret is checked at the token step; a wrong or missing secret is refused.
- Gemini's return address is Google's sign-in relay (`oauth-redirect.googleusercontent.com`). A new client accepts that relay until your first **Allow**. From then on the client is locked to the exact address Gemini used: in the client list, **Return address** changes from **Google, until the first Allow** to the host of that address.
- Every sign-in still needs **Accept new connections** and **Allow** at the PC. A paired phone and the `t3lab` CLI cannot make, see or delete clients.
- Gemini asks you before it runs a tool that changes something. The connector is read-only unless you choose mode **Ask** when you press **Allow**; in Ask, every change also waits for **Allow once** at the PC and is only staged (see [Desktop remote](web-chats.md)).

## Clients made on this PC

The table **Clients made on this PC** lists each client: name, client ID (with **Copy**), return address and the date it was made. It never shows a secret.

- **Delete** removes the client and **revokes its connections at once**: Gemini's next call is refused.
- At most 10 clients can be made on one PC. Delete one to make another.
- Clients made here are never removed by themselves. Connections that are not used for 30 days are revoked, as for every website.

To stop one connection but keep the client, use **Revoke** in **Connections**. To stop everything, turn off **Let websites use this PC's tools**.

## When it does not work

| What you see | What to do |
|---|---|
| Gemini does not offer custom apps | Your account does not meet Google's rules above. Use a Gemini API key in Connections → AI services → Providers and apps instead. |
| "New connections are off" in the browser | Turn on **Accept new connections** and try again within 15 minutes. |
| No card appears in T3Lab Harness | Check that Desktop remote is on and the address test shows **Ready**. |
| "The redirect URI does not match the registered one" | The client is locked to another Gemini address (it was allowed once before). Delete the client, make a new one and add the app again in Gemini. |
| The token step fails after Allow | The secret was pasted wrong. Delete the client, make a new one and paste the new secret. |
| Gemini signs in but never calls a tool | Some users report that Gemini uses custom apps only in some kinds of chat. This is on Google's side and not verified. |
