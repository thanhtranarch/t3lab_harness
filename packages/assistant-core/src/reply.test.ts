import { describe, expect, it } from "vitest";
import type { TaskCard, TimelineLine } from "./cards.js";
import { lineToAnswer, replyDraft } from "./reply.js";

const line = (signalId: string, kind: TimelineLine["kind"], time: string, text: string, author?: string, source: TimelineLine["source"] = "outlook"): TimelineLine => ({ signalId, source, kind, time, text, ...(author ? { author } : {}) });
const task = (timeline: TimelineLine[], patch: Partial<TaskCard> = {}): TaskCard => ({
  id: "c1", kind: "task", state: "proposed", projectId: "p1", title: "Re-route the duct at L12", summary: [], timeline, resources: [], signalIds: timeline.map((l) => l.signalId), steps: [], links: {}, history: [],
  createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z", ...patch,
});

const asked = line("s3", "question", "2026-12-14T03:00:00.000Z", "Can we lower the duct at L12?", "Minh");
const decided = line("s2", "decision", "2026-12-12T03:00:00.000Z", "Keep 2700 clear height", "Lan");
const invite = line("s1", "deadline", "2026-12-11T03:00:00.000Z", "Submit by Friday");

describe("reply draft (BA48)", () => {
  const card = task([invite, asked, decided], { due: { date: "2026-12-18", from: "mail", signalId: "s1" } });

  it.each(["en", "vi"] as const)("every sentence cites a signal of the card (%s)", (lang) => {
    const r = replyDraft(card, lang)!;
    expect(r.sentences.length).toBe(4);
    for (const s of r.sentences) {
      expect(s.signalIds.length, s.text).toBeGreaterThan(0);
      for (const id of s.signalIds) expect(card.signalIds, s.text).toContain(id);
    }
    expect(r.text).toBe(r.sentences.map((s) => s.text).join(" "));
    expect(r.text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("says what was asked, decided, due and missing, from the lines only", () => {
    expect(replyDraft(card, "en")).toEqual({
      to: "Minh",
      sentences: [
        { text: 'Hi Minh, about your question of 14 Dec 2026: "Can we lower the duct at L12?".', signalIds: ["s3"] },
        { text: 'Decided: "Keep 2700 clear height" (Lan, 12 Dec 2026).', signalIds: ["s2"] },
        { text: "The due date noted is 18 Dec 2026.", signalIds: ["s1"] },
        { text: "Could you confirm: beam depth, wall fire rating, approved product?", signalIds: ["s3"] },
      ],
      text: expect.any(String),
    });
    expect(replyDraft(card, "vi")!.sentences[0]!.text).toBe('Chào Minh, về câu hỏi ngày 14/12/2026: "Can we lower the duct at L12?".');
  });

  it("leaves out a due date with no source, and greets without a name", () => {
    const r = replyDraft(task([line("s1", "request", "2026-12-14T03:00:00.000Z", "Please send the minutes")], { title: "Minutes", due: { date: "2026-12-18", from: "set by you" }, dueBy: "user" }), "en")!;
    expect(r.sentences).toEqual([{ text: 'Hi, about your request of 14 Dec 2026: "Please send the minutes".', signalIds: ["s1"] }]);
    expect(r.to).toBeUndefined();
  });

  it("drafts only when the newest line asks; the card's own issue does not count as a line", () => {
    expect(replyDraft(task([asked, line("s9", "decision", "2026-12-15T03:00:00.000Z", "OK at 2650")]), "en")).toBeUndefined();
    expect(replyDraft(task([]), "en")).toBeUndefined();
    expect(lineToAnswer(task([asked, line("s9", "request", "2026-12-15T03:00:00.000Z", "New issue: Duct", "You", "issue")]))?.signalId).toBe("s3");
    expect(lineToAnswer(task([line("s9", "request", "2026-12-15T03:00:00.000Z", "New issue: Duct", "You", "issue")]))).toBeUndefined();
  });
});
