import type { ProviderAdapter, StreamEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { retryTiming } from "../src/agents/native.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";

function setup(adapter: ProviderAdapter) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  return { store, bus, runner: new Runner(store, bus, reg) };
}

const scripted = (events: StreamEvent[]): ProviderAdapter => ({
  kind: "mock",
  listModels: async () => [],
  healthCheck: async () => ({ ok: true }),
  async *chat() {
    yield* events;
  },
});

describe("Runner", () => {
  it("stores the user message, the reply and a finished run", async () => {
    const { store, runner } = setup(new MockAdapter());
    const c = store.createConversation();
    await runner.send({ conversationId: c.id, accountId: "p", model: "mock-echo", text: "Check level 3" }).done;
    const types = store.events(c.id).map((e) => e.type);
    expect(types).toEqual(["message.created", "run.started", "model.request", "model.response", "message.created", "run.finished"]);
    const reply = store.events(c.id)[4]!.payload as { text: string; role: string };
    expect(reply.role).toBe("assistant");
    expect(reply.text).toContain("Check level 3");
    expect(store.getConversation(c.id)!.title).toBe("Check level 3");
  });

  it("sends the history, with reasoning blocks, on the next turn", async () => {
    let seen: unknown;
    const adapter: ProviderAdapter = {
      ...scripted([]),
      async *chat(req) {
        seen = req.messages;
        yield { type: "reasoning_block", text: "think", opaque: { type: "thinking", signature: "s" } };
        yield { type: "text_delta", text: "ok" };
        yield { type: "finish", reason: "stop" };
      },
    };
    const { store, runner } = setup(adapter);
    const c = store.createConversation();
    await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "one" }).done;
    await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "two" }).done;
    expect(seen).toEqual([
      { role: "user", parts: [{ type: "text", text: "one" }] },
      { role: "assistant", parts: [{ type: "reasoning", text: "think", opaque: { type: "thinking", signature: "s" } }, { type: "text", text: "ok" }] },
      { role: "user", parts: [{ type: "text", text: "two" }] },
    ]);
  });

  it("puts attached images before the question, each with its label", async () => {
    let seen: unknown;
    const adapter: ProviderAdapter = {
      ...scripted([]),
      async *chat(req) {
        seen = req.messages;
        yield { type: "finish", reason: "stop" };
      },
    };
    const { store, runner } = setup(adapter);
    const c = store.createConversation();
    await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "Which doors are fire rated?", images: [{ mediaType: "image/png", data: "AAAA", label: "A-101, page 3, region" }] }).done;
    expect(seen).toEqual([
      { role: "user", parts: [{ type: "image", mediaType: "image/png", data: "AAAA" }, { type: "text", text: "[Image 1: A-101, page 3, region]" }, { type: "text", text: "Which doors are fire rated?" }] },
    ]);
  });

  it("records a failed run with the provider error, after the transient retries", async () => {
    let calls = 0;
    const adapter = scripted([{ type: "error", code: "rate_limit", message: "slow down", retryable: true }]);
    const chat = adapter.chat.bind(adapter);
    adapter.chat = (req) => (calls++, chat(req));
    const { store, runner } = setup(adapter);
    const c = store.createConversation();
    retryTiming.scale = 0;
    try {
      await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "x" }).done;
    } finally {
      retryTiming.scale = 1;
    }
    // A rate limit before any output is sent again three times, then the run fails with it.
    expect(calls).toBe(4);
    const last = store.events(c.id).at(-1)!;
    expect(last.type).toBe("run.failed");
    expect(last.payload).toEqual({ code: "rate_limit", message: "slow down", retryable: true });
  });

  it("cancels a running stream", async () => {
    const { store, runner } = setup(new MockAdapter({ chunkDelayMs: 20 }));
    const c = store.createConversation();
    const run = runner.send({ conversationId: c.id, accountId: "p", model: "mock-echo", text: "long" });
    await new Promise((r) => setTimeout(r, 50));
    expect(runner.activeRuns()).toEqual([{ runId: run.runId, conversationId: c.id, agentId: "native", startedAt: expect.any(String) }]);
    expect(runner.cancel(run.runId)).toBe(true);
    await run.done;
    expect(store.events(c.id).at(-1)!.type).toBe("run.cancelled");
    expect(runner.activeRuns()).toEqual([]);
  });
});
