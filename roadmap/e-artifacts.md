# Appendix E — Artifacts, as in Claude (T48 design, tasks A01–A20)

Written in T48 on 2026-12-07 (owner request: "cho t3lab harness hỗ trợ tạo artifact như claude").
Inside this appendix, "section 5.2" means E.5.2. Task status is in section 7 of Part 1.

| | |
|---|---|
| Status | Design, 2026-12-07. No code yet. Owner request: "cho t3lab harness hỗ trợ tạo artifact như claude". |
| Written from | Branch `claude/admiring-euler-cc4xux`. Files named here were checked with grep; new files are marked "new". |
| Task rules | The rules, STD checks, hot-file names (I18N, API, WIRE, DOCS), sizes and tiers are those of Appendix B.7.1. Task ids here are A01, A02 …; owner questions are QA1 … |
| Labels | **[DECISION]** = decided here. **[ASSUMPTION]** = believed, must be proved by the named task. **[DECISION NEEDED]** = the owner answers (section 9). |

### E.1 Summary

1. An **artifact** is one standalone piece of content that an agent makes in a chat: a report
   page, a chart, a diagram, a schedule table, a small calculator. It shows in a panel next to the
   chat, has versions, and can be copied or saved.
2. Six types first: `markdown`, `code`, `csv`, `svg`, `mermaid`, `html`. No React type.
3. Agents use four tools: `artifacts.create`, `artifacts.update`, `artifacts.read`,
   `artifacts.list`. They never ask the user: an artifact changes nothing outside the app.
4. Text lives in SQLite next to the events, per chat, with every version kept. Events
   `artifact.created` / `artifact.updated` / `artifact.deleted` carry no text.
5. **Security is the main part.** Model-written content never touches the app page. It is drawn in
   a frame with an opaque origin, two layers deep, with a CSP that allows no network at all. The
   app's own CSP and the Tauri capabilities do **not** get wider.
6. Phase 1: native agent, the six types, panel, versions, copy, save from the UI. Phase 2: Hub
   tools for Claude Code and Codex, "Open as artifact" on code blocks, export to the project
   folder, phone. 20 tasks; wave 1 has five that share no file.

### E.2 What an artifact is

#### E.2.1 Examples for BIM users

| The user asks | Artifact | Type |
|---|---|---|
| "Report the doors without a fire rating" | A page with a summary and a table | `markdown` |
| "Door schedule for level 2" | A table that copies into Excel in one click | `csv` |
| "Wall area per type as a chart" | A bar chart drawn as SVG | `svg` |
| "Draw our RFI workflow" | A flow diagram | `mermaid` |
| "A calculator for stair risers" | A small page with inputs and a result | `html` |
| "A pyRevit script that renames sheets" | Code with a Copy button | `code` |
| "Issue report for the client" | A styled one-page report | `html` (no scripts needed) |

An artifact is **not** a `t3ui` block. `t3ui` blocks (`packages/protocol/src/uiBlocks.ts`,
`apps/desktop/src/views/UiBlocks.tsx`) stay inline in the answer and act on Revit ("Select in
Revit", "Open sheet"). An artifact is inert content: it cannot call any tool.

#### E.2.2 Types **[DECISION]**

| Type | Text is | Drawn by | Scripts |
|---|---|---|---|
| `markdown` | Markdown (headings, lists, tables, code, bold, italic, links as text) | App turns it into safe HTML; shown in the frame | Never |
| `code` | Source text plus `language` | App, with `CodeBlock` (`AnswerBlocks.tsx`): plain text nodes, no frame | Never |
| `csv` | CSV with a header row | App, with `AnswerTable`; Copy uses `copyRows` (`core/clipboard.ts`), so it pastes into Excel | Never |
| `svg` | One `<svg>` element | The frame, scripts off | Never |
| `mermaid` | Mermaid text | Mermaid runs inside the frame; result shown scripts off | Only the bundled library |
| `html` | A full page or a fragment, with inline CSS and JS | The frame, scripts on | Model-written JS, in the sandbox only |

- **React: never as its own type.** It needs a compiler and a package source at run time. Both
  mean a CDN or a large bundled tool chain, and the Harness is offline-first. Plain HTML and JS
  cover calculators and charts. Revisit only if the owner asks.
- **Why `csv`:** BIM people live in Excel. The app already has the table view and the
  copy-as-table code. It costs one small parser.
- The chat has no Markdown renderer and no HTML sanitizer today (answers are text, code blocks
  and tables). This design does not add a sanitizer to the app page. See 5.1.

#### E.2.3 Limits **[DECISION]**

| Limit | Value | Where |
|---|---|---|
| Text of one version | 256 KB of UTF-8 (`mermaid`: 32 KB) | Refused by the tool with a clear error |
| Title | 120 characters, one line | Tool |
| Versions kept per artifact | 50; the oldest are dropped, version numbers never reused | Store |
| Artifacts per chat | 200 | Tool |
| `csv` shown | First 5 000 rows, 50 columns; the note says how many are hidden | UI |
| Images | Only `data:` and `blob:` URLs, counted inside the 256 KB | Frame CSP |

Constants go in the new `packages/protocol/src/artifacts.ts`.

### E.3 How agents make and update artifacts

#### E.3.1 Tools for the native agent **[DECISION]**

A new built-in tool server `artifacts` (new `apps/core/src/tools/artifacts.ts`, added in
`apps/core/src/app.ts` next to `FilesServer`). Model-facing names come from `toolId`
(`apps/core/src/tools/host.ts`): `artifacts__create` and so on.

| Tool | Arguments | Result (short text) |
|---|---|---|
| `artifacts.create` | `title`, `type`, `text`, `language?` (for `code`) | `Created artifact art_… v1 "<title>"` |
| `artifacts.update` | `id`, then **either** `text` (full) **or** `replace: [{ old, new }]`; optional `title`, `baseVersion` | `Updated art_… to v3` |
| `artifacts.read` | `id`, `version?` | The text, with its version |
| `artifacts.list` | — | Ids, titles, types and versions of this chat |

- **Replace patch.** Each `old` must occur **exactly once** in the latest text. If one does not,
  nothing changes and the error names the entry. This keeps updates cheap in tokens.
- `baseVersion` is optional; when given and not the latest, the call fails with the latest number.
- A tool sees only the artifacts of its own chat (`CallContext.conversationId`).
- No model id appears anywhere. Tests use `"test-model"` with the mock provider.
- The tool descriptions are the only instruction. No new line in the system prompt in phase 1.

#### E.3.2 Risk class and approvals **[DECISION]**

`create` and `update`: `risk: "write"`, `selfApproval: true`. `read` and `list`: `risk: "read"`.

- The result: no approval card in any mode, and they also run in **Read-only**
  (`decidePermission` in `packages/protocol/src/permissions.ts` lets `selfApproval` calls
  through). A deny rule written by the user still stops them.
- Reason: an artifact is a form of answer. It writes no file, no model, no memory. Asking would
  train users to click Allow without reading.
- The safety is not in the approval. It is in the frame (section 5).
- The tools do not set `externalContent`: they only return text the run wrote itself.
- **Credential check.** `create` and `update` run `scanText` (`packages/protocol/src/scan.ts`).
  A `credential` finding refuses the call ("the text holds what looks like a key"). Other
  finding kinds are ignored, because `hidden_html` would flag every HTML page.

#### E.3.3 External agents (Claude Code, Codex over ACP) — phase 2

- **Hub tools** `artifact_create`, `artifact_update`, `artifact_read` are added to
  `HUB_TOOL_DEFS` (`apps/core/src/hub/tools.ts`). They call the same service. A Hub token acts
  only for its run's chat, as today.
- **"Open as artifact"** — a user action. A code block with language `html`, `svg`, `mermaid`,
  `markdown` or `csv` in **any** agent's answer gets a button. It calls the RPC `artifact.create`
  with `from.kind: "user"`. This works with agents that never heard of the tools.

#### E.3.4 Fenced blocks in plain answers **[DECISION]**

A fenced block does **not** become an artifact by itself. Reasons: no surprise panel while
reading, no second parser path for the security review, and `splitAnswer` / `splitBlocks` stay
as they are. The user's button (3.3) covers the need.

### E.4 Storage, versions and events

#### E.4.1 Where **[DECISION]**

SQLite, one new migration at the end of `MIGRATIONS` in `apps/core/src/db/database.ts`:

| Table | Columns |
|---|---|
| `artifact` | `id` (`art_` + ULID), `conversation_id` (FK, delete cascades), `project_id` (nullable), `title`, `type`, `language`, `latest_version`, `created_at`, `updated_at`, `deleted_at` |
| `artifact_version` | `artifact_id`, `version`, `text`, `bytes`, `sha256`, `created_at`, `run_id`, `event_id`, `author_kind`, `author_id`, `author_label` |

- Why not files in the data folder: one transaction with the event, deleted with the chat, same
  backup as the chat.
- **Per chat.** `project_id` is stored so a project-wide list can come later without a migration.
- A version row never changes. "Restore v2" makes a new version with the text of v2.

#### E.4.2 Events

Three new types in `EVENT_TYPES` (`packages/protocol/src/events.ts`): `artifact.created`,
`artifact.updated`, `artifact.deleted`. Payload: `{ artifactId, title, type, version, bytes,
sha256 }`. **No text**, like the change set events. `from` is the agent (or the user for "Open
as artifact" and delete); `causedBy` is the `tool.call`.

- **Replay and reload:** the UI builds cards from the events and loads text with
  `artifact.get { id, version }`. Version rows never change, so a replay shows the right text.
- **Run summary** (phase 2): `summarizeRun` gets `artifacts: { id, title, type, version,
  action }[]`; `RunSummaryCard.tsx` shows a row "Artifacts (N)".
- **Audit log** (phase 2, after the plan's T01 is merged; `audit.ts` is not on this branch):
  actions `artifact_created`, `artifact_updated`, `artifact_deleted`, `artifact_exported`.

#### E.4.3 Deleting

`artifact.delete { id }` is a user action at the PC. It sets `deleted_at` and empties `text` of
all versions. The events stay; the card shows "Deleted". Deleting the chat removes the rows.

**[ASSUMPTION]** The `tool.call` event of `create` / `update` still holds the text in `args`
(`apps/core/src/orchestrator/runner.ts` publishes `call.args`). Task A20 replaces it by a marker
if the model history allows it. Until then "Delete" hides the artifact but the chat's events
still hold the text.

#### E.4.4 Copy, save, export

| Action | Who | How | Approval |
|---|---|---|---|
| Copy | User | `copyText` / `copyRows` | None |
| Save as file | User | A download from a `Blob`, as `exportMarkdown` in `ChatView.tsx` does. Extensions: `.md`, `.csv`, `.svg`, `.mmd`, `.html`, or the language's own for `code` | None (the user picks the place) |
| Save as PDF (phase 2) | User | `markdown` only, through `documentPdf` (`apps/core/src/reports/docPdf.ts`) | None |
| Export to the project folder (phase 2) | Agent | New tool `artifacts.export { id, path }`: `risk: "write"`, `staged: true`, `fileWrite: { args: ["path"], undo: true }` — the same path as `files.write`, so it lands in the **change set** and the user reviews it | Change set review |

- An exported `.html` gets, as the first element of `<head>`, a `<meta http-equiv=
  "Content-Security-Policy">` with the frame's content rules (5.3), and the save dialog says:
  "An AI model wrote this page. It runs scripts when you open it in a browser."
- **Print:** not in phase 1. The frame has no `allow-modals`, so `print()` does nothing, and the
  app cannot print a frame of another origin. Save, then print from the browser or use the PDF.
- **Open in the browser: no button. [DECISION]** A browser tab gives the page a real address
  bar and the network. That is the phishing case in 5.6.

### E.5 Rendering and security

#### E.5.1 The threat and the rule

The app page holds the Core token (from `core_endpoint` / `core_status` in
`apps/desktop/src-tauri/src/lib.rs`). With it a script can apply Revit change sets, read keys
through tools, and change settings. The artifact text is written by a model that may have read a
poisoned PDF or web page (9.5 of `docs/architecture.md`).

**Rule: model-written markup is never parsed in the app's document.** Not as `innerHTML`, not
through a sanitizer, not as an `<img src>` of an SVG. In the app page, artifact text only ever
becomes a React text node (`code`, `csv`, View source). Everything else goes to the frame. So
one boundary holds all the risk, and one test set proves it.

#### E.5.2 The frame: two layers **[DECISION]**

```
App page (tauri origin, has the Core token)
 └─ <iframe sandbox="allow-scripts" allow="" referrerpolicy="no-referrer"
            src="http://127.0.0.1:<core port>/artifact-frame">      ← layer 1: the shell
      • static page from the Core, same bytes for everyone, no data, no token
      • opaque origin (no allow-same-origin, plus "sandbox" in its own CSP header)
      • gets the content by postMessage from the app
      └─ <iframe sandbox="allow-scripts" | sandbox="" srcdoc="…">   ← layer 2: the content
           • inherits the shell's CSP; a <meta> CSP makes it tighter per type
           • allow-scripts only for type html
```

- **Why a page from the Core and not `srcdoc` in the app:** a `srcdoc` frame inherits the
  **app's** CSP (`script-src 'self' 'wasm-unsafe-eval'`). Inline scripts of an `html` artifact
  would be blocked, and allowing them would mean `'unsafe-inline'` for the whole app. A page
  loaded from the network brings its own CSP. This is the pattern `ApsViewer.tsx` and
  `apps/core/src/aps/viewerPage.ts` already use (but that frame has `allow-same-origin`; this
  one must never have it).
- **Why two layers:** `connect-src` does not stop a page from **navigating itself**
  (`location = "http://…?data"`). The shell's CSP has `frame-src 'none'`, and a frame's
  navigations are checked against its parent's `frame-src`. So the content frame cannot go
  anywhere. The second gain: the shell keeps a heartbeat that the content cannot stop.
- **[ASSUMPTION]** WebView2 allows a `srcdoc` frame under `frame-src 'none'` (it is a local
  document, not a network load) and blocks every later navigation of it. Task A04 must prove
  this in a real WebView2 first. If it does not hold, the fall-back is one layer (the shell
  writes the content into itself) and A04 stops to ask.
- `sandbox` on the outer frame is exactly `allow-scripts`. Never `allow-same-origin`,
  `allow-forms`, `allow-popups`, `allow-modals`, `allow-downloads`, `allow-top-navigation*`.

#### E.5.3 The shell's headers (new `apps/core/src/artifacts/framePage.ts`)

```
content-security-policy:
  default-src 'none';
  script-src 'unsafe-inline' http://127.0.0.1:<port>/artifact-frame/;
  style-src 'unsafe-inline';
  img-src data: blob:;  font-src data:;  media-src data: blob:;
  connect-src 'none';  frame-src 'none';  child-src 'none';  worker-src 'none';
  object-src 'none';  base-uri 'none';  form-action 'none';
  frame-ancestors 'self' tauri://localhost http://tauri.localhost https://tauri.localhost
                  http://127.0.0.1:* http://localhost:*;
  sandbox allow-scripts
permissions-policy: camera=(), microphone=(), geolocation=(), clipboard-read=(),
                    clipboard-write=(), display-capture=(), usb=(), serial=(), bluetooth=()
x-content-type-options: nosniff      referrer-policy: no-referrer      cache-control: no-store
```

- `script-src` names the Core's own origin and path (the Core knows its port when it answers).
  `'self'` is not used, because the shell's origin is opaque. The path holds two files only:
  `shell.js` and, from A11, `mermaid.js`.
- The content frame gets a `<meta>` CSP as the first element of its `srcdoc`. For `markdown`,
  `svg` and the Mermaid result: `script-src 'none'` plus `sandbox=""`. For `html`: the inherited
  policy.
- The route is static and needs no token. It is served to local and remote callers. It never
  reads a query string and never returns artifact text.

#### E.5.4 Messages

| Direction | Message | Check |
|---|---|---|
| App → shell | `{ t3art: 1, kind: "render", type, html, scripts, theme }` | Shell reads it only when `event.source === window.parent` |
| Shell → app | `{ t3art: 1, kind: "ready" \| "beat" \| "size" \| "error", height?, text? }` | App reads it only when `event.source === frame.contentWindow`, and the shape passes a zod schema; `height` is clamped; `text` is shown as text |

The content frame can call `top.postMessage` itself. Its `source` is not the shell's window, so
the app drops it. No message from the frame ever triggers an RPC, a navigation or a clipboard
write. There is no "open link" message: **links in artifacts do not open**.

#### E.5.5 What each type goes through

| Type | Path |
|---|---|
| `markdown` | New pure function `markdownToHtml` (app side): escapes all text first, then adds a fixed set of tags. Raw HTML in the Markdown is shown as text. Links become `<span>` with the URL visible. Images only when the URL is `data:image/…`. The result goes to the frame, scripts off. Even a bug in this function lands in the sandbox. |
| `svg` | The text goes to the frame as is, scripts off. The app never draws it itself. |
| `mermaid` | The shell loads `mermaid.js` from the Core (bundled npm package, exact version, MIT, listed in the licences panel). It renders with `securityLevel: "strict"` and no HTML labels, then shows the SVG in the content frame, scripts off. Offline; no CDN. |
| `html` | The text goes to the content frame with `allow-scripts`. |
| `code`, `csv` | No frame. Text nodes in the app. |

Theme: the app sends a few colour and font values from `design/t3lab-designsystem/tokens.css`
(night or paper). The shell puts them into a base stylesheet as CSS variables, so `markdown`
looks like T3 Lattice and `html` pages may use `var(--t3-…)`. The frame cannot load the app's
fonts; it uses the system UI font. **[ASSUMPTION]** acceptable.

#### E.5.6 What can go wrong

| Attack | What stops it |
|---|---|
| Script reads the Core token or calls the Core | Opaque origin: no access to the parent, its storage or cookies. `connect-src 'none'`: no `fetch`, XHR, WebSocket, EventSource, beacon. The Core needs a token on every call anyway. |
| Script calls Tauri commands (`core_endpoint`, `secret_set`) | The frame is not the app's origin and `capabilities/default.json` lists no remote URL. **[ASSUMPTION]** Tauri 2 refuses app commands from such a frame; the probe in A13 proves it. Rule: never add `remote` to a capability; a test in A12 reads the file. |
| Data leaves by an image, font, CSS `url()`, prefetch, form, link, `window.open`, redirect, `<meta refresh>` | `default-src 'none'`, `img-src data: blob:`, `form-action 'none'`, no `allow-forms`, no `allow-popups`, `base-uri 'none'`, `frame-src 'none'` on the shell |
| A phishing page: "Your session ended. Enter your API key." | It can draw the form but cannot send what is typed. The app draws a fixed bar above every `html` artifact, outside the frame: agent name + "Written by an AI model. Not part of T3Lab. Do not type passwords or keys here." No `prompt()` / `alert()` (no `allow-modals`). No "Open in browser". |
| A page that looks like an approval card ("Click Allow") | Clicks stay inside the frame. Real approvals are only in `ApprovalsDock.tsx` and the chat; the frame never overlaps them (no full-window overlay; full screen keeps the app's title row and the warning bar). |
| Heavy script (endless loop, huge DOM) | The shell sends `beat` every second. Five missed beats: the app removes the frame and shows "The page stopped responding" with Reload. The frame exists only while the panel shows that artifact. A Stop button removes it at once. **[ASSUMPTION]** WebView2 runs the frame in its own process (other site than the app), so the app stays usable; A13 checks. |
| A secret copied into an artifact, then exported | `scanText` credential check at `create` / `update` (3.2) |
| The page changes after the user checked it | Versions never change; the panel shows the version number and the author of each |
| The saved `.html` opened in a browser | The `<meta>` CSP still blocks loads and forms. It can navigate the tab; the save dialog warns. Accepted. |

Settings (phase 1): one switch "Run scripts in HTML artifacts" (default on). Off means `html`
is shown with `sandbox=""`. An IT policy field for it is a later item.

#### E.5.7 App CSP and Tauri: what changes

| File | Change |
|---|---|
| `apps/desktop/src-tauri/tauri.conf.json` | **None.** `frame-src http://127.0.0.1:*` already allows the shell. `script-src` stays without `'unsafe-inline'`. No `blob:` or `data:` in `frame-src`. |
| `apps/desktop/src-tauri/capabilities/default.json` | **None.** No new permission, no `remote` block. |
| `apps/core/src/api/web.ts` (phone page) | Phase 2: add `frame-src 'self'` to `contentSecurityPolicy` to make it explicit. Nothing else. |
| `apps/core/src/api/server.ts` | One line that calls `serveArtifactFrame` before the token check, next to `serveViewerPage`. |

#### E.5.8 Phone web app

- Phase 1: the phone shows the card (title, type, version) and "View source" as text. No frame.
- Phase 2: the frame, from the same origin as the web app (still opaque through `sandbox`).
  `html` runs with scripts **off** on phones ("Scripts run on the PC only") until the probe
  (A13) passes on Safari and on Chrome for Android.
- Scopes (`packages/protocol/src/devices.ts`): `artifact.list` and `artifact.get` in `read`;
  `artifact.delete` and `artifact.create` in `DEVICE_NEVER_METHODS`.

#### E.5.9 How tests prove it

| Layer | What | Task |
|---|---|---|
| Unit (vitest) | The CSP string equals the text in 5.3, directive by directive. The outer `sandbox` attribute is exactly `allow-scripts`. The message handlers drop a wrong `source` and a wrong shape. `markdownToHtml` output has no tag outside the allowed set for 40 attack inputs. The shell route ignores query strings and answers the same bytes. | A04, A02, A08 |
| Security tests by another agent | Written from sections 5.2–5.6 only, **without reading** the code of A04 / A08. A list of attack artifacts (fixtures) and the expected refusal for each. Reads `tauri.conf.json` and `capabilities/default.json` and fails on `'unsafe-inline'` in `script-src`, on `blob:` / `data:` in `frame-src`, and on any `remote` block. | A12 |
| Real WebView probe | Settings → Diagnostics → "Artifact sandbox check". Loads a fixed probe page as an `html` artifact. It tries each attack of 5.6 and reports by the `error` message; the Core counts hits on a canary route (must be 0). Shows a pass/fail table. The owner runs it on Windows before a release, and on a phone for phase 2. | A13 |

Never weaken one of these tests to make a feature pass.

### E.6 UI

#### E.6.1 Where

`ChatView.tsx` already shows one side panel at a time inside `<main>`: `ChangeSetPanel`,
`SourcePanel`, `ContextPanel`. The new `ArtifactPanel` joins that slot. Order when several want
it: change set review, then artifact, then source, then context.

| Part | Behaviour |
|---|---|
| **Card in the chat** (new `ArtifactCard.tsx`) | Shown where the `artifacts__create` / `update` tool row is. Icon by type (codicon), title, type tag, "v3", agent name. Click opens the panel on that version. A deleted artifact shows a muted card. |
| **Panel** (new `ArtifactPanel.tsx`) | Opens by itself when an artifact is created (remembered switch, like `loadPanelOpen` in `core/chatPrefs.ts`). Close button and `Esc`. Width: 480 px default, the chat keeps at least 420 px; below that the panel covers the chat. Full screen button: the panel fills `<main>`; the title row and the warning bar stay. |
| **Head row** | Title · type tag · version switcher (`‹ v3 of 5 ›`, with author and time) · `Segmented` Preview / Source · Copy · Save · Delete (in a menu). |
| **Preview** | The frame (new `ArtifactFrame.tsx`) or the in-app view for `code` / `csv`. A skeleton while loading (`ViewSkeleton.tsx`). |
| **Source** | The text in `CodeBlock`. For an older version: a "Restore" button (makes a new version). |
| **Warning bar** | Only for `html`. One line, `--t3` warning colour, not dismissable. |

#### E.6.2 T3 Lattice

- Follow `DESIGN.md`: tile surface (`t3-tile`), 1 px lines, no shadow stack, labels in the
  condensed face, data in the mono face. Buttons are `t3-btn t3-btn--sm`.
- Light and dark: the app parts use tokens; the frame gets the theme values (5.5). The frame's
  background is the tile colour, so an empty frame is not a white flash in Night.
- Motion: the panel slides like the chats panel (`panel-anim`), under 260 ms.

#### E.6.3 Strings (namespace `artifact`, in `en.ts` and `vi.ts`)

| Key | English | Vietnamese |
|---|---|---|
| `artifact.open` | Open | Mở |
| `artifact.preview` / `.source` | Preview / Source | Xem trước / Mã nguồn |
| `artifact.version` | v{n} of {total} | v{n} / {total} |
| `artifact.save` | Save as file | Lưu thành file |
| `artifact.restore` | Restore this version | Khôi phục phiên bản này |
| `artifact.deleted` | Deleted | Đã xoá |
| `artifact.warn` | Written by an AI model. Not part of T3Lab. Do not type passwords or keys here. | Do mô hình AI viết. Không thuộc T3Lab. Đừng nhập mật khẩu hay khoá ở đây. |
| `artifact.stopped` | The page stopped responding. | Trang không còn phản hồi. |
| `artifact.linksOff` | Links in artifacts do not open. | Liên kết trong artifact không mở được. |

The word "Artifact" stays in Vietnamese **[DECISION NEEDED] QA5**; A09 adds it to
`apps/desktop/src/i18n/GLOSSARY.md`.

### E.7 Phases

| Phase | Content | Done when |
|---|---|---|
| **1 — small and safe** | Native agent tools; six types; SQLite store; events; panel, card, versions, source, copy, save from the UI; the frame; security tests and the probe | (a) "Make a door schedule as a table" gives a `csv` artifact that pastes into Excel. (b) "Change the title" gives v2 with a replace patch. (c) The probe passes on Windows: every attack row refused, canary 0. (d) STD checks pass. |
| **2 — everyone and out** | Hub tools for external agents; "Open as artifact"; `artifacts.export` through the change set; PDF for Markdown; phone view; run summary and audit rows; delete removes text from events | (a) Claude Code over ACP makes and updates an artifact. (b) An exported report waits in the change set. (c) The phone shows a Mermaid diagram. |
| **Later** | Project-wide artifact list; IT policy switch for scripts; share through the team folder; artifacts from pipelines and batches; drag to resize; React only if asked | — |

### E.8 Task list

Rules: Appendix B.7.1 (STD checks, hot files, API pattern of `ops.ts` +
`opsRpc.ts`, scopes for new RPCs, strings in both languages, no model ids). Wave 1 tasks put
their DOCS lines in the PR text; A14 writes them.

#### E.8.1 Overview

| Id | Title | Size | Tier | Depends on | Phase |
|---|---|---|---|---|---|
| A01 | Protocol: types, limits, patch, events | M | sonnet | — | 1 |
| A02 | Markdown to safe HTML (pure) | M | sonnet | — | 1 |
| A03 | CSV parser (pure) | S | haiku | — | 1 |
| A04 | Frame shell in the Core + WebView proof | M | opus/fable | — | 1 |
| A05 | Frame theme values (pure) | S | haiku | — | 1 |
| A06 | Core store, service and tool server | M | sonnet | A01 | 1 |
| A07 | RPC, route wiring and device scopes | M | sonnet | A04, A06 | 1 |
| A08 | `ArtifactFrame` component | M | sonnet | A01, A04, A05 | 1 |
| A09 | Panel and card components, strings | M | sonnet | A02, A03, A08 | 1 |
| A10 | Thread state and `ChatView` wiring | M | sonnet | A07, A09 | 1 |
| A11 | Mermaid in the frame | M | sonnet | A04, A08 | 1 |
| A12 | Security tests (another agent) | M | opus/fable | A04, A08 | 1 |
| A13 | Sandbox probe in Diagnostics | M | sonnet | A10, A12 | 1 |
| A14 | Docs sync for phase 1 | S | haiku | A01–A13 | 1 |
| A15 | Hub tools for external agents | M | sonnet | A06 | 2 |
| A16 | "Open as artifact" on code blocks | S | sonnet | A10 | 2 |
| A17 | Export: change set tool, PDF | M | sonnet | A06, A10 | 2 |
| A18 | Phone view | M | sonnet | A10, A13 | 2 |
| A19 | Run summary and audit rows | S | sonnet | A06, plan T01 | 2 |
| A20 | Delete removes text from stored tool calls | M | opus/fable | A06 | 2 |

#### E.8.2 Tasks

##### A01 — Protocol: types, limits, patch, events

- **Goal.** The shared contract. Pure code, no Core or UI change.
- **Files.** New `packages/protocol/src/artifacts.ts`, `artifacts.test.ts`. One line in
  `packages/protocol/src/index.ts`. Three entries in `EVENT_TYPES` in `events.ts`.
- **What to build.** `ARTIFACT_TYPES`, the limits of 2.3, `ARTIFACT_FRAME_ROUTE =
  "/artifact-frame"`, zod schemas for `Artifact`, `ArtifactVersionInfo`, the tool arguments
  (3.1), the event payload (4.2), the frame messages (5.4) and `ArtifactRequestSchemas` /
  `ArtifactResults` for `artifact.list`, `.get`, `.delete` (pattern of `ops.ts`; do **not**
  touch `api.ts`). `applyReplace(text, edits)` returns the new text or an error naming the
  entry that matched 0 or 2+ times. `artifactFileName(title, type, language?)`.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run artifacts`: a patch with one match
  works; 0 and 2 matches fail and change nothing; edits apply in order; 256 KB + 1 byte fails;
  Vietnamese title gives a safe file name. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** `index.ts`, `events.ts`: no other A task (API hot file; plan tasks T01,
  T07 also add one line to `index.ts`).

##### A02 — Markdown to safe HTML (pure)

- **Goal.** Turn Markdown into HTML that holds only a fixed set of tags.
- **Files.** New `apps/desktop/src/core/artifactMarkdown.ts`, `artifactMarkdown.test.ts`.
- **What to build.** `markdownToHtml(md: string): string`. Escape `& < > " '` first. Then
  headings, paragraphs, lists, tables, fenced and inline code, bold, italic, rules, quotes.
  Links: `<span class="link">text (url)</span>`. Images: only `data:image/(png|jpeg|gif|webp)`.
  No attribute except `class` and that `src`. No dependency.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run artifactMarkdown`: a table and a
  nested list render; 40 attack strings (`<script>`, `<img onerror>`, `javascript:` links, SVG
  in data URLs, broken fences) give output with no tag or attribute outside the set (check with
  a regex over the output). Then STD.
- **Size / tier.** M / sonnet. **Depends on.** — **Files shared with.** None.

##### A03 — CSV parser (pure)

- **Goal.** CSV text to rows for `AnswerTable`.
- **Files.** New `apps/desktop/src/core/artifactCsv.ts`, `artifactCsv.test.ts`.
- **What to build.** `csvToRows(text, { maxRows, maxCols })` → `{ rows: string[][]; hiddenRows:
  number; hiddenCols: number }`. Quotes, doubled quotes, commas and line breaks inside quotes,
  CRLF, a leading BOM, `;` as separator when the first line has no comma.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run artifactCsv` with those cases and
  Vietnamese text. Then STD.
- **Size / tier.** S / haiku. **Depends on.** — **Files shared with.** None.

##### A04 — Frame shell in the Core + WebView proof

- **Goal.** The static shell page, its headers and its script; and proof that the two-layer
  frame works in WebView2.
- **Files.** New `apps/core/src/artifacts/framePage.ts`, `apps/core/test/artifactFrame.test.ts`.
  Not `server.ts` (A07 wires it).
- **What to build.** First a throw-away spike in a real WebView2 (`pnpm tauri dev` on Windows)
  for the **[ASSUMPTION]** in 5.2: `srcdoc` under `frame-src 'none'` loads; `location =`,
  `<meta refresh>` and a link click in it are blocked. Write the result in the PR. If it fails,
  stop and ask. Then: `artifactFrameCsp(origin)`, `ARTIFACT_FRAME_HEADERS`,
  `serveArtifactFrame(req, res)` (returns `true` when it answered; GET only; routes
  `/artifact-frame` and `/artifact-frame/shell.js`; ignores the query string). The shell script:
  reads `render` messages from `window.parent` only, builds the `srcdoc` (meta CSP first, base
  stylesheet with the theme values, then the content), sets `sandbox` by `scripts`, sends
  `ready`, `beat` every second and `size`. Until A01 is merged, keep the route text as a local
  constant with a comment; A07 swaps it for `ARTIFACT_FRAME_ROUTE`.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run artifactFrame`: the CSP has every
  directive of 5.3 and no other source; no `'self'`, no `*`, no `https:`; the headers are on
  both routes; POST is refused; the page text holds no token and no port other than its own.
  Then STD.
- **Size / tier.** M / opus/fable. **Depends on.** — **Files shared with.** None.

##### A05 — Frame theme values (pure)

- **Goal.** The colours and fonts the app sends to the frame.
- **Files.** New `apps/desktop/src/core/artifactTheme.ts`, `artifactTheme.test.ts`.
- **What to build.** `frameTheme(mode: "light" | "dark")` → a flat record of 10–14 values
  (background, text, muted text, line, accent, warning, table stripe, mono and UI font stacks),
  copied from `design/t3lab-designsystem/tokens.css`. `frameBaseCss(theme)` → a stylesheet string
  with them as CSS variables and plain rules for `body`, `table`, `code`, `h1`–`h3`. Every value
  is checked against `^[#a-zA-Z0-9 ,.()%'-]+$` so no value can close the style block.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run artifactTheme`: both modes give all
  keys; a value with `<` or `}` throws. Then STD.
- **Size / tier.** S / haiku. **Depends on.** — **Files shared with.** None.

##### A06 — Core store, service and tool server

- **Goal.** The native agent can create, update, read and list artifacts.
- **Files.** `apps/core/src/db/database.ts` (one migration at the end). New
  `apps/core/src/artifacts/store.ts`, `service.ts`, `apps/core/src/tools/artifacts.ts`,
  `apps/core/test/artifacts.test.ts`. `apps/core/src/app.ts` (`tools.add`, service wiring).
- **What to build.** Tables of 4.1. `ArtifactService`: `create`, `update` (full or
  `applyReplace`), `get`, `list`, `remove`; limits; the `scanText` credential check; version
  pruning at 50; one transaction per write; publishes the events of 4.2 on the bus. Tool server
  `artifacts` with the four tools and the risk flags of 3.2.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run artifacts`: create → event without
  text; update by patch → v2; a bad patch changes nothing; a key-like text is refused; another
  chat cannot read the artifact; a mock-provider run (`"test-model"`) in Read-only mode creates
  one without an approval event; a user deny rule stops it. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A01.
- **Files shared with.** `app.ts`: A07 (WIRE). `database.ts`: no A task.

##### A07 — RPC, route wiring and device scopes

- **Goal.** The UI can list, read and delete; the Core serves the shell.
- **Files.** New `apps/core/src/api/artifactsRpc.ts`, `apps/core/test/artifactsRpc.test.ts`.
  `packages/protocol/src/api.ts` (one import, one spread), `apps/core/src/api/server.ts`,
  `apps/core/src/app.ts`, `packages/protocol/src/devices.ts`.
- **What to build.** `artifact.list`, `artifact.get`, `artifact.delete` (pattern of
  `opsRpc.ts`). `serveArtifactFrame` in `server.ts` before the token check, for local and remote
  callers. Scopes as in 5.8; `artifact.delete` is desktop only.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run artifactsRpc v1Scopes`: a device with
  `read` lists and reads; it cannot delete; the CLI token cannot call any; the shell route
  answers without a token and with the headers. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A04, A06.
- **Files shared with.** `api.ts`, `server.ts`, `app.ts` (API, WIRE), `devices.ts`: A16, A17.

##### A08 — `ArtifactFrame` component

- **Goal.** The one React component that owns the frame.
- **Files.** New `apps/desktop/src/views/ArtifactFrame.tsx`, `ArtifactFrame.test.tsx`.
- **What to build.** Props: `origin` (the Core's, as `ApsViewer.tsx` gets it), `type`, `html`,
  `scripts`, `theme`. Renders the `<iframe>` of 5.2 with the exact attributes. Sends `render`
  after `ready`. Message handler with the checks of 5.4. Heartbeat: 5 missed beats → unmount,
  `onStopped()`. Height from `size`, clamped. A Stop action. No other file may create an
  artifact `<iframe>`.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run ArtifactFrame`: `sandbox` equals
  `allow-scripts`; `allow` is empty; a message from another window is dropped; a bad shape is
  dropped; no beat for 5 s unmounts the frame (fake timers). Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A01, A04, A05. **Files shared with.** None.

##### A09 — Panel and card components, strings

- **Goal.** The visible parts, not yet wired into the chat.
- **Files.** New `apps/desktop/src/views/ArtifactPanel.tsx`, `ArtifactCard.tsx`,
  `ArtifactPanel.test.tsx`. `apps/desktop/src/i18n/en.ts`, `vi.ts`, `GLOSSARY.md`,
  `apps/desktop/src/app.css`.
- **What to build.** Section 6. The panel takes the artifact, its version list, the loaded text
  and callbacks. Preview by type: `markdownToHtml` + frame; `csvToRows` + `AnswerTable`;
  `CodeBlock`; frame for `svg`, `html`; `mermaid` shows the source until A11. Save uses a `Blob`
  download and `artifactFileName`; `.html` gets the meta CSP and the warning text (4.4).
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run ArtifactPanel i18n`: each type picks
  the right view; the warning bar shows only for `html`; the version switcher calls back; the
  saved `.html` starts its head with the meta CSP. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A02, A03, A08.
- **Files shared with.** I18N: A13, A16, A17, A18. `app.css`: A13.

##### A10 — Thread state and `ChatView` wiring

- **Goal.** Artifacts appear in the chat and open in the panel.
- **Files.** `apps/desktop/src/core/thread.ts`, `thread.test.ts`,
  `apps/desktop/src/views/ChatView.tsx`, `apps/desktop/src/core/chatPrefs.ts`.
- **What to build.** The thread reducer keeps `artifacts` (id → title, type, versions, deleted)
  from the three events. `ChatView` shows `ArtifactCard` at the tool row, holds "which artifact
  and version is open", loads text with `artifact.get`, puts `ArtifactPanel` in the side slot
  (order of 6.1), opens it on `artifact.created` when the remembered switch is on.
- **Checks.** `pnpm --filter @t3lab/desktop exec vitest run thread`: created, updated, deleted
  give the right state; a replay of stored events gives the same. Manual: the two phase 1
  examples of section 7. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A07, A09.
- **Files shared with.** `ChatView.tsx`, `thread.ts`: A16 (merge one at a time).

##### A11 — Mermaid in the frame

- **Goal.** `mermaid` artifacts draw offline.
- **Files.** `apps/core/package.json`, `pnpm-lock.yaml`, `apps/core/src/artifacts/framePage.ts`,
  `apps/core/test/artifactFrame.test.ts`, `ArtifactPanel.tsx`.
- **What to build.** Add the `mermaid` npm package at an exact version. Route
  `/artifact-frame/mermaid.js` streams its browser bundle. **[ASSUMPTION]** it can ship with the
  packaged Core the way `pdfjs-dist` does; read `docs/release.md` first and say in the PR how.
  The shell loads it only for a `mermaid` render, with `securityLevel: "strict"`, HTML labels
  off, then shows the SVG with `sandbox=""`. A parse error is sent as `error` text. Add the
  licence where `LicensesPanel.tsx` reads its list.
- **Checks.** Core test: the route answers with a script type and the frame headers. Manual in
  the app: a flowchart and a sequence diagram draw; a broken diagram shows the error text.
  Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A04, A08. **Files shared with.** `framePage.ts`,
  `ArtifactPanel.tsx`: after A04 and A09 are merged.

##### A12 — Security tests (another agent)

- **Goal.** An independent proof of section 5. **The agent must not be the one that wrote A04 or
  A08, and writes the tests from sections 5.2–5.6 before it reads their code.**
- **Files.** New `apps/core/test/artifactSecurity.test.ts`,
  `apps/desktop/src/views/ArtifactSecurity.test.tsx`, fixtures under
  `apps/core/test/fixtures/artifacts/`.
- **What to build.** (1) Config guards: parse `tauri.conf.json` and
  `capabilities/default.json`; fail on `'unsafe-inline'` or `'unsafe-eval'` in `script-src`, on
  `blob:` / `data:` / `*` in `frame-src`, on a `remote` key, on a window other than `main`.
  (2) Header guards: the parsed CSP of the shell allows no network source in any directive.
  (3) Source guard: no file under `apps/desktop/src` except `ArtifactFrame.tsx` and
  `ApsViewer.tsx` holds `<iframe`; none holds `dangerouslySetInnerHTML` or `innerHTML`.
  (4) 20 attack artifacts (one per row of 5.6, several variants) as fixtures with the expected
  outcome, used by A13's probe. (5) Message tests: a forged `render`, `size` with a huge height,
  an `error` with markup (must show as text).
- **Checks.** Both test files pass; each guard fails when the agent breaks the config on purpose
  (say so in the PR, then restore). Then STD.
- **Size / tier.** M / opus/fable. **Depends on.** A04, A08. **Files shared with.** None.

##### A13 — Sandbox probe in Diagnostics

- **Goal.** A check in the real WebView that a person can run.
- **Files.** `apps/desktop/src/views/DiagnosticsSettings.tsx`, new
  `apps/desktop/src/core/artifactProbe.ts` and test, `apps/core/src/artifacts/framePage.ts`
  (canary route), I18N, `docs/release.md` (one checklist line).
- **What to build.** A button "Artifact sandbox check". It renders the probe page (built from
  A12's fixtures) in `ArtifactFrame`. The probe tries: read `parent.document`, `localStorage`,
  `document.cookie`; `fetch`, WebSocket, image, form, `window.open`, `location =`, `top.location
  =` to the canary route `/artifact-frame/canary`; Tauri `invoke("core_endpoint")`; `prompt()`;
  clipboard; a 3-second busy loop. It reports each as blocked or not. The app asks the Core for
  the canary count (must be 0) and shows a table. No result is trusted from the frame alone: a
  row passes only when the frame says blocked **and** the canary saw nothing.
- **Checks.** Unit test of the result table logic. Manual on Windows: all rows pass; screenshot
  in the PR. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A10, A12. **Files shared with.** I18N,
  `framePage.ts`.

##### A14 — Docs sync for phase 1

- **Goal.** The docs say what was built.
- **Files.** `docs/architecture.md` (5.3 event table, 9.3 risk classes, 9.5, a new short section
  on artifacts), `roadmap/tasks.md` (status of A01–A13), `CHANGELOG.md`.
- **What to build.** Copy the facts from the merged PRs. No new decisions.
- **Checks.** Every file and function named exists (grep). Then STD.
- **Size / tier.** S / haiku. **Depends on.** A01–A13. **Files shared with.** DOCS.

##### A15 — Hub tools for external agents

- **Goal.** Claude Code and Codex over ACP make artifacts.
- **Files.** `apps/core/src/hub/tools.ts`, `apps/core/test/hub.test.ts`.
- **What to build.** `artifact_create`, `artifact_update`, `artifact_read` in `HUB_TOOL_DEFS`,
  calling `ArtifactService` for the token's active run and chat. Same limits and checks.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run hub`: a Hub token creates one in its
  chat; a call between runs is refused; the CLI token gains nothing. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A06. **Files shared with.** `hub/tools.ts`: plan
  tasks that add Hub tools.

##### A16 — "Open as artifact" on code blocks

- **Goal.** Any agent's fenced `html`, `svg`, `mermaid`, `markdown`, `csv` block can become an
  artifact by a click.
- **Files.** `apps/desktop/src/views/AnswerBlocks.tsx`, `ChatView.tsx`, `artifactsRpc.ts`,
  `packages/protocol/src/artifacts.ts`, `devices.ts`, I18N.
- **What to build.** RPC `artifact.create` (UI token only; `from.kind: "user"`). A button on
  `CodeBlock` for those languages.
- **Checks.** RPC test: a device and the CLI token are refused. Component test: the button shows
  only for the five languages. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** A10. **Files shared with.** `ChatView.tsx`, I18N.

##### A17 — Export: change set tool, PDF

- **Goal.** An artifact becomes a file in the project folder with review.
- **Files.** `apps/core/src/tools/artifacts.ts`, `artifactsRpc.ts`, `ArtifactPanel.tsx`, I18N,
  tests of each.
- **What to build.** Tool `artifacts.export { id, path }` with the flags of 4.4; it goes through
  `ctx.staging` / `ctx.undoWrite` exactly as `files.write` in `apps/core/src/tools/files.ts`.
  `.html` gets the meta CSP. RPC `artifact.exportPdf { id }` for `markdown` through
  `documentPdf`; the UI saves the bytes as a download.
- **Checks.** Core test: the export waits in the change set in Ask mode; a path outside the
  project is refused; a protected path is refused. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A06, A10. **Files shared with.** I18N, API.

##### A18 — Phone view

- **Goal.** A paired phone sees artifacts.
- **Files.** `apps/desktop/src/remote/RemoteChat.tsx`, `RemoteParts.tsx`,
  `apps/core/src/api/web.ts`, I18N, tests.
- **What to build.** The card and a full-screen view with `ArtifactFrame` (origin = the page's
  own). `html` with scripts off and the note of 5.8. `frame-src 'self'` in
  `contentSecurityPolicy`.
- **Checks.** `RemoteParts.test.tsx` cases; the probe (A13) run by hand on one iPhone and one
  Android phone, results in the PR. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** A10, A13. **Files shared with.** I18N.

##### A19 — Run summary and audit rows

- **Goal.** Artifacts show in the run summary and the audit log.
- **Files.** `packages/protocol/src/runSummary.ts`, its test, `RunSummaryCard.tsx`; the plan's
  `audit.ts` when T01 is merged.
- **What to build.** As 4.2.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run runSummary audit`. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** A06, plan T01. **Files shared with.**
  `runSummary.ts` (plan T33).

##### A20 — Delete removes text from stored tool calls

- **Goal.** After Delete, the artifact text is not in the database any more.
- **Files.** `apps/core/src/orchestrator/runner.ts`, `apps/core/src/artifacts/service.ts`, tests.
- **What to build.** Read first how the model history is rebuilt from events. Then choose and
  write down: store `args.text` of `artifacts` calls as a marker `{ stored: "art_… v2", bytes }`
  from the start, or rewrite the events on delete. Stop and ask if the history needs the text.
- **Checks.** A test that greps the database file for a unique string after delete. Then STD.
- **Size / tier.** M / opus/fable. **Depends on.** A06. **Files shared with.** `runner.ts`
  (hot; one PR at a time).

#### E.8.3 Wave 1

Five tasks. No two touch the same file; none touches I18N, DOCS, `api.ts`, `app.ts` or
`server.ts`. `index.ts` and `events.ts` are touched by A01 only.

| Task | Tier | Why in wave 1 |
|---|---|---|
| **A01** Protocol: types, limits, patch, events | sonnet | Every other task imports it. |
| **A02** Markdown to safe HTML | sonnet | Pure, two new files, the longest test list. |
| **A03** CSV parser | haiku | Pure and small. |
| **A04** Frame shell + WebView proof | opus/fable | The security core; its spike can change the design, so it must be first. |
| **A05** Frame theme values | haiku | Pure and small. |

Then: A06 and A08 in parallel; A07 and A09; A10, A11, A12; A13; A14. **Hot files:**
`ChatView.tsx` and `thread.ts` (A10, A16), `framePage.ts` (A04, A11, A13), `ArtifactPanel.tsx`
(A09, A11, A17), I18N (A09, A13, A16, A17, A18), API / WIRE (A07, A16, A17). Merge those PRs one
at a time.

### E.9 Open questions for the owner

| # | Question | Recommended default |
|---|---|---|
| QA1 | May `html` artifacts run model-written JavaScript (inside the sandbox of section 5), or should phase 1 show HTML with scripts off? | **Run scripts**, with the Settings switch. Calculators and interactive charts need it, and the sandbox gives the script nothing to reach. |
| QA2 | Should the tools ask before making an artifact? | **No**, in every mode, also Read-only. It changes nothing outside the app. A deny rule still works. |
| QA3 | Is Mermaid worth about 3 MB more in the installer? | **Yes**, loaded only when a diagram is shown. If not, drop A11; `mermaid` artifacts then show their source with Copy. |
| QA4 | Artifacts per chat (this design), or one list per project from the start? | **Per chat** now; the project id is stored, so a project list is a later screen without a migration. |
| QA5 | The Vietnamese word: keep "Artifact", or a Vietnamese term (for example "Bản dựng")? | **Keep "Artifact"**: users know it from Claude. |
| QA6 | May a dev-only browser test tool (Playwright, about 120 MB on dev machines and CI, not in the installer) be added to run the probe in CI? | **Not now.** Unit tests in CI plus the Diagnostics probe by hand before each release. Add it when a release once ships a failed probe. |
