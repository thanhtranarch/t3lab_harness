import type { RunSummary } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunSummaryLine, isPlainRun } from "./RunSummaryCard";

const noop = () => {};
const base = {
  runId: "r", conversationId: "c", status: "finished", actor: { kind: "model", id: "m", label: "m1" }, wallMs: 1400, startedAt: "", endedAt: "",
  turns: { count: 1, tokensIn: 1, tokensOut: 55, timeMs: 1400 }, tools: { calls: 0, failed: 0, denied: 0, stopped: 0, timeMs: 0, byTool: [] },
  approvals: { asked: 0, allowed: 0, denied: 0, open: 0, waitMs: 0 }, questions: { asked: 0, answered: 0, waitMs: 0 }, sources: [], timeline: [],
  delegations: [], orchestrations: [], checks: [], fallbacks: [], switches: [],
} as unknown as RunSummary;

describe("Run summary under an answer", () => {
  it("a plain finished answer shows nothing under it", () => {
    expect(isPlainRun(base)).toBe(true);
    expect(isPlainRun({ ...base, tools: { ...base.tools, calls: 2 } })).toBe(false);
    expect(isPlainRun({ ...base, status: "failed" })).toBe(false);
  });

  it("a run that did work is one line with Review, the full card on request", () => {
    const s = {
      ...base, tools: { ...base.tools, calls: 3 },
      changes: { changeSetId: "cs1", open: true, sets: [{ changeSetId: "cs1", open: true }] },
    } as unknown as RunSummary;
    const html = renderToStaticMarkup(<RunSummaryLine summary={s} onOpenRef={noop} onReview={noop} />);
    expect(html).toContain("3 tools, 1 change set to review");
    expect(html).toContain(">Review<");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Run summary</span>");
  });

  it("a failed run keeps its error visible", () => {
    const html = renderToStaticMarkup(<RunSummaryLine summary={{ ...base, status: "failed", endMessage: "The provider did not answer." }} onOpenRef={noop} />);
    expect(html).toContain("The provider did not answer.");
    expect(html).toContain('role="alert"');
  });
});
