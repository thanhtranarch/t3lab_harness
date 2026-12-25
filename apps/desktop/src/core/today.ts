/**
 * Today (roadmap/ab-bim-assistant.md AB.10, card BA08): what the view does with the Core's cards,
 * pure so the tests need no Core. The Core already sorts the cards (AB.7: pinned, manual order, then
 * the rank with "Why here"); this file only splits them into tabs, filters them by zone and
 * discipline, groups them by zone and says which buttons a card's state allows.
 *
 * Card text (titles, summaries, timeline lines) comes from mail, chat and files: it is shown as
 * data and never interpreted.
 */
import type { AssistantCard, AssistantCardAction, AssistantCardState, AssistantTaskCard, AssistantZone } from "@t3lab/protocol";

export type TodayTab = "tasks" | "updates" | "closed";
export const TODAY_TABS: readonly TodayTab[] = ["tasks", "updates", "closed"];

/** The zone filter of the sidebar: every zone, the cards with no zone, or one zone (and the zones inside it). */
export const ALL_ZONES = "all";
export const UNSORTED = "unsorted";
export type ZoneFilter = string;

export const isTask = (c: AssistantCard): c is AssistantTaskCard => c.kind === "task";

/** Open: a task not done or dismissed, an update not read (the Core's isOpen). */
export function isOpenCard(c: AssistantCard): boolean {
  return isTask(c) ? c.state !== "done" && c.state !== "dismissed" : !c.read;
}

export function tabOf(c: AssistantCard): TodayTab {
  if (!isOpenCard(c)) return "closed";
  return isTask(c) ? "tasks" : "updates";
}

/** Per state, the actions a task card allows (assistant-core CARD_TRANSITIONS), in button order. */
export const ACTIONS_BY_STATE: Record<AssistantCardState, readonly AssistantCardAction[]> = {
  proposed: ["start", "accept", "dismiss"],
  accepted: ["start", "done", "dismiss"],
  in_progress: ["done", "dismiss"],
  done: ["reopen"],
  dismissed: ["reopen"],
};

export const canDo = (c: AssistantTaskCard, a: AssistantCardAction): boolean => ACTIONS_BY_STATE[c.state].includes(a);

/** Start task opens a draft from every open state; only proposed and accepted cards change state with it. */
export const canStart = (c: AssistantTaskCard): boolean => isOpenCard(c);

/** The discipline group a filter works on: `mep-fp` is in `mep`. */
export function disciplineGroup(id: string): string {
  const i = id.indexOf("-");
  return i > 0 ? id.slice(0, i) : id;
}

/** The code shown on the discipline tag: `mep-fp` → MEP-FP, `fitout` → Fit-out. */
export function disciplineCode(id: string): string {
  return id === "fitout" ? "Fit-out" : id.toUpperCase();
}

/** Zones by id, with the cards' zones the tree does not know added at the top level (named by their id). */
export function zoneIndex(zones: readonly AssistantZone[] | undefined, cards: readonly AssistantCard[] = []): Map<string, AssistantZone> {
  const byId = new Map<string, AssistantZone>();
  for (const z of zones ?? []) byId.set(z.id, z);
  for (const c of cards) {
    const id = c.zone?.value;
    if (id && !byId.has(id)) byId.set(id, { id, name: id, depth: 1 });
  }
  return byId;
}

/** True when zone `id` is `ancestor` or lies inside it. */
export function isWithin(byId: ReadonlyMap<string, AssistantZone>, id: string, ancestor: string): boolean {
  let cur: string | undefined = id;
  for (let i = 0; cur && i < 32; i++) {
    if (cur === ancestor) return true;
    cur = byId.get(cur)?.parentId;
  }
  return false;
}

/** "Tower A / L12": the zone and the zones it is in, top first. */
export function zonePath(byId: ReadonlyMap<string, AssistantZone>, id: string): string {
  const names: string[] = [];
  let cur: string | undefined = id;
  for (let i = 0; cur && i < 32; i++) {
    const z = byId.get(cur);
    names.unshift(z?.name ?? cur);
    cur = z?.parentId;
  }
  return names.join(" / ");
}

export interface TodayFilter {
  tab: TodayTab;
  zone: ZoneFilter;
  /** Discipline groups to hide (`str`, `mep` …); "none" hides the cards with no discipline. */
  hidden: ReadonlySet<string>;
}

export const NO_DISCIPLINE = "none";

function zoneOk(c: AssistantCard, zone: ZoneFilter, byId: ReadonlyMap<string, AssistantZone>): boolean {
  if (zone === ALL_ZONES) return true;
  if (zone === UNSORTED) return !c.zone;
  return !!c.zone && isWithin(byId, c.zone.value, zone);
}

function disciplineOk(c: AssistantCard, hidden: ReadonlySet<string>): boolean {
  if (!hidden.size) return true;
  return !hidden.has(c.discipline ? disciplineGroup(c.discipline.value) : NO_DISCIPLINE);
}

/** The cards of a tab after the zone and discipline filters, in the Core's order. */
export function filterCards(cards: readonly AssistantCard[], f: TodayFilter, byId: ReadonlyMap<string, AssistantZone>): AssistantCard[] {
  return cards.filter((c) => tabOf(c) === f.tab && zoneOk(c, f.zone, byId) && disciplineOk(c, f.hidden));
}

export const tabCounts = (cards: readonly AssistantCard[]): Record<TodayTab, number> => {
  const out: Record<TodayTab, number> = { tasks: 0, updates: 0, closed: 0 };
  for (const c of cards) out[tabOf(c)]++;
  return out;
};

/** One row of the zone sidebar: the zone, its depth, and its open cards (the zones inside it included). */
export interface ZoneRow {
  id: string;
  name: string;
  depth: number;
  count: number;
}

/** The sidebar's zone tree in tree order, counting the open cards of the tab in each zone and the zones inside it. */
export function zoneRows(byId: ReadonlyMap<string, AssistantZone>, cards: readonly AssistantCard[]): ZoneRow[] {
  return [...byId.values()].map((z) => ({ id: z.id, name: z.name, depth: z.depth, count: cards.filter((c) => c.zone && isWithin(byId, c.zone.value, z.id)).length }));
}

/** The discipline groups the cards use, in the default dependency order (STR, ARC, MEP, fit-out), then others by name. */
export function disciplineGroups(cards: readonly AssistantCard[]): { id: string; count: number }[] {
  const order = ["str", "arc", "mep", "fitout"];
  const counts = new Map<string, number>();
  for (const c of cards) {
    const g = c.discipline ? disciplineGroup(c.discipline.value) : NO_DISCIPLINE;
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const rank = (g: string) => (g === NO_DISCIPLINE ? 1000 : order.includes(g) ? order.indexOf(g) : 100);
  return [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => rank(a.id) - rank(b.id) || (a.id < b.id ? -1 : 1));
}

export interface CardGroup {
  /** The zone id, or UNSORTED. */
  key: string;
  label: string;
  cards: AssistantCard[];
}

/**
 * The cards grouped by zone (AB.10): a group per zone a card is in, ordered by its first card (so the
 * group with the most urgent card comes first), the cards with no zone last. The Core's order is kept
 * inside a group.
 */
export function groupByZone(cards: readonly AssistantCard[], byId: ReadonlyMap<string, AssistantZone>, unsortedLabel: string): CardGroup[] {
  const groups = new Map<string, CardGroup>();
  for (const c of cards) {
    const key = c.zone?.value ?? UNSORTED;
    let g = groups.get(key);
    if (!g) {
      g = { key, label: key === UNSORTED ? unsortedLabel : zonePath(byId, key), cards: [] };
      groups.set(key, g);
    }
    g.cards.push(c);
  }
  const out = [...groups.values()];
  const unsorted = out.findIndex((g) => g.key === UNSORTED);
  if (unsorted >= 0) out.push(...out.splice(unsorted, 1));
  return out;
}

export type DueState = "overdue" | "today" | "week" | "later";

/** The local calendar date `YYYY-MM-DD` of a moment. */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** How near a due date (`YYYY-MM-DD`) is, from the local date `today`. */
export function dueState(date: string, today: string): DueState {
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  return days <= 6 ? "week" : "later";
}

/** The source names the view translates; others (an MCP server id, a later source) are shown as they are. */
export const KNOWN_SOURCES = ["outlook", "teams-channel", "teams-chat", "zalo", "whatsapp", "folder", "issue", "check", "changeset", "manual", "transcript"] as const;
export type KnownSource = (typeof KNOWN_SOURCES)[number];
export const isKnownSource = (s: string): s is KnownSource => (KNOWN_SOURCES as readonly string[]).includes(s);

/** The sources of a card's timeline, once each, newest first, with the time of their newest line. */
export function cardSources(c: AssistantCard): { source: string; time: string }[] {
  const seen = new Map<string, string>();
  for (const l of c.timeline) if (!seen.has(l.source)) seen.set(l.source, l.time);
  return [...seen].map(([source, time]) => ({ source, time }));
}

/** The disciplines to choose from when the project lists none (assistant-core KNOWN_DISCIPLINES). */
export const DEFAULT_DISCIPLINES = ["arc", "str", "mep", "mep-hvac", "mep-pl", "mep-fp", "mep-el", "mep-elv", "fitout"] as const;

export type MoveDirection = -1 | 1;

/** What `assistant.order` is called with for one card. */
export interface OrderChange {
  id: string;
  pinned?: boolean;
  manualOrder?: number | null;
}

const snoozed = (c: AssistantCard, now: number) => isTask(c) && !!c.snoozedUntil && Date.parse(c.snoozedUntil) > now;

/** The card `id` would swap with: the next one up or down on screen in its zone group, pinned and snoozed alike. */
export function moveTarget(shown: readonly AssistantCard[], id: string, dir: MoveDirection, now = Date.now()): AssistantCard | undefined {
  const card = shown.find((c) => c.id === id);
  if (!card) return undefined;
  const like = shown.filter((c) => c.zone?.value === card.zone?.value && !c.pinned === !card.pinned && snoozed(c, now) === snoozed(card, now));
  return like[like.indexOf(card) + dir];
}

/**
 * The manual order that moves a card one place (TK13). `all` is every open task in the Core's order.
 * The two cards swap places; the cards up to them (and those ordered by hand before) get their place
 * as manual order, so nothing else moves: a manual order wins over the rank (AB.7).
 */
export function moveChanges(all: readonly AssistantCard[], shown: readonly AssistantCard[], id: string, dir: MoveDirection, now = Date.now()): OrderChange[] {
  const target = moveTarget(shown, id, dir, now);
  const list = [...all];
  const a = list.findIndex((c) => c.id === id);
  const b = list.findIndex((c) => c.id === target?.id);
  if (a < 0 || b < 0) return [];
  [list[a], list[b]] = [list[b]!, list[a]!];
  const last = Math.max(a, b);
  return list.flatMap((c, i) => ((i <= last || c.manualOrder !== undefined) && c.manualOrder !== i ? [{ id: c.id, manualOrder: i }] : []));
}

/** "Reset order" of a group: drops the manual order of its cards. */
export const resetChanges = (cards: readonly AssistantCard[]): OrderChange[] => cards.filter((c) => c.manualOrder !== undefined).map((c) => ({ id: c.id, manualOrder: null }));

/** "2 / 3": the ticked steps of a task; undefined while none is ticked. */
export function stepProgress(c: AssistantTaskCard): { done: number; total: number } | undefined {
  const done = c.steps.filter((s) => s.done).length;
  return done ? { done, total: c.steps.length } : undefined;
}

/** A task that went to Done because its source reports it closed (TK15); Reopen undoes it. */
export function closedAtSource(c: AssistantCard): boolean {
  return isTask(c) && c.state === "done" && c.history[c.history.length - 1]?.by === "source";
}

// ------------------------------------------------------------------ Quick filters, search and grouping (TK19)

export const QUICK_FILTERS = ["mine", "overdue", "week", "waiting", "unassigned"] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number];
export interface TaskView {
  query: string;
  quick?: QuickFilter;
  by: "zone" | "due";
}
export const NO_TASK_VIEW: TaskView = { query: "", by: "zone" };

/** Lower case without accents (đ as d), so "cua" finds "cửa". */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d");
/** The same id however it is written: "RFI 31", "rfi031" and "RFI-031" are one. */
const plainIds = (s: string) => plain(s).replace(/\b(rfi|ncr|si|tq|cr|vo|sub)[- ]?0*(\d{1,4})\b/g, "$1-$2");

/** The names this PC's user goes by (team.get `me`): the Windows name, the account and its local part. */
export function myNames(me: { user?: string; account?: { username?: string | undefined } | undefined } | undefined): string[] {
  const username = me?.account?.username;
  return [me?.user, username, username?.split("@")[0]].filter((x): x is string => !!x).map(plain);
}

/** A task card against a quick filter. "Mine": assigned to one of my names. "Waiting on": given to someone else and declined, late, not accepted or due a follow-up. */
export function matchesQuick(c: AssistantCard, quick: QuickFilter, today: string, me: readonly string[] = []): boolean {
  if (!isTask(c)) return false;
  const a = c.assignee;
  const mine = !!a && me.includes(plain(a.name));
  if (quick === "mine") return mine;
  if (quick === "unassigned") return !a;
  if (quick === "waiting") return !!a && !mine && (a.ack === "declined" || a.ack === "sent" || (!!c.due && c.due.date < today) || (!!a.followUp && a.followUp <= today));
  if (!c.due) return false;
  const state = dueState(c.due.date, today);
  return quick === "overdue" ? state === "overdue" : state === "today" || state === "week";
}

/** The search box: every word is in the title or in the card's lines (where ids such as RFI-031 are). */
export function matchesQuery(c: AssistantCard, query: string): boolean {
  const words = plainIds(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = plainIds([c.title, ...c.summary.map((l) => l.text), ...c.timeline.map((l) => l.text), ...c.resources.map((r) => r.label)].join("\n"));
  return words.every((w) => hay.includes(w));
}

export const DUE_GROUPS = ["overdue", "today", "week", "later", "none"] as const;
export type DueGroup = (typeof DUE_GROUPS)[number];

/** Grouped by how near the due date is, the Core's order kept inside a group. */
export function groupByDue(cards: readonly AssistantCard[], today: string, labels: Record<DueGroup, string>): CardGroup[] {
  const of = (c: AssistantCard): DueGroup => (isTask(c) && c.due ? dueState(c.due.date, today) : "none");
  return DUE_GROUPS.map((key) => ({ key, label: labels[key], cards: cards.filter((c) => of(c) === key) })).filter((g) => g.cards.length);
}

/** Today with no project (TK18): a group per project in the order of its first card, the cards with no project last. */
export function groupByProject(cards: readonly AssistantCard[], names: ReadonlyMap<string, string>, noProject: string): CardGroup[] {
  const groups = new Map<string, CardGroup>();
  for (const c of cards) {
    const key = c.projectId ?? "";
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, label: key ? names.get(key) ?? key : noProject, cards: [] }));
    g.cards.push(c);
  }
  return [...groups.values()].sort((a, b) => Number(!a.key) - Number(!b.key));
}
