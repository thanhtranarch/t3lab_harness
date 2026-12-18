/**
 * LM08 "Local first": the one-click pool, the consent check on the cascade to the cloud, the
 * project's "local only" switch and the "too slow" trigger. Fake providers with their own model
 * lists: no real model id is named.
 */
import {
  DEFAULT_GUARDS, NO_CAPS, localFirstPool, isLocalFirstPool,
  type ChatRequest, type ConsentRequestedPayload, type MessageCreatedPayload, type ModelInfo, type ModelPoolInput, type ModelSwitchedPayload, type PriceTable, type ProviderAdapter, type StreamEvent,
  ModelPoolSchema,
} from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AutoModelService } from "../src/agents/autoModel.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ConsentBroker, FallbackStore } from "../src/providers/fallback.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

const info = (id: string, tools = true): ModelInfo => ({ id, displayName: id.toUpperCase(), contextWindow: 32_000, caps: { ...NO_CAPS, tools }, source: "api" });
const say = (text: string): StreamEvent[] => [{ type: "text_delta", text }, { type: "usage", inputTokens: 100, outputTokens: 10 }, { type: "finish", reason: "stop" }];
const fail = (): StreamEvent[] => [{ type: "error", code: "server_error", message: "down", retryable: true }];
type Script = (req: ChatRequest) => StreamEvent[] | "hang";

function fake(kind: ProviderAdapter["kind"], models: ModelInfo[], scripts: Record<string, Script>, seen: string[]): ProviderAdapter {
  return {
    kind,
    listModels: async () => models,
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      seen.push(req.model);
      const r = (scripts[req.model] ?? (() => say("ok")))(req);
      if (r === "hang") {
        // A model that is still loading: nothing until the request is stopped.
        await new Promise<void>((resolve) => req.signal?.addEventListener("abort", () => resolve(), { once: true }));
        return;
      }
      for (const e of r) yield e;
    },
  };
}

const LOCAL = { id: "local", kind: "ollama" as const, label: "Local", credential: "local" as const, baseUrl: "http://127.0.0.1:11434", where: "this-pc" as const };
const CLOUD = { id: "cloud", kind: "openai" as const, label: "Cloud", credential: "env" as const, baseUrl: "https://example.invalid/v1", where: "cloud" as const };
const PRICES: PriceTable = { currency: "USD", prices: [{ accountId: "cloud", model: "mid", inputPerMTok: 1, outputPerMTok: 4 }, { accountId: "cloud", model: "big", inputPerMTok: 10, outputPerMTok: 40 }, { accountId: "cloud", model: "cheap", inputPerMTok: 0.1, outputPerMTok: 0.4 }] };

function setup(o: { scripts?: Record<string, Script>; pool?: ModelPoolInput; slowMs?: number; answer?: "allow_chat" | "deny" } = {}) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const seen: string[] = [];
  const reg = new ProviderRegistry();
  reg.add(LOCAL, fake("ollama", [info("small"), info("embed-only", false)], o.scripts ?? {}, seen));
  reg.add(CLOUD, fake("openai", [info("mid"), info("big"), info("cheap"), info("no-tools", false)], o.scripts ?? {}, seen));
  const auto = new AutoModelService({ providers: reg, prices: () => PRICES });
  const pool = ModelPoolSchema.parse(o.pool ?? { models: [{ accountId: "local", model: "small" }, { accountId: "cloud", model: "big" }] });
  const fallback = new FallbackStore(join(mkdtempSync(join(tmpdir(), "t3-lf-")), "fallback.json"));
  const consents = new ConsentBroker();
  const cards: ConsentRequestedPayload[] = [];
  // The person at the PC answers each card (no permission engine: the card is always asked).
  bus.subscribeAll((e) => {
    if (e.type !== "consent.requested") return;
    const p = e.payload as ConsentRequestedPayload;
    cards.push(p);
    setTimeout(() => consents.respond(p.consentId, o.answer ?? "deny"), 5);
  });
  const runner = new Runner(store, bus, reg, new ToolHost(), undefined, {
    guards: () => ({ ...DEFAULT_GUARDS }),
    prices: () => PRICES,
    autoModel: { planner: auto, assistantPool: () => pool },
    fallback: { store: fallback, consents },
    ...(o.slowMs ? { slowFirstTokenMs: () => o.slowMs! } : {}),
  });
  const send = async (text: string, extra: { projectId?: string; autoModel?: boolean; accountId?: string; model?: string } = {}) => {
    const conv = store.createConversation("Chat", extra.projectId ?? null);
    const r = runner.send({ conversationId: conv.id, text, autoModel: extra.autoModel ?? true, ...(extra.accountId ? { accountId: extra.accountId, model: extra.model } : {}) });
    await r.done;
    const evs = store.runEvents(r.runId);
    return {
      evs,
      switches: evs.filter((e) => e.type === "model.switched").map((e) => e.payload as ModelSwitchedPayload),
      answers: evs.filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => e.payload as MessageCreatedPayload),
      end: evs.at(-1)!,
    };
  };
  return { store, auto, fallback, seen, send, cards };
}

describe("Local first preset (LM08)", () => {
  it("builds the pool from the live lists: local tool models first, then the cheapest and the strongest priced cloud model", async () => {
    const { auto } = setup();
    const s = await auto.localFirst();
    expect(s.assistant.models).toEqual([{ accountId: "local", model: "small" }, { accountId: "cloud", model: "cheap" }, { accountId: "cloud", model: "big" }]);
    expect(s.assistant.require.tools).toBe(true);
    expect(auto.settings().assistant.models).toHaveLength(3);
    expect(isLocalFirstPool(s.assistant, (id) => id === "local")).toBe(true);
    // Without prices a cloud account gives its first tool model; without a local tool model there is no preset.
    expect(localFirstPool([{ accountId: "c", local: false, models: [info("x", false), info("y")] }], ModelPoolSchema.parse({})).models).toEqual([{ accountId: "c", model: "y" }]);
    const none = new AutoModelService({ providers: (() => { const r = new ProviderRegistry(); r.add(CLOUD, fake("openai", [info("big")], {}, [])); return r; })() });
    await expect(none.localFirst()).rejects.toThrow(/No local model/);
  });
});

describe("the cascade to the cloud asks first (LM08)", () => {
  it("a local model that fails moves to the cloud only after consent; a denied card keeps the chat on this PC", async () => {
    const denied = setup({ scripts: { small: fail, big: () => say("from the cloud") }, answer: "deny" });
    const r = await denied.send("Hi there");
    expect(denied.cards).toHaveLength(1);
    expect(denied.cards[0]).toMatchObject({ kind: "cloud_fallback", from: { accountId: "local" }, to: { accountId: "cloud", model: "big" } });
    expect(denied.seen).toEqual(["small"]);
    expect(r.end.type).toBe("run.failed");

    const allowed = setup({ scripts: { small: fail, big: () => say("from the cloud") }, answer: "allow_chat" });
    const r2 = await allowed.send("Hi there");
    expect(allowed.cards).toHaveLength(1);
    expect(allowed.seen).toEqual(["small", "big"]);
    expect(r2.answers.at(-1)).toMatchObject({ text: "from the cloud", accountId: "cloud" });
  });
});

describe("a local-only project (LM08)", () => {
  it("never leaves this PC: no card, no cloud pick, a cloud model picked by hand is refused; the switch is kept", async () => {
    const t = setup({ scripts: { small: fail, big: () => say("cloud") }, answer: "allow_chat", pool: { models: [{ accountId: "cloud", model: "mid" }, { accountId: "local", model: "small" }, { accountId: "cloud", model: "big" }] } });
    const p = t.store.createProject("Tower A");
    t.fallback.setLocalOnly(p.id, true);
    const r = await t.send("Hi there", { projectId: p.id });
    expect(r.switches[0]).toMatchObject({ reason: "pick", to: { accountId: "local" } });
    expect(t.cards).toHaveLength(0);
    expect(t.seen).toEqual(["small"]);
    expect(r.end.type).toBe("run.failed");

    const fixed = await t.send("Hi", { projectId: p.id, autoModel: false, accountId: "cloud", model: "big" });
    expect(fixed.end).toMatchObject({ type: "run.failed", payload: { message: expect.stringMatching(/local only/) } });
    expect(t.seen).toEqual(["small"]);

    // Another project is not affected; the switch is saved in fallback.json.
    const other = await t.send("Hi", { autoModel: false, accountId: "cloud", model: "big" });
    expect(other.end.type).toBe("run.finished");
    expect(t.fallback.get().localOnly).toEqual([p.id]);
    t.fallback.setLocalOnly(p.id, false);
    expect(t.fallback.isLocalOnly(p.id)).toBe(false);
  });

  it("Auto with no local model in the pool says so", async () => {
    const t = setup({ pool: { models: [{ accountId: "cloud", model: "big" }] } });
    const p = t.store.createProject("Tower B");
    t.fallback.setLocalOnly(p.id, true);
    const r = await t.send("Hi", { projectId: p.id });
    expect(r.end).toMatchObject({ type: "run.failed", payload: { message: expect.stringMatching(/local only, and the Auto pool has no model on this PC/) } });
    expect(t.seen).toEqual([]);
  });
});

describe("too slow (LM08)", () => {
  it("a local model that sends nothing in time is left for the next model, after consent", async () => {
    const t = setup({ scripts: { small: () => "hang", big: () => say("quick") }, slowMs: 60, answer: "allow_chat" });
    const r = await t.send("Hi there");
    expect(r.switches.map((s) => s.reason)).toEqual(["pick", "too_slow"]);
    expect(r.switches[1]!.detail).toMatch(/no answer from SMALL after 0.1 s/);
    expect(t.cards).toHaveLength(1);
    expect(r.answers.at(-1)).toMatchObject({ text: "quick", accountId: "cloud" });
    // Too slow is the PC's fault, not the model's: the learning tally of the local model is not lowered.
    expect(t.auto.stats().learned.find((x) => x.model === "small")?.bad ?? 0).toBe(0);
  });

  it("stops with a clear message when the cloud is refused", async () => {
    const t = setup({ scripts: { small: () => "hang", big: () => say("quick") }, slowMs: 60, answer: "deny" });
    const r = await t.send("Hi there");
    expect(r.end).toMatchObject({ type: "run.failed", payload: { code: "too_slow", message: expect.stringMatching(/sent nothing for 0.1 s/) } });
    expect(t.seen).toEqual(["small"]);
  });
});
