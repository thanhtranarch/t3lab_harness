import type { HarnessEstimate, ImproveProposal } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EstimateLine, HarnessChanges, MeasureLine } from "./HarnessPanel";

const est = (o: Partial<HarnessEstimate> = {}): HarnessEstimate => ({ runs: 52, writerRequests: 3, measureRuns: 36, tokens: 312_000, cost: { value: 0.42, currency: "USD" }, local: false, maxTokens: 500_000, ...o });
const profile = { accountId: "t", model: "m", reasoning: "off" as const, instructions: "", maxSteps: 16, toolResultChars: 50_000 };
const summary = { accuracy: 0.8, passed: 8, cases: 16, avgMs: 1, p95Ms: 1, tokensPerCase: 1, toolCallsPerCase: 1 };
const proposal = (o: Partial<ImproveProposal> = {}): ImproveProposal => ({
  id: "p", status: "ready", method: "harness", startedAt: "", baseline: { profile, rationale: "" }, candidates: [{ profile, rationale: "", summary }],
  harness: { writer: { accountId: "t", model: "m" }, spentTokens: 210_000, maxTokens: 500_000, changes: [
    { id: "W1", scope: "workflow", component: "tool:drawings__sheets", text: "Call this first.", reason: "r", decision: "kept", why: "It looked.", evidence: [{ id: "w1", caseId: "sheets-count", fault: "answered without looking", verdict: "better", line: "call drawings__sheets" }] },
    { id: "B1", scope: "bim", component: "instructions", text: "x", reason: "r", decision: "dropped", why: "It holds the answer of a test question." },
  ] }, ...o,
});
const html = (p: ImproveProposal) => renderToStaticMarkup(<HarnessChanges p={p} onMeasure={() => {}} onStop={() => {}} />);

describe("Improve the harness (HX05)", () => {
  it("says what it costs before it starts, and says so when it cannot know", () => {
    expect(renderToStaticMarkup(<EstimateLine e={est()} />)).toMatch(/52 question runs, 3 writer requests · about 312K tokens · about \$0\.42/);
    expect(renderToStaticMarkup(<EstimateLine e={est({ local: true, cost: null })} />)).toContain("no cost");
    const unknown = renderToStaticMarkup(<EstimateLine e={est({ tokens: null, cost: null })} />);
    expect(unknown).toContain("tokens unknown");
    expect(unknown).toContain("cost unknown");
  });

  it("shows each change with its evidence, and why the others were dropped", () => {
    const h = html(proposal());
    expect(h).toContain("+ Call this first.");
    expect(h).toContain("answered without looking");
    expect(h).toContain("1 dropped");
    expect(h).toContain("answer of a test question");
    expect(h).toContain("210K of 500K tokens used");
    expect(h).toContain("Measure 3 times");
  });

  it("offers no measurement while it runs or when nothing was composed", () => {
    expect(html(proposal({ status: "running" }))).not.toContain("Measure 3 times");
    expect(html(proposal({ candidates: [] }))).not.toContain("Measure 3 times");
  });

  it("shows the mean of the repeated runs with every value", () => {
    const m = renderToStaticMarkup(<MeasureLine m={{ status: "done", runs: 3, base: [0.5, 0.6, 0.7], bundle: [0.7, 0.8, 0.9], spentTokens: 1 }} />);
    expect(m).toContain("60% before, 80% after");
    expect(m).toContain("50%, 60%, 70% → 70%, 80%, 90%");
  });
});
