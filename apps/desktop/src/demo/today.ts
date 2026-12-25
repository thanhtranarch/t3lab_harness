/**
 * Sample Today cards for the demo (/demo): the BIM project assistant (roadmap AB, cards BA08 and
 * BA09) on the fixture's sample project. Written here, not recorded by scripts/record-demo.mjs, so
 * re-recording the fixture keeps them; the dates follow the day the demo is opened, so "due" stays
 * near. The demo also answers the rest of what the assistant's screens read (TK11), with two sample
 * cards from Outlook and one pasted from Zalo. Accept, Start, Done, Dismiss, Reopen, read and Snooze
 * change the card in memory (gone on reload); every other change gets the demo's "nothing is saved"
 * answer. No Microsoft account: the status says signed out.
 */
import {
  DEFAULT_ASSISTANT_SETTINGS, DEFAULT_OUTLOOK_SETTINGS,
  type AssistantCalendarDay, type AssistantCard, type AssistantRankReason, type AssistantCardAction, type AssistantCardState, type AssistantDismissReason, type AssistantGuess,
  type AssistantResults, type AssistantSignal, type AssistantSignalKind, type AssistantSnoozePreset, type AssistantStep, type AssistantTaskCard,
  type AssistantUpdateCard, type AssistantZone, type AssistantZoneNode, type MicrosoftStatus, type Skill,
} from "@t3lab/protocol";
import { disciplineGroup, isOpenCard, isTask, localDate } from "../core/today";
import type { DemoFixture } from "./socket";

/** The fixture's sample project (Riverside Residences). */
export const DEMO_PROJECT = "proj_01M8RADA5TGCGKY818S7RFXRAC";

const ZONES: AssistantZone[] = [
  { id: "tower-a", name: "Tower A", depth: 1 },
  { id: "ta-l12", name: "L12", depth: 2, parentId: "tower-a" },
  { id: "ta-l10", name: "L10", depth: 2, parentId: "tower-a" },
  { id: "podium", name: "Podium", depth: 1 },
  { id: "po-l3", name: "L3 Amenity", depth: 2, parentId: "podium" },
  { id: "basement", name: "Basement", depth: 1 },
  { id: "b1", name: "B1", depth: 2, parentId: "basement" },
];

/** As the Core names sources in a summary (apps/core/src/assistant/cards.ts). */
const SOURCE_LABEL: Record<string, string> = { folder: "Folder", issue: "Issue", check: "Scheduled check", changeset: "Change set", outlook: "Outlook", zalo: "Zalo" };

const guess = (value: string, reason: string): AssistantGuess => ({ value, confidence: 0.9, by: "rule", reason });

interface Sig {
  id: string;
  source: string;
  kind: AssistantSignalKind;
  /** Hours before now. */
  ago: number;
  author?: string;
  title: string;
  excerpt: string;
  line: string;
}

/** Builds the demo's cards and their signals, timed from `now`. `samples`: the mail and Zalo cards (TK11). */
export function todayDemo(now: Date): { cards: AssistantCard[]; samples: AssistantCard[]; signals: Map<string, AssistantSignal[]> } {
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  const day = (days: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const weekday = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days).toLocaleDateString("en", { weekday: "long" });
  const signals = new Map<string, AssistantSignal[]>();

  const base = (id: string, title: string, zone: string | undefined, disc: string | undefined, sigs: Sig[], rankWhy: string[], rank: number, rankCodes?: AssistantRankReason[]) => {
    const z = zone ? guess(zone, `matched level "${ZONES.find((x) => x.id === zone)?.name ?? zone}" in the source`) : undefined;
    const d = disc ? guess(disc, `discipline code "${disc.toUpperCase()}" in the source`) : undefined;
    signals.set(id, sigs.map((s) => ({
      id: s.id, projectId: DEMO_PROJECT, source: s.source, externalId: s.id, time: at(s.ago), ...(s.author ? { author: s.author } : {}),
      title: s.title, excerpt: s.excerpt, kind: s.kind, zoneGuess: z ? [z] : [], disciplineGuess: d ? [d] : [],
    })));
    const first = sigs[sigs.length - 1]!;
    return {
      id, projectId: DEMO_PROJECT, title,
      summary: [{ text: `${first.title} (${SOURCE_LABEL[first.source] ?? first.source}, ${day(-Math.floor(first.ago / 24))}).`, signalIds: [first.id] }, ...(sigs.length > 1 ? [{ text: `${sigs.length - 1} more update${sigs.length > 2 ? "s" : ""}; latest: “${sigs[0]!.title}”.`, signalIds: [sigs[0]!.id] }] : [])],
      ...(z ? { zone: z } : {}), ...(d ? { discipline: d } : {}),
      timeline: sigs.map((s) => ({ signalId: s.id, source: s.source, kind: s.kind, ...(s.author ? { author: s.author } : {}), time: at(s.ago), text: s.line })),
      resources: [], signalIds: sigs.map((s) => s.id), rank, rankWhy, ...(rankCodes ? { rankCodes } : {}), createdAt: at(first.ago), updatedAt: at(sigs[0]!.ago),
    };
  };
  const task = (b: ReturnType<typeof base>, o: Partial<AssistantTaskCard> & { steps: AssistantStep[] }): AssistantTaskCard => ({ ...b, kind: "task", state: "proposed", links: {}, history: [], ...o });
  const update = (b: ReturnType<typeof base>, read = false): AssistantUpdateCard => ({ ...b, kind: "update", read });

  const clash = task(
    base("card_demo_clash", "Resolve clash: sprinkler main vs transfer beam on L12", "ta-l12", "mep-fp", [
      { id: "sig_demo_c3", source: "check", kind: "change", ago: 6, author: "Night clash check", title: "Night clash check: 6 failed", excerpt: "6 new clashes on L12 between the DN100 sprinkler main and beam B-12-07, after the structural model was reloaded.", line: "6 new clashes on L12: DN100 main vs beam B-12-07" },
      { id: "sig_demo_c2", source: "folder", kind: "change", ago: 18, title: "S-T-L12-301 rev C.pdf changed", excerpt: "Structure/Sheets/S-T-L12-301 rev C.pdf", line: "Sheet S-T-L12-301 rev C issued: beam depth +100 mm" },
      { id: "sig_demo_c1", source: "issue", kind: "request", ago: 20, author: "Clash test FP vs STR", title: "Sprinkler main vs transfer beam", excerpt: "Clash between the sprinkler main (DN100) and transfer beam B-12-07 at grid C / 4–5. Priority high, due before the coordination meeting.", line: "New clash issue, high priority" },
    ], [`Due ${weekday(2)} (coordination meeting)`, "Blocks the high-priority issue “Sprinkler main vs transfer beam”", "Model check fails: Night clash check: 6 failed"], 175, [
      { code: "dueWeekday", date: day(2), from: "coordination meeting" }, { code: "blocksIssue", title: "“Sprinkler main vs transfer beam”", critical: false }, { code: "evidence", label: "Night clash check: 6 failed" },
    ]),
    {
      due: { date: day(2), from: "coordination meeting", signalId: "sig_demo_c1" },
      steps: [
        { id: "look", text: "Open the clash group and look at the main and the beam", link: { kind: "skill", id: "revizto-clash-plan" } },
        { id: "fix", text: "Reroute the main below the beam (preview the change set first)" },
        { id: "again", text: "Run the Revit warnings check again", link: { kind: "check", id: "warnings" } },
      ],
      blocks: [{ kind: "issue", label: "the high-priority issue “Sprinkler main vs transfer beam”", priority: "high" }],
      evidence: [{ label: "Night clash check: 6 failed", failing: true }],
      links: { issueId: "iss_demo_214" },
    },
  );
  const ceiling = task(
    base("card_demo_ceiling", "Confirm corridor ceiling height after structural rev C", "ta-l12", "arc", [
      { id: "sig_demo_e1", source: "folder", kind: "request", ago: 17, title: "A-301 Corridor sections.pdf: check ceiling void", excerpt: "Architecture/Sheets/A-301 Corridor sections.pdf", line: "Corridor sections marked for a ceiling check" },
    ], ["ARC goes first (STR, ARC, MEP, Fit-out)", "In your zones (Tower A / L12)"], 50, [{ code: "dependency", first: "arc", order: ["str", "arc", "mep", "fitout"] }, { code: "inZones", where: "Tower A / L12" }]),
    {
      state: "accepted",
      // The sample chat "Find door D-104 on the drawings": its chip shows above the composer (TK17).
      links: { conversationId: "conv_01M8RADA5WTEKZZHG16HN3VJ7A" },
      steps: [
        { id: "open", text: "Open the corridor sections", link: { kind: "file", id: "Architecture/Sheets/A-301 Corridor sections.pdf" } },
        { id: "act", text: "Check the ceiling void against the new beam depth" },
      ],
      history: [{ at: at(15), action: "accept", from: "proposed", to: "accepted" }],
    },
  );
  const riser = task(
    base("card_demo_riser", "Resolve issue: missing opening for riser R-10-02", "ta-l10", "str", [
      { id: "sig_demo_r1", source: "issue", kind: "request", ago: 50, author: "Site team", title: "Missing opening for riser R-10-02", excerpt: "No slab opening in the model for riser R-10-02 on L10. The MEP model shows the riser through the slab.", line: "New issue from the site team" },
    ], ["Overdue by 1 day (issue due date)", "STR goes first (STR, ARC, MEP, Fit-out)"], 130, [{ code: "overdue", days: 1, from: "issue due date" }, { code: "dependency", first: "str", order: ["str", "arc", "mep", "fitout"] }]),
    {
      state: "in_progress",
      due: { date: day(-1), from: "issue due date", signalId: "sig_demo_r1" },
      steps: [
        { id: "look", text: "Open the issue and look at its elements in the model", done: true },
        { id: "agree", text: "Decide the fix with the people involved" },
        { id: "close", text: "Make the change, then mark the issue resolved" },
      ],
      history: [{ at: at(40), action: "start", from: "proposed", to: "in_progress" }],
    },
  );
  const exhaust = task(
    base("card_demo_exhaust", "Answer: kitchen exhaust duct size in the L3 amenity kitchen?", "po-l3", "mep-hvac", [
      { id: "sig_demo_k1", source: "check", kind: "question", ago: 8, author: "Nightly model check", title: "Kitchen exhaust duct size", excerpt: "The kitchen exhaust duct in the L3 amenity kitchen is 300 × 200. The hood schedule asks for 400 × 250. Change it?", line: "Question from the nightly model check" },
    ], [`Due ${day(9)} (hood submittal)`], 20, [{ code: "dueDate", date: day(9), from: "hood submittal" }]),
    {
      due: { date: day(9), from: "hood submittal" },
      steps: [
        { id: "read", text: "Read the question and the elements it names" },
        { id: "answer", text: "Answer it in Schedules (or fix the elements first)" },
      ],
    },
  );
  const doors = task(
    base("card_demo_doors", "Follow up: door schedule for the client review", undefined, undefined, [
      { id: "sig_demo_d1", source: "folder", kind: "request", ago: 30, title: "Client review: door schedule.xlsx", excerpt: "Shared/Client review/Door schedule.xlsx", line: "New file in Client review" },
    ], [], 0),
    {
      steps: [
        { id: "qa", text: "Check the door schedule against the model", link: { kind: "skill", id: "qa-schedule" } },
        { id: "act", text: "Send the corrected schedule, or dismiss the card" },
      ],
    },
  );
  const sheet = update(base("card_demo_sheet", "Sheet A-B1-101 rev D issued", "b1", "arc", [
    { id: "sig_demo_s1", source: "folder", kind: "change", ago: 3, title: "A-B1-101 rev D.pdf added", excerpt: "Architecture/Sheets/A-B1-101 rev D.pdf", line: "Sheet A-B1-101 rev D added" },
  ], [], 0));
  const walls = update(base("card_demo_walls", "Change set applied: 14 walls on L12 retyped", "ta-l12", "arc", [
    { id: "sig_demo_w1", source: "changeset", kind: "change", ago: 26, author: "Assistant", title: "14 walls retyped to Basic Wall 200 mm", excerpt: "Applied in Revit: 14 walls on L12 changed type. You can undo it in Revit.", line: "14 walls retyped in Revit" },
  ], [], 0));
  const duplicate = task(
    base("card_demo_dup", "Resolve issue: riser R-10-02 slab opening", "ta-l10", "str", [
      { id: "sig_demo_x1", source: "issue", kind: "request", ago: 49, title: "Riser R-10-02 slab opening", excerpt: "Same riser as the site team's issue.", line: "New issue" },
    ], [], 0),
    { state: "dismissed", dismissReason: "duplicate", steps: [], history: [{ at: at(45), action: "dismiss", from: "proposed", to: "dismissed", reason: "duplicate" }] },
  );
  const grease = task(
    base("card_demo_grease", "Resolve issue: grease trap access in the L3 kitchen", "po-l3", "mep-pl", [
      { id: "sig_demo_g1", source: "issue", kind: "request", ago: 70, title: "Grease trap access", excerpt: "No access panel above the grease trap.", line: "New issue" },
    ], [], 0),
    { state: "done", steps: [], history: [{ at: at(60), action: "done", from: "in_progress", to: "done" }] },
  );

  const louvre = task(
    base("card_demo_mail_louvre", "Sample mail: confirm louvre size on the podium", "po-l3", "arc", [
      { id: "sig_demo_m1", source: "outlook", kind: "request", ago: 5, author: "Sample sender", title: "Louvre size at L3 (sample mail)", excerpt: "Sample: please confirm the louvre size on the podium L3 before we order.", line: "Sample mail asks to confirm the louvre size" },
    ], ["Asked in a mail"], 40),
    { steps: [{ id: "read", text: "Read the mail and check the louvre in the model" }, { id: "answer", text: "Draft the answer" }] },
  );
  const rfi = task(
    base("card_demo_mail_rfi", "Sample mail: reply on the B1 drainage fall", "b1", "mep-pl", [
      { id: "sig_demo_m2", source: "outlook", kind: "question", ago: 27, author: "Sample sender", title: "B1 drainage fall (sample mail)", excerpt: "Sample: which fall do you use for the B1 drainage run?", line: "Sample mail with a question" },
    ], [`Due ${weekday(5)} (asked in a mail)`], 30, [{ code: "dueWeekday", date: day(5), from: "asked in a mail" }]),
    {
      state: "accepted",
      due: { date: day(5), from: "asked in a mail", signalId: "sig_demo_m2" },
      assignee: { name: "Minh (sample)", at: at(20), ack: "sent" },
      steps: [{ id: "read", text: "Read the question" }, { id: "answer", text: "Check the fall in the model and draft the answer" }],
      history: [{ at: at(22), action: "accept", from: "proposed", to: "accepted" }],
    },
  );
  const zalo = task(
    base("card_demo_zalo_door", "Sample Zalo message: move door D-12 on L10", "ta-l10", "arc", [
      { id: "sig_demo_z1", source: "zalo", kind: "request", ago: 4, author: "Sample sender", title: "Door D-12 (pasted from Zalo, sample)", excerpt: "Sample: dời cửa D-12 tầng 10 sang trái 200 mm.", line: "Sample message pasted from Zalo" },
    ], ["Pasted from Zalo"], 25),
    { steps: [{ id: "find", text: "Find door D-12 on L10" }, { id: "move", text: "Preview the move before applying it" }] },
  );

  return { cards: [clash, riser, ceiling, exhaust, doors, sheet, walls, duplicate, grease], samples: [louvre, rfi, zalo], signals };
}

/** The skill the clash card's first step names: built into the Core, missing from the recorded list. */
const CLASH_SKILL: Skill = {
  id: "built-in:revizto-clash-plan",
  slug: "revizto-clash-plan",
  source: "built-in",
  name: "Revizto: clash plan",
  description: "Reads clashes and clash issues from Revizto, groups them by cause and proposes who changes what, in which order.",
  arguments: [{ name: "scope", description: "Which clashes: a clash test, a level, a zone, a stamp or tag, or all open", default: "all open" }],
  body: "Make a clash resolution plan from Revizto for: {{scope}}.",
};

const DISCIPLINES = ["str", "arc", "mep"];
const ZONE_MAP_ROWS = ["ta-l12", "ta-l10", "po-l3", "b1"];
const zoneNode = (z: AssistantZone): AssistantZoneNode => {
  const children = ZONES.filter((c) => c.parentId === z.id).map(zoneNode);
  return { id: z.id, name: z.name, ...(children.length ? { children } : {}) };
};

const NEXT: Record<AssistantCardAction, Partial<Record<AssistantCardState, AssistantCardState>>> = {
  accept: { proposed: "accepted" },
  start: { proposed: "in_progress", accepted: "in_progress" },
  done: { accepted: "done", in_progress: "done" },
  dismiss: { proposed: "dismissed", accepted: "dismissed", in_progress: "dismissed" },
  reopen: { dismissed: "proposed", done: "in_progress" },
};

/** As the Core's presets (assistant-core snoozeUntil), near enough for a demo. */
function snoozeUntil(preset: AssistantSnoozePreset, now: Date): string {
  const at = (days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour);
  if (preset === "later_today" && now.getHours() < 18) return new Date(now.getTime() + 3 * 3_600_000).toISOString();
  if (preset === "next_week") return at(((8 - now.getDay()) % 7) || 7, 8).toISOString();
  return at(1, 8).toISOString();
}

type Params = { id?: string; projectId?: string | null; closed?: boolean; action?: AssistantCardAction; reason?: AssistantDismissReason; read?: boolean; preset?: AssistantSnoozePreset; until?: string | null; plan?: unknown; wrap?: unknown; title?: string; due?: string | null; step?: { id: string; done: boolean }; text?: string; pinned?: boolean; manualOrder?: number | null; zoneId?: string | null; discipline?: string | null; lang?: "en" | "vi" };
type Handlers = { [M in keyof AssistantResults]?: (p: Params) => AssistantResults[M] | undefined } & { "microsoft.status"?: () => MicrosoftStatus };

/** The assistant's answers, computed from cards kept in memory. `undefined`: the demo's refusal. */
function assistantHandlers(now: Date): Handlers {
  const demo = todayDemo(now);
  let cards: AssistantCard[] = [...demo.cards.slice(0, 4), ...demo.samples, ...demo.cards.slice(4)];
  const find = (id: string | undefined) => cards.find((c) => c.id === id);
  const put = <T extends AssistantCard>(next: T): T => {
    cards = cards.map((c) => (c.id === next.id ? next : c));
    return next;
  };
  const here = (p: Params) => p.projectId === DEMO_PROJECT;
  const date = (days: number) => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  const tasks = () => cards.filter(isTask);
  const open = () => tasks().filter(isOpenCard);
  const overdue = (c: AssistantTaskCard) => !!c.due && c.due.date < date(0);
  const dueSoon = (c: AssistantTaskCard) => !!c.due && c.due.date <= date(6);
  const zoneName = (id: string) => ZONES.find((z) => z.id === id)?.name ?? id;
  const item = (c: AssistantTaskCard) => ({ id: c.id, title: c.title, why: c.rankWhy?.[0] ?? "" });
  const calendar = (days: number): AssistantCalendarDay[] => Array.from({ length: days }, (_, i) => ({
    date: date(i),
    items: [
      ...(i === 2 ? [{ kind: "milestone" as const, title: "Coordination meeting", cardIds: ["card_demo_clash"] }] : []),
      ...open().filter((c) => c.due?.date === date(i)).map((c) => ({ kind: "due" as const, title: c.title, cardIds: [c.id] })),
    ],
  }));
  const brief = () => ({
    date: date(0),
    counts: {
      needsYou: open().filter((c) => c.state === "proposed").length, dueToday: open().filter((c) => c.due?.date === date(0)).length, overdue: open().filter(overdue).length,
      decisions: 0, followUps: 0, snoozed: open().filter((c) => c.snoozedUntil).length,
    },
    top: open().slice(0, 3).map((c) => ({ ...item(c), projectId: c.projectId })),
  });
  const zoneCards = (zone: string) => tasks().filter((c) => c.zone?.value === zone);
  const week = (): AssistantResults["assistant.week"] => {
    const weekStart = date(-((now.getDay() + 6) % 7));
    const mustFinish = open().filter(dueSoon);
    const done = tasks().filter((c) => c.state === "done");
    const counts = { open: open().length, dueThisWeek: mustFinish.length, waitingOn: 0, modelChanges: 1 };
    const sources = mustFinish.map((c, i) => ({ n: i + 1, id: c.id, title: c.title }));
    const sentences = sources.map((s) => ({ text: `Still open: ${s.title}.`, cites: [s.n] }));
    return {
      plan: { weekStart, counts, mustFinish: mustFinish.map(item), waiting: [], days: calendar(7).map((d) => ({ ...d, load: d.items.filter((x) => x.kind === "due").length })), order: open().slice(0, 5).map(item) },
      wrap: { weekStart, counts: { planned: mustFinish.length + done.length, doneOfPlanned: done.length, done: done.length, moved: 0, newTasks: open().length, newRfis: 0 }, doneByDay: [], doneByPerson: [], moves: [], newBySource: [], report: { sentences, sources } },
      planText: mustFinish.map((c) => c.title).join("\n"),
      wrapText: [...sentences.map((s) => `${s.text} [${s.cites[0]}]`), ...sources.map((s) => `[${s.n}] ${s.title}`)].join("\n"),
      settings: WEEK_SETTINGS,
    };
  };
  const change = (p: Params, f: (c: AssistantTaskCard) => AssistantTaskCard) => {
    const c = find(p.id);
    return c && isTask(c) ? put(f(c)) : undefined;
  };

  return {
    // With no project: the open tasks of every project (TK18); the demo has one.
    "assistant.cards": (p) => (p.projectId === null ? { cards: cards.filter((c) => isTask(c) && isOpenCard(c)), unsorted: 1 } : { cards: here(p) ? cards.filter((c) => p.closed || isOpenCard(c)) : [], unsorted: here(p) ? 1 : 0, ...(here(p) ? { zones: ZONES } : {}) }),
    "assistant.card": (p) => {
      const card = find(p.id);
      return card ? { card, signals: demo.signals.get(card.id) ?? [] } : null;
    },
    "assistant.setState": (p) => {
      const c = find(p.id);
      const at = new Date().toISOString();
      if (!c) return undefined;
      if (p.read !== undefined) return isTask(c) ? undefined : put({ ...c, read: p.read, updatedAt: at });
      const action = p.action;
      const to = action && isTask(c) ? NEXT[action][c.state] : undefined;
      if (!action || !to || !isTask(c) || (action === "dismiss" && !p.reason)) return undefined;
      const { dismissReason: _old, ...rest } = c;
      const reason = action === "dismiss" && p.reason ? p.reason : undefined;
      return put({ ...rest, state: to, updatedAt: at, ...(reason ? { dismissReason: reason } : {}), history: [...c.history, { at, action, from: c.state, to, ...(reason ? { reason } : {}) }] });
    },
    "assistant.snooze": (p) => change(p, (c) => {
      const { snoozedUntil: _old, ...rest } = c;
      const until = p.preset ? snoozeUntil(p.preset, new Date()) : p.until;
      return { ...rest, updatedAt: new Date().toISOString(), ...(until ? { snoozedUntil: until } : {}) };
    }),
    // TK13: pin, move and "Reset order"; the list is put in the new order (pinned first, then a place set by hand).
    "assistant.order": (p) => {
      const c = find(p.id);
      if (!c) return undefined;
      const { pinned: _pinned, manualOrder: _order, ...rest } = c;
      const pinned = p.pinned ?? c.pinned;
      const manualOrder = p.manualOrder === undefined ? c.manualOrder : p.manualOrder ?? undefined;
      const next = put({ ...rest, ...(pinned ? { pinned } : {}), ...(manualOrder !== undefined ? { manualOrder } : {}) } as AssistantCard);
      const place = new Map(cards.map((x, i) => [x.id, x.manualOrder ?? i]));
      cards = [...cards].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || place.get(a.id)! - place.get(b.id)!);
      return next;
    },
    // TK13: the zone or discipline the person picks ("Auto" keeps the sample's own).
    "assistant.correct": (p) => {
      const c = find(p.id);
      if (!c) return undefined;
      const guess = (value: string) => ({ value, confidence: 1, by: "user" as const, reason: "set by you" });
      return { card: put({ ...c, ...(p.zoneId ? { zone: guess(p.zoneId) } : {}), ...(p.discipline ? { discipline: guess(p.discipline) } : {}) }), resorted: 0 };
    },
    // TK12, TK14: the edits a card's detail makes; kept while the page is open.
    "assistant.edit": (p) => change(p, (c) => {
      const { due: _due, ...rest } = c;
      const due = p.due === undefined ? c.due : p.due === null ? undefined : { date: p.due, from: "set by you" };
      return {
        ...rest, updatedAt: new Date().toISOString(),
        ...(p.title !== undefined ? { title: p.title, titleBy: "user" as const } : {}),
        ...(due ? { due } : {}), ...(p.due !== undefined ? { dueBy: "user" as const } : {}),
        steps: c.steps.map((s) => {
          if (s.id !== p.step?.id) return s;
          const { done: _done, ...step } = s;
          return p.step.done ? { ...step, done: true } : step;
        }),
      };
    }),
    "assistant.note": (p) => change(p, (c) => ({ ...c, updatedAt: new Date().toISOString(), timeline: [...c.timeline, { signalId: `sig_demo_note_${c.timeline.length}`, source: "manual", kind: "fyi", time: new Date().toISOString(), text: p.text ?? "" }] })),
    // Reply draft, Make issue and Make task (BA48): sample answers; the card changes in memory only.
    "assistant.replyDraft": (p) => {
      const c = find(p.id);
      const line = c && [...c.timeline].sort((a, b) => b.time.localeCompare(a.time))[0];
      if (!c || !line) return undefined;
      const vi = p.lang === "vi";
      const text = `${vi ? `Chào ${line.author ?? "bạn"}, về` : `Hi${line.author ? ` ${line.author}` : ""}, about`} "${line.text}": ${vi ? "(mẫu) mình sẽ kiểm tra và trả lời." : "(sample) I will check and come back to you."}`;
      return { ...(line.author ? { to: line.author } : {}), sentences: [{ text, signalIds: [line.signalId] }], text };
    },
    "assistant.makeIssue": (p) => change(p, (c) => ({ ...c, links: { ...c.links, issueId: `iss_demo_${c.id.slice(-6)}` }, updatedAt: new Date().toISOString() })),
    "assistant.makeTask": (p) => {
      const c = find(p.id);
      if (!c || isTask(c)) return undefined;
      const { read: _read, ...rest } = c;
      return put<AssistantCard>({ ...rest, kind: "task", state: "proposed", links: {}, history: [], steps: [], updatedAt: new Date().toISOString() });
    },
    // The ask box (BA47): a sample answer, the same for every question: the first open tasks, cited.
    "assistant.ask": (p) => {
      if (!here(p)) return undefined;
      const shown = open().slice(0, 3);
      const sources = shown.map((c, i) => ({ n: i + 1, cardId: c.id, title: c.title }));
      const sentences = [
        { text: p.lang === "vi" ? `${open().length} thẻ đang mở.` : `${open().length} cards open.`, cites: sources.map((s) => s.n) },
        ...sources.map((s) => ({ text: `${s.title}.`, cites: [s.n] })),
      ];
      return { sentences, sources, cardIds: shown.map((c) => c.id), text: sentences.map((s) => s.text).join("\n") };
    },
    "assistant.brief.get": () => ({ settings: { time: "08:00", days: [1, 2, 3, 4, 5], quietStart: "19:00", quietEnd: "07:00", digestDay: 5, push: false }, brief: brief(), phones: 0, policyPushOff: false }),
    "assistant.calendar": (p) => (here(p) ? calendar(14) : []),
    "assistant.team": (p) => ({
      lanes: here(p)
        ? open().flatMap((c) => (c.assignee ? [{ person: c.assignee.name, open: 1, inProgress: c.state === "in_progress" ? 1 : 0, needsReply: c.assignee.ack === "sent" ? 1 : 0, overdue: overdue(c) ? 1 : 0, ...(c.due ? { next: { id: c.id, title: c.title, due: c.due.date } } : {}), cardIds: [c.id] }] : []))
        : [],
      waiting: [],
    }),
    "assistant.week": () => week(),
    // Settings reads the times with an empty call; a real change is refused.
    "assistant.week.set": (p) => (p.plan || p.wrap ? undefined : WEEK_SETTINGS),
    "assistant.digest": (p) => (here(p)
      ? ZONE_MAP_ROWS.map((id) => {
        const list = zoneCards(id);
        return { zoneId: id, label: zoneName(id), open: list.filter(isOpenCard).length, overdue: list.filter((c) => isOpenCard(c) && overdue(c)).length, done: list.filter((c) => c.state === "done").length, added: list.filter(isOpenCard).length };
      })
      : []),
    "assistant.people": (p) => (here(p) ? ["Minh (sample)"] : []),
    "assistant.context": (p) => ({
      items: (demo.signals.get(p.id ?? "") ?? []).map((s, i) => ({ kind: "thread" as const, ref: s.id, title: s.title, time: s.time, score: 10 - i, why: ["On this card"] })),
      pinned: [], removed: [],
    }),
    "assistant.whoToAsk": () => ({ missing: { kind: "task", openQuestions: 0, needs: [] }, people: [] }),
    "assistant.specs": () => ({ matches: [] }),
    "assistant.inbox": () => open().filter((c) => c.id === "card_demo_exhaust" && c.state === "proposed").map((card) => ({ card, projectId: card.projectId, why: "question" as const })),
    "assistant.settings.get": () => ({ ...DEFAULT_ASSISTANT_SETTINGS, policyOff: false, policyCloudOff: false }),
    "assistant.sources": (p) => {
      if (!here(p)) return [];
      const rows = new Map<string, { family: string; signals: number; lastRead: string; allowed: boolean }>();
      for (const s of [...demo.signals.values()].flat()) {
        const r = rows.get(s.source) ?? { family: s.source, signals: 0, lastRead: s.time, allowed: true };
        rows.set(s.source, { ...r, signals: r.signals + 1, lastRead: s.time > r.lastRead ? s.time : r.lastRead });
      }
      return [...rows.values()];
    },
    "assistant.taskSources.get": () => ({ mcp: [], acc: [], accSignedIn: false, register: null }),
    "assistant.outlook.get": () => ({ settings: DEFAULT_OUTLOOK_SETTINGS, signedIn: false, missingScopes: [] }),
    "assistant.zones.get": () => ({ zones: { tree: ZONES.filter((z) => !z.parentId).map(zoneNode), disciplines: DISCIPLINES, packages: [], milestones: [] }, status: "ok" }),
    "assistant.zoneMap": (p) => {
      if (!here(p)) return null;
      const cells = ZONE_MAP_ROWS.map((zoneId) => DISCIPLINES.map((discipline) => {
        const list = zoneCards(zoneId).filter((c) => isOpenCard(c) && c.discipline && disciplineGroup(c.discipline.value) === discipline);
        return { zoneId, discipline, cards: list.length, issues: 0, total: list.length, dueSoon: list.some(dueSoon), level: (list.length > 1 ? 2 : list.length) as 0 | 1 | 2 };
      }));
      return { rows: ZONE_MAP_ROWS.map((zoneId) => ({ zoneId, label: zoneName(zoneId) })), columns: DISCIPLINES, cells, total: cells.flat().reduce((n, c) => n + c.total, 0) };
    },
    "microsoft.status": () => ({ tenant: "organizations", redirectUri: "http://localhost", state: "signed-out", grantedScopes: [], persistence: "memory", phonePairing: false, calls: [] }),
  };
}

const WEEK_SETTINGS = { plan: { day: 1, time: "08:00", on: true }, wrap: { day: 5, time: "16:00", on: true } };

/** The methods the demo answers from memory (socket.test.ts lists them). */
export const todayDemoMethods = (now: Date): string[] => Object.keys(assistantHandlers(now)).sort();

/** The recorded-style answers the demo socket gives for Today. */
export function todayDemoCalls(now: Date): DemoFixture["calls"] {
  const { cards, signals } = todayDemo(now);
  return {
    "assistant.cards": [{ params: { projectId: DEMO_PROJECT, closed: true }, result: { cards, unsorted: 1, zones: ZONES } }],
    "assistant.card": cards.map((card) => ({ params: { id: card.id }, result: { card, signals: signals.get(card.id) ?? [] } })),
    "recipe.list": [{ params: { projectId: DEMO_PROJECT }, result: [] }],
  };
}

/** Adds the Today answers to a fixture (kept apart from fixture.json, which scripts/record-demo.mjs writes). */
export function withTodayDemo(fx: DemoFixture, now = new Date()): DemoFixture {
  const calls = { ...fx.calls };
  for (const [method, list] of Object.entries(todayDemoCalls(now))) calls[method] = [...(calls[method] ?? []), ...list];
  if (calls["skills.list"]) calls["skills.list"] = calls["skills.list"].map((c) => ({ ...c, result: [...(c.result as Skill[]), CLASH_SKILL] }));
  const handlers = assistantHandlers(now) as Record<string, (p: Params) => unknown>;
  const live = (method: string, params: unknown) => {
    const result = Object.hasOwn(handlers, method) ? handlers[method]!((params ?? {}) as Params) : undefined;
    return result === undefined ? undefined : { result };
  };
  return { ...fx, calls, live };
}
