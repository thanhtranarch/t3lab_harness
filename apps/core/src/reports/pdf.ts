/**
 * The issue report as PDF, written in the Core without a package (docs/architecture.md 5.8).
 *
 * Why here and not "HTML → print" in the webview: the same file comes out of the desktop app, the
 * phone (a device with the read scope) and the tests, without a print dialog, and the bytes do not
 * depend on the browser. The cost: the 14 standard PDF fonts, so text outside Windows-1252 (for
 * example Vietnamese letters with two marks) is written without its accents; the note at the foot of
 * each page says so, and the CSV and BCF files keep the full text. Embedding a Unicode font
 * (Noto Sans, OFL) is the next step if that matters.
 */
import type { IssueRow, IssueReport } from "@t3lab/protocol";

const W = 842; // A4 landscape, points
const H = 595;
const M = 36;

/** Windows-1252 bytes of the letters the PDF fonts have; others lose their accents or become "?". */
const CP1252: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e,
  "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};
const SWAP: Record<string, string> = { "→": "->", "←": "<-", "−": "-", "≤": "<=", "≥": ">=", "đ": "d", "Đ": "D", "ł": "l", "Ł": "L", " ": " ", " ": " " };

/** Text as Windows-1252 bytes. */
export function winAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s.replace(/\r/g, "")) {
    const c = ch.codePointAt(0)!;
    if (c === 9) out.push(32);
    else if (c >= 32 && c < 127) out.push(c);
    else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else if (CP1252[ch] !== undefined) out.push(CP1252[ch]!);
    else if (SWAP[ch]) out.push(...[...SWAP[ch]!].map((x) => x.charCodeAt(0)));
    else {
      // Decompose and keep the base letter if the PDF font has it (ệ → e with marks dropped).
      const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
      const b = base.normalize("NFC");
      if (b && b !== ch && [...b].every((x) => { const k = x.codePointAt(0)!; return (k >= 32 && k < 127) || (k >= 0xa0 && k <= 0xff); })) out.push(...[...b].map((x) => x.codePointAt(0)!));
      else if (c >= 0x0300 && c <= 0x036f) continue;
      else out.push(63);
    }
  }
  return out;
}

const lit = (bytes: number[]) =>
  "(" + bytes.map((b) => (b === 0x28 || b === 0x29 || b === 0x5c ? `\\${String.fromCharCode(b)}` : b < 32 || b > 126 ? `\\${b.toString(8).padStart(3, "0")}` : String.fromCharCode(b))).join("") + ")";

/** Approximate Helvetica width of a character in 1/1000 em (enough to wrap a table cell). */
function charW(b: number, bold: boolean): number {
  const ch = String.fromCharCode(b);
  let w = 556;
  if (" ".includes(ch)) w = 278;
  else if ("iljI.,;:'!|".includes(ch)) w = 240;
  else if ("ftr()[]-".includes(ch)) w = 333;
  else if ("mwMW".includes(ch)) w = 833;
  else if (/[A-Z]/.test(ch)) w = 667;
  return bold ? w * 1.06 : w;
}
const textW = (bytes: number[], size: number, bold = false) => (bytes.reduce((n, b) => n + charW(b, bold), 0) * size) / 1000;

/** Splits text into lines that fit `width` points. */
export function wrap(text: string, width: number, size: number, bold = false): number[][] {
  const lines: number[][] = [];
  for (const para of text.split("\n")) {
    let line: number[] = [];
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let wb = winAnsi(word);
      const trial = line.length ? [...line, 32, ...wb] : wb;
      if (textW(trial, size, bold) <= width) {
        line = trial;
        continue;
      }
      if (line.length) lines.push(line);
      // A word longer than the cell is cut.
      while (textW(wb, size, bold) > width && wb.length > 1) {
        let n = wb.length;
        while (n > 1 && textW(wb.slice(0, n), size, bold) > width) n--;
        lines.push(wb.slice(0, n));
        wb = wb.slice(n);
      }
      line = wb;
    }
    lines.push(line);
  }
  return lines.length ? lines : [[]];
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

/** The report as a PDF file. */
export function issuesPdf(r: IssueReport): Buffer {
  const pages: string[] = [];
  let ops: string[] = [];
  let y = 0;
  const size = 8;
  const lh = 10;
  const text = (x: number, yy: number, bytes: number[], s = size, bold = false) => ops.push(`BT /${bold ? "F2" : "F1"} ${s} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td ${lit(bytes)} Tj ET`);
  const rule = (yy: number, gray = 0.75) => ops.push(`${gray} G 0.5 w ${M} ${yy.toFixed(1)} m ${W - M} ${yy.toFixed(1)} l S`);
  const foot = () => {
    text(M, 20, winAnsi(`${r.title} · ${r.createdAt.slice(0, 16).replace("T", " ")} · page ${pages.length + 1}. Letters this PDF font does not have are shown without their accents; the CSV and BCF files keep the full text.`), 7);
  };
  const header = () => {
    let x = M;
    for (const c of COLS) {
      text(x + 2, y, winAnsi(c.title), size, true);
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
      text(M, y, winAnsi(r.title), 16, true);
      y -= 20;
      const counts = (["Open", "Info", "Closed"] as const).map((s) => `${r.issues.filter((i) => i.status === s).length} ${s.toLowerCase()}`).join(", ");
      text(M, y, winAnsi(`${r.issues.length} ${r.issues.length === 1 ? "item" : "items"} (${counts}) · ${r.createdAt.slice(0, 16).replace("T", " ")} · ${r.author === "T3Lab Harness" ? "" : `${r.author} · `}T3Lab Harness`), 9);
      y -= 22;
    }
    header();
  };
  newPage(true);
  if (!r.issues.length) text(M + 2, y, winAnsi("No issues."), size);
  r.issues.forEach((issue, n) => {
    const cells = COLS.map((c) => wrap(c.get(issue, n), c.width - 6, size, c.bold));
    const rows = Math.min(40, Math.max(...cells.map((c) => c.length)));
    if (y - rows * lh < M + 20) newPage(false);
    let x = M;
    COLS.forEach((c, k) => {
      cells[k]!.slice(0, rows).forEach((line, j) => text(x + 2, y - j * lh, line, size, c.bold));
      x += c.width;
    });
    y -= rows * lh;
    y += lh - 4;
    rule(y);
    y -= lh;
  });
  foot();
  pages.push(ops.join("\n"));

  // Objects: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, 5 info, then a page and its content per page.
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${6 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const d = r.createdAt.replace(/[-:T]/g, "").slice(0, 14);
  objs.push(`<< /Title ${lit(winAnsi(r.title))} /Producer (T3Lab Harness) /CreationDate (D:${d}Z) >>`);
  pages.forEach((content, i) => {
    const bytes = Buffer.byteLength(content, "latin1");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${bytes} >>\nstream\n${content}\nendstream`);
  });
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
