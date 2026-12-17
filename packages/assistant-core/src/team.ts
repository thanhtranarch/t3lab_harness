/**
 * Team view and assign from chat (roadmap/ab-bim-assistant.md AB.2.7, cards BA37 and BA38). Pure.
 *
 * Team view: one lane per person with open, in progress, needs reply and overdue counts and the next
 * due item. Workload only: lanes are in name order, never ranked, and there are no speed or
 * productivity numbers. "Waiting on": tasks I gave that are not accepted, were declined or are late.
 *
 * Assign from chat: "@Minh re-route the duct at L12 grid C–D by Fri, check RFI-031" → a preview
 * (assignee, title, zone, discipline, due date, ids). Nothing is created until the user taps Assign,
 * and nothing is sent: a Teams or mail message is a draft the user sends, Zalo is "Copy".
 */
import type { Card, TaskCard } from "./cards.js";
import { isOpen } from "./cards.js";
import { hintsFromText } from "./hints.js";
import { dueFromText } from "./taskBasics.js";
import { fold } from "./text.js";
import { isInDiscipline, isWithinZone, type ZoneIndex } from "./zones.js";

// ------------------------------------------------------------------ Team view (BA37)

export interface TeamLane {
  person: string;
  open: number;
  inProgress: number;
  needsReply: number;
  overdue: number;
  next?: { id: string; title: string; due: string };
  cardIds: string[];
}

export interface TeamFilter {
  zone?: string;
  discipline?: string;
  zones?: ZoneIndex;
}

/** The person a task is for: its assignee, else the name a source suggested. */
export function personOf(c: TaskCard): string | undefined {
  return c.assignee?.name ?? c.suggestedFor;
}

/** True when a card is in the zone (or under it) and the discipline (or under it) of the filter. */
export function inFilter(c: Card, f: TeamFilter): boolean {
  if (f.zone) {
    const z = c.zone?.value;
    if (!z) return false;
    if (z !== f.zone && !(f.zones && isWithinZone(f.zones, z, f.zone))) return false;
  }
  if (f.discipline) {
    const d = c.discipline?.value;
    if (!d || !isInDiscipline(d, f.discipline)) return false;
  }
  return true;
}

/** A task waits on a reply when its newest line is a question. */
export function needsReply(c: TaskCard): boolean {
  const last = [...c.timeline].sort((a, b) => a.time.localeCompare(b.time)).at(-1);
  return last?.kind === "question";
}

const byName = (a: string, b: string) => fold(a).localeCompare(fold(b)) || a.localeCompare(b);

/** One lane per person who has open tasks, in name order (workload, not a ranking). */
export function teamLanes(cards: readonly Card[], o: { today: string } & TeamFilter): TeamLane[] {
  const lanes = new Map<string, TeamLane>();
  for (const c of cards) {
    if (c.kind !== "task" || !isOpen(c) || !inFilter(c, o)) continue;
    const name = personOf(c);
    if (!name) continue;
    const key = fold(name);
    let lane = lanes.get(key);
    if (!lane) lanes.set(key, (lane = { person: name, open: 0, inProgress: 0, needsReply: 0, overdue: 0, cardIds: [] }));
    lane.open++;
    if (c.state === "in_progress") lane.inProgress++;
    if (needsReply(c)) lane.needsReply++;
    if (c.due && c.due.date < o.today) lane.overdue++;
    if (c.due && (!lane.next || c.due.date < lane.next.due)) lane.next = { id: c.id, title: c.title, due: c.due.date };
    lane.cardIds.push(c.id);
  }
  return [...lanes.values()].sort((a, b) => byName(a.person, b.person));
}

export type WaitingWhy = "not_accepted" | "declined" | "overdue" | "follow_up";

export interface WaitingItem {
  cardId: string;
  title: string;
  person: string;
  why: WaitingWhy;
  reason?: string;
  due?: string;
  nudgedAt?: string;
}

/** Tasks I gave (`by` is me, or any assigned task when `me` is not known) that wait on someone. */
export function waitingOn(cards: readonly Card[], o: { today: string; me?: string } & TeamFilter): WaitingItem[] {
  const out: WaitingItem[] = [];
  for (const c of cards) {
    if (c.kind !== "task" || !isOpen(c) || !c.assignee || !inFilter(c, o)) continue;
    const a = c.assignee;
    if (o.me && a.by && fold(a.by) !== fold(o.me)) continue;
    if (o.me && fold(a.name) === fold(o.me)) continue;
    const why: WaitingWhy | undefined =
      a.ack === "declined" ? "declined"
      : c.due && c.due.date < o.today ? "overdue"
      : a.ack === "sent" ? "not_accepted"
      : a.followUp && a.followUp <= o.today ? "follow_up"
      : undefined;
    if (!why) continue;
    out.push({ cardId: c.id, title: c.title, person: a.name, why, ...(a.reason ? { reason: a.reason } : {}), ...(c.due ? { due: c.due.date } : {}), ...(a.nudgedAt ? { nudgedAt: a.nudgedAt } : {}) });
  }
  const order: Record<WaitingWhy, number> = { declined: 0, overdue: 1, not_accepted: 2, follow_up: 3 };
  return out.sort((a, b) => order[a.why] - order[b.why] || byName(a.person, b.person) || a.cardId.localeCompare(b.cardId));
}

// ------------------------------------------------------------------ Assign from chat (BA38)

export interface AssignPreview {
  assignee: string;
  /** True when the name matches a known person (case and accents ignored). */
  known: boolean;
  title: string;
  due?: string;
  zone?: string;
  discipline?: string;
  /** A work package named in the text (façade, bathroom pods). */
  package?: string;
  /** Ids found in the text: RFI-031, sheet M-12-101, grid C–D. */
  refs: string[];
}

const ID_RE = /\b(?:RFI|NCR|SI|TQ|CR|VO|SUB)[- ]?\d{1,4}\b|\b[A-Z]{1,3}-\d{2,3}-\d{2,4}\b/gi;
const GRID_RE = /\bgrid\s+([A-Z]{1,2}\d{0,2}\s*[–-]\s*[A-Z]{1,2}\d{0,2}|[A-Z]{1,2}\d{0,2})\b|\btrục\s+([A-Z]{1,2}\d{0,2}\s*[–-]\s*[A-Z]{1,2}\d{0,2}|[A-Z0-9]{1,3})\b/gi;
/** Due phrases removed from the title (the date is kept in `due`). */
const DUE_TAIL_RE = /[,;]?\s*(?:\b(?:by|before|due|until)\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?|\b(?:by|before|due)\s+(?:tomorrow|today|eod|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}-\d{2}-\d{2})|\b(?:tomorrow|today)\b|(?:trước|truoc|hạn|han)\s+(?:thứ|thu)\s*(?:[2-7]|hai|ba|tư|tu|năm|nam|sáu|sau|bảy|bay)|(?:trước|truoc|hạn|han)\s+(?:chủ nhật|ngày mai|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)|\bngày mai\b|\bhôm nay\b)/giu;
/** "@Minh …", "giao cho Minh: …", "nhờ Minh …", "assign to Minh: …". */
const LEAD_RES: RegExp[] = [
  /^\s*@([\p{L}][\p{L}.'-]*(?:\s[\p{Lu}][\p{L}.'-]*)?)[\s,:]+(.+)$/su,
  /^\s*(?:giao cho|nhờ|nho|assign to|for)\s+@?([\p{L}][\p{L}.'-]*(?:\s[\p{Lu}][\p{L}.'-]*)?)\s*[:,-]?\s+(.+)$/isu,
];

/** Picks the longest known name the mention starts with ("@Minh Anh" when Minh Anh is a person). */
function matchPerson(raw: string, rest: string, people: readonly string[]): { name: string; known: boolean; rest: string } {
  const words = `${raw} ${rest}`.split(/\s+/);
  let best: { name: string; used: number } | undefined;
  for (const p of people) {
    const n = p.trim().split(/\s+/).length;
    if (fold(words.slice(0, n).join(" ").replace(/[,:]$/, "")) === fold(p) && (!best || n > best.used)) best = { name: p, used: n };
  }
  if (best) return { name: best.name, known: true, rest: words.slice(best.used).join(" ").replace(/^[,:\s]+/, "") };
  const first = raw.split(/\s+/)[0]!;
  const tail = raw.split(/\s+/).slice(1).join(" ");
  return { name: first, known: false, rest: `${tail} ${rest}`.trim() };
}

/** Reads an "@name task by date" message into a preview, or undefined when no person is named first. */
export function parseAssign(text: string, o: { today: string; people?: readonly string[]; zones?: ZoneIndex }): AssignPreview | undefined {
  const line = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).find(Boolean);
  if (!line) return undefined;
  let m: RegExpMatchArray | null = null;
  for (const re of LEAD_RES) if ((m = line.match(re))) break;
  if (!m) return undefined;
  const who = matchPerson(m[1]!.trim(), m[2]!.trim(), o.people ?? []);
  const body = who.rest;
  if (!body) return undefined;
  const due = dueFromText(body, o.today);
  const hints = hintsFromText(body, o.zones ? { zones: o.zones } : {});
  const refs: string[] = [];
  for (const x of body.matchAll(ID_RE)) refs.push(x[0].toUpperCase().replace(/\s/, "-"));
  for (const x of body.matchAll(GRID_RE)) refs.push(`grid ${(x[1] ?? x[2])!.replace(/\s+/g, "").replace("-", "–").toUpperCase()}`);
  let title = body.replace(DUE_TAIL_RE, "").replace(/\s{2,}/g, " ").replace(/[\s,;.]+$/, "").trim();
  if (!title) title = body;
  title = title.charAt(0).toUpperCase() + title.slice(1);
  const zone = hints.zones[0]?.value;
  return {
    assignee: who.name,
    known: who.known,
    title,
    ...(due ? { due } : {}),
    ...(zone ? { zone } : {}),
    ...(hints.disciplines[0] ? { discipline: hints.disciplines[0].value } : {}),
    ...(hints.packages[0] ? { package: hints.packages[0].value } : {}),
    refs: [...new Set(refs)],
  };
}

/** The message a person sends themselves (Teams, mail or Zalo): a draft, with the task's words only. */
export function assignDraft(p: { assignee: string; title: string; due?: string; refs?: readonly string[]; zoneLabel?: string }, lang: "en" | "vi"): string {
  const where = p.zoneLabel ? ` (${p.zoneLabel})` : "";
  const refs = p.refs?.length ? (lang === "vi" ? ` Tham chiếu: ${p.refs.join(", ")}.` : ` See ${p.refs.join(", ")}.`) : "";
  if (lang === "vi") return `${p.assignee} ơi, nhờ bạn: ${p.title}${where}${p.due ? `, hạn ${p.due}` : ""}.${refs} Bạn nhận việc này nhé?`;
  return `Hi ${p.assignee}, could you take this: ${p.title}${where}${p.due ? `, due ${p.due}` : ""}.${refs} Can you accept it?`;
}

/** A nudge for a task that waits: the in-app reminder text, also usable as a draft. */
export function nudgeDraft(w: Pick<WaitingItem, "person" | "title" | "why" | "due">, lang: "en" | "vi"): string {
  if (lang === "vi") return w.why === "overdue" ? `${w.person} ơi, việc "${w.title}" đã quá hạn${w.due ? ` (${w.due})` : ""}. Bạn cập nhật giúp nhé?` : `${w.person} ơi, bạn xem giúp việc "${w.title}" nhé?`;
  return w.why === "overdue" ? `Hi ${w.person}, "${w.title}" is past its due date${w.due ? ` (${w.due})` : ""}. Could you update it?` : `Hi ${w.person}, could you have a look at "${w.title}"?`;
}
