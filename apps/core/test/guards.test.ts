import { DEFAULT_GUARDS, type ChatRequest, type GuardSettings, type MessageCreatedPayload, type PermissionRequestedPayload, type ProviderAdapter, type RunFailedPayload, type StreamEvent, type ToolResultPayload } from "@t3lab/protocol";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { GuardStore, RunGuard, ToolLoopTracker, limitsFor, repeatingTail } from "../src/orchestrator/guards.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { CallContext, ToolServer } from "../src/tools/types.js";

type Turn = (req: ChatRequest) => AsyncIterable<StreamEvent> | StreamEvent[];

/** An adapter that plays a script: each call to chat() takes the next turn. */
function scripted(turns: Turn[]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req);
      const t = turns[seen.length - 1];
      yield* t ? t(req) : [{ type: "text_delta", text: "done" }, { type: "finish", reason: "stop" } as StreamEvent];
    },
  };
  return { adapter, seen };
}

const callTool = (id: string, name: string, args: unknown, extra: StreamEvent[] = []): StreamEvent[] => [
  { type: "tool_call_start", id, name },
  { type: "tool_call_end", id, args },
  ...extra,
  { type: "finish", reason: "tool_calls" },
];

/** Waits until the request is aborted, like a server that stopped sending. */
const hang = (req: ChatRequest) => new Promise<void>((resolve) => req.signal?.addEventListener("abort", () => resolve(), { once: true }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A tool server whose tool takes `ms` and reports whether it was told to stop. */
class SlowServer implements ToolServer {
  readonly label = "Slow";
  readonly kind = "builtin" as const;
  aborted = false;
  constructor(readonly id: string, private readonly ms: number) {}
  async start() {}
  async stop() {}
  info() {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready" as const, toolCount: 1 };
  }
  listTools() {
    return [{ name: "work", description: "Takes a while", inputSchema: { type: "object" }, risk: "read" as const }];
  }
  async call(_name: string, _args: unknown, ctx: CallContext) {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, this.ms);
      ctx.signal?.addEventListener("abort", () => {
        this.aborted = true;
        clearTimeout(t);
        resolve();
      });
    });
    return { text: "worked", isError: false };
  }
}

function setup(adapter: ProviderAdapter, guards: Partial<GuardSettings> = {}, extraTools: ToolServer[] = []) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  for (const t of extraTools) tools.add(t);
  const permissions = new PermissionEngine();
  const root = mkdtempSync(join(tmpdir(), "t3-guard-"));
  writeFileSync(join(root, "spec.txt"), "Clear height 2.6 m");
  const project = store.createProject("Riverside", "", root);
  const conv = store.createConversation("New chat", project.id);
  const settings = { ...DEFAULT_GUARDS, ...guards };
  const runner = new Runner(store, bus, reg, tools, permissions, { guards: () => settings });
  const send = async (text = "go") => {
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text }).done;
    return store.events(conv.id);
  };
  return { store, bus, runner, permissions, conv, send };
}

const end = (events: { type: string; payload: unknown }[]) => events.at(-1)!;

describe("run guards", () => {
  it("tool loop: stops at the third identical call without running it", async () => {
    const same = () => callTool(`t${Math.random()}`, "files__read", { path: "spec.txt" });
    const { adapter, seen } = scripted([same, same, same, same]);
    const { send } = setup(adapter);
    const events = await send();
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "tool_loop", retryable: true } });
    expect((end(events).payload as RunFailedPayload).message).toMatch(/same input 3 times/);
    expect(events.filter((e) => e.type === "tool.result")).toHaveLength(2);
    expect(seen).toHaveLength(3);
  });

  it("tool loop: stops when the same call fails twice", async () => {
    const missing = (id: string) => () => callTool(id, "files__read", { path: "missing.txt" });
    const { adapter } = scripted([missing("a"), () => callTool("b", "files__list", {}), missing("c"), missing("d")]);
    const { send } = setup(adapter);
    const events = await send();
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "tool_loop" } });
    expect((end(events).payload as RunFailedPayload).message).toMatch(/failed twice/);
  });

  it("tool loop: can be turned off per provider account", async () => {
    const same = () => callTool(`t${Math.random()}`, "files__read", { path: "spec.txt" });
    const { adapter } = scripted([same, same, same]);
    const { send } = setup(adapter, { disabledAccounts: ["p"] });
    expect(end(await send()).type).toBe("run.finished");
  });

  it("repeating text: stops the stream and keeps one copy of the block", async () => {
    const line = "The corridor clear height is 2.6 m on level 3. ";
    const { adapter, seen } = scripted([
      async function* (req) {
        yield { type: "text_delta", text: "Checking. " };
        for (let i = 0; i < 400 && !req.signal?.aborted; i++) yield { type: "text_delta", text: line };
        yield { type: "finish", reason: "stop" };
      },
    ]);
    const { send } = setup(adapter);
    const events = await send();
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "repeat_output" } });
    expect(seen[0]!.signal?.aborted).toBe(true);
    const reply = events.find((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant")!.payload as MessageCreatedPayload;
    expect(reply.text.startsWith("Checking. ")).toBe(true);
    expect(reply.text.length).toBeLessThan(10 + line.length * 3);
  });

  it("reasoning without answer: stops when reasoning passes the limit with no text or tool call", async () => {
    const { adapter, seen } = scripted([
      async function* (req) {
        for (let i = 0; i < 1000 && !req.signal?.aborted; i++) yield { type: "reasoning_delta", text: `Step ${i}: consider the next option. ` };
        yield { type: "text_delta", text: "too late" };
        yield { type: "finish", reason: "stop" };
      },
    ]);
    const { send } = setup(adapter, { noAnswerChars: 2000, repeatOutput: false });
    const events = await send();
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "no_answer" } });
    expect(seen[0]!.signal?.aborted).toBe(true);
  });

  it("idle stream: stops when the server sends nothing after the first token, and aborts the request", async () => {
    const { adapter, seen } = scripted([
      async function* (req) {
        yield { type: "text_delta", text: "Let me" };
        await hang(req);
      },
    ]);
    const { send } = setup(adapter, { idleNextMs: 50 });
    const events = await send();
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "stream_idle" } });
    expect(seen[0]!.signal?.aborted).toBe(true);
  });

  it("idle stream: uses the first-token limit before anything arrives, even when the adapter ignores the abort", async () => {
    const { adapter } = scripted([
      async function* () {
        await sleep(400); // does not listen to the signal
        yield { type: "text_delta", text: "late" };
      },
    ]);
    const { send } = setup(adapter, { idleFirstMs: 40, idleNextMs: 10_000 });
    const t0 = Date.now();
    const events = await send();
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "stream_idle" } });
    expect(Date.now() - t0).toBeLessThan(300);
  });

  it("tool timeout: stops a slow tool, tells it to stop and ends the run", async () => {
    const slow = new SlowServer("slow", 5000);
    const { adapter } = scripted([() => callTool("s1", "slow__work", {})]);
    const { send } = setup(adapter, { toolTimeoutMs: 50 }, [slow]);
    const events = await send();
    expect(slow.aborted).toBe(true);
    const err = events.find((e) => e.type === "tool.error")!.payload as ToolResultPayload;
    expect(err.text).toMatch(/ran longer than 50 ms/);
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "tool_timeout" } });
  });

  it("tool timeout: Revit tools get the longer limit", async () => {
    const revit = new SlowServer("revit", 120);
    const { adapter } = scripted([() => callTool("r1", "revit__work", {})]);
    const { send } = setup(adapter, { toolTimeoutMs: 30, revitToolTimeoutMs: 2000 }, [revit]);
    const events = await send();
    expect(revit.aborted).toBe(false);
    expect(end(events).type).toBe("run.finished");
  });

  it("budget: stops before the next model turn when the run's tokens pass the limit", async () => {
    const { adapter, seen } = scripted([() => callTool("t1", "files__list", {}, [{ type: "usage", inputTokens: 400, outputTokens: 200 }])]);
    const { send } = setup(adapter, { budgetTokens: 500 });
    const events = await send();
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "budget" } });
    expect((end(events).payload as RunFailedPayload).message).toMatch(/600 tokens/);
    expect(seen).toHaveLength(1);
  });

  it("wall clock: a long run fails with run_timeout, not as cancelled", async () => {
    const { adapter } = scripted([
      async function* (req) {
        for (let i = 0; i < 100 && !req.signal?.aborted; i++) {
          await sleep(10);
          yield { type: "text_delta", text: `word${i} ` };
        }
        yield { type: "finish", reason: "stop" };
      },
    ]);
    const { send } = setup(adapter, { runTimeoutMs: 80 });
    const events = await send();
    expect(end(events)).toMatchObject({ type: "run.failed", payload: { code: "run_timeout", retryable: true } });
    expect(events.some((e) => e.type === "run.cancelled")).toBe(false);
  });

  it("wall clock: time waiting for the user's approval is not counted", async () => {
    const { adapter } = scripted([() => callTool("w1", "files__write", { path: "out.txt", text: "x" })]);
    const { bus, permissions, conv, send } = setup(adapter, { runTimeoutMs: 150 });
    bus.subscribe(conv.id, (e) => {
      if (e.type === "permission.requested") setTimeout(() => permissions.respond((e.payload as PermissionRequestedPayload).requestId, "allow_once"), 400);
    });
    const events = await send();
    expect(end(events).type).toBe("run.finished");
    expect(events.filter((e) => e.type === "tool.result")).toHaveLength(1);
  });

  it("a stop by the user stays a cancel", async () => {
    const { adapter } = scripted([async function* (req) {
      yield { type: "text_delta", text: "a" };
      await hang(req);
    }]);
    const { store, runner, conv } = setup(adapter, { idleNextMs: 5000 });
    const r = runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go" });
    await sleep(30);
    runner.cancel(r.runId);
    await r.done;
    expect(end(store.events(conv.id)).type).toBe("run.cancelled");
  });
});

describe("guard helpers", () => {
  it("finds a block repeated back to back at the end, and not in normal text", () => {
    expect(repeatingTail("Level 3 has 14 rooms. ".repeat(10) + "x".repeat(0))).toBeUndefined(); // only 220 characters
    const looped = "Intro. " + "Check the door schedule again. ".repeat(40);
    const r = repeatingTail(looped);
    expect(r?.block).toBe("Check the door schedule again. ");
    expect(looped.slice(0, r!.keep)).toBe("Intro. Check the door schedule again. ");
    expect(repeatingTail("\n".repeat(900))?.keep).toBe(1);
    const prose = Array.from({ length: 200 }, (_, i) => `Room ${i} on level ${i % 5} has area ${(i * 7.3).toFixed(1)} m2.`).join(" ");
    expect(repeatingTail(prose)).toBeUndefined();
  });

  it("tracks repeated and failing tool calls, in any key order", () => {
    const t = new ToolLoopTracker();
    expect(t.before({ name: "a", args: { x: 1, y: 2 } })).toBeUndefined();
    expect(t.before({ name: "a", args: { y: 2, x: 1 } })).toBeUndefined();
    expect(t.before({ name: "a", args: { x: 1, y: 2 } })).toMatch(/3 times/);
    expect(t.before({ name: "b", args: {} })).toBeUndefined();
    expect(t.after({ name: "b", args: {} }, true)).toBeUndefined();
    expect(t.after({ name: "b", args: {} }, true)).toMatch(/failed twice/);
  });

  it("idle timer: waits while the run waits or an action is open, then counts from the end of the wait", () => {
    vi.useFakeTimers();
    try {
      const guard = new RunGuard({ ...DEFAULT_GUARDS }, new AbortController());
      guard.start();
      let open = false;
      const idle: number[] = [];
      const t0 = Date.now();
      const timer = guard.idleTimer(100, 100, () => idle.push(Date.now() - t0), () => open);
      // The user is asked from 50 to 180 ms: nothing fires at 100, nor at 200 (20 ms after the answer).
      vi.advanceTimersByTime(50);
      guard.waitStart();
      vi.advanceTimersByTime(130);
      guard.waitEnd();
      vi.advanceTimersByTime(99);
      expect(idle).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(idle).toEqual([280]); // 100 ms of silence after the wait ended at 180
      // An open action holds the clock for as long as it is open; kick() when it ends starts it again.
      open = true;
      timer.kick();
      vi.advanceTimersByTime(1000);
      expect(idle).toHaveLength(1);
      open = false;
      timer.kick();
      vi.advanceTimersByTime(99);
      expect(idle).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(idle).toEqual([280, 1380]);
      guard.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns the model guards off for listed accounts, but keeps tool timeouts and the wall clock", () => {
    const s = { ...DEFAULT_GUARDS, budgetTokens: 1000, disabledAccounts: ["lan-gpu"] };
    expect(limitsFor(s, "other")).toMatchObject({ toolLoop: true, budgetTokens: 1000 });
    expect(limitsFor(s, "lan-gpu", "native")).toMatchObject({ toolLoop: false, repeatOutput: false, noAnswerChars: 0, idleFirstMs: 0, idleNextMs: 0, agentIdleMs: 0, budgetTokens: null, toolTimeoutMs: DEFAULT_GUARDS.toolTimeoutMs, agentToolTimeoutMs: DEFAULT_GUARDS.agentToolTimeoutMs, runTimeoutMs: DEFAULT_GUARDS.runTimeoutMs });
  });

  it("keeps the settings in guards.json", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-guards-")), "guards.json");
    expect(new GuardStore(file).get()).toEqual(DEFAULT_GUARDS);
    new GuardStore(file).set({ ...DEFAULT_GUARDS, budgetTokens: 50_000, disabledAccounts: ["ollama"] });
    expect(JSON.parse(readFileSync(file, "utf8")).budgetTokens).toBe(50_000);
    expect(new GuardStore(file).get()).toMatchObject({ budgetTokens: 50_000, disabledAccounts: ["ollama"], toolLoop: true });
    expect(() => new GuardStore().set({ ...DEFAULT_GUARDS, idleFirstMs: -1 })).toThrow();
    // Settings saved before the external agent limits existed get their defaults.
    const { agentIdleMs: _i, agentToolTimeoutMs: _t, ...older } = DEFAULT_GUARDS;
    writeFileSync(file, JSON.stringify(older));
    expect(new GuardStore(file).get()).toMatchObject({ agentIdleMs: 600_000, agentToolTimeoutMs: 1_800_000 });
    expect(new GuardStore().set(older as typeof DEFAULT_GUARDS)).toMatchObject({ agentIdleMs: 600_000, agentToolTimeoutMs: 1_800_000 });
  });
});
