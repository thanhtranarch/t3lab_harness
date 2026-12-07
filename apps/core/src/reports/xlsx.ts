/**
 * A small Excel (.xlsx) writer for reports: several sheets, a bold header row, text as inline strings,
 * numbers as numbers. It writes the minimal OOXML parts and uses the zip writer next to it, so no package is needed.
 */
import { writeZip } from "./zip.js";

export interface XlsxSheetInput {
  name: string;
  header: string[];
  rows: (string | number | null)[][];
  /** Column widths in characters; a missing or invalid entry keeps Excel's default. */
  widths?: number[];
}

const MAX_COLS = 16384;
const MAX_ROWS = 1048576;

/** Column letters of a 0-based index: 0 -> A, 25 -> Z, 26 -> AA. */
function colLetters(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Escapes text for XML, after dropping characters that XML 1.0 forbids (most control characters, lone surrogates, U+FFFE/FFFF). */
function xml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A sheet name Excel accepts: no `[]:*?/\`, at most 31 characters, no edge apostrophes, not empty. */
function cleanName(raw: string, index: number): string {
  let s = raw.replace(/[\u0000-\u001F]/g, "").replace(/[[\]:*?/\\]/g, "").replace(/^'+|'+$/g, "");
  s = [...s].slice(0, 31).join("").replace(/^'+|'+$/g, "").trim();
  return s || `Sheet${index + 1}`;
}

/** Cleans every name and makes them unique (Excel compares names without case). */
function uniqueNames(sheets: readonly XlsxSheetInput[]): string[] {
  const used = new Set<string>();
  return sheets.map((sh, i) => {
    const base = cleanName(sh.name, i);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = `${[...base].slice(0, 31 - suffix.length).join("").trimEnd()}${suffix}`;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/** A text cell. Inline strings never turn into formulas, even when the text starts with "=". */
const textCell = (ref: string, text: string, style = 0) =>
  `<c r="${ref}"${style ? ` s="${style}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`;

function sheetXml(sheet: XlsxSheetInput): string {
  const widthCols = sheet.header.length === 0 && sheet.rows.length === 0 ? 0 : Math.max(sheet.header.length, ...sheet.rows.map((r) => r.length));
  if (widthCols > MAX_COLS) throw new Error(`Sheet "${sheet.name}" has ${widthCols} columns; Excel allows ${MAX_COLS}`);
  if (sheet.rows.length + (sheet.header.length ? 1 : 0) > MAX_ROWS) throw new Error(`Sheet "${sheet.name}" has too many rows for Excel`);
  const cols = (sheet.widths ?? [])
    .slice(0, MAX_COLS)
    .map((w, i) => (Number.isFinite(w) && w > 0 ? `<col min="${i + 1}" max="${i + 1}" width="${Math.min(w, 255)}" customWidth="1"/>` : ""))
    .join("");
  const out: string[] = [];
  let n = 0;
  if (sheet.header.length) {
    n++;
    out.push(`<row r="${n}">${sheet.header.map((h, c) => textCell(`${colLetters(c)}${n}`, String(h ?? ""), 1)).join("")}</row>`);
  }
  for (const row of sheet.rows) {
    n++;
    const cells: string[] = [];
    row.forEach((v, c) => {
      const ref = `${colLetters(c)}${n}`;
      if (typeof v === "number") {
        // NaN and Infinity have no Excel form, so the cell stays empty.
        if (Number.isFinite(v)) cells.push(`<c r="${ref}"><v>${Object.is(v, -0) ? 0 : v}</v></c>`);
      } else if (typeof v === "string") cells.push(textCell(ref, v));
    });
    out.push(`<row r="${n}">${cells.join("")}</row>`);
  }
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="A1${n > 0 && widthCols > 0 ? `:${colLetters(widthCols - 1)}${n}` : ""}"/>` +
    (cols ? `<cols>${cols}</cols>` : "") +
    `<sheetData>${out.join("")}</sheetData></worksheet>`
  );
}

const STYLES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Writes a workbook: one sheet per entry, the header row in bold, then the rows. Null cells stay empty. */
export function writeXlsx(sheets: readonly XlsxSheetInput[]): Buffer {
  if (sheets.length === 0) throw new Error("A workbook needs at least one sheet");
  const names = uniqueNames(sheets);
  const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
  const sheetList = names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("");
  const rels = names
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join("");
  const overrides = names
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("");
  return writeZip([
    {
      name: "[Content_Types].xml",
      data:
        `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `${overrides}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: "_rels/.rels",
      data:
        `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      data:
        `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${sheetList}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data:
        `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}` +
        `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: "xl/styles.xml", data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ]);
}
