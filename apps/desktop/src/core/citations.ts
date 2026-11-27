/**
 * Inline citations (Knowledge 3), as in NotebookLM: the answer cites passages of
 * knowledge.search with markers [1], [2]…; the chat turns them into chips. A marker that
 * matches no passage of the run stays plain text, flagged "unverified citation", never a chip.
 * In "Answer only from sources" mode, sentences without any marker are marked "no source".
 * Pure functions, so they are easy to test.
 */
import type { BusEvent, KnowledgeCitation, ToolResultPayload } from "@t3lab/protocol";

/** The numbered passages of one run, from its tool.result events (so a reload keeps them). */
export function citationsOfRun(events: BusEvent[] | undefined): Map<number, KnowledgeCitation> {
  const out = new Map<number, KnowledgeCitation>();
  for (const e of events ?? []) {
    if (e.type !== "tool.result") continue;
    for (const c of (e.payload as ToolResultPayload).knowledge?.citations ?? []) if (!out.has(c.n)) out.set(c.n, c);
  }
  return out;
}

export type AnswerPart =
  | { kind: "text"; text: string }
  | { kind: "cite"; n: number; citation: KnowledgeCitation; raw: string }
  | { kind: "unverified"; raw: string; n: number };

/**
 * Markers: [1], [1, 3], [1][2], [1-3] / [1–3], [1; 2]. Not a Markdown link "[1](…)", and not
 * "[x]" text. A range expands to each number.
 */
const MARKER = /\[(\d{1,3}(?:\s*(?:[,;]|[-–])\s*\d{1,3})*)\](?!\()/g;

function numbersOf(inner: string): number[] {
  const out: number[] = [];
  for (const part of inner.split(/\s*[,;]\s*/)) {
    const r = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part);
    if (r) {
      const a = Number(r[1]);
      const b = Number(r[2]);
      if (b >= a && b - a < 20) for (let i = a; i <= b; i++) out.push(i);
      else out.push(a, b);
    } else if (/^\d+$/.test(part)) out.push(Number(part));
  }
  return out;
}

/** Splits text into plain parts, chips and unverified markers. */
export function parseCitations(text: string, map: Map<number, KnowledgeCitation>): AnswerPart[] {
  const out: AnswerPart[] = [];
  let at = 0;
  for (const m of text.matchAll(MARKER)) {
    if (m.index > at) out.push({ kind: "text", text: text.slice(at, m.index) });
    at = m.index + m[0].length;
    for (const n of numbersOf(m[1]!)) {
      const c = map.get(n);
      out.push(c ? { kind: "cite", n, citation: c, raw: `[${n}]` } : { kind: "unverified", n, raw: `[${n}]` });
    }
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out;
}

export interface AnswerSentence {
  parts: AnswerPart[];
  /** Grounded mode: a sentence with facts but no valid marker. */
  noSource: boolean;
}

const NOT_FOUND = /^not found in the sources\b/i;

/** True for text that states nothing to cite: headings, list labels, very short bits, the "not found" line. */
function trivial(t: string): boolean {
  const s = t.replace(/[*_`#>\-•\s]+/g, " ").trim();
  if (s.length < 25 || !/\p{L}{3}/u.test(s)) return true;
  if (NOT_FOUND.test(s)) return true;
  // A lead-in such as "From the sources:" or "Theo tài liệu:".
  return /:$/.test(s) && s.length < 60;
}

/**
 * Sentences of an answer, each with its parts. Sentences end at . ! ? or a line break;
 * the markers right after the end belong to that sentence ("… 2.6 m [1]." and "… 2.6 m. [1]").
 * The "no source" check is cheap on purpose: it looks only for a valid marker.
 */
export function answerSentences(text: string, map: Map<number, KnowledgeCitation>, grounded: boolean): AnswerSentence[] {
  // "Not found in the sources." answers state no facts: nothing in them needs a source.
  if (NOT_FOUND.test(text.trim())) grounded = false;
  return splitSentences(text).map((s) => {
    const parts = parseCitations(s, map);
    const cited = parts.some((p) => p.kind === "cite");
    return { parts, noSource: grounded && !cited && !trivial(s) };
  });
}

/** Words before a dot that do not end a sentence: "p. 14", "e.g. walls", "No. 3", "Fig. 2". */
const ABBREV = /(?:^|[\s(])(?:p|pp|e\.g|i\.e|no|nos|fig|art|vs|cf|approx|ca|min|max|tr|tt|nđ|đ|kl|st|mr|ms|dr|etc)$/i;

/**
 * Cuts text into sentences, keeping every character: a sentence ends at . ! or ? followed by a
 * space or the end (not "2.6", not "p. 14"), or at a line break; markers right after the end
 * ("… 2.6 m. [1]") stay with that sentence.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  const marker = /^\s*\[[\d,;\s\-–]+\](?!\()/;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\n") {
      let j = i;
      while (j < text.length && text[j] === "\n") j++;
      out.push(text.slice(start, j));
      start = i = j;
      continue;
    }
    if (ch === "." || ch === "!" || ch === "?") {
      let j = i;
      while (j < text.length && /[.!?]/.test(text[j]!)) j++;
      const atEnd = j >= text.length || /\s|\[/.test(text[j]!);
      const abbrev = ch === "." && ABBREV.test(text.slice(start, i));
      if (atEnd && !abbrev) {
        for (let m = marker.exec(text.slice(j)); m; m = marker.exec(text.slice(j))) j += m[0].length;
        if (j < text.length && /[.!?]/.test(text[j]!)) j++;
        while (j < text.length && (text[j] === " " || text[j] === "\n")) j++;
        out.push(text.slice(start, j));
        start = i = j;
        continue;
      }
      i = j;
      continue;
    }
    i++;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/** Where a citation is, for the chip's title and the popover: "spec.pdf, p. 14", "doors.xlsx, Doors!A2:D9". */
export function citationPlace(c: KnowledgeCitation): string {
  const name = c.kind === "web" ? (c.url ?? c.path).replace(/^https?:\/\//, "") : (c.path.split("/").pop() ?? c.path);
  return `${name}${c.page ? `, p. ${c.page}` : c.range ? `, ${c.range}` : c.line ? `, line ${c.line}` : ""}`;
}

/** How a citation opens: the sheet viewer for PDFs, the web page, or the file's passages. */
export function citationOpen(c: KnowledgeCitation): "sheet" | "web" | "file" {
  if (c.ref) return "sheet";
  if (c.kind === "web") return "web";
  return "file";
}
