import { artifactFileName, guardCsvText, htmlWithMetaCsp, type ArtifactType } from "@t3lab/protocol";

/**
 * "Save as file" for an artifact (roadmap/e-artifacts.md, E.4.4, task A09). The text is saved as
 * it is, except CSV (cells that Excel would run as a formula get a leading apostrophe, `guardCsvText`)
 * and `html`: the saved page gets a `<meta http-equiv="Content-Security-Policy">` as the
 * first element of its `<head>`, so a browser that opens it blocks the network (no `connect-src`,
 * no frames, no forms). The rules are the content frame's own, with scripts allowed because the
 * warning in the save dialog says the page runs scripts.
 *
 * Keep `SAVED_HTML_CSP` in step with `artifactContentCsp(true)` in
 * `apps/core/src/artifacts/framePage.ts` (the desktop app cannot import the Core; a test checks).
 */
export const SAVED_HTML_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** `html` with the meta CSP first in its `<head>` (a head is added when the page has none). */
export function withMetaCsp(html: string): string {
  return htmlWithMetaCsp(html, SAVED_HTML_CSP);
}

const MIME: Record<ArtifactType, string> = {
  markdown: "text/markdown",
  code: "text/plain",
  csv: "text/csv",
  svg: "image/svg+xml",
  mermaid: "text/plain",
  html: "text/html",
  family: "application/json",
};

export interface ArtifactFile {
  name: string;
  mime: string;
  content: string | Uint8Array<ArrayBuffer>;
}

/** A file the Core sent as base64 (artifact.exportPdf, A17), ready for saveArtifactFile. */
export function base64File(f: { name: string; mime: string; base64: string }): ArtifactFile {
  const bin = atob(f.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { name: f.name, mime: f.mime, content: bytes };
}

export function artifactFile(a: { title: string; type: ArtifactType; language?: string | undefined }, text: string): ArtifactFile {
  const name = artifactFileName(a.title, a.type, a.language);
  return {
    name,
    mime: `${MIME[a.type]};charset=utf-8`,
    content: a.type === "html" ? withMetaCsp(text) : name.endsWith(".csv") ? guardCsvText(text) : text,
  };
}

/** A download from a `Blob`, as `exportMarkdown` in `ChatView.tsx` does. */
export function saveArtifactFile(file: ArtifactFile): void {
  const url = URL.createObjectURL(new Blob([file.content], { type: file.mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
