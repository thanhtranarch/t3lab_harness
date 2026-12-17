/**
 * Monday plan and Friday wrap (roadmap/ab-bim-assistant.md AB.2.8, card BA41). Pure. The numbers come
 * from task events (card history, due dates, assignees), never from a model; every report sentence
 * cites the tasks it uses as [1]..[n]. Both are drafts: the person reads them and sends them.
 */
import type { Card, TaskCard } from "./cards.js";
import { isOpen } from "./cards.js";
import { rankCards } from "./rank.js";
import { calendarStrip, isSnoozed, type CalendarDay, type CalendarMeeting } from "./taskBasics.js";
import { needsReply, personOf, waitingOn, type WaitingItem } from "./team.js";
import { fold, shiftDate } from "./text.js";
import type { Milestone, ZoneIndex } from "./zones.js";

export interface WeekSettings {
  /** Monday plan: weekday and local time (`HH:MM`); off when `on` is false. */
  plan: { day: number; time: string; on: boolean };
  /** Friday wrap. */
  wrap: { day: number; time: string; on: boolean };
}

export const DEFAULT_WEEK_SETTINGS: WeekSettings = { plan: { day: 1, time: "07:30", on: true }, wrap: { day: 5, time: "17:30", on: true } };

/** The Monday of the week of a `YYYY-MM-DD` date. */
export function weekStart(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return shiftDate(date, -((dow + 6) % 7));
}

export interface PlanItem {
  id: string;
  title: string;
  /** One line of why, in plain words built from the card ("due Fri 18", "blocks MEP coordination"). */
  why: string;
}

export interface WeekPlan {
  weekStart: string;
  counts: { open: number; dueThisWeek: number; waitingOn: number; modelChanges: number };
  mustFinish: PlanItem[];
  waiting: WaitingItem[];
  /** Monday to Friday: meetings, milestones and due cards, with a load count (open tasks due that day). */
  days: (CalendarDay & { load: number })[];
  /** Suggested order, with the rank's weightiest reason. */
  order: PlanItem[];
}

const tasks = (cards: readonly Card[]) => cards.filter((c): c is TaskCard => c.kind === "task");

function whyMust(c: TaskCard, end: string): string | undefined {
  const block = c.blocks?.[0];
  if (block) return `blocks ${block.label}`;
  if (c.critical) return "critical";
  if (c.due && c.due.date <= end) return `due ${c.due.date}`;
  return undefined;
}

/** The Monday plan of the week of `today`. `modelChanges`: model signals since last Friday (the caller counts them). */
export function mondayPlan(cards: readonly Card[], o: { now: string; today: string; me?: string; meetings?: readonly CalendarMeeting[]; milestones?: readonly Milestone[]; zones?: ZoneIndex; modelChanges?: number }): WeekPlan {
  const start = weekStart(o.today);
  const end = shiftDate(start, 4);
  const open = tasks(cards).filter((c) => isOpen(c) && c.state !== "proposed");
  const must: PlanItem[] = [];
  for (const c of open) {
    const why = whyMust(c, end);
    if (why) must.push({ id: c.id, title: c.title, why });
  }
  must.sort((a, b) => a.why.localeCompare(b.why) || a.id.localeCompare(b.id));
  const waiting = waitingOn(cards, { today: o.today, ...(o.me ? { me: o.me } : {}) });
  const strip = calendarStrip({ today: start, days: 5, cards: open, meetings: o.meetings ?? [], ...(o.milestones ? { milestones: o.milestones } : {}), ...(o.zones ? { zones: o.zones } : {}) });
  const days = [0, 1, 2, 3, 4].map((i) => {
    const date = shiftDate(start, i);
    return { date, items: strip.find((d) => d.date === date)?.items ?? [], load: open.filter((c) => c.due?.date === date).length };
  });
  const order = rankCards(open.filter((c) => !isSnoozed(c, o.now)), { now: o.now }).slice(0, 10).map((c) => ({ id: c.id, title: c.title, why: c.rankWhy?.[0] ?? "" }));
  return {
    weekStart: start,
    counts: { open: open.length, dueThisWeek: open.filter((c) => c.due && c.due.date >= start && c.due.date <= end).length, waitingOn: waiting.length, modelChanges: o.modelChanges ?? 0 },
    mustFinish: must,
    waiting,
    days,
    order,
  };
}

export type MoveWhy = "snoozed" | "declined" | "waiting_reply" | "blocked" | "no_reason";

export interface WeekWrap {
  weekStart: string;
  counts: { planned: number; doneOfPlanned: number; done: number; moved: number; newTasks: number; newRfis: number };
  /** Monday to Friday. */
  doneByDay: { date: string; count: number }[];
  /** Workload only, in name order: no scores. */
  doneByPerson: { person: string; count: number }[];
  moves: (PlanItem & { reason: MoveWhy })[];
  /** New tasks by source family (outlook, teams, folder, manual…). */
  newBySource: { source: string; count: number }[];
  report: { sentences: { text: string; cites: number[] }[]; sources: { n: number; id: string; title: string }[] };
}

/** When a task was finished: the last "done" in its history. */
const doneAt = (c: TaskCard) => [...c.history].reverse().find((h) => h.to === "done")?.at;

/** The Friday wrap of the week of `today`. `dayOf` turns an ISO time into the local date (default: its UTC date). */
export function fridayWrap(cards: readonly Card[], o: { now: string; today: string; lang?: "en" | "vi"; dayOf?: (iso: string) => string }): WeekWrap {
  const dayOf = o.dayOf ?? ((iso: string) => iso.slice(0, 10));
  const start = weekStart(o.today);
  const end = shiftDate(start, 4);
  const all = tasks(cards);
  const inWeek = (iso?: string) => !!iso && dayOf(iso) >= start && dayOf(iso) <= shiftDate(start, 6);
  const planned = all.filter((c) => dayOf(c.createdAt) < start && c.due && c.due.date >= start && c.due.date <= end && c.state !== "dismissed");
  const done = all.filter((c) => c.state === "done" && inWeek(doneAt(c)));
  const doneIds = new Set(done.map((c) => c.id));
  const doneByDay = [0, 1, 2, 3, 4].map((i) => {
    const date = shiftDate(start, i);
    return { date, count: done.filter((c) => dayOf(doneAt(c)!) === date).length };
  });
  const people = new Map<string, { person: string; count: number }>();
  for (const c of done) {
    const p = personOf(c) ?? "";
    if (!p) continue;
    const k = fold(p);
    const row = people.get(k) ?? { person: p, count: 0 };
    row.count++;
    people.set(k, row);
  }
  const moves = all
    .filter((c) => isOpen(c) && c.due && c.due.date <= end && c.due.date >= start)
    .map((c) => {
      const reason: MoveWhy = c.assignee?.ack === "declined" ? "declined" : isSnoozed(c, o.now) ? "snoozed" : c.blocks?.length ? "blocked" : needsReply(c) ? "waiting_reply" : "no_reason";
      return { id: c.id, title: c.title, why: c.blocks?.[0]?.label ?? c.assignee?.reason ?? "", reason };
    });
  const fresh = all.filter((c) => inWeek(c.createdAt));
  const bySource = new Map<string, number>();
  for (const c of fresh) {
    const s = c.timeline[0]?.source ?? "manual";
    bySource.set(s, (bySource.get(s) ?? 0) + 1);
  }
  const counts = {
    planned: planned.length,
    doneOfPlanned: planned.filter((c) => doneIds.has(c.id)).length,
    done: done.length,
    moved: moves.length,
    newTasks: fresh.length,
    newRfis: fresh.filter((c) => /\bRFI\b/i.test(c.title)).length,
  };
  // Report: numbered sources, every sentence cites at least one.
  const sources: { n: number; id: string; title: string }[] = [];
  const cite = (c: { id: string; title: string }) => {
    let s = sources.find((x) => x.id === c.id);
    if (!s) sources.push((s = { n: sources.length + 1, id: c.id, title: c.title }));
    return s.n;
  };
  const vi = o.lang === "vi";
  const sentences: { text: string; cites: number[] }[] = [];
  if (done.length) {
    const top = done.slice(0, 5);
    sentences.push({ text: vi ? `Tuần này xong ${done.length} việc, trong đó ${counts.doneOfPlanned}/${counts.planned} việc theo kế hoạch.` : `This week ${done.length} tasks were done, ${counts.doneOfPlanned} of ${counts.planned} planned.`, cites: top.map(cite) });
  }
  for (const m of moves.slice(0, 5)) {
    const r = vi
      ? { snoozed: "đã hoãn", declined: "người nhận từ chối", waiting_reply: "đang chờ trả lời", blocked: `bị chặn bởi ${m.why}`, no_reason: "chưa có lý do" }[m.reason]
      : { snoozed: "snoozed", declined: "declined by the assignee", waiting_reply: "waiting on a reply", blocked: `blocked by ${m.why}`, no_reason: "no reason given" }[m.reason];
    sentences.push({ text: vi ? `Chuyển sang tuần sau: ${m.title} (${r}).` : `Moves to next week: ${m.title} (${r}).`, cites: [cite(m)] });
  }
  if (fresh.length) {
    const list = [...bySource.entries()].map(([s, n]) => `${s} ${n}`).join(", ");
    sentences.push({ text: vi ? `${fresh.length} việc mới (${list}).` : `${fresh.length} new tasks (${list}).`, cites: fresh.slice(0, 5).map(cite) });
  }
  return {
    weekStart: start,
    counts,
    doneByDay,
    doneByPerson: [...people.values()].sort((a, b) => fold(a.person).localeCompare(fold(b.person))),
    moves,
    newBySource: [...bySource.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count || a.source.localeCompare(b.source)),
    report: { sentences, sources },
  };
}

/** The report as text to copy into Teams or a mail draft: sentences with [n] and the numbered sources. */
export function wrapReportText(w: WeekWrap, lang: "en" | "vi"): string {
  const lines = w.report.sentences.map((s) => `${s.text} ${s.cites.map((n) => `[${n}]`).join("")}`);
  const src = w.report.sources.map((s) => `[${s.n}] ${s.title}`);
  return [lang === "vi" ? `Tổng kết tuần ${w.weekStart}` : `Weekly wrap, week of ${w.weekStart}`, "", ...lines, "", ...src].join("\n");
}

/** The plan as text to copy (a Teams post draft). */
export function planText(p: WeekPlan, lang: "en" | "vi"): string {
  const vi = lang === "vi";
  const head = vi
    ? `Kế hoạch tuần ${p.weekStart}: ${p.counts.open} việc mở, ${p.counts.dueThisWeek} đến hạn tuần này, ${p.counts.waitingOn} chờ người khác.`
    : `Plan for the week of ${p.weekStart}: ${p.counts.open} open, ${p.counts.dueThisWeek} due this week, ${p.counts.waitingOn} waiting on others.`;
  const must = p.mustFinish.map((m) => `- ${m.title} (${m.why})`);
  return [head, "", vi ? "Phải xong tuần này:" : "Must finish this week:", ...must].join("\n");
}
