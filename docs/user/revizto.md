# Revizto: read clashes and make a fix plan

Revizto offers an MCP server: an AI tool signs in with your Revizto account and can read issues, clashes and project data, and (where your Revizto permissions allow) add comments and update issues. T3Lab Harness connects to it as an MCP server and adds a skill that turns the clashes into a plan: which group of clashes, what moves, who changes it, in which order.

## Connect Revizto

1. Get the MCP URL of your region from Revizto: Help Center → *Connecting AI tools to Revizto MCP server*, or ask your Revizto admin (setup is done in the Revizto Developer Portal). Revizto has one URL per data region; use the region your projects are hosted in.
2. In T3Lab Harness open **Connections → Apps & MCP**, press **Add your own server** (under **MCP servers**), open the tab **Command** and press **Revizto**. The name, the id `revizto` and **Sign in with my account (OAuth)** are filled in.
3. Paste the URL and press **Add and sign in**. The browser opens Revizto's sign-in page; sign in and allow access. Back in the app the server turns **Connected** and lists its tools.
4. Open **Details** to choose which Revizto tools run without asking. Tools that write (comments, status, assignee) should keep asking. In **Auto** (the default mode) these choices do not make a tool ask: only **Block**, deletes and a server you marked as not fully trusted stop or ask.

The sign-in is kept in the Windows keychain (`T3_MCP_OAUTH_REVIZTO`), not in `extensions.json`. **Sign out** in Details forgets it. When the sign-in expires and cannot be renewed, the server shows **Sign in needed** and a **Sign in** button; nothing is sent to Revizto until you press it.

If the sign-in says the server does not let new apps sign in by themselves, ask the server's owner for a client ID for T3Lab Harness and type it under **Client ID (optional)** in the server's form. It is not a password. T3Lab first names itself with its public address (`https://harness.t3lab.space/oauth/client.json`), then registers itself, and uses the typed ID only when neither works.

Projects in more than one region: add one server per region (ids such as `revizto-eu` and `revizto-us`).

## Make a clash plan

Run the skill **Revizto: clash plan** (`revizto-clash-plan`) in a chat of the project, for example `/revizto-clash-plan scope="Level 02, MEP vs STR"`. The agent:

1. reads the Revizto clashes and clash issues in scope (open first) with the Revizto tools;
2. groups them by cause (the same systems crossing in the same zone, a duct main under a beam line, a missing sleeve);
3. checks the worst groups in Revit when the Revit add-in is connected, without changing the model;
4. proposes one fix per group with the office rules (argument `rules`; by default structure does not move, gravity drainage wins over ducts, ducts over pressure pipes, pressure pipes over cable trays, and the smaller service moves), and marks groups that need a coordination meeting;
5. answers with one table, worst first.

Then, only when you agree, it can file the groups on the [Issues board](issues.md) (source **Revizto**, with the Revizto id and link), post the proposed fix as a comment on the Revizto issues, and preview model changes in Revit as a change set. The skill tells the agent to ask you in the chat first. An approval card for each write to Revizto depends on the permission mode: in **Auto** (the default) only deletes, and every tool of a server you marked as not fully trusted, show one.

## Not tested here

Revizto does not publish the tool names of its MCP server outside its Help Center, so the skill finds them at run time. The sign-in follows the MCP authorization standard (discovery, dynamic client registration, PKCE, loopback redirect); it was tested against a local test server, not against Revizto itself.
