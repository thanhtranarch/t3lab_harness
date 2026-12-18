/**
 * LM09 small-model profile in the native agent: a small local model gets at most its tool budget
 * (the rest behind harness__tools_load), lean schemas, worked examples from the project's recipes
 * (after the fixed harness instructions) and no Code Mode; a cloud model gets everything as before. Fake
 * providers and tools only: no real model id.
 */
import { DEFAULT_GUARDS, NO_CAPS, RECIPE_SCHEMA, smallModelProfile, type ChatRequest, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { recipeExamples } from "../src/recipes/fewShot.js";
import { ToolHost } from "../src/tools/host.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../src/tools/types.js";

const info = (id: string): ModelInfo => ({ id, displayName: id, contextWindow: 8192, caps: { ...NO_CAPS, tools: true }, source: "api" });

function fake(kind: ProviderAdapter["kind"], seen: ChatRequest[]): ProviderAdapter {
  return {
    kind,
    listModels: async () => [info("m")],
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest): AsyncGenerator<StreamEvent> {
      seen.push(structuredClone({ ...req, signal: undefined }));
      yield { type: "text_delta", text: "ok" };
      yield { type: "finish", reason: "stop" };
    },
  };
}

class ManyTools implements ToolServer {
  readonly label = "Revit";
  readonly kind = "builtin" as const;
  constructor(readonly id: string, private readonly n: number) {}
  async start() {}
  async stop() {}
  info() {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready" as const, toolCount: this.n };
  }
  listTools(): ToolDef[] {
    return Array.from({ length: this.n }, (_, i) => ({
      name: `tool_${i}`,
      description: `Tool number ${i} of the model. It reads elements and returns their ids, names and every parameter, which is a lot of text.`,
      inputSchema: { type: "object", properties: { category: { type: "string", description: "The category name as Revit shows it in the browser. For example Walls.", examples: ["Walls"] }, limit: { type: "number", default: 50 } }, required: ["category"] },
      risk: "read" as const,
    }));
  }
  async call(_n: string, _a: unknown, _c: CallContext): Promise<ToolOutput> {
    return { text: "done", isError: false };
  }
}

function setup() {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const seen: ChatRequest[] = [];
  const reg = new ProviderRegistry();
  reg.add({ id: "local", kind: "ollama", label: "Local", credential: "local", baseUrl: "http://127.0.0.1:11434/v1", where: "this-pc" }, fake("ollama", seen));
  reg.add({ id: "cloud", kind: "openai", label: "Cloud", credential: "env", where: "cloud" }, fake("openai", seen));
  const tools = new ToolHost();
  tools.add(new ManyTools("revit", 20));
  const runner = new Runner(store, bus, reg, tools, undefined, {
    guards: () => ({ ...DEFAULT_GUARDS }),
    smallModel: async (accountId) => smallModelProfile({ local: accountId === "local", window: 8192 }),
    fewShot: async () => [{ ask: "Walls of level 2", call: { name: "revit__tool_3", args: { category: "Walls" } } }],
  });
  const send = async (accountId: string, extra: { lean?: boolean; text?: string } = {}) => {
    const conv = store.createConversation("Chat");
    const r = runner.send({ conversationId: conv.id, text: extra.text ?? "List the walls", accountId, model: "m", ...(extra.lean ? { lean: true } : {}) });
    await r.done;
    return seen.at(-1)!;
  };
  return { send, seen };
}

const system = (req: ChatRequest) => req.messages.filter((m) => m.role === "system").flatMap((m) => m.parts).map((p) => (p.type === "text" ? p.text : "")).join("\n");

describe("small-model profile in the native agent (LM09)", () => {
  it("a small local model gets its tool budget (tools that match the message first), lean schemas and worked examples", async () => {
    const { send } = setup();
    const req = await send("local", { text: "Run tool 3 on the walls" });
    const names = req.tools!.map((t) => t.name);
    expect(names.length).toBe(7);
    expect(names).toContain("harness__tools_load");
    expect(names).toContain("revit__tool_3");
    const tool = req.tools!.find((t) => t.name === "revit__tool_3")!;
    expect(tool.description).toBe("Tool number 3 of the model.");
    expect(JSON.stringify(tool.inputSchema)).not.toMatch(/examples|default/);
    expect(tool.inputSchema).toMatchObject({ required: ["category"] });
    const text = system(req);
    expect(text).toContain("harness__tools_load");
    expect(text).toContain('Request: Walls of level 2\nCall: revit__tool_3 {"category":"Walls"}');
  });

  it("a cloud model gets every tool with its full schema", async () => {
    const { send } = setup();
    const req = await send("cloud");
    expect(req.tools!.filter((t) => t.name.startsWith("revit__"))).toHaveLength(20);
    expect(JSON.stringify(req.tools)).toContain("examples");
    expect(system(req)).not.toContain("Examples of a correct tool call");
  });

  it("CLI mode on a small local model runs tools directly, not from scripts (no Code Mode)", async () => {
    const { send } = setup();
    const small = await send("local", { lean: true });
    expect(small.tools!.map((t) => t.name)).not.toContain("harness__code_run");
    const cloud = await send("cloud", { lean: true });
    expect(cloud.tools!.map((t) => t.name)).toContain("harness__code_run");
  });

  it("reads worked examples from the project's recipe files", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-fs-"));
    mkdirSync(join(root, ".t3lab", "recipes"), { recursive: true });
    const recipe = (id: string, script: string) => JSON.stringify({ schema: RECIPE_SCHEMA, id, title: `Recipe ${id}`, risk: "read", inputs: { type: "object", properties: { level: { type: "string", default: "L2" } } }, script, pins: {}, provenance: { conversationId: "c", runId: "r", callId: "k", savedAt: "2026-12-17T00:00:00Z" } });
    writeFileSync(join(root, ".t3lab", "recipes", "a.json"), recipe("a", "return await tools.revit.tool_1({ level: input.level });"));
    writeFileSync(join(root, ".t3lab", "recipes", "b.json"), recipe("b", "const x = 1; return await tools.revit.tool_2({ level: x });"));
    writeFileSync(join(root, ".t3lab", "recipes", "c.json"), "not json");
    const ex = await recipeExamples(root);
    expect(ex).toEqual([{ ask: "Recipe a", call: { name: "revit__tool_1", args: { level: "L2" } } }]);
    expect(await recipeExamples(null)).toEqual([]);
  });
});
