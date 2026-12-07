# Appendix C — Research for host programs

C.1 moved here from `docs/sketchup-archicad.md` (2026-12-02); C.2 is the T38 note (2026-12-07).
"Part A/B/C" and "C1", "C2" below are each note's own parts.

### C.1 SketchUp and Archicad: prior art for t3lab_mcp-sketchup and t3lab_mcp-archicad

Research date: 2026-12-02. All pages below were read on 2026-12-02 unless noted. The research was web only: nothing was installed, downloaded or run.
"Not verified" means I could not confirm the point from a primary page. GitHub star counts are as shown on 2026-12-02.

---

#### Part A: SketchUp

##### A1. mhyrr/sketchup-mcp (the original)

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

##### A2. zinin/sketchup-mcp2 (the active, hardened fork)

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

##### A3. Other SketchUp items

- **darwin/supex** (https://github.com/darwin/supex): MIT, about 60 stars. It uses JSON-RPC 2.0 over TCP between a Python driver and a Ruby bridge, offers `eval_ruby` and `eval_ruby_file`, and has a "VCAD" parametric layer. It is **tested on macOS only** and **SketchUp 2026 only**, with a Ruby 3.2.2 pin. It is good reading but a poor base for a Windows product.
- **Official Trimble "SketchUp Connector for Claude"**: announced 28 Apr 2026 (https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling), with a Trimble blog post on 8 May 2026 (https://sketchup.trimble.com/en/blog/article/sketchup-claude-connector) and Architosh coverage on 11 May 2026 (https://architosh.com/2026/05/sketchup-adds-anthropics-claude-ai-powered-3d-modeling/). It is an MCP connector enabled from Claude's connector directory and needs a **Trimble ID** and a SketchUp entitlement (the free entitlement covers 30 saved models). It builds geometry in a **cloud SketchUp session** and returns a downloadable .skp with a thumbnail. **It does not drive the user's open SketchUp desktop model**, and the pages describe no developer API or third-party access. Engineering.com reports Trimble calling Claude the only third-party AI assistant it officially supports; that article returned a 403, so I could not verify this. Conclusion: **there is no official live-desktop MCP and no official AI API for SketchUp desktop.**

##### A4. SketchUp Ruby API constraints (for the design)

- **Threads:** SketchUp's embedded Ruby has no usable background threads. A Ruby `Thread` blocks or starves without a UI tick. The standard pattern is a repeating `UI.start_timer` that polls a non-blocking socket with `accept_nonblock`/`read_nonblock` and rescues `IO::WaitReadable`, keeping each tick short (forum consensus: https://forums.sketchup.com/t/success-comunicating-with-external-app-using-tcpsocket/33552). All model access must stay on that UI thread. Both mhyrr and zinin follow this pattern.
- **`UI.start_timer(seconds, repeat=false) -> id` and `UI.stop_timer(id)`:** The docs give no minimum interval or precision. Before SketchUp 2023.1, opening a modal window from a non-repeating timer could make it fire repeatedly (https://ruby.sketchup.com/UI.html). Do not open modal dialogs inside the poll tick.
- **Undo and transactions:** Use `model.start_operation(name, disable_ui=true)` with `commit_operation`, and `abort_operation` in `rescue`. Operations cannot be nested: starting a new one implicitly closes the open one. `next_transparent` is deprecated. Never abort a transparent operation. It raises if called inside `Entities#build` (https://ruby.sketchup.com/Sketchup/Model.html). This maps directly onto T3Lab's rule of one Revit undo step per change.
- **Ruby version:** SketchUp 2024 and later bundle Ruby 3.2.x. supex pins 3.2.2 for SketchUp 2025 and 2026. The exact per-release versions are not verified here.

##### A5. Extension signing and loading policy

- Extension Manager > gear icon > **Loading Policy** has three modes: **Identified Extensions Only** (only extensions signed by a registered SketchUp developer load), **Approve Unidentified Extensions** (the user is asked at startup and the choice is remembered), and **Unrestricted** (everything loads; the least secure mode). Changing the mode needs a restart to unload extensions (https://help.sketchup.com/en/extensions-loading-policy). Search snippets say "Unrestricted" is the default, but the part of the help page I read does not state a default, so this is **not verified**.
- **Signing:** You upload the `.rbz` to SketchUp's signing portal or Extension Warehouse with a developer account (Trimble ID). The server adds a signature file and can optionally encrypt the `.rb` files to `.rbe`; the root `.rb` is never encrypted. Encrypted files must be loaded with `Sketchup.require` (https://help.sketchup.com/en/extension-warehouse/extension-encryption-and-signing). Signing does not require a Warehouse listing. A community forum thread describes scripting the signing call behind a Trimble ID login and reports problems with it (https://forums.sketchup.com/t/sign-a-rbz-requiring-trimble-id-log-in-from-a-script/82424). Any change to a signed file breaks the signature.

---

#### Part B: ArchiCAD

##### B1. Graphisoft's official JSON API and the `archicad` Python package

- **Transport:** HTTP POST of JSON to `http://127.0.0.1:19723`. Each further running Archicad instance takes the next port (19724, 19725, ...). Community tools scan **19723-19743 or 19723-19744**, and a Graphisoft forum post says the ports are assigned serially and can be taken by other applications. Sources: the Tapir repo README (https://github.com/ENZYME-APD/tapir-archicad-automation), the Boti-Ormandi/archicad-mcp README, and Graphisoft community posts, which returned 403 when fetched; I saw them only as search snippets.
- **Auth:** **None documented.** No source mentions a token or key; every source describes the API as localhost only. Any local process can drive it. Whether it binds only to 127.0.0.1 is **not verified**: Graphisoft points to a "Secure communication via Graphisoft products" article for port details, and it returned 403. Browser use hits CORS.
- **Request envelope:** `{"command": "API.<Name>", "parameters": {...}}`. Add-on commands go through `API.ExecuteAddOnCommand` with `addOnCommandId {commandNamespace, commandName}` and `addOnCommandParameters`.
- **What the built-in API can write** (https://archicadapi.graphisoft.com/archicadPythonPackage/archicad.html, partly read): `SetPropertyValuesOfElements`, `SetClassificationsOfElements`, navigator, layout and view-map edits (`CreateLayout`, `CreateLayoutSubset`, `CreateViewMapFolder`, `MoveNavigatorItem`, `RenameNavigatorItem`, `DeleteNavigatorItems`, `CloneProjectMapItemToViewMap`, `SetLayoutSettings`), and attribute folder commands. **It has no command that creates model elements such as walls or slabs.** Everything else is `Get*` reads such as elements by type or classification, property values, bounding boxes, attributes and the navigator tree.
- **PyPI `archicad`:** official, Apache-2.0. The latest is **30.3000 (7 Oct 2026)**; earlier releases are 29.3000 (1 Oct 2025) and 28.3000 (3 Oct 2024). It needs Archicad 24 or later and Python 3.7 or later (https://pypi.org/project/archicad/).

##### B2. Tapir add-on (ENZYME-APD/tapir-archicad-automation)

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

##### B3. MCP servers built on the JSON API and Tapir

| Project | Licence | State (2026-12-02) | How it works | Tools | Package |
|---|---|---|---|---|---|
| **SzamosiMate/tapir-archicad-MCP** https://github.com/SzamosiMate/tapir-archicad-MCP | MIT | about 144 stars, 149 commits. PyPI **0.7.2 (1 Dec 2026)**, 0.7.1 (1 Dec), 0.7.0 (19 Nov). **Very active.** | A stdio MCP server that uses **multiconn_archicad** for port discovery, multiple instances and typed wrappers around official and Tapir commands. Tapir is **required**. Windows and macOS. Python 3.12 to below 3.15. | **5 meta-tools**: find instances, search and browse commands, schema lookup, **execute command** (any of 848), and check long-running jobs. Through execute command it can create, modify and delete elements, export files and use Teamwork. It has **no read-only mode or confirmation** and advises working on a copy. It has no arbitrary-code tool, but it can run any command. | `tapir-archicad-mcp` 0.7.2. There is also a `tapir-archicad.mcpb` bundle. |
| **SzamosiMate/multiconn_archicad** https://github.com/SzamosiMate/multiconn_archicad | MIT | PyPI **0.10.2 (1 Dec 2026)** | A library, not an MCP server. It manages connections to several instances, has `unified` Pydantic-typed wrappers for official and Tapir commands plus a `core` raw JSON layer, can open and switch projects, and handles some dialogs on Windows. It needs Tapir for instance identification. | n/a | `multiconn-archicad` 0.10.2 |
| **Boti-Ormandi/archicad-mcp** https://github.com/Boti-Ormandi/archicad-mcp | MIT | 8 stars. PyPI **0.2.2 (31 Aug 2026)**. Small and quiet. | stdio. Uses the official JSON API with optional Tapir. Scans ports 19723-19743. | `list_instances` (read), `get_docs` (read), `get_properties` (read, needs Tapir), and **`execute_script`, which runs arbitrary Python against the instance without a sandbox**. | `archicad-mcp` 0.2.2. Also has `uvx archicad-mcp setup` and `doctor`. |
| **lgradisar/archicad-mcp** https://github.com/lgradisar/archicad-mcp | MIT | 41 stars, 8 commits, no releases. Ships Tapir **1.5.9** definitions, which are about 25 releases behind. **Stale.** | Generates one tool per Tapir command (250). The default search mode exposes only `TestConnection`, `search_tools` and `call_tool`. The port is auto-detected or set with `ARCHICAD_PORT`. Supports AC25-29. | Reads and writes through Tapir. | Not on PyPI; installed with `uvx` from git. |
| Others seen only in directories, not verified | tiagoengdigital/archicad-mcp-claude and 3d-mcp/archicad-mcp (both on LobeHub and Glama) | | | | |

##### B4. Graphisoft official MCP and AI Assistant

- **Archicad 30**, released in early October 2026 (https://community.graphisoft.com/t5/Graphisoft-Insights/Release-Timeline-for-2026/ba-p/691819), introduces the **AI Assistant (Beta)** and a **Public Archicad MCP (Beta) Server** for desktop AI clients such as Claude Desktop and Cursor (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/ManageElementsMCP.html).
- **Transport:** stdio. The config runs a **Node binary shipped inside the Archicad 30 install** with `MCPServer/mcp-node-app.js`. You get the values from Options > Desktop AI Tool Connection. It can list every running Archicad instance and its projects. The page mentions no token (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/public_mcp_connection.html).
- **Licence gate:** **Archicad Collaborate or Archicad Max subscriptions only.** Archicad Studio, perpetual licences and AC25-29 do not get it.
- **Tools** (https://help.graphisoft.com/AC/30/INT/Topics/001_GettingHelp/AI_Assistant/SupportedMCPTools.html). The help page lists 10 groups, not tool names. Read groups: Model Query, Data Extraction & Analytics, Element Inspection, Model Health & QA. Write groups: Batch Edits & Parameter Operations, Teamwork reserve and release, Favorites and attribute application, Property and Classification management, Keynote management. Command Execution runs Archicad **menu commands**. The page does not describe element *creation* such as walls or slabs, and it mentions no arbitrary-code tool. "All model-changing actions remain subject to explicit user approval", with one undo step each. The limitations page says MCP can only do what the Archicad API exposes.

---

#### Part C: Recommendations

##### C1. t3lab_mcp-sketchup: write our own and borrow the design from zinin/sketchup-mcp2 (do not fork mhyrr)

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

##### C2. t3lab_mcp-archicad: no C++ add-on of our own; build a sidecar on the JSON API and Tapir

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

#### Source list (all read on 2026-12-02)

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

### C.2 Tekla Structures: Open API and prior art for t3lab_mcp-tekla (T38)

Research date: 2026-12-07. All pages below were read on 2026-12-07 unless noted. The research was web only: nothing was installed, downloaded or run.
"Not verified" means I could not confirm the point from a primary page. GitHub star counts are as shown on 2026-12-07.
Several Tekla reference pages for 2026 are labelled "alpha" in search results; the 2024 and 2025 pages were used to cross-check them.

---

#### Part A: How the Tekla Open API works

##### A1. Connecting from an outside process

| Question | Finding | Source |
|---|---|---|
| How do I connect? | Create `new Tekla.Structures.Model.Model()`, then call `GetConnectionStatus()`. It returns `true` when the connection works. You must do this before you use any other Open API object. | https://developer.tekla.com/documentation/check-connection-between-application-and-tekla-structures ; https://developer.tekla.com/doc/tekla-structures/2026/get-connection-status-method-71952 |
| Must Tekla run, with a model open? | Yes. Tekla Structures must be running and a model must be open. The page says an application cannot assume Tekla is already running, so check at start. | same page as above |
| Licence for the user's Tekla? | The connection page does not mention a licence. A running Tekla is needed, so it is licensed in practice. Whether the external process needs anything extra at run time is **not verified**. | same page |
| Licence for the developer? | "You need a Tekla Structures license to develop with the Tekla Open API." Options: a student licence, a 30-day trial, or the Tekla Partners Program Suite licence. | https://developer.tekla.com/documentation/get-started-tekla-structures-open-api |
| Out of process (own .exe) or inside Tekla? | Both are supported. The setup page describes a console, WinForms or WPF application and says: for deployment, copy applications into the Tekla extensions folder. A separate exe that is started by the user also works, because the connection page assumes an outside process. Plug-ins (code that runs inside Tekla and shows in the UI) are described in the `CommitChanges` page as "dependent" and "non-dependent". | https://developer.tekla.com/documentation/check-connection-between-application-and-tekla-structures ; https://developer.tekla.com/doc/tekla-structures/2025/commit-changes-method-52949 |
| Which wire does it use? | Not documented in the pages I read. The packages depend on `Trimble.Remoting`, and a community MCP project mentions "non-default pipe names", so it is probably remoting over a named pipe. This is an inference. **Not verified.** | https://www.nuget.org/packages/Tekla.Structures ; https://github.com/tempalg1n/tekla-mcp-server/releases |
| Several Tekla instances? | One MCP project says it cannot choose between several running Tekla instances of the same version. So expect "one instance per version". How the API picks an instance is **not verified**. | https://raw.githubusercontent.com/tempalg1n/tekla-mcp-server/main/README.md |
| Lost connection | A search snippet for the drawing API says there is no way to re-establish a lost connection. One MCP project (v0.8.0) added "recovery after Tekla restarts" but says reconnect is not active on 2024 and later. Treat a Tekla restart as "start the process again". | https://developer.tekla.com/doc/tekla-structures/2024/get-drawings-method-23441 (snippet) ; https://github.com/tempalg1n/tekla-mcp-server |

##### A2. Versions, NuGet and .NET

| Point | Finding | Source |
|---|---|---|
| NuGet per version | The packages are published per Tekla year: `Tekla.Structures.Model` has 2024.0.0 to 2024.0.4, 2025.0.0 and later builds, and 2026.0.0 to **2026.0.4 (25 Nov 2026)**. The first number is the Tekla year. This is my reading of the version list; there is no stated policy on the page. | https://www.nuget.org/packages/Tekla.Structures.Model |
| One build per year? | Practice says yes. Release notes for 2025 say the developer kit "contains changes that break binary compatibility. However, source compatibility is preserved", so you must recompile. A community MCP project went from a "universal build" to **one build per Tekla version (2021-2026)** in v0.6.0. Whether one build can run on two Tekla years is **not verified**. | https://developer.tekla.com/documentation/tekla-structures-2025-open-api-release-notes ; https://github.com/tempalg1n/tekla-mcp-server/releases |
| Assembly binding | 2024 notes: the Open API assemblies are no longer registered in the GAC, and COM support was removed. The setup page tells you to add the `TSAppConfigPatcherTask` NuGet package and a `Directory.Build.props` file, so that the right `exe.config` (binding redirects) is created. Tekla creates the matching `exe.config` for applications in the extensions folder when it starts. | https://developer.tekla.com/documentation/tekla-structures-2024-open-api-release-notes ; https://developer.tekla.com/documentation/check-connection-between-application-and-tekla-structures |
| .NET for 2024 | .NET Framework 4.8 or newer is required to compile tools against the 2024 libraries. ".NET 6, 7, and 8 are not yet supported to compile tools." | https://developer.tekla.com/documentation/tekla-structures-2024-open-api-release-notes |
| .NET for 2025 and 2026 | The connection page (the 2024 version of the text) says: target .NET Framework 4.8 or higher. The 2026 NuGet packages differ: `Tekla.Structures` ships `net48` and `netstandard2.0`; `Tekla.Structures.Model` 2026.0.4 ships `netstandard2.0` only; `Tekla.Structures.CommonObjects` 2026.0.4 ships `net48` and `net8.0-windows7.0`. This suggests that a .NET 8 process may be able to use the Model API from 2026, but **no primary page says so, and the 2025 and 2026 release notes that I read do not mention .NET 8. Not verified.** Safe choice: .NET Framework 4.8, 64-bit. | https://www.nuget.org/packages/Tekla.Structures ; https://www.nuget.org/packages/Tekla.Structures.Model ; https://www.nuget.org/packages/Tekla.Structures.CommonObjects ; https://developer.tekla.com/documentation/tekla-structures-2026-open-api-release-notes |
| 64-bit | 2026 notes: "Extensions that use Tekla Open API now support only 64-bit platforms." | https://developer.tekla.com/documentation/tekla-structures-2026-open-api-release-notes |
| Older versions (2023 and earlier) | Not covered here. Not verified. |  |

##### A3. Threads, long calls, commit and undo

- **Threads.** I found no Tekla page on thread safety, so "is it safe to call the Model API from several threads" is **not verified**. Design rule: one worker thread owns the `Model` object and runs one call at a time. A Tekla support page says only that Tekla itself uses several threads internally (https://support.tekla.com/article/tekla-structures-and-central-processing-unit-cpu-usage). The Model API tips and FAQ download that might answer this is behind a sign-in (https://developer.tekla.com/documentation/download-tekla-model-api-tips-and-faq), so I could not read it.
- **Long calls.** No documented timeout was found (not verified). One MCP project says large whole-model scans need paging because of client timeouts and has tuned for 400,000-object models (https://github.com/tempalg1n/tekla-mcp-server). Plan for paging and a per-call deadline in our own wire.
- **`Model.CommitChanges()`.** The reference says: it "commits the changes made to the model database so far. One commit is something that a user can later on undo with the undo command." So one commit is one undo step. It also says a commit "launches the drawing of the changed product model to the visible views" (a redraw cost). It warns that a dependent plug-in should never commit, and that non-dependent plug-ins need a separate commit when they create objects. The overload `CommitChanges(string)` exists; what the string does (for example an undo label) is **not verified**. Sources: https://developer.tekla.com/doc/tekla-structures/2025/commit-changes-method-52949 ; https://developer.tekla.com/doc/tekla-structures/2025/commit-changes-method-string-52950.
- **What this means for T3Lab.** Several `Insert`/`Modify` calls followed by one `CommitChanges()` should be one user-visible undo step, which matches "one apply is one undo step". That follows from the quote above but I did not find a page that states it for a batch, and I did not verify whether an uncommitted `Modify` is visible to a read in the same session. **Not verified; to be tested on a copy model.** The user's undo in the Tekla UI is described at https://support.tekla.com/doc/tekla-structures/2025/mod_undo_history (not read).
- **`Operation.BeginMassOperation` / `EndMassOperation`.** I could not find the reference page, so their effect on commits and speed is **not verified**.
- **Drawings are separate.** The Drawing API has its own `CommitChanges`. One MCP project reports that drawing edits that say "committed" are not saved to disk until a save call, and that Tekla drops unsaved drawing edits when the model is reopened. Treat drawing writes as a later phase. Sources: https://developer.tekla.com/api/28/guid/bc26a611-bd6a-535a-4461-943b8bf5351c ; https://github.com/tempalg1n/tekla-mcp-server.

##### A4. Reading the model

| Need | API (class or method) | Notes and source |
|---|---|---|
| All objects, or by filter | `ModelObjectSelector.GetAllObjects()`, `GetObjectsByFilter(FilterExpression)`, `GetObjectsByFilterName(string)` (a named Tekla filter), `GetFilteredObjectsWithType` | Returns an enumerator. Filters are built with `BinaryFilterExpression` (for example part name, `StringOperatorType.IS_EQUAL`) and combined with a `FilterExpressionCollection`. Community post reports the docs are thin. https://developer.tekla.com/doc/tekla-structures/2025/model-object-selector-class-53042 ; https://developer.tekla.com/doc/tekla-structures/2026/get-objects-filter-method-72048 ; https://benkoshy.github.io/2024/07/09/how-to-filter-tekla-model-objects-by-part-position.html |
| Test one object against a filter | `Operation.ObjectMatchesToFilter(ModelObject, FilterExpression)` | https://developer.tekla.com/doc/tekla-structures/2026/object-matches-filter-method-model-object-filter-expression-73262 |
| What the user selected | The UI selector (`Tekla.Structures.Model.UI.ModelObjectSelector`, `GetSelectedObjects()`) | I did not open this page. **Not verified.** |
| Parts and assemblies | Part classes such as `Beam` come back from the selector (the class page's sample casts to `Beam`). How to reach the assembly and its main part from a part (`GetAssembly()`) is **not verified**. | https://developer.tekla.com/doc/tekla-structures/2025/model-object-selector-class-53042 |
| Numbering state | `Operation.IsNumberingUpToDate(ModelObject)` (assembly, part, rebar; the 2024 page also lists surface treatment, pour object, break), `Operation.IsNumberingUpToDateAll()` (whole model, "much faster" than one by one), `Operation.IsNumberingAllowed()`. | https://developer.tekla.com/doc/tekla-structures/2026/numbering-date-all-method-73255 ; https://developer.tekla.com/doc/tekla-structures/2026/numbering-allowed-method-73253 |
| Numbering side effect | In 2026, `CreateNCFilesFromSelected` now returns `false` when numbering is out of date. | https://developer.tekla.com/documentation/tekla-structures-2026-open-api-release-notes |
| User-defined attributes (UDA) | `ModelObject.GetUserProperty(name, ref value)` (double, int, string overloads), `GetAllUserProperties(ref Hashtable)`, `SetUserProperty(...)`, `SetUserProperties(...)`. A change needs `Modify()` and a commit (the exact rule is **not verified**). | https://developer.tekla.com/doc/tekla-structures/2026/get-user-property-method-72011 ; https://developer.tekla.com/doc/tekla-structures/2026/get-all-user-properties-method-71993 ; https://developer.tekla.com/doc/tekla-structures/2026/set-user-properties-method-72022 |
| Report properties (weight, profile, material, ...) | The `ModelObject` class page says the correct report-property names are found in the Template Editor. The exact method names (`GetReportProperty` and the "all" variant) are **not verified**. | https://developer.tekla.com/doc/tekla-structures/2025/model-object-class-52987 |
| Drawings | `DrawingHandler.GetDrawings()` returns a `DrawingEnumerator`; `DrawingHandler.GetDrawingSelector().GetSelected()` gives the drawings selected in the drawing list; `DrawingObjectSelector.GetSelected()` gives objects inside an open drawing; `DrawingUpToDateStatus` is an enum. A drawing connection also needs Tekla running with a model open. | https://developer.tekla.com/doc/tekla-structures/2024/get-drawings-method-23441 ; https://developer.tekla.com/doc/tekla-structures/2024/get-selected-method-25590 ; https://developer.tekla.com/doc/tekla-structures/2024/drawing-date-status-enumeration-23505 |

---

#### Part B: Prior art and licence

##### B1. Existing MCP servers and AI tools for Tekla

| Project | Licence | State (2026-12-07) | How it works | Tools |
|---|---|---|---|---|
| **teknovizier/tekla_mcp_server** https://github.com/teknovizier/tekla_mcp_server | **GPL-3.0** | about 77 stars, 27 forks, 479 commits. Last commit 1 Dec 2026 (adds an HTTP transport; 0.2.4 on 30 Nov). **No GitHub releases.** | Python 3.13 or later. A `tekla_path` setting points to the Tekla `bin` folder. For 2026 it needs `<tekla_path>\Net48Runtime`. The note about a `clr` package conflict suggests pythonnet; the README does not say so (inference). Tekla must be running with a model open. Tested on Tekla 2022 and 2026. | Toolset groups: Selection, View, Properties, Components, Operations, Drawings, Modeling. The tool list is in a separate Reference file (not read). A read-only mode exists. No statement about undo. |
| **tempalg1n/tekla-mcp-server** https://github.com/tempalg1n/tekla-mcp-server | **MIT**, "not affiliated with Trimble" | about 9 stars, 8 forks, 114 commits. **v0.9.0 on 19 Oct 2026**, v0.8.1 on 1 Oct, v0.8.0 on 30 Sep, v0.7.0 on 23 Jul, v0.6.0 on 8 Jul (the release page omits the year; 2026 is implied by the changelog links and the commit dates). Labelled "early development". | stdio MCP server on the same PC as Tekla, no network calls. **One zip per Tekla version (2021-2026).** It uses the Open API. The language of the host process is not stated in the pages I read. | 120 tools in 7 toolsets: core 4, model 42, analytics 10, files 3, drawings 54 (experimental), scripting 5, visual 2. Read-only mode. Writes default to `apply=false` (a plan only); each write reports `planned`, `committed`, `partial` or `unknown`; Tekla's Ctrl+Z can undo committed model changes. A checked C# script tool runs read-only unless the user approves the exact source. Versions 2021 and 2023 were run on live models; 2025 and 2026 are in field use; 2022 and 2024 are built but not yet run. |
| Others seen only in directory listings (not verified) | YuriyKirillov's server (Glama, pythonnet, example for Tekla 2023); pawellisowski/tekla-api-mcp (npm, serves API docs, no live model); a "martin9020" server on PulseMCP (about 80 tools). I did not open any of them. | | | |
| **Trimble, official** | Not applicable | Tekla Structures 2026 has an "AI Model and Drawing Assistant", described as an **early preview feature distributed through Trimble Labs** for modelling by natural language (article of 13 Mar 2026). I found **no official Trimble MCP server for Tekla**. The only Trimble MCP news in my searches was for SketchUp. | In-app assistant, not an open API for outside agents. | https://constructionmanagement.co.uk/trimble-announces-tekla-2026-updates/ ; https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling |

Sources for the table: the two repository pages and their README, `/commits/main` and `/releases` pages (tempalg1n only). The GitHub API returned 403, so activity dates come from the commit and release pages. The teknovizier tool count of 23 that appeared in a search snippet is old and probably out of date; I did not confirm it.

What we can learn: the live projects both use the Open API from a separate process, both make writes a dry run first, and one needed a separate build per Tekla year. Neither is a base to copy: one is GPL-3.0 and Python, and the other is early and very large (120 tools).

##### B2. Licence and terms for building and shipping a tool

| Point | Finding | Source |
|---|---|---|
| Own use | "You can develop Tekla Structures, Tekla PowerFab, Tekla Tedds and Tekla Structural Designer applications for your own use." | https://developer.tekla.com/policy |
| Distribute or sell | "if you want to distribute and sell those applications for third parties you will need to be member of Tekla Partners Program." Trimble may grant or reject the application. Membership has an annual fee. | https://developer.tekla.com/policy |
| Partner terms | Clause 3.3 allows distribution of Applications (free or paid) after prior written notice to Trimble and payment of the Annual Fees. The partner licence is for the Partner Program only; the Software may not be used to develop other software except the Applications; no reverse engineering; no claim of Trimble endorsement; you own your application's IP. The Partner Suite software cannot be used for commercial modelling, detailing or fabrication. | https://developer.tekla.com/special-terms-and-conditions-tekla-partners-program |
| Redistribute Tekla DLLs | The pages I read **do not address redistributing Open API assemblies**. They forbid distributing "the Software" itself. The NuGet page for `Tekla.Structures.Model` gives no licence type, only a "License Info" link that I did not read. **Not verified.** The EULA (2024) defines an "Application" as code that uses the Open API (https://tekla.com/assets/documents/TrimbleTeklaEULA2024%20(eng-us).pdf, only seen in search snippets). |  |
| Safe approach | Do not ship Tekla DLLs. Resolve them from the user's own Tekla installation at run time (teknovizier does this with `tekla_path`), or reference the public NuGet packages only at build time. The owner should ask Trimble or a lawyer before T3Lab distributes anything outside the office. | inference |

---

#### Part C: Recommendation

##### C1. Shape of the T3Lab program part

**Build a small .NET Framework 4.8 (x64) console process, `T3LabTekla.exe`, that connects to the running Tekla through the Open API and speaks the T3Lab wire; add the usual Python `bridge.py`. Do not write a Tekla plug-in.** Repository: `thanhtranarch/t3lab_mcp-tekla`.

Reasons:
- **Same contract as the other hosts.** `bridge.py` in `%APPDATA%\T3LabTekla\` speaks MCP to the Harness and the T3Lab wire to the .NET process: 127.0.0.1 only, one JSON object per line, a token, and a `health` answer. Nothing special is needed in the Core.
- **Open API is made for outside processes.** The official sample is a console application that creates a `Model` and checks `GetConnectionStatus()`. A crash in our code does not take Tekla down.
- **A plug-in is worse for us.** It runs inside Tekla, is tied to Tekla's UI and extension loading, needs a per-year build anyway, and the docs warn plug-ins about committing (it would break the user's undo). An out-of-process tool decides itself when to commit.
- **.NET Framework 4.8 is the only target the primary pages confirm** (2024). Do not use .NET 8 until it is confirmed for 2025 and 2026 (A2).
- **Threads.** One thread owns the `Model`; the wire listener queues requests and the worker runs them one by one with a per-call deadline and paging for big results.
- **Per-year builds.** Build one set per supported Tekla year, selected by the NuGet package version. Package or load: either a zip per year (what tempalg1n does) or one launcher that picks the build from the Tekla installation found. The launcher choice is open; test whether one build can run on two years before deciding.
- **No DLLs shipped.** Use `Tekla.Structures*` NuGet packages at build time and resolve DLLs from the user's Tekla folder at run time, to stay clear of redistribution questions (B2). The `TSAppConfigPatcherTask` package gives the right `exe.config` for development; for a release, test how the config is created when the exe starts outside the extensions folder (**not verified**).
- **`health`** answers: the connection status (`GetConnectionStatus()`), the Tekla year and build we are bound to, the model name (names of the API members **not verified**), the tool-part version, and "busy" while a call runs. If Tekla is not running or no model is open: `ok:false` with a plain message.

##### C2. First tool list (Revit-tool style)

Read tools run at once; write tools wait for approval and take `dryRun`.

| Tool | Type | Does | Main API |
|---|---|---|---|
| `tekla_status` | read | Connection, Tekla year, model, numbering state, UI busy | `Model`, `Operation.IsNumberingUpToDateAll()` |
| `query_objects` | read | Find objects by type, name, profile, material, class, phase or a named filter. Paged. Returns id, type, name, position, profile | `ModelObjectSelector`, `BinaryFilterExpression`, `GetObjectsByFilterName` |
| `get_object_properties` | read | Geometry basics and report properties of one or more objects | `ModelObject` report properties (names to check) |
| `get_udas` | read | All UDAs of objects | `GetAllUserProperties` |
| `get_selection` | read | What the user selected in the model | UI `ModelObjectSelector` (check) |
| `get_assembly` | read | Assembly, main part, secondary parts, sub-assemblies | assembly API (check) |
| `numbering_status` | read | Up to date or not, whole model or per object | `IsNumberingUpToDate`, `IsNumberingUpToDateAll` |
| `list_drawings` | read | Drawings with name, type, mark and up-to-date status; selected drawings | `DrawingHandler.GetDrawings()`, `DrawingUpToDateStatus` |
| `set_uda` | write, dry run | Set one UDA on many objects; the dry run lists old and new values | `SetUserProperty`, `Modify`, one `CommitChanges` |
| `set_part_properties` | write, dry run | Name, class, material, profile, phase, finish (allow-list) | `Modify`, one `CommitChanges` |
| `run_code` (later, gated) | write | Equivalent of the other hosts' eval tool: always asks, or off by default. | |

Rules that follow T3Lab's host contract: agents change the open model only through these tools, never by writing the model folder or drawing files (`HOST_DRAWING_RULE`). Insert, delete, numbering runs and drawing creation or edits are **phase 2**. Numbering runs change many objects and can be long; drawings need their own save step (A3).

##### C3. Review before apply

1. The agent calls a write tool with `dryRun: true` (the default). The .NET process reads the objects, makes no change, and returns a plan: for each object the id, the field, the old value, the new value, and a count. Objects with a numbering state of "not up to date", or objects locked by another user in a multi-user model (how locks show in the API is **not verified**), are listed as skipped with a reason.
2. The Harness shows the plan in the same approval card as other hosts. After approval the agent repeats the call with `apply: true` and the plan's hash. If the model changed in between, the hash fails and the user sees a new plan.
3. The tool applies all `Modify` calls and then **one `CommitChanges()`**. The audit row stores the plan, the result and the object ids. The user can undo the whole change with Ctrl+Z in Tekla (to be tested, see A3). T3Lab should not offer its own undo for Tekla.
4. After apply, the tool reads the objects again and compares them with the plan. A mismatch gives `partial` and the list of failed objects. This matches the `planned`/`committed`/`partial` outcome words that tempalg1n uses; that is a sensible convention to copy.

##### C4. Supported Tekla versions

Target **Tekla Structures 2024, 2025 and 2026** (NuGet packages exist for all three, and 2026.0.4 is current as of 25 Nov 2026). Test first on 2026 and the version the CnS and Prefab teams run today (the owner's question Q7; not known). Versions 2023 and older: not verified, not planned. Tekla releases a new year in about February to March (2026.0.0 was published on 11 Feb 2026), so plan a rebuild each spring. The first release should say which years it supports.

##### C5. Risks

| Risk | Detail | Mitigation |
|---|---|---|
| **Licence to ship** | Own use is free; distributing to third parties needs Tekla Partners Program membership with an annual fee, and Trimble can refuse. DLL redistribution is not addressed in the pages I read. | Ask the owner what the audience is. For the first release keep to internal use; do not ship Tekla DLLs; get Trimble's or a lawyer's answer before any public release. |
| **Version tie** | Binary compatibility can break between years; NuGet packages are per year; 2024 removed the GAC and COM; 2026 is 64-bit only. | One build per year, a `health` field with the Tekla year, a pin per year in `addins.lock.json`, a rebuild each spring. |
| **.NET target** | .NET 8 support for 2025 and 2026 is unconfirmed; the 2026 package targets are mixed. | Stay on .NET Framework 4.8 until a primary page says otherwise. |
| **Undo and commit** | One commit equals one undo step, but batch behaviour, visibility of uncommitted edits and `BeginMassOperation` are not verified. A commit also redraws views, so very many commits are slow. | Always one commit per apply; test on a copy of a real model; keep dry run on by default. |
| **Threads and big models** | No thread-safety statement; models of 400,000 objects need paging. | One worker thread, per-call deadline, page size limit, return counts first. |
| **Single instance, no reconnect** | A Tekla restart drops the connection; several instances of one version are not handled well by existing tools. | Report `ok:false`, restart the process on the next call; pick the instance by process id (not verified). |
| **Teams' real use** | Rebar, numbering and drawings are the heavy parts of CnS and Prefab. The read tools above cover little of drawings, and drawing edits are only experimental in the community tools. | Ship read tools first; ask the teams for the top five tasks (plan Q7). |
| **Third-party code** | GPL-3.0 (teknovizier) cannot be copied into a T3Lab part; tempalg1n is MIT but early. | Read for ideas only; write our own code. |

---

#### Source list (all read on 2026-12-07 unless noted)

- https://developer.tekla.com/documentation/check-connection-between-application-and-tekla-structures
- https://developer.tekla.com/documentation/get-started-tekla-structures-open-api
- https://developer.tekla.com/documentation/how-tekla-open-api-works
- https://developer.tekla.com/documentation/tekla-structures-2024-open-api-release-notes ; .../tekla-structures-2025-open-api-release-notes ; .../tekla-structures-2026-open-api-release-notes
- https://developer.tekla.com/doc/tekla-structures/2026/get-connection-status-method-71952 (search result)
- https://developer.tekla.com/doc/tekla-structures/2025/commit-changes-method-52949 ; .../commit-changes-method-string-52950 (search result)
- https://developer.tekla.com/doc/tekla-structures/2025/model-object-selector-class-53042 ; 2026 pages for `GetObjectsByFilter`, `ObjectMatchesToFilter`, `IsNumberingUpToDate(All)`, `IsNumberingAllowed`, user-property methods; 2024 pages for `GetDrawings`, `DrawingSelector.GetSelected`, `DrawingUpToDateStatus` (all search results, not opened in full)
- https://developer.tekla.com/policy ; https://developer.tekla.com/special-terms-and-conditions-tekla-partners-program
- https://tekla.com/assets/documents/TrimbleTeklaEULA2024%20(eng-us).pdf (search snippet only)
- https://www.nuget.org/packages/Tekla.Structures ; /Tekla.Structures.Model ; /Tekla.Structures.CommonObjects
- https://help.trimble.com/doc/tekla-structures/2026/sys_tekla_open_api (thin page; no .NET or licence detail)
- https://support.tekla.com/article/tekla-structures-and-central-processing-unit-cpu-usage ; https://support.tekla.com/doc/tekla-structures/2025/mod_undo_history (search results, not read)
- https://developer.tekla.com/documentation/download-tekla-model-api-tips-and-faq (sign-in, not read)
- https://github.com/teknovizier/tekla_mcp_server ; /commits/main ; raw README.md ; raw docs/quickstart.md
- https://github.com/tempalg1n/tekla-mcp-server ; /releases ; /commits/main ; raw README.md
- https://benkoshy.github.io/2024/07/09/how-to-filter-tekla-model-objects-by-part-position.html (search result)
- https://constructionmanagement.co.uk/trimble-announces-tekla-2026-updates/ ; https://news.trimble.com/2026-04-28-Trimble-Links-SketchUp-with-Anthropics-Claude,-Bringing-New-Conversational-AI-powered-Capabilities-to-3D-Modeling (search result); the Trimble Tekla 2026 press release returned 403
- https://api.github.com/... (403, not read)

Not verified: the wire and process model behind the Open API; Tekla versions older than 2024; whether a .NET 8 process can use the Model API in 2025 or 2026; thread safety; `CommitChanges(string)`, `BeginMassOperation`, and whether several edits in one commit undo as one step; whether uncommitted edits are visible to reads; UI selection and assembly API names; report-property method names; how model locks appear in multi-user models; redistribution of Open API DLLs and the NuGet licence; whether one build runs on two Tekla years; the tool list of teknovizier's server; the other servers named only in directories.
