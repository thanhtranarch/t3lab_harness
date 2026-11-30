/**
 * pdf.js in the webview: renders sheets for the viewer. The Core serves the file
 * (token in a header, byte ranges), so a big set opens at the first sheet quickly.
 */
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";

type OpenDrawing = { url: string; result: Promise<PDFDocumentProxy>; task?: PDFDocumentLoadingTask };

let open: OpenDrawing | undefined;
let engine: Promise<typeof import("./pdfEngine")> | undefined;

function loadEngine() {
  return engine ??= import("./pdfEngine").catch((error) => {
    engine = undefined;
    throw error;
  });
}

/** One document stays open, so going to the chat and back does not load it again. */
export function loadDrawing(url: string, headers: Record<string, string>): Promise<PDFDocumentProxy> {
  if (open?.url === url) return open.result;
  closeDrawing();
  const entry: OpenDrawing = {
    url,
    result: loadEngine().then(({ getDocument }) => {
      if (open !== entry) throw new DOMException("", "AbortError");
      entry.task = getDocument({ url, httpHeaders: headers, rangeChunkSize: 1 << 20, disableAutoFetch: true, withCredentials: false });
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

/** Forget the open document (for example after the file changed on disk). */
export function closeDrawing(): void {
  const prev = open;
  open = undefined;
  void prev?.task?.destroy().catch(() => {});
}
