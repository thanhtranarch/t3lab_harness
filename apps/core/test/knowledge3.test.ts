/**
 * Knowledge 3: rerank (a /rerank server and an LLM), score floors, numbered citations kept in
 * events, "Answer only from sources", DOCX / XLSX, web pages (local fixture only), query
 * rewrite with the glossary, and the built-in local embedding model's download.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CHUNKING, type ChatRequest, type MessageCreatedPayload, type ProviderAdapter, type StreamEvent, type ToolResultPayload } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { GROUNDED_INSTRUCTIONS, GROUNDED_PROMPT_FOR_AGENTS, NOT_FOUND_TEXT } from "../src/agents/grounded.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { LocalModels, type LocalModelManifest } from "../src/knowledge/localEmbed.js";
import { chunkDocx, chunkXlsx, colIndex, colName, docxBlocks, excelDate, isDateFormat, readDocx, readXlsx, zipEntries } from "../src/knowledge/office.js";
import { normalizeScores, parseLlmScores, parseRerankResponse } from "../src/knowledge/rerank.js";
import { BUILTIN_GLOSSARY, dedupeQueries, foldedVariant, glossaryRewrite, loadGlossary, rewriteQuery } from "../src/knowledge/rewrite.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { extractMain, fetchPage, parseRobots, robotsAllows } from "../src/knowledge/web.js";
import { Runner } from "../src/orchestrator/runner.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { KnowledgeServer } from "../src/tools/knowledge.js";
import { startFakeEmbeddings, type FakeEmbeddings } from "./fixtures/fakeEmbeddings.js";
import { makeDocx, makeXlsx, makeZip } from "./fixtures/makeOffice.js";

const FIRE = `# Fire safety

## 1 Fire walls

Fire walls between fire compartments shall have a rating of EI 60.

## 2 Doors

Doors on escape routes shall open in the direction of travel.

## 3 Services

Ducts crossing a compartment boundary need a fire damper.
`;

const VN = `# Quy định PCCC

## 1 Lối thoát nạn

Lối thoát nạn phải có chiều rộng thông thủy không nhỏ hơn 1,2 m.

## 2 Tường ngăn cháy

Tường ngăn cháy phải có giới hạn chịu lửa EI 60.
`;

function project(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "t3-kb3-"));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}

let servers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
});

/** A chat model that answers with fixed text and records what it was asked. */
function textModel(answer: (req: ChatRequest) => string) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "openai-compatible",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req);
      yield { type: "text_delta", text: answer(req) };
      yield { type: "finish", reason: "stop" };
    },
  };
  return { adapter, seen };
}

async function setup(files: Record<string, string | Buffer>, opts: { server?: FakeEmbeddings; fetchImpl?: typeof fetch; glossaryFile?: string } = {}) {
  const root = project(files);
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const p = store.createProject("Tower", "", root);
  const providers = new ProviderRegistry();
  if (opts.server) providers.add({ id: "srv", kind: "openai-compatible", label: "Fake server", credential: "none", baseUrl: opts.server.url, where: "this-pc", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: opts.server.url }));
  const kb = new KnowledgeService(db, store, new DrawingIndex(), { providers, ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}), ...(opts.glossaryFile ? { glossaryFile: opts.glossaryFile } : {}) });
  return { root, db, store, project: p, kb, providers };
}

const settings = (patch: Record<string, unknown> = {}) => ({
  rerank: { mode: "off" as "off" | "model" | "llm", model: null as { accountId: string; model: string } | null, topN: 20, minScore: 0.2 },
  helper: null as { accountId: string; model: string } | null,
  vectorCutoff: 0.75,
  rewrite: { glossary: false, llm: false },
  groundedDefault: false,
  ...patch,
});

describe("rerank", () => {
  it("reads both /rerank answer shapes and maps raw scores into 0..1", () => {
    expect(parseRerankResponse({ results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }] }, 2)).toEqual([0.1, 0.9]);
    expect(parseRerankResponse([{ index: 0, score: 0.3 }, { index: 1, score: 0.7 }], 2)).toEqual([0.3, 0.7]);
    // llama.cpp gives raw logits: a sigmoid maps them.
    const n = normalizeScores([-4, 0, 4]);
    expect(n[0]).toBeLessThan(0.05);
    expect(n[1]).toBeCloseTo(0.5);
    expect(() => parseRerankResponse({ results: [{ index: 0, relevance_score: 1 }] }, 2)).toThrow(/scored 1 of 2/);
    expect(() => parseRerankResponse({}, 1)).toThrow(/no results/);
  });

  it("strict JSON for the LLM reranker", () => {
    expect(parseLlmScores('```json\n{"scores": [0.9, 0.1]}\n```', 2)).toEqual([0.9, 0.1]);
    expect(() => parseLlmScores('{"scores": [0.9]}', 2)).toThrow(/1 scores for 2/);
    expect(() => parseLlmScores('{"scores": [9, 1]}', 2)).toThrow(/outside 0..1/);
    expect(() => parseLlmScores("The first one.", 2)).toThrow(/JSON/);
  });

  it("reranks with a /rerank server, drops passages under the floor and says who reranked", async () => {
    const server = await startFakeEmbeddings();
    servers.push(server);
    const { kb, project: p } = await setup({ "fire.md": FIRE }, { server });
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    await expect(async () => kb.setSettings(base.id, settings({ rerank: { mode: "model", model: null, topN: 20, minScore: 0.2 } }))).rejects.toThrow(/Choose a rerank model/);
    kb.setSettings(base.id, settings({ rerank: { mode: "model", model: { accountId: "srv", model: "fake-reranker" }, topN: 20, minScore: 0.5 } }));
    expect(kb.get(base.id).settings.rerank.model).toMatchObject({ label: "Fake server", where: "this-pc" });
    const r = await kb.retrieve(p.id, "escape damper ducts", { limit: 10 });
    expect(server.rerankRequests[0]).toMatchObject({ url: "/v1/rerank", body: { model: "fake-reranker", query: "escape damper ducts" } });
    expect(r.rerankedBy).toBe("fake-reranker");
    expect(r.hits[0]!.heading).toContain("3 Services");
    expect(r.hits.every((h) => h.rerankedBy === "fake-reranker" && (h.rerankScore ?? 0) >= 0.5)).toBe(true);
    expect(r.dropped.belowScore).toBeGreaterThan(0);
  });

  it("falls back to TEI's native shape (texts) at the server root", async () => {
    const server = await startFakeEmbeddings({ rerank: "tei" });
    servers.push(server);
    const a = new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: server.url });
    expect(await a.rerank!("any", "fire wall", ["fire wall EI 60", "doors"])).toEqual([1, 0]);
    expect(server.rerankRequests.map((x) => x.url)).toEqual(["/v1/rerank", "/rerank"]);
    // OpenAI and Ollama have no rerank endpoint.
    expect(new OpenAICompatibleAdapter({ kind: "openai", baseUrl: server.url }).rerank).toBeUndefined();
  });

  it("reranks with the helper chat model at background priority, short passages only; a bad answer keeps the order", async () => {
    const { kb, project: p, providers } = await setup({ "fire.md": FIRE });
    const llm = textModel((req) => {
      const n = (JSON.stringify(req.messages).match(/\[\d+\] /g) ?? []).length;
      return JSON.stringify({ scores: Array.from({ length: n }, (_, i) => (i === n - 1 ? 0.95 : 0.1)) });
    });
    providers.add({ id: "llm", kind: "openai-compatible", label: "Office GPU", credential: "none", where: "lan" }, llm.adapter);
    const priorities: string[] = [];
    const chat = providers.chat.bind(providers);
    providers.chat = (id, req, hooks) => {
      priorities.push(typeof hooks === "string" ? hooks : hooks.priority);
      return chat(id, req, hooks);
    };
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    kb.setSettings(base.id, settings({ rerank: { mode: "llm", model: null, topN: 20, minScore: 0.2 }, helper: { accountId: "llm", model: "qwen" } }));
    const r = await kb.retrieve(p.id, "fire", { limit: 10 });
    expect(priorities).toEqual(["background"]);
    expect(r.rerankedBy).toBe("qwen");
    expect(r.hits).toHaveLength(1);
    expect(r.dropped.belowScore).toBeGreaterThan(0);
    const sent = JSON.stringify(llm.seen[0]!.messages);
    expect(sent).toContain("Reply with JSON only");
    for (const m of sent.matchAll(/\[\d+\] ([^\\]*)/g)) expect(m[1]!.length).toBeLessThanOrEqual(360);

    const broken = textModel(() => "I think the second one.");
    providers.add({ id: "llm2", kind: "openai-compatible", label: "Other", credential: "none", where: "lan" }, broken.adapter);
    kb.setSettings(base.id, settings({ rerank: { mode: "llm", model: null, topN: 20, minScore: 0.2 }, helper: { accountId: "llm2", model: "x" } }));
    const r2 = await kb.retrieve(p.id, "fire", { limit: 10 });
    expect(r2.rerankedBy).toBeUndefined();
    expect(r2.hits.length).toBeGreaterThan(1);
    expect(r2.notes.join(" ")).toMatch(/Rerank with x failed/);
  });

  it("without rerank, drops meaning-only hits far below the best similarity, and reports them", async () => {
    const server = await startFakeEmbeddings();
    servers.push(server);
    const { kb, project: p } = await setup({ "fire.md": FIRE }, { server });
    const base = kb.create(p.id, "Specs", undefined, { accountId: "srv", model: "fake-embed-small" });
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    kb.setSettings(base.id, settings({ vectorCutoff: 0.9 }));
    const strict = await kb.retrieve(p.id, "blaze partition", { limit: 10 });
    kb.setSettings(base.id, settings({ vectorCutoff: 0 }));
    const all = await kb.retrieve(p.id, "blaze partition", { limit: 10 });
    expect(strict.dropped.belowCutoff).toBeGreaterThan(0);
    expect(all.dropped.belowCutoff).toBe(0);
    expect(strict.hits.length + strict.dropped.belowCutoff).toBe(all.hits.length);
    expect(strict.hits[0]!.heading).toContain("Fire walls");
  });
});

describe("query rewrite", () => {
  it("expands and shortens glossary terms, keeps diacritics, and adds a variant without them", () => {
    expect(glossaryRewrite("Yêu cầu PCCC cho nhà cao tầng", BUILTIN_GLOSSARY)).toBe("Yêu cầu phòng cháy chữa cháy cho nhà cao tầng");
    expect(glossaryRewrite("quy định phòng cháy chữa cháy", BUILTIN_GLOSSARY)).toBe("quy định PCCC");
    expect(glossaryRewrite("TCVN 2622", BUILTIN_GLOSSARY)).toBe("tiêu chuẩn Việt Nam 2622");
    expect(glossaryRewrite("lối thoát nạn", BUILTIN_GLOSSARY)).toBe("đường thoát nạn");
    expect(glossaryRewrite("door D-104", BUILTIN_GLOSSARY)).toBeUndefined();
    expect(foldedVariant("Tường ngăn cháy")).toBe("tuong ngan chay");
    expect(foldedVariant("fire wall")).toBeUndefined();
    expect(dedupeQueries(["A b", "a  B!", "c", "d", "e"])).toEqual(["A b", "c", "d"]);
  });

  it("merges the user's glossary file with the built-in one", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-gl-"));
    const f = join(dir, "knowledge-glossary.json");
    writeFileSync(f, JSON.stringify({ abbreviations: [{ abbr: "KT3", expansions: ["khu thương mại tầng 3"] }] }));
    const g = loadGlossary(f).glossary;
    expect(glossaryRewrite("KT3 PCCC", g)).toBe("khu thương mại tầng 3 phòng cháy chữa cháy");
    writeFileSync(f, "{ broken");
    expect(loadGlossary(f).error).toMatch(/knowledge-glossary\.json/);
  });

  it("asks the helper model for one more query; at most 3 queries", async () => {
    const providers = new ProviderRegistry();
    const llm = textModel(() => "\"giới hạn chịu lửa tường\"\nextra line");
    providers.add({ id: "llm", kind: "openai-compatible", label: "LLM", credential: "none", where: "this-pc" }, llm.adapter);
    const r = await rewriteQuery("Tường ngăn cháy PCCC", BUILTIN_GLOSSARY, { glossary: true, llm: { providers, ref: { accountId: "llm", model: "m", label: "LLM", where: "this-pc" } } });
    expect(r.queries).toEqual(["Tường ngăn cháy PCCC", "tường chống cháy phòng cháy chữa cháy", "giới hạn chịu lửa tường"]);
  });

  it("runs every query, fuses them and shows them in the tool result", async () => {
    const { kb, store, project: p } = await setup({ "vn.md": VN, "fire.md": FIRE });
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["vn.md", "fire.md"]);
    await kb.idle();
    kb.setSettings(base.id, settings({ rewrite: { glossary: true, llm: false } }));
    // "escape route" is only in English; the glossary adds "lối thoát nạn" (the Vietnamese spec).
    const r = await kb.retrieve(p.id, "escape route", { limit: 10 });
    expect(r.queries).toEqual(["escape route", "lối thoát nạn"]);
    expect(r.hits.map((h) => h.path)).toEqual(expect.arrayContaining(["vn.md", "fire.md"]));
    expect(new Set(r.hits.map((h) => h.chunkId)).size).toBe(r.hits.length);
    const tool = new KnowledgeServer(kb, store);
    const conv = store.createConversation("c", p.id);
    const out = await tool.call("search", { query: "escape route" }, { conversationId: conv.id, runId: "run_a", rootFolder: null });
    expect(out.text).toContain('Queries: "escape route"; "lối thoát nạn".');
    expect(out.knowledge?.queries).toEqual(["escape route", "lối thoát nạn"]);
  });
});

describe("citations", () => {
  it("numbers passages per run: a chunk keeps its number, a new run starts at 1", async () => {
    const { kb, store, project: p } = await setup({ "fire.md": FIRE });
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    const tool = new KnowledgeServer(kb, store);
    const conv = store.createConversation("c", p.id);
    const ctx = { conversationId: conv.id, runId: "run_1", rootFolder: null };
    const a = await tool.call("search", { query: "doors escape" }, ctx);
    const b = await tool.call("search", { query: "fire walls doors" }, ctx);
    const doorA = a.knowledge!.citations.find((c) => c.heading?.includes("Doors"))!;
    const doorB = b.knowledge!.citations.find((c) => c.heading?.includes("Doors"))!;
    expect(doorA.n).toBe(1);
    expect(doorB.n).toBe(1);
    expect(b.knowledge!.citations.map((c) => c.n).sort()).toEqual([1, 2, 3].slice(0, b.knowledge!.citations.length));
    expect(b.text).toMatch(/\[1\] fire\.md, line \d+, Fire safety > 2 Doors/);
    expect(b.text).toContain("Cite each fact with its marker");
    const c = await tool.call("search", { query: "fire walls" }, { ...ctx, runId: "run_2" });
    expect(c.knowledge!.citations[0]!.n).toBe(1);
  });

  it("stores the citation map in the tool.result event", async () => {
    const { kb, store, project: p } = await setup({ "fire.md": FIRE });
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    const tools = new ToolHost();
    tools.add(new KnowledgeServer(kb, store));
    const providers = new ProviderRegistry();
    let turn = 0;
    const model: ProviderAdapter = {
      kind: "openai-compatible", listModels: async () => [], healthCheck: async () => ({ ok: true }),
      async *chat(): AsyncIterable<StreamEvent> {
        if (turn++ === 0) {
          yield { type: "tool_call_start", id: "c1", name: "knowledge__search" };
          yield { type: "tool_call_end", id: "c1", args: { query: "fire walls" } };
          yield { type: "finish", reason: "tool_calls" };
        } else {
          yield { type: "text_delta", text: "Fire walls need EI 60 [1]." };
          yield { type: "finish", reason: "stop" };
        }
      },
    };
    providers.add({ id: "m", kind: "openai-compatible", label: "M", credential: "none", where: "this-pc" }, model);
    const runner = new Runner(store, new EventBus(store), providers, tools);
    const conv = store.createConversation("c", p.id);
    await runner.send({ conversationId: conv.id, accountId: "m", model: "x", text: "fire walls?" }).done;
    const res = store.events(conv.id).find((e) => e.type === "tool.result")!.payload as ToolResultPayload;
    expect(res.knowledge?.citations[0]).toMatchObject({ n: 1, path: "fire.md", kind: "text", heading: "Fire safety > 1 Fire walls" });
    expect(res.knowledge?.citations[0]!.text).toContain("EI 60");
  });
});

describe("answer only from sources", () => {
  async function groundedRun(question: string) {
    const { kb, store, project: p } = await setup({ "fire.md": FIRE });
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    const tools = new ToolHost();
    tools.add(new KnowledgeServer(kb, store));
    const providers = new ProviderRegistry();
    const m = textModel(() => "Fire walls need EI 60 [1].");
    providers.add({ id: "m", kind: "openai-compatible", label: "M", credential: "none", where: "this-pc" }, m.adapter);
    const runner = new Runner(store, new EventBus(store), providers, tools);
    const conv = store.createConversation("c", p.id);
    await runner.send({ conversationId: conv.id, accountId: "m", model: "x", text: question, grounded: true }).done;
    return { events: store.events(conv.id), seen: m.seen };
  }

  it("searches before the first model turn and puts the rules in the system instructions", async () => {
    const { events, seen } = await groundedRun("fire walls rating");
    const user = events.find((e) => e.type === "message.created")!.payload as MessageCreatedPayload;
    expect(user.grounded).toBe(true);
    const calls = events.filter((e) => e.type === "tool.call");
    expect(calls).toHaveLength(1);
    expect(events.findIndex((e) => e.type === "tool.result")).toBeLessThan(events.findIndex((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).text.includes("[1]")));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.messages[0]).toMatchObject({ role: "system" });
    expect(JSON.stringify(seen[0]!.messages[0])).toContain("Answer only from sources");
    expect(JSON.stringify(seen[0]!.messages)).toContain("[1] fire.md");
  });

  it("answers \"Not found in the sources\" without a model call when nothing is found", async () => {
    const { events, seen } = await groundedRun("zebra stripes");
    expect(seen).toHaveLength(0);
    const answer = events.filter((e) => e.type === "message.created").map((e) => (e.payload as MessageCreatedPayload).text).at(-1)!;
    expect(answer.startsWith(NOT_FOUND_TEXT)).toBe(true);
    expect(answer).toContain('"zebra stripes"');
    expect(events.at(-1)!.type).toBe("run.finished");
  });

  it("external agents get the rules as text only", () => {
    expect(GROUNDED_PROMPT_FOR_AGENTS.startsWith(GROUNDED_INSTRUCTIONS)).toBe(true);
    expect(GROUNDED_PROMPT_FOR_AGENTS).toContain("t3lab call knowledge.search");
  });
});

describe("DOCX", () => {
  const docx = makeDocx(
    [
      { style: "Title", text: "Chỉ dẫn kỹ thuật" },
      { text: "Chương 1. Quy định chung" },
      { text: "Điều 1. Phạm vi áp dụng" },
      { text: "Chỉ dẫn này áp dụng cho phần kiến trúc, kết cấu và PCCC." },
      { style: "Heading2", text: "Bảng cửa" },
      { table: [["Mã cửa", "Giới hạn chịu lửa", "Ghi chú"], ["D-101", "EI 60", "Tự đóng"], ["D-104", "EI 60", ""], ["D-201", "EI 30", "Cửa | kính"]] },
      { style: "Tieude3", text: "Ghi chú riêng" },
      { text: "Cửa D-104 phải tự đóng." },
    ],
    "Chỉ dẫn kỹ thuật – Kiến trúc",
  );

  it("reads paragraphs, heading styles, outline levels and tables", () => {
    const blocks = readDocx(docx);
    expect(blocks[0]).toEqual({ kind: "para", text: "Chỉ dẫn kỹ thuật", level: 0.5 });
    expect(blocks.find((b) => b.kind === "para" && b.text === "Ghi chú riêng")).toMatchObject({ level: 3 });
    expect(blocks.find((b) => b.kind === "table")).toMatchObject({ rows: [["Mã cửa", "Giới hạn chịu lửa", "Ghi chú"], ["D-101", "EI 60", "Tự đóng"], ["D-104", "EI 60", ""], ["D-201", "EI 30", "Cửa | kính"]] });
    // Tracked deletions are left out.
    expect(docxBlocks('<w:document><w:body><w:p><w:r><w:t>keep</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p></w:body></w:document>')).toEqual([{ kind: "para", text: "keep", level: 0 }]);
  });

  it("chunks with the heading path, the Điều / Chương rules and tables with their header", () => {
    const chunks = chunkDocx(docx, DEFAULT_CHUNKING);
    const scope = chunks.find((c) => c.text.includes("Phạm vi áp dụng"))!;
    expect(scope.heading).toBe("Chỉ dẫn kỹ thuật > Chương 1. Quy định chung > Điều 1. Phạm vi áp dụng");
    const table = chunks.find((c) => c.text.includes("| D-104 |"))!;
    expect(table.text).toContain("| Mã cửa | Giới hạn chịu lửa | Ghi chú |");
    expect(table.text).toContain("Cửa \\| kính");
    expect(table.heading).toContain("Bảng cửa");
    // A long table is cut into row groups, each with the header again.
    const big = makeDocx([{ style: "Heading1", text: "Rooms" }, { table: [["Room", "Area"], ...Array.from({ length: 300 }, (_, i) => [`Room ${i}`, `${i} m2`])] }]);
    const parts = chunkDocx(big, { ...DEFAULT_CHUNKING, maxTokens: 200 });
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.every((c) => c.text.includes("| Room | Area |"))).toBe(true);
  });

  it("is indexed and searchable like any document", async () => {
    const { kb, project: p } = await setup({ "Specs/cdkt.docx": docx });
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["Specs"]);
    await kb.idle();
    const doc = kb.get(base.id).documents[0]!;
    expect(doc).toMatchObject({ kind: "docx", status: "indexed", title: "Chỉ dẫn kỹ thuật – Kiến trúc" });
    const hit = kb.search(p.id, "D-104 EI 60")[0]!;
    expect(hit).toMatchObject({ kind: "docx", path: "Specs/cdkt.docx" });
  });

  it("refuses a broken file per document", async () => {
    const { kb, project: p } = await setup({ "bad.docx": "not a zip", "nobody.docx": makeZip({ "x.xml": "<x/>" }) });
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["bad.docx", "nobody.docx"]);
    await kb.idle();
    const docs = kb.get(base.id).documents;
    expect(docs.find((d) => d.path === "bad.docx")!.error).toMatch(/not a valid Office file/i);
    expect(docs.find((d) => d.path === "nobody.docx")!.error).toMatch(/not a Word document/);
  });

  it("reads stored (not deflated) ZIP entries", () => {
    expect(zipEntries(makeZip({ a: "x" }, true))[0]).toMatchObject({ name: "a", method: 0, size: 1 });
  });
});

describe("XLSX", () => {
  const xlsx = makeXlsx([
    { name: "Door schedule", rows: [["Mark", "Rating", "Width", "Checked"], ["D-101", "EI 60", 900, new Date(Date.UTC(2026, 10, 2))], ["D-104", "EI 60", 1000, null], ["D-201", "EI 30", 800, null]], startRow: 11 },
    { name: "Rooms", rows: [["Room", "Area"], ["Lobby", 120.5]] },
  ]);

  it("reads sheets, shared strings, numbers and dates", () => {
    const sheets = readXlsx(xlsx);
    expect(sheets.map((s) => s.name)).toEqual(["Door schedule", "Rooms"]);
    expect(sheets[0]!.rows[1]).toEqual({ n: 12, cells: ["D-101", "EI 60", "900", "2026-11-02"] });
    expect(sheets[1]!.rows[1]!.cells).toEqual(["Lobby", "120.5"]);
    expect(colIndex("AB")).toBe(27);
    expect(colName(27)).toBe("AB");
    expect(isDateFormat(14)).toBe(true);
    expect(isDateFormat(164, "dd/mm/yyyy")).toBe(true);
    expect(isDateFormat(165, "#,##0.00")).toBe(false);
    expect(isDateFormat(166, '0.0 "days"')).toBe(false);
    expect(excelDate(46328.5)).toBe("2026-11-02 12:00");
  });

  it("one chunk group per sheet, rows as Markdown tables with the header, cited as a cell range", () => {
    const chunks = chunkXlsx(xlsx, "Schedules", DEFAULT_CHUNKING);
    expect(chunks.map((c) => c.range)).toEqual(["'Door schedule'!A12:D14", "Rooms!A2:B2"]);
    expect(chunks[0]!.heading).toBe("Schedules > Door schedule");
    expect(chunks[0]!.text).toContain("| Mark | Rating | Width | Checked |");
    expect(chunks[0]!.text).toContain("| D-104 | EI 60 | 1000 |  |");
    const many = makeXlsx([{ name: "S", rows: [["A", "B"], ...Array.from({ length: 400 }, (_, i) => [`r${i}`, i])] }]);
    const groups = chunkXlsx(many, "T", { ...DEFAULT_CHUNKING, maxTokens: 150 });
    expect(groups.length).toBeGreaterThan(5);
    expect(groups.every((g) => g.text.includes("| A | B |"))).toBe(true);
    expect(groups[0]!.range).toMatch(/^S!A2:B\d+$/);
    expect(groups.at(-1)!.range).toMatch(/:B401$/);
  });

  it("hits carry the range, and the tool cites it", async () => {
    const { kb, store, project: p } = await setup({ "schedules.xlsx": xlsx });
    const base = kb.create(p.id, "Schedules");
    await kb.addSources(base.id, ["schedules.xlsx"]);
    await kb.idle();
    expect(kb.get(base.id).documents[0]).toMatchObject({ kind: "xlsx", status: "indexed", chunks: 2 });
    const hit = kb.search(p.id, "D-104")[0]!;
    expect(hit).toMatchObject({ kind: "xlsx", range: "'Door schedule'!A12:D14" });
    const out = await new KnowledgeServer(kb, store).call("search", { query: "D-104" }, { conversationId: store.createConversation("c", p.id).id, runId: "r", rootFolder: null });
    expect(out.text).toContain("[1] schedules.xlsx, 'Door schedule'!A12:D14");
    expect(out.knowledge!.citations[0]).toMatchObject({ kind: "xlsx", range: "'Door schedule'!A12:D14" });
  });
});

describe("web pages", () => {
  const ARTICLE = `<!doctype html><html><head><meta charset="utf-8"><title>Fire doors | Example Codes</title><script>var x = "<p>not text</p>";</script><style>p{}</style></head>
  <body><header class="site-header"><nav><a href="/">Home</a> <a href="/codes">Codes</a></nav></header>
  <div class="sidebar"><p>Popular: cookies, newsletters, other things that are not the article at all.</p></div>
  <main><article class="post-content"><h1>Fire doors</h1>
  <p>Fire doors on escape routes shall be self-closing, and they shall be held open only on magnetic releases linked to the alarm.</p>
  <h2>Ratings</h2><p>Doors in fire walls need the rating of the wall, for example EI 60, and doors to stairs need at least EI 30, with smoke seals.</p>
  <table><tr><th>Door</th><th>Rating</th></tr><tr><td>D-104</td><td>EI 60</td></tr></table>
  <p>Vision panels are allowed when the glass has the same rating as the door leaf &amp; frame.</p></article></main>
  <footer><p>© Example. All rights reserved. Privacy, terms, contact, sitemap and more links.</p></footer></body></html>`;

  async function site(routes: Record<string, (res: import("node:http").ServerResponse) => void>) {
    const hits: string[] = [];
    const server: Server = createServer((req, res) => {
      hits.push(req.url ?? "");
      const r = routes[req.url ?? ""];
      if (r) r(res);
      else res.writeHead(404).end("not found");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    servers.push({ close: () => new Promise<void>((r) => server.close(() => r())) });
    return { base, hits };
  }
  const html = (body: string) => (res: import("node:http").ServerResponse) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);

  it("extracts the main text: no scripts, navigation, sidebars or footers; headings and tables kept", () => {
    const { title, blocks } = extractMain(ARTICLE);
    expect(title).toBe("Fire doors | Example Codes");
    const text = blocks.map((b) => b.text).join("\n");
    expect(text).toContain("self-closing");
    expect(text).toContain("door leaf & frame");
    expect(text).not.toMatch(/Popular|rights reserved|Home|not text/);
    expect(blocks.find((b) => b.text === "Ratings")).toMatchObject({ level: 2 });
    expect(blocks.find((b) => b.table)!.text).toContain("| D-104 | EI 60 |");
  });

  it("reads robots.txt rules (longest match wins, our agent before *)", () => {
    const g = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/open\n\nUser-agent: T3LabHarness\nDisallow: /no-t3\n");
    expect(robotsAllows(g, "/private/x")).toBe(true); // our own group applies, not *
    expect(robotsAllows(g, "/no-t3/page")).toBe(false);
    const star = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$");
    expect(robotsAllows(star, "/private/x")).toBe(false);
    expect(robotsAllows(star, "/private/open/a")).toBe(true);
    expect(robotsAllows(star, "/a/b.pdf")).toBe(false);
    expect(robotsAllows(star, "/a/b.pdf?x")).toBe(true);
    expect(robotsAllows([], "/x")).toBe(true);
  });

  it("follows redirects, honours robots.txt and the size limit, http(s) only", async () => {
    const { base, hits } = await site({
      "/robots.txt": (res) => res.writeHead(200, { "content-type": "text/plain" }).end("User-agent: *\nDisallow: /secret\n"),
      "/old": (res) => res.writeHead(301, { location: "/fire-doors" }).end(),
      "/fire-doors": html(ARTICLE),
      "/secret": html(ARTICLE),
      "/big": html(`<p>${"x".repeat(3000)}</p>`),
      "/file.zip": (res) => res.writeHead(200, { "content-type": "application/zip" }).end("PK"),
    });
    const page = await fetchPage(`${base}/old`);
    expect(page.url).toBe(`${base}/fire-doors`);
    expect(page.blocks.length).toBeGreaterThan(3);
    expect(hits[0]).toBe("/robots.txt");
    await expect(fetchPage(`${base}/secret`)).rejects.toThrow(/robots\.txt/);
    expect(hits).not.toContain("/secret");
    await expect(fetchPage(`${base}/big`, { maxBytes: 1000 })).rejects.toThrow(/larger than|limit/);
    await expect(fetchPage(`${base}/file.zip`)).rejects.toThrow(/not a web page/);
    await expect(fetchPage("file:///etc/passwd")).rejects.toThrow(/Only http and https/);
    await expect(fetchPage(`${base}/missing`)).rejects.toThrow(/404/);
  });

  it("a server error on robots.txt refuses the page", async () => {
    const { base, hits } = await site({ "/robots.txt": (res) => res.writeHead(503).end(), "/p": html(ARTICLE) });
    await expect(fetchPage(`${base}/p`)).rejects.toThrow(/503/);
    expect(hits).toEqual(["/robots.txt"]);
  });

  it("is added on the user's click, stored with the address and fetch time, and refreshed on click", async () => {
    let version = 1;
    const { base, hits } = await site({
      "/robots.txt": (res) => res.writeHead(404).end(),
      "/fire-doors": (res) => html(ARTICLE.replace("EI 30", version === 1 ? "EI 30" : "EI 45"))(res),
    });
    let now = new Date("2026-11-27T09:41:00Z");
    const { db, store, project: p } = await setup({});
    const kb2 = new KnowledgeService(db, store, undefined, { now: () => now });
    const base1 = kb2.create(p.id, "Web");
    expect(hits).toEqual([]); // nothing fetched until Add
    await kb2.addUrl(base1.id, `${base}/fire-doors#ratings`);
    await kb2.idle();
    const doc = kb2.get(base1.id).documents[0]!;
    expect(doc).toMatchObject({ kind: "web", path: `${base}/fire-doors`, url: `${base}/fire-doors`, fetchedAt: "2026-11-27T09:41:00.000Z", status: "indexed", title: "Fire doors | Example Codes" });
    const hit = kb2.search(p.id, "EI 30")[0]!;
    expect(hit).toMatchObject({ kind: "web", url: `${base}/fire-doors` });
    expect(hit.heading).toContain("Ratings");
    // Re-index does not fetch and does not drop the page.
    const n = hits.length;
    await kb2.reindex(base1.id, true);
    await kb2.idle();
    expect(hits.length).toBe(n);
    expect(kb2.get(base1.id).documents).toHaveLength(1);
    version = 2;
    now = new Date("2026-11-28T08:00:00Z");
    await kb2.refreshUrl(base1.id, doc.id);
    await kb2.idle();
    expect(kb2.search(p.id, "EI 45")).toHaveLength(1);
    expect(kb2.get(base1.id).documents[0]!.fetchedAt).toBe("2026-11-28T08:00:00.000Z");
    expect(kb2.network().pages).toEqual([{ url: `${base}/fire-doors`, kbName: "Web", fetchedAt: "2026-11-28T08:00:00.000Z" }]);
    await expect(kb2.addUrl(base1.id, "ftp://example.test/x")).rejects.toThrow(/Only http and https/);
    await kb2.close();
  });
});

describe("built-in local embedding model", () => {
  it("downloads the pinned files on Install only, checks their SHA-256, then embeds through the worker", async () => {
    const files = { "onnx/model.onnx": Buffer.from("fake onnx graph"), "onnx/spm.model": Buffer.from("fake sentencepiece") };
    const manifest: LocalModelManifest = {
      model: "tiny-e5", repo: "org/tiny-e5", revision: "abc123", licence: "MIT", host: "huggingface.co", onnx: "model.onnx", spm: "spm.model", dims: 3,
      files: Object.entries(files).map(([path, b]) => ({ path, size: b.length, sha256: createHash("sha256").update(b).digest("hex") })),
    };
    const asked: string[] = [];
    let corrupt = true;
    const server: Server = createServer((req, res) => {
      asked.push(req.url ?? "");
      const m = /^\/org\/tiny-e5\/resolve\/abc123\/(.+)$/.exec(req.url ?? "");
      const body = m ? files[m[1] as keyof typeof files] : undefined;
      if (!body) return void res.writeHead(404).end();
      res.writeHead(200).end(corrupt && m![1] === "onnx/spm.model" ? Buffer.from("tampered!!!!!!!!!!") : body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    servers.push({ close: () => new Promise<void>((r) => server.close(() => r())) });
    const requests: { method: string; params: Record<string, unknown> }[] = [];
    const worker = {
      status: () => ({ state: "ready" as const }),
      request: async <T,>(method: string, params: Record<string, unknown>) => {
        requests.push({ method, params });
        return { vectors: (params.texts as string[]).map(() => [1, 0, 0]) } as T;
      },
    };
    const dir = mkdtempSync(join(tmpdir(), "t3-models-"));
    const local = new LocalModels({ dir, worker, manifest, baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
    expect(local.status()).toMatchObject({ state: "not-installed", bytes: 33, workerReady: true });
    expect(asked).toEqual([]);
    await expect(local.embed(["x"], "query")).rejects.toThrow(/not installed/);

    local.install();
    let s = await local.settled();
    expect(s.state).toBe("not-installed");
    expect(s.error).toMatch(/does not match its pinned SHA-256/);
    corrupt = false;
    local.install();
    s = await local.settled();
    expect(s.state).toBe("installed");
    expect(readFileSync(join(local.folder, "model.onnx"), "utf8")).toBe("fake onnx graph");

    // As a knowledge base's model: passages and queries get their kind, the worker adds e5's prefixes.
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const root = project({ "fire.md": FIRE });
    const p = store.createProject("T", "", root);
    const kb = new KnowledgeService(db, store, undefined, { localModels: local });
    expect((await kb.embeddingModels("builtin")).map((m) => m.id)).toEqual(["tiny-e5"]);
    const base = kb.create(p.id, "Specs", undefined, { accountId: "builtin", model: "tiny-e5" });
    expect(base.embedding).toMatchObject({ accountId: "builtin", where: "this-pc", label: "On this PC (built-in)" });
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    expect(kb.get(base.id).documents[0]!.status).toBe("embedded");
    await kb.searchHybrid(p.id, "fire walls");
    expect(requests.map((r) => [r.method, r.params.kind])).toEqual([["embed", "passage"], ["embed", "query"]]);
    expect(requests[0]!.params).toMatchObject({ model_dir: local.folder, onnx: "model.onnx", spm: "spm.model" });
    await kb.close();
  });
});
