import { describe, expect, it } from "vitest";
import { answer, demoSocket, type DemoFixture } from "./socket";
import { DEMO_PROJECT, todayDemoMethods, withTodayDemo } from "./today";
import fixture from "./fixture.json";

const fx: DemoFixture = {
  calls: {
    "project.list": [{ params: {}, result: [{ id: "p1" }] }],
    "conversation.list": [{ params: { projectId: "p1" }, result: [{ id: "c1" }] }, { params: { projectId: "p2" }, result: [] }],
  },
  events: {},
};

describe("demo socket", () => {
  it("answers a recorded call by its params, ignoring clientRequestId and key order", () => {
    expect(answer(fx, "conversation.list", { projectId: "p2" })).toMatchObject({ result: [] });
    expect(answer(fx, "project.list", { clientRequestId: "x" })).toMatchObject({ result: [{ id: "p1" }] });
  });

  it("lets a read fall back to another recorded answer, never a write", () => {
    expect(answer(fx, "conversation.list", { projectId: "p9" })).toMatchObject({ result: [{ id: "c1" }] });
    expect(answer(fx, "chat.send", { text: "hi" })).toBeUndefined();
  });

  it("ships a fixture without this machine's paths, proxy or names", () => {
    const text = JSON.stringify(fixture);
    for (const bad of ["/tmp/", "/root/", "/home/", "claude-0", "45343", "anthropic.com"]) expect(text, bad).not.toContain(bad);
    expect(((fixture as unknown as DemoFixture).calls["project.list"]![0]!.result as { name: string }[])[0]).toMatchObject({ name: "Riverside Residences" });
  });
});

describe("demo socket: the assistant (TK11)", () => {
  const NOW = new Date(2026, 11, 15, 10, 0, 0);
  const demo = () => withTodayDemo(fixture as unknown as DemoFixture, NOW);
  const get = <T,>(f: DemoFixture, method: string, params: unknown = {}) => f.live!(method, params)?.result as T;
  const p = { projectId: DEMO_PROJECT };

  it("lists the faked methods", () => {
    expect(todayDemoMethods(NOW)).toEqual([
      "assistant.ask", "assistant.brief.get", "assistant.calendar", "assistant.card", "assistant.cards", "assistant.context", "assistant.correct", "assistant.digest", "assistant.edit", "assistant.inbox",
      "assistant.makeIssue", "assistant.makeTask", "assistant.note", "assistant.order", "assistant.outlook.get", "assistant.people", "assistant.replyDraft", "assistant.setState", "assistant.settings.get", "assistant.snooze", "assistant.sources", "assistant.specs",
      "assistant.taskSources.get", "assistant.team", "assistant.week", "assistant.week.set", "assistant.whoToAsk", "assistant.zoneMap", "assistant.zones.get", "microsoft.status",
    ]);
  });

  it("answers every read, with a signed-out Microsoft account", () => {
    const f = demo();
    const writes = ["assistant.setState", "assistant.snooze", "assistant.edit", "assistant.note", "assistant.order", "assistant.correct", "assistant.makeIssue", "assistant.makeTask"];
    for (const m of todayDemoMethods(NOW).filter((x) => !writes.includes(x))) expect(f.live!(m, { ...p, id: "card_demo_clash" }), m).toBeDefined();
    expect(get(f, "microsoft.status")).toMatchObject({ state: "signed-out" });
    expect(f.live!("assistant.week.set", { plan: { day: 2, time: "09:00", on: true } })).toBeUndefined();
    expect(f.live!("assistant.settings.set", { enabled: false })).toBeUndefined();
  });

  it("reply draft, Make issue and Make task answer with sample data (BA48)", () => {
    const f = demo();
    expect(get(f, "assistant.replyDraft", { id: "card_demo_exhaust", lang: "vi" })).toMatchObject({ sentences: [{ signalIds: ["sig_demo_k1"] }] });
    expect(get(f, "assistant.makeIssue", { id: "card_demo_exhaust" })).toMatchObject({ links: { issueId: expect.any(String) } });
    expect(f.live!("assistant.makeTask", { id: "card_demo_exhaust" })).toBeUndefined();
    expect(get(f, "assistant.makeTask", { id: "card_demo_sheet" })).toMatchObject({ kind: "task", state: "proposed" });
  });

  it("has two sample cards from Outlook and one from Zalo, and a clash step link that is not dead", () => {
    const f = demo();
    const { cards } = get<{ cards: { title: string; timeline: { source: string }[] }[] }>(f, "assistant.cards", { ...p, closed: true });
    const samples = cards.filter((c) => c.title.startsWith("Sample"));
    expect(samples.map((c) => c.timeline[0]!.source).sort()).toEqual(["outlook", "outlook", "zalo"]);
    const skills = answer(f, "skills.list", p)!.result as { slug: string }[];
    expect(skills.map((s) => s.slug)).toContain("revizto-clash-plan");
  });

  it("changes a card in memory on Accept, Done and Snooze, over the socket", async () => {
    const Socket = demoSocket(demo());
    const ws = new Socket("ws://demo");
    let id = 0;
    const call = (method: string, params: unknown) => new Promise<{ result?: { state: string; snoozedUntil?: string }; error?: unknown }>((done) => {
      ws.onmessage = (e: MessageEvent) => done(JSON.parse(e.data as string));
      ws.send(JSON.stringify({ id: ++id, method, params }));
    });
    const card = { id: "card_demo_clash" };
    expect((await call("assistant.setState", { ...card, action: "accept" })).result?.state).toBe("accepted");
    expect((await call("assistant.snooze", { ...card, preset: "tomorrow" })).result?.snoozedUntil).toBeTruthy();
    expect((await call("assistant.setState", { ...card, action: "done" })).result?.state).toBe("done");
    expect(((await call("assistant.card", card)).result as unknown as { card: { state: string } }).card.state).toBe("done");
    expect((await call("assistant.setState", { ...card, action: "accept" })).error).toMatchObject({ code: "demo" });
    ws.close();
  });
});
