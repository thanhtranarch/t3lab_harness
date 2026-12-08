import type { BusEvent } from "@t3lab/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { CoreClient, setDemoSocket } from "./client";

type Req = { id: number; method: string; params: Record<string, unknown> };

/** A socket that records requests and answers them from `history`; tests push events by hand. */
class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket;
  readyState = 1;
  sent: Req[] = [];
  onopen?: () => void;
  onmessage?: (m: { data: string }) => void;
  onclose?: (e: { code: number }) => void;
  constructor(_url: string) {
    FakeSocket.last = this;
    setTimeout(() => this.onopen?.(), 0);
  }
  send(raw: string) {
    const r = JSON.parse(raw) as Req;
    this.sent.push(r);
    const result = r.method === "conversation.events" ? history.filter((e) => e.seq > ((r.params.afterSeq as number) ?? 0)) : {};
    setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id: r.id, result }) }), 0);
  }
  close() {}
  push(e: BusEvent) {
    this.onmessage?.({ data: JSON.stringify({ type: "event", event: e }) });
  }
  count(method: string) {
    return this.sent.filter((r) => r.method === method);
  }
}

let history: BusEvent[] = [];
const ev = (seq: number, type = "message.completed", conversationId = "c1"): BusEvent => ({ id: `${conversationId}-${type}-${seq}`, conversationId, seq, type, ts: 0, payload: {} }) as unknown as BusEvent;
const tick = () => new Promise((r) => setTimeout(r, 5));
const seqs = (l: BusEvent[]) => l.map((e) => e.seq);

async function setup() {
  const c = new CoreClient({ port: 1, token: "t" });
  c.connect();
  await tick();
  return { c, ws: FakeSocket.last };
}

beforeEach(() => {
  history = [];
  (globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;
  setDemoSocket(FakeSocket as unknown as typeof WebSocket);
});

describe("watchChat (N04a)", () => {
  it("two watchers on one chat: the second replays from conversation.events to itself only", async () => {
    const { c, ws } = await setup();
    const a: BusEvent[] = [];
    const b: BusEvent[] = [];
    const pa = c.watchChat("c1", (e) => a.push(e));
    await tick();
    ws.push(ev(1));
    ws.push(ev(2));
    await pa;
    history = [ev(1), ev(2)];
    await c.watchChat("c1", (e) => b.push(e));
    expect(seqs(a)).toEqual([1, 2]);
    expect(seqs(b)).toEqual([1, 2]);
    expect(ws.count("events.subscribe")).toHaveLength(1);
    expect(ws.count("conversation.events")).toHaveLength(1);
    ws.push(ev(3));
    expect(seqs(a)).toEqual([1, 2, 3]);
    expect(seqs(b)).toEqual([1, 2, 3]);
  });

  it("a live event during the replay is delivered after it, once", async () => {
    const { c, ws } = await setup();
    await c.subscribe("c1");
    history = [ev(1), ev(2)];
    const got: BusEvent[] = [];
    const p = c.watchChat("c1", (e) => got.push(e));
    ws.push(ev(3));
    ws.push(ev(2));
    await p;
    expect(seqs(got)).toEqual([1, 2, 3]);
  });

  it("subscribe first, then a watcher: the watcher replays by conversation.events", async () => {
    const { c, ws } = await setup();
    const view: BusEvent[] = [];
    c.onEvent((e) => view.push(e));
    await c.subscribe("c1");
    ws.push(ev(1));
    history = [ev(1)];
    const got: BusEvent[] = [];
    await c.watchChat("c1", (e) => got.push(e));
    expect(seqs(got)).toEqual([1]);
    expect(ws.count("events.subscribe")).toHaveLength(1);
    ws.push(ev(2));
    expect(seqs(view)).toEqual([1, 2]);
    expect(seqs(got)).toEqual([1, 2]);
  });

  it("a watcher first, then subscribe: subscribe asks again from 0 and neither side sees an event twice", async () => {
    const { c, ws } = await setup();
    const got: BusEvent[] = [];
    const p = c.watchChat("c1", (e) => got.push(e));
    await tick();
    ws.push(ev(1));
    ws.push(ev(2));
    await p;
    const view: BusEvent[] = [];
    c.onEvent((e) => view.push(e));
    await c.subscribe("c1");
    expect(ws.count("events.subscribe").map((r) => r.params.afterSeq)).toEqual([0, 0]);
    ws.push(ev(1)); // the second replay
    ws.push(ev(2));
    ws.push(ev(3));
    expect(seqs(view)).toEqual([1, 2, 3]);
    expect(seqs(got)).toEqual([1, 2, 3]);
  });

  it("unsubscribe keeps the server subscription while a watcher remains", async () => {
    const { c, ws } = await setup();
    await c.subscribe("c1");
    const stop = await c.watchChat("c1", () => {});
    await c.unsubscribe("c1");
    expect(ws.count("events.unsubscribe")).toHaveLength(0);
    stop();
    await tick();
    expect(ws.count("events.unsubscribe")).toHaveLength(1);
  });

  it("the last watcher leaving unsubscribes; one of two does not; a held subscribe keeps it", async () => {
    const { c, ws } = await setup();
    const s1 = await c.watchChat("c1", () => {});
    const s2 = await c.watchChat("c1", () => {});
    s1();
    await tick();
    expect(ws.count("events.unsubscribe")).toHaveLength(0);
    s2();
    await tick();
    expect(ws.count("events.unsubscribe")).toHaveLength(1);
    // with the Chat view subscribed, the last watcher leaving keeps the subscription
    await c.subscribe("c2");
    const s3 = await c.watchChat("c2", () => {});
    s3();
    await tick();
    expect(ws.count("events.unsubscribe")).toHaveLength(1);
    await c.unsubscribe("c2");
    expect(ws.count("events.unsubscribe")).toHaveLength(2);
  });

  it("a reconnect resumes from the last seq and a watcher does not see repeats", async () => {
    const { c, ws } = await setup();
    const got: BusEvent[] = [];
    const p = c.watchChat("c1", (e) => got.push(e));
    await tick();
    ws.push(ev(1));
    ws.push(ev(2));
    await p;
    ws.onclose?.({ code: 1006 });
    await new Promise((r) => setTimeout(r, 400));
    const ws2 = FakeSocket.last;
    expect(ws2).not.toBe(ws);
    expect(ws2.count("events.subscribe").map((r) => r.params.afterSeq)).toEqual([2]);
    ws2.push(ev(2));
    ws2.push(ev(3));
    expect(seqs(got)).toEqual([1, 2, 3]);
  });

  it("streaming deltas reach both watchers", async () => {
    const { c, ws } = await setup();
    const a: BusEvent[] = [];
    const b: BusEvent[] = [];
    await c.watchChat("c1", (e) => a.push(e));
    await c.watchChat("c1", (e) => b.push(e));
    ws.push(ev(1, "message.delta"));
    ws.push(ev(1, "message.delta"));
    ws.push(ev(1, "reasoning.delta"));
    expect(a.map((e) => e.type)).toEqual(["message.delta", "message.delta", "reasoning.delta"]);
    expect(b.map((e) => e.type)).toEqual(a.map((e) => e.type));
  });

  it("each event once per watcher; other chats are not delivered", async () => {
    const { c, ws } = await setup();
    const a: BusEvent[] = [];
    await c.watchChat("c1", (e) => a.push(e));
    ws.push(ev(1));
    ws.push(ev(1));
    ws.push(ev(2));
    ws.push(ev(1, "message.completed", "c2"));
    expect(seqs(a)).toEqual([1, 2]);
  });
});
