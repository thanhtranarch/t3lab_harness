/// <reference path="./pdfjs-worker.d.ts" />
/**
 * Reads the text layer, page labels and bookmarks of a PDF with pdf.js (no rendering).
 * Runs in the Core process; the viewer in the UI renders the pages itself.
 */
import type { OutlineEntry, PageText, TextItem } from "./sheets.js";

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let lib: Promise<PdfJs> | undefined;

/** pdf.js runs its "worker" on the main thread in Node when globalThis.pdfjsWorker is set. Bundles cleanly. */
function pdfjs(): Promise<PdfJs> {
  lib ??= (async () => {
    const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    return import("pdfjs-dist/legacy/build/pdf.mjs");
  })();
  return lib;
}

export interface PdfTextContent {
  pages: PageText[];
  labels: string[] | null;
  outline: OutlineEntry[];
}

type Matrix = [number, number, number, number, number, number];
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Box of one text run on the page as shown, from its text matrix and the page's view transform. */
export function itemBox(transform: Matrix, width: number, height: number, view: Matrix): Omit<TextItem, "str"> {
  const [a, b, c, d, e, f] = transform;
  const fs = Math.hypot(c, d) || height || 1;
  const h = height || fs;
  const ul = Math.hypot(a, b) || 1;
  const vl = Math.hypot(c, d) || 1;
  const u: [number, number] = [a / ul, b / ul];
  const v: [number, number] = [c / vl, d / vl];
  // From the descender (0.2 em below the baseline) to the top of the em box.
  const base: [number, number] = [e - v[0] * h * 0.2, f - v[1] * h * 0.2];
  const pts = [
    base,
    [base[0] + u[0] * width, base[1] + u[1] * width],
    [base[0] + v[0] * h * 1.2, base[1] + v[1] * h * 1.2],
    [base[0] + u[0] * width + v[0] * h * 1.2, base[1] + u[1] * width + v[1] * h * 1.2],
  ].map(([x, y]) => apply(view, x!, y!));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const r = (n: number) => Math.round(n * 100) / 100;
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x: r(x), y: r(y), w: r(Math.max(...xs) - x), h: r(Math.max(...ys) - y) };
}

export async function readPdfText(data: Uint8Array, signal?: AbortSignal): Promise<PdfTextContent> {
  const { getDocument, VerbosityLevel } = await pdfjs();
  const task = getDocument({ data, useSystemFonts: false, disableFontFace: true, verbosity: VerbosityLevel.ERRORS, stopAtErrors: false });
  const onAbort = () => void task.destroy();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const doc = await task.promise;
    const labels = await doc.getPageLabels().catch(() => null);

    const outline: OutlineEntry[] = [];
    const walk = async (items: Awaited<ReturnType<typeof doc.getOutline>> | null | undefined, depth: number) => {
      for (const o of items ?? []) {
        if (outline.length > 5000 || depth > 6) return;
        try {
          const dest = typeof o.dest === "string" ? await doc.getDestination(o.dest) : o.dest;
          const ref = dest?.[0];
          const page = ref && typeof ref === "object" ? await doc.getPageIndex(ref as { num: number; gen: number }) : typeof ref === "number" ? ref : -1;
          if (page >= 0 && o.title?.trim()) outline.push({ title: o.title.trim(), page });
        } catch {
          // A broken bookmark is skipped, not fatal.
        }
        await walk(o.items, depth + 1);
      }
    };
    await walk(await doc.getOutline().catch(() => null), 0);

    const pages: PageText[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      if (signal?.aborted) throw new Error("Cancelled");
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const view = vp.transform as Matrix;
      const tc = await page.getTextContent();
      const items: TextItem[] = [];
      for (const it of tc.items) {
        if (!("str" in it) || !it.str.trim()) continue;
        items.push({ str: it.str, ...itemBox(it.transform as Matrix, it.width, it.height, view) });
      }
      pages.push({ width: vp.width, height: vp.height, items });
      page.cleanup();
      // Give chats and other requests a turn between pages of a large set.
      await new Promise((r) => setImmediate(r));
    }
    return { pages, labels, outline };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await task.destroy().catch(() => {});
  }
}
