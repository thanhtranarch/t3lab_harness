/**
 * Hot-path benchmarks from the Rust and performance study (roadmap/o-rust-perf.md, O.2).
 * All data is generated at run time into a temp folder and removed afterwards.
 * Budgets are the numbers measured on 2026-12-08 (4 vCPU Xeon 2.3 GHz, Node 22) plus 30%.
 *
 * Environment: T3_BENCH_SKIP_PERF=1 skips this whole group; T3_BENCH_SKIP_PDF=1 skips the 300-sheet PDF row.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EVENT_PAGE_SIZE, PAGE_STATE_EVENT_TYPES } from "@t3lab/protocol";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { parseNavisworksXml } from "../src/clash/parse.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { makePdf, type PdfPage } from "../src/drawings/makePdf.js";
import { readPdfText } from "../src/drawings/pdf.js";
import { chunkXlsx, readXlsx } from "../src/knowledge/office.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { SqliteVectorStore } from "../src/knowledge/vectors.js";
import { writeXlsx } from "../src/reports/xlsx.js";
import { sha256File, walkDir } from "../src/util/walk.js";
import { SecretMasker } from "../src/security/masker.js";

export interface PerfRow { name: string; value: number; unit: string; budget?: number; note?: string }

const ms = (t0: number) => Math.round(performance.now() - t0);
const BUDGET_KEYWORD = 7300; // wall time under a load average of 10 on 4 vCPU; CPU time is in the note
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
/** Budget = measured + 30%. */
const b = (measured: number) => Math.ceil(measured * 1.3);

// Deterministic pseudo-random numbers, so the data is the same on every run.
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const WORDS = "cửa door phòng cháy fire rated EI60 tường wall kết cấu structure dầm beam cột column sàn slab ống gió duct level tầng thang staircase toilet vệ sinh schedule bảng thống kê clash revit sheet drawing bản vẽ chi tiết detail section mặt cắt elevation mặt đứng grid trục".split(" ");
const sentence = (n: number) => Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(" ");

export async function perfRows(push: (r: PerfRow) => void): Promise<void> {
  if (process.env.T3_BENCH_SKIP_PERF === "1") return;
  const work = mkdtempSync(join(tmpdir(), "t3-perf-"));
  try {
    events(work, push);
    xlsx(push);
    clash(push);
    vectors(work, push);
    await walkHash(work, push);
    await keywordIndex(work, push);
    if (process.env.T3_BENCH_SKIP_PDF === "1") console.log("skipped: 300-sheet PDF text (T3_BENCH_SKIP_PDF=1)");
    else await pdfText(work, push);
    coldStart(push);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** One chat with 20,000 stored events (tool call + 4 KB tool result), file database, WAL, masker with 6 secrets. */
function events(work: string, push: (r: PerfRow) => void) {
  const db = openDatabase(join(work, "db-events"));
  const store = new Store(db);
  const masker = new SecretMasker();
  for (let i = 0; i < 6; i++) masker.add(`sk-secret-${i}-${"x".repeat(40)}`);
  const bus = new EventBus(store, masker);
  const from = { kind: "agent", id: "assistant" } as const;
  const chat = store.createConversation("bench");
  const result4k = sentence(700);
  const N = 20_000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) {
    bus.publish(i % 2
      ? { conversationId: chat.id, runId: "run_1", type: "tool.result", from, payload: { callId: `c${i}`, ok: true, text: result4k } }
      : { conversationId: chat.id, runId: "run_1", type: "tool.call", from, payload: { callId: `c${i}`, toolId: "revit__get_elements", args: { category: "Doors", level: `L${i % 30}` } } } as never);
  }
  push({ name: "Events append, 20,000 stored (2 KB avg)", value: ms(t0), unit: "ms", budget: b(6816), note: "file DB, WAL, masker with 6 secrets" });
  for (const [label, after, measured] of [["last 2,000", N - 2000, 38], ["all 20,000", 0, 477]] as const) {
    const runs: number[] = [];
    for (let i = 0; i < 5; i++) { t0 = performance.now(); store.events(chat.id, after); runs.push(ms(t0)); }
    push({ name: `Events replay, ${label} (median of 5)`, value: median(runs), unit: "ms", budget: b(measured) });
  }
  // Opening the chat (O02): what events.subscribe does with `limit`: the newest page, each event as one JSON message.
  const open = () => {
    const page = store.eventsPage(chat.id, { limit: EVENT_PAGE_SIZE, pinTypes: PAGE_STATE_EVENT_TYPES });
    let bytes = 0;
    for (const event of page.events) bytes += Buffer.byteLength(JSON.stringify({ type: "event", event }));
    return bytes;
  };
  const rss0 = process.memoryUsage().rss;
  let wire = 0;
  const openRuns: number[] = [];
  for (let i = 0; i < 10; i++) { t0 = performance.now(); wire = open(); openRuns.push(ms(t0)); }
  const rssGrowth = Math.max(0, Math.round((process.memoryUsage().rss - rss0) / 1048576));
  push({ name: "Events open, first page of a 20,000-event chat (median of 10)", value: median(openRuns), unit: "ms", budget: 150, note: "newest 2,000 + state events, query + JSON" });
  push({ name: "Events open, first page on the wire", value: Math.round((wire / 1048576) * 10) / 10, unit: "MB", budget: 6, note: "was the whole chat: 48 MB" });
  push({ name: "Core RSS growth over ten opens of a 20,000-event chat", value: rssGrowth, unit: "MB", budget: 100, note: "was 161 -> 990 MB over ten full replays" });
  db.close();
}

function xlsx(push: (r: PerfRow) => void) {
  const header = ["Mark", "Level", "Type", "Width", "Height", "Fire rating", "Room from", "Room to", "Hardware", "Comment", "Phase", "Workset"];
  const rows: (string | number)[][] = [];
  for (let i = 0; i < 50_000; i++) rows.push([`D-${i}`, `L${i % 40}`, `Type ${i % 17}`, 900 + (i % 5) * 100, 2100, i % 2 ? "EI30" : "EI60", `R${i % 900}`, `R${(i + 1) % 900}`, `HW-${i % 23}`, sentence(6), "New", "ARC"]);
  const buf = writeXlsx([{ name: "Doors", header, rows }]);
  const runs: number[] = [];
  for (let i = 0; i < 3; i++) { const t0 = performance.now(); readXlsx(buf); runs.push(ms(t0)); }
  push({ name: "Excel read, 50,000 rows x 12 columns (median of 3)", value: median(runs), unit: "ms", budget: b(654), note: `${(buf.length / 1048576).toFixed(1)} MB file` });
  const t0 = performance.now();
  const chunks = chunkXlsx(buf, "doors", { maxTokens: 800, targetTokens: 600, overlap: 0.12 });
  push({ name: "Excel chunk for knowledge, 50,000 rows", value: ms(t0), unit: "ms", budget: b(890), note: `${chunks.length} chunks` });
}

function clash(push: (r: PerfRow) => void) {
  const one = (i: number) => `<clashresult name="Clash${i}" guid="0b5c7a4e-1f1e-4a39-9a0c-${String(i).padStart(12, "0")}" status="new" distance="-0.0490"><description>Hard</description><resultstatus>New</resultstatus><clashpoint><pos3f x="${(i % 97) * 1.5}" y="${(i % 53) * 2.1}" z="${(i % 12) * 3.3}"/></clashpoint><gridlocation>B-${i % 20} : Level ${i % 12}</gridlocation><createddate><date year="2026" month="11" day="20" hour="9" minute="12" second="3"/></createddate><clashobjects>${[0, 1].map((s) => `<clashobject><objectattribute><name>Element ID</name><value>${100000 + i * 2 + s}</value></objectattribute><layer>Level ${i % 12}</layer><pathlink><node>File</node><node>${s ? "STR.rvt" : "ARC.rvt"}</node><node>Level ${i % 12}</node><node>${s ? "Structural Framing" : "Walls"}</node><node>Type ${i % 30}</node></pathlink><smarttags><smarttag><name>Item Name</name><value>${s ? "Beam" : "Wall"} ${i}</value></smarttag><smarttag><name>Item Type</name><value>Solid</value></smarttag></smarttags></clashobject>`).join("")}</clashobjects></clashresult>`;
  const N = 20_000;
  const parts = [`<?xml version="1.0" encoding="UTF-8" ?><exchange units="m" filename="x.nwf"><batchtest name="x" units="m"><clashtests><clashtest name="ARC vs STR" test_type="hard" status="ok" tolerance="0.0100"><summary total="${N}" new="${N}" active="0" reviewed="0" approved="0" resolved="0"><testtype>Hard</testtype><teststatus>OK</teststatus></summary><clashresults>`];
  for (let i = 0; i < N; i++) parts.push(one(i));
  parts.push("</clashresults></clashtest></clashtests></batchtest></exchange>");
  const xml = parts.join("");
  const runs: number[] = [];
  let n = 0;
  for (let i = 0; i < 3; i++) { const t0 = performance.now(); n = parseNavisworksXml(xml).clashes.length; runs.push(ms(t0)); }
  if (n !== N) throw new Error(`Clash parse found ${n} of ${N} clashes`);
  push({ name: "Clash XML parse, 20,000 clashes (median of 3)", value: median(runs), unit: "ms", budget: b(600), note: `${(xml.length / 1048576).toFixed(0)} MB` });
}

/** Brute-force cosine over float32 vectors kept in SQLite. */
function vectors(work: string, push: (r: PerfRow) => void) {
  const DIMS = 384;
  const N = 100_000;
  const db = openDatabase(join(work, "db-vectors"));
  db.exec("PRAGMA foreign_keys = OFF"); // vectors only: no chunk rows behind them
  const vs = new SqliteVectorStore(db);
  let t0 = performance.now();
  db.exec("BEGIN");
  for (let i = 0; i < N; i += 1000) {
    const items = [];
    for (let j = i; j < Math.min(N, i + 1000); j++) {
      const v = new Float32Array(DIMS);
      for (let k = 0; k < DIMS; k++) v[k] = rnd() - 0.5;
      items.push({ chunkId: j + 1, vector: v });
    }
    vs.upsert("kb1", "m", items);
  }
  db.exec("COMMIT");
  push({ name: "Vectors upsert, 100,000 x 384", value: ms(t0), unit: "ms", budget: b(2408) });
  const q = new Float32Array(DIMS);
  for (let k = 0; k < DIMS; k++) q[k] = rnd() - 0.5;
  t0 = performance.now();
  vs.search("kb1", "m", q, 50);
  push({ name: "Vector search, 100,000 x 384, first (loads from SQLite)", value: ms(t0), unit: "ms", budget: b(1038) });
  const runs: number[] = [];
  for (let i = 0; i < 10; i++) { t0 = performance.now(); vs.search("kb1", "m", q, 50); runs.push(ms(t0)); }
  push({ name: "Vector search, 100,000 x 384 (median of 10)", value: median(runs), unit: "ms", budget: b(78) });
  db.close();
}

/** 10,000 files of 100 KB (about 1 GB): walk with walkDir (no stat), then SHA-256 (sha256File) of every file. */
async function walkHash(work: string, push: (r: PerfRow) => void) {
  const root = join(work, "tree");
  const DIRS = 200, PER = 50, SIZE = 100 * 1024;
  const block = Buffer.alloc(SIZE);
  for (let d = 0; d < DIRS; d++) {
    mkdirSync(join(root, `d${d}`), { recursive: true });
    for (let f = 0; f < PER; f++) {
      for (let k = 0; k < SIZE; k += 4096) block.writeUInt32LE((rnd() * 2 ** 32) >>> 0, k);
      writeFileSync(join(root, `d${d}`, `f${f}.bin`), block);
    }
  }
  const files: string[] = [];
  let t0 = performance.now();
  await walkDir(root, (e) => { if (e.kind === "file") files.push(e.path); });
  push({ name: "Folder walk, 10,000 files", value: ms(t0), unit: "ms", budget: b(57) });
  t0 = performance.now();
  let bytes = 0;
  for (const f of files) { await sha256File(f); bytes += SIZE; }
  const hashMs = ms(t0);
  push({ name: "Read + SHA-256, 10,000 files (977 MB, warm cache)", value: hashMs, unit: "ms", budget: b(1196), note: `${Math.round(bytes / 1048576 / (hashMs / 1000))} MB/s` });
}

/** Keyword index of 88 MB of text (880 files of 100 KB) in a file database, no embedding model; also the CPU time of the process. */
export async function keywordIndex(work: string, push: (r: PerfRow) => void) {
  const root = join(work, "kb-text");
  const FILES = 880, SIZE = 100 * 1024;
  let bytes = 0;
  for (let f = 0; f < FILES; f++) {
    mkdirSync(join(root, `d${f % 20}`), { recursive: true });
    const lines: string[] = [];
    let n = 0;
    for (let h = 0; n < SIZE; h++) {
      const head = `## ${1 + (h % 40)} ${sentence(3)}`;
      lines.push(head, "");
      n += head.length + 2;
      for (let p = 0; p < 4 && n < SIZE; p++) { const para = sentence(60); lines.push(para, ""); n += para.length + 2; }
    }
    const text = lines.join("\n");
    bytes += text.length;
    writeFileSync(join(root, `d${f % 20}`, `f${f}.md`), text);
  }
  const db = openDatabase(join(work, "db-kb"));
  const store = new Store(db);
  const p = store.createProject("bench", "", root);
  const kb = new KnowledgeService(db, store);
  const base = kb.create(p.id, "bench");
  const cpu0 = process.cpuUsage();
  const t0 = performance.now();
  await kb.addSources(base.id, ["."]);
  await kb.idle();
  const wall = ms(t0);
  const cpu = process.cpuUsage(cpu0);
  const got = kb.get(base.id);
  const chunks = (db.prepare("SELECT COUNT(*) AS n FROM kb_chunk").get() as { n: number }).n;
  push({ name: `Keyword index, ${Math.round(bytes / 1048576)} MB of text, ${FILES} files`, value: wall, unit: "ms", budget: b(BUDGET_KEYWORD), note: `${got.documents.filter((d) => d.status === "indexed").length} indexed, ${chunks} chunks, CPU ${Math.round((cpu.user + cpu.system) / 1000)} ms` });
  await kb.close();
  db.close();
}

/** Text layer of a 300-sheet A1 set through pdf.js; the set is made by makePdf, so no outside tool is needed. */
async function pdfText(work: string, push: (r: PerfRow) => void) {
  const pages: PdfPage[] = [];
  for (let i = 0; i < 300; i++) {
    const texts: PdfPage["texts"] = [];
    for (let n = 0; n < 600; n++) texts.push({ x: 60 + (n % 20) * 110, y: 120 + Math.floor(n / 20) * 50, size: 7, text: `D-${1000 + n} ${WORDS[n % WORDS.length]} EI${n % 2 ? 30 : 60} L${i}` });
    texts.push({ x: 1950, y: 70, size: 24, text: `A-${100 + i}` });
    pages.push({ width: 2384, height: 1684, draw: "1 w 40 40 2304 1604 re S", texts });
  }
  const buf = makePdf(pages);
  const runs: number[] = [];
  for (let i = 0; i < 3; i++) { const t0 = performance.now(); await readPdfText(new Uint8Array(buf)); runs.push(ms(t0)); }
  push({ name: "PDF text layer, 300 A1 sheets (median of 3)", value: median(runs), unit: "ms", budget: b(4480), note: `${(buf.length / 1048576).toFixed(0)} MB, 180,300 text items` });

  // Open the set through DrawingIndex with the text cache: first open fills the disk cache, then a new index (a restart) opens it from disk.
  const root = join(work, "pdf-set");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "set.pdf"), buf);
  const opts = { textDir: join(work, "pdf-text") };
  await new DrawingIndex(opts).open(root, "set.pdf");
  const hits: number[] = [];
  for (let i = 0; i < 3; i++) {
    const idx = new DrawingIndex(opts);
    const t0 = performance.now();
    const o = await idx.open(root, "set.pdf");
    hits.push(ms(t0));
    if (o.set.pages !== 300) throw new Error(`Cache open found ${o.set.pages} of 300 pages`);
  }
  push({ name: "PDF text, 300 sheets, from disk cache (median of 3)", value: median(hits), unit: "ms", budget: b(455), note: "new DrawingIndex = after a restart; read + SHA-256 + JSON" });
}

/** Spawn the built Core (apps/core/dist/main.js) in a new data folder; time to T3_CORE_READY and RSS. Linux only (RSS from /proc). */
function coldStart(push: (r: PerfRow) => void) {
  const dist = fileURLToPath(new URL("../dist/main.js", import.meta.url));
  if (!existsSync(dist)) { console.log("skipped: Core cold start (run pnpm --filter @t3lab/core build first)"); return; }
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("./cold-start.mjs", import.meta.url)), dist, "warm", "5"], { encoding: "utf8" });
  if (r.status !== 0) { console.log(`skipped: Core cold start failed: ${r.stderr.trim()}`); return; }
  const o = JSON.parse(r.stdout.trim().split("\n").pop()!) as { readyMsMedian: number; rssAtReadyMB: number };
  push({ name: "Core start, spawn to ready (dist, V8 compile cache warm, median of 5)", value: o.readyMsMedian, unit: "ms", budget: b(560) });
  if (process.platform === "linux") push({ name: "Core RSS at ready (dist)", value: o.rssAtReadyMB, unit: "MB", budget: b(162) });
}