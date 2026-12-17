/**
 * Text helpers shared by the zone and hint code. Pure string work: no Intl data beyond
 * `String.prototype.normalize`, so it behaves the same in Node and in a browser.
 */

/** Folded text plus, for each folded character, the index of the character it came from. */
export interface FoldedText {
  text: string;
  map: number[];
}

/**
 * Lower-cases, removes Vietnamese (and other Latin) diacritics, turns `đ` into `d`, and turns `_`,
 * `/` and `\` into spaces. "Tầng 12" and "tang 12" fold to the same text. `map` lets a match in the
 * folded text be shown as the words the person actually wrote.
 */
export function foldWithMap(input: string): FoldedText {
  let text = "";
  const map: number[] = [];
  let i = 0;
  for (const ch of input.normalize("NFC")) {
    let f = ch
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[đĐ]/g, "d")
      .toLowerCase();
    if (/[_/\\]/.test(f)) f = " ";
    for (const c of f) {
      text += c;
      map.push(i);
    }
    i += ch.length;
  }
  return { text, map };
}

/** Folded text only (see `foldWithMap`), with runs of spaces collapsed and ends trimmed. */
export function fold(input: string): string {
  return foldWithMap(input).text.replace(/\s+/g, " ").trim();
}

/** The part of `original` that the folded range [start, end) came from. */
export function originalSlice(original: string, folded: FoldedText, start: number, end: number): string {
  const nfc = original.normalize("NFC");
  const a = folded.map[start] ?? 0;
  const b = folded.map[end - 1];
  if (b === undefined) return nfc.slice(a);
  // The last folded char maps to the start of its source char; take that whole char.
  const cp = nfc.codePointAt(b);
  return nfc.slice(a, b + (cp !== undefined && cp > 0xffff ? 2 : 1));
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A regular expression that finds `phrase` as whole words in folded text (spaces in the phrase match any spacing). */
export function wordRegExp(phrase: string): RegExp {
  const body = fold(phrase).split(" ").map(escapeRegExp).join("[\\s-]+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "gu");
}

/** A span found in a text, with the words as written. */
export interface TextMatch {
  start: number;
  end: number;
  /** The words as the person wrote them. */
  text: string;
}

/** Every whole-word match of `phrase` in `original` (folded comparison). */
export function findPhrase(original: string, folded: FoldedText, phrase: string): TextMatch[] {
  if (!fold(phrase)) return [];
  const re = wordRegExp(phrase);
  const out: TextMatch[] = [];
  for (const m of folded.text.matchAll(re)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    out.push({ start, end, text: originalSlice(original, folded, start, end) });
  }
  return out;
}

export function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Whole days from date `a` to date `b` (both `YYYY-MM-DD`); positive when `b` is later. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** True for a date-time `Date.parse` understands (ISO 8601 expected). */
export function isIsoDateTime(s: unknown): s is string {
  return typeof s === "string" && s.length >= 10 && Number.isFinite(Date.parse(s));
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** English weekday name of a `YYYY-MM-DD` date (calendar date, no time zone involved). */
export function weekday(date: string): string {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? "";
}

/** The date `n` days after a `YYYY-MM-DD` date (calendar arithmetic, no time zone involved). */
export function shiftDate(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
