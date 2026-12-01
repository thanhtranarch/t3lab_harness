/**
 * A document as PDF, for the agent's pdf.export tool (tools/pdf.ts): a title and Markdown-like
 * content (headings, paragraphs, lists, tables, rules) on A4 pages, with the same embedded Noto
 * Sans fonts as the issue report (pdf.ts), so Vietnamese prints with its marks and the text can be
 * selected and searched. No package: the bytes are written here.
 */
import { deflateSync } from "node:zlib";
import { PdfFont, fontObjects, hex, utf16, wrapGlyphs } from "./pdf.js";
import { reportFont } from "./ttf.js";

export type DocBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "para"; text: string }
  | { kind: "item"; text: string; marker: string }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "rule" };

export interface DocPdfInput {
  title: string;
  /** Markdown-like text: "#"/"##"/"###" headings, "-"/"*"/"1." list items, "|" tables, "---" rules, paragraphs. */
  content: string;
  orientation?: "portrait" | "landscape";
  /** ISO time for the footer and the document info. */
  createdAt?: string;
  author?: string;
}

/** Inline Markdown the PDF does not draw: bold, italics and code marks, and link targets. */
const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__)(.+?)\1/g, "$2").replace(/(^|[\s(])[*_]([^*_]+)[*_](?=[\s).,;:!?]|$)/g, "$1$2").replace(/`([^`]+)`/g, "$1").trim();
const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => plain(c));

/** Splits the content into blocks. Pure, so it is easy to test. */
export function parseDoc(content: string): DocBlock[] {
  const out: DocBlock[] = [];
  const lines = content.replace(/\r/g, "").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "para", text: plain(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    if (!t) {
      flush();
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(t);
    if (h) {
      flush();
      out.push({ kind: "heading", level: h[1]!.length as 1 | 2 | 3, text: plain(h[2]!) });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flush();
      out.push({ kind: "rule" });
      continue;
    }
    const li = /^([-*+]|\d+[.)])\s+(.*)$/.exec(t);
    if (li) {
      flush();
      out.push({ kind: "item", marker: /\d/.test(li[1]!) ? li[1]!.replace(")", ".") : "•", text: plain(li[2]!) });
      continue;
    }
    if (t.startsWith("|")) {
      flush();
      const rows: string[][] = [];
      for (; i < lines.length && lines[i]!.trim().startsWith("|"); i++) {
        const r = lines[i]!.trim();
        if (/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(r)) continue; // the |---|---| line
        rows.push(cells(r));
      }
      i--;
      if (rows.length) out.push({ kind: "table", header: rows[0]!, rows: rows.slice(1) });
      continue;
    }
    para.push(t);
  }
  flush();
  return out;
}

/** The document as a PDF file. */
export function documentPdf(input: DocPdfInput): { pdf: Buffer; pages: number } {
  const [W, H] = input.orientation === "landscape" ? [842, 595] : [595, 842];
  const M = 48;
  const CW = W - 2 * M;
  const F1 = new PdfFont(reportFont("regular"));
  const F2 = new PdfFont(reportFont("bold"));
  const created = input.createdAt ?? new Date().toISOString();
  const pages: string[][] = [];
  let ops: string[] = [];
  let y = 0;

  const textGlyphs = (x: number, yy: number, gs: number[], size: number, bold = false) => {
    if (gs.length) ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td ${hex(gs)} Tj ET`);
  };
  const rule = (yy: number, x1 = M, x2 = W - M, gray = 0.75) => ops.push(`${gray} G 0.5 w ${x1.toFixed(1)} ${yy.toFixed(1)} m ${x2.toFixed(1)} ${yy.toFixed(1)} l S`);
  const newPage = () => {
    if (ops.length || pages.length) pages.push(ops);
    ops = [];
    y = H - M;
  };
  /** Room for `need` points, else a new page. */
  const room = (need: number) => {
    if (y - need < M + 16) newPage();
  };
  /** Wrapped lines at x, with a line height. */
  const lines = (text: string, x: number, width: number, size: number, bold = false, lh = size * 1.35) => {
    for (const gs of wrapGlyphs(bold ? F2 : F1, text, width, size)) {
      room(lh);
      y -= lh;
      textGlyphs(x, y + lh * 0.25, gs, size, bold);
    }
  };

  newPage();
  // Title block.
  lines(input.title, M, CW, 18, true, 24);
  y -= 2;
  lines(`${created.slice(0, 16).replace("T", " ")}${input.author ? ` · ${input.author}` : ""} · T3Lab Harness`, M, CW, 8.5, false, 12);
  y -= 6;
  rule(y, M, W - M, 0.3);
  y -= 10;

  for (const b of parseDoc(input.content)) {
    if (b.kind === "heading") {
      const size = b.level === 1 ? 15 : b.level === 2 ? 12.5 : 11;
      room(size * 3);
      y -= b.level === 1 ? 10 : 7;
      lines(b.text, M, CW, size, true, size * 1.3);
      y -= 3;
    } else if (b.kind === "para") {
      lines(b.text, M, CW, 10);
      y -= 6;
    } else if (b.kind === "item") {
      const indent = 16;
      const first = wrapGlyphs(F1, b.text, CW - indent, 10);
      first.forEach((gs, k) => {
        room(13.5);
        y -= 13.5;
        if (k === 0) textGlyphs(M + 2, y + 3.4, F1.glyphs(b.marker), 10);
        textGlyphs(M + indent, y + 3.4, gs, 10);
      });
      y -= 2;
    } else if (b.kind === "rule") {
      room(12);
      y -= 6;
      rule(y);
      y -= 6;
    } else {
      // Table: widths from the longest cell of each column, within the page.
      const n = Math.max(b.header.length, ...b.rows.map((r) => r.length));
      const longest = Array.from({ length: n }, (_, c) => Math.max(4, ...[b.header, ...b.rows].map((r) => Math.min(60, (r[c] ?? "").length))));
      const total = longest.reduce((a, v) => a + v, 0);
      const widths = longest.map((v) => (v / total) * CW);
      const size = 8.5;
      const lh = 11;
      const drawRow = (row: string[], bold: boolean) => {
        const wrapped = widths.map((w, c) => wrapGlyphs(bold ? F2 : F1, row[c] ?? "", w - 6, size).slice(0, 30));
        const h = Math.max(1, ...wrapped.map((l) => l.length)) * lh + 4;
        if (y - h < M + 16) {
          newPage();
          if (!bold) drawRow(b.header, true);
        }
        let x = M;
        wrapped.forEach((ls, c) => {
          ls.forEach((gs, j) => textGlyphs(x + 3, y - (j + 1) * lh + 2.5, gs, size, bold));
          x += widths[c]!;
        });
        y -= h;
        rule(y, M, W - M, bold ? 0.3 : 0.8);
      };
      y -= 4;
      if (b.header.length) drawRow(b.header, true);
      for (const r of b.rows) drawRow(r, false);
      y -= 8;
    }
  }
  pages.push(ops);

  // Footers, now that the page count is known.
  const total = pages.length;
  const footText = (i: number) => `${input.title} · ${i + 1} / ${total}`;
  const contents = pages.map((p, i) => {
    ops = p;
    textGlyphs(M, 24, F1.glyphs(footText(i)), 7.5);
    return ops.join("\n");
  });

  // Objects: 1 catalog, 2 pages, 3 info, 4–8 regular font, 9–13 bold font, then a page and its content each.
  const objs: string[] = [];
  const firstPage = 14;
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${contents.map((_, i) => `${firstPage + i * 2} 0 R`).join(" ")}] /Count ${contents.length} >>`);
  const d = created.replace(/[-:T]/g, "").slice(0, 14);
  objs.push(`<< /Title ${utf16(input.title)}${input.author ? ` /Author ${utf16(input.author)}` : ""} /Producer (T3Lab Harness) /CreationDate (D:${d}Z) >>`);
  objs.push(...fontObjects(F1, 4, "TLABDR"), ...fontObjects(F2, 9, "TLABDB"));
  contents.forEach((content, i) => {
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
  return { pdf: Buffer.from(out, "latin1"), pages: total };
}
