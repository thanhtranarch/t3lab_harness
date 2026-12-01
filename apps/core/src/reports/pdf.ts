/**
 * The issue report as PDF, written in the Core without a package (docs/architecture.md 5.8).
 *
 * Why here and not "HTML → print" in the webview: the same file comes out of the desktop app, the
 * phone (a device with the read scope) and the tests, without a print dialog, and the bytes do not
 * depend on the browser.
 *
 * Text is set in Noto Sans (SIL Open Font License 1.1), Regular and Bold, embedded as TrueType
 * CIDFontType2 fonts (Identity-H, glyph ids as CIDs) with a ToUnicode map, so every Vietnamese
 * letter prints with its marks and the text can be selected, copied and searched. The fonts are
 * subsets for Latin and Vietnamese, vendored and pinned by SHA-256 (ttf.ts, apps/core/assets/fonts).
 */
import { deflateSync } from "node:zlib";
import type { IssueRow, IssueReport } from "@t3lab/protocol";
import { reportFont, type TrueTypeFont } from "./ttf.js";

const W = 842; // A4 landscape, points
const H = 595;
const M = 36;

/** Letters the fonts do not have, written another way. */
const SWAP: Record<string, string> = { "\t": " ", "→": "->", "←": "<-", "↑": "^", "↓": "v", "≤": "<=", "≥": ">=", "≠": "!=", "×": "x", "✓": "v", "✗": "x" };

/** One font of the PDF and the glyphs used from it (for the widths and the ToUnicode map). */
export class PdfFont {
  readonly used = new Map<number, string>();
  constructor(readonly font: TrueTypeFont) {}

  /** Glyph ids for the text, with the text each glyph stands for. */
  glyphs(s: string): number[] {
    const out: number[] = [];
    const add = (g: number, text: string) => {
      out.push(g);
      if (!this.used.has(g)) this.used.set(g, text);
    };
    const q = this.font.cmap.get(0x3f) ?? 0;
    for (const ch of s.replace(/\r/g, "").normalize("NFC")) {
      const g = this.font.cmap.get(ch.codePointAt(0)!);
      if (g) {
        add(g, ch);
        continue;
      }
      const swap = SWAP[ch];
      if (swap !== undefined) {
        for (const x of swap) add(this.font.cmap.get(x.codePointAt(0)!) ?? q, x);
        continue;
      }
      // Base letter and combining marks, when the font has them all; else "?".
      const parts = [...ch.normalize("NFD")];
      const gs = parts.map((p) => this.font.cmap.get(p.codePointAt(0)!));
      if (parts.length > 1 && gs.every((g) => g)) gs.forEach((g, i) => add(g!, parts[i]!));
      else add(q, "?");
    }
    return out;
  }

  /** Advance width of a glyph in 1/1000 em. */
  w(g: number): number {
    return ((this.font.advance[g] ?? 0) * 1000) / this.font.unitsPerEm;
  }

  width(gs: number[], size: number): number {
    return (gs.reduce((n, g) => n + this.w(g), 0) * size) / 1000;
  }
}

export const hex = (gs: number[]) => "<" + gs.map((g) => g.toString(16).padStart(4, "0")).join("") + ">";
/** A PDF text string in UTF-16BE (for the document info). */
export const utf16 = (s: string) => "<FEFF" + [...Buffer.from(s, "utf16le").swap16()].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase() + ">";

/** Splits text into lines (glyph ids) that fit `width` points. */
export function wrapGlyphs(f: PdfFont, text: string, width: number, size: number): number[][] {
  const lines: number[][] = [];
  const space = f.glyphs(" ");
  for (const para of text.split("\n")) {
    let line: number[] = [];
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let wg = f.glyphs(word);
      const trial = line.length ? [...line, ...space, ...wg] : wg;
      if (f.width(trial, size) <= width) {
        line = trial;
        continue;
      }
      if (line.length) lines.push(line);
      // A word longer than the cell is cut.
      while (f.width(wg, size) > width && wg.length > 1) {
        let n = wg.length;
        while (n > 1 && f.width(wg.slice(0, n), size) > width) n--;
        lines.push(wg.slice(0, n));
        wg = wg.slice(n);
      }
      line = wg;
    }
    lines.push(line);
  }
  return lines.length ? lines : [[]];
}

/** Splits text into lines that fit `width` points (as text, in the regular or bold font). */
export function wrap(text: string, width: number, size: number, bold = false): string[] {
  const f = new PdfFont(reportFont(bold ? "bold" : "regular"));
  return wrapGlyphs(f, text, width, size).map((gs) => gs.map((g) => f.used.get(g) ?? "").join(""));
}

interface Col {
  title: string;
  width: number;
  get: (i: IssueRow, n: number) => string;
  bold?: boolean;
}

const COLS: Col[] = [
  { title: "#", width: 24, get: (_i, n) => String(n + 1) },
  { title: "Status", width: 48, get: (i) => i.status, bold: true },
  { title: "Type", width: 46, get: (i) => i.type },
  { title: "Issue", width: 250, get: (i) => i.title },
  { title: "Where", width: 150, get: (i) => [i.where, i.elementId !== undefined ? `Element ${i.elementId}` : "", i.ifcGuid ? `IFC ${i.ifcGuid}` : "", i.path && i.path !== i.where ? `${i.path}${i.line ? `:${i.line}` : ""}` : ""].filter(Boolean).join("\n") },
  { title: "Description", width: W - 2 * M - 24 - 48 - 46 - 250 - 150, get: (i) => i.description },
];

/** The Type0 font, its CIDFontType2, descriptor, font file and ToUnicode map; returns the objects (first = the Type0 font). */
export function fontObjects(f: PdfFont, first: number, tag: string): string[] {
  const t = f.font;
  const k = 1000 / t.unitsPerEm;
  const name = `${tag}+${t.postScriptName}`;
  const gids = [...f.used.keys()].sort((a, b) => a - b);
  const widths = gids.map((g) => `${g} [${Math.round(f.w(g))}]`).join(" ");
  const bfchar = gids.map((g) => `<${g.toString(16).padStart(4, "0")}> <${[...Buffer.from(f.used.get(g)!, "utf16le").swap16()].map((b) => b.toString(16).padStart(2, "0")).join("")}>`);
  // bfchar sections hold at most 100 entries each.
  const sections: string[] = [];
  for (let i = 0; i < bfchar.length; i += 100) sections.push(`${Math.min(100, bfchar.length - i)} beginbfchar\n${bfchar.slice(i, i + 100).join("\n")}\nendbfchar`);
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${sections.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  const stream = (data: Buffer, extra = "") => {
    const z = deflateSync(data);
    return `<< /Length ${z.length} /Filter /FlateDecode${extra} >>\nstream\n${z.toString("latin1")}\nendstream`;
  };
  const r = (n: number) => `${first + n} 0 R`;
  return [
    `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${r(1)}] /ToUnicode ${r(4)} >>`,
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${r(2)} /CIDToGIDMap /Identity /DW 1000 /W [${widths}] >>`,
    `<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${t.bbox.map((v) => Math.round(v * k)).join(" ")}] /ItalicAngle ${t.italicAngle} /Ascent ${Math.round(t.ascent * k)} /Descent ${Math.round(t.descent * k)} /CapHeight ${Math.round(t.capHeight * k)} /StemV ${t.bold ? 140 : 80}${t.bold ? " /FontWeight 700" : ""} /FontFile2 ${r(3)} >>`,
    stream(t.data, ` /Length1 ${t.data.length}`),
    stream(Buffer.from(cmap, "latin1")),
  ];
}

/** The report as a PDF file. */
export function issuesPdf(r: IssueReport): Buffer {
  const F1 = new PdfFont(reportFont("regular"));
  const F2 = new PdfFont(reportFont("bold"));
  const pages: string[] = [];
  let ops: string[] = [];
  let y = 0;
  const size = 8;
  const lh = 10;
  const textGlyphs = (x: number, yy: number, gs: number[], s = size, bold = false) => {
    if (gs.length) ops.push(`BT /${bold ? "F2" : "F1"} ${s} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td ${hex(gs)} Tj ET`);
  };
  const text = (x: number, yy: number, s: string, sz = size, bold = false) => textGlyphs(x, yy, (bold ? F2 : F1).glyphs(s), sz, bold);
  const rule = (yy: number, gray = 0.75) => ops.push(`${gray} G 0.5 w ${M} ${yy.toFixed(1)} m ${W - M} ${yy.toFixed(1)} l S`);
  const foot = () => text(M, 20, `${r.title} · ${r.createdAt.slice(0, 16).replace("T", " ")} · page ${pages.length + 1}`, 7);
  const header = () => {
    let x = M;
    for (const c of COLS) {
      text(x + 2, y, c.title, size, true);
      x += c.width;
    }
    y -= 5;
    rule(y, 0.3);
    y -= lh;
  };
  const newPage = (first: boolean) => {
    if (!first) {
      foot();
      pages.push(ops.join("\n"));
      ops = [];
    }
    y = H - M - 10;
    if (first) {
      text(M, y, r.title, 16, true);
      y -= 20;
      const counts = (["Open", "Info", "Closed"] as const).map((s) => `${r.issues.filter((i) => i.status === s).length} ${s.toLowerCase()}`).join(", ");
      text(M, y, `${r.issues.length} ${r.issues.length === 1 ? "item" : "items"} (${counts}) · ${r.createdAt.slice(0, 16).replace("T", " ")} · ${r.author === "T3Lab Harness" ? "" : `${r.author} · `}T3Lab Harness`, 9);
      y -= 22;
    }
    header();
  };
  newPage(true);
  if (!r.issues.length) text(M + 2, y, "No issues.", size);
  r.issues.forEach((issue, n) => {
    const cells = COLS.map((c) => wrapGlyphs(c.bold ? F2 : F1, c.get(issue, n), c.width - 6, size));
    const rows = Math.min(40, Math.max(...cells.map((c) => c.length)));
    if (y - rows * lh < M + 20) newPage(false);
    let x = M;
    COLS.forEach((c, k) => {
      cells[k]!.slice(0, rows).forEach((line, j) => textGlyphs(x + 2, y - j * lh, line, size, c.bold));
      x += c.width;
    });
    y -= rows * lh;
    y += lh - 4;
    rule(y);
    y -= lh;
  });
  foot();
  pages.push(ops.join("\n"));

  // Objects: 1 catalog, 2 pages, 3 info, 4–8 the regular font, 9–13 the bold font, then a page and its content per page.
  const objs: string[] = [];
  const firstPage = 14;
  const kids = pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  const d = r.createdAt.replace(/[-:T]/g, "").slice(0, 14);
  objs.push(`<< /Title ${utf16(r.title)} /Producer (T3Lab Harness) /CreationDate (D:${d}Z) >>`);
  objs.push(...fontObjects(F1, 4, "TLABVR"), ...fontObjects(F2, 9, "TLABVB"));
  pages.forEach((content, i) => {
    const z = deflateSync(Buffer.from(content, "latin1"));
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 9 0 R >> >> /Contents ${firstPage + 1 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${z.length} /Filter /FlateDecode >>\nstream\n${z.toString("latin1")}\nendstream`);
  });
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
