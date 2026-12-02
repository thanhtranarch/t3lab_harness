/**
 * Copy and paste in the chat: answers are split into text, fenced code and Markdown tables (each
 * with its own Copy), tables go to the clipboard as cells, and the composer turns pasted images,
 * files, long text and spreadsheet tables into what fits best.
 */

export type AnswerBlock =
  | { kind: "text"; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "table"; rows: string[][]; markdown: string };

const FENCE = /^(```|~~~)\s*([\w+.-]*)\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** Cells of one Markdown table row: `| a | b |` → ["a", "b"]. */
function mdCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** Splits an answer into plain text, fenced code blocks and Markdown tables, in order. */
export function splitBlocks(text: string): AnswerBlock[] {
  const lines = text.split("\n");
  const out: AnswerBlock[] = [];
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) out.push({ kind: "text", text: buf.join("\n") });
    buf = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line.trim());
    if (fence) {
      const end = lines.findIndex((l, j) => j > i && l.trim() === fence[1]);
      if (end > i) {
        flush();
        out.push({ kind: "code", lang: fence[2] ?? "", code: lines.slice(i + 1, end).join("\n") });
        i = end;
        continue;
      }
    }
    // A table: a row with pipes, then the --- rule, then rows with pipes.
    if (line.includes("|") && TABLE_RULE.test(lines[i + 1] ?? "")) {
      let end = i + 2;
      while (end < lines.length && lines[end]!.includes("|") && lines[end]!.trim()) end++;
      flush();
      const raw = lines.slice(i, end);
      out.push({ kind: "table", rows: [mdCells(raw[0]!), ...raw.slice(2).map(mdCells)], markdown: raw.join("\n") });
      i = end - 1;
      continue;
    }
    buf.push(line);
  }
  flush();
  return out;
}

/** Tab-separated text: pastes into Excel as cells. */
export const rowsToTsv = (rows: string[][]) => rows.map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\r\n");

/** A Markdown table, the first row as the head. */
export function rowsToMarkdown(rows: string[][]): string {
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => (r[i] ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ")).join(" | ")} |`;
  return [line(rows[0]!), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`, ...rows.slice(1).map(line)].join("\n");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** An HTML table, for apps that paste rich content (Word, Excel). */
export const rowsToHtml = (rows: string[][]) => `<table>${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>`;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (m, e: string) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? m);

/** The first table of pasted HTML (Excel, Word, a web page) as rows of cell text, or undefined. */
export function htmlTableToRows(html: string): string[][] | undefined {
  const table = /<table[\s\S]*?<\/table>/i.exec(html)?.[0];
  if (!table) return undefined;
  const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((tr) =>
    [...tr[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => decode(c[1]!.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim()),
  ).filter((r) => r.length);
  return rows.length ? rows : undefined;
}

/** Tab-separated text with at least two rows and two columns (a copied range of cells). */
export function tsvToRows(text: string): string[][] | undefined {
  const lines = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  if (lines.length < 2 || !lines.every((l) => l.includes("\t"))) return undefined;
  return lines.map((l) => l.split("\t").map((c) => c.trim()));
}

/** Longer than this is a text attachment, not inline text. */
export const LONG_PASTE_LINES = 40;
export const LONG_PASTE_CHARS = 4000;

export type PasteAction =
  | { kind: "files" }
  | { kind: "table"; markdown: string }
  | { kind: "long"; text: string; lines: number }
  | { kind: "plain" };

/** What a paste into the composer becomes: attachments, a Markdown table, a text chip, or plain text. */
export function classifyPaste(data: { files: number; text: string; html: string }): PasteAction {
  if (data.files > 0) return { kind: "files" };
  const rows = (data.html ? htmlTableToRows(data.html) : undefined) ?? tsvToRows(data.text);
  if (rows && rows.length >= 2 && rows.some((r) => r.length >= 2)) return { kind: "table", markdown: rowsToMarkdown(rows) };
  const lines = data.text.split("\n").length;
  if (lines > LONG_PASTE_LINES || data.text.length > LONG_PASTE_CHARS) return { kind: "long", text: data.text, lines };
  return { kind: "plain" };
}

/**
 * Which dropped or pasted files can be attached, and a reason for each one that cannot (an
 * unsupported type, too big, or more images than a message takes).
 */
export function planFiles(
  files: { name: string; type: string; size: number }[],
  imagesNow: number,
  maxImages: number,
  rules: { refusal: (name: string, type: string, size: number) => string | undefined; isImage: (name: string, type: string) => boolean; tooMany: (name: string) => string },
): { accept: number[]; refused: string[] } {
  const accept: number[] = [];
  const refused: string[] = [];
  let images = imagesNow;
  files.forEach((f, i) => {
    const why = rules.refusal(f.name, f.type, f.size);
    if (why) return void refused.push(why);
    if (rules.isImage(f.name, f.type)) {
      if (images >= maxImages) return void refused.push(rules.tooMany(f.name));
      images++;
    }
    accept.push(i);
  });
  return { accept, refused };
}

/** Copies plain text. */
export const copyText = (text: string) => navigator.clipboard.writeText(text);

/** Copies a table: cells for Excel (tab-separated text) and an HTML table for rich editors. */
export async function copyRows(rows: string[][]): Promise<void> {
  const tsv = rowsToTsv(rows);
  if (typeof ClipboardItem === "function" && navigator.clipboard.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([tsv], { type: "text/plain" }), "text/html": new Blob([rowsToHtml(rows)], { type: "text/html" }) })]);
      return;
    } catch {
      // Some WebViews refuse text/html: the cells still go as text.
    }
  }
  await navigator.clipboard.writeText(tsv);
}
