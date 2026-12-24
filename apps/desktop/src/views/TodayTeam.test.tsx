import type { AssistantAssignPreview, AssistantResults, AssistantWaitingItem } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setLanguagePref } from "../i18n";
import { WeekSettingsPanel } from "./AssistantSettings";
import { AssignPreviewBox, looksLikeAssign, QuickAdd, whatsappLink } from "./TodayBasics";
import { TeamPanel, WeekPanel } from "./TodayTeam";

const noop = () => {};
const lanes = [
  { person: "Lan", open: 1, inProgress: 0, needsReply: 1, overdue: 0, cardIds: ["c"] },
  { person: "Minh", open: 3, inProgress: 1, needsReply: 0, overdue: 1, next: { id: "a", title: "Re-route duct", due: "2026-12-15" }, cardIds: ["a", "b"] },
];
const waiting: AssistantWaitingItem[] = [
  { cardId: "e", title: "Pods redline", person: "Minh", why: "declined", reason: "not my zone", draft: "" },
  { cardId: "a", title: "Re-route duct", person: "Minh", why: "overdue", due: "2026-12-15", draft: "" },
];
const preview: AssistantAssignPreview = { assignee: "Minh", known: true, title: "Re-route the duct at L12", due: "2026-12-18", zone: "t-l12", zoneLabel: "Tower › L12", refs: ["RFI-031"], draft: "Hi Minh" };
const week: AssistantResults["assistant.week"] = {
  plan: {
    weekStart: "2026-12-14", counts: { open: 4, dueThisWeek: 2, waitingOn: 1, modelChanges: 3 },
    mustFinish: [{ id: "b", title: "Beam depth", why: "blocks MEP coordination" }], waiting: [],
    days: ["14", "15", "16", "17", "18"].map((d) => ({ date: `2026-12-${d}`, items: [], load: d === "16" ? 1 : 0 })), order: [{ id: "b", title: "Beam depth", why: "due this week" }],
  },
  wrap: {
    weekStart: "2026-12-14", counts: { planned: 3, doneOfPlanned: 1, done: 2, moved: 2, newTasks: 2, newRfis: 1 },
    doneByDay: ["14", "15", "16", "17", "18"].map((d) => ({ date: `2026-12-${d}`, count: d === "15" ? 1 : 0 })), doneByPerson: [{ person: "Lan", count: 1 }],
    moves: [{ id: "b", title: "Beam depth", why: "MEP coordination", reason: "blocked" }], newBySource: [], report: { sentences: [{ text: "This week 2 tasks were done.", cites: [1] }], sources: [{ n: 1, id: "a", title: "Re-route duct" }] },
  },
  planText: "Plan", wrapText: "Weekly wrap\n\nThis week 2 tasks were done. [1]\n\n[1] Re-route duct", settings: { plan: { day: 1, time: "07:30", on: true }, wrap: { day: 5, time: "17:30", on: true } },
};

describe("Team and This week (BA37, BA38, BA41)", () => {
  it("knows an assign line", () => {
    expect(looksLikeAssign("@Minh re-route")).toBe(true);
    expect(looksLikeAssign("giao cho Lan vẽ lại")).toBe(true);
    expect(looksLikeAssign("email @Minh later")).toBe(false);
  });

  it("the preview shows who, where, when and ids, and says nothing is sent", () => {
    const html = renderToStaticMarkup(<AssignPreviewBox preview={preview} onAssign={noop} onCancel={noop} />);
    for (const s of ["Minh", "Tower › L12", "RFI-031", ">Assign<", "Copy message", "Nothing is sent from here"]) expect(html).toContain(s);
    expect(html).toContain("Open in WhatsApp");
    expect(html).toContain(whatsappLink(preview.draft));
    expect(whatsappLink("L12 & C–D?")).toBe("https://wa.me/?text=L12%20%26%20C%E2%80%93D%3F");
    expect(renderToStaticMarkup(<AssignPreviewBox preview={{ ...preview, known: false }} onAssign={noop} onCancel={noop} />)).toContain("not seen in this project yet");
  });

  it("quick add keeps its Add button without the assign callbacks", () => {
    expect(renderToStaticMarkup(<QuickAdd onAdd={async () => {}} />)).toContain(">Add<");
  });

  it("lanes are a table of counts in name order, with no scores, and waiting has Remind", () => {
    const html = renderToStaticMarkup(<TeamPanel lanes={lanes} waiting={waiting} onOpen={noop} onNudge={noop} onAck={noop} />);
    expect(html.indexOf(">Lan<")).toBeLessThan(html.indexOf(">Minh<"));
    expect(html).toContain("Workload only");
    expect(html).toContain("declined (not my zone)");
    expect(html).toContain(">Remind<");
    expect(html).not.toMatch(/productivity|speed|rank/i);
  });

  it("the week shows counts, must finish, the strip and the cited report with drafts only", () => {
    const html = renderToStaticMarkup(<WeekPanel data={week} onOpen={noop} />);
    expect(html).toContain("4 open, 2 due this week, 1 waiting on others, 3 model changes since Friday.");
    expect(html).toContain("blocks MEP coordination");
    expect(html).toContain("1 of 3 planned tasks done");
    expect(html).toContain("blocked by MEP coordination");
    expect(html).toContain("[1] Re-route duct");
    expect(html).toContain('href="mailto:?subject=');
    expect(html).toContain("Copy for Teams");
  });

  it("the week settings show both times with switches", () => {
    const html = renderToStaticMarkup(<WeekSettingsPanel data={week.settings} onSave={noop} />);
    expect(html).toContain('value="07:30"');
    expect(html).toContain('value="17:30"');
    expect(html).toContain("Monday plan");
  });

  describe("in Vietnamese", () => {
    beforeAll(() => setLanguagePref("vi", { remember: false }));
    afterAll(() => setLanguagePref("en", { remember: false }));
    it("labels the team and the week in Vietnamese", () => {
      expect(renderToStaticMarkup(<TeamPanel lanes={lanes} waiting={waiting} onOpen={noop} onNudge={noop} onAck={noop} />)).toContain("Đang chờ");
      expect(renderToStaticMarkup(<WeekPanel data={week} onOpen={noop} />)).toContain("Phải xong tuần này");
    });
  });
});
