/**
 * Knowledge bases of a project (docs/architecture.md 8, steps 10 and 11):
 * PDFs with a text layer and text files from the project folder, read in the
 * background, chunked (chunk.ts) and indexed for keyword search with SQLite FTS5.
 * A file whose content hash did not change is not read again.
 * When the user chose an embedding model for the base, chunks also get vectors
 * (vectors.ts) and search is hybrid: keyword + vector, merged by reciprocal rank fusion.
 */
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { HASH_STREAM_ABOVE, sha256File, walkDir } from "../util/walk.js";
import {
  DEFAULT_CHUNKING,
  KNOWLEDGE_OFFICE_EXTENSIONS,
  KNOWLEDGE_TEXT_EXTENSIONS,
  LOCAL_EMBEDDING_ACCOUNT,
  NO_CAPS,
  knowledgeSettings,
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
  type KnowledgeModelRef,
  type KnowledgeNetworkInfo,
  type KnowledgeRetrieval,
  type KnowledgeSettings,
  type KnowledgeTables,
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
import { chunkPdf, chunkText, documentTitle, ftsQuery, matchBox, matchLine, matchRanges, matchRef, snippet, type Chunk, type ChunkLine } from "./chunk.js";
import { chunkDxf, chunkIfc, chunkTables, DWG_NOTE, isDwg, MAX_DXF_BYTES, MAX_IFC_BYTES, type Formats } from "./formats.js";
import { reciprocalRankFusion, SqliteVectorStore, type VectorStore } from "./vectors.js";
import { chunkDocx, chunkXlsx, docxTitle } from "./office.js";
import { fetchPage, webUnits, WebFetchError, type WebBlock } from "./web.js";
import { rerankWithLlm, rerankWithModel } from "./rerank.js";
import type { BuiltinReranker } from "./builtinRerank.js";
import { loadGlossary, rewriteQuery, withGlossaryFiles, type Glossary } from "./rewrite.js";
import { LOCAL_LABEL, type LocalModels } from "./localEmbed.js";
import { chunkUnits } from "./chunk.js";

/** Larger text files are refused (they are logs or data dumps, not documents). */
export const MAX_TEXT_BYTES = 20 * 1024 * 1024;
/** Word and Excel files (ZIP); the unpacked parts have their own limits in office.ts. */
export const MAX_OFFICE_BYTES = 50 * 1024 * 1024;
const MAX_FILES_PER_KB = 5000;
const MAX_LISTED = 2000;
/** Chunks per embeddings request. */
export const EMBED_BATCH = 32;
/** Candidates from each search before fusion (8.3). */
const CANDIDATES = 30;
/** Characters of a chunk sent to the embedding model (chunks are at most about 3,200). */
const EMBED_CHARS = 6000;

/** Documents (or characters of text) written in one transaction while a folder is read. */
const SAVE_BATCH_DOCS = 32;
const READ_AHEAD = 4;
const SAVE_BATCH_CHARS = 8 * 1024 * 1024;
/** What the embedding model gets for a chunk; also the key under which an unchanged chunk keeps its vector. */
const embedKey = (heading: string, text: string) => (heading ? `${heading}\n\n${text}` : text);

interface Saved { id: string; rows: { c: Chunk; title: string; heading: string; body: string }[]; title: string; sha: string; size: number; mtimeMs: number; pages: number | null; scanned: number; count: number }

/** Tag of the vectors of one model; vectors of two models never mix. */
export const modelKey = (e: Pick<KnowledgeEmbedding, "accountId" | "model">) => `${e.accountId}\n${e.model}`;

const slash = (p: string) => p.split(sep).join("/");
export function kindOf(path: string): KnowledgeDocKind | undefined {
  const p = path.toLowerCase();
  if (p.endsWith(".pdf")) return "pdf";
  if (p.endsWith(".docx")) return "docx";
  if (p.endsWith(".xlsx")) return "xlsx";
  if (p.endsWith(".dxf")) return "dxf";
  if (p.endsWith(".ifc")) return "ifc";
  return KNOWLEDGE_TEXT_EXTENSIONS.some((e) => p.endsWith(e)) ? "text" : undefined;
}

interface KbRow { id: string; project_id: string; name: string; sources_json: string; excluded_json: string; chunking_json: string; created_at: string; embedding_json: string | null; settings_json: string | null }
interface DocRow {
  id: string; kb_id: string; path: string; kind: KnowledgeDocKind; title: string; sha256: string | null; size: number; mtime_ms: number;
  status: KnowledgeDocStatus; pages: number | null; chunks: number; scanned_pages: number; error: string | null; indexed_at: string | null; embed_error: string | null;
  url: string | null; fetched_at: string | null; web_json: string | null;
}
interface HitRow {
  id: number; document_id: string; page: number | null; line: number | null; heading_path: string; text: string; lines_json: string | null; bbox_json: string | null;
  path: string; title: string; kind: KnowledgeDocKind; kb_id: string; kb_name: string; score: number; cell_range: string | null; url: string | null;
}

const toDoc = (r: DocRow, embedded: number, extra: Pick<KnowledgeDocument, "tables" | "progress"> = {}): KnowledgeDocument => ({
  id: r.id, kbId: r.kb_id, path: r.path, ...(r.title ? { title: r.title } : {}), kind: r.kind, status: r.status, pages: r.pages, chunks: r.chunks, scannedPages: r.scanned_pages, size: r.size,
  ...(r.error ? { error: r.error } : {}), indexedAt: r.indexed_at, embedded, ...(r.embed_error ? { embedError: r.embed_error } : {}),
  ...(r.url ? { url: r.url } : {}), ...(r.fetched_at ? { fetchedAt: r.fetched_at } : {}), ...extra,
});
const settingsOf = (r: KbRow): KnowledgeSettings => knowledgeSettings(r.settings_json ? (JSON.parse(r.settings_json) as Partial<KnowledgeSettings>) : null);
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
  /** The built-in local embedding model (multilingual-e5-small in the Python worker). */
  localModels?: LocalModels;
  /** The user's query rewrite glossary (knowledge-glossary.json in the data folder), merged with the built-in one. */
  glossaryFile?: string;
  /** Glossary files of the installed knowledge packs (BK07), merged after the user's. */
  packGlossaries?: () => string[];
  /** Web page fetches (tests pass a local fixture). */
  fetchImpl?: typeof fetch;
  /** DXF, IFC and PDF tables through the knowledge worker (v1 formats). */
  formats?: Formats;
  /** Tables on scanned pages (reviewed, or drafts above the base's threshold) as chunks. */
  scanTables?: ScanTableChunks;
  /** The built-in reranker (LM20): an installed rerank pack run by the knowledge worker. */
  builtinRerank?: Pick<BuiltinReranker, "rerank">;
}

/** What the knowledge base needs from the scanned-table store (tables/scan.ts). */
export interface ScanTableChunks {
  chunks(sha: string, kbId: string, title: string, s: ChunkSettings, firstOrdinal: number, numberFrom: number): Chunk[];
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
  readonly local: LocalModels | undefined;
  private readonly glossaryFile: string | undefined;
  private readonly packGlossaries: (() => string[]) | undefined;
  private readonly fetchImpl: typeof fetch | undefined;
  readonly formats: Formats | undefined;
  /** Set after construction when the scanned-table store needs this service too (app.ts). */
  scanTables: ScanTableChunks | undefined;
  private readonly builtinRerank: Pick<BuiltinReranker, "rerank"> | undefined;
  /** Document id → the file the worker is reading for it (progress bar). */
  private readonly reading = new Map<string, string>();
  /** Documents read but not yet written: see saveChunks. */
  private pending: Saved[] = [];
  private pendingChars = 0;

  constructor(
    private readonly db: Db,
    private readonly store: Store,
    private readonly drawings?: DrawingIndex,
    opts: KnowledgeServiceOptions = {},
  ) {
    this.providers = opts.providers;
    this.vectors = opts.vectors ?? new SqliteVectorStore(db);
    this.now = opts.now ?? (() => new Date());
    this.local = opts.localModels;
    this.glossaryFile = opts.glossaryFile;
    this.packGlossaries = opts.packGlossaries;
    this.fetchImpl = opts.fetchImpl;
    this.formats = opts.formats;
    this.scanTables = opts.scanTables;
    this.builtinRerank = opts.builtinRerank;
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
    const tables = new Map(
      (this.db
        .prepare("SELECT c.document_id AS d, COUNT(DISTINCT c.cell_range) AS n FROM kb_chunk c JOIN kb_document d ON d.id = c.document_id WHERE d.kb_id = ? AND d.kind = 'pdf' AND c.cell_range LIKE 'table %' GROUP BY c.document_id")
        .all(r.id) as { d: string; n: number }[]).map((x) => [x.d, x.n]),
    );
    const extra = (d: DocRow): Pick<KnowledgeDocument, "tables" | "progress"> => {
      const file = this.reading.get(d.id);
      const progress = file ? this.formats?.progress.get(file) : undefined;
      return { ...(tables.get(d.id) ? { tables: tables.get(d.id)! } : {}), ...(progress ? { progress } : {}) };
    };
    return {
      id: r.id, projectId: r.project_id, name: r.name, createdAt: r.created_at, sources: JSON.parse(r.sources_json), chunking: JSON.parse(r.chunking_json),
      embedding, settings: settingsOf(r), documents: docs.map((d) => toDoc(d, counts.get(d.id) ?? 0, extra(d))),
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
    if (e.accountId === LOCAL_EMBEDDING_ACCOUNT) {
      if (!this.local) throw new KnowledgeError("bad_request", "The built-in embedding model is not available in this installation");
      if (e.model !== this.local.manifest.model) throw new KnowledgeError("bad_request", `The built-in model is ${this.local.manifest.model}`);
      return { accountId: LOCAL_EMBEDDING_ACCOUNT, model: e.model, dims: this.local.manifest.dims, where: "this-pc", label: LOCAL_LABEL };
    }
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
    if (accountId === LOCAL_EMBEDDING_ACCOUNT) {
      if (!this.local) throw new KnowledgeError("not_found", "The built-in embedding model is not available in this installation");
      return [{ id: this.local.manifest.model, displayName: this.local.manifest.model, caps: { ...NO_CAPS }, source: "user" }];
    }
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
    try {
      this.embedder(emb);
      this.setStatus(docId, "embedding");
      for (;;) {
        if (this.closed) return;
        const batch = this.missingVectors(docId, emb, EMBED_BATCH);
        if (!batch.length) break;
        const texts = batch.map((c) => (c.heading_path ? `${c.heading_path}\n\n${c.text}` : c.text).slice(0, EMBED_CHARS));
        const vecs = await this.embedTexts(emb, texts, "passage", this.abort.signal);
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

  /** Throws when the base's embedding model cannot be reached from here. */
  private embedder(emb: KnowledgeEmbedding): void {
    if (emb.accountId === LOCAL_EMBEDDING_ACCOUNT) {
      if (!this.local) throw new Error("The built-in embedding model is not available in this installation");
      return;
    }
    if (!this.providers?.get(emb.accountId)?.embed) throw new Error(`The model account "${emb.label}" is not available. Add it again in Connections, then press Embed.`);
  }

  /** Vectors from the base's model: a provider's embeddings endpoint, or the built-in model (with e5's query / passage prefixes). */
  private async embedTexts(emb: KnowledgeEmbedding, texts: string[], kind: "query" | "passage", signal?: AbortSignal): Promise<number[][]> {
    if (emb.accountId === LOCAL_EMBEDDING_ACCOUNT) {
      if (!this.local) throw new Error("The built-in embedding model is not available in this installation");
      return this.local.embed(texts, kind, signal);
    }
    const adapter = this.providers?.get(emb.accountId);
    if (!adapter?.embed) throw new Error(`the model account "${emb.label}" is not available`);
    return adapter.embed(emb.model, texts, signal);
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
    if (MAX_LISTED > 0)
      await walkDir(
        root,
        async (e) => {
          const path = slash(relative(root, e.path));
          if (e.kind === "dir") out.push({ path, kind: "folder" });
          else if (kindOf(e.name)) {
            const s = await e.stat();
            out.push({ path, kind: kindOf(e.name)!, ...(s ? { size: s.size } : {}) });
          }
          return out.length >= MAX_LISTED ? "stop" : undefined;
        },
        { maxDepth: 10, sort: (a, b) => a.localeCompare(b) },
      );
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
      if (s.isFile() && isDwg(rel)) throw new KnowledgeError("bad_request", `${p}: ${DWG_NOTE}`);
      if (s.isFile() && !kindOf(rel)) throw new KnowledgeError("bad_request", `${p} is not a PDF, Word, Excel, DXF, IFC or text file`);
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
      // Links are followed (one stat each, as before); a file under a folder of depth 12 is not read.
      await walkDir(
        abs,
        (e) => {
          if (found.size >= MAX_FILES_PER_KB) return "stop";
          if (depth + e.depth > 12) return "skip";
          const erel = slash(relative(root, e.path)) || ".";
          if (excluded.has(erel)) return "skip";
          if (e.kind === "file") {
            const k = kindOf(erel);
            if (k) found.set(erel, k);
          }
        },
        { followSymlinks: true, maxDepth: 12 - depth },
      );
    };
    for (const src of JSON.parse(kb.sources_json) as string[]) await walk(insideRoot(root, src), 0);

    const docs = this.db.prepare("SELECT * FROM kb_document WHERE kb_id = ?").all(kbId) as unknown as DocRow[];
    this.tx(() => {
      // Web pages are not files of the folder: they stay until removed, and are fetched again only on Refresh.
      for (const d of docs) if (d.kind !== "web" && !found.has(d.path)) this.dropDoc(d.id);
      const have = new Set(docs.map((d) => d.path));
      const add = this.db.prepare("INSERT INTO kb_document (id, kb_id, path, kind, title, status) VALUES (?, ?, ?, ?, ?, 'queued')");
      for (const [path, kind] of found) {
        if (have.has(path)) continue;
        const id = `doc_${ulid()}`;
        add.run(id, kbId, path, kind, documentTitle(path));
        this.queue.set(id, force);
      }
      for (const d of docs) {
        if (d.kind === "web" && force && d.web_json) {
          this.db.prepare("UPDATE kb_document SET status = 'queued' WHERE id = ?").run(d.id);
          this.queue.set(d.id, true);
        }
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
          // Text files (and Word / Excel) are read four at a time, so the disk and the parser overlap;
          // PDFs, CAD and web pages go one by one, as they use the worker or the drawing index.
          const group: [string, boolean][] = [];
          for (const [id, force] of this.queue) {
            if (group.length && group.length >= READ_AHEAD) break;
            const kind = (this.db.prepare("SELECT kind FROM kb_document WHERE id = ?").get(id) as { kind: KnowledgeDocKind } | undefined)?.kind;
            const light = kind === "text" || kind === "docx" || kind === "xlsx";
            if (group.length && !light) break;
            group.push([id, force]);
            if (!light) break;
          }
          for (const [id] of group) this.queue.delete(id);
          await Promise.all(group.map(([id, force]) => this.ingest(id, force).catch(() => {})));
        } else {
          this.flushSaves();
          const id = this.embedQueue.values().next().value!;
          this.embedQueue.delete(id);
          await this.embedDoc(id).catch(() => {});
        }
        // Let chats and other requests run between documents.
        await new Promise((r) => setImmediate(r));
      }
      this.flushSaves();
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
      if (d.kind === "web") return this.ingestWeb(d, kb);
      const root = this.root(kb.project_id);
      const file = insideRoot(root, d.path);
      const s = await stat(file).catch(() => undefined);
      if (!s?.isFile()) throw new Error("File not found in the project folder");
      const wasIndexed = d.indexed_at !== null && !d.error;
      // A PDF read before CAD/IFC formats were installed gets its tables now.
      const needTables = d.kind === "pdf" && !!d.sha256 && !!this.formats?.available() && !this.formats.cachedTables(d.sha256);
      // Same size and date as last time: nothing to read.
      if (!force && !needTables && wasIndexed && d.size === s.size && d.mtime_ms === s.mtimeMs) return this.afterIndex(id);
      const limit = d.kind === "pdf" ? MAX_PDF_BYTES : d.kind === "docx" || d.kind === "xlsx" ? MAX_OFFICE_BYTES : d.kind === "dxf" ? MAX_DXF_BYTES : d.kind === "ifc" ? MAX_IFC_BYTES : MAX_TEXT_BYTES;
      if (s.size > limit) throw new Error(`The file is ${Math.round(s.size / 1048576)} MB; the limit is ${limit / 1048576} MB`);
      this.setStatus(id, "parsing");
      // Over 16 MB the hash is made by stream first, so an unchanged big file is never held in memory.
      const big = s.size > HASH_STREAM_ABOVE;
      const whole = big ? undefined : await readFile(file);
      const sha = whole ? createHash("sha256").update(whole).digest("hex") : await sha256File(file);
      if (!force && !needTables && wasIndexed && d.sha256 === sha) {
        this.db.prepare("UPDATE kb_document SET status = 'indexed', size = ?, mtime_ms = ? WHERE id = ?").run(s.size, s.mtimeMs, id);
        return this.afterIndex(id);
      }
      const buf = whole ?? (await readFile(file));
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
        // Tables of the text layer as markdown chunks, when CAD/IFC formats are installed (pdfplumber).
        let textTables = 0;
        if (this.formats?.available()) {
          this.reading.set(id, file);
          try {
            const t = await this.formats.tables(file, this.abort.signal, sha);
            textTables = t.tables.length;
            chunks.push(...chunkTables(t.tables, title, chunking, chunks.length));
          } catch {
            // the text chunks are kept; tables.extract reports the error when asked
          } finally {
            this.reading.delete(id);
          }
        }
        // Tables on scanned pages (OCR grid, maybe checked by a vision model), numbered after the text-layer ones.
        if (this.scanTables) chunks.push(...this.scanTables.chunks(sha, kb.id, title, chunking, chunks.length, textTables));
      } else if (d.kind === "dxf" || d.kind === "ifc") {
        if (!this.formats) throw new Error("DXF and IFC files need the knowledge worker, which is not part of this setup");
        this.reading.set(id, file);
        try {
          chunks = d.kind === "dxf" ? chunkDxf(await this.formats.dxf(file, this.abort.signal, sha), title, chunking) : chunkIfc(await this.formats.ifc(file, this.abort.signal, sha), title, chunking);
        } finally {
          this.reading.delete(id);
        }
      } else if (d.kind === "docx") {
        title = docxTitle(buf) ?? title;
        chunks = chunkDocx(buf, chunking);
      } else if (d.kind === "xlsx") {
        chunks = chunkXlsx(buf, title, chunking);
      } else {
        if (buf.subarray(0, 8000).includes(0)) throw new Error("This looks like a binary file, not text");
        const t = buf.toString("utf8").replace(/^﻿/, "").normalize("NFC");
        title = documentTitle(d.path, t);
        chunks = chunkText(t, d.path, chunking);
      }
      this.saveChunks(id, chunks, title, { sha, size: s.size, mtimeMs: s.mtimeMs, pages, scanned });
    } catch (err) {
      if (this.db.prepare("SELECT id FROM kb_document WHERE id = ?").get(id)) this.setStatus(id, "error", err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * Keeps the chunks of a document until the batch is written: one transaction per batch of documents
   * (SAVE_BATCH_DOCS or SAVE_BATCH_CHARS, or when the queue runs dry), not one per document. The folded
   * text for the keyword index is made here, outside the transaction.
   */
  private saveChunks(id: string, chunks: Chunk[], title: string, f: { sha: string; size: number; mtimeMs: number; pages: number | null; scanned: number }): void {
    if (!this.db.prepare("SELECT id FROM kb_document WHERE id = ?").get(id)) return; // removed while it was read
    const ftsTitle = fold(title);
    const rows = chunks.map((c) => {
      // The title has its own column: leave it out of the section path, so it does not count twice.
      const heading = c.heading === title ? "" : c.heading.startsWith(`${title} > `) ? c.heading.slice(title.length + 3) : c.heading;
      return { c, title: ftsTitle, heading: fold(heading), body: fold(c.text) };
    });
    this.pending.push({ id, rows, title, ...f, count: chunks.length });
    this.pendingChars += chunks.reduce((n, c) => n + c.text.length, 0);
    if (this.pending.length >= SAVE_BATCH_DOCS || this.pendingChars >= SAVE_BATCH_CHARS) this.flushSaves();
  }

  /** Writes the kept documents in one transaction, marks them indexed and queues their vectors. */
  private flushSaves(): void {
    if (!this.pending.length) return;
    const batch = this.pending;
    this.pending = [];
    this.pendingChars = 0;
    const done: string[] = [];
    try {
      this.writeBatch(batch, done);
    } catch (err) {
      // Nothing of the batch was written: each document shows the error and is read again by Refresh.
      for (const d of batch) if (this.db.prepare("SELECT id FROM kb_document WHERE id = ?").get(d.id)) this.setStatus(d.id, "error", err instanceof Error ? err.message : String(err));
      return;
    }
    for (const id of done) this.afterIndex(id);
  }

  private writeBatch(batch: Saved[], done: string[]): void {
    this.tx(() => {
      const ins = this.db.prepare("INSERT INTO kb_chunk (document_id, ordinal, page, line, heading_path, text, tokens, bbox_json, lines_json, cell_range) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      const fts = this.db.prepare("INSERT INTO kb_chunk_fts (rowid, title, heading, body) VALUES (?, ?, ?, ?)");
      const upd = this.db.prepare("UPDATE kb_document SET status = 'indexed', error = NULL, title = ?, sha256 = ?, size = ?, mtime_ms = ?, pages = ?, chunks = ?, scanned_pages = ?, indexed_at = ? WHERE id = ?");
      const stamp = this.now().toISOString();
      for (const d of batch) {
        const doc = this.db.prepare("SELECT kb_id FROM kb_document WHERE id = ?").get(d.id) as { kb_id: string } | undefined;
        if (!doc) continue; // removed while it waited
        const kept = this.dropChunks(d.id, true);
        const newIds: { id: number; key: string }[] = [];
        for (const r of d.rows) {
          const c = r.c;
          const res = ins.run(d.id, c.ordinal, c.page ?? null, c.line ?? null, c.heading, c.text, c.tokens, c.box ? JSON.stringify(c.box) : null, c.lines ? JSON.stringify(c.lines) : null, c.range ?? null);
          fts.run(res.lastInsertRowid, r.title, r.heading, r.body);
          if (kept.size) newIds.push({ id: Number(res.lastInsertRowid), key: embedKey(c.heading, c.text) });
        }
        // A chunk whose text did not change keeps its vector: only the others are embedded again.
        if (kept.size) this.reuseVectors(doc.kb_id, newIds, kept);
        upd.run(d.title, d.sha, d.size, d.mtimeMs, d.pages, d.count, d.scanned, stamp, d.id);
        done.push(d.id);
      }
    });
  }

  /** Vectors of the chunks being replaced, by the text that was embedded; filled by dropChunks(id, true). */
  private reuseVectors(kbId: string, fresh: { id: number; key: string }[], kept: Map<string, { model: string; dims: number; vector: Uint8Array }[]>): void {
    const ins = this.db.prepare("INSERT OR REPLACE INTO kb_vector (chunk_id, kb_id, model, dims, vector) VALUES (?, ?, ?, ?, ?)");
    for (const c of fresh) for (const v of kept.get(c.key) ?? []) ins.run(c.id, kbId, v.model, v.dims, v.vector);
    this.vectors.invalidate?.(kbId);
  }

  /** A web page: chunked from the text kept at the last fetch (Refresh fetches it again). */
  private ingestWeb(d: DocRow, kb: KbRow): void {
    if (!d.web_json) throw new Error("The page text is missing. Press Refresh to fetch it again.");
    const page = JSON.parse(d.web_json) as { title: string; blocks: WebBlock[] };
    const chunking = JSON.parse(kb.chunking_json) as ChunkSettings;
    const title = page.title || d.title;
    // The page title is the top of every section path.
    const chunks = chunkUnits([{ text: title, para: true, heading: 1 }, ...webUnits(page.blocks).map((u) => (u.heading ? { ...u, heading: u.heading + 1 } : u))], chunking);
    const sha = createHash("sha256").update(d.web_json).digest("hex");
    this.saveChunks(d.id, chunks, title, { sha, size: Buffer.byteLength(d.web_json), mtimeMs: Date.parse(d.fetched_at ?? "") || 0, pages: null, scanned: 0 });
  }

  /* ── Web pages ── */

  /** Fetches a page now (the user's Add click), keeps its main text and indexes it. */
  async addUrl(kbId: string, url: string, signal?: AbortSignal): Promise<KnowledgeBase> {
    this.kbRow(kbId);
    const page = await this.fetchWeb(url, signal);
    const have = this.db.prepare("SELECT id FROM kb_document WHERE kb_id = ? AND path = ?").get(kbId, page.url) as { id: string } | undefined;
    const id = have?.id ?? `doc_${ulid()}`;
    const json = JSON.stringify({ title: page.title, blocks: page.blocks });
    if (have) this.db.prepare("UPDATE kb_document SET web_json = ?, fetched_at = ?, title = ?, status = 'queued', error = NULL WHERE id = ?").run(json, page.fetchedAt, page.title, id);
    else
      this.db
        .prepare("INSERT INTO kb_document (id, kb_id, path, kind, title, status, url, fetched_at, web_json) VALUES (?, ?, ?, 'web', ?, 'queued', ?, ?, ?)")
        .run(id, kbId, page.url, page.title, page.url, page.fetchedAt, json);
    this.queue.set(id, true);
    this.kick();
    return this.get(kbId);
  }

  /** Fetches a web page of the base again (the user's Refresh click). */
  async refreshUrl(kbId: string, documentId: string, signal?: AbortSignal): Promise<KnowledgeBase> {
    const d = this.db.prepare("SELECT * FROM kb_document WHERE id = ? AND kb_id = ?").get(documentId, kbId) as DocRow | undefined;
    if (!d) throw new KnowledgeError("not_found", "Document not found");
    if (d.kind !== "web" || !d.url) throw new KnowledgeError("bad_request", "Only web pages can be refreshed. Re-index reads files again.");
    const page = await this.fetchWeb(d.url, signal);
    this.db.prepare("UPDATE kb_document SET web_json = ?, fetched_at = ?, title = ?, status = 'queued', error = NULL WHERE id = ?").run(JSON.stringify({ title: page.title, blocks: page.blocks }), page.fetchedAt, page.title, d.id);
    this.queue.set(d.id, true);
    this.kick();
    return this.get(kbId);
  }

  private async fetchWeb(url: string, signal?: AbortSignal) {
    try {
      const page = await fetchPage(url, { ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}), now: this.now, ...(signal ? { signal } : {}) });
      if (!page.blocks.length) throw new WebFetchError("The page has no readable text. If it needs a sign-in or runs as an app, save it as PDF and add the file.");
      return page;
    } catch (err) {
      if (err instanceof WebFetchError) throw new KnowledgeError("bad_request", err.message);
      throw err;
    }
  }

  /** Web pages and the model download, for Settings → Network calls. */
  network(): KnowledgeNetworkInfo {
    const pages = this.db.prepare("SELECT d.url, d.fetched_at, k.name FROM kb_document d JOIN kb k ON k.id = d.kb_id WHERE d.kind = 'web' ORDER BY d.fetched_at DESC LIMIT 200").all() as { url: string; fetched_at: string | null; name: string }[];
    return {
      pages: pages.map((p) => ({ url: p.url, kbName: p.name, ...(p.fetched_at ? { fetchedAt: p.fetched_at } : {}) })),
      localModel: { host: this.local?.manifest.host ?? "huggingface.co", installed: this.local?.status().state === "installed" },
    };
  }

  /* ── Settings (Knowledge 3) ── */

  /** Fills in label and place of a chosen model; checks the account exists and can do the job. Calls nothing. */
  private modelRef(m: { accountId: string; model: string }, job: "rerank" | "chat"): KnowledgeModelRef {
    const account = this.providers?.account(m.accountId);
    const adapter = this.providers?.get(m.accountId);
    if (!account || !adapter) throw new KnowledgeError("bad_request", `Unknown provider account: ${m.accountId}`);
    if (job === "rerank" && !adapter.rerank) throw new KnowledgeError("bad_request", `${account.label} has no rerank endpoint. Add a llama.cpp, vLLM, TEI or other server with /rerank in Connections, or use the chat model rerank.`);
    if (job === "chat" && account.kind === "mock") throw new KnowledgeError("bad_request", "The offline mock cannot score passages or rewrite queries");
    return { accountId: account.id, model: m.model.trim(), label: account.label, where: account.where ?? "cloud" };
  }

  setSettings(kbId: string, s: { rerank: { mode: KnowledgeSettings["rerank"]["mode"]; model: { accountId: string; model: string } | null; topN: number; minScore: number }; helper: { accountId: string; model: string } | null; vectorCutoff: number; rewrite: { glossary: boolean; llm: boolean }; groundedDefault: boolean }): KnowledgeBase {
    this.kbRow(kbId);
    const rerankModel = s.rerank.model ? this.modelRef(s.rerank.model, "rerank") : null;
    const helper = s.helper ? this.modelRef(s.helper, "chat") : null;
    if (s.rerank.mode === "model" && !rerankModel) throw new KnowledgeError("bad_request", "Choose a rerank model, or another rerank mode");
    if (s.rerank.mode === "llm" && !helper) throw new KnowledgeError("bad_request", "Choose the chat model that scores passages, or another rerank mode");
    if (s.rerank.mode === "builtin" && !this.builtinRerank) throw new KnowledgeError("bad_request", "The built-in reranker is not available in this installation");
    const next: KnowledgeSettings = knowledgeSettings({ ...s, rerank: { ...s.rerank, model: rerankModel }, helper });
    this.db.prepare("UPDATE kb SET settings_json = ? WHERE id = ?").run(JSON.stringify(next), kbId);
    return this.get(kbId);
  }

  /** True when this installation can run the built-in reranker (a pack may still have to be installed). */
  builtinRerankAvailable(): boolean {
    return !!this.builtinRerank;
  }

  /** The glossary, read again when the user's file changed. */
  private glossaryCache: { mtime: string; g: Glossary; error?: string } | undefined;
  glossary(): { glossary: Glossary; error?: string } {
    const stamp = (f: string | undefined) => {
      try {
        return f ? statSync(f).mtimeMs : 0;
      } catch {
        return 0;
      }
    };
    let packFiles: string[] = [];
    try {
      packFiles = this.packGlossaries?.() ?? [];
    } catch {
      packFiles = [];
    }
    const mtime = [this.glossaryFile, ...packFiles].map((f) => `${f ?? ""}@${stamp(f)}`).join("|");
    if (!this.glossaryCache || this.glossaryCache.mtime !== mtime) {
      const l = loadGlossary(this.glossaryFile);
      const m = withGlossaryFiles(l.glossary, packFiles);
      const error = [l.error, ...m.errors].filter(Boolean).join("; ");
      this.glossaryCache = { mtime, g: m.glossary, ...(error ? { error } : {}) };
    }
    return { glossary: this.glossaryCache.g, ...(this.glossaryCache.error ? { error: this.glossaryCache.error } : {}) };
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
                  d.path, d.title, d.kind, d.url, c.cell_range, k.id AS kb_id, k.name AS kb_name,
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
    // Text files: cite the line of the match, not the start of the chunk. IFC: the element of the matched line.
    const line = r.line ? (matchLine(lines, ranges, s.start, s.end) ?? r.line) : undefined;
    const range = matchRef(lines, r.text, ranges) ?? r.cell_range;
    const name = r.path.split("/").pop() ?? r.path;
    return {
      chunkId: r.id, kbId: r.kb_id, kbName: r.kb_name, documentId: r.document_id, path: r.path, title: r.title,
      ...(r.page ? { page: r.page } : {}), ...(line ? { line } : {}), ...(r.heading_path ? { heading: r.heading_path } : {}),
      snippet: s.snippet, marks: s.marks, text: r.text, score: r.score, kind: r.kind,
      ...(range ? { range } : {}), ...(r.url ? { url: r.url } : {}),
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
      try {
        const [qv] = await this.embedTexts(g.e, [query], "query", opts.signal);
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
                  d.path, d.title, d.kind, d.url, c.cell_range, k.id AS kb_id, k.name AS kb_name, 0 AS score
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

  /**
   * The agent's retrieval (8.3, Knowledge 3), per knowledge base with its own settings:
   * 1. query rewrite: the question, a glossary rewrite, an LLM rewrite or a variant without diacritics (at most 3);
   * 2. hybrid search for each query, fused with reciprocal rank fusion, duplicates merged;
   * 3. rerank the top N with the base's rerank model or helper chat model, and drop passages below
   *    the score floor; without rerank, drop meaning-only hits far below the best similarity;
   * then the bases' lists are fused by rank. The cut-off and floors are reported as `dropped`.
   */
  async retrieve(projectId: string, question: string, opts: SearchOptions & { signal?: AbortSignal; kbIds?: string[] } = {}): Promise<KnowledgeRetrieval> {
    const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 10)), 50);
    // kbIds: only these bases (an agent preset's knowledge list); an empty list reads none.
    const bases = (this.db.prepare("SELECT * FROM kb WHERE project_id = ? ORDER BY created_at").all(projectId) as unknown as KbRow[]).filter((b) => (!opts.kbId || b.id === opts.kbId) && (!opts.kbIds || opts.kbIds.includes(b.id)));
    const out: KnowledgeRetrieval = { hits: [], queries: [], dropped: { belowScore: 0, belowCutoff: 0 }, hybrid: false, notes: [] };
    if (!bases.length || !question.trim()) return out;
    const g = this.glossary();
    if (g.error) out.notes.push(`Glossary not read: ${g.error}`);
    // One LLM rewrite per helper model and question, shared by bases that use the same helper.
    const rewrites = new Map<string, Promise<{ queries: string[]; notes: string[] }>>();
    const perBase: KnowledgeHit[][] = [];
    const rerankers = new Set<string>();
    for (const b of bases) {
      const s = settingsOf(b);
      const llm = s.rewrite.llm && s.helper && this.providers ? { providers: this.providers, ref: s.helper } : undefined;
      const rkey = `${s.rewrite.glossary}|${llm ? `${llm.ref.accountId}\n${llm.ref.model}` : ""}`;
      if (!rewrites.has(rkey)) rewrites.set(rkey, rewriteQuery(question, g.glossary, { glossary: s.rewrite.glossary, ...(llm ? { llm } : {}), ...(opts.signal ? { signal: opts.signal } : {}) }));
      const rw = await rewrites.get(rkey)!;
      for (const n of rw.notes) if (!out.notes.includes(n)) out.notes.push(n);
      for (const q of rw.queries) if (!out.queries.includes(q)) out.queries.push(q);

      const lists: KnowledgeHit[][] = [];
      for (const q of rw.queries) {
        const r = await this.searchHybrid(projectId, q, { kbId: b.id, limit: CANDIDATES, ...(opts.path ? { path: opts.path } : {}), ...(opts.signal ? { signal: opts.signal } : {}) });
        out.hybrid ||= r.hybrid;
        if (r.note && !out.notes.includes(r.note)) out.notes.push(r.note);
        lists.push(r.hits);
      }
      // Fuse the queries' lists; a chunk keeps its first hit (snippet of the query that found it first).
      const first = new Map<number, KnowledgeHit>();
      const how = new Map<number, { kw: boolean; vec: boolean; sim?: number }>();
      for (const l of lists) {
        for (const h of l) {
          if (!first.has(h.chunkId)) first.set(h.chunkId, h);
          const m = how.get(h.chunkId) ?? { kw: false, vec: false };
          if (h.match === "keyword" || h.match === "both" || !h.match) m.kw = true;
          if (h.match === "vector" || h.match === "both") m.vec = true;
          if (h.similarity !== undefined) m.sim = Math.max(m.sim ?? -1, h.similarity);
          how.set(h.chunkId, m);
        }
      }
      let hits = (lists.length === 1 ? lists[0]!.map((h) => h.chunkId) : reciprocalRankFusion(lists, (h) => h.chunkId).map((f) => f.key as number)).map((id, i) => {
        const h = first.get(id)!;
        const m = how.get(id)!;
        return { ...h, ...(lists.length > 1 ? { score: 1 / (60 + i + 1) } : {}), match: m.kw && m.vec ? ("both" as const) : m.vec ? ("vector" as const) : ("keyword" as const), ...(m.sim !== undefined ? { similarity: m.sim } : {}) };
      });

      let reranked = false;
      if (s.rerank.mode !== "off" && hits.length) {
        const builtin = s.rerank.mode === "builtin";
        const ref = s.rerank.mode === "model" ? s.rerank.model : builtin ? null : s.helper;
        let by = ref?.model;
        try {
          const top = hits.slice(0, s.rerank.topN);
          const passages = top.map((h) => (h.heading ? `${h.heading}\n${h.text}` : h.text));
          let scores: number[];
          if (builtin) {
            if (!this.builtinRerank) throw new Error("the built-in reranker is not available in this installation");
            const r = await this.builtinRerank.rerank(question, passages, opts.signal);
            scores = r.scores;
            by = r.by;
          } else {
            if (!ref || !this.providers) throw new Error("no model chosen");
            scores = s.rerank.mode === "model" ? await rerankWithModel(this.providers, ref, question, passages, opts.signal) : await rerankWithLlm(this.providers, ref, question, passages, opts.signal);
          }
          const name = by ?? "built-in reranker";
          const scored = top.map((h, i) => ({ ...h, rerankScore: Math.round(scores[i]! * 1000) / 1000, rerankedBy: name })).sort((a, b) => b.rerankScore - a.rerankScore);
          const kept = scored.filter((h) => h.rerankScore >= s.rerank.minScore);
          out.dropped.belowScore += scored.length - kept.length;
          hits = kept;
          reranked = true;
          rerankers.add(name);
        } catch (err) {
          if (opts.signal?.aborted) throw err;
          out.notes.push(`Rerank with ${by ?? (builtin ? "the built-in reranker" : "the chosen model")} failed, so passages keep the search order: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (!reranked && s.vectorCutoff > 0) {
        const best = Math.max(-1, ...hits.flatMap((h) => (h.similarity !== undefined ? [h.similarity] : [])));
        if (best > 0) {
          const kept = hits.filter((h) => h.match !== "vector" || (h.similarity ?? 0) >= best * s.vectorCutoff);
          out.dropped.belowCutoff += hits.length - kept.length;
          hits = kept;
        }
      }
      perBase.push(hits);
    }
    const merged = perBase.length === 1 ? perBase[0]! : reciprocalRankFusion(perBase, (h) => h.chunkId).flatMap((f) => perBase.flatMap((l) => l.filter((h) => h.chunkId === f.key)).slice(0, 1));
    out.hits = merged.slice(0, limit);
    if (rerankers.size) out.rerankedBy = [...rerankers].join(", ");
    return out;
  }

  /** Chunk ids of documents whose path contains `path`. */
  private chunkFilter(path: string): (chunkId: number) => boolean {
    const ids = new Set(
      (this.db.prepare("SELECT c.id FROM kb_chunk c JOIN kb_document d ON d.id = c.document_id WHERE instr(lower(d.path), ?) > 0").all(path.toLowerCase()) as { id: number }[]).map((r) => r.id),
    );
    return (id) => ids.has(id);
  }

  /* ── Chunk table (8.4) ── */

  chunks(kbId: string, documentId: string, f: { text?: string; page?: number; embedded?: boolean; chunkId?: number; offset?: number; limit?: number } = {}): KnowledgeChunkPage {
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
    if (f.chunkId) {
      where.push("c.id = ?");
      args.push(f.chunkId);
    }
    if (f.embedded !== undefined) where.push(`v.chunk_id IS ${f.embedded ? "NOT " : ""}NULL`);
    const from = `FROM kb_chunk c LEFT JOIN kb_vector v ON v.chunk_id = c.id AND v.model = ? WHERE ${where.join(" AND ")}`;
    const key = emb ? modelKey(emb) : "";
    const total = (this.db.prepare(`SELECT COUNT(*) AS n ${from}`).get(key, ...args) as { n: number }).n;
    const offset = Math.max(0, Math.floor(f.offset ?? 0));
    const limit = Math.min(Math.max(1, Math.floor(f.limit ?? 50)), 200);
    const rows = this.db
      .prepare(`SELECT c.id, c.ordinal, c.page, c.line, c.cell_range, c.heading_path, c.tokens, c.text, v.chunk_id IS NOT NULL AS embedded ${from} ORDER BY c.ordinal LIMIT ? OFFSET ?`)
      .all(key, ...args, limit, offset) as { id: number; ordinal: number; page: number | null; line: number | null; cell_range: string | null; heading_path: string; tokens: number; text: string; embedded: number }[];
    const chunks: KnowledgeChunk[] = rows.map((r) => ({ id: r.id, ordinal: r.ordinal, page: r.page, line: r.line, ...(r.cell_range ? { range: r.cell_range } : {}), heading: r.heading_path, tokens: r.tokens, embedded: !!r.embedded, text: r.text }));
    return { total, offset, chunks };
  }

  /** Bases of the project that hold a document at this path. */
  basesWithPath(projectId: string, path: string): string[] {
    return (this.db.prepare("SELECT DISTINCT k.id FROM kb k JOIN kb_document d ON d.kb_id = k.id WHERE k.project_id = ? AND d.path = ?").all(projectId, path) as { id: string }[]).map((r) => r.id);
  }

  /** Reads the PDF at this path again in every base of the project (its scanned tables changed in review). */
  refreshPath(projectId: string, path: string): number {
    const rows = this.db.prepare("SELECT d.id FROM kb_document d JOIN kb k ON k.id = d.kb_id WHERE k.project_id = ? AND d.path = ? AND d.kind = 'pdf'").all(projectId, path) as { id: string }[];
    for (const r of rows) this.queue.set(r.id, true);
    if (rows.length) this.kick();
    return rows.length;
  }

  /** Tables found in a PDF of the base (from the worker's cache; nothing is read again). */
  tables(kbId: string, documentId: string): KnowledgeTables {
    const d = this.db.prepare("SELECT * FROM kb_document WHERE id = ? AND kb_id = ?").get(documentId, kbId) as DocRow | undefined;
    if (!d) throw new KnowledgeError("not_found", "Document not found");
    if (d.kind !== "pdf") throw new KnowledgeError("bad_request", "Only PDF documents have tables");
    const t = d.sha256 ? this.formats?.cachedTables(d.sha256) : undefined;
    return { documentId: d.id, path: d.path, tables: t?.tables ?? [], scanned: t?.scanned ?? [] };
  }

  /**
   * Vectors for memory retrieval (7.3) from the embedding model a knowledge base of the project
   * already uses, only when that model runs on this PC or the LAN: memories never go to a cloud
   * embedding endpoint for this. Undefined when the project has no such model.
   */
  async embedLocal(projectId: string, texts: string[], kind: "query" | "passage", signal?: AbortSignal): Promise<{ model: string; vectors: number[][] } | undefined> {
    const rows = this.db.prepare("SELECT * FROM kb WHERE project_id = ? AND embedding_json IS NOT NULL ORDER BY created_at").all(projectId) as unknown as KbRow[];
    for (const r of rows) {
      const emb = embeddingOf(r);
      if (!emb || (emb.where !== "this-pc" && emb.where !== "lan")) continue;
      if (emb.accountId === LOCAL_EMBEDDING_ACCOUNT ? !this.local : !this.providers?.get(emb.accountId)?.embed) continue;
      const vectors = await this.embedTexts(emb, texts, kind, signal);
      return vectors.length === texts.length ? { model: `${emb.accountId}|${emb.model}`, vectors } : undefined;
    }
    return undefined;
  }

  /** The query vector of a base's model (the probe): goes where the model is, like a search. */
  async embedQuery(kbId: string, text: string, signal?: AbortSignal): Promise<number[]> {
    const emb = embeddingOf(this.kbRow(kbId));
    if (!emb) throw new KnowledgeError("bad_request", "This knowledge base has no embedding model, so it has no vectors to map");
    const [v] = await this.embedTexts(emb, [text], "query", signal);
    if (!v?.length) throw new Error("The model returned no vector for the query");
    return v;
  }

  /** The base's embedding model, or null (checks the base exists). */
  embeddingOf(kbId: string): KnowledgeEmbedding | null {
    return embeddingOf(this.kbRow(kbId));
  }

  /* ── Helpers ── */

  /** Deletes the chunks of a document. With `keepVectors` returns their vectors by embedded text (heading and text). */
  private dropChunks(docId: string, keepVectors = false): Map<string, { model: string; dims: number; vector: Uint8Array }[]> {
    const d = this.db.prepare("SELECT kb_id FROM kb_document WHERE id = ?").get(docId) as { kb_id: string } | undefined;
    const kept = new Map<string, { model: string; dims: number; vector: Uint8Array }[]>();
    // A document read for the first time has nothing to delete: skip the four statements.
    if (!this.db.prepare("SELECT 1 FROM kb_chunk WHERE document_id = ? LIMIT 1").get(docId)) return kept;
    if (keepVectors) {
      const old = this.db
        .prepare("SELECT c.heading_path, c.text, v.model, v.dims, v.vector FROM kb_chunk c JOIN kb_vector v ON v.chunk_id = c.id WHERE c.document_id = ?")
        .all(docId) as { heading_path: string; text: string; model: string; dims: number; vector: Uint8Array }[];
      for (const o of old) {
        const key = embedKey(o.heading_path, o.text);
        const list = kept.get(key);
        const item = { model: o.model, dims: o.dims, vector: new Uint8Array(o.vector) };
        if (list) list.push(item);
        else kept.set(key, [item]);
      }
    }
    // Vectors go with their chunks (foreign key); the in-memory copy must go too.
    this.db.prepare("DELETE FROM kb_vector WHERE chunk_id IN (SELECT id FROM kb_chunk WHERE document_id = ?)").run(docId);
    if (d) this.vectors.invalidate?.(d.kb_id);
    this.db.prepare("DELETE FROM kb_chunk_fts WHERE rowid IN (SELECT id FROM kb_chunk WHERE document_id = ?)").run(docId);
    this.db.prepare("DELETE FROM kb_chunk WHERE document_id = ?").run(docId);
    return kept;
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
