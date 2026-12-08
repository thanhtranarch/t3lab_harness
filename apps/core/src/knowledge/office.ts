/**
 * Word (DOCX) and Excel (XLSX) files for knowledge bases (docs/architecture.md 8.1, Knowledge 3).
 * Both are ZIP files of XML. They are read here in the Core with node:zlib and a small XML
 * scanner, so no Python and no new package is needed (2.4: text documents run in the Core).
 *
 * DOCX: headings (Word heading styles and outline levels, then the numbered / "Điều" /
 * "Chương" rules of chunk.ts), paragraphs and tables. A table is kept whole when small,
 * else cut into row groups, each with the header row repeated, as Markdown tables.
 * XLSX: one chunk group per sheet; rows as Markdown tables with the header repeated;
 * each chunk cites its cell range, "Sheet1!A12:F30".
 */
import { inflateRawSync } from "node:zlib";
import type { ChunkSettings } from "@t3lab/protocol";
import { decodeEntities, scanXmlDoc } from "../util/xmlScan.js";
import { chunkUnits, headingLevel, type Chunk, type Unit } from "./chunk.js";

/** Largest unpacked part read from an office file, and the total; protects against ZIP bombs. */
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 160 * 1024 * 1024;
const MAX_SHEET_ROWS = 50_000;
const MAX_COLS = 200;

/* ── ZIP ── */

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  offset: number;
}

/** Lists the entries of a ZIP file from its central directory. ZIP64 is refused (office files are smaller). */
export function zipEntries(buf: Buffer): ZipEntry[] {
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a valid Office file (no ZIP directory found)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error("ZIP64 files are not supported");
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Damaged ZIP directory");
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    out.push({
      method: buf.readUInt16LE(p + 10),
      compressedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42),
      name: buf.toString("utf8", p + 46, p + 46 + nameLen),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Reads ZIP entries by name, unpacked, with size limits. */
export class ZipReader {
  private readonly entries: Map<string, ZipEntry>;
  private total = 0;

  constructor(private readonly buf: Buffer) {
    this.entries = new Map(zipEntries(buf).map((e) => [e.name, e]));
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  read(name: string): Buffer | undefined {
    const e = this.entries.get(name);
    if (!e) return undefined;
    if (e.size > MAX_ENTRY_BYTES) throw new Error(`${name} is too large (${Math.round(e.size / 1048576)} MB unpacked)`);
    this.total += e.size;
    if (this.total > MAX_TOTAL_BYTES) throw new Error("The file unpacks to more than 160 MB");
    const b = this.buf;
    if (b.readUInt32LE(e.offset) !== 0x04034b50) throw new Error(`Damaged ZIP entry: ${name}`);
    const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
    const raw = b.subarray(start, start + e.compressedSize);
    if (e.method === 0) return Buffer.from(raw);
    if (e.method === 8) return inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES });
    throw new Error(`Unsupported ZIP compression ${e.method} in ${name}`);
  }

  text(name: string): string | undefined {
    return this.read(name)?.toString("utf8");
  }
}

/* ── XML scanning ── */

export interface XmlTag {
  /** Tag name without prefix ("w:p" → "p"). */
  name: string;
  close: boolean;
  selfClose: boolean;
  attrs: Record<string, string>;
}

export { decodeEntities };

/** Calls `onTag` for each tag and `onText` for text between tags, in document order. Local names only. */
export function scanXml(xml: string, onTag: (t: XmlTag) => void, onText: (text: string) => void): void {
  // One tag object is reused: callers read it inside the callback and never keep it.
  const tag: XmlTag = { name: "", close: false, selfClose: false, attrs: {} };
  scanXmlDoc(
    xml,
    {
      open(name, attrs, selfClose) {
        tag.name = name;
        tag.close = false;
        tag.selfClose = selfClose;
        tag.attrs = attrs;
        onTag(tag);
      },
      close(name) {
        tag.name = name;
        tag.close = true;
        tag.selfClose = false;
        tag.attrs = {};
        onTag(tag);
      },
      text: onText,
    },
    { stripPrefix: true },
  );
}

/* ── DOCX ── */

/** Heading level of a Title paragraph: above level 1, so "Chương" and Heading 1 nest under it. */
export const TITLE_LEVEL = 0.5;

export type DocxBlock = { kind: "para"; text: string; level: number } | { kind: "table"; rows: string[][] };

/** Heading level per paragraph style id, from styles.xml: outline level, or a "heading N" / "Title" name. */
function docxStyles(xml: string | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!xml) return out;
  const based = new Map<string, string>();
  let id: string | undefined;
  let inPPr = false;
  scanXml(xml, (t) => {
    if (t.name === "style" && !t.close) {
      id = t.attrs.type === "paragraph" || !t.attrs.type ? t.attrs.styleId : undefined;
      if (t.selfClose) id = undefined;
    } else if (t.name === "style" && t.close) id = undefined;
    else if (!id) return;
    else if (t.name === "pPr") inPPr = !t.close && !t.selfClose;
    else if (t.name === "name" && t.attrs.val) {
      const m = /^heading\s*(\d)$/i.exec(t.attrs.val.trim());
      if (m) out.set(id, Number(m[1]));
      // The title sits above every heading, also above "Chương 1" (level 1).
      else if (/^title$/i.test(t.attrs.val.trim())) out.set(id, TITLE_LEVEL);
    } else if (t.name === "outlineLvl" && inPPr && t.attrs.val !== undefined) {
      const n = Number(t.attrs.val);
      if (Number.isInteger(n) && n >= 0 && n < 9) out.set(id, n + 1);
    } else if (t.name === "basedOn" && t.attrs.val) based.set(id, t.attrs.val);
  }, () => {});
  // A style based on a heading style is a heading of the same level.
  for (const [s, b] of based) if (!out.has(s) && out.has(b)) out.set(s, out.get(b)!);
  return out;
}

/** Paragraphs and tables of word/document.xml, in order. `level` is the heading level from styles, or 0. */
export function docxBlocks(documentXml: string, stylesXml?: string): DocxBlock[] {
  const styles = docxStyles(stylesXml);
  const blocks: DocxBlock[] = [];
  // Nested tables are flattened into their outer cell.
  const tables: { rows: string[][]; row: string[] | null; cell: string[] | null }[] = [];
  let para: { text: string; level: number } | null = null;
  let inText = false;
  let inPPr = false;
  let deleted = 0;
  const endPara = () => {
    if (!para) return;
    const text = para.text.replace(/[ \t ]+/g, " ").trim();
    const t = tables.at(-1);
    if (t?.cell) {
      if (text) t.cell.push(text);
    } else if (text) blocks.push({ kind: "para", text, level: para.level });
    para = null;
  };
  scanXml(
    documentXml,
    (t) => {
      switch (t.name) {
        case "p":
          if (t.close) endPara();
          else if (!t.selfClose) para = { text: "", level: 0 };
          break;
        case "pPr":
          inPPr = !t.close && !t.selfClose;
          break;
        case "pStyle":
          if (para && inPPr && t.attrs.val) para.level = styles.get(t.attrs.val) ?? para.level;
          break;
        case "outlineLvl":
          if (para && inPPr && t.attrs.val !== undefined && Number(t.attrs.val) < 9) para.level = Number(t.attrs.val) + 1;
          break;
        case "t":
          inText = !t.close && !t.selfClose;
          break;
        case "del":
          // Tracked deletions are not part of the text.
          if (!t.selfClose) deleted += t.close ? -1 : 1;
          break;
        case "tab":
          if (para && !inPPr) para.text += "\t";
          break;
        case "br":
        case "cr":
          if (para) para.text += " ";
          break;
        case "tbl":
          if (t.close) {
            const done = tables.pop();
            if (!done) break;
            const outer = tables.at(-1);
            if (outer?.cell) outer.cell.push(done.rows.map((r) => r.join(" | ")).join("; "));
            else if (done.rows.length) blocks.push({ kind: "table", rows: done.rows });
          } else if (!t.selfClose) {
            endPara();
            tables.push({ rows: [], row: null, cell: null });
          }
          break;
        case "tr": {
          const tb = tables.at(-1);
          if (!tb) break;
          if (!t.close) tb.row = [];
          else if (tb.row) {
            if (tb.row.some((c) => c)) tb.rows.push(tb.row);
            tb.row = null;
          }
          break;
        }
        case "tc": {
          const tb = tables.at(-1);
          if (!tb) break;
          if (!t.close) tb.cell = [];
          else if (tb.cell) {
            endPara();
            tb.row?.push(tb.cell.join(" ").trim());
            tb.cell = null;
          }
          break;
        }
      }
    },
    (text) => {
      if (para && inText && deleted === 0) para.text += text;
    },
  );
  endPara();
  return blocks;
}

const cellText = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/** A Markdown table: header, rule, rows. */
export function markdownTable(header: string[], rows: string[][]): string {
  const w = Math.max(header.length, ...rows.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: w }, (_, i) => cellText(r[i] ?? ""));
  const line = (r: string[]) => `| ${pad(r).join(" | ")} |`;
  return [line(header), `|${" --- |".repeat(w)}`, ...rows.map(line)].join("\n");
}

/**
 * Row groups of a table, each a Markdown table with the header, at most `maxChars` long.
 * The length of a group is worked out from cell lengths, so a group is built once and a row is
 * looked at once (the text of a group is not rebuilt for every row that is added).
 */
export function tableGroups(header: string[], rows: string[][], maxChars: number): { text: string; from: number; to: number }[] {
  const out: { text: string; from: number; to: number }[] = [];
  const sum = (r: string[]) => {
    let t = 0;
    for (const c of r) t += cellText(c).length;
    return t;
  };
  const headSum = sum(header);
  // "| a | b |" is 4 + cells + 3 per gap; the rule line is "|" + " --- |" per column; lines are joined by "\n".
  const lineLen = (w: number, cells: number) => (w === 0 ? 4 : 4 + cells + 3 * (w - 1));
  let from = 0;
  while (from < rows.length || (from === 0 && !rows.length)) {
    let to = from;
    let w = Math.max(header.length, rows[from]?.length ?? 0);
    let cells = rows[from] ? sum(rows[from]!) : 0;
    let count = rows[from] ? 1 : 0;
    const total = (width: number, rowCells: number, n: number) => lineLen(width, headSum) + 1 + 1 + 6 * width + n * (1 + lineLen(width, 0)) + rowCells;
    while (to + 1 < rows.length) {
      const r = rows[to + 1]!;
      const w2 = Math.max(w, r.length);
      const rc = sum(r);
      if (total(w2, cells + rc, count + 1) > maxChars) break;
      w = w2;
      cells += rc;
      count++;
      to++;
    }
    out.push({ text: markdownTable(header, rows.slice(from, to + 1)).slice(0, maxChars), from, to });
    from = to + 1;
    if (!rows.length) break;
  }
  return out;
}

/** DOCX blocks as chunking units: headings first, then paragraphs; tables as blocks of their own. */
export function docxUnits(blocks: DocxBlock[], s: ChunkSettings): Unit[] {
  const units: Unit[] = [];
  for (const b of blocks) {
    if (b.kind === "para") {
      // Word heading styles first; else the numbered / Điều / Chương rules of plain text.
      const level = b.level || headingLevel(b.text);
      units.push({ text: b.text, para: true, ...(level ? { heading: level } : {}) });
    } else {
      const [head, ...rows] = b.rows;
      if (!head) continue;
      for (const g of tableGroups(head, rows, s.maxTokens * 4)) units.push({ text: g.text, para: true, own: true });
    }
  }
  return units;
}

export function readDocx(buf: Buffer): DocxBlock[] {
  const zip = new ZipReader(buf);
  const doc = zip.text("word/document.xml");
  if (!doc) throw new Error("This is not a Word document (word/document.xml is missing)");
  return docxBlocks(doc, zip.text("word/styles.xml"));
}

export function chunkDocx(buf: Buffer, s: ChunkSettings): Chunk[] {
  return chunkUnits(docxUnits(readDocx(buf), s), s);
}

/** Title of a DOCX: the core title property, else the first Title / Heading 1 paragraph. */
export function docxTitle(buf: Buffer): string | undefined {
  try {
    const zip = new ZipReader(buf);
    const core = zip.text("docProps/core.xml");
    const m = core && /<dc:title>([^<]{1,200})<\/dc:title>/.exec(core);
    if (m?.[1]?.trim()) return decodeEntities(m[1].trim());
  } catch {
    // no title
  }
  return undefined;
}

/* ── XLSX ── */

/** "AB" → 27 (0-based column index for "A" is 0). */
export function colIndex(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

export function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** True for a number format that shows a date or time. */
export function isDateFormat(id: number, code?: string): boolean {
  if (BUILTIN_DATE_FORMATS.has(id)) return true;
  if (!code) return false;
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  return /[dmyhs]/i.test(bare) && !/^[#0.,%E+\-\s]*$/i.test(bare);
}

/** An Excel serial date (1900 system) as "2026-11-27" or "2026-11-27 09:41". */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400000);
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return String(serial);
  const iso = d.toISOString();
  return serial % 1 === 0 ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

export interface XlsxSheet {
  name: string;
  /** Rows with at least one value: Excel row number and cells by column index. */
  rows: { n: number; cells: string[] }[];
}

function sharedStrings(xml: string | undefined): string[] {
  const out: string[] = [];
  if (!xml) return out;
  let cur: string | null = null;
  let inT = false;
  let inPh = 0;
  scanXml(xml, (t) => {
    if (t.name === "si") {
      if (!t.close) cur = "";
      else {
        out.push(cur ?? "");
        cur = null;
      }
      if (t.selfClose) out.push("");
    } else if (t.name === "t") inT = !t.close && !t.selfClose;
    else if (t.name === "rPh" && !t.selfClose) inPh += t.close ? -1 : 1; // phonetic hints are not text
  }, (text) => {
    if (cur !== null && inT && !inPh) cur += text;
  });
  return out;
}

/** Date formats per cell style index (cellXfs), from styles.xml. */
function dateStyles(xml: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!xml) return out;
  const codes = new Map<number, string>();
  let inXfs = false;
  let i = 0;
  scanXml(xml, (t) => {
    if (t.name === "numFmt" && t.attrs.numFmtId) codes.set(Number(t.attrs.numFmtId), t.attrs.formatCode ?? "");
    else if (t.name === "cellXfs") inXfs = !t.close && !t.selfClose;
    else if (t.name === "xf" && inXfs && !t.close) {
      const id = Number(t.attrs.numFmtId ?? 0);
      if (isDateFormat(id, codes.get(id))) out.add(i);
      i++;
    }
  }, () => {});
  return out;
}

function sheetRows(xml: string, strings: string[], dates: Set<number>): { n: number; cells: string[] }[] {
  const rows: { n: number; cells: string[] }[] = [];
  let row: { n: number; cells: string[] } | null = null;
  let cell: { col: number; type: string; style: number; v: string; inline: string } | null = null;
  let inV = false;
  let inT = false;
  let nextRow = 1;
  let nextCol = 0;
  scanXml(xml, (t) => {
    if (t.name === "row") {
      if (!t.close) {
        const n = Number(t.attrs.r) || nextRow;
        nextRow = n + 1;
        nextCol = 0;
        row = { n, cells: [] };
        if (t.selfClose) row = null;
      } else if (row) {
        if (row.cells.some((c) => c) && rows.length < MAX_SHEET_ROWS) rows.push(row);
        row = null;
      }
    } else if (t.name === "c" && row) {
      if (!t.close) {
        const ref = /^([A-Z]+)\d*$/i.exec(t.attrs.r ?? "");
        const col = ref ? colIndex(ref[1]!) : nextCol;
        nextCol = col + 1;
        cell = { col, type: t.attrs.t ?? "n", style: Number(t.attrs.s ?? 0), v: "", inline: "" };
        if (t.selfClose) cell = null;
      } else if (cell) {
        let value = cell.v;
        if (cell.type === "s") value = strings[Number(cell.v)] ?? "";
        else if (cell.type === "inlineStr") value = cell.inline;
        else if (cell.type === "b") value = cell.v === "1" ? "TRUE" : "FALSE";
        else if (cell.type === "n" && cell.v && dates.has(cell.style) && Number.isFinite(Number(cell.v))) value = excelDate(Number(cell.v));
        if (cell.col < MAX_COLS) row.cells[cell.col] = value.trim();
        cell = null;
      }
    } else if (t.name === "v") inV = !t.close && !t.selfClose;
    else if (t.name === "t") inT = !t.close && !t.selfClose;
  }, (text) => {
    if (!cell) return;
    if (inV) cell.v += text;
    else if (inT) cell.inline += text;
  });
  for (const r of rows) for (let i = 0; i < r.cells.length; i++) r.cells[i] ??= "";
  return rows;
}

/** Sheets of a workbook in tab order, with their non-empty rows. Formulas give their saved values. */
export function readXlsx(buf: Buffer): XlsxSheet[] {
  const zip = new ZipReader(buf);
  const wb = zip.text("xl/workbook.xml");
  if (!wb) throw new Error("This is not an Excel workbook (xl/workbook.xml is missing)");
  const rels = new Map<string, string>();
  scanXml(zip.text("xl/_rels/workbook.xml.rels") ?? "", (t) => {
    if (t.name === "Relationship" && t.attrs.Id && t.attrs.Target) rels.set(t.attrs.Id, t.attrs.Target);
  }, () => {});
  const sheets: { name: string; target: string }[] = [];
  scanXml(wb, (t) => {
    if (t.name !== "sheet" || t.close) return;
    const target = rels.get(t.attrs.id ?? "");
    if (t.attrs.state === "veryHidden" || !target) return;
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    sheets.push({ name: t.attrs.name ?? `Sheet${sheets.length + 1}`, target: path });
  }, () => {});
  const strings = sharedStrings(zip.text("xl/sharedStrings.xml"));
  const dates = dateStyles(zip.text("xl/styles.xml"));
  return sheets.map((s) => ({ name: s.name, rows: sheetRows(zip.text(s.target) ?? "", strings, dates) }));
}

/** A sheet name as Excel writes it in a reference: quoted when it has spaces or signs. */
export const sheetRef = (name: string) => (/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/**
 * XLSX chunks: per sheet, the first row with values is the header; the other rows go in
 * groups as Markdown tables with the header repeated. Each chunk cites "Sheet!A12:F30".
 */
export function chunkXlsx(buf: Buffer, title: string, s: ChunkSettings): Chunk[] {
  const out: Chunk[] = [];
  const maxC = s.maxTokens * 4;
  for (const sheet of readXlsx(buf)) {
    const [head, ...rows] = sheet.rows;
    if (!head) continue;
    const width = Math.max(head.cells.length, ...rows.map((r) => r.cells.length));
    const lastCol = colName(Math.max(0, width - 1));
    const firstCol = (() => {
      const all = [head, ...rows];
      let m = width;
      for (const r of all) {
        const i = r.cells.findIndex((c) => c);
        if (i >= 0 && i < m) m = i;
      }
      return m === width ? 0 : m;
    })();
    const cut = (r: string[]) => r.slice(firstCol, width);
    const groups = rows.length ? tableGroups(cut(head.cells), rows.map((r) => cut(r.cells)), maxC) : [{ text: markdownTable(cut(head.cells), []), from: -1, to: -1 }];
    for (const g of groups) {
      const first = g.from >= 0 ? rows[g.from]!.n : head.n;
      const last = g.to >= 0 ? rows[g.to]!.n : head.n;
      const range = `${sheetRef(sheet.name)}!${colName(firstCol)}${first}:${lastCol}${last}`;
      out.push({ ordinal: out.length, heading: `${title} > ${sheet.name}`, text: `${sheet.name}\n${g.text}`, tokens: Math.ceil((g.text.length + sheet.name.length) / 4), range });
    }
  }
  return out;
}
