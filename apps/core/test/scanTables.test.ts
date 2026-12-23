/**
 * Scanned tables (docs/architecture.md 8.1 "Scanned tables"): stage 1 drafts stored when a page is
 * OCR'd, stage 2 with a fake vision model (merge rules, consent for cloud, background priority,
 * cost guard), review and the chunk threshold, the agent tools, and the stage 2 accuracy on the
 * worker's synthetic fixtures (fixtures/scan-tables/drafts.json, written by apps/knowledge-py/tests/scan_eval.py).
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFAULT_CHUNKING,
  knowledgeCitation,
  scanTableRows,
  supportsImages,
  tableReadSettings,
  type ChatRequest,
  type InferencePriority,
  type ModelInfo,
  type ProviderAdapter,
  type ScanTable,
  type StreamEvent,
  type WorkerScanTable,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { makePdf } from "../src/drawings/makePdf.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { Formats } from "../src/knowledge/formats.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { OpenAICompatibleAdapter, takesImagesHint } from "../src/providers/openaiCompatible.js";
import type { QueuedChatHooks } from "../src/providers/queue.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ScanTables, ScanTablesError, scannedOnly } from "../src/tables/scan.js";
import { AI_CORRECTED_CONF, agreedConf, estimateTableTokens, imageLimits, mergeVerify, parseVerifyAnswer, verifyRequest } from "../src/tables/verify.js";
import { TablesServer } from "../src/tools/tables.js";

interface Fixture {
  name: string;
  draft: WorkerScanTable;
  truth: { cells: { text: string }[] };
  truthByCell: Record<string, string>;
  stage1: { exact: number; cells: number };
}
const FIXTURES = (JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/scan-tables/drafts.json", import.meta.url)), "utf8")) as { fixtures: Fixture[] }).fixtures;
const fakeVisionUrl = pathToFileURL(fileURLToPath(new URL("./fixtures/fake-vision-server.mjs", import.meta.url))).href;
type FakeVision = { port: number; log: { method: string; url: string }[]; close(): Promise<void> };
const fakeVisionModule = () => import(fakeVisionUrl) as Promise<{ startFakeVision(port: number, corrections: Record<string, string>): Promise<FakeVision>; answerFor(body: unknown, corrections: Record<string, string>): string }>;

const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

/** OCR text → true text for every cell the draft got wrong, except `skip` per table (a model that misses some). */
function corrections(skip = 0): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of FIXTURES) {
    let left = skip;
    for (const c of f.draft.cells) {
      const want = f.truthByCell[`${c.r},${c.c}`];
      // An empty OCR cell has no text to key a correction on: the fake model leaves it (a lone "-" stays missing).
      if (want === undefined || !c.text || norm(want) === norm(c.text)) continue;
      if (left-- > 0) continue;
      out[c.text] = want;
    }
  }
  return out;
}

const scannedPdf = (pages = 2) => makePdf(Array.from({ length: pages }, () => ({ width: 595, height: 842, texts: [] })));

/** The knowledge worker as the Core sees it: OCR pages with the fixture tables, crops, scan_tables. */
function fakeWorker(tablesFor: (page: number) => WorkerScanTable[] | undefined) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  return {
    calls,
    async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
      calls.push({ method, params });
      const page = Number(params.page);
      if (method === "ocr_page") {
        const tables = tablesFor(page)?.map((t, i) => ({ ...t, index: i + 1 }));
        return { page, width: 595, height: 842, dpi: 200, ms: 5, items: [{ str: "BẢNG THỐNG KÊ", x: 50, y: 50, w: 200, h: 20, conf: 0.9 }], ...(tables ? { tables } : {}) } as T;
      }
      if (method === "scan_tables") return { page, tables: (tablesFor(page) ?? []).map((t, i) => ({ ...t, index: i + 1 })) } as T;
      if (method === "table_crop") return { mediaType: "image/png", data: Buffer.from("png").toString("base64"), width: 400, height: 200 } as T;
      throw new Error(`unknown method: ${method}`);
    },
  };
}

/** A provider registry that records the priority of each chat (the queue's background lane). */
class RecordingRegistry extends ProviderRegistry {
  priorities: (InferencePriority | undefined)[] = [];
  override chat(accountId: string, req: ChatRequest, hooks: InferencePriority | QueuedChatHooks): AsyncIterable<StreamEvent> {
    this.priorities.push(typeof hooks === "string" ? hooks : hooks.priority);
    return super.chat(accountId, req, hooks);
  }
}

let servers: FakeVision[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

async function setup(opts: { tables?: (page: number) => WorkerScanTable[] | undefined; corrections?: Record<string, string>; cloud?: boolean } = {}) {
  const root = tmp("t3-scan-");
  writeFileSync(join(root, "schedule.pdf"), scannedPdf());
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const project = store.createProject("Clinic", "", root);
  const tablesFor = opts.tables ?? ((page: number) => (page === 1 ? [FIXTURES[0]!.draft, FIXTURES[2]!.draft] : [FIXTURES[1]!.draft]));
  const worker = fakeWorker(tablesFor);
  const drawings = new DrawingIndex({ ocr: worker });
  const providers = new RecordingRegistry();
  const { startFakeVision } = await fakeVisionModule();
  const vision = await startFakeVision(0, opts.corrections ?? corrections());
  servers.push(vision);
  const url = `http://127.0.0.1:${vision.port}/v1`;
  providers.add({ id: "lm", kind: "openai-compatible", label: "LM Studio", credential: "none", baseUrl: url, where: "this-pc", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }));
  // A "cloud" account on the same fake server: only `where` differs, which is what the consent rule reads.
  providers.add({ id: "cloud", kind: "openai-compatible", label: "Vision cloud", credential: "env", baseUrl: url, where: "cloud", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }));
  const kb = new KnowledgeService(db, store, drawings, { formats: new Formats({ worker: { request: worker.request.bind(worker) as never, hasExtra: () => false } }) });
  const changed: string[] = [];
  const scan = new ScanTables({
    drawings, worker, providers, dir: tmp("t3-scan-data-"),
    basesWithPath: (pid, path) => kb.basesWithPath(pid, path),
    onChanged: (pid, path) => {
      changed.push(path);
      kb.refreshPath(pid, path);
    },
  });
  drawings.onOcrPage = (open, r) => scan.ingest(open, r);
  kb.scanTables = scan;
  return { root, db, store, project, drawings, providers, scan, kb, worker, vision, changed };
}

describe("merge rules", () => {
  const draft = (): ScanTable => ({
    id: "p1-t1", page: 1, index: 1, box: { x: 10, y: 10, w: 300, h: 100 }, rows: 2, cols: 2, headerRows: 1, detection: "ruled", rotated: 0, skew: 0, method: "ocr", confidence: 0.9, status: "draft",
    cells: [
      { r: 0, c: 0, rs: 1, cs: 1, text: "Tên phòng", conf: 0.9 },
      { r: 0, c: 1, rs: 1, cs: 1, text: "Rông", conf: 0.8 },
      { r: 1, c: 0, rs: 1, cs: 1, text: "Bêp", conf: 0.7 },
      { r: 1, c: 1, rs: 1, cs: 1, text: "2400", conf: 0.95, changed: "user", alt: "240" },
    ],
  });
  const info = { accountId: "lm", model: "fake-vision", at: "2026-11-27T00:00:00Z" };

  it("agreement raises confidence; disagreement keeps the model's cell, marks it and keeps the OCR text in alt; user edits stay", () => {
    const answer = { rows: 2, cols: 2, cells: [
      { r: 0, c: 0, rs: 1, cs: 1, text: "Tên phòng", changed: false },
      { r: 0, c: 1, rs: 1, cs: 1, text: "Rộng", changed: true, reason: "diacritic" },
      { r: 1, c: 0, rs: 1, cs: 1, text: "Bếp", changed: true },
      { r: 1, c: 1, rs: 1, cs: 1, text: "999", changed: true },
    ] };
    const t = mergeVerify(draft(), answer, info);
    expect(t.method).toBe("ocr+ai");
    expect(t.cells[0]).toMatchObject({ text: "Tên phòng", agreed: true, conf: agreedConf(0.9) });
    expect(agreedConf(0.9)).toBeGreaterThan(0.9);
    expect(t.cells[1]).toMatchObject({ text: "Rộng", alt: "Rông", changed: "ai", reason: "diacritic", conf: AI_CORRECTED_CONF });
    expect(t.cells[2]).toMatchObject({ text: "Bếp", alt: "Bêp", changed: "ai", reason: expect.stringMatching(/differently/) });
    expect(t.cells[3]).toMatchObject({ text: "2400", changed: "user" }); // the user's edit wins
    expect(t.verify).toMatchObject({ ok: true, changed: 2 });
  });

  it("strict JSON: prose, broken JSON, cells outside the grid and overlaps are refused; a fence is tolerated", () => {
    expect(parseVerifyAnswer("Looks fine to me.")).toMatchObject({ ok: false, error: expect.stringMatching(/not JSON/) });
    expect(parseVerifyAnswer('{"rows": 1}')).toMatchObject({ ok: false, error: expect.stringMatching(/schema/) });
    expect(parseVerifyAnswer('{"rows":1,"cols":1,"cells":[{"r":0,"c":1,"text":"x"}]}')).toMatchObject({ ok: false, error: expect.stringMatching(/outside/) });
    expect(parseVerifyAnswer('{"rows":1,"cols":2,"cells":[{"r":0,"c":0,"cs":2,"text":"x"},{"r":0,"c":1,"text":"y"}]}')).toMatchObject({ ok: false, error: expect.stringMatching(/overlap/) });
    expect(parseVerifyAnswer('```json\n{"rows":1,"cols":1,"cells":[{"r":0,"c":0,"text":"x"}]}\n```')).toMatchObject({ ok: true, value: { cells: [{ rs: 1, cs: 1, changed: false }] } });
  });

  it("another grid from the model replaces the draft's, with a note", () => {
    const t = mergeVerify(draft(), { rows: 1, cols: 2, cells: [{ r: 0, c: 0, rs: 1, cs: 1, text: "Tên phòng", changed: false }, { r: 0, c: 1, rs: 1, cs: 1, text: "Rộng", changed: true }] }, info);
    expect([t.rows, t.cols, t.cells.length]).toEqual([1, 2, 2]);
    expect(t.verify?.note).toMatch(/1 x 2 instead of 2 x 2/);
  });

  it("the request: strict schema in the instructions, the draft as Markdown and JSON, the image last; limits and estimate", () => {
    const req = verifyRequest(draft(), { mediaType: "image/png", data: "AAAA" }, "fake-vision", 800);
    // Tables to rows with constrained output where the server can (LM21).
    expect(req.responseSchema).toMatchObject({ name: "table_rows", schema: { required: ["rows", "cols", "cells"] } });
    expect(req.messages[0]!.parts[0]).toMatchObject({ type: "text", text: expect.stringMatching(/JSON schema/) });
    const user = req.messages[1]!.parts;
    expect(user[0]).toMatchObject({ type: "text", text: expect.stringContaining("| Tên phòng | Rông |") });
    expect(user[1]).toMatchObject({ type: "image", mediaType: "image/png" });
    expect(imageLimits("anthropic").maxSide).toBe(1568);
    expect(imageLimits("ollama").maxSide).toBeLessThanOrEqual(1568);
    expect(estimateTableTokens(draft(), 1568)).toBeGreaterThan(900);
  });

  it("a mixed page keeps only the tables of its scanned area", () => {
    const scanned = { ...FIXTURES[2]!.draft, box: { x: 300, y: 400, w: 200, h: 100 } };
    const vector = { ...FIXTURES[1]!.draft, box: { x: 50, y: 50, w: 200, h: 100 } };
    // The vector table's cells are text-layer text (here 10 items in its box); the scanned one has none.
    const layer = Array.from({ length: 10 }, (_, i) => ({ str: `D-10${i}`, x: 60 + (i % 2) * 90, y: 55 + Math.floor(i / 2) * 15, w: 30, h: 10 }));
    expect(scannedOnly({ layer: [layer] }, 1, [scanned, vector])).toEqual([scanned]);
    expect(scannedOnly({ layer: [[]] }, 1, [scanned, vector])).toHaveLength(2); // a scanned page keeps all
  });

  it("models with image input: capabilities and server hints, never an id list", () => {
    const m = (vision: boolean): ModelInfo => ({ id: "x", displayName: "x", caps: { streaming: true, tools: true, parallelTools: false, vision, pdfInput: false, reasoning: false, jsonSchemaOutput: false, promptCaching: false }, source: "api" });
    expect(supportsImages(m(true))).toBe(true);
    expect(supportsImages(m(false))).toBe(false);
    expect(supportsImages({ ...m(false), inputModalities: ["text", "image"] })).toBe(true);
    expect(takesImagesHint({ id: "a", architecture: { input_modalities: ["text", "image"] } })).toBe(true);
    expect(takesImagesHint({ id: "b", type: "vlm" })).toBe(true);
    expect(takesImagesHint({ id: "c", capabilities: ["completion", "vision"] })).toBe(true);
    expect(takesImagesHint({ id: "d" })).toBe(false);
  });
});

describe("pipeline", () => {
  it("OCR stores the drafts; a local reader runs without asking at background priority; review and chunks follow", async () => {
    const s = await setup();
    // Stage 1: OCR of the scanned pages brings their tables.
    await s.drawings.ocr(s.root, "schedule.pdf", [1, 2]);
    let file = await s.scan.list(s.root, "schedule.pdf");
    expect(file.tables.map((t) => [t.id, t.method, t.status])).toEqual([["p1-t1", "ocr", "draft"], ["p1-t2", "ocr", "draft"], ["p2-t1", "ocr", "draft"]]);
    expect(file.unread).toEqual([]);

    // Nothing is sent before the user turns a reader on.
    const plan0 = await s.scan.plan(s.root, s.project.id, "schedule.pdf");
    expect(plan0.blocked).toMatch(/No table reader/);
    await expect(s.scan.verify(s.root, s.project.id, "schedule.pdf", undefined)).rejects.toThrow(/No table reader/);
    expect(s.vision.log.filter((l) => l.method === "POST")).toEqual([]);

    // A text-only model is refused as a reader; the vision one is listed and taken.
    const readers = await s.scan.readers();
    expect(readers.find((r) => r.accountId === "lm")!.models.map((m) => m.id)).toEqual(["fake-vision"]);
    await expect(s.scan.setSettings(s.project.id, { path: "schedule.pdf" }, { reader: { accountId: "lm", model: "fake-text" }, enabled: true })).rejects.toThrow(/does not take images/);
    const view = await s.scan.setSettings(s.project.id, { path: "schedule.pdf" }, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true, maxTables: 2 });
    expect(view).toMatchObject({ source: "document", where: "this-pc", settings: { enabled: true } });
    expect(view.needsConsent).toBeUndefined();

    // Cost guard: shown before the run, capped by the limits.
    const plan = await s.scan.plan(s.root, s.project.id, "schedule.pdf");
    expect(plan).toMatchObject({ tables: 2, pages: 1, skipped: 1, reader: { model: "fake-vision" }, where: "this-pc" });
    expect(plan.blocked).toBeUndefined();
    expect(plan.estTokens).toBeGreaterThan(1000);

    const r = await s.scan.verify(s.root, s.project.id, "schedule.pdf", undefined);
    expect(r).toMatchObject({ verified: 2, invalid: 0, failed: 0 });
    expect(r.changedCells).toBeGreaterThan(0);
    expect(s.providers.priorities).toEqual(["background", "background"]);
    expect(s.worker.calls.filter((c) => c.method === "table_crop").map((c) => c.params.max_side)).toEqual([1344, 1344]);
    file = r.file;
    const vi = file.tables.find((t) => t.id === "p1-t1")!;
    expect(vi.method).toBe("ocr+ai");
    const rong = vi.cells.find((c) => c.text === "Rộng")!;
    expect(rong).toMatchObject({ changed: "ai", alt: "Rông" });

    // Review: edit, accept, reject; the knowledge base hears about it.
    file = await s.scan.review(s.root, s.project.id, "schedule.pdf", "p1-t1", "edit", { r: 0, c: 0, text: "STT" });
    expect(file.tables.find((t) => t.id === "p1-t1")!.cells[0]).toMatchObject({ text: "STT", changed: "user", conf: 1 });
    file = await s.scan.review(s.root, s.project.id, "schedule.pdf", "p1-t1", "accept");
    file = await s.scan.review(s.root, s.project.id, "schedule.pdf", "p2-t1", "reject");
    expect(file.tables.map((t) => t.status).sort()).toEqual(["accepted", "draft", "rejected"]);
    expect(s.changed.length).toBeGreaterThanOrEqual(3);

    const csv = await s.scan.exportCsv(s.root, "schedule.pdf", "p1-t1");
    expect(csv.name).toBe("schedule p1 table 1.csv");
    expect(csv.text.startsWith("\uFEFFSTT,Tên phòng")).toBe(true);
    for (const [text, cell] of [["=1+1", "'=1+1"], ['@SUM(1,"2")', `"'@SUM(1,""2"")"`], ["-150", "-150"], ["- xem ghi chú", "'- xem ghi chú"]]) {
      await s.scan.review(s.root, s.project.id, "schedule.pdf", "p1-t1", "edit", { r: 0, c: 0, text: text! });
      expect((await s.scan.exportCsv(s.root, "schedule.pdf", "p1-t1")).text.startsWith(`\uFEFF${cell},Tên phòng`)).toBe(true);
    }
  });

  it("chunk threshold: accepted and confident tables are chunks; drafts below only when searchable, tagged draft; rejected never", async () => {
    const s = await setup();
    await s.drawings.ocr(s.root, "schedule.pdf", [1, 2]);
    const base = s.kb.create(s.project.id, "Schedules");
    await s.scan.setSettings(s.project.id, { kbId: base.id }, { threshold: 0.95 });
    await s.kb.addSources(base.id, ["schedule.pdf"]);
    await s.kb.idle();
    const tables = (await s.scan.list(s.root, "schedule.pdf")).tables;
    const sha = (await s.drawings.open(s.root, "schedule.pdf")).sha;
    const confident = tables.filter((t) => t.confidence >= 0.95).length;
    expect(new Set(s.scan.chunks(sha, base.id, "schedule", DEFAULT_CHUNKING, 0, 0).map((c) => c.range)).size).toBe(confident);
    // Accept one below the threshold: it becomes a chunk too.
    const low = tables.find((t) => t.confidence < 0.95)!;
    await s.scan.review(s.root, s.project.id, "schedule.pdf", low.id, "accept");
    await s.kb.idle();
    const k = tables.indexOf(low) + 1;
    const lowHead = scanTableRows(low)[0]!.find((x) => x.length > 2)!;
    const hit = s.kb.search(s.project.id, lowHead).find((h) => h.range === `table ${k}`);
    expect(hit).toBeDefined();
    // The passage cites the page (as text-layer tables do); the range names the table and its box outlines it.
    expect(knowledgeCitation(hit!)).toBe(`[schedule.pdf, p. ${low.page}]`);
    expect(hit!.heading).toMatch(new RegExp(`Table ${k} \\(p\\. ${low.page}, scanned, OCR\\)`));
    // Drafts searchable: the rest come in tagged.
    await s.scan.setSettings(s.project.id, { kbId: base.id }, { draftsSearchable: true });
    const all = s.scan.chunks(sha, base.id, "schedule", DEFAULT_CHUNKING, 0, 2);
    expect(new Set(all.map((c) => c.range)).size).toBe(3);
    expect(all.filter((c) => c.text.startsWith("[draft] ")).length).toBeGreaterThan(0);
    expect(all[0]!.range).toBe("table 3"); // numbered after two text-layer tables
    await s.scan.review(s.root, s.project.id, "schedule.pdf", low.id, "reject");
    expect(ScanTables.chunkKind({ ...tables[0]!, status: "rejected", confidence: 1 }, tableReadSettings({ draftsSearchable: true }))).toBeUndefined();
  });

  it("detect: pages OCR'd before tables existed get them from the cached OCR lines, locally", async () => {
    let withTables = false;
    const s = await setup({ tables: (p) => (withTables ? (p === 1 ? [FIXTURES[2]!.draft] : []) : undefined) });
    await s.drawings.ocr(s.root, "schedule.pdf", [1]);
    expect((await s.scan.list(s.root, "schedule.pdf")).tables).toEqual([]);
    withTables = true;
    const file = await s.scan.detect(s.root, "schedule.pdf", undefined);
    expect(file.tables.map((t) => t.id)).toEqual(["p1-t1"]);
    const call = s.worker.calls.find((c) => c.method === "scan_tables")!;
    expect(call.params.items).toHaveLength(1); // the cached OCR lines, not a new OCR run
    expect(file.unread).toEqual([2]);
  });

  it("invalid JSON keeps the draft with a note; an unreachable model is noted too", async () => {
    const bad: WorkerScanTable = { ...FIXTURES[2]!.draft, cells: FIXTURES[2]!.draft.cells.map((c, i) => (i === 0 ? { ...c, text: "INVALID" } : c)) };
    const s = await setup({ tables: (p) => (p === 1 ? [bad] : []) });
    await s.drawings.ocr(s.root, "schedule.pdf", [1, 2]);
    await s.scan.setSettings(s.project.id, { path: "schedule.pdf" }, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true });
    const r = await s.scan.verify(s.root, s.project.id, "schedule.pdf", undefined);
    expect(r).toMatchObject({ verified: 0, invalid: 1 });
    const t = r.file.tables[0]!;
    expect(t.method).toBe("ocr");
    expect(t.verify).toMatchObject({ ok: false, note: expect.stringMatching(/not valid: not JSON.*draft is kept/) });
    expect(t.cells[0]!.text).toBe("INVALID");
    await s.vision.close();
    servers = [];
    const r2 = await s.scan.verify(s.root, s.project.id, "schedule.pdf", undefined);
    expect(r2.failed).toBe(1);
    expect(r2.file.tables[0]!.verify?.note).toMatch(/could not be reached/);
  });
});

describe("privacy: a cloud reader needs consent with the host named", () => {
  it("refuses without consent, stores it with the host, and voids it when the host changes", async () => {
    const s = await setup();
    await s.drawings.ocr(s.root, "schedule.pdf", [1]);
    const host = `127.0.0.1:${s.vision.port}`;
    const err = await s.scan.setSettings(s.project.id, { path: "schedule.pdf" }, { reader: { accountId: "cloud", model: "fake-vision" }, enabled: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ScanTablesError);
    expect((err as ScanTablesError).code).toBe("consent_required");
    expect((err as Error).message).toBe(`Page images leave this PC: table crops go to ${host}. Confirm to turn the table reader on.`);
    // Off with a cloud reader chosen needs no consent; nothing can be sent either.
    await s.scan.setSettings(s.project.id, { path: "schedule.pdf" }, { reader: { accountId: "cloud", model: "fake-vision" }, enabled: false });
    expect((await s.scan.plan(s.root, s.project.id, "schedule.pdf")).blocked).toMatch(/off/);
    const v = await s.scan.setSettings(s.project.id, { path: "schedule.pdf" }, { enabled: true }, true);
    expect(v).toMatchObject({ where: "cloud", host, settings: { consent: { host } } });
    expect(v.needsConsent).toBeUndefined();
    expect((await s.scan.verify(s.root, s.project.id, "schedule.pdf", ["p1-t1"])).verified).toBe(1);

    // The account now points elsewhere: the consent is for another host.
    s.providers.account("cloud")!.baseUrl = "https://vision.example.com/v1";
    const after = s.scan.settingsView(s.project.id, { path: "schedule.pdf" });
    expect(after).toMatchObject({ needsConsent: true, host: "vision.example.com" });
    const plan = await s.scan.plan(s.root, s.project.id, "schedule.pdf");
    expect(plan.blocked).toMatch(/leave this PC for vision.example.com/);
    await expect(s.scan.verify(s.root, s.project.id, "schedule.pdf", undefined)).rejects.toMatchObject({ code: "consent_required" });
  });

  it("a base's settings apply to its documents; a document's own settings win", async () => {
    const s = await setup();
    const base = s.kb.create(s.project.id, "Specs");
    await s.kb.addSources(base.id, ["schedule.pdf"]);
    await s.kb.idle();
    await s.scan.setSettings(s.project.id, { kbId: base.id }, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true, threshold: 0.8 });
    expect(s.scan.settingsView(s.project.id, { path: "schedule.pdf" })).toMatchObject({ source: "knowledge-base", kbId: base.id, settings: { threshold: 0.8 } });
    await s.scan.setSettings(s.project.id, { path: "schedule.pdf" }, { enabled: false });
    expect(s.scan.settingsView(s.project.id, { path: "schedule.pdf" })).toMatchObject({ source: "document", settings: { enabled: false } });
  });
});

describe("agent tools", () => {
  it("tables.extract returns scanned tables with method, confidence and citations; tables.verify runs stage 2", async () => {
    const s = await setup();
    await s.drawings.ocr(s.root, "schedule.pdf", [1, 2]);
    const tools = new TablesServer(new Formats({ worker: { request: async () => ({}) as never, hasExtra: () => false } }), s.scan, (root) => (root === s.root ? s.project.id : undefined));
    expect(tools.listTools().map((t) => [t.name, t.risk, t.cliAsk ?? false])).toEqual([["extract", "read", false], ["verify", "network", true]]);
    const ctx = { conversationId: "c", rootFolder: s.root };
    const r = await tools.call("extract", { path: "schedule.pdf" }, ctx);
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/3 tables in schedule\.pdf/);
    expect(r.text).toMatch(/Text-layer tables are not read: CAD\/IFC formats are not installed/);
    expect(r.text).toMatch(/# Table 1, page 1 \(7 rows x 5 columns; method ocr, confidence 0\.\d+, draft, not reviewed.*\) \[schedule\.pdf, p\. 1, table 1\]/);
    expect(r.refs?.map((x) => x.label)).toEqual(["schedule.pdf, p. 1, table 1", "schedule.pdf, p. 1, table 2", "schedule.pdf, p. 2, table 3"]);

    const off = await tools.call("verify", { path: "schedule.pdf" }, ctx);
    expect(off).toMatchObject({ isError: true, text: expect.stringMatching(/No table reader.*turn on the table reader/) });
    await s.scan.setSettings(s.project.id, { path: "schedule.pdf" }, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true });
    const v = await tools.call("verify", { path: "schedule.pdf", tables: [1] }, ctx);
    expect(v.isError).toBe(false);
    expect(v.text).toMatch(/^Checked 1 of 1 table on 1 page of schedule\.pdf with fake-vision \(local\); \d+ cells corrected/);
    const again = await tools.call("extract", { path: "schedule.pdf", table: 1 }, ctx);
    expect(again.text).toMatch(/method ocr\+ai, confidence .*cells corrected by AI/);
    expect(again.text).toContain("Rộng");
  });
});

describe("accuracy on the synthetic scanned tables", () => {
  it("stage 1 as measured by the worker, and stage 2 with a fake vision model that applies known corrections", async () => {
    const { answerFor } = await fakeVisionModule();
    const score = (cells: { r: number; c: number; text: string }[], f: Fixture) => {
      let ok = 0;
      const truthCells = Object.entries(f.truthByCell).filter(([, v]) => v !== "");
      for (const [k, want] of truthCells) {
        const [r, c] = k.split(",").map(Number);
        const got = cells.find((x) => x.r === r && x.c === c)?.text ?? "";
        if (norm(got) === norm(want)) ok++;
      }
      return { ok, n: truthCells.length };
    };
    const run = (fix: Record<string, string>) => {
      let ok = 0;
      let n = 0;
      let draftOk = 0;
      for (const f of FIXTURES) {
        const t: ScanTable = { ...f.draft, id: "p1-t1", page: 1, method: "ocr", status: "draft" } as ScanTable;
        const req = verifyRequest(t, { mediaType: "image/png", data: "AAAA" }, "fake-vision", 4000);
        const body = { messages: req.messages.map((m) => ({ role: m.role, content: m.parts.map((p) => (p.type === "text" ? { type: "text", text: p.text } : p.type === "image" ? { type: "image_url", image_url: { url: `data:${p.mediaType};base64,${p.data}` } } : null)).filter(Boolean) })) };
        const parsed = parseVerifyAnswer(answerFor(body, fix));
        if (!parsed.ok) throw new Error(parsed.error);
        const merged = mergeVerify(t, parsed.value, { accountId: "lm", model: "fake-vision", at: "" });
        const a = score(merged.cells, f);
        const b = score(t.cells, f);
        ok += a.ok;
        n += a.n;
        draftOk += b.ok;
      }
      return { ok, n, draftOk };
    };
    const perfect = run(corrections());
    const missesOne = run(corrections(1));
    // eslint-disable-next-line no-console
    console.log(`scanned tables: stage 1 ${perfect.draftOk}/${perfect.n} cells exact; stage 2 (all corrections) ${perfect.ok}/${perfect.n}; stage 2 (model misses one cell per table) ${missesOne.ok}/${missesOne.n}`);
    expect(perfect.draftOk / perfect.n).toBeGreaterThan(0.65);
    // Every wrong cell with OCR text is fixed; cells OCR left empty (a lone "-") stay wrong.
    const emptyMisses = FIXTURES.reduce((s, f) => s + f.draft.cells.filter((c) => !c.text && (f.truthByCell[`${c.r},${c.c}`] ?? "") !== "").length, 0);
    expect(perfect.ok).toBe(perfect.n - emptyMisses);
    const fixable = FIXTURES.filter((f) => f.draft.cells.some((c) => { const w = f.truthByCell[`${c.r},${c.c}`]; return !!c.text && w !== undefined && norm(w) !== norm(c.text); })).length;
    expect(missesOne.ok).toBe(perfect.ok - fixable);
    // The rows the review panel and CSV show.
    expect(scanTableRows({ ...FIXTURES[2]!.draft })[1]!.slice(0, 2)).toEqual(["W-01", "1200 mm"]);
  });
});
