import { EMPTY_AUTO_STATS, ModelPoolSchema, NO_CAPS, summarizeRun, type BusEvent, type ModelInfo } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { summaryRows } from "../core/runView";
import { switchNoteText } from "../i18n/labels";
import { ModelStep, PresetSummary, draftOf, emptyDraft } from "./AgentPresetsPanel";
import { AutoStats, PoolPicker, poolAllows } from "./AutoPool";
import { fallbackState } from "./LiveView";

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** Made-up model ids from a fake provider list: the UI never names a real model. */
const m = (id: string, o: { tools?: boolean; vision?: boolean; window?: number } = {}): ModelInfo => ({ id, displayName: id.toUpperCase(), ...(o.window ? { contextWindow: o.window } : {}), caps: { ...NO_CAPS, tools: o.tools ?? true, vision: o.vision ?? false }, source: "api" });
const accounts = [{ id: "local", kind: "ollama" as const, label: "This PC", credential: "local" as const }, { id: "cloud", kind: "openai" as const, label: "Cloud", credential: "env" as const }];
const lists = { local: [m("small", { window: 8000 }), m("no-tools", { tools: false })], cloud: [m("big", { vision: true, window: 200_000 })] };

describe("Auto model in the UI", () => {
  it("a new agent defaults to Auto; the model step shows the pool picker, filtered by capability", () => {
    expect(emptyDraft("a").modelMode).toBe("auto");
    const pool = ModelPoolSchema.parse({ models: [{ accountId: "local", model: "small" }], require: { tools: true } });
    const html = renderToStaticMarkup(<ModelStep draft={{ ...emptyDraft("local"), name: "Cheap", pool }} set={noop} accounts={accounts} models={undefined} lists={lists} />);
    const plain = text(html);
    expect(plain).toContain("Auto model: the cheapest good model per message");
    expect(plain).toContain("SMALL");
    expect(plain).toContain("BIG");
    // "Tool calling" is required: the model without tools is not offered.
    expect(plain).not.toContain("NO-TOOLS");
    expect(plain).toContain("1 model in the pool");
    expect(html).toMatch(/<input type="checkbox" name="preset-pool-local" checked=""/);
    expect(poolAllows(m("big", { vision: true, window: 200_000 }), { tools: false, images: true, minContext: 128_000 })).toBe(true);
    expect(poolAllows(m("small", { window: 8000 }), { tools: false, images: false, minContext: 32_000 })).toBe(false);
  });

  it("a preset saved before Auto opens as Fixed; an Auto preset sums up its pool", () => {
    const old = draftOf({ id: "preset-old", name: "Old", description: "", accountId: "cloud", model: "big", reasoning: "off", instructions: "", tools: { mode: "all", servers: [], tools: [], readOnly: false }, knowledge: { mode: "all", kbIds: [] } });
    expect(old.modelMode).toBe("fixed");
    const p = { id: "preset-a", name: "A", description: "", modelMode: "auto" as const, pool: ModelPoolSchema.parse({ models: [{ accountId: "local", model: "small" }, { accountId: "cloud", model: "big" }] }), reasoning: "off" as const, instructions: "", tools: { mode: "all" as const, servers: [], tools: [], readOnly: false }, knowledge: { mode: "all" as const, kbIds: [] } };
    expect(text(renderToStaticMarkup(<PresetSummary p={p} />)).trim()).toBe("Auto model · 2 models · all tools · all knowledge");
  });

  it("the pool picker keeps the floor and the cap", () => {
    const html = renderToStaticMarkup(<PoolPicker pool={ModelPoolSchema.parse({ qualityFloor: 0.85, maxEscalations: 1 })} set={noop} accounts={accounts} lists={{ local: undefined, cloud: null }} />);
    expect(html).toContain('value="85"');
    expect(text(html)).toContain("Loading models");
    expect(html).toMatch(/<option value="1" selected="">1<\/option>/);
  });

  it("switches show as a chip in the chat and as a row of the run summary", () => {
    const base = { conversationId: "c", runId: "r", ts: "2026-11-30T10:00:00.000Z", seq: 1, from: { kind: "model" as const, id: "x" } };
    const evs: BusEvent[] = [
      { ...base, id: "1", type: "run.started", payload: { autoModel: true } },
      { ...base, id: "2", type: "model.switched", payload: { to: { accountId: "local", model: "small", label: "Small" }, reason: "pick", detail: "", tag: "revit", escalation: 0 } },
      { ...base, id: "3", type: "model.switched", payload: { from: { accountId: "local", model: "small", label: "Small" }, to: { accountId: "cloud", model: "big", label: "Big" }, reason: "tool_errors", detail: "2 tool calls with invalid input", tag: "revit", escalation: 1 } },
      { ...base, id: "4", type: "run.finished", payload: { finishReason: "stop" } },
    ];
    // Only the escalation is a chip; the pick is shown by each answer's model.
    expect(fallbackState(evs).notes.map((n) => n.text)).toEqual(["Switched to Big: tool errors"]);
    expect(switchNoteText({ from: { accountId: "a", model: "s", label: "S" }, to: { accountId: "b", model: "b", label: "B" }, reason: "provider_error", detail: "", tag: "other", escalation: 1, summarised: { tokensBefore: 30000, tokensAfter: 9000 } })).toBe("Switched to B: provider error (earlier messages sent as a summary)");
    const rows = summaryRows(summarizeRun(evs, { runId: "r" })!);
    expect(rows.find((r) => r.label === "Models")?.value).toBe("Small → Big (tool errors)");
  });

  it("the router panel says how many real runs it learned from and what Auto saved", () => {
    const stats = { ...EMPTY_AUTO_STATS, runs: 4, learnedRuns: 5, escalations: 1, tokensIn: 12000, tokensOut: 800, cost: 0.01, costIfStrongest: 0.08, pricedRuns: 4, saved: { tools: 9000, trim: 4000, compact: 0 } };
    const plain = text(renderToStaticMarkup(<AutoStats stats={stats} learned={[{ tag: "revit", accountId: "local", model: "small", ok: 1, bad: 2, score: { accuracy: 0.33, source: "learned", weight: 3 } }]} />));
    expect(plain).toContain("Learned from 5 real runs.");
    expect(plain).toContain("4 Auto runs, 1 switches to a stronger model.");
    expect(plain).toContain("13,000 request tokens left out by the savers");
    expect(plain).toMatch(/Cost \$0\.01 instead of \$0\.08 .* \$0\.07 saved \(88 %\)/);
    expect(plain).toContain("33%");
  });
});
