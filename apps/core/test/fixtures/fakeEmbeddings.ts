// A fake OpenAI-compatible server for tests and demos: GET /v1/models, POST /v1/embeddings and
// POST /v1/rerank (Jina / Cohere v2 / vLLM shape; or TEI's native POST /rerank with `texts`).
// Vectors are deterministic bags of words hashed into 64 dimensions, with a few synonyms
// folded together ("blaze" counts as "fire", "partition" as "wall"), so a query in other
// words still finds the chunk by meaning while keyword search does not.
// Run alone: npx tsx test/fixtures/fakeEmbeddings.ts [port]
import { createServer } from "node:http";

export const DIMS = 64;
const SYNONYMS: Record<string, string> = { blaze: "fire", flames: "fire", partition: "wall", partitions: "wall", walls: "wall", barrier: "wall", door: "door", doors: "door", exit: "door", ducts: "duct", pipe: "duct", pipes: "duct" };

function hash(w: string): number {
  let h = 2166136261;
  for (const c of w) h = Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0;
  return h % DIMS;
}

export function fakeVector(text: string): number[] {
  const v: number[] = new Array(DIMS).fill(0);
  const words = text.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").match(/[a-z0-9]+/g) ?? [];
  for (const raw of words) v[hash(SYNONYMS[raw] ?? raw)]! += 1;
  // A small constant keeps empty texts from being all zeros.
  v[0]! += 0.01;
  return v;
}

/** Rerank score: share of the query's words (with the synonyms) found in the document, 0..1. */
export function fakeRelevance(query: string, doc: string): number {
  const words = (t: string) => (t.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").match(/[a-z0-9]+/g) ?? []).map((w) => SYNONYMS[w] ?? w);
  const q = [...new Set(words(query))];
  const d = new Set(words(doc));
  return q.length ? Math.round((q.filter((w) => d.has(w)).length / q.length) * 1000) / 1000 : 0;
}

export interface FakeEmbeddings {
  /** Base URL with /v1. */
  url: string;
  requests: { model: string; input: string[] }[];
  rerankRequests: { url: string; body: Record<string, unknown> }[];
  setDown(v: boolean): void;
  close(): Promise<void>;
}

/** Starts the server. `models` is what GET /v1/models lists. */
export async function startFakeEmbeddings({ port = 0, models = ["fake-embed-small", "fake-embed-large", "fake-chat", "fake-reranker"], delayMs = 0, rerank = "jina" as "jina" | "tei" | "none" } = {}): Promise<FakeEmbeddings> {
  const requests: FakeEmbeddings["requests"] = [];
  const rerankRequests: FakeEmbeddings["rerankRequests"] = [];
  let down = false;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", async () => {
      const send = (status: number, obj: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      if (down) return send(503, { error: { message: "server is switched off" } });
      if (req.method === "GET" && req.url === "/v1/models") return send(200, { object: "list", data: models.map((id) => ({ id, object: "model" })) });
      if (req.method === "POST" && req.url === "/v1/embeddings") {
        const q = JSON.parse(body || "{}") as { model: string; input: string | string[] };
        const input = Array.isArray(q.input) ? q.input : [q.input];
        requests.push({ model: q.model, input });
        if (!models.includes(q.model)) return send(404, { error: { message: `model ${q.model} not found` } });
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        // Length differs per model, like real models; data comes back in reverse to test the index order.
        const extra = q.model.includes("large") ? 8 : 0;
        const data = input.map((t, index) => ({ object: "embedding", index, embedding: [...fakeVector(String(t)), ...new Array(extra).fill(0.5)] })).reverse();
        return send(200, { object: "list", model: q.model, data });
      }
      if (req.method === "POST" && (req.url === "/v1/rerank" || req.url === "/rerank")) {
        const q = JSON.parse(body || "{}") as { model?: string; query: string; documents?: string[]; texts?: string[] };
        rerankRequests.push({ url: req.url, body: q });
        if (rerank === "none") return send(404, { error: { message: "not found" } });
        if (rerank === "tei") {
          // TEI: only /rerank at the root, with `texts`; it refuses `documents` with 422.
          if (req.url !== "/rerank") return send(404, { error: "not found" });
          if (!q.texts) return send(422, { error: "Failed to deserialize the JSON body: missing field `texts`", error_type: "validation" });
          return send(200, q.texts.map((t, index) => ({ index, score: fakeRelevance(q.query, t) })).sort((a, b) => b.score - a.score));
        }
        const docs = q.documents ?? [];
        const results = docs.map((t, index) => ({ index, relevance_score: fakeRelevance(q.query, t) })).sort((a, b) => b.relevance_score - a.relevance_score);
        return send(200, { model: q.model, usage: { total_tokens: 1 }, results });
      }
      send(404, { error: { message: "not found" } });
    });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}/v1`,
    requests,
    rerankRequests,
    setDown: (v: boolean) => {
      down = v;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("fixtures/fakeEmbeddings.ts")) {
  const s = await startFakeEmbeddings({ port: Number(process.argv[2] ?? 0), delayMs: Number(process.env.FAKE_DELAY_MS ?? 0), rerank: (process.env.FAKE_RERANK as "jina" | "tei" | "none" | undefined) ?? "jina" });
  console.log(`fake embeddings server on ${s.url}`);
}
