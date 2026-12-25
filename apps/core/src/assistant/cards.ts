/**
 * The card builder (roadmap/ab-bim-assistant.md AB.6, card BA07): a task card or an update made from
 * its signals with fixed templates, no model. Every sentence of the summary cites the signals it
 * rests on; the timeline has one line per signal; the title and steps follow the source of the first
 * signal that asks for work.
 *
 * A card is built again from all its signals each time one is added, so the text always matches the
 * evidence. What a person decided stays: the state and its history, a zone or discipline they set,
 * pins and manual order, the owner, the chat Start opened, and ticked steps.
 *
 * Source text (an issue title, a file name, a question) is put in the card as data to show. It is cut
 * to size and never becomes an instruction: a step links only to a known kind and a plain id.
 */
import { addSignalToCard, clampText, disciplineLabel, isAllowedLink, MAX_CARD_TITLE, zoneLabel, type Card, type Guess, type StateChange, type Step, type SummaryLine, type TaskCard, type UpdateCard, type ZoneIndex } from "@t3lab/assistant-core";
import type { SignalDraft } from "./localSources.js";
import type { SignalHints, StoredSignal } from "./store.js";

const SOURCE_LABEL: Record<string, string> = {
  folder: "Folder",
  issue: "Issue",
  check: "Scheduled check",
  changeset: "Change set",
  outlook: "Outlook",
  "teams-channel": "Teams",
  "teams-chat": "Teams chat",
  manual: "Added by you",
  transcript: "Transcript",
};

export function sourceLabel(source: string): string {
  return SOURCE_LABEL[source] ?? (source.startsWith("mcp:") ? source.slice(4) : source);
}

/** A signal that asks for work makes its card a task; the others (a changed file, an applied change set) make updates. */
export function asksForWork(s: StoredSignal): boolean {
  const { signal, hints } = s;
  if (signal.source === "issue") return hints.event === "new" && (hints.issue?.status === undefined || hints.issue.status === "open" || hints.issue.status === "in_progress");
  if (signal.source === "check") return signal.kind === "question" || (hints.failedChecks ?? 0) > 0;
  return signal.kind === "request" || signal.kind === "deadline" || signal.kind === "question";
}

const day = (iso: string) => iso.slice(0, 10);
const quote = (t: string, max = 100) => `“${clampText(t, max)}”`;

function title(primary: StoredSignal): string {
  const { signal, hints } = primary;
  const item = hints.itemTitle ?? signal.title;
  let t: string;
  switch (signal.source) {
    case "issue":
      t = hints.event === "new" ? `${hints.issue?.clash ? "Resolve clash" : "Resolve issue"}: ${item}` : signal.title;
      break;
    case "check":
      t = signal.kind === "question" ? `Answer: ${item}` : (hints.failedChecks ?? 0) > 0 ? `Fix failing checks: ${hints.label ?? item}` : signal.title;
      break;
    default:
      t = signal.kind === "request" || signal.kind === "deadline" ? `Follow up: ${signal.title}` : signal.title;
  }
  return clampText(t, MAX_CARD_TITLE);
}

/** Two to three steps per kind of work. Links only to a file in the project folder (an id without spaces). */
function steps(primary: StoredSignal): Step[] {
  const { signal, hints } = primary;
  const fileLink = hints.path && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(hints.path) ? { link: { kind: "file" as const, id: hints.path } } : {};
  if (signal.source === "issue") {
    return [
      { id: "look", text: "Open the issue and look at its elements in the model" },
      { id: "agree", text: hints.issue?.clash ? "Agree the fix with the other discipline" : "Decide the fix with the people involved" },
      { id: "close", text: "Make the change, then mark the issue resolved" },
    ];
  }
  if (signal.source === "check" && signal.kind === "question") {
    return [
      { id: "read", text: "Read the question and the elements it names" },
      { id: "answer", text: "Answer it in Schedules (or fix the elements first)" },
    ];
  }
  if (signal.source === "check") {
    return [
      { id: "results", text: "Open the run's check results" },
      { id: "fix", text: "Fix the failing elements" },
      { id: "again", text: "Run the checks again" },
    ];
  }
  return [
    { id: "open", text: "Open the source and read what changed", ...fileLink },
    { id: "act", text: "Do the work it asks for, or dismiss the card" },
  ];
}

/** The strongest guess across the signals (a tie goes to the earlier signal), and the signal it came from. */
function strongest(signals: StoredSignal[], pick: (s: StoredSignal) => Guess | undefined): { guess: Guess; signalId: string } | undefined {
  let out: { guess: Guess; signalId: string } | undefined;
  for (const s of signals) {
    const g = pick(s);
    if (g && (!out || g.confidence > out.guess.confidence)) out = { guess: g, signalId: s.signal.id };
  }
  return out;
}

const first = (gs: readonly Guess[]) => [...gs].sort((a, b) => b.confidence - a.confidence)[0];

export interface BuildOptions {
  id: string;
  /** ISO time of the change. */
  now: string;
  zones?: ZoneIndex;
}

/**
 * Builds a card from its signals (any order; at least one). `prev` is the stored card: what a person
 * decided on it is kept. An update becomes a task when a signal that asks for work arrives; a task
 * never turns back into an update.
 */
export function buildCard(signals: readonly StoredSignal[], prev: Card | undefined, o: BuildOptions): Card {
  if (!signals.length) throw new Error("A card needs at least one signal");
  const sorted = [...signals].sort((a, b) => Date.parse(a.signal.time) - Date.parse(b.signal.time) || (a.signal.id < b.signal.id ? -1 : 1));
  const work = sorted.filter(asksForWork);
  const primary = work[0] ?? sorted[0]!;
  const latest = sorted[sorted.length - 1]!;
  const projectId = prev?.projectId ?? primary.signal.projectId;

  const zoneAuto = strongest(sorted, (s) => first(s.signal.zoneGuess));
  const discAuto = strongest(sorted, (s) => first(s.signal.disciplineGuess));
  const pkgAuto = strongest(sorted, (s) => s.signal.packageGuess);
  const zone = prev?.zone?.by === "user" ? prev.zone : zoneAuto?.guess;
  const discipline = prev?.discipline?.by === "user" ? prev.discipline : discAuto?.guess;
  const pkg = prev?.package?.by === "user" ? prev.package : pkgAuto?.guess;

  // Summary: what, where, and what came since. Each sentence cites its signals.
  const organizer = primary.hints.meeting?.organizer;
  const summary: SummaryLine[] = [{ text: `${clampText(primary.signal.title, 140)} (${sourceLabel(primary.signal.source)}, ${day(primary.signal.time)})${organizer ? `, organised by ${clampText(organizer, 100)}` : ""}.`, signalIds: [primary.signal.id] }];
  if (zone || discipline) {
    const where = [zone ? (o.zones ? zoneLabel(o.zones, zone.value) : zone.value) : "", discipline ? disciplineLabel(discipline.value) : ""].filter(Boolean).join(" · ");
    const why = zone?.by === "user" ? "set by you" : (zone ?? discipline)!.reason;
    const cite = (zone && zone.by !== "user" ? zoneAuto?.signalId : discAuto?.signalId) ?? primary.signal.id;
    summary.push({ text: `Where: ${where} (${clampText(why, 120)}).`, signalIds: [cite] });
  }
  if (sorted.length > 1) {
    const more = sorted.length - 1;
    summary.push({ text: `${more} more update${more === 1 ? "" : "s"}; latest: ${quote(latest.signal.title)} (${sourceLabel(latest.signal.source)}, ${day(latest.signal.time)}).`, signalIds: [latest.signal.id] });
  }

  const createdAt = prev?.createdAt ?? o.now;
  const base = {
    id: o.id,
    projectId,
    title: title(primary),
    summary,
    timeline: [],
    resources: [],
    signalIds: [],
    createdAt,
    updatedAt: o.now,
    ...(zone ? { zone } : {}),
    ...(discipline ? { discipline } : {}),
    ...(pkg ? { package: pkg } : {}),
    ...(prev?.pinned ? { pinned: true } : {}),
    ...(prev?.manualOrder !== undefined ? { manualOrder: prev.manualOrder } : {}),
  };

  let card: Card;
  if (prev?.kind === "task" || work.length) {
    const p = prev?.kind === "task" ? prev : undefined;
    const issueId = [...sorted].reverse().find((s) => s.signal.refs?.issueId)?.signal.refs?.issueId;
    const changeSetId = [...sorted].reverse().find((s) => s.hints.changeSetId)?.hints.changeSetId;
    const dueSig = [...sorted].reverse().find((s) => s.hints.due);
    const issueSig = [...sorted].reverse().find((s) => s.hints.issue);
    const failing = sorted.filter((s) => (s.hints.failedChecks ?? 0) > 0);
    const prevSteps = new Map((p?.steps ?? []).map((s) => [s.id, s]));
    const task: TaskCard = {
      ...base,
      kind: "task",
      state: p?.state ?? "proposed",
      steps: steps(primary).map((s) => (prevSteps.get(s.id)?.done ? { ...s, done: true } : s)),
      links: { ...(p?.links ?? {}), ...(issueId ? { issueId } : {}), ...(changeSetId ? { changeSetId } : {}) },
      history: p?.history ?? [],
      ...(p?.dismissReason ? { dismissReason: p.dismissReason } : {}),
      ...(p?.owner ? { owner: p.owner } : {}),
      ...(p?.suggestedFor ? { suggestedFor: p.suggestedFor } : {}),
      ...(p?.snoozedUntil ? { snoozedUntil: p.snoozedUntil } : {}),
      ...(p?.assignee ? { assignee: { ...p.assignee } } : {}),
      ...(dueSig?.hints.due ? { due: { date: dueSig.hints.due.date, from: dueSig.hints.due.from, signalId: dueSig.signal.id } } : {}),
    };
    if (sorted.some((s) => s.hints.critical)) task.critical = true;
    const pr = issueSig?.hints.issue?.priority;
    if (issueSig && (pr === "high" || pr === "critical")) task.blocks = [{ kind: "issue", label: `the ${pr === "critical" ? "critical" : "high-priority"} issue ${quote(issueSig.hints.itemTitle ?? issueSig.signal.title, 60)}`, priority: pr }];
    if (failing.length) {
      const last = failing[failing.length - 1]!;
      task.evidence = [{ label: `${last.hints.label ?? "Scheduled check"}: ${last.hints.failedChecks} failed`, failing: true }];
    }
    card = task;
  } else {
    const p = prev?.kind === "update" ? prev : undefined;
    const update: UpdateCard = { ...base, kind: "update", read: !!p?.read && p.signalIds.length === sorted.length };
    card = update;
  }
  // The meeting's join link (else its calendar entry) comes before the signals' own links (CN11).
  for (const s of sorted) {
    const m = s.hints.meeting;
    const link = m?.join ?? m?.link;
    if (m && link && isAllowedLink(link) && !card.resources.some((r) => r.link === link)) card.resources = [...card.resources, { label: clampText(`${m.join ? "Join" : "Meeting"}: ${m.name}`, 200), link, signalId: s.signal.id }];
  }
  for (const s of sorted) card = addSignalToCard(card, s.signal, o.now);
  const flagged = [...new Set(sorted.flatMap((s) => s.hints.instructionLike ?? []))];
  // The phrases found (labels); the UI says they are shown as data only and nothing was done because of them.
  if (flagged.length) card.warnings = flagged;
  return card;
}

// ------------------------------------------------------------------ Closed at the source (TK15)

/**
 * The source item a signal is about, and whether this report says it is closed. Only the sources that
 * can report that have one: issues, the register, MCP task servers, To Do and Planner.
 */
function sourceItem(signal: { source: string; externalId: string; threadId?: string | undefined; refs?: { issueId?: string | undefined } | undefined }, hints: SignalHints): { key: string; closed: boolean } | undefined {
  const { source, externalId } = signal;
  const closed = hints.event === "closed";
  if (source === "issue") {
    const id = signal.refs?.issueId;
    return id ? { key: `issue:${id}`, closed: hints.issue?.status === "resolved" || hints.issue?.status === "closed" } : undefined;
  }
  if (source === "excel") return { key: `excel:${externalId.replace(/#[^#]*#(?:open|closed)$/, "")}`, closed };
  if (source.startsWith("mcp:")) return { key: `${source}:${externalId.replace(/:(?:open|closed)$/, "")}`, closed };
  if (source === "planner") return signal.threadId ? { key: `planner:${signal.threadId}`, closed } : undefined;
  return undefined;
}

/** The items that what was just read reports closed. An item with one report that says open is not among them. */
export function closedItems(drafts: readonly SignalDraft[]): Set<string> {
  const closed = new Set<string>();
  const open = new Set<string>();
  for (const d of drafts) {
    const item = sourceItem(d.input, d.hints);
    if (item) (item.closed ? closed : open).add(item.key);
  }
  for (const k of open) closed.delete(k);
  return closed;
}

/** True when the card has work signals and the item of every one of them is reported closed. */
export function allWorkClosed(signals: readonly StoredSignal[], closed: ReadonlySet<string>): boolean {
  const work = signals.filter(asksForWork);
  return work.length > 0 && work.every((s) => {
    const item = sourceItem(s.signal, s.hints);
    return !!item && closed.has(item.key);
  });
}

/** The card moved to Done with its history line; undefined when it is not open, or the person reopened it before. */
export function closeBySource(card: Card, at: string): TaskCard | undefined {
  if (card.kind !== "task" || card.state === "done" || card.state === "dismissed") return undefined;
  if (card.history.some((h) => h.action === "reopen" && h.by !== "source")) return undefined;
  const change: StateChange = { at, action: "done", from: card.state, to: "done", by: "source" };
  return { ...card, state: "done", updatedAt: at, history: [...card.history, change] };
}

/** Marks the card's last change (a reopen because new work arrived) as made by a source. */
export function bySource(card: TaskCard): TaskCard {
  const last = card.history[card.history.length - 1];
  return last ? { ...card, history: [...card.history.slice(0, -1), { ...last, by: "source" as const }] } : card;
}
