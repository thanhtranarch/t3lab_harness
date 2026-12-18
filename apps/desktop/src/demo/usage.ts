/**
 * Sample Usage numbers for the demo (/demo): Connections → AI services → Usage. Written here, not
 * recorded by scripts/record-demo.mjs, so re-recording the fixture keeps them; the times follow the
 * moment the demo is opened.
 */
import type { UsageEntry, UsageSummary } from "@t3lab/protocol";
import type { DemoFixture } from "./socket";

export function usageDemo(now = new Date()): UsageSummary {
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const e = (key: string, label: string, requests: number, tokensIn: number, tokensOut: number, prevTokens: number, h: number): UsageEntry => {
    const [kind, id] = key.split(":") as ["account" | "agent", string];
    return { key, kind, id, label, requests, tokensIn, tokensOut, prevTokens, lastAt: ago(h) };
  };
  return {
    at: now.toISOString(),
    currency: "USD",
    windows: [
      { id: "5h", hours: 5, since: ago(5), entries: [e("agent:claude-code", "Your Claude Code", 4, 182_400, 21_300, 120_000, 0.4), e("account:ollama", "Ollama (this PC)", 37, 64_200, 9_800, 80_100, 0.2)] },
      {
        id: "7d",
        hours: 168,
        since: ago(168),
        entries: [
          e("agent:claude-code", "Your Claude Code", 31, 1_402_000, 168_000, 1_910_000, 0.4),
          e("account:ollama", "Ollama (this PC)", 412, 702_500, 101_200, 512_000, 0.2),
          e("agent:codex", "Your Codex", 6, 210_000, 33_000, 0, 30),
        ],
      },
    ],
  };
}

/** Adds the Usage answer to a fixture (kept apart from fixture.json, which scripts/record-demo.mjs writes). */
export function withUsageDemo(fx: DemoFixture, now = new Date()): DemoFixture {
  return { ...fx, calls: { ...fx.calls, "usage.summary": [{ params: {}, result: usageDemo(now) }] } };
}
