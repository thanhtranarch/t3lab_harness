# T3Lab Harness — IT deployment guide

For IT teams that install T3Lab Harness on company PCs and want to limit what it may do.
Normal users install the per-user installer (`…-setup.exe`, no admin rights) and need nothing here.

Items marked **[VERIFY]** could not be checked on a Windows PC yet. Items marked **[UNVERIFIED]** were not
checked on a vendor page or on a real PC.

## 1. Two installers

| | Per-user installer (default) | Per-machine MSI (for IT) |
|---|---|---|
| File | `T3Lab-Harness-<version>-setup-win-x64.exe` (NSIS; `T3Lab Harness_<version>_x64-setup.exe` in the build folder) | `T3Lab-Harness-<version>-win-x64.msi` (WiX; `T3Lab Harness_<version>_x64_en-US.msi` in the build folder **[VERIFY name]**) |
| Admin rights | No | Yes |
| Program folder | Tauri's per-user folder under `%LOCALAPPDATA%` (`T3Lab Harness`) **[VERIFY exact path]** | `C:\Program Files\T3Lab Harness\` (Tauri's WiX template: `ProgramFiles64Folder`, `InstallScope="perMachine"`) |
| Revit / AutoCAD add-ins | Not in either installer: from their own repositories, on the user's click in the app (section 4) | Same |
| Updates | In the app (Settings → About and updates) | **Off in the app.** IT deploys each new MSI (section 3) |
| Where to get it | The GitHub Release page (`T3Lab-Harness-<version>-setup-win-x64.exe`), or `install.ps1` (section 2a) | The `T3Lab-Harness-<version>-win-x64.msi` file of a **stable** GitHub Release, made by `release.yml` (docs/release.md, "GitHub Releases"). There is no stable release yet, so there is no MSI to download from one yet; a beta has none |

Both ship the same files: the app, a pinned Node runtime, the Core, the `t3lab` CLI, `uv`, the
knowledge worker sources and the web app. The Revit and AutoCAD add-ins are not included. User data is always per user, in
`%LOCALAPPDATA%\T3Lab\Harness\data\`, also with the MSI. Secrets stay in each user's Windows
Credential Manager.

Two caches sit in that data folder. `cache\v8\` is the Core's compile cache: the next start is faster. `pdf-text\` holds the PDF text of drawing sets: at most 1 GB, the least recently used files go first. Deleting the data folder removes both. They can be deleted at any time; the app makes them again.

The speed settings are environment variables, read from the environment the app starts in. They are optional:

| Variable | Effect |
|---|---|
| `T3_NO_COMPILE_CACHE=1` | Turns off the compile cache (`cache\v8\` is not used). |
| `T3_ORT_THREADS=<n>` | Threads for the knowledge worker's embedding and OCR (both). |
| `T3_EMBED_THREADS=<n>`, `T3_OCR_THREADS=<n>` | Threads for embedding only, or OCR only. They win over `T3_ORT_THREADS`. |

Without them, each uses half of the physical cores, at least 1 and at most 4. A value below 1, or one that is not a number, is ignored.

### 2a. Per-user silent install without the MSI

The per-user installer needs no admin rights. It installs into the account of the user who runs it, so each
user gets their own copy. Two ways:

```bat
:: the installer itself, silent, for the user who runs it (NSIS, installMode currentUser)
"T3Lab-Harness-0.2.1-beta.4-setup-win-x64.exe" /S
```

```powershell
# the install script: looks up the release, checks SHA-256 against SHA256SUMS.txt, runs /S
$env:T3LAB_VERSION = '0.2.1-beta.4'   # optional; unset = the newest stable release, else the newest beta
$env:T3LAB_NO_START = '1'             # optional: do not start the app at the end
irm https://harness.t3lab.space/install.ps1 | iex
```

- Without `T3LAB_VERSION` the script takes the newest stable release, or the newest beta while there is no
  stable one. It reads that from `https://harness.t3lab.space/release.json`.
- The script itself comes from `harness.t3lab.space`. It downloads from
  `github.com`, which redirects to `objects.githubusercontent.com` or `release-assets.githubusercontent.com`.
  Allow all of them in the proxy.
  It refuses to run a file when the release has no `SHA256SUMS.txt` line for it, and installs nothing when the
  hash differs.
- The installer's exit code is checked: a non-zero code stops the script with an error.
- To avoid the network at install time, copy the setup exe and `SHA256SUMS.txt` from the release, check the
  hash yourself, and run `/S` from your deployment tool.
- The per-user install updates itself in the app (section 3). Use `"updates": "off"` in the policy to stop that.
- Do not mix it with the MSI for the same user (section 2).

## 2. Silent install and uninstall (MSI)

```bat
:: install for all users, no UI, no restart, with a log
msiexec /i "T3Lab-Harness-0.2.0-win-x64.msi" /qn /norestart /l*v "%TEMP%\t3lab-install.log"

:: a newer MSI upgrades the old one in place (same UpgradeCode); same command
msiexec /i "T3Lab-Harness-0.3.0-win-x64.msi" /qn /norestart

:: uninstall (by file, or by product code from the registry)
msiexec /x "T3Lab-Harness-0.2.0-win-x64.msi" /qn /norestart
```

- The UpgradeCode is fixed in `apps/desktop/src-tauri/tauri.msi.conf.json`
  (`86de2881-5e83-4c5e-8f4e-ac802056b769`). Never change it, or Windows sees a different product.
- `INSTALLDIR` is the property for another folder (`msiexec /i … INSTALLDIR="D:\Apps\T3Lab Harness"`).
  Without it the MSI always installs into `C:\Program Files\T3Lab Harness`, also on a PC where
  someone used the per-user installer before: the MSI's own WiX template
  (`apps/desktop/src-tauri/wix/main.wxs`) does not reuse the per-user folder the way Tauri's
  default template does.
- The MSI is attached to each stable GitHub Release (none exists yet). The release workflow does not test-install it; nobody has
  installed it on a real company PC yet **[VERIFY]**.
- Do not install the per-user installer and the MSI on the same PC for the same user: they are
  two separate apps for Windows.
- Intune / SCCM / GPO: deploy the `.msi` as a line-of-business app with the command above. Deploy
  `policy.json` (section 5) with the same package or a separate file copy.

## 3. Updates with the MSI

The MSI build has no update address (the MSI overlay empties `plugins.updater.endpoints`), so the
app says "Updates are off" and never runs the per-user updater over a per-machine install.
IT deploys each new MSI. To also say it in the policy, set `"updates": "off"` (section 5).

With the per-user installer (section 2a), the app checks for updates at start and once a day, downloads them in the
background, and shows **Restart to update** when a version is ready. Users can turn the switch off in Settings → About and
updates. To stop all of it for every user, set `"updates": "off"` in the policy: then the app makes no check, download
or install, and its check button is disabled.

The offline pack (`…-offline-win-x64.zip`; `release.yml` does not build it today, docs/release.md) can still copy the knowledge worker files (OCR,
embeddings) for each user; its installer part is refused when updates are off.

## 4. Revit and AutoCAD add-ins

The add-ins live in [thanhtranarch/t3lab_mcp](https://github.com/thanhtranarch/t3lab_mcp). Neither installer
contains them. Install takes the **newest release** of that repository, checked against the SHA-256
GitHub publishes for it. Each T3Lab Harness version also carries a known release of each in
`packages/protocol/src/addins.lock.json` (tag, asset, SHA-256): the **fallback**, installed when
GitHub cannot be reached, when the policy turns update checks off (`updates: "off"`), when GitHub
publishes no checksum for the newest release, or when you put its zip on the PC (point 2). Every
install is logged in `data\hosts\installs.jsonl` with `newest` or `fallback`, the tag and the SHA-256.

1. **Each user, in the app** (no admin rights): Connections → Apps & MCP → Design apps → **Install**.
   Only on that click the Core asks `api.github.com` for the newest release and downloads its asset
   over HTTPS from `github.com` (redirected to `release-assets.githubusercontent.com` /
   `objects.githubusercontent.com`), refuses it unless its SHA-256 matches GitHub's published digest
   (the fallback: the lock), refuses a release whose manifest declares a wire protocol this version
   does not speak, checks the zip and runs the add-in's own installer for that user:
   Revit's `install.ps1 -NoClients` (per user: `%APPDATA%\T3LabRevit` and
   `%APPDATA%\Autodesk\Revit\Addins\<year>\T3LabRevit.addin`); AutoCAD's bundle is copied to
   `%APPDATA%\Autodesk\ApplicationPlugins\T3LabCAD.bundle`. Revit's installer itself may download the
   embeddable Python from `www.python.org` when no Python 3.8+ is on the PC **[VERIFY]**.
2. **PCs without internet:** copy the fallback zips (same file names, e.g. `T3LabRevitMCP.zip`) to each
   user's `%LOCALAPPDATA%\T3Lab\Harness\data\hosts\downloads\<tag>\` (the tag from
   `addins.lock.json`, e.g. `v1.0.0`); Install uses that file when its SHA-256 matches, without the
   network (it does not ask GitHub then). To keep a whole office on one known release, set
   `updates: "off"` in the policy: Install then always takes the fallback. For Revit without internet, also make sure Python 3.8+ is installed.
3. **Per machine, by IT:** use each add-in's own installer and documentation (for Revit,
   `install.ps1 -Source <zip>`; for AutoCAD, the bundle can go to the all-users
   `%ProgramData%\Autodesk\ApplicationPlugins` **[VERIFY]**). Do not let users also install it per
   user (Revit would show a duplicate add-in).

**Policy:** the existing `mcpCatalog` field also decides this. `"off"` turns the Install button off
for both; a list allows only the ids it names: `t3lab-revit-mcp` (Revit), `t3lab-autocad` (AutoCAD).
Check and Remove always work. The catalogue also lists `t3lab-sketchup` (SketchUp),
`t3lab-archicad` (Archicad) and `t3lab-tekla` (Tekla Structures); each row shows that server's own
installer (no admin rights). Name them in the list to allow them.

**Network:** the add-ins answer only on `127.0.0.1` (Revit 48910–48918, AutoCAD 48900–48908; the Tekla agent 48930–48938). The
proxy and TLS notes of section 7 apply to the download.

Add-ins installed by earlier T3Lab Harness versions (`T3Lab.Revit.addin` and a `T3Lab` folder per
Revit year, `T3Lab.AutoCAD.bundle`, also per-machine copies made with the old `install.mjs layout`)
are not removed by an update: remove them by hand or with your deployment tool.

## 5. The policy file

One JSON file, read by the Core at start and **again whenever it changes** (no restart needed):

| Where | Who wins |
|---|---|
| `%ProgramData%\T3Lab\policy.json` (machine-wide; normally `C:\ProgramData\T3Lab\policy.json`) | Always, when the file exists |
| `%LOCALAPPDATA%\T3Lab\Harness\data\policy.json` (per user, the older hook) | Only when there is no machine file |

Give users read access only (the default for new files under `C:\ProgramData` lets users read;
restrict write to Administrators). `T3_POLICY_FILE` replaces the machine path in tests and
development only; the installed app ignores it.

**A broken file fails closed.** Invalid JSON, an unknown field (a typo such as `remoteClient`) or
a wrong value turns **everything the policy can turn off off** and sets the mode to Read-only,
until the file is fixed. The app shows "The policy file has an error" and the reason in Settings.
The `contact` text, a valid `proxy` and valid sign-in app ids are kept (the two Microsoft
fields only when both are valid). Check a file before you deploy it: start the app on
one PC and open Settings → General → *Managed by your organization*.

### Changing the file while the app runs

The Core watches both files (the folder, with a 0.5 s pause so a half-written file is not read)
and also compares them every 10 seconds, because change notices are not reliable on some network
shares. A new, changed, removed or broken file is applied at once, logged in `core.log`
("The IT policy changed (…): the changed fields") and pushed to the open app, so Settings and
Connections update without a restart. What happens per field:

| Field | Turned off (or narrowed) while running | Allowed again while running |
|---|---|---|
| `maxMode` | The new cap applies to the next tool call; a chat's own looser mode is capped | The cap goes away |
| `autoApprove` | `"off"`: chats in Auto run as Accept edits from the next tool call | Chats set to Auto use it again |
| `remoteClients` | Open phone connections are cut, the Wi-Fi/LAN listener stops, tokens are refused | Pairing works again; the Wi-Fi/LAN listener comes back if the user had it on |
| `lanListener` | The Wi-Fi/LAN listener stops | The listener comes back if the user had it on |
| `externalAgents` | Sessions of agents no longer allowed end (a running turn is cancelled); they show as managed | They can be used again |
| `cliAccess` | `core.json` is removed and open CLI connections are cut | `core.json` is written again (when CLI access was asked for) |
| `extensions` | mcp.json and Extensions servers stop (their settings stay) | mcp.json and `extensions.json` are read again and their servers start |
| `userTools` | Builder tools are no longer offered to agents and cannot be saved or tested (they stay saved) | They are offered again |
| `codeMode` | The next CLI mode message runs its tools directly, without scripts | Scripts are used again (if the user's setting is on) |
| `mcpCatalog` | Saved catalogue connections not allowed stop (they stay saved) | They start again |
| `cloudProviders` | Accounts not allowed are dropped from the list | They come back |
| `cloudFallback` | Cloud targets are skipped from the next request | Allowed again |
| `updates` | Read by the app at every update check | Same |
| `a2aPublish` | Running tasks of A2A callers stop; the Agent Card and every call get HTTP 403 | Published agents answer again if the user's switch is on |
| `webConnector` | The web connector's listener closes at once, waiting sign-ins and writes are denied, every `webConnector.*` call except `status` is refused, no Funnel is started for it | The listener opens again if the user's switch is on (connections and tokens were kept) |
| `proxy` | Applied at once (section 7) | Settings → Network is the user's again |
| `teamSync` | Team sync stops (with `"follow"`: this PC no longer writes to the folder) | It runs again if the user had it on |
| `teamFolder` | The next sync uses the folder the policy names | The user's own folder is used again |
| `teamsPosts` | Posts to Microsoft Teams and saving webhook URLs are refused from the next click | Allowed again (saved URLs were kept) |
| `assistant`, `assistantSources`, `assistantCloud`, `assistantPush` | Read at every scan, item and call: nothing more is read, stored or pushed from the next one | Allowed again |
| `localModel`, `modelPacks`, `modelPackSource` | From the next click in Settings → Local model (a download that already runs is not stopped: pause or remove it there) | Allowed again |
| `microsoftClientId`, `microsoftTenant`, `apsClientId` | Set or changed: a sign-in that waits in the browser with another app or tenant ends. A sign-in made with another app or tenant is no longer used; the panel says to sign in again | Removed: the user's own saved ids are used again, and a sign-in made with them works again if the user did not sign in anew meanwhile |
| `desktopControl` | A running desktop control session ends at once and agents no longer get its tools (the user's setting stays) | The tools come back if the user had it on |
| `features` | Each function set to `"off"` is refused from the next call, with its background work stopped where it has some; its switch is locked | The user's own switch decides again |
| `teamsInbound` | Questions from Teams get HTTP 404 at once (as an unknown path) and saving an outgoing-webhook key is refused | Answered again for projects whose key is still saved |

A request to a model that is already streaming finishes. Programs that are already running
(extension servers, external agents, the knowledge worker) keep the proxy settings they started
with until they restart.

A missing field means "the user decides". `"on"` is the same as a missing field.

### Fields

| Field | Values | What it does |
|---|---|---|
| `version` | `1` | Optional. |
| `contact` | text, ≤ 500 characters | Shown to users next to every managed setting ("Questions: …"). |
| `maxMode` | `"auto"`, `"accept-edits"`, `"ask"`, `"read-only"` | The loosest permission mode a chat may use, from loosest to strictest: `"auto"` > `"accept-edits"` > `"ask"` > `"read-only"`. Users pick only between *Auto* (the default) and *Accept edits*. `"accept-edits"` forbids *Auto*. `"ask"` and `"read-only"` are stricter levels that only this field can set: with `"ask"` every call that is not a read asks; with `"read-only"` every tool that writes, runs or uses the network is denied. Then every chat runs at that level, and the mode chip in the composer shows it locked, with a tooltip that names the policy file. The old values `"auto-approve"` and `"auto-writes"` are still read, as `"auto"`. |
| `autoApprove` | `"on"`, `"off"` | `"off"`: no chat can use *Auto* (Vietnamese *Tự động*); every chat is capped at *Accept edits*, also chats and projects that had Auto, and Auto shows as managed. `maxMode` still applies. In Auto every tool runs without asking, except deletes, Sync with Central, saving over a model file, Purge and the tools of an MCP server marked untrusted. In Accept edits reads and edits run (project file writes, changes to the open Revit or AutoCAD document, change sets); commands and code, the network, file writes outside the project, file-level Revit / AutoCAD tools, unannotated MCP tools and the calls Auto asks about ask. Protected files (`.git`, `.claude`, `mcp.json`, `policy.json`, model files …) are never written in either mode. |
| `remoteClients` | `"on"`, `"off"` | `"off"`: no phone pairing, devices paired before are refused, no Wi-Fi/LAN listener, no `tailscale serve` from the app. |
| `lanListener` | `"on"`, `"off"` | `"off"`: no Wi-Fi/LAN listener (no Windows Firewall prompt); phones may still use Tailscale. |
| `a2aPublish` | `"on"`, `"off"` | `"off"`: no Harness agent is published over A2A to other computers or programs (Connections → AI services → Agents → Publish agents (A2A), shown when Remote agents (A2A) is on in Settings → Features): the switch is refused, no Agent Card is served and every call gets HTTP 403. With `remoteClients` or `lanListener` off, published agents are reachable from this PC only. |
| `webConnector` | `"on"`, `"off"` | `"off"`: no web connector (Connections → Desktop remote), so claude.ai, ChatGPT and Gemini cannot call this PC's tools. The listener on `127.0.0.1:47383` is never opened, the switch and the public-address helpers (Tailscale Funnel) are refused, stored connections are refused, and sign-ins and writes that wait are denied. It is **separate from `remoteClients`**: `remoteClients: "off"` does not turn the connector off, and the other way round. Without the field the connector is allowed, but it is still off until the user turns it on, accepts the notice, sets a public address and presses Allow for each website. `maxMode` caps it too: with `"read-only"` a website can only read, and `"ask"` lets it stage changes that still need Allow once at the PC and Apply. See "Web connector" below. |
| `schedules` | `"on"`, `"off"` | `"off"`: no scheduled check runs, neither on its timer nor with *Run now*; each due time is recorded as skipped (`disabled_by_policy`). Schedules can still be listed and edited. The app does not stay in the tray for schedules. |
| `externalAgents` | `"on"`, `"off"`, or a list of agent ids | External agents (Codex, Claude Code, ACP and process agents). A list allows only those ids, e.g. `["codex"]`. Others show as managed, cannot be turned on, never start and are never delegated to. The built-in Assistant always works. |
| `cliAccess` | `"on"`, `"off"` | `"off"`: the `t3lab` CLI cannot reach the Core: no `core.json`, the CLI token is refused, agents get neither the token nor the CLI on their PATH. |
| `extensions` | `"on"`, `"off"` | `"off"`: no MCP servers added in the app (Connections → Apps & MCP → MCP servers) and no servers from `mcp.json`. Saved ones are not started. |
| `desktopControl` | `"on"`, `"off"` | Desktop control (Settings → Desktop control): agents see the screen and, in Live, use the mouse and keyboard. `"off"`: no agent gets its tools and it cannot be turned on. It is off for every user until they turn it on, and every session asks. See [desktop-control.md](user/desktop-control.md). |
| `userTools` | `"on"`, `"off"` | `"off"`: no Builder tools (HTTP and script tools made in the app): none are offered to agents, and none can be saved, tested or turned on. |
| `codeMode` | `"on"`, `"off"` | `"off"`: CLI mode never runs the Assistant's tools from scripts (Code Mode); the Settings switch shows as managed. Scripts run in the Core's QuickJS interpreter, with no files, network or processes, and every tool call they make is checked like a direct call. |
| `mcpCatalog` | `"on"`, `"off"`, or a list of catalogue ids | The built-in MCP catalogue. A list, e.g. `["t3lab-revit-mcp", "t3lab-autocad"]` (also `t3lab-sketchup`, `t3lab-archicad`, `t3lab-tekla`), allows only those to be installed or connected; connections saved before are not started. The same ids decide the one-click install of the Revit and AutoCAD add-ins (section 4). |
| `cloudProviders` | `"on"`, `"off"`, or a list | Cloud model accounts, by kind (`anthropic`, `openai`, `gemini`, `bedrock`, `vertex`, `azure`, `openai-compatible`, `ollama`, `chatgpt-plan`) or by account id. `chatgpt-plan` is "Sign in with ChatGPT" (a person's ChatGPT plan); allowing `openai` does not allow it. Servers on this PC or the office network and the offline mock are never limited. Accounts not allowed are not loaded; adding one is refused. |
| `cloudFallback` | `"on"`, `"off"` | `"off"`: a request never falls back to a cloud account when a local server fails. `cloudProviders: "off"` implies it. |
| `updates` | `"on"`, `"off"`, `"stable"`, `"beta"` | `"off"`: no update checks (also not the check at start or the daily one), downloads or installs in the app; the Update automatically switch and Check for updates are disabled. `"stable"` / `"beta"`: only that channel; the channel switch is locked. Enforced by the Shell. |
| `proxy` | an object (section 7) | The proxy and certificates for every user: `{"mode": "system"}` or `{"mode": "manual", "url": "http://proxy.example.com:8080", "noProxy": ["*.corp.example"]}`, plus optional `"caFile"` (a PEM file) and `"systemCa": true`. Settings → Network is then managed. |
| `teamSync` | `"on"`, `"off"`, `"follow"` | Team sync through a shared folder (Settings → Team). `"off"`: it cannot be turned on and never runs. `"follow"`: PCs may take the team's items but never write to the folder. |
| `teamFolder` | a full path, ≤ 1000 characters | The only team folder, e.g. `"\\\\fileserver\\bim\\T3Lab team"` (JSON escapes each backslash). Users cannot change it; they still turn sync on themselves. |
| `teamsPosts` | `"on"`, `"off"` | `"off"`: no issue report or run summary is posted to a Microsoft Teams channel, and no webhook URL can be saved (Connections → Teams). With it on, a post is the user's click after a preview (posts without a click: `teamsAutoPost`), and only `https` Workflows URLs on `*.environment.api.powerplatform.com` or `*.logic.azure.com` are accepted. |
| `teamsAutoPost` | `"on"`, `"off"` | `"off"`: nothing is posted to Teams without a click (scheduled-run results, approval cards), even where a schedule or project turned it on. Those switches are off until the user turns them on. `teamsPosts: "off"` also stops it. |
| `teamsInbound` | `"on"`, `"off"` | `"off"`: no question from a Teams channel is answered. A team's outgoing webhook calls `POST /teams/outgoing` on the web connector's listener (`127.0.0.1:47383`, through the user's tunnel); with this off it gets HTTP 404 like an unknown path, and no outgoing-webhook key can be saved (Connections → Teams → Questions from Teams). Without the field a project still answers only once the user saved its key. `teamsPosts: "off"` and `webConnector: "off"` also stop it. Answers are read-only (read tools only; the chat counts as a read-only remote caller) and are posted through the project's Workflows URL. The key is kept in the OS keychain as `T3_TEAMS_OUT_<PROJECT>`; `teams.json` holds the project id only. See [Ask a project from a Teams channel](user/teams-questions.md). |
| `agentTeams` | `"on"`, `"off"` | Agent teams (Builder → Team). `"off"`: no team can be saved or made from a template (the Core refuses both). On the Team tab, New team, From template…, Save team and Remove team are off and the managed note shows; saved teams stay readable. Team chats stop under this switch too (Start chat is refused). Planning with a team stops too: starting a plan and accepting one are refused. Reading plans and `planner.control` still work; a running plan fails before its next step, and its Retry is off for that reason, so the user stops it and plans again. A broken policy file turns it off. `"on"` is the same as a missing field. See [agent teams](user/agent-teams.md). |
| `agentTeamMaxParallel` | integer, 1 to 6 | The most members of a team the lead may give work to at the same time. It caps the team's own "Members working at once" setting. The Core enforces it in every team chat. A missing field means the team's own setting (default 4). |
| `packUpdates` | `on` / `off` / `auto` | Knowledge pack updates without an app release (Settings > Knowledge packs). `off`: no check, no download. `on` (also a missing field): the user checks and applies with a click. `auto`: the user may let new pack versions apply by themselves. A broken policy file counts as `off`. |
| `packFeed` | text | The only pack update feed allowed (an https address or a full path). The user cannot set another. |
| `assistant` | `"on"`, `"off"` | The project assistant (Today, the zone map, the assistant's cards in the Inbox). `"off"`: no source is read, no card is made, scans do nothing, Today is hidden and Settings → Assistant shows as managed. Cards already made stay in the database until the user deletes what was read. A broken policy file turns it off. |
| `assistantSources` | `"on"`, `"off"`, or a list of source ids | What the assistant may read: `folder`, `issue`, `check`, `changeset`, `outlook`, `teams`, `zalo`, `whatsapp`, `acc`, `revizto`, `planner`, `excel`, `manual`, `mcp`, `transcript`. A list allows only those, e.g. `["folder", "issue", "outlook"]`; items from other sources are dropped before they are stored, and turning Outlook on for a project is refused. |
| `assistantCloud` | `"on"`, `"off"` | `"off"`: the assistant never sends source text to a cloud model; its own sorting runs on this PC (the default). The user's switch is off until they turn it on. |
| `assistantPush` | `"on"`, `"off"` | `"off"`: no Web Push to paired phones (the morning count and new-card counts). Push payloads carry counts only, never project text, and the push key is made and kept on this PC. |
| `localModel` | `"on"`, `"off"` | The free local model (Settings → Local model and the first run's "AI" step). `"off"`: no pack can be downloaded or imported, no Ollama model can be pulled from the app, and the first-run choice is hidden. Models already on the PC and local servers the user added are not removed. A broken policy file counts as `"off"` (and `modelPacks` `"off"`, `modelPackSource` `"share"`). |
| `modelPacks` | `"on"`, `"off"`, or a list of pack ids | Which model packs may be installed, by the pack id in `model-packs.json` (e.g. `["starter"]`). Packs not allowed show as "not allowed by your organization" and are skipped on import. |
| `modelPackSource` | `"internet"`, `"share"` | Where packs may come from. `"share"`: never from the Internet (no pack list check, no download, no Ollama pull from the app); the user imports from a folder, a zip or the Team sync folder (`teamFolder`). Every imported file is checked against the SHA-256 in `model-packs.json` before it is used. |
| `microsoftClientId` | a GUID | The Application (client) ID of your company's Entra app (see [Microsoft 365](user/microsoft-365.md)). Every user signs in with it and is not asked for one. See "Sign-in app ids" below. |
| `microsoftTenant` | a tenant id (GUID), a domain such as `"contoso.com"`, or `"organizations"` | The Entra tenant of that sign-in. Set it together with `microsoftClientId`: without it the user's own tenant setting is used (`organizations` unless they changed it), which an app limited to one directory does not accept. |
| `features` | an object of feature ids, each `"on"` or `"off"` | Turns off functions that have no field of their own. See "Features" below. |
| `apsClientId` | 8 to 200 letters, digits, `-` and `_` | The Client ID of your company's APS app, for the Autodesk Docs sign-in. Every user signs in with it and is not asked for one. |

A pack with `"kind": "rerank"` is the built-in reranker for knowledge search (rerank mode "Built-in reranker on this PC"). Its folder needs an XLM-RoBERTa style cross-encoder in ONNX (`model.onnx`, or the only `*.onnx`) and its SentencePiece model (`sentencepiece.bpe.model`, or the only `*.model`); the knowledge worker runs it on the CPU.

Example (a design office with local models only; agents edit, but ask before commands and the network):

```json
{
  "version": 1,
  "contact": "IT helpdesk, ext. 1234, it@example.com",
  "maxMode": "accept-edits",
  "remoteClients": "off",
  "externalAgents": ["codex"],
  "cliAccess": "off",
  "extensions": "off",
  "userTools": "off",
  "mcpCatalog": ["t3lab-revit-mcp", "t3lab-autocad"],
  "cloudProviders": "off",
  "updates": "off"
}
```

### Features

Every function on **Settings → Features** ([user guide](user/features.md)) can be turned off by the
policy, and its switch is then locked. A function with a field of its own uses that field (see Fields
above). Every other one is a key of the `features` object, with the value `"on"` or `"off"`:

```json
{ "features": { "batch": "off", "assistant.team": "off" } }
```

- An unknown id, or an id that has its own field, is a broken file: everything is turned off.
- A part is also off when its parent is off (`assistant` for `assistant.*`, `artifacts` for `artifactScripts`).
- `"learning"`: no run is reviewed; only reading the learning settings answers.
- A version from before `features` sees it as an unknown field and turns off everything the policy can
  turn off. Add it once every PC has a version that knows it.

| Feature id | Policy field |
|---|---|
| `assistant` | `assistant` |
| `assistant.brief` | `features.assistant.brief` |
| `assistant.calendar` | `features.assistant.calendar` |
| `assistant.team` | `features.assistant.team` |
| `assistant.week` | `features.assistant.week` |
| `assistant.quickAdd` | `features.assistant.quickAdd` |
| `assistant.helpers` | `features.assistant.helpers` |
| `assistant.ask` | `features.assistant.ask` |
| `assistant.updates` | `features.assistant.updates` |
| `assistant.closeAtSource` | `features.assistant.closeAtSource` |
| `assistant.chatTasks` | `features.assistant.chatTasks` |
| `assistant.replyDraft` | `features.assistant.replyDraft` |
| `assistant.inboxCards` | `features.assistant.inboxCards` |
| `assistant.phoneToday` | `features.assistant.phoneToday` |
| `assistant.push` | `assistantPush` |
| `assistant.source.folder` | `assistantSources` |
| `assistant.source.issue` | `assistantSources` |
| `assistant.source.check` | `assistantSources` |
| `assistant.source.changeset` | `assistantSources` |
| `assistant.source.outlook` | `assistantSources` |
| `assistant.source.teams` | `assistantSources` |
| `assistant.source.planner` | `assistantSources` |
| `assistant.source.acc` | `assistantSources` |
| `assistant.source.mcp` | `assistantSources` |
| `assistant.source.excel` | `assistantSources` |
| `assistant.source.zalo` | `assistantSources` |
| `assistant.source.whatsapp` | `assistantSources` |
| `assistant.source.manual` | `assistantSources` |
| `assistant.source.transcript` | `assistantSources` |
| `schedules` | `schedules` |
| `learning` | `features.learning` |
| `batch` | `features.batch` |
| `agentTeams` | `agentTeams` |
| `externalAgents` | `externalAgents` |
| `desktopControl` | `desktopControl` |
| `userTools` | `userTools` |
| `codeMode` | `codeMode` |
| `webConnector` | `webConnector` |
| `phones` | `remoteClients` |
| `teamSync` | `teamSync` |
| `teamsPosts` | `teamsPosts` |
| `cli` | `cliAccess` |
| `localModel` | `localModel` |
| `knowledgePacks` | `features.knowledgePacks` |
| `artifacts` | `features.artifacts` |
| `artifactScripts` | `features.artifactScripts` |
| `a2a` | `features.a2a` |
| `groupChat` | `features.groupChat` |
| `router` | `features.router` |
| `vectorMap` | `features.vectorMap` |

### Sign-in app ids (Microsoft 365, Autodesk)

```json
{
  "microsoftClientId": "00000000-0000-0000-0000-000000000000",
  "microsoftTenant": "contoso.com",
  "apsClientId": "YourApsAppClientId"
}
```

- **These are public ids, not secrets.** Both sign-ins use PKCE without a secret. Never put a client
  secret, key, token or password in the policy file: every user of the PC can read it, there is no
  field for one, and an unknown field locks the whole file.
- **The policy wins, field by field**, as with `proxy` and `teamFolder`. The user's own saved id is
  not used and cannot be changed while the policy sets that field, but it is not deleted: it is used
  again when the field is removed.
- **Nobody is signed in or out by the file.** Each user still presses Sign in. A sign-in belongs to
  the app and tenant it was made with. When the policy names others, the app keeps the old sign-in
  unused in the user's keychain, sends nothing with it, and asks the user to sign in again (which
  replaces it). If the file goes back, the old sign-in works again. Setting `microsoftTenant` to the
  tenant id (GUID) of the account that is signed in, with the same client id, needs no new sign-in;
  naming that tenant by its domain does.
- **Phone pairing with the Microsoft account** needs a sign-in that is in use. After a change it is off
  until the user signs in again, and a phone that was pairing at that moment is refused.
- **Other fields still win.** These ids turn nothing on: `assistant`, `assistantSources` and
  `remoteClients` limit Outlook, Teams, ACC and phones as before. No field turns the Microsoft or
  Autodesk sign-in itself off; leaving the ids out does not stop users from typing their own.
- **The APS app** must have the callback URL `http://127.0.0.1:47390/aps/callback`. The port is still the
  user's setting (Edit on the Autodesk Docs row), so a user who changed it needs that URL on the app too.
- **Update the app first.** A version from before these fields sees them as unknown fields and turns off
  everything the policy can turn off. Add them once every PC has a version that knows them.

### Web connector (claude.ai, ChatGPT, Gemini)

Connections → Desktop remote lets a chat website call tools of one project on a user's PC. It is the
one feature that accepts calls **from the internet**, so decide on it on purpose. User guide:
[docs/user/web-chats.md](user/web-chats.md); design: docs/architecture.md 9.9.

- **Off unless the user turns it on.** Nothing listens until the user ticks the notice and turns
  the switch on. Then a loopback listener opens on `127.0.0.1:47383` (never `0.0.0.0`). It is
  reachable from outside only through a tunnel or reverse proxy that the user or IT sets up
  (Tailscale Funnel, Cloudflare Tunnel, a company proxy) with a public `https` address on
  port 443. The app runs `tailscale funnel` only when the user presses the button.
- **The policy field is `webConnector`** (`"off"` = closed, see the Fields table). It is separate
  from `remoteClients` (the phone) and `a2aPublish`: they are different doors. To block it for
  good in a company, set `"webConnector": "off"`. Also block the tunnel software if you do not
  want users to be able to try it.
- **Who may connect:** only a website the user lets in. A new connection needs "Accept new
  connections" (on for 15 minutes at most, off again after a restart) and **Allow** at the PC
  with a code that matches the browser page. A paired phone or the CLI cannot allow. Sign-in
  uses OAuth with PKCE. Access tokens last 1 hour, refresh tokens 30 days and rotate; an unused
  connection is revoked after 30 days; Revoke at the PC stops a connection at once.
- **What a website can use:** the tool sets the user ticked, for one chosen project:
  knowledge search, drawings and PDF, Excel read, clash list (default on), and project files and
  Revit read (off by default). Never the Hub, commands, network tools, Builder tools or skills.
  Every call goes through the normal permission engine and the secret masker, and is recorded in
  a chat "Web · <connection name>" and in `web_audit` (never the arguments or the result text,
  last 5,000 rows).
- **Limits per connection:** 60 calls a minute, 2 at once, results cut at 100,000 characters,
  2,000,000 characters a day (the user may change it). Requests without a token: 30 a minute per
  address and 300 in all.
- **Modes:** Read-only by default. **Ask** can stage changes: each one waits for Allow once at the
  PC (or a paired phone with the approve scope), goes into a change set, and changes nothing until
  someone presses Apply at the PC. The website has no tool to apply or discard. `maxMode:
  "read-only"` keeps every website read-only. A website never gets Auto or Accept edits: the
  connector's own modes stay Read-only and Ask.
- **Optional address filter:** the user may take calls through the public address only from
  OpenAI's published addresses (for ChatGPT alone). It needs a tunnel that passes the caller's
  address and blocks other websites, so it is off by default. It downloads OpenAI's list from
  `openai.com`.
- **Network calls from the connector:** the website calls in. The PC calls out only for the
  optional address list (`openai.com`), for OAuth client information documents on `claude.ai` and
  `chatgpt.com` (for ChatGPT and Claude sign-in), and for the self-test of the user's own public
  address. The address list and the self-test use the Core's global fetch (so its proxy settings,
  section 7, apply **[VERIFY]**). The sign-in documents are fetched **directly, without the proxy**,
  and only after the address was checked to be public: a PC that can reach `claude.ai` and
  `chatgpt.com` only through a proxy cannot use that sign-in way.
- **Data:** the results of the tools go to the website's company and stay in that chat. A company
  that must not allow this should set `webConnector: "off"`.
- **Not tested with real accounts yet:** claude.ai, ChatGPT and Gemini sign-in and calls through a
  real tunnel have not been tried (only automated tests with fake clients). Try it on one PC
  first **[VERIFY]**.

Where it is enforced: the Core (`apps/core/src/policy/policy.ts`, the file watcher in
`apps/core/src/policy/watch.ts`, RPC dispatch in `apps/core/src/api/server.ts`, the agent
registry, provider registry, fallback, MCP catalogue, extensions, the phone routes, the network
settings in `apps/core/src/net/` and team sync in `apps/core/src/team/sync.ts`) and the Shell for
`updates` and the updater's proxy (`apps/desktop/src-tauri/src/policy.rs`, `netcfg.rs`).
The UI only shows it (`policy.get`, UI token only). Refusals read "Turned off by your
organization's policy."

**What the policy is not:** a lock against a user who is a local administrator, or who can change
the program's environment or files. With the per-user installer the user owns the program
folder. Use the MSI in `C:\Program Files` plus AppLocker / WDAC (section 6) where that matters.

## 5a. Approve T3Lab Harness in one step (Microsoft 365)

Users press **Connect** in T3Lab Harness and sign in with their company account. If the company has
not approved T3Lab Harness yet, Microsoft refuses the sources and the app shows an **Ask IT** card: the
user copies one link, or a ready message with the link, and sends it to IT. Each company needs this
approval once. After it, the user presses **Check again**.

**Status (2026-12-24): the app side is built and tested against a stand-in for Microsoft's sign-in
only.** T3Lab's own app is not registered in Microsoft Entra yet, so a build has no T3Lab app id; with a
company's own app (section 5, `microsoftClientId`) the link carries that app's id. Whether the link
works for T3Lab Harness, and whether it creates the app's service principal by itself, is
**[UNVERIFIED]** until a test on a real company tenant. The link approves the permissions listed on the
app registration.

- **Who approves:** a Global Administrator of the company, once. Free.
- **The link** (same form as Claude's Microsoft 365 connector):

  ```
  https://login.microsoftonline.com/<tenant id>/adminconsent?client_id=<T3Lab Harness app id>
  ```

  `<tenant id>` is the company's Microsoft tenant id (a GUID). The app builds the link from it after the
  user's first sign-in. A successful approval shows `admin_consent=True` **[UNVERIFIED for T3Lab Harness]**.

### Permissions

All Microsoft permissions are **read-only**. None of them sends, changes, creates or deletes anything in
Microsoft 365.

| Permission | What T3Lab Harness uses it for | Needs admin approval? |
|---|---|---|
| `openid`, `profile`, `offline_access` | Basic sign-in, and staying signed in | No |
| `User.Read` | Basic sign-in | No |
| `Team.ReadBasic.All`, `Channel.ReadBasic.All` | Lists the user's teams and channels | No, once T3Lab Harness is publisher verified. Until then, admin approval |
| `Mail.Read` | Reads Outlook mail | Yes, once per company |
| `Calendars.Read` | Reads Outlook calendar events (the next 14 days) | Yes, once per company |
| `Chat.Read` | Reads Teams chats | Yes, once per company |
| `Tasks.Read` | Reads Planner and To Do tasks | Yes, once per company |
| `ChannelMessage.Read.All` | Reads messages in Teams channels | Yes, once per company (Microsoft requires admin consent for this one) |

- **Not requested in this version:** `OnlineMeetings.Read` and `OnlineMeetingTranscript.Read.All` (Teams
  meetings and their transcripts). See "Meeting transcripts" below.
- "Yes, once per company" holds for a tenant on Microsoft's managed consent setting (the default for a
  new tenant). A tenant on the older setting "Allow user consent for apps" may let users approve these
  themselves; `ChannelMessage.Read.All` needs an admin in every tenant.
- **A new permission later needs a new approval.** Reconnecting does not add it. Every company's IT must
  approve again.
- **Personal Microsoft accounts** (Outlook.com) are not supported yet. Company accounts only.

### Limit it to one group

- Open the enterprise app for T3Lab Harness in the company's Entra admin centre, turn on
  **Assignment required**, and assign only the group that may use T3Lab Harness. **[UNVERIFIED]**: the
  menu path has not been checked on Microsoft's page.

### Revoke it

- To stop T3Lab Harness in the company, remove the approval in Entra (the enterprise app for T3Lab Harness).
  **[UNVERIFIED]**: the exact steps and what users then see have not been checked on Microsoft's page.
- IT can also keep its own Microsoft app for T3Lab Harness by setting `microsoftClientId` in the policy
  file (section 5). The policy id wins over T3Lab's built-in id.

### Meeting transcripts

- Transcripts are **not used** in this version.
- If they are added later, an admin must turn on Graph access to Teams meeting transcripts (a tenant
  switch). Until it is on, Microsoft answers with 403 `GraphAccessToTranscriptsDisabled`. Whether admin
  consent is also needed for `OnlineMeetingTranscript.Read.All` is **[UNVERIFIED]**.

### Tokens stay on the user's PC

- T3Lab Harness has no server for Microsoft 365. It holds no key and no secret.
- Sign-in is a public client with PKCE on a local address. The refresh token is stored in the OS keychain
  on the user's PC.
- Nothing is sent to a T3Lab server.

### Limits

- In a company on Microsoft's managed consent setting, no app can read mail, calendar, chats, tasks or
  meetings without an admin. One admin approval per company is the least IT has to do.
- Publisher verification of T3Lab Harness is planned. It would remove the admin step only for the team and
  channel lists, not for the other permissions. The verification steps are not done yet.

## 6. AppLocker, WDAC and Smart App Control

Programs the app runs:

| Program | Folder | Signed by |
|---|---|---|
| The app (`t3lab-harness.exe`) | MSI: `C:\Program Files\T3Lab Harness\`; per user: the `T3Lab Harness` folder under `%LOCALAPPDATA%` | Your T3Lab release certificate, when the release was signed (docs/release.md "Code signing"); unsigned otherwise |
| `node.exe` (Core, CLI) | `<program folder>\node\` | OpenJS Foundation (original Node.js signature) **[VERIFY]** |
| `uv.exe` (installs the knowledge worker) | `<program folder>\uv\` | As shipped by Astral **[VERIFY whether signed]** |
| Python and its packages (OCR, embeddings), MCP servers installed from the catalogue | `%LOCALAPPDATA%\T3Lab\Harness\data\runtimes\` | Downloaded on the user's click; mostly unsigned |
| External agents (Codex, Claude Code, …) | Wherever the user installed them | Their vendors |
| Revit / AutoCAD add-in DLLs, and `powershell.exe` running the Revit add-in's `install.ps1` | Section 4 folders; the installer runs from `…\data\hosts\tmp\` | As released by the add-in repositories (unsigned today) |

Rules to allow:

- **Publisher rule** for your T3Lab release certificate (the subject of the certificate you sign
  releases with) and for the OpenJS Foundation, or **path rules** for the program folder.
- With the MSI, `C:\Program Files\…` is already allowed by the default AppLocker rules; the
  per-user installer needs a rule for its folder under `%LOCALAPPDATA%`.
- OCR, embeddings and catalogue MCP servers need `%LOCALAPPDATA%\T3Lab\Harness\data\runtimes\*`.
  If you cannot allow that folder, those features stay off; chat, Revit, drawings and keyword
  search work without them.
- Smart App Control cannot be configured per app; unsigned downloads may be blocked there.

Vendor pages in the rest of this section were read on 2026-12-24. None of these rules or policies has been
tried on a Windows PC **[VERIFY]**.

### AppLocker: publisher rule for `node.exe`

The AppLocker default rules let standard users run programs from `Program Files` and `Windows` only, so a
per-user install, its `node\node.exe` included, is blocked
([default rules](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-applocker-default-rules)).

- **`node.exe`:** add a publisher rule made from the file itself, so the publisher name is not typed by hand:

  ```powershell
  Get-ChildItem '<program folder>\node\node.exe' | Get-AppLockerFileInformation |
    New-AppLockerPolicy -RuleType Publisher -User Everyone -Xml
  ```

  Check that the publisher in the result is the OpenJS Foundation **[VERIFY]**. A publisher rule that is not
  narrowed to a folder allows that signed `node.exe` from any folder, with any script.
- **Our files** (`t3lab-harness.exe`, the setup exe): a publisher rule only if the release is signed.
  Otherwise use hash rules, made again for each version, or deploy the MSI into `Program Files`.

### App Control (WDAC): managed installer

App Control blocks unsigned code unless a rule or a managed installer allows it. Deploy the app with a
managed installer (Intune, Configuration Manager). Microsoft says: "App Control, based on managed
installer, doesn't support applications that self-update"
([managed installer](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/design/configure-authorized-apps-deployed-with-a-managed-installer)).
Choose one:

1. **IT pushes every version** through the managed installer. Use the MSI (its in-app updates are off,
   section 3), or set `"updates": "off"` for the per-user installer.
2. **Keep the in-app updates:** add App Control rules that authorize the app, or also designate the program
   that does the update as a managed installer. Microsoft says the second works only "in some cases" and
   needs a review first. Whether it works for this app: **[UNVERIFIED]**.

Files that the app downloads later (`data\runtimes\`, the add-ins) do not come from the managed installer:
they need their own rules **[UNVERIFIED]**.

### PowerShell Constrained Language Mode

Under an App Control or AppLocker policy, PowerShell runs typed commands in Constrained Language Mode, which
blocks many .NET calls
([how App Control works with PowerShell](https://learn.microsoft.com/en-us/powershell/scripting/security/app-control/how-app-control-works)).
Expect `irm https://harness.t3lab.space/install.ps1 | iex` (section 2a) to fail there **[UNVERIFIED]**. Deploy
the MSI or the setup exe with your deployment tool instead. The Revit add-in's `install.ps1` is also a
PowerShell script: test it under your policy **[UNVERIFIED]**.

### Browser: let `harness.t3lab.space` reach this PC

The web page `https://harness.t3lab.space/app` talks to the Core on `127.0.0.1`. Browsers ask the user
before a website may do that. To allow it in advance for this one site, use these policies. Never use `*`.

**Edge** (registry, `HKLM` or `HKCU` under `SOFTWARE\Policies\Microsoft\Edge`; both are lists of strings):

| Policy | Edge version (Windows) | Source |
|---|---|---|
| `LocalNetworkAccessAllowedForUrls` | 140 and later | [Microsoft Learn](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/LocalNetworkAccessAllowedForUrls) |
| `LoopbackNetworkAllowedForUrls` | 146 and later | [Microsoft Learn](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/LoopbackNetworkAllowedForUrls) |

```bat
reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge\LocalNetworkAccessAllowedForUrls" /v 1 /t REG_SZ /d "https://harness.t3lab.space" /f
reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge\LoopbackNetworkAllowedForUrls" /v 1 /t REG_SZ /d "https://harness.t3lab.space" /f
```

If the list already has a value `1`, use the next free number. A matching `…BlockedForUrls` policy wins over
these.

**Chrome:** the same two policy names under `SOFTWARE\Policies\Google\Chrome` **[UNVERIFIED]** (no Google
policy page was read).

**Firefox:** the `LocalNetworkAccess` policy, `SkipDomains` (a domain, not a URL; Firefox 145 and later,
[policy reference](https://firefox-admin-docs.mozilla.org/reference/policies/localnetworkaccess/)). In
`policies.json`:

```json
{ "policies": { "LocalNetworkAccess": { "SkipDomains": ["harness.t3lab.space"] } } }
```

With Group Policy the same value is a string named `1` under
`Software\Policies\Mozilla\Firefox\LocalNetworkAccess\SkipDomains`. In which Firefox version users first see
the question ("beginning with Firefox 151"): **[UNVERIFIED]**.

## 7. Network, proxy and TLS inspection

- Nothing leaves the PC without a user action (docs/architecture.md 9.6). The list of calls is in
  Settings → Network → Network calls. There is no telemetry.
- The policy turns off the calls IT does not want: `cloudProviders`, `cloudFallback`,
  `updates`, `mcpCatalog`, `remoteClients`.
- Hosts the app may call when the user acts: the model providers you allow, the update host
  (`github.com`, the latest.json of this repository's releases; unless updates are off), the catalogue's pinned download URLs, the add-ins' newest-release
  check (`api.github.com`, unless updates are off) and release downloads (`github.com`,
  `release-assets.githubusercontent.com`, `objects.githubusercontent.com`),
  and Autodesk APS (`developer.api.autodesk.com`).

### Proxy

**Settings → Network** (per user), or the policy's `proxy` field (for every user; the page is then
managed and shows the values):

| Setting | What it does |
|---|---|
| System proxy (default) | `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` of the user's environment when set, else the static proxy of the Windows Internet settings (`ProxyEnable`, `ProxyServer`, `ProxyOverride` under `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`). |
| Manual proxy | One `http://` or `https://` proxy for every request, with a **no-proxy** list: `example.com` (also its subdomains), `.example.com`, `*.example.com`, `host:port`, or `*`. No address ranges (`10.0.0.0/8`): list the hosts. |
| Root certificate file | A PEM file with your TLS-inspection root (and intermediates). Trusted next to the built-in roots. |
| Trust this PC's certificates | Also trusts the Windows certificate store (where Group Policy puts your root). |

`localhost`, `127.0.0.1` and `::1` always go direct, so local model servers keep working. A
password in the proxy address is kept in the Windows Credential Manager (never in
`network.json`) and masked in logs and events; a password in the policy file is masked too, but
anyone who can read the file can read it. Only Basic proxy sign-in works: **a proxy that needs
Windows sign-in (NTLM or Kerberos) is not supported**, nor is a PAC script or WPAD (the app says
so when the Windows settings use one); give the app a proxy address that allows Basic or no
sign-in for the hosts in this section.

Where the settings apply (applied at once, without a restart):

| Part | How |
|---|---|
| The Core's own requests (model providers through the Anthropic SDK and plain `fetch` for OpenAI, Gemini, Vertex, Azure; APS; web pages for knowledge; the local embedding model download) | An undici dispatcher for all of Node's `fetch` (`setGlobalDispatcher`). Plain `http://` goes to the proxy as a normal request, `https://` through `CONNECT`. Checked with a local proxy in `apps/core/test/proxy.test.ts`. Node 22.23 does **not** read `HTTPS_PROXY` for `fetch` by itself (checked), which is why the Core does it. |
| Amazon Bedrock (AWS SDK, not `fetch`) | Its own HTTP agents that tunnel through the proxy and trust the same certificates. |
| Programs the Core starts (uv, npm/npx for catalogue installs, Python for OCR and embeddings, MCP servers, external agents) | Environment variables: `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` (and lower-case names off Windows), `NODE_USE_ENV_PROXY=1` (Node 22.21 and later use the proxy for `fetch`), and with a root certificate `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `REQUESTS_CA_BUNDLE`, all pointing to one bundle (built-in roots + this PC's store when asked + your file) in `data\network\ca-bundle.pem`. Programs already running get them after they restart. |
| The app's updater (Shell) | Uses the system proxy and the Windows certificate store by itself (reqwest with rustls-platform-verifier). A manual proxy, its no-proxy list and the root certificate file of Settings → Network or the policy are added to it. |

uv (0.13.8, the bundled version; checked in its binary and `--help`): it reads `HTTPS_PROXY`,
`HTTP_PROXY`, `NO_PROXY` and `SSL_CERT_FILE` / `SSL_CERT_DIR`; `UV_SYSTEM_CERTS=1` uses the system
store (`UV_NATIVE_TLS` is the deprecated name). The app sets `SSL_CERT_FILE` to its bundle.

**Not checked on a company PC yet [VERIFY]:** reading the Windows proxy settings and the Windows
certificate store on a real domain PC (tested with a captured `reg query` text and on Linux only),
the updater behind a real proxy, Python packages that keep their own certificate list (they get
`SSL_CERT_FILE` / `REQUESTS_CA_BUNDLE`), and whether each external agent (Codex, Claude Code, …)
honours `HTTPS_PROXY` and `NODE_EXTRA_CA_CERTS` (see the agent's own documentation).

## 8. Checklist

1. Write `policy.json` (with `proxy` if the PCs need one), test it on one PC (Settings shows
   *Managed by your organization*; Settings → Network → *Test a connection* checks the proxy).
2. Deploy the MSI with `msiexec /i … /qn` and the policy file to `%ProgramData%\T3Lab\`.
3. Let users install the add-ins in the app (or deploy them yourself, not both); offline PCs get the fallback zips in `data\hosts\downloads\<tag>\`.
4. Add AppLocker / WDAC rules and, for the web page, the browser policy lines (section 6).
5. For each new version: deploy the new MSI (and, offline, the fallback add-in zips of its `addins.lock.json`).
