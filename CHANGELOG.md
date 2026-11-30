# Changelog

All notable changes to T3Lab Harness. Versions follow [semantic versioning](https://semver.org/).
The section of a version is its release notes: the release workflow copies it into `latest.json`,
so the app shows it in Settings → Updates. How to release: [docs/release.md](docs/release.md).

## [Unreleased]

- **Remote agents over A2A.** Connections → Agents → Add remote agent (A2A): paste an agent's address, Test reads its Agent Card (skills, streaming, sign-in, where it runs), and Add saves it turned off. After you accept a notice that names the host, chat with it like any agent: answers stream when the agent supports it, follow-ups continue the same conversation over there, and Stop cancels its task. An optional bearer token or API key is kept in Windows Credential Manager and sent only to that agent. Speaks A2A 1.0 over JSON-RPC. Sharing a Harness agent with other machines is not built yet.

- **Builder tools.** Builder → Tools makes your own tools: an HTTP request (URL, headers and body with `{{input.x}}` and `{{secret.NAME}}`, values escaped) or a Python or Node.js script that reads JSON input and prints its answer. Test a tool with sample input before saving. The assistant, the `t3lab` CLI and MCP agents use them like other tools; HTTP tools ask before each call and script tools ask every time. Keys go to Windows Credential Manager, never into the tool file, and are masked in chats (also as they appear percent-encoded in a URL or form). A tool cannot call the app's own ports, also through a name that points to this PC or a redirect; a redirect to another site does not get the tool's keys. Forget key takes effect at once, a new tool cannot replace a saved one with the same id, and Node scripts have a memory cap.

- **Script tools run in a sandbox.** Each script tool has a memory limit (1024 MB), a CPU time limit (60 s) and a network setting (no network by default), shown in Builder → Tools. On Windows the script and every process it starts run in a Job Object: memory and CPU time count for all of them together, at most 64 processes, they all end with the run, and they cannot use the clipboard. Python scripts now get the same caps as Node scripts. Each run starts in a new empty temporary folder instead of the project folder. On Linux, bubblewrap (when installed) also blocks the network and hides your home folder. On Windows the network and your files are still not blocked; each test run says what was enforced (docs/architecture.md 9.4).

- **Group chat.** 2 to 5 agents discuss a task in one shared conversation, one speaker at a time. Start it with `/group` or the Group chat dialog (also on a paired phone); agents can start one with the `group_chat` Hub tool. Round-robin lets the agents take turns; a moderator agent picks who speaks next and ends the chat when the task is done. Each turn shows in the chat, the run summary, the live graph and the sequence diagram. Stop ends the whole group chat, and every turn counts for the run's token and cost budget. You can write to a running group chat from the chat box (PC or phone): the agents read your message before the next turn. Each turn starts from a fresh child chat with the shared transcript cut to its budget, so long group chats no longer grow in cost with every turn, and the moderator's answer may name an agent by its id or its name.

- **IT deployment.** A machine-wide policy file, `%ProgramData%\T3Lab\policy.json`, can cap the permission mode and turn off (or allow-list) phones and the Wi-Fi listener, external agents, CLI access, extensions, the MCP catalogue, cloud providers, cloud fallback and in-app updates, with a contact text for users. A broken file turns everything off. Settings and Connections show "Managed by your organization". A per-machine MSI for IT is built by the release workflow (`msiexec /i … /qn`). Guide: [docs/it-deployment.md](docs/it-deployment.md).

- **Change set summaries.** Count every item staged by a run after Apply to a copy, including writes published after the item timestamp.

- **Chat history and reusable skills.** Search saved messages within the current project. Open a completed agent reply as an editable skill draft and save it for reuse with `$`.

- **Faster desktop startup.** Load the active language and Chat at startup. Load other screens, diagrams and the PDF renderer when opened. The performance benchmark checks the combined size of the startup scripts.

- **Enterprise model providers.** Connections → Providers adds Claude on Amazon Bedrock and Google Vertex AI, and Azure OpenAI deployments. Models are discovered at runtime. Credentials are stored in Windows Credential Manager in the app or set through environment variables in development. Edits publish a complete, separate credential set. Fallback asks again after the cloud account changes.

- **Fixed: the installed Windows app could show only a black window.** The Shell started the Core on the main thread before the window could draw, and quit without a message if the Core failed. The window now opens at once and the Core starts in the background. WebView2's Local Network Access check, which blocks the page from connecting to the Core on `127.0.0.1`, is turned off for the app's own window, and the window's security policy now allows WebAssembly (the IFC viewer).
- **Logs and error screens.** `%LOCALAPPDATA%\T3Lab\Harness\logs\shell.log` and `core.log`. If the Core does not start, the window shows why, with **Start the Core again** and **Open log folder**; if the page itself cannot start, a plain error screen replaces the empty window.
- **DevTools in the installed app**, off by default: start it with `T3_DEVTOOLS=1`, or Settings → Diagnostics → Allow DevTools and restart.
- **Offline BIM eval set** (`evals/bim/`): 78 rule-checked items in 8 groups (spec lookup, naming, schedules, model data, clash results, RFI drafts, tool use, Vietnamese) and `pnpm eval:bim` to measure any model, local or cloud, with a results table.
- **One data folder.** The app's Core now keeps its data in `%LOCALAPPDATA%\T3Lab\Harness\data`, where the `t3lab` CLI looks for it; the folder of earlier builds is moved there once.

## [0.1.0] - 2026-11-27

First release: the MVP, "one useful chat with Revit", plus phone pairing, several Revit documents and batch runs, and versioned releases with an in-app updater.

- **Install and update without admin rights.** Per-user Windows installer and a portable zip, with a pinned Node runtime, the Core and the `t3lab` CLI inside. Settings → Updates checks for a new version only when you ask, or once a day if you turn that on; installing always needs a click and the app restarts afterwards. Updates are signed (Ed25519) and checked before they install. No telemetry; Settings → Network calls lists every kind of traffic.
- **The installer installs the Revit add-in.** For every Revit 2024–2027 found for your Windows user, into `%APPDATA%\Autodesk\Revit\Addins\<year>\`, no admin rights; updates update it and uninstall removes only its own files. If Revit is open, the new add-in goes next to the old one and loads when you restart Revit (the app never closes Revit). Connections → Revit add-in installs or repairs it, also from the portable build.
- **Releases.** One version everywhere, release notes from this file, `latest.json` and a download page with SHA-256 sums on T3Lab's own web host (Cloudflare R2 by default, any S3-compatible host works). Optional Authenticode signing of the app, the installer and the add-in DLLs with a PFX certificate or Azure Trusted Signing.
- **Revit, read and write with review.** Add-in for Revit 2024–2027 over a named pipe: levels, grids, categories, families, parameters, sheets, views, schedules and the selection; select and zoom in Revit. Write tools (set instance parameters, rename sheets and views) only stage: a dry run shows each element and parameter before → after with Revit warnings, and Apply runs them as one Undo item.
- **Several Revit documents and batch runs.** Every open document of each Revit window is visible to the tools, which take a `document` argument; change sets are per document. Batch runs over closed `.rvt` files (read-only checks, or staged writes saved to a copy) that only you start, in the Batch view.
- **Phone pairing.** Pair a phone in Settings → Devices and use the installable web app to follow runs, answer approvals and send prompts, with per-device scopes; off until you pair a device.
- **Drawings.** PDF sheet viewer with a sheet list from page labels, bookmarks and title blocks; pan, zoom, highlight a hit and send a marked region to the chat. OCR for scanned sheets with a local Python worker, installed only when you ask.
- **Knowledge.** Knowledge bases from project files and folders: keyword search, optional embeddings with hybrid search, citations that open the right page.
- **Providers.** Anthropic, OpenAI, Gemini, Ollama, LM Studio and any OpenAI-compatible server by URL, including an office GPU server. Models are listed from each provider at run time. A queue per local server with priorities.
- **External agents.** Your own Codex or Claude Code over ACP, off until you turn them on; their permission requests go through the same approvals. An opt-in `t3lab` CLI lets agents use the Harness tools.
- **Safety.** Run guards stop loops, repeating output, idle streams and runs that take too long. File change sets stage writes for review with a diff, Apply, Discard and Undo.
- **Chat.** Run summary and timeline per run, memories and a context meter with compaction, `/` commands and `@` mentions for project files and knowledge documents, image and PDF attachments.

Known limits: a release built without the code-signing secrets is unsigned, so Windows SmartScreen warns on the first install (the download page says so); a signed one may still warn until it has reputation. If Revit is open during install or update, restart Revit to load the new add-in.
