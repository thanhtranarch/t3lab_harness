/**
 * Usage (packages/protocol/src/usage.ts): tokens and calls per model account and runs per external
 * agent, in the last 5 hours and the last 7 days, from the event store. Model accounts are counted
 * from model.response (every model call the Core makes, whoever asked); external agents (ACP,
 * process, remote) from their runs, since their model calls happen in the vendor's program. A run
 * of the native agent is not counted again: its calls are already in model.response.
 */
import {
  costOf,
  NATIVE_AGENT_ID,
  priceFor,
  USAGE_WINDOWS,
  type BusEvent,
  type ModelResponsePayload,
  type PriceTable,
  type RunFinishedPayload,
  type RunStartedPayload,
  type UsageEntry,
  type UsageSummary,
} from "@t3lab/protocol";

export const USAGE_EVENT_TYPES = ["model.response", "run.started", "run.finished"] as const;

interface Tally {
  kind: "account" | "agent";
  id: string;
  requests: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  /** False once a call had no price: the cost is then not shown. */
  priced: boolean;
  lastAt: string;
}

export interface UsageInput {
  /** Events of USAGE_EVENT_TYPES since twice the longest window, oldest first. */
  events: readonly BusEvent[];
  now: Date;
  accountLabel: (id: string) => string | undefined;
  agentLabel: (id: string) => string | undefined;
  prices: PriceTable;
}

/** The time the events must start at: two of the longest window (this one and the one before). */
export function usageSince(now: Date): string {
  const longest = Math.max(...USAGE_WINDOWS.map((w) => w.hours));
  return new Date(now.getTime() - 2 * longest * 3_600_000).toISOString();
}

export function buildUsageSummary({ events, now, accountLabel, agentLabel, prices }: UsageInput): UsageSummary {
  // External agent runs: the agent of each run, from run.started, for its run.finished.
  const agentOfRun = new Map<string, string>();
  for (const e of events) {
    if (e.type !== "run.started" || !e.runId) continue;
    const p = e.payload as RunStartedPayload;
    if (p.agentId && p.agentId !== NATIVE_AGENT_ID && !p.coordinator) agentOfRun.set(e.runId, p.agentId);
  }
  const at = now.getTime();
  const windows = USAGE_WINDOWS.map((w) => {
    const start = at - w.hours * 3_600_000;
    const prevStart = start - w.hours * 3_600_000;
    const cur = new Map<string, Tally>();
    const prev = new Map<string, number>();
    const tally = (kind: Tally["kind"], id: string): Tally => {
      const key = `${kind}:${id}`;
      let t = cur.get(key);
      if (!t) cur.set(key, (t = { kind, id, requests: 0, tokensIn: 0, tokensOut: 0, cost: 0, priced: true, lastAt: "" }));
      return t;
    };
    for (const e of events) {
      const ts = Date.parse(e.ts);
      if (!(ts >= prevStart && ts <= at)) continue;
      let kind: Tally["kind"];
      let id: string;
      let tin: number;
      let tout: number;
      let model: string | undefined;
      if (e.type === "model.response") {
        const p = e.payload as ModelResponsePayload;
        kind = "account";
        id = p.accountId;
        tin = p.inputTokens;
        tout = p.outputTokens;
        model = p.model;
      } else if (e.type === "run.finished" && e.runId && agentOfRun.has(e.runId)) {
        const p = e.payload as RunFinishedPayload;
        kind = "agent";
        id = agentOfRun.get(e.runId)!;
        tin = p.inputTokens ?? 0;
        tout = p.outputTokens ?? 0;
      } else continue;
      if (!id) continue;
      if (ts < start) {
        prev.set(`${kind}:${id}`, (prev.get(`${kind}:${id}`) ?? 0) + tin + tout);
        continue;
      }
      const t = tally(kind, id);
      t.requests++;
      t.tokensIn += tin;
      t.tokensOut += tout;
      if (e.ts > t.lastAt) t.lastAt = e.ts;
      const price = kind === "account" ? priceFor(prices, id, model) : undefined;
      if (price) t.cost += costOf(price, tin, tout);
      else t.priced = false;
    }
    const entries: UsageEntry[] = [...cur.values()]
      .map((t) => ({
        key: `${t.kind}:${t.id}`,
        kind: t.kind,
        id: t.id,
        label: (t.kind === "account" ? accountLabel(t.id) : agentLabel(t.id)) ?? t.id,
        requests: t.requests,
        tokensIn: t.tokensIn,
        tokensOut: t.tokensOut,
        ...(t.priced && t.cost > 0 ? { cost: t.cost } : {}),
        prevTokens: prev.get(`${t.kind}:${t.id}`) ?? 0,
        lastAt: t.lastAt,
      }))
      .sort((a, b) => b.tokensIn + b.tokensOut - (a.tokensIn + a.tokensOut) || b.requests - a.requests);
    return { id: w.id, hours: w.hours, since: new Date(start).toISOString(), entries };
  });
  return { at: now.toISOString(), currency: prices.currency, windows };
}
