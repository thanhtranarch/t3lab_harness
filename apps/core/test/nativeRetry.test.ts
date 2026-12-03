import type { ChatRequest, ProviderAdapter, StreamEvent } from "@t3lab/protocol";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { retryDelay } from "../src/agents/native.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

/** Plays one script entry per call to chat(). */
function scripted(turns: StreamEvent[][]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req);
      yield* turns[seen.length - 1] ?? [{ type: "text_delta", text: "done" }, { type: "finish", reason: "stop" }];
    },
  };
  return { adapter, seen };
}

const read = (id: string): StreamEvent[] => [
  { type: "tool_call_start", id, name: "files__read" },
  { type: "tool_call_end", id, args: { path: "spec.txt" } },
  { type: "finish", reason: "tool_calls" },
];
const overloaded: StreamEvent = { type: "error", code: "overloaded_error", message: "Overloaded", retryable: true };

function setup(adapter: ProviderAdapter) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const root = mkdtempSync(join(tmpdir(), "t3-retry-"));
  writeFileSync(join(root, "spec.txt"), "Clear height 2.6 m");
  const project = store.createProject("Riverside", "", root);
  const conv = store.createConversation("Chat", project.id);
  const runner = new Runner(store, bus, reg, tools, new PermissionEngine());
  return { store, conv, send: (text: string) => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text }).done };
}

describe("native agent: transient provider failures", () => {
  it("a 529 overloaded at step 3 of a tool loop, before any output, is sent again and the turn finishes", async () => {
    const { adapter, seen } = scripted([read("a"), read("b"), [overloaded], [{ type: "text_delta", text: "2.6 m" }, { type: "finish", reason: "stop" }]]);
    const t = setup(adapter);
    const t0 = Date.now();
    await t.send("What height?");
    const types = t.store.events(t.conv.id).map((e) => e.type);
    expect(types).toContain("run.finished");
    expect(types).not.toContain("run.failed");
    expect(seen).toHaveLength(4);
    // The same request went again: the tool results of steps 1 and 2 are still there.
    expect(seen[3]!.messages).toEqual(seen[2]!.messages);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
    const last = t.store.events(t.conv.id).filter((e) => e.type === "message.created").at(-1)!.payload as { text: string };
    expect(last.text).toBe("2.6 m");
  });

  it("a rate limit after the model already said something is not sent again", async () => {
    const { adapter, seen } = scripted([read("a"), [{ type: "text_delta", text: "Partial" }, { type: "error", code: "rate_limit", message: "429", retryable: true }]]);
    const t = setup(adapter);
    await t.send("What height?");
    expect(seen).toHaveLength(2);
    const failed = t.store.events(t.conv.id).find((e) => e.type === "run.failed")!.payload as { code: string };
    expect(failed.code).toBe("rate_limit");
  });

  it("an error that is not transient fails at once", async () => {
    const { adapter, seen } = scripted([[{ type: "error", code: "auth", message: "bad key", retryable: false }]]);
    const t = setup(adapter);
    await t.send("Hi");
    expect(seen).toHaveLength(1);
    expect(t.store.events(t.conv.id).some((e) => e.type === "run.failed")).toBe(true);
  });

  it("waits 1 s, 4 s, 10 s, at least the provider's Retry-After, and gives up past a minute or three tries", () => {
    expect([0, 1, 2, 3].map((n) => retryDelay(n, undefined))).toEqual([1000, 4000, 10000, undefined]);
    expect(retryDelay(0, 2500)).toBe(2500);
    expect(retryDelay(2, 2500)).toBe(10000);
    expect(retryDelay(0, 120_000)).toBeUndefined();
  });
});
