import type { DrawingRef, DrawingSheet, ToolServerInfo } from "@t3lab/protocol";
import type { DrawingIndex } from "../drawings/index.js";
import type { PageReader } from "../drawings/vision.js";
import { findText, pageLines, readTitleBlockFields, TITLE_BLOCK_FIELDS } from "../drawings/sheets.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const MAX_PAGE_TEXT = 20_000;
const MAX_SETS_SEARCHED = 10;
/** Pages one drawings.ocr call reads; about 10 s each on a laptop CPU. */
const MAX_OCR_PAGES = 10;
/** Pages one drawings.read_page call names; the user's page limit per run applies too. */
const MAX_VISION_PAGES = 20;

const ok = (text: string, refs?: DrawingRef[]): ToolOutput => ({ text, isError: false, ...(refs?.length ? { refs } : {}) });
const fail = (text: string): ToolOutput => ({ text, isError: true });

const cell = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/").trim();
const TEXT: Record<DrawingSheet["text"], string> = { layer: "pdf", ocr: "ocr", vision: "vision", none: "scan, no text" };
const textOf = (s: DrawingSheet) => (s.text === "vision" && s.visionModel ? `vision (${s.visionModel})` : TEXT[s.text]);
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

  constructor(
    private readonly index: DrawingIndex,
    /** The page reader (vision OCR) and the project of a folder (its reader settings are per project). */
    private readonly vision: { reader?: PageReader; projectOf?: (rootFolder: string) => string | undefined } = {},
  ) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Sheet lists and text of the PDF drawing sets in the project folder", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    const path = { type: "string", description: "PDF path relative to the project folder, as listed by drawings.sets" };
    const readPage: ToolDef[] = this.vision.reader
      ? [
          {
            name: "read_page",
            title: "Read pages with the page reader model (vision OCR)",
            description: `Sends page images to the project's page reader model (a vision model the user chose) for hard pages: handwriting, poor scans, title blocks. mode "page" (default) reads all text of a page in reading order, handwritten notes marked "[handwritten]", kept as text of source "vision" so find, page_text, sheets, register and knowledge search use it. mode "title-block" reads only the title block strip and fills sheet number, title, revision and the register fields. Only after the user turned the reader on for the project; a cloud reader sends page images off this PC. Results are cached per page and model; the user's page limit per run applies. Give pages, or leave them out for scans without text (page) or sheets without number or title (title-block).`,
            inputSchema: {
              type: "object",
              properties: { path, pages: { type: "array", items: { type: "integer", minimum: 1 }, maxItems: MAX_VISION_PAGES }, mode: { type: "string", enum: ["page", "title-block"] } },
              required: ["path"],
              additionalProperties: false,
            },
            risk: "network",
            cliAsk: true,
          },
        ]
      : [];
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
      ...readPage,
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
        const rows = set.sheets.map((s) => `${s.page} | ${cell(s.number) || "-"} | ${cell(s.name) || "-"} | ${cell(s.revision) || "-"} | ${paperSize(s.width, s.height)} | ${textOf(s)}${s.source === "vision" ? ", number by vision" : ""}`);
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
            // A vision line has no place on the sheet: marked, and its ref opens the page without a box.
            lines.push(`${set.path} | ${h.page} | ${sheetLabel(sheet, h.page)} | ${h.vision ? "[vision] " : ""}${cell(h.text).slice(0, 200)}`);
            refs.push({ path: set.path, page: h.page, ...(h.vision ? {} : { box: h.box }), label: sheetLabel(sheet, h.page) });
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
        const byVision: string[] = [];
        for (const p of paths) {
          if (ctx.signal?.aborted) break;
          const { set, pages, vision } = await this.index.open(root, p);
          set.sheets.forEach((sh, i) => {
            // Fields of the text (layer or OCR) win; the page reader's fill the gaps.
            const v = vision[sh.page];
            const text = readTitleBlockFields(pages[i]!);
            const f: Record<string, string | undefined> = { ...(v?.page?.fields ?? {}), ...(v?.titleBlock?.fields ?? {}), ...Object.fromEntries(Object.entries(text).filter(([, x]) => x)) };
            if (v && sh.visionModel) byVision.push(`${set.path} p. ${sh.page}`);
            rows.push([set.path, String(sh.page), sh.number ?? f.number ?? "", sh.name ?? f.name ?? "", sh.revision ?? f.revision ?? "", ...TITLE_BLOCK_FIELDS.map((k) => k === "size" ? f.size ?? paperSize(sh.width, sh.height) : f[k] ?? "")]);
            refs.push({ path: set.path, page: sh.page, label: sheetLabel(sh, sh.page) });
          });
        }
        const head = ["set", "page", "number", "title", "revision", ...TITLE_BLOCK_FIELDS];
        const csv = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
        if ((a as { format?: string }).format === "csv") return ok([head, ...rows].map((r) => r.map(csv).join(",")).join("\n"), refs);
        const scans = rows.filter((r) => !r[2] && !r[3]).length;
        const visionNote = byVision.length ? `; fields of ${byVision.length} sheet${byVision.length === 1 ? "" : "s"} read by the vision model (${byVision.slice(0, 10).join(", ")}${byVision.length > 10 ? ", …" : ""})` : "";
        return ok([`${rows.length} sheet${rows.length === 1 ? "" : "s"} in ${paths.length} set${paths.length === 1 ? "" : "s"}${scans ? `; ${scans} without a number or title (scans: run drawings.ocr first)` : ""}${visionNote}`, head.join(" | "), ...rows.map((r) => r.map((v) => cell(v) || "-").join(" | "))].join("\n"), refs);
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
        const via = sheet.text === "vision" ? `\nText read by the vision model ${sheet.visionModel ?? ""} (reading order, no positions; handwritten notes marked [handwritten]).` : "";
        const head = `${set.path}, page ${page}${sheet.number ? `, sheet ${sheet.number}` : ""}${sheet.name ? ` ${sheet.name}` : ""}${via}`;
        return ok(`${head}\n\n${text}`, [{ path: set.path, page, label: sheetLabel(sheet, page) }]);
      }
      if (name === "read_page" && this.vision.reader) return await this.readPage(root, a as { path?: string; pages?: number[]; mode?: string }, ctx);
      return fail(`Unknown tool: ${name}`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }

  private async readPage(root: string, a: { path?: string; pages?: number[]; mode?: string }, ctx: CallContext): Promise<ToolOutput> {
    if (!a.path) return fail("path is required");
    const reader = this.vision.reader!;
    const projectId = this.vision.projectOf?.(root);
    if (!projectId) return fail("No project with this folder: drawings.read_page needs the project's page reader settings.");
    const mode = a.mode === "title-block" ? "title-block" : "page";
    const pages = a.pages?.length ? a.pages.slice(0, MAX_VISION_PAGES) : undefined;
    const plan = await reader.plan(root, projectId, a.path, mode, pages);
    if (plan.blocked) return fail(`${plan.blocked} Ask the user to turn on the page reader in the Drawings view (Read with AI).`);
    if (!plan.pages.length && !plan.cached.length) return ok(mode === "page" ? `No scanned page without text in ${a.path}; name pages to read them anyway.` : `Every sheet of ${a.path} has a number and a title; name pages to read their title blocks anyway.`);
    const r = await reader.read(root, projectId, a.path, mode, pages, ctx.signal);
    const lines = [
      `Read ${r.read} page${r.read === 1 ? "" : "s"} of ${a.path} with ${plan.reader?.model} (${plan.where === "cloud" ? `cloud, ${plan.host}` : "local"}, ${mode === "page" ? "whole pages" : "title blocks"})${r.cached ? `; ${r.cached} from the cache` : ""}.`,
      ...(plan.skipped ? [`${plan.skipped} more left for another run (the page limit).`] : []),
      ...(r.stopped ? [r.stopped] : []),
      ...(r.invalid ? [`${r.invalid} answer${r.invalid === 1 ? " was" : "s were"} not valid JSON: nothing was stored for ${r.invalid === 1 ? "that page" : "those pages"}.`] : []),
      ...r.notes.slice(0, 10),
      "page | sheet | name | text",
      ...[...plan.cached, ...plan.pages].sort((x, y) => x - y).map((n) => {
        const s = r.set.sheets[n - 1]!;
        return `${n} | ${cell(s.number) || "-"}${s.source === "vision" ? " (vision)" : ""} | ${cell(s.name) || "-"} | ${textOf(s)}`;
      }),
      mode === "page" ? "Use drawings.page_text or drawings.find to read the text." : "Use drawings.register for all title block fields.",
    ];
    const refs = [...plan.cached, ...plan.pages].slice(0, 20).map((n) => ({ path: r.set.path, page: n, label: sheetLabel(r.set.sheets[n - 1], n) }));
    return ok(lines.join("\n"), refs);
  }
}
