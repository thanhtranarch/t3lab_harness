import type { AssistantCalendarDay, AssistantTaskCard } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { todayDemo } from "../demo/today";
import { setLanguagePref } from "../i18n";
import { TaskCard } from "./TaskCard";
import { AssignForm, CalendarStrip, QuickAdd, SnoozeMenu } from "./TodayBasics";

const NOW = new Date(2026, 11, 15, 10, 0, 0);
const TODAY = "2026-12-15";
const demo = todayDemo(NOW);
const task = demo.cards.find((c) => c.id === "card_demo_clash") as AssistantTaskCard;
const noop = () => {};
const actions = { open: noop, start: noop, act: noop, read: noop, snooze: noop, assign: noop, people: ["Minh", "Lan"] };

describe("Today task basics (BA33, BA18)", () => {
  it("uses the app's select for the source picker, no raw <select> (UI07)", () => {
    const html = renderToStaticMarkup(<QuickAdd onAdd={async () => {}} />);
    expect(html.match(/<select[^>]*>/g)).toEqual([expect.stringContaining('class="t3-select"')]);
  });

  it("quick add explains why Zalo and WhatsApp are pasted, not read", () => {
    const html = renderToStaticMarkup(<QuickAdd onAdd={async () => {}} />);
    expect(html).toContain("Quick add");
    expect(html).toContain("Pasted from Zalo");
    expect(html).toContain("Pasted from WhatsApp");
  });

  it("quick add offers a transcript file only when it can take one (CN11)", () => {
    expect(renderToStaticMarkup(<QuickAdd onAdd={async () => {}} />)).not.toContain("Transcript file");
    const html = renderToStaticMarkup(<QuickAdd onAdd={async () => {}} onTranscript={async () => {}} />);
    expect(html).toContain('accept=".vtt,.docx"');
  });

  it("a card shows snooze and assign buttons, its assignee and its snooze", () => {
    const card = { ...task, assignee: { name: "Minh", at: "2026-12-14T00:00:00Z", followUp: "2026-12-19" }, snoozedUntil: "2099-01-01T00:00:00.000Z" };
    const html = renderToStaticMarkup(<TaskCard card={card} today={TODAY} actions={actions} />);
    expect(html).toContain('title="Snooze"');
    expect(html).toContain('title="Assign"');
    expect(html).toContain("For Minh");
    expect(html).toMatch(/\(follow up (Dec 19|19 Dec)\)/);
    expect(html).toContain("Snoozed until");
  });

  it("the snooze menu offers three times and Wake for a snoozed card; assign says nothing is sent", () => {
    const menu = renderToStaticMarkup(<SnoozeMenu card={{ ...task, snoozedUntil: "2099-01-01T00:00:00.000Z" }} onSnooze={noop} onClose={noop} />);
    for (const s of ["Later today", "Tomorrow", "Next week", "Wake now"]) expect(menu).toContain(s);
    const form = renderToStaticMarkup(<AssignForm card={task} people={["Minh", "Lan"]} onAssign={noop} onClose={noop} />);
    expect(form).toContain('<option value="Minh">');
    expect(form).toContain("nothing is sent to this person");
  });

  it("the calendar strip lists meetings, milestones and due cards, a title opens its card", () => {
    const days: AssistantCalendarDay[] = [
      { date: TODAY, items: [{ kind: "meeting", title: "MEP coordination", start: "2026-12-15T07:00:00.000Z", cardIds: [task.id] }] },
      { date: "2026-12-22", items: [{ kind: "milestone", title: "IFC tower", cardIds: [] }] },
    ];
    const html = renderToStaticMarkup(<CalendarStrip days={days} cards={demo.cards} today={TODAY} onOpen={noop} />);
    expect(html).toContain("Next 14 days");
    expect(html).toContain(">Today<");
    expect(html).toContain("MEP coordination</button>");
    expect(html).toContain("1 cards");
    expect(html).toContain("<span>IFC tower</span>");
  });

  describe("in Vietnamese", () => {
    beforeAll(() => setLanguagePref("vi", { remember: false }));
    afterAll(() => setLanguagePref("en", { remember: false }));
    it("labels quick add and snooze in Vietnamese", () => {
      expect(renderToStaticMarkup(<QuickAdd onAdd={async () => {}} />)).toContain("Thêm nhanh");
      expect(renderToStaticMarkup(<SnoozeMenu card={task} onSnooze={noop} onClose={noop} />)).toContain("Ngày mai");
    });
  });
});
