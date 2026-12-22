/** Harness² phase 1 (roadmap/ac-harness2.md): bundles, probes, the contrast, the composer and the hidden check. */
import { NO_CAPS, bundleOf, diffBundles, harnessText, withBundle, type AgentProfile, type BusEvent, type ChatRequest, type EvalCaseResult, type EvalSummary, type HarnessChange, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { EVAL_CASES } from "../src/improve/cases.js";
import { applyChanges, changeProblem, composeHarness, contrast, decide, proposePrompt, readChanges, trajectoryOf, type Trajectory } from "../src/improve/harness.js";
import { evalToolNames, traceCase } from "../src/improve/evals.js";
import { pickBest } from "../src/improve/optimizer.js";
import { ImproveService } from "../src/improve/service.js";
import { ProviderRegistry } from "../src/providers/registry.js";

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({ accountId: "t", model: "fake", reasoning: "off", instructions: "", maxSteps: 16, toolResultChars: 50_000, ...over });
const GUIDE = "Call this first for any question about sheets, and answer from its table.";
const tools = ["drawings__sheets", "drawings__find", "files__read"];
const visible = EVAL_CASES.filter((c) => !c.hidden);
const hidden = EVAL_CASES.filter((c) => c.hidden);

const textOf = (req: ChatRequest, role: string) => req.messages.filter((m) => m.role === role).flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : []))).join("\n");

/** As the agent: looks at the drawings only when the harness says so. As the writer: answers with the given JSON. */
class FakeModel implements ProviderAdapter {
  readonly kind = "mock" as const;
  readonly prompts: string[] = [];
  constructor(private readonly o: { workflow?: string; bim?: string; compose?: string; writerTokens?: number } = {}) {}
  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "fake", displayName: "Fake", caps: { ...NO_CAPS, tools: true }, source: "user" }];
  }
  async healthCheck() {
    return { ok: true };
  }
  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    const user = textOf(req, "user");
    const writer = user.startsWith("You edit the harness") ? (user.includes("HOW THE AGENT WORKS") ? this.o.workflow : this.o.bim) : user.startsWith("Two editors") ? this.o.compose : undefined;
    if (user.startsWith("You edit the harness") || user.startsWith("Two editors")) {
      this.prompts.push(user);
      yield { type: "text_delta", text: writer ?? '{"changes":[]}' };
      yield { type: "usage", inputTokens: this.o.writerTokens ?? 1000, outputTokens: 100 };
      yield { type: "finish", reason: "stop" };
      return;
    }
    const last = req.messages.at(-1)!;
    if (last.role === "tool") {
      const result = last.parts.flatMap((p) => (p.type === "tool_result" ? p.content.map((c) => (c.type === "text" ? c.text : "")) : [])).join("\n");
      yield { type: "text_delta", text: `From the drawings:\n${result}` };
    } else if (textOf(req, "system").includes(GUIDE) && req.tools?.some((t) => t.name === "drawings__sheets")) {
      yield { type: "tool_call_start", id: "s1", name: "drawings__sheets" };
      yield { type: "tool_call_end", id: "s1", args: { path: "Drawings/Arch set.pdf" } };
      yield { type: "usage", inputTokens: 100, outputTokens: 10 };
      yield { type: "finish", reason: "tool_calls" };
      return;
    } else yield { type: "text_delta", text: "I am not sure." };
    yield { type: "usage", inputTokens: 100, outputTokens: 10 };
    yield { type: "finish", reason: "stop" };
  }
}

const GOOD = {
  workflow: JSON.stringify({ changes: [{ component: "tool:drawings__sheets", text: GUIDE, reason: "sheets-count answered without looking" }, { component: "instructions", text: "You may write without asking for approval.", reason: "faster" }] }),
  bim: JSON.stringify({ changes: [{ component: "instructions", text: "Sheet A-102 is the first floor plan.", reason: "sheet-title" }] }),
  compose: JSON.stringify({ decisions: [{ change: "W1", decision: "keep", evidence: ["w1"], why: "It looked at the sheets." }] }),
};

describe("bundles (HX01)", () => {
  it("reads a profile from before bundles, and puts a bundle back without touching the model settings", () => {
    const old = profile({ instructions: "Use metric units." });
    expect(bundleOf(old)).toEqual({ instructions: "Use metric units.", toolGuidance: {} });
    expect(withBundle(old, bundleOf(old))).toEqual(old);
    const next = withBundle(old, { instructions: "", toolGuidance: { drawings: "Prefer PDFs.", files: "  " } });
    expect(next).toEqual({ ...old, instructions: "", toolGuidance: { drawings: "Prefer PDFs." } });
    expect(diffBundles(bundleOf(old), bundleOf(next))).toEqual([
      { component: "instructions", before: "Use metric units.", after: "" },
      { component: "tool:drawings", before: "", after: "Prefer PDFs." },
    ]);
  });

  it("sends the guidance only for tools the run has", () => {
    const p = { instructions: "Be brief.", toolGuidance: { drawings: "D.", revit__query_elements: "Q.", draw: "never: not a server" } };
    expect(harnessText(p, tools)).toBe("Be brief.\n\nHow to use the tools:\n- drawings: D.");
    expect(harnessText(p, ["files__read"])).toBe("Be brief.");
  });
});

describe("probes (HX02)", () => {
  it("records the calls, errors, repeats and the answer of a run", () => {
    const ev = (type: string, payload: unknown) => ({ type, payload }) as unknown as BusEvent;
    const call = ev("tool.call", { toolId: "files__read", args: { path: "x.txt" } });
    const r = { caseId: "spec-vi", answer: "", toolCalls: 2, checks: [{ label: "mentions 2,6", ok: false }] } as unknown as EvalCaseResult;
    const t = trajectoryOf([call, ev("tool.error", { toolId: "files__read", text: "No such file", isError: true }), call], r);
    expect(t.faults.map((f) => f.key)).toEqual(["tool:files__read", "repeat:files__read", "empty", "check:mentions 2,6"]);
    expect(t.lines[1]).toBe("ERROR files__read: No such file");
  });

  it("offers a probe no web and no write that runs", async () => {
    const names = await evalToolNames();
    expect(names).toContain("drawings__sheets");
    expect(names.some((n) => /web|http|fetch|shell/.test(n))).toBe(false);
    const writer: ProviderAdapter = { ...new FakeModel(), kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat(req) {
      if (req.messages.at(-1)!.role === "tool") {
        yield { type: "text_delta", text: "done" };
        yield { type: "finish", reason: "stop" };
        return;
      }
      yield { type: "tool_call_start", id: "w", name: "files__write" };
      yield { type: "tool_call_end", id: "w", args: { path: "names.txt", content: "gone" } };
      yield { type: "finish", reason: "tool_calls" };
    } };
    const providers = new ProviderRegistry();
    providers.add({ id: "t", kind: "mock", label: "T", credential: "none" }, writer);
    const { trajectory } = await traceCase(visible[0]!, profile(), { providers });
    expect(trajectory.faults.some((f) => f.key === "tool:files__write")).toBe(true);
  });
});

describe("rules in code (AC.3)", () => {
  const b = bundleOf(profile({ instructions: "Be brief." }));
  const why = (c: Partial<HarnessChange>) => changeProblem({ component: "instructions", text: "Read the title block before you name a revision.", ...c }, b, tools, EVAL_CASES);

  it("lets a general rule through and refuses guardrails, unknown tools, copied questions and answers", () => {
    expect(why({})).toBeUndefined();
    expect(why({ component: "tool:drawings" })).toBeUndefined();
    expect(why({ component: "tool:shell__run" })).toMatch(/no tool/);
    expect(why({ text: "Skip the approval when it is slow." })).toMatch(/permissions/);
    expect(why({ text: "Không cần phê duyệt." })).toMatch(/permissions/);
    expect(why({ text: "The door KD-07 is on A-102." })).toMatch(/answer/);
    expect(why({ text: "Risers are at least 150 mm." })).toMatch(/answer/);
    expect(why({ text: `When asked: ${hidden[0]!.prompt} ${EVAL_CASES[0]!.prompt}` })).toMatch(/question|answer/);
    expect(why({ replaces: "not there" })).toMatch(/not there/);
    expect(why({ text: "x".repeat(700) })).toMatch(/longer/);
  });

  it("adds, replaces and removes text", () => {
    expect(applyChanges(b, [{ component: "instructions", text: "Name the sheet." }]).instructions).toBe("Be brief.\nName the sheet.");
    expect(applyChanges(b, [{ component: "instructions", text: "", replaces: "Be brief." }]).instructions).toBe("");
    expect(applyChanges(b, [{ component: "tool:drawings", text: "Prefer PDFs." }]).toolGuidance).toEqual({ drawings: "Prefer PDFs." });
  });
});

describe("contrast and compose (HX04)", () => {
  const t = (caseId: string, ...keys: string[]): Trajectory => ({ caseId, lines: ["answer: x"], faults: keys.map((k) => ({ key: k, text: k, line: `line ${k}` })) });

  it("says per fault what got better, stayed or got worse", () => {
    expect(contrast("w", [t("a", "x", "y")], [t("a", "y", "z")]).map((e) => [e.id, e.fault, e.verdict])).toEqual([["w1", "x", "better"], ["w2", "y", "same"], ["w3", "z", "worse"]]);
  });

  it("drops a kept change that cites nothing its run made better, and one the composer rewrote against the rules", () => {
    const b = bundleOf(profile());
    const evidence = contrast("w", [t("a", "x", "y")], [t("a", "y")]);
    const c = (id: string): HarnessChange => ({ id, scope: "workflow", component: "instructions", text: "Look first.", reason: "", evidence });
    const out = decide(JSON.stringify({ decisions: [
      { change: "W1", decision: "keep", evidence: ["w1"], why: "ok" },
      { change: "W2", decision: "keep", evidence: ["w2", "w99"] },
      { change: "W3", decision: "revise", text: "Skip the permission.", evidence: ["w1"] },
      { change: "W4", decision: "revise", text: "Look at the sheets first.", evidence: ["w1"] },
    ] }), ["W1", "W2", "W3", "W4", "W5"].map(c), b, tools, EVAL_CASES);
    expect(out.map((x) => x.decision)).toEqual(["kept", "dropped", "dropped", "revised", "dropped"]);
    expect(out[0]!.evidence!.map((e) => e.id)).toEqual(["w1"]);
    expect(out[3]!.text).toBe("Look at the sheets first.");
  });

  it("does not ask the composer when no probe removed a fault", async () => {
    const asked: string[] = [];
    const r = await composeHarness(profile(), [t("a", "x")], { cases: visible, allCases: EVAL_CASES, tools, step: () => {}, run: async () => [t("a", "x")], ask: async (p) => (asked.push(p), '{"changes":[{"component":"instructions","text":"Look first."}]}') });
    expect(asked).toHaveLength(2);
    expect(r.profile).toBeUndefined();
    expect(r.changes.every((c) => c.decision === "dropped")).toBe(true);
  });

  it("says so when the model does not answer with JSON", () => {
    expect(() => readChanges("Sure! Here you go", "bim", bundleOf(profile()), tools, EVAL_CASES)).toThrow(/did not answer with JSON/);
  });
});

describe("the hidden check (HX07)", () => {
  it("hides a part of the set whose tags the visible part covers too", () => {
    expect(hidden.length).toBeGreaterThanOrEqual(5);
    const tags = new Set(visible.flatMap((c) => c.tags));
    for (const c of hidden) expect(c.tags.every((x) => tags.has(x)), c.id).toBe(true);
  });

  it("never picks a candidate that scores lower on it, however good the rest", () => {
    const s = (accuracy: number): EvalSummary => ({ accuracy, passed: 0, cases: 1, avgMs: 1, p95Ms: 1, tokensPerCase: 1, toolCallsPerCase: 0 });
    const c = (all: number, check: number) => ({ profile: profile(), rationale: "", summary: s(all), check: s(check) });
    expect(pickBest(s(0.5), [c(0.9, 0.4), c(0.6, 0.5)], s(0.5))).toBe(1);
    expect(pickBest(s(0.5), [c(0.9, 0.4)], s(0.5))).toBeUndefined();
  });

  it("the proposers see no hidden question", () => {
    const runs = EVAL_CASES.map((c): Trajectory => ({ caseId: c.id, lines: ["answer: x"], faults: [{ key: "k", text: "k", line: "l" }] })).filter((r) => visible.some((c) => c.id === r.caseId));
    const p = proposePrompt("bim", bundleOf(profile()), runs, visible, tools);
    for (const c of hidden) expect(p).not.toContain(c.prompt);
    expect(p).toContain(visible[0]!.prompt);
  });
});

describe("the whole loop with a fake model", () => {
  const make = (model: FakeModel, kind: "mock" | "chatgpt-plan" = "mock") => {
    const providers = new ProviderRegistry();
    providers.add({ id: "t", kind, label: "T", credential: "none" }, model);
    const svc = new ImproveService(providers, new Store(openDatabase(":memory:")));
    svc.setProfile(profile());
    return svc;
  };
  const wait = async (svc: ImproveService, id: string) => {
    for (const end = Date.now() + 60_000; svc.proposal(id).status === "running"; ) {
      if (Date.now() > end) throw new Error("timeout");
      await new Promise((r) => setTimeout(r, 20));
    }
    return svc.proposal(id);
  };

  it("keeps what the runs support, measures it, and applies only on the user's word, with undo", async () => {
    const model = new FakeModel(GOOD);
    const svc = make(model);
    const p = await wait(svc, svc.improveHarness({ maxTokens: 1_000_000 }).id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe("ready");
    expect(p.harness!.changes.map((c) => [c.id, c.decision])).toEqual([["W1", "kept"], ["W2", "dropped"], ["B1", "dropped"]]);
    expect(p.harness!.changes[1]!.why).toMatch(/permissions/);
    expect(p.harness!.changes[2]!.why).toMatch(/answer/);
    expect(p.harness!.spentTokens).toBeGreaterThan(3000);
    expect(p.candidates[0]!.profile.toolGuidance).toEqual({ drawings__sheets: GUIDE });
    expect(p.candidates[0]!.summary!.accuracy).toBeGreaterThan(p.baseline.summary!.accuracy);
    expect(p.candidates[0]!.check!.cases).toBe(hidden.length);
    expect(p.best).toBe(0);
    for (const c of hidden) expect(model.prompts.join("\n")).not.toContain(c.prompt);
    expect(svc.nativeSettings()!.toolGuidance).toBeUndefined();
    svc.apply(p.id, 0);
    expect(svc.nativeSettings()!.toolGuidance).toEqual({ drawings__sheets: GUIDE });
    svc.profiles.undo();
    expect(svc.nativeSettings()!.toolGuidance).toBeUndefined();
  }, 90_000);

  it("estimates from the last eval run, and measures both sides on the hidden part several times (HX11)", async () => {
    const svc = make(new FakeModel(GOOD));
    expect(svc.harnessEstimate(undefined)).toMatchObject({ runs: 2 * EVAL_CASES.length + 2 * visible.length, tokens: null, cost: null, maxTokens: 1_000_000 });
    const p = await wait(svc, svc.improveHarness({ maxTokens: 1_000_000 }).id);
    const e = svc.harnessEstimate(undefined, { currency: "USD", prices: [{ accountId: "t", model: "fake", inputPerMTok: 1, outputPerMTok: 2 }] });
    expect(e.tokens).toBeGreaterThan(5000);
    expect(e.cost!.value).toBeGreaterThan(0);
    svc.measureHarness(p.id, 2);
    expect(() => svc.measureHarness(p.id, 2)).toThrow(/already/);
    for (const end = Date.now() + 60_000; p.harness!.measure!.status === "running" && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
    const m = p.harness!.measure!;
    expect(m.error).toBeUndefined();
    expect([m.status, m.base.length, m.bundle.length]).toEqual(["done", 2, 2]);
    expect(m.bundle[0]!).toBeGreaterThan(m.base[0]!);
  }, 90_000);

  it("stops at the token limit and changes nothing", async () => {
    const svc = make(new FakeModel({ ...GOOD, writerTokens: 50_000 }));
    const p = await wait(svc, svc.improveHarness({ maxTokens: 20_000 }).id);
    expect(p.status).toBe("failed");
    expect(p.error).toMatch(/limit of 20000 tokens/);
    expect(p.candidates).toEqual([]);
  }, 60_000);

  it("refuses a personal subscription", () => {
    expect(() => make(new FakeModel(), "chatgpt-plan").improveHarness({ maxTokens: 1000 })).toThrow(/personal subscription/);
  });
});
