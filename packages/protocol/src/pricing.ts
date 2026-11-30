/**
 * Model prices the user enters (per million tokens), so runs and the agent router can show and
 * limit cost in money, not only tokens. Nothing is fetched: providers do not publish prices in
 * their model lists, and prices change, so the user keeps them.
 */
import { z } from "zod";

export const ModelPriceSchema = z.object({
  accountId: z.string().min(1).max(200),
  model: z.string().min(1).max(300),
  /** Price of one million input tokens, in the table's currency. */
  inputPerMTok: z.number().min(0).max(1_000_000_000),
  outputPerMTok: z.number().min(0).max(1_000_000_000),
});
export type ModelPrice = z.infer<typeof ModelPriceSchema>;

export const PriceTableSchema = z.object({
  /** ISO 4217 code, e.g. USD or VND. */
  currency: z.string().regex(/^[A-Z]{3}$/, "A 3-letter currency code, e.g. USD or VND").default("USD"),
  prices: z.array(ModelPriceSchema).max(500).default([]),
});
export type PriceTable = z.infer<typeof PriceTableSchema>;

export const EMPTY_PRICES: PriceTable = { currency: "USD", prices: [] };

export function priceFor(table: PriceTable, accountId: string | undefined, model: string | undefined): ModelPrice | undefined {
  if (!accountId || !model) return undefined;
  return table.prices.find((p) => p.accountId === accountId && p.model === model);
}

export function costOf(p: Pick<ModelPrice, "inputPerMTok" | "outputPerMTok">, tokensIn: number, tokensOut: number): number {
  return (Math.max(0, tokensIn) * p.inputPerMTok + Math.max(0, tokensOut) * p.outputPerMTok) / 1_000_000;
}

/** "$0.042", "1.250 ₫" … with Intl when the currency is known to it. */
export function formatCost(value: number, currency: string, locale?: string): string {
  const digits = value !== 0 && Math.abs(value) < 1 ? 4 : 2;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: currency === "VND" ? 0 : digits, minimumFractionDigits: 0 }).format(value);
  } catch {
    return `${value.toFixed(digits)} ${currency}`;
  }
}
