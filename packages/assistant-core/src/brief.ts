/**
 * The daily brief, the weekly zone digest and quiet hours (roadmap/ab-bim-assistant.md AB.8 and
 * AB.2.10, cards BA17 and BA44). Pure: the caller passes the clock. A push carries counts only,
 * never a title or any project text; the phone fetches the titles after it wakes.
 */
import type { Card, TaskCard } from "./cards.js";
import { isOpen } from "./cards.js";
import { daysBetween } from "./text.js";
import { isSnoozed } from "./taskBasics.js";
import { zoneLabel, type ZoneIndex } from "./zones.js";

export interface BriefSettings {
  /** The brief's local time, `HH:MM`. */
  time: string;
  /** Days of the week it comes (0 Sunday … 6 Saturday). */
  days: number[];
  /** No push between these local times (`HH:MM`; the end may be the next morning). */
  quietStart: string;
  quietEnd: string;
  /** The weekday of the weekly zone digest. */
  digestDay: number;
  /** Send the brief and instant pushes to paired phones (off until the user turns it on). */
  push: boolean;
}

export const DEFAULT_BRIEF_SETTINGS: BriefSettings = { time: "07:15", days: [1, 2, 3, 4, 5], quietStart: "20:00", quietEnd: "07:00", digestDay: 1, push: false };

export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const localMinutes = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** True inside the quiet hours (local time of `now`). Equal start and end: no quiet hours. */
export function inQuietHours(now: Date, s: Pick<BriefSettings, "quietStart" | "quietEnd">): boolean {
  const a = minutes(s.quietStart);
  const b = minutes(s.quietEnd);
  const m = localMinutes(now);
  if (a === b) return false;
  return a < b ? m >= a && m < b : m >= a || m < b;
}

/** The brief is due: a brief day, at or after its time, not made yet on this local date. Quiet hours hold back its push, not the brief (the caller checks inQuietHours). */
export function briefDue(now: Date, today: string, lastSentDate: string | undefined, s: Pick<BriefSettings, "time" | "days">): boolean {
  if (!s.days.includes(now.getDay())) return false;
  if (lastSentDate === today) return false;
  const m = localMinutes(now);
  const at = minutes(s.time);
  // Only within two hours of the time: a PC that wakes at noon does not push a morning brief.
  return m >= at && m < at + 120;
}

export interface BriefItem {
  id: string;
  projectId: string | null;
  title: string;
  why: string;
}

export interface Brief {
  date: string;
  counts: { needsYou: number; dueToday: number; overdue: number; decisions: number; followUps: number; snoozed: number };
  /** The first three cards that need you, with one line of why. */
  top: BriefItem[];
}

/** A card needs you: an open task, not snoozed, overdue or due today, a fresh decision, a follow-up day, a blocker, or still to accept. */
function needs(c: TaskCard, today: string): string | undefined {
  if (c.due && daysBetween(today, c.due.date) < 0) return "overdue";
  if (c.due?.date === today) return "dueToday";
  if (c.assignee?.followUp && c.assignee.followUp <= today) return "followUp";
  if (c.blocks?.length) return "blocker";
  if (c.state === "proposed") return "proposed";
  return undefined;
}

/** The morning brief from cards already in Today's order (rank first). */
export function buildBrief(cards: readonly Card[], o: { now: string; today: string; decisionHours?: number }): Brief {
  const now = Date.parse(o.now);
  const window = (o.decisionHours ?? 24) * 3_600_000;
  const tasks = cards.filter((c): c is TaskCard => c.kind === "task" && isOpen(c));
  const awake = tasks.filter((c) => !isSnoozed(c, o.now));
  const counts = { needsYou: 0, dueToday: 0, overdue: 0, decisions: 0, followUps: 0, snoozed: tasks.length - awake.length };
  const top: BriefItem[] = [];
  for (const c of awake) {
    const why = needs(c, o.today);
    const decided = c.timeline.some((t) => t.kind === "decision" && now - Date.parse(t.time) <= window && now >= Date.parse(t.time));
    if (why === "overdue") counts.overdue++;
    if (why === "dueToday") counts.dueToday++;
    if (why === "followUp") counts.followUps++;
    if (decided) counts.decisions++;
    if (why || decided) {
      counts.needsYou++;
      if (top.length < 3) top.push({ id: c.id, projectId: c.projectId, title: c.title, why: c.rankWhy?.[0] ?? (decided ? "New decision" : "Needs you") });
    }
  }
  return { date: o.today, counts, top };
}

/** What a push carries: counts and a kind. No title, no zone name, no project text (AB.8). */
export interface PushPayload {
  kind: "brief" | "card";
  counts: { needsYou: number; dueToday: number; overdue: number };
  /** The phone's language for its own notification text. */
  lang: "en" | "vi";
}

export function briefPush(b: Brief, lang: "en" | "vi"): PushPayload {
  return { kind: "brief", counts: { needsYou: b.counts.needsYou, dueToday: b.counts.dueToday, overdue: b.counts.overdue }, lang };
}

/** An instant push only for a card due today, a decision on my task or a blocker (AB.2.10); once per card per day. */
export function instantPushWorthy(c: Card, o: { now: string; today: string }): boolean {
  if (c.kind !== "task" || !isOpen(c) || isSnoozed(c, o.now)) return false;
  if (c.due?.date === o.today) return true;
  if (c.blocks?.length) return true;
  const now = Date.parse(o.now);
  return c.timeline.some((t) => t.kind === "decision" && now - Date.parse(t.time) <= 3_600_000 && now >= Date.parse(t.time));
}

/** The plain text of a brief for "Listen" (the phone's own speech) and the desktop. Counts and titles; no links. */
export function briefText(b: Brief, lang: "en" | "vi"): string {
  const n = b.counts.needsYou;
  const head = lang === "vi"
    ? n ? `Chào buổi sáng. Hôm nay có ${n} việc cần bạn.` : "Chào buổi sáng. Hôm nay không có việc gì gấp."
    : n ? `Good morning. ${n} ${n === 1 ? "task needs" : "tasks need"} you today.` : "Good morning. Nothing urgent today.";
  const lines = b.top.map((t, i) => `${i + 1}. ${t.title}. ${t.why}.`);
  return [head, ...lines].join(" ");
}

export interface DigestRow {
  zoneId: string | null;
  label: string;
  open: number;
  overdue: number;
  /** Closed (done) in the last 7 days. */
  done: number;
  /** New in the last 7 days. */
  added: number;
}

/** The weekly zone digest: per zone, open, overdue, done and new tasks of the last 7 days. Zones with nothing are left out. */
export function zoneDigest(cards: readonly Card[], o: { now: string; today: string; zones?: ZoneIndex }): DigestRow[] {
  const since = Date.parse(o.now) - 7 * 86_400_000;
  const rows = new Map<string, DigestRow>();
  for (const c of cards) {
    if (c.kind !== "task") continue;
    const z = c.zone?.value ?? null;
    const key = z ?? "";
    const r = rows.get(key) ?? { zoneId: z, label: z ? (o.zones ? zoneLabel(o.zones, z) : z) : "Unsorted", open: 0, overdue: 0, done: 0, added: 0 };
    if (isOpen(c)) {
      r.open++;
      if (c.due && daysBetween(o.today, c.due.date) < 0) r.overdue++;
    }
    if (c.state === "done" && c.history.some((h) => h.to === "done" && Date.parse(h.at) >= since)) r.done++;
    if (Date.parse(c.createdAt) >= since) r.added++;
    rows.set(key, r);
  }
  return [...rows.values()].filter((r) => r.open || r.done || r.added).sort((a, b) => Number(a.zoneId === null) - Number(b.zoneId === null) || b.open - a.open || (a.label < b.label ? -1 : 1));
}
