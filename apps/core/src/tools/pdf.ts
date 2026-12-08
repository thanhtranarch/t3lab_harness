/**
 * PDF tools for the agent (built in): read a PDF's page count and sizes, write a document as a PDF,
 * and combine PDFs (whole files or page ranges) into one. Everything stays inside the project
 * folder. The two writes are "write" risk, so they ask the user (or follow the chat's mode) like
 * any change; they never replace an existing file unless the call says `overwrite: true`.
 *
 * Writing a document uses the Core's own PDF writer (reports/docPdf.ts, embedded Noto Sans, so
 * Vietnamese prints). Combining uses pdf-lib (MIT), which copies pages with their resources.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, relative } from "node:path";
import type { DrawingRef, ToolServerInfo } from "@t3lab/protocol";
import { PDFDocument } from "pdf-lib";
import { documentPdf } from "../reports/docPdf.js";
import { insideRoot, insideRootReal } from "./files.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

/** Pages one combine may write. */
export const MAX_COMBINE_PAGES = 2000;
/** Input files of one combine. */
export const MAX_COMBINE_FILES = 50;
/** A PDF larger than this is not opened. */
export const MAX_PDF_BYTES = 200 * 1024 * 1024;
/** Characters of a document's content. */
export const MAX_EXPORT_CHARS = 400_000;

const ok = (text: string, refs?: DrawingRef[]): ToolOutput => ({ text, isError: false, ...(refs?.length ? { refs } : {}) });
const fail = (text: string): ToolOutput => ({ text, isError: true });

/**
 * "1-3, 5, 8-" → 0-based page indexes, in the order given, for a document of `count` pages.
 * Throws with a message the model can act on.
 */
export function parsePageRanges(spec: string | undefined, count: number): number[] {
  if (!spec || !spec.trim() || spec.trim().toLowerCase() === "all") return Array.from({ length: count }, (_, i) => i);
  const out: number[] = [];
  for (const part of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(part);
    if (!m || (!m[1] && !m[3])) throw new Error(`"${part}" is not a page or a range (use e.g. "1-3, 5, 8-").`);
    const a = m[1] ? Number(m[1]) : 1;
    const b = m[2] ? (m[3] ? Number(m[3]) : count) : a;
    if (a < 1 || b < 1 || a > count || b > count) throw new Error(`Page ${a > count || a < 1 ? a : b} is outside 1–${count}.`);
    const step = a <= b ? 1 : -1;
    for (let p = a; step > 0 ? p <= b : p >= b; p += step) out.push(p - 1);
  }
  return out;
}

const isPdfPath = (p: string) => /\.pdf$/i.test(p);
const rel = (root: string, abs: string) => relative(root, abs).split("\\").join("/");

async function loadPdf(abs: string): Promise<PDFDocument> {
  const s = await stat(abs);
  if (s.size > MAX_PDF_BYTES) throw new Error(`The file is ${Math.round(s.size / 1024 / 1024)} MB; at most ${MAX_PDF_BYTES / 1024 / 1024} MB.`);
  try {
    return await PDFDocument.load(await readFile(abs), { ignoreEncryption: false, updateMetadata: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(/encrypt/i.test(msg) ? "The PDF is encrypted (password protected); open and save it without a password first." : `The file could not be read as a PDF: ${msg}`);
  }
}

/** Refuses to replace a file unless asked; creates the folder. */
async function prepareOutput(root: string, path: string, overwrite: boolean): Promise<string> {
  if (!isPdfPath(path)) throw new Error("The output path must end in .pdf.");
  const abs = insideRoot(root, path);
  const exists = await stat(abs).then(() => true, () => false);
  if (exists && !overwrite) throw new Error(`${path} already exists. Pick another name, or set overwrite to true to replace it.`);
  await mkdir(dirname(abs), { recursive: true });
  return abs;
}

export class PdfServer implements ToolServer {
  readonly id = "pdf";
  readonly label = "PDF";
  readonly kind = "builtin" as const;

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Exports documents as PDF and combines PDFs, inside the project folder", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "info",
        title: "PDF info",
        description: "Page count, page sizes (mm) and title of PDF files in the project folder. Use it before combining to pick page ranges.",
        inputSchema: { type: "object", properties: { paths: { type: "array", items: { type: "string" }, minItems: 1, maxItems: MAX_COMBINE_FILES, description: "PDF paths, relative to the project folder" } }, required: ["paths"], additionalProperties: false },
        risk: "read",
      },
      {
        name: "export",
        title: "Export as PDF",
        description: "Writes a document as a new PDF in the project folder (A4): a title and Markdown content with headings (#, ##, ###), paragraphs, lists (-, 1.), tables (| a | b |) and rules (---). Vietnamese is supported. Use it for reports, summaries, RFIs, schedules or checklists the user wants as a file.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "Output path ending in .pdf, e.g. \"Reports/Door check.pdf\"" },
            title: { type: "string", maxLength: 200 },
            content: { type: "string", description: "Markdown content of the document" },
            orientation: { type: "string", enum: ["portrait", "landscape"], description: "Landscape for wide tables. Default portrait." },
            overwrite: { type: "boolean", description: "Replace the file if it exists. Default false." },
          },
          required: ["path", "title", "content"],
          additionalProperties: false,
        },
        risk: "write",
        // A binary file without an undo snapshot: Auto-approve does not cover it (it asks).
        fileWrite: { args: ["path"] },
      },
      {
        name: "combine",
        title: "Combine PDFs",
        description: "Combines PDFs from the project folder into one new PDF, in the order given. Each input can take page ranges (\"1-3, 5, 8-\"; default all pages). Sheets keep their size and content.",
        inputSchema: {
          type: "object",
          properties: {
            output: { type: "string", description: "Output path ending in .pdf" },
            inputs: {
              type: "array",
              minItems: 1,
              maxItems: MAX_COMBINE_FILES,
              items: { type: "object", properties: { path: { type: "string" }, pages: { type: "string", description: "Page ranges, e.g. \"1-3, 5\"; default all" } }, required: ["path"], additionalProperties: false },
            },
            title: { type: "string", maxLength: 200, description: "Title stored in the combined PDF" },
            overwrite: { type: "boolean", description: "Replace the output if it exists. Default false." },
          },
          required: ["output", "inputs"],
          additionalProperties: false,
        },
        risk: "write",
        fileWrite: { args: ["output"] },
      },
    ];
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const root = ctx.rootFolder;
    if (!root) return fail("This chat's project has no folder. Set the project folder first.");
    const a = (args ?? {}) as Record<string, unknown>;
    try {
      if (name === "info") return await this.infoOf(root, a);
      if (name === "export") return await this.exportDoc(root, a, ctx);
      if (name === "combine") return await this.combine(root, a);
      return fail(`Unknown tool: pdf.${name}`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }

  private async infoOf(root: string, a: Record<string, unknown>): Promise<ToolOutput> {
    const paths = Array.isArray(a.paths) ? a.paths.filter((p): p is string => typeof p === "string") : [];
    if (!paths.length) return fail("Give the PDF paths in `paths`.");
    const lines: string[] = [];
    for (const p of paths.slice(0, MAX_COMBINE_FILES)) {
      try {
        // The real path: a symlink in the project folder that points out of it is refused.
        const doc = await loadPdf(await insideRootReal(root, p));
        const sizes = new Map<string, number>();
        for (const page of doc.getPages()) {
          const { width, height } = page.getSize();
          const key = `${Math.round((width * 25.4) / 72)}×${Math.round((height * 25.4) / 72)} mm`;
          sizes.set(key, (sizes.get(key) ?? 0) + 1);
        }
        const title = doc.getTitle();
        lines.push(`${p}: ${doc.getPageCount()} pages; ${[...sizes].map(([k, n]) => `${n} × ${k}`).join(", ")}${title ? `; title "${title}"` : ""}`);
      } catch (err) {
        lines.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return ok(lines.join("\n"));
  }

  private async exportDoc(root: string, a: Record<string, unknown>, ctx: CallContext): Promise<ToolOutput> {
    const path = typeof a.path === "string" ? a.path.trim() : "";
    const title = typeof a.title === "string" ? a.title.trim().slice(0, 200) : "";
    const content = typeof a.content === "string" ? a.content : "";
    if (!path || !title) return fail("Give `path` (ending in .pdf) and `title`.");
    if (content.length > MAX_EXPORT_CHARS) return fail(`The content has ${content.length} characters; at most ${MAX_EXPORT_CHARS}.`);
    const abs = await prepareOutput(root, path, a.overwrite === true);
    const { pdf, pages } = documentPdf({ title, content, orientation: a.orientation === "landscape" ? "landscape" : "portrait", ...(ctx.actorLabel ? { author: ctx.actorLabel } : {}) });
    await writeFile(abs, pdf);
    const out = rel(root, abs);
    return ok(`Wrote ${out}: ${pages} page${pages === 1 ? "" : "s"}, ${Math.max(1, Math.round(pdf.length / 1024))} KB.`, [{ path: out, page: 1, label: title }]);
  }

  private async combine(root: string, a: Record<string, unknown>): Promise<ToolOutput> {
    const output = typeof a.output === "string" ? a.output.trim() : "";
    const inputs = Array.isArray(a.inputs) ? (a.inputs as unknown[]).filter((x): x is { path: string; pages?: string } => !!x && typeof (x as { path?: unknown }).path === "string") : [];
    if (!output || !inputs.length) return fail("Give `output` (ending in .pdf) and at least one input.");
    if (inputs.length > MAX_COMBINE_FILES) return fail(`At most ${MAX_COMBINE_FILES} input files.`);
    const outAbs = insideRoot(root, output);
    const merged = await PDFDocument.create();
    const summary: string[] = [];
    let total = 0;
    for (const input of inputs) {
      const abs = insideRoot(root, input.path);
      if (abs === outAbs) return fail(`${input.path} is also the output; write the result to another file.`);
      if (!isPdfPath(input.path)) return fail(`${input.path} is not a .pdf file.`);
      const src = await loadPdf(abs).catch((err: Error) => {
        throw new Error(`${input.path}: ${err.message}`);
      });
      let idx: number[];
      try {
        idx = parsePageRanges(input.pages, src.getPageCount());
      } catch (err) {
        return fail(`${input.path}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (total + idx.length > MAX_COMBINE_PAGES) return fail(`The result would have more than ${MAX_COMBINE_PAGES} pages.`);
      const copied = await merged.copyPages(src, idx);
      for (const p of copied) merged.addPage(p);
      total += idx.length;
      summary.push(`${input.path} (${input.pages?.trim() ? `pages ${input.pages.trim()}, ` : ""}${idx.length})`);
    }
    const title = typeof a.title === "string" && a.title.trim() ? a.title.trim().slice(0, 200) : output.split("/").pop()!.replace(/\.pdf$/i, "");
    merged.setTitle(title);
    merged.setProducer("T3Lab Harness");
    merged.setCreator("T3Lab Harness");
    const abs = await prepareOutput(root, output, a.overwrite === true);
    const bytes = await merged.save();
    await writeFile(abs, bytes);
    const out = rel(root, abs);
    return ok(`Wrote ${out}: ${total} page${total === 1 ? "" : "s"} from ${inputs.length} file${inputs.length === 1 ? "" : "s"}, ${Math.max(1, Math.round(bytes.length / 1024))} KB.\n${summary.map((s, i) => `${i + 1}. ${s}`).join("\n")}`, [{ path: out, page: 1, label: title }]);
  }
}
