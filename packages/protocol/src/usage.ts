/**
 * Usage (Connections → AI services → Usage): how much each model account and each external agent
 * was used in the last 5 hours and the last 7 days, from the Core's own events. There are no plan
 * limits or "left" numbers: those need the vendor's sign-in, which T3Lab never reads (architecture
 * rule 2, roadmap decision QP5). Use outside T3Lab is not counted.
 */

/** The windows, newest first: a short one and a week. */
export const USAGE_WINDOWS = [
  { id: "5h", hours: 5 },
  { id: "7d", hours: 168 },
] as const;
export type UsageWindowId = (typeof USAGE_WINDOWS)[number]["id"];

/** One account (a model key, a plan, a local server) or one external agent, in one window. */
export interface UsageEntry {
  /** "account:<id>" or "agent:<id>". */
  key: string;
  kind: "account" | "agent";
  id: string;
  label: string;
  /** Model calls (accounts) or runs (agents). */
  requests: number;
  tokensIn: number;
  tokensOut: number;
  /** In the price table's currency; only when every call had a price. */
  cost?: number;
  /** Tokens in the window of the same length just before, for the trend. */
  prevTokens: number;
  /** The newest use, ISO time. */
  lastAt: string;
}

export interface UsageWindow {
  id: UsageWindowId;
  hours: number;
  since: string;
  entries: UsageEntry[];
}

export interface UsageSummary {
  at: string;
  /** The price table's currency (cost values). */
  currency: string;
  windows: UsageWindow[];
}

/** Tokens of an entry, in and out. */
export function usageTokens(e: Pick<UsageEntry, "tokensIn" | "tokensOut">): number {
  return e.tokensIn + e.tokensOut;
}

/** "up", "down" or "same" against the window before; "new" when there was nothing before. */
export function usageTrend(e: Pick<UsageEntry, "tokensIn" | "tokensOut" | "prevTokens">): "up" | "down" | "same" | "new" {
  const now = usageTokens(e);
  if (e.prevTokens === 0) return now > 0 ? "new" : "same";
  const ratio = now / e.prevTokens;
  if (ratio > 1.1) return "up";
  if (ratio < 0.9) return "down";
  return "same";
}
