/**
 * Sample Today cards for the demo (/demo): the BIM project assistant (roadmap AB, cards BA08 and
 * BA09) on the fixture's sample project. Written here, not recorded by scripts/record-demo.mjs, so
 * re-recording the fixture keeps them; the dates follow the day the demo is opened, so "due" stays
 * near. Only the sources that exist today are used (project folder, issues, scheduled checks,
 * change sets). Changes (Accept, Dismiss, Start's state change) get the demo's "nothing is saved"
 * answer; Start task still opens its draft.
 */
import type { AssistantCard, AssistantGuess, AssistantSignal, AssistantSignalKind, AssistantStep, AssistantTaskCard, AssistantUpdateCard, AssistantZone } from "@t3lab/protocol";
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
const SOURCE_LABEL: Record<string, string> = { folder: "Folder", issue: "Issue", check: "Scheduled check", changeset: "Change set" };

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

/** Builds the demo's cards and their signals, timed from `now`. */
export function todayDemo(now: Date): { cards: AssistantCard[]; signals: Map<string, AssistantSignal[]> } {
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  const day = (days: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const weekday = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days).toLocaleDateString("en", { weekday: "long" });
  const signals = new Map<string, AssistantSignal[]>();

  const base = (id: string, title: string, zone: string | undefined, disc: string | undefined, sigs: Sig[], rankWhy: string[], rank: number) => {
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
      resources: [], signalIds: sigs.map((s) => s.id), rank, rankWhy, createdAt: at(first.ago), updatedAt: at(sigs[0]!.ago),
    };
  };
  const task = (b: ReturnType<typeof base>, o: Partial<AssistantTaskCard> & { steps: AssistantStep[] }): AssistantTaskCard => ({ ...b, kind: "task", state: "proposed", links: {}, history: [], ...o });
  const update = (b: ReturnType<typeof base>, read = false): AssistantUpdateCard => ({ ...b, kind: "update", read });

  const clash = task(
    base("card_demo_clash", "Resolve clash: sprinkler main vs transfer beam on L12", "ta-l12", "mep-fp", [
      { id: "sig_demo_c3", source: "check", kind: "change", ago: 6, author: "Night clash check", title: "Night clash check: 6 failed", excerpt: "6 new clashes on L12 between the DN100 sprinkler main and beam B-12-07, after the structural model was reloaded.", line: "6 new clashes on L12: DN100 main vs beam B-12-07" },
      { id: "sig_demo_c2", source: "folder", kind: "change", ago: 18, title: "S-T-L12-301 rev C.pdf changed", excerpt: "Structure/Sheets/S-T-L12-301 rev C.pdf", line: "Sheet S-T-L12-301 rev C issued: beam depth +100 mm" },
      { id: "sig_demo_c1", source: "issue", kind: "request", ago: 20, author: "Clash test FP vs STR", title: "Sprinkler main vs transfer beam", excerpt: "Clash between the sprinkler main (DN100) and transfer beam B-12-07 at grid C / 4–5. Priority high, due before the coordination meeting.", line: "New clash issue, high priority" },
    ], [`Due ${weekday(2)} (coordination meeting)`, "Blocks the high-priority issue “Sprinkler main vs transfer beam”", "Model check fails: Night clash check: 6 failed"], 175),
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
    ], ["ARC goes first (STR, ARC, MEP, Fit-out)", "In your zones (Tower A / L12)"], 50),
    {
      state: "accepted",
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
    ], ["Overdue by 1 day (issue due date)", "STR goes first (STR, ARC, MEP, Fit-out)"], 130),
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
    ], [`Due ${day(9)} (hood submittal)`], 20),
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

  return { cards: [clash, riser, ceiling, exhaust, doors, sheet, walls, duplicate, grease], signals };
}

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
  return { ...fx, calls };
}
