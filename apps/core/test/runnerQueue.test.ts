/**
 * Multi-agent operation in the Runner (P4): run slots (RunScheduler), one run per agent per chat,
 * and the chat message queue the Core sends by itself, with no UI connected.
 */
import type { AgentDescriptor, AgentStatusPayload, BusEvent, ChatRequest, OpsStatus, ProviderAdapter, ServerMessage } from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentRegistry, type AgentRuntime, type AgentSession, type TurnContext } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { ChatQueue, queueDispatcher } from "../src/orchestrator/chatQueue.js";
import { Runner, SendError } from "../src/orchestrator/runner.js";
import { RunScheduler } from "../src/orchestrator/scheduler.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { ToolHost } from "../src/tools/host.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | false, ms = 10_000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const v = f();
    if (v) return v;
    await sleep(10);
  }
  throw new Error("timed out waiting");
}

/** A model that waits for the test before it answers: `started` lists the messages it got, in order. */
function gatedModel() {
  const started: string[] = [];
  const gates: { text: string; open: () => void }[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      const last = [...req.messages].reverse().find((m) => m.role === "user");
      const text = last?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
      started.push(text);
      await new Promise<void>((open) => gates.push({ text, open }));
      if (text.startsWith("fail")) {
        yield { type: "error", code: "server", message: "broken", retryable: false };
        return;
      }
      yield { type: "text_delta", text: `ok ${text}` };
      yield { type: "finish", reason: "stop" };
    },
  };
  /** Lets the run answering `text` (the first waiting one when left out) finish. */
  const release = async (text?: string) => {
    const g = await until(() => gates.find((x) => text === undefined || x.text === text));
    gates.splice(gates.indexOf(g), 1);
    g.open();
  };
  return { adapter, started, release, waiting: () => gates.map((g) => g.text) };
}

function setup(o: { maxRuns?: number; agents?: AgentRegistry } = {}) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  const model = gatedModel();
  providers.add({ id: "p", kind: "mock", label: "P", credential: "none", where: "this-pc" }, model.adapter);
  const scheduler = new RunScheduler({ maxRuns: o.maxRuns ?? 6 });
  const permissions = new PermissionEngine();
  const runner = new Runner(store, bus, providers, new ToolHost(), permissions, { scheduler, ...(o.agents ? { agents: o.agents } : {}) });
  const statuses: BusEvent<AgentStatusPayload>[] = [];
  bus.subscribeAll((e) => {
    if (e.type === "agent.status") statuses.push(e as BusEvent<AgentStatusPayload>);
  });
  return { store, bus, runner, scheduler, model, statuses, permissions };
}

const send = (s: ReturnType<typeof setup>, conversationId: string, text: string) => s.runner.send({ conversationId, accountId: "p", model: "m", text });

describe("run slots in the Runner", () => {
  it("7 runs with maxRuns 2: two at a time, in the order sent, the others queued with their place", async () => {
    const s = setup({ maxRuns: 2 });
    const chats = Array.from({ length: 7 }, (_, i) => s.store.createConversation(`c${i}`).id);
    const runs = chats.map((c, i) => send(s, c, `m${i}`));
    await until(() => s.model.started.length === 2);
    await sleep(30);
    expect(s.model.started).toEqual(["m0", "m1"]);
    // Runs 3..7 said they wait, and where.
    const queued = (runId: string) => s.statuses.filter((e) => e.runId === runId && e.payload.state === "queued").map((e) => e.payload.ahead);
    expect(runs.slice(2).map((r) => queued(r.runId)[0])).toEqual([0, 1, 2, 3, 4]);
    expect(s.statuses.find((e) => e.payload.state === "queued")?.payload.reason).toBe("max_runs");
    // The message and run.started come first, as before: agent.status is only inserted after them.
    const types = s.store.events(chats[6]!).map((e) => e.type);
    expect(types.slice(0, 2)).toEqual(["message.created", "run.started"]);
    expect(s.runner.opsRuns().filter((r) => r.state === "queued")).toHaveLength(5);
    for (let i = 0; i < 7; i++) {
      await s.model.release(`m${i}`);
      await runs[i]!.done;
    }
    expect(s.model.started).toEqual(["m0", "m1", "m2", "m3", "m4", "m5", "m6"]);
    for (const c of chats) expect(s.store.events(c).some((e) => e.type === "run.finished")).toBe(true);
    // A run that waited says when it goes on.
    expect(s.statuses.some((e) => e.runId === runs[6]!.runId && e.payload.state === "ready")).toBe(true);
  }, 30_000);

  it("a second message to the same agent in the same chat is refused as busy; another chat is not", async () => {
    const s = setup();
    const c = s.store.createConversation("c").id;
    const first = send(s, c, "one");
    let err: unknown;
    try {
      send(s, c, "two");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SendError);
    expect((err as SendError).reason).toBe("busy");
    const other = send(s, s.store.createConversation("d").id, "elsewhere");
    await s.model.release("one");
    await s.model.release("elsewhere");
    await Promise.all([first.done, other.done]);
    // Once it is done, the chat takes the next message.
    const again = send(s, c, "two");
    await s.model.release("two");
    await again.done;
  });

  it("a delegate chain with one slot does not deadlock (the parent gives its slot up while it waits)", async () => {
    const agents = new AgentRegistry();
    const ref: { runner?: Runner; store?: Store } = {};
    /** An agent that delegates to `next` (in a chat of its own) and waits for it. */
    const boss = (id: string, next?: string): AgentRuntime => ({
      descriptor: { id, name: id, kind: "process", caps: { choosesModel: false, tools: false, images: false, reasoning: false }, status: "ready" } as AgentDescriptor,
      start: async (): Promise<AgentSession> => ({
        close: async () => {},
        prompt: async (_input, ctx: TurnContext) => {
          if (next) {
            const chat = ref.store!.createConversation(`${next} chat`).id;
            await ref.runner!.send({ conversationId: chat, agentId: next, text: "do it", parentRunId: ctx.runId }).done;
          }
          return { finishReason: "stop" };
        },
      }),
    });
    agents.add(boss("parent", "child")).add(boss("child", "grandchild")).add(boss("grandchild"));
    const s = setup({ maxRuns: 1, agents });
    ref.runner = s.runner;
    ref.store = s.store;
    const c = s.store.createConversation("top").id;
    const run = s.runner.send({ conversationId: c, agentId: "parent", text: "go" });
    await Promise.race([run.done, sleep(5_000).then(() => Promise.reject(new Error("deadlock")))]);
    expect(s.store.events(c).at(-1)?.type).toBe("run.finished");
    expect(s.scheduler.snapshot().running).toHaveLength(0);
  });
});

describe("the chat queue in the Core", () => {
  function queueFor(s: ReturnType<typeof setup>) {
    return new ChatQueue({ file: null, busy: (c) => s.runner.busy(c), dispatch: queueDispatcher({ runner: s.runner, store: s.store }) });
  }

  it("sends queued messages one by one as each run ends, with no UI at all", async () => {
    const s = setup();
    const q = queueFor(s);
    s.runner.onRunEnded((e) => q.runEnded(e.conversationId, e.end));
    const c = s.store.createConversation("c").id;
    // An idle chat: the first message goes out at once.
    const first = await q.add(c, { text: "one", accountId: "p", model: "m" });
    expect(first.sent?.runId).toBeTruthy();
    const second = await q.add(c, { text: "two", accountId: "p", model: "m" });
    await q.add(c, { text: "three", accountId: "p", model: "m" });
    expect(second.sent).toBeUndefined();
    expect(q.get(c).items.map((i) => i.send.text)).toEqual(["two", "three"]);
    // Reordering and removing work while it waits.
    q.move(c, q.get(c).items[1]!.id, 0);
    expect(q.get(c).items.map((i) => i.send.text)).toEqual(["three", "two"]);
    await s.model.release("one");
    await s.model.release("three");
    await s.model.release("two");
    await until(() => s.store.events(c).filter((e) => e.type === "run.finished").length === 3);
    const asked = s.store.events(c).filter((e) => e.type === "message.created" && (e.payload as { role: string }).role === "user").map((e) => (e.payload as { text: string }).text);
    expect(asked).toEqual(["one", "three", "two"]);
    expect(q.get(c).items).toHaveLength(0);
  });

  it("a failed or stopped run pauses the list until Resume; at most 10 messages wait", async () => {
    const s = setup();
    const q = queueFor(s);
    s.runner.onRunEnded((e) => q.runEnded(e.conversationId, e.end));
    const c = s.store.createConversation("c").id;
    await q.add(c, { text: "fail first", accountId: "p", model: "m" });
    await q.add(c, { text: "next", accountId: "p", model: "m" });
    await s.model.release("fail first");
    await until(() => q.get(c).paused === "failed");
    await sleep(30);
    expect(s.model.started).toEqual(["fail first"]);
    const r = await q.resume(c);
    expect(r.sent?.runId).toBeTruthy();
    await s.model.release("next");
    await until(() => s.store.events(c).filter((e) => e.type === "run.finished").length === 1);
    // Stop pauses it too.
    const running = send(s, c, "long");
    await q.add(c, { text: "after", accountId: "p", model: "m" });
    s.runner.cancel(running.runId);
    await until(() => q.get(c).paused === "stopped");
    for (let i = 1; i < 10; i++) await q.add(c, { text: `x${i}`, accountId: "p", model: "m" });
    await expect(q.add(c, { text: "eleventh", accountId: "p", model: "m" })).rejects.toThrow(/10 waiting messages/);
  });

  it("a message that cannot start stays first and pauses the list with the reason", async () => {
    const s = setup();
    const q = queueFor(s);
    const c = s.store.createConversation("c").id;
    const r = await q.add(c, { text: "hi", agentId: "nobody" });
    expect(r.sent).toBeUndefined();
    expect(q.get(c)).toMatchObject({ paused: "send_failed", error: "Unknown agent: nobody" });
    expect(q.get(c).items.map((i) => i.send.text)).toEqual(["hi"]);
  });

  it("a list saved before a restart waits for Resume", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-queue-"));
    const file = join(dir, "chat-queue.json");
    const s = setup();
    const c = s.store.createConversation("c").id;
    const q1 = new ChatQueue({ file, busy: () => true, dispatch: async () => ({ runId: "x" }) });
    await q1.add(c, { text: "later", accountId: "p", model: "m" });
    const sent: string[] = [];
    const q2 = new ChatQueue({ file, busy: () => false, dispatch: async (_c, send) => (sent.push(send.text), { runId: "r" }) });
    expect(q2.get(c)).toMatchObject({ paused: "restored", items: [{ send: { text: "later" } }] });
    q2.runEnded(c, "finished");
    await sleep(20);
    expect(sent).toEqual([]);
    await q2.resume(c);
    expect(sent).toEqual(["later"]);
  });
});

describe("the Core sends a chat's queue with no client connected (D.1)", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  function connect(port: number) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=ui-token`);
    const inbox: ServerMessage[] = [];
    let next = 1;
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    const open = new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
      const id = next++;
      ws.send(JSON.stringify({ id, method, params }));
      const m = await until(() => inbox.find((x) => "id" in x && x.id === id));
      if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
      return (m as { result: T }).result;
    };
    return { ws, open, call };
  }

  it("queues two messages, the UI disconnects, both are still answered; ops.status shows the run and the list", async () => {
    const model = gatedModel();
    const providers = new ProviderRegistry();
    providers.add({ id: "p", kind: "mock", label: "P", credential: "none", where: "this-pc" }, model.adapter);
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, hubTools: true, hubRelay: null });
    const ui = connect(core.port);
    await ui.open;
    const conv = await ui.call<{ id: string }>("conversation.create", {});
    const first = await ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, accountId: "p", model: "m", text: "one" });
    // The same agent is still answering: chat.send says busy; the queue takes the message.
    await expect(ui.call("chat.send", { conversationId: conv.id, accountId: "p", model: "m", text: "two" })).rejects.toThrow(/still answering/);
    const added = await ui.call<{ sent?: unknown; queue: { items: unknown[] } }>("chatQueue.add", { conversationId: conv.id, send: { text: "two", accountId: "p", model: "m" } });
    expect(added.sent).toBeUndefined();
    await ui.call("chatQueue.add", { conversationId: conv.id, send: { text: "three", accountId: "p", model: "m" } });
    const status = await ui.call<OpsStatus>("ops.status");
    expect(status.runs.map((r) => r.runId)).toEqual([first.runId]);
    expect(status.chatQueues).toEqual([{ conversationId: conv.id, items: 2 }]);
    expect(status.limits).toEqual({ maxRuns: 6, perExternalAgent: 2, perCloudAccount: 4 });
    // Nobody is watching any more.
    ui.ws.close();
    await sleep(50);
    await model.release("one");
    await model.release("two");
    await model.release("three");
    const c = core;
    await until(() => c.store.events(conv.id).filter((e) => e.type === "run.finished").length === 3);
    expect(model.started).toEqual(["one", "two", "three"]);
  }, 30_000);

  it("ops.setLimits is saved and applies at once; ops.cancelAll stops every run", async () => {
    const model = gatedModel();
    const providers = new ProviderRegistry();
    providers.add({ id: "p", kind: "mock", label: "P", credential: "none", where: "this-pc" }, model.adapter);
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, hubTools: true, hubRelay: null });
    const ui = connect(core.port);
    await ui.open;
    expect(await ui.call("ops.setLimits", { maxRuns: 1 })).toMatchObject({ limits: { maxRuns: 1, perExternalAgent: 2 } });
    const a = await ui.call<{ id: string }>("conversation.create", {});
    const b = await ui.call<{ id: string }>("conversation.create", {});
    await ui.call("chat.send", { conversationId: a.id, accountId: "p", model: "m", text: "a" });
    await ui.call("chat.send", { conversationId: b.id, accountId: "p", model: "m", text: "b" });
    await until(() => model.started.length === 1);
    const st = await ui.call<OpsStatus>("ops.status");
    expect(st.runs.map((r) => r.state).sort()).toEqual(["queued", "running"]);
    expect(st.queue).toHaveLength(1);
    expect(await ui.call("ops.cancelAll")).toEqual({ cancelled: 2 });
    const c = core;
    await until(() => [a.id, b.id].every((id) => c.store.events(id).some((e) => e.type === "run.cancelled")));
    expect(model.started).toEqual(["a"]);
    // The CLI token may not change limits.
    const cli = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=cli-token`);
    await new Promise((r) => cli.once("open", r));
    // Wait for the reply to request 1: an event (for example a local model status) can come first.
    const reply = new Promise<ServerMessage>((r) => {
      const on = (d: unknown) => {
        const m = JSON.parse(String(d)) as ServerMessage & { id?: number };
        if (m.id === 1) { cli.off("message", on); r(m); }
      };
      cli.on("message", on);
    });
    cli.send(JSON.stringify({ id: 1, method: "ops.setLimits", params: { maxRuns: 9 } }));
    expect("error" in (await reply)).toBe(true);
    cli.close();
  }, 30_000);
});
