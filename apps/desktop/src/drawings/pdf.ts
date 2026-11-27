/**
 * pdf.js in the webview: renders sheets for the viewer. The Core serves the file
 * (token in a header, byte ranges), so a big set opens at the first sheet quickly.
 */
import { GlobalWorkerOptions, getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

let open: { url: string; task: PDFDocumentLoadingTask } | undefined;

/** One document stays open, so going to the chat and back does not load it again. */
export function loadDrawing(url: string, headers: Record<string, string>): Promise<PDFDocumentProxy> {
  if (open?.url === url) return open.task.promise;
  const prev = open;
  const task = getDocument({ url, httpHeaders: headers, rangeChunkSize: 1 << 20, disableAutoFetch: true, withCredentials: false });
  open = { url, task };
  // A failed load is not kept, so the next try starts fresh.
  task.promise.catch(() => {
    if (open?.url === url) open = undefined;
  });
  void prev?.task.destroy();
  return task.promise;
}

/** Forget the open document (for example after the file changed on disk). */
export function closeDrawing(): void {
  const prev = open;
  open = undefined;
  void prev?.task.destroy();
}
