/**
 * tables.extract (read) and tables.verify (network; asks when the reader is in the cloud):
 * tables of PDFs in the project folder (docs/architecture.md 8.1).
 *
 * - Text-layer tables come from pdfplumber (CAD/IFC formats part of the knowledge worker).
 * - Scanned-page tables are the OCR grid drafts of tables/scan.ts, checked by a vision model when
 *   the user ran stage 2 (method "ocr+ai"). Each table carries its method and confidence; the
 *   citation is "[file, p. N, table K]" with K counted through the document (text tables first).
 * - tables.verify runs stage 2. The CLI token may call it, but every CLI call waits for the user's
 *   approval in the app (`cliAsk`); inside a chat it goes through the normal permission flow.
 */
import type { DrawingRef, ScanTable, ToolServerInfo } from "@t3lab/protocol";
import { scanTableRows } from "@t3lab/protocol";
import { csvTable, DWG_NOTE, FormatsError, isDwg, type Formats, type TablesExtract } from "../knowledge/formats.js";
import type { ScanTables } from "../tables/scan.js";
import { insideRoot } from "./files.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string, refs?: DrawingRef[]): ToolOutput => ({ text, isError: false, ...(refs?.length ? { refs } : {}) });
const fail = (text: string): ToolOutput => ({ text, isError: true });
const MAX_OUT = 30_000;
const cut = (s: string) => (s.length > MAX_OUT ? `${s.slice(0, MAX_OUT)}\n… cut at ${MAX_OUT} characters; narrow the query` : s);
const pdfPath = { type: "string", description: "PDF path relative to the project folder" };

interface Numbered {
  n: number;
  page: number;
  box: { x: number; y: number; w: number; h: number };
  rows: string[][];
  method: "text-layer" | "ocr" | "ocr+ai";
  confidence?: number;
  status?: ScanTable["status"];
  truncated?: boolean;
  id?: string;
  aiCells?: number;
  lowCells?: number;
}

export class TablesServer implements ToolServer {
  readonly id = "tables";
  readonly label = "PDF tables";
  readonly kind = "builtin" as const;

  constructor(
    private readonly formats: Formats,
    private readonly scan?: ScanTables,
    /** The project whose folder this is (settings of tables.verify are per project). */
    private readonly projectOf?: (rootFolder: string) => string | undefined,
  ) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    const detail = "Tables in PDFs as CSV: text-layer tables, and OCR grids of scanned pages";
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: this.formats.available() ? detail : `${detail}. Text-layer tables need CAD/IFC formats (Connections, Knowledge worker)`, toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    const tools: ToolDef[] = [
      {
        name: "extract",
        title: "Extract tables from a PDF",
        description:
          "Tables of a PDF (schedules, legends, door and finish schedules) as CSV with their page. Text-layer tables are read with pdfplumber; tables on scanned pages are the OCR grid (method `ocr`), checked by a vision model when the user ran it (`ocr+ai`). Each table has its method, confidence and review status; cite it as [file, p. N, table K]. Say when a table is an unreviewed draft with low confidence. Give `page` for one page, `table` for one table.",
        inputSchema: {
          type: "object",
          properties: { path: pdfPath, page: { type: "integer", minimum: 1 }, table: { type: "integer", minimum: 1, description: "Table number K, as in an earlier answer" } },
          required: ["path"],
          additionalProperties: false,
        },
        risk: "read",
      },
    ];
    if (this.scan)
      tools.push({
        name: "verify",
        title: "Check scanned tables with the table reader model",
        description:
          "Sends the image of chosen scanned-page tables, with their OCR draft, to the document's table reader model (a vision model the user chose) and merges its corrections. Only after the user turned the reader on for the document or its knowledge base; a cloud reader sends page images off this PC. Limited per run by the user's page and table limits. `tables`: numbers K from tables.extract; none: all drafts not checked yet.",
        inputSchema: {
          type: "object",
          properties: { path: pdfPath, tables: { type: "array", items: { type: "integer", minimum: 1 }, maxItems: 100 } },
          required: ["path"],
          additionalProperties: false,
        },
        risk: "network",
        cliAsk: true,
      });
    return tools;
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (!this.listTools().some((t) => t.name === name)) return fail(`Unknown tool: ${name}`);
    if (!ctx.rootFolder) return fail("No project folder is set. Set one in the project settings.");
    const a = (args ?? {}) as Record<string, unknown>;
    const rel = typeof a.path === "string" ? a.path.trim().replace(/\\/g, "/") : "";
    if (!rel) return fail("path is required");
    if (isDwg(rel)) return fail(DWG_NOTE);
    if (!/\.pdf$/i.test(rel)) return fail(`tables.${name} reads PDF files`);
    let file: string;
    try {
      file = insideRoot(ctx.rootFolder, rel);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
    try {
      return name === "verify" ? await this.verify(rel, a, ctx) : await this.extract(file, rel, a, ctx);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return fail(/ENOENT|not found in the project/i.test(msg) ? `Not found in the project folder: ${rel}` : msg);
    }
  }

  /** Text tables, then scanned ones by page, numbered K = 1, 2, … through the document. */
  private async numbered(file: string, rel: string, ctx: CallContext): Promise<{ all: Numbered[]; textNote: string; unread: number[]; scanTables: ScanTable[] }> {
    let text: TablesExtract | undefined;
    let textNote = "";
    try {
      text = await this.formats.tables(file, ctx.signal);
    } catch (err) {
      if (!(err instanceof FormatsError) || !this.scan) throw err;
      textNote = `\nText-layer tables are not read: ${err.message}`;
    }
    const scanned = this.scan ? await this.scan.list(ctx.rootFolder!, rel) : undefined;
    const all: Numbered[] = (text?.tables ?? []).map((t, i) => ({ n: i + 1, page: t.page, box: t.box, rows: t.rows, method: "text-layer", ...(t.truncated ? { truncated: true } : {}) }));
    const from = all.length;
    for (const [i, t] of (scanned?.tables ?? []).entries()) {
      all.push({
        n: from + i + 1, page: t.page, box: t.box, rows: scanTableRows(t), method: t.method, confidence: t.confidence, status: t.status, id: t.id,
        aiCells: t.cells.filter((c) => c.changed === "ai").length, lowCells: t.cells.filter((c) => c.conf < 0.8 && c.changed !== "user").length,
      });
    }
    const unread = scanned?.unread ?? (text?.scanned ?? []);
    return { all, textNote, unread, scanTables: scanned?.tables ?? [] };
  }

  private async extract(file: string, rel: string, a: Record<string, unknown>, ctx: CallContext): Promise<ToolOutput> {
    const { all, textNote, unread } = await this.numbered(file, rel, ctx);
    const page = Number(a.page) || undefined;
    const want = all.filter((x) => (!page || x.page === page) && (!a.table || x.n === Number(a.table)) && x.status !== "rejected");
    const unreadNote = unread.length
      ? `\n${unread.length} scanned page${unread.length === 1 ? "" : "s"} (${unread.slice(0, 20).join(", ")}${unread.length > 20 ? ", …" : ""}) not read with OCR yet: their tables are found when the user reads them with OCR in Drawings.`
      : "";
    if (!want.length) return ok(`No tables found in ${rel}${page ? ` on page ${page}` : ""}.${unreadNote}${textNote}`);
    const name = rel.split("/").pop() ?? rel;
    const parts = want.map((x) => {
      const shape = `${x.rows.length} rows x ${x.rows[0]?.length ?? 0} columns`;
      const how =
        x.method === "text-layer"
          ? "method text-layer"
          : `method ${x.method}, confidence ${x.confidence?.toFixed(2)}, ${x.status === "accepted" ? "accepted by the user" : "draft, not reviewed"}${x.aiCells ? `, ${x.aiCells} cells corrected by AI` : ""}${x.lowCells ? `, ${x.lowCells} low-confidence cells` : ""}`;
      return `# Table ${x.n}, page ${x.page} (${shape}; ${how})${x.truncated ? ", cut" : ""} [${name}, p. ${x.page}, table ${x.n}]\n${csvTable(x.rows)}`;
    });
    const refs = want.slice(0, 20).map((x) => ({ path: rel, page: x.page, box: x.box, label: `${name}, p. ${x.page}, table ${x.n}` }));
    return ok(cut(`${want.length} table${want.length === 1 ? "" : "s"} in ${rel}${unreadNote}${textNote}\n\n${parts.join("\n\n")}`), refs);
  }

  private async verify(rel: string, a: Record<string, unknown>, ctx: CallContext): Promise<ToolOutput> {
    const projectId = this.projectOf?.(ctx.rootFolder!);
    if (!projectId || !this.scan) return fail("No project with this folder: tables.verify needs the project's table reader settings.");
    const file = insideRoot(ctx.rootFolder!, rel);
    const { all } = await this.numbered(file, rel, ctx);
    const nums = Array.isArray(a.tables) ? a.tables.map(Number) : [];
    const ids = nums.length ? all.filter((x) => nums.includes(x.n) && x.id).map((x) => x.id!) : undefined;
    if (nums.length && !ids?.length) return fail(`Tables ${nums.join(", ")} are not scanned-page tables of ${rel}: only those are checked.`);
    const plan = await this.scan.plan(ctx.rootFolder!, projectId, rel, ids);
    if (plan.blocked) return fail(`${plan.blocked} Ask the user to turn on the table reader in the Drawings or Knowledge view.`);
    if (!plan.tables) return ok(`No draft tables to check in ${rel}.`);
    const r = await this.scan.verify(ctx.rootFolder!, projectId, rel, ids, ctx.signal);
    const lines = [
      `Checked ${r.verified} of ${plan.tables} table${plan.tables === 1 ? "" : "s"} on ${plan.pages} page${plan.pages === 1 ? "" : "s"} of ${rel} with ${plan.reader?.model} (${plan.where === "cloud" ? `cloud, ${plan.host}` : "local"}); ${r.changedCells} cells corrected.`,
      ...(plan.skipped ? [`${plan.skipped} more left for another run (the run limits).`] : []),
      ...(r.invalid ? [`${r.invalid} answer${r.invalid === 1 ? " was" : "s were"} not valid JSON: the OCR draft was kept.`] : []),
      ...r.notes.slice(0, 10),
      "Read the corrected tables with tables.extract.",
    ];
    return ok(lines.join("\n"));
  }
}
