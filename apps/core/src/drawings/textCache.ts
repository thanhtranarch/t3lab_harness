import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PdfTextContent } from "./pdf.js";

/** Bump when the text layer format or how it is read changes: older cache files are then ignored and replaced. */
export const TEXT_CACHE_VERSION = 1;
/** Default size limit of the cache folder. */
export const TEXT_CACHE_MAX_BYTES = 1024 * 1024 * 1024;

interface Stored extends PdfTextContent {
  v: number;
  sha: string;
}

/**
 * The PDF text layer kept on disk per file SHA-256 (<dir>/<sha>.json), so a set opens from here
 * after a restart instead of being read by pdf.js again. A changed file has a new hash, so it is
 * read again. Files from another format version or damaged files count as a miss.
 * When the folder grows past `maxBytes`, the files used longest ago are removed first.
 */
export class PdfTextCache {
  constructor(
    private readonly dir: string,
    private readonly maxBytes = TEXT_CACHE_MAX_BYTES,
    private readonly version = TEXT_CACHE_VERSION,
  ) {}

  private file(sha: string): string {
    return join(this.dir, `${sha}.json`);
  }

  get(sha: string): PdfTextContent | undefined {
    const f = this.file(sha);
    let raw: string;
    try {
      raw = readFileSync(f, "utf8");
    } catch {
      return undefined;
    }
    try {
      const s = JSON.parse(raw) as Partial<Stored>;
      if (s.v !== this.version) return undefined; // another version: replaced on the next put
      if (s.sha !== sha || !Array.isArray(s.pages) || !Array.isArray(s.outline) || !(s.labels === null || Array.isArray(s.labels))) throw new Error("bad shape");
      try {
        const now = new Date();
        utimesSync(f, now, now); // used just now: removed last
      } catch {
        // read-only folder: still a hit
      }
      return { pages: s.pages, labels: s.labels, outline: s.outline };
    } catch {
      rmSync(f, { force: true }); // corrupt file
      return undefined;
    }
  }

  put(sha: string, text: PdfTextContent): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      const f = this.file(sha);
      const tmp = `${f}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ v: this.version, sha, pages: text.pages, labels: text.labels, outline: text.outline } satisfies Stored));
      renameSync(tmp, f);
      this.trim(f);
    } catch {
      // The cache is only a speed-up: a full disk or a locked file must not fail the read.
    }
  }

  /** Removes the files used longest ago until the folder fits the limit; `keep` (just written) is never removed. */
  trim(keep?: string): void {
    if (!existsSync(this.dir)) return;
    const files = readdirSync(this.dir)
      .filter((n) => n.endsWith(".json"))
      .map((n) => {
        const p = join(this.dir, n);
        const s = statSync(p, { throwIfNoEntry: false });
        return s ? { p, size: s.size, t: s.mtimeMs } : undefined;
      })
      .filter((x): x is { p: string; size: number; t: number } => !!x)
      .sort((a, b) => a.t - b.t);
    let total = files.reduce((n, x) => n + x.size, 0);
    for (const x of files) {
      if (total <= this.maxBytes) break;
      if (x.p === keep) continue;
      rmSync(x.p, { force: true });
      total -= x.size;
    }
  }

  /** Removes everything (for "clear data"). */
  clear(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
