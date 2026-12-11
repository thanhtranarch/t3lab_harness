/**
 * The Revit line each message gets (question 22, 2026-12-11): file, view and selection from the
 * running add-in, kept for a short time, nothing when Revit is closed or busy, and sent only to a
 * run that offers the revit tools, as a note just before the newest message.
 */
import { DEFAULT_CONTEXT_SETTINGS, type ChatRequest, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { assemble } from "../src/context/assembly.js";
import { ContextEngine, ContextSettingsStore } from "../src/context/engine.js";
import { MemoryStore } from "../src/context/memories.js";
import { openDatabase } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { contextFile, contextView, HostLiveContext, liveLine, MAX_WINDOWS, selectionCount } from "../src/hosts/liveContext.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const tool = (name: string) => ({ name, description: name, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } });

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

describe("reading get_revit_context", () => {
  it("finds the file, view and selection under the names add-in versions use", () => {
    expect(contextFile({ documents: [{ title: "B.rvt" }, { title: "A.rvt", active: true }] })).toBe("A.rvt");
    expect(contextFile({ active_document: "C.rvt" })).toBe("C.rvt");
    expect(contextFile({ document: { title: "D.rvt" } })).toBe("D.rvt");
    expect(contextView({ active_view: { id: 1, name: "Level 1", type: "FloorPlan" } })).toBe("Level 1 (FloorPlan)");
    expect(contextView({ active_view: "Section 3" })).toBe("Section 3");
    expect(selectionCount({ selection: { count: 4 } })).toBe(4);
    expect(selectionCount({ selection: [1, 2] })).toBe(2);
    expect(selectionCount({ selection_count: 0 })).toBe(0);
    expect(selectionCount({})).toBeUndefined();
  });

  it("writes one line, naming each window when several run", () => {
    const one = liveLine([{ instance: { port: 1, version: "1", supported: true }, file: "A.rvt", view: "Level 1", selected: 1 }]);
    expect(one).toBe("Revit right now (read when this message was sent; it may have changed): file A.rvt, view Level 1, 1 element selected. Read the model with the revit tools before relying on this.");
    const many = liveLine(Array.from({ length: MAX_WINDOWS + 1 }, (_, i) => ({ instance: { port: 48884 + i, version: "1", supported: true, hostVersion: `202${i} (x)` }, file: `F${i}.rvt` })));
    expect(many).toContain("Revit 2020 on port 48884: file F0.rvt; Revit 2021 on port 48885: file F1.rvt");
    expect(many).toContain("; 1 more Revit windows are open.");
    expect(liveLine([{ instance: { port: 1, version: "1", supported: true } }])).toBe("");
  });
});

describe("HostLiveContext with a running add-in", () => {
  it("reads the context, asks get_selection for the count, and keeps the line for the TTL", async () => {
    const ports = await freePorts(1);
    const a = await fakeAddin(ports.min, {
      tools: [tool("get_revit_context"), tool("get_selection")],
      onCall: (name) => (name === "get_revit_context" ? { documents: [{ title: "Tower.rvt", active: true }], active_view: { name: "Level 2", type: "FloorPlan" } } : { count: 3, elements: [] }),
    });
    open.push(a);
    let now = 0;
    const live = new HostLiveContext(new HostClient("revit", { ports, tokenFile: null }), () => ["get_revit_context", "get_selection"], { now: () => now });
    expect(live.cached()).toBeUndefined();
    const line = await live.line();
    expect(line).toContain("file Tower.rvt, view Level 2 (FloorPlan), 3 elements selected");
    const calls = () => a.calls.filter((c) => c.method === "tools/call").length;
    expect(calls()).toBe(2);
    now = 10_000;
    expect(await live.line()).toBe(line);
    expect(live.cached()).toBe(line);
    expect(calls()).toBe(2);
    now = 20_000;
    expect(live.cached()).toBeUndefined();
    await live.line();
    expect(calls()).toBe(4);
  });

  it("gives no line when the add-in has no get_revit_context, or is busy past the timeout", async () => {
    const ports = await freePorts(1);
    open.push(await fakeAddin(ports.min, { tools: [tool("get_revit_context")], hang: true }));
    const client = new HostClient("revit", { ports, tokenFile: null });
    expect(await new HostLiveContext(client, () => []).line()).toBe("");
    const t0 = Date.now();
    const busy = await new HostLiveContext(client, () => ["get_revit_context"], { timeoutMs: 300 }).line();
    expect(Date.now() - t0).toBeLessThan(3000);
    // The health answer still names the open file.
    expect(busy).toContain("file A.rvt");
  });

  it("gives no line when no Revit is open", async () => {
    const ports = await freePorts(1);
    const live = new HostLiveContext(new HostClient("revit", { ports, tokenFile: null }), () => ["get_revit_context"], { timeoutMs: 500 });
    expect(await live.line()).toBe("");
  });
});

describe("the line in the request", () => {
  it("is a note just before the newest user message, with its own inspector block", () => {
    const turns = [
      { fromSeq: 1, toSeq: 2, messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "first" }] }, { role: "assistant" as const, parts: [{ type: "text" as const, text: "ok" }] }] },
      { fromSeq: 3, toSeq: 3, messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "rename the doors" }] }] },
    ];
    const a = assemble({ memories: [], turns, live: "Revit right now: file A.rvt" });
    const texts = a.messages.map((m) => (m.parts[0] as { text: string }).text);
    expect(texts).toEqual(["first", "ok", "Revit right now: file A.rvt", "rename the doors"]);
    expect(a.messages[2]!.role).toBe("user");
    expect(a.blocks.find((b) => b.kind === "live")?.tokens).toBeGreaterThan(0);
    expect(assemble({ memories: [], turns }).blocks.some((b) => b.kind === "live")).toBe(false);
  });
});

describe("the line in a run", () => {
  async function chat(withRevit: boolean) {
    const requests: ChatRequest[] = [];
    const adapter: ProviderAdapter = {
      kind: "openai-compatible",
      listModels: async (): Promise<ModelInfo[]> => [{ id: "m", displayName: "M", contextWindow: 200_000, caps: { streaming: true, tools: true, parallelTools: false, vision: false, pdfInput: false, reasoning: false, jsonSchemaOutput: false, promptCaching: false }, source: "api" }],
      healthCheck: async () => ({ ok: true }),
      async *chat(req): AsyncIterable<StreamEvent> {
        requests.push(req);
        // One tool step, then the answer: two requests in the same run.
        if (requests.length % 2 === 1 && req.tools?.some((t) => t.name === "revit__status")) {
          yield { type: "tool_call_start", id: `c${requests.length}`, name: "revit__status" };
          yield { type: "tool_call_end", id: `c${requests.length}`, args: {} };
          yield { type: "finish", reason: "tool_calls" };
          return;
        }
        yield { type: "text_delta", text: "ok" };
        yield { type: "finish", reason: "stop" };
      },
    };
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const bus = new EventBus(store);
    const providers = new ProviderRegistry();
    providers.add({ id: "p", kind: adapter.kind, label: "P", credential: "none" }, adapter);
    const settings = new ContextSettingsStore();
    settings.set({ ...DEFAULT_CONTEXT_SETTINGS });
    let reads = 0;
    const live = { line: async () => `Revit right now: file A.rvt, read ${++reads}`, cached: () => undefined, offered: (names: string[]) => names.some((n) => n.startsWith("revit__")) };
    const context = new ContextEngine({ store, bus, memories: new MemoryStore(db), providers, settings: () => settings.get(), live });
    const tools = new ToolHost();
    if (withRevit) {
      const ports = await freePorts(1);
      const server = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
      server.setTools([tool("get_revit_context")]);
      tools.add(server);
    }
    const runner = new Runner(store, bus, providers, tools, new PermissionEngine(), { context });
    const conv = store.createConversation("Chat", null);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "hi" }).done;
    return { requests, reads: () => reads };
  }

  it("a run with revit tools reads it once and sends the same note at every step", async () => {
    const r = await chat(true);
    expect(r.requests.length).toBe(2);
    expect(r.reads()).toBe(1);
    for (const q of r.requests) {
      const texts = q.messages.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join(""));
      expect(texts.filter((t) => t === "Revit right now: file A.rvt, read 1")).toHaveLength(1);
      expect(texts.indexOf("Revit right now: file A.rvt, read 1")).toBe(texts.indexOf("hi") - 1);
    }
  });

  it("a run without revit tools gets no note and reads nothing", async () => {
    const r = await chat(false);
    expect(r.reads()).toBe(0);
    expect(JSON.stringify(r.requests)).not.toContain("Revit right now");
  });
});
