import { describe, expect, it } from "vitest";
import { HOTEL_ZONES_JSON } from "./__fixtures__/hotel.js";
import type { Card, TaskCard, TimelineLine } from "./cards.js";
import { RANK_POINTS, rankCard, rankCards, rankParts, whyHere, type RankContext } from "./rank.js";
import { indexZones, parseZones } from "./zones.js";

const parsed = parseZones(HOTEL_ZONES_JSON);
if (!parsed.ok) throw new Error(parsed.errors.join("; "));
const zones = indexZones(parsed.zones);

// Monday 14 December 2026, 09:00 UTC.
const ctx: RankContext = { now: "2026-12-14T09:00:00Z", zones };

const g = (value: string) => ({ value, confidence: 0.9, by: "rule" as const, reason: "test" });

function task(id: string, over: Partial<TaskCard> = {}): TaskCard {
  return {
    id,
    kind: "task",
    projectId: "hotel",
    title: `Card ${id}`,
    summary: [{ text: "x", signalIds: ["s1"] }],
    timeline: [],
    resources: [],
    signalIds: ["s1"],
    state: "proposed",
    steps: [],
    links: {},
    history: [],
    createdAt: ctx.now,
    updatedAt: ctx.now,
    ...over,
  };
}

const part = (c: Card, id: string, c2: RankContext = ctx) => rankParts(c, c2).find((p) => p.part === id);

describe("due date", () => {
  it.each([
    ["2026-12-12", RANK_POINTS.dueOverdue, "Overdue by 2 days (mail from PM)"],
    ["2026-12-13", RANK_POINTS.dueOverdue, "Overdue by 1 day (mail from PM)"],
    ["2026-12-14", RANK_POINTS.dueToday, "Due today (mail from PM)"],
    ["2026-12-15", RANK_POINTS.dueThisWeek, "Due tomorrow (mail from PM)"],
    ["2026-12-17", RANK_POINTS.dueThisWeek, "Due Thursday (mail from PM)"],
    ["2026-12-21", RANK_POINTS.dueLater, "Due 2026-12-21 (mail from PM)"],
  ])("due %s → %i points", (date, points, reason) => {
    expect(part(task("a", { due: { date, from: "mail from PM" } }), "due")).toMatchObject({ part: "due", points, reason });
  });

  it("no due date, no part", () => expect(part(task("a"), "due")).toBeUndefined());

  it("uses the user's local date when given", () => {
    const c = task("a", { due: { date: "2026-12-15", from: "invite" } });
    expect(part(c, "due", { ...ctx, today: "2026-12-15" })?.reason).toBe("Due today (invite)");
  });
});

describe("milestone", () => {
  it("counts a milestone of the card's zone (or a zone around it) within 14 days", () => {
    expect(part(task("a", { zone: g("p-l3-kitchen") }), "milestone")).toMatchObject({ part: "milestone", points: RANK_POINTS.milestone, reason: "Milestone Podium handover in 6 days" });
    expect(part(task("a", { zone: g("t-l12-cor") }), "milestone")).toBeUndefined();
    expect(part(task("a", { zone: g("t-l12-cor") }), "milestone", { ...ctx, milestoneDays: 90 })?.reason).toBe("Milestone IFC tower in 63 days");
    expect(part(task("a"), "milestone")).toBeUndefined();
  });

  it("a past milestone does not count", () => {
    expect(part(task("a", { zone: g("p-l1") }), "milestone", { ...ctx, now: "2026-12-21T09:00:00Z" })).toBeUndefined();
  });
});

describe("blocker", () => {
  it("counts a card or a meeting, and an issue only when high or critical", () => {
    expect(part(task("a", { blocks: [{ kind: "issue", label: "issue 12", priority: "normal" }] }), "blocker")).toBeUndefined();
    expect(part(task("a", { blocks: [{ kind: "issue", label: "issue 12", priority: "critical" }] }), "blocker")?.reason).toBe("Blocks issue 12");
    expect(part(task("a", { blocks: [{ kind: "meeting", label: "coordination meeting" }] }), "blocker")).toMatchObject({
      part: "blocker",
      points: RANK_POINTS.blocker,
      reason: "Blocks coordination meeting",
    });
  });
});

describe("dependency order", () => {
  it("STR → ARC → MEP → fit-out by default", () => {
    expect(part(task("a", { discipline: g("str") }), "dependency")?.points).toBe(30);
    expect(part(task("a", { discipline: g("arc") }), "dependency")?.points).toBe(20);
    expect(part(task("a", { discipline: g("mep-hvac") }), "dependency")).toMatchObject({ part: "dependency", points: 10, reason: "MEP goes first (STR → ARC → MEP → Fit-out)" });
    expect(part(task("a", { discipline: g("fitout") }), "dependency")).toBeUndefined();
    expect(part(task("a", { discipline: g("landscape") }), "dependency")).toBeUndefined();
  });

  it("the order is editable per project", () => {
    expect(part(task("a", { discipline: g("mep-fp") }), "dependency", { ...ctx, dependencyOrder: ["mep", "str"] })?.points).toBe(10);
    expect(part(task("a", { discipline: g("str") }), "dependency", { ...ctx, dependencyOrder: ["mep", "str"] })).toBeUndefined();
  });
});

describe("critical path, decision, model evidence", () => {
  it("critical path hint", () => {
    expect(part(task("a", { critical: true }), "critical")?.points).toBe(RANK_POINTS.critical);
    expect(part(task("a"), "critical")).toBeUndefined();
  });

  it("a decision in the last 24 hours", () => {
    const line = (time: string): TimelineLine => ({ signalId: "s1", source: "teams-channel", kind: "decision", author: "PM Lan", time, text: "Go with option B" });
    expect(part(task("a", { timeline: [line("2026-12-14T06:00:00Z")] }), "decision")).toMatchObject({
      part: "decision",
      points: RANK_POINTS.decision,
      reason: "New decision from PM Lan, 3 hours ago",
    });
    expect(part(task("a", { timeline: [line("2026-12-14T08:30:00Z")] }), "decision")?.reason).toBe("New decision from PM Lan, less than an hour ago");
    expect(part(task("a", { timeline: [line("2026-12-13T08:00:00Z")] }), "decision")).toBeUndefined();
    expect(part(task("a", { timeline: [line("2026-12-14T10:00:00Z")] }), "decision")).toBeUndefined();
    expect(part(task("a", { timeline: [{ ...line("2026-12-14T08:00:00Z"), kind: "fyi" }] }), "decision")).toBeUndefined();
  });

  it("a failing model check in the zone", () => {
    expect(part(task("a", { evidence: [{ label: "naming L12", failing: false }] }), "evidence")).toBeUndefined();
    expect(part(task("a", { evidence: [{ label: "clearance L12", failing: true }] }), "evidence")?.reason).toBe("Model check fails: clearance L12");
  });
});

describe("my zones", () => {
  const sub = { ...ctx, subscription: { zones: ["t"], disciplines: ["mep"] } };

  it("subscribed zone and discipline rank higher", () => {
    expect(part(task("a", { zone: g("t-l12-cor"), discipline: g("mep-fp") }), "myZones", sub)).toMatchObject({
      part: "myZones",
      points: RANK_POINTS.myZones,
      reason: "In your zones (Tower › L12 › Corridor · MEP-FP)",
    });
  });

  it("other zones or disciplines rank lower", () => {
    expect(part(task("a", { zone: g("p-l1"), discipline: g("mep-fp") }), "myZones", sub)?.points).toBe(RANK_POINTS.notMyZones);
    expect(part(task("a", { zone: g("t-l12"), discipline: g("str") }), "myZones", sub)?.reason).toBe("Outside your zones");
  });

  it("unknown zone and discipline, or a coordinator who follows all, give no part", () => {
    expect(part(task("a"), "myZones", sub)).toBeUndefined();
    expect(part(task("a", { zone: g("p-l1") }), "myZones", { ...ctx, subscription: { zones: "all", disciplines: "all" } })).toBeUndefined();
    expect(part(task("a", { zone: g("p-l1") }), "myZones")).toBeUndefined();
  });
});

describe("rankCard and whyHere", () => {
  it("sums the parts and explains the weightiest first", () => {
    const c = task("a", {
      due: { date: "2026-12-17", from: "" },
      blocks: [{ kind: "meeting", label: "coordination meeting" }],
      discipline: g("str"),
    });
    const r = rankCard(c, ctx);
    expect(r.score).toBe(RANK_POINTS.dueThisWeek + RANK_POINTS.blocker + 30);
    expect(whyHere(r)).toBe("Blocks coordination meeting · Due Thursday · STR goes first (STR → ARC → MEP → Fit-out)");
    expect(r.codes).toEqual([
      { code: "blocks", label: "coordination meeting" },
      { code: "dueWeekday", date: "2026-12-17" },
      { code: "dependency", first: "str", order: ["str", "arc", "mep", "fitout"] },
    ]);
  });

  it("a card with nothing known scores 0 with no reasons", () => {
    expect(rankCard(task("a"), ctx)).toEqual({ score: 0, parts: [], why: [], codes: [] });
  });
});

describe("rankCards", () => {
  const cards: Card[] = [
    task("later", { due: { date: "2027-01-30", from: "" } }),
    task("overdue", { due: { date: "2026-12-10", from: "" } }),
    task("done", { state: "done", due: { date: "2026-12-01", from: "" } }),
    task("pinned", { pinned: true }),
    task("today", { due: { date: "2026-12-14", from: "" } }),
    task("dragged", { manualOrder: 1 }),
    { ...task("update"), kind: "update", read: false } as unknown as Card,
    task("tie-b", { due: { date: "2026-12-16", from: "" } }),
    task("tie-a", { due: { date: "2026-12-16", from: "" } }),
  ];

  it("open first, then pinned, then manual order, then score, due date and id", () => {
    expect(rankCards(cards, ctx).map((c) => c.id)).toEqual(["pinned", "dragged", "overdue", "today", "tie-a", "tie-b", "later", "update", "done"]);
  });

  it("the same input in any order gives the same order", () => {
    const want = rankCards(cards, ctx).map((c) => c.id);
    expect(rankCards([...cards].reverse(), ctx).map((c) => c.id)).toEqual(want);
    expect(rankCards([cards[4], cards[0], cards[7], cards[2], cards[8], cards[1], cards[6], cards[3], cards[5]] as Card[], ctx).map((c) => c.id)).toEqual(want);
  });

  it("sets rank and rankWhy on new cards; the input is not changed", () => {
    const out = rankCards(cards, ctx);
    expect(out.find((c) => c.id === "overdue")).toMatchObject({ rank: RANK_POINTS.dueOverdue, rankWhy: ["Overdue by 4 days"] });
    expect(cards[1]?.rank).toBeUndefined();
  });
});

describe("reason codes (BA46)", () => {
  it("carries values beside the text", () => {
    expect(part(task("a", { due: { date: "2026-12-12", from: "invite" } }), "due")?.code).toEqual({ code: "overdue", days: 2, from: "invite" });
    expect(part(task("a", { due: { date: "2026-12-15", from: "" } }), "due")?.code).toEqual({ code: "dueTomorrow", date: "2026-12-15" });
    expect(part(task("a", { blocks: [{ kind: "issue", label: "the critical issue “Beam”", priority: "critical" }] }), "blocker")?.code).toEqual({ code: "blocksIssue", title: "“Beam”", critical: true });
  });

  it("rankCards sets rankCodes in the order of rankWhy", () => {
    const [c] = rankCards([task("a", { critical: true, due: { date: "2026-12-14", from: "" } })], ctx);
    expect(c?.rankCodes).toEqual([{ code: "dueToday" }, { code: "critical" }]);
  });
});
