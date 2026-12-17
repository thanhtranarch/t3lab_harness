/**
 * Task basics (roadmap/ab-bim-assistant.md AB.2.4, card BA33): snooze, assign with a follow-up date,
 * quick add from typed, pasted or dictated text, and the calendar strip of the next 14 days. Pure:
 * the caller passes the clock and the local date, so the same input gives the same answer.
 */
import type { Card, TaskCard } from "./cards.js";
import { isOpen } from "./cards.js";
import { clampText, MAX_EXCERPT, MAX_SIGNAL_TITLE, type SignalKind } from "./signals.js";
import { fold, isIsoDate } from "./text.js";
import { isWithinZone, type Milestone, type ZoneIndex } from "./zones.js";

// ------------------------------------------------------------------ Snooze

export const SNOOZE_PRESETS = ["later_today", "tomorrow", "next_week"] as const;
export type SnoozePreset = (typeof SNOOZE_PRESETS)[number];

/** The hour of the day a snoozed card comes back ("tomorrow" and "next week"). */
export const SNOOZE_MORNING_HOUR = 8;
/** "Later today" is this many hours from now, and not after 20:00 (then it is tomorrow morning). */
export const SNOOZE_LATER_HOURS = 3;

const at = (d: Date, days: number, hour: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour, 0, 0, 0);

/** When a snooze ends, in the local time of `now` (the PC's or the phone's clock). */
export function snoozeUntil(preset: SnoozePreset, now: Date): Date {
  if (preset === "later_today") {
    const later = new Date(now.getTime() + SNOOZE_LATER_HOURS * 3_600_000);
    return later.getDate() === now.getDate() && later.getHours() < 20 ? later : at(now, 1, SNOOZE_MORNING_HOUR);
  }
  if (preset === "tomorrow") return at(now, 1, SNOOZE_MORNING_HOUR);
  // Next Monday morning (a Monday goes to the Monday after).
  const dow = now.getDay();
  const ahead = ((8 - dow) % 7) || 7;
  return at(now, ahead, SNOOZE_MORNING_HOUR);
}

/** The card waits until its snooze ends (an open task only). */
export function isSnoozed(card: Card, now: string): boolean {
  return card.kind === "task" && !!card.snoozedUntil && isOpen(card) && Date.parse(card.snoozedUntil) > Date.parse(now);
}

// ------------------------------------------------------------------ Assign and follow up

export const MAX_ASSIGNEE = 100;

/** A follow-up is due on or before `today` (the card ranks up with "Follow up with …"). */
export function followUpDue(card: TaskCard, today: string): boolean {
  return !!card.assignee?.followUp && isOpen(card) && card.assignee.followUp <= today;
}

/** Names to offer when assigning: earlier assignees first, then people the sources named, without repeats. */
export function peopleToAssign(cards: readonly Card[], authors: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (n: string | undefined) => {
    const name = n?.trim().replace(/\s+/g, " ");
    if (!name || name.length > MAX_ASSIGNEE) return;
    const k = fold(name);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(name);
  };
  for (const c of cards) if (c.kind === "task") add(c.assignee?.name);
  for (const c of cards) if (c.kind === "task") add(c.suggestedFor);
  for (const a of authors) add(a);
  return out.slice(0, 50);
}

// ------------------------------------------------------------------ Quick add

export interface QuickAdd {
  title: string;
  excerpt: string;
  kind: SignalKind;
  due?: string;
}

const WEEKDAYS: [RegExp, number][] = [
  [/\b(?:monday|mon|thu (?:2|hai))\b/, 1],
  [/\b(?:tuesday|tue|thu (?:3|ba))\b/, 2],
  [/\b(?:wednesday|wed|thu (?:4|tu))\b/, 3],
  [/\b(?:thursday|thu (?:5|nam))\b/, 4],
  [/\b(?:friday|fri|thu (?:6|sau))\b/, 5],
  [/\b(?:saturday|sat|thu (?:7|bay))\b/, 6],
  [/\b(?:sunday|sun|chu nhat|cn)\b/, 0],
];

const addDays = (date: string, n: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * A due date written in the text, in English or Vietnamese: today / hôm nay, tomorrow / ngày mai,
 * a weekday (the next one: "thứ 6", "Friday"), `dd/mm` or `dd/mm/yyyy` (day first, as in Vietnam),
 * or `yyyy-mm-dd`. None: undefined.
 */
export function dueFromText(text: string, today: string): string | undefined {
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text)?.[1];
  if (iso && isIsoDate(iso)) return iso;
  const dm = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(text);
  if (dm) {
    const y0 = Number(today.slice(0, 4));
    const y = dm[3] ? (dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3])) : y0;
    const s = `${String(y).padStart(4, "0")}-${dm[2]!.padStart(2, "0")}-${dm[1]!.padStart(2, "0")}`;
    if (isIsoDate(s)) return !dm[3] && s < today ? `${y0 + 1}${s.slice(4)}` : s;
  }
  const f = fold(text);
  if (/\b(?:today|hom nay|trong ngay)\b/.test(f)) return today;
  if (/\b(?:tomorrow|ngay mai)\b/.test(f)) return addDays(today, 1);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  for (const [re, d] of WEEKDAYS) {
    if (!re.test(f)) continue;
    return addDays(today, ((d - dow + 7) % 7) || 7);
  }
  return undefined;
}

/** Typed, dictated or pasted text → the parts of a manual signal. The first line is the title. Empty text: undefined. */
export function parseQuickAdd(text: string, today: string): QuickAdd | undefined {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (!clean) return undefined;
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
  const title = clampText(lines[0]!, MAX_SIGNAL_TITLE);
  const excerpt = clampText(lines.slice(1).join("\n"), MAX_EXCERPT);
  const f = fold(clean);
  const kind: SignalKind = /\?\s*$/.test(lines[0]!) || /\b(?:khong|chua|nao|sao)\s*\?/.test(f) ? "question" : /\b(?:decided|approved|chot|da duyet|quyet dinh)\b/.test(f) ? "decision" : "request";
  const due = dueFromText(clean, today);
  return { title, excerpt, kind, ...(due ? { due } : {}) };
}

// ------------------------------------------------------------------ Calendar strip

export interface CalendarMeeting {
  /** The signal id of the meeting. */
  id: string;
  title: string;
  /** ISO start (UTC). */
  start: string;
  /** The local date of the start. */
  date: string;
  link?: string;
  zone?: string;
}

export interface CalendarItem {
  kind: "meeting" | "milestone" | "due";
  title: string;
  /** ISO start of a meeting. */
  start?: string;
  link?: string;
  /** Open task cards this item needs (cards citing the meeting or due with it, cards in a milestone's zones, cards due that day). */
  cardIds: string[];
}

export interface CalendarDay {
  date: string;
  items: CalendarItem[];
}

export const CALENDAR_DAYS = 14;

/**
 * The next `days` days from `today` (today included), each with its meetings, milestones and the
 * open task cards due that day. A card listed under a meeting or a milestone that day is not listed
 * again as "due". Days with nothing are left out.
 */
export function calendarStrip(o: { today: string; cards: readonly Card[]; meetings: readonly CalendarMeeting[]; milestones?: readonly Milestone[]; zones?: ZoneIndex; days?: number }): CalendarDay[] {
  const days = o.days ?? CALENDAR_DAYS;
  const end = addDays(o.today, days - 1);
  const inRange = (d: string) => d >= o.today && d <= end;
  const tasks = o.cards.filter((c): c is TaskCard => c.kind === "task" && isOpen(c));
  const byDate = new Map<string, CalendarItem[]>();
  const push = (date: string, item: CalendarItem) => {
    const l = byDate.get(date) ?? [];
    l.push(item);
    byDate.set(date, l);
  };
  for (const m of [...o.meetings].filter((x) => inRange(x.date)).sort((a, b) => (a.start < b.start ? -1 : 1))) {
    const ids = tasks.filter((c) => c.signalIds.includes(m.id) || c.due?.signalId === m.id).map((c) => c.id);
    push(m.date, { kind: "meeting", title: m.title, start: m.start, ...(m.link ? { link: m.link } : {}), cardIds: ids });
  }
  for (const ms of (o.milestones ?? []).filter((x) => inRange(x.date))) {
    const ids = tasks
      .filter((c) => c.zone && (ms.zones.length === 0 || ms.zones.some((z) => (o.zones ? isWithinZone(o.zones, c.zone!.value, z) : c.zone!.value === z))))
      .map((c) => c.id);
    push(ms.date, { kind: "milestone", title: ms.name, cardIds: ids });
  }
  for (const c of tasks) {
    const d = c.due?.date;
    if (!d || !inRange(d)) continue;
    const listed = (byDate.get(d) ?? []).some((i) => i.cardIds.includes(c.id));
    if (!listed) push(d, { kind: "due", title: c.title, cardIds: [c.id] });
  }
  return [...byDate.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, items]) => ({ date, items }));
}
