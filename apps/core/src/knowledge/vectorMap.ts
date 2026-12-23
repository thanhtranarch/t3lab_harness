/**
 * The vector map and query probe of a knowledge base (docs/architecture.md 8.4, "Knowledge –
 * chunks and vectors"). The knowledge worker projects the base's vectors to 2D (PCA with numpy;
 * UMAP when the user installed that extra) and finds near-duplicates, outliers and clusters.
 * Without the worker, PCA runs in the Core (pca.ts) with the same output and the same cache file.
 * Maps are cached in <data>/vecmap by a hash of the model, the chunk ids and the vectors, so a
 * map opens again without the worker; any change to the vectors gives a new hash.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { KnowledgeDocKind, VectorMap, VectorMapMethod, VectorProbe } from "@t3lab/protocol";
import type { Db } from "../db/database.js";
import type { KnowledgeWorker } from "../worker/knowledge.js";
import { KnowledgeError, modelKey, type KnowledgeService } from "./service.js";
import { normalize } from "./vectors.js";
import { coreVecmap } from "./pca.js";

/** More vectors than this are sampled (every n-th), so the map stays quick to draw. */
export const MAX_MAP_POINTS = 20_000;

interface WorkerMap {
  key: string;
  method: VectorMapMethod;
  n: number;
  dims: number;
  coords: [number, number][];
  clusters: number[];
  duplicates: [number, number, number][];
  outliers: number[];
  explained?: number[];
  mean?: number[];
  axes?: number[][];
  cached?: boolean;
  ms?: number;
  engine?: "worker" | "core";
  hintsSkipped?: boolean;
}

export interface VectorMapsOptions {
  db: Db;
  kb: KnowledgeService;
  worker: Pick<KnowledgeWorker, "request" | "hasExtra" | "status">;
  /** <data>/vecmap */
  cacheDir: string;
  maxPoints?: number;
}

interface Loaded {
  model: string;
  ids: number[];
  dims: number;
  data: Float32Array;
  key: string;
  total: number;
}

export class VectorMaps {
  constructor(private readonly opts: VectorMapsOptions) {}

  private load(kbId: string): Loaded {
    const emb = this.opts.kb.embeddingOf(kbId);
    if (!emb) throw new KnowledgeError("bad_request", "This knowledge base has no embedding model. Choose one and embed the chunks; then the map shows them.");
    const model = modelKey(emb);
    const rows = this.opts.db.prepare("SELECT chunk_id, dims, vector FROM kb_vector WHERE kb_id = ? AND model = ? ORDER BY chunk_id").all(kbId, model) as { chunk_id: number; dims: number; vector: Uint8Array }[];
    const dims = emb.dims ?? rows[0]?.dims ?? 0;
    const all = rows.filter((r) => r.dims === dims);
    if (all.length < 2) throw new KnowledgeError("bad_request", "The map needs at least 2 chunks with vectors. Press Embed and wait for the vectors.");
    const max = this.opts.maxPoints ?? MAX_MAP_POINTS;
    const step = all.length > max ? all.length / max : 1;
    const picked = step > 1 ? Array.from({ length: max }, (_, i) => all[Math.floor(i * step)]!) : all;
    const data = new Float32Array(picked.length * dims);
    picked.forEach((r, i) => data.set(new Float32Array(new Uint8Array(r.vector).buffer), i * dims));
    const ids = picked.map((r) => r.chunk_id);
    const h = createHash("sha256").update(model).update(new Uint8Array(new Int32Array(ids).buffer)).update(new Uint8Array(data.buffer));
    return { model, ids, dims, data, key: h.digest("hex").slice(0, 32), total: all.length };
  }

  private workerUp(): boolean {
    const s = this.opts.worker.status().state;
    return s === "ready" || s === "running";
  }

  private ready(): void {
    if (!this.workerUp()) throw new KnowledgeError("bad_request", "UMAP runs in the knowledge worker. Install it in Connections, Apps & MCP, Knowledge worker, or use PCA (it runs without the worker).");
  }

  private cacheFile(key: string, method: VectorMapMethod): string {
    return join(this.opts.cacheDir, `${key}-${method}.json`);
  }

  private async compute(l: Loaded, method: VectorMapMethod, signal?: AbortSignal): Promise<WorkerMap> {
    const file = this.cacheFile(l.key, method);
    if (existsSync(file)) {
      try {
        return { ...(JSON.parse(readFileSync(file, "utf8")) as WorkerMap), cached: true, ms: 0 };
      } catch {
        // computed again below
      }
    }
    // PCA without the worker: computed here and cached under the same name, so the worker reuses it later.
    if (method === "pca" && !this.workerUp()) {
      const t0 = Date.now();
      const m = coreVecmap(l.data, l.ids.length, l.dims, l.key);
      mkdirSync(this.opts.cacheDir, { recursive: true });
      writeFileSync(`${file}.part`, JSON.stringify(m));
      renameSync(`${file}.part`, file);
      return { ...m, cached: false, ms: Date.now() - t0 };
    }
    this.ready();
    if (method === "umap" && !this.opts.worker.hasExtra("umap")) throw new KnowledgeError("bad_request", "UMAP is not installed. Turn it on in Connections, Apps & MCP, Knowledge worker, or use PCA.");
    mkdirSync(this.opts.cacheDir, { recursive: true });
    const vec = join(this.opts.cacheDir, `${l.key}.f32`);
    writeFileSync(vec, new Uint8Array(l.data.buffer, l.data.byteOffset, l.data.byteLength));
    try {
      return await this.opts.worker.request<WorkerMap>("vecmap", { path: vec, n: l.ids.length, dims: l.dims, method, cache_dir: this.opts.cacheDir, key: l.key }, signal);
    } finally {
      rmSync(vec, { force: true });
    }
  }

  /** The map with its quality hints (the user's click on Map). */
  async map(kbId: string, method: VectorMapMethod = "pca", signal?: AbortSignal): Promise<VectorMap> {
    const t0 = Date.now();
    const l = this.load(kbId);
    const m = await this.compute(l, method, signal);
    const db = this.opts.db;
    type Row = { id: number; document_id: string; page: number | null; line: number | null; cell_range: string | null; heading_path: string; preview: string };
    const info = new Map<number, Row>();
    const q = db.prepare("SELECT c.id, c.document_id, c.page, c.line, c.cell_range, c.heading_path, substr(c.text, 1, 200) AS preview FROM kb_chunk c JOIN kb_document d ON d.id = c.document_id WHERE d.kb_id = ?");
    for (const r of q.all(kbId) as Row[]) info.set(r.id, r);
    const points = l.ids.flatMap((id, i) => {
      const c = info.get(id);
      if (!c) return [];
      const [x, y] = m.coords[i]!;
      return [{ chunkId: id, documentId: c.document_id, x, y, cluster: m.clusters[i] ?? 0, ...(c.page ? { page: c.page } : {}), ...(c.line ? { line: c.line } : {}), ...(c.cell_range ? { range: c.cell_range } : {}), heading: c.heading_path, preview: c.preview }];
    });
    const docs = db
      .prepare(
        `SELECT d.id, d.path, d.kind, d.chunks, (SELECT COUNT(*) FROM kb_vector v JOIN kb_chunk c ON c.id = v.chunk_id WHERE c.document_id = d.id AND v.model = ?) AS vectors
         FROM kb_document d WHERE d.kb_id = ? ORDER BY d.path`,
      )
      .all(l.model, kbId) as { id: string; path: string; kind: KnowledgeDocKind; chunks: number; vectors: number }[];
    return {
      kbId, method, key: l.key, model: l.model.split("\n")[1] ?? l.model, points, documents: docs,
      clusters: new Set(m.clusters).size,
      ...(m.explained ? { explained: m.explained } : {}),
      hints: {
        duplicates: m.duplicates.map(([a, b, s]) => ({ a: l.ids[a]!, b: l.ids[b]!, similarity: s })),
        outliers: m.outliers.map((i) => l.ids[i]!),
        noVectors: docs.filter((d) => d.chunks > 0 && d.vectors < d.chunks).map((d) => ({ documentId: d.id, path: d.path, chunks: d.chunks, vectors: d.vectors })),
      },
      ...(l.total > l.ids.length ? { sampled: { shown: l.ids.length, total: l.total } } : {}),
      cached: !!m.cached,
      engine: m.engine ?? "worker",
      ...(m.hintsSkipped ? { hintsSkipped: true } : {}),
      ms: Date.now() - t0,
    };
  }

  /**
   * Places a query on the map: embedded with the base's model, projected with the map's PCA axes
   * (here) or the fitted UMAP model (worker), with its nearest chunks and the hybrid search hits.
   */
  async probe(kbId: string, query: string, method: VectorMapMethod = "pca", k = 10, signal?: AbortSignal): Promise<VectorProbe> {
    const l = this.load(kbId);
    const m = await this.compute(l, method, signal);
    const qv = await this.opts.kb.embedQuery(kbId, query, signal);
    if (qv.length !== l.dims) throw new KnowledgeError("bad_request", `The model returned ${qv.length} numbers for the query; the map has ${l.dims}. Embed the base again.`);
    let x: number;
    let y: number;
    if (method === "pca") {
      const u = normalize(qv);
      const dot = (axis: number[]) => axis.reduce((s, a, j) => s + (u[j]! - m.mean![j]!) * a, 0);
      [x, y] = [dot(m.axes![0]!), dot(m.axes![1]!)];
    } else {
      this.ready();
      const r = await this.opts.worker.request<{ coords: [number, number][] }>("vecmap_transform", { cache_dir: this.opts.cacheDir, key: l.key, method, vectors: [qv] }, signal);
      [x, y] = r.coords[0]!;
    }
    const neighbours = this.opts.kb.vectors.search(kbId, l.model, qv, k).map((h, i) => ({ chunkId: h.chunkId, rank: i + 1, similarity: Math.round(h.similarity * 10000) / 10000 }));
    const projectId = this.opts.kb.get(kbId).projectId;
    const r = await this.opts.kb.searchHybrid(projectId, query, { kbId, limit: k, ...(signal ? { signal } : {}) });
    const hybrid = r.hits.map((h, i) => ({ chunkId: h.chunkId, rank: i + 1, score: Math.round(h.score * 100000) / 100000, match: h.match ?? "keyword", ...(h.similarity !== undefined ? { similarity: Math.round(h.similarity * 10000) / 10000 } : {}) }));
    return { query, method, key: l.key, x: Math.round(x * 100000) / 100000, y: Math.round(y * 100000) / 100000, neighbours, hybrid, ...(r.note ? { note: r.note } : {}) };
  }
}
