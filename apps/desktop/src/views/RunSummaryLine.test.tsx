import type { RunSummary } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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

  it("shows the artifacts of the run: a count on the line, each one in the card", () => {
    const s = {
      ...base, tools: { ...base.tools, calls: 2 },
      artifacts: [
        { id: "art_00000000000000000000000001", title: "Door schedule", type: "csv", version: 1, action: "created" },
        { id: "art_00000000000000000000000002", title: "Report", type: "markdown", version: 4, action: "updated" },
      ],
    } as unknown as RunSummary;
    expect(renderToStaticMarkup(<RunSummaryLine summary={s} onOpenRef={noop} />)).toContain("2 tools, Artifacts (2)");
    const card = renderToStaticMarkup(<RunSummaryCard summary={s} onOpenRef={noop} exportable={false} />);
    expect(card).toContain("Artifacts (2)");
    expect(card).toContain("Door schedule");
    expect(card).toContain("csv v1");
    expect(card).toContain("markdown v4");
    expect(card).toContain("created");
    expect(card).toContain("updated");
    expect(renderToStaticMarkup(<RunSummaryCard summary={{ ...s, artifacts: [] }} onOpenRef={noop} exportable={false} />)).not.toContain("Artifacts (");
  });
});
