/** BA33 task basics and BA18 paste: snooze, assign with follow-up, quick add, the calendar strip. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantCalendarDay, AssistantCard, AssistantTaskCard } from "@t3lab/protocol";
import { assistantRpc } from "../src/api/assistantRpc.js";
import { eventSignal } from "../src/assistant/msGraph/calendar.js";
import { setup } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

const rpc = (service: ReturnType<typeof setup>["service"], method: string, params: Record<string, unknown>) => assistantRpc({ assistant: service }, method, params);

describe("quick add and paste (BA33, BA18)", () => {
  it("a pasted Vietnamese Zalo message about tầng 12 becomes a card in zone L12 with its due date", async () => {
    const { service, project } = setup({ start: "2026-12-17T03:00:00.000Z" });
    const r = (await rpc(service, "assistant.add", { projectId: project.id, text: "Anh ơi, kiểm tra giúp em ống chữa cháy tầng 12 trước thứ 6 nhé", source: "zalo-shared" })) as { cardIds: string[]; signals: number };
    expect(r.signals).toBe(1);
    const { card, signals } = service.card(r.cardIds[0]!)!;
    expect(card.zone?.value).toBe("t-l12");
    expect(card.kind).toBe("task");
    expect((card as AssistantTaskCard).due).toMatchObject({ date: "2026-12-18", from: "the pasted message" });
    expect(signals[0]!.source).toBe("zalo-shared");
  });

  it("typed text with a question mark is a question; empty text is refused", async () => {
    const { service, project } = setup();
    const r = (await rpc(service, "assistant.add", { projectId: project.id, text: "Which ceiling height at the L12 lobby?" })) as { cardIds: string[] };
    expect(service.card(r.cardIds[0]!)!.signals[0]!.kind).toBe("question");
    await expect(rpc(service, "assistant.add", { projectId: project.id, text: "   " })).rejects.toBeTruthy();
  });
});

describe("snooze and assign (BA33)", () => {
  it("snoozes a card to tomorrow, keeps it through a new signal, and it comes back", async () => {
    const { service, project, clock } = setup({ start: "2026-12-17T03:00:00.000Z" });
    const { cardIds } = service.add(project.id, "Re-route the sprinkler main at L12");
    const id = cardIds[0]!;
    const snoozed = (await rpc(service, "assistant.snooze", { id, preset: "tomorrow" })) as AssistantTaskCard;
    expect(Date.parse(snoozed.snoozedUntil!)).toBeGreaterThan(clock.t);
    service.add(project.id, "Another one at L12 lobby");
    const order = service.cards(project.id).cards.map((c) => c.id);
    expect(order[order.length - 1]).toBe(id);
    expect((service.card(id)!.card as AssistantTaskCard).snoozedUntil).toBe(snoozed.snoozedUntil);
    clock.t = Date.parse(snoozed.snoozedUntil!) + 60_000;
    const woken = (await rpc(service, "assistant.snooze", { id, until: null })) as AssistantTaskCard;
    expect(woken.snoozedUntil).toBeUndefined();
    await expect(rpc(service, "assistant.snooze", { id, until: "2000-01-01T00:00:00.000Z" })).rejects.toBeTruthy();
  });

  it("assigns with a follow-up that ranks the card up on its day, and offers names", async () => {
    const { service, project, clock } = setup({ start: "2026-12-17T03:00:00.000Z" });
    const { cardIds } = service.add(project.id, "Check the L12 corridor ceiling");
    const id = cardIds[0]!;
    const a = (await rpc(service, "assistant.assign", { id, name: "Minh", followUp: "2026-12-19" })) as AssistantTaskCard;
    expect(a.assignee).toMatchObject({ name: "Minh", followUp: "2026-12-19" });
    expect(await rpc(service, "assistant.people", { projectId: project.id })).toContain("Minh");
    clock.t = Date.parse("2026-12-19T03:00:00.000Z");
    const card = service.cards(project.id).cards.find((c) => c.id === id) as AssistantCard;
    expect(card.rankWhy).toContain("Follow up with Minh");
    const cleared = (await rpc(service, "assistant.assign", { id, name: null })) as AssistantTaskCard;
    expect(cleared.assignee).toBeUndefined();
  });
});

describe("calendar strip (BA33)", () => {
  it("shows an Outlook meeting with the cards that cite it, and due cards", async () => {
    const { service, project } = setup({ start: "2026-12-17T03:00:00.000Z" });
    const meeting = eventSignal(project.id, { id: "ev1", subject: "MEP coordination L12", start: { dateTime: "2026-12-18T02:00:00.0000000" }, lastModifiedDateTime: "2026-12-16T02:00:00Z", webLink: "https://outlook.office.com/calendar/item/1" } as never, new Date())!;
    service.ingest([meeting]);
    service.add(project.id, "Send the L12 lobby drawings by 20/12");
    const days = (await rpc(service, "assistant.calendar", { projectId: project.id })) as AssistantCalendarDay[];
    const meet = days.flatMap((d) => d.items).find((i) => i.kind === "meeting")!;
    expect(meet.title).toBe("MEP coordination L12");
    expect(meet.link).toBe("https://outlook.office.com/calendar/item/1");
    expect(days.some((d) => d.date === "2026-12-20" && d.items.some((i) => i.kind === "due"))).toBe(true);
  });
});

/** 200 lines of a site group chat, exported with WhatsApp's own Export chat (Android, day first). */
function exportedChat(): string {
  const out = ["17/12/2026, 08:00 - Messages and calls are end-to-end encrypted. No one outside of this chat can read them."];
  const talk = [
    ["Lan", "Chào cả nhà"],
    ["Minh", "Anh Hùng kiểm tra giúp em ống chữa cháy tầng 12 trước thứ 6 nhé"],
    ["Hùng", "Ok em"],
    ["Lan", "<Media omitted>"],
    ["Minh", "Cao độ trần hành lang tầng 12 là bao nhiêu?"],
    ["Hùng", "haha"],
  ];
  for (let i = 0; out.length < 200; i++) {
    const [who, text] = talk[i % talk.length]!;
    const min = 1 + i;
    out.push(`17/12/2026, ${String(8 + Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")} - ${who}: ${text}`);
  }
  return out.join("\n");
}

describe("WhatsApp export import (BA40)", () => {
  it("an exported chat of 200 lines becomes cards in zone L12; small talk is skipped; a second import adds nothing", async () => {
    const { service, project } = setup({ start: "2026-12-17T10:00:00.000Z" });
    const text = exportedChat();
    expect(text.split("\n").length).toBe(200);
    const r = (await rpc(service, "assistant.import", { projectId: project.id, source: "whatsapp-shared", name: "WhatsApp Chat with Hotel site.txt", text })) as { messages: number; kept: number; signals: number; cardIds: string[] };
    expect(r.messages).toBe(199);
    expect(r.kept).toBe(66); // the requests and the questions, a third of the lines
    expect(r.signals).toBe(66);
    const cards = service.cards(project.id).cards;
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) expect(c.zone?.value.startsWith("t-l12")).toBe(true);
    const again = (await rpc(service, "assistant.import", { projectId: project.id, source: "whatsapp-shared", name: "x.txt", text })) as { signals: number };
    expect(again.signals).toBe(0);
  });

  it("a file that is not an export is refused", async () => {
    const { service, project } = setup();
    await expect(rpc(service, "assistant.import", { projectId: project.id, source: "whatsapp-shared", name: "notes.txt", text: "just some notes" })).rejects.toThrow(/Export chat/);
  });
});
