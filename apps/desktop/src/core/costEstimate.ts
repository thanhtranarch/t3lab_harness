import { costOf, estimateTokens, type ModelPrice, type RunSummary } from "@t3lab/protocol";

/** Output tokens assumed for the next answer when the chat has no earlier run to go by. */
export const DEFAULT_OUTPUT_TOKENS = 1000;
/** How many of the chat's latest model runs the output guess averages. */
const RECENT_RUNS = 5;

export interface CostEstimate {
  tokensIn: number;
  tokensOut: number;
  /** In the price table's currency. */
  cost: number;
  /** True when the output is the default guess, not the chat's own runs. */
  outputGuessed: boolean;
}

/**
 * What the next run is likely to cost before it is sent: the next request (the context estimate plus
 * the draft) at the input price, and the chat's usual answer length at the output price. One model
 * turn: a run that calls tools takes more turns and costs more, a recipe costs nothing.
 * Undefined without a price for the model or without a context estimate.
 */
export function nextRunCost(price: Pick<ModelPrice, "inputPerMTok" | "outputPerMTok"> | undefined, contextTokens: number | undefined, draftChars: number, runs: Iterable<RunSummary>): CostEstimate | undefined {
  if (!price || contextTokens === undefined) return undefined;
  const outs = [...runs].filter((r) => !r.recipe && r.turns.count > 0 && r.turns.tokensOut > 0).map((r) => r.turns.tokensOut / r.turns.count).slice(-RECENT_RUNS);
  const tokensIn = contextTokens + estimateTokens(draftChars);
  const tokensOut = outs.length ? Math.round(outs.reduce((a, b) => a + b, 0) / outs.length) : DEFAULT_OUTPUT_TOKENS;
  return { tokensIn, tokensOut, cost: costOf(price, tokensIn, tokensOut), outputGuessed: outs.length === 0 };
}
