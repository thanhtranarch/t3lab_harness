/**
 * Agent router (docs/review-opencode-harnessrouter.md P1). Measures native profiles and
 * external agents on the BIM eval cases per task tag, proposes the cheapest target that is as
 * accurate as the best, and keeps the table the user accepted in routing.json. It never
 * applies a proposal by itself.
 */
import { readFileSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  AUTO_AGENT_ID, ROUTE_TAGS, chooseRoute, costOf, isLocalWhere, priceFor, proposeRoutes, routeKey, type PriceTable,
  type AgentProfile, type EvalCaseResult, type RouteDecision, type RouteScore, type RouteTarget, type RoutingEval, type RoutingTable,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { AgentRegistry } from "../agents/runtime.js";
import { DrawingIndex } from "../drawings/index.js";
import { EVAL_CASES } from "../improve/cases.js";
import { runCase } from "../improve/evals.js";
import { DEFAULT_TUNING } from "../improve/profiles.js";
import type { ProviderRegistry } from "../providers/registry.js";

export interface RouterOptions {
  providers: ProviderRegistry;
  agents?: AgentRegistry;
  /** The native agent's tuning (instructions, steps, tool result size) for native targets. */
  nativeProfile?: () => AgentProfile | undefined;
  /** routing.json; none keeps the table in memory (tests). */
  file?: string | null;
  /** Tests replace the eval runner. */
  runCase?: typeof runCase;
  /** The user's model prices: native targets with a price get a cost per case. */
  prices?: () => PriceTable;
}

const EMPTY: RoutingTable = { routes: {} };

export class RouterService {
  private table: RoutingTable = EMPTY;
  private readonly evals = new Map<string, RoutingEval>();
  private readonly jobs = new Map<string, AbortController>();
  private latestId: string | undefined;
  /** The scores of the last finished comparison (Auto model reads them), kept in routing-scores.json. */
  private lastScores: RouteScore[] = [];

  constructor(private readonly o: RouterOptions) {}

  load(): void {
    if (!this.o.file) return;
    try {
      const raw = JSON.parse(readFileSync(this.o.file, "utf8")) as RoutingTable;
      if (raw && typeof raw === "object" && raw.routes && typeof raw.routes === "object") this.table = raw;
    } catch {
      /* no file yet, or unreadable: start empty */
    }
    try {
      const raw = JSON.parse(readFileSync(scoresFile(this.o.file), "utf8")) as { scores?: RouteScore[] };
      if (Array.isArray(raw.scores)) this.lastScores = raw.scores;
    } catch {
      /* none yet */
    }
  }

  /** Per tag and target, what the last finished comparison measured. */
  scores(): RouteScore[] {
    return this.lastScores;
  }

  /** Tests and the eval runner: keep these as the last measured scores. */
  setScores(scores: RouteScore[]): void {
    this.lastScores = scores;
    if (!this.o.file) return;
    const file = scoresFile(this.o.file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify({ scores, at: new Date().toISOString() }, null, 1));
    renameSync(`${file}.tmp`, file);
  }

  get(): { table: RoutingTable; latest?: RoutingEval } {
    const latest = this.latestId ? this.evals.get(this.latestId) : undefined;
    return { table: this.table, ...(latest ? { latest } : {}) };
  }

  apply(table: RoutingTable): RoutingTable {
    for (const t of [...Object.values(table.routes), ...(table.fallback ? [table.fallback] : [])]) this.check(t!);
    this.table = { ...table, updatedAt: new Date().toISOString() };
    if (this.o.file) {
      mkdirSync(dirname(this.o.file), { recursive: true });
      const tmp = `${this.o.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.table, null, 2));
      renameSync(tmp, this.o.file);
    }
    return this.table;
  }

  /**
   * The target for `agentId: "auto"`. Undefined when the table is empty or its target is gone
   * (the caller then uses the chat's own model).
   */
  route(text: string, grounded?: boolean): RouteDecision | undefined {
    const d = chooseRoute(this.table, text, grounded ? { grounded } : {});
    if (!d) return undefined;
    try {
      this.check(d.target);
      return d;
    } catch {
      return undefined;
    }
  }

  evaluate(targets: RouteTarget[], caseIds?: string[]): RoutingEval {
    const filled = targets.map((t) => this.fill(t));
    const cases = caseIds?.length ? EVAL_CASES.filter((c) => caseIds.includes(c.id)) : EVAL_CASES;
    if (!cases.length) throw new Error("No eval cases match");
    const ev: RoutingEval = { id: ulid(), status: "running", startedAt: new Date().toISOString(), targets: filled, done: 0, total: cases.length * filled.length, scores: [] };
    this.evals.set(ev.id, ev);
    this.latestId = ev.id;
    const ac = new AbortController();
    this.jobs.set(ev.id, ac);
    void this.run(ev, cases, ac.signal).finally(() => this.jobs.delete(ev.id));
    return ev;
  }

  eval(id: string): RoutingEval {
    const ev = this.evals.get(id);
    if (!ev) throw new Error(`Unknown routing eval: ${id}`);
    return ev;
  }

  cancel(id: string): RoutingEval {
    const ev = this.eval(id);
    this.jobs.get(id)?.abort();
    return ev;
  }

  /** Waits for every running comparison (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.jobs.size) await new Promise((r) => setTimeout(r, 20));
  }

  private async run(ev: RoutingEval, cases: typeof EVAL_CASES, signal: AbortSignal): Promise<void> {
    const run = this.o.runCase ?? runCase;
    const drawings = new DrawingIndex();
    const results = new Map<string, EvalCaseResult[]>();
    try {
      for (const target of ev.targets) {
        const profile = this.profileFor(target);
        const list: EvalCaseResult[] = [];
        results.set(routeKey(target), list);
        for (const c of cases) {
          if (signal.aborted) break;
          list.push(await run(c, profile, { providers: this.o.providers, drawings, ...(this.o.agents ? { agents: this.o.agents } : {}) }, signal, target.kind === "agent" ? target.agentId : undefined));
          ev.done++;
          ev.scores = scoreTags(ev.targets, results, cases, this.o.prices?.());
        }
      }
      ev.scores = scoreTags(ev.targets, results, cases, this.o.prices?.());
      ev.proposal = proposeRoutes(ev.scores);
      if (!signal.aborted && ev.scores.length) this.setScores(ev.scores);
      ev.status = signal.aborted ? "cancelled" : "done";
    } catch (err) {
      ev.status = "failed";
      ev.error = err instanceof Error ? err.message : String(err);
    } finally {
      ev.finishedAt = new Date().toISOString();
    }
  }

  private profileFor(t: RouteTarget): AgentProfile {
    const base = this.o.nativeProfile?.();
    const tuning = base ? { reasoning: base.reasoning, instructions: base.instructions, ...(base.toolGuidance ? { toolGuidance: base.toolGuidance } : {}), maxSteps: base.maxSteps, toolResultChars: base.toolResultChars } : { ...DEFAULT_TUNING };
    return t.kind === "native" ? { ...tuning, accountId: t.accountId, model: t.model } : { ...tuning, accountId: base?.accountId ?? "", model: base?.model ?? "" };
  }

  /** Validates a target and marks native ones that run on this PC or the office network. */
  private fill(t: RouteTarget): RouteTarget {
    this.check(t);
    if (t.kind !== "native") return t;
    const where = this.o.providers.account(t.accountId)?.where;
    return { ...t, local: !!where && isLocalWhere(where) };
  }

  private check(t: RouteTarget): void {
    if (t.kind === "native") {
      if (!this.o.providers.get(t.accountId)) throw new Error(`Unknown provider account: ${t.accountId}`);
    } else {
      if (t.agentId === AUTO_AGENT_ID || t.agentId === "native") throw new Error(`"${t.agentId}" is not an agent to route to; pick a model for the native agent instead`);
      if (!this.o.agents?.get(t.agentId)) throw new Error(`Unknown agent: ${t.agentId}`);
    }
  }
}

/** Per target and tag: mean score, time, tokens and errors over the cases with that tag. */
export function scoreTags(targets: RouteTarget[], results: Map<string, EvalCaseResult[]>, cases: typeof EVAL_CASES, prices?: PriceTable): RouteScore[] {
  const tagOf = new Map(cases.map((c) => [c.id, c.tags.filter((t) => (ROUTE_TAGS as readonly string[]).includes(t))]));
  // Cases without a router tag (e.g. "brief") count as "other".
  for (const [id, tags] of tagOf) if (!tags.length) tagOf.set(id, ["other"]);
  const out: RouteScore[] = [];
  for (const target of targets) {
    const rows = results.get(routeKey(target)) ?? [];
    const price = prices && target.kind === "native" && !target.local ? priceFor(prices, target.accountId, target.model) : undefined;
    const byTag = new Map<string, EvalCaseResult[]>();
    for (const r of rows) for (const tag of tagOf.get(r.caseId) ?? []) byTag.set(tag, [...(byTag.get(tag) ?? []), r]);
    for (const [tag, rs] of byTag) {
      const n = rs.length;
      out.push({
        target, tag, cases: n,
        accuracy: Math.round((rs.reduce((s, r) => s + r.score, 0) / n) * 1000) / 1000,
        avgMs: Math.round(rs.reduce((s, r) => s + r.durationMs, 0) / n),
        tokensPerCase: Math.round(rs.reduce((s, r) => s + r.tokensIn + r.tokensOut, 0) / n),
        errors: rs.filter((r) => r.error).length,
        ...(price ? { costPerCase: costOf(price, rs.reduce((s, r) => s + r.tokensIn, 0) / n, rs.reduce((s, r) => s + r.tokensOut, 0) / n) } : {}),
      });
    }
  }
  return out;
}

export const routingFile = (dataDir: string) => join(dataDir, "routing.json");
const scoresFile = (file: string) => file.replace(/\.json$/, "") + "-scores.json";
