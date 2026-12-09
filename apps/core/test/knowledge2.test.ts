import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { looksLikeEmbeddingModel, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { EMBED_BATCH, KnowledgeService } from "../src/knowledge/service.js";
import { normalize, reciprocalRankFusion, SqliteVectorStore } from "../src/knowledge/vectors.js";
import { GeminiAdapter } from "../src/providers/gemini.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { KnowledgeServer } from "../src/tools/knowledge.js";
import { fakeVector, startFakeEmbeddings, type FakeEmbeddings } from "./fixtures/fakeEmbeddings.js";

const FIRE_SPEC = `# Fire safety

## 1 Fire walls

Fire walls between fire compartments shall have a rating of EI 60.

## 2 Doors

Doors on escape routes shall open in the direction of travel.

## 3 Services

Ducts crossing a compartment boundary need a damper.
`;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("embed() in the adapters", () => {
  it("OpenAI-compatible: POST /embeddings, vectors back in input order", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return json({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] });
    }) as unknown as typeof fetch;
    const a = new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "https://api.example.test/v1/", apiKey: "sk-x", fetchImpl });
    expect(await a.embed("m-embed", ["a", "b"])).toEqual([[1, 0], [0, 1]]);
    expect(calls[0]!.url).toBe("https://api.example.test/v1/embeddings");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ model: "m-embed", input: ["a", "b"], encoding_format: "float" });
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer sk-x");
    expect(await a.embed("m-embed", [])).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("OpenAI-compatible: errors name the status and the server's message", async () => {
    const bad = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:1/v1", fetchImpl: (async () => json({ error: { message: "model not found" } }, 404)) as unknown as typeof fetch });
    await expect(bad.embed("x", ["a"])).rejects.toThrow("Embeddings failed (404): model not found");
    const short = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:1/v1", fetchImpl: (async () => json({ data: [] })) as unknown as typeof fetch });
    await expect(short.embed("chat-model", ["a"])).rejects.toThrow(/expected 1 vectors, got 0/);
    const off = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:1/v1", fetchImpl: (async () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }))) as unknown as typeof fetch });
    await expect(off.embed("x", ["a"])).rejects.toThrow("Could not reach http://127.0.0.1:1/v1: ECONNREFUSED");
  });

  it("Gemini: batchEmbedContents with one request per text, at most 100 per call; embedding models listed by method", async () => {
    const calls: { url: string; body: { requests: { model: string; content: { parts: { text: string }[] } }[] }; key: string }[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (!init?.method) {
        return json({
          models: [
            { name: "models/text-gen", supportedGenerationMethods: ["generateContent"] },
            { name: "models/some-embedding", displayName: "Some embedding", supportedGenerationMethods: ["embedContent", "batchEmbedContents"] },
          ],
        });
      }
      const body = JSON.parse(String(init.body));
      calls.push({ url, body, key: (init.headers as Record<string, string>)["x-goog-api-key"]! });
      return json({ embeddings: body.requests.map((r: { content: { parts: { text: string }[] } }) => ({ values: [r.content.parts[0]!.text.length, 1] })) });
    }) as unknown as typeof fetch;
    const g = new GeminiAdapter({ apiKey: "g-key", fetchImpl });
    expect((await g.listEmbeddingModels()).map((m) => m.id)).toEqual(["some-embedding"]);
    expect((await g.listModels()).map((m) => m.id)).toEqual(["text-gen"]);
    const texts = Array.from({ length: 150 }, (_, i) => "x".repeat(i + 1));
    const out = await g.embed("models/some-embedding", texts);
    expect(out).toHaveLength(150);
    expect(out[149]).toEqual([150, 1]);
    expect(calls.map((c) => c.body.requests.length)).toEqual([100, 50]);
    expect(calls[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/some-embedding:batchEmbedContents");
    expect(calls[0]!.body.requests[0]).toEqual({ model: "models/some-embedding", content: { parts: [{ text: "x" }] } });
    expect(calls[0]!.key).toBe("g-key");
    expect(calls[0]!.url).not.toContain("g-key");

    const denied = new GeminiAdapter({ apiKey: "bad", fetchImpl: (async () => json({ error: { code: 400, message: "API key not valid", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }, 400)) as unknown as typeof fetch });
    await expect(denied.embed("m", ["a"])).rejects.toThrow(/API key was rejected/);
  });

  it("name hints suggest embedding models without hard-coding any", () => {
    expect(["nomic-embed-text", "bge-m3", "multilingual-e5-small", "text-embedding-3-small"].every(looksLikeEmbeddingModel)).toBe(true);
    expect(["llama3.1:8b", "qwen3", "gpt-4o"].some(looksLikeEmbeddingModel)).toBe(false);
  });
});

describe("vector store", () => {
  it("stores unit vectors per model and finds the nearest chunks", () => {
    const db = openDatabase(":memory:");
    db.exec("PRAGMA foreign_keys = OFF"); // vectors without chunk rows, for this unit test
    const vs = new SqliteVectorStore(db);
    vs.upsert("kb1", "a", [
      { chunkId: 1, vector: [1, 0, 0] },
      { chunkId: 2, vector: [0, 2, 0] },
      { chunkId: 3, vector: [1, 1, 0] },
      { chunkId: 4, vector: [0, 0, -5] },
    ]);
    vs.upsert("kb1", "b", [{ chunkId: 9, vector: [1, 0, 0, 0] }]);
    expect(vs.count("kb1", "a")).toBe(4);
    const hits = vs.search("kb1", "a", [3, 0.1, 0], 3);
    expect(hits.map((h) => h.chunkId)).toEqual([1, 3, 2]);
    expect(hits[0]!.similarity).toBeCloseTo(0.9994, 3);
    // Another model's vectors never mix in, even with the same length.
    expect(vs.search("kb1", "b", [1, 0, 0, 0], 5).map((h) => h.chunkId)).toEqual([9]);
    expect(vs.search("kb1", "a", [1, 0, 0], 10, (id) => id !== 1).map((h) => h.chunkId)).toEqual([3, 2, 4]);
    // Replacing a vector drops the cached copy.
    vs.upsert("kb1", "a", [{ chunkId: 2, vector: [1, 0, 0] }]);
    expect(vs.search("kb1", "a", [1, 0, 0], 2).map((h) => h.chunkId).sort()).toEqual([1, 2]);
    vs.clear("kb1", "a");
    expect(vs.count("kb1", "b")).toBe(0);
    expect(vs.count("kb1", "a")).toBe(4);
    vs.clear("kb1");
    expect(vs.count("kb1", "a")).toBe(0);
    expect(Array.from(normalize([3, 4]))).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)]);
    expect(Array.from(normalize([0, 0]))).toEqual([0, 0]);
  });

  it("reciprocal rank fusion ranks items found by both lists first", () => {
    const fused = reciprocalRankFusion<string>([["a", "b", "c"], ["c", "d", "a"]], (x) => x);
    expect(fused.map((f) => f.key)).toEqual(["a", "c", "b", "d"]);
    expect(fused[0]!.ranks).toEqual([1, 3]);
    expect(fused[0]!.score).toBeCloseTo(1 / 61 + 1 / 63, 10);
    expect(fused.find((f) => f.key === "d")!.ranks).toEqual([undefined, 2]);
    // A duplicate in one list counts once, at its best place.
    expect(reciprocalRankFusion<string>([["a", "a"]], (x) => x)[0]!.score).toBeCloseTo(1 / 61, 10);
    // Equal scores: the better best rank wins.
    expect(reciprocalRankFusion<string>([["x", "y"], ["y", "x"]], (x) => x).map((f) => f.key)).toEqual(["x", "y"]);
  });
});

function setup(files: Record<string, string>, server: FakeEmbeddings | null) {
  const root = mkdtempSync(join(tmpdir(), "t3-kb2-"));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const project = store.createProject("Tower", "", root);
  const providers = new ProviderRegistry();
  if (server) providers.add({ id: "srv-fake", kind: "openai-compatible", label: "Fake server", credential: "none", baseUrl: server.url, where: "this-pc", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: server.url }));
  providers.add({ id: "cloudy", kind: "openai", label: "Cloud API", credential: "env", where: "cloud" }, new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "https://api.example.test/v1", fetchImpl: (async () => json({ data: [] })) as unknown as typeof fetch }));
  const kb = new KnowledgeService(db, store, new DrawingIndex(), { providers });
  return { root, db, store, project, kb, providers };
}

describe("embedding during ingestion and hybrid search", () => {
  let server: FakeEmbeddings | undefined;
  let kbs: KnowledgeService[] = [];
  afterEach(async () => {
    for (const k of kbs) await k.close();
    kbs = [];
    await server?.close();
    server = undefined;
  });

  it("keeps a base without a model keyword-only and calls no server", async () => {
    server = await startFakeEmbeddings();
    const { kb, project } = setup({ "fire.md": FIRE_SPEC }, server);
    kbs.push(kb);
    const base = kb.create(project.id, "Specs");
    expect(base.embedding).toBeNull();
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    expect(kb.get(base.id).documents[0]).toMatchObject({ status: "indexed", embedded: 0 });
    const r = await kb.searchHybrid(project.id, "fire walls");
    expect(r.hybrid).toBe(false);
    expect(r.hits[0]!.match).toBe("keyword");
    expect(server.requests).toHaveLength(0);
    expect(() => kb.embedMissing(base.id)).toThrow(/Choose an embedding model/);
  });

  it("after a one-line change embeds only the chunks whose text changed, and keeps the other vectors", async () => {
    server = await startFakeEmbeddings();
    const doc = (door: string) => `# Spec\n\n${Array.from({ length: 6 }, (_, i) => `## ${i + 1} Part ${i + 1}\n\n${i === 2 ? door : `Clause ${i + 1} text about item ${i + 1}.`}\n`).join("\n")}`;
    const { kb, project, root } = setup({ "spec.md": doc("Doors open outwards.") }, server);
    kbs.push(kb);
    const base = kb.create(project.id, "Specs", undefined, { accountId: "srv-fake", model: "fake-embed-small" });
    await kb.addSources(base.id, ["spec.md"]);
    await kb.idle();
    const first = server.requests.flatMap((r) => r.input);
    const chunkCount = kb.get(base.id).documents[0]!.chunks;
    expect(first).toHaveLength(chunkCount);
    expect(chunkCount).toBeGreaterThan(3);

    server.requests.length = 0;
    // One line changes (and the file's size with it).
    writeFileSync(join(root, "spec.md"), doc("Doors open inwards!"));
    await kb.reindex(base.id);
    await kb.idle();
    const second = server.requests.flatMap((r) => r.input);
    expect(second).toHaveLength(1);
    expect(second[0]).toContain("Doors open inwards!");
    expect(kb.get(base.id).documents[0]).toMatchObject({ status: "embedded", chunks: chunkCount, embedded: chunkCount });
    expect(kb.vectors.count(base.id, "srv-fake\nfake-embed-small")).toBe(chunkCount);

    // Nothing changed: nothing is sent.
    server.requests.length = 0;
    await kb.reindex(base.id, true);
    await kb.idle();
    expect(server.requests).toHaveLength(0);
  });

  it("embeds chunks in batches after the user chose a model, then searches by meaning", async () => {
    server = await startFakeEmbeddings();
    // Enough sections for more than one batch.
    const long = Array.from({ length: EMBED_BATCH + 5 }, (_, i) => `## ${i + 1} Section ${i + 1}\n\nClause ${i + 1} about item ${i + 1}.\n`).join("\n");
    const { kb, store, project, root } = setup({ "fire.md": FIRE_SPEC, "long.md": `# Long\n\n${long}` }, server);
    kbs.push(kb);
    expect(() => kb.create(project.id, "X", undefined, { accountId: "nope", model: "m" })).toThrow(/Unknown provider account/);
    expect((await kb.embeddingModels("srv-fake")).map((m) => m.id)).toEqual(["fake-embed-small", "fake-embed-large", "fake-chat", "fake-reranker"]);
    const base = kb.create(project.id, "Specs", undefined, { accountId: "srv-fake", model: "fake-embed-small" });
    expect(base.embedding).toEqual({ accountId: "srv-fake", model: "fake-embed-small", dims: null, where: "this-pc", label: "Fake server" });
    expect(server.requests).toHaveLength(0); // choosing a model calls nothing
    await kb.addSources(base.id, ["fire.md", "long.md"]);
    await kb.idle();
    const after = kb.get(base.id);
    expect(after.embedding!.dims).toBe(64);
    for (const d of after.documents) expect(d).toMatchObject({ status: "embedded", embedded: d.chunks });
    expect(server.requests.every((r) => r.model === "fake-embed-small" && r.input.length <= EMBED_BATCH)).toBe(true);
    expect(server.requests.length).toBeGreaterThan(2);
    // The heading path goes with the text, so a chunk knows its section.
    expect(server.requests.flatMap((r) => r.input).some((t) => t.startsWith("Fire safety > 1 Fire walls\n\n"))).toBe(true);

    // "blaze partition" shares no word with the text: keyword search finds nothing, vectors do.
    expect(kb.search(project.id, "blaze partition")).toEqual([]);
    const r = await kb.searchHybrid(project.id, "blaze partition", { limit: 3 });
    expect(r.hybrid).toBe(true);
    expect(r.hits[0]).toMatchObject({ path: "fire.md", heading: "Fire safety > 1 Fire walls", match: "vector" });
    expect(r.hits[0]!.similarity).toBeGreaterThan(0.3);
    // Words found both ways rank first; "keyword" mode skips the vectors.
    const both = await kb.searchHybrid(project.id, "fire walls EI 60");
    expect(both.hits[0]).toMatchObject({ heading: "Fire safety > 1 Fire walls", match: "both" });
    expect(both.hits[0]!.score).toBeGreaterThan(both.hits[1]!.score);
    const n = server.requests.length;
    expect((await kb.searchHybrid(project.id, "fire walls", { mode: "keyword" })).hybrid).toBe(false);
    expect(server.requests.length).toBe(n);
    // Document filter applies to vector hits too.
    expect((await kb.searchHybrid(project.id, "blaze partition", { path: "long" })).hits.every((h) => h.path === "long.md")).toBe(true);

    // The agent's tool uses hybrid search on its own.
    const tool = new KnowledgeServer(kb, store);
    const conv = store.createConversation("c", project.id);
    const out = await tool.call("search", { query: "blaze partition", max: 2 }, { conversationId: conv.id, rootFolder: root });
    expect(out.text).toContain("(keyword and meaning)");
    expect(out.text).toContain("] fire.md, line");

    // Re-index of unchanged files embeds nothing again.
    const before = server.requests.length;
    await kb.reindex(base.id);
    await kb.idle();
    expect(server.requests.length).toBe(before);
    expect(kb.get(base.id).documents.every((d) => d.status === "embedded")).toBe(true);
    // A changed file: only the chunks whose text is new are embedded.
    writeFileSync(join(root, "fire.md"), `${FIRE_SPEC}\n## 4 Stairs\n\nStairs shall be enclosed.\n`);
    await kb.reindex(base.id);
    await kb.idle();
    const fire = kb.get(base.id).documents.find((d) => d.path === "fire.md")!;
    expect(fire).toMatchObject({ status: "embedded", embedded: fire.chunks });
    const redone = server.requests.slice(before).flatMap((r) => r.input);
    expect(redone).toHaveLength(1);
    expect(redone[0]).toContain("Stairs shall be enclosed.");
  });

  it("embeds everything again when the model changes, and drops vectors when it is removed", async () => {
    server = await startFakeEmbeddings();
    const { kb, project, db } = setup({ "fire.md": FIRE_SPEC }, server);
    kbs.push(kb);
    const base = kb.create(project.id, "Specs");
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    // An existing keyword-only base: the user picks a model, and it is embedded.
    kb.setEmbedding(base.id, { accountId: "srv-fake", model: "fake-embed-small" });
    await kb.idle();
    const chunks = kb.get(base.id).documents[0]!.chunks;
    expect(kb.get(base.id).documents[0]).toMatchObject({ status: "embedded", embedded: chunks });
    // Same model again: nothing to do.
    const n = server.requests.length;
    kb.setEmbedding(base.id, { accountId: "srv-fake", model: "fake-embed-small" });
    await kb.idle();
    expect(server.requests.length).toBe(n);
    // Another model (other vector length): every chunk again.
    const changed = kb.setEmbedding(base.id, { accountId: "srv-fake", model: "fake-embed-large" });
    expect(changed.embedding).toMatchObject({ model: "fake-embed-large", dims: null });
    expect(changed.documents[0]!.embedded).toBe(0);
    await kb.idle();
    expect(server.requests.slice(n).every((r) => r.model === "fake-embed-large")).toBe(true);
    expect(kb.get(base.id)).toMatchObject({ embedding: { dims: 72 }, documents: [{ status: "embedded", embedded: chunks }] });
    expect((db.prepare("SELECT COUNT(*) AS n FROM kb_vector").get() as { n: number }).n).toBe(chunks);
    expect((await kb.searchHybrid(project.id, "blaze partition")).hits[0]!.match).toBe("vector");
    // Removed: keyword-only again.
    expect(kb.setEmbedding(base.id, null)).toMatchObject({ embedding: null, documents: [{ status: "indexed", embedded: 0 }] });
    expect((db.prepare("SELECT COUNT(*) AS n FROM kb_vector").get() as { n: number }).n).toBe(0);
    // Deleting the base removes its vectors too.
    kb.setEmbedding(base.id, { accountId: "srv-fake", model: "fake-embed-small" });
    await kb.idle();
    kb.delete(base.id);
    expect((db.prepare("SELECT COUNT(*) AS n FROM kb_vector").get() as { n: number }).n).toBe(0);
  });

  it("keeps a document keyword searchable when the model server fails, and Embed tries again", async () => {
    server = await startFakeEmbeddings();
    const { kb, project } = setup({ "fire.md": FIRE_SPEC }, server);
    kbs.push(kb);
    server.setDown(true);
    const base = kb.create(project.id, "Specs", undefined, { accountId: "srv-fake", model: "fake-embed-small" });
    await kb.addSources(base.id, ["fire.md"]);
    await kb.idle();
    expect(kb.get(base.id).documents[0]).toMatchObject({ status: "indexed", embedded: 0, embedError: expect.stringMatching(/503.*switched off/) });
    expect((await kb.searchHybrid(project.id, "fire walls")).hits[0]!.match).toBe("keyword");
    server.setDown(false);
    kb.embedMissing(base.id);
    await kb.idle();
    expect(kb.get(base.id).documents[0]).toMatchObject({ status: "embedded" });
    expect(kb.get(base.id).documents[0]!.embedError).toBeUndefined();
    // Query embedding fails: keyword hits with a note.
    server.setDown(true);
    const r = await kb.searchHybrid(project.id, "fire walls");
    expect(r).toMatchObject({ hybrid: false, note: expect.stringMatching(/Meaning search with fake-embed-small .* failed.*Keyword results only/) });
    expect(r.hits.length).toBeGreaterThan(0);
  });

  it("records where the text goes and refuses accounts without embeddings", async () => {
    const { kb, project, providers } = setup({ "fire.md": FIRE_SPEC }, null);
    kbs.push(kb);
    expect(kb.create(project.id, "Cloud", undefined, { accountId: "cloudy", model: "some-model" }).embedding).toMatchObject({ where: "cloud", label: "Cloud API" });
    const { MockAdapter } = await import("../src/providers/mock.js");
    providers.add({ id: "mock", kind: "mock", label: "Offline mock", credential: "none", where: "this-pc" }, new MockAdapter());
    expect(() => kb.create(project.id, "M", undefined, { accountId: "mock", model: "x" })).toThrow(/no embeddings endpoint/);
    await expect(kb.embeddingModels("mock")).rejects.toThrow(/no embeddings endpoint/);
  });

  it("chunk table: page, heading, tokens, embedded, with filters", async () => {
    server = await startFakeEmbeddings();
    const { kb, project } = setup({ "fire.md": FIRE_SPEC, "vn.md": "# Tường\n\n## Tường ngăn cháy\n\nGiới hạn chịu lửa EI 60.\n\n## Cửa\n\nCửa mở theo chiều thoát nạn.\n" }, server);
    kbs.push(kb);
    const base = kb.create(project.id, "Specs");
    await kb.addSources(base.id, ["fire.md", "vn.md"]);
    await kb.idle();
    const fire = kb.get(base.id).documents.find((d) => d.path === "fire.md")!;
    const all = kb.chunks(base.id, fire.id);
    expect(all.total).toBe(fire.chunks);
    expect(all.chunks[0]).toMatchObject({ ordinal: 0, page: null, line: expect.any(Number), heading: expect.any(String), tokens: expect.any(Number), embedded: false });
    expect(kb.chunks(base.id, fire.id, { text: "DAMPER" }).chunks.map((c) => c.heading)).toEqual(["Fire safety > 3 Services"]);
    expect(kb.chunks(base.id, fire.id, { limit: 1, offset: 1 })).toMatchObject({ total: fire.chunks, offset: 1, chunks: [{ ordinal: 1 }] });
    const vn = kb.get(base.id).documents.find((d) => d.path === "vn.md")!;
    expect(kb.chunks(base.id, vn.id, { text: "tuong ngan" }).total).toBe(1);
    expect(kb.chunks(base.id, vn.id, { embedded: true }).total).toBe(0);
    kb.setEmbedding(base.id, { accountId: "srv-fake", model: "fake-embed-small" });
    await kb.idle();
    expect(kb.chunks(base.id, vn.id, { embedded: true }).total).toBe(vn.chunks);
    expect(kb.chunks(base.id, vn.id, { embedded: false }).total).toBe(0);
    expect(() => kb.chunks(base.id, "doc_nope")).toThrow(/Document not found/);
  });

  it("fake vectors are deterministic and fold synonyms", () => {
    expect(fakeVector("Blaze partition")).toEqual(fakeVector("fire wall"));
  });
});

describe("knowledge 2 RPCs", () => {
  let core: Core | undefined;
  let server: FakeEmbeddings | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
    await server?.close();
    server = undefined;
  });

  it("chooses a model from a custom server, embeds, searches hybrid and pages chunks; the CLI token cannot", async () => {
    server = await startFakeEmbeddings();
    const root = mkdtempSync(join(tmpdir(), "t3-kb2rpc-"));
    writeFileSync(join(root, "fire.md"), FIRE_SPEC);
    const { ToolHost } = await import("../src/tools/host.js");
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", providers: new ProviderRegistry(), tools: new ToolHost() });
    const rpc = async (token: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${core!.port}/ws?token=${token}`);
      await new Promise((r) => ws.once("open", r));
      let id = 0;
      const call = <T>(method: string, params: unknown = {}) =>
        new Promise<T>((resolve, reject) => {
          const my = ++id;
          const on = (d: WebSocket.RawData) => {
            const m = JSON.parse(String(d)) as ServerMessage;
            if (!("id" in m) || m.id !== my) return;
            ws.off("message", on);
            "error" in m ? reject(new Error(m.error.message)) : resolve(m.result as T);
          };
          ws.on("message", on);
          ws.send(JSON.stringify({ id: my, method, params }));
        });
      return { ws, call };
    };
    const ui = await rpc("ui");
    const [proj] = await ui.call<{ id: string }[]>("project.list");
    await ui.call("project.update", { id: proj!.id, rootFolder: root });
    const account = await ui.call<{ id: string }>("provider.addServer", { label: "Fake embeddings", baseUrl: server.url });
    expect((await ui.call<{ id: string }[]>("knowledge.embeddingModels", { accountId: account.id })).map((m) => m.id)).toContain("fake-embed-small");
    const base = await ui.call<{ id: string; embedding: { where: string } }>("knowledge.create", { projectId: proj!.id, name: "Specs", embedding: { accountId: account.id, model: "fake-embed-small" } });
    expect(base.embedding.where).toBe("this-pc");
    await ui.call("knowledge.addSources", { kbId: base.id, paths: ["fire.md"] });
    let docs: { id: string; status: string; chunks: number; embedded: number }[] = [];
    for (let i = 0; i < 200; i++) {
      docs = (await ui.call<{ documents: typeof docs }[]>("knowledge.list", { projectId: proj!.id }))[0]!.documents;
      if (docs[0]?.status === "embedded") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(docs[0]).toMatchObject({ status: "embedded" });
    expect(docs[0]!.embedded).toBe(docs[0]!.chunks);
    const hits = await ui.call<{ match: string; heading: string }[]>("knowledge.search", { projectId: proj!.id, query: "blaze partition", limit: 2 });
    expect(hits[0]).toMatchObject({ match: "vector", heading: "Fire safety > 1 Fire walls" });
    expect(await ui.call("knowledge.search", { projectId: proj!.id, query: "blaze partition", mode: "keyword" })).toEqual([]);
    const page = await ui.call<{ total: number; chunks: { embedded: boolean }[] }>("knowledge.chunks", { kbId: base.id, documentId: docs[0]!.id, limit: 2 });
    expect(page.total).toBe(docs[0]!.chunks);
    expect(page.chunks).toHaveLength(2);
    expect(page.chunks.every((c) => c.embedded)).toBe(true);
    await expect(ui.call("knowledge.setEmbedding", { kbId: base.id, embedding: { accountId: "nope", model: "x" } })).rejects.toThrow(/Unknown provider account/);
    expect(await ui.call("knowledge.embed", { kbId: base.id })).toMatchObject({ id: base.id });

    const cli = await rpc("cli");
    for (const m of ["knowledge.setEmbedding", "knowledge.embed", "knowledge.chunks", "knowledge.embeddingModels"])
      await expect(cli.call(m, { kbId: base.id, documentId: docs[0]!.id, accountId: account.id, embedding: null })).rejects.toThrow(/CLI token cannot/);
    ui.ws.close();
    cli.ws.close();
  });
});
