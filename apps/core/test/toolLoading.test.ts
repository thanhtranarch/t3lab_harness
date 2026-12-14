import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONTEXT_SETTINGS, TOOLS_LOAD_TOOL, estimateToolSpecs, type ChatRequest, type ProviderAdapter, type StreamEvent, type ToolServerInfo } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ContextEngine, ContextSettingsStore } from "../src/context/engine.js";
import { MemoryStore } from "../src/context/memories.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { Runner } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { ToolDef, ToolServer } from "../src/tools/types.js";
import { makePdf } from "./fixtures/makePdf.js";

/** A tool server with many large tools (like a Revit add-in): reads, and one write. */
class BigServer implements ToolServer {
  readonly id = "bim";
  readonly label = "BIM";
  readonly kind = "builtin" as const;
  readonly calls: { name: string; args: unknown }[] = [];
  async start() {}
  async stop() {}
  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", toolCount: this.listTools().length };
  }
  listTools(): ToolDef[] {
    const props = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`arg_${i}`, { type: "string", description: `Argument ${i}: ${"words of a long schema ".repeat(6)}` }]));
    const tools: ToolDef[] = Array.from({ length: 40 }, (_, i) => ({ name: `read_${String(i).padStart(2, "0")}`, description: `Reads thing ${i} of the model.`, inputSchema: { type: "object", properties: props }, risk: "read" }));
    tools.push({ name: "set_value", description: "Sets a value in the model.", inputSchema: { type: "object", properties: { value: { type: "string" } } }, risk: "write" });
    return tools;
  }
  async call(name: string, args: unknown) {
    this.calls.push({ name, args });
    return { text: `${name} ran`, isError: false };
  }
}

/** An adapter that plays a script: each call to chat() takes the next turn. */
function scripted(turns: ((req: ChatRequest) => StreamEvent[])[]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req);
      yield* (turns[seen.length - 1] ?? (() => [{ type: "text_delta", text: "done" }, { type: "finish", reason: "stop" } as StreamEvent]))(req);
    },
  };
  return { adapter, seen };
}

const callTool = (id: string, name: string, args: unknown): StreamEvent[] => [
  { type: "tool_call_start", id, name },
  { type: "tool_call_end", id, args },
  { type: "finish", reason: "tool_calls" },
];
const names = (req: ChatRequest) => (req.tools ?? []).map((t) => t.name);
const systemText = (req: ChatRequest) => req.messages.filter((m) => m.role === "system").flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n");

function setup(adapter: ProviderAdapter) {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  const big = new BigServer();
  tools.add(new FilesServer());
  tools.add(new DrawingsServer(new DrawingIndex()));
  tools.add(big);
  // Ask (an IT policy cap now; a user picks Accept edits or Auto): writes ask.
  const permissions = new PermissionEngine({ policy: { maxMode: "ask" } });
  const settings = new ContextSettingsStore();
  settings.set({ ...DEFAULT_CONTEXT_SETTINGS });
  const context = new ContextEngine({ store, bus, memories: new MemoryStore(db), providers, settings: () => settings.get(), toolSpecs: () => tools.specs(), frequentTools: (projectId) => store.frequentTools(projectId) });
  const runner = new Runner(store, bus, providers, tools, permissions, { context });
  const root = mkdtempSync(join(tmpdir(), "t3-load-"));
  writeFileSync(join(root, "set.pdf"), makePdf([{ width: 2384, height: 1684, texts: [{ x: 300, y: 800, size: 10, text: "DOOR D-104" }, { x: 2000, y: 80, size: 24, text: "A-101" }] }]));
  const project = store.createProject("Riverside", "", root);
  const conv = store.createConversation("Chat", project.id);
  const send = (text: string) => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text }).done;
  return { store, bus, tools, big, permissions, context, runner, project, conv, send };
}

describe("tools on demand", () => {
  it("sends the core tools and an index, loads a tool when asked, and keeps it for the chat", async () => {
    const { adapter, seen } = scripted([
      () => callTool("l1", TOOLS_LOAD_TOOL, { names: ["bim__read_07"] }),
      () => callTool("c1", "bim__read_07", { arg_0: "x" }),
      () => [{ type: "text_delta", text: "Done." }, { type: "finish", reason: "stop" }],
      () => [{ type: "text_delta", text: "Again." }, { type: "finish", reason: "stop" }],
    ]);
    const t = setup(adapter);
    const all = t.tools.specs();
    expect(estimateToolSpecs(all)).toBeGreaterThan(10_000);

    await t.send("Read thing 7");
    // First request: files, the loader and the index of every tool, not the 41 BIM definitions.
    expect(names(seen[0]!)).toEqual(["files__list", "files__read", "files__find", "files__write", TOOLS_LOAD_TOOL]);
    expect(systemText(seen[0]!)).toContain("bim (41):");
    expect(estimateToolSpecs(seen[0]!.tools!)).toBeLessThan(estimateToolSpecs(all) / 5);
    // After the load, the tool is offered and the call runs.
    expect(names(seen[1]!)).toContain("bim__read_07");
    expect(t.big.calls).toEqual([{ name: "read_07", args: { arg_0: "x" } }]);
    const load = t.store.events(t.conv.id).find((e) => e.type === "tool.result" && (e.payload as { toolId: string }).toolId === TOOLS_LOAD_TOOL)!;
    expect((load.payload as { text: string }).text).toMatch(/^Loaded: bim__read_07\n/);

    // A new message in the same chat: the tool is still loaded.
    await t.send("And again");
    expect(names(seen[3]!)).toContain("bim__read_07");

    // The Context Inspector counts what a request sends: the loaded tools and the index.
    const snap = await t.context.inspect({ conversationId: t.conv.id, accountId: "p", model: "m" });
    const block = snap.blocks.find((b) => b.kind === "tools")!;
    expect(block).toMatchObject({ loaded: 5, indexed: all.length, count: 6 });
    expect(block.tokens).toBeLessThan(estimateToolSpecs(all) / 3);
  });

  it("still runs a tool of the index that was not loaded, and loads it from then on", async () => {
    const { adapter, seen } = scripted([() => callTool("c1", "bim__read_12", {})]);
    const t = setup(adapter);
    await t.send("Read thing 12");
    expect(names(seen[0]!)).not.toContain("bim__read_12");
    expect(t.big.calls.map((c) => c.name)).toEqual(["read_12"]);
    expect(names(seen[1]!)).toContain("bim__read_12");
  });

  it("asks before a write, loaded or not: approvals do not change", async () => {
    const { adapter } = scripted([() => callTool("w1", "bim__set_value", { value: "x" })]);
    const t = setup(adapter);
    let asked = 0;
    t.bus.subscribe(t.conv.id, (e) => {
      if (e.type === "permission.requested") {
        asked++;
        t.permissions.respond((e.payload as { requestId: string }).requestId, "deny");
      }
    });
    await t.send("Set it");
    expect(asked).toBe(1);
    expect(t.big.calls).toEqual([]);
  });

  it("tells the model what it could not load", async () => {
    const { adapter, seen } = scripted([() => callTool("l1", TOOLS_LOAD_TOOL, { names: ["bim__nope"] })]);
    const t = setup(adapter);
    await t.send("Load nonsense");
    const err = t.store.events(t.conv.id).find((e) => e.type === "tool.error")!.payload as { text: string; isError: boolean };
    expect(err).toMatchObject({ isError: true });
    expect(err.text).toContain("bim__nope: no such tool");
    expect(names(seen[1]!)).not.toContain("bim__nope");
  });

  it("loads the project's most used tools from the start", async () => {
    const { adapter, seen } = scripted([
      () => callTool("c1", "bim__read_03", {}),
      () => [{ type: "text_delta", text: "ok" }, { type: "finish", reason: "stop" }],
      () => [{ type: "text_delta", text: "ok" }, { type: "finish", reason: "stop" }],
    ]);
    const t = setup(adapter);
    await t.send("Read thing 3");
    expect(t.store.frequentTools(t.project.id)).toEqual(["bim__read_03"]);
    // Another chat of the project starts with it loaded.
    const other = t.store.createConversation("Other", t.project.id);
    await t.runner.send({ conversationId: other.id, accountId: "p", model: "m", text: "hi" }).done;
    expect(names(seen[2]!)).toContain("bim__read_03");
    // Chats of another project do not.
    expect(t.store.frequentTools(null)).toEqual([]);
  });

  it("the offline mock loads a tool before it calls it", async () => {
    const t = setup(new MockAdapter());
    await t.send("find D-104 on the drawings");
    const calls = t.store.events(t.conv.id).filter((e) => e.type === "tool.call").map((e) => (e.payload as { toolId: string }).toolId);
    expect(calls).toEqual([TOOLS_LOAD_TOOL, "drawings__find"]);
    const answer = t.store.events(t.conv.id).filter((e) => e.type === "message.created").at(-1)!.payload as { text: string };
    expect(answer.text).toContain("A-101");
  });
});
