# Review: OpenCode (Rune) and HarnessRouter — what T3Lab Harness should take

Date: 2026-11-30. Sources: two social posts and the README screenshots of both projects.
Their numbers ("10–100× faster", "99.8 % lower cost", "3.2× faster") are the projects' own
claims, not independent benchmarks. Nothing here was measured by us.

## 1. What each project is

| | OpenCode (Rune) | HarnessRouter |
|---|---|---|
| What | AI coding desktop app rewritten in Rust, GPU-rendered UI (Metal / DX12 / Vulkan / WebGPU), no Electron | One API (Unified Harness Protocol, OpenAI Responses-compatible) in front of 31 agent harnesses: Codex, Claude Code, Hermes, Pi, OpenCode, Gemini CLI… |
| Key ideas | Luau plugins with hot reload; SQLite + journal so drafts survive a crash; generative UI and vector diagrams; split diff review; terminal; same app in a browser (WASM) | Pick the harness per task by one field; persistent sessions, streaming, files and artifacts, cancel, structured errors; secrets passed as env and masked in output / logs; idempotency keys |
| License | MIT | Apache-2.0 (self-host) |

## 2. Where we already are

T3Lab Harness already has most of the base both projects talk about:

| Idea | Our status |
|---|---|
| Not Electron | Tauri 2 shell (docs/architecture.md 2.2) |
| One seam for many harnesses | `AgentRuntime` (apps/core/src/agents/runtime.ts) + generic ACP client + process agents; Claude Code and Codex detected (`known.ts`) |
| Persistent sessions, streaming, cancel, structured errors | Event store (SQLite WAL), bus, `run.failed`, run guards |
| Files / artifacts | File change sets and Revit change sets with review |
| Diagrams, replay | Sequence view, Mermaid export, replay reducer |
| Plugins | Plugin / skill format, add-in builder, hot-load plan (docs/plugins-and-addins.md 7.4) |
| Cost / speed tuning | Improve module: evals + optimizer over **native model profiles** |

So we do **not** need HarnessRouter as a dependency (it is a server, usually Docker; our
users are non-admin Windows engineers, and ACP already covers Claude Code / Codex), and we do
**not** need a Rust/GPU rewrite (the UI is not our bottleneck; Revit is).

## 3. Gaps worth closing (ranked by value for BIM users)

### P1 — Agent router: pick the cheapest agent that passes the BIM evals ("game changer")

Today the Improve module only compares native `accountId + model` profiles
(`packages/protocol/src/improve.ts` `AgentProfile`). HarnessRouter's real point is: *the same
task, many harness × model setups, different cost and speed*. We already own the hard part
that they do not: **a BIM eval set with rule-based checks** (`apps/core/src/improve/cases.ts`,
`evals/bim`).

- Let an eval run target any agent (native profile, Claude Code, Codex, any ACP agent).
- Record per case: score, wall time, tokens / cost when the agent reports it.
- Store a **routing table per task kind** (eval tags: `sheets`, `search`, `files`, `naming`,
  Revit read, Revit change set…): "for naming checks use local Qwen; for change sets use Claude
  Code". The table is a suggestion the user accepts, like Improve proposals today.
- `chat.send` with `agent: "auto"` picks from the table by a cheap classifier (tag rules first,
  no model call).

Why it matters: no other BIM tool can tell an engineer "this task costs 0 đ on your PC model
and passes the same checks as the cloud model". It uses our own evals, so the claim is
measured, not marketing.

### P2 — Secret masking in events, logs and exports

No redaction exists in Core today (only Anthropic's `redacted_thinking`). Keys live in Windows
Credential Manager, but a tool result, an MCP server's stderr or an external agent's output can
still echo a key or an APS token into the event store, BCF / PDF exports and the phone view.

- Collect known secret values at start (provider keys, APS tokens, CLI / Hub tokens).
- Mask them in `emit()` before storing, in process-agent stderr and in report exports.
- Test: a fake tool that prints a key → stored event shows `••••`.

### P3 — Idempotency key on `chat.send` and `changeset.apply`

The phone app and the CLI can resend after a reconnect. A double "Apply" on a Revit change set
must never apply twice. Add an optional `clientRequestId`; the Core keeps recent ids per
conversation and returns the first result.

### P4 — Draft journal (from OpenCode)

Composer drafts are only in React state. Save the draft (text + attachments refs) per
conversation in Core SQLite on a short debounce; restore after a crash or a Revit freeze.
Small PR, high trust.

### P5 — Generative BIM UI blocks

Instead of free text, let tools / agents return typed blocks the UI already knows how to draw:
element table with "Select in Revit", sheet list with "Open sheet", flowchart / sequence
(Mermaid), change set summary. A small zod union in `packages/protocol`, rendered in
`ChatView`. This is OpenCode's "generative UI", but with BIM actions.

### P6 — Plugin hot reload for Python / recipe tools

Already planned (plugins-and-addins.md 7.4). OpenCode's Luau choice confirms the direction:
a scripting layer that reloads without restarting the host. For us that is the Revit add-in;
keep Python / recipe tools first, dotnet ALC later.

## 4. What not to copy

- Rust rewrite / custom GPU renderer: large cost, no BIM value now.
- "Run in the browser via WASM" for the full app: we already have the paired phone / web view;
  the Revit bridge needs Windows anyway.
- HarnessRouter as a runtime dependency: Docker + extra server breaks "no admin, no terminal".
  Borrow the ideas (routing, masking, idempotency), not the server.
- "No automated tests" (OpenCode says so in its README): we keep vitest + cargo tests + evals.

## 5. Suggested order

1. P2 secret masking (safety, small).
2. P3 idempotency (safety, small).
3. P1 agent router: eval runs on external agents → routing table → `agent: "auto"`.
4. P4 draft journal.
5. P5 generative BIM blocks.
6. P6 per the plugin roadmap.

## 6. Status (2026-11-30)

| Item | State | Where |
|---|---|---|
| P1 agent router | Done: per-tag comparison on the BIM evals (native profiles and external agents), proposal, accepted table, `agentId: "auto"` in chat. Revit eval cases on a sample model added. Open: money cost, measured Claude Code / Codex runs | `packages/protocol/src/routing.ts`, `apps/core/src/routing/`, Improve → Agent router |
| P2 secret masking | Done for every stored and delivered event. Open: a secret split across two streamed deltas | `apps/core/src/security/masker.ts`, `bus/bus.ts` |
| P3 idempotency | Done for send, apply, undo, pipeline, parallel and batch start; desktop and phone resend once with the same key | `apps/core/src/api/idempotency.ts`, `apps/desktop/src/core/client.ts` |
| P4 draft journal | Done for the desktop composer. Open: per chat, phones | `draft.get` / `draft.save`, `apps/desktop/src/core/draftJournal.ts` |
| P5 BIM UI blocks | Done: elements, sheets, table, steps. Open: diagrams, telling external agents the format | `packages/protocol/src/uiBlocks.ts`, `apps/desktop/src/views/UiBlocks.tsx` |
| P6 hot reload | Skills already reload: they are read from disk on every use. Python / recipe tools in Revit wait for the host runtime (plugins-and-addins.md phase B), which needs Revit on Windows to build and test | — |

The roadmap rows are in roadmap/a-product-status.md (Appendix A: status table A.1 and v2 in A.5).
