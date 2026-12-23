# Desktop remote (claude.ai, Claude Duet, ChatGPT, Gemini)

**Connections → Desktop remote** lets you chat on a website with your own plan (claude.ai, ChatGPT, Gemini) while the website uses tools of this PC: your knowledge bases, drawings and PDFs, Excel files, issue lists and, if you tick them, project files and the open Revit model. It is off by default.

This page is for people who use it. IT teams: see [docs/it-deployment.md](../it-deployment.md). How it is built: [docs/architecture.md](../architecture.md) section 9.9. Gemini has a few extra steps: [Gemini custom apps](gemini-custom-apps.md).

## What you must know first

- **Project data leaves this PC.** What a tool returns (text from drawings, schedules, files, the Revit model) is sent to the website's company and is kept in that chat under that company's terms and your plan's settings. T3Lab does not control what happens to it there. Ask your BIM manager or IT before you use it with project data.
- **The PC must be on**, with T3Lab Harness open. The website calls your PC from the internet, through an address you set up.
- **Nothing connects by itself.** A website can only connect while you accept new connections, and only after you press **Allow** at the PC.
- **Read-only by default.** Changes are possible only in mode **Ask**, and even then they are only staged: nothing changes until you press **Apply** in T3Lab Harness.

## What is not tested yet

The connector is tested with automated tests and fake clients. **It has not been tried with real claude.ai, ChatGPT or Gemini accounts and a real tunnel** (roadmap task W01 is not done). So these steps are untested:

- the exact menus and wording on each website (they change; the steps below come from the vendors' help pages);
- adding the connector on claude.ai and ChatGPT, signing in and a first tool call;
- ChatGPT sign-in. The connector accepts only claude.ai's return address through registration. ChatGPT is expected to sign in with a client ID metadata document (host `chatgpt.com`). That has not been tried;
- the Tailscale Funnel commands and how they read Funnel's status (written from Tailscale's documentation, not from a real run);
- whether a tunnel passes the caller's real address (needed for the address filter, see below);
- staged writes into a real Revit or AutoCAD document from a website.

If a step does not work for you, please report it: it is the first real test.

## Set it up

1. **Turn it on.** Open Connections → Desktop remote. Read the notice, tick **I understand that project data leaves this PC**, then turn on **Let websites use this PC's tools**. If your organization's policy turns Desktop remote off, the page says so and nothing can be turned on.
2. **Public address (step 1).** Websites call from their own servers, so the PC needs a public `https` address that forwards to this PC's connector (it listens on `127.0.0.1` port 47383 only).
   - **Tailscale Funnel:** if Tailscale is installed and you are signed in, press **Start Funnel**. T3Lab runs `tailscale funnel` only when you press the button; **Stop Funnel** turns it off.
   - **An address I have:** your own tunnel or your company's reverse proxy, which must forward to this PC. The address must start with `https://`, use port 443 (no other port is accepted), have no path except `/mcp`, and be public (no `localhost`, private or `.local` names). With Cloudflare Tunnel, TLS ends at Cloudflare, which can read the traffic.
   - Press **Save address**, then **Test address** until it shows **Ready**. If the test says another server answered, the address points to something else.
   - If you change the address later, existing connections stop working: connect again on the website.
3. **Copy the address (step 2).** The **Connector address** ends in `/mcp`.
4. **Tools.** Pick the **project** the website may use. It reaches only that project's folder and knowledge bases. Tick the tool sets (see below), choose the mode and press **Save tools**.
5. **Add it on the website.**
   - **claude.ai:** Customize → Connectors → Add custom connector. Paste the address, then Add and Connect.
   - **ChatGPT (Business, Enterprise or Pro):** Plugins → + → Add custom MCP server. Paste the address, sign in and install it.
   - **Gemini:** follow [Gemini custom apps](gemini-custom-apps.md).
   - **Claude Duet:** Duet uses the connectors of your claude.ai account, so add it on claude.ai once (as above) and turn it on in Duet. There is no second sign-in. Choose mode **Ask** (steps 4 and 6) if Duet should stage changes: it can prepare them, and you still press **Apply** here. Duet cannot hand work to the Harness agents: a website never gets the Hub tools (other agents, pipelines, memories). Untested with a real Duet account, like the rest of this page.
6. **Allow at the PC (step 3).** Before you press Connect on the website, turn on **Accept new connections for 15 minutes**. When the website starts, the card **A website wants to connect** shows a 6-character code. The browser page shows the same code. Press **Allow** only if the two codes are the same; otherwise press **Deny**. Give the connection a name and choose its mode (see below). The request ends after 5 minutes, and at most 3 can wait at once.
   - **Accept new connections** turns itself off after 15 minutes, and is always off after a restart. Turn it on only while you add a connector.
   - Only you at the desktop can allow or deny. A paired phone and the `t3lab` command cannot.

Each connection then shows in the tab **Sessions**, under **Connections**, with its mode (a control you can change), last use, calls today and characters sent today. The website's own name for itself is shown only as a hint: it is not checked.

## Which tools a website gets

Tool sets (tick them under **Tools**):

| Set | Default | What it offers |
|---|---|---|
| Knowledge | on | Search the knowledge bases |
| Drawings and PDF | on | Sheets, search, page text and PDF info |
| Excel | on | Read sheets and ranges |
| Issues and clashes | on | Read the clash list |
| Project files | off | List, find and read files in the project folder |
| Revit (read) | off | The read tools of the open Revit model |
| Changes | off | Write tools, only in mode Ask (see below) |

- A website **never** gets the Hub tools (other agents, pipelines, memories, questions), tools that run commands or use the network, Builder tools, skills or extension tools.
- A website sees at most 40 tools. If more would be offered, the panel lists what was left out.
- **`harness_status`** is always offered (see below).
- Limits: 60 calls a minute and 2 at the same time per connection; a result is cut at 100,000 characters; each connection may send at most 2,000,000 characters a day (you can change this under Tools). When a limit is reached the website gets a clear answer and may try again later (the daily limit: tomorrow).
- Every result passes the secret masker before it leaves the PC.
- Every call is recorded in the chat **Web · \<connection name\>** of the project, and in **Recent calls** (time, connection, tool, result, characters, address; never the arguments or the text of the result).

## Read-only and Ask

| Mode | What a website can do |
|---|---|
| **Read-only** (default) | Only tools that read. Tools that change something are not even listed. |
| **Ask** | Also the tools of the **Changes** set that can be staged. Every change waits for your approval, then goes to a change set. |

How the mode is decided:

- You set the connector's mode under **Tools** (**Mode**), and each connection gets its own mode when you press **Allow**. You can change a connection's mode later without connecting again: in its row under **Connections**, press **Read-only** or **Ask**. Lowering to Read-only takes effect at once and denies that connection's changes that still wait for your approval (changes you already allowed stay staged). Ask can be chosen only while the connector's mode is Ask and your default mode and the IT policy allow it. Each change is one row in **Recent calls** (call `mode`).
- A website runs in the **strictest** of: the connector's mode, the connection's mode, your default permission mode and the IT policy's `maxMode`. It is never looser than Ask: Auto and Accept edits do not exist for websites. If the policy keeps Desktop remote read-only, the page says so and Ask cannot be chosen.
- So to use Ask: set **Mode** to Ask under Tools, tick **Changes**, and choose Ask on the Allow card. Setting Mode back to Read-only under Tools makes every connection read-only at once.

What happens in Ask when the website asks for a change:

1. An approval card appears (**Allow once** or **Deny**) in the chat **Web · \<name\>**, in the approvals area, or on a paired phone that may approve. A stored "always allow" rule, a change set or the chat's mode never skips it.
2. After **Allow once**, the change is **staged** in a change set. Nothing is changed yet. The website is told so, and it has **no tool to apply or discard**: only you can, with **Apply** in T3Lab Harness.
3. After **Deny**, the website gets a "not allowed" answer.
4. If you do not answer within 100 seconds, the website gets "Waiting for approval in T3Lab Harness". This is not an error. The card stays open, and a later Allow still stages the change. The website can call `harness_status` to see it.
5. Revoking the connection, turning Desktop remote off or the policy turning them off denies the cards that wait. After a restart nothing waits any more.

Which write tools are offered: only tools that can be staged, namely writing a project file, exporting an Excel file, filing issues (`issues.add`), and Revit or AutoCAD tools that show a preview first (not file operations such as open, save or close). Writes into a real Revit or AutoCAD document from a website are not tested with the add-ins yet.

### Issues from a website

In Ask, with **Changes** ticked, a website can ask to file issues (`issues.add`, up to 50 in one call). After **Allow once** the issues are not filed: they wait in the connection's change set as **Issues to file**. In the review you can untick single issues, then press **File N issues** (Apply) to add them to the project's issues, or **Discard** to drop them all. An issue with the same title and elements as one already filed or already staged is skipped; if you file the same finding by hand before you press Apply, that item is not filed twice. The issues are marked as made by the connection (for example "Web chat 1 (web)"). This applies to websites only: the assistants and agents inside T3Lab Harness file issues directly, as the chat's permission mode says (see [Issues](issues.md)).

### harness_status

The website can call `harness_status` at any time. It answers in plain text: the project, the mode, whether Revit and AutoCAD are open, the changes of this connection that wait for approval or ended lately, and its open change sets (not applied). The tool's own description tells the website to call it when Revit is not open, or after a change said it is waiting.

## Stop it

- **Revoke** (in Connections) stops one connection at once: its tokens stop and its waiting approvals are denied. **Revoke all** (shown when more than one is active) does it for every connection.
- Turn off **Let websites use this PC's tools** to close the connector. Connections are kept and work again when you turn it on (access stops, nothing is deleted).
- A connection that is not used for 30 days is revoked by itself. Access tokens last 1 hour and refresh tokens 30 days; each refresh makes a new one. If an old refresh token or sign-in code is used a second time, the whole connection is revoked.
- To get a connection back after Revoke, connect again on the website and press Allow again.

## Optional: take calls only from OpenAI's addresses

**OpenAI address filter** (tab **More**) is off by default. When on, calls through the public address are taken only if they come from an address on OpenAI's published list for ChatGPT connectors. The list is downloaded from `openai.com` (only while the filter is on, or when you press **Refresh list**) and kept for up to 7 days.

- **It also blocks Claude and every other website.** Turn it on only if you connect ChatGPT alone.
- It is an extra layer, not a login. Sign-in and Allow stay the gate.
- It needs your tunnel to pass the caller's address. If it does not, every call is refused. The panel shows **Filtering**, or **No usable list: every call is refused** when there is no usable list (never fetched, or older than 7 days), and how many calls were refused. Whether Tailscale Funnel passes the caller's address is **not verified**.

## IT policy

`"webConnector": "off"` in the policy file turns Desktop remote off: the connector closes at once, the switch is refused, waiting sign-ins and writes are denied, and the app starts no Funnel for it. See [docs/it-deployment.md](../it-deployment.md).

## When it does not work

| What you see | What to do |
|---|---|
| **Needs an address** | Save a public address (step 1). |
| **Not reachable from the internet** | The tunnel or Funnel is off or points elsewhere. Start it and press **Test address**. |
| Test says **another server answered** | The address belongs to something else, or to another T3Lab Harness. |
| "New connections are off" on the website | Turn on **Accept new connections** and try again. |
| No Allow card appears | Check that the switch is on and the test says **Ready**. |
| The website says the connector is not found after you changed the address | Connect again: connections are tied to the address they were made for. |
| A call answers "Daily data limit reached" | Raise the limit under Tools, or wait until tomorrow. |
| A call answers with a 429 (too many) | The website is calling too fast. It should wait and retry. |
| The website says a change is "waiting" | Answer the card at the PC (or on the phone), then ask the website to call `harness_status`. |
| A tool says Revit is not open | Open Revit with the add-in. Revit tools need the **Revit (read)** set, and writes need Ask and **Changes**. |
