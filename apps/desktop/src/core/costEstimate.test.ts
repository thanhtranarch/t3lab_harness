import { describe, expect, it } from "vitest";
import type { RunSummary } from "@t3lab/protocol";
import { DEFAULT_OUTPUT_TOKENS, nextRunCost } from "./costEstimate";

const price = { inputPerMTok: 3, outputPerMTok: 15 };
const run = (count: number, tokensOut: number, recipe = false) =>
  ({ turns: { count, tokensIn: 0, tokensOut, timeMs: 0 }, ...(recipe ? { recipe: { id: "r", title: "R" } } : {}) }) as unknown as RunSummary;

describe("nextRunCost", () => {
  it("needs a price and a context estimate", () => {
    expect(nextRunCost(undefined, 1000, 10, [])).toBeUndefined();
    expect(nextRunCost(price, undefined, 10, [])).toBeUndefined();
  });

  it("prices the context and the draft as input and guesses the answer without earlier runs", () => {
    const e = nextRunCost(price, 10_000, 400, [])!;
    expect(e.tokensIn).toBe(10_100);
    expect(e.tokensOut).toBe(DEFAULT_OUTPUT_TOKENS);
    expect(e.outputGuessed).toBe(true);
    expect(e.cost).toBeCloseTo((10_100 * 3 + DEFAULT_OUTPUT_TOKENS * 15) / 1_000_000);
  });

  it("takes the answer length per turn from the chat's own model runs, not from recipes", () => {
    const e = nextRunCost(price, 0, 0, [run(2, 800), run(1, 200), run(0, 0), run(1, 0, true)])!;
    expect(e.tokensOut).toBe(300);
    expect(e.outputGuessed).toBe(false);
  });
});
