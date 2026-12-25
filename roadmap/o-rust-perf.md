# Appendix O — Rust for speed: review and plan (2026-12-08)

Owner question: "Which parts could be built in Rust to make the app faster? Review and make a plan."

This file answers with measurements. Nothing in the product was changed. Builders work from O.6, task by task.

Sections: O.0 verdict · O.1 method · O.2 measurements · O.3 what the numbers mean · O.4 integration options ·
O.5 design of the native part (gated) · O.6 build breakdown · O.7 risks · O.8 open questions.

Read with: `docs/architecture.md` 2.2, 2.3 (why the Core is TypeScript), 2.5 (vector store), 3.1 (processes),
10.3 (no signing); `decisions.md` QX1 (no signing, no money), QX5 (CI).

## O.0 Verdict (read first)

**No part needs Rust now.** The slow parts are of three kinds:

1. **Already native.** SQLite, ONNX Runtime (OCR, embeddings), PDFium, OpenSSL. Rust would call the same libraries.
2. **Slow because of how the TypeScript is written**, not because it is TypeScript. A fix in TypeScript gets most of the gain.
3. **Not ours.** The model, the network and Revit take seconds. The harness takes about 11 ms per turn.

If one Rust step is taken later, it should be a **small WebAssembly module loaded by the Core** (option d), first for
reading large Excel files. It needs no extra unsigned binary and no build per platform. It is gated on task O11.

| Area | Measured cost today | Rust gain (measured or estimate) | Cheaper alternative | Recommendation |
|---|---|---|---|---|
| Chat event replay (open a long chat) | 20,000 events (48 MB): 1,155 ms over the WebSocket; Core memory 161 → 990 MB | None. SQLite and `JSON` are native | Send pages, not the whole chat. Last 2,000 events: 80 ms | **TS fix first** (O02) |
| Event append | 341 µs per stored event | None (SQLite) | `synchronous = NORMAL`: 126 → 47 µs in a test table | **TS fix first** (O02) |
| Live deltas (streaming) | 49 µs per delta | None | Keep the last seq in memory | No (fold into O02) |
| Core cold start | 480 ms spawn → ready (bundled), 167 MB RSS | A Rust Core: about 0.4 s and about 140 MB less (estimate, not measured) | V8 compile cache: 338 ms (measured) | **TS fix first** (O04) |
| Excel read (50,000 rows) | 2.3–3.2 s; 4.4 s to chunk for a knowledge base | 0.36 s native, 0.47 s as WASM (5–6×) | A hand-written scanner: about 1.5 s (parts measured) | **TS fix first** (O03); WASM if O11 says so |
| Clash report (20,000 clashes, 23 MB XML) | 1.8 s | 0.17 s for a tokeniser pass (about 8–10×) | Same scanner in TS: 0.43 s for the tree | **TS fix first** (O03) |
| PDF text layer (300 A1 sheets) | 4.5 s with pdf.js (15 ms per sheet), every start | PDFium: 1.6 s (2.7×), but it is a C++ DLL, not Rust | Cache the text on disk by file hash, as OCR already does | **TS fix first** (O05) |
| Vector search (100,000 chunks × 384) | 78 ms; 13.5 ms at 20,000 chunks | 23 ms native, 17–30 ms WASM SIMD | Tighter loop in JS: 41–47 ms | No. WASM later, over 200,000 chunks |
| Keyword index build (88 MB of text) | 10.1 s; 9.3 s of it inside SQLite / FTS5 | None (SQLite) | Fewer commits, `synchronous = NORMAL`, cheaper `fold` | **TS fix first** (O07) |
| Embeddings (local model) | 178 ms per chunk. 40,000 chunks = about 2 hours | None. It is ONNX Runtime | Thread settings, skip unchanged chunks | **TS / Python fix** (O07) |
| OCR | 20.7 s per A1 sheet | None. It is ONNX Runtime | Settings in the Python worker | No (measure in O07) |
| Folder walk + SHA-256 (10,000 files, 977 MB) | walk 433 ms, hash 2.6 s (377 MB/s) | walk 4 ms, hash 0.76 s (1,287 MB/s) | Sync `readdir` with file types: walk 37 ms, hash 0.93 s (1,049 MB/s) | **TS fix first** (O06) |
| Line diff (change sets) | 23.5 ms for 2,000 lines; gives up over 4 M cells | 1.1 ms | Myers diff in TS removes the limit | **TS fix first** (O08) |
| JSON of a large tool result (10.9 MB) | parse 83 ms, stringify 96 ms | 74 / 66 ms (no real gain) | — | No |
| MCP stdio piping | 0.17 ms per small call; 8 MB result: 334 ms; over 10 MB the connection closes | None (the time is in the MCP SDK's read buffer) | Set the buffer limit, give a clear error | **TS fix first** (O09) |
| Secret masking | 1.5 ms per 1 MB payload | — | — | No |
| Desktop startup JS | 297 KiB gzip. The repo's own budget is 175 KiB | None (it runs in the WebView) | Code splitting | **TS fix first** (O10) |
| The Rust shell | 3,965 lines, 11.3 MB binary, nothing on a hot path | — | — | Fine as it is |
| Whole Core in Rust | 55,992 lines + 42,571 lines of tests to rewrite | About 0.4 s at start and about 140 MB RAM (estimate) | O02–O10 | **No** (O.3.4) |

## O.1 Method

- **Machine:** cloud VM, 4 vCPU Intel Xeon 2.30 GHz, 15 GB RAM, Linux 6.18, Node v22.23.5 (the version the app ships),
  cargo 1.97.0, Python 3.13.18. No other load while timing. Medians of 3–10 runs.
- **Code:** `origin/main` on 2026-12-08, built with `pnpm build`. The Core was also bundled into one file with the
  esbuild options of `scripts/package-resources.mjs` (12.5 MB `main.mjs`), as the installer ships it.
- **Data:** synthetic, made by the scripts (mixed Vietnamese and English BIM words). The repo has no large real files.
  Sizes are in each row of O.2.
- **Rust comparison:** the same jobs on the same fixture files in a small Rust program (`sha2`, `walkdir`,
  `serde_json`, `quick-xml`, `calamine`, `similar`), release build with LTO. A second crate is built for
  `wasm32-unknown-unknown` with `simd128` and run in Node.
- **TS-fix comparison:** quick experiments outside the repo, to see how far a plain TypeScript fix gets.
- **Scripts:** all in the scratchpad, not in the repo: `/tmp/claude-0/s/607780715514/scratchpad/RUST/`
  (`bench-core.mts`, `bench-e2e.mjs`, `cold-start.mjs`, `bench-worker.py`, `bench-ui.mjs`, `ts-fix-experiments.mts`,
  `rust-compare/`, `wasm-compare/`, `run-wasm.mjs`, `bundle.mjs`, `prof-top.mjs`; results in `data/results-*.json`).
  The scratchpad is temporary. O01 moves the useful ones into `apps/core/bench/`.

**Not measured, and why:**

| Thing | Why |
|---|---|
| Anything on Windows (NTFS, Defender scan of new files, WebView2) | Linux VM only. File walks and process starts are slower on Windows with Defender. Owner test in O11 |
| Shell start and desktop first paint in WebView2 | No display, no Windows. Measured instead: the paired-device entry in headless Chrome (O.2.7) |
| Real project data (real drawing sets, real schedules, real scans) | None in the repo. Synthetic PDFs have little vector content, so real sheets will be slower in pdf.js |
| DXF and IFC extraction | Python libraries (ezdxf, ifcopenshell). No fixture large enough |
| Batch runs, checks, web connector | Their time is the model or Revit. The harness part is the event bus, measured here |
| Unsigned native file under antivirus | Needs a Windows PC (O.4, O11) |

## O.2 Measurements

### O.2.1 Core start and memory

| Case | Spawn → `T3_CORE_READY` (median of 10) | RSS at ready |
|---|---:|---:|
| `node -e 0` (floor) | 23 ms | — |
| `apps/core/dist/main.js` (many files) | 798 ms | 162 MB |
| Bundled `main.mjs`, new data folder | 480 ms | 167 MB |
| Bundled, existing 86 MB database | 498 ms | 167 MB |
| Bundled, with `NODE_COMPILE_CACHE` (second start on) | **338 ms** | 156 MB |

A CPU profile of the start: 161 ms (35%) is V8 compiling the 12.5 MB bundle. Database migration is 9 ms.
The in-process "Core start" of `apps/core/bench/bench.ts` says 30 ms, because the code is already loaded.

### O.2.2 Events: store, bus, replay

One chat with 20,000 stored events (tool call + 4 KB tool result), file database, WAL.

| Step | Result |
|---|---|
| `bus.publish` of a stored event | 341 µs each (6.8 s for 20,000) |
| `bus.publish` of a `message.delta` (not stored) | 49 µs each. It runs one `MAX(seq)` query per delta |
| `store.events` last 2,000 / all 20,000 | 38 ms / 477 ms |
| `JSON.stringify` of that (4.8 MB / 47.9 MB) | 21 ms / 214 ms |
| `JSON.parse` on the client | 17 ms / 148 ms |
| Real Core, WebSocket, `conversation.events` last 2,000 / all | **80 ms / 1,155 ms** |
| Real Core, `events.subscribe` replay last 2,000 / all (one message per event) | 49 ms / 592 ms |
| Core RSS before and after ten full replays | **161 MB → 990 MB** |

Append experiment (same INSERT in a plain table, 20,000 events): as today 126 µs; statements kept 120 µs;
`synchronous = NORMAL` **47 µs**.

At 100 tokens per second the delta path costs 5 ms per second. Streaming is not a bottleneck.

### O.2.3 Knowledge: index and search

| Step | Result |
|---|---|
| Index 1,000 Markdown files, 88 MB, 40,000 chunks, keyword only | 10.1 s (8.7 MB/s) |
| — chunking | 0.59 s |
| — SHA-256 | 0.16 s |
| — SQLite inserts, FTS5, commits, `fold` | 9.3 s. Profile: SQL statements 29%, `COMMIT` 20%, `fold` and its regex 16% |
| Re-index, nothing changed | 0.51 s |
| Keyword search over 40,000 chunks (worst case: every chunk matches) | 152 ms median |
| Vectors, 20,000 × 384: load / search | 243 ms / 13.5 ms |
| Vectors, 100,000 × 384: load / search / memory | 1,038 ms / 77.9 ms / +259 MB |
| Local embedding (multilingual-e5-small int8, Python worker, 2 threads) | **178 ms per 600-token chunk**; query 6.9 ms; model load 0.7 s |

Embedding 40,000 chunks takes about 2 hours on this machine. The keyword index of the same text takes 10 seconds.

### O.2.4 Drawings: PDF text and OCR

| Step | Result |
|---|---|
| 60 A1 sheets, first open (`bench.ts`) | 1,329 ms |
| 300 A1 sheets, 180,300 text items, pdf.js in the Core | **4,480 ms** (15 ms per sheet), +125 MB |
| Same file, PDFium (through the worker's pypdfium2), text and line boxes | 1,640 ms (5.5 ms per sheet) |
| Find text in 60 sheets | 4 ms |
| OCR of one A1 sheet (6623 × 4678 px, 601 items), RapidOCR on ONNX Runtime | **20.7 s**; rendering is 0.47 s of it |

The text layer is kept in memory only (6 sets). After a restart every set is parsed again.

### O.2.5 Tables, clash, diff, JSON, files

| Job | Core today | Rust native | Rust as WASM | TS fix experiment |
|---|---:|---:|---:|---:|
| Read .xlsx, 50,000 rows × 12 (3.2 MB) | 2,308–3,194 ms | 360 ms (calamine) | 469 ms (with JSON out and parse) | unzip 504 ms + scanner 972 ms |
| Chunk that workbook for a knowledge base | 4,363 ms | — | — | — |
| Write that workbook | 1,062 ms | — | — | — |
| Navisworks XML, 20,000 clashes (23 MB) | 1,787 ms | 165 ms (quick-xml pass) | — | 434 ms (tree) vs 1,347 ms today (tree) |
| Line diff, 2,000 lines, 40 edits | 23.5 ms | 1.1 ms | — | — |
| Line diff, 20,000 lines, 200 edits | 5.7 ms, but the result is "all removed, all added" | — | — | — |
| JSON 10.9 MB tool result: parse / stringify | 83 / 96 ms | 74 / 66 ms | — | — |
| Walk 10,000 files | 433 ms | 3.9 ms | — | 37 ms |
| Read + SHA-256, 977 MB (warm cache) | 2,588 ms (377 MB/s) | 759 ms (1,287 MB/s) | — | 931 ms (1,049 MB/s) |
| Vector scan 100,000 × 384 | 78 ms (search) / 47 ms (scan only) | 23 ms | 17–30 ms | 41 ms |
| Mask one 0.9 MB payload, 12 secrets | 1.5 ms | — | — | — |

Profile of the Excel and clash runs: 26% garbage collection, 25% `scanXml`, 10% `parseXml`. The cost is one regex match
and several small objects per tag, and in `clash/xml.ts` a 20,000-character slice and a `stack.map` per tag.

Note: "clash" in the Core is **reading clash reports** (Navisworks XML, HTML, CSV). The Core does no geometry.

### O.2.6 MCP over stdio (official SDK, as the MCP supervisor uses it)

| Case | Result |
|---|---|
| Small call, round trip | 0.17 ms median, 0.35 ms p95 |
| 0.1 MB / 1 MB / 8 MB result | 1.1 ms / 15 ms / 334 ms (24 MB/s at 8 MB) |
| Result over 10 MB | **The connection closes** (`ReadBuffer exceeded maximum size`). The Core does not set `maxBufferSize` |

### O.2.7 Desktop UI

| Item | Result |
|---|---|
| Main chunk (gzip) | 49 KB (budget 120 KB) |
| Desktop startup JS (gzip, larger of EN and VI) | **297 KiB. Budget 175 KiB: `pnpm --filter @t3lab/core bench` fails on `main` today** |
| Paired-device entry in headless Chrome (Linux, local server, cold profile) | first contentful paint 196 ms, script time 58 ms, 13 files, 1,004 KB uncompressed |

### O.2.8 Shell and builds

| Item | Result |
|---|---|
| Rust shell source | 3,965 lines, 78 `#[test]` functions |
| Shell release binary (Linux, LTO, stripped) | 11.3 MB |
| Shell release build, cold, 4 vCPU | 11 min 25 s |
| Rust comparison program with all six crates | 1.05 MB, 18 s to build |
| WASM module (vector scan + calamine + serde_json) | 553 KB, 18 s to build, 8.6 ms to load |
| Python worker environment (with CAD/IFC formats) | 653 MB |

## O.3 What the numbers mean

### O.3.1 Where the time really goes

- **A chat turn:** the harness takes about 11 ms (`bench.ts`, mock model). A model call takes seconds. Rust changes nothing a user can feel.
- **Knowledge:** embeddings (hours) and OCR (20 s per sheet) are far above everything else. Both run in ONNX Runtime (C++).
  A Rust host would call the same runtime. The gain is in settings: threads, batch size, skipping unchanged chunks.
- **Opening things:** a long chat (1.2 s, and a memory jump), a big drawing set after a restart (4.5 s), a big Excel file (2–4 s),
  a big clash report (1.8 s). These are the delays a user sees. Each has a TypeScript fix.

### O.3.2 Why a TypeScript fix comes first

- The slow parsers are slow by design (regex per tag, many small objects). A plain scanner in TS was 3× faster in the experiment.
- The replay problem is a protocol problem (no paging). Rust would send the same 48 MB.
- SQLite work is already native. `synchronous = NORMAL` gave 2.5× in the experiment.
- Each fix is one file or two, has tests today, and needs no new build tool.

### O.3.3 Where Rust does win, and by how much

| Job | Factor against today | Factor against the TS fix | Seconds saved on the big test file |
|---|---:|---:|---:|
| Excel read | 5–6× | about 3× | about 1 s after the TS fix |
| XML scan | about 8–10× | about 2.5× | about 0.3 s after the TS fix |
| Vector scan | 3× | about 2× | 0.02–0.05 s |
| SHA-256 of a folder | 3.4× | 1.2× | 0.2 s per GB |
| PDF text | 2.7× (PDFium, C++) | a disk cache removes the repeat cost | 2.8 s on first open only |

These files are rare. A normal Revit schedule has hundreds or a few thousand rows: about 0.1 s today.

### O.3.4 The whole Core in Rust: no

- **Cost:** 55,992 lines of TypeScript and 42,571 lines of tests (153 test files). The MCP, ACP and provider SDKs are
  TypeScript first (architecture 2.3). Every provider change would cost more.
- **Gain:** about 0.4 s at start (once per session) and about 140 MB of RAM (estimate: a Rust server idles at tens of MB;
  the Core idles at 161–167 MB). Revit uses several GB next to it.
- **Node stays anyway.** The app ships Node for `npx` MCP servers and for the `t3lab` CLI. The installer would not get smaller.
- **No speed a user feels.** The hot paths are SQLite, ONNX Runtime and the model.

### O.3.5 The Rust shell: fine as it is

`core_process.rs`, `policy.rs`, `secrets.rs`, `sandbox.rs`, `updates.rs`, `links.rs`, `netcfg.rs`, `offline.rs`,
`diagnostics.rs` do OS work: start the Core, the keychain, the Job Object, the updater. None is on a hot path.
No rewrite and no move of logic into the shell. Keep the rule of architecture 2.2: the UI never calls Rust for business logic.

## O.4 Integration options for a native part

Constraint: the CLI (`apps/cli`) and paired phones talk to the Core. A native part must live **in the Core**.

| | (a) Tauri command in the shell | (b) napi-rs addon in the Core | (c) Rust sidecar exe | (d) WASM in the Core |
|---|---|---|---|---|
| CLI and phones get it | **No** | Yes | Yes | Yes |
| Speed (measured or expected) | native, plus IPC through the WebView | native (360 ms Excel, 23 ms vectors) | native, plus process start and pipe | near native (469 ms Excel, 17–30 ms vectors) |
| Threads, files, mmap | yes | yes | yes | no threads, no files: bytes in, bytes out |
| Files to ship | none new | one `.node` per platform, about 1 MB | one `.exe` per platform, about 1 MB | **one `.wasm` for all platforms**, about 0.5 MB |
| CI | none | build per platform. Windows job has Rust already; the Linux TypeScript job does not; no macOS runner today | same as (b) | one extra step in one job (`wasm32` target) |
| Unsigned binary risk (QX1) | none new | one more unsigned DLL, loaded into `node.exe` [VERIFY on Windows: Defender, ASR rules, AppLocker / WDAC DLL rules] | **worst**: one more unsigned exe started by an unsigned app | **none**: WASM is data, not an executable |
| SmartScreen | no change | no change expected: the installer writes it, no Mark of the Web [ASSUMPTION] | no change expected [ASSUMPTION] | no change |
| Crash effect | crashes the shell | a crash kills the Core | isolated | a trap is a JS error |
| Fallback when it fails to load | — | needed (blocked DLL, wrong arch) | needed | almost never needed, cheap to keep |
| Work for one person | low, but wrong place | high: build matrix, loader, two code paths | high: protocol, lifecycle, two code paths | **lowest** |

**Choice:** (d) WASM for pure computing (Excel, XML, vector scan). (b) only if a job needs threads or a C library
(for example PDFium), and only after the Windows test in O11. (a) is ruled out. (c) is ruled out: it adds the most
antivirus risk and gives nothing over (b).

Precedent: the knowledge worker already downloads native wheels (ONNX Runtime, PDFium) per user, on a click.
So a native PDF path, if ever wanted, belongs in that worker, not in a new addon.

## O.5 Design of the native part (build only if O11 says yes)

### O.5.1 Package and API

- New workspace package `packages/native` (`@t3lab/native`): a Rust crate `packages/native/crate/` built for
  `wasm32-unknown-unknown`, and a TypeScript loader `packages/native/src/index.ts`.
- No `wasm-bindgen` at run time. The module exports `alloc`, `free`, and one function per job that takes pointers and
  lengths and returns a pointer to a result buffer. The loader hides this.

```ts
// packages/native/src/index.ts
export interface Native {
  /** Rows of every visible sheet, values as text, in tab order. Same result as readXlsx in knowledge/office.ts. */
  readXlsx(file: Uint8Array): { name: string; rows: { n: number; cells: string[] }[] }[];
  /** Phase 2. Top k rows by dot product. `data` is rows × dims float32, unit length. */
  vectorTopK?(data: Float32Array, dims: number, query: Float32Array, k: number): { row: number; score: number }[];
}
/** Loads the module once. Returns undefined when the file is missing or fails to compile; the reason goes to the log. */
export function loadNative(): Native | undefined;
```

- The `.wasm` is built by `pnpm --filter @t3lab/native build` (needs Rust with the `wasm32-unknown-unknown` target) and
  copied by `scripts/package-resources.mjs` to `resources/core/t3-native.wasm`, next to `main.mjs`.
- The Core finds it as it finds `mermaid.min.js` and the fonts (next to the bundle, or in the package in development).

### O.5.2 Fallback

- The TypeScript code of today **stays** and is the fallback. `readXlsx` in `apps/core/src/knowledge/office.ts` becomes:
  `loadNative()?.readXlsx(buf) ?? readXlsxTs(buf)`, inside a try / catch that logs once and uses the TS path.
- `T3_NATIVE=0` turns the module off (for support and for tests).
- A developer without Rust gets the TS path. `pnpm test` passes without the `.wasm`.
- Diagnostics (`diag_info` or the Core's status RPC) show "native: on / off (reason)".

### O.5.3 Files

| File | Change |
|---|---|
| `packages/native/crate/Cargo.toml`, `src/lib.rs` | `calamine` (MIT), `serde_json`; release profile with LTO; no `std::fs`, no threads |
| `packages/native/src/index.ts`, `package.json` | loader, types, build script |
| `apps/core/src/knowledge/office.ts` | `readXlsx` picks native or TS; TS body renamed `readXlsxTs` |
| `scripts/package-resources.mjs` | copy `t3-native.wasm`; fail the release build if it is missing |
| `scripts/third-party.mjs` | the Rust crates in the licence list (`cargo metadata`) |
| `.github/workflows/ci.yml` | job `typescript`: `dtolnay/rust-toolchain@stable` with `targets: wasm32-unknown-unknown`, `Swatinem/rust-cache`, build before `pnpm test` |
| `scripts/build-windows.ps1` | `rustup target add wasm32-unknown-unknown` check in the tool checks; build step before `package:resources` |

### O.5.4 Tests

- `packages/native/test/xlsx.test.ts`: every fixture of `apps/core/test` that `readXlsx` reads today gives **the same
  result** from both paths (dates, shared strings, inline strings, hidden sheets, empty rows, phonetic text).
- A fuzz-style test: 200 workbooks made by `writeXlsx` with random cells; both paths agree.
- `T3_NATIVE=0` run of the knowledge tests in CI (one extra vitest call).
- A corrupt `.wasm` file: the Core starts, logs once, uses TS.
- `bench.ts`: Excel read with and without native, with a budget.

## O.6 Build breakdown

Model tiers: **opus** for native and integration work, **sonnet** for TypeScript fixes and UI, **haiku** for docs.
Every task: `pnpm --filter @t3lab/protocol build`, `pnpm typecheck`, `pnpm test`; and the bench of O01 before and after,
with both numbers in the PR text.

| Id | Task | Files | Done when | Needs | Model |
|---|---|---|---|---|---|
| **O01** | **Benchmarks in the repo.** Add to `apps/core/bench/bench.ts`: event append and replay (20,000 events), Excel read (50,000 rows), clash XML (20,000), vector search (100,000), walk + hash, 300-sheet PDF. Add `bench/cold-start.mjs` (spawn → ready, RSS). Budgets = today's numbers + 30%. Port from the scratch scripts of O.1 | `apps/core/bench/*` | `pnpm --filter @t3lab/core bench` prints the new rows; no product code changed | — | sonnet |
| **O02** | **Event replay in pages.** `conversation.events` and `events.subscribe` take `limit` (default 2,000, newest first) and a `beforeSeq` cursor; the UI loads older events on scroll. `PRAGMA synchronous = NORMAL`. Cache the last seq per chat in `EventBus` for ephemeral events | `packages/protocol/src/api.ts`, `apps/core/src/bus/{store,bus}.ts`, `apps/core/src/api/server.ts`, `apps/core/src/db/database.ts`, `apps/desktop/src/core/{client,thread,replay}.ts`, `apps/desktop/src/remote/*`, `apps/cli` if it reads events | Opening a 20,000-event chat: under 150 ms and under 6 MB on the wire; Core RSS grows by less than 100 MB; old clients (no `limit`) still work; tests for paging, the cursor, a reconnect with `afterSeq` | O01 | sonnet |
| **O03** | **One fast XML scanner.** A hand-written scanner (index and char code, no regex per tag) in `apps/core/src/util/`; `scanXml` (`knowledge/office.ts`) and `parseXml` (`clash/xml.ts`) use it. Fix the cost of `tableGroups` / `chunkXlsx`. `util/safeXml.ts` (limits for untrusted XML) keeps its checks | `apps/core/src/util/xmlScan.ts`, `apps/core/src/knowledge/office.ts`, `apps/core/src/clash/xml.ts` | Excel 50,000 rows: read under 1.5 s, chunk under 2.5 s; clash 20,000: under 0.7 s; every existing office, clash and BCF test passes unchanged | O01 | sonnet |
| **O04** | **Faster Core start.** Turn on the V8 compile cache (`module.enableCompileCache`) in a folder under the data folder (next to the exe in portable mode). Load rarely used SDKs on first use (Bedrock, others the profile shows) | `apps/core/src/main.ts`, `apps/core/src/config.ts`, provider files | Spawn → ready under 380 ms on the bench machine; the cache folder is removed by "clear data"; works in portable mode | O01 | sonnet |
| **O05** | **PDF text cache on disk.** Keep the text layer per file SHA-256, as the OCR cache does, with a format version. Open a set from the cache after a restart | `apps/core/src/drawings/index.ts`, `apps/core/src/drawings/pdf.ts` | Second open of the 300-sheet set after a restart: under 500 ms; a changed file is parsed again; cache size limit and cleanup tested | O01 | sonnet |
| **O06** | **One folder walker; stream the hash.** One helper with `readdir({ withFileTypes: true })` and no `stat` per entry where the size is not needed; SHA-256 by stream for files over 16 MB (a 400 MB PDF is read whole today). Use it in knowledge, drawings, clash, projects, team sync | `apps/core/src/util/walk.ts` and the callers | Walk of 10,000 files under 100 ms; hash over 800 MB/s; no change in which files are found (tests) | O01 | sonnet |
| **O07** | **Knowledge index speed.** One transaction per batch of documents; cheaper `fold`; skip the embedding of chunks whose text did not change (today a changed document embeds all its chunks again); measure the embedding and OCR thread settings (`intra_op_num_threads`) on 4, 8 and 16 cores and set a better default | `apps/core/src/knowledge/service.ts`, `apps/core/src/drawings/sheets.ts`, `apps/knowledge-py/src/t3lab_knowledge/{embed,ocr}.py` | Keyword index of the 88 MB set under 6 s; re-embedding after a one-line change embeds only the changed chunks; a table of chunks per second by thread count in the PR | O01 | sonnet |
| **O08** | **Diff without the size limit.** Myers O(ND) line diff in `packages/protocol/src/diff.ts`; keep the output type | `packages/protocol/src/diff.ts` | 20,000 lines with 200 edits gives a real diff in under 100 ms; existing diff tests pass | — | sonnet |
| **O09** | **Large MCP results.** Set `maxBufferSize` for stdio servers; a result over the limit is an error on that call, not a lost connection; cut the text at `toolResultChars` before it is stored | `apps/core/src/tools/mcp.ts` | A 20 MB result gives a clear error or a cut result; the server stays connected (test with a fake server) | — | sonnet |
| **O10** | **Desktop startup JS back under budget.** Find what entered the startup path (Vite manifest), split it, or set a new budget with a reason | `apps/desktop/src/*`, `apps/desktop/vite.config.ts`, `apps/core/bench/bench.ts` | The bench passes; CI runs the bundle-size rows | — | sonnet |
| **O11** | **Gate: measure on Windows with real data.** The owner runs the O01 bench on a Windows PC with a real project (largest schedule, largest drawing set, largest clash report). Also: drop an unsigned test `.node` and a test `.wasm` next to the Core and see what Defender does | — (a short result table in this file) | The table is filled in. **Go for O12 only if** an Excel or XML job still takes over 2 s on real files after O03 | O02–O07 | owner + haiku for the write-up |
| **O12** | **`@t3lab/native` skeleton (WASM).** Package, crate, loader, fallback, `T3_NATIVE=0`, diagnostics line, CI step, `package-resources` copy, licence list. One trivial exported function | O.5.3 | CI green on Linux and Windows; the installer holds `t3-native.wasm`; removing the file changes nothing but the diagnostics line | O11 = go | opus |
| **O13** | **Excel read through WASM.** `readXlsx` on `calamine`, same result as the TS path (O.5.4) | `packages/native/*`, `apps/core/src/knowledge/office.ts` | 50,000 rows under 0.6 s; equality tests and the fuzz test pass; `T3_NATIVE=0` run passes | O12 | opus |
| **O14** | **Vector scan through WASM SIMD.** Only when a knowledge base passes 200,000 chunks in real use. Vectors are loaded from SQLite straight into the module's memory (no second copy) | `packages/native/*`, `apps/core/src/knowledge/vectors.ts` | 100,000 × 384 under 30 ms; same top-k as the JS path; memory not above today | O12, owner says it is needed | opus |
| **O15** | **Docs.** `docs/architecture.md` 2.3: one paragraph "what is native and why"; a "Performance" page in `docs/user/` only if a setting is added; `CHANGELOG.md` | docs | Text matches the code | each task | haiku |

### How to run O11 (O22)

On the Windows PC, once: a checkout of this repository with Node and pnpm, then `pnpm install`.

1. Install the Harness without starting it, so that the first start is the first run of the bundled `node.exe`:
   `$env:T3LAB_NO_START='1'; irm https://harness.t3lab.space/install.ps1 | iex` (or run the setup exe and do not
   start the app). If the app has already run, the "first start" cell is not a cold antivirus number: say so.
2. In the root of the checkout, one command (PowerShell). Change the three file paths; leave out a flag for a file
   you do not have. Keep the window open and the PC awake: it waits 60 minutes.

```powershell
$h="$env:LOCALAPPDATA\T3Lab Harness"; node apps/core/bench/cold-start.mjs --o11 --node "$h\node\node.exe" --entry "$h\core\main.mjs" --excel "C:\data\schedule.xlsx" --drawings "C:\data\set.pdf" --clash "C:\data\clash.xml"
```

   `$h` is the default install folder [UNVERIFIED on a real install]: change it if the app is somewhere else.

3. Paste the table (three lines) below. It holds sizes, row, sheet and clash counts and times, no file name. Add the
   size of the largest knowledge base (files, MB) in a line under it (QO4).

The command starts the installed Core in a new temporary data folder, so your own data is not touched. The idle
memory is the working set of the Core process only (no MCP servers), with no chat and no project. The files are read
by the code of the checkout, not of the installed app, so check out the tag of the installed version. `--idle-min 5`
gives a quick trial run. The unsigned `.node` and `.wasm` test named in O11 is not part of the command.

Tried on 2026-12-24 on Linux with a stand-in Core and small made files (`apps/core/test/coldStart.test.ts`).
**Not run on Windows, nor with a real Core.**

Result table (empty until the owner runs it):

Order:

```text
Wave 0   O01
Wave 1   O02 ‖ O03 ‖ O04 ‖ O05 ‖ O06 ‖ O08 ‖ O09 ‖ O10      (different files; O02 alone touches the protocol)
Wave 2   O07                                                  (after O06: it uses the walker)
Wave 3   O11  (owner)                                         → stop here if the gate says no
Wave 4   O12 → O13 ; O14 only on request
Docs     O15 with each wave
```

Shared files: `apps/core/bench/bench.ts` is edited by O01 first; later tasks only change budgets.
`apps/core/src/knowledge/office.ts` is edited by O03, then O13 (serial).

## O.7 Risks

| Risk | Effect | What we do |
|---|---|---|
| The numbers come from a Linux VM and synthetic files | Windows and real drawings may shift the order | O11 before any Rust; O01 keeps the bench in the repo |
| `synchronous = NORMAL` | After a power cut the last few events can be missing (the database is not damaged in WAL mode) | Accept for chat events; say so in architecture 7.1; owner question QO3 |
| Paged replay changes the protocol | Old phones or CLI builds ask without `limit` | Keep today's behaviour when `limit` is missing, with a server cap and a log line |
| A new XML scanner reads a file differently | Wrong Excel or clash data | Old tests unchanged; add files from Excel, LibreOffice and Revit exports; keep `safeXml` limits |
| Two code paths (native + TS) | Twice the bugs for one person | Only one function at first (O13); equality tests; the gate O11 |
| Rust in the TypeScript CI job | Slower CI, one more tool to install for a release | About 20 s with a cache (measured build: 18 s cold); the release PC already has Rust for the shell |
| WASM memory | A 50 MB workbook is copied in and its rows are copied out | Keep the 50 MB limit (`MAX_OFFICE_BYTES`); free after each call |
| Unsigned `.node` (only if option b is ever used) | Defender or a company DLL rule blocks it | Not planned. If needed: test in O11, always keep the fallback |
| Compile cache folder | Stale cache after an update, more disk use (2.1 MB measured) | Node checks each cache entry against the source file and its own version [VERIFY in O04]; delete it in "clear data" |

## O.8 Open questions for the owner

| # | Question | Recommended default |
|---|---|---|
| QO1 | Start with the TypeScript fixes (O01–O10) and decide on Rust only after the Windows test (O11)? | **Yes** |
| QO2 | If Rust is used: WASM in the Core (one file, no unsigned binary), not a napi addon or a sidecar? | **Yes, WASM** |
| QO3 | May chat events use `synchronous = NORMAL` (faster; the last moments before a power cut can be lost)? | Yes |
| QO4 | How big are your real files? Largest schedule (rows), largest drawing set (sheets), largest clash report, largest knowledge base (files, MB) | Send the numbers; the budgets of O01 follow them |
| QO5 | The desktop startup JS is 297 KiB against a 175 KiB budget. Fix the code (O10) or raise the budget? | Fix the code |
| QO6 | Add Rust (wasm32 target) to the Linux CI job and to the release PC tools, when O12 starts? | Yes, only then |
| QO7 | Local embeddings take about 0.18 s per chunk on 4 vCPU. Is a first index of hours acceptable, or should the default be keyword-only with embeddings as a background job? | Keyword first, embeddings in the background (as today), plus O07 |
| QO8 | Is a faster PDF text path worth a C++ DLL (PDFium) in the Core? | No. Disk cache (O05); PDFium stays in the Python worker |

## O.9 Update 2026-12-12: Go and Rust in the right places (with a local model)

Owner request: "plan where to use Go and Rust, in the right places, to make the app faster."
This adds to O.0–O.8 and does not change their answers (QO1: TypeScript fixes first, done in
#118; QO2: Rust only as WASM in the Core, no extra binary). What is new is the free local model
(Appendix Q), which brings new hot spots.

### O.9.1 Where the time goes once a local model runs on the PC

| Step | Time (estimate) | Language that would help |
|---|---|---|
| Harness per turn (events, routing, tools) | about 11 ms (measured, O.2) | None needed |
| Local model reads the prompt on a CPU | 30–150 tokens/s, so an 8K prompt is about 1–3 min | None: it is llama.cpp / ONNX Runtime (C++). The fix is a **shorter prompt and cache reuse** (LM09, O18) |
| Local model writes | 5–20 tokens/s | None: memory bandwidth |
| Revit tool call | 0.1–10 s | None: Revit |
| Download of model packs | minutes | None: network; SHA-256 in Node is about 1 GB/s (O.2) |

So **no language change makes the local model faster**. The model runtime is already native
code. Speed comes from fewer tokens and the right runtime settings.

### O.9.2 Verdict per area

| Area | Language | Why |
|---|---|---|
| Core (agents, MCP, providers, routing) | **TypeScript** (no change) | 11 ms per turn; SDKs are TypeScript-first (docs/architecture.md 2.3) |
| Desktop UI | **TypeScript / React** (no change) | — |
| Desktop shell | **Rust (Tauri)**, already | Add only small native jobs that the shell does best (O16) |
| Hardware probe, free RAM, VRAM, metered network, watch Revit's RAM | **Rust in the shell** (O16) | Native OS calls (Windows DXGI / PDH, `sysinfo`); no new binary; serves LM04, LM06, LM19 |
| Local model runtime | **C++ (llama.cpp / ONNX Runtime)**, called from Python (LM15) **or from Rust** (O17 spike) | The runtime is not ours. Choose the host by install risk and start time, not speed |
| Excel, clash XML, vector scan | **TypeScript now; Rust WASM only if O11 says so** (O12–O14) | Unchanged |
| Pack downloader (range requests, SHA-256) | **TypeScript** in the Core (LM16) | Network-bound; hash speed already enough |
| OCR, embeddings, IFC, PDF render | **Python worker** (no change) | Native libraries already |
| Point clouds (Scan-to-BIM: read E57 / LAS, downsample, find planes) | **Rust as WASM**, later (O19) | Real numeric work on millions of points, where Rust wins 5–20× over JS (estimate). Only if a Scan-to-BIM feature enters the roadmap |
| Go | **Not in the desktop app** | A second native toolchain and an unsigned exe (QX1, QO2); no hot spot that Rust or TypeScript does not cover |
| Go, only case | An optional **office server** (model-pack mirror on the LAN, team hub) as one static binary | Only if the owner wants a server (QO9). Today the Team sync folder / a share does the job with no server |

### O.9.3 Build cards

| Id | Title | What | Done when | Size |
|---|---|---|---|---|
| O16 | Rust probe and RAM watcher in the shell | Tauri commands: installed and free RAM, CPU cores, GPU / iGPU name, VRAM (DXGI on Windows), free disk, metered network; a watcher event when free RAM drops or Revit's working set grows | LM04 / LM06 / LM19 read it; tests on Linux CI, a manual check on Windows | M |
| O17 | Spike: llama.cpp from Rust | Link llama.cpp into the shell exe through a Rust binding, started as a **child process of the same exe** (`--inference` mode), so a model crash does not close the UI and no new exe is shipped. Compare with LM15 (Python worker): install size, first token, tokens/s, RAM, Vulkan on an Intel iGPU, CI build time | A written result in this file; the owner picks Python worker or Rust for LM15 | L |
| O18 | Local inference settings | Threads = physical cores; mmap on; flash attention where supported; reuse the KV cache for a stable prompt head; Vulkan vs CPU on iGPU; measured in the O01 bench style | Bench rows for 2 laptops; defaults written into the pack manifest | M |
| O19 | Point-cloud core in Rust WASM (gated) | E57 / LAS reader, voxel downsample, RANSAC planes, in `@t3lab/native` (O12) | Only after a Scan-to-BIM card exists and O12 is built | L |

### O.9.4 Questions for the owner

**2026-12-12:** the owner gave Claude full authority. Answers and the questions that still need facts are in [decisions.md](decisions.md).

| Id | Question | Default if no answer |
|---|---|---|
| QO9 | Do you want an office server (model-pack mirror on the LAN, team hub)? If yes, it is the one place for Go | No server; packs from Hugging Face or a shared folder |
| QO10 | After O17: host the local model in the Python worker (LM15) or in the Rust shell? | Decide from the O17 numbers |
| QO11 | Should Scan-to-BIM (point clouds) become a Harness feature? It decides O19 | No; O19 stays gated |

## O.10 Review of 2026-12-24: Rust, Rattle, Bun

Owner question, 2026-12-24: "Can we apply Rust or 'rattle' (a new language from Claude) to the
project to optimise the system?" This adds to O.0–O.9 and does not change their answers. Nothing
was built or timed for this review: no Core or shell build was made, so today's Core start time
and memory are **[UNVERIFIED]**. The last measured start is 470–660 ms (O04).

### O.10.1 Verdict

| Subject | Answer |
|---|---|
| Rattle | It is real, but it cannot be used here. **No Rattle, no task card for using it** |
| Rust | It is already in the right place: the Tauri shell. More Rust would not remove the install warnings and would not make the app feel faster |
| Rust in the Core | Unchanged: no rewrite; one WASM module only if gate O11 says go (QO2) |
| Bun | A JavaScript runtime, not a language. **Not now** |
| New work | Two small Rust jobs in the shell (O20, O21), one bench card that makes gate O11 easy to run (O22), one decision note (O23) |

### O.10.2 Rattle: facts

Source: the README of the repository, <https://github.com/anthropics/rattle>, read on 2026-12-24.
Every row below is what that README says. Nothing was installed or run.

| Fact | What the README says |
|---|---|
| What it is | "Rattle is a Rust-like, dependently-typed language", with the goals: correctness (machine-checked proofs of contracts), fast compilation, fast binaries |
| Status | "Research preview. Not maintained and not accepting contributions." |
| Safety | "Rattle is not security audited ... AnTT and Rattle both have known holes ... Please do not use either for production use cases." |
| Platforms | "We currently only support x86-64 Linux with no glibc." No Windows, no macOS and no WASM target are listed |
| Packages | "assumes a monorepo-like setup driven by Bazel and doesn't provide any package registry" |
| Calling C | "Calls to C take their declared contract as an axiom" (so no proof covers code that links C libraries) |
| Parts | `rattle/` (compiler, standard library), `antt/` (proof assistant), `x86-model/` (model of x86 and Linux processes) |
| Licence | Apache 2.0, "Copyright 2026 Anthropic PBC" |
| History | One public commit on `main` |

**[UNVERIFIED], news only, not checked against Anthropic:** a release date of about 2026-12-17 and
the names of the authors. Example:
<https://techstartups.com/2026/12/18/anthropic-releases-rattle-a-new-programming-language-designed-to-mathematically-prove-ai-written-code-is-correct/>.
No post about Rattle on anthropic.com was found in the search results. One article (thenewstack.io)
answered 403 and was not read.

What this means for the Harness:

- Rattle is for **proving code correct**, not for the speed of an app. It does not "optimise a system".
- It cannot build for Windows. The Harness is a Windows-first desktop app (Revit, AutoCAD).
- It has no Tauri, SQLite, HTTP, MCP or provider SDK, and no package registry.
- Its own authors say: not maintained, not for production.
- Look again only if Anthropic ships Windows support and a maintained release.

### O.10.3 Bun and other names

| Name | Fact | Use here |
|---|---|---|
| Bun | Anthropic acquired Bun in December 2025; it stays open source (MIT). Sources: <https://www.anthropic.com/news/anthropic-acquires-bun-as-claude-code-reaches-usd1b-milestone>, <https://bun.com/blog/bun-joins-anthropic> | It could replace the shipped Node only after a test. The Core uses `node:sqlite` (`apps/core/src/db/database.ts:3`) and the V8 compile cache (`apps/core/src/compileCache.ts:19`), and `npx` MCP servers need Node anyway. Whether the Core runs on Bun is [UNVERIFIED]. Not now |
| Ratel, Rattler, Raptor, Zig, Mojo, Gleam | Not searched one by one, after Rattle was found under the exact name the owner used | None |

### O.10.4 What changed since 2026-12-08

Done since then, all in TypeScript (PR #118; numbers from [done.md](done.md)):

| Task | Before | After |
|---|---|---|
| O02 event paging | 48 MB on the wire, RSS +829 MB | 4.8 MB, RSS +68 MB |
| O03 XML scanner | Excel 2.3 s, clash 1.8 s | about 0.65 s, about 0.6 s |
| O04 Core start | 850–980 ms (loaded VM) | 470–660 ms; the 380 ms target was not checked again on a quiet machine |
| O05 PDF text cache | about 4 s per reopen | 455 ms |
| O06 walker and hash | 433 ms, 377 MB/s | 20–57 ms, 817–1,108 MB/s |
| O07 keyword index | 14.3 s | 5.7–6.4 s |
| O08 diff | 39 ms | 2.5 ms |
| O10 startup JS | 297 KiB | 168 KiB (budget 175) |

After these fixes the most Rust could still add is about 1 s on a 50,000-row Excel file and about
0.3 s on a 23 MB clash report (O.3.3). Such files are rare. Also done, in Rust in the shell: O16
(hardware probe and RAM watcher, `apps/desktop/src-tauri/src/hwprobe.rs`, PR #164). O18 is done (PR #177).

What changed in the code (line counts by `wc -l` on 2026-12-24):

| Item | 2026-12-08 | 2026-12-24 | Effect on "Rust?" |
|---|---|---|---|
| Core source (`apps/core/src`) | 55,992 lines | 78,701 lines | A rewrite costs about 40% more. Less worth it |
| Core tests (`apps/core/test`) | 42,571 lines | 58,364 lines | The same |
| Rust shell | 3,965 lines | 5,616 lines in `src-tauri/src` and 3,671 in `crates/desktop-control` | Rust grew where it fits: OS work (hardware probe, desktop control, web-shell host) |
| Shape of the product | A Tauri window | Web shell at `/app`, local Core, Shell in the tray ([ws-web-shell.md](ws-web-shell.md)) | The UI ships from the web. The Shell is now a small background host: the right home for small native jobs |
| MCP installs | Five repositories | One repository `t3lab_mcp`, usable without the Harness (Appendix AG) | Not a Rust matter (C# add-ins, Node installer) |
| Local model | A plan | Built in the Python worker (LM15, #177) | O17 is now "replace something that works". Less urgent |

Gates that still wait for the owner: **O11** (the bench on a Windows PC with real files, and QO4),
**O17** (a multi-GB model download and a llama.cpp build on a GPU PC), **O19** (QO11 = not now).
No result table of O11 is in this file, so nothing shows that O11 was run.

### O.10.5 Why a Rust bootstrap does not remove the install warnings

How the install works today:

- The page downloads the installer and saves it. The user must open the file once: a web page cannot run an installer (`apps/desktop/src/webshell/install.ts:1-7`).
- Or one PowerShell line: `scripts/install/install.ps1` looks up the release, checks the SHA-256, and runs the installer silently, per user, no admin (`install.ps1:39-91`). WS10 puts this command on `/app`.
- The Shell starts the Core as `node main.mjs` (`apps/desktop/src-tauri/src/core_process.rs:215-225`) and allows 60 s on the first start, because antivirus scans `node.exe` (`core_process.rs:227-229`).
- Updates after the first install are already one click (`update_now`, `updates.rs:570`).

Sizes:

| Thing | Size | Source |
|---|---|---|
| Installer `T3Lab-Harness-0.2.1-beta.3-setup-win-x64.exe` | 50.6 MB | The asset list of the GitHub release |
| `node.exe` v22.23.5 win-x64, unpacked | 87.1 MB | `Content-Length` at <https://nodejs.org/dist/v22.23.5/> |
| Node win-x64 zip | 35.6 MB | `Content-Length` of the file named in `runtime.json` |
| Core bundle `main.mjs` | 12.5 MB | O.1 (not built again on 2026-12-24) |
| Shell binary (Linux, LTO) | 11.3 MB | O.2.8 (not built again; the shell has grown since) |
| Install time on the dev PC | 10 s, Core `/health` in 3 s | D04 in [tasks.md](tasks.md) |

**A small Rust bootstrap exe: no.**

- The warnings (the browser's "Keep", SmartScreen's "Run anyway") come from the file being an **unsigned exe with no reputation**. The language and the size do not matter. A 2 MB Rust stub gets the same warning as the 50 MB installer, and a new stub has no reputation at each release.
- The cause is the decision QX1 (no code signing), not Node or TypeScript.
- The ways around the warnings that exist today are not Rust: the PowerShell line (WS10; a script is not held back the same way), winget (D08), the Store MSIX (D11–D14, on hold), and "install once, then Update now".
- A thin installer that downloads Node at first run would cut the download from about 50 MB to about 15 MB [ASSUMPTION: an estimate, not built]. It adds a second download that can fail behind an office proxy, and antivirus still scans the new `node.exe`. The install already takes 10 s. Not worth it.

**A Rust single-binary Core: no (unchanged, and now more costly).**

- Size: a Rust server is about 10–25 MB [UNVERIFIED, an estimate] against 87 MB of `node.exe` and 12.5 MB of bundle. But Node must still ship for `npx` MCP servers and the `t3lab` CLI (O.3.4), so the installer does not shrink.
- Start: about 0.4 s saved once per session (the estimate of O.0). The Core now runs in the tray all day (WS05), so the start cost is paid even less often than before.
- Cost: 78,701 + 58,364 lines to write again; the MCP, ACP and provider SDKs are TypeScript first.

### O.10.6 Where Rust pays off, and where it does not

| # | Place | Expected gain | Cost | Verdict |
|---|---|---|---|---|
| 1 | The Shell does the set-up checks natively (is the Core up, pairing, start at login) | Fewer manual steps and clearer errors at install; no speed gain | Small: about 200–400 lines [ASSUMPTION] in a shell that has 5,616; no new binary | **Do** (O20) |
| 2 | The Shell as an install helper for the MCP add-ins when the Harness is there (find Revit and AutoCAD versions, running hosts, locked files) | Fewer failed add-in installs | Small to medium; it must not copy `t3lab_mcp` (owner rule: the MCPs install without the Harness) | **Study first** (O21) |
| 3 | WASM module for Excel and clash XML (O12–O13) | About 1 s on a 50,000-row file, about 0.3 s on a 23 MB clash file | Medium: Rust in the TypeScript CI job, two code paths | Only if O11 says go |
| 4 | llama.cpp hosted from the Rust shell (O17) | No tokens/s gain (the same C++ runtime). Maybe a smaller install than the Python worker environment (653 MB with CAD/IFC, O.2.8) and a faster first token [UNVERIFIED] | Large; CI build time; LM15 already works | Stays gated |
| 5 | Point clouds in Rust WASM (O19) | 5–20× over JS [ASSUMPTION: an estimate] | Large | Stays gated (QO11 = not now) |

Rust does **not** pay off for:

- The whole Core or any big part of it: no speed the user can see, about 137,000 lines to write again, and Node stays anyway.
- A Rust bootstrap or installer stub: it removes no warning. Signing or a trusted channel does.
- Anything on the chat path: 11 ms of harness against seconds of model.
- OCR, embeddings, PDF text, SQLite: already native code under TypeScript or Python.
- The UI: it runs in the WebView or the browser.
- Rattle (Linux only, not maintained, not for production) and Go (no server, QO9).

What makes the system better, and is not a language change:

1. Run **O11** on a real Windows PC with real files. It is the one open measurement; all Rust in the Core waits on it.
2. Finish the release chain (**V05**: updater key and first stable tag; **WS07**). Until then `install.ps1` and `latest.json` answer 404, which hurts the install far more than any language choice.
3. For "no download warning and no Keep": a trusted channel (winget, the Store MSIX) is the free way. Signing stays closed by QX1.

### O.10.7 Cards

| Id | Title | What | Done when | Needs the owner |
|---|---|---|---|---|
| O20 | Shell set-up doctor (Rust, in the shell) | One Tauri command and one tray item, "Check set-up": is the Core up, which port, is the web pairing valid, is start-at-login on, is `node.exe` there and not blocked, free disk. Each failed check has one **Fix** action (restart the Core, pair again, register start-up again). `/app` shows the same list through the Core when it cannot connect | On a PC with the Core killed, a blocked port and a missing start-up entry, one click on **Fix** brings `/app` back to "connected" with no reinstall; unit tests for every check on Linux CI; the manual check on Windows is written in the PR | A Windows PC for the manual check |
| O21 | Study: what of the add-in install belongs in the shell | Read the installer of `t3lab_mcp` and `apps/core/src/hosts/install.ts`. List the steps that fail today for OS reasons (host running, file locked, wrong Revit year folder). Say for each: fix it in `t3lab_mcp` (works without the Harness) or with a shell helper. No code | A new section in this file, after O.10, with the list and a go / no-go; nothing that copies `t3lab_mcp` logic is proposed | Nothing; the owner reads the go / no-go |
| O22 | Bench rows for the tray-hosted Core on Windows | Add to `apps/core/bench/cold-start.mjs`: first start after install (cold antivirus cache), second start, idle RSS after 1 hour, with the path of `node.exe` as an argument. The steps "how to run O11" go into O.6 of this file, under O11 (not a file in `docs/`) | The owner can run one command on Windows and paste one table into this file; the table has columns for the real Excel file, the drawing set, the clash file and the cold start | The owner runs it once (this **is** gate O11) and sends the file sizes of QO4 |
| O23 | Decision note: Rattle and Bun | Two rows in the Answered table of [decisions.md](decisions.md): Rattle = not usable (Linux only, research preview, link to the README); Bun = not now, check again only if the start time of Node becomes a real complaint | The rows are in; no code | The owner confirms QO12 |

Order: O23 (minutes), then O22 and the owner runs O11, then O20, then O21. O12–O14, O17 and O19
stay gated as they are. One scope per PR.

### O.10.8 Question for the owner

| Id | Question | Default if no answer |
|---|---|---|
| QO12 | Please confirm: **no Rattle** (Linux only, research preview, not for production; O.10.2) and **Bun not now** (check again only if the start time of Node becomes a real complaint). Rust stays in the shell, plus one WASM module only if O11 says go | Taken as "yes": no Rattle, Bun not now; O23 writes the two rows |

## O.11 Study: the add-in install and the Shell (O21, 2026-12-24)

Read, not run: `apps/core/src/hosts/install.ts` here, and `t3lab_mcp` at commit `26af198` (1.3.1):
`installer/install.ps1`, `installer/__main__.py`, `shared/bridge/t3lab_update.py`, `hosts/revit/install.ps1`,
`hosts/autocad/scripts/`. No Windows PC, Revit or AutoCAD was used, so every failure below is **[UNVERIFIED]** in
practice. The Harness installs only Revit and AutoCAD; the `t3lab_mcp` installer covers all five hosts.

### O.11.1 Steps that can fail for OS reasons

| # | Step | What the code does | Fix where |
|---|---|---|---|
| 1 | Update Revit while it is open | A locked loader DLL is renamed aside: handled. A folder that cannot be copied (`scripting\`) only gives a warning; the script still writes `version.txt` and exits normally, so the Harness says "Installed" and shows the new version | `t3lab_mcp` (`hosts/revit/install.ps1`: a failed exit code, keep the old version) |
| 2 | Update AutoCAD while it is open, from the Harness | `installAutocad` copies every file over the old one. It does not skip identical files, rename a locked one aside or remove old loaders; `copy_tree` and `prune_loaders` in `t3lab_update.py` do all three. An unchanged loader that AutoCAD holds is likely to be reported as "not replaced" | Harness Core, by running the installer of `t3lab_mcp` for AutoCAD instead of its own copy. No shell code |
| 3 | Update AutoCAD while it is open, from `t3lab-mcp` | A file that cannot even be renamed is printed as "In use", but the result still counts as success | `t3lab_mcp` (`t3lab_update.py` / `installer/__main__.py`: say "not finished" in the exit code) |
| 4 | Which Revit year folder | The per-user folder `%APPDATA%\Autodesk\Revit\Addins\<year>` is used for each year found (Program Files, registry, ProgramData): no wrong folder seen. Only 2022–2027 are looked for; with none found, all of them are installed | `t3lab_mcp`: say that a newer Revit is not supported |
| 5 | A BIM app on another drive | `found_apps` of `t3lab-mcp` looks under Program Files (SketchUp also in AppData, Tekla in ProgramData). `t3lab-mcp install` with no names can skip it | `t3lab_mcp` (also read the registry) |
| 6 | No Python on the PC (AutoCAD, "connect my AI apps") | `t3lab_mcp` downloads Python. The Harness falls back to `py -3`, which fails; the add-in is installed, the AI apps are not connected | Same as row 2 |
| 7 | PowerShell settings inherited from PowerShell 7 | The updater removes `PSModulePath` before it starts `powershell.exe`, because `Expand-Archive` fails otherwise. The Harness's runner passes it on. It matters only if the Harness was started from PowerShell 7 | Harness Core (the runner's environment) |

Handled on both paths, so no work: a locked Revit loader DLL (row 1), and Claude Desktop open while its config is
written (exit code 3, then a wait in the background).

### O.11.2 Go / no-go

**No-go for a shell helper.** None of the rows needs native Rust: they are file copies, exit codes and detection,
which PowerShell or Python already do. Rows 1 and 3–5 must also work without the Harness (owner rule), so they belong
in `t3lab_mcp`. Rows 2, 6 and 7 are in the Harness Core; the way to fix 2 and 6 is to call the installer of
`t3lab_mcp`, not to copy more of it. That needs Python on the PC, or the release's `install.ps1`, and the Harness must
check the SHA-256 of what it runs, as it does for the zips today. Look at a shell helper again only if a Windows test
shows a locked file that neither path can handle.
