/**
 * Knowledge bases of a project (docs/architecture.md 8, steps 10 and 11):
 * PDFs with a text layer and text files from the project folder, read in the
 * background, chunked (chunk.ts) and indexed for keyword search with SQLite FTS5.
 * A file whose content hash did not change is not read again.
 * When the user chose an embedding model for the base, chunks also get vectors
 * (vectors.ts) and search is hybrid: keyword + vector, merged by reciprocal rank fusion.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import {
  DEFAULT_CHUNKING,
  KNOWLEDGE_TEXT_EXTENSIONS,
  type ChunkSettings,
  type KnowledgeBase,
  type KnowledgeChunk,
  type KnowledgeChunkPage,
  type KnowledgeDocKind,
  type KnowledgeDocStatus,
  type KnowledgeDocument,
  type KnowledgeEmbedding,
  type KnowledgeFile,
  type KnowledgeHit,
  type ModelInfo,
  type SheetBox,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Store } from "../bus/store.js";
import type { Db } from "../db/database.js";
import { MAX_PDF_BYTES, type DrawingIndex } from "../drawings/index.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { readPdfText } from "../drawings/pdf.js";
import { fold, pageTextSource, type OutlineEntry, type PageText } from "../drawings/sheets.js";
import { insideRoot } from "../tools/files.js";
import { chunkPdf, chunkText, documentTitle, ftsQuery, matchBox, matchLine, matchRanges, snippet, type Chunk, type ChunkLine } from "./chunk.js";
import { reciprocalRankFusion, SqliteVectorStore, type VectorStore } from "./vectors.js";

/** Larger text files are refused (they are logs or data dumps, not documents). */
export const MAX_TEXT_BYTES = 20 * 1024 * 1024;
const MAX_FILES_PER_KB = 5000;
const MAX_LISTED = 2000;
/** Chunks per embeddings request. */
export const EMBED_BATCH = 32;
/** Candidates from each search before fusion (8.3). */
const CANDIDATES = 30;
/** Characters of a chunk sent to the embedding model (chunks are at most about 3,200). */
const EMBED_CHARS = 6000;

/** Tag of the vectors of one model; vectors of two models never mix. */
export const modelKey = (e: Pick<KnowledgeEmbedding, "accountId" | "model">) => `${e.accountId}\n${e.model}`;

const slash = (p: string) => p.split(sep).join("/");
export function kindOf(path: string): KnowledgeDocKind | undefined {
  const p = path.toLowerCase();
  if (p.endsWith(".pdf")) return "pdf";
  return KNOWLEDGE_TEXT_EXTENSIONS.some((e) => p.endsWith(e)) ? "text" : undefined;
}

interface KbRow { id: string; project_id: string; name: string; sources_json: string; excluded_json: string; chunking_json: string; created_at: string; embedding_json: string | null }
interface DocRow {
  id: string; kb_id: string; path: string; kind: KnowledgeDocKind; title: string; sha256: string | null; size: number; mtime_ms: number;
  status: KnowledgeDocStatus; pages: number | null; chunks: number; scanned_pages: number; error: string | null; indexed_at: string | null; embed_error: string | null;
}
interface HitRow {
  id: number; document_id: string; page: number | null; line: number | null; heading_path: string; text: string; lines_json: string | null; bbox_json: string | null;
  path: string; title: string; kind: KnowledgeDocKind; kb_id: string; kb_name: string; score: number;
}

const toDoc = (r: DocRow, embedded: number): KnowledgeDocument => ({
  id: r.id, kbId: r.kb_id, path: r.path, ...(r.title ? { title: r.title } : {}), kind: r.kind, status: r.status, pages: r.pages, chunks: r.chunks, scannedPages: r.scanned_pages, size: r.size,
  ...(r.error ? { error: r.error } : {}), indexedAt: r.indexed_at, embedded, ...(r.embed_error ? { embedError: r.embed_error } : {}),
});
const embeddingOf = (r: KbRow): KnowledgeEmbedding | null => (r.embedding_json ? (JSON.parse(r.embedding_json) as KnowledgeEmbedding) : null);

export interface SearchOptions {
  kbId?: string;
  limit?: number;
  /** Only documents whose path contains this text. */
  path?: string;
}

export interface HybridOptions extends SearchOptions {
  /** "keyword" skips the vector search. Default "hybrid". */
  mode?: "hybrid" | "keyword";
  signal?: AbortSignal;
}

export interface HybridResult {
  hits: KnowledgeHit[];
  /** True when vectors took part. */
  hybrid: boolean;
  /** Why the vector search was left out (for example the model server is off). */
  note?: string;
}

export interface KnowledgeServiceOptions {
  /** Where embedding models come from. Without it every base is keyword-only. */
  providers?: ProviderRegistry;
  vectors?: VectorStore;
  now?: () => Date;
}

export class KnowledgeError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

export class KnowledgeService {
  /** Document id → read even if unchanged. */
  private readonly queue = new Map<string, boolean>();
  /** Documents whose chunks need vectors. Read jobs go first. */
  private readonly embedQueue = new Set<string>();
  private running: Promise<void> | undefined;
  private closed = false;
  private readonly abort = new AbortController();
  private readonly providers: ProviderRegistry | undefined;
  readonly vectors: VectorStore;
  private readonly now: () => Date;

  constructor(
    private readonly db: Db,
    private readonly store: Store,
    private readonly drawings?: DrawingIndex,
    opts: KnowledgeServiceOptions = {},
  ) {
    this.providers = opts.providers;
    this.vectors = opts.vectors ?? new SqliteVectorStore(db);
    this.now = opts.now ?? (() => new Date());
    // Nothing is embedding at start: the queue lives in memory. The user presses Embed to go on.
    db.prepare("UPDATE kb_document SET status = 'indexed' WHERE status = 'embedding'").run();
  }

  /* ── Knowledge bases ── */

  private kbRow(id: string): KbRow {
    const r = this.db.prepare("SELECT * FROM kb WHERE id = ?").get(id) as KbRow | undefined;
    if (!r) throw new KnowledgeError("not_found", "Knowledge base not found");
    return r;
  }

  private toKb(r: KbRow): KnowledgeBase {
    const docs = this.db.prepare("SELECT * FROM kb_document WHERE kb_id = ? ORDER BY path").all(r.id) as unknown as DocRow[];
    const embedding = embeddingOf(r);
    const counts = new Map<string, number>();
    if (embedding) {
      const rows = this.db
        .prepare("SELECT c.document_id AS d, COUNT(*) AS n FROM kb_vector v JOIN kb_chunk c ON c.id = v.chunk_id WHERE v.kb_id = ? AND v.model = ? GROUP BY c.document_id")
        .all(r.id, modelKey(embedding)) as { d: string; n: number }[];
      for (const x of rows) counts.set(x.d, x.n);
    }
    return {
      id: r.id, projectId: r.project_id, name: r.name, createdAt: r.created_at, sources: JSON.parse(r.sources_json), chunking: JSON.parse(r.chunking_json),
      embedding, documents: docs.map((d) => toDoc(d, counts.get(d.id) ?? 0)),
    };
  }

  get(id: string): KnowledgeBase {
    return this.toKb(this.kbRow(id));
  }

  list(projectId: string): KnowledgeBase[] {
    return (this.db.prepare("SELECT * FROM kb WHERE project_id = ? ORDER BY created_at").all(projectId) as unknown as KbRow[]).map((r) => this.toKb(r));
  }

  create(projectId: string, name: string, chunking: ChunkSettings = DEFAULT_CHUNKING, embedding?: { accountId: string; model: string }): KnowledgeBase {
    if (!this.store.getProject(projectId)) throw new KnowledgeError("not_found", "Project not found");
    const emb = embedding ? this.embeddingFor(embedding) : null;
    const id = `kb_${ulid()}`;
    this.db
      .prepare("INSERT INTO kb (id, project_id, name, chunking_json, created_at, embedding_json) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, projectId, name.trim(), JSON.stringify(chunking), this.now().toISOString(), emb ? JSON.stringify(emb) : null);
    return this.get(id);
  }

  /* ── Embedding model (2.6) ── */

  /** Checks the account can embed and records where the text goes. Calls nothing. */
  private embeddingFor(e: { accountId: string; model: string }): KnowledgeEmbedding {
    const account = this.providers?.account(e.accountId);
    const adapter = this.providers?.get(e.accountId);
    if (!account || !adapter) throw new KnowledgeError("bad_request", `Unknown provider account: ${e.accountId}`);
    if (!adapter.embed) throw new KnowledgeError("bad_request", `${account.label} has no embeddings endpoint. Choose a local server (Ollama, LM Studio, a custom server), OpenAI or Gemini.`);
    const model = e.model.trim();
    if (!model) throw new KnowledgeError("bad_request", "Choose an embedding model");
    return { accountId: account.id, model, dims: null, where: account.where ?? "cloud", label: account.label };
  }

  /** Models of an account that can be used for embeddings, from the provider (a network call, on the user's request). */
  async embeddingModels(accountId: string): Promise<ModelInfo[]> {
    const account = this.providers?.account(accountId);
    const adapter = this.providers?.get(accountId);
    if (!account || !adapter) throw new KnowledgeError("not_found", `Unknown provider account: ${accountId}`);
    if (!adapter.embed) throw new KnowledgeError("bad_request", `${account.label} has no embeddings endpoint`);
    try {
      return adapter.listEmbeddingModels ? await adapter.listEmbeddingModels() : await adapter.listModels();
    } catch (err) {
      throw new KnowledgeError("bad_request", err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * Sets the embedding model (a user action). Another model drops every vector and embeds all
   * chunks again in the background; null makes the base keyword-only.
   */
  setEmbedding(kbId: string, embedding: { accountId: string; model: string } | null): KnowledgeBase {
    const kb = this.kbRow(kbId);
    const cur = embeddingOf(kb);
    const next = embedding ? this.embeddingFor(embedding) : null;
    if (next && cur && modelKey(next) === modelKey(cur)) return this.embedMissing(kbId);
    this.tx(() => {
      this.vectors.clear(kbId);
      this.db.prepare("UPDATE kb SET embedding_json = ? WHERE id = ?").run(next ? JSON.stringify(next) : null, kbId);
      this.db.prepare("UPDATE kb_document SET embed_error = NULL, status = CASE WHEN status IN ('embedding', 'embedded') THEN 'indexed' ELSE status END WHERE kb_id = ?").run(kbId);
    });
    for (const d of this.db.prepare("SELECT id FROM kb_document WHERE kb_id = ?").all(kbId) as { id: string }[]) this.embedQueue.delete(d.id);
    return next ? this.embedMissing(kbId) : this.get(kbId);
  }

  /** Queues every read document that has chunks without a vector (a user action: Embed, or after choosing a model). */
  embedMissing(kbId: string): KnowledgeBase {
    const kb = this.kbRow(kbId);
    if (!embeddingOf(kb)) throw new KnowledgeError("bad_request", "Choose an embedding model for this knowledge base first");
    const docs = this.db.prepare("SELECT id FROM kb_document WHERE kb_id = ? AND indexed_at IS NOT NULL AND error IS NULL AND status NOT IN ('queued', 'parsing', 'embedding')").all(kbId) as { id: string }[];
    this.db.prepare("UPDATE kb_document SET embed_error = NULL WHERE kb_id = ?").run(kbId);
    for (const d of docs) this.afterIndex(d.id);
    this.kick();
    return this.get(kbId);
  }

  /** After a document was read (or found unchanged): embed what is missing, or mark it done. */
  private afterIndex(docId: string): void {
    const d = this.db.prepare("SELECT kb_id FROM kb_document WHERE id = ?").get(docId) as { kb_id: string } | undefined;
    if (!d) return;
    const emb = embeddingOf(this.kbRow(d.kb_id));
    if (!emb) return this.setStatus(docId, "indexed");
    if (!this.missingVectors(docId, emb, 1).length) return this.setStatus(docId, "embedded");
    this.setStatus(docId, "embedding");
    this.embedQueue.add(docId);
  }

  private missingVectors(docId: string, emb: KnowledgeEmbedding, limit: number): { id: number; text: string; heading_path: string }[] {
    return this.db
      .prepare(
        `SELECT c.id, c.text, c.heading_path FROM kb_chunk c LEFT JOIN kb_vector v ON v.chunk_id = c.id AND v.model = ?
         WHERE c.document_id = ? AND v.chunk_id IS NULL ORDER BY c.ordinal LIMIT ?`,
      )
      .all(modelKey(emb), docId, limit) as { id: number; text: string; heading_path: string }[];
  }

  /** Embeds the chunks of one document that have no vector, in batches. Errors leave it keyword searchable. */
  private async embedDoc(docId: string): Promise<void> {
    const d = this.db.prepare("SELECT kb_id FROM kb_document WHERE id = ?").get(docId) as { kb_id: string } | undefined;
    if (!d) return;
    const emb = embeddingOf(this.kbRow(d.kb_id));
    if (!emb) return this.setStatus(docId, "indexed");
    const key = modelKey(emb);
    const adapter = this.providers?.get(emb.accountId);
    try {
      if (!adapter?.embed) throw new Error(`The model account "${emb.label}" is not available. Add it again in Connections, then press Embed.`);
      this.setStatus(docId, "embedding");
      for (;;) {
        if (this.closed) return;
        const batch = this.missingVectors(docId, emb, EMBED_BATCH);
        if (!batch.length) break;
        const texts = batch.map((c) => (c.heading_path ? `${c.heading_path}\n\n${c.text}` : c.text).slice(0, EMBED_CHARS));
        const vecs = await adapter.embed(emb.model, texts, this.abort.signal);
        if (vecs.length !== batch.length) throw new Error(`The model returned ${vecs.length} vectors for ${batch.length} chunks`);
        // The model may have changed, or the document been removed, while we waited.
        const now = this.db.prepare("SELECT k.embedding_json FROM kb_document d JOIN kb k ON k.id = d.kb_id WHERE d.id = ?").get(docId) as { embedding_json: string | null } | undefined;
        const cur = now?.embedding_json ? (JSON.parse(now.embedding_json) as KnowledgeEmbedding) : null;
        if (!cur || modelKey(cur) !== key) return;
        const dims = vecs[0]!.length;
        if (vecs.some((v) => v.length !== dims)) throw new Error("The model returned vectors of different lengths");
        if (cur.dims !== null && cur.dims !== dims) throw new Error(`The model returned ${dims} numbers per vector, earlier ${cur.dims}. Choose the model again to embed everything anew.`);
        // Chunks may have been replaced while we waited: store only those that still exist.
        const alive = new Set((this.db.prepare(`SELECT id FROM kb_chunk WHERE document_id = ?`).all(docId) as { id: number }[]).map((r) => r.id));
        this.tx(() => {
          if (cur.dims === null) this.db.prepare("UPDATE kb SET embedding_json = ? WHERE id = ?").run(JSON.stringify({ ...cur, dims }), d.kb_id);
          this.vectors.upsert(d.kb_id, key, batch.flatMap((c, i) => (alive.has(c.id) ? [{ chunkId: c.id, vector: vecs[i]! }] : [])));
        });
        await new Promise((r) => setImmediate(r));
      }
      this.db.prepare("UPDATE kb_document SET status = 'embedded', embed_error = NULL WHERE id = ? AND status = 'embedding'").run(docId);
    } catch (err) {
      if (this.closed) return;
      this.db.prepare("UPDATE kb_document SET status = 'indexed', embed_error = ? WHERE id = ? AND status = 'embedding'").run(err instanceof Error ? err.message : String(err), docId);
    }
  }

  delete(id: string): boolean {
    this.kbRow(id);
    this.tx(() => {
      for (const d of this.db.prepare("SELECT id FROM kb_document WHERE kb_id = ?").all(id) as { id: string }[]) this.dropDoc(d.id);
      this.db.prepare("DELETE FROM kb WHERE id = ?").run(id);
    });
    return true;
  }

  private root(projectId: string): string {
    const p = this.store.getProject(projectId);
    if (!p) throw new KnowledgeError("not_found", "Project not found");
    if (!p.rootFolder) throw new KnowledgeError("bad_request", "The project has no folder. Set one in the project settings.");
    return p.rootFolder;
  }

  /** Path relative to the project folder, with forward slashes ("." for the folder itself). */
  private rel(root: string, p: string): string {
    const abs = insideRoot(root, p.replace(/\\/g, "/"));
    return slash(relative(resolve(root), abs)) || ".";
  }

  /** Files and folders of the project folder that a knowledge base can read. */
  async files(projectId: string): Promise<KnowledgeFile[]> {
    const root = resolve(this.root(projectId));
    const out: KnowledgeFile[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (out.length >= MAX_LISTED || depth > 10) return;
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.name.startsWith(".") || e.name === "node_modules") continue;
        const full = join(dir, e.name);
        const path = slash(relative(root, full));
        if (e.isDirectory()) {
          out.push({ path, kind: "folder" });
          await walk(full, depth + 1);
        } else if (e.isFile() && kindOf(e.name)) {
          const s = await stat(full).catch(() => undefined);
          out.push({ path, kind: kindOf(e.name)!, ...(s ? { size: s.size } : {}) });
        }
        if (out.length >= MAX_LISTED) return;
      }
    };
    await walk(root, 0);
    return out;
  }

  /** Adds files or folders and reads them in the background. */
  async addSources(kbId: string, paths: string[]): Promise<KnowledgeBase> {
    const kb = this.kbRow(kbId);
    const root = this.root(kb.project_id);
    const sources = new Set<string>(JSON.parse(kb.sources_json));
    let excluded: string[] = JSON.parse(kb.excluded_json);
    for (const p of paths) {
      let rel: string;
      try {
        rel = this.rel(root, p);
      } catch (err) {
        throw new KnowledgeError("bad_request", err instanceof Error ? err.message : String(err));
      }
      const s = await stat(insideRoot(root, rel)).catch(() => undefined);
      if (!s) throw new KnowledgeError("bad_request", `Not found in the project folder: ${p}`);
      if (s.isFile() && !kindOf(rel)) throw new KnowledgeError("bad_request", `${p} is not a PDF or a text file`);
      sources.add(rel);
      excluded = excluded.filter((x) => x !== rel && !(rel === "." || x.startsWith(`${rel}/`)));
    }
    this.db.prepare("UPDATE kb SET sources_json = ?, excluded_json = ? WHERE id = ?").run(JSON.stringify([...sources].sort()), JSON.stringify(excluded), kbId);
    return this.reindex(kbId, false);
  }

  /** Reads the sources again: new and changed files are queued, gone ones removed. */
  async reindex(kbId: string, force = false): Promise<KnowledgeBase> {
    const kb = this.kbRow(kbId);
    const root = resolve(this.root(kb.project_id));
    const excluded = new Set<string>(JSON.parse(kb.excluded_json));
    const found = new Map<string, KnowledgeDocKind>();
    const walk = async (abs: string, depth: number): Promise<void> => {
      if (found.size >= MAX_FILES_PER_KB || depth > 12) return;
      const s = await stat(abs).catch(() => undefined);
      if (!s) return;
      const rel = slash(relative(root, abs)) || ".";
      if (excluded.has(rel)) return;
      if (s.isFile()) {
        const k = kindOf(rel);
        if (k) found.set(rel, k);
        return;
      }
      if (!s.isDirectory()) return;
      for (const e of await readdir(abs, { withFileTypes: true }).catch(() => [])) {
        if (e.name.startsWith(".") || e.name === "node_modules") continue;
        await walk(join(abs, e.name), depth + 1);
      }
    };
    for (const src of JSON.parse(kb.sources_json) as string[]) await walk(insideRoot(root, src), 0);

    const docs = this.db.prepare("SELECT * FROM kb_document WHERE kb_id = ?").all(kbId) as unknown as DocRow[];
    this.tx(() => {
      for (const d of docs) if (!found.has(d.path)) this.dropDoc(d.id);
      const have = new Set(docs.map((d) => d.path));
      const add = this.db.prepare("INSERT INTO kb_document (id, kb_id, path, kind, title, status) VALUES (?, ?, ?, ?, ?, 'queued')");
      for (const [path, kind] of found) {
        if (have.has(path)) continue;
        const id = `doc_${ulid()}`;
        add.run(id, kbId, path, kind, documentTitle(path));
        this.queue.set(id, force);
      }
      for (const d of docs) {
        if (!found.has(d.path)) continue;
        this.db.prepare("UPDATE kb_document SET status = 'queued' WHERE id = ?").run(d.id);
        this.queue.set(d.id, force || (this.queue.get(d.id) ?? false));
      }
    });
    this.kick();
    return this.get(kbId);
  }

  /** Removes one document. It is left out on later re-index runs too. */
  removeDocument(kbId: string, documentId: string): KnowledgeBase {
    const kb = this.kbRow(kbId);
    const d = this.db.prepare("SELECT * FROM kb_document WHERE id = ? AND kb_id = ?").get(documentId, kbId) as DocRow | undefined;
    if (!d) throw new KnowledgeError("not_found", "Document not found");
    const sources = (JSON.parse(kb.sources_json) as string[]).filter((s) => s !== d.path);
    const excluded = new Set<string>(JSON.parse(kb.excluded_json));
    if (sources.some((s) => s === "." || d.path.startsWith(`${s}/`))) excluded.add(d.path);
    this.tx(() => {
      this.dropDoc(d.id);
      this.db.prepare("UPDATE kb SET sources_json = ?, excluded_json = ? WHERE id = ?").run(JSON.stringify(sources), JSON.stringify([...excluded].sort()), kbId);
    });
    this.queue.delete(d.id);
    return this.get(kbId);
  }

  /* ── Background ingestion ── */

  private kick(): void {
    if (this.running || this.closed) return;
    this.running = (async () => {
      while ((this.queue.size || this.embedQueue.size) && !this.closed) {
        if (this.queue.size) {
          const [id, force] = this.queue.entries().next().value!;
          this.queue.delete(id);
          await this.ingest(id, force).catch(() => {});
        } else {
          const id = this.embedQueue.values().next().value!;
          this.embedQueue.delete(id);
          await this.embedDoc(id).catch(() => {});
        }
        // Let chats and other requests run between documents.
        await new Promise((r) => setImmediate(r));
      }
    })().finally(() => {
      this.running = undefined;
      if ((this.queue.size || this.embedQueue.size) && !this.closed) this.kick();
    });
  }

  /** Resolves when nothing is queued or being read (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  async close(): Promise<void> {
    this.closed = true;
    this.queue.clear();
    this.embedQueue.clear();
    this.abort.abort();
    await this.idle();
  }

  private setStatus(id: string, status: KnowledgeDocStatus, error: string | null = null): void {
    this.db.prepare(`UPDATE kb_document SET status = ?, error = ?${status === "error" ? ", indexed_at = NULL" : ""} WHERE id = ?`).run(status, error, id);
  }

  private async ingest(id: string, force: boolean): Promise<void> {
    const d = this.db.prepare("SELECT * FROM kb_document WHERE id = ?").get(id) as DocRow | undefined;
    if (!d) return;
    const kb = this.kbRow(d.kb_id);
    try {
      const root = this.root(kb.project_id);
      const file = insideRoot(root, d.path);
      const s = await stat(file).catch(() => undefined);
      if (!s?.isFile()) throw new Error("File not found in the project folder");
      const wasIndexed = d.indexed_at !== null && !d.error;
      // Same size and date as last time: nothing to read.
      if (!force && wasIndexed && d.size === s.size && d.mtime_ms === s.mtimeMs) return this.afterIndex(id);
      const limit = d.kind === "pdf" ? MAX_PDF_BYTES : MAX_TEXT_BYTES;
      if (s.size > limit) throw new Error(`The file is ${Math.round(s.size / 1048576)} MB; the limit is ${limit / 1048576} MB`);
      this.setStatus(id, "parsing");
      const buf = await readFile(file);
      const sha = createHash("sha256").update(buf).digest("hex");
      if (!force && wasIndexed && d.sha256 === sha) {
        this.db.prepare("UPDATE kb_document SET status = 'indexed', size = ?, mtime_ms = ? WHERE id = ?").run(s.size, s.mtimeMs, id);
        return this.afterIndex(id);
      }
      const chunking = JSON.parse(kb.chunking_json) as ChunkSettings;
      let chunks: Chunk[];
      let pages: number | null = null;
      let scanned = 0;
      let title = documentTitle(d.path);
      if (d.kind === "pdf") {
        let text: { pages: PageText[]; outline: OutlineEntry[] };
        // Through the drawing index, so OCR text read in the Drawings view is used too.
        if (this.drawings) text = await this.drawings.open(root, d.path);
        else text = await readPdfText(new Uint8Array(buf));
        pages = text.pages.length;
        scanned = text.pages.filter((p) => pageTextSource(p) === "none").length;
        chunks = chunkPdf(text.pages, text.outline, chunking);
      } else {
        if (buf.subarray(0, 8000).includes(0)) throw new Error("This looks like a binary file, not text");
        const t = buf.toString("utf8").replace(/^﻿/, "").normalize("NFC");
        title = documentTitle(d.path, t);
        chunks = chunkText(t, d.path, chunking);
      }
      const doc = this.db.prepare("SELECT id FROM kb_document WHERE id = ?").get(id);
      if (!doc) return; // removed while it was read
      this.tx(() => {
        this.dropChunks(id);
        const ins = this.db.prepare("INSERT INTO kb_chunk (document_id, ordinal, page, line, heading_path, text, tokens, bbox_json, lines_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
        const fts = this.db.prepare("INSERT INTO kb_chunk_fts (rowid, title, heading, body) VALUES (?, ?, ?, ?)");
        for (const c of chunks) {
          const r = ins.run(id, c.ordinal, c.page ?? null, c.line ?? null, c.heading, c.text, c.tokens, c.box ? JSON.stringify(c.box) : null, c.lines ? JSON.stringify(c.lines) : null);
          // The title has its own column: leave it out of the section path, so it does not count twice.
          const heading = c.heading === title ? "" : c.heading.startsWith(`${title} > `) ? c.heading.slice(title.length + 3) : c.heading;
          fts.run(r.lastInsertRowid, fold(title), fold(heading), fold(c.text));
        }
        this.db
          .prepare("UPDATE kb_document SET status = 'indexed', error = NULL, title = ?, sha256 = ?, size = ?, mtime_ms = ?, pages = ?, chunks = ?, scanned_pages = ?, indexed_at = ? WHERE id = ?")
          .run(title, sha, s.size, s.mtimeMs, pages, chunks.length, scanned, this.now().toISOString(), id);
      });
      this.afterIndex(id);
    } catch (err) {
      if (this.db.prepare("SELECT id FROM kb_document WHERE id = ?").get(id)) this.setStatus(id, "error", err instanceof Error ? err.message : String(err));
    }
  }

  /* ── Search ── */

  /** Keyword search with bm25 ranking; every word must match, or, when nothing does, any word. */
  search(projectId: string, query: string, opts: SearchOptions = {}): KnowledgeHit[] {
    const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 10)), 50);
    const run = (mode: "and" | "or"): HitRow[] => {
      const match = ftsQuery(query, mode);
      if (!match) return [];
      const where = ["kb_chunk_fts MATCH ?", "k.project_id = ?"];
      const args: (string | number)[] = [match, projectId];
      if (opts.kbId) {
        where.push("k.id = ?");
        args.push(opts.kbId);
      }
      if (opts.path) {
        where.push("instr(lower(d.path), ?) > 0");
        args.push(opts.path.toLowerCase());
      }
      return this.db
        .prepare(
          `SELECT c.id, c.document_id, c.page, c.line, c.heading_path, c.text, c.lines_json, c.bbox_json,
                  d.path, d.title, d.kind, k.id AS kb_id, k.name AS kb_name,
                  bm25(kb_chunk_fts, 0.3, 0.6, 1.0) AS score
           FROM kb_chunk_fts
           JOIN kb_chunk c ON c.id = kb_chunk_fts.rowid
           JOIN kb_document d ON d.id = c.document_id
           JOIN kb k ON k.id = d.kb_id
           WHERE ${where.join(" AND ")}
           ORDER BY score LIMIT ?`,
        )
        .all(...args, limit) as unknown as HitRow[];
    };
    let rows = run("and");
    if (!rows.length) rows = run("or");
    return rows.map((r) => ({ ...this.toHit(r, query), match: "keyword" as const }));
  }

  /** A chunk row as a search hit: snippet around the query words, citation and sheet ref. */
  private toHit(r: HitRow, query: string): KnowledgeHit {
    const ranges = matchRanges(r.text, query);
    const s = snippet(r.text, ranges);
    const lines = r.lines_json ? (JSON.parse(r.lines_json) as ChunkLine[]) : undefined;
    const box = matchBox(lines, ranges, s.start, s.end) ?? (r.bbox_json ? (JSON.parse(r.bbox_json) as SheetBox) : undefined);
    // Text files: cite the line of the match, not the start of the chunk.
    const line = r.line ? (matchLine(lines, ranges, s.start, s.end) ?? r.line) : undefined;
    const name = r.path.split("/").pop() ?? r.path;
    return {
      chunkId: r.id, kbId: r.kb_id, kbName: r.kb_name, documentId: r.document_id, path: r.path, title: r.title,
      ...(r.page ? { page: r.page } : {}), ...(line ? { line } : {}), ...(r.heading_path ? { heading: r.heading_path } : {}),
      snippet: s.snippet, marks: s.marks, text: r.text, score: r.score,
      ...(box ? { box } : {}),
      ...(r.kind === "pdf" && r.page ? { ref: { path: r.path, page: r.page, ...(box ? { box } : {}), label: `${name}, p. ${r.page}` } } : {}),
    };
  }

  /**
   * Hybrid search (8.3): keyword top 30 and, for bases with vectors, vector top 30, merged
   * with reciprocal rank fusion. No reranker (MVP). The query is embedded with each base's
   * own model; if that fails, keyword results are returned with a note.
   */
  async searchHybrid(projectId: string, query: string, opts: HybridOptions = {}): Promise<HybridResult> {
    const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 10)), 50);
    const keyword = this.search(projectId, query, { ...opts, limit: Math.max(limit, CANDIDATES) });
    const bases = (this.db.prepare("SELECT * FROM kb WHERE project_id = ? AND embedding_json IS NOT NULL").all(projectId) as unknown as KbRow[]).filter((b) => !opts.kbId || b.id === opts.kbId);
    const withVectors = bases.map((b) => ({ b, e: embeddingOf(b)! })).filter(({ b, e }) => this.vectors.count(b.id, modelKey(e)) > 0);
    if (opts.mode === "keyword" || !withVectors.length) return { hits: keyword.slice(0, limit), hybrid: false };

    const pathOk = opts.path ? this.chunkFilter(opts.path) : undefined;
    const vector: { chunkId: number; similarity: number }[] = [];
    const notes: string[] = [];
    // One query embedding per model, shared by bases that use the same one.
    const byModel = new Map<string, { e: KnowledgeEmbedding; kbIds: string[] }>();
    for (const { b, e } of withVectors) {
      const g = byModel.get(modelKey(e)) ?? { e, kbIds: [] };
      g.kbIds.push(b.id);
      byModel.set(modelKey(e), g);
    }
    for (const [key, g] of byModel) {
      const adapter = this.providers?.get(g.e.accountId);
      try {
        if (!adapter?.embed) throw new Error(`the model account "${g.e.label}" is not available`);
        const [qv] = await adapter.embed(g.e.model, [query], opts.signal);
        if (!qv?.length) throw new Error("no vector for the query");
        for (const kbId of g.kbIds) vector.push(...this.vectors.search(kbId, key, qv, CANDIDATES, pathOk));
      } catch (err) {
        notes.push(`Meaning search with ${g.e.model} (${g.e.label}) failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!vector.length && notes.length) return { hits: keyword.slice(0, limit), hybrid: false, note: `${notes.join(" ")} Keyword results only.` };
    vector.sort((a, b) => b.similarity - a.similarity);
    const top = vector.slice(0, CANDIDATES);
    const sim = new Map(top.map((v) => [v.chunkId, v.similarity]));
    const kwIds = keyword.map((h) => h.chunkId!);
    const fused = reciprocalRankFusion<number>([kwIds, top.map((v) => v.chunkId)], (id) => id).slice(0, limit);
    const byId = new Map(keyword.map((h) => [h.chunkId!, h]));
    const missing = fused.map((f) => f.key as number).filter((id) => !byId.has(id));
    if (missing.length) {
      const rows = this.db
        .prepare(
          `SELECT c.id, c.document_id, c.page, c.line, c.heading_path, c.text, c.lines_json, c.bbox_json,
                  d.path, d.title, d.kind, k.id AS kb_id, k.name AS kb_name, 0 AS score
           FROM kb_chunk c JOIN kb_document d ON d.id = c.document_id JOIN kb k ON k.id = d.kb_id
           WHERE c.id IN (${missing.map(() => "?").join(",")})`,
        )
        .all(...missing) as unknown as HitRow[];
      for (const r of rows) byId.set(r.id, this.toHit(r, query));
    }
    const hits = fused.flatMap((f): KnowledgeHit[] => {
      const h = byId.get(f.key as number);
      if (!h) return [];
      const inKw = f.ranks[0] !== undefined;
      const inVec = f.ranks[1] !== undefined;
      const s = sim.get(f.key as number);
      return [{ ...h, score: f.score, match: inKw && inVec ? "both" : inKw ? "keyword" : "vector", ...(s !== undefined ? { similarity: s } : {}) }];
    });
    return { hits, hybrid: true, ...(notes.length ? { note: notes.join(" ") } : {}) };
  }

  /** Chunk ids of documents whose path contains `path`. */
  private chunkFilter(path: string): (chunkId: number) => boolean {
    const ids = new Set(
      (this.db.prepare("SELECT c.id FROM kb_chunk c JOIN kb_document d ON d.id = c.document_id WHERE instr(lower(d.path), ?) > 0").all(path.toLowerCase()) as { id: number }[]).map((r) => r.id),
    );
    return (id) => ids.has(id);
  }

  /* ── Chunk table (8.4) ── */

  chunks(kbId: string, documentId: string, f: { text?: string; page?: number; embedded?: boolean; offset?: number; limit?: number } = {}): KnowledgeChunkPage {
    const kb = this.kbRow(kbId);
    if (!this.db.prepare("SELECT id FROM kb_document WHERE id = ? AND kb_id = ?").get(documentId, kbId)) throw new KnowledgeError("not_found", "Document not found");
    const emb = embeddingOf(kb);
    const where = ["c.document_id = ?"];
    const args: (string | number)[] = [documentId];
    if (f.text?.trim()) {
      // The keyword index holds folded text, so the filter ignores case and diacritics.
      where.push("c.id IN (SELECT rowid FROM kb_chunk_fts WHERE instr(body, ?) > 0 OR instr(heading, ?) > 0)");
      const t = fold(f.text.trim());
      args.push(t, t);
    }
    if (f.page) {
      where.push("c.page = ?");
      args.push(f.page);
    }
    if (f.embedded !== undefined) where.push(`v.chunk_id IS ${f.embedded ? "NOT " : ""}NULL`);
    const from = `FROM kb_chunk c LEFT JOIN kb_vector v ON v.chunk_id = c.id AND v.model = ? WHERE ${where.join(" AND ")}`;
    const key = emb ? modelKey(emb) : "";
    const total = (this.db.prepare(`SELECT COUNT(*) AS n ${from}`).get(key, ...args) as { n: number }).n;
    const offset = Math.max(0, Math.floor(f.offset ?? 0));
    const limit = Math.min(Math.max(1, Math.floor(f.limit ?? 50)), 200);
    const rows = this.db
      .prepare(`SELECT c.id, c.ordinal, c.page, c.line, c.heading_path, c.tokens, c.text, v.chunk_id IS NOT NULL AS embedded ${from} ORDER BY c.ordinal LIMIT ? OFFSET ?`)
      .all(key, ...args, limit, offset) as { id: number; ordinal: number; page: number | null; line: number | null; heading_path: string; tokens: number; text: string; embedded: number }[];
    const chunks: KnowledgeChunk[] = rows.map((r) => ({ id: r.id, ordinal: r.ordinal, page: r.page, line: r.line, heading: r.heading_path, tokens: r.tokens, embedded: !!r.embedded, text: r.text }));
    return { total, offset, chunks };
  }

  /* ── Helpers ── */

  private dropChunks(docId: string): void {
    const d = this.db.prepare("SELECT kb_id FROM kb_document WHERE id = ?").get(docId) as { kb_id: string } | undefined;
    // Vectors go with their chunks (foreign key); the in-memory copy must go too.
    this.db.prepare("DELETE FROM kb_vector WHERE chunk_id IN (SELECT id FROM kb_chunk WHERE document_id = ?)").run(docId);
    if (d) this.vectors.invalidate?.(d.kb_id);
    this.db.prepare("DELETE FROM kb_chunk_fts WHERE rowid IN (SELECT id FROM kb_chunk WHERE document_id = ?)").run(docId);
    this.db.prepare("DELETE FROM kb_chunk WHERE document_id = ?").run(docId);
  }

  private dropDoc(docId: string): void {
    this.dropChunks(docId);
    this.db.prepare("DELETE FROM kb_document WHERE id = ?").run(docId);
    this.queue.delete(docId);
    this.embedQueue.delete(docId);
  }

  private tx(fn: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      fn();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
}
