/**
 * CSV artifacts to rows for `AnswerTable` (roadmap/e-artifacts.md, A03). The cells stay text and
 * are shown as React text nodes, never parsed as markup.
 *
 * - Quoted fields may hold the separator, line breaks and doubled quotes (`""` is one `"`).
 * - Line ends may be LF, CRLF or CR. A leading BOM is dropped.
 * - The separator is `,`; it is `;` when the first line has no comma.
 * - Empty lines are skipped. Rows may have different lengths.
 * - The first row (the header) counts toward `maxRows`.
 */
export interface CsvRows {
  rows: string[][];
  /** Rows after the first `maxRows`. */
  hiddenRows: number;
  /** Columns past `maxCols` in the widest row of the whole file. */
  hiddenCols: number;
}

export function csvToRows(text: string, { maxRows, maxCols }: { maxRows: number; maxCols: number }): CsvRows {
  const s = text.startsWith("﻿") ? text.slice(1) : text;
  const firstLine = s.split(/\r\n|\r|\n/, 1)[0] ?? "";
  const sep = firstLine.includes(",") ? "," : firstLine.includes(";") ? ";" : ",";

  const rows: string[][] = [];
  let hiddenRows = 0;
  let widest = 0;
  let row: string[] = [];
  let field = "";
  let rowHasData = false;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    // A row is a single empty field only for an empty line: skip it.
    if (rowHasData || row.length > 1) {
      widest = Math.max(widest, row.length);
      if (rows.length < maxRows) rows.push(row.slice(0, maxCols));
      else hiddenRows++;
    }
    row = [];
    rowHasData = false;
  };

  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === '"' && field === "") {
      // Quoted field: runs to the next lone quote.
      rowHasData = true;
      i++;
      while (i < s.length) {
        const q = s[i]!;
        if (q === '"') {
          if (s[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        field += q;
        i++;
      }
      continue;
    }
    if (c === sep) {
      endField();
      i++;
    } else if (c === "\n" || c === "\r") {
      endRow();
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
    } else {
      field += c;
      rowHasData = true;
      i++;
    }
  }
  if (field !== "" || row.length > 0 || rowHasData) endRow();

  return { rows, hiddenRows, hiddenCols: Math.max(0, widest - maxCols) };
}
