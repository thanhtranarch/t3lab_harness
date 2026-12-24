# Feature reference

The detailed feature notes that were in the README until 2026-12-09. For what is built now and what is next, see [roadmap/](../roadmap/README.md); for how to use the app, the [user guide](user/README.md).

A Windows desktop app for BIM engineers: chat with AI agents that read PDF drawings, search project knowledge and work on live Revit models. Design docs:

- [roadmap/](../roadmap/README.md): the one place for status, plans and tasks (what is done, what is next, what the owner must decide)
- [docs/architecture.md](architecture.md): stack, processes, protocols
- [docs/plugins-and-addins.md](plugins-and-addins.md): plugin/skill system and the Revit add-in builder
- [docs/user/README.md](user/README.md): the user guide, starting with the Welcome page
- [DESIGN.md](../DESIGN.md): the T3 Lattice design system (for people and agents)
- [docs/release.md](release.md): versions, GitHub Releases built by `release.yml` on a tag, the install scripts, the owner's key setup, hosting and updates; [CHANGELOG.md](../CHANGELOG.md)

## What works now (MVP)

| Part | Path | State |
|---|---|---|
| Shared types | `packages/protocol` | Provider interface, event envelope, WebSocket API with zod schemas |
| Core | `apps/core` | Local WebSocket API on 127.0.0.1 with a per-start token, SQLite event store (WAL), agent bus, agent loop with tool calls and cancel, run guards (watchdog), projects with instructions and a project folder, memories and context assembly with a simple compaction, tools (built-in project-folder files, PDF drawing sets, knowledge search, file change sets (staged writes with review, undo for external agents), the tools of the external Revit and AutoCAD add-ins over their 127.0.0.1 wire with one-click install of the newest release (see "Revit and AutoCAD"), MCP servers over stdio) with a permission engine (risk classes read / write / destructive / execute / network, stored allow / ask / deny rules, modes; see "Permissions"), checks after each change set and issue reports (CSV / PDF / BCF 2.1), providers: Anthropic (official SDK, models listed from the API), OpenAI and Ollama/LM Studio (OpenAI-compatible), Gemini API (API key), custom OpenAI-compatible servers added by URL (llama.cpp, vLLM, office GPU server), an inference queue per local server with per-request timing, offline mock; the Hub for agents calling each other (`agents_list`, `agent_delegate`, `knowledge_search`, `ask_user`, see "Hub") |
| UI | `apps/desktop/src` | React + Vite on the design tokens: chat with streaming, reasoning, token counts and stop; tool call rows with "open sheet" buttons and an approval card; image, PDF and text attachments, `/` commands and `@` mentions of project files and knowledge documents; project picker with instructions and folder; Drawings view (PDF sheet viewer); Knowledge view (knowledge bases, documents, embedding model, chunk table, test search); Memory view and "Remember this" on messages; context meter and Context Inspector in the chat; change bars and change set review with a text diff, and a Revit review table for sets made before the add-ins moved out; a Batch view (reports of earlier runs; new runs are not available with the external add-in); Connections → Apps & MCP → Design apps (Install, Check, Update, Remove); Apply to a copy, checks after Apply and Export issues (CSV, PDF, BCF) in the review panels; Settings → Permissions (mode, rules, why per tool) and checks in the project settings; a run summary card with a timeline after each run; a "waiting, N ahead" line and request timing under each answer; Connections as a short list on the left in four groups (AI: AI services, with the tabs Providers and apps, Agents and Usage; Tools: Apps & MCP, one page: Design apps, one row per app for every version it supports, with Autodesk Docs last, then MCP servers, then the Knowledge worker; Microsoft 365; Sharing: Teams and Desktop remote; a T3Lab bridge is listed once, under Design apps) and the selected item's details on the right (one pane when the window is narrow), tool servers and tools; a Models view (local IFC viewer, Autodesk Docs browser and the APS Viewer, clash import, issues, zones) and Connections → Apps & MCP → Design apps → Autodesk Docs (APS sign-in with PKCE); Settings → Devices and an installable web app for paired phones and browsers (see "Phone and installable app") |
| Shell | `apps/desktop/src-tauri` | Tauri 2: starts the Core, passes its port and token to the UI, stores keys in Windows Credential Manager, per-user NSIS installer config |

Not done yet: code signing, and tests on a real Windows PC with Revit and AutoCAD (installer, the one-click install of the add-ins' release zips, their tools from the native assistant), live enterprise cloud accounts and APS / ACC. Builder script tools run in a sandbox (`apps/core/src/tools/scriptSandbox.ts`). The Builder agent wizard is built (Builder → Agents: named agents with Auto or a fixed model, instructions, tools and knowledge bases), and Auto model switches models by itself per message and inside a run to save tokens. A2A is built both ways: remote agents as a client, and publishing the Assistant to the LAN (see "Publish agents over A2A"). Team sync through a shared folder is built (first version, below). IT deployment is built (a per-machine MSI and a policy file, see [docs/it-deployment.md](it-deployment.md)); a real MSI install on a company PC is still to be tested. See the roadmap in `docs/architecture.md` section 12.2.

## Team sync (shared folder, no server)

**Settings → Team** shares what a BIM team wants to keep the same on every PC through one folder that everyone can reach: a network share (`\\server\bim\T3Lab team`) or a OneDrive / SharePoint folder that Windows syncs. There is no server and no account.

- **What:** your own skills, the checks of linked projects (naming rules and other standards), knowledge-base search settings (never the files, embeddings or chosen models), the model price table, and extensions (the command and the *names* of their keys only; other PCs see them as offered and add them with a click). You tick which kinds; projects are linked by a team key made from their name.
- **Roles:** **Follow** takes the team's items and never writes to the folder. **Publish** (for leads) also shares your changes. When two people change the same item, the last change wins and the other version is kept on that PC as a conflict copy (Use this / Dismiss).
- **When:** at start, every N minutes (10 by default), on **Sync now**, and soon after a publisher saves a shared item.
- **Who:** each item records the Windows user and PC name that changed it last, and its version. This is not a signature.
- **Never written:** keys, passwords and tokens (any value the app has read, and values that look like keys), chats, memories, provider accounts and folders of your PC. Such an item is not shared and the reason is listed. A broken or half-synced file in the folder is not used and is listed with the reason.
- IT can turn it off, allow Follow only, or fix the folder in the policy file (`teamSync`, `teamFolder`, [docs/it-deployment.md](it-deployment.md)).

## Extensions: add MCP servers for Revit and AutoCAD

**Connections → Apps & MCP → MCP servers** adds any MCP server (a community Revit or AutoCAD server, or your own) without editing `mcp.json` or restarting:

1. Pick **Revit**, **AutoCAD** or **Other** (guessed from the name and command).
2. **Paste config**: the JSON from the server's README for Claude Desktop / Cursor (`"mcpServers"`) or VS Code (`"servers"`), or a command line such as `uvx some-revit-mcp==1.0.0`. Or fill **Command** from a template (Python script, uvx, npx, .exe).
3. **Test** starts the server once and lists its tools. Read-only tools are ticked to run without asking; untick or tick others.
4. **Add** saves it in `extensions.json` in the data folder and starts it now. External agents (Claude Code, Codex) get it too.

HTTP servers work too: give a URL (and headers such as `Authorization`) instead of a command; the app tries Streamable HTTP, then SSE. Header and environment values are masked in chats. External agents get stdio extensions only. Only the desktop app can add, test or remove extensions (they run programs): never a phone or the CLI token.

## Run it

Needs Node 22.13+, pnpm 10 and, for the desktop shell, Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
pnpm install
pnpm --filter @t3lab/protocol build
pnpm --filter @t3lab/core build

# Desktop app (starts the Core itself)
pnpm dev:app

# Or in a browser: Core on a fixed dev port, then the UI
cp .env.example .env          # add keys if you have them
pnpm dev:core                 # ws://127.0.0.1:47321, token "dev"
pnpm dev:web                  # http://127.0.0.1:5173
```

Without any key, choose **Offline mock** in the chat. With Ollama running on this PC, its models appear under **Ollama (this PC)**.

To use Gemini, create an API key in Google AI Studio and set `GEMINI_API_KEY` (in `.env` for dev; the desktop app keeps it in Windows Credential Manager). The account shows up as **Gemini API** in Connections, and its models are listed from the API. This is the official Gemini API with a key, not a sign-in through the Gemini CLI: the Harness does not use Google consumer logins (`docs/architecture.md` 4.3).

To use DeepSeek, create an API key on the DeepSeek platform and set `DEEPSEEK_API_KEY` (or paste it in Connections → AI services → Providers and apps → DeepSeek). DeepSeek's API is OpenAI-compatible; its models are listed from the API.

To try tools without a key: open the project settings (gear icon), set a project folder, then ask the mock to "list the files" (a read tool, runs at once) or "write a note" (a write tool, asks you first).

> `pnpm dev:core` stops when its stdin closes, because the desktop shell closes stdin to stop the Core. Run it in a terminal, not detached.

To build the Windows installer on your own PC (no GitHub Actions needed): `pwsh -File scripts/build-windows.ps1` (add `-Portable` or `-Msi` as needed). It checks the tools first and prints where the setup.exe is. Unsigned, and without updates unless the updater key is on that PC; see [docs/release.md](release.md) "Build without GitHub Actions" and, to run the workflows on your own machine, "Self-hosted runner".

## Language (English / Tiếng Việt)

- **Settings → General → Language:** English, Tiếng Việt or Follow the system. It applies at once, without a reload. The Core keeps it for you in `ui.json` in the data folder (and the browser remembers it for the first paint). A paired phone picks its own language in its **Device** tab; that choice stays in the phone's browser.
- **Agent answers in:** Same as my message (default), Vietnamese or English. This is separate from the UI language: Vietnamese or English adds one line to the Assistant's harness instructions; the UI language never changes what the agent answers in. External agents are not changed.
- Terms that BIM teams use in English (Revit, model, agent, change set, pipeline, token, MCP, BCF, IFC, ACC…) stay in English; actions are in Vietnamese (Áp dụng, Bỏ, Duyệt, Hủy, Dừng). The word list is `apps/desktop/src/i18n/GLOSSARY.md`; the strings are `apps/desktop/src/i18n/en.ts` (source) and `vi.ts`.
- Core error texts: the common ones are shown in Vietnamese (`apps/desktop/src/i18n/coreErrors.ts`); others, permission reasons and text that goes to the model stay English.

## Agent CLI (optional, saves tokens)

Agents that work in a shell (Claude Code, Codex, Gemini CLI) can use the harness tools through the `t3lab` command instead of loading every tool schema into their context. The agent reads a short note once and asks for details only when it needs them:

```bash
t3lab guide                          # the note to paste into CLAUDE.md / AGENTS.md (Connections has a Copy button)
t3lab tools                          # one line per tool: name, read / ASKS, summary
t3lab help files.write               # arguments of one tool (* = required)
t3lab call files.read path=Sheets/notes.txt --max-chars 2000
echo '{"path":"a.md","text":"..."}' | t3lab call files.write --input -
```

- **Same rules as the app:** write tools ask in the app (the approval card appears wherever you are), and every call is recorded in the project's **Agent CLI** chat.
- **Small output by default:** results are cut at 4000 characters with a note on how to read the next part (`--offset`).
- **Turn it on:** start the Core with `T3_CLI_ACCESS=1`. It then writes `core.json` (port and the **CLI token**, readable by your user only, deleted on exit) to the data folder. The CLI token can list and call tools and give the Harness agents tasks (`agents.ask`, below); it cannot answer approvals or change settings, so an agent can never approve its own write. Agents that the app starts later will get `T3_CORE_PORT` and `T3_CORE_TOKEN` (the CLI token) instead. In dev: start the Core with `T3_CLI_TOKEN=devcli`, then `T3_CORE_PORT=47321 T3_CORE_TOKEN=devcli pnpm t3lab tools`.
- **Name:** the command is `t3lab`, not `t3`, because T3 Code (an unrelated product) ships a `t3` command.
- **Token cost, measured:** the guide is 755 characters (about 190 tokens) and stays that size. The full schemas of today's 4 file tools are already 1,096 characters (about 275 tokens) and grow with every MCP tool you add; per-call output is capped. So the saving is small now and grows with the number of tools.
- **When not to use it:** agents without a shell, or tools you want the model to see at every step. MCP and the in-app chat still work as before.

## Use T3Lab in other apps (MCP)

Connections → AI services → **Providers and apps** lists **Claude Desktop, Claude Code, Codex, Antigravity, Gemini CLI, Cursor, VS Code (Copilot), Cline, Windsurf, GitHub Copilot CLI, OpenCode, Kiro, Amazon Q Developer CLI and LM Studio** with a **Connect** button each, connected and installed apps first. Connect adds a `t3lab` MCP server to that app's own config file, in the app's own format (for example `mcpServers` in `claude_desktop_config.json`, `~/.claude.json`, `~/.gemini/settings.json` or `~/.cursor/mcp.json`; `servers` in VS Code's `mcp.json`; `[mcp_servers.t3lab]` in `~/.codex/config.toml`; `mcp` in OpenCode's `opencode.json`), keeping everything else in it, and turns CLI access on (it stays on after a restart). Restart the app and it is connected. Disconnect removes only that entry. A config that is not valid JSON (for example one with comments) is never overwritten: Connect says so.

**Ollama and other model servers** are not apps that connect: their models run inside the Harness. Ollama on this PC is found by itself; LM Studio, llama.cpp or an office server are added under Providers. The same page shows in the group **Local and own servers** whether each one is running.

Each app keeps its own sign-in and plan (nothing is shared with the Harness). The entry runs `t3lab mcp` from the CLI that ships with the app (`node <app>/cli/t3lab.mjs mcp`), which gives the app the Harness tools and three tools for its agents:

- **Apps working together:** `harness_agents` lists the agents here (the Assistant, Codex, Claude Code…), `harness_ask_agent` gives one a task and returns its answer, `harness_agent_result` reads an answer that took longer than the wait. So Claude Desktop can hand a Revit check to the Assistant, or Antigravity can ask Codex in the Harness to write a script. Each task runs in a chat named after the app (for example "Codex: Count the sheets"), which you can follow and continue; pass `conversationId` to keep talking in the same chat.
- **Same rules:** tool calls that change data, and anything the asked agent changes, wait for your approval in the app. The IT policy's `cliAccess: "off"` turns it off (Connect is refused), and `externalAgents` still decides which agents may run. `T3_PROJECT=<id>` in the entry's `env` picks the project for new chats (else the first project with a folder).

## Product site

`apps/site/index.html` is a one-page product site (English and Vietnamese) in the dark theme's look. `node scripts/build-site.mjs <folder>` writes it with its images and `design/t3lab-designsystem/tokens.css`. The web build on Cloudflare (`pnpm build:web`) serves it at `/`; the demo is at `/demo`. Release builds of the app do not contain it.

## Revit and AutoCAD (the T3Lab MCP add-ins)

The Revit and AutoCAD add-ins live in [t3lab_mcp](https://github.com/thanhtranarch/t3lab_mcp): T3Lab Revit MCP (Revit 2022–2027) and T3Lab CAD MCP (AutoCAD and Civil 3D 2022–2027). This repo no longer builds or ships them; the app installs them with one click and talks to them.

**Install:** Connections → **Apps & MCP** → **Design apps** → **Install** (one button per program). Nothing is downloaded until you press it. The app asks GitHub for the repository's newest release and downloads it by its exact tag over HTTPS, refuses a file whose SHA-256 differs from the digest GitHub publishes for the asset, refuses a release whose manifest declares a wire protocol this app does not speak, checks the zip (expected files, no `..` or absolute paths, size caps), extracts it to a temporary folder and runs it as below. [`packages/protocol/src/addins.lock.json`](../packages/protocol/src/addins.lock.json) holds a known release of each (tag, asset, SHA-256) as the offline fallback: Install takes it when GitHub cannot be reached, when the IT policy turns update checks off, when GitHub publishes no digest, or when IT put its zip in `data/hosts/downloads/<tag>/`. Then:

- **Revit:** runs the release's own `install.ps1 -NoClients` (no admin rights, nothing asked). Tick **Also connect my other AI apps** to let it register the add-in in Claude Desktop, Claude Code, Codex, Cursor… too.
- **AutoCAD:** the release has no installer, so the app copies `T3LabCAD.bundle` to `%APPDATA%\Autodesk\ApplicationPlugins` and the bridge to `%APPDATA%\T3LabCAD` (with the tick, it also runs the bridge's `register_mcp.py`).

The panel shows the installed version, the newest release and the fallback ("update available" when the installed add-in is older than the newest release), whether Revit / AutoCAD answers now, and **Check** (the installer's `-Check`), **Update**, **Remove** (its `-Uninstall`). Restart Revit or AutoCAD after an install; the app never closes them. Installs are logged in `data/hosts/installs.jsonl` with `newest` or `fallback`, the tag and the SHA-256. These are desktop-only actions (`hostAddins.*`): the CLI token and paired phones cannot call them. IT can allow or forbid them with the policy's `mcpCatalog` list (`t3lab-revit-mcp`, `t3lab-autocad`).

**How the app talks to them:** each running Revit (AutoCAD) listens on the first free port of 127.0.0.1:48910–48918 (48900–48908), one JSON object per line (`health`, `tools/list`, `tools/call`; an auth token from the add-in's `auth_token` file is sent when the add-in asks for one). The Core finds the running windows, lists their tools and offers them to the assistant as `revit__<tool>` and `autocad__<tool>` (for example `revit__query_elements`, `revit__list_sheets`, `revit__set_parameter`, `autocad__query_entities`), plus `revit__status` / `autocad__status`. With several windows open, a tool takes `instance` (the port). While Revit is closed, the last tool list is kept and a call says "Revit … is not running". An add-in outside the supported versions is refused with "update the add-in".

**Permissions:** every tool goes through the Permission Engine. A tool the add-in marks read-only (`readOnlyHint`) runs without asking; `destructiveHint` makes it destructive; `send_code_to_revit` and AutoCAD's `run_command` are execute; everything else is a write. The mode decides what asks (see "Permissions"): Auto runs writes and asks before deletes, Accept edits also asks before commands and code. Each change is one Undo step in Revit or AutoCAD, and the add-in's own Agent Cursors bar shows what the assistant does, with a Pause button.

**External agents** (Claude Code, Codex…) use the add-in's own `bridge.py` as an MCP server: tick the box at install, or turn on **Bridge for other agents** in the details of the Revit or AutoCAD row (Connections → Apps & MCP → Design apps). T3Lab bridges are not listed again under MCP servers.

## Drawings (PDF sheet viewer)

Put the PDF drawing sets in the project folder. The **Drawings** view lists them, reads a sheet list for each set and shows one sheet at a time: drag to pan, wheel to zoom around the pointer, Page Up / Page Down for the previous or next sheet, `0` to fit. The sheet stays white with print colours in every theme.

- **Sheet list:** sheet number, name and revision per page, from the PDF page labels, then the bookmarks, then the title block text (bottom right corner or right edge, with labels such as `DRAWING NO`, `SHEET TITLE`, `REV`). The properties card says where each value was found.
- **Tools for the assistant** (all read): `drawings.sets`, `drawings.sheets`, `drawings.find` (text on the sheets, with the sheet number and position of each hit), `drawings.page_text` and `drawings.ocr` (reads scanned sheets). Results carry **open sheet** buttons; a search hit opens framed with a teal box. `drawings.read_page` (risk network) reads pages or title blocks with your page reader model; it asks before it runs, and the CLI may call it only when you approve that call in the app.
- **Ask about a region:** choose the mark tool (`M`), drag a box, then **Send to chat**. The region goes to the chat as an image (long edge 1568 px) with its sheet, page and file as a label. Use a model with vision.
- **Try it offline:** with the mock model, ask `find D-104 on the drawings`.
- **Scanned sheets (OCR):** pages without a text layer are tagged **Scan**. Install the OCR engine (the knowledge worker) once (Connections, or the button in the sheet list), then **Read with OCR**. Text, sheet number, name and revision then work as on exported PDFs, and the text is kept in the data folder (`ocr/`), so a sheet is read once. Search ignores Vietnamese diacritics (dấu), so `kich thuoc` also finds `KÍCH THƯỚC`.
- **Scanned tables:** when a page is read with OCR, the OCR engine also finds its tables, on this PC and offline: the ruling lines give the cell grid (merged cells included, a crooked scan is turned straight, a table scanned sideways is read turned), and tables without lines are found from the gaps between words. **Scanned tables** (sheet properties) shows each table with the page crop beside the grid; cells to check are tinted, and you edit a cell by clicking it, then **Accept table** or **Reject table**, or **Export CSV**. Optional: choose a **Table reader model** (only models with image input, from the live lists of your model servers) and turn it on for the document or its knowledge base; **Check with AI** first shows "N tables on M pages; estimated tokens X", then sends each table crop and its OCR draft at background priority. A model on this PC or the office network runs without asking; a cloud model asks once, "Page images leave this PC", with its host named. Cells the model changed are marked **AI**, with the OCR text kept. Accuracy on our synthetic test pages: 74% of cells exact after OCR alone (79% ignoring diacritics), every merged cell found; the misses are Vietnamese horn letters and tone marks, `x` read as `×`, and a lone `-`.
- **Read with AI (vision OCR):** for handwriting, poor scans and title blocks OCR cannot read. Choose a **Page reader model** (only models with image input, from the live lists of your model servers) and turn it on for the project; then **Read with AI** on a sheet, for all scanned sheets without text, or **Read title block with AI** for sheets without a number or title. Each run first shows the pages, the pages already read (taken from the cache, nothing sent), the estimated tokens (and cost when the model has a price), the image size and where the images go, and stops at the page limit (10 per run by default) or the run token and cost budget of Run guards. A model on this PC or the office network runs without asking; a cloud model asks once, "Page images leave this PC", with its host named. A whole page gives its text in reading order with handwritten notes marked `[handwritten]`; a title block read fills the sheet number, title, revision and the drawing register fields the text did not give. The text works like OCR text (search, page text, sheet list, register, knowledge), is shown as **Read by AI (model)** with an **AI** tag, and is kept in the data folder (`vision-ocr/`) by file content, page and model. Not yet: tiling of A0/A1 sheets (one image per page at the provider's size), positions of AI-read lines on the sheet.
- **Limits now:** files up to 400 MB; the title block reading is a heuristic, so check sheets marked "Title block text"; OCR takes about 8 s per A1 sheet on a 4-core CPU, plus a few seconds per page with tables.

### Knowledge worker (OCR engine, CAD/IFC formats, UMAP)

Connections → Apps & MCP → **Knowledge worker** (formerly "OCR engine") installs the Python worker. Two **optional parts** are ticked separately; each shows its download for this PC and its disk use before you tick it, and unticking removes it:

| Part | Packages (exact pins in `uv.lock`, with hashes) | Licence | Download (Windows / Linux) | Disk |
|---|---|---|---|---|
| **CAD/IFC formats and PDF tables** | ezdxf 1.4.5, ifcopenshell 0.9.0.post1, pdfplumber 0.11.10, and 11 more | MIT, LGPL-3.0-or-later (ifcopenshell, run as a separate process, never linked), MIT | 60 MB / 79 MB | about 270 MB |
| **UMAP for the vector map** | umap-learn 0.6.0 with numba, llvmlite, scipy, scikit-learn | BSD | 91 MB / 109 MB | about 340 MB |

| | |
|---|---|
| What | RapidOCR 3.10 with the PP-OCRv6 small models (in the package, never downloaded at run time), onnxruntime on the CPU, pypdfium2 to render pages. Python worker in `apps/knowledge-py` |
| Install | Only when you ask. The bundled `uv` (pinned, SHA-256 checked) puts a private Python and the locked packages in `%LOCALAPPDATA%\T3Lab\Harness\data\runtimes`: about 150 MB download, about 500 MB on disk, no admin |
| Running | Starts on the first request, below-normal priority so Revit stays responsive, stops after 3 idle minutes. About 800 MB RAM while reading |
| How | The page is rendered at 200 dpi; text is found on a reduced copy in 1600 px tiles, pieces of a line cut by a tile edge are joined, then each line is read from the full image. Boxes come back in the same coordinates as the PDF text layer, so hits highlight on the sheet |
| Vietnamese | Plain accents read well, but horn letters and some tone marks are often lost (`THƯỚC` read as `THUC`). Search ignores diacritics to make up for it. A larger model is the next step if this is not enough on real sheets |
| Embeddings | The same worker runs the built-in embedding model (multilingual-e5-small, ONNX int8, SentencePiece 0.2.3) once its files are installed from the Knowledge view; see Knowledge |
| Develop | `cd apps/knowledge-py && uv sync --extra formats --extra umap && uv run pytest` (set `T3_E5_DIR` to a folder with the e5 files to run the real-model tests); `T3_TEST_OCR=1 pnpm --filter @t3lab/core exec vitest run test/ocr.test.ts` and `T3_TEST_WORKER=1 pnpm --filter @t3lab/core exec vitest run test/formats.test.ts` test the Core against it. After changing the extras, `uv run python tests/extras_lock.py --write` updates `extras.json` (sizes shown in the app); `tests/test_extras.py` checks that every package has a wheel for CPython 3.12 on win_amd64 and manylinux x86_64 |

The Core serves the PDF to the viewer from the project folder only, on `127.0.0.1`, with the UI token and byte ranges.

## Models, Autodesk Docs and clashes (v1)

The **Models** view (in the rail below Drawings) has five tabs. **Issues** is the project's issue board and **Zones** the zone tree and map; the other three:

- **Model:** IFC files in the project folder open in a local 3D viewer (web-ifc and three.js, no cloud): spatial tree with a filter, click an element in the tree or the model to see its class, GlobalId and property sets. The selected element turns white with a box outline; the rest is ghosted. Cloud models from Autodesk Docs open in the Autodesk Viewer in the same place.
- **Autodesk Docs:** after you sign in (below), browse hubs → projects → folders → files → versions of ACC / BIM 360 / Fusion Team, read-only, and find files by name in a folder. **Open in viewer** shows a version that has viewables; **Download** first shows the name, the size and the target (`aps/<file name>` in the project folder) and downloads only when you confirm. It never replaces a file unless you tick Replace.
- **Clashes:** import a Navisworks Clash Detective report from the project folder (Report → **XML**, or **HTML (Tabular)**), or any CSV with a clash name column and A / B element columns (GUID, Element ID, layer, name; `,` `;` or tab, decimal commas). Filter by text (names, ids, grid, level), status and test, group by test. **Show in model** selects both elements in the IFC viewer by GlobalId and puts a red sphere at the clash point; **Show in Revit** selects them in Revit by ElementId through the add-in (selection only). **Make issues** makes one issue per clash (skips clashes that already have one) in the shared issue type (`packages/protocol/src/issues.ts`) that the issue export reads.

**Sign in to Autodesk (APS):** Connections → Apps & MCP → Design apps → Autodesk Docs. You need your own APS app, unless your company set one in the IT policy (`apsClientId`, [docs/it-deployment.md](it-deployment.md)); then just press **Sign in**:

1. At aps.autodesk.com → My Apps, create an app of type **Desktop, Mobile, Single-Page App** (a public client: no client secret, the sign-in uses OAuth 2.0 PKCE). Turn on the Data Management and Model Derivative APIs.
2. Add the callback URL the panel shows, exactly: `http://127.0.0.1:47390/aps/callback` by default. Change the port in the panel if 47390 is taken on your PC, and add that URL instead.
3. For ACC / BIM 360, an account admin adds the Client ID under Account Admin → Custom Integrations; until then the hub list is empty.
4. Paste the Client ID and press **Sign in to Autodesk**. Your browser opens Autodesk's sign-in page; the Core listens on the callback only while a sign-in waits (10 minutes) and checks the `state`.

Scopes are `data:read viewables:read`. The access token stays in the Core's memory. In the desktop app the refresh token is saved in Windows Credential Manager through the Shell and used again at your next Autodesk action (never at start-up); in a browser / dev setup it is kept in memory only, so you sign in again after a restart. **Sign out** revokes both tokens at Autodesk. Every APS call is listed in Settings → Network → Network calls.

**Tools for agents:** `aps.list` and `aps.search` (read, only after you signed in; they answer "not signed in" without a call otherwise), `aps.download` (network: asks you first, inside a chat run only; the `t3lab` CLI cannot call it), and `clash.list` (read: the newest clash set, filter by test and status). Paired phones can list clash sets, clashes, issues and Autodesk Docs folders; sign-in, downloads, the viewer token and clash import are for the desktop only.

**Limits now:** downloads up to 2 GB; the Navisworks HTML report is read best-effort (its layout depends on the template); a clash point is drawn in IFC coordinates, so a Navisworks model with another origin puts the sphere elsewhere (the elements are still found by GlobalId); the APS Viewer needs the version's viewables (Model Derivative) already made by ACC.

## Knowledge (hybrid search, rerank and inline citations)

The **Knowledge** view holds the knowledge bases of the current project: the specification, codes and standards, the BIM execution plan. Create one, then **Add files or folder** from the project folder. A folder brings every PDF, Word (`docx`), Excel (`xlsx`) and text file in it (`txt`, `md`, `csv`, `tsv`, `json`, `xml`, `yaml`, `ini`, `log`, `rst`), and DXF drawings and IFC models (with the CAD/IFC formats part); files added to it later come in on **Re-index**. **Add page** adds a web page by its address.

- **Reading:** files are read in the background, one at a time; each document shows its status, pages, chunks and any error. PDFs use their text layer, plus OCR text already read in the Drawings view; scanned pages without text are counted so you can read them with OCR, then re-index. Re-index skips files whose content (SHA-256) did not change and removes files that are gone.
- **Chunks:** structure first (Markdown `#` headings, numbered headings such as `3.2 Wall types`, `Điều 5`, larger type in PDFs, bookmarks), then paragraphs, up to about 800 tokens with 12% overlap when a long section is cut. Each chunk keeps its section path, its page and the boxes of its lines (PDF) or its line number (text). CSV rows are grouped with the header repeated.
- **Search:** SQLite FTS5 with bm25 ranking. Case and Vietnamese diacritics (dấu, also đ) are ignored, so `phong chay` finds `phòng cháy`. All words must match; if no passage has all of them, any word counts. Words of 3 letters or more also find longer words (`wall` finds `walls`); put a phrase in double quotes.
- **Search by meaning (optional):** a knowledge base is keyword-only until you choose an embedding model, at creation or later (**Choose embedding model**). Pick a model server (Ollama, LM Studio, a custom OpenAI-compatible server, OpenAI or Gemini) and one of the models it lists; names with `embed`, `bge`, `e5`, `nomic`… are suggested first, but no model is built in. The view says where chunk text and queries go: this PC, the office network, or the internet. Chunks are then embedded in the background in batches of 32 (status **Embedding**, then **Embedded**, with a vectors count per document); a failed batch leaves the document keyword searchable and **Embed N chunks** tries again. Changing the model deletes the vectors and embeds every chunk again; **Use keyword search only** deletes them. Nothing is embedded at start-up without a click.
- **Hybrid search:** keyword top 30 and vector top 30 (cosine similarity) merged with reciprocal rank fusion (k = 60). Each hit says whether it was found by keyword, by meaning or both. Vectors are float32 BLOBs in the app's SQLite file, searched by brute force (fine below about 100k chunks per base).
- **Word and Excel:** read in the Core (no Python, no extra package). DOCX keeps Word heading styles and outline levels, then the numbered / `Điều` / `Chương` rules, paragraphs and tables (a long table is cut into row groups with the header row repeated, as Markdown). XLSX gives one chunk group per sheet: rows as Markdown tables with the header repeated, dates as dates, formulas as their saved values; each chunk cites its cell range, e.g. `[door-schedule.xlsx, 'Door schedule'!A4:E7]`.
- **Web pages:** fetched only when you press **Add page** or the refresh button of the page; never in the background. robots.txt is read first and obeyed, at most 5 redirects, 20 s and 5 MB, HTML or plain text only. The main text is kept readability-style (no navigation, sidebars, footers or scripts; headings and tables kept), with the address and fetch time. Settings → Network → Network calls lists every page and its last fetch.
- **Rerank (per base, Search settings):** off by default. **Built-in reranker on this PC** runs an installed rerank pack in the knowledge worker, without a server. **Rerank model** uses a server added by address that has a `/rerank` endpoint (llama.cpp server, vLLM, TEI, Jina- or Cohere-style); the model is chosen from the server's own list. **Chat model** lets the helper chat model you pick score short passages (360 characters) in one request with strict JSON output, at background priority. The top 20 fused passages are reranked; passages below the **minimum relevance** (default 0.2) are left out. Without rerank, a hit found only by meaning is left out when its similarity is below 0.75 of the best one (**similarity cutoff**, 0 turns it off). The result says how many passages were left out, and hits say "reranked by <model>". The picker says when passages leave this PC.
- **Query rewrite:** a question becomes up to 3 searches: the question, a glossary rewrite (PCCC → phòng cháy chữa cháy, TCVN, QCVN and other building-code abbreviations, both ways, plus synonyms such as lối thoát nạn / đường thoát nạn), then a rewrite by the helper chat model (background priority, when one is chosen) or a variant without diacritics. They are fused with reciprocal rank fusion. The glossary is `apps/core/src/knowledge/glossary.json`; add your own terms in `knowledge-glossary.json` in the data folder (same format). The tool result and the chat's tool row show the queries.
- **Built-in embedding model:** **On this PC (built-in)** in the embedding picker is `multilingual-e5-small` (Vietnamese and English, 384 dimensions), run as ONNX by the knowledge worker (the OCR engine's Python, with onnxruntime and SentencePiece). **Install model** downloads 118 MB once from the official Hugging Face repository `intfloat/multilingual-e5-small` at a pinned commit, each file checked by SHA-256, into `data/models`. It is a file download, not a provider model id. Text never leaves this PC.
- **Chunk table:** the chunk count of a document opens its chunks: page (opens the sheet) or line, section path, tokens, whether it has a vector, and the text; filter by text (diacritics ignored), page and vector, 50 per page.
- **Agents:** the `knowledge.search` read tool (native agent, Hub `knowledge_search` and `t3lab call knowledge.search query=...`; same input as before) runs the pipeline above and returns numbered passages `[1]`, `[2]`… with their document, page or cell range and section. Numbers are stable within one run. The tool asks the model to cite with these markers.
- **Citation chips:** in the answer, markers become chips (as in NotebookLM). A chip opens the passage with its document, page and section; **Open sheet** opens a PDF page with the passage highlighted, **Open file** shows the document's passages with the cited one highlighted, **Open page** opens a web page. A marker with no retrieved passage stays plain text, marked as an unverified citation. The numbered passages are stored in the tool.result event, so a reload and the run summary sources keep them.
- **Only from sources:** a toggle in the composer, per chat (on by default when a base of the project says so). The native agent gets rules to answer only from cited passages, searches with the question before its first turn, and answers "Not found in the sources." (without a model call) when nothing passes the floors. Sentences of the answer without a marker are marked **no source**. External ACP agents get the same rules as text only: the harness cannot force their search or check their answer.
- **The test search** in the Knowledge view has **As the agent** (the whole pipeline), **Hybrid** and **Keyword**.
- **DXF drawings** (CAD/IFC formats part): per layout (model space and each sheet layout) the texts and MTEXT, dimensions, blocks with their attributes and the **title block** (drawing number, title, revision…), and the layers. Chunks: a summary per layout, then one section per layer, cited `[A-101.dxf, layout A1, layer A-ANNO]`. Up to 200 MB. **DWG is not read** (closed format): export DXF from AutoCAD, or use the AutoCAD plug-in.
- **IFC models** (same part): project, site, building, storeys, element counts per IFC class, the spatial tree, and per element its GlobalId, name, type, storey, property sets and quantities. Chunks per storey and class with a line per element; a hit on an element is cited `[Model.ifc, IfcWall 2O2Fr$t4X7Zf8NOew3FLOH]`. Text only, no geometry (the 3D viewer is separate). Up to 300 MB; properties of the first 50,000 elements. A progress bar shows while a large model is read.
- **Tables in PDFs** (same part): ruled tables of the text layer (door, finish and room schedules, legends) are found with pdfplumber and stored as Markdown chunks with their page; the document row shows **N tables** and opens them as tables with **Open page** (the table outlined on the sheet). A PDF added before the part was installed gets its tables on **Re-index**.
- **Tables on scanned pages** (the OCR engine, no extra part): the document's **Tables** panel lists them below the text-layer ones, with the same review as in Drawings and the table reader settings of the knowledge base (model, on or off, the confidence threshold, "search drafts too", and the page and table limits per check). Accepted tables, and drafts at or above the threshold (default 90%), become chunks; drafts below it only when "search drafts too" is on, tagged `[draft]`. Rejected tables never do.
- **Agent tools** for these files (read-only, no approval): `dxf.inspect` (layouts, layers, block counts, title blocks; find text, filter by layer or layout), `ifc.inspect` (storeys, class counts, spatial tree), `ifc.query` (elements by class, storey, property and value), `tables.extract` (tables as CSV with their page, method `text-layer`, `ocr` or `ocr+ai`, confidence, review status and the citation `[file, p. N, table K]`). `tables.verify` (risk network) runs the table reader on chosen scanned tables; it asks before it runs, and the CLI may call it only when you approve that call in the app. Each file is read once and kept in `data/formats` by its content hash.
- **Vector map** (a base with an embedding model; shown when Settings → Labs is on): every chunk with a vector as a point, by **PCA** (always) or **UMAP** (optional part), coloured by document, type or cluster. Hover shows the passage and its citation; click opens the chunk (and its page). Under the map: **near-duplicates** (cosine above 0.98), **outliers**, and documents without vectors. The map is computed on this PC and kept in `data/vecmap` until the vectors change; PCA runs in the app itself when the knowledge worker is not installed (same map, same cache), UMAP needs the worker; above 20,000 vectors a sample is shown.
- **Query probe** (on the vector map): type a question; it is embedded with the base's model (it goes where that model is, as a search does) and placed on the map. Its nearest chunks (`n1`, `n2`… with cosine) and the hybrid search hits (`h1`, `h2`… with the fused score and keyword / meaning / both) are marked on the map and listed in a table, so you can see why a chunk was found or missed.
- **Not yet:** lasso select and "exclude chunk" in the map, rerank scores in the probe, handwriting in tables, OCR during ingestion, DOCX images and footnotes, XLSX charts and merged-cell layout, web pages that need a sign-in or JavaScript.

## Memory and context

**Memories** are short facts the assistant gets at the start of every chat, for example "Level names follow L01, L02". Add them in the **Memory** view (for this project or for all projects), or press **Remember this** under a chat message: the text opens in a small form and is saved only when you press **Save memory**. Nothing is remembered without you. Edit, archive (stop sending), restore or delete them in the Memory view; a memory saved from a chat links back to it. Memories are edited at the PC only: a paired phone answers only agents' proposals (Accept, Edit and accept, Reject).

- **What is sent (native agent):** harness instructions (agent profile), project instructions, active memories, a summary of older turns if there is one, then the chat with its tool calls and results. One module builds this (`apps/core/src/context`). External agents keep their own context.
- **Context meter:** the composer shows the estimated tokens of the next request against the model's context window (from the provider's model list), with the share in %. It turns yellow near the point of summarising and red over the window. Click it for the **Context Inspector**: each block with its tokens (memories one by one). Tokens are an estimate, about 4 characters per token and 1000 per image.
- **Compaction:** when the next request passes 80% of the window, older turns are replaced by a summary written by the same model with a short instruction (the offline mock, or a failed call, makes a plain extract instead). Project instructions, memories and the latest turns are always kept, and a tool call always stays with its result. A `context.compacted` event records the summary; the chat shows "Earlier messages were summarised to fit the model's context" with the summary, and the summarised messages stay visible, greyed. Nothing is deleted.
- **Settings** (Memory view, Context): the share at which to summarise, the share of the window kept as whole recent turns (30%, at least the turns kept, 2), a context window to use instead of the provider's (for a local server started with a smaller context), and the max attachment share. Saved in `context.json` in the data folder.
- **Limits follow the model.** The context window, output limit, image and PDF input come from the provider's model list (Anthropic, Gemini, and the fields llama.cpp, vLLM, OpenRouter and others add to `GET /models`); nothing extra is called. Attachments of one message may use about half of what is left of the window, one file about a quarter of the window; the number of attachments and the turns kept also follow the window. The Context Inspector shows these limits, warns when tool definitions fill a small window (under 16K), and has **Limits for this model**: its window, max attachment share and whether PDFs go as files. When the provider does not report a window, a small one is assumed (8K for local servers) and the inspector says so.
- **Pinned memories** always go along. When not all memories fit, the others are picked by how well they match the newest message.
- **Compact now** in the Context Inspector summarises the older turns at once.
- **Not yet:** export as Markdown, provider token counting, trimming old tool results before summarising.

## Composer (`/` commands, `@` mentions, attachments)

- **`/` commands:** type `/` at the start of a message. Arrow keys move, Enter or Tab picks, Esc closes. `/new` new chat, `/search <query>` searches the knowledge bases and attaches the passages (with citations, and the sheets they point to), `/attach` picks files from this PC, `/remember <text>` opens the memory form (saved only when you press **Save memory**), `/context` opens the Context Inspector, `/stop` stops the answer, `/each`, `/compare` and `/lead` send the message to several agents, `/pipeline` runs a saved pipeline, `/handoff` hands the chat to another agent, `/recipe` runs a saved script, `/plan` makes a plan, `/help` lists them (`/group` shows when Settings → Labs is on). Commands run in the app; none is sent to the model. The list is data in `apps/desktop/src/core/composer.ts`.
- **`@` mentions:** type `@` anywhere to pick a project file (PDFs, Word, Excel and text files under the project folder; dot folders and `node_modules` are skipped, like the files tool) a knowledge document of the project, or an agent or team that should answer. A file or document pick adds a chip with its size and estimated tokens.
- **What the model gets:** a text file's content, cut at the model's per-file limit (about a quarter of its window; 20,000 characters when no model is chosen; the chip says "this file is about N tokens; this model allows M", and the model is told where it was cut; files over 5 MB are refused); a PDF **itself** to a model that reads PDFs (Claude, Gemini; OpenAI when you turn it on for the model), within the provider's page and size limits, with its text layer kept for other models; a PDF's text layer per page, through the drawing index, so OCR text read in the Drawings view counts (a scan without text says so and points to OCR); a knowledge document as a reference: its name, base and citation form, so the assistant searches it with `knowledge.search`.
- **From this PC:** pick with `/attach` or drop files on the composer: images (as before), text files up to 2 MB, and PDFs, Word (`.docx`) and Excel (`.xlsx`) files up to 10 MB (their text). Larger files are refused with a message; put them in the project folder and mention them.
- **Checked in the Core:** the UI sends references; the Core reads the files and refuses a path outside the project folder, also through a link. What was attached is kept in the chat's events, so a reload, the history sent to the model, the context meter (Context Inspector: "Attachments" and "Attachments, not sent yet") and the run summary sources all see it.
- **External agents (ACP):** a mentioned project file goes as an embedded resource (file URI and text) when the agent supports embedded context, else as text; knowledge references and files from this PC go as text.
- **Your own commands:** a skill (a Markdown file, see "Skills") also runs as `/<skill name>`.
- **Not yet:** `@` sheets, Revit selection or models, OCR for PDFs dropped from this PC.

## External agents (ACP)

T3Lab Harness can run any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com) over stdio (an ACP adapter for Codex or Claude Code, Gemini CLI, your own agent), with one generic client built on the official SDK. An agent is data, in `agents.json` in the data folder (`T3_AGENTS_CONFIG` sets another path):

```json
{
  "agents": [
    { "id": "codex", "name": "Codex", "vendor": "OpenAI", "command": "codex-acp", "args": [], "env": {}, "enabled": true }
  ]
}
```

- **In the chat:** an **Agent** picker appears when agents are configured. An external agent uses its own sign-in and model, so the provider and model pickers hide. It works in the project folder (a project folder is required).
- **What you see:** its text and thinking stream; its tool calls appear as rows; its plan is recorded; it answers under its own name.
- **Approvals:** every permission the agent asks for, and every file it writes, shows the same approval card as harness tools. "Allow for this chat" is remembered by the harness; the agent's "always allow" options are never chosen.
- **Limits by design:** files only inside the project folder; no terminals; the harness never starts a login. An agent that needs one says so, and you sign in with its own program. A plan or usage limit is reported as such.
- **Health checks are passive:** the harness only looks for the program; it never runs it to check.
- **Record traffic for test fixtures:** `T3_ACP_RECORD=<folder>` writes every ACP message as JSON lines.
- **Connections → AI services → Agents:** every agent with where it comes from (built in, a known program, agents.json), where its program was found or how to install it, a **Check version** button (runs only `--version`), and **Turn on / Turn off**. Known programs (your Codex and your Claude Code through their ACP adapters `@agentclientprotocol/codex-acp` and `@agentclientprotocol/claude-agent-acp`) are listed but **off** until you turn them on. Turning an agent on shows its notice (whose plan and terms apply) and needs a tick; Gemini CLI and Antigravity entries get a strong warning, because Google's terms forbid their sign-in in other software. Turning an agent off stops its running turn and ends its sessions. Only agents that are on appear in the chat's picker.
- **Runtime (external ACP agents):** the pane's **Runtime** group sets the program path and the environment variables the agent's own program gets when it starts. The table shows the variable names, never the values; values are plain text, so put no keys there. The Harness never opens the folders they point to and never logs a value.
- **More known programs (v1):** Gemini CLI (`gemini --acp`, with a Gemini API key only; the Google sign-in warning applies and it is never a delegation target), OpenCode (`opencode acp`), goose (`goose acp`), Qwen Code (`qwen --acp`), GitHub Copilot CLI (`copilot --acp`), Mistral Vibe (`vibe-acp`) and Auggie (`auggie --acp`). Each command was checked against the vendor's own docs (docs/architecture.md 5.5); all are off until you turn them on.
- **Command agents (JSON), limited:** for a CLI without ACP, **Connections → AI services → Agents → Add a command agent (JSON)** runs a command once per message in the project folder, for example `claude -p {{prompt}} --output-format json`, and reads one JSON result (the answer field, an optional error field), or JSON lines when the command streams (`--output-format stream-json`: a text-piece field and the final line's type). Templates for Claude Code print mode and Gemini CLI headless mode are filled in for you. Such an agent is marked **Limited**: it gets no harness tools, asks no approvals and writes nothing through the harness (the program's own tools run under its own rules). Your message is one argument (or goes to its stdin), never through a shell; on Windows a `.cmd` program must read it from stdin. The run guards apply: its own timeout, the run's wall clock and idle limit, and **Stop**, which kills the process and the processes it started. Saved in `process-agents.json`; an `agents.json` entry with `"type": "process"` works too.
- **Harness tools for agents:** an agent starts with `T3_CORE_PORT` and `T3_CORE_TOKEN` (the CLI token: it can call tools, never approve them) and, in the installed app, the bundled `t3lab` on its PATH; the first message of a session carries the short `t3lab` note. The stdio servers of mcp.json are passed in `session/new`, and the agent starts its own copies.

## Publish agents over A2A (off by default)

**Connections → AI services → Agents → Publish agents (A2A)** (shown when Settings → Labs is on, as is "Add remote agent") lets other computers and programs use the Assistant over A2A 1.0 (the protocol of "Add remote agent (A2A)", so another T3Lab Harness can add it by its card address).

- **Publish:** a name, a description, the model account and model (from the live list), a mode and, if you like, a project (its instructions, knowledge and folder). Turn on the switch. The card address (`http://<address>:<port>/a2a/<id>/.well-known/agent-card.json`) has a Copy button. Programs on this PC use the loopback address; other computers need Wi-Fi access on (Settings → Devices) or Tailscale.
- **Keys:** make one key per caller. It is shown once; the app keeps only its hash. Each key has calls per minute and tasks at once; **Revoke** stops its running tasks at once. The caller sends it as `Authorization: Bearer <key>`.
- **Safe by default:** an agent is **Read-only** unless you choose **Ask at this PC**. Never looser than your default mode or the IT policy. In Ask, every tool that is not a read waits for your approval at this PC (Allow once / Deny, the card names the caller), whatever your rules say; staged changes still wait for Apply. Remote callers cannot use the Hub tools.
- **Audit:** the last calls with caller, agent, result, tokens and address (never the text). Each task is also a chat "A2A · <caller> · <agent>" you can open.
- **IT:** `"a2aPublish": "off"` in the policy file turns it off.
- **Limits:** plain http on the LAN (use Tailscale for https); the Assistant only; text and JSON parts, no files; no push notifications.

## Desktop remote: claude.ai, ChatGPT, Gemini (off by default)

**Connections → Desktop remote** lets a chat website use tools of this PC while you chat there with your own plan: knowledge search, drawings and PDF, Excel, the clash list and, if you tick them, project files and the open Revit model. Guide: [docs/user/web-chats.md](user/web-chats.md); Gemini: [docs/user/gemini-custom-apps.md](user/gemini-custom-apps.md); design: [docs/architecture.md](architecture.md) 9.9.

- **Project data leaves this PC.** Tool results go to the website's company and stay in that chat. The PC must be on.
- **Public address:** a Tailscale Funnel (the app runs the command only when you press Start) or an address you have, on `https` port 443. **Test address** must show Ready. The connector address ends in `/mcp`.
- **Allow at the PC:** turn on Accept new connections (15 minutes), add the connector on the website, then press **Allow** only if the code matches. **Revoke** stops a connection at once; unused connections expire after 30 days.
- **Read-only by default.** In mode **Ask** (chosen at Allow; to change it, connect again) a website may stage changes: each waits for Allow once at the PC, goes to a change set, and changes nothing until you press Apply. `harness_status` tells the website what waits. `issues.add` is not offered to websites (it cannot be staged).
- **Optional filter:** take calls only from OpenAI's addresses (for ChatGPT alone; it blocks Claude).
- **IT:** `"webConnector": "off"` in the policy file turns it off.
- **Not tested with real claude.ai, ChatGPT or Gemini accounts and a real tunnel yet** (only automated tests with fake clients).

## Hub (agents calling each other)

The Hub lets one agent give a task to another, run several agents in a pipeline or in parallel with a judge, hand the chat to another agent, ask you a question, search the project's knowledge, or propose a memory (docs/architecture.md 5.4, 5.6). Its tools:

| Tool | What it does |
|---|---|
| `agents_list` | The agents that can take a task now: id, name, kind, what they can do. Never the caller, never an agent that is off or missing, never one that signs in with a Google account. |
| `agent_delegate {agentId, task, context?, expectedOutput?}` | Starts the other agent in its own chat (titled `↳ <agent>: <task>`, linked to the run that asked), waits, and returns its final answer with a short run summary. |
| `knowledge_search {query}` | The project's knowledge search, with the same citations as `knowledge.search`. |
| `ask_user {question, options?}` | A question card in the chat; the agent waits for your answer (10 minutes, then it gives up; Stop ends it at once). A paired phone with the Approve access can answer it too. |
| `pipeline_run {pipelineId \| steps, task}` | Runs agents one after another: each step gets the task and the previous step's output. Same rules as `agent_delegate`. |
| `parallel_judge {agentIds, judgeId, task, rubric?}` | The same task to 2 to 4 agents at once; a judge agent picks one answer (or merges them) and says why. |
| `handoff {agentId, note}` | Hands this chat to another agent, after you agree on an approval card (asked every time). |
| `memory_search {query}` | The active memories of the project and the global ones. |
| `memory_save {kind, body}` | Proposes a memory. It is not used until you accept it; at most 3 per run. |

- **External agents** get the Hub as an MCP server in their ACP `session/new`: `t3lab hub`, a stdio relay to the Core with a token of that session. The built-in Assistant has the tools directly (`hub.agents_list`, `hub.agent_delegate`, `hub.ask_user`, and its own `knowledge.search`).
- **In the chat:** a delegation is a row **Asked <agent>: <task>** with its live state (Working, Answered, Failed, Stopped). Open it to follow the delegate's messages, or open its chat. The delegate's chat links back to the chat that asked. The run summary's timeline shows the delegate as a nested lane under the run.
- **One place to review:** the delegate's file writes and Revit changes go to the change sets of the chat that asked, and its approvals are asked there too, marked **via <agent>**. `ask_user` answers only the question: an agent can never approve its own request with it.
- **Guards:** at most 2 levels of delegation (A → B → C), no cycles (A → B → A), one delegate at a time per run. The delegate gets what is left of the run's wall clock, token budget and model turns, and its tokens count for the run's budget. Stopping the run stops the delegate. A native delegate uses the chat's model and waits in a local server's queue as "agent" (after chats).
- **Connections → AI services → Agents, "Can be delegated to":** on by default for the Assistant and ACP agents; off, and not switchable, for agents that sign in with a Google account (their terms do not allow other software to give them work).
- **Tokens:** a Hub token belongs to one agent session, works only while that session's run is running, can call only the Hub tools in that run's project, and is deleted when the session ends. The Hub listens on its own loopback port; the UI, CLI and device tokens do not open it, and a Hub token opens nothing else. The CLI token gets nothing new.
- **Pipelines:** a saved list of steps (agent + instruction; `{{task}}` and `{{previous}}` are filled in), edited in **Builder → Pipelines** and kept in `pipelines.json`. Run one with `/pipeline <task>` in the chat, **Run pipeline** in the list, or by an agent with `pipeline_run`. The chat shows a card with each step's state and output; a step that does not finish stops the pipeline.
- **Compare:** `/compare <task>` (or **Compare** on the agent bar; the old name `/parallel` still works) gives the same task to 2 to 4 agents. **Use this answer** keeps one, **Ask a judge agent** lets an agent pick, **Keep all** keeps every change set. An agent can do the same with a judge through `parallel_judge`. Each agent works in its own chat, and its file and Revit changes are staged in that chat, so they never mix. After you or the judge choose, only the chosen answer's change sets stay for your review (open its chat to review and apply); the others are discarded with a note. Nothing is applied for you. The run's token budget is split equally between the agents and the judge. The run summary shows one timeline lane per agent.
- **Handoff:** **Hand off to…** in the composer's **+** menu (or `/handoff`) lets another agent continue this chat. It gets a short summary (about 2,000 tokens: the summary of earlier turns, the latest 3 turns, open change sets and memories), shown in the note row "Handed off from A to B". An agent can ask for a handoff with the `handoff` tool; you confirm it on an approval card each time.
- **Memories from agents:** `memory_save` adds a memory **waiting for you**: a card in the chat (Accept, Edit, Reject) and in Memory → Waiting for you. A paired phone with Approve can accept, edit or reject it too; active memories are edited at the PC only.
- **Delegate model:** in Builder → Pipelines, the provider and model (from the provider's own list) the Assistant uses when another agent, a pipeline or a parallel run gives it a task. Default: the same model as the run that asked. A pipeline step can set its own.
- **Try it offline:** with the offline mock, type `ask <agent id> to <task>` (delegate), `ask me <question>: A or B` (question card), `list agents`, `run pipeline <pipeline id> on <task>`, `ask native, <agent id> in parallel judged by <agent id>: <task>`, `hand off to <agent id>: <note>`, `remember that <fact>` or `search memories for <words>`. The mock judge picks the longest answer.

## Run guards (watchdog)

A watchdog stops a run when a model loops, repeats itself, stops answering or runs too long, so it does not hold the GPU or spend tokens. A stop cancels the model request upstream, closes open tool calls and never retries by itself. The chat shows why it stopped, with **Continue** (sends "Continue." to the same agent and model) and **Choose another model**.

| Guard | Stops the run when | Default | Code |
|---|---|---|---|
| Step limit | Model turns per run (agent profile in Improve) | 16 | `max_steps` |
| Tool loop | The same tool with the same input 3 times in a row, or the same failing call twice | on | `tool_loop` |
| Repeating text | The text or reasoning repeats the same block many times | on | `repeat_output` |
| Reasoning without answer | Reasoning in one turn passes a size with no text and no tool call | 80,000 characters | `no_answer` |
| Idle stream | No data from the model before the first token / after it | 5 min / 2 min | `stream_idle` |
| Tool timeout | One tool call runs too long (Revit tools get a longer limit) | 2 min (Revit 10 min) | `tool_timeout` |
| Budget | Tokens in and out of one run | off | `budget` |
| Run time | The whole run, not counting time waiting for your approval or in a server queue | 30 min | `run_timeout` |

- **Change them** in **Settings → General → Run guards**. They are saved in `guards.json` in the data folder. A value of 0 turns a guard off.
- **Per account:** the model guards (tool loop, repeating text, no answer, idle, budget) can be turned off for one provider account or external agent, for an unusual server. Tool timeouts, run time and the step limit still apply.
- **External agents** get only the idle (no `session/update` for the limit), tool timeout (an action open too long) and run time guards, because we do not see their model calls. A stop sends `session/cancel`.

## Revit change sets (review before apply)

When the running Revit or AutoCAD add-in offers review before apply (it lists `dry_run` in its health answer; for Revit from T3Lab Revit MCP 1.2.0), a write is previewed as a dry run and waits in a change set; **Apply** sends it once, as one Undo step. In Auto a clean preview that deletes nothing is applied for you. With an older add-in (1.0.0) there is no preview: the change goes straight to the add-in, one Undo step per call. Sets staged by the add-ins that used to live in this repo can still be reviewed, exported, selected in Revit and discarded; **Apply** and **Apply to a copy** say why they cannot run and change nothing.

## Batch runs (closed Revit files): not available with the external add-in

The Batch view ran checks and staged writes over closed `.rvt` files through batch methods of the add-in that used to live in this repo (checking a file's Revit version before opening it, answering Revit's dialogs while a file opens in the background, dry runs, saving a detached workshared model as a new central copy). The T3Lab Revit MCP add-in has none of them yet, so **Start** and **Apply** are refused with a message and nothing is opened. Earlier reports stay readable (CSV and issue export). What the add-in would need is in docs/architecture.md 6.7.

## Change sets (review before files are written)

When the assistant writes a file with the built-in Files tools, the file is **staged**, not written. Each chat has at most one open file change set (docs/architecture.md 5.8).

- **Staging:** `files.write` puts the new text in the overlay (`changesets/<chat>/<set>/files/` in the data folder) and tells the model it is staged. It does not ask first: nothing reaches the project folder until you press **Apply**. Later reads in the chat see the staged text, and listings show staged new files.
- **Change bar:** above the composer, with the number of files and lines. **Review** opens the panel on the right: the list of files (tick to include, untick to leave one out) and a text diff of the selected file. **Apply** writes the ticked files; **Discard** drops them.
- **Conflict check:** if a file changed on disk after it was staged, Apply does not write it, marks it "changed on disk" and writes the others.
- **External agents** (Codex, Claude Code…) write at once after you allow each write. Before the write the Core keeps a copy of the old text (or notes that the file did not exist). The change set lists these files with **Undo**, which puts the old text back (or deletes a new file) if nobody changed the file since. Old files over 2 MB and model files (`.rvt`, `.dwg`, `.ifc`…) are not copied, so they cannot be undone. This is a review after the write, not a preview.
- **Events:** `changeset.updated`, `changeset.applied` and `changeset.discarded` carry the whole set, so the chat and a reload show the state.
- **Apply to a copy:** writes the ticked files into a copy folder (default `<project>/_t3lab-copies/<set>/`, or one you type) at their paths; the project files stay as they are. The folder is refused when it is the project folder, a folder above it, or a project subfolder outside `_t3lab-copies`; a file already in the copy folder is not overwritten.
- **Turn it off** in **Settings → General → Change sets**: each write then asks and goes to the folder at once, as before. Apply, Apply to a copy, Discard and Undo are for the desktop UI only; the CLI token cannot call them.
- **Not built yet:** a folder snapshot for writes an external agent makes with its own tools outside ACP `fs/write_text_file`, "apply anyway" for a conflict.

## Permissions (risk classes and rules)

Every tool has a **risk class** (docs/architecture.md 9.3): `read`, `write`, `destructive`, `execute` or `network`. Built-in, Revit and Hub tools declare theirs; MCP tools get theirs from their annotations (`readOnlyHint` → read, `destructiveHint` → destructive, `openWorldHint` → network, otherwise write; a tool without annotations is `write`), and `mcp.json` can set one per tool with `"toolRisk": { "name": "read" }`. ACP agents' tool kinds map the same way (delete → destructive, execute → execute, fetch → network).

- **Defaults (in Ask, below):** reads run; writes ask; destructive and execute tools ask every time; network tools ask. Staged tools (Files writes with change sets on, Revit writes) only propose, so they do not ask: Apply is your approval.
- **Rules:** allow / ask / deny for one tool (`files__write`), a glob (`revit__*`) or a risk class, everywhere, in one project or in one chat, with an optional argument pattern (`path` matches `docs/**`, `category` matches `Walls`; for a list every value must match). The narrowest place wins (chat, then project, then everywhere); in one place deny beats ask beats allow. **Destructive guard:** only a rule you add in Settings that names the tool exactly or the class `destructive` can run a destructive tool without asking; a wildcard, another class, or an approval-card answer never does.
- **Approval card:** Allow once, Allow for this chat, Always allow in this project (each stores a rule you can see and delete), Deny. Destructive and execute tools offer only Allow once and Deny. A phone cannot store a project rule.
- **Modes:** **Auto** (default: every call runs; deletes, Sync with Central, saving over a model file, Purge, starting desktop control and untrusted MCP tools ask) and **Accept edits** (reads and edits run: document changes, file writes inside the project, change sets; commands, code, network, file writes outside the project and the calls Auto asks about ask). A `policy.json` in the data folder caps the modes with `maxMode` (`auto`, `accept-edits`, `ask`, `read-only`). `ask` and `read-only` are stricter levels only the policy can set; the composer's mode chip then shows them locked. Old saved modes are read as the new ones (Auto-approve as Auto, Ask and Read-only as Accept edits). A broken policy file counts as Read-only.
- **Settings → Permissions:** the mode, the rules (add, edit, delete) and every tool with its class, what happens now and why (pick a project to see its rules). Each tool row in the chat also says why it ran, asked or was denied. Rules are in `permissions.json` in the data folder; only the desktop app can change them (not the CLI token, not a phone).

## Desktop control (Windows)

Off by default (Settings → Desktop control). In **Dry run** an agent sees the screen and plans clicks and typing without doing them; in **Live** it may ask for a session that uses the real mouse and keyboard. Every session asks first, also in Auto; Esc twice stops it anywhere. The helper is the Shell's exe (`--t3-desktop-control`, `apps/desktop/src-tauri/crates/desktop-control`, partly from Freefall, MIT); the tools are `desktop_control.start`, `screenshot`, `act` and `stop`. Guide: [desktop-control.md](user/desktop-control.md).

## Checks after each change set

After **Apply** (or **Apply to a copy**) the Core runs the project's checks and stores the results on the change set; the review panel lists them with the element ids or files that failed, and the run summary has a **Check** row per result.

- **Revit:** warning count before and after, a naming rule, parameters that must not be empty. They run after a Revit change set is applied, so only with an add-in that offers review before apply.
- **Files:** JSON and YAML must parse (`yaml` 2.9.1), relative Markdown links must point to files that exist.
- **Data:** a `checks/<projectId>.json` file in the data folder, edited in the project settings (the gear next to the project). A project without one runs the defaults: Revit warnings, JSON, YAML, Markdown links.

## Issue reports (CSV, PDF, BCF, XLSX)

**Export issues: CSV · PDF · BCF · XLSX** is in the change set panel, the batch report, the run summary and the Clashes panel (the project's stored issues, `Issue` in `packages/protocol/src/issues.ts`, with every element of an issue as a BCF component). The list has one row per change (Info when applied, Open when it needs attention) and one per check failure, with the element id and its IFC GUID when known (from the model's IfcGUID value, or computed from the UniqueId the way Revit's IFC exporter does).

- **CSV:** UTF-8 with a BOM so Excel reads Vietnamese; cells that Excel would run as a formula get a leading quote.
- **XLSX:** sheet "Issues" with the CSV columns and sheet "Summary" with counts by status and by discipline (the issue's category or label). The assistant can also write a workbook with the `excel.export` tool; it waits in the change set for Apply like any file it writes.
- **PDF:** written in the Core without a package (A4 landscape table), in Noto Sans Regular and Bold (SIL Open Font License 1.1) embedded in the file, so Vietnamese prints with every mark ("Kiểm tra bản vẽ — Điều 5: Phòng cháy chữa cháy") and the text can be selected and searched. The fonts are Latin + Vietnamese subsets vendored in `apps/core/assets/fonts` (pinned by SHA-256; how they were made is in its README). Letters outside the subset (for example Chinese) print as `?`; the CSV and BCF keep the full text.
- **BCF 2.1** (`.bcfzip`): `bcf.version`, `project.bcfp`, one folder per issue with `markup.bcf` (title, description, status, type, labels) and `viewpoint.bcfv` with the element as a selected component (`IfcGuid` and the Revit id as `AuthoringToolId`) and no snapshot. Opens in Revit's BCF Manager, Navisworks, BIMcollab or Solibri. CI validates the files against buildingSMART's 2.1 XSDs with xmllint; the XSDs are fetched for that test and not kept in this repo, because their licence for redistribution is unclear (docs/architecture.md 5.8).
- Files are also saved under `reports/` in the data folder. A paired phone may export reports and read a project's checks (read scope); it cannot edit rules or checks or apply to a copy.

## Run summary and timeline

Each chat run ends with a small **Run summary** card ([roadmap/a-product-status.md](../roadmap/a-product-status.md), step 14). It is a pure function of the run's events (`summarizeRun` in `packages/protocol`), so it shows the same after a reload and the Core can use it too.

- **Rows:** model or agent, wall time (and how much of it waited for your approval), model turns with tokens in and out, tool calls (failed, not allowed, did not finish, time), approvals (asked, allowed, denied), the files this run staged or wrote with **Review** while the change set is open (**Details** after), Revit warning counts before and after when a tool result has them (`{"warnings": [...]}` or `{"warningCount": n}`), the checks that ran after the change set was applied (with the failing element ids or files) and **Export issues**, the run guard that stopped the run, and sources: sheets the tool results pointed to, deduplicated, which open in the Drawings view.
- **Timeline:** a time axis with one row for model turns, one for tool calls and one for approvals, bars by duration, and a table with the same data under it.
- **Fallbacks:** a row per request that moved to another account (4.5): which account answered, why, and whose consent allowed it.
- **Not built yet:** knowledge sources beyond `knowledge.result` events with sheet refs (step 10), a `run.summary` RPC (the UI computes the card from the events it already has).

## Live graph, sequence diagram and replay

Three tabs over every chat: **Chat**, **Live graph** and **Sequence** (docs/architecture.md 5.7, screens 7 and 8). Both views are built only from the run's events, with pure functions in `packages/protocol` (`buildGraph`, `layoutGraph`, `buildSequence`, `toMermaid`), so they show the same after a reload and on any client that can read the chat.

- **Live graph ("Agents – live view"):** a node per actor: you, the Assistant, external agents, model accounts, tool servers, Revit; each agent with its state (working, running a tool, needs approval, done, failed, stopped). Each link carries its event count; the newest one lights up and shows its last message. Delegations, pipeline steps, parallel answers and the judge are nested boxes. Columns by depth (you, the chat's agents, their delegates, then models and tools), drawn as SVG with no graph library. The events of the delegates' chats are followed live. A table under it holds the same data. **Show** picks the whole chat or one run.
- **Sequence:** participants in order of first appearance, solid arrows for asks and dashed for answers, a note for each approval, fallback and stop, and a `par` frame with one branch per answer of a parallel run. Filters: hide model calls (on by default), hide tool detail. Click an arrow or a link to see its event.
- **Mermaid export:** **Copy Mermaid** or **Save as .mmd** writes `sequenceDiagram` text you can paste into docs. Labels are cut to about 60 characters and every `# ; % & < >` is written as a Mermaid entity code (`#59;`), so a label can never end a line, start a comment or add HTML.
- **Replay:** **Replay a run…** steps through a finished run's events (its delegates' too) with play, pause, step, a scrubber and speed (0.5× to 8×). The chat, the graph and the sequence all show the state at that moment. It is read-only: nothing is sent and nothing runs again; the composer and the approval cards are hidden until **Back to live**.
- A paired phone with the read scope can read the same events (`conversation.events`); it has no new RPC.

## Fallback server (local server down)

Each model account can name an ordered list of other accounts and models (picked from each provider's live model list) in **Connections → AI services → Providers and apps → Set fallback** (in the account's settings) (docs/architecture.md 4.5).

- **When:** the account does not answer, answers with an error that says "try again" (429, 5xx), or a request waited in its queue longer than the time you set. A request that already started to answer is never moved; an error that will not go away (a bad key, a bad request) is not moved either. The rest of that run stays on the account that answered.
- **Local → cloud asks first:** the first time in a chat, a card asks **"Send this chat to <cloud host>? It leaves this PC."** with **Send for this chat**, **Always for "<project>"** (stored in `fallback.json`, listed under Providers and apps with **Forget**) and **Don't send**. Without your yes the request fails with a clear message and nothing leaves the PC. Local → local (this PC, the office network) and cloud → cloud ask nothing; cloud → local is only noted.
- **What you see:** a note in the chat ("Local server is down — answered by <account> (cloud)."), a **Fallback** row in the run summary, a mark on the timeline, a `model.fallback` event (from, to, reason, consent) and a link to the fallback model in the live graph.
- **Phones may answer the card** (the owner's decision, 2026-11-27): a paired device with **Approve** sees it in the chat and in the **Approvals** tab and may press any of the three answers, **Always for "<project>"** included. Every answer is in Device activity (device, card, decision) and the `consent.resolved` event names the device. Only the desktop app changes the fallback lists or forgets a stored consent (`fallback.*`); the CLI token answers nothing.

## Auto model (switch models to save tokens)

The Assistant and agents from Builder → Agents can run on **Auto** instead of one fixed model. Auto has a **pool**: the models it may use, picked from each provider's live list (the picker filters by tool calling, image input and window size), a quality floor and how many times a run may move up.

- **Per message:** Auto picks the cheapest pool model that is good enough for the task. "Good enough" comes from the agent router's scores for the task's tag (naming, revit, search, sheets, files, knowledge, other) blended with what real runs taught; without scores, a simple difficulty guess (tools needed, knowledge, a long message, images) picks a place on the price order: local models first, then by your model prices. A model without a capability the message needs, or whose window cannot hold it, is never picked.
- **Moving up in a run:** Auto starts on the cheap pick and moves to the next stronger pool model when tool input is invalid twice, the answer misses a required format (a `t3ui` block, JSON when asked, the judge's format), the model repeats the same tool call, three turns go by without a new tool result, or the provider errors or rate-limits. The conversation goes on; a model with a smaller window gets older messages as a short summary. The run's switches are capped and respect the token and cost budgets and the IT policy (no move from this PC to the cloud when cloud fallback is off; otherwise the usual consent card). Each switch shows as a chip in the chat ("Switched to X: tool errors") and in the run summary; each answer shows the model that wrote it.
- **Token savers (Auto runs):** only the tools of the task's tag are offered (Revit, naming, search and sheet tasks include the Revit and AutoCAD add-ins' `revit__*` / `autocad__*` tools; `harness__more_tools` gets the rest; a short chat gets no tool definitions), tool results over 6000 characters are cut with a pointer the model can read on with `harness__read_result`, and older turns are summarised past 24 000 tokens, keeping the same summary while the request fits so provider prompt caches keep working. Anthropic requests use automatic prompt caching; OpenAI and Gemini cache on their side; local servers have their own cache.
- **Learning:** a finished Auto run counts for its model, a move up counts against the model it left, and thumbs up / down on an answer counts either way; outcomes lose half their weight every 14 days. Improve → Agent router (a tab shown when Settings → Labs is on) shows "Learned from N real runs", what each model learned per tag, and the savings against always using the strongest pool model.
- **Where to set it:** the chat's provider list starts with **Auto** (the Assistant's pool, set in Improve → Agent router); the agent wizard's model step has **Auto** (the default for new agents) or **Fixed**. Agents saved before Auto stay Fixed. Settings are in `auto-model.json`, what runs taught in `auto-learning.json`.

## CLI mode and Code Mode (fewer tokens when you do not need a visual review)

The composer has one answer-view control: **Visual** (default: tables, element lists, sheets) or **CLI**.

- **CLI** answers in short plain text (no tables, views or preamble; ids, numbers and paths stay exact), keeps your reasoning level, and sends much less: long tool results are cut with a way to read on, and older turns are summarised sooner.
- **Tools run from scripts (Code Mode).** In CLI mode the Assistant gets two tools instead of every tool's definition: one finds tool signatures, the other runs a short JavaScript script that calls the tools, loops, filters and counts, and prints only the result. Tool results the script does not print never reach the model. Reading 30 files to find doors without a fire rating took about 84 % fewer request tokens in the tests.
- **Safe by design:** scripts run in a QuickJS interpreter (WebAssembly) in a worker of the Core, with no files, network, processes or timers, on Windows as on macOS and Linux, with time, memory and call limits. Every tool call a script makes is checked like a direct call: reads run, writes ask you or go to the change set, Read-only refuses them. The chat shows the script, what it printed and each call it made.
- **When scripts are off:** for "Only from sources" questions (the answer must read what it cites), when you turn them off in Improve → Agent router → Auto model, when the IT policy says `codeMode: "off"`, or after two failed scripts in a run (the run goes on with direct tool calls). External agents get the CLI rules as text only.

## Recipes (run a script again without a model)

- **Save as recipe:** under a finished run that ran a Code Mode script, **Save as recipe** shows the script, its text values (a level, a category, a prefix) and the tools it calls. Tick the values that change from one run to the next and name them: each becomes an input. Only you can save a recipe; agents cannot. It is kept as `.t3lab/recipes/<id>.json` in the project folder (schema `t3lab.recipe/1`).
- **Run:** `/recipe` in the composer picks a recipe of the project, shows a form for its inputs and runs the saved script in the same sandbox without calling a model. The run summary says "Recipe <name>, 0 tokens". Every tool call still goes through permissions, preview and change sets: writes ask you or are staged, Read-only refuses them. Under Auto, the first run of a recipe in a project still asks before each change; once a run of it ends without an error, later runs follow the chat's mode. Recipes stay on this PC for now: Team sync does not copy them.
- **Pins and drift:** a recipe can call only the tools it was saved with, and it stores a hash of each tool's input schema. When a tool is gone or its inputs changed, the recipe does not run and says which tools to fix; run the task with the assistant again and save a new recipe.
- **Cost before a run:** when the selected model has a price (Settings → General → Model prices), the composer shows about what the next answer costs: the context and the draft at the input price, and the chat's usual answer length at the output price, for one turn. A run that calls tools takes more turns and costs more.

## Improve (self-improvement)

Two loops, both measured and both under your control:

**1. In the app (Improve view, rail icon with the pulse line).** The Assistant has a versioned **agent profile**: default provider and model, reasoning, harness instructions, turn limit and tool-result limit.
- **Eval set:** 16 BIM questions (6 of them hidden, used only to check a new profile) on a small sample project (sheet numbers, titles, revisions, tags and notes on drawings, rooms, a spec in Vietnamese and one in English, sheet-naming rules), checked automatically, no model as judge. Each case runs in a throw-away chat; write tools are always refused.
- **Offline BIM eval set for choosing a model** (`evals/bim/`, `pnpm eval:bim --account <id> --model <id>`): 150 single requests in 18 groups (spec lookup, naming, schedules, model data with IFC GUIDs, clash grouping, RFI drafts, tool calls with the real schemas, Vietnamese, disciplines, scans, daily work of the four teams, still a draft, and the knowledge packs), scored by code, with time to first token and tokens per second; results in `evals/bim/RESULTS.md`. See [evals/bim/README.md](../evals/bim/README.md).
- **Find better settings:** the optimizer measures the current profile, makes candidates, measures each on the whole eval set, and proposes the best. Built-in search (no extra cost) changes one setting at a time from what failed and what it cost; or pick a model as optimizer, and it reads the failures and writes candidates. A candidate wins only if it is **at least as accurate** and either more accurate or at least 10 % cheaper in time and tokens.
- **You decide:** nothing changes until you press **Apply**. Every change is a profile version; **Undo** goes back. The chat then defaults to the profile's model, and the Assistant uses the new settings at once.
- **Real use:** time (average and p95), tokens and failures per model, and time and errors per tool, from your own chats (nothing leaves the PC).

**2. On the code (removed with the GitHub Actions workflows on 2026-12-02; the text below describes the old workflow).** Every Monday, or on demand with an optional focus ("OCR speed", "UI bundle size"):
- **Measure:** tests, build, and `pnpm --filter @t3lab/core bench`: sheet index of a 60-sheet set, text search, Core start, harness time per eval case, UI main chunk, OCR of an A1 sheet. Each has a budget; the report is in the run summary.
- **Propose:** only if the repo has an `ANTHROPIC_API_KEY` (or `CLAUDE_CODE_OAUTH_TOKEN`) secret. Claude Code (the official action, pinned to a commit) makes **one** focused improvement with before/after numbers and opens a **draft PR**. It may not touch workflows, pins or eval answers, lower a budget or skip a test, and it never merges.
- Note: a PR opened with the workflow's `GITHUB_TOKEN` does not start CI by itself (a GitHub rule). Push a commit to it or re-run CI, or give the action a GitHub App token if you want CI on these PRs automatically.

## Model servers (llama.cpp, vLLM, LM Studio, office GPU)

Any server that speaks the OpenAI API can be added in **Connections → AI services → Providers and apps → + Add → Add a model server**: a name, the base URL (for example `http://192.168.1.20:8000/v1`) and an optional key. Only `http://` and `https://` addresses are accepted. Adding a server calls nothing; **Test** and **Check connection** call `GET /models`, and the models are always listed from the server. New servers appear in the chat's provider picker.

The address decides where the server runs, and so whether it counts as **local** or **cloud**:

| Where | Addresses | Counts as |
|---|---|---|
| This PC | `localhost`, `127.x.x.x`, `::1` | Local |
| Office network | `10.x`, `172.16–31.x`, `192.168.x`, `169.254.x`, `100.64–127.x` (VPNs), `fc00::/7`, `fe80::/10`, bare names (`gpu-server`) and `.local` / `.lan` / `.internal` names | Local |
| Cloud | Every other address | Cloud |

A name the Harness cannot place counts as cloud, the safe side. For an office server with a public-looking name, choose "Office network" in the form. Settings → Network → Network calls lists every server you added and its address.

The list is saved in `accounts.json` in the data folder, **without keys**. In the desktop app a key typed in the form is saved in the OS keychain (Windows Credential Manager) as `T3_SERVER_KEY_<ID>` and given to the Core at each start; the app can never show it again, and removing the server removes the key. In the browser (dev mode) there is no keychain: the key is kept in the Core's memory until it stops (the form says so); to keep one across restarts in dev, set the variable shown in Connections (for example `T3_SERVER_KEY_OFFICE_GPU_1A2B=...`) in `.env`. A key over plain `http://` is refused for a cloud server.

**Connections → AI services → Providers and apps** lists each model account and app on one line. Double-click a line (or press Enter) to open its settings under it: the display name (**Save**, **Reset**), the status, the key, the queue, the fallback, the settings and **Used in 30 days** (runs, tokens in and out, errors; no cost). The display name is only a label: it is saved in `account-names.json` in the data folder and changes nothing else.

## Inference queue (local servers)

A PC next to Revit has one GPU. Each **local** account (this PC or the office network: Ollama, LM Studio, servers you added) has a queue, so chats, agents and background jobs take turns instead of overloading it. Cloud accounts and the offline mock are not queued.

- **Max concurrent requests:** 1 by default. Change it in the server's settings in **Connections → AI services → Providers and apps** (the Queue part), which also shows how many requests run and wait now. Saved in `queue.json` in the data folder.
- **Priority:** chats first, then agent sub-tasks, then background jobs (the Improve evals and the optimizer model). First come, first served within a priority. A request already sent is never interrupted for a higher one.
- **Waiting:** the chat shows "Waiting for <server> · N ahead" (N counts the running requests and those waiting before it). **Stop** takes a waiting request out of the queue at once; a running one is aborted upstream and its slot goes to the next one.
- **Run time guard:** time spent waiting in the queue does not count, like time waiting for your approval. The idle guard starts when the request reaches the server.
- **Numbers per request:** the events `model.queued` (place in line), `model.request` (sent, with the queue wait) and `model.response` (queue wait, time to first token, duration, tokens in and out, output tokens per second) never carry the prompt or the answer. The chat shows them under each answer, and Improve → Real use shows the averages per model.
- The RPCs `queue.list` and `queue.set` are for the desktop UI only; the CLI token cannot call them.
- **Fallback:** see "Fallback server" above; a queue wait limit per account moves a waiting request to the next account in its list.
- **Not built yet:** the embedding job (step 11) as a background caller.

## MCP servers

Put MCP servers in `mcp.json` in the data folder (`%LOCALAPPDATA%\T3Lab\Harness\data` on Windows; `T3_MCP_CONFIG` sets another path). The Connections view shows the path, each server's status and every tool with its access.

```json
{
  "servers": [
    { "id": "pdf", "label": "PDF tools", "command": "uvx", "args": ["some-pdf-mcp"], "trustedReadTools": ["search"] },
    { "id": "old", "command": "node", "args": ["server.js"], "disabled": true }
  ]
}
```

A tool counts as read-only if the server marks it `readOnlyHint` or you list it in `trustedReadTools`. For every other tool the mode decides (see "Permissions"): Auto runs it, except deletes and the tools of a server you marked untrusted; Accept edits asks before tools without annotations and tools that use the network.

## T3Lab MCP servers (Revit, AutoCAD, SketchUp, Archicad, Tekla)

Connections → Apps & MCP → **Design apps** lists T3Lab's own servers from a small built-in catalogue (`apps/core/src/tools/catalogEntries.ts`, data only):

| Server | Id | Needs | Bridge |
|---|---|---|---|
| T3Lab Revit MCP ([t3lab_mcp, hosts/revit](https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/revit)) | `t3lab-revit-mcp` | Revit 2022–2027 with its add-in | `%APPDATA%\T3LabRevit\bridge.py` |
| T3Lab CAD MCP ([t3lab_mcp, hosts/autocad](https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/autocad)) | `t3lab-autocad` | AutoCAD / Civil 3D 2022–2027 with its add-in | `%APPDATA%\T3LabCAD\bridge.py` |
| T3Lab SketchUp MCP ([t3lab_mcp, hosts/sketchup](https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/sketchup)) | `t3lab-sketchup` | SketchUp for Windows with the T3Lab SketchUp extension (`.rbz`, Extension Manager) | `%APPDATA%\T3LabSketchUp\bridge.py` |
| T3Lab Archicad MCP ([t3lab_mcp, hosts/archicad](https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/archicad)) | `t3lab-archicad` | Archicad for Windows with the Tapir add-on (Add-On Manager) and the T3Lab bridge | `%APPDATA%\T3LabArchicad\bridge.py` |
| T3Lab Tekla MCP ([t3lab_mcp, hosts/tekla](https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/tekla)) | `t3lab-tekla` | Tekla Structures 2023–2026; nothing inside Tekla: the bridge starts the T3Lab agent (`T3LabTekla.exe`) beside it. Install: `irm https://github.com/thanhtranarch/t3lab_mcp/releases/latest/download/install.ps1 \| iex` | `%APPDATA%\T3LabTekla\bridge.py` |
| T3Lab Lite ([T3LabLite](https://github.com/thanhtranarch/T3LabLite)) | `t3lab-lite` | Revit 2022–2027 with pyRevit and the T3Lab Lite extension (the one with the T3Lab Assistant). The mode decides when a write asks; its writes have no review before apply | `%APPDATA%\T3LabAI\bridge.py` |

The five T3Lab MCP servers are released together, with one version. They also install without the Harness: one line in PowerShell, see [t3lab_mcp](https://github.com/thanhtranarch/t3lab_mcp). SketchUp and Archicad also need a part inside the program, which the user installs there (the SketchUp extension; the Tapir add-on). Their tools follow the same rules as Revit and AutoCAD: read tools run at once, the mode decides when a tool that changes the open model asks, and agents draw in the open model, never by writing SKP, PLN or Tekla model files. Research and the plan for the two repositories: [roadmap/c-host-research.md](../roadmap/c-host-research.md) (Appendix C).

- **Install** in Connections → Apps & MCP → Design apps (the newest release, SHA-256 checked), or with each server's own installer; the row shows the command from its README with a Copy button. The native assistant does not need this entry: the Core talks to the add-ins directly. Connect it here to give external agents the add-in's own `bridge.py`.
- **Detection is passive:** it looks for the bridge file and a Python (the Revit add-in's embedded `%APPDATA%\T3LabRevit\python\python.exe` first; then `py -3`, `python`, `python3` on PATH, Store aliases last) and runs nothing. States: Not installed, Ready to connect, Connected (with tool count), Error; on Linux and macOS, Windows only.
- **Connect** starts `<python> -I <bridge.py>` at once, no restart. **Bridge elsewhere** connects a bridge at another path. Tools marked `readOnlyHint` by the server run at once; for the rest the mode decides. External agents get connected servers in `session/new`, like mcp.json servers.
- The choice is kept in `mcp-catalog.json` in the data folder (`{ "connected": [{ "id": "t3lab-revit-mcp" }] }`), separate from your hand-written mcp.json; Python and the bridge are found again at each start. **Disconnect** stops the server and removes it from the file. A server with the same id in mcp.json is left to mcp.json.
- RPCs `mcpCatalog.list`, `mcpCatalog.connect`, `mcpCatalog.disconnect`: UI token only.
- Development on Linux: start the Core from source with `T3_MCP_CATALOG_PLATFORM=win32` and a fake `APPDATA` to see the Windows states (ignored by the built Core).

## MCP catalogue: Python and Node servers (uvx / npx)

Connections → Apps & MCP → **MCP servers** lists package servers the app installs itself, with the bundled uv (Python) or the bundled Node and npm:

| Server | Package (pinned) | Runtime | Network | Licence |
|---|---|---|---|---|
| Filesystem | `@modelcontextprotocol/server-filesystem@1.0.0` | npx | none (project folder only) | MIT / Apache-2.0 |
| Fetch | `mcp-server-fetch==2026.11.11` | uvx | **internet** (every call asks) | MIT |
| Git | `mcp-server-git==2026.11.11` | uvx | none (the project's repository) | MIT |

- **Pinned with hashes:** each entry pins the exact version, the package hash (npm `sha512` integrity, or the PyPI wheel's sha256) and a lock in which every dependency has a hash: requirements with `--hash` lines installed with `uv pip install --require-hashes`, or a `package-lock.json` installed with `npm ci --ignore-scripts`. Dependencies are no newer than 2026-11-13 (`scripts/catalog-lock.mjs` makes the locks).
- **Install only on your click:** **Install…** shows the exact commands, the hashes and what was checked; **Install now** runs them into `<data>/runtimes/mcp/<id>/<version>/` (caches in `<data>/runtimes`). Nothing is downloaded before that, and nothing at start-up.
- **Connect:** project servers (Filesystem, Git) ask for a project and run with its folder as working folder and root; Fetch is global. The server registers like any MCP stdio server; tools marked read-only run at once, others ask, and every tool of a server that uses the internet asks.
- **Signed catalogue files:** more entries can come from `<data>/catalogs/*.json` with a detached Ed25519 signature `*.json.sig` (`node scripts/catalog-sign.mjs`), checked against the public keys compiled into the app (`apps/core/src/tools/catalogSign.ts`) or an office key in `<data>/catalog-keys.json`. A file that does not verify is refused and listed with the reason; the built-in catalogue always works.
- RPCs `mcpCatalog.install`, `.uninstall` (user only), `.sources`, `.reload` (UI only).

## AutoCAD

The AutoCAD add-in is [T3Lab CAD MCP](https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/autocad); see "Revit and AutoCAD" above. Its tools (`autocad__query_entities`, `autocad__get_texts`, `autocad__list_layers`, `autocad__export_pdf`…) read and change the drawing open in AutoCAD or Civil 3D; every change is one Undo step, and the mode decides when it asks.

## Skills (`$` in the composer)

A skill is a Markdown file with front matter (`name`, `description`, `arguments`, optional `agent`) in the project's `.t3lab/skills/` folder, in `<data>/skills/`, or built in. Type `/` or `$` in the composer to pick one; a skill with arguments opens a small form. The skill's instructions, with the arguments filled in, go with the message as a tagged `<attachment type="skill">` block through context assembly, so the Context Inspector shows it. The **Skills** view lists, creates, edits and deletes skills (built-in ones are copied to edit). A paired phone with the send scope can list and send skills, never edit them (`skills.save` / `.delete` are user only).

Built-in skills (copy one in the Skills view to change it):

- **Checks:** `check-sheet-naming`, `summarise-spec-section`, `qa-schedule`, `arc-door-fire-rating`, `arc-room-data`, `cns-structural-marks`, `cns-level-grid-check`, `mep-system-data`, `mep-clash-triage`, `revizto-clash-plan` (clashes and clash issues read from Revizto through its MCP server, grouped by cause, with a proposed fix and owner per group), `prefab-assembly-marks`, `prefab-shop-drawing-set`, and for Tekla Structures `cns-tekla-part-data`, `prefab-tekla-assembly-marks`, `prefab-tekla-uda-check`, `prefab-tekla-drawing-set`. They read and report; fixes are made only on request, each asking first.
- **Review:** `discipline-review` opens one read-only agent per discipline, merges their findings and files them as issues; it never changes the model.
- **BIM knowledge** (roadmap/t-bim-knowledge.md): `model-health` runs the Core BIM rule pack (MH-001 to MH-140) on the open model and reports the health score, the trend and the source of each failed rule. See [docs/user/model-health.md](user/model-health.md). `iso19650-naming` checks file, sheet or view names against the project's information container naming template (naming.check), field by field, with suggested fixes; the CDE folder states lock Published and Archived files against any write. See [docs/user/naming-and-cde.md](user/naming-and-cde.md). `ids-check` checks an IFC export against an IDS 1.0 file (ids.read, ids.check, ids.file_issues) with T3Lab's own checker in the knowledge worker. See [docs/user/ids.md](user/ids.md). `bep-draft` drafts a BIM execution plan from the ISO 19650 pack's template (rules.documents) and the project's data, and `iso19650-share` runs the checks before information moves from WIP to Shared and gives one report. See [docs/user/iso19650.md](user/iso19650.md). `model-checker-import` converts a Model Checker check set (XML) the user owns into a project rule pack (rules.import_preview, rules.import) with a report of mapped, differing and unmapped checks, then runs it. See [docs/user/model-checker.md](user/model-checker.md). The Vietnam pack holds T3Lab's summaries of the confirmed Vietnamese BIM documents, a title index, an empty thresholds table for a reviewer and a VN / EN glossary. See [docs/user/vietnam-bim.md](user/vietnam-bim.md). The BIM eval set has a group per knowledge pack (`iso19650`, `naming-containers`, `health-rules`, `vietnam-bim`) and an `ids` group; a run gives a score per pack and warns beside a pack whose sources are due a new check.
- **Revit families** (roadmap/y-bim-harness.md Y.7): `revit-family` answers "create family" requests by opening the family form first (artifacts.create, type family), then fills the spec from the maker's datasheet with a source for every value; values not found stay assumed. It does not build the .rfa. The `revit-family` eval group checks that the first tool call opens the form. See [docs/user/artifacts.md](user/artifacts.md).
- **Drawing sets** (Revit): `set-overall-plans`, `set-ceiling-plans`, `set-unit-plans`, `set-toilet-plans`, `set-staircase-plans`, `set-enlarged-plans`, `set-door-window-schedules`. Each reads the model, shows a table of the views and sheets it will make, and makes nothing before you say yes; existing views and sheets are skipped, never overwritten. Sections, interior elevations and callouts are listed, not made (the Revit add-in cannot make them yet). See [docs/user/drawing-set-skills.md](user/drawing-set-skills.md).
- **Data** (Revit): `excel-to-revit-parameters` reads a workbook, shows the values it will set, and writes nothing before you say yes.

## Phone and installable app

Follow chats, answer approvals, review and apply change sets (also Revit), send prompts, pick models, run pipelines, parallel runs and batches, and stop runs from your phone or another browser. The phone talks only to your PC: there is no T3Lab server, no account and no password, and nothing about you or your Tailscale account is stored. The PC must stay on with the app open.

**Pair a device:** Settings → **Devices** → **Pair a device**. The PC shows a one-time code and a QR code (valid 10 minutes, once). Scan it, or open the address and type the code, then give the device a name. The phone keeps its device key in its own browser storage, so it stays signed in; the Core keeps only the key's SHA-256 hash, with the name, access, created and last-used time, in `harness.db` (tables `device`, `device_audit`) in the data folder.

**Routes** (pick one when you make the code):

| Route | How | Install as an app | Limits |
|---|---|---|---|
| Browser on this PC | `http://127.0.0.1:47381/` in Chrome or Edge (the fixed port is confirmed by the owner, 2026-11-27) | Yes: **Install app** in the browser menu (localhost counts as secure, so the service worker runs) | This PC only |
| Wi-Fi / LAN | Off by default. **Turn on…** in Settings → Devices; the Core then also listens on the PC's network address, port 47382. It **stays on across restarts** while you leave it on (`remote.json`; confirmed 2026-11-27) | No. Plain http on your network: the phone can add a **Home Screen shortcut** that opens the page, but browsers do not run service workers or offer a real install over http | **Windows may show a Firewall prompt**: allow Private networks only. Office firewalls may block it. Anyone on the network can load the page; only paired devices get data |
| Tailscale | Install Tailscale and sign in with your own account. Settings → Devices shows the exact command (`tailscale serve --bg http://127.0.0.1:47381`) and runs it only when you press **Run tailscale serve** | Yes: https on `https://<pc>.<tailnet>.ts.net/`, so Chrome/Edge (**Install app**) and Safari (**Share → Add to Home Screen**) install it with the service worker | The Core stays on 127.0.0.1; HTTPS certificates must be on in your tailnet. Tailscale is third-party software your IT must allow |

**What a device may do** (the owner's decision, 2026-11-27: a paired phone may run everything). New devices get all three kinds of access; each call is checked against an allow-list per scope (`DEVICE_SCOPE_METHODS` in `packages/protocol`), with extra checks in the Core:

| Access | What the device may do |
|---|---|
| **Read chats** | Conversations, their events, waiting approvals, change sets; **browsing and searching Autodesk Docs** (`aps.browse`, `aps.search`, confirmed 2026-11-27; sign-in, downloads and the viewer stay at the PC). |
| **Approve** | Permission requests, handoff confirmations and agents' questions (`ask_user`); the **cloud fallback card** ("Send this chat to <cloud host>?", "Always for this project" included); file change sets (apply, discard, leave out, undo); **Revit change sets** (apply, select in Revit, leave out, discard; one item in Revit's Undo list, as at the PC); **memory proposals** of agents (accept, edit and accept, reject); **batch writes** (leave a file out, apply, discard). |
| **Send and stop** | Prompts, new chats, Stop; **pick the agent, provider account and model** (read-only lists and live models, never keys or server addresses); **Run pipeline** (saved pipelines), **Run in parallel** (parallel + judge) and **Hand off to…**; **start batch runs** from a saved or recent one and follow their progress and report; `/` commands and `@` mentions of files in the chat's project folder and knowledge documents; citation chips with their passage and **Open sheet**. |

What a device **never** gets: settings; provider keys and accounts (add, remove or test servers, the queue); tool servers and the MCP catalogue; run guards; Improve; pairing and device management; the updater and the add-in install; pipeline save and delete, and the Hub settings; knowledge base management (sources, embeddings, settings); and memory editing outside proposals: **active memories are edited at the PC only** (Memory view), because a memory changes what every later chat sends to the model. Also kept at the PC: picking new files or folders for a batch (a phone runs a batch again over the files of a saved or recent one), saving batch copies to another folder than the batch's default `T3Lab copies` folder, and attaching files from the phone itself (PDF uploads). The CLI token gained nothing. Change each device's access or name, or **Revoke** it, in the device list; revoking or changing access closes its open connections at once. Devices paired before 2026-11-27 keep their access, so they gained these actions; the device list says so once. Without a pick, a phone continues with the chat's last agent and model (in a new chat, the agent profile's default or what the desktop chat would pick first). Devices unused for 30 days must pair again. Wrong codes are rate-limited (5 per address and 20 in total per 10 minutes). Paired, revoked, renamed, access changes, expiry and every device action (with ids and decisions, never prompt text) are in **Device activity**.

**On the phone:** in a chat, the model button opens **Agent and model**; **⋯** opens Several agents, Run pipeline, Group chat and Hand off to…; answers show citation chips (the passage, **Open sheet** for a cited PDF sheet); memory proposals show Accept / Edit / Reject. The **Approvals** tab adds cloud fallback cards, open Revit change sets (one card per element: parameter, before → after, warnings, a tick to leave it out; Apply / Discard) and batch writes in review. **Batch** in the Chats header lists the batch runs: Start a proposed one, Run again a finished one, and follow its progress and report.

**Security details:** the app's own UI token never works on the LAN listener or through Tailscale. A device trades its key for a 30-second, one-use ticket over HTTP before it opens the WebSocket, so the key never goes into a URL. The Core checks the `Host` header (DNS rebinding) and the `Origin` (cross-site requests) and serves the web app with a strict Content Security Policy. The service worker caches only Vite's hashed build files and the app page; it never caches the API, the WebSocket, drawings or project data.

**Ports:** the Core prefers 127.0.0.1:47381 (falls back to a free port when it is taken, `T3_CORE_PORT_RANDOM=1` turns the preference off) so the installed app and `tailscale serve` keep their address. The LAN port is in `remote.json` in the data folder; `T3_LAN_HOST` adds an address that is not a private one (tests). The web app comes from `apps/desktop/dist` (after `pnpm build`) or `resources/ui` in the installed app; `T3_UI_DIR` overrides it.

## Web build on Cloudflare

`wrangler.jsonc` at the repo root deploys the web UI, its demo and the product site as a Cloudflare Worker with static assets (roadmap Appendix R). `pnpm build:web` builds `@t3lab/protocol`, the UI with `VITE_DEMO=1` (output `apps/desktop/dist`), then `scripts/build-web.mjs` moves the app page to `app.html`, puts the site at the root and writes a `_headers` file (`noindex`, `nosniff`, `no-referrer`). One domain, one page per purpose: `/` the product site, `/demo` the app on sample data, `/pair` the pairing page (the app's web client; not linked from the site), `/app` the install page and `/docs/` the user guide. `apps/desktop/cloudflare/worker.mjs` (rules in `routes.mjs`) serves `app.html` at `/demo` and `/pair`, sends the old links (`/?demo=1`, `/site/…`) to the new pages with 301, and answers 404 for other paths. Cloudflare Workers Builds builds each push (production branch: `npx wrangler deploy`; other branches: a preview URL). `/pair` here has no Core behind it, so pairing cannot finish there. To use the app from a browser, open the Core's own address instead (see "Phone and installable app").

## Build the installer (Windows)

```bash
pnpm install && pnpm build
pnpm package:resources --target win-x64      # bundles Core + t3lab CLI, downloads the pinned Node (SHA-256 checked)
node scripts/smoke-core.mjs apps/desktop/src-tauri/resources/node/node.exe apps/desktop/src-tauri/resources/core/main.mjs apps/desktop/src-tauri/resources/cli/t3lab.mjs
pnpm --filter @t3lab/desktop tauri build --config src-tauri/tauri.bundle.conf.json
```

- **Per-user install, no admin:** the NSIS installer (`installMode: currentUser`) installs to `%LOCALAPPDATA%`, with no UAC prompt and no PATH change.
- **Self-contained:** the app ships its own Node runtime (version and checksums pinned in `apps/desktop/src-tauri/runtime.json`), the Core as one file, the `t3lab` CLI, the built web app for phones (`ui/`) and `THIRD_PARTY_NOTICES.txt`. Nothing is downloaded at run time unless you ask (the Revit and AutoCAD add-ins come from their own repositories on your click).
- **Revit and AutoCAD add-ins:** not in the installer any more (no NSIS hook). Install them in the app (see "Revit and AutoCAD"). An add-in installed by an earlier version (`T3Lab.Revit.addin` with a `T3Lab\<version>` folder in `%APPDATA%\Autodesk\Revit\Addins\<year>`, `T3Lab.AutoCAD.bundle` in `%APPDATA%\Autodesk\ApplicationPlugins`) is not removed by an update: delete those by hand.
- **Portable:** `T3Lab-Harness-portable-win-x64.zip` (from a release's download page, or `scripts/build-windows.ps1 -Portable`). Unzip and run; the `portable.flag` file keeps all data in a `data` folder next to the exe.
- **Needs** Microsoft Edge WebView2, which Windows 10/11 normally have.
- **CI** builds both on pushes to main and on pull requests (docs-only changes build nothing), and smoke-tests the packaged Core and CLI; it does not install the app. The run's artifact `t3lab-harness-windows-unsigned` (kept 14 days) holds the setup exe, the portable zip and, for a version without a suffix, the MSI.
- **Code signing (Authenticode):** only in a local build, with `scripts/build-windows.ps1 -CertificateThumbprint` (docs/release.md, "Code signing"). It signs the app exe, the installer and the uninstaller. CI and `release.yml` builds are unsigned: SmartScreen warns.
- **Licences:** `THIRD_PARTY_NOTICES.txt` in the install folder and **Settings → About and updates → Licences** (searchable, with full texts) list every part that ships (Core, CLI and UI packages, Node.js, uv, fonts) and, separately, what is downloaded on your click (the knowledge worker's Python wheels, ifcopenshell LGPL-3.0 in a separate process, the e5 model, MCP servers, the APS Viewer from Autodesk's CDN). CI fails on a missing licence or a GPL/AGPL one (`node scripts/third-party.mjs check`).
- **Not yet:** a test on a locked-down company PC.

## If the window stays empty or black

The installed app writes logs to **`%LOCALAPPDATA%\T3Lab\Harness\logs`** (portable: `logs` next to the exe):

- `shell.log`: app start, the Core start (and why it failed), page loads, UI errors before and after start-up, crashes.
- `core.log`: the Core's own output. Neither file holds keys or chat text. Each is cut to `<name>.1` at 2 MB.

What the window shows instead of a blank screen:

- **The Core did not start:** the reason and the Core's last log lines, with **Start the Core again** and **Open log folder**. The window opens at once; the Core starts in the background (up to 60 s on a first start while antivirus scans it).
- **The page could not start** (a script did not load, or threw before the app drew anything, or nothing after 20 s): a plain error screen from `public/boot.js` with the error, **Reload window**, **Open log folder** and **Open DevTools**. A render error later shows the same kind of screen (React error boundary).

**DevTools in the installed app:** start it once with `T3_DEVTOOLS=1` (DevTools open at start), or turn on **Settings → About and updates → Diagnostics → Allow DevTools (F12)** and restart. Off by default.

In PowerShell, in the app's install folder (by default under `%LOCALAPPDATA%`; the shortcut's Properties → Target shows it):

```powershell
$env:T3_DEVTOOLS = "1"; Start-Process (Get-ChildItem *.exe -Exclude uninstall.exe)[0].FullName
```

## Download and update

Releases are **GitHub Releases** of this repository. Pushing a `v*` tag runs `.github/workflows/release.yml`, which publishes `latest.json`, `SHA256SUMS.txt`, the installers and the install scripts. The app reads `latest.json` from there, and `install.ps1` and `install.sh` read the same release. Windows builds are not signed for SmartScreen; update packages are always signed with the updater key. The workflow also builds the macOS files; Linux files are not built yet. There is no stable release yet: the newest is the pre-release 0.2.1-beta.4, with the Windows setup exe only. The owner steps, the secrets and how to roll back are in [docs/release.md](release.md). For the user side, see [Install and update](user/install-and-update.md).

- **Download:** the GitHub Release page lists the installer, the portable zip, the MSI (stable only), `latest.json`, `SHA256SUMS.txt` and the install scripts. Today's pre-release has only the setup exe, `latest.json` and `SHA256SUMS.txt`. On Windows you can also run the one-line command from [harness.t3lab.space/app](https://harness.t3lab.space/app). The Windows builds are not signed with a publisher certificate, so **Windows SmartScreen warns on the first install** (More info → Run anyway, after checking the SHA-256 against `SHA256SUMS.txt`). Guide: [Install and update](user/install-and-update.md).
- **Update the installed app:** with **Update automatically** on (the default), the app checks 30 seconds after it starts and then once a day, and downloads a newer version in the background. It checks the update's Ed25519 signature. When it is ready, **Restart to update** appears in the left rail and in Settings → About and updates. Before it installs, it makes sure no agent run is in progress (or asks you to wait or stop it), then closes, installs and starts again. Nothing installs without your click. **Check for updates** checks at once.
- **Turn automatic updates off:** the **Update automatically** switch in Settings → About and updates. The IT policy `updates: "off"` turns off every check, download and install (docs/it-deployment.md). Settings → Network → Network calls lists the update calls.
- **Portable zip:** it never updates itself. When a new version is there it shows a link to the new zip; unzip it over the folder (the `data` folder is kept).
- **Revit and AutoCAD add-ins:** they have their own versions. Install takes the newest release of each (addins.lock.json holds a known one as the offline fallback); Connections shows "update available" when a newer release is out, and "update the add-in" when a running add-in is outside the versions this app supports.
- **Stable or Beta:** Settings → About and updates has a Stable / Beta switch. Beta reads the `channel-beta` pre-release on GitHub (tags like `v0.3.0-beta.1`). The app never installs an older version: after switching back to Stable you keep the beta until a newer stable version comes out, and Settings says so.
- **Offline pack:** for an office without internet, `T3Lab-Harness-<version>-offline-win-x64.zip` (not on the releases yet: `release.yml` does not build it) with the installer and the OCR and embedding files (the add-ins: see docs/it-deployment.md). Settings → About and updates → **Install from offline pack** takes the folder or the zip, checks the signed file list, every file and the installer's signature, then installs (never an older version) and copies the OCR / embedding files so Connections → Apps & MCP → Knowledge worker installs without the internet.
- Builds without an update address (local builds, CI test builds, the browser build) say "Updates are off" and never call out.

### macOS and Linux

No release has these files yet: `release.yml` builds the macOS files at the next tag, and no workflow builds the Linux ones. The builds are for **macOS on Apple silicon** (`T3Lab-Harness-<version>-macos-arm64.dmg`, macOS 11 or later) and **Linux x86_64** (`T3Lab-Harness-<version>-linux-x86_64.AppImage` and `T3Lab-Harness-<version>-linux-amd64.deb`, glibc 2.35 or later, for example Ubuntu 22.04+ or Debian 12+). They have the same app, Core, `t3lab` CLI and knowledge worker, but **not the Revit and AutoCAD add-ins**: those run only with Revit and AutoCAD on Windows, so Connections → Apps & MCP → Design apps shows **Windows only** for them. The Autodesk cloud connection (APS / ACC) works.

- **macOS:** open the .dmg and drag **T3Lab Harness** to Applications. Until a release is signed and notarized (docs/release.md), macOS says it cannot check the app: allow it in System Settings → Privacy & Security → **Open Anyway**, or run `xattr -dr com.apple.quarantine "/Applications/T3Lab Harness.app"`. Data: `~/Library/Application Support/T3Lab Harness/`. Keys go to the macOS Keychain.
- **Linux, AppImage:** `chmod +x T3Lab-Harness-*.AppImage`, then run it from any folder. **.deb:** `sudo apt install ./T3Lab-Harness-*-linux-amd64.deb`; the app is then in the menu. Data: `~/.local/share/t3lab-harness/` (or `$XDG_DATA_HOME`). Keys go to the Secret Service (GNOME Keyring or KWallet); without one, saving a key in the app fails and says so, and you can set keys as environment variables instead.
- **Updates:** Settings → About and updates works as on Windows: the AppImage replaces itself, the .deb installs the new package (it asks for your password), the macOS app replaces itself. The offline pack and the IT MSI are Windows only; the machine policy file is `/Library/Application Support/T3Lab/policy.json` on macOS and `/etc/t3lab/policy.json` on Linux.
- No Intel Mac build: the knowledge worker's OCR and embedding packages have no macOS x86_64 wheels.

## Check it

```bash
pnpm typecheck
pnpm test                                     # protocol, Core, CLI, UI and release-script tests (includes the no-outbound-network test)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```
