import type { AssistantBrief, AssistantTaskCard } from "@t3lab/protocol";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { todayDemo } from "../demo/today";
import { setLanguagePref } from "../i18n";
import { BriefSettingsPanel } from "../views/AssistantSettings";
import { BriefLine } from "../views/TodayBasics";
import { channelOf, phoneGroup, RemoteTodayView, type RemoteTodayViewProps } from "./RemoteToday";

const NOW = new Date(2026, 11, 15, 10, 0, 0);
const TODAY = "2026-12-15";
const demo = todayDemo(NOW);
const base = demo.cards.find((c) => c.kind === "task") as AssistantTaskCard;
const card = (id: string, over: Partial<AssistantTaskCard>): AssistantTaskCard => ({ ...base, id, title: id, state: "open", due: undefined, assignee: undefined, ...over } as AssistantTaskCard);
const brief: AssistantBrief = { date: TODAY, counts: { needsYou: 2, dueToday: 1, overdue: 1, decisions: 0, followUps: 0, snoozed: 0 }, top: [] };
const cards = [
  card("Overdue RFI", { due: { date: "2026-12-14" } as AssistantTaskCard["due"] }),
  card("New from mail", { state: "proposed" }),
  card("Friday sheets", { due: { date: "2026-12-18" } as AssistantTaskCard["due"] }),
  card("Someday", {}),
];
const props = (over: Partial<RemoteTodayViewProps> = {}): RemoteTodayViewProps => ({
  brief, cards, projects: [{ id: base.projectId ?? "p1", name: "Hotel" }], today: TODAY, scopes: ["read", "approve", "send"], channel: "", onChannel: () => {}, onAct: () => {}, onAdd: async () => {}, onListen: () => {}, ...over,
});

describe("phone Today (BA17, BA36, BA44)", () => {
  it("groups tasks into Needs you, This week and Later", () => {
    expect(phoneGroup(cards[0]!, TODAY)).toBe("needs");
    expect(phoneGroup(cards[1]!, TODAY)).toBe("needs");
    expect(phoneGroup(cards[2]!, TODAY)).toBe("week");
    expect(phoneGroup(cards[3]!, TODAY)).toBe("later");
    expect(phoneGroup(card("f", { assignee: { name: "Minh", at: "2026-12-10T00:00:00Z", followUp: "2026-12-15" } }), TODAY)).toBe("needs");
  });

  it("leaves a line where the brief and quick add were switched off (FT08)", () => {
    const html = renderToStaticMarkup(<RemoteTodayView {...props({ off: { brief: true, quickAdd: true } })} />);
    expect(html).toContain("Morning brief: off");
    expect(html).toContain("Quick add: off");
    expect(html).not.toContain("2 tasks need you today");
    expect(html).not.toContain("remote-add");
  });

  it("shows the brief, the groups, ring states and the add bar", () => {
    const html = renderToStaticMarkup(<RemoteTodayView {...props()} />);
    expect(html).toContain("2 tasks need you today");
    expect(html).toContain("1 due today, 1 overdue");
    for (const s of ["Needs you", "This week", "Later", "Listen", "Add a task"]) expect(html).toContain(s);
    expect(html).toContain('data-ring="late"');
    expect(html).toContain('data-ring="new"');
    expect(html).toContain(">Accept<");
  });

  it("a read-only phone sees no buttons and no add bar", () => {
    const html = renderToStaticMarkup(<RemoteTodayView {...props({ scopes: ["read"] })} />);
    expect(html).not.toContain(">Done<");
    expect(html).not.toContain(">Accept<");
    expect(html).not.toContain("Add a task");
  });

  it("a channel shows only its project and zone", () => {
    const zoned = card("L12 duct", { zone: { value: "t-l12", source: "user" } as unknown as AssistantTaskCard["zone"] });
    const html = renderToStaticMarkup(<RemoteTodayView {...props({ cards: [...cards, zoned], channel: channelOf(zoned) })} />);
    expect(html).toContain("L12 duct");
    expect(html).not.toContain("Someday");
    expect(html).toContain("#t-l12 (Hotel)");
  });

  it("offers notifications only when allowed, and says when https is needed", () => {
    expect(renderToStaticMarkup(<RemoteTodayView {...props({ push: { supported: true, on: false, allowed: true, onEnable: () => {} } })} />)).toContain("Turn on notifications");
    expect(renderToStaticMarkup(<RemoteTodayView {...props({ push: { supported: false, on: false, allowed: true, onEnable: () => {} } })} />)).toContain("need the https address");
    expect(renderToStaticMarkup(<RemoteTodayView {...props({ push: { supported: true, on: false, allowed: false, onEnable: () => {} } })} />)).not.toContain("Turn on notifications");
  });

  it("the service worker builds the notification text from counts only", () => {
    const self: Record<string, unknown> = { addEventListener: () => {}, location: { origin: "https://pc" } };
    const sw = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "sw.js");
    new Function("self", "caches", readFileSync(sw, "utf8"))(self, {});
    const text = self.t3PushText as (d: unknown) => { title: string; body: string };
    expect(text({ kind: "brief", counts: { needsYou: 3 }, lang: "en" }).body).toBe("3 tasks need you today");
    expect(text({ kind: "brief", counts: { needsYou: 0 }, lang: "vi" }).body).toBe("Hôm nay không có việc gì gấp");
    expect(text({ kind: "card", counts: { needsYou: 1 }, lang: "en", title: "secret" }).body).not.toContain("secret");
  });
});

describe("brief settings and the Today brief line (BA17, BA44)", () => {
  const data = { settings: { time: "07:15", days: [1, 2, 3, 4, 5], quietStart: "20:00", quietEnd: "07:00", digestDay: 1, push: false }, brief, phones: 1, policyPushOff: false };
  it("shows the time, days, quiet hours, digest day and the push switch", () => {
    const html = renderToStaticMarkup(<BriefSettingsPanel data={data} onSave={() => {}} />);
    expect(html).toContain('value="07:15"');
    expect(html).toContain('value="20:00"');
    expect(html).toContain("Mon");
    expect(html).toContain('role="switch"');
    expect(html).not.toContain("disabled");
  });
  it("the IT policy locks the push switch", () => {
    const html = renderToStaticMarkup(<BriefSettingsPanel data={{ ...data, policyPushOff: true }} onSave={() => {}} />);
    expect(html).toMatch(/role="switch" aria-checked="false"[^>]*disabled/);
  });
  it("the brief line shows counts and the zone digest", () => {
    const html = renderToStaticMarkup(<BriefLine brief={brief} digest={[{ zoneId: "t-l12", label: "Level 12", open: 3, overdue: 1, done: 2, added: 4 }, { zoneId: null, label: "", open: 1, overdue: 0, done: 0, added: 1 }]} />);
    expect(html).toContain("2 tasks need you today");
    expect(html).toContain("Level 12");
    expect(html).toContain("Unsorted");
  });

  describe("in Vietnamese", () => {
    beforeAll(() => setLanguagePref("vi", { remember: false }));
    afterAll(() => setLanguagePref("en", { remember: false }));
    it("labels the phone Today in Vietnamese", () => {
      const html = renderToStaticMarkup(<RemoteTodayView {...props()} />);
      expect(html).not.toContain("Needs you");
      expect(html).not.toContain("Listen");
    });
  });
});
