/**
 * pdf.js in the webview: renders sheets for the viewer. The Core serves the file
 * (token in a header, byte ranges), so a big set opens at the first sheet quickly.
 * pdf.js and its worker start before the first sheet is asked for, and every document
 * shares that one worker, so opening a file only reads the file.
 */
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from "pdfjs-dist";

type OpenDrawing = { url: string; result: Promise<PDFDocumentProxy>; task?: PDFDocumentLoadingTask };

let open: OpenDrawing | undefined;
let engine: Promise<typeof import("./pdfEngine")> | undefined;
let worker: Promise<PDFWorker> | undefined;

function loadEngine() {
  return engine ??= import("./pdfEngine").catch((error) => {
    engine = undefined;
    throw error;
  });
}

/** Loads the pdf.js code only (for the app's idle preload). */
export function preloadPdfEngine(): Promise<unknown> {
  return loadEngine().catch(() => {});
}

/** Starts the shared pdf.js worker, so the first sheet does not wait for it. */
export function warmDrawings(): Promise<PDFWorker> {
  const ready = (worker ??= loadEngine().then(async ({ PDFWorker }) => {
    const w = new PDFWorker();
    await w.promise;
    return w;
  }));
  return ready.then(
    (w) => {
      if (!w.destroyed) return w;
      if (worker === ready) worker = undefined;
      return warmDrawings();
    },
    (error: unknown) => {
      if (worker === ready) worker = undefined;
      throw error;
    },
  );
}

/** One document stays open, so going to the chat and back does not load it again. */
export function loadDrawing(url: string, headers: Record<string, string>): Promise<PDFDocumentProxy> {
  if (open?.url === url) return open.result;
  closeDrawing();
  const entry: OpenDrawing = {
    url,
    result: Promise.all([loadEngine(), warmDrawings()]).then(([{ getDocument }, w]) => {
      if (open !== entry) throw new DOMException("", "AbortError");
      entry.task = getDocument({ url, httpHeaders: headers, worker: w, rangeChunkSize: 1 << 20, disableAutoFetch: true, withCredentials: false });
      return entry.task.promise;
    }),
  };
  open = entry;
  // A failed load is not kept, so the next try starts fresh.
  void entry.result.catch(() => {
    if (open === entry) closeDrawing();
  });
  return entry.result;
}

/** Forget the open document (for example after the file changed on disk). The shared worker stays. */
export function closeDrawing(): void {
  const prev = open;
  open = undefined;
  void prev?.task?.destroy().catch(() => {});
}
