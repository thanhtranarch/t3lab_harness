/**
 * Task cards and updates (AB.6, card BA04): shape, states, transitions and checks. Pure: every
 * function returns a new card and never changes the one it is given.
 *
 * States:
 *
 *   proposed ──accept──► accepted ──start──► in_progress ──done──► done
 *       │  └─────────────start─────────────►    │
 *       └──── dismiss ──────┴────── dismiss ─────┘──► dismissed (with a reason)
 *
 * `start` from `proposed` is allowed: the Start button is on a new card too. `done` from `accepted`
 * is allowed (the work was done elsewhere; or a linked issue closed). `reopen` brings a dismissed
 * card back to `proposed` (a `deadline` or `decision` signal arrived) and a done card back to
 * `in_progress`.
 */
import type { Guess } from "./hints.js";
import { isAllowedLink, type Signal, type SignalKind, type SignalSource } from "./signals.js";
import { isIsoDate, isIsoDateTime } from "./text.js";

export const CARD_STATES = ["proposed", "accepted", "in_progress", "done", "dismissed"] as const;
export type CardState = (typeof CARD_STATES)[number];

export const DISMISS_REASONS = ["not_mine", "wrong_zone", "duplicate", "not_a_task"] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number];

export type CardAction =
  | { type: "accept" }
  | { type: "start" }
  | { type: "done" }
  | { type: "dismiss"; reason: DismissReason }
  | { type: "reopen" };
export type CardActionType = CardAction["type"];

/** Which states each action may start from, and where it goes. `reopen` depends on the state, see `nextState`. */
export const CARD_TRANSITIONS: Record<CardActionType, { from: readonly CardState[] }> = {
  accept: { from: ["proposed"] },
  start: { from: ["proposed", "accepted"] },
  done: { from: ["accepted", "in_progress"] },
  dismiss: { from: ["proposed", "accepted", "in_progress"] },
  reopen: { from: ["dismissed", "done"] },
};

/** The state an action leads to from `state`, or undefined when the action is not allowed there. */
export function nextState(state: CardState, action: CardActionType): CardState | undefined {
  if (!CARD_TRANSITIONS[action].from.includes(state)) return undefined;
  switch (action) {
    case "accept":
      return "accepted";
    case "start":
      return "in_progress";
    case "done":
      return "done";
    case "dismiss":
      return "dismissed";
    case "reopen":
      return state === "dismissed" ? "proposed" : "in_progress";
  }
}

export const MAX_CARD_TITLE = 80;
export const MAX_SUMMARY_LINES = 3;
export const MIN_STEPS = 2;
export const MAX_STEPS = 6;

/** One sentence of the summary, with the signals it rests on. */
export interface SummaryLine {
  text: string;
  signalIds: string[];
}

/** A step may link to an allow-listed skill, recipe, rule check or file; never to a free-text command (AB.9). */
export const STEP_LINK_KINDS = ["skill", "recipe", "check", "file"] as const;
export type StepLinkKind = (typeof STEP_LINK_KINDS)[number];

export interface Step {
  id: string;
  text: string;
  done?: boolean;
  link?: { kind: StepLinkKind; id: string };
}

export interface Due {
  /** `YYYY-MM-DD`. */
  date: string;
  /** Where the date came from: "meeting invite", "mail from PM", "milestone IFC tower". */
  from: string;
  signalId?: string;
}

/** One line of "Decisions and updates", newest first. */
export interface TimelineLine {
  signalId: string;
  source: SignalSource;
  kind: SignalKind;
  author?: string;
  /** ISO date-time. */
  time: string;
  text: string;
}

export interface Resource {
  label: string;
  link: string;
  signalId?: string;
}

/** What a card blocks: another card, a meeting, or an issue (counts for the rank when high or critical). */
export interface BlockRef {
  kind: "card" | "meeting" | "issue";
  label: string;
  priority?: "low" | "normal" | "high" | "critical";
}

/** A rule check or model health rule about the card's zone. */
export interface Evidence {
  label: string;
  failing: boolean;
}

export interface StateChange {
  at: string;
  action: CardActionType;
  from: CardState;
  to: CardState;
  reason?: DismissReason;
  /** Made because of what a source reported (closed there, or new work arrived), not by the person (TK15). */
  by?: "source";
}

interface CardBase {
  id: string;
  projectId: string | null;
  title: string;
  summary: SummaryLine[];
  zone?: Guess;
  discipline?: Guess;
  package?: Guess;
  timeline: TimelineLine[];
  resources: Resource[];
  /** Every signal the card rests on. No source, no card. */
  signalIds: string[];
  /** Instruction-like phrases a source carried (labels from safety.ts, BA15): the card says they are data only. */
  warnings?: string[];
  /** Kept at the top of Today. */
  pinned?: boolean;
  /** Set when the user drags the card; a manual order wins over the rank. */
  manualOrder?: number;
  /** Filled by `rankCards`. */
  rank?: number;
  rankWhy?: string[];
  rankCodes?: import("./rank.js").RankReason[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Who does a task (BA33, BA37, BA38). `by` assigned it; `ack` is what the person answered (recorded
 * here, nothing is sent by itself); `nudgedAt` is the last in-app reminder.
 */
export interface Assignee {
  name: string;
  at: string;
  followUp?: string;
  by?: string;
  ack?: "sent" | "accepted" | "declined";
  reason?: string;
  nudgedAt?: string;
}

export interface TaskCard extends CardBase {
  kind: "task";
  state: CardState;
  dismissReason?: DismissReason;
  /** The Harness user who owns it. */
  owner?: string;
  /** A name found in a source ("suggested for Minh"). */
  suggestedFor?: string;
  /** Hidden from Today until then (ISO, BA33). */
  snoozedUntil?: string;
  /** A note of who does it, set by the user (BA33): it sends nothing by itself. `followUp` (`YYYY-MM-DD`) ranks the card up that day. */
  assignee?: Assignee;
  due?: Due;
  /** The person set the title or the due date (also: removed the date): building the card again keeps it (TK12). */
  titleBy?: "user";
  dueBy?: "user";
  steps: Step[];
  blocks?: BlockRef[];
  /** Marked critical in a schedule (a hint, not scheduling). */
  critical?: boolean;
  evidence?: Evidence[];
  links: { issueId?: string; conversationId?: string; changeSetId?: string };
  history: StateChange[];
}

/** An update is not a task: no steps and no states, only read or not. */
export interface UpdateCard extends CardBase {
  kind: "update";
  read: boolean;
}

export type Card = TaskCard | UpdateCard;

export type CardResult = { ok: true; card: TaskCard } | { ok: false; error: string };

/** Applies an action to a task card. Not allowed in the card's state → an error, and the card is unchanged. */
export function applyCardAction(card: TaskCard, action: CardAction, at: string): CardResult {
  const to = nextState(card.state, action.type);
  if (!to) return { ok: false, error: `Cannot ${action.type} a card that is ${card.state.replace("_", " ")}` };
  if (action.type === "dismiss" && !(DISMISS_REASONS as readonly string[]).includes(action.reason)) return { ok: false, error: "A dismissed card needs a reason" };
  const change: StateChange = { at, action: action.type, from: card.state, to };
  const next: TaskCard = { ...card, state: to, updatedAt: at, history: [...card.history, change] };
  if (action.type === "dismiss") {
    change.reason = action.reason;
    next.dismissReason = action.reason;
  } else delete next.dismissReason;
  return { ok: true, card: next };
}

/** "Wrong zone" and "not mine" teach the classifier (AB.5 step 4). */
export function dismissTeachesClassifier(reason: DismissReason): boolean {
  return reason === "wrong_zone" || reason === "not_mine";
}

/** A dismissed card stays dismissed for its cluster unless a `deadline` or `decision` signal arrives. */
export function shouldReopen(card: Card, signal: Pick<Signal, "kind">): boolean {
  return card.kind === "task" && card.state === "dismissed" && (signal.kind === "deadline" || signal.kind === "decision");
}

/** Open: still to do (a task not done or dismissed; an update not read). */
export function isOpen(card: Card): boolean {
  return card.kind === "task" ? card.state !== "done" && card.state !== "dismissed" : !card.read;
}

/** Adds a signal to a card's timeline (newest first; a signal is listed once) and to its sources. */
export function addSignalToCard<C extends Card>(card: C, signal: Signal, at: string): C {
  if (card.signalIds.includes(signal.id)) return card;
  const line: TimelineLine = { signalId: signal.id, source: signal.source, kind: signal.kind, time: signal.time, text: signal.title };
  if (signal.author) line.author = signal.author;
  const timeline = [...card.timeline, line].sort((a, b) => Date.parse(b.time) - Date.parse(a.time) || (a.signalId < b.signalId ? -1 : 1));
  const resources = signal.link && !card.resources.some((r) => r.link === signal.link) ? [...card.resources, { label: signal.title, link: signal.link, signalId: signal.id }] : card.resources;
  return { ...card, timeline, resources, signalIds: [...card.signalIds, signal.id], updatedAt: at };
}

/** "Make task" on an update: a proposed task with the same evidence and no steps yet. */
export function updateToTask(update: UpdateCard, at: string): TaskCard {
  const { kind: _k, read: _r, ...rest } = update;
  return { ...rest, kind: "task", state: "proposed", steps: [], links: {}, history: [], updatedAt: at };
}

const STEP_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

/** A card built again from its signals keeps the title and the due date the person set (TK12). */
export function keepUserEdits<C extends Card>(prev: Card | undefined, next: C): C {
  if (prev?.kind !== "task" || next.kind !== "task" || (!prev.titleBy && !prev.dueBy)) return next;
  const out: TaskCard = { ...(next as TaskCard) };
  if (prev.titleBy) {
    out.title = prev.title;
    out.titleBy = "user";
  }
  if (prev.dueBy) {
    if (prev.due) out.due = prev.due;
    else delete out.due;
    out.dueBy = "user";
  }
  return out as C;
}

export type CardEdit = { title?: string; due?: string | null; step?: { id: string; done: boolean } };

/** The person's edit of a task card (TK12). An unknown step id → an error, and the card is unchanged. */
export function editCard(card: TaskCard, edit: CardEdit, at: string): CardResult {
  const next: TaskCard = { ...card, updatedAt: at };
  if (edit.title !== undefined) {
    next.title = edit.title.trim();
    next.titleBy = "user";
  }
  if (edit.due !== undefined) {
    if (edit.due === null) delete next.due;
    else if (isIsoDate(edit.due)) next.due = { date: edit.due, from: "set by you" };
    else return { ok: false, error: "The due date must be YYYY-MM-DD" };
    next.dueBy = "user";
  }
  if (edit.step) {
    const { id, done } = edit.step;
    if (!card.steps.some((s) => s.id === id)) return { ok: false, error: "No such step on this card" };
    next.steps = card.steps.map((s) => {
      if (s.id !== id) return s;
      const { done: _d, ...rest } = s;
      return done ? { ...rest, done: true } : rest;
    });
  }
  const errors = validateCard(next);
  return errors.length ? { ok: false, error: errors.join("; ") } : { ok: true, card: next };
}

/** Checks the hard rules of a card. Empty list: the card is fine. */
export function validateCard(card: Card): string[] {
  const errors: string[] = [];
  const ids = new Set(card.signalIds);
  if (!card.signalIds.length) errors.push("signalIds: a card cites at least one signal (no source, no card)");
  if (!card.title.trim()) errors.push("title: required");
  else if (card.title.length > MAX_CARD_TITLE) errors.push(`title: at most ${MAX_CARD_TITLE} characters`);
  if (card.summary.length > MAX_SUMMARY_LINES) errors.push(`summary: at most ${MAX_SUMMARY_LINES} sentences`);
  card.summary.forEach((l, i) => {
    if (!l.signalIds.length) errors.push(`summary[${i}]: every sentence cites a signal`);
    for (const s of l.signalIds) if (!ids.has(s)) errors.push(`summary[${i}]: cites "${s}", which is not one of the card's signals`);
  });
  card.timeline.forEach((t, i) => {
    if (!ids.has(t.signalId)) errors.push(`timeline[${i}]: "${t.signalId}" is not one of the card's signals`);
    if (!isIsoDateTime(t.time)) errors.push(`timeline[${i}].time: must be an ISO date-time`);
  });
  card.resources.forEach((r, i) => {
    if (!isAllowedLink(r.link)) errors.push(`resources[${i}].link: https or a local path only`);
  });
  if (card.kind === "task") {
    if (!(CARD_STATES as readonly string[]).includes(card.state)) errors.push(`state: unknown "${card.state}"`);
    if (card.state === "dismissed" && !card.dismissReason) errors.push("dismissReason: a dismissed card needs a reason");
    if (card.state !== "dismissed" && card.dismissReason) errors.push("dismissReason: only a dismissed card has one");
    if (card.steps.length && (card.steps.length < MIN_STEPS || card.steps.length > MAX_STEPS)) errors.push(`steps: ${MIN_STEPS} to ${MAX_STEPS} steps, or none`);
    card.steps.forEach((s, i) => {
      if (!s.text.trim()) errors.push(`steps[${i}].text: required`);
      if (s.link && (!(STEP_LINK_KINDS as readonly string[]).includes(s.link.kind) || !STEP_ID_RE.test(s.link.id))) errors.push(`steps[${i}].link: a skill, recipe, check or file id only`);
    });
    if (card.due && !isIsoDate(card.due.date)) errors.push("due.date: must be YYYY-MM-DD");
    if (card.due?.signalId && !ids.has(card.due.signalId)) errors.push(`due.signalId: "${card.due.signalId}" is not one of the card's signals`);
  }
  return errors;
}
