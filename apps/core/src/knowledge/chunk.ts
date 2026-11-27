/**
 * Chunking for knowledge bases (docs/architecture.md 8.2): structure first (a new
 * section starts a new chunk), then paragraphs, cut at about 400–800 tokens with a
 * small overlap. PDF chunks stay on one page and keep the boxes of their lines, so
 * a hit can open the page with the lines highlighted. Pure functions, easy to test.
 */
import type { ChunkSettings, SheetBox } from "@t3lab/protocol";
import { fold, pageLines, union, type OutlineEntry, type PageText } from "../drawings/sheets.js";

/** About 4 characters per token, for English and Vietnamese alike. */
export const tokensOf = (s: string) => Math.ceil(s.length / 4);

/** One line (or line part) of a document, in reading order. */
export interface Unit {
  text: string;
  page?: number;
  line?: number;
  box?: SheetBox;
  /** Starts a paragraph. */
  para?: boolean;
  /** Heading level (1 = top), when this line is a heading. */
  heading?: number;
  /** A block that is its own chunk (a table part with its header): never merged with text around it. */
  own?: boolean;
  /** XLSX: cell range of the block, "Sheet1!A12:F30". DXF: "layout A1, layer A-ANNO"; IFC: "Level 1, IfcWall". */
  range?: string;
  /** What this one line is about, cited when a match is on it (IFC: "IfcWall 2O2Fr$t4X7Zf8NOew3FLOH"). */
  ref?: string;
}

export interface Chunk {
  ordinal: number;
  page?: number;
  line?: number;
  /** Section path, "3 Fire safety > 3.2 Walls". */
  heading: string;
  text: string;
  tokens: number;
  box?: SheetBox;
  /** Start offset in `text` of each line, with its box (PDF) or line number (text file). */
  lines?: ChunkLine[];
  /** XLSX: cell range, "Sheet1!A12:F30". */
  range?: string;
}

export interface ChunkLine {
  o: number;
  b?: SheetBox;
  n?: number;
  /** The line's own citation (Unit.ref). */
  r?: string;
}

const SECTION_WORDS: [RegExp, number][] = [
  [/^(chuong|chapter|phan|part)\s+([0-9]+|[ivxlc]+)\b/, 1],
  [/^(muc|section)\s+[0-9]/, 2],
  [/^(dieu|article)\s+[0-9]+/, 3],
];

/**
 * Heading level of a line, or 0. Cheap rules that hold for most specs and codes:
 * numbered titles ("3.2 Fire walls", "Điều 5."), larger type, or a PDF bookmark title.
 */
export function headingLevel(text: string, opts: { size?: number; bodySize?: number; bookmark?: boolean } = {}): number {
  const t = text.trim();
  if (t.length < 2 || t.length > 100) return 0;
  const f = fold(t);
  for (const [re, level] of SECTION_WORDS) if (re.test(f)) return level;
  const endsLikeSentence = /[.,;:]$/.test(t);
  const m = /^(\d{1,2}(?:\.\d{1,2}){0,4})\.?\s+(\S.*)$/u.exec(t);
  if (m && /^\p{Lu}/u.test(m[2]!) && !endsLikeSentence && t.length <= 90 && m[2]!.split(/\s+/).length <= 14) return m[1]!.split(".").length;
  if (opts.bookmark) return 1;
  if (opts.size && opts.bodySize && opts.size >= opts.bodySize * 1.3 && !endsLikeSentence && t.length <= 80 && /\p{L}{2}/u.test(t)) return 1;
  return 0;
}

/** Cuts a too-long line at sentence ends, then at spaces. */
function splitLong(u: Unit, max: number): Unit[] {
  if (u.text.length <= max) return [u];
  const out: Unit[] = [];
  let rest = u.text;
  while (rest.length > max) {
    const part = rest.slice(0, max);
    let cut = Math.max(part.lastIndexOf(". "), part.lastIndexOf("? "), part.lastIndexOf("! "));
    if (cut < max * 0.5) cut = part.lastIndexOf(" ");
    if (cut < max * 0.3) cut = max - 1;
    out.push({ ...u, text: rest.slice(0, cut + 1).trim(), heading: undefined, para: out.length === 0 ? u.para : false });
    rest = rest.slice(cut + 1);
  }
  if (rest.trim()) out.push({ ...u, text: rest.trim(), heading: undefined, para: false });
  return out;
}

/** The chunk's range: that of its first body line (headings above it are less specific), else of its first heading. */
const rangeOf = (us: Unit[]): string | undefined => us.find((u) => !u.heading && u.range)?.range ?? us.find((u) => u.range)?.range;

/** Groups units into chunks: a heading or a new page closes a chunk; size closes it with overlap. */
export function chunkUnits(units: Unit[], s: ChunkSettings): Chunk[] {
  const maxC = s.maxTokens * 4;
  const targetC = s.targetTokens * 4;
  const out: Chunk[] = [];
  const stack: { level: number; title: string }[] = [];
  let cur: Unit[] = [];
  const len = (us: Unit[]) => us.reduce((n, u) => n + u.text.length + 1, 0);

  const emit = (overlap: boolean) => {
    if (!cur.length) return;
    const lines: ChunkLine[] = [];
    let o = 0;
    for (const u of cur) {
      if (u.box || u.line || u.ref) lines.push({ o, ...(u.box ? { b: round(u.box) } : {}), ...(u.line ? { n: u.line } : {}), ...(u.ref ? { r: u.ref } : {}) });
      o += u.text.length + 1;
    }
    const text = cur.map((u) => u.text).join("\n");
    const boxes = cur.flatMap((u) => (u.box ? [u.box] : []));
    out.push({
      ordinal: out.length,
      ...(cur[0]!.page ? { page: cur[0]!.page } : {}),
      ...(cur[0]!.line ? { line: cur[0]!.line } : {}),
      heading: stack.map((h) => h.title).join(" > "),
      text,
      tokens: tokensOf(text),
      ...(boxes.length ? { box: round(union(boxes)) } : {}),
      ...(lines.length ? { lines } : {}),
      ...(rangeOf(cur) ? { range: rangeOf(cur)! } : {}),
    });
    let tail: Unit[] = [];
    if (overlap && s.overlap > 0) {
      const budget = len(cur) * s.overlap;
      for (let i = cur.length - 1; i > 0; i--) {
        if (cur[i]!.heading || len(tail) + cur[i]!.text.length > budget) break;
        tail = [cur[i]!, ...tail];
      }
    }
    cur = tail;
  };

  for (const raw of units) {
    // A block of its own (a table part) closes the chunk before it and after it.
    if (raw.own) {
      if (cur.some((c) => !c.heading)) emit(false);
      cur = [...cur.filter((c) => c.heading), { ...raw, text: raw.text.slice(0, maxC) }];
      emit(false);
      continue;
    }
    for (const u of splitLong(raw, maxC)) {
      if (u.heading) {
        if (cur.some((c) => !c.heading)) emit(false);
        while (stack.length && stack.at(-1)!.level >= u.heading) stack.pop();
        stack.push({ level: u.heading, title: u.text.trim().slice(0, 120) });
      }
      if (cur.length && u.page !== cur[0]!.page) emit(false);
      const size = len(cur);
      if (cur.length && size + u.text.length > maxC) emit(true);
      else if (cur.length && u.para && size >= targetC) emit(true);
      cur.push(u);
    }
  }
  emit(false);
  return out;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const round = (b: SheetBox): SheetBox => ({ x: r1(b.x), y: r1(b.y), w: r1(b.w), h: r1(b.h) });
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

/** Lines of every page as units, with paragraph starts and headings. */
export function pdfUnits(pages: PageText[], outline: OutlineEntry[] = []): Unit[] {
  const all = pages.map((p) => pageLines(p).map((l) => ({ text: l.text, box: union(l.items), size: median(l.items.map((i) => i.h)) })));
  const bodySize = median(all.flat().map((l) => l.size));
  const marks = new Map<number, string[]>();
  for (const o of outline) marks.set(o.page, [...(marks.get(o.page) ?? []), fold(o.title)]);
  const units: Unit[] = [];
  all.forEach((lines, i) => {
    const titles = marks.get(i) ?? [];
    let prev: { box: SheetBox; size: number } | undefined;
    for (const l of lines) {
      const f = fold(l.text);
      const bookmark = f.length >= 4 && titles.some((t) => t === f || t.startsWith(f));
      const level = headingLevel(l.text, { size: l.size, bodySize, bookmark });
      const gap = prev ? l.box.y - (prev.box.y + prev.box.h) : Infinity;
      units.push({ text: l.text, page: i + 1, box: l.box, para: gap > Math.max(l.size, prev?.size ?? 0) * 0.7, ...(level ? { heading: level } : {}) });
      prev = l;
    }
  });
  return units;
}

export function chunkPdf(pages: PageText[], outline: OutlineEntry[], s: ChunkSettings): Chunk[] {
  return chunkUnits(pdfUnits(pages, outline), s);
}

export type TextFormat = "markdown" | "plain" | "table" | "data";

export function textFormat(path: string): TextFormat {
  const ext = path.toLowerCase().slice(path.lastIndexOf("."));
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (ext === ".csv" || ext === ".tsv") return "table";
  if (ext === ".json" || ext === ".xml" || ext === ".yaml" || ext === ".yml" || ext === ".ini" || ext === ".log") return "data";
  return "plain";
}

/** Lines of a text file as units. Markdown "#" headings; numbered headings in plain text. */
export function textUnits(text: string, format: Exclude<TextFormat, "table">): Unit[] {
  const units: Unit[] = [];
  let blank = true;
  let fence = false;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      blank = true;
      return;
    }
    if (format === "markdown" && /^\s*(```|~~~)/.test(line)) fence = !fence;
    let heading = 0;
    let shown = line.trim();
    if (format === "markdown" && !fence) {
      const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
      if (m) [heading, shown] = [m[1]!.length, m[2]!];
    } else if (format === "plain") {
      heading = headingLevel(shown);
      // A short line in capitals after a blank line, e.g. "GENERAL REQUIREMENTS".
      if (!heading && blank && shown.length <= 80 && /\p{Lu}{2}/u.test(shown) && shown === shown.toUpperCase() && /\s/.test(shown) && !/[.,;:]$/.test(shown)) heading = 1;
    }
    units.push({ text: shown, line: i + 1, para: blank, ...(heading ? { heading } : {}) });
    blank = false;
  });
  return units;
}

/** CSV / TSV: rows in groups, each chunk starting with the header row (8.2 "Tables"). */
export function chunkTable(text: string, s: ChunkSettings): Chunk[] {
  const lines = text.split(/\r?\n/).map((l, i) => ({ l: l.trimEnd(), n: i + 1 })).filter((x) => x.l.trim());
  if (!lines.length) return [];
  const [head, ...rows] = lines;
  const maxC = s.maxTokens * 4;
  const out: Chunk[] = [];
  let cur: typeof rows = [];
  const emit = () => {
    if (!cur.length) return;
    const t = [head!.l, ...cur.map((r) => r.l)].join("\n");
    out.push({ ordinal: out.length, line: cur[0]!.n, heading: "", text: t, tokens: tokensOf(t) });
    cur = [];
  };
  for (const r of rows) {
    if (cur.length && head!.l.length + cur.reduce((n, x) => n + x.l.length + 1, 0) + r.l.length > maxC) emit();
    cur.push({ l: r.l.slice(0, maxC - head!.l.length - 1), n: r.n });
  }
  emit();
  if (!out.length) out.push({ ordinal: 0, line: head!.n, heading: "", text: head!.l, tokens: tokensOf(head!.l) });
  return out;
}

export function chunkText(text: string, path: string, s: ChunkSettings): Chunk[] {
  const f = textFormat(path);
  return f === "table" ? chunkTable(text, s) : chunkUnits(textUnits(text, f), s);
}

/** Title of a document: the first "# " heading of a Markdown file, else the file name without extension. */
export function documentTitle(path: string, text?: string): string {
  if (text && textFormat(path) === "markdown") {
    const m = /^#\s+(.+?)\s*#*$/m.exec(text.slice(0, 5000));
    if (m) return m[1]!.slice(0, 200);
  }
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/* ── Matching, for snippets and boxes ── */

/** fold(), with the same length as the input, so positions in the folded text match the original. */
export function foldAligned(s: string): string {
  const f = fold(s);
  if (f.length === s.length) return f;
  let out = "";
  for (const ch of s) {
    const c = fold(ch);
    out += c.length === ch.length ? c : ch.length === 1 ? (c[0] ?? " ") : ch;
  }
  return out;
}

/** Search words of a query, folded ("Phòng cháy" → ["phong", "chay"]). Quoted parts stay together as phrases. */
export function queryTerms(q: string): { words: string[]; phrases: string[][] } {
  const phrases: string[][] = [];
  const rest = q.replace(/"([^"]*)"/g, (_, p: string) => {
    const w = fold(p).match(/[\p{L}\p{N}]+/gu) ?? [];
    if (w.length) phrases.push(w);
    return " ";
  });
  return { words: fold(rest).match(/[\p{L}\p{N}]+/gu) ?? [], phrases };
}

/** Words this long also match longer words ("wall" finds "walls"); shorter ones, such as codes, match exactly. */
export const PREFIX_MIN = 3;

/**
 * FTS5 query: every word must match ("and"), or any word ("or"). Words are quoted,
 * so no FTS syntax gets in. Phrases in double quotes match exactly.
 */
export function ftsQuery(q: string, mode: "and" | "or" = "and"): string | undefined {
  const { words, phrases } = queryTerms(q);
  const parts = [...phrases.map((p) => `"${p.join(" ")}"`), ...[...new Set(words)].map((w) => `"${w}"${w.length >= PREFIX_MIN ? "*" : ""}`)];
  return parts.length ? parts.join(mode === "and" ? " " : " OR ") : undefined;
}

/** Ranges of whole query words in `text`, ignoring case and diacritics. */
export function matchRanges(text: string, q: string): [number, number][] {
  const f = foldAligned(text);
  const { words, phrases } = queryTerms(q);
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pats = [...phrases.map((p) => p.map(esc).join("[^\\p{L}\\p{N}]+")), ...words.map((w) => `${esc(w)}${w.length >= PREFIX_MIN ? "[\\p{L}\\p{N}]*" : ""}`)];
  const out: [number, number][] = [];
  for (const p of pats) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${p}(?![\\p{L}\\p{N}])`, "gu");
    for (const m of f.matchAll(re)) out.push([m.index, m.index + m[0].length]);
  }
  out.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  // Drop ranges inside an earlier one.
  return out.filter((r, i) => !out.slice(0, i).some((o) => o[0] <= r[0] && o[1] >= r[1]));
}

/** A short part of `text` with the most matches, cut at spaces, and the matches in it. */
export function snippet(text: string, ranges: [number, number][], size = 240): { snippet: string; marks: [number, number][]; start: number; end: number } {
  let start = 0;
  if (ranges.length) {
    let best = { at: ranges[0]![0], n: 0 };
    for (const r of ranges) {
      const n = ranges.filter((x) => x[0] >= r[0] && x[1] <= r[0] + size).length;
      if (n > best.n) best = { at: r[0], n };
    }
    start = Math.max(0, best.at - Math.floor(size / 4));
  }
  let end = Math.min(text.length, start + size);
  if (start > 0) {
    const sp = text.lastIndexOf(" ", start);
    start = sp > start - 30 && sp >= 0 ? sp + 1 : start;
  }
  if (end < text.length) {
    const sp = text.indexOf(" ", end);
    end = sp >= 0 && sp < end + 30 ? sp : end;
  }
  const pre = start > 0 ? "…" : "";
  const post = end < text.length ? "…" : "";
  // Newlines become spaces (same length), so marks keep their places.
  const body = text.slice(start, end).replace(/\s/g, " ");
  const marks = ranges.filter((r) => r[0] >= start && r[1] <= end).map((r): [number, number] => [r[0] - start + pre.length, r[1] - start + pre.length]);
  return { snippet: `${pre}${body}${post}`, marks, start, end };
}

/** Lines that hold matches starting between `from` and `to`. */
function hitLines(lines: ChunkLine[] | undefined, ranges: [number, number][], from: number, to: number): ChunkLine[] {
  if (!lines?.length) return [];
  return lines.filter((l, i) => {
    const end = lines[i + 1]?.o ?? Infinity;
    return ranges.some((r) => r[0] >= from && r[0] < to && r[0] >= l.o && r[0] < end);
  });
}

/** Box of the PDF lines that hold matches between `from` and `to`. */
export function matchBox(lines: ChunkLine[] | undefined, ranges: [number, number][], from = 0, to = Infinity): SheetBox | undefined {
  const boxes = hitLines(lines, ranges, from, to).flatMap((l) => (l.b ? [l.b] : []));
  return boxes.length ? round(union(boxes)) : undefined;
}

/** Line number (text files) of the first match between `from` and `to`. */
export function matchLine(lines: ChunkLine[] | undefined, ranges: [number, number][], from = 0, to = Infinity): number | undefined {
  return hitLines(lines, ranges, from, to).find((l) => l.n)?.n;
}

/**
 * Citation of the line with its own (IFC elements) that holds the most different matched words,
 * the first such line on a tie. Searches the whole chunk, not only the snippet.
 */
export function matchRef(lines: ChunkLine[] | undefined, text: string, ranges: [number, number][]): string | undefined {
  if (!lines?.some((l) => l.r)) return undefined;
  let best: { r: string; n: number } | undefined;
  lines.forEach((l, i) => {
    if (!l.r) return;
    const end = lines[i + 1]?.o ?? Infinity;
    const words = new Set(ranges.filter((r) => r[0] >= l.o && r[0] < end).map((r) => text.slice(r[0], r[1]).toLowerCase()));
    if (words.size && (!best || words.size > best.n)) best = { r: l.r, n: words.size };
  });
  return best?.r;
}
