import type { AgentDescriptor, BusEvent } from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentRegistry, type AgentRuntime, type AgentSession, type AgentStartOptions } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Runner, WARM_IDLE_MS } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { openDatabase } from "../src/db/database.js";
import { Store } from "../src/bus/store.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

/** An external agent whose start takes time, like Claude Code's initialize and session/new. */
class SlowAgent implements AgentRuntime {
  starts: AgentStartOptions[] = [];
  closed = 0;
  release?: () => void;
  readonly descriptor: AgentDescriptor = { id: "slow", name: "Slow CLI", kind: "process", caps: { choosesModel: false, tools: false, images: false, reasoning: false }, status: "ready" };
  async start(opts: AgentStartOptions): Promise<AgentSession> {
    this.starts.push(opts);
    await new Promise<void>((r) => (this.release = r));
    return {
      prompt: async (_input, ctx) => {
        ctx.emit({ type: "message.created", from: { kind: "agent", id: "slow", label: "Slow CLI" }, causedBy: ctx.startedId, payload: { messageId: "m1", role: "assistant", text: "Hi" } });
        return { finishReason: "stop" };
      },
      close: async () => {
        this.closed++;
      },
    };
  }
}

function setup() {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const agent = new SlowAgent();
  const runner = new Runner(store, bus, providers, new ToolHost(), new PermissionEngine(), { agents: new AgentRegistry().add(agent) });
  const project = store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-warm-")));
  const conv = store.createConversation("New chat", project.id);
  const seen: BusEvent[] = [];
  bus.subscribe(conv.id, (e) => void seen.push(e));
  return { runner, agent, conv, seen };
}

afterEach(() => vi.useRealTimers());

describe("Warming an external agent", () => {
  it("starts the session once, and the first message uses it", async () => {
    const { runner, agent, conv } = setup();
    expect(await runner.warm(conv.id, "slow")).toEqual({ started: true });
    expect(await runner.warm(conv.id, "slow")).toEqual({ started: false });
    agent.release!();
    await runner.send({ conversationId: conv.id, agentId: "slow", text: "hello" }).done;
    expect(agent.starts).toHaveLength(1);
  });

  it("closes a warm session no message used", async () => {
    vi.useFakeTimers();
    const { runner, agent, conv } = setup();
    await runner.warm(conv.id, "slow");
    agent.release!();
    await vi.advanceTimersByTimeAsync(WARM_IDLE_MS + 10);
    expect(agent.closed).toBe(1);
  });

  it("does nothing for the Assistant or a chat without a project folder", async () => {
    const { runner, conv } = setup();
    expect(await runner.warm(conv.id, "native")).toEqual({ started: false });
  });

  it("says the agent is starting while its session opens, then ready", async () => {
    const { runner, agent, conv, seen } = setup();
    const run = runner.send({ conversationId: conv.id, agentId: "slow", text: "hello" });
    await vi.waitFor(() => expect(seen.some((e) => e.type === "agent.status")).toBe(true));
    agent.release!();
    await run.done;
    expect(seen.filter((e) => e.type === "agent.status").map((e) => (e.payload as { state: string }).state)).toEqual(["starting", "ready"]);
  });
});
