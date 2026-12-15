import type { AgentDescriptor, BusEvent } from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentRegistry, type AgentRuntime, type AgentSession, type AgentStartOptions, type StdioServerSpec } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Runner, WARM_IDLE_MS, type HubLink } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { openDatabase } from "../src/db/database.js";
import { Store } from "../src/bus/store.js";
import { Hub } from "../src/hub/hub.js";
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

/** Records the Hub token calls the Runner makes. */
class FakeHub implements HubLink {
  calls: string[] = [];
  sessionServer(conversationId: string, agentId: string): StdioServerSpec {
    this.calls.push(`server ${conversationId}|${agentId}`);
    return { name: "t3lab-hub", command: "node", args: [], env: [] };
  }
  bindRun(): void {}
  endRun(): void {}
  revokeSession(conversationId: string, agentId: string): void {
    this.calls.push(`revoke ${conversationId}|${agentId}`);
  }
  moveSession(from: string, to: string, agentId: string): void {
    this.calls.push(`move ${from}->${to}|${agentId}`);
  }
}

function setup() {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const agent = new SlowAgent();
  const hub = new FakeHub();
  const runner = new Runner(store, bus, providers, new ToolHost(), new PermissionEngine(), { agents: new AgentRegistry().add(agent), hub });
  const project = store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-warm-")));
  const conv = store.createConversation("New chat", project.id);
  const seen: BusEvent[] = [];
  bus.subscribe(conv.id, (e) => void seen.push(e));
  return { runner, agent, conv, seen, store, project, hub };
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

describe("A spare session from the new-chat screen", () => {
  it("starts in the project's folder before any chat, and the next chat there takes it", async () => {
    const { runner, agent, store, project, hub } = setup();
    expect(await runner.warmSpare(project.id, "slow")).toEqual({ started: true });
    expect(agent.starts[0]!.cwd).toBe(project.rootFolder);
    const placeholder = agent.starts[0]!.conversationId;
    // The chat is created only when the first message is sent.
    const chat = store.createConversation("New chat", project.id);
    const run = runner.send({ conversationId: chat.id, agentId: "slow", text: "hello" });
    agent.release!();
    await run.done;
    expect(agent.starts).toHaveLength(1);
    expect(hub.calls).toContain(`move ${placeholder}->${chat.id}|slow`);
    // The chat did not get a token of its own: the spare's moved to it.
    expect(hub.calls).not.toContain(`server ${chat.id}|slow`);
  });

  it("keeps one spare per agent: the same folder again starts nothing, another folder replaces it", async () => {
    const { runner, agent, store, project, hub } = setup();
    await runner.warmSpare(project.id, "slow");
    expect(await runner.warmSpare(project.id, "slow")).toEqual({ started: false });
    expect(agent.starts).toHaveLength(1);
    const first = agent.release!;
    const other = store.createProject("Q", "", mkdtempSync(join(tmpdir(), "t3-warm-")));
    expect(await runner.warmSpare(other.id, "slow")).toEqual({ started: true });
    expect(hub.calls).toContain(`revoke ${agent.starts[0]!.conversationId}|slow`);
    first();
    await vi.waitFor(() => expect(agent.closed).toBe(1));
  });

  it("is not taken by a chat in another folder", async () => {
    const { runner, agent, store, project } = setup();
    await runner.warmSpare(project.id, "slow");
    agent.release!();
    const other = store.createProject("Q", "", mkdtempSync(join(tmpdir(), "t3-warm-")));
    const chat = store.createConversation("New chat", other.id);
    const run = runner.send({ conversationId: chat.id, agentId: "slow", text: "hello" });
    await vi.waitFor(() => expect(agent.starts).toHaveLength(2));
    agent.release!();
    await run.done;
    expect(agent.starts[1]!.cwd).toBe(other.rootFolder);
  });

  it("closes after WARM_IDLE_MS when no chat took it", async () => {
    vi.useFakeTimers();
    const { runner, agent, project, hub } = setup();
    await runner.warmSpare(project.id, "slow");
    agent.release!();
    await vi.advanceTimersByTimeAsync(WARM_IDLE_MS + 10);
    expect(agent.closed).toBe(1);
    expect(hub.calls).toContain(`revoke ${agent.starts[0]!.conversationId}|slow`);
  });

  it("is closed by the agent's kill switch", async () => {
    const { runner, agent, project } = setup();
    await runner.warmSpare(project.id, "slow");
    agent.release!();
    await runner.closeSessions("slow");
    expect(agent.closed).toBe(1);
  });

  it("is not made for the Assistant or a project without a folder", async () => {
    const { runner, store } = setup();
    const noFolder = store.createProject("N", "", "");
    expect(await runner.warmSpare(noFolder.id, "slow")).toEqual({ started: false });
    expect(await runner.warmSpare(noFolder.id, "native")).toEqual({ started: false });
  });
});

describe("Hub.moveSession", () => {
  it("gives the spare's token to the chat: the placeholder no longer holds it, the chat does", () => {
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const runner = new Runner(store, bus, new ProviderRegistry(), new ToolHost(), new PermissionEngine(), { agents: new AgentRegistry() });
    const tokens: string[] = [];
    const hub = new Hub({ store, bus, runner, relay: () => ({ command: "node", args: ["t3lab.mjs", "hub"] }), port: () => 1, onToken: (t) => void tokens.push(t) });
    hub.sessionServer("spare_1", "claude");
    hub.sessionServer("chat_1", "claude");
    const [spareToken, chatToken] = tokens as [string, string];
    hub.moveSession("spare_1", "chat_1", "claude");
    // The chat's own earlier token ended; the spare's now belongs to the chat.
    expect(hub.knows(chatToken)).toBe(false);
    hub.revokeSession("spare_1", "claude");
    expect(hub.knows(spareToken)).toBe(true);
    hub.revokeSession("chat_1", "claude");
    expect(hub.knows(spareToken)).toBe(false);
  });
});
