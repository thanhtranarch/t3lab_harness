import type { AgentDescriptor, BusEvent, MessageCreatedPayload, RunStartedPayload, ToolResultPayload } from "@t3lab/protocol";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentRegistry, type AgentRuntime, type AgentSession, type AgentStartOptions } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner, SendError } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

/** An external-style agent: brings its own model, lists the project folder with the harness tool, then answers. */
class FakeAgent implements AgentRuntime {
  starts: AgentStartOptions[] = [];
  closed = 0;
  constructor(readonly descriptor: AgentDescriptor) {}
  async start(opts: AgentStartOptions): Promise<AgentSession> {
    this.starts.push(opts);
    let turns = 0;
    return {
      prompt: async (input, ctx) => {
        const me = { kind: "agent" as const, id: this.descriptor.id, label: this.descriptor.name };
        if (input.text === "boom") throw new Error("agent process died");
        if (input.text === "wait") {
          await new Promise<void>((r) => ctx.signal.addEventListener("abort", () => r(), { once: true }));
          return { finishReason: "cancelled" };
        }
        const listed = await ctx.runTool({ id: `c${++turns}`, name: "files__list", args: { path: "." } }, me);
        ctx.emit({ type: "message.delta", from: me, payload: { messageId: `m${turns}`, text: "Fo" } });
        ctx.emit<MessageCreatedPayload>({ type: "message.created", from: me, causedBy: ctx.startedId, payload: { messageId: `m${turns}`, role: "assistant", text: `Found: ${listed.text}. Turn ${turns}, ${ctx.history().length} messages so far.` } });
        return { finishReason: "stop", inputTokens: 10, outputTokens: 5 };
      },
      close: async () => {
        this.closed++;
      },
    };
  }
}

const descriptor = (over: Partial<AgentDescriptor> = {}): AgentDescriptor => ({
  id: "fake",
  name: "Fake CLI",
  kind: "process",
  caps: { choosesModel: false, tools: true, images: false, reasoning: false },
  status: "ready",
  ...over,
});

function setup(agent: FakeAgent, extra?: AgentRuntime) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const root = mkdtempSync(join(tmpdir(), "t3-agent-"));
  writeFileSync(join(root, "spec.txt"), "x");
  const project = store.createProject("P", "", root);
  const agents = new AgentRegistry().add(agent);
  if (extra) agents.add(extra);
  const runner = new Runner(store, bus, providers, tools, new PermissionEngine(), { agents });
  return { store, runner, project };
}

const types = (events: BusEvent[]) => events.map((e) => e.type);

describe("agent runtime seam", () => {
  it("lists the native agent first-class next to others", () => {
    const { runner } = setup(new FakeAgent(descriptor()));
    expect(runner.agents.list().map((a) => [a.id, a.kind, a.caps.choosesModel])).toEqual([["native", "native", true], ["fake", "process", false]]);
  });

  it("runs another agent through the same run, tool and event path", async () => {
    const agent = new FakeAgent(descriptor());
    const { store, runner, project } = setup(agent);
    const c = store.createConversation("New chat", project.id);
    await runner.send({ conversationId: c.id, agentId: "fake", text: "what is here?" }).done;
    const ev = store.events(c.id);
    expect(types(ev)).toEqual(["message.created", "run.started", "tool.call", "tool.result", "message.created", "run.finished"]);
    expect(ev[1]!.payload as RunStartedPayload).toEqual({ agentId: "fake" });
    expect(ev[1]!.to).toEqual({ kind: "agent", id: "fake", label: "Fake CLI" });
    expect((ev[3]!.payload as ToolResultPayload).text).toBe("spec.txt");
    // History holds the user message; a tool result no model asked for is left out (as for CLI calls).
    expect((ev[4]!.payload as MessageCreatedPayload).text).toBe("Found: spec.txt. Turn 1, 1 messages so far.");
    expect(ev[5]!.from.id).toBe("fake");
    // The run's signal goes along, so Stop reaches an agent that hangs while it starts.
    expect(agent.starts).toEqual([{ conversationId: c.id, cwd: project.rootFolder, signal: expect.any(AbortSignal) }]);
  });

  it("keeps one session per conversation and closes them all", async () => {
    const agent = new FakeAgent(descriptor());
    const { store, runner, project } = setup(agent);
    const a = store.createConversation("A", project.id);
    const b = store.createConversation("B", project.id);
    await runner.send({ conversationId: a.id, agentId: "fake", text: "1" }).done;
    await runner.send({ conversationId: a.id, agentId: "fake", text: "2" }).done;
    await runner.send({ conversationId: b.id, agentId: "fake", text: "1" }).done;
    expect(agent.starts.map((s) => s.conversationId)).toEqual([a.id, b.id]);
    const last = store.events(a.id).filter((e) => e.type === "message.created").at(-1)!.payload as MessageCreatedPayload;
    expect(last.text).toMatch(/Turn 2/);
    await runner.closeSessions();
    expect(agent.closed).toBe(2);
  });

  it("cancels and records failures of an agent", async () => {
    const { store, runner, project } = setup(new FakeAgent(descriptor()));
    const c = store.createConversation("C", project.id);
    const run = runner.send({ conversationId: c.id, agentId: "fake", text: "wait" });
    await new Promise((r) => setTimeout(r, 10));
    expect(runner.cancel(run.runId)).toBe(true);
    await run.done;
    expect(types(store.events(c.id)).at(-1)).toBe("run.cancelled");
    await runner.send({ conversationId: c.id, agentId: "fake", text: "boom" }).done;
    expect(store.events(c.id).at(-1)).toMatchObject({ type: "run.failed", payload: { code: "internal", message: "agent process died" } });
  });

  it("refuses what an agent cannot do, before anything is recorded", () => {
    const off = new FakeAgent(descriptor({ id: "off", name: "Codex", status: "unavailable", detail: "not installed" }));
    const { store, runner, project } = setup(new FakeAgent(descriptor()), off);
    const c = store.createConversation("C", project.id);
    const send = (x: Partial<Parameters<Runner["send"]>[0]>) => () => runner.send({ conversationId: c.id, text: "hi", ...x });
    expect(send({ agentId: "nope" })).toThrow(new SendError("not_found", "Unknown agent: nope"));
    expect(send({ agentId: "off" })).toThrow("Codex is not available: not installed");
    expect(send({ agentId: "fake", images: [{ mediaType: "image/png", data: "AAAA" }] })).toThrow("Fake CLI does not accept images");
    expect(send({})).toThrow("Assistant needs a provider account and a model");
    expect(store.events(c.id)).toEqual([]);
  });

  it("keeps the native agent working as before", async () => {
    const { store, runner, project } = setup(new FakeAgent(descriptor()));
    const c = store.createConversation("C", project.id);
    await runner.send({ conversationId: c.id, accountId: "mock", model: "mock-echo", text: "hello" }).done;
    const ev = store.events(c.id);
    expect(types(ev)).toEqual(["message.created", "run.started", "model.request", "model.response", "message.created", "run.finished"]);
    expect(ev[1]!.payload).toEqual({ accountId: "mock", model: "mock-echo" });
    expect(ev[1]!.to).toEqual({ kind: "model", id: "mock:mock-echo", label: "mock-echo" });
  });
});
