import { describe, expect, it } from "vitest";
import { usageTrend, type BusEvent } from "@t3lab/protocol";
import { buildUsageSummary, usageSince } from "../src/usage/summary.js";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
let n = 0;
function ev(type: string, ts: string, payload: object, runId?: string): BusEvent {
  return { id: `e${++n}`, seq: n, ts, conversationId: "c1", ...(runId ? { runId } : {}), from: { kind: "system" }, type, payload } as unknown as BusEvent;
}
const call = (h: number, accountId: string, tin: number, tout: number, model = "m1") =>
  ev("model.response", hoursAgo(h), { requestId: `r${n}`, accountId, model, priority: "interactive", queuedMs: 0, ttftMs: 1, durationMs: 2, inputTokens: tin, outputTokens: tout, tokensPerSec: null, finishReason: "stop" });

const labels = {
  accountLabel: (id: string) => ({ anthropic: "Anthropic key", local: "LM Studio" })[id],
  agentLabel: (id: string) => ({ "claude-code": "Claude Code" })[id],
};

describe("usage summary", () => {
  it("adds up model calls per account in the last 5 hours and 7 days, with the window before for the trend", () => {
    const events = [
      call(200, "anthropic", 1000, 1000), // before the 7-day window: the week before (trend)
      call(30, "anthropic", 100, 50),
      call(6, "anthropic", 10, 10), // in 7 days, and in the 5 hours before the last 5 (trend of 5h)
      call(2, "anthropic", 300, 200),
      call(1, "local", 40, 2),
    ];
    const s = buildUsageSummary({ events, now: NOW, ...labels, prices: { currency: "USD", prices: [] } });
    const [h5, d7] = s.windows;
    expect(h5!.id).toBe("5h");
    expect(h5!.entries.map((e) => [e.label, e.requests, e.tokensIn, e.tokensOut, e.prevTokens])).toEqual([
      ["Anthropic key", 1, 300, 200, 20],
      ["LM Studio", 1, 40, 2, 0],
    ]);
    expect(d7!.entries[0]).toMatchObject({ key: "account:anthropic", requests: 3, tokensIn: 410, tokensOut: 260, prevTokens: 2000 });
    expect(usageTrend(h5!.entries[0]!)).toBe("up");
    expect(usageTrend(d7!.entries[0]!)).toBe("down");
    expect(usageTrend(h5!.entries[1]!)).toBe("new");
  });

  it("counts external agents by their runs, never the native agent's runs twice", () => {
    const events = [
      ev("run.started", hoursAgo(3), { agentId: "claude-code" }, "a1"),
      ev("run.finished", hoursAgo(2.9), { finishReason: "stop", inputTokens: 500, outputTokens: 70 }, "a1"),
      ev("run.started", hoursAgo(2), { agentId: "native", accountId: "anthropic", model: "m1" }, "n1"),
      call(1.9, "anthropic", 80, 20),
      ev("run.finished", hoursAgo(1.8), { finishReason: "stop", inputTokens: 80, outputTokens: 20 }, "n1"),
      ev("run.started", hoursAgo(1), { agentId: "gone-agent" }, "g1"),
      ev("run.finished", hoursAgo(0.9), { finishReason: "stop" }, "g1"),
    ];
    const h5 = buildUsageSummary({ events, now: NOW, ...labels, prices: { currency: "USD", prices: [] } }).windows[0]!;
    expect(h5.entries.map((e) => [e.key, e.label, e.requests, e.tokensIn + e.tokensOut])).toEqual([
      ["agent:claude-code", "Claude Code", 1, 570],
      ["account:anthropic", "Anthropic key", 1, 100],
      ["agent:gone-agent", "gone-agent", 1, 0],
    ]);
  });

  it("shows the cost only when every call of the account has a price", () => {
    const prices = { currency: "USD", prices: [{ accountId: "anthropic", model: "m1", inputPerMTok: 3, outputPerMTok: 15 }] };
    const priced = buildUsageSummary({ events: [call(1, "anthropic", 1_000_000, 100_000)], now: NOW, ...labels, prices }).windows[0]!.entries[0]!;
    expect(priced.cost).toBeCloseTo(4.5);
    const mixed = buildUsageSummary({ events: [call(1, "anthropic", 10, 10), call(1, "anthropic", 10, 10, "m2")], now: NOW, ...labels, prices }).windows[0]!.entries[0]!;
    expect(mixed.cost).toBeUndefined();
  });

  it("reads back two weeks: the last 7 days and the 7 days before", () => {
    expect(usageSince(NOW)).toBe(hoursAgo(336));
  });
});
