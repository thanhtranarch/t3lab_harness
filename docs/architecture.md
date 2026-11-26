# T3Lab Harness — System Architecture

| | |
|---|---|
| Status | Draft v0.1 (greenfield, nothing is built yet) |
| Date | 2026-11-26 |
| Audience | Owner, developers, UI designer |
| Scope | Desktop app for Windows first; macOS/Linux later if cheap |

**How to read this document.** Sections 1–3 give the big picture. Sections 4–10 describe each
subsystem. Section 11 is for the UI designer. Sections 12–13 are the plan and the risks.

**See also:** [plugins-and-addins.md](plugins-and-addins.md) — design for the plugin and skill
system (skills, commands, agents, hooks, MCP servers, sharing, signing, marketplace) and for the
add-in builder that creates, tests, approves and rolls out tools inside Revit and other hosts.
It extends sections 5.4, 6.7, 9.3, 11 (screens 14–15) and the v1/v2 roadmap in 12.2.

Labels used in the text:

- **[DECISION]** — a choice made in this document.
- **[ASSUMPTION]** — something we believe but did not prove. Check before building on it.
- **[VERIFY]** — a fact about another company's product or terms that changes often.
  Check the official page again before each release.

---

## 1. Goals, non-goals, constraints

### 1.1 Product in one sentence

T3Lab Harness is a local "control room" for AI on one Windows machine: one chat UI, many model
providers, many agents that can talk to each other, a private knowledge base, and one-click
tool connections (MCP) for Revit, AutoCAD, APS, PDF and CAD files.

### 1.2 Goals

| # | Goal |
|---|------|
| G1 | Install and update **without admin rights**. Also work as a portable folder. |
| G2 | Connect AI providers by **API key** or, where the provider allows it, by the user's **subscription** (through the provider's own official CLI). Local models (Ollama, LM Studio) work with no internet. |
| G3 | Run agents from many vendors (Claude Code, Gemini CLI, Codex CLI, custom agents) and let them **send work to each other** on one machine. |
| G4 | Chat with projects, instructions, memories and context control, similar to Claude.ai projects. |
| G5 | **Show** what agents do: live graph, timeline, and sequence diagrams made from recorded events. |
| G6 | Knowledge base: ingest PDF/images/CAD metadata, OCR, hybrid search, and a view to inspect chunks and vectors. |
| G7 | Reusable commands (slash commands) and a builder for tools and agents. |
| G8 | MCP manager: catalogue, managed runtimes, one click to install, health check, secrets. Special support for Autodesk tools. |

### 1.3 Non-goals (for now)

- Not a cloud service. No T3Lab server stores user chats or keys.
- Not a team/multi-user product in v1 (no shared workspaces, no SSO).
- Not a new agent framework. We connect existing agents with open protocols (MCP, ACP, A2A).
- Not a model trainer or fine-tuning tool.
- No mobile app.
- We do not try to give "free" model access by reusing subscription tokens (see 4.3).

### 1.4 Key constraints

| Constraint | What it means for the design |
|---|---|
| **Windows, no admin** | Per-user installer, files only under `%LOCALAPPDATA%` and `%APPDATA%`, no Windows services, no drivers, no writes to `Program Files` or `HKLM`, no firewall prompts (bind to localhost only). |
| **Local-first / offline** | All data is on the local disk. The app starts and works with local models with no internet. Internet is needed only for cloud models, downloads and updates. |
| **Privacy of keys** | Secrets live only in Windows Credential Manager (DPAPI). They are never in SQLite, logs, config files or the UI process. |
| **Users are engineers, not developers** | No "install Python first", no terminal steps. The app manages its own runtimes. |
| **Revit uses a lot of RAM** | The app must be light when idle. Heavy parts (OCR, embeddings) start only when needed. |
| **Small team** | Prefer one main language, existing open protocols, and few native parts. |
| **Company PCs** | Proxies, antivirus and AppLocker are common. Design for them (see Risks). |

---

## 2. Tech stack

### 2.1 Summary

| Layer | **Chosen** | Main alternative rejected | Why |
|---|---|---|---|
| Desktop shell | **Tauri 2** (Rust) + system WebView2 | Electron | Lower RAM, small shell, built-in signed updater, per-user NSIS installer. |
| UI | **React + TypeScript + Vite**, Tailwind, React Flow, Mermaid, deck.gl | Svelte / Vue | Largest ecosystem for chat, graph and diagram components. |
| Core engine ("Core") | **Node.js LTS sidecar in TypeScript** | All-Rust core; Python core | MCP, ACP and all provider SDKs are TypeScript-first. We must bundle Node anyway for `npx` MCP servers. |
| Knowledge worker | **Python worker, installed on demand with bundled `uv`** | Bundle Python + PyTorch in the installer | Keeps the installer small. OCR/CAD/IFC libraries are Python. |
| App database | **SQLite** (WAL mode) | Postgres / files | One file, no server, easy backup. |
| Vector store | **LanceDB** (embedded) | sqlite-vec; Chroma | Embedded, on disk, vector + full-text hybrid search, Node and Python bindings. |
| Embeddings | **Local ONNX model by default** (multilingual), optional Ollama or API | API-only | Offline and private by default; Vietnamese + English need a multilingual model. |
| OCR | **Text layer first → RapidOCR (ONNX) → optional vision model** | Tesseract; Windows OCR | Good accuracy on drawings and Vietnamese, CPU only, no admin. |
| MCP runtimes | **Bundled `uv` (Python) + bundled Node** | Ask the user to install Python/Node | "Just click" needs managed runtimes. |
| Secrets | **Windows Credential Manager** via the Rust `keyring` crate | Encrypted file with app password | OS-level protection, no extra password. |
| Autodesk bridges | **C# add-ins** (Revit, AutoCAD) talking over a **named pipe** | pyRevit scripts / Dynamo | The Revit API only runs inside Revit; C# is the supported path. |

### 2.2 Desktop shell: Tauri 2 vs Electron

**[DECISION] Tauri 2.**

Reasons:

1. **Memory.** Tauri uses the WebView2 runtime that Windows already has. An idle Electron app
   takes much more RAM. Our users run Revit at the same time.
2. **No-admin install.** The Tauri NSIS bundler has a `currentUser` install mode. The updater
   plugin checks an Ed25519 signature before it installs an update.
3. **The shell stays small.** Rust does only: windows, tray, keychain, process supervision,
   updater. Business logic is not in Rust (see 2.3), so the team does not need deep Rust skill.
4. **Core as a separate process is useful anyway.** The Revit add-in and CLI agents must be
   able to reach the Core when the main window is closed (tray mode). A crash in an agent or
   MCP server must not close the UI.

Honest cost:

- We bundle Node for the Core, so the installer is **not** tiny. Estimate: 90–140 MB
  **[ASSUMPTION]**. Electron would be about 80–100 MB more on disk. The size gain is real but
  smaller than Tauri marketing suggests.
- WebView2 is preinstalled on Windows 11 and on updated Windows 10. On an old Windows 10
  machine it may be missing. The installer embeds the WebView2 bootstrapper, which can install
  per user without admin **[VERIFY on a clean Win10 VM]**.
- WebView2 differs slightly between versions; Electron ships one fixed Chromium.

**Fallback:** if WebView2 causes real problems in the field, the UI (pure web app talking to the
Core over WebSocket) can move to Electron with little change. This is the reason the UI must
never call Rust for business logic.

### 2.3 Core engine language: Node/TypeScript vs Rust vs Python

**[DECISION] TypeScript on a bundled Node.js LTS runtime, started by the shell as a sidecar.**

| Option | Good | Bad |
|---|---|---|
| **Node/TS (chosen)** | Official TypeScript SDKs exist for MCP, ACP, Anthropic, OpenAI, Google GenAI. Same language as the UI, shared types. Node is needed anyway for `npx` MCP servers. | Not the best for heavy numeric work → we move that to the Python worker. |
| Rust core | Smallest, fastest, one binary. | Slow to develop for a small team; fewer SDKs; every provider change costs more. |
| Python core | Best ML/RAG libraries. | Big bundle (PyTorch), slow start, harder to package; MCP/ACP client code is less mature than TS. |

Node is shipped as a private copy in the app folder (`runtimes/node/node.exe`). It is not added
to `PATH` and does not touch a system Node.

### 2.4 Knowledge worker: Python on demand

**[DECISION]** The installer contains `uv.exe` (one file, about 20–40 MB). When the user first
opens Knowledge features that need it (OCR, DWG/IFC, UMAP on large sets), the Core runs
`uv` to download a standalone Python and create a virtual environment under
`%LOCALAPPDATA%\T3Lab\Harness\runtimes\`. No admin is needed because everything is per user.

- MVP knowledge features (PDF with text layer, text files, embeddings, search) run **in the
  Core without Python**.
- For offline companies we publish an **"offline pack"** (zip with Python, wheels and models)
  that the user imports from a USB drive or a network share.

Rejected: bundling Python + Docling + PyTorch in the main installer (would be 1 GB or more).

### 2.5 Vector store: LanceDB vs sqlite-vec vs Chroma

**[DECISION] LanceDB** for chunks and vectors; **SQLite** for all other app data.

| Option | Notes |
|---|---|
| **LanceDB (chosen)** | Embedded library, data is plain files in a folder. Vector index (IVF-PQ / HNSW variants), built-in full-text search (BM25) and hybrid queries. Bindings for Node, Python and Rust, so the Core and the Python worker can both read it. Scales from 1k to millions of chunks. |
| sqlite-vec | Very simple (one SQLite file with FTS5 for keywords). But search is brute force and the project is still pre-1.0. Good enough below ~100k chunks. **This is our fallback.** |
| Chroma | Needs a Python process or server to be useful. More moving parts. |

Rules:

- Only the **Core writes** to LanceDB. The Python worker returns parsed chunks to the Core.
- All access goes through a small `VectorStore` interface, so we can swap to sqlite-vec if
  LanceDB native binaries cause problems on some machines.

### 2.6 Embeddings: local vs API

**[DECISION]** Each knowledge base chooses one embedding model at creation time and keeps it
(changing the model means re-embedding everything).

| Mode | Model (example) | When |
|---|---|---|
| **Local ONNX (default)** | A small multilingual model such as `multilingual-e5-small` (384 dims, about 120 MB, CPU is fine). Downloaded on first use, not in the installer. | Private, offline, Vietnamese + English. |
| Local via Ollama / LM Studio | For example `bge-m3`, `nomic-embed-text`, `embeddinggemma`. | User already runs a local model server; better quality with a GPU. |
| API | OpenAI or Gemini embedding endpoints. | Best quality, needs internet, data leaves the machine (the UI must say so). |

Notes:

- Anthropic does not offer an embeddings endpoint. Claude users pick local or another API.
- The exact default model is an **[ASSUMPTION]**. Run a small Vietnamese/English test set
  (building codes, specs, drawing notes) before fixing it.

### 2.7 OCR

**[DECISION]** A three-step ladder, cheapest first:

1. **Text layer.** Most PDFs exported from Revit/AutoCAD/Word already contain text. Extract it
   directly (PDFium). No OCR needed.
2. **Local OCR: RapidOCR** (PaddleOCR models in ONNX format, CPU, Apache-2.0) in the Python
   worker. Good with mixed layouts and supports Latin scripts with Vietnamese marks
   **[VERIFY Vietnamese quality on real scanned drawings]**.
3. **Vision model OCR (optional, per knowledge base).** Send the page image to a vision model
   (cloud or local) for hard pages: tables, handwriting, title blocks. Costs tokens and may send
   data to the cloud, so it is opt-in.

Rejected: Tesseract (weaker on drawings and tables), Windows built-in OCR (needs language packs
that may require admin and gives less layout information).

Licence note: use **pypdfium2** for PDF work. **PyMuPDF is AGPL** and would force our licence
unless we buy a commercial licence.

### 2.8 Other libraries (proposed)

| Need | Library |
|---|---|
| MCP client and server | Official `@modelcontextprotocol/sdk` |
| ACP client | Official Agent Client Protocol TypeScript SDK **[VERIFY package name]** |
| Provider SDKs | `@anthropic-ai/sdk`, `openai`, `@google/genai` |
| SQLite in Core | `better-sqlite3` or Node's built-in `node:sqlite` |
| Graph and live view | React Flow |
| Diagrams | Mermaid (export) + custom SVG renderer (live) |
| Vector scatter plot | deck.gl (WebGL, handles 100k+ points) |
| 2D projection | PCA in the Core (simple), `umap-js` in a web worker for small sets, `umap-learn` in the Python worker for large sets |
| DXF | `ezdxf` (Python, MIT) |
| IFC | `ifcopenshell` (Python, LGPL) |

---

## 3. High-level architecture

### 3.1 Processes

| Process | Language | Lifetime | Job |
|---|---|---|---|
| **Shell** | Rust (Tauri) | While app or tray icon is running | Window, tray, updater, keychain access, starts and watches the Core, hosts the named pipe for Autodesk bridges. |
| **UI** | TypeScript (WebView2) | While window is open | All screens. Talks only to the Core (WebSocket) and to the Shell for a few OS actions (file dialogs, open folder). |
| **Core** | Node/TypeScript | Same as Shell | Providers, agent bus, orchestration, MCP manager, context/memory, knowledge search, event store, Hub MCP server. |
| **Knowledge worker** | Python | On demand, stops when idle | OCR, document parsing, CAD/IFC metadata, UMAP. |
| **MCP servers** | Any (Python via `uv`, Node via `npx`, binaries) | Started on demand per server | Tools. Child processes of the Core. |
| **External agents** | Vendor CLIs (Claude Code, Gemini CLI, Codex CLI...) | Per agent session | Child processes of the Core, spoken to over ACP (stdio). |
| **Autodesk add-ins** | C# inside `Revit.exe` / `acad.exe` | While the host app runs | Execute API calls on the host's main thread; connect out to the Shell's named pipe. |

### 3.2 Component diagram

```mermaid
flowchart TB
  subgraph Desktop["T3Lab Harness (per-user install)"]
    UI["UI - React in WebView2"]
    Shell["Shell - Tauri/Rust<br/>tray, updater, keychain, pipe host"]
    subgraph Core["Core - Node/TypeScript sidecar"]
      API["Local API<br/>WebSocket + HTTP on 127.0.0.1"]
      Bus["Agent Bus + Event Store"]
      Orch["Orchestrator"]
      Prov["Provider Layer<br/>adapters"]
      Ctx["Context Engine<br/>projects, memory, compaction"]
      MCPM["MCP Manager<br/>catalogue, runtimes, health"]
      Know["Knowledge Service<br/>ingest queue, hybrid search"]
      Hub["Hub MCP Server<br/>agents, knowledge, memory as tools"]
      Perm["Permission Engine"]
    end
    DB[("SQLite<br/>app data + events")]
    VDB[("LanceDB<br/>chunks + vectors")]
    Files[("Blob folder<br/>original files, page images")]
    KW["Knowledge worker - Python<br/>OCR, parsers, UMAP"]
  end

  Vault[("Windows Credential Manager")]

  subgraph Agents["External agents (child processes)"]
    CC["Claude Code"]
    GC["Gemini CLI"]
    CX["Codex CLI"]
    CA["Custom agents"]
  end

  subgraph Tools["MCP servers (child processes)"]
    M1["PDF / files / CAD"]
    M2["APS (cloud)"]
    M3["Third-party servers"]
  end

  subgraph Autodesk["Autodesk desktop apps"]
    RV["Revit + T3Lab add-in"]
    AC["AutoCAD + T3Lab plug-in"]
  end

  subgraph Cloud["Model APIs"]
    A1["Anthropic API"]
    A2["OpenAI API"]
    A3["Gemini API"]
  end
  Local["Ollama / LM Studio<br/>localhost"]

  UI <-->|"WebSocket + token"| API
  UI <-->|"Tauri IPC (few OS calls)"| Shell
  Shell -->|"spawn, watch"| Core
  Shell <--> Vault
  Core <-->|"secrets over private pipe"| Shell
  API --> Bus
  Orch --> Bus
  Orch --> Prov
  Orch --> Ctx
  Orch --> Perm
  Bus --> DB
  Ctx --> DB
  Know --> VDB
  Know --> Files
  Know <-->|"stdio JSON-RPC"| KW
  Prov --> Cloud
  Prov --> Local
  Orch <-->|"ACP over stdio"| Agents
  Agents -->|"MCP (local HTTP + token)"| Hub
  MCPM <-->|"MCP stdio / HTTP"| Tools
  Shell <-->|"named pipe"| Autodesk
  MCPM -->|"built-in Revit/AutoCAD servers"| Shell
```

### 3.3 Communication rules

- **UI ↔ Core:** one WebSocket (`ws://127.0.0.1:<random port>`) with a random token created
  at each start. JSON-RPC style requests plus a stream of bus events. Large files go over HTTP
  on the same port.
- **Core ↔ Shell:** a private named pipe. Used for secret read/write and for Autodesk bridge
  traffic. The Core never touches the keychain directly.
- **Core ↔ agents:** ACP over stdio (JSON-RPC).
- **Core ↔ MCP servers:** MCP over stdio, or Streamable HTTP for remote servers.
- **Agents → Core:** the Hub MCP server (section 5.4).
- **Add-ins → Shell:** named pipe `\\.\pipe\t3lab-harness-<user-sid>`.

### 3.4 Folders on disk

```
%LOCALAPPDATA%\T3Lab\Harness\
  app\                 program files (replaced by updates)
    T3LabHarness.exe
    core\              compiled Core (JS)
    runtimes\node\     private Node
    runtimes\uv\       uv.exe
    addins\            Revit / AutoCAD add-in files (copied on "Connect")
  data\
    harness.db         SQLite (WAL)
    vectors\           LanceDB datasets, one per knowledge base
    blobs\             original documents, page images (content-addressed)
    logs\
  runtimes\            managed, downloaded on demand
    python\            Python builds managed by uv
    venvs\<server-id>\ one environment per MCP server / worker
    npm\<server-id>\   one folder per Node MCP server
    models\            ONNX embedding / OCR models
  cache\               safe to delete
```

Portable mode: if a file `portable.flag` is next to the exe, `data\` and `runtimes\` are created
next to the exe instead (USB stick or network folder). Secrets still go to the Credential
Manager of the current Windows user.

---

## 4. Provider layer

### 4.1 Two kinds of connection

This distinction is the most important idea in this section.

| Kind | What it is | Auth | In the UI |
|---|---|---|---|
| **Model provider** | A raw model API. The Harness builds the prompt, sends tools, runs the tool loop. | API key (or no key for local servers) | "Models" |
| **Agent runtime** | A vendor's complete agent (Claude Code, Gemini CLI, Codex CLI). It has its own loop, tools and login. The Harness sends it prompts and watches it. | The **vendor's own login**, done by the vendor's own program | "Agents" |

A subscription (Claude Pro/Max, ChatGPT Plus/Pro, Google AI Pro/Ultra) is an agreement
between the user and the vendor for the vendor's **own apps**. So in this design a subscription
is only ever used through the **agent runtime** kind, never as a model provider.

### 4.2 Unified adapter interface

```ts
// packages/protocol/src/provider.ts  (sketch, not final)

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: Uint8Array | { url: string } }
  | { type: "file"; mediaType: string; name: string; blobId: string }
  | { type: "tool_call"; id: string; name: string; args: unknown }
  | { type: "tool_result"; callId: string; content: ContentPart[]; isError?: boolean }
  | { type: "reasoning"; text: string; opaque?: unknown }; // keep provider data for round trips

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  parts: ContentPart[];
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: JsonSchema; // same shape as MCP tool input schema
}

export interface ModelInfo {
  id: string;                 // provider's own id, never hard-coded in our code
  displayName: string;
  contextWindow?: number;
  maxOutput?: number;
  caps: {
    streaming: boolean;
    tools: boolean;
    parallelTools: boolean;
    vision: boolean;
    pdfInput: boolean;
    reasoning: boolean;
    jsonSchemaOutput: boolean;
    promptCaching: boolean;
  };
  source: "api" | "probe" | "user"; // where the capability info came from
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  toolChoice?: "auto" | "none" | "required" | { name: string };
  maxOutputTokens?: number;
  temperature?: number;
  reasoning?: "off" | "low" | "medium" | "high";
  cacheHints?: { stablePrefixMessages: number }; // adapter maps to provider caching
  signal?: AbortSignal;
}

export type StreamEvent =
  | { type: "start"; responseId?: string }
  | { type: "text_delta"; text: string }
  | { type: "reasoning_delta"; text: string }
  | { type: "tool_call_start"; id: string; name: string }
  | { type: "tool_call_delta"; id: string; argsJsonDelta: string }
  | { type: "tool_call_end"; id: string; args: unknown }
  | { type: "usage"; inputTokens: number; outputTokens: number; cachedTokens?: number }
  | { type: "finish"; reason: "stop" | "tool_calls" | "length" | "content_filter" | "error" }
  | { type: "error"; code: string; message: string; retryable: boolean };

export interface ProviderAdapter {
  readonly kind: "anthropic" | "openai" | "gemini" | "openai-compatible" | "ollama";
  listModels(): Promise<ModelInfo[]>;
  chat(req: ChatRequest): AsyncIterable<StreamEvent>;
  countTokens?(req: ChatRequest): Promise<number>;       // optional; else estimate
  embed?(model: string, texts: string[]): Promise<Float32Array[]>;
  healthCheck(): Promise<{ ok: boolean; detail?: string; latencyMs?: number }>;
}
```

Design rules:

- **The adapter does not run tools.** It only streams tool calls. The Orchestrator runs them
  (through MCP and the Permission Engine) and sends results back. This gives every provider
  the same tool behaviour and the same audit trail.
- **Capabilities are data.** The UI hides "attach image" if `vision` is false. For local servers
  capabilities are often unknown, so we probe once (tiny test call) and let the user override.
- **Model lists come from the provider's API at run time.** No model ids in source code.
- **Keep provider-specific data** (`opaque`) when the provider needs it back (for example
  reasoning blocks that must be returned unchanged during a tool loop).

### 4.3 How each provider is connected

#### A. API key connections (straightforward)

| Provider | Endpoint | Auth | Notes |
|---|---|---|---|
| **Anthropic** | Messages API (`api.anthropic.com`) | API key from the Anthropic Console | Streaming, tools, images, PDF input, prompt caching. |
| **OpenAI** | Responses API (preferred); Chat Completions kept for compatibility | API key from the OpenAI platform | Streaming, tools, images. |
| **Google Gemini** | Gemini API (Google AI Studio key). Vertex AI as a later option for companies. | API key | Streaming, tools, images. |
| **Ollama** | `http://localhost:11434` (native API or its OpenAI-compatible `/v1`) | none | Auto-detect on start. Tool support depends on the model. |
| **LM Studio** | `http://localhost:1234/v1` (OpenAI-compatible) | none | Auto-detect on start. |
| **Other OpenAI-compatible** | User gives base URL (+ optional key) | optional key | llama.cpp server, vLLM, company gateways, OpenRouter, etc. |

Companies may also use Claude through Amazon Bedrock or Google Vertex AI, and OpenAI through
Azure. These are extra adapters for v2; the interface above already fits them.

#### B. Subscription connections (be careful)

General rules, valid for every vendor **[DECISION]**:

1. The Harness **never** implements a vendor's subscription OAuth flow itself.
2. The Harness **never** reads, copies or sends a vendor's stored login tokens
   (for example files in `~/.claude`, `~/.codex`, `~/.gemini`).
3. The Harness only **starts the vendor's official, unmodified program**, which the user has
   installed and logged in to themselves, and talks to it through the vendor's documented
   interface (ACP, documented CLI flags, documented app server).
4. Each subscription path has a **remote kill switch** (a flag in our signed catalogue) so we
   can turn it off quickly if a vendor's terms change.
5. The UI shows a short notice before first use: "This uses your own <vendor> plan through
   <vendor CLI>. Your plan's limits and terms apply."
6. No unattended bulk automation by default on subscription paths (no scheduled runs, a human
   starts each run).

Status per vendor on the date of this document (from public news and forum posts, **not** legal
advice):

| Vendor | Realistic path | Status |
|---|---|---|
| **Claude (Anthropic)** | Drive the user's own installed **Claude Code** as an agent runtime, through its ACP adapter or its documented non-interactive mode. API key remains the default and recommended path. | **[VERIFY] Unstable in 2026.** In Feb 2026 Anthropic's docs said consumer-plan OAuth tokens must not be used in third-party tools or the Agent SDK; enforcement against third-party harnesses followed in April. In May–June 2026 press reports say Anthropic introduced a separate monthly credit pool that covers programmatic use (Agent SDK, `claude -p`, third-party apps built on the Agent SDK). We could not confirm the current text on Anthropic's own pages. **Action:** read Anthropic's current "Legal and compliance" page for Claude Code and the Agent SDK docs, and ideally ask Anthropic in writing, before shipping this path. Until then it ships **off by default** behind the kill switch. |
| **OpenAI (ChatGPT plans)** | Drive the user's own **Codex CLI**, signed in with ChatGPT by the user, through its ACP adapter or the documented Codex app server. | **[VERIFY]** OpenAI documents "Sign in with ChatGPT" for Codex and an app-server interface for rich clients, and publishes separate "Sign in with ChatGPT" terms for developers. A community question about third-party tools driving Codex locally had no clear official answer when we looked. Read those terms before shipping. |
| **Google (Gemini plans)** | Drive the user's own **Gemini CLI** (it has an ACP mode) signed in by the user. Default path is a Gemini API key. | **[VERIFY]** In 2026 Google suspended accounts that used Antigravity / Gemini CLI logins through third-party tools (their terms forbid third-party software accessing the service). Forum replies from staff are mixed about wrapping the official CLI. Treat as **higher risk**: off by default, strong warning, recommend API key. |
| **Google Antigravity** | **No supported integration.** | Antigravity is Google's agent IDE. **We know of no public API** for third-party apps to use Antigravity models or quota. Forum posts mention an official Antigravity CLI and an ACP binary limited to personal interactive use in supported clients; staff answers about third-party wrappers conflict. **[DECISION]** Do not build on Antigravity. Offer "Gemini API key" and "Gemini CLI agent" instead and explain this in the UI. Revisit if Google publishes clear terms. |

Why this is still a good product even with these limits: API keys and local models cover the
"chat with any model" need. Agent runtimes cover the "use my Claude Code / Codex / Gemini CLI
together" need, which is the special value of the Harness.

### 4.4 Provider accounts

One provider can have several accounts (for example "Anthropic – personal key" and "Anthropic –
office key"). An account row stores only non-secret data (name, kind, base URL, a
`secret_ref`). The secret itself is in the Credential Manager (section 9.1).

---

## 5. Agent interop

### 5.1 Protocols and where each is used

| Protocol | What it is | Use in the Harness |
|---|---|---|
| **MCP** (Model Context Protocol) | Standard way to give tools/resources/prompts to a model or agent. | All tools. Also how agents call **back** into the Harness (Hub MCP server). |
| **ACP** (Agent Client Protocol) | JSON-RPC over stdio between a client (editor/app) and a coding agent: sessions, prompts, streaming updates, tool call reports, permission requests. | Wrapping external CLI agents. Gemini CLI speaks ACP itself; Claude Code and Codex CLI have ACP adapters **[VERIFY current package names and flags]**. |
| **A2A** (Agent2Agent) | HTTP protocol for agents on a network to find each other (Agent Cards) and exchange tasks. | v2: connect to remote agents, and maybe publish Harness agents on the LAN. Not needed on one machine. |
| **Internal bus** | Our own event stream inside the Core. | Everything is translated to it. It is the single source for the live view, the sequence diagram, and replay. |

**[DECISION]** One internal event model; adapters translate ACP / MCP / provider streams into
it. We do not invent a new wire protocol between vendors.

### 5.2 Agent types

| Type | Loop runs in | Model access | Example |
|---|---|---|---|
| **Native agent** | Harness Orchestrator | Provider adapter (API key or local) | "Spec Reader" = model + system prompt + chosen MCP tools + knowledge base |
| **External agent (ACP)** | Vendor CLI | Vendor's own login or key | Claude Code, Gemini CLI, Codex CLI |
| **Custom process agent** | User's program | Anything | A Python agent that speaks ACP, or a simple "stdin prompt → stdout JSON lines" contract |
| **Remote agent (v2)** | Other machine | — | A2A endpoint |

All four implement one interface inside the Core:

```ts
export interface AgentRuntime {
  readonly descriptor: AgentDescriptor;   // id, name, vendor, kind, capabilities, icon
  start(opts: { cwd: string; mcpServers: McpServerRef[]; env: Record<string,string> }): Promise<AgentSession>;
}
export interface AgentSession {
  prompt(parts: ContentPart[], signal?: AbortSignal): AsyncIterable<BusEvent>;
  respondPermission(requestId: string, decision: PermissionDecision): Promise<void>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}
```

### 5.3 Event envelope (the bus message schema)

Every thing that happens becomes one append-only event.

```json
{
  "id": "01JDQ8Z3M9K4T7W2X5Y6ABCDEF",
  "seq": 1842,
  "ts": "2026-11-26T09:15:27.412Z",
  "conversationId": "conv_7f3a",
  "runId": "run_01JDQ8Y",
  "parentId": "01JDQ8Z2...",
  "causedBy": "01JDQ8Z1...",
  "from": { "kind": "agent", "id": "agent_claude_code", "label": "Claude Code" },
  "to":   { "kind": "tool",  "id": "mcp:revit/get_elements", "label": "Revit MCP" },
  "type": "tool.call",
  "payload": { "callId": "tc_19", "name": "get_elements", "args": { "category": "Walls" } },
  "meta": { "tokensIn": 0, "tokensOut": 0, "durationMs": null, "redacted": false }
}
```

Fields:

- `id` — ULID (sortable by time). `seq` — strictly increasing number per conversation.
- `runId` — one user request and everything it causes. `parentId` — nesting (a sub-task inside a
  task). `causedBy` — the event that triggered this one (a `tool.result` points to its `tool.call`).
- `from` / `to` — actors. Actor kinds: `user`, `agent`, `model`, `tool`, `knowledge`, `memory`,
  `system`.
- `payload` — depends on `type`. Large payloads (files, long tool output) are stored as blobs and
  referenced by id.

Event types (v1):

| Type | Meaning |
|---|---|
| `run.started` / `run.finished` / `run.failed` / `run.cancelled` | Life of one run |
| `message.created` | A full user or agent message |
| `message.delta` | Streaming text (kept in memory, **not** stored; only the final message is stored) |
| `reasoning.delta` / `reasoning.summary` | Model thinking, if the provider shows it |
| `model.request` / `model.response` | One call to a model API (with usage) |
| `tool.call` / `tool.result` / `tool.error` | MCP tool use |
| `permission.requested` / `permission.resolved` | Ask the user |
| `agent.handoff` | One agent gives a task to another |
| `agent.status` | idle / thinking / waiting_tool / waiting_permission / error |
| `knowledge.query` / `knowledge.result` | Retrieval |
| `memory.read` / `memory.write` | Memory use |
| `context.compacted` | Compaction happened |
| `plan.updated` | Agent's task list changed (ACP agents report plans) |

Storage: table `event` in SQLite (see 7.1), indexed by `(conversation_id, seq)` and `run_id`.
The UI subscribes with "give me events after seq N", so a reconnect loses nothing.

### 5.4 Hub MCP server: how agents reach each other

The Core runs an MCP server on localhost ("**Harness Hub**"). When the Harness starts any
agent session, it adds the Hub to that session's MCP server list (ACP lets the client pass MCP
servers when it creates a session; native agents get it directly).

Hub tools (proposed):

| Tool | What it does |
|---|---|
| `agents_list` | List agents that are available and what they are good at. |
| `agent_delegate` | Give a task to another agent and wait for the result. Args: `agentId`, `task`, `context`, `expectedOutput`. |
| `agent_message` | Send a note to another agent's inbox without waiting. |
| `knowledge_search` | Hybrid search in the project's knowledge bases. |
| `memory_search` / `memory_save` | Read or propose project memories. |
| `ask_user` | Ask the human a question in the chat UI. |

Security: each agent session gets its **own** Hub URL token. The Hub knows who is calling,
writes correct `from`/`to` in events, applies per-agent permissions, and enforces a
**delegation depth limit** (default 3) and a per-run budget so agents cannot call each other
forever.

Result: Claude Code can ask Gemini CLI to review a file, or a local Ollama agent can ask Codex to
write a script, without any vendor knowing about the other. They only see MCP tools.

### 5.5 Wrapping an external CLI agent

1. **Detect.** Look for the CLI in `PATH` and in known per-user locations. Show version and
   login state if the CLI can report it. If missing, show the vendor's official install guide
   (we do not redistribute vendor CLIs — check each licence before changing this).
2. **Start.** Spawn the agent (or its ACP adapter) with stdio pipes, in the project's working
   folder, inside a Windows Job Object (so children die with it).
3. **Handshake.** ACP `initialize` → create session with working directory and MCP servers
   (the Hub + servers the user allowed for this agent).
4. **Prompt.** Send the user's or another agent's prompt. Translate ACP session updates to bus
   events: message chunks → `message.delta`, tool call reports → `tool.call` / `tool.result`,
   plans → `plan.updated`.
5. **Permissions.** ACP permission requests become `permission.requested` events and go to
   the same permission UI as native tools.
6. **File and terminal requests.** ACP agents may ask the client to read/write files or run
   terminals. The Harness serves them inside the project folder only, through the Permission
   Engine.
7. **Fallback** when no ACP adapter exists: run the CLI in its documented non-interactive JSON
   mode and parse the stream. Less detail (no permission round trip), so mark such agents as
   "limited".

Limit to be honest about: an external agent's **internal** model calls are not visible. We see
its messages, plans and tool calls, not every token it sends to its vendor.

### 5.6 Orchestration patterns

| Pattern | Description | Version |
|---|---|---|
| **Single** | One agent answers. | MVP |
| **Delegate (agent as tool)** | Agent A calls `agent_delegate` to use Agent B. Emerges naturally from the Hub. | v1 |
| **Router** | A small model picks the best agent for each user message. | v1 |
| **Pipeline** | Fixed order: A → B → C, each gets the output of the one before. Saved as a command. | v1 |
| **Parallel + judge** | Same task to several agents; a judge agent (or the user) compares answers. Good for "ask Claude, GPT and Gemini". | v1 |
| **Group chat** | Agents share one conversation; a moderator decides who speaks next. | v2 |

Each run has guards: max steps, max delegation depth, token/cost budget, wall-clock timeout,
and a visible **Stop** button that cancels the whole run tree.

### 5.7 From events to live views and sequence diagrams

- **Live graph (Agents screen):** nodes = actors seen in the current run; edges = events between
  them. An edge lights up when an event passes; node colour = `agent.status`.
- **Timeline:** events of a run as rows, nested by `parentId`, with durations and token counts.
- **Sequence diagram:** a pure function `events[] → diagram model`:
  - participants = distinct actors in order of first appearance;
  - `message.created`, `agent.handoff`, `tool.call`, `knowledge.query`, `model.request` →
    solid arrows; their results → dashed arrows;
  - `permission.requested` → a note over user + agent;
  - events with the same `parentId` that overlap in time → a `par` block;
  - long text is cut to about 60 characters; click an arrow to see the full event.
  - The live view uses our own SVG renderer (fast, appends as events arrive). **Export**
    produces Mermaid text, so users can paste it into docs.
- **Replay:** because the store is append-only, any old run can be played again step by step.

Example of an exported diagram (user asks a question about walls in the open Revit model):

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant O as Orchestrator
  participant C as Claude Code
  participant K as Knowledge
  participant G as Gemini CLI
  participant R as Revit MCP
  participant RV as Revit add-in

  U->>O: Check fire rating of walls on Level 2
  O->>C: prompt (project context + instructions)
  C->>K: knowledge_search("fire rating wall types")
  K-->>C: 5 chunks (QCVN 06, project spec p.14)
  C->>R: get_elements(category=Walls, level=Level 2)
  R->>RV: bridge request (named pipe)
  Note over RV: runs on Revit UI thread via ExternalEvent
  RV-->>R: 126 walls with type parameters
  R-->>C: tool result
  C->>G: agent_delegate("cross-check wall types vs spec table")
  G-->>C: 4 wall types do not match
  C->>O: permission request: write parameter "Comments" on 4 walls
  O->>U: Allow Revit write?
  U-->>O: Allow once
  C->>R: set_parameter(ids, "Comments", "Fire rating mismatch")
  R-->>C: ok (1 transaction)
  C-->>O: final answer + table
  O-->>U: Answer with sources
```

---

## 6. MCP manager

### 6.1 What "just click, no install" really means

- The user never installs Python, Node or packages by hand and never opens a terminal.
- The **first** click on a server may download its package (internet needed), into a per-user
  folder. After that it works offline. With an offline pack, even the first click is offline.
- Servers marked **built-in** ship inside the app and need no download at all.

### 6.2 Catalogue format

The catalogue is a signed JSON file shipped with the app and refreshed from our release
server. Users and companies can add extra catalogue files (for internal servers).

```yaml
# one catalogue entry (shown as YAML for reading; stored as JSON)
id: autodesk.revit
name: Revit
publisher: T3Lab
version: 1.0.0
description: Read and edit the open Revit model.
icon: revit.svg
categories: [autodesk, bim]
trust: first-party            # first-party | verified | community
runtime:
  kind: builtin               # builtin | uvx | npx | binary | remote
  # uvx example:
  #   kind: uvx
  #   package: some-mcp-server==1.4.2
  #   python: "3.12"
  #   sha256: "..."          # hash of the locked requirements
  # npx example:
  #   kind: npx
  #   package: "@scope/server@2.1.0"
  #   integrity: "sha512-..."
  # remote example:
  #   kind: remote
  #   url: https://example.com/mcp
  #   transport: streamable-http
transport: stdio
requires:
  - kind: host-app            # shown as a step in the connect wizard
    app: revit
    versions: ["2023", "2024", "2025", "2026"]
    bridge: revit-addin
secrets: []                   # e.g. [{ key: APS_CLIENT_ID, label: "APS Client ID", type: text }]
env: {}                       # non-secret settings with defaults
config:                       # form fields for the UI
  - key: allowWrite
    type: boolean
    default: false
    label: Allow model changes
health:
  steps: [spawn, initialize, list_tools, probe]
  probe: { tool: ping, args: {}, timeoutMs: 5000 }
permissions:
  defaultToolPolicy: ask      # allow | ask | deny
  tools:
    get_elements: { risk: read,  policy: allow }
    set_parameter: { risk: write, policy: ask }
    delete_elements: { risk: destructive, policy: ask }
network: none                 # none | localhost | internet (shown to the user)
```

### 6.3 Managed runtimes

| Runtime | How | Where |
|---|---|---|
| **Python** | Bundled `uv.exe`. `uv` downloads a standalone Python build and creates one venv per server from a **lock file** (exact versions + hashes). | `runtimes\python\`, `runtimes\venvs\<server-id>\` |
| **Node** | Bundled Node + npm. Install with `npm ci`-style locked install into one folder per server, scripts disabled where possible. | `runtimes\npm\<server-id>\` |
| **Binary** | Download a signed/hashed exe for Windows x64. | `runtimes\bin\<server-id>\` |
| **Built-in** | Code inside the Core. | — |
| **Remote** | Nothing to install; HTTP with OAuth or API key. | — |

Rules:

- All installs use **pinned versions with hashes**. An update is a new catalogue entry that the
  user accepts.
- Environment variables point caches into our folder (`UV_CACHE_DIR`, `UV_PYTHON_INSTALL_DIR`,
  `npm_config_cache`) so nothing is written to other places and uninstall is clean.
- Proxy settings: read the Windows system proxy; allow a manual proxy and a custom CA
  certificate in Settings (common in offices).

### 6.4 One-click connect flow

```mermaid
stateDiagram-v2
  [*] --> NotInstalled
  NotInstalled --> Installing: click Connect
  Installing --> NeedsSetup: needs secrets or host app
  Installing --> Starting: nothing to configure
  NeedsSetup --> Starting: user completes form
  Starting --> Healthy: initialize + tools ok + probe ok
  Starting --> Error: timeout or failure
  Healthy --> Degraded: probe fails (host app closed)
  Degraded --> Healthy: probe ok again
  Healthy --> Stopped: user disables or idle timeout
  Stopped --> Starting: needed again
  Error --> Starting: Retry
  Error --> NotInstalled: Remove
```

### 6.5 Health checks

Each server shows a traffic light and the result of each step:

| Step | Checks | Typical failure message |
|---|---|---|
| `runtime` | Python/Node/binary present and hash correct | "Download blocked — check proxy" |
| `spawn` | Process starts and stays alive 1 s | "Blocked by antivirus or AppLocker" |
| `initialize` | MCP handshake within timeout | "Server did not answer" |
| `list_tools` | At least one tool returned | "No tools — wrong version?" |
| `probe` | Optional cheap tool call | "Revit is not running" / "APS token expired" |

Checks run on connect, when a tool call fails, when the user clicks **Check**, and at a slow
interval while the Connections screen is open. Servers are started lazily and stopped after an
idle time to save RAM.

### 6.6 Secrets injection

- The catalogue lists which secrets a server needs. The UI shows a form; values go straight to
  the Shell → Credential Manager.
- When the Core starts a server, it asks the Shell for these secrets and sets them **only** in
  that child process's environment (or HTTP headers for remote servers).
- Secrets never appear in the model context, in events, or in logs. Tool arguments and results
  pass through a redaction filter that masks known secret values.

### 6.7 Autodesk specifics

#### Revit

Fact that drives the design: **the Revit API can only be called inside the Revit process, on its
main (UI) thread, in a valid API context.** An outside program cannot call it directly.

```mermaid
flowchart LR
  subgraph Harness
    Agent["Agent / model"] -->|"MCP tool call"| RS["Built-in Revit MCP server<br/>(in Core)"]
    RS --> BR["Bridge host (Shell)<br/>named pipe server"]
  end
  subgraph RevitProc["Revit.exe"]
    PC["Pipe client<br/>(background thread)"] --> Q["Request queue"]
    Q --> EE["ExternalEvent handler<br/>(Revit UI thread)"]
    EE --> API["Revit API<br/>Transaction, FilteredElementCollector..."]
  end
  BR <-->|"\\.\pipe\t3lab-harness-SID<br/>JSON-RPC, length-prefixed"| PC
```

- **Add-in install without admin:** copy a `.addin` manifest and the DLL folder to
  `%APPDATA%\Autodesk\Revit\Addins\<year>\`. This folder is per user. "Connect Revit" does the
  copy for every Revit year found; the user restarts Revit once.
- **Two builds:** Revit 2025 and newer use .NET 8; Revit 2024 and older use .NET Framework 4.8.
  Share the code, compile twice.
- **Threading:** a background thread reads the pipe and puts requests in a queue, then calls
  `ExternalEvent.Raise()`. The handler runs on the UI thread, executes the request, and returns
  the result. Requests wait while the user is in a modal dialog or in a command; the tool has a
  timeout and returns "Revit is busy" instead of hanging.
- **Direction:** the add-in is the pipe **client** and connects out to the Harness. Many Revit
  windows can connect at once; each registers `{app, version, pid, activeDocument}`. Tools take
  an optional `target` when more than one is connected.
- **Why named pipe, not HTTP on localhost:** no port conflicts, no firewall prompt, and the
  pipe's access control list allows only the same Windows user. A localhost WebSocket with a
  token is the fallback if a pipe is blocked.
- **Safety:** each write tool call is **one Transaction** with a clear name, so the user can undo
  it in Revit. Write tools are off until the user turns on "Allow model changes", and then still
  ask by default. Read tools return compact data (ids + chosen parameters, paged), never the
  whole model.
- **Starter tool set (proposal):** `get_active_document`, `get_selection`, `get_elements`
  (category/level/filter), `get_parameters`, `set_parameter`, `list_views`, `list_sheets`,
  `create_sheet`, `export_view_image`, `run_named_command`. A generic "run C#/Python code" tool
  is powerful but dangerous — v2, behind an expert switch.
- The owner may already have Revit MCP tools; the bridge protocol should let those be moved
  in. Also check whether Autodesk now offers official MCP servers and prefer them where they
  cover the need **[VERIFY]**.

#### AutoCAD

Same pattern with a .NET plug-in:

- Per-user autoload: put a `.bundle` folder with `PackageContents.xml` in
  `%APPDATA%\Autodesk\ApplicationPlugins\`.
- AutoCAD 2025 and newer use .NET 8; older versions use .NET Framework.
- Run requests in the application/document context (for example with
  `ExecuteInCommandContextAsync` or on the `Idle` event) and lock the document for writes.
- Starter tools: `get_active_drawing`, `list_layers`, `query_entities`, `get_block_attributes`,
  `set_block_attributes`, `run_command` (ask), `export_pdf`.
- AutoCAD LT has limited API support **[VERIFY per version]**; say so in the catalogue.

#### APS (Autodesk Platform Services, cloud)

- Built-in MCP server in the Core that calls APS REST APIs (Data Management, Model Derivative,
  ACC/BIM 360 where the account allows).
- **Auth:** OAuth 2.0 three-legged with **PKCE** as a public desktop client: open the system
  browser, receive the code on a temporary `http://127.0.0.1:<port>/callback` listener. No
  client secret inside the app. Refresh token stored in the Credential Manager.
- The user (or their company) may need to register their own APS app and paste the Client ID;
  ACC accounts often need an admin to approve a custom integration. The connect wizard
  explains this. **[ASSUMPTION]** T3Lab can also register one shared public Client ID.

#### PDF, CAD files and others

| Server | Runtime | Notes |
|---|---|---|
| PDF tools (read text, pages to images, search, split/merge) | built-in | Uses the same PDFium code as Knowledge. |
| Files (project folder only) | built-in | Scope = project folder; write asks. |
| DXF/DWG metadata | uvx (`ezdxf`) | DWG needs conversion first (see 8.1). |
| IFC query | uvx (`ifcopenshell`) | Read properties, quantities, spatial tree. |
| Excel/CSV | uvx or built-in | Schedules and quantity tables are daily work for BIM users. |
| Web fetch / search | built-in or third-party | Network = internet, clearly labelled. |
| Community servers | uvx / npx | Marked "community", reviewed before entering the catalogue. |

---

## 7. Memory, context and projects

### 7.1 Data model

```mermaid
erDiagram
  PROJECT ||--o{ CONVERSATION : contains
  PROJECT ||--o{ INSTRUCTION : has
  PROJECT ||--o{ MEMORY : has
  PROJECT ||--o{ PROJECT_KB : uses
  KNOWLEDGE_BASE ||--o{ PROJECT_KB : linked_by
  KNOWLEDGE_BASE ||--o{ DOCUMENT : contains
  DOCUMENT ||--o{ CHUNK : split_into
  CONVERSATION ||--o{ MESSAGE : has
  CONVERSATION ||--o{ RUN : has
  CONVERSATION ||--o{ SUMMARY : compacted_into
  RUN ||--o{ EVENT : records
  MESSAGE ||--o{ MESSAGE_PART : has
  AGENT_PROFILE ||--o{ RUN : executes
  PROVIDER_ACCOUNT ||--o{ AGENT_PROFILE : powers
  AGENT_PROFILE ||--o{ AGENT_TOOL : allowed
  MCP_SERVER ||--o{ AGENT_TOOL : provides
  PROJECT ||--o{ COMMAND : scopes
  MCP_SERVER ||--o{ PERMISSION_RULE : governed_by

  PROJECT {
    text id PK
    text name
    text root_folder
    text default_agent_id
    datetime created_at
  }
  INSTRUCTION {
    text id PK
    text project_id FK
    text scope "global|project|agent"
    text body
    int position
    bool enabled
  }
  MEMORY {
    text id PK
    text project_id FK "null = global"
    text kind "fact|preference|decision|glossary"
    text body
    text source_message_id
    text status "proposed|active|archived"
    bool pinned
    datetime updated_at
  }
  CONVERSATION {
    text id PK
    text project_id FK
    text title
    text mode "single|pipeline|parallel|group"
    datetime updated_at
  }
  MESSAGE {
    text id PK
    text conversation_id FK
    text run_id FK
    text role
    text author_actor
    int seq
    int token_estimate
    bool in_context
  }
  MESSAGE_PART {
    text id PK
    text message_id FK
    text type "text|image|file|tool_call|tool_result|reasoning"
    text content
    text blob_id
  }
  RUN {
    text id PK
    text conversation_id FK
    text agent_profile_id FK
    text parent_run_id
    text status
    int tokens_in
    int tokens_out
    real cost_estimate
  }
  EVENT {
    text id PK
    text run_id FK
    int seq
    text type
    text from_actor
    text to_actor
    text payload_json
    datetime ts
  }
  SUMMARY {
    text id PK
    text conversation_id FK
    int covers_from_seq
    int covers_to_seq
    text body
  }
  AGENT_PROFILE {
    text id PK
    text name
    text kind "native|acp|process|a2a"
    text provider_account_id FK
    text model
    text system_prompt
    text launch_json
  }
  PROVIDER_ACCOUNT {
    text id PK
    text kind
    text label
    text base_url
    text secret_ref
  }
  MCP_SERVER {
    text id PK
    text catalogue_id
    text version
    text state
    text config_json
  }
  AGENT_TOOL {
    text agent_profile_id FK
    text mcp_server_id FK
    text tool_name
    text policy "allow|ask|deny"
  }
  PERMISSION_RULE {
    text id PK
    text scope "global|project|conversation"
    text mcp_server_id FK
    text tool_pattern
    text decision
  }
  KNOWLEDGE_BASE {
    text id PK
    text name
    text embedding_model
    int dims
    text chunking_json
  }
  PROJECT_KB {
    text project_id FK
    text kb_id FK
  }
  DOCUMENT {
    text id PK
    text kb_id FK
    text path
    text sha256
    text status "queued|parsing|embedded|error"
    int pages
  }
  CHUNK {
    text id PK
    text document_id FK
    int ordinal
    int page
    text heading_path
    text text
    text bbox_json
  }
  COMMAND {
    text id PK
    text project_id FK "null = global"
    text name
    text kind "prompt|pipeline|tool"
    text body
    text args_schema_json
  }
```

Notes:

- `CHUNK` rows live in LanceDB together with their vectors; SQLite keeps `DOCUMENT` and job
  state. The ER diagram shows the logical model.
- Schema changes use numbered migration files; the Core runs them at start and makes a backup
  copy of `harness.db` before a migration.
- Instructions can also be read from a file in the project folder (`AGENTS.md`), so external
  CLI agents and native agents share the same project rules.

### 7.2 Layers of context (like Claude.ai projects)

| Layer | Scope | Who edits | Example |
|---|---|---|---|
| App system prompt | Fixed | T3Lab | Tool rules, safety, date, language |
| Global instructions | All projects | User | "Answer in Vietnamese, keep technical terms in English" |
| Project instructions | One project | User | "Project uses QCVN 06:2022; units are mm" |
| Agent profile prompt | One agent | User | "You are a spec checker..." |
| Memories | Global or project | Proposed by agents, **accepted by user** | "Level names follow L01, L02..." |
| Knowledge | Linked knowledge bases | Automatic retrieval or tool | Chunks from the spec PDF |
| Attachments | One conversation | User | A drawing image |
| History | One conversation | Automatic | Summary + recent turns |

### 7.3 Context assembly pipeline

```mermaid
flowchart TD
  A["New user message"] --> B["Load project, agent profile, model limits"]
  B --> C["Token budget = context window - reserved output - safety margin"]
  C --> D["Fixed blocks: app prompt, instructions, agent prompt, tool specs"]
  D --> E["Memories: all pinned + top-k by similarity to the message"]
  E --> F["Knowledge: retrieve if mode = auto; else expose knowledge_search tool"]
  F --> G["Attachments: text, images, or extracted pages"]
  G --> H["History: summaries + newest messages that fit"]
  H --> I{"Over budget?"}
  I -- "yes" --> J["Trim: old tool results, then knowledge k, then compact history"]
  J --> I
  I -- "no" --> K["Order blocks: stable first for prompt caching"]
  K --> L["Send to provider adapter"]
  L --> M["Save a context snapshot for the Context Inspector"]
```

Details:

- **Order for caching:** app prompt → tools → instructions → agent prompt → pinned memories
  → (cache boundary) → retrieved memories/knowledge → history → new message. The adapter
  maps the boundary to the provider's caching feature when it has one.
- **Token counting:** use the provider's count endpoint if it exists; else a tokenizer estimate
  with a 10% margin.
- **Context Inspector (UI):** for any assistant message the user can see exactly which blocks
  were sent, how many tokens each took, and why something was left out. This is the
  "harness/context management" feature that makes the app different from a simple chat UI.
- **External agents** manage their own context. For them the Harness can only send: project
  instructions (via `AGENTS.md` or the first prompt), the Hub tools, and the user's message.

### 7.4 Compaction

- **Trigger:** estimated context is above about 75% of the budget, or the user clicks
  "Compact".
- **Step 1 (cheap):** replace old, large tool results with a one-line stub ("result of
  `get_elements`: 126 walls — stored, ask again if needed").
- **Step 2:** summarise the oldest part of the conversation with a cheap model into a
  structured summary: goals, decisions, facts found, open tasks, important ids/paths. Save it as
  a `SUMMARY` row covering a `seq` range.
- **Nothing is deleted.** Original messages stay in the database with `in_context = false` and
  stay visible in the UI (greyed, with a "compacted" marker). The user can pin a message to
  keep it in context.
- A `context.compacted` event is written, so the diagrams show when it happened.

### 7.5 Memory rules

- Agents may **propose** a memory (`memory_save`); it gets status `proposed`. The user accepts,
  edits or rejects it. This stops wrong "facts" and prompt-injection text from becoming
  permanent.
- Memories are short, one fact each, with a link to the source message.
- Retrieval: pinned memories always; others by embedding similarity and recency.
- Everything is editable in the Memory screen and can be exported as Markdown.

---

## 8. Knowledge / RAG

### 8.1 Ingestion

```mermaid
flowchart LR
  A["Add files or watch folder"] --> B["Hash + dedupe"]
  B --> C{"Type?"}
  C -- "PDF" --> D["Text layer per page"]
  D --> E{"Enough text?"}
  E -- "no" --> F["Render page → OCR"]
  C -- "Image" --> F
  C -- "DOCX, XLSX, MD, TXT, CSV" --> G["Structured parse"]
  C -- "DXF / DWG" --> H["CAD metadata extract"]
  C -- "IFC" --> I["IFC metadata extract"]
  E -- "yes" --> J["Layout: headings, tables, page numbers"]
  F --> J
  G --> J
  H --> J
  I --> J
  J --> K["Chunk"]
  K --> L["Embed (batch)"]
  L --> M["Write LanceDB + update FTS index"]
  M --> N["Document status = embedded"]
```

What is realistic per file type:

| Type | What we extract | Honest limits |
|---|---|---|
| **PDF with text** | Text per page, headings, tables (basic), page number, bounding boxes | Complex tables need the Python worker or vision OCR. |
| **Scanned PDF / images** | OCR text with boxes | Small text on A0/A1 sheets needs tiling (cut the page into overlapping tiles at high DPI). Slow on CPU. |
| **Drawings as PDF** | Title block fields (sheet number, name, revision) with a special extractor, notes, legends | Geometry is not "understood". For questions about geometry, use a vision model on the page image at question time. |
| **DOCX / XLSX / CSV / MD** | Text, headings, tables (one row = one small chunk with header names) | — |
| **DXF** | Layers, blocks, block attributes, text/MTEXT, dimensions text, layout names (`ezdxf`) | No semantic understanding of lines. |
| **DWG** | Same as DXF **after conversion** | DWG is a closed format. Options: (a) ask the AutoCAD plug-in to export DXF or extract data while AutoCAD is open — best; (b) ODA File Converter if the user installs it (licence terms apply); (c) APS Model Derivative in the cloud. No pure offline path that we can bundle freely **[VERIFY]**. |
| **IFC** | Spatial tree, element types, property sets, quantities (`ifcopenshell`) → one text record per type or per element group | Large IFC files are slow; ingest summaries, not every element. |
| **RVT** | Not parsed from disk. | Use the Revit add-in to export schedules/parameters from the **open** model into the knowledge base. |

Ingestion runs in a background job queue with progress, pause, retry and per-document error
messages. Original files are copied (or referenced, user's choice) and identified by SHA-256,
so re-adding the same file does nothing.

### 8.2 Chunking

- **Structure first:** split on headings and sections, then on paragraphs.
- **Target size:** about 400–800 tokens with about 10–15% overlap **[ASSUMPTION — tune with
  real documents]**.
- **Tables:** keep a table as one chunk if small; else chunk by rows and repeat the header.
- **Context header:** each chunk is embedded with a short prefix:
  `Document title > Section path > page N`. This helps a lot with codes and specs where many
  sections look similar.
- **Metadata stored per chunk:** document id, page, heading path, bounding box, language, type
  (text/table/titleblock/cad), sheet number if found.
- Chunking settings are saved per knowledge base, so results can be reproduced.

### 8.3 Search: hybrid + rerank

1. **Query handling:** optional rewrite of the user's question into a search query (and into
   both Vietnamese and English if the knowledge base is mixed).
2. **Vector search** (LanceDB ANN) → top 30.
3. **Keyword search** (LanceDB full-text, BM25) → top 30. Important for exact codes such as
   "QCVN 06:2022", "W-101", "EI 60".
4. **Fusion:** Reciprocal Rank Fusion → top 30.
5. **Rerank (optional):** local cross-encoder reranker (ONNX, multilingual) or an API reranker →
   top 5–8. Off by default on slow CPUs; MVP ships without reranker.
6. **Filters:** by document, folder, type, page range.
7. **Answer with citations:** each chunk carries `document + page (+ box)`. The chat shows
   source chips; a click opens the page with the area highlighted.

Vietnamese note: default full-text tokenizers split on spaces, which is acceptable for
Vietnamese (syllables are space-separated) but not ideal. Normalise Unicode to NFC and
consider a search field with diacritics removed, so "phong chay" finds "phòng cháy".

Two ways to use knowledge in chat (per project setting):

- **Auto:** retrieve before each model call (simple, predictable).
- **Tool:** the agent calls `knowledge_search` when it decides (better for agent workflows, and
  the only way for external agents).

### 8.4 Vector visualisation and chunk browser

| View | What it shows |
|---|---|
| **Chunk browser** | Table of chunks for a document or the whole knowledge base: text, page, tokens, heading path. Click → source page with highlight. Buttons: "find similar", "exclude chunk", "re-chunk document". |
| **2D map** | Scatter plot of all chunks (deck.gl). Colour by document, type, or cluster. Hover = chunk preview; lasso select = list in the chunk browser. |
| **Query probe** | Type a question → its point is projected into the same map, the top-k results are highlighted with scores (vector score, keyword score, fused rank, rerank score). This shows **why** a chunk was found. |
| **Quality hints** | Near-duplicate chunks, very short/long chunks, documents with OCR confidence below a limit. |

Projection:

- **PCA** — instant, always available, computed in the Core.
- **UMAP** — better clusters. `umap-js` in a web worker for up to about 20k points; `umap-learn`
  in the Python worker above that.
- Coordinates are cached per knowledge base (`x`, `y` columns) and marked stale when chunks
  change. To place a new query point without recomputing: UMAP `transform`, or simple
  weighted average of the positions of its nearest neighbours.
- Above about 200k chunks, plot a sample.

---

## 9. Security

### 9.1 Credential storage

- **Store:** Windows Credential Manager (protected by DPAPI for the current Windows user),
  through the Rust `keyring` crate in the Shell. Target names like
  `T3LabHarness/provider/<account-id>` and `T3LabHarness/mcp/<server-id>/<key>`.
- **Database** holds only `secret_ref`. Backups and exports contain no secrets.
- **UI never gets a secret back.** After saving, the UI can only see "set / not set" and the
  last 4 characters.
- **Core gets a secret only when needed** (to call a provider or start a server), keeps it in
  memory, and never writes it to disk or logs.
- **Size limit:** one Windows credential blob is small (about 2.5 KB). Long tokens are split or
  stored as a DPAPI-encrypted file with only the reference in the vault.
- **Honest limit:** DPAPI protects against other users and against copying the disk. It does
  **not** protect against malware running as the same user. That is the normal level for desktop
  apps; say it in the docs.

### 9.2 Local network binding

- Every listener binds to **127.0.0.1 only** (never `0.0.0.0`) on a random free port. No Windows
  Firewall prompt appears.
- Every HTTP/WebSocket request needs a random bearer token created at start. The Core checks
  the `Origin` and `Host` headers to stop attacks from web pages (DNS rebinding, cross-site
  WebSocket).
- Separate tokens for: the UI, each agent's Hub connection, the Autodesk bridges.
- Named pipes use an access control list for the current user SID only.
- The WebView has a strict Content Security Policy: no remote scripts; model output is rendered
  as sanitised Markdown; Mermaid runs in strict mode; links open in the system browser.

### 9.3 Tool permissions

Each tool has a **risk class** from the catalogue (or guessed and editable for unknown servers):

| Risk | Examples | Default |
|---|---|---|
| `read` | get elements, read PDF, search knowledge | Allow |
| `write` | set parameter, write file in project | Ask |
| `destructive` | delete elements, overwrite/delete files | Ask every time |
| `execute` | run command, run script | Ask every time |
| `network` | fetch URL, upload to cloud | Ask (shows destination) |

The permission prompt shows: who asks (agent), which tool, the arguments in readable form,
and the choices **Allow once / Allow for this conversation / Always allow in this project /
Deny**. Rules are stored in `PERMISSION_RULE` and listed in Settings. Every decision is an
event (audit trail).

Modes per conversation: **Ask** (default), **Read-only** (all writes denied), **Auto-approve
writes in project** (expert; destructive and execute still ask).

### 9.4 Sandboxing — what is real on Windows without admin

Be honest: strong sandboxing of arbitrary processes without admin rights is limited on
Windows. We use layers:

1. **Process control:** every child (MCP server, agent, worker) runs in a **Job Object** — it is
   killed with the app, and has memory/process-count limits.
2. **Clean environment:** children get a minimal environment; only their own secrets.
3. **Folder scope:** built-in file tools and ACP file requests are limited to the project
   folder (after resolving symlinks and `..`).
4. **Supply chain:** pinned versions and hashes, a reviewed catalogue with trust levels,
   lifecycle scripts disabled where possible, clear "community" warning.
5. **Network label:** the catalogue states if a server needs the internet; shown to the user.
   (We cannot enforce per-process network blocking without admin.)
6. **Later (v2):** try AppContainer / low-integrity processes for script tools created in the
   Tool Builder.

### 9.5 Prompt injection and data leaks

- Text from tools, documents and web pages is **data, not instructions**. It is wrapped and
  labelled in the context, and the app prompt says so. This lowers the risk; it does not remove
  it.
- The real defence is the permission system: a poisoned PDF cannot delete walls without the
  user clicking Allow.
- High-risk mix (a run that has both read private data and a network tool) → the network
  tool asks even if it was "always allowed".
- Memories need user approval (7.5).
- For each provider the UI shows where data goes ("cloud – Anthropic", "local – Ollama"). A
  project can be set to **Local only**, which blocks cloud providers and cloud OCR/embeddings.

### 9.6 Logs and telemetry

- Logs are local, rotated, and pass a redaction filter (known secrets, `Authorization` headers).
- **No telemetry by default.** Optional crash reports are opt-in and never include chat content.
- "Export diagnostics" creates a zip that the user can read before sending it.

---

## 10. Install and update without admin

### 10.1 Installer

- **Tauri NSIS bundle with `installMode: currentUser`.** No UAC prompt.
- Program files: `%LOCALAPPDATA%\T3Lab\Harness\app\` **[ASSUMPTION: path is configurable in the
  bundler; if not, accept the bundler's default per-user folder and keep `data\` separate]**.
- Registry: only `HKCU` (uninstall entry, optional `t3lab://` URL scheme, optional start with
  Windows).
- Start Menu shortcut for the current user. No services, no drivers, no `PATH` change.
- **Portable zip** as a second download: unzip and run (see 3.4). Needed in companies that block
  installers.
- **Uninstall** removes `app\` and `runtimes\`, asks before removing `data\`, removes the
  credentials it created, and offers to remove the Autodesk add-in files.
- MSI is **not** used: per-user MSI is possible but harder, and MSI is mostly useful for IT
  deployment, which is a v2 topic (see 10.4).

### 10.2 Auto-update

- Tauri updater plugin. It downloads a new installer from a static HTTPS location (for example
  GitHub Releases), **checks our Ed25519 signature**, and runs it per user in silent mode.
- Channels: `stable` and `beta`. The user can turn off automatic updates.
- Flow: check at start and daily → download in background → "Restart to update". Before
  replacing files: stop agents, MCP servers and the Core cleanly.
- Data migrations run at first start after update, with an automatic database backup
  (keep the last 3).
- The **catalogue** and the **subscription kill switches** update separately from the app
  (small signed JSON), so we can react fast without a full release.
- Autodesk add-ins: a loaded DLL is locked by Revit. Keep the add-in a **thin loader** with a
  stable pipe protocol; when a new version is needed, copy it side by side and tell the user to
  restart Revit. Version the bridge protocol and accept one version back.
- Offline sites: updates can be installed from a downloaded file; the app never requires an
  update to start.

### 10.3 Code signing and SmartScreen

- **Unsigned installers show a blue SmartScreen warning** and many antivirus tools distrust
  them. For a tool used in offices, signing is necessary.
- Options **[VERIFY availability and price for a company in Vietnam]**:
  - Microsoft's cloud signing service (Azure Trusted Signing / Artifact Signing) — cheap, but
    available only to organisations in some countries.
  - OV or EV certificate from a certificate authority — the private key must be on a hardware
    token or cloud HSM, so CI needs a cloud HSM or a signing service.
  - For open-source projects, free signing programmes exist (for example SignPath Foundation).
- Even with a valid signature, SmartScreen may warn until the file has "reputation"
  (enough downloads). Plan for a help page with screenshots for the first weeks.
- Sign **every** exe and DLL we ship (shell, sidecars, add-ins) and keep the same publisher
  name. Keep bundled third-party binaries (Node, uv) with their original vendor signatures.
- The updater's Ed25519 key is separate from the Windows certificate. Keep both keys out of the
  repo, in CI secrets or an HSM.

### 10.4 Company environments

- **AppLocker / WDAC / "Smart App Control"** may block executables that run from
  `%LOCALAPPDATA%`, including the Python and Node that we download. We cannot bypass this and
  should not try. Provide: (a) a clear error with the blocked path, (b) a one-page IT guide with
  the publisher name and the folders to allow, (c) later, an MSI for IT-managed machine-wide
  install.
- **Proxy and TLS inspection:** support system proxy, manual proxy, and a custom root
  certificate for downloads and API calls.
- **Antivirus:** unpacking many small files (Python packages) is slow and sometimes flagged.
  Prefer few large files, signed binaries, and stable paths.

---

## 11. Main UI screens

For the UI designer. Each screen lists what data it needs from the Core. All lists update live
through the WebSocket event stream.

**Global frame:** left sidebar (projects, conversations, main sections), top bar (project
switcher, current agent/model, connection lights, token/cost meter, Stop button), right panel
that can show Context / Sources / Run activity, status bar (Core state, running jobs).

| # | Screen | Purpose | Key data | Key actions |
|---|---|---|---|---|
| 1 | **Onboarding** | First run in 3 steps | Detected local servers (Ollama, LM Studio), detected CLIs, detected Autodesk apps | Add a key or pick a local model; optional connect Revit; create first project |
| 2 | **Chat** | Main work area | Conversation, messages with parts (text, images, tool calls, sources, reasoning), streaming state, attached files, active agent/model, context usage %, pending permission requests | Send, stop, retry, edit and resend, branch, switch agent/model, attach, `/` command menu, `@` mention agent / document / memory, compact |
| 3 | **Context Inspector** (right panel) | Show what was sent to the model | Context snapshot: blocks, tokens per block, dropped items and why, cache info | Pin / unpin message, exclude a block, open source |
| 4 | **Projects** | Project home | Name, root folder, instructions, linked knowledge bases, default agent, enabled MCP servers, memories count, privacy mode (local only) | Edit instructions, link knowledge, set defaults |
| 5 | **Memory** | Review what the app remembers | Memories with kind, status (proposed / active / archived), scope, source link | Accept, edit, reject, pin, add, export |
| 6 | **Agents – list and profile** | Manage agents | Agent profiles: kind (native / ACP / process), vendor, model or CLI path + version, login state, allowed tools, health | Add, test, edit prompt, choose tools, duplicate |
| 7 | **Agents – live view** | See agents work together | For a run: actor nodes with status, edges with last event, timeline rows (nested), tokens, cost, durations | Select run, pause or stop, click event → detail, replay |
| 8 | **Sequence diagram** | Explain a run | Diagram model from events (participants, arrows, notes, par blocks), filters (hide model calls, hide tool detail) | Follow live, zoom, click arrow → event detail, export Mermaid / SVG / PNG |
| 9 | **Knowledge – sources** | Manage knowledge bases | Knowledge bases (embedding model, dims, chunk settings, size), documents with status, pages, errors, OCR confidence, job queue progress | Create KB, add files or folder, re-index, remove, test search |
| 10 | **Knowledge – chunks and vectors** | Inspect retrieval | Chunk table; 2D points (x, y, doc, type, cluster); query probe results with scores; page preview with highlight | Search, colour by, lasso select, find similar, exclude chunk, switch PCA / UMAP |
| 11 | **Connections (MCP)** | One-click tools | Catalogue entries (name, publisher, trust, runtime, network), installed servers with state, health steps, tools list with risk and policy, logs | Connect, check, configure secrets, enable per project, set tool policy, view log, remove, add custom server |
| 12 | **Autodesk** (part of 11, own page) | Bridge status | Detected Revit / AutoCAD versions, add-in installed per version, connected instances (pid, version, active document), APS login state | Install or repair add-in, test, sign in to APS |
| 13 | **Providers and accounts** | Model access | Accounts (kind, label, base URL, key set?), health and latency, model list with capability badges, default models, data location label, subscription notices | Add key, test, refresh models, set default, remove |
| 14 | **Commands** | Reusable prompts | Commands (name, description, arguments, scope, body, target agent) | Create, edit, run with test input, import / export as Markdown |
| 15 | **Builder** | Make tools and agents | Tool definitions (prompt / HTTP / script), input schema, test runs; agent wizard (model, prompt, tools, knowledge) ; pipeline editor (steps) | Create, test, publish to project, export |
| 16 | **Permission prompt** (modal) | Safe tool use | Agent, tool, readable arguments, risk class, affected app or file | Allow once / conversation / project, deny |
| 17 | **Activity and logs** | Trouble-shooting | Runs list with status, tokens, cost; event search; process list (agents, servers, worker) with CPU / RAM | Filter, open run, export diagnostics |
| 18 | **Settings** | App settings | Language (EN / VI), theme, data folder, proxy and CA, update channel, privacy and telemetry, permission rules, runtimes disk use, about / licences | Change, clear cache, backup / restore |

Shared UI objects (the designer and developers should use the same names): `Project`,
`Conversation`, `Message`, `Run`, `Event`, `Actor`, `AgentProfile`, `ProviderAccount`, `Model`,
`McpServer`, `Tool`, `KnowledgeBase`, `Document`, `Chunk`, `Memory`, `Command`,
`PermissionRequest`. Their TypeScript types live in `packages/protocol` and are the contract
between UI and Core.

---

## 12. Repo layout and roadmap

### 12.1 Monorepo layout

```
t3lab_harness/
  apps/
    desktop/                 Tauri shell
      src-tauri/             Rust: windows, tray, updater, keychain, pipe host, sidecar supervisor
      src/                   React UI (screens, components, state)
    core/                    Node/TypeScript Core (sidecar)
      src/
        api/                 WebSocket + HTTP server, auth
        bus/                 event bus, event store
        orchestrator/        run loop, patterns, guards
        providers/           anthropic, openai, gemini, openai-compatible, ollama
        agents/              native runtime, ACP client, process agents, detectors
        hub/                 Hub MCP server
        mcp/                 manager, runtimes (uv, npm), health, catalogue loader
        context/             assembly, compaction, memory
        knowledge/           ingest queue, chunking, embeddings, search, projection
        permissions/         rules, prompts, redaction
        storage/             sqlite, migrations, lancedb, blobs
        builtin-servers/     revit, autocad, aps, pdf, files
  packages/
    protocol/                shared TS types + JSON Schemas (events, API, provider, catalogue)
    ui-kit/                  shared components (optional)
    diagram/                 events → sequence model → Mermaid / SVG
  workers/
    knowledge-py/            Python worker (pyproject.toml, uv.lock): OCR, parsers, UMAP
  bridges/
    revit/                   C# add-in (net48 + net8.0-windows), shared bridge library
    autocad/                 C# plug-in + .bundle
    bridge-protocol/         JSON-RPC schema shared by C# and TS
  catalog/
    servers/*.json           MCP catalogue entries
    schema.json
  commands/                  default slash commands (Markdown)
  docs/
    architecture.md          this file
    adr/                     short decision records
  scripts/                   build, sign, release, fetch runtimes
  .github/workflows/         CI: lint, test, build (windows-latest), sign, release
  package.json               pnpm workspace
  pnpm-workspace.yaml
  Cargo.toml                 Rust workspace
```

Tooling: pnpm workspaces, TypeScript project references, Vitest, Playwright for UI smoke tests,
`cargo` for the shell, `dotnet` for bridges, `uv` for the Python worker. Protocol types generate
JSON Schema, which the C# and Python sides use for checks.

### 12.2 Roadmap

#### MVP — "one useful chat with Revit" (target: smallest thing a BIM engineer would keep open)

| Area | In MVP |
|---|---|
| Install | Per-user installer + portable zip, signed if possible, manual update check |
| Providers | Anthropic key, OpenAI key, Gemini key, Ollama, LM Studio / OpenAI-compatible. Streaming, tools, images |
| Chat | Projects, project instructions, conversations, attachments (image, PDF text), manual memories, basic context meter, simple compaction |
| Agents | **Native agents only** (model + prompt + tools) |
| Events | Event store from day one + simple run timeline |
| MCP | Manager with built-in servers only: **Revit (read tools + a few safe write tools)**, PDF, Files. Health check. Permission prompts |
| Knowledge | One knowledge base type: PDF with text layer + text files, local or API embeddings, hybrid search, citations, chunk browser (table) |
| Security | Credential Manager, localhost + token, permission rules |
| UI | Onboarding, Chat, Projects, Providers, Connections, Knowledge sources, Settings |

Not in MVP: external CLI agents, sequence diagrams, OCR, vector map, builder, AutoCAD, APS,
auto-update.

Why this cut: it proves the hard and special parts early (no-admin install, Revit bridge,
provider layer, event store) and gives daily value ("ask about my model and my spec PDF").

#### v1 — "many agents, visible"

- External agents through ACP: Gemini CLI, Codex CLI, Claude Code (each behind its kill switch,
  after the terms check in 4.3).
- Hub MCP server, delegate / pipeline / parallel patterns.
- Live agent graph and sequence diagram with Mermaid export, replay.
- Python worker on demand: OCR, DXF, IFC, table extraction.
- Vector map (PCA + UMAP), query probe.
- MCP catalogue with `uvx` / `npx` servers, AutoCAD plug-in, APS with OAuth PKCE.
- Commands (slash commands), Context Inspector, proposed memories.
- Auto-update, beta channel, offline pack.
- Vietnamese UI.

#### v2 — "builder and beyond one machine"

- Tool Builder (HTTP and script tools) and agent wizard, pipeline editor.
- Group chat orchestration, router agent, cost budgets.
- A2A for remote agents; share an agent on the LAN.
- Reranker, vision OCR, title-block extractor, Revit model export to knowledge.
- Bedrock / Vertex / Azure adapters.
- Stronger sandbox for script tools, IT deployment (MSI, policy file), optional team sync.
- macOS/Linux builds (without Autodesk desktop bridges).

---

## 13. Risks and open questions

### 13.1 Risks

| # | Risk | Impact | What we do |
|---|---|---|---|
| R1 | **Subscription terms change or forbid our use** (Anthropic, Google, OpenAI). Users could even get their accounts suspended. | High | API key first. Subscription only through official CLIs, off by default, kill switch, clear notice, re-check terms each release, ask vendors in writing. |
| R2 | **Company PCs block our runtimes** (AppLocker, WDAC, antivirus, proxy). "One click" fails. | High | Built-in servers need no download; clear errors; IT guide; offline pack; signing; test on locked-down VMs early. |
| R3 | **Code signing for a Vietnam-based publisher** may be slow or costly; SmartScreen warnings reduce trust. | Medium–High | Start the certificate process now; consider SignPath or a partner entity; publish hashes; help page. |
| R4 | **ACP adapters and CLI flags change quickly.** Adapters for Claude Code and Codex are separate projects. | Medium | One thin ACP client; adapter versions pinned in the catalogue; "limited" fallback mode; contract tests per agent in CI. |
| R5 | **Revit bridge stability:** UI-thread blocking, modal dialogs, many Revit versions, two .NET targets. | Medium–High | Small tool set first, timeouts, one transaction per call, test matrix for 2023–2026, thin loader. |
| R6 | **Tool safety:** an agent changes or deletes model elements wrongly. | High | Risk classes, ask by default, undoable transactions, read-only mode, audit events. |
| R7 | **MCP supply chain:** a community server is malicious or gets hijacked. | High | Reviewed catalogue, pins + hashes, trust labels, no auto-update of servers, Job Objects. |
| R8 | **OCR / RAG quality on drawings and Vietnamese text** is lower than users expect. | Medium | Show OCR confidence, vector inspection tools, vision-OCR option, evaluation set from real T3Lab documents. |
| R9 | **Scope is very large** for a small team. | High | Strict MVP; protocols instead of custom integrations; ADRs; say no to features outside the roadmap. |
| R10 | **Performance next to Revit** (RAM, CPU during embedding/OCR). | Medium | Lazy start, idle stop, low-priority worker processes, small default models, pause indexing when on battery or when Revit is busy. |
| R11 | **WebView2 differences / missing runtime** on old Windows 10. | Low–Medium | Embedded bootstrapper, tested minimum version, Electron fallback possible because UI is shell-independent. |
| R12 | **Licences:** AGPL (PyMuPDF), ODA converter terms, model licences, vendor CLI redistribution. | Medium | Licence check in CI; do not bundle vendor CLIs; listed alternatives in this document. |

### 13.2 Open questions for the owner

1. **Subscription paths:** do we accept shipping v1 with subscription agents **off by default**
   until each vendor's terms are confirmed? Who contacts Anthropic, OpenAI and Google?
2. **Business model and licence:** open source or closed? Free or paid? This decides code
   signing options, a possible T3Lab account/licence server (not in this design), and which
   third-party licences are acceptable.
3. **"Sign in":** this document assumes "sign in" means connecting provider accounts, and that
   there is **no T3Lab user account** in MVP. Correct?
4. **Revit versions and existing tools:** which Revit/AutoCAD years must be supported at
   launch? Does T3Lab already have Revit MCP tools or pyRevit scripts to reuse behind the bridge?
5. **Offline level:** must the first install work with **no internet at all** (then the offline
   pack is part of MVP), or is "internet for the first setup" acceptable?
6. **Target hardware:** typical RAM/GPU of users? This decides default embedding/OCR models and
   whether local chat models are realistic for them.
7. **Languages:** Vietnamese UI at MVP or v1? Which document languages matter most for
   retrieval (VI, EN, JA, KO...)?
8. **APS:** will T3Lab register one APS app for all users, or must each company bring its own
   Client ID?
9. **Data location:** is the project knowledge base stored only in the user profile, or should a
   project folder on a network drive hold it (for sharing with colleagues later)? Lance and
   SQLite on network shares are risky.
10. **Telemetry:** is opt-in anonymous usage data acceptable, or strictly none?

### 13.3 Things to prove with a spike before coding the MVP (about 1–2 weeks)

| Spike | Proves |
|---|---|
| Tauri per-user install + Node sidecar + `uv` creating a venv on a **standard (non-admin) Windows account** on a clean VM | G1, R2 |
| Revit add-in ↔ named pipe ↔ Core, one read tool and one write tool on Revit 2024 and 2025 | R5 |
| One provider adapter with streaming + tool loop + event recording, shown in a minimal chat | Sections 4, 5.3 |
| LanceDB hybrid search over 3 real PDFs (one Vietnamese code, one spec, one drawing set) | Section 8, R8 |
| ACP session with Gemini CLI: prompt, streamed updates, one permission request | Section 5.5, R4 |

---

## Appendix A. Glossary

| Term | Meaning |
|---|---|
| **Harness** | The program around a model that manages prompts, context, tools and the loop. |
| **MCP** | Model Context Protocol. Standard for connecting tools and data to models/agents. |
| **ACP** | Agent Client Protocol. Standard for an app (client) to drive a coding agent over stdio. |
| **A2A** | Agent2Agent protocol. Standard for agents to talk over a network. |
| **RAG** | Retrieval-Augmented Generation. Search your documents first, then answer with them. |
| **Chunk** | A small piece of a document that is embedded and searched. |
| **Embedding** | A list of numbers (vector) that represents the meaning of a text. |
| **Hybrid search** | Vector search + keyword search combined. |
| **Sidecar** | A helper program started and watched by the main app. |
| **DPAPI** | Windows Data Protection API. Encrypts data for the current Windows user. |
| **PKCE** | A safe OAuth method for apps that cannot keep a client secret. |
| **APS** | Autodesk Platform Services (cloud APIs, formerly Forge). |

## Appendix B. Sources checked for section 4.3 (2026-11-26)

These are news and forum pages, not the vendors' legal texts. They show that the rules moved
several times in 2026. Always read the vendor's current terms.

- Anthropic, Feb 2026 restriction: <https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access>
- Anthropic, Agent SDK confusion: <https://thenewstack.io/anthropic-agent-sdk-confusion/>
- Anthropic, May 2026 change to a separate credit pool: <https://venturebeat.com/ai/anthropic-reinstates-openclaw-and-third-party-agent-usage-on-claude-subscriptions-with-a-catch/> and <https://www.theregister.com/ai-ml/2026/05/14/anthropic-tosses-agents-into-the-api-billing-pool/5240748>
- Google, Antigravity enforcement: <https://venturebeat.com/orchestration/google-clamps-down-on-antigravity-malicious-usage-cutting-off-openclaw-users>
- Google forum, wrapping the official Antigravity CLI: <https://discuss.ai.google.dev/t/is-invoking-the-official-antigravity-cli-agy-print-from-a-third-party-developer-tool-an-acceptable-use/175462>
- Google forum, ACP client and Antigravity terms: <https://discuss.ai.google.dev/t/tos-clarification-is-t3-code-official-antigravity-acp-agent-permitted-under-the-antigravity-terms-of-service/192027>
- OpenAI, Codex authentication: <https://developers.openai.com/codex/auth>
- OpenAI, Codex app server: <https://developers.openai.com/codex/app-server.md>
- OpenAI, Sign in with ChatGPT terms: <https://openai.com/policies/sign-in-with-chatgpt-terms/>
- OpenAI forum, third-party bridge to Codex (unanswered): <https://community.openai.com/t/building-a-browser-to-codex-bridge-via-codex-mcp-server-tou-clarification-needed/1375345>
