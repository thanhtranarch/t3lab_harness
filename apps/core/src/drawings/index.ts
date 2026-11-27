import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { DrawingFile, DrawingSet } from "@t3lab/protocol";
import { insideRoot } from "../tools/files.js";
import { readPdfText } from "./pdf.js";
import { indexSheets, type OutlineEntry, type PageText, type TextItem } from "./sheets.js";

const MAX_FILES = 500;
/** Larger files are refused rather than read into memory. */
export const MAX_PDF_BYTES = 400 * 1024 * 1024;

export interface OpenSet {
  set: DrawingSet;
  /** Text per page: the text layer plus any OCR text. */
  pages: PageText[];
  /** Absolute path of the PDF. */
  file: string;
  labels: string[] | null;
  outline: OutlineEntry[];
  /** Text-layer items per page, kept apart so OCR can be applied again. */
  layer: TextItem[][];
  /** Names the file version: OCR results are cached under it. */
  key: string;
}

/** One page as the OCR worker returns it. */
export interface OcrPage {
  page: number;
  width: number;
  height: number;
  items: (TextItem & { conf: number })[];
  ms: number;
}

/** What reads scanned pages: the Python knowledge worker, or a fake in tests. */
export interface OcrEngine {
  request<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T>;
}

export const isPdf = (p: string) => p.toLowerCase().endsWith(".pdf");
const slash = (p: string) => p.split(sep).join("/");

export interface DrawingIndexOptions {
  /** Sets kept in memory. */
  keep?: number;
  /** Folder for cached OCR results; none means OCR results live only in memory. */
  ocrDir?: string;
  ocr?: OcrEngine;
}

/**
 * Drawing sets of a project folder. Each PDF is read once and kept (a few at a
 * time) until its size or date changes, so tools and the viewer share one index.
 * OCR text of scanned pages is cached on disk and added when a set opens.
 */
export class DrawingIndex {
  private readonly cache = new Map<string, OpenSet>();
  private readonly loading = new Map<string, Promise<OpenSet>>();
  private readonly keep: number;

  constructor(private readonly opts: DrawingIndexOptions = {}) {
    this.keep = opts.keep ?? 6;
  }

  get canOcr(): boolean {
    return !!this.opts.ocr;
  }

  async list(rootFolder: string, signal?: AbortSignal): Promise<DrawingFile[]> {
    const root = resolve(rootFolder);
    const out: DrawingFile[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (out.length >= MAX_FILES || depth > 12 || signal?.aborted) return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return; // unreadable folder
      }
      for (const e of entries) {
        if (e.name.startsWith(".") || e.name === "node_modules") continue;
        const full = join(dir, e.name);
        if (e.isDirectory()) await walk(full, depth + 1);
        else if (e.isFile() && isPdf(e.name)) {
          const s = await stat(full).catch(() => undefined);
          if (s) out.push({ path: slash(relative(root, full)), size: s.size, modified: s.mtime.toISOString() });
        }
        if (out.length >= MAX_FILES) return;
      }
    };
    await walk(root, 0);
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Sheet index and page text of one PDF, path relative to the project folder. Callers share one read. */
  async open(rootFolder: string, path: string): Promise<OpenSet> {
    if (!isPdf(path)) throw new Error(`${path} is not a PDF file`);
    const file = insideRoot(rootFolder, path);
    const s = await stat(file).catch(() => undefined);
    if (!s?.isFile()) throw new Error(`File not found in the project folder: ${path}`);
    if (s.size > MAX_PDF_BYTES) throw new Error(`${path} is ${Math.round(s.size / 1048576)} MB; the limit is ${MAX_PDF_BYTES / 1048576} MB`);
    const rel = slash(relative(resolve(rootFolder), file));
    const key = createHash("sha256").update(`${file}|${s.size}|${s.mtimeMs}`).digest("hex").slice(0, 32);

    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit); // most recently used last
      return hit;
    }
    let p = this.loading.get(key);
    if (!p) {
      p = (async () => {
        const text = await readPdfText(new Uint8Array(await readFile(file)));
        const open: OpenSet = {
          set: { path: rel, pages: text.pages.length, sheets: [] },
          pages: text.pages,
          file,
          labels: text.labels,
          outline: text.outline,
          layer: text.pages.map((pg) => pg.items),
          key,
        };
        text.pages.forEach((_, i) => {
          const cached = this.readCache(key, i + 1);
          if (cached) this.apply(open, cached);
        });
        open.set.sheets = indexSheets(open.pages, open.labels, open.outline);
        for (const [k, v] of this.cache) if (v.file === file) this.cache.delete(k); // older versions of the file
        this.cache.set(key, open);
        while (this.cache.size > this.keep) this.cache.delete(this.cache.keys().next().value!);
        return open;
      })().finally(() => this.loading.delete(key));
      this.loading.set(key, p);
    }
    return p;
  }

  /**
   * Reads pages with OCR (one at a time), caches the result and updates the sheet
   * index. Pages already read are not read again. `onPage` reports progress.
   */
  async ocr(rootFolder: string, path: string, pages: number[], signal?: AbortSignal, onPage?: (page: number, r: OcrPage) => void): Promise<OpenSet> {
    if (!this.opts.ocr) throw new Error("OCR is not available in this setup");
    const open = await this.open(rootFolder, path);
    for (const n of [...new Set(pages)].sort((a, b) => a - b)) {
      if (n < 1 || n > open.set.pages) throw new Error(`${open.set.path} has ${open.set.pages} pages`);
      if (signal?.aborted) throw new Error("Cancelled");
      let r = this.readCache(open.key, n);
      if (!r) {
        r = await this.opts.ocr.request<OcrPage>("ocr_page", { path: open.file, page: n }, signal);
        this.writeCache(open.key, r);
      }
      this.apply(open, r);
      onPage?.(n, r);
    }
    open.set.sheets = indexSheets(open.pages, open.labels, open.outline);
    return open;
  }

  /** Adds OCR items to a page, scaled to the page size pdf.js reports. */
  private apply(open: OpenSet, r: OcrPage): void {
    const i = r.page - 1;
    const page = open.pages[i];
    if (!page) return;
    const sx = r.width ? page.width / r.width : 1;
    const sy = r.height ? page.height / r.height : 1;
    const items = r.items.map((t) => ({ str: t.str, x: t.x * sx, y: t.y * sy, w: t.w * sx, h: t.h * sy }));
    open.pages[i] = { width: page.width, height: page.height, items: [...open.layer[i]!, ...items], ocr: true };
  }

  private cacheFile(key: string, page: number): string | undefined {
    return this.opts.ocrDir ? join(this.opts.ocrDir, key, `p${page}.json`) : undefined;
  }

  private readCache(key: string, page: number): OcrPage | undefined {
    const f = this.cacheFile(key, page);
    if (!f) return undefined;
    try {
      return JSON.parse(readFileSync(f, "utf8")) as OcrPage;
    } catch {
      return undefined;
    }
  }

  private writeCache(key: string, r: OcrPage): void {
    const f = this.cacheFile(key, r.page);
    if (!f) return;
    mkdirSync(join(this.opts.ocrDir!, key), { recursive: true });
    writeFileSync(f, JSON.stringify(r));
  }
}
