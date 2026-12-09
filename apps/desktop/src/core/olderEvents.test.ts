import { EVENT_PAGE_SIZE, type BusEvent } from "@t3lab/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { CoreClient, setDemoSocket } from "./client";
import { loadOlderPage, nearTop, rememberScroll, restoreScroll } from "./olderEvents";
import { foldEvents, mergeOlderEvents, reduceThread, emptyThread } from "./thread";

type Req = { id: number; method: string; params: Record<string, unknown> };

const CHAT = "c1";
const EPHEMERAL_SEQ = 99_999;
let history: BusEvent[] = [];
const msg = (seq: number): BusEvent =>
  ({ id: `m${seq}`, conversationId: CHAT, seq, type: "message.created", ts: new Date(1_700_000_000_000 + seq * 1000).toISOString(), runId: "r", from: { kind: "user", id: "me" }, payload: { messageId: `m${seq}`, role: "user", text: `text ${seq}` } }) as unknown as BusEvent;
const mode = (seq: number): BusEvent => ({ id: `p${seq}`, conversationId: CHAT, seq, type: "permission.mode", ts: new Date(1_700_000_000_000 + seq * 1000).toISOString(), from: { kind: "user", id: "me" }, payload: { mode: "plan" } }) as unknown as BusEvent;

/** A Core with `history`: pages like the real one (newest `limit`, `beforeSeq`, no limit = all, afterSeq > 0 = all after it). */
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
    const { limit, beforeSeq, afterSeq = 0 } = r.params as { limit?: number; beforeSeq?: number; afterSeq?: number };
    let events = history.filter((e) => e.seq > afterSeq);
    let more = false;
    if (limit && afterSeq === 0) {
      const below = history.filter((e) => e.seq < (beforeSeq ?? Infinity));
      more = below.length > limit;
      events = below.slice(-limit);
    }
    const reply = (result: unknown) => setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id: r.id, result }) }), 0);
    if (r.method === "conversation.events") return reply(events);
    if (r.method === "events.subscribe") {
      for (const event of events) this.onmessage?.({ data: JSON.stringify({ type: "event", event }) });
      return reply({ ok: true, replayed: events.length, ...(limit ? { hasMore: more, ...(more ? { beforeSeq: events[0]!.seq } : {}) } : {}) });
    }
    reply({});
  }
  close() {}
  push(e: BusEvent) {
    this.onmessage?.({ data: JSON.stringify({ type: "event", event: e }) });
  }
  count(method: string) {
    return this.sent.filter((r) => r.method === method);
  }
}
const tick = () => new Promise((r) => setTimeout(r, 5));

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

describe("older events (O02)", () => {
  it("opens on the newest page, then loadOlder pages back until nothing is left", async () => {
    history = Array.from({ length: EVENT_PAGE_SIZE * 2 + 30 }, (_, i) => msg(i + 1));
    const { c, ws } = await setup();
    const seen: BusEvent[] = [];
    c.onEvent((e) => seen.push(e));
    await c.subscribe(CHAT);
    expect(ws.count("events.subscribe")[0]!.params).toMatchObject({ afterSeq: 0, limit: EVENT_PAGE_SIZE });
    expect(seen).toHaveLength(EVENT_PAGE_SIZE);
    expect(seen[0]!.seq).toBe(2031);
    expect(c.hasOlder(CHAT)).toBe(true);
    const p2 = await c.loadOlder(CHAT);
    expect(p2).toHaveLength(EVENT_PAGE_SIZE);
    expect(p2[0]!.seq).toBe(31);
    expect(c.hasOlder(CHAT)).toBe(true);
    const p3 = await c.loadOlder(CHAT);
    expect(p3.map((e) => e.seq)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(c.hasOlder(CHAT)).toBe(false);
    expect(await c.loadOlder(CHAT)).toEqual([]);
    expect(seen).toHaveLength(EVENT_PAGE_SIZE); // older pages are returned, not pushed as live events
  });

  it("a short chat has no older page", async () => {
    history = [msg(1), msg(2)];
    const { c } = await setup();
    await c.subscribe(CHAT);
    expect(c.hasOlder(CHAT)).toBe(false);
  });

  it("a reconnect asks after the last seq seen, without limit", async () => {
    history = [msg(1), msg(2), msg(3)];
    const { c, ws } = await setup();
    await c.subscribe(CHAT);
    ws.push(msg(4));
    ws.onopen?.(); // the socket came back
    await tick();
    const calls = ws.count("events.subscribe");
    expect(calls.at(-1)!.params).toEqual({ conversationId: CHAT, afterSeq: 4 });
  });

  it("older events folded with the first page give the thread of the whole chat, state events once", () => {
    history = [mode(1), ...Array.from({ length: 30 }, (_, i) => msg(i + 2)), mode(40)];
    const first = [history[0]!, ...history.slice(-10)]; // the page, and the state event the Core put in front of it
    const older = history.slice(0, 25); // the page before, which repeats that state event
    const merged = mergeOlderEvents(first, older);
    expect(merged.map((e) => e.seq)).toEqual([...Array.from({ length: 25 }, (_, i) => i + 1), ...history.slice(-10).map((e) => e.seq).filter((q) => q > 25)]);
    const whole = merged.reduce(reduceThread, emptyThread);
    expect(foldEvents(merged)).toEqual(whole);
    expect(foldEvents(merged).messages.map((m) => m.id)).toEqual(merged.filter((e) => e.type === "message.created").map((e) => e.id));
  });

  it("scrolling to the top loads the older page above and keeps the reader's place", async () => {
    history = Array.from({ length: EVENT_PAGE_SIZE + 50 }, (_, i) => msg(i + 1));
    const { c } = await setup();
    const shown: BusEvent[] = [];
    c.onEvent((e) => shown.push(e));
    await c.subscribe(CHAT);
    expect(foldEvents(shown).messages).toHaveLength(EVENT_PAGE_SIZE);
    const box = { scrollHeight: 4000, scrollTop: 40 };
    expect(nearTop(box)).toBe(true);
    const kept = rememberScroll(box);
    const page = await loadOlderPage(c, CHAT, shown, foldEvents(shown));
    expect(page).toBeDefined();
    expect(page!.thread.messages).toHaveLength(EVENT_PAGE_SIZE + 50);
    expect(page!.thread.messages[0]!.id).toBe("m1");
    expect(page!.events.map((e) => e.seq)).toEqual(Array.from({ length: EVENT_PAGE_SIZE + 50 }, (_, i) => i + 1));
    box.scrollHeight = 4000 + 1500; // the older messages made the list taller
    restoreScroll(box, kept);
    expect(box.scrollTop).toBe(1540);
    expect(nearTop(box)).toBe(false);
    expect(await loadOlderPage(c, CHAT, page!.events, page!.thread)).toBeUndefined(); // nothing older now
  });

  it("loading older while a message streams keeps the text written so far, also across stored events", async () => {
    history = Array.from({ length: EVENT_PAGE_SIZE + 50 }, (_, i) => msg(i + 1));
    const { c } = await setup();
    const shown: BusEvent[] = [];
    c.onEvent((e) => shown.push(e));
    await c.subscribe(CHAT);
    const delta = (text: string): BusEvent => ({ id: `d-${text}`, conversationId: CHAT, seq: 0, type: "message.delta", ts: "2023-11-14T00:00:00.000Z", runId: "r", from: { kind: "agent", id: "a" }, payload: { messageId: "live", text } }) as unknown as BusEvent;
    // Two deltas, a stored event (a tool call) between them, one more delta: all of it is in memory only.
    const stored = [...shown, delta("Hello "), { ...msg(EPHEMERAL_SEQ), id: "tc", type: "tool.call", payload: { callId: "k", toolId: "t", args: {} } } as unknown as BusEvent, delta("wor"), delta("ld")];
    const live = stored.reduce(reduceThread, emptyThread);
    expect(live.messages.find((m) => m.id === "live")?.text).toBe("Hello world");
    const page = await loadOlderPage(c, CHAT, shown, live);
    const written = page!.thread.messages.find((m) => m.id === "live");
    expect(written).toMatchObject({ text: "Hello world", streaming: true });
    expect(page!.thread.messages[0]!.id).toBe("m1");
    expect(page!.thread.messages.filter((m) => m.id === "live")).toHaveLength(1);
  });
});
