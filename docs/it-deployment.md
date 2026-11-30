# T3Lab Harness — IT deployment guide

For IT teams that install T3Lab Harness on company PCs and want to limit what it may do.
Normal users install the per-user installer (`…-setup.exe`, no admin rights) and need nothing here.

Items marked **[VERIFY]** could not be checked on a Windows PC yet.

## 1. Two installers

| | Per-user installer (default) | Per-machine MSI (for IT) |
|---|---|---|
| File | `T3Lab Harness_<version>_x64-setup.exe` (NSIS) | `T3Lab Harness_<version>_x64_en-US.msi` (WiX) **[VERIFY name]** |
| Admin rights | No | Yes |
| Program folder | Tauri's per-user folder under `%LOCALAPPDATA%` (`T3Lab Harness`) **[VERIFY exact path]** | `C:\Program Files\T3Lab Harness\` (Tauri's WiX template: `ProgramFiles64Folder`, `InstallScope="perMachine"`) |
| Revit / AutoCAD add-ins | Not in either installer: from their own repositories, on the user's click in the app (section 4) | Same |
| Updates | In the app (Settings → About and updates) | **Off in the app.** IT deploys each new MSI (section 3) |
| Where to get it | Download page | The `release-msi` artifact of the release workflow (`.github/workflows/release.yml`); not on the download page |

Both ship the same files: the app, a pinned Node runtime, the Core, the `t3lab` CLI, `uv`, the
knowledge worker sources and the web app. The Revit and AutoCAD add-ins are not included. User data is always per user, in
`%LOCALAPPDATA%\T3Lab\Harness\data\`, also with the MSI. Secrets stay in each user's Windows
Credential Manager.

## 2. Silent install and uninstall (MSI)

```bat
:: install for all users, no UI, no restart, with a log
msiexec /i "T3Lab Harness_0.2.0_x64_en-US.msi" /qn /norestart /l*v "%TEMP%\t3lab-install.log"

:: a newer MSI upgrades the old one in place (same UpgradeCode); same command
msiexec /i "T3Lab Harness_0.3.0_x64_en-US.msi" /qn /norestart

:: uninstall (by file, or by product code from the registry)
msiexec /x "T3Lab Harness_0.2.0_x64_en-US.msi" /qn /norestart
```

- The UpgradeCode is fixed in `apps/desktop/src-tauri/tauri.msi.conf.json`
  (`86de2881-5e83-4c5e-8f4e-ac802056b769`). Never change it, or Windows sees a different product.
- `INSTALLDIR` is the property for another folder (`msiexec /i … INSTALLDIR="D:\Apps\T3Lab Harness"`).
- The release workflow installs the MSI with `/qn`, starts the installed Core, checks the
  machine policy and uninstalls it again on `windows-latest`. Nobody has installed it on a real
  company PC yet **[VERIFY]**.
- Do not install the per-user installer and the MSI on the same PC for the same user: they are
  two separate apps for Windows.
- Intune / SCCM / GPO: deploy the `.msi` as a line-of-business app with the command above. Deploy
  `policy.json` (section 5) with the same package or a separate file copy.

## 3. Updates with the MSI

The MSI build has no update address (the MSI overlay empties `plugins.updater.endpoints`), so the
app says "Updates are off" and never runs the per-user updater over a per-machine install.
IT deploys each new MSI. To also say it in the policy, set `"updates": "off"` (section 5).

The offline pack (`…-offline-win-x64.zip`) can still copy the knowledge worker files (OCR,
embeddings) for each user; its installer part is refused when updates are off.

## 4. Revit and AutoCAD add-ins

The add-ins live in their own repositories, [thanhtranarch/t3lab_mcp-revit](https://github.com/thanhtranarch/t3lab_mcp-revit)
and [thanhtranarch/t3lab_mcp-cad](https://github.com/thanhtranarch/t3lab_mcp-cad). Neither installer
contains them. Each T3Lab Harness version pins one tested release of each in
`packages/protocol/src/addins.lock.json` (tag, asset, SHA-256, supported add-in versions).

1. **Each user, in the app** (no admin rights): Connections → Revit and AutoCAD add-ins → **Install**.
   Only on that click the Core downloads the pinned asset over HTTPS from `github.com` (redirected to
   `release-assets.githubusercontent.com` / `objects.githubusercontent.com`), refuses it unless its
   SHA-256 matches the pin, checks the zip and runs the add-in's own installer for that user:
   Revit's `install.ps1 -NoClients` (per user: `%APPDATA%\T3LabRevit` and
   `%APPDATA%\Autodesk\Revit\Addins\<year>\T3LabRevit.addin`); AutoCAD's bundle is copied to
   `%APPDATA%\Autodesk\ApplicationPlugins\T3LabCAD.bundle`. Revit's installer itself may download the
   embeddable Python from `www.python.org` when no Python 3.8+ is on the PC **[VERIFY]**.
2. **PCs without internet:** copy the pinned zips (same file names, e.g. `T3LabRevitMCP.zip`) to each
   user's `%LOCALAPPDATA%\T3Lab\Harness\data\hosts\downloads\<tag>\` (the tag from
   `addins.lock.json`, e.g. `v1.1.0`); Install uses that file when its SHA-256 matches, without the
   network. For Revit without internet, also make sure Python 3.8+ is installed.
3. **Per machine, by IT:** use each add-in's own installer and documentation (for Revit,
   `install.ps1 -Source <zip>`; for AutoCAD, the bundle can go to the all-users
   `%ProgramData%\Autodesk\ApplicationPlugins` **[VERIFY]**). Do not let users also install it per
   user (Revit would show a duplicate add-in).

**Policy:** the existing `mcpCatalog` field also decides this. `"off"` turns the Install button off
for both; a list allows only the ids it names: `t3lab-revit-mcp` (Revit), `t3lab-autocad` (AutoCAD).
Check and Remove always work.

**Network:** the add-ins answer only on `127.0.0.1` (Revit 48910–48918, AutoCAD 48900–48908). The
proxy and TLS notes of section 7 apply to the download.

Add-ins installed by earlier T3Lab Harness versions (`T3Lab.Revit.addin` and a `T3Lab` folder per
Revit year, `T3Lab.AutoCAD.bundle`, also per-machine copies made with the old `install.mjs layout`)
are not removed by an update: remove them by hand or with your deployment tool.

## 5. The policy file

One JSON file, read by the Core at start (restart the app after a change):

| Where | Who wins |
|---|---|
| `%ProgramData%\T3Lab\policy.json` (machine-wide; normally `C:\ProgramData\T3Lab\policy.json`) | Always, when the file exists |
| `%LOCALAPPDATA%\T3Lab\Harness\data\policy.json` (per user, the older hook) | Only when there is no machine file |

Give users read access only (the default for new files under `C:\ProgramData` lets users read;
restrict write to Administrators). `T3_POLICY_FILE` replaces the machine path; it is for tests and
development.

**A broken file fails closed.** Invalid JSON, an unknown field (a typo such as `remoteClient`) or
a wrong value turns **everything the policy can turn off off** and sets the mode to Read-only,
until the file is fixed. The app shows "The policy file has an error" and the reason in Settings.
The `contact` text is kept when it is valid. Check a file before you deploy it: start the app on
one PC and open Settings → General → *Managed by your organization*.

A missing field means "the user decides". `"on"` is the same as a missing field.

### Fields

| Field | Values | What it does |
|---|---|---|
| `version` | `1` | Optional. |
| `contact` | text, ≤ 500 characters | Shown to users next to every managed setting ("Questions: …"). |
| `maxMode` | `"read-only"`, `"ask"`, `"auto-writes"` | The loosest permission mode a chat may use. `"ask"` forbids *Auto-approve writes*; `"read-only"` denies every tool that writes, runs or uses the network. |
| `remoteClients` | `"on"`, `"off"` | `"off"`: no phone pairing, devices paired before are refused, no Wi-Fi/LAN listener, no `tailscale serve` from the app. |
| `lanListener` | `"on"`, `"off"` | `"off"`: no Wi-Fi/LAN listener (no Windows Firewall prompt); phones may still use Tailscale. |
| `externalAgents` | `"on"`, `"off"`, or a list of agent ids | External agents (Codex, Claude Code, ACP and process agents). A list allows only those ids, e.g. `["codex"]`. Others show as managed, cannot be turned on, never start and are never delegated to. The built-in Assistant always works. |
| `cliAccess` | `"on"`, `"off"` | `"off"`: the `t3lab` CLI cannot reach the Core: no `core.json`, the CLI token is refused, agents get neither the token nor the CLI on their PATH. |
| `extensions` | `"on"`, `"off"` | `"off"`: no MCP servers added in the app (Connections → Extensions) and no servers from `mcp.json`. Saved ones are not started. |
| `mcpCatalog` | `"on"`, `"off"`, or a list of catalogue ids | The built-in MCP catalogue. A list, e.g. `["t3lab-revit-mcp", "t3lab-autocad"]`, allows only those to be installed or connected; connections saved before are not started. The same ids decide the one-click install of the Revit and AutoCAD add-ins (section 4). |
| `cloudProviders` | `"on"`, `"off"`, or a list | Cloud model accounts, by kind (`anthropic`, `openai`, `gemini`, `bedrock`, `vertex`, `azure`, `openai-compatible`, `ollama`) or by account id. Servers on this PC or the office network and the offline mock are never limited. Accounts not allowed are not loaded; adding one is refused. |
| `cloudFallback` | `"on"`, `"off"` | `"off"`: a request never falls back to a cloud account when a local server fails. `cloudProviders: "off"` implies it. |
| `updates` | `"on"`, `"off"`, `"stable"`, `"beta"` | `"off"`: no update checks, downloads or installs in the app. `"stable"` / `"beta"`: only that channel; the switch is locked. Enforced by the Shell. |

Example (a design office with local models only):

```json
{
  "version": 1,
  "contact": "IT helpdesk, ext. 1234, it@example.com",
  "maxMode": "ask",
  "remoteClients": "off",
  "externalAgents": ["codex"],
  "cliAccess": "off",
  "extensions": "off",
  "mcpCatalog": ["t3lab-revit-mcp", "t3lab-autocad"],
  "cloudProviders": "off",
  "updates": "off"
}
```

Where it is enforced: the Core (`apps/core/src/policy/policy.ts`, RPC dispatch in
`apps/core/src/api/server.ts`, the agent registry, provider registry, fallback, MCP catalogue,
extensions and the phone routes) and the Shell for `updates` (`apps/desktop/src-tauri/src/policy.rs`).
The UI only shows it (`policy.get`, UI token only). Refusals read "Turned off by your
organization's policy."

**What the policy is not:** a lock against a user who is a local administrator, or who can change
the program's environment or files. With the per-user installer the user owns the program
folder. Use the MSI in `C:\Program Files` plus AppLocker / WDAC (section 6) where that matters.

## 6. AppLocker, WDAC and Smart App Control

Programs the app runs:

| Program | Folder | Signed by |
|---|---|---|
| The app (`T3Lab Harness.exe` **[VERIFY name]**) | MSI: `C:\Program Files\T3Lab Harness\`; per user: the `T3Lab Harness` folder under `%LOCALAPPDATA%` | Your T3Lab release certificate, when the release was signed (docs/release.md "Code signing"); unsigned otherwise |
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

## 7. Network, proxy and TLS inspection

- Nothing leaves the PC without a user action (docs/architecture.md 9.6). The list of calls is in
  Settings → Network calls. There is no telemetry.
- The policy turns off the calls IT does not want: `cloudProviders`, `cloudFallback`,
  `updates`, `mcpCatalog`, `remoteClients`.
- **Proxy:** a system or manual proxy setting in the app is **not built yet**
  (docs/architecture.md 10.4). The bundled Node 22 does not use `HTTPS_PROXY` for `fetch` by
  default **[VERIFY]**; allow the model providers' hosts directly, or use local models.
- **TLS inspection:** set `NODE_EXTRA_CA_CERTS` (a PEM file with your root certificate) for the
  user or the machine so the Core trusts it **[VERIFY]**. `uv` reads `SSL_CERT_FILE`, or
  `UV_NATIVE_TLS=1` to use the Windows store **[VERIFY]**.
- Hosts the app may call when the user acts: the model providers you allow, the update host
  (unless updates are off), the catalogue's pinned download URLs, GitHub release downloads of the
  pinned add-ins (`github.com`, `release-assets.githubusercontent.com`, `objects.githubusercontent.com`),
  and Autodesk APS (`developer.api.autodesk.com`).

## 8. Checklist

1. Write `policy.json`, test it on one PC (Settings shows *Managed by your organization*).
2. Deploy the MSI with `msiexec /i … /qn` and the policy file to `%ProgramData%\T3Lab\`.
3. Let users install the add-ins in the app (or deploy them yourself, not both); offline PCs get the pinned zips in `data\hosts\downloads\<tag>\`.
4. Add AppLocker / WDAC rules (section 6).
5. For each new version: deploy the new MSI (and, offline, the add-in zips it pins).
