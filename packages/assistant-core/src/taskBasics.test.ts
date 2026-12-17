import { describe, expect, it } from "vitest";
import type { TaskCard } from "./cards.js";
import { rankCards } from "./rank.js";
import { calendarStrip, dueFromText, followUpDue, isSnoozed, parseQuickAdd, peopleToAssign, snoozeUntil } from "./taskBasics.js";

const task = (id: string, patch: Partial<TaskCard> = {}): TaskCard => ({
  id, kind: "task", state: "proposed", projectId: "p1", title: id, summary: [], timeline: [], resources: [], signalIds: [], steps: [], links: {}, history: [],
  createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z", ...patch,
});

describe("snooze (BA33)", () => {
  // Thursday 17 December 2026, 10:00 local.
  const now = new Date(2026, 11, 17, 10, 0, 0);
  it("later today, tomorrow morning, next Monday morning", () => {
    expect(snoozeUntil("later_today", now)).toEqual(new Date(2026, 11, 17, 13, 0, 0));
    expect(snoozeUntil("later_today", new Date(2026, 11, 17, 19, 0, 0))).toEqual(new Date(2026, 11, 18, 8, 0, 0));
    expect(snoozeUntil("tomorrow", now)).toEqual(new Date(2026, 11, 18, 8, 0, 0));
    expect(snoozeUntil("next_week", now)).toEqual(new Date(2026, 11, 21, 8, 0, 0));
    expect(snoozeUntil("next_week", new Date(2026, 11, 21, 9, 0, 0))).toEqual(new Date(2026, 11, 28, 8, 0, 0));
  });

  it("a snoozed card waits after the open ones and comes back when the time passes", () => {
    const a = task("a", { snoozedUntil: "2026-12-18T01:00:00.000Z", due: { date: "2026-12-17", from: "mail" } });
    const b = task("b");
    expect(isSnoozed(a, "2026-12-17T03:00:00.000Z")).toBe(true);
    expect(rankCards([a, b], { now: "2026-12-17T03:00:00.000Z" }).map((c) => c.id)).toEqual(["b", "a"]);
    expect(isSnoozed(a, "2026-12-18T02:00:00.000Z")).toBe(false);
    expect(rankCards([a, b], { now: "2026-12-18T02:00:00.000Z" }).map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("assign and follow up (BA33)", () => {
  it("ranks the card up on its follow-up day with the reason", () => {
    const a = task("a", { assignee: { name: "Minh", at: "2026-12-14T00:00:00.000Z", followUp: "2026-12-17" } });
    expect(followUpDue(a, "2026-12-16")).toBe(false);
    expect(followUpDue(a, "2026-12-17")).toBe(true);
    const [r] = rankCards([a], { now: "2026-12-17T03:00:00.000Z", today: "2026-12-17" });
    expect(r!.rankWhy).toContain("Follow up with Minh");
  });

  it("offers earlier assignees, then people named in sources, once each", () => {
    const cards = [task("a", { assignee: { name: "Minh", at: "x" } }), task("b", { suggestedFor: "Lan" })];
    expect(peopleToAssign(cards, ["minh", "Hùng", "Lan"])).toEqual(["Minh", "Lan", "Hùng"]);
  });
});

describe("quick add (BA33, BA18)", () => {
  const today = "2026-12-17"; // a Thursday
  it("reads due dates in English and Vietnamese", () => {
    expect(dueFromText("Gửi bản vẽ tầng 12 trước thứ 6", today)).toBe("2026-12-18");
    expect(dueFromText("Check the lobby ceiling by Friday", today)).toBe("2026-12-18");
    expect(dueFromText("ngày mai họp MEP", today)).toBe("2026-12-18");
    expect(dueFromText("hạn 05/01", today)).toBe("2027-01-05");
    expect(dueFromText("due 2026-12-30", today)).toBe("2026-12-30");
    expect(dueFromText("thứ 2 tuần sau", today)).toBe("2026-12-21");
    expect(dueFromText("no date here", today)).toBeUndefined();
  });

  it("first line is the title, a question mark makes a question", () => {
    expect(parseQuickAdd("  \n ", today)).toBeUndefined();
    expect(parseQuickAdd("Anh kiểm tra cao độ trần tầng 12 được không?\nGửi trước thứ 6", today)).toEqual({
      title: "Anh kiểm tra cao độ trần tầng 12 được không?", excerpt: "Gửi trước thứ 6", kind: "question", due: "2026-12-18",
    });
    expect(parseQuickAdd("Re-route the sprinkler main at L12", today)).toEqual({ title: "Re-route the sprinkler main at L12", excerpt: "", kind: "request" });
  });
});

describe("calendar strip (BA33)", () => {
  it("lists meetings, milestones and due cards of the next 14 days with the cards each needs", () => {
    const cards = [
      task("c1", { signalIds: ["sig_m1"], zone: { value: "t-l12", confidence: 0.9, by: "rule" } as never }),
      task("c2", { due: { date: "2026-12-18", from: "meeting", signalId: "sig_m1" } }),
      task("c3", { due: { date: "2026-12-20", from: "mail" } }),
      task("c4", { due: { date: "2027-01-20", from: "mail" } }),
      task("c5", { state: "done", due: { date: "2026-12-20", from: "mail" } }),
    ];
    const days = calendarStrip({
      today: "2026-12-17",
      cards,
      meetings: [{ id: "sig_m1", title: "MEP coordination", start: "2026-12-18T02:00:00.000Z", date: "2026-12-18" }, { id: "sig_old", title: "Old", start: "2026-12-01T02:00:00.000Z", date: "2026-12-01" }],
      milestones: [{ id: "ifc", name: "IFC tower", date: "2026-12-22", zones: ["t-l12"] }],
    });
    expect(days.map((d) => d.date)).toEqual(["2026-12-18", "2026-12-20", "2026-12-22"]);
    expect(days[0]!.items).toEqual([{ kind: "meeting", title: "MEP coordination", start: "2026-12-18T02:00:00.000Z", cardIds: ["c1", "c2"] }]);
    expect(days[1]!.items).toEqual([{ kind: "due", title: "c3", cardIds: ["c3"] }]);
    expect(days[2]!.items).toEqual([{ kind: "milestone", title: "IFC tower", cardIds: ["c1"] }]);
  });
});
