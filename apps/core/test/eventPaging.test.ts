import { EPHEMERAL_EVENT_TYPES, type BusEvent, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

const from = { kind: "agent", id: "assistant" } as const;

describe("event pages (O02)", () => {
  function seed(n: number, pinned: number[] = []) {
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const chat = store.createConversation("t");
    for (let i = 1; i <= n; i++) {
      bus.publish(pinned.includes(i)
        ? { conversationId: chat.id, type: "permission.mode", from, payload: { mode: "plan" } }
        : { conversationId: chat.id, runId: "r", type: "tool.call", from, payload: { callId: `c${i}`, toolId: "t", args: {} } } as never);
    }
    return { store, bus, chat };
  }
  const seqs = (l: BusEvent[]) => l.map((e) => e.seq);

  it("returns the newest page oldest first, then pages back with the cursor to seq 1", () => {
    const { store, chat } = seed(25);
    const p1 = store.eventsPage(chat.id, { limit: 10 });
    expect(seqs(p1.events)).toEqual([16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    expect(p1).toMatchObject({ hasMore: true, beforeSeq: 16 });
    const p2 = store.eventsPage(chat.id, { limit: 10, beforeSeq: p1.beforeSeq! });
    expect(seqs(p2.events)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    const p3 = store.eventsPage(chat.id, { limit: 10, beforeSeq: p2.beforeSeq! });
    expect(seqs(p3.events)).toEqual([1, 2, 3, 4, 5]);
    expect(p3.hasMore).toBe(false);
    expect(p3.beforeSeq).toBeUndefined();
    expect(store.eventsPage(chat.id, { limit: 100 })).toMatchObject({ hasMore: false });
  });

  it("puts older state events in front of the first page only", () => {
    const { store, chat } = seed(30, [2, 5, 28]);
    const first = store.eventsPage(chat.id, { limit: 10, pinTypes: new Set(["permission.mode"]) });
    expect(seqs(first.events)).toEqual([2, 5, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
    expect(first.beforeSeq).toBe(21);
    const older = store.eventsPage(chat.id, { limit: 10, beforeSeq: 21, pinTypes: new Set(["permission.mode"]) });
    expect(seqs(older.events)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  });

  it("the first page keeps run.started of every run that has not ended, however old", () => {
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const chat = store.createConversation("t");
    const pub = (type: string, runId?: string) => bus.publish({ conversationId: chat.id, ...(runId ? { runId } : {}), type, from, payload: {} } as never);
    pub("run.started", "done1"); // seq 1: ended below, not pinned
    pub("run.started", "live1"); // seq 2: still running
    pub("model.queued", "live1"); // seq 3
    pub("run.finished", "done1"); // seq 4
    pub("run.started", "dead1"); // seq 5
    pub("run.failed", "dead1"); // seq 6
    for (let i = 0; i < 20; i++) pub("tool.call", "live1");
    const page = store.eventsPage(chat.id, { limit: 10 });
    expect(seqs(page.events).slice(0, 2)).toEqual([2, 3]);
    expect(page.events.slice(2).every((e) => e.seq > 16)).toBe(true);
    expect(page.beforeSeq).toBe(17); // the cursor is the page proper, pinned events do not move it
    const older = store.eventsPage(chat.id, { limit: 10, beforeSeq: 17 });
    expect(seqs(older.events)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  });

  it("filters types in SQL and keeps the order", () => {
    const { store, chat } = seed(10, [3, 7]);
    expect(seqs(store.events(chat.id, 0, ["permission.mode"]))).toEqual([3, 7]);
    expect(seqs(store.events(chat.id, 3, ["permission.mode"]))).toEqual([7]);
  });

  it("the bus gives an ephemeral event the cached last seq", () => {
    const { store, bus, chat } = seed(3);
    const seen: BusEvent[] = [];
    bus.subscribe(chat.id, (e) => seen.push(e));
    let queries = 0;
    const real = store.lastSeq.bind(store);
    store.lastSeq = (id: string) => (queries++, real(id));
    bus.publish({ conversationId: chat.id, type: "message.delta", from, payload: { messageId: "m", text: "a" } } as never);
    bus.publish({ conversationId: chat.id, type: "tool.call", from, payload: { callId: "x", toolId: "t", args: {} } } as never);
    bus.publish({ conversationId: chat.id, type: "message.delta", from, payload: { messageId: "m", text: "b" } } as never);
    expect(seen.map((e) => [e.type, e.seq])).toEqual([["message.delta", 3], ["tool.call", 4], ["message.delta", 4]]);
    expect(EPHEMERAL_EVENT_TYPES.has("message.delta")).toBe(true);
    expect(queries).toBe(0); // the appends of the same bus already told it the seq
  });
});

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

function connect(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=secret-token`);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (d) => {
    inbox.push(JSON.parse(String(d)));
    waiters.splice(0).forEach((w) => w());
  });
  let next = 1;
  const call = <T>(method: string, params: unknown = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      const check = () => {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (!m) return void waiters.push(check);
        "error" in m ? reject(new Error(m.error.message)) : resolve((m as { result: T }).result);
      };
      ws.send(JSON.stringify({ id, method, params }));
      check();
    });
  const open = new Promise<void>((resolve, reject) => (ws.once("open", () => resolve()), ws.once("error", reject)));
  const pushed = () => inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
  return { ws, call, open, inbox, pushed };
}

describe("event pages over the WebSocket (O02)", () => {
  async function boot(n: number) {
    core = await startCore({ ...loadConfig({}), port: 0, token: "secret-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers: new ProviderRegistry(), tools: new ToolHost() });
    const chat = core.store.createConversation("long");
    for (let i = 1; i <= n; i++) core.bus.publish({ conversationId: chat.id, runId: "r", type: "tool.call", from, payload: { callId: `c${i}`, toolId: "t", args: {} } } as never);
    const c = connect(core.port);
    await c.open;
    return { c, chat };
  }
  const settle = () => new Promise((r) => setTimeout(r, 30));

  it("an old client without limit gets every event, as before", async () => {
    const { c, chat } = await boot(60);
    expect(await c.call<BusEvent[]>("conversation.events", { conversationId: chat.id })).toHaveLength(60);
    const r = await c.call<Record<string, unknown>>("events.subscribe", { conversationId: chat.id });
    expect(r).toEqual({ ok: true, replayed: 60 });
    await settle();
    expect(c.pushed()).toHaveLength(60);
    c.ws.close();
  });

  it("limit gives the newest page with a cursor; beforeSeq pages back", async () => {
    const { c, chat } = await boot(60);
    const r = await c.call<{ replayed: number; hasMore: boolean; beforeSeq: number }>("events.subscribe", { conversationId: chat.id, limit: 25 });
    expect(r).toMatchObject({ ok: true, replayed: 25, hasMore: true, beforeSeq: 36 });
    await settle();
    expect(c.pushed().map((e) => e.seq)).toEqual(Array.from({ length: 25 }, (_, i) => 36 + i));
    const older = await c.call<BusEvent[]>("conversation.events", { conversationId: chat.id, limit: 25, beforeSeq: 36 });
    expect(older.map((e) => e.seq)).toEqual(Array.from({ length: 25 }, (_, i) => 11 + i));
    const oldest = await c.call<BusEvent[]>("conversation.events", { conversationId: chat.id, limit: 25, beforeSeq: 11 });
    expect(oldest.map((e) => e.seq)).toEqual(Array.from({ length: 10 }, (_, i) => 1 + i));
    c.ws.close();
  });

  it("a reconnect with afterSeq gets everything after it, whatever the limit, and live events follow", async () => {
    const { c, chat } = await boot(60);
    const r = await c.call<{ replayed: number; hasMore?: boolean }>("events.subscribe", { conversationId: chat.id, afterSeq: 20, limit: 5 });
    expect(r).toEqual({ ok: true, replayed: 40, hasMore: false });
    core!.bus.publish({ conversationId: chat.id, type: "tool.call", from, payload: { callId: "live", toolId: "t", args: {} } } as never);
    await settle();
    const got = c.pushed().map((e) => e.seq);
    expect(got.slice(0, 3)).toEqual([21, 22, 23]);
    expect(got.at(-1)).toBe(61);
    expect(new Set(got).size).toBe(got.length);
    c.ws.close();
  });
});
