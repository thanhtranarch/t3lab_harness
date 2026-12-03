/**
 * Stop really stops (multi-agent operation, A.4e): an agent that hangs while it starts, a run
 * that waits for a slot, Stop all; and external agents' idle sessions are closed.
 */
import type { AgentDescriptor, BusEvent, ProviderAdapter } from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentRegistry, type AgentRuntime, type AgentSession, type AgentStartOptions } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { RunScheduler } from "../src/orchestrator/scheduler.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { ToolHost } from "../src/tools/host.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | false, ms = 5_000): Promise<T> {
  for (let t = 0; t < ms; t += 5) {
    const v = f();
    if (v) return v;
    await sleep(5);
  }
  throw new Error("timed out waiting");
}

/** An external agent: `hang` never finishes starting (no answer to initialize); otherwise prompts wait for `release`. */
class FakeAgent implements AgentRuntime {
  starts: AgentStartOptions[] = [];
  closed = 0;
  hang = false;
  private gates: (() => void)[] = [];
  readonly descriptor: AgentDescriptor;
  constructor(id = "fake") {
    this.descriptor = { id, name: id, kind: "process", caps: { choosesModel: false, tools: false, images: false, reasoning: false }, status: "ready" };
  }
  /** Lets the oldest waiting prompt finish (waits until one is there). */
  async release(): Promise<void> {
    await until(() => this.gates.length > 0);
    this.gates.shift()!();
  }
  async start(opts: AgentStartOptions): Promise<AgentSession> {
    this.starts.push(opts);
    if (this.hang) await new Promise<never>(() => {});
    return {
      prompt: async (_input, ctx) => {
        await new Promise<void>((r) => {
          this.gates.push(r);
          ctx.signal.addEventListener("abort", () => r(), { once: true });
        });
        return { finishReason: "stop" };
      },
      close: async () => {
        this.closed++;
      },
    };
  }
}

const idle: ProviderAdapter = { kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat() {} };

function setup(o: { maxRuns?: number; sessionIdleMs?: number } = {}) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, idle);
  const agent = new FakeAgent();
  const scheduler = new RunScheduler({ maxRuns: o.maxRuns ?? 6 });
  const runner = new Runner(store, bus, providers, new ToolHost(), new PermissionEngine(), { agents: new AgentRegistry().add(agent), scheduler, ...(o.sessionIdleMs !== undefined ? { sessionIdleMs: o.sessionIdleMs } : {}) });
  const project = store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-cancel-")));
  const chat = () => store.createConversation("C", project.id).id;
  const ended = (conv: string) => store.events(conv).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled") as BusEvent | undefined;
  return { store, bus, runner, agent, scheduler, chat, ended };
}

describe("Stop", () => {
  it("an agent that hangs while it starts: Stop ends the run as cancelled in under a second, and the start is given up", async () => {
    const s = setup();
    s.agent.hang = true;
    const c = s.chat();
    const run = s.runner.send({ conversationId: c, agentId: "fake", text: "hello" });
    await until(() => s.store.events(c).length >= 2 && s.agent.starts.length === 1);
    await sleep(20);
    const t0 = Date.now();
    expect(s.runner.cancel(run.runId)).toBe(true);
    await run.done;
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(s.ended(c)?.type).toBe("run.cancelled");
    // The start got the run's signal (an agent that supports it stops initialize too).
    expect(s.agent.starts[0]!.signal?.aborted).toBe(true);
    // The next message starts the agent again instead of waiting on the dead start.
    s.agent.hang = false;
    const next = s.runner.send({ conversationId: c, agentId: "fake", text: "again" });
    await until(() => s.agent.starts.length === 2);
    await s.agent.release();
    await next.done;
    expect(s.store.events(c).at(-1)?.type).toBe("run.finished");
  });

  it("a run waiting for a slot leaves the queue at once when stopped; the running one goes on", async () => {
    const s = setup({ maxRuns: 1 });
    const a = s.chat();
    const b = s.chat();
    const first = s.runner.send({ conversationId: a, agentId: "fake", text: "a" });
    const second = s.runner.send({ conversationId: b, agentId: "fake", text: "b" });
    await until(() => s.scheduler.snapshot().queue.length === 1);
    s.runner.cancel(second.runId);
    await second.done;
    expect(s.ended(b)?.type).toBe("run.cancelled");
    expect(s.scheduler.snapshot().queue).toHaveLength(0);
    // The waiting run never started its agent.
    expect(s.agent.starts).toHaveLength(1);
    await s.agent.release();
    await first.done;
    expect(s.ended(a)?.type).toBe("run.finished");
  });

  it("Stop all stops every run, running or queued", async () => {
    const s = setup({ maxRuns: 2 });
    const chats = [s.chat(), s.chat(), s.chat()];
    const runs = chats.map((c) => s.runner.send({ conversationId: c, agentId: "fake", text: "x" }));
    await until(() => s.scheduler.snapshot().queue.length === 1);
    expect(s.runner.cancelAll()).toBe(3);
    await Promise.all(runs.map((r) => r.done));
    for (const c of chats) expect(s.ended(c)?.type).toBe("run.cancelled");
    expect(s.runner.opsRuns()).toHaveLength(0);
  });
});

describe("idle external-agent sessions", () => {
  it("are closed after sessionIdleMs without a run; a recent or running one is kept", async () => {
    const s = setup({ sessionIdleMs: 15 * 60_000 });
    const c = s.chat();
    const run = s.runner.send({ conversationId: c, agentId: "fake", text: "x" });
    await until(() => s.agent.starts.length === 1);
    // Running: never closed.
    await s.runner.closeIdleSessions(Date.now() + 60 * 60_000);
    expect(s.agent.closed).toBe(0);
    await s.agent.release();
    await run.done;
    await s.runner.closeIdleSessions(Date.now() + 60_000);
    expect(s.agent.closed).toBe(0);
    await s.runner.closeIdleSessions(Date.now() + 16 * 60_000);
    expect(s.agent.closed).toBe(1);
    // The next message starts a new session.
    const again = s.runner.send({ conversationId: c, agentId: "fake", text: "y" });
    await until(() => s.agent.starts.length === 2);
    await s.agent.release();
    await again.done;
    await s.runner.closeSessions();
  });
});
