import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { DrawingFile, DrawingSet, VisionPageRead, WorkerScanTable } from "@t3lab/protocol";
import { insideRootReal } from "../tools/files.js";
import { readPdfText } from "./pdf.js";
import { PdfTextCache } from "./textCache.js";
import { indexSheets, type OutlineEntry, type PageText, type TextItem, type VisionSheetFields } from "./sheets.js";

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
  /** SHA-256 of the file's content (scanned tables are kept under it, like the knowledge base's caches). */
  sha: string;
  /** Answers of the page reader model per page (drawings/vision.ts): whole page text and title block fields. */
  vision: Record<number, { page?: VisionPageRead; titleBlock?: VisionPageRead }>;
}

/**
 * The lines of a vision read as text items. The model gives no positions, so each line gets a
 * band down the page in reading order (marked `vision`, so a hit does not claim a place on the
 * sheet); handwritten notes keep a "[handwritten]" mark in their text.
 */
export function visionItems(r: Pick<VisionPageRead, "lines">, width: number, height: number): TextItem[] {
  const lines = r.lines.filter((l) => l.text.trim());
  const step = height / Math.max(1, lines.length);
  const h = Math.min(step * 0.8, 12);
  return lines.map((l, i) => ({ str: l.handwritten ? `[handwritten] ${l.text.trim()}` : l.text.trim(), x: 0, y: i * step + (step - h) / 2, w: width, h, vision: true as const }));
}

/** Title block fields for the sheet index: a title block read wins over the fields of a whole page read. */
export function visionFields(open: Pick<OpenSet, "vision" | "pages">): (VisionSheetFields | undefined)[] {
  return open.pages.map((_, i) => {
    const v = open.vision[i + 1];
    if (!v?.page && !v?.titleBlock) return undefined;
    const f = { ...(v.page?.fields ?? {}), ...(v.titleBlock?.fields ?? {}) };
    return { model: (v.titleBlock ?? v.page)!.model, ...(f.number ? { number: f.number } : {}), ...(f.name ? { name: f.name } : {}), ...(f.revision ? { revision: f.revision } : {}) };
  });
}

/** One page as the OCR worker returns it. */
export interface OcrPage {
  page: number;
  width: number;
  height: number;
  items: (TextItem & { conf: number })[];
  /** Tables found on the page (stage 1 of scanned tables); missing in results cached before they existed. */
  tables?: WorkerScanTable[];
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
  /** Folder for the cached PDF text layer (per file SHA-256); none means every open reads the PDF with pdf.js. */
  textDir?: string;
  /** Size limit of the text cache folder in bytes (files used longest ago are removed first). */
  textMaxBytes?: number;
}

/** The one place a file's content hash is made. */
export const fileSha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const reindex = (open: OpenSet) => {
  open.set.sheets = indexSheets(open.pages, open.labels, open.outline, visionFields(open));
};

/**
 * Drawing sets of a project folder. Each PDF is read once and kept (a few at a
 * time) until its size or date changes, so tools and the viewer share one index.
 * OCR text of scanned pages is cached on disk and added when a set opens.
 */
export class DrawingIndex {
  private readonly cache = new Map<string, OpenSet>();
  private readonly loading = new Map<string, Promise<OpenSet>>();
  private readonly keep: number;
  /** OCR results of this session (also without a cache folder). */
  private readonly memo = new Map<string, OcrPage>();

  /** Called for each page read with OCR (also from the cache), so its tables can be stored (tables/scan.ts). */
  onOcrPage: ((open: OpenSet, r: OcrPage) => void) | undefined;

  /** Stored page reader answers of a file version (drawings/vision.ts), applied when a set opens. */
  visionOf: ((sha: string) => VisionPageRead[]) | undefined;

  private readonly textCache: PdfTextCache | undefined;

  constructor(private readonly opts: DrawingIndexOptions = {}) {
    this.keep = opts.keep ?? 6;
    this.textCache = opts.textDir ? new PdfTextCache(opts.textDir, opts.textMaxBytes) : undefined;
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
    // The real path: a symlink or junction in the project folder that points out of it is refused.
    const file = await insideRootReal(rootFolder, path);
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
        const bytes = await readFile(file);
        const sha = fileSha(bytes);
        let text = this.textCache?.get(sha);
        if (!text) {
          text = await readPdfText(new Uint8Array(bytes));
          this.textCache?.put(sha, text);
        }
        const open: OpenSet = {
          set: { path: rel, pages: text.pages.length, sheets: [] },
          pages: text.pages,
          file,
          labels: text.labels,
          outline: text.outline,
          layer: text.pages.map((pg) => pg.items),
          key,
          sha,
          vision: {},
        };
        for (const v of this.visionOf?.(sha) ?? []) if (v.page >= 1 && v.page <= text.pages.length) open.vision[v.page] = { ...open.vision[v.page], [v.mode === "page" ? "page" : "titleBlock"]: v };
        text.pages.forEach((_, i) => {
          const cached = this.readCache(key, i + 1);
          if (cached) this.apply(open, cached);
          else this.applyVision(open, i + 1);
        });
        reindex(open);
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
      this.onOcrPage?.(open, r);
      onPage?.(n, r);
    }
    reindex(open);
    return open;
  }

  /** Keeps a page reader answer on the open set: its text replaces the page's OCR text, its fields fill the sheet index. */
  setVision(open: OpenSet, r: VisionPageRead): void {
    open.vision[r.page] = { ...open.vision[r.page], [r.mode === "page" ? "page" : "titleBlock"]: r };
    this.applyVision(open, r.page);
    reindex(open);
  }

  /** The page's text-layer items plus the vision lines, when the page reader read the whole page. */
  private applyVision(open: OpenSet, page: number): void {
    const r = open.vision[page]?.page;
    const pg = open.pages[page - 1];
    if (!r || !pg) return;
    open.pages[page - 1] = { width: pg.width, height: pg.height, items: [...open.layer[page - 1]!, ...visionItems(r, pg.width, pg.height)], ...(pg.ocr ? { ocr: true } : {}), vision: true };
  }

  /** Adds OCR items to a page, scaled to the page size pdf.js reports. */
  private apply(open: OpenSet, r: OcrPage): void {
    const i = r.page - 1;
    const page = open.pages[i];
    if (!page) return;
    const sx = r.width ? page.width / r.width : 1;
    const sy = r.height ? page.height / r.height : 1;
    const layer = open.layer[i]!;
    // On a page with a text layer only the scanned areas count: OCR lines on top of layer text are left out.
    const onLayer = (t: TextItem) => layer.some((l) => t.x + t.w / 2 >= l.x && t.x + t.w / 2 <= l.x + l.w && t.y + t.h / 2 >= l.y - 2 && t.y + t.h / 2 <= l.y + l.h + 2);
    const items = r.items.map((t) => ({ str: t.str, x: t.x * sx, y: t.y * sy, w: t.w * sx, h: t.h * sy })).filter((t) => !layer.length || !onLayer(t));
    open.pages[i] = { width: page.width, height: page.height, items: [...layer, ...items], ocr: true };
    // A page the page reader read keeps the model's text (OCR is kept for its tables).
    this.applyVision(open, r.page);
  }

  private cacheFile(key: string, page: number): string | undefined {
    return this.opts.ocrDir ? join(this.opts.ocrDir, key, `p${page}.json`) : undefined;
  }

  /** The OCR result of a page read earlier, without reading it again. */
  ocrResult(open: OpenSet, page: number): OcrPage | undefined {
    return this.readCache(open.key, page) ?? this.memo.get(`${open.key}:${page}`);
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
    this.memo.set(`${key}:${r.page}`, r);
    if (this.memo.size > 200) this.memo.delete(this.memo.keys().next().value!);
    const f = this.cacheFile(key, r.page);
    if (!f) return;
    mkdirSync(join(this.opts.ocrDir!, key), { recursive: true });
    writeFileSync(f, JSON.stringify(r));
  }
}
