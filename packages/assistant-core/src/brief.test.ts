import { describe, expect, it } from "vitest";
import type { TaskCard } from "./cards.js";
import { briefDue, briefPush, briefText, buildBrief, DEFAULT_BRIEF_SETTINGS, inQuietHours, instantPushWorthy, zoneDigest } from "./brief.js";

const task = (id: string, patch: Partial<TaskCard> = {}): TaskCard => ({
  id, kind: "task", state: "accepted", projectId: "p1", title: `Task ${id}`, summary: [], timeline: [], resources: [], signalIds: [], steps: [], links: {}, history: [],
  createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z", ...patch,
});

describe("brief timing and quiet hours (BA17)", () => {
  it("is due on a brief day at its time, once a day, not hours later", () => {
    const s = DEFAULT_BRIEF_SETTINGS;
    expect(briefDue(new Date(2026, 11, 17, 7, 14), "2026-12-17", undefined, s)).toBe(false);
    expect(briefDue(new Date(2026, 11, 17, 7, 15), "2026-12-17", undefined, s)).toBe(true);
    expect(briefDue(new Date(2026, 11, 17, 7, 16), "2026-12-17", "2026-12-17", s)).toBe(false);
    expect(briefDue(new Date(2026, 11, 17, 12, 0), "2026-12-17", undefined, s)).toBe(false);
    expect(briefDue(new Date(2026, 11, 19, 7, 15), "2026-12-19", undefined, s)).toBe(false); // Saturday
  });

  it("quiet hours run over midnight", () => {
    const q = { quietStart: "20:00", quietEnd: "07:00" };
    expect(inQuietHours(new Date(2026, 11, 17, 21, 0), q)).toBe(true);
    expect(inQuietHours(new Date(2026, 11, 17, 6, 59), q)).toBe(true);
    expect(inQuietHours(new Date(2026, 11, 17, 7, 0), q)).toBe(false);
    expect(inQuietHours(new Date(2026, 11, 17, 13, 0), { quietStart: "12:00", quietEnd: "14:00" })).toBe(true);
    expect(inQuietHours(new Date(2026, 11, 17, 13, 0), { quietStart: "12:00", quietEnd: "12:00" })).toBe(false);
  });
});

describe("the brief (BA17, BA44)", () => {
  const now = "2026-12-17T00:30:00.000Z";
  const today = "2026-12-17";
  const cards = [
    task("a", { due: { date: "2026-12-16", from: "mail" }, rankWhy: ["Overdue by 1 day (mail)"] }),
    task("b", { due: { date: today, from: "meeting" } }),
    task("c", { state: "proposed" }),
    task("d", { timeline: [{ signalId: "s", time: "2026-12-16T22:00:00.000Z", source: "outlook", kind: "decision", text: "Go with gypsum" }] as never }),
    task("e", { due: { date: today, from: "x" }, snoozedUntil: "2026-12-17T05:00:00.000Z" }),
    task("f", { state: "done" }),
    task("g"),
  ];
  it("counts what needs you and lists the first three with why", () => {
    const b = buildBrief(cards, { now, today });
    expect(b.counts).toEqual({ needsYou: 4, dueToday: 1, overdue: 1, decisions: 1, followUps: 0, snoozed: 1 });
    expect(b.top.map((t) => [t.id, t.why])).toEqual([["a", "Overdue by 1 day (mail)"], ["b", "Needs you"], ["c", "Needs you"]]);
  });

  it("the push carries counts only, never a title", () => {
    const p = briefPush(buildBrief(cards, { now, today }), "vi");
    expect(p).toEqual({ kind: "brief", counts: { needsYou: 4, dueToday: 1, overdue: 1 }, lang: "vi" });
    expect(JSON.stringify(p)).not.toContain("Task");
  });

  it("reads aloud in English and Vietnamese", () => {
    const b = buildBrief(cards, { now, today });
    expect(briefText(b, "en")).toMatch(/^Good morning\. 4 tasks need you today\. 1\. Task a\./);
    expect(briefText(b, "vi")).toMatch(/^Chào buổi sáng\. Hôm nay có 4 việc cần bạn\./);
  });

  it("an instant push only for due today, a fresh decision or a blocker", () => {
    expect(instantPushWorthy(cards[1]!, { now, today })).toBe(true);
    expect(instantPushWorthy(cards[2]!, { now, today })).toBe(false);
    expect(instantPushWorthy(task("x", { blocks: [{ kind: "meeting", label: "Fri" }] }), { now, today })).toBe(true);
    expect(instantPushWorthy(cards[4]!, { now, today })).toBe(false);
  });
});

describe("weekly zone digest (BA17)", () => {
  it("counts open, overdue, done and new per zone", () => {
    const rows = zoneDigest([
      task("a", { createdAt: "2026-12-01T00:00:00.000Z", zone: { value: "l12", confidence: 1, by: "rule" } as never, due: { date: "2026-12-10", from: "x" } }),
      task("b", { createdAt: "2026-12-01T00:00:00.000Z", zone: { value: "l12", confidence: 1, by: "rule" } as never, state: "done", history: [{ at: "2026-12-16T00:00:00.000Z", action: "done", from: "accepted", to: "done" }] }),
      task("c", { createdAt: "2026-12-16T00:00:00.000Z" }),
    ], { now: "2026-12-17T00:00:00.000Z", today: "2026-12-17" });
    expect(rows).toEqual([
      { zoneId: "l12", label: "l12", open: 1, overdue: 1, done: 1, added: 0 },
      { zoneId: null, label: "Unsorted", open: 1, overdue: 0, done: 0, added: 1 },
    ]);
  });
});
