import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { DrawingFile, DrawingSet } from "@t3lab/protocol";
import { insideRoot } from "../tools/files.js";
import { readPdfText } from "./pdf.js";
import { indexSheets, type PageText } from "./sheets.js";

const MAX_FILES = 500;
/** Larger files are refused rather than read into memory. */
export const MAX_PDF_BYTES = 400 * 1024 * 1024;

export interface OpenSet {
  set: DrawingSet;
  pages: PageText[];
}

export const isPdf = (p: string) => p.toLowerCase().endsWith(".pdf");
const slash = (p: string) => p.split(sep).join("/");

/**
 * Drawing sets of a project folder. Each PDF is read once and kept (a few at a
 * time) until its size or date changes, so tools and the viewer share one index.
 */
export class DrawingIndex {
  private readonly cache = new Map<string, OpenSet>();
  private readonly loading = new Map<string, Promise<OpenSet>>();

  constructor(private readonly keep = 6) {}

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
    const key = `${file}|${s.size}|${s.mtimeMs}`;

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
        const set: DrawingSet = { path: rel, pages: text.pages.length, sheets: indexSheets(text.pages, text.labels, text.outline) };
        const open = { set, pages: text.pages };
        for (const k of this.cache.keys()) if (k.startsWith(`${file}|`)) this.cache.delete(k); // older versions of the file
        this.cache.set(key, open);
        while (this.cache.size > this.keep) this.cache.delete(this.cache.keys().next().value!);
        return open;
      })().finally(() => this.loading.delete(key));
      this.loading.set(key, p);
    }
    return p;
  }
}
