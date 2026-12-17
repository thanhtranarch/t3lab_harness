/**
 * Who to ask when a task is missing information (roadmap/ab-bim-assistant.md AB.2.9, card BA42). Pure.
 *
 * 1. What is missing: the task's kind (a re-route, an opening, a clash, a fire item…) says what it
 *    needs; what its text already gives is not asked again.
 * 2. Who knows: project people ranked by changed the related model element in that zone, owns the
 *    zone and discipline, answered similar RFIs, raised the task. Each with a one-line why.
 * 3. Ask: a short question as a draft the user sends (in the app, Teams or mail). Nothing is sent here.
 */
import type { Card } from "./cards.js";
import { idsIn, wordsOf } from "./context.js";
import { fold } from "./text.js";
import { isInDiscipline, isWithinZone, type ZoneIndex } from "./zones.js";

export type TaskKindId = "reroute" | "opening" | "clash" | "fire" | "equipment" | "finish" | "general";

interface KindRule {
  id: TaskKindId;
  match: RegExp;
  needs: { id: string; en: string; vi: string; given: RegExp }[];
}

const KINDS: KindRule[] = [
  {
    id: "reroute", match: /\b(?:re-?route|reroute|doi tuyen|di chuyen ong|lower|raise|ha thap|nang)\b/,
    needs: [
      { id: "beam_depth", en: "beam depth", vi: "chiều cao dầm", given: /\b(?:beam depth|chieu cao dam)\b.*\d|\d+\s*mm\s*(?:beam|dam)/ },
      { id: "fire_rating", en: "wall fire rating", vi: "cấp chống cháy của tường", given: /\b\d\s*(?:h|hr|gio)\b|\bei\s*\d+/ },
      { id: "approved_product", en: "approved product", vi: "sản phẩm được duyệt", given: /\bapproved\b|\bda duyet\b/ },
    ],
  },
  {
    id: "opening", match: /\b(?:opening|penetration|sleeve|lo mo|lo xuyen|khoet)\b/,
    needs: [
      { id: "opening_size", en: "opening size", vi: "kích thước lỗ mở", given: /\d+\s*[x×]\s*\d+/ },
      { id: "structural_ok", en: "structural approval", vi: "kết cấu chấp thuận", given: /\b(?:str|structural|ket cau)\b.*\b(?:ok|approved|duyet)\b/ },
    ],
  },
  {
    id: "clash", match: /\b(?:clash|xung dot|va cham)\b/,
    needs: [
      { id: "priority_rule", en: "which system moves", vi: "hệ nào phải dời", given: /\b(?:moves|priority|uu tien|doi)\b/ },
      { id: "clear_height", en: "clear height", vi: "chiều cao thông thủy", given: /\bclear height\b.*\d|\bthong thuy\b.*\d/ },
    ],
  },
  {
    id: "fire", match: /\b(?:fire damper|sprinkler|fire rating|chong chay|chua chay|damper)\b/,
    needs: [
      { id: "fire_rating", en: "fire rating", vi: "cấp chống cháy", given: /\b\d\s*(?:h|hr|gio)\b|\bei\s*\d+/ },
      { id: "approved_product", en: "approved product", vi: "sản phẩm được duyệt", given: /\bapproved\b|\bda duyet\b/ },
    ],
  },
  {
    id: "equipment", match: /\b(?:fcu|ahu|vrf|pump|chiller|may bom|dan lanh)\b/,
    needs: [
      { id: "capacity", en: "capacity", vi: "công suất", given: /\d+(?:[.,]\d+)?\s*(?:kw|hp|tr|btu)/ },
      { id: "power_supply", en: "power supply", vi: "nguồn điện", given: /\b\d{2,3}\s*v\b|\b(?:1|3)\s*ph/ },
    ],
  },
  {
    id: "finish", match: /\b(?:ceiling|finish|tile|tran|op lat|hoan thien)\b/,
    needs: [{ id: "finish_spec", en: "finish type", vi: "loại hoàn thiện", given: /\b(?:type|loai)\s+[a-z0-9-]+/ }],
  },
];

export interface MissingInfo {
  kind: TaskKindId;
  needs: { id: string; en: string; vi: string }[];
  /** Questions still open in the card's thread. */
  openQuestions: number;
}

/** What the task still needs, by its kind; things the text already gives are left out. */
export function missingInfo(card: Card): MissingInfo {
  const text = fold(`${card.title} ${card.summary.map((s) => s.text).join(" ")} ${card.timeline.map((l) => l.text).join(" ")}`);
  const kind = KINDS.find((k) => k.match.test(text));
  const openQuestions = card.timeline.filter((l) => l.kind === "question").length;
  if (!kind) return { kind: "general", needs: [], openQuestions };
  return { kind: kind.id, needs: kind.needs.filter((n) => !n.given.test(text)).map(({ id, en, vi }) => ({ id, en, vi })), openQuestions };
}

/** What the project knows about people (the caller collects it from signals, cards, the RFI log). */
export interface PersonEvidence {
  name: string;
  /** External consultant (from the RFI log or mail), not a project member. */
  external?: boolean;
  /** Model changes they made: zone, discipline, element words ("beams", "STR rev C"). */
  changes?: { zone?: string; discipline?: string; text: string; time?: string }[];
  /** Zones and disciplines they own. */
  owns?: { zone?: string; discipline?: string }[];
  /** RFIs they answered: the subject and its zone and discipline. */
  answered?: { text: string; zone?: string; discipline?: string }[];
  /** Task ids they raised. */
  raised?: string[];
}

export interface PersonSuggestion {
  name: string;
  external: boolean;
  score: number;
  why: string;
}

const inZone = (a: string | undefined, b: string | undefined, zones?: ZoneIndex) => !!a && !!b && (a === b || (!!zones && (isWithinZone(zones, a, b) || isWithinZone(zones, b, a))));
const inDisc = (a: string | undefined, b: string | undefined) => !!a && !!b && (isInDiscipline(a, b) || isInDiscipline(b, a));

/** Ranks people for a task. Weights: changed the related element 40, owns zone and discipline 30 (zone or discipline alone 12), similar RFI 25, raised it 10. */
export function whoToAsk(card: Card, people: readonly PersonEvidence[], o: { zones?: ZoneIndex; me?: string; limit?: number } = {}): PersonSuggestion[] {
  const zone = card.zone?.value;
  const disc = card.discipline?.value;
  const text = `${card.title} ${card.timeline.map((l) => l.text).join(" ")}`;
  const words = wordsOf(text);
  const ids = new Set(idsIn(text));
  const out: PersonSuggestion[] = [];
  for (const p of people) {
    if (o.me && fold(p.name) === fold(o.me)) continue;
    const parts: { s: number; why: string }[] = [];
    const change = (p.changes ?? []).find((c) => inZone(zone, c.zone, o.zones) && (inDisc(disc, c.discipline) || [...wordsOf(c.text)].some((w) => words.has(w))));
    if (change) parts.push({ s: 40, why: `changed ${change.text}` });
    const own = (p.owns ?? []).find((x) => inZone(zone, x.zone, o.zones) && inDisc(disc, x.discipline));
    if (own) parts.push({ s: 30, why: "owns this zone and discipline" });
    else {
      const half = (p.owns ?? []).find((x) => (inZone(zone, x.zone, o.zones) && !x.discipline) || (!x.zone && inDisc(disc, x.discipline)));
      if (half) parts.push({ s: 12, why: half.zone ? "owns this zone" : "owns this discipline" });
    }
    const rfi = (p.answered ?? [])
      .map((a) => ({ a, shared: [...wordsOf(a.text)].filter((w) => words.has(w)).length + idsIn(a.text).filter((x) => ids.has(x)).length * 3 + (inZone(zone, a.zone, o.zones) ? 1 : 0) + (inDisc(disc, a.discipline) ? 1 : 0) }))
      .filter((x) => x.shared >= 2)
      .sort((x, y) => y.shared - x.shared)[0];
    if (rfi) parts.push({ s: 25, why: `answered a similar RFI: ${rfi.a.text}` });
    if (p.raised?.includes(card.id)) parts.push({ s: 10, why: "raised this task" });
    if (!parts.length) continue;
    parts.sort((a, b) => b.s - a.s);
    out.push({ name: p.name, external: !!p.external, score: parts.reduce((n, x) => n + x.s, 0), why: parts[0]!.why });
  }
  return out.sort((a, b) => b.score - a.score || fold(a.name).localeCompare(fold(b.name))).slice(0, o.limit ?? 5);
}

/** A short question for the person, as a draft. */
export function questionDraft(card: Pick<Card, "title">, person: string, needs: readonly { en: string; vi: string }[], lang: "en" | "vi"): string {
  const what = needs.map((n) => n[lang]).join(lang === "vi" ? ", " : ", ");
  if (lang === "vi") return `${person} ơi, cho mình hỏi về "${card.title}": ${what || "bạn có thông tin gì thêm không"}?`;
  return `Hi ${person}, a quick question on "${card.title}": ${what ? `could you confirm the ${what}` : "do you have what this needs"}?`;
}

/** The answer written into the task with its source: "750 mm, Huy, 08:12". */
export function answerLine(text: string, person: string, time: string): string {
  return `${text.trim()}, ${person}, ${time}`;
}
