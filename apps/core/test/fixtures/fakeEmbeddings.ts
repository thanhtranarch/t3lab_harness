// A fake OpenAI-compatible server for tests and demos: GET /v1/models and POST /v1/embeddings.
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

export interface FakeEmbeddings {
  /** Base URL with /v1. */
  url: string;
  requests: { model: string; input: string[] }[];
  setDown(v: boolean): void;
  close(): Promise<void>;
}

/** Starts the server. `models` is what GET /v1/models lists. */
export async function startFakeEmbeddings({ port = 0, models = ["fake-embed-small", "fake-embed-large", "fake-chat"], delayMs = 0 } = {}): Promise<FakeEmbeddings> {
  const requests: FakeEmbeddings["requests"] = [];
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
      send(404, { error: { message: "not found" } });
    });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}/v1`,
    requests,
    setDown: (v: boolean) => {
      down = v;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("fixtures/fakeEmbeddings.ts")) {
  const s = await startFakeEmbeddings({ port: Number(process.argv[2] ?? 0), delayMs: Number(process.env.FAKE_DELAY_MS ?? 0) });
  console.log(`fake embeddings server on ${s.url}`);
}
