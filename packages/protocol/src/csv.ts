/**
 * CSV files a person opens in Excel. Excel runs a cell that starts with `=`, `+`, `-`, `@`, a tab
 * or a carriage return as a formula, also when the cell is quoted, and the text can come from
 * someone else's PDF or model. Such a cell gets a leading apostrophe, so it stays text. Numbers
 * (`-150`, `+3.5`, `-16,2`, `-1.5e3`, `-5%`) stay numbers, and `-` alone (an empty cell in many
 * schedules) stays as it is.
 *
 * For CSV given to a model, do not use this: the text there must be exact.
 */
const RISKY = /^[=+\-@\t\r]/;
/** Digits, points and commas after the sign: a number in any locale, never a reference or a function. */
const SIGNED_NUMBER = /^[+-](?:\d[\d.,]*|[.,]\d+)(?:[eE][+-]?\d+)?%?$/;
const DASHES = /^-+$/;

/** The text of a cell, with a leading apostrophe when Excel would run it as a formula. */
export function guardCsvValue(s: string): string {
  return RISKY.test(s) && !SIGNED_NUMBER.test(s) && !DASHES.test(s) ? `'${s}` : s;
}

/** Undoes `guardCsvValue`; any other apostrophe stays. */
export function unguardCsvValue(s: string): string {
  return s.startsWith("'") && guardCsvValue(s.slice(1)) === s ? s.slice(1) : s;
}

/** One cell of a CSV file for Excel: guarded, then quoted where needed (RFC 4180). */
export function csvCell(v: unknown): string {
  const s = guardCsvValue(v === null || v === undefined ? "" : String(v));
  return /[",\r\n]/.test(s) ? quote(s) : s;
}

const quote = (s: string): string => `"${s.replace(/"/g, '""')}"`;

/**
 * Changes the cells of a CSV text; everything else (separators, line ends, quotes, a BOM) stays
 * byte for byte. The separator is `,`, or `;` when the first line has no comma, as the artifact
 * table reads it.
 */
function mapCsvText(text: string, change: (value: string) => string): string {
  const firstLine = text.split(/\r\n|\r|\n/, 1)[0] ?? "";
  const sep = !firstLine.includes(",") && firstLine.includes(";") ? ";" : ",";
  let i = text.startsWith("\uFEFF") ? 1 : 0;
  let out = text.slice(0, i);
  while (i < text.length) {
    const start = i;
    const quoted = text[i] === '"';
    let value = "";
    if (quoted) {
      for (i++; i < text.length; i++) {
        if (text[i] !== '"') value += text[i];
        else if (text[i + 1] === '"') value += text[i++];
        else {
          i++;
          break;
        }
      }
    }
    while (i < text.length && text[i] !== sep && text[i] !== "\n" && text[i] !== "\r") value += text[i++];
    const next = change(value);
    out += next === value ? text.slice(start, i) : quoted || next.includes('"') ? quote(next) : next;
    // The separator or line end after the cell.
    if (i < text.length) out += text[i++];
  }
  return out;
}

/** A finished CSV text (an artifact) with the risky cells guarded. */
export const guardCsvText = (text: string): string => mapCsvText(text, guardCsvValue);

/** A CSV file read back in, without the apostrophes our exports add. */
export const unguardCsvText = (text: string): string => mapCsvText(text, unguardCsvValue);
