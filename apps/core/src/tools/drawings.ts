import type { DrawingRef, DrawingSheet, ToolServerInfo } from "@t3lab/protocol";
import type { DrawingIndex } from "../drawings/index.js";
import { findText, pageLines, readTitleBlockFields, TITLE_BLOCK_FIELDS } from "../drawings/sheets.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const MAX_PAGE_TEXT = 20_000;
const MAX_SETS_SEARCHED = 10;
/** Pages one drawings.ocr call reads; about 10 s each on a laptop CPU. */
const MAX_OCR_PAGES = 10;

const ok = (text: string, refs?: DrawingRef[]): ToolOutput => ({ text, isError: false, ...(refs?.length ? { refs } : {}) });
const fail = (text: string): ToolOutput => ({ text, isError: true });

const cell = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/").trim();
const TEXT: Record<DrawingSheet["text"], string> = { layer: "pdf", ocr: "ocr", none: "scan, no text" };
const sheetLabel = (s: DrawingSheet | undefined, page: number) => s?.number ?? `page ${page}`;

/** Paper size in mm, and the ISO name when it is one ("A1, 841 x 594 mm"). */
export function paperSize(widthPt: number, heightPt: number): string {
  const mm = (pt: number) => Math.round((pt * 25.4) / 72);
  const [w, h] = [mm(widthPt), mm(heightPt)];
  const [long, short] = w > h ? [w, h] : [h, w];
  const iso = [["A0", 1189, 841], ["A1", 841, 594], ["A2", 594, 420], ["A3", 420, 297], ["A4", 297, 210]].find(([, l, s]) => Math.abs(long - (l as number)) <= 3 && Math.abs(short - (s as number)) <= 3);
  return `${iso ? `${iso[0]}, ` : ""}${w} x ${h} mm`;
}

/** Read tools over the PDF drawing sets in the project folder. Results carry refs that open the sheet in the viewer. */
export class DrawingsServer implements ToolServer {
  readonly id = "drawings";
  readonly label = "Drawings (PDF)";
  readonly kind = "builtin" as const;

  constructor(private readonly index: DrawingIndex) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Sheet lists and text of the PDF drawing sets in the project folder", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    const path = { type: "string", description: "PDF path relative to the project folder, as listed by drawings.sets" };
    return [
      {
        name: "sets",
        title: "List drawing sets",
        description: "List the PDF drawing sets in the project folder (path, size, date).",
        inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        risk: "read",
      },
      {
        name: "sheets",
        title: "List sheets",
        description: "Sheet list of a PDF drawing set: page, sheet number, sheet name, revision and paper size, read from page labels, bookmarks or the title block.",
        inputSchema: { type: "object", properties: { path }, required: ["path"], additionalProperties: false },
        risk: "read",
      },
      {
        name: "find",
        title: "Find text on sheets",
        description: "Find text on the sheets of a drawing set (or of every set when path is left out): notes, room names, tags, door numbers. Returns the page, sheet number and line of each hit. Works only on PDFs with a text layer.",
        inputSchema: { type: "object", properties: { text: { type: "string" }, path, max: { type: "integer", minimum: 1, maximum: 100, description: "Most hits to return, default 30" } }, required: ["text"], additionalProperties: false },
        risk: "read",
      },
      {
        name: "ocr",
        title: "Read scanned sheets (OCR)",
        description: `Read the text of scanned sheets (pages without a text layer) with local OCR, so find, sheets and page_text work on them. Give pages, or leave them out for the next ${MAX_OCR_PAGES} scanned pages. About 10 s per sheet; results are kept. Needs the OCR engine installed in Connections.`,
        inputSchema: { type: "object", properties: { path, pages: { type: "array", items: { type: "integer", minimum: 1 }, maxItems: MAX_OCR_PAGES } }, required: ["path"], additionalProperties: false },
        risk: "read",
      },
      {
        name: "register",
        title: "Drawing register",
        description: "Drawing register of a PDF set (or of every set when path is left out): one row per sheet with number, title, revision and the other title block fields found on the sheet (project, client, scale, date, drawn / checked / approved by, status, paper size). Fields whose label is not on the sheet stay empty. Add format csv for a CSV table.",
        inputSchema: { type: "object", properties: { path, format: { type: "string", enum: ["table", "csv"] } }, required: [], additionalProperties: false },
        risk: "read",
      },
      {
        name: "page_text",
        title: "Read sheet text",
        description: "All text on one sheet, line by line from top to bottom. Give the sheet number or the page.",
        inputSchema: { type: "object", properties: { path, sheet: { type: "string", description: "Sheet number, e.g. A-101" }, page: { type: "integer", minimum: 1 } }, required: ["path"], additionalProperties: false },
        risk: "read",
      },
    ];
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (!ctx.rootFolder) return fail("No project folder is set. Set one in the project settings.");
    const root = ctx.rootFolder;
    const a = (args ?? {}) as { path?: string; text?: string; sheet?: string; page?: number; max?: number; pages?: number[] };
    try {
      if (name === "sets") {
        const files = await this.index.list(root, ctx.signal);
        if (!files.length) return ok("No PDF files in the project folder.");
        return ok(["path | size | modified", ...files.map((f) => `${f.path} | ${(f.size / 1048576).toFixed(1)} MB | ${f.modified.slice(0, 10)}`)].join("\n"));
      }
      if (name === "sheets") {
        if (!a.path) return fail("path is required");
        const { set } = await this.index.open(root, a.path);
        const rows = set.sheets.map((s) => `${s.page} | ${cell(s.number) || "-"} | ${cell(s.name) || "-"} | ${cell(s.revision) || "-"} | ${paperSize(s.width, s.height)} | ${TEXT[s.text]}`);
        const found = set.sheets.filter((s) => s.number).length;
        const scans = set.sheets.filter((s) => s.text === "none").length;
        const hint = scans ? `\n${scans} scanned page${scans === 1 ? "" : "s"} without text: use drawings.ocr to read them.` : "";
        return ok([`${set.path}: ${set.pages} pages, ${found} with a sheet number`, "page | sheet | name | rev | paper | text", ...rows].join("\n") + hint);
      }
      if (name === "find") {
        if (!a.text?.trim()) return fail("text is required");
        const max = Math.min(Math.max(1, Math.floor(a.max ?? 30)), 100);
        const paths = a.path ? [a.path] : (await this.index.list(root, ctx.signal)).slice(0, MAX_SETS_SEARCHED).map((f) => f.path);
        if (!paths.length) return ok("No PDF files in the project folder.");
        const lines: string[] = [];
        const refs: DrawingRef[] = [];
        let scans = 0;
        for (const p of paths) {
          if (refs.length >= max || ctx.signal?.aborted) break;
          const { set, pages } = await this.index.open(root, p);
          scans += set.sheets.filter((s) => s.text === "none").length;
          for (const h of findText(pages, a.text, max - refs.length)) {
            const sheet = set.sheets[h.page - 1];
            lines.push(`${set.path} | ${h.page} | ${sheetLabel(sheet, h.page)} | ${cell(h.text).slice(0, 200)}`);
            refs.push({ path: set.path, page: h.page, box: h.box, label: sheetLabel(sheet, h.page) });
          }
        }
        const scanNote = scans ? ` ${scans} scanned page${scans === 1 ? " has" : "s have"} no text yet; drawings.ocr can read them.` : "";
        if (!lines.length) return ok(`No text "${a.text}" found${a.path ? ` in ${a.path}` : ` in ${paths.length} drawing set${paths.length === 1 ? "" : "s"}`}.${scanNote}`);
        return ok([`${lines.length} hit${lines.length === 1 ? "" : "s"}${lines.length >= max ? " (more may exist; raise max)" : ""}`, "set | page | sheet | text", ...lines].join("\n"), refs);
      }
      if (name === "ocr") {
        if (!a.path) return fail("path is required");
        if (!this.index.canOcr) return fail("OCR is not available in this setup.");
        const { set } = await this.index.open(root, a.path);
        const want = a.pages;
        const pages = want?.length ? want.slice(0, MAX_OCR_PAGES) : set.sheets.filter((s) => s.text === "none").slice(0, MAX_OCR_PAGES).map((s) => s.page);
        if (!pages.length) return ok(`Every page of ${set.path} already has text.`);
        const done: string[] = [];
        const open = await this.index.ocr(root, a.path, pages, ctx.signal, (n, r) => done.push(`${n} | ${r.items.length} | ${(r.ms / 1000).toFixed(1)} s`));
        const left = open.set.sheets.filter((s) => s.text === "none").length;
        const refs = pages.map((n) => ({ path: open.set.path, page: n, label: sheetLabel(open.set.sheets[n - 1], n) }));
        return ok([`Read ${pages.length} page${pages.length === 1 ? "" : "s"} of ${open.set.path} with OCR.${left ? ` ${left} scanned pages left.` : ""}`, "page | text lines | time", ...done, "Sheet numbers and names were read again; use drawings.sheets to see them."].join("\n"), refs);
      }
      if (name === "register") {
        const paths = a.path ? [a.path] : (await this.index.list(root, ctx.signal)).slice(0, MAX_SETS_SEARCHED).map((f) => f.path);
        if (!paths.length) return ok("No PDF files in the project folder.");
        const rows: string[][] = [];
        const refs: DrawingRef[] = [];
        for (const p of paths) {
          if (ctx.signal?.aborted) break;
          const { set, pages } = await this.index.open(root, p);
          set.sheets.forEach((sh, i) => {
            const f = readTitleBlockFields(pages[i]!);
            rows.push([set.path, String(sh.page), sh.number ?? f.number ?? "", sh.name ?? f.name ?? "", sh.revision ?? f.revision ?? "", ...TITLE_BLOCK_FIELDS.map((k) => k === "size" ? f.size ?? paperSize(sh.width, sh.height) : f[k] ?? "")]);
            refs.push({ path: set.path, page: sh.page, label: sheetLabel(sh, sh.page) });
          });
        }
        const head = ["set", "page", "number", "title", "revision", ...TITLE_BLOCK_FIELDS];
        const csv = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
        if ((a as { format?: string }).format === "csv") return ok([head, ...rows].map((r) => r.map(csv).join(",")).join("\n"), refs);
        const scans = rows.filter((r) => !r[2] && !r[3]).length;
        return ok([`${rows.length} sheet${rows.length === 1 ? "" : "s"} in ${paths.length} set${paths.length === 1 ? "" : "s"}${scans ? `; ${scans} without a number or title (scans: run drawings.ocr first)` : ""}`, head.join(" | "), ...rows.map((r) => r.map((v) => cell(v) || "-").join(" | "))].join("\n"), refs);
      }
      if (name === "page_text") {
        if (!a.path) return fail("path is required");
        const { set, pages } = await this.index.open(root, a.path);
        let page = a.page;
        if (a.sheet) {
          const want = a.sheet.trim().toUpperCase();
          page = set.sheets.find((s) => s.number === want)?.page ?? set.sheets.find((s) => s.number?.replace(/[-_. ]/g, "") === want.replace(/[-_. ]/g, ""))?.page;
          if (!page) return fail(`No sheet ${a.sheet} in ${set.path}. Use drawings.sheets to see the sheet numbers.`);
        }
        if (!page) return fail("Give sheet or page");
        if (page < 1 || page > set.pages) return fail(`${set.path} has ${set.pages} pages`);
        const sheet = set.sheets[page - 1]!;
        let text = pageLines(pages[page - 1]!).map((l) => l.text).join("\n");
        if (!text) text = "(no text on this page; it may be a scan: use drawings.ocr to read it)";
        if (text.length > MAX_PAGE_TEXT) text = `${text.slice(0, MAX_PAGE_TEXT)}\n… cut at ${MAX_PAGE_TEXT} characters`;
        const head = `${set.path}, page ${page}${sheet.number ? `, sheet ${sheet.number}` : ""}${sheet.name ? ` ${sheet.name}` : ""}`;
        return ok(`${head}\n\n${text}`, [{ path: set.path, page, label: sheetLabel(sheet, page) }]);
      }
      return fail(`Unknown tool: ${name}`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }
}
