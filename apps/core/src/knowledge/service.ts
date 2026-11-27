/**
 * Knowledge bases of a project (docs/architecture.md 8, step 10 "Knowledge 1"):
 * PDFs with a text layer and text files from the project folder, read in the
 * background, chunked (chunk.ts) and indexed for keyword search with SQLite FTS5.
 * A file whose content hash did not change is not read again.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import {
  DEFAULT_CHUNKING,
  KNOWLEDGE_TEXT_EXTENSIONS,
  type ChunkSettings,
  type KnowledgeBase,
  type KnowledgeDocKind,
  type KnowledgeDocStatus,
  type KnowledgeDocument,
  type KnowledgeFile,
  type KnowledgeHit,
  type SheetBox,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Store } from "../bus/store.js";
import type { Db } from "../db/database.js";
import { MAX_PDF_BYTES, type DrawingIndex } from "../drawings/index.js";
import { readPdfText } from "../drawings/pdf.js";
import { fold, pageTextSource, type OutlineEntry, type PageText } from "../drawings/sheets.js";
import { insideRoot } from "../tools/files.js";
import { chunkPdf, chunkText, documentTitle, ftsQuery, matchBox, matchLine, matchRanges, snippet, type Chunk, type ChunkLine } from "./chunk.js";

/** Larger text files are refused (they are logs or data dumps, not documents). */
export const MAX_TEXT_BYTES = 20 * 1024 * 1024;
const MAX_FILES_PER_KB = 5000;
const MAX_LISTED = 2000;

const slash = (p: string) => p.split(sep).join("/");
export function kindOf(path: string): KnowledgeDocKind | undefined {
  const p = path.toLowerCase();
  if (p.endsWith(".pdf")) return "pdf";
  return KNOWLEDGE_TEXT_EXTENSIONS.some((e) => p.endsWith(e)) ? "text" : undefined;
}

interface KbRow { id: string; project_id: string; name: string; sources_json: string; excluded_json: string; chunking_json: string; created_at: string }
interface DocRow {
  id: string; kb_id: string; path: string; kind: KnowledgeDocKind; title: string; sha256: string | null; size: number; mtime_ms: number;
  status: KnowledgeDocStatus; pages: number | null; chunks: number; scanned_pages: number; error: string | null; indexed_at: string | null;
}
interface HitRow {
  id: number; document_id: string; page: number | null; line: number | null; heading_path: string; text: string; lines_json: string | null; bbox_json: string | null;
  path: string; title: string; kind: KnowledgeDocKind; kb_id: string; kb_name: string; score: number;
}

const toDoc = (r: DocRow): KnowledgeDocument => ({
  id: r.id, kbId: r.kb_id, path: r.path, kind: r.kind, status: r.status, pages: r.pages, chunks: r.chunks, scannedPages: r.scanned_pages, size: r.size,
  ...(r.error ? { error: r.error } : {}), indexedAt: r.indexed_at,
});

export interface SearchOptions {
  kbId?: string;
  limit?: number;
  /** Only documents whose path contains this text. */
  path?: string;
}

export class KnowledgeError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

export class KnowledgeService {
  /** Document id → read even if unchanged. */
  private readonly queue = new Map<string, boolean>();
  private running: Promise<void> | undefined;
  private closed = false;

  constructor(
    private readonly db: Db,
    private readonly store: Store,
    private readonly drawings?: DrawingIndex,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /* ── Knowledge bases ── */

  private kbRow(id: string): KbRow {
    const r = this.db.prepare("SELECT * FROM kb WHERE id = ?").get(id) as KbRow | undefined;
    if (!r) throw new KnowledgeError("not_found", "Knowledge base not found");
    return r;
  }

  private toKb(r: KbRow): KnowledgeBase {
    const docs = this.db.prepare("SELECT * FROM kb_document WHERE kb_id = ? ORDER BY path").all(r.id) as unknown as DocRow[];
    return { id: r.id, projectId: r.project_id, name: r.name, createdAt: r.created_at, sources: JSON.parse(r.sources_json), chunking: JSON.parse(r.chunking_json), documents: docs.map(toDoc) };
  }

  get(id: string): KnowledgeBase {
    return this.toKb(this.kbRow(id));
  }

  list(projectId: string): KnowledgeBase[] {
    return (this.db.prepare("SELECT * FROM kb WHERE project_id = ? ORDER BY created_at").all(projectId) as unknown as KbRow[]).map((r) => this.toKb(r));
  }

  create(projectId: string, name: string, chunking: ChunkSettings = DEFAULT_CHUNKING): KnowledgeBase {
    if (!this.store.getProject(projectId)) throw new KnowledgeError("not_found", "Project not found");
    const id = `kb_${ulid()}`;
    this.db.prepare("INSERT INTO kb (id, project_id, name, chunking_json, created_at) VALUES (?, ?, ?, ?, ?)").run(id, projectId, name.trim(), JSON.stringify(chunking), this.now().toISOString());
    return this.get(id);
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
      while (this.queue.size && !this.closed) {
        const [id, force] = this.queue.entries().next().value!;
        this.queue.delete(id);
        await this.ingest(id, force).catch(() => {});
        // Let chats and other requests run between documents.
        await new Promise((r) => setImmediate(r));
      }
    })().finally(() => {
      this.running = undefined;
      if (this.queue.size && !this.closed) this.kick();
    });
  }

  /** Resolves when nothing is queued or being read (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  async close(): Promise<void> {
    this.closed = true;
    this.queue.clear();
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
      if (!force && wasIndexed && d.size === s.size && d.mtime_ms === s.mtimeMs) return this.setStatus(id, "indexed");
      const limit = d.kind === "pdf" ? MAX_PDF_BYTES : MAX_TEXT_BYTES;
      if (s.size > limit) throw new Error(`The file is ${Math.round(s.size / 1048576)} MB; the limit is ${limit / 1048576} MB`);
      this.setStatus(id, "parsing");
      const buf = await readFile(file);
      const sha = createHash("sha256").update(buf).digest("hex");
      if (!force && wasIndexed && d.sha256 === sha) {
        this.db.prepare("UPDATE kb_document SET status = 'indexed', size = ?, mtime_ms = ? WHERE id = ?").run(s.size, s.mtimeMs, id);
        return;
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
    return rows.map((r) => {
      const ranges = matchRanges(r.text, query);
      const s = snippet(r.text, ranges);
      const lines = r.lines_json ? (JSON.parse(r.lines_json) as ChunkLine[]) : undefined;
      const box = matchBox(lines, ranges, s.start, s.end) ?? (r.bbox_json ? (JSON.parse(r.bbox_json) as SheetBox) : undefined);
      // Text files: cite the line of the match, not the start of the chunk.
      const line = r.line ? (matchLine(lines, ranges, s.start, s.end) ?? r.line) : undefined;
      const name = r.path.split("/").pop() ?? r.path;
      return {
        kbId: r.kb_id, kbName: r.kb_name, documentId: r.document_id, path: r.path, title: r.title,
        ...(r.page ? { page: r.page } : {}), ...(line ? { line } : {}), ...(r.heading_path ? { heading: r.heading_path } : {}),
        snippet: s.snippet, marks: s.marks, text: r.text, score: r.score,
        ...(box ? { box } : {}),
        ...(r.kind === "pdf" && r.page ? { ref: { path: r.path, page: r.page, ...(box ? { box } : {}), label: `${name}, p. ${r.page}` } } : {}),
      };
    });
  }

  /* ── Helpers ── */

  private dropChunks(docId: string): void {
    this.db.prepare("DELETE FROM kb_chunk_fts WHERE rowid IN (SELECT id FROM kb_chunk WHERE document_id = ?)").run(docId);
    this.db.prepare("DELETE FROM kb_chunk WHERE document_id = ?").run(docId);
  }

  private dropDoc(docId: string): void {
    this.dropChunks(docId);
    this.db.prepare("DELETE FROM kb_document WHERE id = ?").run(docId);
    this.queue.delete(docId);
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
