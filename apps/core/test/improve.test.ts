import type { AgentProfile, ChatRequest, EvalSummary, ModelInfo, ProviderAdapter, StreamEvent } from "@t3lab/protocol";
import { NO_CAPS } from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { limitToolResults, withInstructions } from "../src/agents/native.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { EVAL_CASES } from "../src/improve/cases.js";
import { runCase, runChecks, summarize } from "../src/improve/evals.js";
import { parseModelCandidates, pickBest, searchCandidates, TACTICS } from "../src/improve/optimizer.js";
import { ProfileStore } from "../src/improve/profiles.js";
import { ImproveService } from "../src/improve/service.js";
import { Runner } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";

const textOf = (req: ChatRequest, role: string) => req.messages.filter((m) => m.role === role).flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : []))).join("\n");

/**
 * A model that answers sheet questions well only when told to call drawings.sheets
 * first, and is slower and wordier with more reasoning. Enough to see the optimizer work.
 */
class TunableModel implements ProviderAdapter {
  readonly kind = "mock" as const;
  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "tunable", displayName: "Tunable", caps: { ...NO_CAPS, tools: true, reasoning: true }, source: "user" }];
  }
  async healthCheck() {
    return { ok: true };
  }
  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    const last = req.messages.at(-1)!;
    const sys = textOf(req, "system");
    const extra = req.reasoning === "high" ? 400 : 0;
    if (last.role === "tool") {
      const result = last.parts.flatMap((p) => (p.type === "tool_result" ? p.content.map((c) => (c.type === "text" ? c.text : "")) : [])).join("\n");
      yield { type: "text_delta", text: `From the drawings:\n${result}` };
      yield { type: "usage", inputTokens: 500 + result.length / 4 + extra, outputTokens: 80 };
      yield { type: "finish", reason: "stop" };
      return;
    }
    if (sys.includes("drawings.sheets first") && req.tools?.some((t) => t.name === "drawings__sheets")) {
      yield { type: "tool_call_start", id: "s1", name: "drawings__sheets" };
      yield { type: "tool_call_end", id: "s1", args: { path: "Drawings/Arch set.pdf" } };
      yield { type: "usage", inputTokens: 400 + extra, outputTokens: 20 };
      yield { type: "finish", reason: "tool_calls" };
      return;
    }
    yield { type: "text_delta", text: "I am not sure." };
    yield { type: "usage", inputTokens: 300 + extra, outputTokens: 10 };
    yield { type: "finish", reason: "stop" };
  }
}

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({ accountId: "t", model: "tunable", reasoning: "off", instructions: "", maxSteps: 16, toolResultChars: 50_000, ...over });

function service() {
  const providers = new ProviderRegistry();
  providers.add({ id: "t", kind: "mock", label: "Tunable", credential: "none" }, new TunableModel());
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const store = new Store(openDatabase(":memory:"));
  return { providers, store, svc: new ImproveService(providers, store) };
}

async function until<T>(get: () => T, done: (v: T) => boolean, ms = 60_000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = get();
    if (done(v)) return v;
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("checks and scores", () => {
  it("checks answers without a model as judge", () => {
    const r = runChecks(
      [{ kind: "contains", text: "First Floor Plan" }, { kind: "not_contains", text: "A-101" }, { kind: "regex", pattern: "2[,.]6\\s*m" }, { kind: "tool_used", tool: "drawings__find" }],
      "Sheet A-102 is the FIRST FLOOR PLAN; the height is 2,6 m.",
      ["drawings__find"],
    );
    expect(r.map((c) => c.ok)).toEqual([true, true, true, true]);
    expect(r[0]!.label).toBe('mentions "First Floor Plan"');
  });

  it("summarizes accuracy, time and tokens", () => {
    const base = { checks: [], toolCalls: 1, steps: 2, answer: "" };
    const s = summarize([
      { ...base, caseId: "a", score: 1, durationMs: 100, tokensIn: 900, tokensOut: 100 },
      { ...base, caseId: "b", score: 0.5, durationMs: 300, tokensIn: 400, tokensOut: 100 },
    ]);
    expect(s).toEqual({ accuracy: 0.75, passed: 1, cases: 2, avgMs: 200, p95Ms: 300, tokensPerCase: 750, toolCallsPerCase: 1 });
  });

  it("has an eval set with checks for every case", () => {
    expect(EVAL_CASES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(EVAL_CASES.map((c) => c.id)).size).toBe(EVAL_CASES.length);
    expect(EVAL_CASES.every((c) => c.checks.length > 0)).toBe(true);
  });
});

describe("profile settings in the native agent", () => {
  it("puts the harness instructions first and cuts long tool results", () => {
    const msgs = withInstructions(
      limitToolResults([{ role: "tool", parts: [{ type: "tool_result", callId: "c", content: [{ type: "text", text: "x".repeat(50) }] }] }], 10),
      "Be brief.",
    );
    expect(msgs[0]).toEqual({ role: "system", parts: [{ type: "text", text: "Be brief." }] });
    expect((msgs[1]!.parts[0] as { content: { text: string }[] }).content[0]!.text).toBe(`${"x".repeat(10)}\n… cut at 10 of 50 characters`);
  });

  it("uses the active profile at once, without a restart", async () => {
    let seen: ChatRequest | undefined;
    const spy: ProviderAdapter = { ...new MockAdapter(), kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat(req) { seen = req; yield { type: "finish", reason: "stop" }; } };
    const providers = new ProviderRegistry();
    providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, spy);
    const store = new Store(openDatabase(":memory:"));
    let settings: { instructions: string; maxSteps: number; toolResultChars: number; reasoning: "off" | "low" | "medium" | "high" } | undefined;
    const runner = new Runner(store, new EventBus(store), providers, undefined, undefined, { nativeSettings: () => settings });
    const c = store.createConversation();
    await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "hi" }).done;
    expect(seen!.messages[0]!.role).toBe("user");
    settings = { instructions: "Use metric units.", maxSteps: 4, toolResultChars: 4000, reasoning: "low" };
    await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "again" }).done;
    expect(seen!.messages[0]).toEqual({ role: "system", parts: [{ type: "text", text: "Use metric units." }] });
    expect(seen!.reasoning).toBe("low");
  });
});

describe("eval runs", () => {
  it("runs a case in a throw-away project and scores it", async () => {
    const { providers } = service();
    const bad = await runCase(EVAL_CASES.find((c) => c.id === "sheet-revision")!, profile(), { providers });
    expect(bad).toMatchObject({ caseId: "sheet-revision", score: 0, toolCalls: 0, answer: "I am not sure." });
    const good = await runCase(EVAL_CASES.find((c) => c.id === "sheet-revision")!, profile({ instructions: TACTICS.sheets! }), { providers });
    expect(good).toMatchObject({ score: 1, toolCalls: 1, steps: 2 });
    expect(good.tokensIn).toBeGreaterThan(900);
    expect(good.answer).toContain("3 | A-201 | SECTIONS | C01");
  });

  it("never runs write tools", async () => {
    const { providers } = service();
    const r = await runCase({ id: "w", title: "w", tags: [], prompt: "please write a note", checks: [{ kind: "contains", text: "did not allow" }] }, profile({ accountId: "mock", model: "mock-echo" }), { providers });
    expect(r.score).toBe(1); // the mock reports the denial
  });
});

describe("optimizer", () => {
  const summary = (accuracy: number, avgMs: number, tokensPerCase: number): EvalSummary => ({ accuracy, passed: 0, cases: 10, avgMs, p95Ms: avgMs, tokensPerCase, toolCallsPerCase: 1 });

  it("never picks a less accurate candidate, and wants a real saving otherwise", () => {
    const base = summary(0.8, 1000, 1000);
    const c = (s: EvalSummary) => ({ profile: profile(), rationale: "", summary: s });
    expect(pickBest(base, [c(summary(0.7, 10, 10))])).toBeUndefined();
    expect(pickBest(base, [c(summary(0.8, 980, 990))])).toBeUndefined();
    expect(pickBest(base, [c(summary(0.8, 700, 900)), c(summary(0.9, 2000, 2000)), c(summary(0.8, 500, 500))])).toBe(1);
    expect(pickBest(base, [c(summary(0.8, 700, 900)), c(summary(0.8, 500, 500))])).toBe(1);
  });

  it("searches one change at a time from what failed", () => {
    const failed = EVAL_CASES.filter((c) => c.tags.includes("sheets")).map((c) => ({ caseId: c.id, score: 0, checks: [], durationMs: 1, tokensIn: 100, tokensOut: 1, toolCalls: 0, steps: 1, answer: "" }));
    const models: ModelInfo[] = [{ id: "tunable", displayName: "T", caps: { ...NO_CAPS, tools: true, reasoning: true }, source: "api" }, { id: "other", displayName: "Other", caps: { ...NO_CAPS, tools: true }, source: "api" }];
    const c = searchCandidates(profile(), failed, EVAL_CASES, models, 8);
    expect(c[0]!.profile.instructions).toBe(TACTICS.sheets);
    expect(c.map((x) => x.rationale)).toEqual(expect.arrayContaining([expect.stringMatching(/more reasoning/), expect.stringMatching(/Try Other/), expect.stringMatching(/lower limit/)]));
    // Every candidate differs from the base in one setting only.
    for (const x of c) expect(Object.entries(x.profile).filter(([k, v]) => profile()[k as keyof AgentProfile] !== v)).toHaveLength(1);
  });

  it("reads an optimizer model's reply and keeps it within limits", () => {
    const models: ModelInfo[] = [{ id: "tunable", displayName: "T", caps: NO_CAPS, source: "api" }];
    const c = parseModelCandidates('Here you go: {"candidates":[{"instructions":"Cite sheet numbers.","maxSteps":500,"model":"made-up","rationale":"cite"},{"reasoning":"off"}]}', profile(), models, 4);
    expect(c).toHaveLength(1); // the second equals the base
    expect(c[0]!.profile).toEqual(profile({ instructions: "Cite sheet numbers.", maxSteps: 64 }));
    expect(() => parseModelCandidates("no idea", profile(), models, 4)).toThrow(/did not answer with JSON/);
  });

  it("finds a better profile, proposes it, and applies it only when asked", async () => {
    const { svc } = service();
    expect(() => svc.optimize({ candidates: 3 })).toThrow(/Pick a provider and model/);
    svc.setProfile(profile());
    const p = svc.optimize({ candidates: 3 });
    expect(p.status).toBe("running");
    const done = await until(() => svc.proposal(p.id), (x) => x.status !== "running");
    expect(done.status).toBe("ready");
    expect(done.method).toBe("search");
    expect(done.baseline.summary!.accuracy).toBeLessThan(0.3);
    expect(done.best).toBe(0);
    const best = done.candidates[0]!;
    expect(best.profile.instructions).toBe(TACTICS.sheets);
    expect(best.summary!.accuracy).toBeGreaterThan(done.baseline.summary!.accuracy);
    expect(svc.profile().current!.version).toBe(1); // nothing changed yet

    const v = svc.apply(p.id, 0);
    expect(v).toMatchObject({ version: 2, profile: { instructions: TACTICS.sheets } });
    expect(svc.nativeSettings()!.instructions).toBe(TACTICS.sheets);
    expect(() => svc.apply(p.id, 0)).toThrow(/not ready/);
    expect(svc.profiles.undo()).toMatchObject({ version: 3, profile: { instructions: "" } });
  }, 60_000);

  it("uses an optimizer model when one is picked", async () => {
    const { providers, svc } = service();
    const writer: ProviderAdapter = { kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat() { yield { type: "text_delta", text: JSON.stringify({ candidates: [{ instructions: TACTICS.sheets, rationale: "Sheet questions fail without the sheet list." }] }) }; } };
    providers.add({ id: "w", kind: "mock", label: "Writer", credential: "none" }, writer);
    svc.setProfile(profile());
    const p = svc.optimize({ optimizer: { accountId: "w", model: "writer" }, candidates: 2 });
    const done = await until(() => svc.proposal(p.id), (x) => x.status !== "running");
    expect(done).toMatchObject({ status: "ready", method: "model", best: 0 });
    expect(done.candidates[0]!.rationale).toBe("Sheet questions fail without the sheet list.");
  }, 60_000);

  it("can be cancelled", async () => {
    const { svc } = service();
    svc.setProfile(profile());
    const run = svc.runEvals();
    expect(svc.cancel(run.id)).toBe(true);
    const done = await until(() => svc.evalRun(run.id), (x) => x.status !== "running");
    expect(done.status).toBe("cancelled");
  });
});

describe("profiles", () => {
  it("keeps versions on disk", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-prof-")), "improve", "profile.json");
    const a = new ProfileStore(file);
    a.set(profile(), "manual");
    a.set(profile({ maxSteps: 8 }), "proposal x");
    const b = new ProfileStore(file);
    expect(b.current()).toMatchObject({ version: 2, source: "proposal x", profile: { maxSteps: 8 } });
    expect(b.list().map((v) => v.version)).toEqual([2, 1]);
  });
});

describe("real-use stats", () => {
  it("reads time, tokens and errors per model and per tool from the event store", async () => {
    const { providers, store, svc } = service();
    const runner = new Runner(store, new EventBus(store), providers);
    const c = store.createConversation();
    await runner.send({ conversationId: c.id, accountId: "mock", model: "mock-echo", text: "one" }).done;
    await runner.send({ conversationId: c.id, accountId: "mock", model: "mock-echo", text: "two" }).done;
    const s = svc.stats(30);
    expect(s.runs).toBe(2);
    expect(s.models).toEqual([expect.objectContaining({ key: "mock-echo", runs: 2, errors: 0 })]);
    expect(s.models[0]!.tokensOut).toBeGreaterThan(0);
    // Per-request numbers from model.response (4.5).
    expect(s.models[0]!.queuedMs).toBe(0);
    expect(s.models[0]!.ttftMs).toBeGreaterThanOrEqual(0);
    expect(s.models[0]!.tokensPerSec).toBeGreaterThan(0);
  });
});
