/**
 * Agent presets (roadmap v2 "agent wizard", Builder → Agents): named native agents with a fixed
 * model, instructions, tool list and knowledge bases. The Core enforces the lists: a tool outside
 * the list is neither offered to the model nor run when the model calls it anyway, and knowledge
 * search reads only the chosen bases.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentPresetSchema, presetAllowsTool, presetIdFor,
  type AgentDescriptor, type AgentPreset, type AgentPresetInput, type AgentPresetTestResult, type ChatRequest, type MessageCreatedPayload, type ProviderAdapter, type RunStartedPayload, type ServerMessage, type ToolResultPayload,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentPresetStore, PresetAgent } from "../src/agents/presets.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { Runner } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { KnowledgeServer } from "../src/tools/knowledge.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../src/tools/types.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const preset = (patch: Partial<AgentPresetInput> = {}): AgentPreset => {
  const p = AgentPresetSchema.parse({ id: "preset-reviewer", name: "Reviewer", accountId: "p", model: "m", ...patch });
  return { ...p, id: p.id! };
};

/** A tool server with two read tools and one write tool; it counts the calls that reached it. */
class FakeServer implements ToolServer {
  readonly label = "Fake";
  readonly kind = "builtin" as const;
  readonly calls: string[] = [];
  constructor(readonly id: string) {}
  async start() {}
  async stop() {}
  info() {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready" as const, toolCount: 3 };
  }
  listTools(): ToolDef[] {
    const schema = { type: "object", properties: {}, additionalProperties: false } as const;
    return [
      { name: "count", description: "Count things", inputSchema: schema, risk: "read" },
      { name: "secret", description: "Read something the preset may not see", inputSchema: schema, risk: "read" },
      { name: "change", description: "Change something", inputSchema: schema, risk: "write" },
    ];
  }
  async call(name: string, _args: unknown, _ctx: CallContext): Promise<ToolOutput> {
    this.calls.push(name);
    return { text: `${name} ran`, isError: false };
  }
}

/** A model that calls the given tools in its first turn and then answers; it records what it was offered. */
function scriptedModel(callNames: string[], seen: { tools: string[][]; models: string[]; reasoning: (string | undefined)[]; system: string[] }): ProviderAdapter {
  return {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      seen.tools.push((req.tools ?? []).map((t) => t.name));
      seen.models.push(req.model);
      seen.reasoning.push(req.reasoning);
      seen.system.push(req.messages.filter((m) => m.role === "system").flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n"));
      if (req.messages.at(-1)?.role !== "tool") {
        for (const [i, name] of callNames.entries()) {
          yield { type: "tool_call_start", id: `c${i}`, name };
          yield { type: "tool_call_end", id: `c${i}`, args: {} };
        }
        yield { type: "finish", reason: "tool_calls" };
        return;
      }
      yield { type: "text_delta", text: "done" };
      yield { type: "finish", reason: "stop" };
    },
  };
}

function setup(adapter: ProviderAdapter, p: AgentPreset, server = new FakeServer("fake")) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(server);
  const agents = new AgentRegistry();
  const runner = new Runner(store, bus, reg, tools, undefined, { agents, nativeSettings: () => ({ instructions: "Assistant profile text", reasoning: "off", maxSteps: 16, toolResultChars: 50_000 }) });
  agents.add(new PresetAgent(p, { providers: reg, tools: () => tools.specs(), base: () => ({ instructions: "Assistant profile text", reasoning: "off", maxSteps: 16, toolResultChars: 50_000 }) }));
  return { store, runner, server, agents, reg };
}

describe("agent presets: the schema and the allow check", () => {
  it("defaults to every tool and every knowledge base, and makes ids from the name", () => {
    const p = AgentPresetSchema.parse({ name: "Spec reader", accountId: "a", model: "m" });
    expect(p).toMatchObject({ reasoning: "off", instructions: "", tools: { mode: "all", servers: [], tools: [], readOnly: false }, knowledge: { mode: "all", kbIds: [] } });
    expect(presetAllowsTool(p.tools, { id: "revit__set_parameters", server: "revit", risk: "write" })).toBe(true);
    const only = AgentPresetSchema.parse({ name: "x", accountId: "a", model: "m", tools: { mode: "only", servers: ["revit", "drawings"], tools: ["files__read"], readOnly: true } }).tools;
    expect(presetAllowsTool(only, { id: "revit__get_elements", server: "revit", risk: "read" })).toBe(true);
    expect(presetAllowsTool(only, { id: "revit__set_parameters", server: "revit", risk: "write" })).toBe(false);
    expect(presetAllowsTool(only, { id: "files__read", server: "files", risk: "read" })).toBe(true);
    expect(presetAllowsTool(only, { id: "files__write", server: "files", risk: "write" })).toBe(false);
    expect(presetAllowsTool(only, { id: "knowledge__search", server: "knowledge", risk: "read" })).toBe(false);
    expect(presetIdFor("Kiểm tra bản vẽ", () => false)).toBe("preset-kiem-tra-ban-ve");
    expect(presetIdFor("Spec", (id) => id === "preset-spec")).toBe("preset-spec-2");
    expect(AgentPresetSchema.safeParse({ id: "native", name: "x", accountId: "a", model: "m" }).success).toBe(false);
  });
});

describe("agent presets: enforcement in the Core", () => {
  it("offers only the allowed tools and refuses a call to a tool outside the list; the tool never runs", async () => {
    const seen = { tools: [] as string[][], models: [] as string[], reasoning: [] as (string | undefined)[], system: [] as string[] };
    const p = preset({ tools: { mode: "only", tools: ["fake__count"] }, instructions: "You review drawings.", reasoning: "high" });
    const { store, runner, server } = setup(scriptedModel(["fake__secret", "fake__count"], seen), p);
    const c = store.createConversation();
    // The chat names another model: a preset always runs with its own.
    const run = runner.send({ conversationId: c.id, agentId: p.id, text: "Count the doors", accountId: "p", model: "other", reasoning: "low" });
    await run.done;

    expect(seen.tools[0]).toEqual(["fake__count"]);
    expect(seen.tools.every((t) => !t.includes("fake__secret") && !t.includes("fake__change"))).toBe(true);
    expect(seen.models.every((m) => m === "m")).toBe(true);
    expect(seen.reasoning[0]).toBe("high");
    expect(seen.system[0]).toContain("You review drawings.");
    expect(seen.system[0]).not.toContain("Assistant profile text");
    expect(server.calls).toEqual(["count"]);
    const results = store.runEvents(run.runId).filter((e) => e.type === "tool.error" || e.type === "tool.result").map((e) => e.payload as ToolResultPayload);
    expect(results.find((r) => r.toolId === "fake__secret")).toMatchObject({ isError: true, text: expect.stringMatching(/^Not allowed: Reviewer may not use fake\.secret/) });
    expect(results.find((r) => r.toolId === "fake__count")).toMatchObject({ isError: false, text: "count ran" });
    const started = store.runEvents(run.runId).find((e) => e.type === "run.started")!.payload as RunStartedPayload;
    expect(started).toMatchObject({ agentId: p.id, accountId: "p", model: "m" });
    expect(started.discipline).toBeUndefined();
    expect(store.runEvents(run.runId).at(-1)!.type).toBe("run.finished");
  });

  it("a preset made from a discipline records the discipline on run.started", async () => {
    const seen = { tools: [] as string[][], models: [] as string[], reasoning: [] as (string | undefined)[], system: [] as string[] };
    const p = preset({ discipline: "mep" });
    const { store, runner } = setup(scriptedModel([], seen), p);
    const c = store.createConversation();
    const run = runner.send({ conversationId: c.id, agentId: p.id, text: "Check the ducts" });
    await run.done;
    const started = store.runEvents(run.runId).find((e) => e.type === "run.started")!.payload as RunStartedPayload;
    expect(started).toMatchObject({ agentId: p.id, discipline: "mep" });
  });

  it("read-only lists leave write tools out; the default list offers every tool", async () => {
    const seen = { tools: [] as string[][], models: [] as string[], reasoning: [] as (string | undefined)[], system: [] as string[] };
    const ro = preset({ tools: { mode: "only", servers: ["fake"], readOnly: true } });
    const a = setup(scriptedModel(["fake__change"], seen), ro);
    const c = a.store.createConversation();
    await a.runner.send({ conversationId: c.id, agentId: ro.id, text: "Change it" }).done;
    expect(seen.tools[0]).toEqual(["fake__count", "fake__secret"]);
    expect(a.server.calls).toEqual([]);

    const seen2 = { tools: [] as string[][], models: [] as string[], reasoning: [] as (string | undefined)[], system: [] as string[] };
    const all = preset();
    const b = setup(scriptedModel([], seen2), all);
    const c2 = b.store.createConversation();
    await b.runner.send({ conversationId: c2.id, agentId: all.id, text: "Hi" }).done;
    expect(seen2.tools[0]).toEqual(["fake__count", "fake__secret", "fake__change"]);
  });

  it("the preset's turn limit overrides the Assistant's", async () => {
    const seen = { tools: [] as string[][], models: [] as string[], reasoning: [] as (string | undefined)[], system: [] as string[] };
    const p = preset({ maxSteps: 1 });
    const { store, runner } = setup(scriptedModel(["fake__count"], seen), p);
    const c = store.createConversation();
    const run = runner.send({ conversationId: c.id, agentId: p.id, text: "Count" });
    await run.done;
    expect(seen.tools.length).toBe(1);
    expect(store.runEvents(run.runId).at(-1)).toMatchObject({ type: "run.failed", payload: { code: "max_steps" } });
  });

  it("knowledge search reads only the preset's knowledge bases", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-preset-kb-"));
    mkdirSync(join(root, "fire"));
    mkdirSync(join(root, "acoustic"));
    writeFileSync(join(root, "fire", "fire.md"), "# Fire\nFire walls between compartments shall have a damper rating of EI 60.\n");
    writeFileSync(join(root, "acoustic", "acoustic.md"), "# Acoustics\nPartitions with a damper between offices shall reach Rw 45 dB.\n");
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const bus = new EventBus(store);
    const project = store.createProject("Tower", "", root);
    const kb = new KnowledgeService(db, store, new DrawingIndex());
    const fire = kb.create(project.id, "Fire");
    const acoustic = kb.create(project.id, "Acoustic");
    await kb.addSources(fire.id, ["fire"]);
    await kb.addSources(acoustic.id, ["acoustic"]);
    await kb.idle();

    const reg = new ProviderRegistry();
    const seen = { tools: [] as string[][], models: [] as string[], reasoning: [] as (string | undefined)[], system: [] as string[] };
    const searching: ProviderAdapter = {
      ...scriptedModel([], seen),
      async *chat(req: ChatRequest) {
        if (req.messages.at(-1)?.role !== "tool") {
          yield { type: "tool_call_start", id: "k1", name: "knowledge__search" };
          yield { type: "tool_call_end", id: "k1", args: { query: "damper" } };
          yield { type: "finish", reason: "tool_calls" };
          return;
        }
        yield { type: "text_delta", text: "ok" };
        yield { type: "finish", reason: "stop" };
      },
    };
    reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, searching);
    const tools = new ToolHost();
    tools.add(new KnowledgeServer(kb, store));
    const agents = new AgentRegistry();
    const runner = new Runner(store, bus, reg, tools, undefined, { agents });
    const deps = { providers: reg, tools: () => tools.specs() };
    const onlyFire = preset({ id: "preset-fire", name: "Fire", knowledge: { mode: "only", kbIds: [fire.id] } });
    const none = preset({ id: "preset-none", name: "None", knowledge: { mode: "only", kbIds: [] } });
    const everyBase = preset({ id: "preset-all", name: "All" });
    for (const p of [onlyFire, none, everyBase]) agents.add(new PresetAgent(p, deps));

    const searchOf = async (agentId: string) => {
      const c = store.createConversation("t", project.id);
      const run = runner.send({ conversationId: c.id, agentId, text: "What about dampers?" });
      await run.done;
      return store.runEvents(run.runId).find((e) => e.type === "tool.result" && (e.payload as ToolResultPayload).toolId === "knowledge__search")!.payload as ToolResultPayload;
    };
    const f = await searchOf(onlyFire.id);
    expect(f.knowledge!.citations.length).toBeGreaterThan(0);
    expect(new Set(f.knowledge!.citations.map((x) => x.kbId))).toEqual(new Set([fire.id]));
    expect(f.text).not.toContain("acoustic.md");

    const all = await searchOf(everyBase.id);
    expect(new Set(all.knowledge!.citations.map((x) => x.kbId))).toEqual(new Set([fire.id, acoustic.id]));

    const n = await searchOf(none.id);
    expect(n.text).toMatch(/may not search any knowledge base/);
    expect(n.knowledge).toBeUndefined();
  });

  it("is a native agent: the IT policy's external agent switch does not turn it off; a missing account makes it unavailable", () => {
    const reg = new ProviderRegistry();
    reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, new MockAdapter());
    const agents = new AgentRegistry();
    agents.setPolicy(() => false);
    agents.add(new PresetAgent(preset(), { providers: reg, tools: () => [] }));
    agents.add(new PresetAgent(preset({ id: "preset-gone", accountId: "gone" }), { providers: reg, tools: () => [] }));
    expect(agents.descriptor("preset-reviewer")).toMatchObject({ kind: "native", status: "ready", source: "preset", caps: { choosesModel: false, tools: true } });
    expect(agents.descriptor("preset-gone")).toMatchObject({ status: "unavailable", detail: expect.stringMatching(/not connected/) });
  });

  it("keeps presets in agent-presets.json", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-presets-")), "agent-presets.json");
    const s = new AgentPresetStore(file);
    s.save(preset());
    s.save(preset({ id: "preset-two", name: "Two" }));
    expect(new AgentPresetStore(file).all().map((p) => p.id)).toEqual(["preset-reviewer", "preset-two"]);
    expect(s.remove("preset-two")).toBe(true);
    expect(new AgentPresetStore(file).all().map((p) => p.name)).toEqual(["Reviewer"]);
  });
});

/* ── RPCs (UI token only) ── */

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
        return (m as { result: unknown }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open };
}

describe("agent presets: RPCs", () => {
  it("save, list, test and remove with the UI token; the preset is an agent in agents.list and chat.send; the CLI token is refused", async () => {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents: new AgentRegistry(), tools: new ToolHost() });
    const ui = connect(core.port, "ui-token");
    await ui.open;

    await expect(ui.call("agentPresets.save", { preset: { name: "X", accountId: "nope", model: "mock-echo" } })).rejects.toThrow(/not_found/);
    const saved = (await ui.call("agentPresets.save", { preset: { name: "Spec reader", description: "Reads specs", accountId: "mock", model: "mock-echo", instructions: "Cite every fact." } })) as { preset: AgentPreset; agent: AgentDescriptor };
    expect(saved.preset).toMatchObject({ id: "preset-spec-reader", name: "Spec reader", tools: { mode: "all" }, knowledge: { mode: "all" } });
    expect(saved.agent).toMatchObject({ id: "preset-spec-reader", kind: "native", status: "ready", source: "preset", delegatable: true, caps: { choosesModel: false } });
    const list = (await ui.call("agents.list")) as AgentDescriptor[];
    expect(list.map((a) => a.id)).toEqual(["native", "preset-spec-reader"]);
    expect((await ui.call("agentPresets.list")) as AgentPreset[]).toHaveLength(1);

    // Edit keeps the id; a second preset of the same name gets its own.
    const edited = (await ui.call("agentPresets.save", { preset: { ...saved.preset, name: "Spec reader 2" } })) as { preset: AgentPreset };
    expect(edited.preset.id).toBe("preset-spec-reader");
    const other = (await ui.call("agentPresets.save", { preset: { name: "Spec reader", accountId: "mock", model: "mock-echo" } })) as { preset: AgentPreset };
    expect(other.preset.id).toBe("preset-spec-reader-2");
    await expect(ui.call("agentPresets.save", { preset: { id: "preset-unknown", name: "x", accountId: "mock", model: "mock-echo" } })).rejects.toThrow(/not_found/);

    // The chat uses it without an account or model: the preset brings its own.
    const conv = (await ui.call("conversation.create", {})) as { id: string };
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, agentId: "preset-spec-reader", text: "Hello preset" })) as { runId: string };
    for (let i = 0; i < 400 && !core.store.runEvents(runId).some((e) => e.type === "run.finished"); i++) await sleep(10);
    const reply = core.store.runEvents(runId).find((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant")!.payload as MessageCreatedPayload;
    expect(reply).toMatchObject({ model: "mock-echo", accountId: "mock" });

    const test = (await ui.call("agentPresets.test", { id: "preset-spec-reader", text: "Sample question" })) as AgentPresetTestResult;
    expect(test).toMatchObject({ status: "finished", answer: expect.stringContaining("Sample question") });
    expect(core.store.getConversation(test.conversationId)).toBeTruthy();

    const cli = connect(core.port, "cli-token");
    await cli.open;
    for (const m of ["agentPresets.list", "agentPresets.save", "agentPresets.remove", "agentPresets.test"]) await expect(cli.call(m, {}), m).rejects.toThrow(/forbidden/);

    expect(await ui.call("agentPresets.remove", { id: "preset-spec-reader" })).toEqual({ ok: true });
    expect(((await ui.call("agents.list")) as AgentDescriptor[]).map((a) => a.id)).toEqual(["native", "preset-spec-reader-2"]);
    await expect(ui.call("agentPresets.remove", { id: "preset-spec-reader" })).rejects.toThrow(/not_found/);
    ui.ws.close();
    cli.ws.close();
  });

  it("can be delegated to through the Hub; its tool list also holds for Hub tools", async () => {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents: new AgentRegistry(), tools: new ToolHost(), hubTools: true, hubRelay: null });
    const ui = connect(core.port, "ui-token");
    await ui.open;
    await ui.call("agentPresets.save", { preset: { name: "Checker", accountId: "mock", model: "mock-echo", tools: { mode: "only", servers: ["files"] } } });
    const conv = (await ui.call("conversation.create", {})) as { id: string };
    const ended = (runId: string) => core!.store.runEvents(runId).some((e) => e.type === "run.finished" || e.type === "run.failed");
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "ask preset-checker to check level 3" })) as { runId: string };
    for (let i = 0; i < 500 && !ended(runId); i++) await sleep(10);
    const child = core.store.listConversations().flatMap((c) => core!.store.events(c.id)).find((e) => e.type === "run.started" && (e.payload as RunStartedPayload).agentId === "preset-checker");
    expect(child?.payload).toMatchObject({ agentId: "preset-checker", model: "mock-echo", parent: { runId } });

    // The preset itself has no Hub tools: the same words reach no delegation.
    const conv2 = (await ui.call("conversation.create", {})) as { id: string };
    const r2 = (await ui.call("chat.send", { conversationId: conv2.id, agentId: "preset-checker", text: "ask native to check level 3" })) as { runId: string };
    for (let i = 0; i < 500 && !ended(r2.runId); i++) await sleep(10);
    expect(core.store.runEvents(r2.runId).some((e) => e.type === "tool.call")).toBe(false);
    expect(core.store.runEvents(r2.runId).some((e) => e.type === "run.finished")).toBe(true);
    ui.ws.close();
  });
});
