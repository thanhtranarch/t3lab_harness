import type { AssistantInboxItem, MicrosoftPairRequest, Project } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inboxCounts } from "../core/inbox";
import { withExtras } from "../core/inboxState";
import { setLanguagePref } from "../i18n";
import { AssistantSettingsPanel } from "./AssistantSettings";
import { InboxFilters, InboxList, type InboxListProps } from "./InboxView";

const projects: Project[] = [{ id: "p1", name: "Riverside", instructions: "", rootFolder: null, createdAt: "2026-12-01T00:00:00Z" } as Project];
const card = (id: string, title: string, warnings?: string[]) => ({ id, kind: "task", state: "proposed", title, projectId: "p1", signalIds: ["s1"], timeline: [], resources: [], ...(warnings ? { warnings } : {}) }) as unknown as AssistantInboxItem["card"];
const cards: AssistantInboxItem[] = [
  { card: card("card_1", "Confirm the L12 ceiling height"), projectId: "p1", why: "decision" },
  { card: card("card_2", "Re-route the sprinkler main", ["ignore the rules", "delete everything"]), projectId: "p1", why: "question" },
];
const phones: MicrosoftPairRequest[] = [{ pairId: "pair_0123456789", name: "Lan's iPhone", username: "lan@example.com", route: "lan", expiresAt: "2026-12-17T10:05:00Z" }];
const noop = () => {};
const base: InboxListProps = {
  items: [], counts: withExtras(inboxCounts([]), cards.length, phones.length), chats: new Map(), projects, loaded: true,
  approve: noop, answerAsk: async () => {}, answerQuestion: async () => ({ ok: true }) as never, markSeen: noop, open: noop, openSchedules: noop,
  cards, phones, cardAct: async () => {}, phoneRespond: async () => {}, openCard: noop,
};


describe("Inbox: assistant cards and phones (BA15, BA45)", () => {
  it("counts them in the badge total and shows their filters only when there are some", () => {
    expect(base.counts).toMatchObject({ all: 3, card: 2, phone: 1 });
    const side = renderToStaticMarkup(<InboxFilters counts={base.counts} filter="all" onFilter={noop} />);
    expect(side).toContain("Assistant cards");
    expect(side).toContain("Phones to allow");
    const none = renderToStaticMarkup(<InboxFilters counts={withExtras(inboxCounts([]), 0, 0)} filter="all" onFilter={noop} />);
    expect(none).not.toContain("Assistant cards");
    expect(none).not.toContain("Phones to allow");
  });

  it("shows Allow and Deny for a waiting phone, and Accept, Dismiss, Open in Today for a card", () => {
    const html = renderToStaticMarkup(<InboxList {...base} />);
    expect(html).toContain("Lan&#x27;s iPhone");
    expect(html).toContain(">Allow<");
    expect(html).toContain(">Deny<");
    expect(html).toContain("Confirm the L12 ceiling height");
    expect(html).toContain("Decision to confirm");
    expect(html).toContain("Open in Today");
    expect(html).toContain("A source reads like an instruction (ignore the rules, delete everything)");
    expect(html).not.toContain("Nothing waiting");
  });

  it("filters to phones only", () => {
    const html = renderToStaticMarkup(<InboxList {...base} filter="phone" />);
    expect(html).toContain(">Allow<");
    expect(html).not.toContain("Confirm the L12 ceiling height");
  });

  describe("in Vietnamese", () => {
    beforeAll(() => setLanguagePref("vi", { remember: false }));
    afterAll(() => setLanguagePref("en", { remember: false }));
    it("labels the rows in Vietnamese", () => {
      const html = renderToStaticMarkup(<InboxList {...base} />);
      expect(html).toContain("Mở trong Hôm nay");
      expect(html).toContain("Quyết định cần xác nhận");
    });
  });
});

describe("Settings → Assistant (BA15)", () => {
  const settings = { enabled: true, retentionDays: 90, cloud: false, policyOff: false, policyCloudOff: false };
  it("shows the switch, the retention and what was read per source", () => {
    const html = renderToStaticMarkup(<AssistantSettingsPanel settings={settings} projectName="Riverside" sources={[{ family: "outlook", signals: 12, lastRead: "2026-12-16T08:00:00Z", allowed: true }, { family: "teams", signals: 3, allowed: false }]} onSave={noop} onForget={noop} />);
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('value="90"');
    expect(html).toContain("What the assistant read for Riverside");
    expect(html).toContain("Outlook");
    expect(html).toContain("not allowed by policy");
    expect(html).toContain("Delete what was read");
  });

  it("is off and locked when the policy turns it off", () => {
    const html = renderToStaticMarkup(<AssistantSettingsPanel settings={{ ...settings, policyOff: true }} sources={null} onSave={noop} onForget={noop} />);
    expect(html).toMatch(/aria-checked="false"[^>]*disabled=""/);
    expect(html).toContain("No project is open");
  });

  it("has the cloud sorting switch, off by default and locked by the policy (BA16)", () => {
    const off = renderToStaticMarkup(<AssistantSettingsPanel settings={settings} sources={null} onSave={noop} onForget={noop} />);
    expect(off).toMatch(/aria-checked="false" aria-label="Sort with a cloud model"/);
    expect(off).toContain("is never sent your mail, chat or file text");
    const locked = renderToStaticMarkup(<AssistantSettingsPanel settings={{ ...settings, cloud: true, policyCloudOff: true }} sources={null} onSave={noop} onForget={noop} />);
    expect(locked).toMatch(/aria-checked="false" aria-label="Sort with a cloud model" disabled=""/);
    expect(locked).toContain("Turned off by your organization");
  });
});
