/**
 * Excel tools for the agent (built in): list the sheets of a workbook in the project folder and read
 * rows from one as a Markdown table, without a knowledge base (both "read" risk), and `export`, which
 * writes a new workbook (a "write" tool, staged in the chat's change set like `files.write`). Reading uses the
 * Core's own XLSX reader (knowledge/office.ts): formulas give their saved values, dates come as ISO text.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ToolServerInfo } from "@t3lab/protocol";
import { colIndex, colName, readXlsx, type XlsxSheet } from "../knowledge/office.js";
import { writeXlsx, type XlsxSheetInput } from "../reports/xlsx.js";
import { insideRootReal } from "./files.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

/** A workbook larger than this is not opened. */
export const MAX_XLSX_BYTES = 50 * 1024 * 1024;
/** Rows one read returns when `limit` is not given. */
export const DEFAULT_READ_ROWS = 200;
/** Most rows one read may return. */
export const MAX_READ_ROWS = 1000;
/** Most sheets, and most data rows in all sheets (header rows not counted), one export may hold. */
export const MAX_EXPORT_SHEETS = 20;
export const MAX_EXPORT_ROWS = 50_000;
/** Characters of one cell shown in a table. */
const MAX_CELL_CHARS = 300;

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });

interface Range {
  rowFrom: number;
  rowTo: number;
  colFrom: number;
  colTo: number;
}

/** "A1:F200", "B2" or "A:F" → a range; throws with a message the model can act on. */
export function parseRange(spec: string): Range {
  const m = /^\s*([A-Za-z]{1,3})(\d+)?\s*(?::\s*([A-Za-z]{1,3})(\d+)?)?\s*$/.exec(spec);
  if (!m) throw new Error(`"${spec}" is not a range (use e.g. "A1:F200").`);
  const c1 = colIndex(m[1]!);
  const c2 = m[3] ? colIndex(m[3]) : c1;
  const r1 = m[2] ? Number(m[2]) : 1;
  const r2 = m[3] ? (m[4] ? Number(m[4]) : Infinity) : m[2] ? r1 : Infinity;
  if (r1 < 1 || r2 < 1) throw new Error(`"${spec}" is not a range (rows start at 1).`);
  return { rowFrom: Math.min(r1, r2), rowTo: Math.max(r1, r2), colFrom: Math.min(c1, c2), colTo: Math.max(c1, c2) };
}

const cell = (s: string | undefined) => {
  const t = (s ?? "").replace(/\s*[\r\n]+\s*/g, " ").replace(/\|/g, "\\|");
  return t.length > MAX_CELL_CHARS ? `${t.slice(0, MAX_CELL_CHARS)}…` : t;
};

const colCount = (sh: XlsxSheet) => sh.rows.reduce((n, r) => Math.max(n, r.cells.length), 0);

async function loadWorkbook(root: string, path: string): Promise<{ file: string; sheets: XlsxSheet[] }> {
  if (!path) throw new Error("Give the workbook path in `path`.");
  if (/\.xls$/i.test(path)) throw new Error(`${path} is an old-format .xls file, which this tool cannot read. Open it in Excel and save it as .xlsx first.`);
  if (!/\.xls[xm]$/i.test(path)) throw new Error(`${path} is not an Excel workbook (.xlsx or .xlsm).`);
  const abs = await insideRootReal(root, path);
  const s = await stat(abs).catch(() => null);
  if (!s?.isFile()) throw new Error(`${path} was not found in the project folder.`);
  if (s.size > MAX_XLSX_BYTES) throw new Error(`The file is ${Math.round(s.size / 1024 / 1024)} MB; at most ${MAX_XLSX_BYTES / 1024 / 1024} MB.`);
  try {
    return { file: path, sheets: readXlsx(await readFile(abs)) };
  } catch (err) {
    throw new Error(`The file could not be read as an Excel workbook: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Checks the `sheets` argument of `export`; throws with a message the model can act on. */
export function parseExportSheets(raw: unknown): XlsxSheetInput[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("Give `sheets`: a list of {name, header, rows}.");
  if (raw.length > MAX_EXPORT_SHEETS) throw new Error(`${raw.length} sheets is too many; at most ${MAX_EXPORT_SHEETS}.`);
  let total = 0;
  const cellOf = (v: unknown, where: string): string | number | null => {
    if (v === null || v === undefined) return null;
    if (typeof v === "string" || typeof v === "number") return v;
    if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
    throw new Error(`${where} is not a text, number or null.`);
  };
  return raw.map((x, i): XlsxSheetInput => {
    const sh = (x ?? {}) as Record<string, unknown>;
    const label = `Sheet ${i + 1}`;
    if (typeof sh.name !== "string" || !sh.name.trim()) throw new Error(`${label} needs a \`name\`.`);
    if (!Array.isArray(sh.header) || !sh.header.every((h) => typeof h === "string")) throw new Error(`${label} ("${sh.name}") needs \`header\`: a list of column titles (text).`);
    if (!Array.isArray(sh.rows)) throw new Error(`${label} ("${sh.name}") needs \`rows\`: a list of rows, each a list of cells.`);
    total += sh.rows.length;
    if (total > MAX_EXPORT_ROWS) throw new Error(`More than ${MAX_EXPORT_ROWS} rows in all sheets; at most ${MAX_EXPORT_ROWS}. Split the data into several workbooks.`);
    return {
      name: sh.name,
      header: sh.header as string[],
      rows: sh.rows.map((r, n) => {
        if (!Array.isArray(r)) throw new Error(`${label} ("${sh.name}") row ${n + 1} is not a list of cells.`);
        return r.map((v, c) => cellOf(v, `${label} ("${sh.name}") row ${n + 1}, column ${c + 1}`));
      }),
    };
  });
}

const CITE = "Cite what you use as [file, sheet, row N] (the Excel row number).";

export class ExcelServer implements ToolServer {
  readonly id = "excel";
  readonly label = "Excel";
  readonly kind = "builtin" as const;

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Reads Excel workbooks in the project folder and writes new ones", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "sheets",
        title: "Excel sheets",
        description: `Lists the sheets of an .xlsx workbook in the project folder: name, row and column counts and the header (first) row of each. Use it before \`read\`. ${CITE}`,
        inputSchema: { type: "object", properties: { path: { type: "string", description: "Workbook path, relative to the project folder" } }, required: ["path"], additionalProperties: false },
        risk: "read",
        externalContent: true,
      },
      {
        name: "read",
        title: "Read Excel",
        description: `Reads rows of one sheet of an .xlsx workbook in the project folder as a Markdown table with the Excel row number in the first column. Returns ${DEFAULT_READ_ROWS} rows by default; the last line says how many rows are left (continue with \`offset\`). Dates come as ISO text; formulas give their saved values. ${CITE}`,
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "Workbook path, relative to the project folder" },
            sheet: { type: "string", description: "Sheet name; default the first sheet" },
            range: { type: "string", description: "Cells to read, e.g. \"A1:F200\" (or \"A:F\" for whole columns). Default the whole sheet." },
            offset: { type: "integer", minimum: 0, description: "Rows to skip (of the rows in the range). Default 0." },
            limit: { type: "integer", minimum: 1, maximum: MAX_READ_ROWS, description: `Rows to return. Default ${DEFAULT_READ_ROWS}.` },
          },
          required: ["path"],
          additionalProperties: false,
        },
        risk: "read",
        externalContent: true,
      },
      {
        name: "export",
        title: "Write Excel",
        description: `Creates a new .xlsx workbook in the project folder: one sheet per entry of \`sheets\`, each with a bold header row, then the rows. At most ${MAX_EXPORT_SHEETS} sheets and ${MAX_EXPORT_ROWS} rows in all. Cells are text, numbers or null; text is never turned into a formula. It replaces a file of the same name. The user reviews the file before it reaches the folder.`,
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "Workbook path ending in .xlsx, relative to the project folder" },
            sheets: {
              type: "array",
              minItems: 1,
              maxItems: MAX_EXPORT_SHEETS,
              items: {
                type: "object",
                properties: {
                  name: { type: "string", description: "Sheet name (at most 31 characters)" },
                  header: { type: "array", items: { type: "string" }, description: "Column titles" },
                  rows: { type: "array", items: { type: "array", items: { type: ["string", "number", "null"] } }, description: "Rows of cells" },
                },
                required: ["name", "header", "rows"],
                additionalProperties: false,
              },
            },
          },
          required: ["path", "sheets"],
          additionalProperties: false,
        },
        risk: "write",
        staged: true,
        fileWrite: { args: ["path"], undo: true },
      },
    ];
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const root = ctx.rootFolder;
    if (!root) return fail("This chat's project has no folder. Set the project folder first.");
    const a = (args ?? {}) as Record<string, unknown>;
    const path = typeof a.path === "string" ? a.path.trim() : "";
    try {
      if (name === "export") return await this.export(root, path, a.sheets, ctx);
      if (name === "sheets") return this.sheetsOf(await loadWorkbook(root, path));
      if (name === "read") return this.read(await loadWorkbook(root, path), a);
      return fail(`Unknown tool: excel.${name}`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }

  private async export(root: string, path: string, rawSheets: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (!path) throw new Error("Give the workbook path in `path`.");
    if (!/\.xlsx$/i.test(path)) throw new Error(`${path} must end in .xlsx.`);
    const abs = await insideRootReal(root, path);
    const sheets = parseExportSheets(rawSheets);
    const data = writeXlsx(sheets);
    const rows = sheets.reduce((n, s) => n + s.rows.length, 0);
    const what = `${sheets.length} sheet${sheets.length === 1 ? "" : "s"}, ${rows} rows`;
    if (ctx.staging) return ok(`${await ctx.staging.stage(path, data)} (${what}.)`);
    if (ctx.undoWrite) {
      const r = await ctx.undoWrite(path, data);
      return { text: `${r.text} (${what}.)`, isError: false, undo: r.undo };
    }
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, data);
    return ok(`Wrote ${path} (${what}, ${data.length} bytes).`);
  }

  private sheetsOf({ file, sheets }: { file: string; sheets: XlsxSheet[] }): ToolOutput {
    if (!sheets.length) return ok(`${file}: no sheets.`);
    const lines = sheets.map((sh, i) => {
      const first = sh.rows[0];
      const header = first ? `header (row ${first.n}): ${first.cells.map((c, j) => `${colName(j)}=${cell(c) || "∅"}`).join("; ")}` : "empty";
      const last = sh.rows.length ? sh.rows[sh.rows.length - 1]!.n : 0;
      return `${i + 1}. "${sh.name}": ${sh.rows.length} rows with values (last row ${last}), ${colCount(sh)} columns; ${header}`;
    });
    return ok(`${file}: ${sheets.length} sheet${sheets.length === 1 ? "" : "s"}\n${lines.join("\n")}`);
  }

  private read({ file, sheets }: { file: string; sheets: XlsxSheet[] }, a: Record<string, unknown>): ToolOutput {
    const wanted = typeof a.sheet === "string" ? a.sheet.trim() : "";
    const sh = wanted ? sheets.find((s) => s.name === wanted) ?? sheets.find((s) => s.name.toLowerCase() === wanted.toLowerCase()) : sheets[0];
    if (!sh) return fail(wanted ? `${file} has no sheet "${wanted}". Sheets: ${sheets.map((s) => `"${s.name}"`).join(", ") || "none"}.` : `${file} has no sheets.`);
    const range = typeof a.range === "string" && a.range.trim() ? parseRange(a.range) : { rowFrom: 1, rowTo: Infinity, colFrom: 0, colTo: Infinity };
    const offset = Number.isInteger(a.offset) && (a.offset as number) > 0 ? (a.offset as number) : 0;
    const limit = Number.isInteger(a.limit) && (a.limit as number) > 0 ? Math.min(a.limit as number, MAX_READ_ROWS) : DEFAULT_READ_ROWS;
    const inRange = sh.rows.filter((r) => r.n >= range.rowFrom && r.n <= range.rowTo);
    const page = inRange.slice(offset, offset + limit);
    const left = Math.max(0, inRange.length - offset - page.length);
    const width = Math.min(range.colTo, Math.max(colCount(sh) - 1, range.colFrom));
    const cols = Array.from({ length: Math.max(0, width - range.colFrom + 1) }, (_, i) => range.colFrom + i);
    const head = `| Row | ${cols.map(colName).join(" | ")} |`;
    const rule = `|---|${cols.map(() => "---").join("|")}|`;
    const body = page.map((r) => `| ${r.n} | ${cols.map((c) => cell(r.cells[c])).join(" | ")} |`);
    const from = page[0]?.n;
    const to = page[page.length - 1]?.n;
    const title = `${file}, sheet "${sh.name}"${page.length ? `, rows ${from}–${to}` : ""} (${inRange.length} rows with values${a.range ? ` in ${String(a.range).trim()}` : ""}).`;
    if (!page.length) return ok(`${title}\nNo rows to show${offset ? ` at offset ${offset}` : ""}.\n0 more rows.`);
    const tail = left > 0 ? `${left} more rows. Continue with offset ${offset + page.length}.` : "0 more rows.";
    return ok([title, "", head, rule, ...body, "", tail].join("\n"));
  }
}
