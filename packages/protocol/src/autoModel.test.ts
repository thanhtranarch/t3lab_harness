import { describe, expect, it } from "vitest";
import {
  AutoModelSettingsSchema, MORE_TOOLS_TOOL, READ_RESULT_TOOL, SUMMARY_HEADER,
  addOutcome, blendScore, byPrice, chooseAutoModel, compactMessages, decayTally, estimateMessages, estimateToolSpecs, fitsWindow,
  invalidStructuredOutput, invalidToolInput, narrowTools, nextStronger, profileTask, readResultPart, switchNote, trimToolResults, unfitReason,
  type PoolCandidate, type ScoreLookup,
} from "./autoModel.js";
import { AgentPresetSchema, presetModelMode } from "./agentPresets.js";
import type { ChatMessage, ToolSpec } from "./provider.js";

/** Pool models with made-up ids: the code never names a real model. */
const cand = (model: string, o: Partial<PoolCandidate> = {}): PoolCandidate => ({ accountId: o.local ? "local" : "cloud", model, label: model, local: false, available: true, tools: true, vision: false, contextWindow: 100_000, ...o });
const small = cand("small", { local: true, accountId: "local", contextWindow: 8_000 });
const mid = cand("mid", { price: { inputPerMTok: 1, outputPerMTok: 4 }, contextWindow: 32_000 });
const big = cand("big", { price: { inputPerMTok: 10, outputPerMTok: 40 }, vision: true, contextWindow: 200_000 });
const req = { tools: false, images: false, minContext: 0 };
const prof = (text: string, o: { images?: number; grounded?: boolean; promptTokens?: number; tools?: boolean } = {}) =>
  profileTask({ text, toolsAvailable: o.tools ?? true, promptTokens: o.promptTokens ?? 1000, ...(o.images ? { images: o.images } : {}), ...(o.grounded ? { grounded: true } : {}) });

describe("auto model: the pick", () => {
  it("orders by price: local first, then priced by input + output / 4, then unpriced cloud", () => {
    const free = cand("free-cloud");
    expect(byPrice([big, free, mid, small]).map((c) => c.model)).toEqual(["small", "mid", "big", "free-cloud"]);
  });

  it("picks the cheapest model the scores call good enough for the tag", () => {
    const scores: ScoreLookup = (c, tag) => (tag !== "revit" ? undefined : ({ small: { accuracy: 0.5, source: "eval", weight: 6 }, mid: { accuracy: 0.86, source: "eval", weight: 6 }, big: { accuracy: 0.95, source: "eval", weight: 6 } } as const)[c.model as "small"]);
    const r = chooseAutoModel([big, mid, small], prof("List the walls on level 2 in Revit"), { require: req, qualityFloor: 0.8, scores });
    expect("error" in r).toBe(false);
    if ("error" in r) return;
    expect(r.tag).toBe("revit");
    expect(r.ladder.map((c) => c.model)).toEqual(["small", "mid", "big"]);
    expect(r.ladder[r.start]!.model).toBe("mid");
    expect(r.basis).toBe("scores");
    // A higher floor moves the pick up; none reaching it takes the best scored.
    const hi = chooseAutoModel([big, mid, small], prof("List the walls in Revit"), { require: req, qualityFloor: 0.9, scores });
    expect("error" in hi ? "" : hi.ladder[hi.start]!.model).toBe("big");
    const none = chooseAutoModel([big, mid, small], prof("List the walls in Revit"), { require: req, qualityFloor: 0.99, scores });
    expect("error" in none ? "" : none.ladder[none.start]!.model).toBe("big");
  });

  it("measured models below the floor give unmeasured ones their chance", () => {
    const scores: ScoreLookup = (c) => (c.model === "small" ? { accuracy: 0.2, source: "learned", weight: 3 } : undefined);
    const r = chooseAutoModel([big, mid, small], prof("hi", { tools: false }), { require: req, qualityFloor: 0.8, scores });
    expect("error" in r ? "" : r.ladder[r.start]!.model).toBe("mid");
  });

  it("without scores, the difficulty picks a place on the price ladder", () => {
    const pick = (text: string, o: Parameters<typeof prof>[1] = {}) => {
      const r = chooseAutoModel([big, mid, small], prof(text, o), { require: req, qualityFloor: 0.8 });
      return "error" in r ? r.error : r.ladder[r.start]!.model;
    };
    expect(pick("Thanks, that is all", { tools: false })).toBe("small");
    // Tools + knowledge: 2 of 4 points → the middle of three.
    expect(pick("Which sheet shows door D-104? Search the drawings", { grounded: true })).toBe("mid");
    // Tools, grounded and a long message: 3 points → the top.
    expect(pick(`Find the fire rating clause in the spec. ${"Context. ".repeat(250)}`, { grounded: true, promptTokens: 3000 })).toBe("big");
  });

  it("leaves out models without a needed capability or a window that cannot hold the request", () => {
    const noTools = cand("no-tools", { tools: false, price: { inputPerMTok: 0.1, outputPerMTok: 0.1 } });
    const r = chooseAutoModel([noTools, mid, big], prof("Open the file notes.txt"), { require: req, qualityFloor: 0.8 });
    expect("error" in r ? [] : r.ladder.map((c) => c.model)).toEqual(["mid", "big"]);
    expect(r.excluded).toEqual([{ accountId: "cloud", model: "no-tools", why: "it cannot call tools" }]);
    // An image: only the model that reads images.
    const img = chooseAutoModel([small, mid, big], prof("What is on this sheet?", { images: 1 }), { require: req, qualityFloor: 0.8 });
    expect("error" in img ? [] : img.ladder.map((c) => c.model)).toEqual(["big"]);
    // 20 000 tokens: not in 8K; in 32K as it is.
    const long = chooseAutoModel([small, mid, big], prof("hi", { promptTokens: 20_000, tools: false }), { require: req, qualityFloor: 0.8 });
    expect("error" in long ? [] : long.ladder.map((c) => c.model)).toEqual(["mid", "big"]);
    expect(long.excluded[0]!.why).toMatch(/cannot hold this request/);
    // The pool's own requirements.
    const minCtx = chooseAutoModel([small, mid, big], prof("hi", { tools: false }), { require: { ...req, minContext: 50_000 }, qualityFloor: 0.8 });
    expect("error" in minCtx ? [] : minCtx.ladder.map((c) => c.model)).toEqual(["big"]);
    // Nothing fits: a clear error, never a model that cannot do it.
    const none = chooseAutoModel([small, mid], prof("What is this?", { images: 1 }), { require: req, qualityFloor: 0.8 });
    expect("error" in none && none.error).toMatch(/No model in the Auto pool can take this message \(small: it cannot read images; mid: it cannot read images\)/);
    // A disconnected account is never picked.
    expect(unfitReason(cand("x", { available: false }), prof("hi"), req)).toMatch(/not connected/);
  });

  it("a window fits when the request fits, or once older messages are summarised", () => {
    expect(fitsWindow(8_000, 5_000)).toBe(true);
    expect(fitsWindow(8_000, 20_000)).toBe(false);
    expect(fitsWindow(16_000, 40_000, 3_000)).toBe(true);
    expect(fitsWindow(16_000, 40_000, 9_000)).toBe(false);
  });

  it("the next stronger model skips weaker scored ones and refused ones", () => {
    const ladder = [small, mid, big];
    expect(nextStronger(ladder, 0, "other")).toBe(1);
    expect(nextStronger(ladder, 2, "other")).toBeUndefined();
    const scores: ScoreLookup = (c) => ({ small: { accuracy: 0.7, source: "eval", weight: 5 }, mid: { accuracy: 0.6, source: "eval", weight: 5 } } as Record<string, { accuracy: number; source: "eval"; weight: number }>)[c.model];
    expect(nextStronger(ladder, 0, "other", scores)).toBe(2);
    expect(nextStronger(ladder, 0, "other", undefined, (c) => c.model === "mid")).toBe(2);
  });

  it("switch notes for the chat", () => {
    expect(switchNote({ to: { accountId: "c", model: "big", label: "Big" }, from: { accountId: "l", model: "small", label: "Small" }, reason: "tool_errors", detail: "", tag: "revit", escalation: 1 })).toBe("Switched to Big: tool errors");
  });
});

describe("auto model: learning", () => {
  it("blends eval accuracy with real outcomes, and real outcomes alone count from two", () => {
    expect(blendScore({ accuracy: 0.9, cases: 4, errors: 0 }, undefined)).toEqual({ accuracy: 0.9, source: "eval", weight: 4 });
    expect(blendScore({ accuracy: 0.9, cases: 4, errors: 0 }, { ok: 0, bad: 2 })).toEqual({ accuracy: 0.6, source: "both", weight: 6 });
    expect(blendScore(undefined, { ok: 1, bad: 0 })).toBeUndefined();
    expect(blendScore(undefined, { ok: 1.5, bad: 0.5 })).toEqual({ accuracy: 0.75, source: "learned", weight: 2 });
    // An eval with errors does not count.
    expect(blendScore({ accuracy: 1, cases: 4, errors: 1 }, undefined)).toBeUndefined();
  });

  it("outcomes lose half their weight each half-life", () => {
    const t0 = Date.parse("2026-11-01T00:00:00Z");
    const t = addOutcome(undefined, 2, 1, t0, 14);
    expect(decayTally(t, t0, 14)).toEqual({ ok: 2, bad: 1 });
    expect(decayTally(t, t0 + 14 * 86_400_000, 14)).toEqual({ ok: 1, bad: 0.5 });
    const t2 = addOutcome(t, 0, 1, t0 + 28 * 86_400_000, 14);
    expect(t2.ok).toBeCloseTo(0.5);
    expect(t2.bad).toBeCloseTo(1.25);
  });
});

const tools = (names: string[]): ToolSpec[] => names.map((n) => ({ name: n, description: `The ${n} tool, which does a thing with a fairly long description`, inputSchema: { type: "object", properties: { path: { type: "string" } } } }));

describe("auto model: token savers", () => {
  it("offers the tag's tools only, none for a short chat, and everything when the tag is unknown", () => {
    const all = tools(["files__read", "files__write", "revit__get_elements", "revit__set_parameters", "drawings__search", "knowledge__search", "aps__browse", "mcp1__weather"]);
    const revit = narrowTools(all, prof("Set the Mark of the doors in Revit"))!;
    expect(revit.map((t) => t.name)).toEqual(["revit__get_elements", "revit__set_parameters", "knowledge__search"]);
    expect(estimateToolSpecs(revit)).toBeLessThan(estimateToolSpecs(all) / 2);
    expect(narrowTools(all, prof("Thanks!"))).toEqual([]);
    expect(narrowTools(all, prof("Please open the weather report"))).toBeUndefined();
  });

  it("offers the Revit and AutoCAD add-ins' tools for their tasks, not only through more_tools", () => {
    const all = tools(["files__read", "revit__query_elements", "revit__set_parameter", "autocad__list_layers", "autocad__run_command", "drawings__search", "knowledge__search", "mcp1__weather"]);
    const hosts = (text: string) => narrowTools(all, prof(text))!.map((t) => t.name).filter((n) => n.startsWith("revit__") || n.startsWith("autocad__"));
    const both = ["revit__query_elements", "revit__set_parameter", "autocad__list_layers", "autocad__run_command"];
    expect(hosts("List the walls on level 2 in Revit")).toEqual(both);
    expect(hosts("Check the naming rule of these views")).toEqual(both);
    expect(hosts("Where is door D-104?")).toEqual(both);
    expect(hosts("Which sheets are in the drawing set?")).toEqual(both);
    // A message the rules do not tag, such as the layers in AutoCAD, gets every tool.
    expect(narrowTools(all, prof("Count the layers in AutoCAD"))).toBeUndefined();
  });

  it("cuts long tool results the same way every time, with a pointer to read on", () => {
    const long = "x".repeat(10_000);
    const ms: ChatMessage[] = [
      { role: "assistant", parts: [{ type: "tool_call", id: "c1", name: "files__read", args: {} }] },
      { role: "tool", parts: [{ type: "tool_result", callId: "c1", content: [{ type: "text", text: long }] }] },
    ];
    const a = trimToolResults(ms, 2000);
    const b = trimToolResults(ms, 2000);
    expect(a.messages).toEqual(b.messages);
    expect(a.savedChars).toBe(8000);
    const text = (a.messages[1]!.parts[0] as { content: { text: string }[] }).content[0]!.text;
    expect(text).toContain(`cut at 2000 of 10000 characters. For more, call ${READ_RESULT_TOOL} with {"callId":"c1","offset":2000}`);
    expect(readResultPart(ms, "c1", 2000, 3000)).toMatch(/^x{3000}\n… cut at 5000 of 10000/);
    expect(readResultPart(ms, "c1", 9000, 3000)).toMatch(/^x{1000}\n\(end of the result\)$/);
    expect(readResultPart(ms, "nope", 0, 10)).toMatch(/No tool result/);
    expect(estimateMessages(a.messages)).toBeLessThan(estimateMessages(ms) / 3);
  });

  it("summarises older messages past the threshold, keeps tool calls with their results and the last question", () => {
    const ms: ChatMessage[] = [{ role: "system", parts: [{ type: "text", text: "You help with BIM." }] }];
    for (let i = 0; i < 8; i++) {
      ms.push({ role: "user", parts: [{ type: "text", text: `Question ${i} ${"q".repeat(2000)}` }] });
      ms.push({ role: "assistant", parts: [{ type: "tool_call", id: `c${i}`, name: "files__read", args: { path: `f${i}` } }] });
      ms.push({ role: "tool", parts: [{ type: "tool_result", callId: `c${i}`, content: [{ type: "text", text: "r".repeat(2000) }] }] });
      ms.push({ role: "assistant", parts: [{ type: "text", text: `Answer ${i}` }] });
    }
    const before = estimateMessages(ms);
    const r = compactMessages(ms, { maxTokens: 4000, keepRecent: 3, target: 2400 });
    expect(r.tokensBefore).toBe(before);
    expect(r.tokensAfter).toBeLessThan(4000);
    expect(r.messages[0]!.role).toBe("system");
    const summary = r.messages[1]!.parts[0] as { text: string };
    expect(summary.text.startsWith(SUMMARY_HEADER)).toBe(true);
    expect(summary.text).toContain("Tools called: files__read");
    // Every kept tool call still has its result right after it.
    for (const [i, m] of r.messages.entries()) {
      for (const p of m.parts) if (p.type === "tool_call") expect(r.messages[i + 1]!.parts.some((q) => q.type === "tool_result" && q.callId === p.id)).toBe(true);
    }
    // The last question is kept whole.
    expect(r.messages.some((m) => m.parts.some((p) => p.type === "text" && p.text.startsWith("Question 7")))).toBe(true);
    // The next turn keeps the same blocks out while it fits: the request starts the same (prompt caches).
    const next = [...ms, { role: "assistant" as const, parts: [{ type: "text" as const, text: "More" }] }];
    const r2 = compactMessages(next, { maxTokens: 4000, keepRecent: 3, target: 2400, dropBlocks: r.dropBlocks });
    expect(r2.dropBlocks).toBe(r.dropBlocks);
    expect(r2.messages.slice(0, r.messages.length)).toEqual(r.messages);
    // Under the threshold, nothing changes.
    expect(compactMessages(ms, { maxTokens: before + 1, keepRecent: 3 }).messages).toBe(ms);
  });
});

describe("auto model: escalation checks", () => {
  const spec: ToolSpec = { name: "revit__count", description: "", inputSchema: { type: "object", properties: { category: { type: "string" }, level: { type: "integer" } }, required: ["category"] } };
  it("tool input against the schema", () => {
    expect(invalidToolInput(spec, { category: "Doors", level: 2 })).toBeUndefined();
    expect(invalidToolInput(spec, { level: 2 })).toBe('"category" is missing');
    expect(invalidToolInput(spec, { category: "Doors", level: "two" })).toBe('"level" should be integer');
    expect(invalidToolInput(spec, "Doors")).toBe("the input is not an object");
  });
  it("required structured output", () => {
    expect(invalidStructuredOutput("ok\n```t3ui\n{\"kind\":\"steps\",\"items\":[\"a\"]}\n```", { uiBlocks: true })).toBeUndefined();
    expect(invalidStructuredOutput("```t3ui\n{kind: steps\n```", { uiBlocks: true })).toBe("a t3ui block is not valid JSON");
    expect(invalidStructuredOutput("```json\n{\"a\":1}\n```", { json: true })).toBeUndefined();
    expect(invalidStructuredOutput("Sure! a: 1", { json: true })).toBe("the answer is not valid JSON");
  });
});

describe("auto model: settings and presets", () => {
  it("defaults", () => {
    const s = AutoModelSettingsSchema.parse({});
    expect(s.assistant).toEqual({ models: [], require: { tools: false, images: false, minContext: 0 }, qualityFloor: 0.8, maxEscalations: 2 });
    expect(s.savers).toEqual({ narrowTools: true, trimToolResultChars: 6000, compactAtTokens: 24000, keepRecent: 6 });
    expect(MORE_TOOLS_TOOL).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });
  it("a preset saved before Auto is Fixed; Auto needs a pool, Fixed a model", () => {
    const old = AgentPresetSchema.parse({ name: "Old", accountId: "a", model: "m" });
    expect(presetModelMode(old)).toBe("fixed");
    expect(AgentPresetSchema.safeParse({ name: "x", modelMode: "fixed" }).success).toBe(false);
    expect(AgentPresetSchema.safeParse({ name: "x", modelMode: "auto" }).success).toBe(false);
    const auto = AgentPresetSchema.parse({ name: "x", modelMode: "auto", pool: { models: [{ accountId: "a", model: "m" }] } });
    expect(presetModelMode(auto)).toBe("auto");
    expect(auto.pool!.qualityFloor).toBe(0.8);
  });
});
