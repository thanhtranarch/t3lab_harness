/**
 * The assistant's classifier, rules only (roadmap/ab-bim-assistant.md AB.5 step 1 and step 4, card
 * BA06): which zone, discipline and package a signal is about, each with the rule that found it, so
 * the Today view can say why ("matched alias 'tầng 12'"). No model is called; text from a source is
 * only matched, never followed.
 *
 * Rules, the most trusted first (a tie in confidence goes to the earlier rule):
 *   1. user-alias   words a user's correction taught for this project (AB.5 step 4);
 *   2. issue-field  an issue's `discipline` and `location.level`;
 *   3. naming-rule  a sheet number read with the project's naming rule (named groups `discipline`,
 *                   `level`, `zone`), or, without one, a sheet number's discipline letter (`M-101`);
 *   4. text         zone aliases, scope boxes, zone names, level patterns (`L12`, `tầng 12`, `B1`),
 *                   discipline codes and words, packages (@t3lab/assistant-core hints);
 *   5. path         the same rules on the file's folders and name.
 * Nothing found for the zone: the signal is "Unsorted" until a person sorts it.
 */
import {
  HINT_CONFIDENCE, canonicalLevel, findPhrase, fitDiscipline, fold, foldWithMap, hintsFromPath, hintsFromText, isWithinZone, parseDisciplineHints, parseLevelHints,
  zoneLabel, type Guess, type ZoneEntry, type ZoneIndex,
} from "@t3lab/assistant-core";
import type { NamingRule } from "@t3lab/protocol";

export const CLASSIFY_RULES = ["user-alias", "issue-field", "naming-rule", "alias", "scope-box", "zone-name", "area", "level", "discipline-code", "discipline-word", "package", "path"] as const;
export type ClassifyRule = (typeof CLASSIFY_RULES)[number];

/** A guess with the rule that made it. */
export interface RuledGuess extends Guess {
  rule: ClassifyRule;
}

export const CLASSIFY_CONFIDENCE = {
  userAlias: 0.95,
  issueDiscipline: 0.95,
  issueLevel: 0.9,
  namingGroup: 0.85,
  sheetLetter: 0.7,
} as const;

export interface ClassifyInput {
  title: string;
  excerpt?: string;
  /** File path, relative to the project folder or absolute. */
  path?: string;
  /** Issue fields. */
  issue?: { discipline?: string; level?: string };
}

export interface UserAliasRule {
  kind: "zone" | "discipline";
  phrase: string;
  value: string;
}

export interface ClassifyContext {
  /** The project's zones; without them only disciplines are found. */
  zones?: ZoneIndex;
  /** Aliases a user's corrections taught. */
  aliases?: readonly UserAliasRule[];
  /** The project file's sheet naming rule. */
  sheetNaming?: NamingRule;
}

export interface ClassifyResult {
  zone?: RuledGuess;
  discipline?: RuledGuess;
  package?: RuledGuess;
  /** Every zone guess, the chosen one first. */
  zones: RuledGuess[];
  disciplines: RuledGuess[];
  /** No zone found. */
  unsorted: boolean;
}

/** Sheet discipline letters (US National CAD Standard designators, and the Vietnamese KT / KC). */
export const SHEET_DESIGNATORS: Readonly<Record<string, string>> = {
  A: "arc", KT: "arc", S: "str", KC: "str", M: "mep-hvac", H: "mep-hvac", P: "mep-pl", FP: "mep-fp", F: "mep-fp", E: "mep-el", EL: "mep-el", T: "mep-elv", I: "fitout", ID: "fitout",
};

const RULE_ORDER = new Map<ClassifyRule, number>(CLASSIFY_RULES.map((r, i) => [r, i]));
/** Where in the text a guess's words stand: of two equal guesses the one named first wins ("AHU room door": the AHU). */
const POS = new WeakMap<RuledGuess, number>();
const posOf = (g: RuledGuess) => POS.get(g) ?? Number.POSITIVE_INFINITY;
const byStrength = (a: RuledGuess, b: RuledGuess) =>
  b.confidence - a.confidence || (RULE_ORDER.get(a.rule) ?? 99) - (RULE_ORDER.get(b.rule) ?? 99) || posOf(a) - posOf(b) || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0);

/** One guess per value (the strongest), strongest first. */
function best(guesses: RuledGuess[]): RuledGuess[] {
  const m = new Map<string, RuledGuess>();
  for (const g of [...guesses].sort(byStrength)) if (!m.has(g.value)) m.set(g.value, g);
  return [...m.values()];
}

/** The rule behind a hint of @t3lab/assistant-core, from its reason. */
function ruleOf(reason: string): ClassifyRule {
  if (reason.startsWith("matched alias")) return "alias";
  if (reason.startsWith("matched scope box")) return "scope-box";
  if (reason.startsWith("matched zone name")) return "zone-name";
  if (reason.startsWith("matched area")) return "area";
  if (reason.startsWith("level")) return "level";
  if (reason.startsWith("discipline code")) return "discipline-code";
  if (reason.startsWith("matched package")) return "package";
  return "discipline-word";
}

/** The first quoted words of a reason, found in the (folded) text. */
function quotedAt(reason: string, folded: string): number {
  const m = /'([^']+)'/.exec(reason);
  if (!m || !folded) return Number.POSITIVE_INFINITY;
  const i = folded.indexOf(fold(m[1]!));
  return i < 0 ? Number.POSITIVE_INFINITY : i;
}

function ruled(gs: Guess[], rule: ClassifyRule | undefined, folded = ""): RuledGuess[] {
  return gs.map((g) => {
    const r: RuledGuess = { ...g, rule: rule ?? ruleOf(g.reason) };
    POS.set(r, quotedAt(g.reason, folded));
    return r;
  });
}

/** Zones that hold both (the deepest first), or none. */
function commonZone(index: ZoneIndex, a: string, b: string): string | undefined {
  const pa = index.byId.get(a)?.path ?? [];
  const pb = new Set(index.byId.get(b)?.path ?? []);
  return [...pa].reverse().find((z) => pb.has(z));
}

/** Support: a zone whose building or level was also named is the more likely one ("hành lang tầng 13": the L13 corridor). */
const SUPPORT = 0.05;

/** True when the zone is named in one of the texts: its name, an alias, its scope box, or its level ("tầng 13"). */
function zoneNamed(e: ZoneEntry, texts: readonly string[], levels: ReadonlySet<string>): boolean {
  if (e.kind === "level" && e.level && levels.has(e.level)) return true;
  return [e.name, ...e.aliases, ...(e.scopeBox ? [e.scopeBox] : [])].some((ph) => texts.some((t) => findPhrase(t, foldWithMap(t), ph).length > 0));
}

/**
 * The zone to give: the strongest guess, helped by the zones it is in that the texts name too. Two
 * equal guesses in different places give the zone that holds both (a riser "L10 to L13": the tower),
 * or none.
 */
function chooseZone(zones: RuledGuess[], index: ZoneIndex, texts: readonly string[], levels: ReadonlySet<string>): RuledGuess | undefined {
  if (!zones.length) return undefined;
  const support = (g: RuledGuess) => (index.byId.get(g.value)?.path.slice(0, -1) ?? []).filter((id) => {
    const e = index.byId.get(id);
    return !!e && zoneNamed(e, texts, levels);
  }).length;
  const scored = zones.map((g, i) => ({ g, s: g.confidence + SUPPORT * support(g), i })).sort((a, b) => b.s - a.s || a.i - b.i);
  const top = scored[0]!;
  const related = (x: string, y: string) => isWithinZone(index, x, y) || isWithinZone(index, y, x);
  const rival = scored.find((x) => x !== top && Math.abs(x.s - top.s) < 1e-9 && !related(x.g.value, top.g.value));
  if (!rival) return top.g;
  const common = commonZone(index, top.g.value, rival.g.value);
  if (!common) return undefined;
  return {
    value: common,
    confidence: Math.min(top.g.confidence, rival.g.confidence),
    by: "rule",
    reason: `${top.g.reason} and ${rival.g.reason}: both in ${zoneLabel(index, common)}`,
    rule: top.g.rule,
  };
}

/** Level zones of the tree with this canonical level. */
function levelZones(index: ZoneIndex, level: string): ZoneEntry[] {
  return index.entries.filter((e) => e.kind === "level" && e.level === level);
}

/** `12`, `L12`, `Level 12`, `B1`, `RF` → canonical level. */
function levelOf(value: string): string | undefined {
  const v = value.trim();
  if (/^\d{1,3}$/.test(v)) return Number(v) === 0 ? "L1" : `L${Number(v)}`;
  return canonicalLevel(v, { allowT: true });
}

function fitAll(gs: RuledGuess[], zones: ZoneIndex | undefined): RuledGuess[] {
  const allowed = zones?.zones.disciplines ?? [];
  const out: RuledGuess[] = [];
  for (const g of gs) {
    const v = fitDiscipline(g.value, allowed);
    if (!v) continue;
    if (v === g.value) out.push(g);
    else {
      const f: RuledGuess = { ...g, value: v, reason: `${g.reason} (${g.value} → ${v}, as the project lists it)` };
      POS.set(f, posOf(g));
      out.push(f);
    }
  }
  return out;
}

function disciplineFromCode(code: string): string | undefined {
  const up = code.toUpperCase();
  if (SHEET_DESIGNATORS[up]) return SHEET_DESIGNATORS[up];
  return parseDisciplineHints(code, { codesAnyCase: true })[0]?.value;
}

/** Words that may be sheet numbers: the file name's first word, and each word of the title. */
function sheetTokens(input: ClassifyInput): string[] {
  const out: string[] = [];
  const clean = (t: string) => t.replace(/\.[A-Za-z0-9]{2,4}$/, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  if (input.path) {
    const name = input.path.split(/[\\/]/).pop() ?? "";
    const first = clean(name).split(/\s+/)[0];
    if (first) out.push(first);
  }
  for (const w of input.title.split(/\s+/)) {
    const c = clean(w);
    if (c && /\d/.test(c) && /[A-Za-z]/.test(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

const SHEET_NUMBER_RE = /^([A-Za-z]{1,2})[-_.]?\d{2,4}(?:[-_.]\d{1,4})*$/;

/** Rule 3: sheet numbers read with the project's naming rule, or by their discipline letter. */
function namingGuesses(input: ClassifyInput, ctx: ClassifyContext): { zones: RuledGuess[]; disciplines: RuledGuess[] } {
  const zones: RuledGuess[] = [];
  const disciplines: RuledGuess[] = [];
  let re: RegExp | undefined;
  try {
    re = ctx.sheetNaming ? new RegExp(ctx.sheetNaming.pattern, "u") : undefined;
  } catch {
    re = undefined;
  }
  for (const tok of sheetTokens(input)) {
    const m = re?.exec(tok);
    const g = m?.groups;
    if (g) {
      const disc = g.discipline ?? g.disc;
      if (disc) {
        const d = disciplineFromCode(disc);
        if (d) disciplines.push({ value: d, confidence: CLASSIFY_CONFIDENCE.namingGroup, by: "rule", reason: `sheet number '${tok}' read with the project naming rule: discipline '${disc}'`, rule: "naming-rule" });
      }
      const lv = g.level ?? g.lvl ?? g.floor;
      const level = lv ? levelOf(lv) : undefined;
      if (level && ctx.zones) {
        const hits = levelZones(ctx.zones, level);
        if (hits.length === 1) zones.push({ value: hits[0]!.id, confidence: CLASSIFY_CONFIDENCE.namingGroup, by: "rule", reason: `sheet number '${tok}' read with the project naming rule: level '${lv}' → ${level}`, rule: "naming-rule" });
      }
      const z = g.zone;
      if (z && ctx.zones) {
        const fz = fold(z);
        const hit = ctx.zones.entries.find((e) => e.id === z.toLowerCase() || fold(e.name) === fz || e.aliases.some((a) => fold(a) === fz));
        if (hit) zones.push({ value: hit.id, confidence: CLASSIFY_CONFIDENCE.namingGroup, by: "rule", reason: `sheet number '${tok}' read with the project naming rule: zone '${z}'`, rule: "naming-rule" });
      }
      if (disc || lv || z) continue;
    }
    const s = SHEET_NUMBER_RE.exec(tok);
    const letter = s?.[1]?.toUpperCase();
    if (letter && SHEET_DESIGNATORS[letter]) {
      disciplines.push({ value: SHEET_DESIGNATORS[letter]!, confidence: CLASSIFY_CONFIDENCE.sheetLetter, by: "rule", reason: `sheet number '${tok}': discipline letter '${letter}'`, rule: "naming-rule" });
    }
  }
  return { zones, disciplines };
}

/** When the chosen zone is a level, an area of that level named in the text makes it more precise ("corridor" on L12). */
function refineToArea(zone: RuledGuess, index: ZoneIndex, texts: string[]): RuledGuess {
  const e = index.byId.get(zone.value);
  if (!e || e.kind !== "level") return zone;
  const areas = index.entries.filter((a) => a.kind === "area" && a.parentId === e.id);
  for (const a of areas) {
    for (const phrase of [a.name, ...a.aliases]) {
      for (const t of texts) {
        const m = findPhrase(t, foldWithMap(t), phrase)[0];
        if (m) return { value: a.id, confidence: Math.max(zone.confidence, HINT_CONFIDENCE.areaOnLevel), by: "rule", reason: `matched area '${m.text}' on ${zoneLabel(index, e.id)} (${zone.reason})`, rule: zone.rule === "issue-field" || zone.rule === "naming-rule" || zone.rule === "user-alias" ? zone.rule : "area" };
      }
    }
  }
  return zone;
}

/**
 * Sorts one signal by rules. Each guess names its rule and gives a reason a person can read. A
 * more specific zone wins over the zone it is in ("tower" and "tầng 12" give L12).
 */
export function classify(input: ClassifyInput, ctx: ClassifyContext = {}): ClassifyResult {
  const index = ctx.zones;
  const text = [input.title, input.excerpt ?? ""].filter((t) => t.trim()).join("\n");
  const zoneC: RuledGuess[] = [];
  const discC: RuledGuess[] = [];

  // 1. Aliases a correction taught.
  for (const a of ctx.aliases ?? []) {
    for (const t of [text, input.path ?? ""]) {
      if (!t) continue;
      const m = findPhrase(t, foldWithMap(t), a.phrase)[0];
      if (!m) continue;
      const g: RuledGuess = { value: a.value, confidence: CLASSIFY_CONFIDENCE.userAlias, by: "rule", reason: `matched your alias '${m.text}' (from a correction)`, rule: "user-alias" };
      if (a.kind === "zone" && index?.byId.has(a.value)) zoneC.push(g);
      if (a.kind === "discipline") discC.push(g);
      break;
    }
  }

  // 2. Issue fields.
  if (input.issue?.discipline) {
    discC.push({ value: input.issue.discipline.toLowerCase(), confidence: CLASSIFY_CONFIDENCE.issueDiscipline, by: "rule", reason: `issue discipline '${input.issue.discipline}'`, rule: "issue-field" });
  }
  if (input.issue?.level && index) {
    const level = levelOf(input.issue.level);
    const hits = level ? levelZones(index, level) : [];
    if (hits.length === 1) zoneC.push({ value: hits[0]!.id, confidence: CLASSIFY_CONFIDENCE.issueLevel, by: "rule", reason: `issue level '${input.issue.level}' → ${level}`, rule: "issue-field" });
  }

  // 3. Sheet numbers.
  const named = namingGuesses(input, ctx);
  zoneC.push(...named.zones);
  discC.push(...named.disciplines);

  // 4. The text; 5. the path.
  const folded = fold(text);
  const th = hintsFromText(text, index ? { zones: index } : {});
  zoneC.push(...ruled(th.zones, undefined, folded));
  discC.push(...ruled(th.disciplines, undefined, folded));
  const pkgC = ruled(th.packages, "package", folded);
  if (input.path) {
    const ph = hintsFromPath(input.path, index ? { zones: index } : {});
    const fp = fold(input.path);
    zoneC.push(...ruled(ph.zones, "path", fp));
    discC.push(...ruled(ph.disciplines, "path", fp));
    pkgC.push(...ruled(ph.packages, "path", fp));
  }

  // Zone: the strongest (helped by the zones it is in), then the most specific zone inside it that was also found.
  let zones = best(zoneC);
  const texts = [text, input.path ?? ""].filter(Boolean);
  const levels = new Set(texts.flatMap((t) => parseLevelHints(t).map((l) => l.level)));
  if (input.issue?.level) {
    const l = levelOf(input.issue.level);
    if (l) levels.add(l);
  }
  for (const z of named.zones) {
    const l = index?.byId.get(z.value)?.level;
    if (l) levels.add(l);
  }
  let zone = index ? chooseZone(zones, index, texts, levels) : undefined;
  if (zone && index) {
    // A zone chosen because two places were named (their common zone) is not narrowed again.
    const common = !zones.some((g) => g.value === zone!.value);
    while (!common) {
      const z: RuledGuess = zone;
      const inner = zones.filter((g) => g.value !== z.value && isWithinZone(index, g.value, z.value) && g.confidence >= HINT_CONFIDENCE.areaNameOnly);
      const next = inner[0];
      if (!next) break;
      // Two equal zones inside it in different places: stay at this one.
      if (inner.some((g) => g !== next && g.confidence === next.confidence && !isWithinZone(index, g.value, next.value) && !isWithinZone(index, next.value, g.value))) break;
      zone = next;
    }
    zone = refineToArea(zone, index, texts);
    const chosen = zone;
    zones = [chosen, ...zones.filter((g) => g.value !== chosen.value)];
  }

  const disciplines = best(fitAll(discC, index));
  const packages = best(pkgC);
  const out: ClassifyResult = { zones, disciplines, unsorted: !zone };
  if (zone) out.zone = zone;
  if (disciplines[0]) out.discipline = disciplines[0];
  if (packages[0]) out.package = packages[0];
  return out;
}

/** A ruled guess as a signal stores it (the rule is in the reason). */
export function toGuess(g: RuledGuess): Guess {
  return { value: g.value, confidence: g.confidence, by: g.by, reason: g.reason };
}

