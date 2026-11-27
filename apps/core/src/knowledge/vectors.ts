/**
 * Vector store for knowledge chunks (docs/architecture.md 2.5). All access goes through
 * `VectorStore`, so another engine (LanceDB, sqlite-vec) can replace this one later.
 *
 * This one keeps vectors as float32 BLOBs in the app's SQLite file (table kb_vector) and
 * searches by brute-force cosine similarity over a per-base copy in memory. That is fast
 * enough below about 100k chunks per base and needs no native module in the installer.
 * Only the Core writes here.
 */
import type { Db } from "../db/database.js";

export interface VectorHit {
  chunkId: number;
  /** Cosine similarity, -1 to 1. */
  similarity: number;
}

export interface VectorStore {
  /** Adds or replaces vectors. `model` tags them, so vectors of another model are never mixed in. */
  upsert(kbId: string, model: string, items: { chunkId: number; vector: ArrayLike<number> }[]): void;
  /** Drops every vector of a knowledge base (or only those not made by `keepModel`). */
  clear(kbId: string, keepModel?: string): void;
  /** Number of vectors of a knowledge base made by `model`. */
  count(kbId: string, model: string): number;
  /** Nearest chunks by cosine similarity, best first. `allow` filters chunk ids. */
  search(kbId: string, model: string, query: ArrayLike<number>, k: number, allow?: (chunkId: number) => boolean): VectorHit[];
  /** Forget cached copies after chunks were deleted elsewhere. */
  invalidate?(kbId: string): void;
}

/** Unit-length float32 copy, so cosine similarity is a dot product. */
export function normalize(v: ArrayLike<number>): Float32Array {
  const out = new Float32Array(v.length);
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i]! * v[i]!;
  const s = n > 0 ? 1 / Math.sqrt(n) : 0;
  for (let i = 0; i < v.length; i++) out[i] = v[i]! * s;
  return out;
}

interface Loaded {
  model: string;
  dims: number;
  ids: number[];
  /** ids.length × dims, row-major, unit-length rows. */
  data: Float32Array;
}

export class SqliteVectorStore implements VectorStore {
  /** kbId → vectors in memory, dropped on every write to that base. */
  private readonly cache = new Map<string, Loaded>();

  constructor(private readonly db: Db) {}

  upsert(kbId: string, model: string, items: { chunkId: number; vector: ArrayLike<number> }[]): void {
    if (!items.length) return;
    const ins = this.db.prepare("INSERT OR REPLACE INTO kb_vector (chunk_id, kb_id, model, dims, vector) VALUES (?, ?, ?, ?, ?)");
    for (const it of items) {
      const v = normalize(it.vector);
      ins.run(it.chunkId, kbId, model, v.length, new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    }
    this.cache.delete(kbId);
  }

  clear(kbId: string, keepModel?: string): void {
    if (keepModel === undefined) this.db.prepare("DELETE FROM kb_vector WHERE kb_id = ?").run(kbId);
    else this.db.prepare("DELETE FROM kb_vector WHERE kb_id = ? AND model <> ?").run(kbId, keepModel);
    this.cache.delete(kbId);
  }

  /** Call after chunks were deleted (their vectors go with them by foreign key). */
  invalidate(kbId: string): void {
    this.cache.delete(kbId);
  }

  count(kbId: string, model: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM kb_vector WHERE kb_id = ? AND model = ?").get(kbId, model) as { n: number }).n;
  }

  private load(kbId: string, model: string, dims: number): Loaded {
    const hit = this.cache.get(kbId);
    if (hit && hit.model === model && hit.dims === dims) return hit;
    const rows = this.db.prepare("SELECT chunk_id, vector FROM kb_vector WHERE kb_id = ? AND model = ? AND dims = ? ORDER BY chunk_id").all(kbId, model, dims) as { chunk_id: number; vector: Uint8Array }[];
    const data = new Float32Array(rows.length * dims);
    const ids: number[] = [];
    rows.forEach((r, i) => {
      // Copy: the BLOB's buffer may not be aligned for a Float32Array view.
      data.set(new Float32Array(new Uint8Array(r.vector).buffer), i * dims);
      ids.push(r.chunk_id);
    });
    const loaded = { model, dims, ids, data };
    this.cache.set(kbId, loaded);
    return loaded;
  }

  search(kbId: string, model: string, query: ArrayLike<number>, k: number, allow?: (chunkId: number) => boolean): VectorHit[] {
    const q = normalize(query);
    const { ids, data, dims } = this.load(kbId, model, q.length);
    const top: VectorHit[] = [];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!;
      if (allow && !allow(id)) continue;
      let s = 0;
      const o = i * dims;
      for (let j = 0; j < dims; j++) s += data[o + j]! * q[j]!;
      if (top.length < k) {
        top.push({ chunkId: id, similarity: s });
        if (top.length === k) top.sort((a, b) => b.similarity - a.similarity);
      } else if (s > top[k - 1]!.similarity) {
        top[k - 1] = { chunkId: id, similarity: s };
        // Keep the list sorted: move the new entry up.
        for (let j = k - 1; j > 0 && top[j]!.similarity > top[j - 1]!.similarity; j--) [top[j], top[j - 1]] = [top[j - 1]!, top[j]!];
      }
    }
    return top.sort((a, b) => b.similarity - a.similarity);
  }
}

/** Reciprocal rank fusion (Cormack et al.): score = Σ 1 / (k + rank). Lists are best first; ranks start at 1. */
export function reciprocalRankFusion<T>(lists: T[][], key: (item: T) => string | number, k = 60): { key: string | number; score: number; ranks: (number | undefined)[] }[] {
  const out = new Map<string | number, { key: string | number; score: number; ranks: (number | undefined)[] }>();
  lists.forEach((list, li) => {
    list.forEach((item, i) => {
      const id = key(item);
      let e = out.get(id);
      if (!e) {
        e = { key: id, score: 0, ranks: lists.map(() => undefined) };
        out.set(id, e);
      }
      if (e.ranks[li] !== undefined) return; // first (best) place counts
      e.ranks[li] = i + 1;
      e.score += 1 / (k + i + 1);
    });
  });
  // Ties: the item with the better best rank first, then the earlier list.
  return [...out.values()].sort((a, b) => b.score - a.score || Math.min(...a.ranks.map((r) => r ?? Infinity)) - Math.min(...b.ranks.map((r) => r ?? Infinity)));
}
