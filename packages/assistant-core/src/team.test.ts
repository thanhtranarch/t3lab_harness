import { describe, expect, it } from "vitest";
import { HOTEL_ZONES_JSON } from "./__fixtures__/hotel.js";
import type { TaskCard } from "./cards.js";
import { assignDraft, nudgeDraft, parseAssign, teamLanes, waitingOn } from "./team.js";
import { indexZones, parseZones } from "./zones.js";

const parsed = parseZones(HOTEL_ZONES_JSON);
if (!parsed.ok) throw new Error("fixture");
const zones = indexZones(parsed.zones);
const TODAY = "2026-12-16"; // a Wednesday
const task = (id: string, patch: Partial<TaskCard> = {}): TaskCard => ({
  id, kind: "task", state: "accepted", projectId: "p1", title: id, summary: [], timeline: [], resources: [], signalIds: [], steps: [], links: {}, history: [],
  createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z", ...patch,
});
const g = (value: string) => ({ value, confidence: 1, by: "user" as const, reason: "" });
const as = (name: string, patch: Partial<NonNullable<TaskCard["assignee"]>> = {}) => ({ name, at: "2026-12-14T00:00:00.000Z", by: "Thanh", ...patch });

describe("team view (BA37)", () => {
  const cards = [
    task("a", { assignee: as("Minh", { ack: "accepted" }), zone: g("t-l12-cor"), discipline: g("mep-hvac"), due: { date: "2026-12-15", from: "x" } }),
    task("b", { assignee: as("Minh", { ack: "sent" }), zone: g("t-l12"), discipline: g("mep"), state: "in_progress", due: { date: "2026-12-18", from: "x" } }),
    task("c", { assignee: as("Lan"), zone: g("t-l12"), discipline: g("arc"), timeline: [{ signalId: "s", source: "outlook", kind: "question", time: "2026-12-15T00:00:00Z", text: "?" }] }),
    task("d", { suggestedFor: "Huy", zone: g("t-l13"), discipline: g("mep") }),
    task("e", { assignee: as("Minh", { ack: "declined", reason: "not my zone" }), zone: g("t-l12"), discipline: g("mep") }),
    task("f", { assignee: as("Minh"), state: "done", zone: g("t-l12"), discipline: g("mep") }),
  ];

  it("a lead sees each person's open, overdue and needs-reply tasks for L12 MEP", () => {
    const lanes = teamLanes(cards, { today: TODAY, zone: "t-l12", discipline: "mep", zones });
    expect(lanes.map((l) => l.person)).toEqual(["Minh"]);
    expect(lanes[0]).toMatchObject({ open: 3, inProgress: 1, overdue: 1, needsReply: 0, next: { id: "a", due: "2026-12-15" } });
    const all = teamLanes(cards, { today: TODAY, zone: "t-l12", zones });
    expect(all.map((l) => [l.person, l.open, l.needsReply])).toEqual([["Lan", 1, 1], ["Minh", 3, 0]]);
  });

  it("lanes are in name order, never ranked by load", () => {
    const lanes = teamLanes(cards, { today: TODAY });
    expect(lanes.map((l) => l.person)).toEqual(["Huy", "Lan", "Minh"]);
    expect(Object.keys(lanes[0]!).sort()).toEqual(["cardIds", "inProgress", "needsReply", "open", "overdue", "person"]);
  });

  it("waiting on lists declined, late and not accepted tasks I gave", () => {
    const w = waitingOn(cards, { today: TODAY, me: "Thanh" });
    expect(w.map((x) => [x.cardId, x.why])).toEqual([["e", "declined"], ["a", "overdue"], ["b", "not_accepted"]]);
    expect(w[0]!.reason).toBe("not my zone");
    expect(waitingOn(cards, { today: TODAY, me: "Lan" })).toEqual([]);
  });

  it("drafts say what to do and are only text", () => {
    expect(nudgeDraft({ person: "Minh", title: "Duct", why: "overdue", due: "2026-12-15" }, "en")).toContain("past its due date");
    expect(nudgeDraft({ person: "Minh", title: "Duct", why: "not_accepted" }, "vi")).toContain("Minh ơi");
    expect(assignDraft({ assignee: "Minh", title: "Re-route the duct", due: "2026-12-18", refs: ["RFI-031"] }, "en")).toBe("Hi Minh, could you take this: Re-route the duct, due 2026-12-18. See RFI-031. Can you accept it?");
  });
});

describe("assign from chat (BA38): 20 sample messages", () => {
  const people = ["Minh", "Lan", "Huy", "Minh Anh", "Thảo", "Đức"];
  // [message, assignee, zone (or package), due, refs]
  const samples: [string, string, string | undefined, string | undefined, string[]][] = [
    ["@Minh re-route the duct at L12 grid C–D by Fri, check RFI-031", "Minh", "t-l12", "2026-12-18", ["RFI-031", "grid C–D"]],
    ["@Lan update the L13 corridor ceiling plan by tomorrow", "Lan", "t-l13-cor", "2026-12-17", []],
    ["@Huy check beam depth at tầng 12 trước thứ 6", "Huy", "t-l12", "2026-12-18", []],
    ["@Minh Anh coordinate sprinklers in the kitchen by 20/12", "Minh Anh", "p-l3-kitchen", "2026-12-20", []],
    ["giao cho Thảo: vẽ lại mặt bằng sảnh trước ngày mai", "Thảo", "p-l1-lobby", "2026-12-17", []],
    ["nhờ Đức kiểm tra RFI 045 ở hầm 2 trước thứ 2", "Đức", "b-b2", "2026-12-21", ["RFI-045"]],
    ["@lan please answer NCR-12 for the roof", "Lan", "t-rf", undefined, ["NCR-12"]],
    ["@minh fix clash on M-12-101 at L12 today", "Minh", "t-l12", "2026-12-16", ["M-12-101"]],
    ["assign to Huy: review STR rev C for L13 by 2026-12-22", "Huy", "t-l13", "2026-12-22", []],
    ["@Thao send the façade mock-up photos by Thursday", "Thảo", "facade", "2026-12-17", []],
    ["@Duc cập nhật hành lang tầng 12 hôm nay", "Đức", "t-l12-cor", "2026-12-16", []],
    ["@Minh check SI-7 in B1 before Mon", "Minh", "b-b1", "2026-12-21", ["SI-7"]],
    ["@Lan redline the bathroom pods by 18/12", "Lan", "prefab-bathroom-pods", "2026-12-18", []],
    ["@Huy L12 grid B: core wall opening, due Fri", "Huy", "t-l12", "2026-12-18", ["grid B"]],
    ["@Minh: VRF routing at L13 corridor", "Minh", "t-l13-cor", undefined, []],
    ["nhờ Lan sửa trục A–C tầng 13 trước thứ 5", "Lan", "t-l13", "2026-12-17", ["grid A–C"]],
    ["@Thảo kiểm tra bếp L3 ngày mai", "Thảo", "p-l3-kitchen", "2026-12-17", []],
    ["@Đức answer TQ-3 about the lobby by Friday", "Đức", "p-l1-lobby", "2026-12-18", ["TQ-3"]],
    ["@Minh Anh model the roof drains by 2026-12-30", "Minh Anh", "t-rf", "2026-12-30", []],
    ["@Huy B2 ramp slope, check RFI-031 and RFI-032", "Huy", "b-b2", undefined, ["RFI-031", "RFI-032"]],
  ];
  it.each(samples)("%s", (msg, who, zone, due, refs) => {
    const p = parseAssign(msg, { today: TODAY, people, zones });
    expect(p, msg).toBeDefined();
    expect(p!.assignee).toBe(who);
    expect(p!.known).toBe(true);
    expect(p!.zone ?? p!.package).toBe(zone);
    expect(p!.due).toBe(due);
    expect(p!.refs).toEqual(refs);
    expect(p!.title.length).toBeGreaterThan(3);
  });

  it("finds the title without the name or the due phrase, and an unknown name says so", () => {
    expect(parseAssign("@Minh re-route the duct at L12 grid C–D by Fri, check RFI-031", { today: TODAY, people })!.title).toBe("Re-route the duct at L12 grid C–D, check RFI-031");
    const u = parseAssign("@Quang check the pump room", { today: TODAY, people });
    expect(u).toMatchObject({ assignee: "Quang", known: false, title: "Check the pump room" });
    expect(parseAssign("re-route the duct", { today: TODAY, people })).toBeUndefined();
  });
});
