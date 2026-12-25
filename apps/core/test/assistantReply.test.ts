/** BA48: the reply draft, "Make issue" and "Make task" of a card. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantReplyDraft, AssistantTaskCard } from "@t3lab/protocol";
import { assistantRpc } from "../src/api/assistantRpc.js";
import type { SignalDraft } from "../src/assistant/localSources.js";
import { setup } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

const rpc = <T = AssistantTaskCard>(s: ReturnType<typeof setup>, method: string, params: Record<string, unknown>) => assistantRpc({ assistant: s.service }, method, params) as Promise<T>;
const item = (projectId: string, id: string, title: string, kind: SignalDraft["input"]["kind"], source: SignalDraft["input"]["source"] = "outlook"): SignalDraft => ({
  input: { projectId, source, externalId: id, threadId: "t1", time: "2026-12-14T02:00:00.000Z", author: "Minh", title, excerpt: "", kind },
  hints: { event: "new" },
});
const asked = (s: ReturnType<typeof setup>) => s.service.ingest([item(s.project.id, "m1", "Can we lower the duct at L12?", "question")]).cardIds[0]!;

describe("reply draft", () => {
  it("cites the card's signals in every sentence and changes nothing", async () => {
    const s = setup();
    const id = asked(s);
    const before = s.store.getCard(id);
    const r = await rpc<AssistantReplyDraft>(s, "assistant.replyDraft", { id, lang: "en" });
    expect(r.to).toBe("Minh");
    expect(r.text).toContain("Can we lower the duct at L12?");
    for (const x of r.sentences) {
      expect(x.signalIds.length).toBeGreaterThan(0);
      for (const sig of x.signalIds) expect(before!.signalIds).toContain(sig);
    }
    expect(s.store.getCard(id)).toEqual(before);
  });

  it("refuses when the newest line asks nothing", async () => {
    const s = setup();
    const id = asked(s);
    s.clock.t += 60_000;
    s.service.answer(id, "Yes, 100 mm", "Lan");
    await expect(rpc(s, "assistant.replyDraft", { id })).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("Make issue", () => {
  it("files an open issue and sets issueId on the card; the next scan makes no second card", async () => {
    const s = setup();
    const id = asked(s);
    const card = await rpc(s, "assistant.makeIssue", { id });
    const [issue] = s.issues.list(s.project.id);
    expect(card.links.issueId).toBe(issue!.id);
    expect(issue).toMatchObject({ title: card.title, status: "open", source: { kind: "manual" } });
    expect(issue!.description).toContain("Can we lower the duct at L12?");
    await s.service.scan(s.project.id);
    expect(s.store.cards(s.project.id, { closed: true }).map((c) => c.id)).toEqual([id]);
    expect((s.store.getCard(id) as AssistantTaskCard).links.issueId).toBe(issue!.id);
    // Its own issue is not a new question: the reply is still to Minh.
    expect((await rpc<AssistantReplyDraft>(s, "assistant.replyDraft", { id })).to).toBe("Minh");
    await expect(rpc(s, "assistant.makeIssue", { id })).rejects.toMatchObject({ code: "bad_request" });
    expect(s.issues.list(s.project.id)).toHaveLength(1);
  });

  it("does not open the task again when it is done before the next scan", async () => {
    const s = setup();
    const id = asked(s);
    await rpc(s, "assistant.makeIssue", { id });
    s.service.setState(id, { action: "accept" });
    s.service.setState(id, { action: "done" });
    await s.service.scan(s.project.id);
    expect((s.store.getCard(id) as AssistantTaskCard).state).toBe("done");
    await expect(rpc(s, "assistant.makeIssue", { id })).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("Make task", () => {
  it("turns an update into a proposed task that stays one", async () => {
    const s = setup();
    const id = s.service.ingest([item(s.project.id, "f1", "Sheet A-101 reissued", "change")]).cardIds[0]!;
    expect(s.store.getCard(id)!.kind).toBe("update");
    await expect(rpc(s, "assistant.makeIssue", { id })).rejects.toMatchObject({ code: "bad_request" });
    const card = await rpc(s, "assistant.makeTask", { id });
    expect(card).toMatchObject({ id, kind: "task", state: "proposed" });
    expect(card.timeline).toHaveLength(1);
    s.service.ingest([item(s.project.id, "f2", "Sheet A-101 reissued again", "change")]);
    expect(s.store.getCard(id)!.kind).toBe("task");
    await expect(rpc(s, "assistant.makeTask", { id })).rejects.toMatchObject({ code: "bad_request" });
  });
});
