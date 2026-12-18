/**
 * Vision OCR of whole pages and title blocks (docs/architecture.md 2.7 step 3, 8.1) with a fake
 * OpenAI-compatible vision server (fixtures/fake-vision-server.mjs): nothing sent before the user
 * turns the page reader on, consent for a cloud reader, background priority, the cache by content
 * hash + page + model, vision text in find / page_text / sheets / register / knowledge search,
 * title block fill, invalid answers, the run budget and the agent tool.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_GUARDS, type ChatRequest, type GuardSettings, type InferencePriority, type PriceTable, type StreamEvent } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { makePdf } from "../src/drawings/makePdf.js";
import { MAX_TILES, PageReader, PageReaderError, TILE_DPI, estimatePageTokens, mergeTileAnswers, parseVisionAnswer, tileBoxes, titleBlockBox, visionRequest } from "../src/drawings/vision.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import type { QueuedChatHooks } from "../src/providers/queue.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DrawingsServer } from "../src/tools/drawings.js";

const fakeVisionUrl = pathToFileURL(fileURLToPath(new URL("./fixtures/fake-vision-server.mjs", import.meta.url))).href;
type FakeVision = { port: number; log: { method: string; url: string }[]; close(): Promise<void> };
const fakeVisionModule = () => import(fakeVisionUrl) as Promise<{ startFakeVision(port: number, corrections: Record<string, string>, pages: Record<string, unknown>): Promise<FakeVision> }>;

const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const W = 2384;
const H = 1684;

/** Page 1 and 2: scans (no text). Page 3: a text layer with a scale but no sheet number or title. */
const setPdf = () =>
  makePdf([
    { width: W, height: H, texts: [] },
    { width: W, height: H, texts: [] },
    { width: W, height: H, texts: [{ x: 300, y: 900, size: 10, text: "GENERAL NOTES" }, { x: 300, y: 880, size: 10, text: "ALL DIMENSIONS IN MM" }, { x: 2150, y: 40, size: 8, text: "SCALE 1:100" }] },
  ]);

const PAGES: Record<string, unknown> = {
  "1:page": {
    lines: [
      { text: "MẶT BẰNG TẦNG 2", handwritten: false },
      { text: "GHI CHÚ: KIỂM TRA CAO ĐỘ SÀN", handwritten: false },
      { text: "Đổi cửa D3 sang 900 x 2100", handwritten: true },
    ],
    titleBlock: { number: "a-201", name: "MẶT BẰNG TẦNG 2", revision: "B" },
  },
  "2:page": "Sure! The page shows a plan with some notes.",
  "3:title-block": { lines: [{ text: "DRAWING NO A-301", handwritten: false }], titleBlock: { number: "A-301", name: "SECTIONS", revision: "C", drawnBy: "T. Tran", scale: "1:50" } },
};

/** The knowledge worker as the reader sees it: page renders through `table_crop`. */
function fakeWorker() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  return {
    calls,
    async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
      calls.push({ method, params });
      if (method === "table_crop") return { mediaType: "image/png", data: Buffer.from("png").toString("base64"), width: 1344, height: 950 } as T;
      throw new Error(`unknown method: ${method}`);
    },
  };
}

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

async function setup(o: { guards?: Partial<GuardSettings>; prices?: PriceTable; dir?: string; visionSlot?: { accountId: string; model: string } } = {}) {
  const root = tmp("t3-vision-");
  writeFileSync(join(root, "set.pdf"), setPdf());
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const project = store.createProject("Clinic", "", root);
  const worker = fakeWorker();
  const drawings = new DrawingIndex();
  const providers = new RecordingRegistry();
  const { startFakeVision } = await fakeVisionModule();
  const vision = await startFakeVision(0, {}, PAGES);
  servers.push(vision);
  const url = `http://127.0.0.1:${vision.port}/v1`;
  providers.add({ id: "lm", kind: "openai-compatible", label: "LM Studio", credential: "none", baseUrl: url, where: "this-pc", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }));
  // A "cloud" account on the same fake server: only `where` differs, which is what the consent rule reads.
  providers.add({ id: "cloud", kind: "openai-compatible", label: "Vision cloud", credential: "env", baseUrl: url, where: "cloud", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }));
  const kb = new KnowledgeService(db, store, drawings, {});
  const changed: string[] = [];
  const dir = o.dir ?? tmp("t3-vision-data-");
  const reader = new PageReader({
    drawings, worker, providers, dir,
    guards: () => ({ ...DEFAULT_GUARDS, ...o.guards }),
    ...(o.prices ? { prices: () => o.prices! } : {}),
    ...(o.visionSlot ? { visionSlot: async () => o.visionSlot } : {}),
    onChanged: (pid, path) => {
      changed.push(path);
      kb.refreshPath(pid, path);
    },
  });
  const tools = new DrawingsServer(drawings, { reader, projectOf: (r) => (r === root ? project.id : undefined) });
  const posts = () => vision.log.filter((l) => l.method === "POST").length;
  return { root, dir, store, project, drawings, providers, reader, kb, worker, vision, changed, tools, posts, ctx: { conversationId: "c", rootFolder: root } };
}

describe("request and answer", () => {
  it("strict JSON: lines and title block fields; prose and broken JSON are refused, a fence is tolerated", () => {
    const ok = parseVisionAnswer('```json\n{"lines":[{"text":"A","handwritten":true}],"titleBlock":{"number":"A-1"}}\n```');
    expect(ok).toMatchObject({ ok: true, value: { lines: [{ text: "A", handwritten: true }], titleBlock: { number: "A-1" } } });
    expect(parseVisionAnswer("The page shows a plan.")).toMatchObject({ ok: false, error: expect.stringMatching(/not JSON/) });
    expect(parseVisionAnswer('{"titleBlock":{}}')).toMatchObject({ ok: false, error: expect.stringMatching(/schema.*lines/) });
    expect(parseVisionAnswer('{"lines":[{"text":5}],"titleBlock":{}}')).toMatchObject({ ok: false });
  });

  it("the request: instructions with the schema, reading order and handwriting; the image last; estimate and title block strip", () => {
    const req = visionRequest("page", 3, { mediaType: "image/png", data: "eA==" }, "some-model", 8192);
    const sys = req.messages[0]!.parts[0] as { text: string };
    expect(sys.text).toMatch(/reading order/);
    expect(sys.text).toMatch(/handwritten: true/);
    expect(sys.text).toMatch(/JSON schema: \{/);
    expect(req.messages[1]!.parts.map((p) => p.type)).toEqual(["text", "image"]);
    // Constrained output where the server can (LM21): the same schema as in the text.
    expect(req.responseSchema).toMatchObject({ name: "page_read", schema: { required: ["lines", "titleBlock"] } });
    expect((visionRequest("title-block", 1, { mediaType: "image/png", data: "eA==" }, "m", 2048).messages[0]!.parts[0] as { text: string }).text).toMatch(/title block/);
    expect(titleBlockBox(W, H)).toEqual({ x: W * 0.6, y: 0, w: W * 0.4, h: H });
    // An A1 sheet clamped to 1568 px: about 1568 x 1107 / 750 image tokens plus the instructions.
    const t = estimatePageTokens({ w: W, h: H }, 1568, "page");
    expect(t.input).toBeGreaterThan(3000);
    expect(t.input).toBeLessThan(3400);
    expect(estimatePageTokens({ w: W, h: H }, 1568, "title-block").output).toBeLessThan(t.output);
  });
});

describe("page reader on the vision slot (LM21)", () => {
  it("offers the vision slot's local model as the reader, with no consent; it reads a scan and a title block offline", async () => {
    const s = await setup({ visionSlot: { accountId: "lm", model: "fake-vision" } });
    const view = await s.reader.viewWithSlot(s.project.id);
    expect(view).toMatchObject({ settings: { reader: null, enabled: false }, localVision: { accountId: "lm", model: "fake-vision" } });
    expect(s.posts()).toBe(0);
    // The user's click: the slot's model becomes the reader; a local reader needs no consent.
    const on = await s.reader.setSettings(s.project.id, { reader: view.localVision!, enabled: true, tiles: false });
    expect(on.needsConsent).toBeUndefined();
    const r = await s.reader.read(s.root, s.project.id, "set.pdf", "page", [1]);
    expect(r).toMatchObject({ read: 1, failed: 0 });
    expect(r.set.sheets[0]).toMatchObject({ number: "A-201", source: "vision", visionModel: "fake-vision" });
    // Only the local account was called.
    expect(s.vision.log.filter((l) => l.method === "POST").length).toBe(1);
  });

  it("does not offer a cloud model, a text-only model or a slot whose server is gone", async () => {
    for (const slot of [{ accountId: "cloud", model: "fake-vision" }, { accountId: "lm", model: "fake-text" }, { accountId: "nobody", model: "fake-vision" }]) {
      const s = await setup({ visionSlot: slot });
      expect((await s.reader.viewWithSlot(s.project.id)).localVision).toBeUndefined();
    }
  });
});

describe("page reader", () => {
  it("sends nothing before the reader is on; a local reader reads scans at background priority within the page limit", async () => {
    const s = await setup();
    const plan0 = await s.reader.plan(s.root, s.project.id, "set.pdf", "page");
    expect(plan0).toMatchObject({ pages: [1, 2], blocked: expect.stringMatching(/No page reader/) });
    await expect(s.reader.read(s.root, s.project.id, "set.pdf", "page", undefined)).rejects.toThrow(/No page reader/);
    expect(s.posts()).toBe(0);

    // A text-only model is refused; the vision one is taken.
    await expect(s.reader.setSettings(s.project.id, { reader: { accountId: "lm", model: "fake-text" }, enabled: true, tiles: false })).rejects.toThrow(/does not take images/);
    const view = await s.reader.setSettings(s.project.id, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true, maxPages: 1, tiles: false });
    expect(view).toMatchObject({ where: "this-pc", settings: { enabled: true, maxPages: 1 } });
    expect(view.needsConsent).toBeUndefined();

    // Cost guard: pages, the limit, estimated tokens and the image size, before anything is sent.
    const plan = await s.reader.plan(s.root, s.project.id, "set.pdf", "page");
    expect(plan).toMatchObject({ mode: "page", pages: [1], cached: [], skipped: 1, maxSide: 1344, where: "this-pc", reader: { model: "fake-vision" } });
    expect(plan.blocked).toBeUndefined();
    expect(plan.estTokens).toBeGreaterThan(2000);
    expect(s.posts()).toBe(0);

    const r = await s.reader.read(s.root, s.project.id, "set.pdf", "page", undefined);
    expect(r).toMatchObject({ read: 1, cached: 0, invalid: 0, failed: 0 });
    expect(s.providers.priorities).toEqual(["background"]);
    const crop = s.worker.calls.find((c) => c.method === "table_crop")!;
    expect(crop.params).toMatchObject({ page: 1, box: { x: 0, y: 0, w: W, h: H }, max_side: 1344 });
    expect(r.set.sheets[0]).toMatchObject({ number: "A-201", name: "MẶT BẰNG TẦNG 2", revision: "B", source: "vision", text: "vision", visionModel: "fake-vision" });
    expect(r.set.sheets[1]).toMatchObject({ text: "none" });
    expect(s.changed).toEqual(["set.pdf"]);
  });

  it("vision text is searchable, shown as vision in page_text and sheets, handwriting marked; knowledge search finds it", async () => {
    const s = await setup();
    const base = s.kb.create(s.project.id, "Drawings");
    await s.kb.addSources(base.id, ["set.pdf"]);
    await s.kb.idle();
    expect(s.kb.search(s.project.id, "cao do san")).toEqual([]);

    await s.reader.setSettings(s.project.id, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true, tiles: false });
    await s.reader.read(s.root, s.project.id, "set.pdf", "page", [1]);

    const find = await s.tools.call("find", { text: "kiem tra cao do", path: "set.pdf" }, s.ctx);
    expect(find.text).toMatch(/set\.pdf \| 1 \| A-201 \| \[vision\] GHI CHÚ: KIỂM TRA CAO ĐỘ SÀN/);
    expect(find.refs).toEqual([{ path: "set.pdf", page: 1, label: "A-201" }]); // no box: the line has no place on the sheet
    const text = await s.tools.call("page_text", { path: "set.pdf", sheet: "A-201" }, s.ctx);
    expect(text.text).toMatch(/Text read by the vision model fake-vision/);
    expect(text.text.split("\n").slice(-3)).toEqual(["MẶT BẰNG TẦNG 2", "GHI CHÚ: KIỂM TRA CAO ĐỘ SÀN", "[handwritten] Đổi cửa D3 sang 900 x 2100"]);
    const sheets = await s.tools.call("sheets", { path: "set.pdf" }, s.ctx);
    expect(sheets.text).toMatch(/1 \| A-201 \| MẶT BẰNG TẦNG 2 \| B \| A1, 841 x 594 mm \| vision \(fake-vision\), number by vision/);

    // The knowledge base reads the document again and finds the vision text.
    await s.kb.idle();
    const hits = s.kb.search(s.project.id, "cao do san");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toMatchObject({ page: 1 });
  });

  it("caches by file hash, page and model: a second run sends nothing, and a new index applies the stored text", async () => {
    const s = await setup();
    await s.reader.setSettings(s.project.id, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true, tiles: false });
    await s.reader.read(s.root, s.project.id, "set.pdf", "page", [1]);
    expect(s.posts()).toBe(1);
    const plan = await s.reader.plan(s.root, s.project.id, "set.pdf", "page", [1]);
    expect(plan).toMatchObject({ pages: [], cached: [1], estTokens: 0 });
    const again = await s.reader.read(s.root, s.project.id, "set.pdf", "page", [1]);
    expect(again).toMatchObject({ read: 0, cached: 1 });
    expect(s.posts()).toBe(1);

    // After a restart (new index and reader on the same folder) the text comes back without a request.
    const drawings = new DrawingIndex();
    new PageReader({ drawings, dir: s.dir });
    const open = await drawings.open(s.root, "set.pdf");
    expect(open.set.sheets[0]).toMatchObject({ number: "A-201", text: "vision" });
    expect(s.posts()).toBe(1);
  });

  it("an answer that is not valid JSON stores nothing; the run token budget stops the run", async () => {
    const s = await setup({ guards: { budgetTokens: 10 } });
    await s.reader.setSettings(s.project.id, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true, tiles: false });
    const bad = await s.reader.read(s.root, s.project.id, "set.pdf", "page", [2]);
    expect(bad).toMatchObject({ read: 0, invalid: 1 });
    expect(bad.notes[0]).toMatch(/^Page 2: the model's answer was not valid \(not JSON.*nothing was stored/);
    expect(bad.set.sheets[1]).toMatchObject({ text: "none" });
    expect(s.reader.cached((await s.drawings.open(s.root, "set.pdf")).sha, 2, "page", "lm", "fake-vision")).toBeUndefined();
    // Page 2 is not sent in the next run: page 1's answer used up the run's token budget (Run guards).
    const r = await s.reader.read(s.root, s.project.id, "set.pdf", "page", [1, 2]);
    expect(r).toMatchObject({ read: 1, stopped: expect.stringMatching(/before page 2: the run token budget \(10\)/) });
    expect(s.posts()).toBe(2);
  });
});

describe("privacy: a cloud page reader needs consent with the host named", () => {
  it("refuses without consent, stores it with the host, and voids it when the host changes", async () => {
    const s = await setup();
    const host = `127.0.0.1:${s.vision.port}`;
    const err = await s.reader.setSettings(s.project.id, { reader: { accountId: "cloud", model: "fake-vision" }, enabled: true, tiles: false }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PageReaderError);
    expect((err as PageReaderError).code).toBe("consent_required");
    expect((err as Error).message).toBe(`Page images leave this PC: pages go to ${host}. Confirm to turn the page reader on.`);
    expect(s.reader.settingsView(s.project.id).settings.enabled).toBe(false);
    await expect(s.reader.read(s.root, s.project.id, "set.pdf", "page", [1])).rejects.toThrow(/No page reader/);
    expect(s.posts()).toBe(0);

    const v = await s.reader.setSettings(s.project.id, { reader: { accountId: "cloud", model: "fake-vision" }, enabled: true, tiles: false }, true);
    expect(v).toMatchObject({ where: "cloud", host, settings: { consent: { host } } });
    const plan = await s.reader.plan(s.root, s.project.id, "set.pdf", "page", [1]);
    expect(plan).toMatchObject({ where: "cloud", host });
    expect((await s.reader.read(s.root, s.project.id, "set.pdf", "page", [1])).read).toBe(1);

    // The account now points elsewhere: the consent is for another host.
    s.providers.account("cloud")!.baseUrl = "https://vision.example.com/v1";
    expect(s.reader.settingsView(s.project.id)).toMatchObject({ needsConsent: true, host: "vision.example.com" });
    expect((await s.reader.plan(s.root, s.project.id, "set.pdf", "page", [2])).blocked).toMatch(/leave this PC for vision.example.com/);
    await expect(s.reader.read(s.root, s.project.id, "set.pdf", "page", [2])).rejects.toMatchObject({ code: "consent_required" });
  });
});

describe("title blocks", () => {
  it("reads only the title block strip of sheets without number or title and fills the sheet index and register", async () => {
    const s = await setup({ prices: { currency: "USD", prices: [{ accountId: "lm", model: "fake-vision", inputPerMTok: 1, outputPerMTok: 2 }] } });
    await s.reader.setSettings(s.project.id, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true, tiles: false });
    const before = (await s.drawings.open(s.root, "set.pdf")).set.sheets[2]!;
    expect(before).toMatchObject({ text: "layer", source: "none" });
    expect(before.number).toBeUndefined();

    const plan = await s.reader.plan(s.root, s.project.id, "set.pdf", "title-block");
    expect(plan.pages).toEqual([1, 2, 3]);
    expect(plan.estCost?.currency).toBe("USD");
    expect(plan.estCost!.value).toBeGreaterThan(0);
    const r = await s.reader.read(s.root, s.project.id, "set.pdf", "title-block", [3]);
    expect(r.read).toBe(1);
    const crop = s.worker.calls.find((c) => c.method === "table_crop")!;
    expect(crop.params.box).toEqual({ x: W * 0.6, y: 0, w: W * 0.4, h: H });
    expect(r.set.sheets[2]).toMatchObject({ number: "A-301", name: "SECTIONS", revision: "C", source: "vision", text: "layer", visionModel: "fake-vision" });

    // The register: the page reader's fields fill the gaps, the sheet's own text wins (scale 1:100, not 1:50).
    const reg = await s.tools.call("register", { path: "set.pdf" }, s.ctx);
    expect(reg.text).toMatch(/fields of 1 sheet read by the vision model \(set\.pdf p\. 3\)/);
    expect(reg.text).toMatch(/set\.pdf \| 3 \| A-301 \| SECTIONS \| C \| - \| - \| - \| 1:100 \| - \| T\. Tran/);
    // A sheet that now has a number and title is not picked again.
    expect((await s.reader.plan(s.root, s.project.id, "set.pdf", "title-block")).pages).toEqual([1, 2]);
  });
});

describe("agent tool", () => {
  it("drawings.read_page is a network tool the CLI may only call with the user's approval; it says when the reader is off", async () => {
    const s = await setup();
    const def = s.tools.listTools().find((t) => t.name === "read_page")!;
    expect(def).toMatchObject({ risk: "network", cliAsk: true });
    expect(new DrawingsServer(new DrawingIndex()).listTools().some((t) => t.name === "read_page")).toBe(false);
    const off = await s.tools.call("read_page", { path: "set.pdf" }, s.ctx);
    expect(off).toMatchObject({ isError: true, text: expect.stringMatching(/No page reader.*Read with AI/) });
    expect(s.posts()).toBe(0);
    await s.reader.setSettings(s.project.id, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true, tiles: false });
    const out = await s.tools.call("read_page", { path: "set.pdf", pages: [1] }, s.ctx);
    expect(out.isError).toBe(false);
    expect(out.text).toMatch(/Read 1 page of set\.pdf with fake-vision \(local, whole pages\)/);
    expect(out.text).toMatch(/1 \| A-201 \(vision\) \| MẶT BẰNG TẦNG 2 \| vision \(fake-vision\)/);
  });
});

describe("large sheets in parts", () => {
  it("an A1 sheet is read in 3 x 2 overlapping parts at a readable size; A4 stays one image", () => {
    const a1 = tileBoxes({ x: 0, y: 0, w: W, h: H }, 1344);
    expect(a1).toHaveLength(6);
    // Rows top to bottom, then left to right; the parts cover the sheet and overlap.
    expect(a1[0]).toMatchObject({ x: 0, y: 0 });
    expect(a1[2]!.x + a1[2]!.w).toBeCloseTo(W);
    expect(a1[5]!.y + a1[5]!.h).toBeCloseTo(H);
    expect(a1[1]!.x).toBeLessThan(a1[0]!.x + a1[0]!.w);
    for (const b of a1) expect(Math.max(b.w, b.h) * (TILE_DPI / 72)).toBeLessThan(1344 * 1.25);
    expect(tileBoxes({ x: 0, y: 0, w: 595, h: 842 }, 1344)).toEqual([{ x: 0, y: 0, w: 595, h: 842 }]);
    // An A0 sheet at a small limit stays within MAX_TILES.
    expect(tileBoxes({ x: 0, y: 0, w: 3370, h: 2384 }, 768).length).toBeLessThanOrEqual(MAX_TILES);
  });

  it("merges the parts: overlap lines once, title block fields from the last part that has them", () => {
    const m = mergeTileAnswers([
      { lines: [{ text: "GENERAL NOTES", handwritten: false }, { text: "1. ALL DIMENSIONS IN MM", handwritten: false }], titleBlock: { project: "Clinic" } },
      { lines: [{ text: "1. All dimensions in mm", handwritten: false }, { text: "D3 900 x 2100", handwritten: true }, { text: "D3 900 x 2100", handwritten: true }], titleBlock: { number: "A-201", project: "CLINIC B" }, notes: "stamp" },
    ]);
    expect(m.lines.map((l) => l.text)).toEqual(["GENERAL NOTES", "1. ALL DIMENSIONS IN MM", "D3 900 x 2100", "D3 900 x 2100"]);
    expect(m.titleBlock).toEqual({ number: "A-201", project: "CLINIC B" });
    expect(m.notes).toBe("stamp");
  });

  it("reads a scan in parts by default, tells the plan, and stores one merged answer", async () => {
    const s = await setup();
    // The fake answers each part from "1:page:<i>" or "1:page".
    await s.reader.setSettings(s.project.id, { reader: { accountId: "lm", model: "fake-vision" }, enabled: true });
    const plan = await s.reader.plan(s.root, s.project.id, "set.pdf", "page", [1]);
    expect(plan).toMatchObject({ pages: [1], images: 6 });
    const r = await s.reader.read(s.root, s.project.id, "set.pdf", "page", [1]);
    expect(r).toMatchObject({ read: 1, invalid: 0 });
    expect(s.posts()).toBe(6);
    const crops = s.worker.calls.filter((c) => c.method === "table_crop");
    expect(crops).toHaveLength(6);
    expect((crops[0]!.params.box as { w: number }).w).toBeLessThan(W);
    // The same answer in every part: its lines once, not six times.
    const stored = s.reader.cached((await s.drawings.open(s.root, "set.pdf")).sha, 1, "page", "lm", "fake-vision")!;
    expect(stored.lines.filter((l) => l.text === "MẶT BẰNG TẦNG 2")).toHaveLength(1);
    expect(stored.fields).toMatchObject({ number: "a-201", revision: "B" });
    // Off: one image per page.
    await s.reader.setSettings(s.project.id, { tiles: false });
    expect(await s.reader.plan(s.root, s.project.id, "set.pdf", "page", [2])).not.toHaveProperty("images");
  });
});
