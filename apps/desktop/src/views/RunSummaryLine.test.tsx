import type { RunSummary } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { summaryRows } from "../core/runView";
import { RunSummaryCard, RunSummaryLine, isPlainRun } from "./RunSummaryCard";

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

describe("Run summary card: naming checks and discipline", () => {
  it("shows the discipline badge and one Naming row with pass and fail counts", () => {
    const s = { ...base, actor: { kind: "agent", id: "preset-disc-prefab", label: "Prefab" }, discipline: "prefab", naming: { passed: 37, failed: 3, checks: 2, notRun: 0 } } as unknown as RunSummary;
    const html = renderToStaticMarkup(<RunSummaryCard summary={s} onOpenRef={noop} exportable={false} />);
    expect(html).toContain(">Discipline</dt>");
    expect(html).toContain(">PRE</span>");
    expect(html).toContain(">Naming</dt>");
    expect(html).toContain("37 pass / 3 fail");
    expect(summaryRows({ ...s, naming: { passed: 0, failed: 0, checks: 1, notRun: 1 } }).find((r) => r.label === "Naming")?.value).toBe("0 pass / 0 fail, 1 check could not run");
    expect(summaryRows({ ...s, discipline: "fire" }).find((r) => r.label === "Discipline")?.value).toBe("FIRE");
  });

  it("has no Naming or Discipline row when the run has neither", () => {
    const html = renderToStaticMarkup(<RunSummaryCard summary={base} onOpenRef={noop} exportable={false} />);
    expect(html).not.toContain(">Naming</dt>");
    expect(html).not.toContain(">Discipline</dt>");
  });
});
