/**
 * Sheet index of a drawing set, from what a PDF offers, best first:
 * page labels, bookmarks, then the text of the title block.
 * Pure functions over positioned text, so they are easy to test.
 */
import type { DrawingSheet, SheetBox, SheetSource } from "@t3lab/protocol";

/** One run of text on a page. Box in points, origin top left, rotation applied. */
export interface TextItem extends SheetBox {
  str: string;
  /** Read by the page reader model: the box is only the line's place in reading order, not on the sheet. */
  vision?: true;
}

export interface PageText {
  width: number;
  height: number;
  items: TextItem[];
  /** True when the items include text read with OCR. */
  ocr?: boolean;
  /** True when the scanned text is the page reader model's (it replaces the OCR text of the page). */
  vision?: boolean;
}

/** A page with fewer text runs than this is treated as a scan (a stamp or two is not a text layer). */
export const MIN_TEXT_ITEMS = 3;

export const pageTextSource = (p: PageText): "layer" | "ocr" | "vision" | "none" => (p.vision ? "vision" : p.ocr ? "ocr" : p.items.length >= MIN_TEXT_ITEMS ? "layer" : "none");

/**
 * For matching only: lower case, no diacritics, đ as d. OCR often loses Vietnamese
 * horn letters and tone marks ("THƯỚC" read as "THUC"), so search must not need them.
 * Each precomposed letter stays one character, so positions still line up.
 */
export function fold(s: string): string {
  // Plain ASCII needs only the lower-casing, and most text is mostly ASCII: normalise each run of
  // other characters once (remembered per run), not the whole string.
  return NON_ASCII.test(s) ? s.replace(NON_ASCII_RUN, foldRun).toLowerCase() : s.toLowerCase();
}

const NON_ASCII = /[^\x00-\x7f]/;
const NON_ASCII_RUN = /[^\x00-\x7f]+/g;
const RUN_CACHE_MAX = 50_000;
const runCache = new Map<string, string>();
function foldRun(run: string): string {
  let r = runCache.get(run);
  if (r === undefined) {
    r = run.normalize("NFD").replace(/\p{M}+/gu, "").replace(/[đĐ]/g, "d");
    if (runCache.size >= RUN_CACHE_MAX) runCache.clear();
    runCache.set(run, r);
  }
  return r;
}

export interface OutlineEntry {
  title: string;
  /** 0-based page index. */
  page: number;
}

/**
 * Sheet numbers: A-101, A101, S2.01, M-201A, FP-001, and ISO 19650 file names
 * such as PRJ-ORG-ZZ-01-DR-A-1001. Paper sizes (A0..A4) are not sheet numbers.
 */
const LOCAL_NUMBER = /^[A-Z]{1,4}[-_.]?\d{1,4}(?:[-_.]\d{1,4})?[A-Z]?$/;
const ISO_NUMBER = /^[A-Z0-9]{1,6}(?:-[A-Z0-9]{1,8}){4,7}$/;
const PAPER = /^[AB][0-4]$/;

export function isSheetNumber(s: string): boolean {
  const t = s.trim().toUpperCase();
  if (PAPER.test(t)) return false;
  if (LOCAL_NUMBER.test(t)) return true;
  return ISO_NUMBER.test(t) && /[A-Z]/.test(t) && /\d/.test(t);
}

const NUMBER_LABELS = ["SHEET NO", "SHEET NUMBER", "SHEET NR", "DRAWING NO", "DRAWING NUMBER", "DWG NO", "DWG NUMBER", "DRAWING", "SHEET", "SỐ BẢN VẼ", "SỐ HIỆU BẢN VẼ", "KÝ HIỆU BẢN VẼ"];
const NAME_LABELS = ["SHEET TITLE", "SHEET NAME", "DRAWING TITLE", "DRAWING NAME", "TITLE", "TÊN BẢN VẼ"];
const REV_LABELS = ["REVISION", "REV", "REV NO", "LẦN SỬA", "PHIÊN BẢN"];
/** The other title block fields (drawing register), English and Vietnamese labels. */
export const TITLE_BLOCK_FIELDS = ["project", "projectNo", "client", "scale", "date", "drawnBy", "checkedBy", "approvedBy", "status", "size"] as const;
export type TitleBlockField = (typeof TITLE_BLOCK_FIELDS)[number];
const FIELD_LABELS: Record<TitleBlockField, string[]> = {
  project: ["PROJECT", "PROJECT NAME", "DỰ ÁN", "CÔNG TRÌNH", "TÊN CÔNG TRÌNH"],
  projectNo: ["PROJECT NO", "PROJECT NUMBER", "JOB NO", "MÃ DỰ ÁN", "SỐ DỰ ÁN"],
  client: ["CLIENT", "OWNER", "CHỦ ĐẦU TƯ"],
  scale: ["SCALE", "TỶ LỆ", "TỈ LỆ"],
  date: ["DATE", "ISSUE DATE", "NGÀY", "NGÀY PHÁT HÀNH"],
  drawnBy: ["DRAWN BY", "DRAWN", "NGƯỜI VẼ", "VẼ"],
  checkedBy: ["CHECKED BY", "CHECKED", "KIỂM TRA", "NGƯỜI KIỂM TRA"],
  approvedBy: ["APPROVED BY", "APPROVED", "PHÊ DUYỆT", "CHỦ TRÌ", "DUYỆT"],
  status: ["STATUS", "TRẠNG THÁI", "GIAI ĐOẠN"],
  size: ["SIZE", "SHEET SIZE", "PAPER SIZE", "KHỔ GIẤY", "KHỔ"],
};
const ALL_LABELS = [...new Set([...NUMBER_LABELS, ...NAME_LABELS, ...REV_LABELS, ...Object.values(FIELD_LABELS).flat()])];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LABEL_RE = new Map(ALL_LABELS.map((l) => [l, new RegExp(`^\\s*${l.split(" ").map(escapeRe).join("[\\s.:#]*")}[\\s.:#-]*`, "iu")]));

/** Longest label a text starts with, and what follows it. Kept per text: the same notes repeat on every sheet of a set. */
const bestLabel = new Map<string, { label: string; rest: string } | null>();

function findLabel(str: string): { label: string; rest: string } | undefined {
  const c = bestLabel.get(str);
  if (c !== undefined) return c ?? undefined;
  let best: { label: string; rest: string; len: number } | undefined;
  for (const l of ALL_LABELS) {
    const m = LABEL_RE.get(l)!.exec(str);
    if (!m || (best && m[0].length <= best.len)) continue;
    const after = str.slice(m[0].length);
    // A whole word only: "SHEET" is not the start of "SHEETS 1 OF 5".
    if (/^\p{L}/u.test(after) && !/[\s.:#-]$/.test(m[0])) continue;
    best = { label: l, rest: after.trim(), len: m[0].length };
  }
  if (bestLabel.size >= 20000) bestLabel.clear();
  const r = best ? { label: best.label, rest: best.rest } : null;
  bestLabel.set(str, r);
  return r ?? undefined;
}

/** The label an item starts with (longest wins), and any value after it on the same item ("SHEET NO: A-101"). */
function labelOf(item: TextItem, labels: string[] = ALL_LABELS): { label: string; rest: string } | undefined {
  const best = findLabel(item.str);
  return best && labels.includes(best.label) ? best : undefined;
}

const isLabel = (item: TextItem) => labelOf(item)?.rest === "";

/** Items in the usual title block places: the bottom right corner, or a strip down the right edge. */
export function titleBlockItems(page: PageText): TextItem[] {
  return page.items.filter((i) => {
    const cx = i.x + i.w / 2;
    const cy = i.y + i.h / 2;
    return (cx > page.width * 0.6 && cy > page.height * 0.6) || cx > page.width * 0.82;
  });
}

/** The value for a label: text on the same line to the right, or the closest text below it. */
function valueFor(label: TextItem, items: TextItem[], accept: (i: TextItem) => boolean): TextItem | undefined {
  let best: { item: TextItem; d: number } | undefined;
  for (const i of items) {
    if (i === label || isLabel(i) || !accept(i)) continue;
    const sameLine = Math.abs(i.y + i.h / 2 - (label.y + label.h / 2)) < Math.max(label.h, i.h) * 0.6 && i.x >= label.x + label.w - 1;
    const below = i.y >= label.y + label.h * 0.5 && i.y - (label.y + label.h) < Math.max(label.h, i.h) * 4 && i.x + i.w > label.x - label.h * 2 && i.x < label.x + label.w + label.h * 20;
    if (!sameLine && !below) continue;
    const d = sameLine ? i.x - (label.x + label.w) : (i.y - label.y) * 1.5 + Math.abs(i.x - label.x) * 0.25;
    if (!best || d < best.d) best = { item: i, d };
  }
  return best?.item;
}

/** A title often runs over two lines in the same size: join lines directly below. */
function withFollowingLines(first: TextItem, items: TextItem[]): string {
  const parts = [first.str.trim()];
  let cur = first;
  for (let n = 0; n < 3; n++) {
    const next = items.find((i) => i !== cur && !isLabel(i) && Math.abs(i.h - first.h) < first.h * 0.15 && i.y > cur.y && i.y - (cur.y + cur.h) < cur.h * 0.8 && Math.abs(i.x - first.x) < first.h * 3);
    if (!next) break;
    parts.push(next.str.trim());
    cur = next;
  }
  return parts.join(" ");
}

const hasWords = (s: string) => (s.match(/\p{L}/gu)?.length ?? 0) >= 3;
const looksLikeMeta = (s: string) => /^\d{1,2}\s*:\s*\d+$|^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(s.trim()) || /^(scale|date|drawn|checked)\b/i.test(s.trim());

export interface TitleBlockFields {
  number?: string;
  name?: string;
  revision?: string;
}

/** Reads sheet number, name and revision from the title block text of one page. */
export function readTitleBlock(page: PageText): TitleBlockFields {
  const items = titleBlockItems(page).filter((i) => i.str.trim());
  const out: TitleBlockFields = {};
  const used = new Set<TextItem>();

  const fromLabel = (labels: string[], accept: (s: string) => boolean): string | undefined => {
    for (const i of items) {
      const l = labelOf(i, labels);
      if (!l) continue;
      if (l.rest && accept(l.rest)) return l.rest;
      const v = valueFor(i, items, (x) => accept(x.str.trim()));
      if (v) {
        used.add(v);
        return labels === NAME_LABELS ? withFollowingLines(v, items) : v.str.trim();
      }
    }
    return undefined;
  };

  out.number = fromLabel(NUMBER_LABELS, isSheetNumber)?.toUpperCase();
  const revision = fromLabel(REV_LABELS, (s) => /^[A-Z]?\d{0,3}[A-Z]?$/i.test(s) && s.length <= 4);
  if (revision) out.revision = revision;

  if (!out.number) {
    // No label: the biggest sheet-number-like text, nearer the corner wins a tie.
    const tokens = items.flatMap((i) => (used.has(i) ? [] : i.str.split(/\s+/).filter(isSheetNumber).map((t) => ({ i, t }))));
    tokens.sort((a, b) => b.i.h - a.i.h || b.i.x + b.i.y - (a.i.x + a.i.y));
    if (tokens[0]) {
      out.number = tokens[0].t.toUpperCase();
      used.add(tokens[0].i);
    }
  }

  const name = fromLabel(NAME_LABELS, (s) => hasWords(s) && !isSheetNumber(s));
  if (name) out.name = name;
  else {
    const cands = items.filter((i) => !used.has(i) && !isLabel(i) && hasWords(i.str) && !looksLikeMeta(i.str) && !i.str.split(/\s+/).some((t) => t.toUpperCase() === out.number));
    cands.sort((a, b) => b.h - a.h || b.str.length - a.str.length);
    if (cands[0]) out.name = withFollowingLines(cands[0], items);
  }
  return out;
}

/** What a field's value may look like, so a neighbouring label or a sheet number is not taken. */
const FIELD_ACCEPT: Record<TitleBlockField, (s: string) => boolean> = {
  project: (s) => hasWords(s) && s.length <= 120,
  projectNo: (s) => /\d/.test(s) && s.length <= 40,
  client: (s) => hasWords(s) && s.length <= 120,
  scale: (s) => /^(1\s*:\s*\d+|as shown|nts|n\.t\.s\.?|như hình|không tỷ lệ)/i.test(s.trim()),
  date: (s) => /\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|\d{1,2}\s+\p{L}{3,}\s+\d{4}/u.test(s),
  drawnBy: (s) => s.length <= 40 && /\p{L}/u.test(s) && !isSheetNumber(s),
  checkedBy: (s) => s.length <= 40 && /\p{L}/u.test(s) && !isSheetNumber(s),
  approvedBy: (s) => s.length <= 40 && /\p{L}/u.test(s) && !isSheetNumber(s),
  status: (s) => s.length <= 40 && /\p{L}/u.test(s),
  size: (s) => /^(A[0-4]|B[0-4]|ANSI\s*[A-E]|ARCH\s*[A-E])$/i.test(s.trim()),
};

/**
 * Every title block field found on one page: number, name and revision (as readTitleBlock) plus
 * project, client, scale, date, drawn / checked / approved by, status and paper size. A field
 * whose label is not on the sheet is left out; nothing is guessed from position alone.
 */
export function readTitleBlockFields(page: PageText): TitleBlockFields & Partial<Record<TitleBlockField, string>> {
  const out: TitleBlockFields & Partial<Record<TitleBlockField, string>> = { ...readTitleBlock(page) };
  const items = titleBlockItems(page).filter((i) => i.str.trim());
  for (const field of TITLE_BLOCK_FIELDS) {
    const labels = FIELD_LABELS[field];
    const accept = FIELD_ACCEPT[field];
    for (const i of items) {
      const l = labelOf(i, labels);
      if (!l) continue;
      const v = l.rest && accept(l.rest) ? l.rest : valueFor(i, items, (x) => accept(x.str.trim()))?.str.trim();
      if (v) {
        out[field] = v;
        break;
      }
    }
  }
  return out;
}

/** "A-101 - Ground floor plan", "Sheet: A101 - Plan", "A101 Plan" → number and name. */
export function parseSheetTitle(title: string): { number?: string; name?: string } {
  const t = title.replace(/^\s*(sheet|drawing|dwg)\s*[:-]\s*/i, "").trim();
  if (!t) return {};
  const m = /^(\S+)\s*(?:[-–—:|]\s*|\s+)(.+)$/.exec(t);
  if (isSheetNumber(t)) return { number: t.toUpperCase() };
  if (m && isSheetNumber(m[1]!)) return { number: m[1]!.toUpperCase(), name: m[2]!.trim() };
  return { name: t };
}

/** Title block fields the page reader model read for a page (drawings/vision.ts), and the model. */
export interface VisionSheetFields {
  number?: string;
  name?: string;
  revision?: string;
  model: string;
}

/**
 * Builds the sheet list. `labels` are PDF page labels (null when the file has none). `vision`
 * (per page index) fills what labels, bookmarks and the title block text did not give, with
 * source "vision".
 */
export function indexSheets(pages: PageText[], labels: string[] | null, outline: OutlineEntry[], vision: (VisionSheetFields | undefined)[] = []): DrawingSheet[] {
  // Labels "1", "2", "3"... say nothing about sheets.
  const plain = !labels || labels.every((l, i) => l.trim() === String(i + 1) || !l.trim());
  const byPage = new Map<number, OutlineEntry>();
  for (const o of outline) if (!byPage.has(o.page)) byPage.set(o.page, o);

  return pages.map((p, idx) => {
    const fromLabel = !plain && labels?.[idx] ? parseSheetTitle(labels[idx]!) : {};
    const mark = byPage.get(idx);
    const fromMark = mark ? parseSheetTitle(mark.title) : {};
    const block = readTitleBlock(p);
    const v = vision[idx];

    let number: string | undefined;
    let source: SheetSource = "none";
    if (fromLabel.number) [number, source] = [fromLabel.number, "page-label"];
    else if (fromMark.number) [number, source] = [fromMark.number, "bookmark"];
    else if (block.number) [number, source] = [block.number, "title-block"];
    else if (v?.number) [number, source] = [v.number.trim().toUpperCase(), "vision"];

    const name = fromLabel.name ?? fromMark.name ?? block.name ?? v?.name;
    const revision = block.revision ?? v?.revision;
    const usedVision = !!v && (source === "vision" || (!!v.name && name === v.name) || (!!v.revision && revision === v.revision) || !!p.vision);
    return {
      page: idx + 1,
      ...(number ? { number } : {}),
      ...(name ? { name } : {}),
      ...(revision ? { revision } : {}),
      source,
      text: pageTextSource(p),
      ...(usedVision ? { visionModel: v.model } : {}),
      width: Math.round(p.width),
      height: Math.round(p.height),
    };
  });
}

/** Text lines of a page, top to bottom, each with the items it is made of. */
export function pageLines(page: PageText): { text: string; items: TextItem[] }[] {
  const items = page.items.filter((i) => i.str.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { y: number; h: number; items: TextItem[] }[] = [];
  for (const i of items) {
    const line = lines.find((l) => Math.abs(l.y + l.h / 2 - (i.y + i.h / 2)) < Math.max(l.h, i.h) * 0.5);
    if (line) line.items.push(i);
    else lines.push({ y: i.y, h: i.h, items: [i] });
  }
  return lines
    .sort((a, b) => a.y - b.y)
    .map((l) => {
      const sorted = l.items.sort((a, b) => a.x - b.x);
      return { text: sorted.map((i) => i.str.trim()).join(" "), items: sorted };
    });
}

export function union(boxes: SheetBox[]): SheetBox {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const b = Math.max(...boxes.map((q) => q.y + q.h));
  return { x, y, w: r - x, h: b - y };
}

export interface TextHit {
  page: number;
  text: string;
  box: SheetBox;
  /** The line was read by the page reader model: its box is only its place in reading order. */
  vision?: true;
}

/** Case-insensitive search; each hit is one line, boxed around the items that hold the match. */
export function findText(pages: PageText[], needle: string, max = 50): TextHit[] {
  const q = fold(needle.trim());
  if (!q) return [];
  const hits: TextHit[] = [];
  pages.forEach((p, idx) => {
    for (const line of pageLines(p)) {
      if (hits.length >= max) return;
      const folded = line.items.map((i) => fold(i.str.trim()));
      const at = folded.join(" ").indexOf(q);
      if (at === -1) continue;
      // Find the items under [at, at + q.length).
      let pos = 0;
      const under: TextItem[] = [];
      for (const [n, i] of line.items.entries()) {
        const len = folded[n]!.length;
        if (pos < at + q.length && pos + len > at) under.push(i);
        pos += len + 1;
      }
      const r = (n: number) => Math.round(n * 10) / 10;
      const b = union(under.length ? under : line.items);
      const vision = line.items.some((i) => i.vision);
      hits.push({ page: idx + 1, text: line.text, box: { x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) }, ...(vision ? { vision: true as const } : {}) });
    }
  });
  return hits;
}
