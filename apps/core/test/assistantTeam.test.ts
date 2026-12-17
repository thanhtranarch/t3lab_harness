/** BA37 team view, BA38 assign from chat and BA41 Monday plan / Friday wrap, on a sample hotel week. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantAssignPreview, AssistantTaskCard } from "@t3lab/protocol";
import { assistantRpc } from "../src/api/assistantRpc.js";
import { setup } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

const rpc = (service: ReturnType<typeof setup>["service"], method: string, params: Record<string, unknown>) => assistantRpc({ assistant: service }, method, params);

describe("assign from chat (BA38)", () => {
  it("previews without creating, Assign creates an assigned card, nothing is sent", async () => {
    const fetches: unknown[] = [];
    const { service, project } = setup({ start: "2026-12-16T03:00:00.000Z" });
    (service as unknown as { d: { pushFetch?: unknown } }).d.pushFetch = (...a: unknown[]) => { fetches.push(a); return Promise.resolve(new Response(null, { status: 201 })); };
    service.add(project.id, "Minh: duct sizes for L13");
    service.assign(service.cards(project.id).cards[0]!.id, { name: "Minh" });
    const before = service.cards(project.id).cards.length;
    const p = (await rpc(service, "assistant.assignPreview", { projectId: project.id, text: "@Minh re-route the duct at L12 grid C–D by Fri, check RFI-031" })) as AssistantAssignPreview;
    expect(p).toMatchObject({ assignee: "Minh", known: true, zone: "t-l12", due: "2026-12-18", refs: ["RFI-031", "grid C–D"] });
    expect(p.draft).toContain("Hi Minh");
    expect(service.cards(project.id).cards.length).toBe(before);
    expect(await rpc(service, "assistant.assignPreview", { projectId: project.id, text: "re-route the duct" })).toBeNull();
    const card = (await rpc(service, "assistant.assignCreate", { projectId: project.id, text: "@Minh re-route the duct at L12 grid C–D by Fri, check RFI-031" })) as AssistantTaskCard;
    expect(card.assignee).toMatchObject({ name: "Minh", by: "me", ack: "sent" });
    expect(card.due?.date).toBe("2026-12-18");
    expect(card.state).toBe("accepted");
    expect(card.title).toBe("Re-route the duct at L12 grid C–D, check RFI-031");
    expect(fetches).toEqual([]);
  });
});

describe("team view (BA37)", () => {
  it("a lead sees lanes for L12 MEP, waits on a decline and nudges in the app", async () => {
    const { service, project, clock } = setup({ start: "2026-12-14T02:00:00.000Z" });
    const a = (await rpc(service, "assistant.assignCreate", { projectId: project.id, text: "@Minh re-route the MEP duct at L12 by tomorrow" })) as AssistantTaskCard;
    const b = (await rpc(service, "assistant.assignCreate", { projectId: project.id, text: "@Lan check the sprinkler risers at tầng 12 by Friday" })) as AssistantTaskCard;
    await rpc(service, "assistant.assignCreate", { projectId: project.id, text: "@Huy beam depth at L13" });
    await expect(rpc(service, "assistant.ack", { id: b.id, ack: "declined" })).rejects.toBeTruthy();
    await rpc(service, "assistant.ack", { id: b.id, ack: "declined", reason: "not my discipline" });
    clock.t = Date.parse("2026-12-16T02:00:00.000Z");
    const t = (await rpc(service, "assistant.team", { projectId: project.id, zone: "t-l12", discipline: "mep" })) as { lanes: { person: string; open: number; overdue: number }[]; waiting: { cardId: string; why: string; draft: string }[] };
    expect(t.lanes.map((l) => [l.person, l.open, l.overdue])).toEqual([["Lan", 1, 0], ["Minh", 1, 1]]);
    expect(t.waiting.map((w) => [w.cardId, w.why])).toEqual([[b.id, "declined"], [a.id, "overdue"]]);
    const n = (await rpc(service, "assistant.nudge", { id: a.id, lang: "vi" })) as { card: AssistantTaskCard; draft: string };
    expect(n.card.assignee?.nudgedAt).toBeDefined();
    expect(n.draft).toContain("quá hạn");
    const all = (await rpc(service, "assistant.team", { projectId: project.id })) as { lanes: { person: string }[] };
    expect(all.lanes.map((l) => l.person)).toEqual(["Huy", "Lan", "Minh"]);
  });
});

describe("Monday plan and Friday wrap on a hotel week (BA41)", () => {
  it("counts match the task events and every sentence cites a task; the schedule notes them once", async () => {
    const { service, project, clock } = setup({ start: "2026-12-10T02:00:00.000Z" });
    // Planned last week, due this week.
    const ids = ["re-route the duct at L12 by 15/12", "check the risers at L13 by 16/12", "sheets for L12 corridor by 17/12", "beam depth at L13 by 18/12"].map((t, i) => {
      const c = service.assignCreate(project.id, `@${["Minh", "Lan", "Minh", "Huy"][i]} ${t}`);
      return c.id;
    });
    clock.t = new Date(2026, 11, 14, 7, 31).getTime(); // Monday 07:31 local
    await service.tickBrief();
    await service.tickBrief();
    expect(service.auditTrail.auditBetween("2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z").filter((e) => e.detail.startsWith("Monday plan ready")).length).toBe(1);
    expect(service.weekReady()).toEqual({ plan: true, wrap: false });
    const mon = service.week(project.id);
    expect(mon.plan.counts.open).toBe(4);
    expect(mon.plan.counts.dueThisWeek).toBe(4);
    expect(mon.plan.mustFinish.length).toBe(4);
    expect(mon.plan.days.length).toBe(5);
    clock.t = Date.parse("2026-12-15T04:00:00.000Z");
    service.setState(ids[0]!, { action: "done" });
    clock.t = Date.parse("2026-12-17T04:00:00.000Z");
    service.setState(ids[2]!, { action: "done" });
    service.add(project.id, "RFI-040: ramp slope at B2?");
    clock.t = Date.parse("2026-12-18T10:30:00.000Z");
    const fri = service.week(project.id);
    const doneEvents = service.cards(project.id, { closed: true }).cards.flatMap((c) => (c.kind === "task" ? c.history.filter((h) => h.to === "done") : []));
    expect(fri.wrap.counts.done).toBe(doneEvents.length);
    expect(fri.wrap.counts).toMatchObject({ planned: 4, doneOfPlanned: 2, done: 2, moved: 2, newTasks: 1, newRfis: 1 });
    expect(fri.wrap.doneByDay.reduce((n, d) => n + d.count, 0)).toBe(2);
    expect(fri.wrap.doneByPerson).toEqual([{ person: "Minh", count: 2 }]);
    for (const s of fri.wrap.report.sentences) expect(s.cites.length).toBeGreaterThan(0);
    expect(fri.wrapText).toMatch(/\[1\]/);
  });

  it("the plan and wrap times can be moved or turned off", async () => {
    const { service } = setup({ start: "2026-12-14T02:00:00.000Z" });
    const s = (await rpc(service, "assistant.week.set", { plan: { day: 1, time: "08:00", on: false } })) as { plan: { on: boolean; time: string }; wrap: { time: string } };
    expect(s.plan).toEqual({ day: 1, time: "08:00", on: false });
    expect(s.wrap.time).toBe("17:30");
  });
});
