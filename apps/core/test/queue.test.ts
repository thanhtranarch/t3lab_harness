import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_GUARDS,
  tokensPerSecond,
  type BusEvent,
  type ChatRequest,
  type GuardSettings,
  type ModelQueuedPayload,
  type ModelRequestPayload,
  type ModelResponsePayload,
  type ProviderAdapter,
  type ServerMessage,
  type StreamEvent,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { InferenceQueue, queuedChat, type QueueSlot } from "../src/providers/queue.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { MockAdapter } from "../src/providers/mock.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tick = () => new Promise((r) => setImmediate(r));

/** A slow local server: waits `firstMs`, then sends `chunks` text pieces `gapMs` apart. Counts its calls. */
function slowAdapter(opts: { firstMs?: number | ((req: ChatRequest) => number); gapMs?: number; chunks?: number; outputTokens?: number } = {}) {
  const calls: ChatRequest[] = [];
  let aborted = 0;
  const wait = (ms: number, signal?: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      const t = setTimeout(() => resolve(true), ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(t);
        aborted++;
        resolve(false);
      }, { once: true });
    });
  const adapter: ProviderAdapter = {
    kind: "openai-compatible",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      calls.push(req);
      const first = typeof opts.firstMs === "function" ? opts.firstMs(req) : (opts.firstMs ?? 0);
      if (!(await wait(first, req.signal))) return;
      for (let i = 0; i < (opts.chunks ?? 1); i++) {
        if (i && !(await wait(opts.gapMs ?? 0, req.signal))) return;
        yield { type: "text_delta", text: `part ${i} ` } as StreamEvent;
      }
      yield { type: "usage", inputTokens: 12, outputTokens: opts.outputTokens ?? 20 };
      yield { type: "finish", reason: "stop" };
    },
  };
  return { adapter, calls, aborted: () => aborted };
}

describe("InferenceQueue", () => {
  const local = () => new InferenceQueue(() => true);

  it("gives a free slot at once and makes the next request wait (max concurrent 1)", async () => {
    const q = local();
    const a = await q.acquire("gpu", "chat");
    expect(a.queuedMs).toBe(0);
    let got: QueueSlot | undefined;
    const aheads: number[] = [];
    void q.acquire("gpu", "chat", { onAhead: (n) => aheads.push(n) }).then((s) => (got = s));
    await tick();
    expect(got).toBeUndefined();
    expect(aheads).toEqual([1]);
    expect(q.info("gpu")).toEqual({ accountId: "gpu", maxConcurrent: 1, running: 1, waiting: 1 });
    a.release();
    a.release(); // twice is harmless
    await tick();
    expect(got).toBeDefined();
    expect(q.info("gpu")).toMatchObject({ running: 1, waiting: 0 });
  });

  it("runs up to max concurrent at once", async () => {
    const q = local();
    q.setMax("gpu", 2);
    const a = await q.acquire("gpu", "chat");
    const b = await q.acquire("gpu", "chat");
    let third = false;
    void q.acquire("gpu", "chat").then(() => (third = true));
    await tick();
    expect(third).toBe(false);
    expect(q.info("gpu")).toMatchObject({ maxConcurrent: 2, running: 2, waiting: 1 });
    b.release();
    await tick();
    expect(third).toBe(true);
    a.release();
  });

  it("raising max concurrent starts waiting requests", async () => {
    const q = local();
    await q.acquire("gpu", "chat");
    let started = false;
    void q.acquire("gpu", "chat").then(() => (started = true));
    await tick();
    q.setMax("gpu", 2);
    await tick();
    expect(started).toBe(true);
  });

  it("serves higher priority first and first come first served within a priority", async () => {
    const q = local();
    const first = await q.acquire("gpu", "background");
    const order: string[] = [];
    const take = (name: string, p: "chat" | "agent" | "background") =>
      q.acquire("gpu", p).then((s) => {
        order.push(name);
        s.release();
      });
    const waiting = [take("bg1", "background"), take("agent1", "agent"), take("chat1", "chat"), take("bg2", "background"), take("chat2", "chat")];
    await tick();
    first.release();
    await Promise.all(waiting);
    expect(order).toEqual(["chat1", "chat2", "agent1", "bg1", "bg2"]);
  });

  it("tells a waiting request when a higher priority one goes ahead of it, and when the line moves", async () => {
    const q = local();
    const running = await q.acquire("gpu", "chat");
    const bg: number[] = [];
    const bgSlot = q.acquire("gpu", "background", { onAhead: (n) => bg.push(n) });
    await tick();
    const chatSlot = q.acquire("gpu", "chat");
    await tick();
    expect(bg).toEqual([1, 2]);
    running.release();
    (await chatSlot).release();
    (await bgSlot).release();
    expect(bg).toEqual([1, 2, 1]);
  });

  it("a request stopped while it waits leaves the line at once", async () => {
    const q = local();
    const running = await q.acquire("gpu", "chat");
    const ac = new AbortController();
    const gone = q.acquire("gpu", "chat", { signal: ac.signal });
    const later: number[] = [];
    const next = q.acquire("gpu", "chat", { onAhead: (n) => later.push(n) });
    await tick();
    expect(q.info("gpu").waiting).toBe(2);
    ac.abort();
    await expect(gone).rejects.toThrow(/queue/);
    expect(q.info("gpu").waiting).toBe(1);
    expect(later).toEqual([2, 1]);
    running.release();
    (await next).release();
    expect(q.info("gpu")).toMatchObject({ running: 0, waiting: 0 });
  });

  it("does not queue accounts without a queue (cloud)", async () => {
    const q = new InferenceQueue((id) => id === "gpu");
    const slots = await Promise.all([q.acquire("cloud", "chat"), q.acquire("cloud", "chat"), q.acquire("cloud", "chat")]);
    expect(slots.every((s) => s.queuedMs === 0)).toBe(true);
    expect(q.info("cloud")).toMatchObject({ running: 0, waiting: 0 });
  });

  it("saves max concurrent in queue.json and reads it back", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-queue-")), "queue.json");
    const q = local();
    q.load(file);
    q.setMax("srv-office-1a2b", 3);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, maxConcurrent: { "srv-office-1a2b": 3 } });
    const again = local();
    again.load(file);
    expect(again.maxFor("srv-office-1a2b")).toBe(3);
    expect(again.maxFor("ollama")).toBe(1);
  });
});

describe("queuedChat timing", () => {
  it("measures queue wait, time to first token, duration and tokens per second", async () => {
    const q = new InferenceQueue(() => true);
    const { adapter } = slowAdapter({ firstMs: 60, gapMs: 20, chunks: 6, outputTokens: 30 });
    const holder = await q.acquire("gpu", "chat");
    setTimeout(() => holder.release(), 80);
    let numbers: ModelResponsePayload | undefined;
    let sentAfter = -1;
    const queued: number[] = [];
    const out: StreamEvent[] = [];
    for await (const ev of queuedChat(q, "gpu", adapter, { model: "m", messages: [] }, {
      priority: "chat",
      onQueued: (n) => queued.push(n),
      onRequest: (ms) => (sentAfter = ms),
      onResponse: (n) => (numbers = { requestId: "r", accountId: "gpu", model: "m", priority: "chat", ...n }),
    })) out.push(ev);
    expect(out.filter((e) => e.type === "text_delta")).toHaveLength(6);
    expect(queued).toEqual([1]);
    expect(sentAfter).toBeGreaterThanOrEqual(70);
    expect(numbers!.queuedMs).toBe(sentAfter);
    expect(numbers!.ttftMs).toBeGreaterThanOrEqual(55);
    expect(numbers!.durationMs).toBeGreaterThanOrEqual(numbers!.ttftMs! + 90);
    expect(numbers!.tokensPerSec).toBe(tokensPerSecond(30, numbers!.ttftMs, numbers!.durationMs));
    expect(numbers!.tokensPerSec).toBeGreaterThan(0);
    expect(numbers).toMatchObject({ inputTokens: 12, outputTokens: 30, finishReason: "stop" });
    expect(q.info("gpu")).toMatchObject({ running: 0, waiting: 0 });
  });

  it("tokensPerSecond needs a first token and some time after it", () => {
    expect(tokensPerSecond(100, null, 1000)).toBeNull();
    expect(tokensPerSecond(0, 100, 1000)).toBeNull();
    expect(tokensPerSecond(100, 1000, 1000)).toBeNull();
    expect(tokensPerSecond(90, 100, 1000)).toBe(100);
  });

  it("a stopped running request gives its slot back at once, even when the adapter is slow to end", async () => {
    const q = new InferenceQueue(() => true);
    const stuck: ProviderAdapter = {
      kind: "openai-compatible",
      listModels: async () => [],
      healthCheck: async () => ({ ok: true }),
      async *chat() {
        yield { type: "text_delta", text: "x" } as StreamEvent;
        await sleep(10_000); // ignores the signal
      },
    };
    const ac = new AbortController();
    const it = queuedChat(q, "gpu", stuck, { model: "m", messages: [], signal: ac.signal }, { priority: "chat" })[Symbol.asyncIterator]();
    await it.next();
    expect(q.info("gpu").running).toBe(1);
    void it.next();
    ac.abort();
    expect(q.info("gpu").running).toBe(0);
  });
});

/** A Runner on a store, with a local account "gpu" on this PC. */
function setup(adapter: ProviderAdapter, guards: Partial<GuardSettings> = {}, registry?: ProviderRegistry) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = registry ?? new ProviderRegistry();
  if (!registry) reg.add({ id: "gpu", kind: "openai-compatible", label: "Office GPU", credential: "none", where: "lan", baseUrl: "http://10.0.0.5:8000/v1" }, adapter);
  const settings = { ...DEFAULT_GUARDS, ...guards };
  const runner = new Runner(store, bus, reg, undefined, undefined, { guards: () => settings });
  const chat = (text = "hi") => {
    const conv = store.createConversation("t", null);
    return { conv, run: runner.send({ conversationId: conv.id, accountId: "gpu", model: "m", text }) };
  };
  return { store, bus, reg, runner, chat };
}

const ofType = <P>(events: BusEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as P);

describe("Runner with the inference queue", () => {
  it("two chats to one local server take turns; the second sees 'Waiting, 1 ahead'", async () => {
    const { adapter, calls } = slowAdapter({ firstMs: 80 });
    const { store, chat } = setup(adapter);
    const a = chat("first");
    const b = chat("second");
    await tick();
    expect(calls).toHaveLength(1);
    const waiting = ofType<ModelQueuedPayload>(store.events(b.conv.id), "model.queued");
    expect(waiting).toEqual([expect.objectContaining({ accountId: "gpu", model: "m", server: "Office GPU", priority: "chat", ahead: 1 })]);
    expect(ofType(store.events(a.conv.id), "model.queued")).toEqual([]);
    await Promise.all([a.run.done, b.run.done]);
    expect(calls).toHaveLength(2);
    const req = ofType<ModelRequestPayload>(store.events(b.conv.id), "model.request")[0]!;
    expect(req.queuedMs).toBeGreaterThanOrEqual(60);
    expect(req.requestId).toBe(waiting[0]!.requestId);
    const res = ofType<ModelResponsePayload>(store.events(b.conv.id), "model.response")[0]!;
    expect(res).toMatchObject({ requestId: req.requestId, queuedMs: req.queuedMs, inputTokens: 12, outputTokens: 20, finishReason: "stop" });
    expect(res.ttftMs).toBeGreaterThanOrEqual(60);
    expect(store.events(b.conv.id).at(-1)!.type).toBe("run.finished");
  });

  it("stopping a queued run removes it at once; the server never sees it", async () => {
    const { adapter, calls } = slowAdapter({ firstMs: 150 });
    const { store, runner, chat, reg } = setup(adapter);
    const a = chat();
    const b = chat();
    await tick();
    expect(reg.queue.info("gpu").waiting).toBe(1);
    const t0 = Date.now();
    runner.cancel(b.run.runId);
    await b.run.done;
    expect(Date.now() - t0).toBeLessThan(100);
    expect(reg.queue.info("gpu").waiting).toBe(0);
    expect(store.events(b.conv.id).at(-1)!.type).toBe("run.cancelled");
    expect(ofType(store.events(b.conv.id), "model.request")).toEqual([]);
    await a.run.done;
    expect(calls).toHaveLength(1);
  });

  it("stopping a running request aborts it upstream and starts the next one", async () => {
    const { adapter, calls, aborted } = slowAdapter({ firstMs: 5_000 });
    const { store, runner, chat, reg } = setup(adapter);
    const a = chat();
    const b = chat();
    await tick();
    runner.cancel(a.run.runId);
    await a.run.done;
    expect(aborted()).toBe(1);
    await tick();
    expect(calls).toHaveLength(2);
    expect(reg.queue.info("gpu")).toMatchObject({ running: 1, waiting: 0 });
    const res = ofType<ModelResponsePayload>(store.events(a.conv.id), "model.response")[0];
    expect(res?.finishReason).toBe("cancelled");
    runner.cancel(b.run.runId);
    await b.run.done;
  });

  it("the wall clock does not count time waiting in the queue", async () => {
    // "slow" requests take 250 ms, others 10 ms.
    const { adapter } = slowAdapter({ firstMs: (req) => (JSON.stringify(req.messages).includes("slow") ? 250 : 10) });
    const reg = new ProviderRegistry();
    reg.add({ id: "gpu", kind: "openai-compatible", label: "GPU", credential: "none", where: "this-pc" }, adapter);
    // A run without a wall clock holds the server for 250 ms, while a run with a 150 ms wall clock waits for it.
    const holder = setup(adapter, { runTimeoutMs: 0 }, reg).chat("slow job");
    await tick();
    const { store, chat } = setup(adapter, { runTimeoutMs: 150 }, reg);
    const c = chat("quick question");
    await Promise.all([holder.run.done, c.run.done]);
    const evs = store.events(c.conv.id);
    expect(ofType<ModelRequestPayload>(evs, "model.request")[0]!.queuedMs).toBeGreaterThanOrEqual(200);
    expect(evs.at(-1)!.type).toBe("run.finished");
  });

  it("the wall clock still stops a run that is too long once it runs", async () => {
    const { adapter } = slowAdapter({ firstMs: 400 });
    const { store, chat } = setup(adapter, { runTimeoutMs: 100 });
    const a = chat();
    await a.run.done;
    expect(store.events(a.conv.id).at(-1)).toMatchObject({ type: "run.failed", payload: { code: "run_timeout" } });
  });

  it("a background Runner waits behind a chat that came later", async () => {
    const { adapter, calls } = slowAdapter({ firstMs: 50 });
    const reg = new ProviderRegistry();
    reg.add({ id: "gpu", kind: "openai-compatible", label: "GPU", credential: "none", where: "this-pc" }, adapter);
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const chatRunner = new Runner(store, bus, reg);
    const bgRunner = new Runner(store, bus, reg, undefined, undefined, { priority: "background" });
    const conv = () => store.createConversation("t", null).id;
    const first = chatRunner.send({ conversationId: conv(), accountId: "gpu", model: "m", text: "first" });
    await tick();
    const bg = bgRunner.send({ conversationId: conv(), accountId: "gpu", model: "m", text: "eval" });
    await tick();
    const later = chatRunner.send({ conversationId: conv(), accountId: "gpu", model: "m", text: "later chat" });
    await Promise.all([first.done, bg.done, later.done]);
    const order = calls.map((c) => (c.messages.at(-1)!.parts[0] as { text: string }).text);
    expect(order).toEqual(["first", "later chat", "eval"]);
  });

  it("cloud accounts and the mock are not queued", async () => {
    const { adapter, calls } = slowAdapter({ firstMs: 50 });
    const reg = new ProviderRegistry();
    reg.add({ id: "gpu", kind: "openai", label: "Cloud", credential: "env", where: "cloud" }, adapter);
    const { store, chat } = setup(adapter, {}, reg);
    const a = chat();
    const b = chat();
    await tick();
    expect(calls).toHaveLength(2);
    await Promise.all([a.run.done, b.run.done]);
    expect(ofType(store.events(b.conv.id), "model.queued")).toEqual([]);
    expect(ofType<ModelRequestPayload>(store.events(b.conv.id), "model.request")[0]!.queuedMs).toBe(0);
    reg.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
    expect(reg.queue.has("mock")).toBe(false);
  });
});

describe("queue settings RPC", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  function connect(port: number, token: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    const inbox: ServerMessage[] = [];
    const waiters: (() => void)[] = [];
    ws.on("message", (d) => {
      inbox.push(JSON.parse(String(d)));
      waiters.splice(0).forEach((w) => w());
    });
    let next = 1;
    const call = (method: string, params: unknown = {}) =>
      new Promise<unknown>((resolve, reject) => {
        const id = next++;
        const check = () => {
          const m = inbox.find((x) => "id" in x && x.id === id);
          if (!m) return void waiters.push(check);
          "error" in m ? reject(new Error(m.error.message)) : resolve((m as { result: unknown }).result);
        };
        ws.send(JSON.stringify({ id, method, params }));
        check();
      });
    const open = new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    return { ws, call, open };
  }

  it("lists local accounts, sets max concurrent, refuses cloud accounts and the CLI token", async () => {
    const providers = new ProviderRegistry();
    providers.add({ id: "gpu", kind: "openai-compatible", label: "GPU", credential: "none", where: "lan" }, slowAdapter().adapter);
    providers.add({ id: "cloud", kind: "openai", label: "Cloud", credential: "env", where: "cloud" }, slowAdapter().adapter);
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers });
    const ui = connect(core.port, "ui-token");
    await ui.open;
    expect(await ui.call("queue.list")).toEqual([{ accountId: "gpu", maxConcurrent: 1, running: 0, waiting: 0 }]);
    expect(await ui.call("queue.set", { accountId: "gpu", maxConcurrent: 2 })).toEqual({ accountId: "gpu", maxConcurrent: 2, running: 0, waiting: 0 });
    expect(providers.queue.maxFor("gpu")).toBe(2);
    await expect(ui.call("queue.set", { accountId: "cloud", maxConcurrent: 2 })).rejects.toThrow(/office network/);
    await expect(ui.call("queue.set", { accountId: "nope", maxConcurrent: 2 })).rejects.toThrow(/Unknown/);
    await expect(ui.call("queue.set", { accountId: "gpu", maxConcurrent: 0 })).rejects.toThrow(/maxConcurrent/);
    const cli = connect(core.port, "cli-token");
    await cli.open;
    await expect(cli.call("queue.set", { accountId: "gpu", maxConcurrent: 4 })).rejects.toThrow(/CLI token cannot/);
    await expect(cli.call("queue.list")).rejects.toThrow(/CLI token cannot/);
    ui.ws.close();
    cli.ws.close();
  });
});
