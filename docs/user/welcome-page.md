# Welcome page

The Welcome page is the first screen of T3Lab Harness. It helps you get ready to work: turn on an agent, check the Revit and AutoCAD add-ins, put the `t3lab` command on PATH, bring in your projects and pair a phone. Only one thing is needed to start: the Assistant with a model, or one external agent that is ready. Everything else can wait.

The page opens in place of the chat the first time you start the app. It stays until you press **Start** or **Start without an agent**. You can still use the rail on the left to open other views; when you come back to the chat, the Welcome page is still there. An install that already has chats from an earlier version does not show it.

The title shows the name of this PC, as **Setting up** and then the PC name. The page is available in English and Vietnamese and follows **Settings → Language**.

- **Reopen it later:** go to **Settings → General** and press **Show the welcome screen** at the bottom of the page. The app goes to the chat and shows the Welcome page again.
- **Import more projects later:** reopen the Welcome page and press **Find my projects** again, or add one folder at a time with **Or choose a folder** (see "Projects").

The **Start** button stays off until the Assistant has a model or one external agent shows **Ready**. Until then the page shows the hint **Set up the Assistant or one agent to start.**

## Agents

The first row lists the agents you can chat with.

- **Assistant** is the built-in agent. It shows **Ready** when you have added at least one model account. If you have none, it shows **Needs a model: an API key or a local model server.** with an **Add a model** button, which opens the Models view.
- Each external agent that is on is listed under it. It shows **Ready**, or the reason it does not answer, with a **Details** button that opens **Connections → AI services → Agents** on that agent.

### Add more agents

Press **Add more agents** to open the list of other known agents (ACP agents) that are not on yet. Each one shows its state (**Installed, turned off** or **Not installed**) and one button:

1. **Turn on**: for an agent that is installed but off. If the agent has a notice or a warning, it opens under the agent first. You must read it and press **I understand, turn on**. This happens every time you turn that agent on. If your IT policy manages the agent, the button is disabled.
2. **Install**: for an agent that is not installed, when T3Lab can install it here. A window lists the exact commands first, then runs them one agent at a time with a live log.
3. **Set up**: for an agent that is not installed and that T3Lab cannot install for you. It opens **Connections → AI services → Agents** on that agent.

The install window never signs in for you. When it ends, it shows the sign-in step to run in your own terminal. A step marked **Install it yourself** is never run by T3Lab.

### Install all

When at least one agent in the list can be installed by T3Lab, the button **Install all (N)** shows next to **Add more agents** (N is the number of those agents). It opens the same install window with all of them:

1. The window lists every agent and its exact commands first. Nothing runs until you press **Install N**.
2. The agents are installed one at a time, in the order shown, with a live log and a state for each (**Waiting**, **Installing, step 1 of 2**, **Installed**, **Failed**).
3. If one agent fails, the install stops there. The agents after it are not started and show **Not started**; the window says **Stopped at the first error: the agents after it were not started.** Fix the cause shown under the failed agent (for example, install Node.js when npm is missing) and press **Install all** again: agents that are installed now are no longer in the list.
4. **Cancel** stops the running agent; the ones after it do not start.

**Install all** only installs. It never turns an agent on: you still turn on each agent yourself and read its notice first, one by one. Agents that T3Lab cannot install (they show **Set up**) are not part of it.

### Open sign-in page

Some agents show **Open sign-in page**: an agent that is on but not **Ready**, or an agent in the **Add more agents** list. The button shows only for agents whose vendor has a known sign-in page; it is not shown for Gemini CLI (use a Gemini API key), OpenCode or goose (you sign in to a provider of your choice).

Pressing it opens the vendor's own sign-in page in your web browser, and does nothing else:

- You sign in there, on the vendor's site. Then run the agent's sign-in step in your own terminal (the install window shows it, for example `codex login`).
- T3Lab never signs in for you, never reads, copies or sends the agent's sign-in files, tokens or cookies, and does not see what you do on that page.
- If the browser does not open, the page says **The browser did not open. Open this page yourself:** and shows the address.

At the end of the list, **Any other ACP agent: add its command** and the **Add a command** button open **Connections → AI services → Agents**, where you add the command of any other ACP agent.

## BIM programs

This row is about the T3Lab add-ins for Revit and AutoCAD. They let the assistant read and change the open model. The row shows one of these states:

- **Installed:** the programs and the add-in version installed for each.
- **The add-ins are not installed yet.**
- **The add-ins run on Windows only.**

The state is read from what is on disk. T3Lab does not call a running Revit or AutoCAD window here. Press **Set up** to open **Connections → MCP services → Design apps**, where you install them.

## Command line

This row is about the `t3lab` command. It lets Claude Code, Codex and other agents that you run in your own terminal use the T3Lab tools. T3Lab installs the command with the app; this row checks whether a terminal can find it. It shows one of these states:

- **On PATH:** a terminal finds the command. The line under it says where (**A terminal finds:** and the path).
- **Not on PATH**, with **Add to PATH** (Windows).
- **Not on PATH**, with **Add this folder to PATH in your shell profile:** and the folder (macOS and Linux). T3Lab does not change your shell profile.
- **This build has no t3lab command.** (for example a development build).
- **Turned off by your organization:** your IT policy turns CLI access off. Nothing is offered.

### Add to PATH (Windows)

Press **Add to PATH**. T3Lab adds the folder of the `t3lab` command to the end of your own user PATH:

- Only for your Windows user. No admin rights are needed and the PATH of other users and of the whole PC is not changed.
- The other folders in your PATH are kept as they are. A folder that is already there is not added again.
- Terminals you open from then on find `t3lab`. A terminal that is already open does not: close it and open a new one.

When it works, the row shows **On PATH** and **Added. Terminals you open from now on find t3lab; close and reopen any terminal that is open.** If Windows refuses the change, the reason shows under the row.

To remove it later, open **Edit environment variables for your account** in Windows, select **Path** and remove the folder.

Being on PATH is not enough on its own: the `t3lab` command also needs **Agent CLI** access to reach the app. It is turned on when you connect an app in **Connections → AI services → Other apps**, where the **Agent CLI** section shows its state.

## Projects

This row brings your existing work into the Harness as projects.

### Find my projects

Press **Find my projects**. T3Lab reads the session history that Claude Code and Codex keep on this PC and lists the folders you worked in. Nothing is added until you choose. While it works, the button reads **Looking**; after the first search it reads **Find again**.

For each folder the list shows:

- the name (the last part of the path), the full path, and the git remote if there is one;
- a tag for each tool that has history for it (**Claude Code**, **Codex**);
- **Last used**: a relative time for the last 30 days, and a date for anything older.

Then:

1. **Choose**: tick the folders you want. At first, a folder is ticked only when it exists on this PC and is not a project yet.
2. **Add**: press **Add N projects**. T3Lab creates the projects one by one. A folder that was added shows **Added**.

Some folders cannot be ticked:

- **Already a project**: a Harness project already uses this folder.
- **Not on this PC**: the folder is in the history but does not exist now.

If the Core refuses a folder, its message shows under the folder and the folder stays unticked. The Welcome page never overrides a refusal. If you still want that folder, use **Or choose a folder**, which opens the project dialog where you can decide.

If nothing is found, the page says **No folders found in the history.** Under the list, one line says what was read (the number of Claude Code and Codex sessions), which history was not found, and which history has more sessions than were read.

### Find limits

A search is bounded so a large history stays fast.

- **Files per tool:** at most 3000 session files from Claude Code and 3000 from Codex. The newest files are read first.
- **Per file:** only the first 64 KiB of a session file is read, because the folder is named in its first lines.
- **Folders listed:** at most 200, most recently used first.
- **Never listed:** your home folder and drive roots.

Many sessions in one folder count as one folder. The same folder written with different slashes, or with a slash at the end, is treated as one folder (on Windows, capital letters do not matter).

### Where it looks

- **Claude Code:** the `projects` folder inside `.claude` in your home folder, or inside the folder named by the `CLAUDE_CONFIG_DIR` environment variable.
- **Codex:** the `sessions` folder inside `.codex` in your home folder, or inside the folder named by `CODEX_HOME`.

### Or choose a folder

**Or choose a folder** opens the project dialog so you can add one folder yourself. Use it for a folder that is in no history.

## Phone

This row pairs a phone with this PC. Press **Set up** to open the steps and **Hide** to close them.

1. **Check the route**: your phone reaches this PC over Wi-Fi or Tailscale. The page shows **Wi-Fi is on** or **Tailscale is on** with the address. If neither is on, it says so and shows **Open Devices settings**, which opens **Settings → Devices**, where you turn one on.
2. **Show the code**: press **Show pairing code**. A QR code, the **Pairing code** and **Valid for** with a countdown appear. Scan the QR code with the phone camera. The app opens in the phone's browser and pairs.

The code uses the Wi-Fi address first, and the Tailscale address if there is no Wi-Fi address. The button is off until one route is on, and while your IT policy turns remote devices off (the page shows a note then).

When the phone pairs, the page shows **Paired:** and its name. Press **Hide code** to cancel a code. A code that is still on screen when its time runs out, or when you leave the page, is cancelled.

## Start

- **Start** closes the page. It is on only when the Assistant or one agent is ready.
- **Start without an agent** closes the page with no check. Use it when you want to look around first.

Both save that the page is done, so it does not show again at the next start. If saving fails, the page still closes and shows again at the next start.

## What it reads

- **Find my projects** reads, from each session file, only the folder it names, the git remote for Codex files that name one, and the file's modified time. The Core does not keep or return prompts, answers or sign-in data from those files.
- When a session file names no git remote, the Core reads the `config` file of that folder's `.git` folder (the first 256 KiB) and takes the remote called `origin`, or else the first one.
- User names, passwords and tokens are removed from a git address. For an address with a scheme (such as `https://`), anything after `?` or `#` is also removed.
- Nothing leaves this PC.
- The page never reads your agents' sign-in files and never signs in for you. **Open sign-in page** only opens the vendor's page in your browser.
- **Command line** reads the folders in PATH (on Windows also your saved user PATH) to find `t3lab`. **Add to PATH** changes only your own user PATH.

Previous: — · Next: (none yet)
