# SketchUp and ArchiCAD MCP: prior art for t3lab_mcp-sketchup and t3lab_mcp-archicad

Research date: 2026-12-02. All pages below were read on 2026-12-02 unless noted. The research was web only: nothing was installed, downloaded or run.
"Not verified" means I could not confirm the point from a primary page. GitHub star counts are as shown on 2026-12-02.

---

## Part A: SketchUp

### A1. mhyrr/sketchup-mcp (the original)

| Item | Finding |
|---|---|
| Repo | https://github.com/mhyrr/sketchup-mcp |
| Licence | MIT |
| Stars / forks | about 585 / 101 |
| Activity | 8 commits in total. Most of the work was on 13-14 Mar 2025. One later fix landed on 25 Apr 2026 ("fix FastMCP kwarg and harden response parsing"). There are no GitHub Releases. In practice it is **dormant** (https://github.com/mhyrr/sketchup-mcp/commits/main). |
| PyPI | `sketchup-mcp`. The latest listed version is **0.1.17**, and every version from 0.1.0 to 0.1.17 was published on 13 Mar 2025. The metadata still has placeholders ("Your Name", `github.com/yourusername/...`) (https://pypi.org/project/sketchup-mcp/). Re-uploads such as `mseep-sketchup-mcp` and `iflow-mcp_sketchup-mcp` are mirrors, not separate projects. |
| Host link | The Ruby extension calls `TCPServer.new('127.0.0.1', 9876)` and polls it with `UI.start_timer(0.1, true)`, using `IO.select` with a 0 timeout and `accept_nonblock`. It then calls a **blocking `client.gets`**, so a client that never sends a newline stalls SketchUp's UI. The message format is JSON-RPC-like (`tools/call`), with a legacy `command` field also accepted. (https://raw.githubusercontent.com/mhyrr/sketchup-mcp/main/su_mcp/su_mcp/main.rb) |
| Auth | **None.** The only protection is the loopback bind. |
| Tools (README) | Read: `get_scene_info`, `get_selected_components`. Write: `create_component`, `delete_component`, `transform_component`, `set_material`, `export_scene` (writes a file). **Eval: `eval_ruby`** runs `eval(params["code"], binding)` with no gate. The Ruby side has more handlers than the README lists: `boolean_operation`, `chamfer_edges`, `fillet_edges`, `create_mortise_tenon`, `create_dovetail`, `create_finger_joint`. |
| Install | Build or download a `.rbz`, then Window > Extension Manager > Install Extension, restart, and choose Extensions > SketchupMCP > Start Server. The client config runs `uvx sketchup-mcp`. The README covers macOS only (`brew install uv`). |
| Windows | Not documented. It should work, since it uses plain Ruby sockets, but this is not verified. |
| SketchUp versions | Not stated. |
| Forks | About 101 forks. Names that suggest real changes are AcrossWorksAPI/aw-sketchup-mcp, Serguei75/sketchup-mcp-max and awojtas/sketchup-mcp-2017. I could not see activity data for any of them (https://github.com/mhyrr/sketchup-mcp/network/members). The only fork with real, visible maintenance is zinin/sketchup-mcp2 (A2). |

### A2. zinin/sketchup-mcp2 (the active, hardened fork)

| Item | Finding |
|---|---|
| Repo | https://github.com/zinin/sketchup-mcp2. The default branch is `master`. |
| Licence | MIT. There is also a NOTICE file. |
| Stars / forks | about 83 / 14. It has 416 commits. |
| Origin | Forked from mhyrr at v0.0.1 and "substantially rewritten". |
| Releases | v0.0.1 (7 May 2026), v0.1.0 (17 May), v0.2.0 (30 May), v0.3.0 (4 Jul), v0.3.1 (29 Aug), v0.4.0 (20 Oct) and **v0.5.0 (20 Nov 2026)**. **Actively maintained.** The release assets are `mcp_for_sketchup_vX-signed.rbz`. v0.2 and v0.3 also shipped a `-warehouse.rbz` (https://github.com/zinin/sketchup-mcp2/releases). |
| PyPI | `sketchup-mcp2`, latest **0.5.0** (20 Nov 2026). It needs Python 3.10 or later (https://pypi.org/project/sketchup-mcp2/). Version 0.5.0 on each side rejects 0.4.x on the other, so the plugin and the server must be upgraded together. |
| Host link | A Ruby extension listens on TCP, by default **127.0.0.1:9876**, with the host and port settable in the extension's Settings. Calls from several clients are serialized onto SketchUp's UI thread. Each mutating tool is **one undo step**. The default timeout is 60 s. Flood, malformed-peer and write-deadline protections were added in 0.5.0. The exact framing (newline JSON or length-prefixed) is **not verified**; the changelog mentions "small frames only before the handshake" (https://github.com/zinin/sketchup-mcp2/blob/master/CHANGELOG.md). |
| Auth | **Yes, a token.** A 32-byte token is created on first start and stored at `%APPDATA%\MCPforSketchUp\auth_token`. There is a **mutual HMAC challenge over fresh nonces**, so the token never travels on the wire. Auth applies on loopback too. The client reads `SKETCHUP_MCP_TOKEN`. Traffic is not encrypted, and an SSH tunnel is advised for remote use. |
| Tools | Read: `get_model_info`, `list_components`, `get_component_info`, `find_components`, `list_layers`, `get_selection`, `get_version`, `get_viewport_screenshot` (needs SketchUp 2026 or later). Write: `create_component` (cube, cylinder, cone, sphere, in mm), `delete_component`, `transform_component`, `set_material`, `boolean_operation`, `chamfer_edge`, `fillet_edge`, `create_mortise_tenon`, `create_layer`, `undo`, and `export_scene` (SKP, OBJ, DAE, STL, PNG, JPG to disk). **Eval: `eval_ruby` is ON by default.** It can be turned off in Settings, and turning it back on asks for confirmation. The README warns that it gives full filesystem, network and shell access. |
| Install | Install the `.rbz` from Releases with Extension Manager, restart, choose Extensions > MCP Server > Start Server, copy the token from Settings, then add a `uvx sketchup-mcp2` entry with `SKETCHUP_MCP_TOKEN` to the MCP config. |
| Windows | Yes. The README gives Windows paths and mentions Windows 10/11 OpenSSH. |
| SketchUp versions | Release notes say most tools work on 2017 and later, and the screenshot tool needs 2026 or later. Live testing is reported on 2026 and 2026.1. |

### A3. Other SketchUp items

- **darwin/supex** (https://github.com/darwin/supex): MIT, about 60 stars. It uses JSON-RPC 2.0 over TCP between a Python driver and a Ruby bridge, offers `eval_ruby` and `eval_ruby_file`, and has a "VCAD" parametric layer. It is **tested on macOS only** and **SketchUp 2026 only**, with a Ruby 3.2.2 pin. It is good reading but a poor base for a Windows product.
- **Official Trimble "SketchUp Connector for Claude"**: announced 28 Apr 2026 (https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling), with a Trimble blog post on 8 May 2026 (https://sketchup.trimble.com/en/blog/article/sketchup-claude-connector) and Architosh coverage on 11 May 2026 (https://architosh.com/2026/05/sketchup-adds-anthropics-claude-ai-powered-3d-modeling/). It is an MCP connector enabled from Claude's connector directory and needs a **Trimble ID** and a SketchUp entitlement (the free entitlement covers 30 saved models). It builds geometry in a **cloud SketchUp session** and returns a downloadable .skp with a thumbnail. **It does not drive the user's open SketchUp desktop model**, and the pages describe no developer API or third-party access. Engineering.com reports Trimble calling Claude the only third-party AI assistant it officially supports; that article returned a 403, so I could not verify this. Conclusion: **there is no official live-desktop MCP and no official AI API for SketchUp desktop.**

### A4. SketchUp Ruby API constraints (for the design)

- **Threads:** SketchUp's embedded Ruby has no usable background threads. A Ruby `Thread` blocks or starves without a UI tick. The standard pattern is a repeating `UI.start_timer` that polls a non-blocking socket with `accept_nonblock`/`read_nonblock` and rescues `IO::WaitReadable`, keeping each tick short (forum consensus: https://forums.sketchup.com/t/success-comunicating-with-external-app-using-tcpsocket/33552). All model access must stay on that UI thread. Both mhyrr and zinin follow this pattern.
- **`UI.start_timer(seconds, repeat=false) -> id` and `UI.stop_timer(id)`:** The docs give no minimum interval or precision. Before SketchUp 2023.1, opening a modal window from a non-repeating timer could make it fire repeatedly (https://ruby.sketchup.com/UI.html). Do not open modal dialogs inside the poll tick.
- **Undo and transactions:** Use `model.start_operation(name, disable_ui=true)` with `commit_operation`, and `abort_operation` in `rescue`. Operations cannot be nested: starting a new one implicitly closes the open one. `next_transparent` is deprecated. Never abort a transparent operation. It raises if called inside `Entities#build` (https://ruby.sketchup.com/Sketchup/Model.html). This maps directly onto T3Lab's rule of one Revit undo step per change.
- **Ruby version:** SketchUp 2024 and later bundle Ruby 3.2.x. supex pins 3.2.2 for SketchUp 2025 and 2026. The exact per-release versions are not verified here.

### A5. Extension signing and loading policy

- Extension Manager > gear icon > **Loading Policy** has three modes: **Identified Extensions Only** (only extensions signed by a registered SketchUp developer load), **Approve Unidentified Extensions** (the user is asked at startup and the choice is remembered), and **Unrestricted** (everything loads; the least secure mode). Changing the mode needs a restart to unload extensions (https://help.sketchup.com/en/extensions-loading-policy). Search snippets say "Unrestricted" is the default, but the part of the help page I read does not state a default, so this is **not verified**.
- **Signing:** You upload the `.rbz` to SketchUp's signing portal or Extension Warehouse with a developer account (Trimble ID). The server adds a signature file and can optionally encrypt the `.rb` files to `.rbe`; the root `.rb` is never encrypted. Encrypted files must be loaded with `Sketchup.require` (https://help.sketchup.com/en/extension-warehouse/extension-encryption-and-signing). Signing does not require a Warehouse listing. A community forum thread describes scripting the signing call behind a Trimble ID login and reports problems with it (https://forums.sketchup.com/t/sign-a-rbz-requiring-trimble-id-log-in-from-a-script/82424). Any change to a signed file breaks the signature.

---

## Part B: ArchiCAD

### B1. Graphisoft's official JSON API and the `archicad` Python package

- **Transport:** HTTP POST of JSON to `http://127.0.0.1:19723`. Each further running Archicad instance takes the next port (19724, 19725, ...). Community tools scan **19723-19743 or 19723-19744**, and a Graphisoft forum post says the ports are assigned serially and can be taken by other applications. Sources: the Tapir repo README (https://github.com/ENZYME-APD/tapir-archicad-automation), the Boti-Ormandi/archicad-mcp README, and Graphisoft community posts, which returned 403 when fetched; I saw them only as search snippets.
- **Auth:** **None documented.** No source mentions a token or key; every source describes the API as localhost only. Any local process can drive it. Whether it binds only to 127.0.0.1 is **not verified**: Graphisoft points to a "Secure communication via Graphisoft products" article for port details, and it returned 403. Browser use hits CORS.
- **Request envelope:** `{"command": "API.<Name>", "parameters": {...}}`. Add-on commands go through `API.ExecuteAddOnCommand` with `addOnCommandId {commandNamespace, commandName}` and `addOnCommandParameters`.
- **What the built-in API can write** (https://archicadapi.graphisoft.com/archicadPythonPackage/archicad.html, partly read): `SetPropertyValuesOfElements`, `SetClassificationsOfElements`, navigator, layout and view-map edits (`CreateLayout`, `CreateLayoutSubset`, `CreateViewMapFolder`, `MoveNavigatorItem`, `RenameNavigatorItem`, `DeleteNavigatorItems`, `CloneProjectMapItemToViewMap`, `SetLayoutSettings`), and attribute folder commands. **It has no command that creates model elements such as walls or slabs.** Everything else is `Get*` reads such as elements by type or classification, property values, bounding boxes, attributes and the navigator tree.
- **PyPI `archicad`:** official, Apache-2.0. The latest is **30.3000 (7 Oct 2026)**; earlier releases are 29.3000 (1 Oct 2025) and 28.3000 (3 Oct 2024). It needs Archicad 24 or later and Python 3.7 or later (https://pypi.org/project/archicad/).

### B2. Tapir add-on (ENZYME-APD/tapir-archicad-automation)

| Item | Finding |
|---|---|
| Repo | https://github.com/ENZYME-APD/tapir-archicad-automation. Docs are at https://archicad-api.com/archicad-addon/ (the page renders with JavaScript, so I could only partly read it). |
| Licence | MIT. The project is independent of Graphisoft. |
| Stars / forks | about 259 / 100. It has about 6,580 commits. |
| Releases | **2.0.2 (30 Nov 2026)**, 2.0.1 (23 Nov), 2.0.0 (9 Nov), 1.8.0 (2 Nov), and 1.7.x through October. That is **roughly weekly releases, very active**. The release pages show no year; I infer 2026 because tapir-archicad-mcp 0.7.2, published 1 Dec 2026 on PyPI, pins Tapir 2.0.2 (https://github.com/ENZYME-APD/tapir-archicad-automation/releases). |
| Per-version builds | Yes, there is **one add-on binary per Archicad version and OS**. The 2.0.2 assets visible to me are AC25-AC29 for Windows (`.apx`, 12-17 MB) and macOS (`.zip`). The repo README and the 2.0.0 notes say the commands cover **AC25-30**, but I could not see an AC30 binary among the visible assets. Six assets were collapsed, so AC30 support is **not verified at the binary level**. The **Windows installer `TapirInstaller_Win.exe` is not code-signed**, as the release notes say. |
| Mechanism | It registers JSON commands in the `TapirCommand` namespace, called through `API.ExecuteAddOnCommand` on the same 19723+ port. It adds no new listener and no auth. Mutating commands accept `"dryRun": true`. |
| Command count | 641 to 789 in 2.0.0, then 831 and later about 836 in 2.0.2. multiconn_archicad wraps 848 commands, which includes the official ones. |
| Write and create commands (confirmed names) | `CreateWalls`, `CreateSlabs`, `CreateColumns`, `CreateObjects`, `CreatePolylines`, `CreateZones`, `CreateStairs`, `CreateWindows`, `CreateDoors`, `CreateOpenings`, `CreateRoofs`, `CreateSections`, `CreateInteriorElevations`, `CreateLayout`, `CreateKeynoteFolders`/`Items`, `DeleteElements`, `MirrorElements`, `SetPropertyValuesOfElements`, `ModifyRadialDimensions` (2.0.2), `DuplicateAttributes`, `SetStories`, `InsertStory`, `ModifyStory`, `DeleteStory` (dryRun, optional element deletion), project-info Create/Rename/Delete/Move, `DeleteGhostRecords` (not undoable), `QuitArchicad`, `SetArchicadVisibility`, `TeamworkSend`, and more. Sources: archicad-api.com, context7 mirror, Glama listing, and the first 100 KB of `docs/archicad-addon/command_definitions.js` (the file is about 2 MB). |
| Arbitrary code | I saw no command that runs arbitrary code in the part I read. All commands take inputs defined by a schema. Tapir also has a palette that runs Python scripts, and a marketplace of scripts. |
| Install | The Tapir Installer (Windows `.exe` or macOS `.zip`) detects the Archicad versions present and installs the matching add-on. The manual route is Options > Add-On Manager > Edit List of Available Add-Ons > Add. Windows and macOS are both supported. |

### B3. MCP servers built on the JSON API and Tapir

| Project | Licence | State (2026-12-02) | How it works | Tools | Package |
|---|---|---|---|---|---|
| **SzamosiMate/tapir-archicad-MCP** https://github.com/SzamosiMate/tapir-archicad-MCP | MIT | about 144 stars, 149 commits. PyPI **0.7.2 (1 Dec 2026)**, 0.7.1 (1 Dec), 0.7.0 (19 Nov). **Very active.** | A stdio MCP server that uses **multiconn_archicad** for port discovery, multiple instances and typed wrappers around official and Tapir commands. Tapir is **required**. Windows and macOS. Python 3.12 to below 3.15. | **5 meta-tools**: find instances, search and browse commands, schema lookup, **execute command** (any of 848), and check long-running jobs. Through execute command it can create, modify and delete elements, export files and use Teamwork. It has **no read-only mode or confirmation** and advises working on a copy. It has no arbitrary-code tool, but it can run any command. | `tapir-archicad-mcp` 0.7.2. There is also a `tapir-archicad.mcpb` bundle. |
| **SzamosiMate/multiconn_archicad** https://github.com/SzamosiMate/multiconn_archicad | MIT | PyPI **0.10.2 (1 Dec 2026)** | A library, not an MCP server. It manages connections to several instances, has `unified` Pydantic-typed wrappers for official and Tapir commands plus a `core` raw JSON layer, can open and switch projects, and handles some dialogs on Windows. It needs Tapir for instance identification. | n/a | `multiconn-archicad` 0.10.2 |
| **Boti-Ormandi/archicad-mcp** https://github.com/Boti-Ormandi/archicad-mcp | MIT | 8 stars. PyPI **0.2.2 (31 Aug 2026)**. Small and quiet. | stdio. Uses the official JSON API with optional Tapir. Scans ports 19723-19743. | `list_instances` (read), `get_docs` (read), `get_properties` (read, needs Tapir), and **`execute_script`, which runs arbitrary Python against the instance without a sandbox**. | `archicad-mcp` 0.2.2. Also has `uvx archicad-mcp setup` and `doctor`. |
| **lgradisar/archicad-mcp** https://github.com/lgradisar/archicad-mcp | MIT | 41 stars, 8 commits, no releases. Ships Tapir **1.5.9** definitions, which are about 25 releases behind. **Stale.** | Generates one tool per Tapir command (250). The default search mode exposes only `TestConnection`, `search_tools` and `call_tool`. The port is auto-detected or set with `ARCHICAD_PORT`. Supports AC25-29. | Reads and writes through Tapir. | Not on PyPI; installed with `uvx` from git. |
| Others seen only in directories, not verified | tiagoengdigital/archicad-mcp-claude and 3d-mcp/archicad-mcp (both on LobeHub and Glama) | | | | |

### B4. Graphisoft official MCP and AI Assistant

- **Archicad 30**, released in early October 2026 (https://community.graphisoft.com/t5/Graphisoft-Insights/Release-Timeline-for-2026/ba-p/691819), introduces the **AI Assistant (Beta)** and a **Public Archicad MCP (Beta) Server** for desktop AI clients such as Claude Desktop and Cursor (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/ManageElementsMCP.html).
- **Transport:** stdio. The config runs a **Node binary shipped inside the Archicad 30 install** with `MCPServer/mcp-node-app.js`. You get the values from Options > Desktop AI Tool Connection. It can list every running Archicad instance and its projects. The page mentions no token (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/public_mcp_connection.html).
- **Licence gate:** **Archicad Collaborate or Archicad Max subscriptions only.** Archicad Studio, perpetual licences and AC25-29 do not get it.
- **Tools** (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/SupportedMCPTools.html). The help page lists 10 groups, not tool names. Read groups: Model Query, Data Extraction & Analytics, Element Inspection, Model Health & QA. Write groups: Batch Edits & Parameter Operations, Teamwork reserve and release, Favorites and attribute application, Property and Classification management, Keynote management. Command Execution runs Archicad **menu commands**. The page does not describe element *creation* such as walls or slabs, and it mentions no arbitrary-code tool. "All model-changing actions remain subject to explicit user approval", with one undo step each. The limitations page says MCP can only do what the Archicad API exposes.

---

## Part C: Recommendations

### C1. t3lab_mcp-sketchup: write our own and borrow the design from zinin/sketchup-mcp2 (do not fork mhyrr)

- **Base:** Do not fork mhyrr. It is dormant, has no auth, can block the UI on `gets`, has an ungated `eval_ruby`, and its PyPI metadata is a placeholder. **zinin/sketchup-mcp2** is the reference implementation to study: MIT, monthly releases, a UI-thread serializer, one undo step per tool, a token with mutual HMAC, flood protection, and signed `.rbz` files. Because MIT allows reuse with attribution, copy individual pieces such as the geometry helpers, boolean/chamfer code and screenshot logic, keeping the copyright and NOTICE. **Write the transport and dispatcher ourselves** to match the T3Lab wire:
  - a Ruby `TCPServer` on 127.0.0.1 with a T3Lab port, **not 9876**, so it does not clash with sketchup-mcp2 when both are installed;
  - a repeating `UI.start_timer` (about 0.05-0.1 s) that uses `accept_nonblock`/`read_nonblock` and line buffering, and never calls a blocking `gets`;
  - one JSON object per line, a token check, and a `health` answer giving the SketchUp version, model path, extension version and UI-busy state;
  - every write wrapped in `start_operation(name, true)` / `commit_operation`, with `abort_operation` on error;
  - a code-eval tool (the equivalent of `send_code_to_revit`) that is **off by default** or always goes through T3Lab approval.
  - The Python stdio bridge can follow the existing Revit and AutoCAD bridge pattern. Use mm units and world coordinates to match zinin 0.5.0 and T3Lab's Revit conventions.
- **Fork instead?** Only if we accept its wire. sketchup-mcp2's HMAC-nonce handshake and framing differ from the T3Lab JSON-lines plus token wire, and the two sides must be upgraded together. Keeping a long-lived fork of a project that ships monthly costs more than a clean extension of about 1-2k lines.
- **Risks:**
  - **Unsigned extension.** Users on "Identified Extensions Only" cannot load it, and "Approve Unidentified" prompts at every startup. Mitigation: register a SketchUp developer account (Trimble ID) and sign each `.rbz` through the signing portal. Optionally encrypt to `.rbe`, which then requires `Sketchup.require`. Signing goes through a portal that sits behind a login, and scripting it is reported as fragile, which fits the release-from-this-PC workflow but is a manual step.
  - **UI-thread stalls.** A long tool blocks SketchUp. Keep a per-call deadline and chunk heavy work.
  - **Supported versions.** Target SketchUp 2024 and later (Ruby 3.2). Screenshots need 2026 or later via `View#write_image` with the newer options (per zinin).
  - **Overlap with the official Trimble connector.** Low. Trimble's connector is cloud-only and does not touch the open desktop model.
  - **Licence.** MIT code that we copy needs its copyright notice kept.

### C2. t3lab_mcp-archicad: no C++ add-on of our own; build a sidecar on the JSON API and Tapir

- **Base:** Do **not** fork Tapir or write a C++ add-on. Tapir already ships about 830 commands, including element creation (`CreateWalls`, `CreateSlabs`, `CreateColumns`, `CreateObjects`, `CreateZones`, `CreateStairs`, `DeleteElements`, `SetPropertyValuesOfElements`, ...), and the Tapir team carries the per-version C++ build load: AC25-29 confirmed, AC30 claimed, weekly releases. A T3Lab add-on would need its own build per Archicad version per OS with the Graphisoft API DevKit, plus a rebuild every October.
- **Shape:** Make the "add-in" a small **sidecar process** that T3Lab ships and starts. Python fits, reusing the bridge stack. It listens on the **T3Lab wire** (127.0.0.1, JSON-lines, token, `health`) and forwards to Archicad over HTTP on 19723+.
  - Use `multiconn-archicad` (MIT, typed wrappers, multiple instances) or the raw JSON as the client library. Pin a version: it needs Python 3.12 or later.
  - `health` reports the instances found (port, project, AC version) and the Tapir version from `GetAddOnVersion`, or "Tapir missing".
  - Curate a T3Lab tool list in the same style as the Revit tools: `query_elements`, `get_element_info`, `set_parameter` mapped to `SetPropertyValuesOfElements`, `create_walls`, `create_slabs`, `create_columns`, `delete_elements` with `dryRun` first, and so on. Add one gated generic `run_command(name, params)` as the escape hatch. Copy the useful ideas (port scan, instance listing, command search) from tapir-archicad-MCP (MIT), but **do not expose its unrestricted execute-any-command meta-tool** without T3Lab approval. Do **not** copy Boti-Ormandi's unsandboxed `execute_script`.
- **Relation to Graphisoft's MCP:** On AC30 Collaborate or Max, the official Public MCP server sits alongside ours. Do not depend on it, since it is gated by plan, Beta, and its tools are not published by name. Optionally detect it and mention it in the UI.
- **Risks:**
  - **The Archicad JSON API has no auth.** Any local process can drive Archicad on 19723+, and the bind address is not verified. T3Lab's token protects only our sidecar hop, not Archicad itself. Document this. Keep the sidecar on 127.0.0.1 and never proxy the Archicad port onto the LAN.
  - **Tapir is a third-party dependency.** It is MIT and not Graphisoft, and its Windows installer is **not code-signed**, so SmartScreen will warn. Pin and verify a Tapir release per Archicad version in `addins.lock.json`, using a digest as is already done for Revit and AutoCAD. Expect fast change (weekly releases, command renames), so pin command schemas.
  - **Per-version binaries.** Each Archicad version needs its own Tapir `.apx`. The AC30 binary is not confirmed in the assets. Without Tapir, only the official API works, and it cannot create elements.
  - **Port contention.** Ports 19723-19744 are shared by instances and can be taken by other applications. Always scan and identify instances (multiconn uses Tapir for this).
  - **Licences.** Tapir, multiconn-archicad and tapir-archicad-MCP are MIT; the `archicad` package is Apache-2.0. All are compatible with shipping inside T3Lab, provided notices are kept.

---

## Source list (all read on 2026-12-02)

- https://github.com/mhyrr/sketchup-mcp ; /commits/main ; /network/members ; raw su_mcp/su_mcp/main.rb
- https://pypi.org/project/sketchup-mcp/
- https://github.com/zinin/sketchup-mcp2 ; /releases ; /blob/master/README.md ; /blob/master/CHANGELOG.md
- https://pypi.org/project/sketchup-mcp2/
- https://github.com/darwin/supex
- https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling (search result)
- https://sketchup.trimble.com/en/blog/article/sketchup-claude-connector (dated 8 May 2026)
- https://architosh.com/2026/05/sketchup-adds-anthropics-claude-ai-powered-3d-modeling/ (dated 11 May 2026)
- https://www.engineering.com/now-sketchup-has-an-mcp-server-for-claude-based-3d-modeling/ (403, not read)
- https://ruby.sketchup.com/Sketchup/Model.html ; https://ruby.sketchup.com/UI.html
- https://help.sketchup.com/en/extensions-loading-policy ; https://help.sketchup.com/en/extension-warehouse/extension-encryption-and-signing
- https://forums.sketchup.com/t/success-comunicating-with-external-app-using-tcpsocket/33552 ; https://forums.sketchup.com/t/sign-a-rbz-requiring-trimble-id-log-in-from-a-script/82424 (search snippets)
- https://github.com/ENZYME-APD/tapir-archicad-automation ; /releases ; /releases/latest ; /releases/tag/2.0.0 ; raw docs/archicad-addon/command_definitions.js (first 100 KB)
- https://archicad-api.com/ ; https://archicad-api.com/archicad-addon/ ; https://context7.com/websites/enzyme-apd_github_io_tapir-archicad-automation_archicad-addon
- https://github.com/ENZYME-APD/archicad-api
- https://pypi.org/project/archicad/ ; https://archicadapi.graphisoft.com/archicadPythonPackage/archicad.html (partly read)
- https://pypi.org/project/tapir-archicad-mcp/ ; https://github.com/SzamosiMate/tapir-archicad-MCP
- https://pypi.org/project/multiconn-archicad/
- https://pypi.org/project/archicad-mcp/ ; https://github.com/Boti-Ormandi/archicad-mcp
- https://github.com/lgradisar/archicad-mcp
- https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/public_mcp_connection.html ; .../SupportedMCPTools.html ; .../ManageElementsMCP.html ; .../LimitationsMCP.html (snippet)
- https://community.graphisoft.com/t5/Graphisoft-Insights/Release-Timeline-for-2026/ba-p/691819 (search result) ; Graphisoft community JSON-API threads (403, snippets only)

Not verified: zinin's wire framing; the SketchUp default loading policy; an AC30 Tapir binary in the 2.0.2 assets; whether the Archicad JSON API binds to loopback only; Graphisoft's MCP tool names.
