import { DEFAULT_GUARDS, type EvalCaseResult, type ProviderAdapter, type RunFailedPayload, type StreamEvent } from "@t3lab/protocol";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { EVAL_CASES } from "../src/improve/cases.js";
import { Runner } from "../src/orchestrator/runner.js";
import { PriceStore } from "../src/pricing/store.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { RouterService } from "../src/routing/service.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

/** A model that calls files.list forever, 100k input + 1k output tokens per turn. */
const looping: ProviderAdapter = {
  kind: "mock",
  listModels: async () => [],
  healthCheck: async () => ({ ok: true }),
  async *chat() {
    const id = `t${Math.random()}`;
    yield { type: "tool_call_start", id, name: "files__list" } as StreamEvent;
    yield { type: "tool_call_end", id, args: { path: "." } } as StreamEvent;
    yield { type: "usage", inputTokens: 100_000, outputTokens: 1_000 } as StreamEvent;
    yield { type: "finish", reason: "tool_calls" } as StreamEvent;
  },
};

describe("model prices", () => {
  it("a broken prices.json does not stop the start: it reports the error and uses no prices", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-prices-")), "prices.json");
    writeFileSync(file, '{"currency": "USD", "prices": [');
    const s = new PriceStore(file);
    expect(() => s.load()).not.toThrow();
    expect(s.loadError).toMatch(/not valid JSON/);
    expect(s.get().prices).toEqual([]);
    // Saving again writes a good file and clears the error on the next load.
    s.set({ currency: "USD", prices: [{ accountId: "a", model: "m", inputPerMTok: 1, outputPerMTok: 2 }] });
    const again = new PriceStore(file);
    again.load();
    expect(again.loadError).toBeUndefined();
    expect(again.get().prices).toHaveLength(1);
  });

  it("keeps one price per model and survives a restart", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-prices-")), "prices.json");
    const s = new PriceStore(file);
    s.set({ currency: "USD", prices: [{ accountId: "a", model: "m", inputPerMTok: 1, outputPerMTok: 2 }, { accountId: "a", model: "m", inputPerMTok: 3, outputPerMTok: 15 }] });
    const again = new PriceStore(file);
    again.load();
    expect(again.get().prices).toEqual([{ accountId: "a", model: "m", inputPerMTok: 3, outputPerMTok: 15 }]);
    expect(JSON.parse(readFileSync(file, "utf8")).currency).toBe("USD");
    expect(() => s.set({ currency: "dollars" })).toThrow();
  });

  it("stops a run when its estimated cost passes the cost budget", async () => {
    const store = new Store(openDatabase(":memory:"));
    const reg = new ProviderRegistry();
    reg.add({ id: "cloud", kind: "mock", label: "Cloud", credential: "none", where: "cloud" }, looping);
    const tools = new ToolHost();
    tools.add(new FilesServer());
    const prices = { currency: "USD", prices: [{ accountId: "cloud", model: "m", inputPerMTok: 3, outputPerMTok: 15 }] };
    // Each turn costs 0.3 + 0.015 = $0.315; the budget allows one turn, not two.
    const runner = new Runner(store, new EventBus(store), reg, tools, new PermissionEngine(), { guards: () => ({ ...DEFAULT_GUARDS, toolLoop: false, budgetCost: 0.5 }), prices: () => prices, maxSteps: 10 });
    const conv = store.createConversation("t", store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-p-"))).id);
    await runner.send({ conversationId: conv.id, accountId: "cloud", model: "m", text: "list" }).done;
    const end = store.events(conv.id).at(-1)!;
    expect(end.type).toBe("run.failed");
    expect(end.payload as RunFailedPayload).toMatchObject({ code: "budget", message: expect.stringMatching(/cost about \$0\.63.*budget of \$0\.5/) });
  });

  it("the router ranks priced cloud targets by cost per case", async () => {
    const reg = new ProviderRegistry();
    reg.add({ id: "cloud", kind: "mock", label: "Cloud", credential: "none", where: "cloud" }, new MockAdapter());
    const prices = { currency: "USD", prices: [{ accountId: "cloud", model: "cheap", inputPerMTok: 0.1, outputPerMTok: 0.4 }, { accountId: "cloud", model: "dear", inputPerMTok: 3, outputPerMTok: 15 }] };
    const run = async (c: (typeof EVAL_CASES)[number]): Promise<EvalCaseResult> => ({ caseId: c.id, score: 1, checks: [], durationMs: 10, tokensIn: 1000, tokensOut: 100, toolCalls: 1, steps: 1, answer: "" });
    const r = new RouterService({ providers: reg, runCase: run as never, prices: () => prices });
    const ev = r.evaluate([{ kind: "native", accountId: "cloud", model: "dear" }, { kind: "native", accountId: "cloud", model: "cheap" }]);
    await r.idle();
    const done = r.eval(ev.id);
    expect(done.scores.find((s) => s.tag === "sheets" && s.target.kind === "native" && s.target.model === "dear")?.costPerCase).toBeCloseTo(0.0045, 6);
    expect(done.proposal?.routes.sheets).toMatchObject({ model: "cheap" });
  });
});
