/**
 * Sensible order (AB.7, card BA04): a card's rank is a sum of plain, named parts, each with a
 * reason the user reads under "Why here". No hidden model score, no clock read inside: the caller
 * passes `now`, so the same input always gives the same order.
 */
import type { Card, TaskCard } from "./cards.js";
import { isOpen } from "./cards.js";
import { daysBetween, weekday } from "./text.js";
import { disciplineLabel, isInDiscipline, isWithinZone, zoneLabel, type ZoneIndex } from "./zones.js";

export const RANK_PARTS = ["due", "milestone", "blocker", "dependency", "critical", "myZones", "decision", "evidence", "followUp"] as const;
export type RankPartId = (typeof RANK_PARTS)[number];

/** Points per part. Named so the order can be explained and tuned in one place. */
export const RANK_POINTS = {
  dueOverdue: 100,
  dueToday: 80,
  dueThisWeek: 50,
  dueLater: 20,
  milestone: 40,
  blocker: 60,
  /** Per step of the dependency order: STR 30, ARC 20, MEP 10, fit-out 0 with the default order. */
  dependencyStep: 10,
  critical: 30,
  myZones: 30,
  notMyZones: -40,
  decision: 25,
  evidence: 35,
  /** The follow-up date of an assigned card has come (BA33). */
  followUp: 45,
} as const;

/** Default discipline order per zone (AB.7, QBA9): upstream work ranks above downstream work. Editable per project. */
export const DEFAULT_DEPENDENCY_ORDER = ["str", "arc", "mep", "fitout"] as const;

/** One "Why here" reason as a code with its values, so the UI says it in the user's language (BA46). Dates are `YYYY-MM-DD`. */
export type RankReason =
  | { code: "overdue"; days: number; from?: string }
  | { code: "dueToday"; from?: string }
  | { code: "dueTomorrow" | "dueWeekday" | "dueDate"; date: string; from?: string }
  | { code: "milestone"; name: string; days: number }
  | { code: "blocks"; label: string }
  | { code: "blocksIssue"; title: string; critical: boolean }
  | { code: "dependency"; first: string; order: string[] }
  | { code: "critical" }
  | { code: "outsideZones" }
  | { code: "inZones"; where?: string }
  | { code: "decision"; hours: number; author?: string }
  | { code: "evidence"; label: string }
  | { code: "followUp"; name: string };

export interface RankPart {
  part: RankPartId;
  points: number;
  /** Shown under "Why here". */
  reason: string;
  /** The same reason for the UI to format. */
  code: RankReason;
}

/** What a person follows. Kept per user on the PC, never in the project file. */
export interface Subscription {
  zones: "all" | string[];
  disciplines: "all" | string[];
}

export interface RankContext {
  /** ISO date-time of "now". */
  now: string;
  /** The user's local date `YYYY-MM-DD`; defaults to the date part of `now`. */
  today?: string;
  zones?: ZoneIndex;
  subscription?: Subscription;
  dependencyOrder?: readonly string[];
  /** A milestone counts when it is this many days away or fewer. Default 14. */
  milestoneDays?: number;
  /** A decision counts as fresh this many hours. Default 24. */
  decisionHours?: number;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function duePart(card: TaskCard, today: string): RankPart | undefined {
  if (!card.due) return undefined;
  const d = daysBetween(today, card.due.date);
  const from = card.due.from ? ` (${card.due.from})` : "";
  const date = card.due.date;
  const src = card.due.from ? { from: card.due.from } : {};
  if (d < 0) return { part: "due", points: RANK_POINTS.dueOverdue, reason: `Overdue by ${plural(-d, "day")}${from}`, code: { code: "overdue", days: -d, ...src } };
  if (d === 0) return { part: "due", points: RANK_POINTS.dueToday, reason: `Due today${from}`, code: { code: "dueToday", ...src } };
  if (d <= 6) return { part: "due", points: RANK_POINTS.dueThisWeek, reason: `Due ${d === 1 ? "tomorrow" : weekday(date)}${from}`, code: { code: d === 1 ? "dueTomorrow" : "dueWeekday", date, ...src } };
  return { part: "due", points: RANK_POINTS.dueLater, reason: `Due ${date}${from}`, code: { code: "dueDate", date, ...src } };
}

function milestonePart(card: Card, ctx: RankContext, today: string): RankPart | undefined {
  const zone = card.zone?.value;
  const index = ctx.zones;
  if (!zone || !index) return undefined;
  const max = ctx.milestoneDays ?? 14;
  const near = index.zones.milestones
    .filter((m) => m.zones.some((z) => isWithinZone(index, zone, z)))
    .map((m) => ({ m, d: daysBetween(today, m.date) }))
    .filter((x) => x.d >= 0 && x.d <= max)
    .sort((a, b) => a.d - b.d || (a.m.id < b.m.id ? -1 : 1))[0];
  if (!near) return undefined;
  const when = near.d === 0 ? "today" : `in ${plural(near.d, "day")}`;
  return { part: "milestone", points: RANK_POINTS.milestone, reason: `Milestone ${near.m.name} ${when}`, code: { code: "milestone", name: near.m.name, days: near.d } };
}

function blockerPart(card: TaskCard): RankPart | undefined {
  const b = (card.blocks ?? []).find((x) => x.kind !== "issue" || x.priority === "high" || x.priority === "critical");
  if (!b) return undefined;
  // The Core writes an issue's label in English (assistant/cards.ts): take the title out so the UI can say the rest.
  const title = b.kind === "issue" ? /^the (?:critical|high-priority) issue (.+)$/s.exec(b.label)?.[1] : undefined;
  const code: RankReason = title ? { code: "blocksIssue", title, critical: b.priority === "critical" } : { code: "blocks", label: b.label };
  return { part: "blocker", points: RANK_POINTS.blocker, reason: `Blocks ${b.label}`, code };
}

function dependencyPart(card: Card, ctx: RankContext): RankPart | undefined {
  const d = card.discipline?.value;
  if (!d) return undefined;
  const order = ctx.dependencyOrder ?? DEFAULT_DEPENDENCY_ORDER;
  const i = order.findIndex((g) => isInDiscipline(d, g));
  if (i < 0) return undefined;
  const points = (order.length - 1 - i) * RANK_POINTS.dependencyStep;
  if (points <= 0) return undefined;
  return { part: "dependency", points, reason: `${disciplineLabel(order[i] ?? d)} goes first (${order.map(disciplineLabel).join(" → ")})`, code: { code: "dependency", first: order[i] ?? d, order: [...order] } };
}

function myZonesPart(card: Card, ctx: RankContext): RankPart | undefined {
  const sub = ctx.subscription;
  if (!sub) return undefined;
  const zone = card.zone?.value;
  const disc = card.discipline?.value;
  const zoneOk = sub.zones === "all" ? true : zone && ctx.zones ? sub.zones.some((z) => isWithinZone(ctx.zones as ZoneIndex, zone, z)) : zone ? sub.zones.includes(zone) : undefined;
  const discOk = sub.disciplines === "all" ? true : disc ? sub.disciplines.some((g) => isInDiscipline(disc, g)) : undefined;
  if (zoneOk === false || discOk === false) return { part: "myZones", points: RANK_POINTS.notMyZones, reason: "Outside your zones", code: { code: "outsideZones" } };
  if (zoneOk === undefined && discOk === undefined) return undefined;
  if (sub.zones === "all" && sub.disciplines === "all") return undefined;
  const where = [zone ? (ctx.zones ? zoneLabel(ctx.zones, zone) : zone) : "", disc ? disciplineLabel(disc) : ""].filter(Boolean).join(" · ");
  return { part: "myZones", points: RANK_POINTS.myZones, reason: where ? `In your zones (${where})` : "In your zones", code: { code: "inZones", ...(where ? { where } : {}) } };
}

function decisionPart(card: Card, ctx: RankContext): RankPart | undefined {
  const now = Date.parse(ctx.now);
  const window = (ctx.decisionHours ?? 24) * 3_600_000;
  const fresh = card.timeline
    .filter((t) => t.kind === "decision")
    .map((t) => ({ t, age: now - Date.parse(t.time) }))
    .filter((x) => x.age >= 0 && x.age <= window)
    .sort((a, b) => a.age - b.age)[0];
  if (!fresh) return undefined;
  const h = Math.floor(fresh.age / 3_600_000);
  const ago = h < 1 ? "less than an hour ago" : `${plural(h, "hour")} ago`;
  return { part: "decision", points: RANK_POINTS.decision, reason: `New decision${fresh.t.author ? ` from ${fresh.t.author}` : ""}, ${ago}`, code: { code: "decision", hours: h, ...(fresh.t.author ? { author: fresh.t.author } : {}) } };
}

function evidencePart(card: TaskCard): RankPart | undefined {
  const e = (card.evidence ?? []).find((x) => x.failing);
  if (!e) return undefined;
  return { part: "evidence", points: RANK_POINTS.evidence, reason: `Model check fails: ${e.label}`, code: { code: "evidence", label: e.label } };
}

function followUpPart(card: TaskCard, today: string): RankPart | undefined {
  const a = card.assignee;
  if (!a?.followUp || a.followUp > today) return undefined;
  return { part: "followUp", points: RANK_POINTS.followUp, reason: `Follow up with ${a.name}`, code: { code: "followUp", name: a.name } };
}

/** The named parts of one card's rank. Parts that do not apply are left out. */
export function rankParts(card: Card, ctx: RankContext): RankPart[] {
  const today = ctx.today ?? ctx.now.slice(0, 10);
  const task = card.kind === "task" ? card : undefined;
  const parts = [
    task && duePart(task, today),
    milestonePart(card, ctx, today),
    task && blockerPart(task),
    dependencyPart(card, ctx),
    task?.critical ? { part: "critical" as const, points: RANK_POINTS.critical, reason: "On the critical path (schedule hint)", code: { code: "critical" as const } } : undefined,
    myZonesPart(card, ctx),
    decisionPart(card, ctx),
    task && evidencePart(task),
    task && followUpPart(task, today),
  ];
  return parts.filter((p): p is RankPart => !!p);
}

export interface RankResult {
  score: number;
  parts: RankPart[];
  /** Reasons, the weightiest first: the "Why here" line. */
  why: string[];
  /** `why` as codes, in the same order. */
  codes: RankReason[];
}

export function rankCard(card: Card, ctx: RankContext): RankResult {
  const parts = rankParts(card, ctx);
  const score = parts.reduce((s, p) => s + p.points, 0);
  const sorted = [...parts].sort((a, b) => Math.abs(b.points) - Math.abs(a.points) || RANK_PARTS.indexOf(a.part) - RANK_PARTS.indexOf(b.part));
  return { score, parts, why: sorted.map((p) => p.reason), codes: sorted.map((p) => p.code) };
}

/** "Due Thursday · Blocks coordination meeting · STR goes first (…)". */
export function whyHere(result: Pick<RankResult, "why">): string {
  return result.why.join(" · ");
}

/**
 * Today's order. Open cards before closed ones; snoozed ones after the other open ones; then pinned; then the user's manual order; then
 * score; then the due date (earlier first); then id. Returns new cards with `rank`, `rankWhy` and `rankCodes` set.
 */
export function rankCards<C extends Card>(cards: readonly C[], ctx: RankContext): C[] {
  const ranked = cards.map((c) => {
    const r = rankCard(c, ctx);
    return { card: { ...c, rank: r.score, rankWhy: r.why, rankCodes: r.codes } as C, score: r.score };
  });
  const due = (c: Card) => (c.kind === "task" && c.due ? c.due.date : "9999-12-31");
  // A snoozed card (BA33) goes after the open ones until its snooze ends.
  const now = Date.parse(ctx.now);
  const asleep = (c: Card) => c.kind === "task" && !!c.snoozedUntil && Date.parse(c.snoozedUntil) > now;
  ranked.sort((a, b) => {
    const x = a.card;
    const y = b.card;
    return (
      Number(isOpen(y)) - Number(isOpen(x)) ||
      Number(asleep(x)) - Number(asleep(y)) ||
      Number(!!y.pinned) - Number(!!x.pinned) ||
      (x.manualOrder ?? Number.POSITIVE_INFINITY) - (y.manualOrder ?? Number.POSITIVE_INFINITY) ||
      b.score - a.score ||
      (due(x) < due(y) ? -1 : due(x) > due(y) ? 1 : 0) ||
      (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)
    );
  });
  return ranked.map((r) => r.card);
}
