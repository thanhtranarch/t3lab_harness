import { describe, expect, it } from "vitest";
import { summarizeRun } from "./runSummary.js";
import type { BusEvent } from "./events.js";

const e = (seq: number, type: BusEvent["type"], payload: unknown): BusEvent =>
  ({ id: `e${seq}`, seq, ts: new Date(Date.UTC(2026, 11, 1, 0, 0, seq)).toISOString(), conversationId: "c", runId: "r", from: { kind: "system", id: "s" }, type, payload }) as BusEvent;

describe("run summary carries the recipe suggestion", () => {
  it("is set from recipe.suggested and absent otherwise", () => {
    const base = [e(1, "run.started", {}), e(2, "run.finished", { finishReason: "stop" })];
    expect(summarizeRun(base)?.recipeSuggestion).toBeUndefined();
    const s = summarizeRun([...base, e(3, "recipe.suggested", { runId: "r", signature: "a > b", steps: ["a", "b"], count: 3 })]);
    expect(s?.recipeSuggestion).toEqual({ count: 3, steps: ["a", "b"] });
  });
});
