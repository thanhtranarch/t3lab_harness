import { describe, expect, it } from "vitest";
import { costOf, formatCost, priceFor, PriceTableSchema } from "./pricing.js";

describe("pricing", () => {
  it("finds a price and computes the cost per million tokens", () => {
    const t = PriceTableSchema.parse({ prices: [{ accountId: "anthropic", model: "m", inputPerMTok: 3, outputPerMTok: 15 }] });
    expect(t.currency).toBe("USD");
    const p = priceFor(t, "anthropic", "m")!;
    expect(costOf(p, 10_000, 2_000)).toBeCloseTo(0.06, 6);
    expect(priceFor(t, "anthropic", "other")).toBeUndefined();
    expect(priceFor(t, undefined, "m")).toBeUndefined();
  });
  it("refuses bad currencies and formats costs", () => {
    expect(PriceTableSchema.safeParse({ currency: "usd" }).success).toBe(false);
    expect(formatCost(0.0423, "USD", "en-US")).toBe("$0.0423");
    expect(formatCost(1250, "VND", "vi-VN")).toMatch(/1\.250/);
  });
});
