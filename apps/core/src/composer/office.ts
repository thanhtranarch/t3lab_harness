/**
 * Excel and Word files as chat attachments (T21): a workbook becomes Markdown tables per sheet,
 * a Word file its text with headings and tables. The readers are the knowledge base's
 * (knowledge/office.ts), so a file reads the same in a chat and in a knowledge base.
 */
import type { OfficeFormat } from "@t3lab/protocol";
import { markdownTable, readDocx, readXlsx, type DocxBlock } from "../knowledge/office.js";

/** The line that starts each sheet: "## Sheet "Doors" (120 rows)". */
const sheetHeading = (name: string, rows: number) => `## Sheet "${name.replace(/"/g, "'")}" (${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"})`;

/**
 * A workbook as Markdown: per sheet a heading with its row count, then one table whose header is
 * the sheet's first row with values. Columns left of the first used one are left out.
 */
export function xlsxMarkdown(buf: Buffer): { text: string; sheets: number; rows: number } {
  const parts: string[] = [];
  let total = 0;
  const sheets = readXlsx(buf);
  for (const sheet of sheets) {
    const [head, ...rows] = sheet.rows;
    if (!head) {
      parts.push(`${sheetHeading(sheet.name, 0)}\n(empty)`);
      continue;
    }
    const width = Math.max(head.cells.length, ...rows.map((r) => r.cells.length));
    let first = width;
    for (const r of sheet.rows) {
      const i = r.cells.findIndex((c) => c);
      if (i >= 0 && i < first) first = i;
    }
    if (first === width) first = 0;
    const cut = (c: string[]) => Array.from({ length: width - first }, (_, i) => c[first + i] ?? "");
    total += rows.length;
    parts.push(`${sheetHeading(sheet.name, rows.length)}\n${markdownTable(cut(head.cells), rows.map((r) => cut(r.cells)))}`);
  }
  return { text: parts.join("\n\n"), sheets: sheets.length, rows: total };
}

/** A Word file as text: headings as Markdown headings, tables as Markdown tables. */
export function docxText(buf: Buffer): string {
  return readDocx(buf)
    .map((b: DocxBlock) => {
      if (b.kind === "para") return b.level ? `${"#".repeat(Math.max(1, Math.ceil(b.level)))} ${b.text}` : b.text;
      const [head, ...rows] = b.rows;
      return head ? markdownTable(head, rows) : "";
    })
    .filter((s) => s.trim())
    .join("\n\n");
}

const isRule = (l: string) => /^\|( --- \|)+$/.test(l);

/**
 * Cuts workbook Markdown to `max` characters at a line end, so no table row is cut in half, and
 * counts the data rows that are kept (table lines less the header and the rule of each table).
 */
export function cutRows(text: string, max: number): { text: string; truncated: boolean; rows: number } {
  const count = (t: string) => {
    const lines = t.split("\n");
    const tables = lines.filter(isRule).length;
    return Math.max(0, lines.filter((l) => l.startsWith("|")).length - 2 * tables);
  };
  if (text.length <= max) return { text, truncated: false, rows: count(text) };
  const end = text.lastIndexOf("\n", max);
  const kept = end > 0 ? text.slice(0, end) : text.slice(0, max);
  return { text: kept, truncated: true, rows: count(kept) };
}

/** Data rows of the whole workbook, from the sheet headings ("(120 rows)"). */
export function headingRows(text: string): number {
  let n = 0;
  for (const m of text.matchAll(/^## Sheet ".*" \(([\d,]+) rows?\)$/gm)) n += Number(m[1]!.replace(/,/g, ""));
  return n;
}

/** The note on a workbook that was cut: how many rows the model gets. */
export const rowsNote = (kept: number, total?: number) =>
  `Cut to fit the model: only the first ${kept.toLocaleString("en-US")}${total !== undefined ? ` of ${total.toLocaleString("en-US")}` : ""} rows are given (each sheet heading says how many it has). If the workbook is in the project folder, read the rest with the Excel read tool.`;

/** Reads an office file into the text the model gets, or throws with a short reason. */
export function officeText(format: OfficeFormat, buf: Buffer): string {
  return format === "xlsx" ? xlsxMarkdown(buf).text : docxText(buf);
}
