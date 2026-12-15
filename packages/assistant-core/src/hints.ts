/**
 * Zone, level, discipline and package hints from text and file paths, by rules only (AB.5 step 1,
 * card BA03). Every hint says which rule found it ("matched alias 'tầng 12'"), so the Today view can
 * show the reason and a correction can become a new alias. The model-based steps come later (BA16).
 *
 * Vietnamese and English: text is folded (no diacritics, lower case) before matching, except for a
 * few words whose meaning depends on the diacritics ("mái" roof vs "mai" tomorrow, "điện" vs "diện").
 */
import { fitDiscipline, isInDiscipline, type ZoneEntry, type ZoneIndex } from "./zones.js";
import { escapeRegExp, findPhrase, fold, foldWithMap, overlaps, type FoldedText, type TextMatch } from "./text.js";

/** Who made a guess: a rule, the local helper model, a cloud model (with consent), or the user. */
export type GuessBy = "rule" | "local" | "cloud" | "user";

/** A guessed zone id, discipline id or package id, with how sure and why. */
export interface Guess {
  value: string;
  /** 0 to 1. */
  confidence: number;
  by: GuessBy;
  /** Shown to the user: "matched alias 'tầng 12'". */
  reason: string;
}

/** Rule confidences. Named so a test or a later eval can tune them in one place. */
export const HINT_CONFIDENCE = {
  alias: 0.9,
  scopeBox: 0.9,
  zoneName: 0.85,
  areaOnLevel: 0.85,
  disciplineCode: 0.85,
  level: 0.8,
  disciplineWord: 0.75,
  package: 0.8,
  levelT: 0.6,
  areaNameOnly: 0.5,
} as const;

export interface LevelHint {
  /** Canonical level: `L12`, `B1`, `RF`. */
  level: string;
  /** The words as written. */
  text: string;
  start: number;
  end: number;
  confidence: number;
  reason: string;
}

const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}])";

/** Level patterns on folded text. `t` is a weaker rule: `T1` is often a tower in Vietnam. */
const LEVEL_PATTERNS: { re: RegExp; level: (m: RegExpExecArray) => string | undefined; confidence: number; weak?: string }[] = [
  { re: new RegExp(`${B}(?:level|lvl|lv|floor|fl|tang)\\s*-?\\s*0*(\\d{1,3})${E}`, "gu"), level: (m) => lvl(m[1]), confidence: HINT_CONFIDENCE.level },
  { re: new RegExp(`${B}l-?0*(\\d{1,3})${E}`, "gu"), level: (m) => lvl(m[1]), confidence: HINT_CONFIDENCE.level },
  { re: new RegExp(`${B}0*(\\d{1,3})f${E}`, "gu"), level: (m) => lvl(m[1]), confidence: HINT_CONFIDENCE.level },
  { re: new RegExp(`${B}(?:b|basement\\s*|tang\\s+ham\\s*|ham\\s*)-?0*(\\d{1,2})${E}`, "gu"), level: (m) => (m[1] && Number(m[1]) > 0 ? `B${Number(m[1])}` : undefined), confidence: HINT_CONFIDENCE.level },
  { re: new RegExp(`${B}(?:rf|roof|roof level|tang mai)${E}`, "gu"), level: () => "RF", confidence: HINT_CONFIDENCE.level },
  { re: new RegExp(`${B}(?:gf|ground floor|tang tret|tret)${E}`, "gu"), level: () => "L1", confidence: HINT_CONFIDENCE.level },
  { re: new RegExp(`${B}t-?0*(\\d{1,3})${E}`, "gu"), level: (m) => lvl(m[1]), confidence: HINT_CONFIDENCE.levelT, weak: " (T may also mean a tower)" },
];

/** Diacritic-sensitive level words, matched on the original text. */
const LEVEL_EXACT: { re: RegExp; level: string }[] = [{ re: new RegExp(`${B}(?:mái|sân thượng)${E}`, "gu"), level: "RF" }];

function lvl(n: string | undefined): string | undefined {
  if (!n) return undefined;
  const v = Number(n);
  return v === 0 ? "L1" : `L${v}`;
}

/** Keeps the longest of overlapping matches; among equal lengths the earlier one. Sorted by position. */
function longestFirst<T extends { start: number; end: number }>(items: T[]): T[] {
  const sorted = [...items].sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: T[] = [];
  for (const it of sorted) if (!kept.some((k) => overlaps(k, it))) kept.push(it);
  return kept.sort((a, b) => a.start - b.start);
}

function lowerNfc(text: string): string {
  // NFC lower case keeps diacritics; for Vietnamese the length does not change, so positions match.
  return text.normalize("NFC").toLowerCase();
}

/** Levels written in a text: "L12", "level 12", "tầng 12", "12F", "B1", "hầm 2", "roof", "mái", "tầng trệt". */
export function parseLevelHints(text: string, folded: FoldedText = foldWithMap(text)): LevelHint[] {
  const found: LevelHint[] = [];
  const nfc = text.normalize("NFC");
  for (const p of LEVEL_PATTERNS) {
    for (const m of folded.text.matchAll(p.re)) {
      const level = p.level(m as RegExpExecArray);
      if (!level) continue;
      const start = m.index ?? 0;
      const end = start + m[0].length;
      const a = folded.map[start] ?? 0;
      const b = (folded.map[end - 1] ?? a) + 1;
      const written = nfc.slice(a, b);
      found.push({ level, text: written, start: a, end: b, confidence: p.confidence, reason: `level pattern '${written}' → ${level}${p.weak ?? ""}` });
    }
  }
  const low = lowerNfc(text);
  if (low.length === nfc.length) {
    for (const p of LEVEL_EXACT) {
      for (const m of low.matchAll(p.re)) {
        const start = m.index ?? 0;
        const written = nfc.slice(start, start + m[0].length);
        found.push({ level: p.level, text: written, start, end: start + m[0].length, confidence: HINT_CONFIDENCE.level, reason: `level word '${written}' → ${p.level}` });
      }
    }
  }
  return longestFirst(found);
}

// ---------------------------------------------------------------------------------------------
// Disciplines

interface DisciplineRule {
  id: string;
  /** Upper-case codes, matched as written in prose (any case in paths). */
  codes?: string[];
  /** Words and phrases, matched folded (no diacritics). */
  words?: string[];
  /** Words whose diacritics matter, matched on the lower-cased original. */
  exact?: string[];
}

/** Keyword table, English and Vietnamese. Sub-disciplines are listed before their parent so the longest phrase wins. */
export const DISCIPLINE_RULES: readonly DisciplineRule[] = [
  { id: "mep-hvac", codes: ["HVAC", "ACMV"], words: ["duct", "ductwork", "ong gio", "dieu hoa", "thong gio", "air conditioning", "ventilation", "ahu", "fcu", "chiller", "chilled water", "vrv", "vrf", "exhaust", "damper", "fire damper"], exact: ["hút mùi", "hút khói"] },
  { id: "mep-pl", codes: ["PL", "PLB"], words: ["plumbing", "cap thoat nuoc", "cap nuoc", "thoat nuoc", "drainage", "drain", "drains", "water supply", "sanitary", "ong nuoc", "sump", "grease trap"] },
  { id: "mep-fp", codes: ["FP", "PCCC"], words: ["sprinkler", "sprinklers", "fire protection", "fire fighting", "firefighting", "chua chay", "phong chay", "hydrant", "pccc", "smoke detector", "smoke detectors", "fire alarm"], exact: ["báo khói", "báo cháy"] },
  { id: "mep-elv", codes: ["ELV"], words: ["low voltage", "cctv", "access control"], exact: ["điện nhẹ"] },
  { id: "mep-el", codes: ["EL", "ELEC"], words: ["electrical", "cable tray", "switchboard", "lighting", "busway", "busduct", "power", "power supply", "socket", "sockets"], exact: ["điện", "tủ điện", "chiếu sáng", "máng cáp"] },
  { id: "mep", codes: ["MEP", "M&E"], words: ["co dien", "building services"] },
  { id: "str", codes: ["STR", "ST", "KC"], words: ["structure", "structural", "ket cau", "rebar", "cot thep", "be tong", "concrete", "beam", "beams", "column", "columns", "slab", "footing", "pile", "piles", "transfer beam"], exact: ["dầm"] },
  { id: "arc", codes: ["ARC", "ARCH", "KT"], words: ["architecture", "architectural", "kien truc", "partition", "partitions", "ceiling", "facade finish", "thach cao", "escape route", "loi thoat hiem"] },
  { id: "fitout", words: ["fit-out", "fit out", "fitout", "interior", "noi that", "hoan thien"] },
];

interface Hit extends TextMatch {
  value: string;
  confidence: number;
  reason: string;
}

function codeMatches(text: string, code: string, anyCase: boolean): TextMatch[] {
  const re = new RegExp(`${B}${escapeRegExp(code)}${E}`, anyCase ? "giu" : "gu");
  const nfc = text.normalize("NFC");
  return [...nfc.matchAll(re)].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, text: m[0] }));
}

function exactMatches(text: string, phrase: string): TextMatch[] {
  const low = lowerNfc(text);
  const nfc = text.normalize("NFC");
  if (low.length !== nfc.length) return [];
  const re = new RegExp(`${B}${phrase.replace(/\s+/g, "\\s+")}${E}`, "gu");
  return [...low.matchAll(re)].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, text: nfc.slice(m.index ?? 0, (m.index ?? 0) + m[0].length) }));
}

/** Positions from folded text back to the original, so folded and exact hits can be compared. */
function toOriginal(folded: FoldedText, m: TextMatch): TextMatch {
  const a = folded.map[m.start] ?? 0;
  const b = (folded.map[m.end - 1] ?? a) + 1;
  return { start: a, end: b, text: m.text };
}

export interface HintOptions {
  /** The project's zones; without them only levels and disciplines are found. */
  zones?: ZoneIndex;
  /** Match discipline codes in any case (`04_mep`): set for file paths, where case means little. */
  codesAnyCase?: boolean;
}

/** Disciplines named in a text. A sub-discipline hides its parent (`MEP-HVAC` gives `mep-hvac`, not also `mep`). */
export function parseDisciplineHints(text: string, opts: HintOptions = {}, folded: FoldedText = foldWithMap(text)): Guess[] {
  const hits: Hit[] = [];
  for (const r of DISCIPLINE_RULES) {
    for (const c of r.codes ?? []) {
      for (const m of codeMatches(text, c, !!opts.codesAnyCase)) hits.push({ ...m, value: r.id, confidence: HINT_CONFIDENCE.disciplineCode, reason: `discipline code '${m.text}'` });
    }
    for (const w of r.words ?? []) {
      for (const m of findPhrase(text, folded, w)) hits.push({ ...toOriginal(folded, m), value: r.id, confidence: HINT_CONFIDENCE.disciplineWord, reason: `matched word '${m.text}'` });
    }
    for (const w of r.exact ?? []) {
      for (const m of exactMatches(text, w)) hits.push({ ...m, value: r.id, confidence: HINT_CONFIDENCE.disciplineWord, reason: `matched word '${m.text}'` });
    }
  }
  // Codes overlap each other on purpose ("MEP-HVAC" holds MEP and HVAC); words use longest-first.
  const codes = hits.filter((h) => h.reason.startsWith("discipline code"));
  const words = longestFirst(hits.filter((h) => !h.reason.startsWith("discipline code")));
  let guesses = mergeGuesses([...codes, ...words].map((h) => ({ value: h.value, confidence: h.confidence, by: "rule" as const, reason: h.reason })));
  guesses = guesses.filter((g) => !guesses.some((o) => o.value !== g.value && isInDiscipline(o.value, g.value)));
  const allowed = opts.zones?.zones.disciplines ?? [];
  if (allowed.length) {
    const fitted: Guess[] = [];
    for (const g of guesses) {
      const v = fitDiscipline(g.value, allowed);
      if (v) fitted.push(v === g.value ? g : { ...g, value: v, reason: `${g.reason} (${g.value} → ${v}, as the project lists it)` });
    }
    guesses = mergeGuesses(fitted);
  }
  return guesses;
}

// ---------------------------------------------------------------------------------------------
// Zones and packages

function ancestorsHit(e: ZoneEntry, hit: Map<string, Guess>): Guess | undefined {
  for (const id of e.path.slice(0, -1).reverse()) {
    const g = hit.get(id);
    if (g) return g;
  }
  return undefined;
}

/** Zones named in a text: aliases, scope boxes, zone names, levels; an area name counts when its level is named too (or the name is unique). The most specific zone is kept. */
export function parseZoneHints(text: string, index: ZoneIndex, levelHints: LevelHint[] = parseLevelHints(text), folded: FoldedText = foldWithMap(text)): Guess[] {
  const found: Guess[] = [];
  // "Tháp T1": when a weak `T1` level hint is also the name or alias of a building, it is the building.
  const buildingWords = new Set(index.entries.filter((e) => e.kind !== "level").flatMap((e) => [e.name, ...e.aliases].map(fold)));
  const levels = levelHints.filter((l) => l.confidence >= HINT_CONFIDENCE.level || !buildingWords.has(fold(l.text)));
  const areaNames: { e: ZoneEntry; m: TextMatch }[] = [];
  const nameCount = new Map<string, number>();
  for (const e of index.entries) {
    const k = foldWithMap(e.name).text.trim();
    nameCount.set(k, (nameCount.get(k) ?? 0) + 1);
  }
  for (const e of index.entries) {
    for (const a of e.aliases) {
      const m = findPhrase(text, folded, a)[0];
      if (m) found.push({ value: e.id, confidence: HINT_CONFIDENCE.alias, by: "rule", reason: `matched alias '${m.text}'` });
    }
    if (e.scopeBox) {
      const m = findPhrase(text, folded, e.scopeBox)[0];
      if (m) found.push({ value: e.id, confidence: HINT_CONFIDENCE.scopeBox, by: "rule", reason: `matched scope box '${m.text}'` });
    }
    const nm = findPhrase(text, folded, e.name)[0];
    if (nm) {
      if (e.kind === "area") areaNames.push({ e, m: nm });
      else found.push({ value: e.id, confidence: HINT_CONFIDENCE.zoneName, by: "rule", reason: `matched zone name '${nm.text}'` });
    }
    if (e.kind === "level" && e.level) {
      const lh = levels.find((l) => l.level === e.level);
      if (lh) found.push({ value: e.id, confidence: lh.confidence, by: "rule", reason: lh.reason });
    }
  }
  const byZone = new Map<string, Guess>();
  for (const g of mergeGuesses(found)) byZone.set(g.value, g);
  for (const { e, m } of areaNames) {
    const up = ancestorsHit(e, byZone);
    if (up) found.push({ value: e.id, confidence: HINT_CONFIDENCE.areaOnLevel, by: "rule", reason: `matched area '${m.text}' with ${up.reason}` });
    else if ((nameCount.get(foldWithMap(e.name).text.trim()) ?? 0) === 1)
      found.push({ value: e.id, confidence: HINT_CONFIDENCE.areaNameOnly, by: "rule", reason: `matched area name '${m.text}' (the only zone with this name)` });
  }
  return mostSpecific(index, mergeGuesses(found));
}

/** Drops a zone when a zone inside it is also guessed: "L12 corridor" gives the corridor, not also L12. */
export function mostSpecific(index: ZoneIndex, guesses: Guess[]): Guess[] {
  return guesses.filter((g) => !guesses.some((o) => o.value !== g.value && (index.byId.get(o.value)?.path.includes(g.value) ?? false)));
}

/** Packages named in a text, by package name or alias. */
export function parsePackageHints(text: string, index: ZoneIndex, folded: FoldedText = foldWithMap(text)): Guess[] {
  const out: Guess[] = [];
  for (const p of index.zones.packages) {
    for (const phrase of [p.name, ...(p.aliases ?? [])]) {
      const m = findPhrase(text, folded, phrase)[0];
      if (m) out.push({ value: p.id, confidence: HINT_CONFIDENCE.package, by: "rule", reason: phrase === p.name ? `matched package '${m.text}'` : `matched alias '${m.text}'` });
    }
  }
  return mergeGuesses(out);
}

/** One guess per value (the most confident; on a tie the first), sorted by confidence then value. Deterministic. */
export function mergeGuesses(guesses: Guess[]): Guess[] {
  const best = new Map<string, Guess>();
  for (const g of guesses) {
    const cur = best.get(g.value);
    if (!cur || g.confidence > cur.confidence) best.set(g.value, g);
  }
  return [...best.values()].sort((a, b) => b.confidence - a.confidence || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
}

export interface TextHints {
  levels: LevelHint[];
  zones: Guess[];
  disciplines: Guess[];
  packages: Guess[];
}

/** Every rule-based hint in a text (a mail subject, a chat line, a sheet title). */
export function hintsFromText(text: string, opts: HintOptions = {}): TextHints {
  const folded = foldWithMap(text);
  const levels = parseLevelHints(text, folded);
  return {
    levels,
    zones: opts.zones ? parseZoneHints(text, opts.zones, levels, folded) : [],
    disciplines: parseDisciplineHints(text, opts, folded),
    packages: opts.zones ? parsePackageHints(text, opts.zones, folded) : [],
  };
}

/**
 * Hints from a file path (`04_MEP/L12/M-12-101 Sprinkler layout.pdf`). Folders and the file name
 * are read as one text, so "L12/Corridor" finds the corridor on L12. Discipline codes match in any
 * case; each reason ends with "in the path".
 */
export function hintsFromPath(path: string, opts: HintOptions = {}): TextHints {
  const h = hintsFromText(path, { ...opts, codesAnyCase: true });
  const tag = (g: Guess): Guess => ({ ...g, reason: `${g.reason} in the path` });
  return {
    levels: h.levels.map((l) => ({ ...l, reason: `${l.reason} in the path` })),
    zones: h.zones.map(tag),
    disciplines: h.disciplines.map(tag),
    packages: h.packages.map(tag),
  };
}
