import { describe, expect, it } from "vitest";
import {
  CARD_STATES,
  CARD_TRANSITIONS,
  addSignalToCard,
  applyCardAction,
  dismissTeachesClassifier,
  isOpen,
  nextState,
  shouldReopen,
  updateToTask,
  validateCard,
  type CardAction,
  type CardActionType,
  type CardState,
  type TaskCard,
  type UpdateCard,
} from "./cards.js";
import type { Signal } from "./signals.js";

const AT = "2026-12-14T09:00:00Z";

function task(over: Partial<TaskCard> = {}): TaskCard {
  return {
    id: "c1",
    kind: "task",
    projectId: "hotel",
    title: "Fix the L12 sprinkler main clash before Thursday",
    summary: [{ text: "Sprinkler main clashes with the transfer beam at L12.", signalIds: ["s1"] }],
    timeline: [{ signalId: "s1", source: "revizto", kind: "change", time: "2026-12-14T07:00:00Z", text: "Clash 42" }],
    resources: [],
    signalIds: ["s1"],
    state: "proposed",
    steps: [],
    links: {},
    history: [],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

const sig = (id: string, time: string, kind: Signal["kind"] = "fyi", link?: string): Signal => ({
  id,
  projectId: "hotel",
  source: "teams-channel",
  externalId: id,
  time,
  title: `msg ${id}`,
  excerpt: "",
  kind,
  zoneGuess: [],
  disciplineGuess: [],
  author: "Huy",
  ...(link ? { link } : {}),
});

const action = (t: CardActionType): CardAction => (t === "dismiss" ? { type: "dismiss", reason: "duplicate" } : { type: t });

/** Every (state, action) pair and where it should go; undefined = not allowed. */
const EXPECTED: Record<CardState, Record<CardActionType, CardState | undefined>> = {
  proposed: { accept: "accepted", start: "in_progress", done: undefined, dismiss: "dismissed", reopen: undefined },
  accepted: { accept: undefined, start: "in_progress", done: "done", dismiss: "dismissed", reopen: undefined },
  in_progress: { accept: undefined, start: undefined, done: "done", dismiss: "dismissed", reopen: undefined },
  done: { accept: undefined, start: undefined, done: undefined, dismiss: undefined, reopen: "in_progress" },
  dismissed: { accept: undefined, start: undefined, done: undefined, dismiss: undefined, reopen: "proposed" },
};

describe("state transitions", () => {
  for (const from of CARD_STATES) {
    for (const a of Object.keys(CARD_TRANSITIONS) as CardActionType[]) {
      const to = EXPECTED[from][a];
      it(`${from} --${a}--> ${to ?? "refused"}`, () => {
        expect(nextState(from, a)).toBe(to);
        const card = task({ state: from, ...(from === "dismissed" ? { dismissReason: "not_mine" as const } : {}) });
        const r = applyCardAction(card, action(a), "2026-12-14T10:00:00Z");
        if (!to) {
          expect(r.ok).toBe(false);
          if (!r.ok) expect(r.error).toMatch(/^Cannot /);
          return;
        }
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.card.state).toBe(to);
        expect(r.card.updatedAt).toBe("2026-12-14T10:00:00Z");
        expect(r.card.history.at(-1)).toMatchObject({ action: a, from, to });
        expect(card.state).toBe(from); // the input card is not changed
        expect(validateCard(r.card)).toEqual([]);
      });
    }
  }

  it("dismiss keeps the reason; reopen clears it", () => {
    const d = applyCardAction(task(), { type: "dismiss", reason: "wrong_zone" }, AT);
    if (!d.ok) throw new Error(d.error);
    expect(d.card.dismissReason).toBe("wrong_zone");
    expect(d.card.history[0]?.reason).toBe("wrong_zone");
    const r = applyCardAction(d.card, { type: "reopen" }, AT);
    if (!r.ok) throw new Error(r.error);
    expect(r.card.dismissReason).toBeUndefined();
    expect(r.card.history).toHaveLength(2);
  });

  it("a dismiss needs a known reason", () => {
    const r = applyCardAction(task(), { type: "dismiss", reason: "meh" as never }, AT);
    expect(r).toEqual({ ok: false, error: "A dismissed card needs a reason" });
  });

  it("wrong zone and not mine teach the classifier", () => {
    expect(dismissTeachesClassifier("wrong_zone")).toBe(true);
    expect(dismissTeachesClassifier("not_mine")).toBe(true);
    expect(dismissTeachesClassifier("duplicate")).toBe(false);
    expect(dismissTeachesClassifier("not_a_task")).toBe(false);
  });

  it("a dismissed card reopens only for a deadline or a decision", () => {
    const d = task({ state: "dismissed", dismissReason: "not_a_task" });
    expect(shouldReopen(d, { kind: "deadline" })).toBe(true);
    expect(shouldReopen(d, { kind: "decision" })).toBe(true);
    expect(shouldReopen(d, { kind: "fyi" })).toBe(false);
    expect(shouldReopen(d, { kind: "change" })).toBe(false);
    expect(shouldReopen(task(), { kind: "decision" })).toBe(false);
  });
});

describe("timeline", () => {
  it("adds signals newest first, once each, and links them as resources", () => {
    let c = task();
    c = addSignalToCard(c, sig("s3", "2026-12-14T08:00:00Z", "decision", "https://teams.microsoft.com/l/message/3"), AT);
    c = addSignalToCard(c, sig("s2", "2026-12-13T08:00:00Z"), AT);
    c = addSignalToCard(c, sig("s3", "2026-12-14T08:00:00Z"), AT);
    expect(c.timeline.map((t) => t.signalId)).toEqual(["s3", "s1", "s2"]);
    expect(c.signalIds).toEqual(["s1", "s3", "s2"]);
    expect(c.resources).toEqual([{ label: "msg s3", link: "https://teams.microsoft.com/l/message/3", signalId: "s3" }]);
    expect(c.timeline[0]).toMatchObject({ kind: "decision", author: "Huy" });
    expect(validateCard(c)).toEqual([]);
  });
});

describe("updates", () => {
  const update: UpdateCard = { ...task(), kind: "update", read: false } as unknown as UpdateCard;

  it("open until read", () => {
    expect(isOpen(update)).toBe(true);
    expect(isOpen({ ...update, read: true })).toBe(false);
    expect(isOpen(task({ state: "done" }))).toBe(false);
    expect(isOpen(task({ state: "accepted" }))).toBe(true);
  });

  it("Make task gives a proposed task with the same evidence", () => {
    const t = updateToTask(update, "2026-12-15T00:00:00Z");
    expect(t).toMatchObject({ kind: "task", state: "proposed", steps: [], signalIds: ["s1"], updatedAt: "2026-12-15T00:00:00Z" });
    expect("read" in t).toBe(false);
  });
});

describe("validateCard", () => {
  it("a good card has no errors", () => expect(validateCard(task())).toEqual([]));

  it("no source, no card", () => {
    expect(validateCard(task({ signalIds: [], summary: [], timeline: [] }))).toEqual(["signalIds: a card cites at least one signal (no source, no card)"]);
  });

  it("every summary sentence cites a signal of the card", () => {
    const e = validateCard(task({ summary: [{ text: "a", signalIds: [] }, { text: "b", signalIds: ["s9"] }] }));
    expect(e).toEqual(["summary[0]: every sentence cites a signal", 'summary[1]: cites "s9", which is not one of the card\'s signals']);
  });

  it("title at most 80 characters, summary at most 3 sentences", () => {
    const line = { text: "x", signalIds: ["s1"] };
    const e = validateCard(task({ title: "x".repeat(81), summary: [line, line, line, line] }));
    expect(e).toEqual(["title: at most 80 characters", "summary: at most 3 sentences"]);
  });

  it("2 to 6 steps, linked only to a skill, recipe, check or file id", () => {
    expect(validateCard(task({ steps: [{ id: "1", text: "Open the model" }] }))).toEqual(["steps: 2 to 6 steps, or none"]);
    const steps = [
      { id: "1", text: "Plan the clash", link: { kind: "skill" as const, id: "revizto-clash-plan" } },
      { id: "2", text: "Run it", link: { kind: "shell" as never, id: "rm -rf /" } },
    ];
    expect(validateCard(task({ steps }))).toEqual(["steps[1].link: a skill, recipe, check or file id only"]);
  });

  it("a dismissed card has a reason, others none", () => {
    expect(validateCard(task({ state: "dismissed" }))).toEqual(["dismissReason: a dismissed card needs a reason"]);
    expect(validateCard(task({ dismissReason: "duplicate" }))).toEqual(["dismissReason: only a dismissed card has one"]);
  });

  it("due date and resource links are checked", () => {
    const e = validateCard(task({ due: { date: "Thursday", from: "mail", signalId: "s7" }, resources: [{ label: "x", link: "javascript:x" }] }));
    expect(e).toEqual([
      "resources[0].link: https or a local path only",
      "due.date: must be YYYY-MM-DD",
      'due.signalId: "s7" is not one of the card\'s signals',
    ]);
  });
});
