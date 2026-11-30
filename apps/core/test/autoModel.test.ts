/**
 * Auto model (owner's request of 2026-11-30: "the harness must switch models by itself to save
 * tokens, not keep one fixed model"). Fake providers with their own model lists: no real model
 * id is named anywhere. Covers the pick, the capability and window filters, every escalation
 * trigger, the cap and the budget stop, the summary on a switch to a smaller window, the token
 * savers with their measured savings, learning with decay and votes, Auto and Fixed presets,
 * the RPCs and the Anthropic prompt cache flag.
 */
import {
  AgentPresetSchema, DEFAULT_GUARDS, MORE_TOOLS_SPEC, MORE_TOOLS_TOOL, NO_CAPS, READ_RESULT_TOOL, SUMMARY_HEADER, estimateMessages, estimateToolSpecs, narrowTools, profileTask,
  type AgentPreset, type AgentPresetInput, type ChatRequest, type GuardSettings, type MessageCreatedPayload, type ModelInfo, type ModelPoolInput, type ModelSwitchedPayload,
  type PriceTable, type ProviderAdapter, type RouteScore, type RouteTag, type RunStartedPayload, type ServerMessage, type StreamEvent,
  ModelPoolSchema, ROUTE_TAGS,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AutoModelService } from "../src/agents/autoModel.js";
import { PresetAgent } from "../src/agents/presets.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { AnthropicAdapter } from "../src/providers/anthropic.js";
import { ConsentBroker, FallbackStore } from "../src/providers/fallback.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../src/tools/types.js";

/* ── fakes ── */

const info = (id: string, o: { tools?: boolean; vision?: boolean; window?: number } = {}): ModelInfo => ({
  id, displayName: id.toUpperCase(), ...(o.window ? { contextWindow: o.window } : {}), caps: { ...NO_CAPS, tools: o.tools ?? true, vision: o.vision ?? false }, source: "api",
});

type Script = (req: ChatRequest, n: number) => StreamEvent[];
interface Seen {
  model: string;
  req: ChatRequest;
}

const say = (text: string): StreamEvent[] => [{ type: "text_delta", text }, { type: "usage", inputTokens: 1000, outputTokens: 100 }, { type: "finish", reason: "stop" }];
/** Tool calls with their ends (ids must match). */
function toolCalls(...cs: { name: string; args: unknown }[]): StreamEvent[] {
  const out: StreamEvent[] = [];
  for (const c of cs) {
    const id = `t${Math.random().toString(36).slice(2, 10)}`;
    out.push({ type: "tool_call_start", id, name: c.name }, { type: "tool_call_end", id, args: c.args });
  }
  out.push({ type: "usage", inputTokens: 1000, outputTokens: 50 }, { type: "finish", reason: "tool_calls" });
  return out;
}
const fail = (code = "rate_limited"): StreamEvent[] => [{ type: "error", code, message: `${code} from the fake`, retryable: true }];

function fakeProvider(kind: ProviderAdapter["kind"], models: ModelInfo[], scripts: Record<string, Script>, seen: Seen[]): ProviderAdapter {
  const n = new Map<string, number>();
  return {
    kind,
    listModels: async () => models,
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      seen.push({ model: req.model, req: structuredClone({ ...req, signal: undefined }) });
      const k = (n.get(req.model) ?? 0) + 1;
      n.set(req.model, k);
      for (const e of (scripts[req.model] ?? (() => say("ok")))(req, k)) yield e;
    },
  };
}

class FakeServer implements ToolServer {
  readonly label = "Fake";
  readonly kind = "builtin" as const;
  readonly calls: { name: string; args: unknown }[] = [];
  constructor(
    readonly id: string,
    private readonly defs: ToolDef[],
    private readonly answer: (name: string, args: unknown) => ToolOutput = (name) => ({ text: `${name} ran`, isError: false }),
  ) {}
  async start() {}
  async stop() {}
  info() {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready" as const, toolCount: this.defs.length };
  }
  listTools(): ToolDef[] {
    return this.defs;
  }
  async call(name: string, args: unknown, _ctx: CallContext): Promise<ToolOutput> {
    this.calls.push({ name, args });
    return this.answer(name, args);
  }
}

const obj = (props: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: props, ...(required.length ? { required } : {}), additionalProperties: false });
const revitServer = () =>
  new FakeServer("revit", [
    { name: "get_elements", description: "List Revit elements of a category, with their ids, names, levels and parameters.", inputSchema: obj({ category: { type: "string" }, level: { type: "string" } }, ["category"]), risk: "read" },
    { name: "set_parameters", description: "Set parameter values on Revit elements (staged for review).", inputSchema: obj({ ids: { type: "array" }, name: { type: "string" }, value: { type: "string" } }, ["ids", "name", "value"]), risk: "read" },
  ], (name, args) => {
    const a = args as { category?: unknown };
    if (name === "get_elements" && typeof a.category !== "string") return { text: "Invalid input: category: Required", isError: true };
    return { text: `${name}: 12 walls`, isError: false };
  });
const filesServer = (body = (p: string) => `contents of ${p}`) =>
  new FakeServer("files", [
    { name: "read", description: "Read a text file of the project folder.", inputSchema: obj({ path: { type: "string" } }, ["path"]), risk: "read" },
    { name: "list", description: "List the files of a folder of the project.", inputSchema: obj({ folder: { type: "string" } }), risk: "read" },
  ], (_n, args) => {
    const p = String((args as { path?: unknown }).path ?? "");
    return p.startsWith("missing") ? { text: `File not found: ${p}`, isError: true } : { text: body(p), isError: false };
  });
const drawingsServer = () => new FakeServer("drawings", [{ name: "search", description: "Search the drawing sets for a tag, a room or a sheet number.", inputSchema: obj({ query: { type: "string" } }, ["query"]), risk: "read" }]);

const LOCAL = { id: "local", kind: "ollama" as const, label: "Local", credential: "local" as const, baseUrl: "http://127.0.0.1:11434", where: "this-pc" as const };
const CLOUD = { id: "cloud", kind: "openai" as const, label: "Cloud", credential: "env" as const, baseUrl: "https://example.invalid/v1", where: "cloud" as const };
const PRICES: PriceTable = { currency: "USD", prices: [{ accountId: "cloud", model: "mid", inputPerMTok: 1, outputPerMTok: 4 }, { accountId: "cloud", model: "big", inputPerMTok: 10, outputPerMTok: 40 }] };

interface SetupOptions {
  pool?: ModelPoolInput;
  scripts?: Record<string, Script>;
  servers?: ToolServer[];
  smallWindow?: number;
  bigWindow?: number;
  guards?: Partial<GuardSettings>;
  scores?: RouteScore[];
  cloudAllowed?: boolean;
  settings?: Parameters<AutoModelService["set"]>[0];
}

function setup(o: SetupOptions = {}) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const seen: Seen[] = [];
  const scripts = o.scripts ?? {};
  const reg = new ProviderRegistry();
  reg.add(LOCAL, fakeProvider("ollama", [info("small", { window: o.smallWindow ?? 8_000 })], scripts, seen));
  reg.add(CLOUD, fakeProvider("openai", [info("mid", { window: 32_000 }), info("big", { window: o.bigWindow ?? 200_000, vision: true }), info("no-tools", { tools: false, window: 100_000 })], scripts, seen));
  const tools = new ToolHost();
  for (const s of o.servers ?? []) tools.add(s);
  const auto = new AutoModelService({ providers: reg, prices: () => PRICES, evalScores: () => o.scores ?? [] });
  if (o.settings) auto.set(o.settings);
  const pool = ModelPoolSchema.parse(o.pool ?? { models: [{ accountId: "local", model: "small" }, { accountId: "cloud", model: "big" }] });
  const fallback = o.cloudAllowed === false ? new FallbackStore() : undefined;
  if (fallback) fallback.cloudAllowed = false;
  const runner = new Runner(store, bus, reg, tools, undefined, {
    guards: () => ({ ...DEFAULT_GUARDS, ...(o.guards ?? {}) }),
    prices: () => PRICES,
    autoModel: { planner: auto, assistantPool: () => pool },
    ...(fallback ? { fallback: { store: fallback, consents: new ConsentBroker() } } : {}),
  });
  const send = async (text: string, extra: Partial<Parameters<Runner["send"]>[0]> = {}) => {
    const conv = extra.conversationId ? { id: extra.conversationId } : store.createConversation();
    const r = runner.send({ conversationId: conv.id, text, autoModel: true, ...extra });
    await r.done;
    const evs = store.runEvents(r.runId);
    return {
      runId: r.runId,
      conversationId: conv.id,
      evs,
      switches: evs.filter((e) => e.type === "model.switched").map((e) => e.payload as ModelSwitchedPayload),
      answers: evs.filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => e.payload as MessageCreatedPayload),
      end: evs.at(-1)!,
    };
  };
  return { store, bus, reg, runner, auto, seen, send, tools };
}

const learned = (auto: AutoModelService, tag: RouteTag, model: string) => auto.stats().learned.find((r) => r.tag === tag && r.model === model);

/* ── the pick ── */

describe("auto model: the pick", () => {
  it("a short chat goes to the cheapest model; the pick is recorded and the run teaches the router", async () => {
    const { send, auto, seen } = setup({ pool: { models: [{ accountId: "local", model: "small" }, { accountId: "cloud", model: "mid" }, { accountId: "cloud", model: "big" }] } });
    const r = await send("Thanks, that is all");
    expect(r.end.type).toBe("run.finished");
    expect((r.evs.find((e) => e.type === "run.started")!.payload as RunStartedPayload).autoModel).toBe(true);
    expect(r.evs.find((e) => e.type === "run.started")!.to).toMatchObject({ kind: "model", id: "auto", label: "Auto" });
    expect(r.switches).toEqual([expect.objectContaining({ reason: "pick", to: { accountId: "local", model: "small", label: "SMALL" }, tag: "other", escalation: 0 })]);
    expect(seen.map((s) => s.model)).toEqual(["small"]);
    expect(r.answers.at(-1)).toMatchObject({ model: "small", accountId: "local" });
    expect(auto.stats().stats).toMatchObject({ runs: 1, learnedRuns: 1, escalations: 0 });
    expect(learned(auto, "other", "small")).toMatchObject({ ok: 0.5, bad: 0 });
  });

  it("picks the cheapest model the router's scores call good enough for the tag", async () => {
    const target = (model: string, accountId = "cloud") => ({ kind: "native" as const, accountId, model });
    const scores: RouteScore[] = [
      { target: target("small", "local"), tag: "revit", accuracy: 0.5, cases: 4, avgMs: 1, tokensPerCase: 100, errors: 0 },
      { target: target("mid"), tag: "revit", accuracy: 0.9, cases: 4, avgMs: 1, tokensPerCase: 100, errors: 0 },
      { target: target("big"), tag: "revit", accuracy: 1, cases: 4, avgMs: 1, tokensPerCase: 100, errors: 0 },
    ];
    const { send, seen } = setup({ scores, servers: [revitServer()], pool: { models: [{ accountId: "cloud", model: "big" }, { accountId: "cloud", model: "mid" }, { accountId: "local", model: "small" }] } });
    const r = await send("How many walls are on level 2 in Revit?");
    expect(r.switches[0]).toMatchObject({ reason: "pick", to: { model: "mid" }, tag: "revit" });
    expect(r.switches[0]!.detail).toMatch(/cheapest model scored 90 % on revit/);
    expect(seen[0]!.model).toBe("mid");
  });

  it("never picks a model without a needed capability or a window too small for the request", async () => {
    const { send, seen, store } = setup({ pool: { models: [{ accountId: "cloud", model: "no-tools" }, { accountId: "local", model: "small" }, { accountId: "cloud", model: "big" }] }, servers: [filesServer()] });
    // Tools needed: "no-tools" is left out (the heuristic would have liked the cheapest).
    const r = await send("Read the file notes.txt");
    expect(r.switches[0]!.to.model).not.toBe("no-tools");
    // An image: only the model that reads images.
    const img = await send("What is on this sheet?", { images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }] });
    expect(img.switches[0]!.to.model).toBe("big");
    // A long chat: small (8K) cannot hold it.
    const conv = store.createConversation();
    const r1 = await send(`Remember this: ${"words ".repeat(8000)}`, { conversationId: conv.id });
    expect(r1.switches[0]!.to.model).toBe("big");
    expect(seen.some((s) => s.model === "no-tools")).toBe(false);
  });

  it("refuses the message with a clear reason when no pool model can take it", async () => {
    const { send } = setup({ pool: { models: [{ accountId: "local", model: "small" }] } });
    const r = await send("What is on this sheet?", { images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }] });
    expect(r.end).toMatchObject({ type: "run.failed", payload: { code: "bad_request", message: expect.stringMatching(/No model in the Auto pool can take this message \(small: it cannot read images\)/) } });
  });

  it("an empty Assistant pool is refused before the run starts", () => {
    const store = new Store(openDatabase(":memory:"));
    const reg = new ProviderRegistry();
    const auto = new AutoModelService({ providers: reg });
    const runner = new Runner(store, new EventBus(store), reg, undefined, undefined, { autoModel: { planner: auto, assistantPool: () => ModelPoolSchema.parse({}) } });
    expect(() => runner.send({ conversationId: store.createConversation().id, text: "hi", autoModel: true })).toThrow(/Auto has no models yet/);
  });
});

/* ── escalation ── */

describe("auto model: escalation inside a run", () => {
  it("tool calls with invalid input twice move the run up; the conversation goes on there", async () => {
    const { send, seen, auto } = setup({
      servers: [revitServer()],
      scripts: {
        small: () => toolCalls({ name: "revit__get_elements", args: {} }, { name: "revit__get_elements", args: { level: 2 } }),
        big: (req) => (req.messages.at(-1)?.role === "tool" ? say("There are 12 walls.") : toolCalls({ name: "revit__get_elements", args: { category: "Walls" } })),
      },
    });
    const r = await send("Count the walls in Revit");
    expect(r.end.type).toBe("run.finished");
    expect(r.switches.map((s) => [s.reason, s.to.model])).toEqual([["pick", "small"], ["tool_errors", "big"]]);
    expect(r.switches[1]).toMatchObject({ from: { model: "small" }, escalation: 1, detail: "2 tool calls with invalid input" });
    // The stronger model sees the whole conversation, the failed calls included.
    const firstBig = seen.find((s) => s.model === "big")!;
    expect(firstBig.req.messages.filter((m) => m.role === "tool").length).toBe(2);
    expect(r.answers.at(-1)).toMatchObject({ model: "big", text: "There are 12 walls." });
    // The escalation counts against the cheap model, the answer for the strong one.
    expect(learned(auto, "revit", "small")).toMatchObject({ ok: 0, bad: 1 });
    expect(learned(auto, "revit", "big")).toMatchObject({ ok: 0.5, bad: 0 });
    expect(auto.stats().stats.byReason).toEqual({ tool_errors: 1 });
  });

  it("an answer with an invalid t3ui block goes to the stronger model, with a note on what was wrong", async () => {
    const { send, seen } = setup({
      servers: [revitServer()],
      scripts: {
        small: () => say("Here:\n```t3ui\n{kind: elements\n```"),
        big: () => say('Here:\n```t3ui\n{"kind":"steps","items":["Open the view"]}\n```'),
      },
    });
    const r = await send("Thanks");
    expect(r.switches.map((s) => s.reason)).toEqual(["pick", "invalid_output"]);
    expect(r.switches[1]!.detail).toBe("a t3ui block is not valid JSON");
    const last = seen.at(-1)!.req.messages.at(-1)!;
    expect(last).toMatchObject({ role: "user", parts: [{ type: "text", text: expect.stringMatching(/^The last answer was not valid: a t3ui block is not valid JSON/) }] });
    expect(r.answers.at(-1)!.model).toBe("big");
    // JSON the user asked for is checked too.
    const j = setup({ scripts: { small: () => say("Sure, here it is: a=1"), big: () => say('{"a":1}') } });
    const rj = await j.send("Reply with JSON only: the value of a");
    expect(rj.switches.map((s) => s.reason)).toEqual(["pick", "invalid_output"]);
  });

  it("the same tool call again (a loop) moves the run up before the loop guard stops it", async () => {
    const { send } = setup({
      servers: [revitServer()],
      scripts: {
        small: () => toolCalls({ name: "revit__get_elements", args: { category: "Walls" } }),
        big: () => say("12 walls."),
      },
    });
    const r = await send("Count the walls in Revit");
    expect(r.end.type).toBe("run.finished");
    expect(r.switches.map((s) => s.reason)).toEqual(["pick", "loop"]);
  });

  it("turns without progress move the run up", async () => {
    let i = 0;
    const { send } = setup({
      servers: [filesServer()],
      scripts: { small: () => toolCalls({ name: "files__read", args: { path: `missing-${i++}.txt` } }), big: () => say("The file is not there.") },
    });
    const r = await send("Read the notes file");
    expect(r.switches.map((s) => s.reason)).toEqual(["pick", "no_progress"]);
    expect(r.switches[1]!.detail).toBe("3 model turns without a new tool result");
  });

  it("a provider error or rate limit moves the request to the next model instead of failing", async () => {
    const { send } = setup({ scripts: { small: () => fail("rate_limited"), big: () => say("Hello.") } });
    const r = await send("Hi there");
    expect(r.end.type).toBe("run.finished");
    expect(r.switches[1]).toMatchObject({ reason: "provider_error", detail: "rate_limited: rate_limited from the fake" });
  });

  it("stops at the cap of escalations per run", async () => {
    const { send } = setup({
      pool: { models: [{ accountId: "local", model: "small" }, { accountId: "cloud", model: "mid" }, { accountId: "cloud", model: "big" }], maxEscalations: 1 },
      scripts: { small: () => fail(), mid: () => fail("server_error"), big: () => say("never") },
    });
    const r = await send("Hi");
    expect(r.switches.map((s) => s.to.model)).toEqual(["small", "mid"]);
    expect(r.end).toMatchObject({ type: "run.failed", payload: { code: "server_error" } });
  });

  it("never switches into a request the run's cost budget cannot pay for", async () => {
    const { send, seen } = setup({ guards: { budgetCost: 0.000001 }, scripts: { small: () => fail(), big: () => say("expensive") } });
    const r = await send("Hi");
    expect(r.end).toMatchObject({ type: "run.failed", payload: { code: "budget", message: expect.stringMatching(/^Stopped: moving to BIG \(rate_limited: .*\) would go over the run's cost budget/) } });
    expect(seen.map((s) => s.model)).toEqual(["small"]);
  });

  it("respects the IT policy: no escalation from this PC to the cloud when cloud fallback is off", async () => {
    const { send, seen } = setup({ cloudAllowed: false, scripts: { small: () => fail(), big: () => say("cloud") } });
    const r = await send("Hi");
    expect(r.switches.map((s) => s.reason)).toEqual(["pick"]);
    expect(r.end).toMatchObject({ type: "run.failed", payload: { code: "rate_limited" } });
    expect(seen.map((s) => s.model)).toEqual(["small"]);
  });

  it("a switch to a model with a smaller window carries a short summary, not the whole history", async () => {
    const { send, seen, store, bus } = setup({
      smallWindow: 128_000, bigWindow: 16_000,
      settings: { savers: { compactAtTokens: 0 } },
      scripts: { small: () => fail(), big: () => say("Done.") },
    });
    const conv = store.createConversation();
    // An earlier chat of about 30 000 tokens.
    for (let i = 0; i < 10; i++) {
      bus.publish<MessageCreatedPayload>({ conversationId: conv.id, type: "message.created", from: { kind: "user", id: "user" }, payload: { messageId: `u${i}`, role: "user", text: `Question ${i}: ${"q".repeat(6000)}` } });
      bus.publish<MessageCreatedPayload>({ conversationId: conv.id, type: "message.created", from: { kind: "model", id: "x" }, payload: { messageId: `a${i}`, role: "assistant", text: `Answer ${i}: ${"a".repeat(6000)}` } });
    }
    const r = await send("Thanks", { conversationId: conv.id });
    expect(r.end.type).toBe("run.finished");
    const sw = r.switches[1]!;
    expect(sw).toMatchObject({ reason: "provider_error", to: { model: "big" } });
    expect(sw.summarised!.tokensBefore).toBeGreaterThan(30_000);
    expect(sw.summarised!.tokensAfter).toBeLessThan(16_000 * 0.7);
    const sent = seen.find((s) => s.model === "big")!.req.messages;
    expect(estimateMessages(sent)).toBeLessThan(16_000 * 0.7);
    expect(sent.some((m) => m.parts.some((p) => p.type === "text" && p.text.startsWith(SUMMARY_HEADER)))).toBe(true);
    // The new question is there whole.
    expect(sent.at(-1)).toMatchObject({ role: "user", parts: [{ type: "text", text: "Thanks" }] });
    // The small model got the whole history.
    expect(estimateMessages(seen.find((s) => s.model === "small")!.req.messages)).toBeGreaterThan(30_000);
  });
});

/* ── token savers ── */

describe("auto model: token savers (measured)", () => {
  it("offers only the tag's tools, with an escape that offers the rest", async () => {
    const { send, seen, auto } = setup({
      pool: { models: [{ accountId: "cloud", model: "mid" }] },
      servers: [revitServer(), filesServer(), drawingsServer()],
      scripts: { mid: (_req, n) => (n === 1 ? toolCalls({ name: MORE_TOOLS_TOOL, args: { reason: "I need to read a file" } }) : say("ok")) },
    });
    const r = await send("Set the Mark of the walls in Revit");
    expect(r.end.type).toBe("run.finished");
    const first = seen[0]!.req.tools!.map((t) => t.name);
    expect(first).toEqual(["revit__get_elements", "revit__set_parameters", MORE_TOOLS_TOOL]);
    const second = seen[1]!.req.tools!.map((t) => t.name);
    expect(second).toEqual(["revit__get_elements", "revit__set_parameters", "files__read", "files__list", "drawings__search"]);
    // The escape is a tool call of the run like any other.
    expect(r.evs.find((e) => e.type === "tool.call")!.payload).toMatchObject({ server: "harness", name: "more_tools" });
    const saved = auto.stats().stats.saved.tools;
    const all = estimateToolSpecs(seen[1]!.req.tools!);
    const offered = estimateToolSpecs(seen[0]!.req.tools!);
    expect(saved).toBe(all - offered);
    expect(saved).toBeGreaterThan(0);
    console.log(`[measured] tool narrowing (fake servers, tag revit): ${all} → ${offered} tool tokens per request (−${Math.round((100 * saved) / all)} %)`);
  });

  it("a short chat is sent with only the escape tool, not every tool definition", async () => {
    const { send, seen } = setup({ servers: [revitServer(), filesServer()] });
    await send("Thanks!");
    expect(seen[0]!.req.tools!.map((t) => t.name)).toEqual([MORE_TOOLS_TOOL]);
  });

  it("cuts long tool results with a pointer; the model reads on with harness__read_result", async () => {
    const body = "line of a long schedule\n".repeat(1000); // 24 000 characters
    let callId = "";
    const { send, seen, auto } = setup({
      pool: { models: [{ accountId: "cloud", model: "mid" }] },
      servers: [filesServer(() => body)],
      scripts: {
        mid: (req, n) => {
          if (n === 1) {
            const ev = toolCalls({ name: "files__read", args: { path: "schedule.txt" } });
            callId = (ev[0] as { id: string }).id;
            return ev;
          }
          if (n === 2) return toolCalls({ name: READ_RESULT_TOOL, args: { callId, offset: 6000 } });
          return say("Read it.");
        },
      },
    });
    const r = await send("Read the file schedule.txt");
    expect(r.end.type).toBe("run.finished");
    const toolText = (req: ChatRequest, id: string) => req.messages.flatMap((m) => m.parts).flatMap((p) => (p.type === "tool_result" && p.callId === id ? [p.content.map((c) => (c.type === "text" ? c.text : "")).join("")] : []))[0] ?? "";
    const cut = toolText(seen[1]!.req, callId);
    expect(cut.length).toBeLessThan(6200);
    expect(cut).toContain(`cut at 6000 of 24000 characters. For more, call ${READ_RESULT_TOOL} with {"callId":"${callId}","offset":6000}`);
    const more = seen[2]!.req.messages.at(-1)!.parts[0] as { type: "tool_result"; content: { text: string }[] };
    expect(more.content[0]!.text.startsWith(body.slice(6000, 6100))).toBe(true);
    expect(auto.stats().stats.saved.trim).toBeGreaterThanOrEqual(Math.ceil(18_000 / 4));
    console.log(`[measured] result trimming: a 24 000-character tool result sent as ${cut.length} characters (−${Math.round((100 * (24000 - cut.length)) / 24000)} %, ${auto.stats().stats.saved.trim} tokens saved over the run)`);
  });

  it("summarises older turns past the threshold, and keeps the same summary while the request fits", async () => {
    const { send, seen, store, bus, auto } = setup({
      pool: { models: [{ accountId: "cloud", model: "mid" }] },
      servers: [filesServer()],
      settings: { savers: { compactAtTokens: 4000, keepRecent: 2 } },
      scripts: { mid: (_req, n) => (n < 3 ? toolCalls({ name: "files__read", args: { path: `f${n}.txt` } }) : say("Done.")) },
    });
    const conv = store.createConversation();
    for (let i = 0; i < 6; i++) {
      bus.publish<MessageCreatedPayload>({ conversationId: conv.id, type: "message.created", from: { kind: "user", id: "user" }, payload: { messageId: `u${i}`, role: "user", text: `Earlier question ${i}: ${"q".repeat(4000)}` } });
      bus.publish<MessageCreatedPayload>({ conversationId: conv.id, type: "message.created", from: { kind: "model", id: "x" }, payload: { messageId: `a${i}`, role: "assistant", text: `Earlier answer ${i}: ${"a".repeat(4000)}` } });
    }
    const r = await send("Read the files f1 and f2", { conversationId: conv.id });
    expect(r.end.type).toBe("run.finished");
    const [a, b] = [seen[0]!.req.messages, seen[1]!.req.messages];
    expect(a[0]!.parts[0]).toMatchObject({ type: "text", text: expect.stringContaining(SUMMARY_HEADER) });
    expect(estimateMessages(a)).toBeLessThan(4000);
    // The next turn starts with the same summary: the request prefix (and a provider's prompt cache) holds.
    expect(b.slice(0, a.length)).toEqual(a);
    const saved = auto.stats().stats.saved.compact;
    expect(saved).toBeGreaterThan(10_000);
    console.log(`[measured] compaction: about ${estimateMessages(a) + saved / 3} → ${estimateMessages(a)} tokens on the first request; ${saved} tokens left out over 3 requests`);
  });

  it("narrowing on the real built-in tools: tool tokens per request by tag", async () => {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents: new AgentRegistry() });
    const all = core.tools.specs();
    const full = estimateToolSpecs(all);
    const rows: string[] = [];
    const texts: Record<RouteTag, string> = { naming: "Check the naming rule of these views", revit: "List the walls on level 2 in Revit", search: "Where is door D-104?", sheets: "Which sheets are in the drawing set?", files: "What is the minimum thickness in the spec?", knowledge: "What does the fire code say?", other: "Thanks!" };
    for (const tag of ROUTE_TAGS) {
      const p = profileTask({ text: texts[tag], toolsAvailable: true, promptTokens: 1000, ...(tag === "knowledge" ? { grounded: true } : {}) });
      expect(p.tag).toBe(tag);
      const n = narrowTools(all, p);
      const offered = n ? estimateToolSpecs([...n, MORE_TOOLS_SPEC]) : full;
      rows.push(`${tag}: ${full} → ${offered} (−${Math.round((100 * (full - offered)) / full)} %)`);
      if (tag === "knowledge" || tag === "other") expect(offered).toBeLessThan(full / 2);
    }
    console.log(`[measured] built-in tools, ${all.length} tools, tool tokens per request by tag: ${rows.join("; ")}`);
  });
});

/* ── learning ── */

describe("auto model: learning from real runs", () => {
  it("escalations count against the cheap model, so the next message of that tag starts higher", async () => {
    const { send, seen } = setup({
      servers: [revitServer()],
      scripts: { small: () => toolCalls({ name: "revit__get_elements", args: {} }, { name: "revit__get_elements", args: {} }), big: () => say("12.") },
    });
    await send("Count the walls in Revit");
    await send("Count the doors in Revit");
    seen.length = 0;
    // Two escalations away from small on "revit": its learned score is 0, under the floor.
    const r = await send("Count the windows in Revit");
    expect(r.switches[0]).toMatchObject({ reason: "pick", to: { model: "big" } });
    expect(seen[0]!.model).toBe("big");
    // Other tags are not affected.
    const o = await send("Thanks");
    expect(o.switches[0]!.to.model).toBe("small");
  });

  it("thumbs up and down teach the scores, can be changed, and decay with time", () => {
    let now = Date.parse("2026-11-30T00:00:00Z");
    const reg = new ProviderRegistry();
    const auto = new AutoModelService({ providers: reg, now: () => now });
    const report = (runId: string) => ({ runId, auto: true, tag: "files" as const, accountId: "cloud", model: "mid", escalatedFrom: [], ok: true, tokensIn: 10, tokensOut: 1, saved: { tools: 0, trim: 0, compact: 0 } });
    auto.record(report("r1"));
    expect(learned(auto, "files", "mid")).toMatchObject({ ok: 0.5, bad: 0 });
    expect(auto.feedback("r1", "down")).toBe(true);
    expect(learned(auto, "files", "mid")).toMatchObject({ ok: 0.5, bad: 1 });
    // Changing the vote takes the old one back.
    auto.feedback("r1", "up");
    expect(learned(auto, "files", "mid")).toMatchObject({ ok: 1.5, bad: 0 });
    auto.feedback("r1", null);
    expect(learned(auto, "files", "mid")).toMatchObject({ ok: 0.5, bad: 0 });
    expect(auto.feedback("unknown", "up")).toBe(false);
    // A Fixed run's answer can be rated too; it counts as a learned run then.
    auto.record({ ...report("r2"), auto: false });
    expect(auto.stats().stats.learnedRuns).toBe(1);
    auto.feedback("r2", "up");
    expect(auto.stats().stats.learnedRuns).toBe(2);
    expect(learned(auto, "files", "mid")).toMatchObject({ ok: 1.5 });
    // Half of it is left after one half-life (14 days by default).
    now += 14 * 86_400_000;
    expect(learned(auto, "files", "mid")).toMatchObject({ ok: 0.75 });
    expect(learned(auto, "files", "mid")!.score).toBeUndefined(); // under two outcomes: not used yet
  });
});

/* ── presets ── */

const preset = (patch: Partial<AgentPresetInput> = {}): AgentPreset => {
  const p = AgentPresetSchema.parse({ id: "preset-reviewer", name: "Reviewer", ...patch });
  return { ...p, id: p.id! };
};

describe("auto model: agent presets", () => {
  it("an Auto preset picks from its own pool and keeps its own reasoning level", async () => {
    const { store, reg, runner, auto, seen, tools } = setup({ scripts: { small: () => say("from small") } });
    const p = preset({ modelMode: "auto", reasoning: "low", pool: { models: [{ accountId: "cloud", model: "mid" }, { accountId: "local", model: "small" }] } });
    const agent = new PresetAgent(p, { providers: reg, tools: () => tools.specs(), planner: auto });
    runner.agents.add(agent);
    expect(agent.descriptor).toMatchObject({ description: "Auto · 2 models", status: "ready", caps: { choosesModel: false } });
    expect(agent.fixedModel).toBeUndefined();
    const c = store.createConversation();
    const run = runner.send({ conversationId: c.id, agentId: p.id, text: "Thanks", reasoning: "high" });
    await run.done;
    const evs = store.runEvents(run.runId);
    expect((evs.find((e) => e.type === "run.started")!.payload as RunStartedPayload).autoModel).toBe(true);
    expect(evs.find((e) => e.type === "model.switched")!.payload).toMatchObject({ reason: "pick", to: { model: "small" } });
    expect(seen.at(-1)).toMatchObject({ model: "small", req: { reasoning: "low" } });
  });

  it("a Fixed preset (and a preset saved before Auto) works as before: its model, all its tools, no switch", async () => {
    const { store, reg, runner, auto, seen, tools } = setup({ servers: [revitServer()], scripts: { mid: () => say("fixed") } });
    for (const p of [preset({ id: "preset-old", accountId: "cloud", model: "mid" }), preset({ id: "preset-fixed", modelMode: "fixed", accountId: "cloud", model: "mid" })]) {
      runner.agents.add(new PresetAgent(p, { providers: reg, tools: () => tools.specs(), planner: auto }));
      const c = store.createConversation();
      const run = runner.send({ conversationId: c.id, agentId: p.id, text: "List the walls in Revit" });
      await run.done;
      const evs = store.runEvents(run.runId);
      expect(evs.some((e) => e.type === "model.switched")).toBe(false);
      expect(evs.find((e) => e.type === "run.started")!.payload).toMatchObject({ agentId: p.id, accountId: "cloud", model: "mid" });
      expect((evs.find((e) => e.type === "run.started")!.payload as RunStartedPayload).autoModel).toBeUndefined();
      expect(seen.at(-1)!.req.tools!.map((t) => t.name)).toEqual(["revit__get_elements", "revit__set_parameters"]);
    }
    // Fixed runs do not count as Auto runs.
    expect(auto.stats().stats.runs).toBe(0);
  });

  it("the Assistant with one picked model works as before", async () => {
    const { store, runner, seen } = setup({ servers: [revitServer()], scripts: { mid: () => say("fixed") } });
    const c = store.createConversation();
    const run = runner.send({ conversationId: c.id, text: "List the walls in Revit", accountId: "cloud", model: "mid" });
    await run.done;
    expect(store.runEvents(run.runId).some((e) => e.type === "model.switched")).toBe(false);
    expect(seen[0]!.req.tools!.map((t) => t.name)).toEqual(["revit__get_elements", "revit__set_parameters"]);
  });
});

/* ── RPCs ── */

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
        return (m as { result: unknown }).result as Record<string, unknown>;
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("timeout");
  };
  return { ready: new Promise<void>((r) => ws.on("open", () => r())), call, close: () => ws.close() };
}

describe("auto model: RPCs", () => {
  it("the Assistant's pool, Auto chats, votes and stats; UI token only", async () => {
    const seen: Seen[] = [];
    const providers = new ProviderRegistry();
    providers.add(LOCAL, fakeProvider("ollama", [info("small", { window: 64_000 })], { small: () => say("hi from small") }, seen));
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents: new AgentRegistry(), tools: new ToolHost() });
    const ui = connect(core.server.port, "ui-token");
    await ui.ready;
    const conv = (await ui.call("conversation.create", {})) as { id: string };
    await expect(ui.call("chat.send", { clientRequestId: "auto-key-1", conversationId: conv.id, text: "Hi", autoModel: true })).rejects.toThrow(/Auto has no models yet/);
    await expect(ui.call("autoModel.set", { settings: { assistant: { models: [{ accountId: "nope", model: "x" }] } } })).rejects.toThrow(/Unknown provider account: nope/);
    const set = await ui.call("autoModel.set", { settings: { assistant: { models: [{ accountId: "local", model: "small" }] } } });
    expect(set).toMatchObject({ assistant: { models: [{ accountId: "local", model: "small" }], qualityFloor: 0.8 } });
    expect(await ui.call("autoModel.get")).toMatchObject({ assistant: { models: [{ model: "small" }] } });
    const sent = (await ui.call("chat.send", { clientRequestId: "auto-key-2", conversationId: conv.id, text: "Hi", autoModel: true })) as { runId: string };
    for (let i = 0; i < 200 && core.runner.activeRuns().length; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 30));
    expect(seen.map((s) => s.model)).toEqual(["small"]);
    expect(await ui.call("autoModel.feedback", { runId: sent.runId, vote: "down" })).toEqual({ ok: true, vote: "down" });
    await expect(ui.call("autoModel.feedback", { runId: "run_unknown", vote: "up" })).rejects.toThrow(/not known to Auto/);
    const stats = (await ui.call("autoModel.stats")) as { stats: { runs: number; learnedRuns: number }; learned: { tag: string; model: string; ok: number; bad: number }[] };
    expect(stats.stats).toMatchObject({ runs: 1, learnedRuns: 1 });
    expect(stats.learned).toEqual([expect.objectContaining({ tag: "other", model: "small", ok: 0.5, bad: 1 })]);
    // The CLI token cannot reach any of it.
    const cli = connect(core.server.port, "cli-token");
    await cli.ready;
    await expect(cli.call("autoModel.get")).rejects.toThrow();
    await expect(cli.call("autoModel.feedback", { runId: sent.runId, vote: "up" })).rejects.toThrow();
    ui.close();
    cli.close();
  });

  it("an Auto preset is saved with its pool; unknown pool accounts are refused", async () => {
    const providers = new ProviderRegistry();
    providers.add(LOCAL, fakeProvider("ollama", [info("small")], {}, []));
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents: new AgentRegistry(), tools: new ToolHost() });
    const ui = connect(core.server.port, "ui-token");
    await ui.ready;
    await expect(ui.call("agentPresets.save", { preset: { name: "Cheap", modelMode: "auto", pool: { models: [{ accountId: "nope", model: "x" }] } } })).rejects.toThrow(/Unknown provider account: nope/);
    await expect(ui.call("agentPresets.save", { preset: { name: "Cheap", modelMode: "auto", pool: { models: [] } } })).rejects.toThrow(/at least one model/);
    const r = (await ui.call("agentPresets.save", { preset: { name: "Cheap", modelMode: "auto", pool: { models: [{ accountId: "local", model: "small" }] } } })) as { preset: AgentPreset; agent: { description: string } };
    expect(r.preset).toMatchObject({ id: "preset-cheap", modelMode: "auto", pool: { models: [{ model: "small" }] } });
    expect(r.agent.description).toBe("Auto · 1 model");
    ui.close();
  });
});

/* ── provider prompt caching ── */

describe("provider prompt caching", () => {
  it("Anthropic requests ask for automatic prompt caching (not on Vertex)", async () => {
    const client = { models: { retrieve: async () => { throw new Error("offline"); } } } as unknown as ConstructorParameters<typeof AnthropicAdapter>[0] extends infer O ? O extends { client?: infer C } ? C : never : never;
    const req = { model: "any-model", messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "hi" }] }] };
    expect(await new AnthropicAdapter({ client }).buildParams(req, false)).toMatchObject({ cache_control: { type: "ephemeral" } });
    expect(await new AnthropicAdapter({ client, messagesOnly: true }).buildParams(req, false)).not.toHaveProperty("cache_control");
    expect(await new AnthropicAdapter({ client, promptCache: false }).buildParams(req, false)).not.toHaveProperty("cache_control");
  });
});

