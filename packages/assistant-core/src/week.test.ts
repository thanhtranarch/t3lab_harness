import { describe, expect, it } from "vitest";
import type { TaskCard } from "./cards.js";
import { fridayWrap, mondayPlan, planText, weekStart, wrapReportText } from "./week.js";

const task = (id: string, patch: Partial<TaskCard> = {}): TaskCard => ({
  id, kind: "task", state: "accepted", projectId: "p1", title: id, summary: [], timeline: [], resources: [], signalIds: [], steps: [], links: {}, history: [],
  createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z", ...patch,
});
const done = (at: string) => [{ at, action: "done" as const, from: "accepted" as const, to: "done" as const }];

describe("Monday plan and Friday wrap (BA41)", () => {
  it("weeks start on Monday", () => {
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
    expect(weekStart("2026-12-18")).toBe("2026-12-14");
    expect(weekStart("2026-12-20")).toBe("2026-12-14");
  });

  const cards = [
    task("duct", { title: "Re-route duct L12", due: { date: "2026-12-16", from: "mail" }, assignee: { name: "Minh", at: "x", by: "Thanh", ack: "sent" } }),
    task("beam", { title: "Beam depth", due: { date: "2026-12-18", from: "mail" }, blocks: [{ kind: "meeting", label: "MEP coordination" }] }),
    task("pods", { title: "Pods redline", due: { date: "2026-12-28", from: "mail" } }),
    task("rfi", { title: "Answer RFI-031", state: "done", assignee: { name: "Lan", at: "x" }, due: { date: "2026-12-17", from: "mail" }, history: done("2026-12-15T03:00:00.000Z") }),
    task("sheet", { title: "Sheets", state: "done", assignee: { name: "Minh", at: "x" }, createdAt: "2026-12-15T01:00:00.000Z", history: done("2026-12-17T03:00:00.000Z"), timeline: [{ signalId: "s", source: "teams-chat", kind: "request", time: "2026-12-15T01:00:00.000Z", text: "" }] }),
    task("new-rfi", { title: "RFI-040 ramp", createdAt: "2026-12-16T01:00:00.000Z", timeline: [{ signalId: "s2", source: "outlook", kind: "question", time: "2026-12-16T01:00:00.000Z", text: "?" }] }),
    task("old", { state: "done", history: done("2026-12-08T03:00:00.000Z") }),
  ];

  it("the plan counts open, due this week and waiting, lists must-finish with a reason and a Mon–Fri strip", () => {
    const p = mondayPlan(cards, { now: "2026-12-14T00:30:00.000Z", today: "2026-12-14", me: "Thanh", modelChanges: 2 });
    expect(p.counts).toEqual({ open: 4, dueThisWeek: 2, waitingOn: 1, modelChanges: 2 });
    expect(p.mustFinish.map((m) => [m.id, m.why])).toEqual([["beam", "blocks MEP coordination"], ["duct", "due 2026-12-16"]]);
    expect(p.days.map((d) => d.date)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
    expect(p.days[2]!.load).toBe(1);
    expect(p.order.length).toBe(4);
    expect(planText(p, "en")).toContain("Must finish this week:\n- Beam depth (blocks MEP coordination)");
  });

  it("the wrap's numbers come from the task events and every sentence cites a task", () => {
    const w = fridayWrap(cards, { now: "2026-12-18T10:30:00.000Z", today: "2026-12-18" });
    expect(w.counts).toEqual({ planned: 3, doneOfPlanned: 1, done: 2, moved: 2, newTasks: 2, newRfis: 1 });
    expect(w.doneByDay.map((d) => d.count)).toEqual([0, 1, 0, 1, 0]);
    expect(w.doneByPerson).toEqual([{ person: "Lan", count: 1 }, { person: "Minh", count: 1 }]);
    expect(w.moves.map((m) => [m.id, m.reason])).toEqual([["duct", "no_reason"], ["beam", "blocked"]]);
    expect(w.newBySource).toEqual([{ source: "outlook", count: 1 }, { source: "teams-chat", count: 1 }]);
    for (const s of w.report.sentences) expect(s.cites.length).toBeGreaterThan(0);
    const n = w.report.sources.length;
    for (const s of w.report.sentences) for (const c of s.cites) expect(c).toBeLessThanOrEqual(n);
    const text = wrapReportText(w, "en");
    expect(text).toContain("This week 2 tasks were done, 1 of 3 planned. [1][2]");
    expect(text).toContain("Moves to next week: Beam depth (blocked by MEP coordination).");
    expect(wrapReportText(fridayWrap(cards, { now: "2026-12-18T10:30:00.000Z", today: "2026-12-18", lang: "vi" }), "vi")).toContain("Tuần này xong 2 việc");
  });
});
