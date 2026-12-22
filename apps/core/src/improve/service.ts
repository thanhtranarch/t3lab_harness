import { join } from "node:path";
import type { AgentProfile, Candidate, EvalCaseResult, EvalRun, HarnessProposal, ImproveProposal, LearningReviewedPayload, ModelInfo, ModelResponsePayload, PerfRow, PerfStats, ProfileVersion, Scorecard, ScorecardKey, RunFinishedPayload, RunStartedPayload, ToolResultPayload } from "@t3lab/protocol";
import { EMPTY_PRICES, HARNESS_MEASURE_RUNS, costOf, isLocalWhere, priceFor, type HarnessEstimate, type HarnessMeasure, type PriceTable } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Store } from "../bus/store.js";
import { DrawingIndex } from "../drawings/index.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { EVAL_CASES } from "./cases.js";
import { SCORECARD_EVENTS, buildScorecard } from "./scorecard.js";
import { evalToolNames, summarize, traceCase } from "./evals.js";
import { composeHarness, type Trajectory } from "./harness.js";
import { optimizerPrompt, parseModelCandidates, pickBest, searchCandidates } from "./optimizer.js";
import { ProfileStore } from "./profiles.js";

/** The part of the eval set an optimizer may read, and the part it never sees (HX07). */
const VISIBLE = EVAL_CASES.filter((c) => !c.hidden);
const HIDDEN_IDS = new Set(EVAL_CASES.filter((c) => c.hidden).map((c) => c.id));

/** Tokens an improvement may still spend, probes and writer together. */
interface Budget {
  left: number;
  max: number;
}

function spend(b: Budget | undefined, tokens: number): void {
  if (b) b.left -= tokens;
}

function checkBudget(b: Budget | undefined): void {
  if (b && b.left <= 0) throw new Error(`Stopped at the limit of ${b.max} tokens. Nothing was changed.`);
}

export interface ImproveOptions {
  /** improve/profile.json goes here; none keeps profiles in memory (tests). */
  dataDir?: string;
}

/**
 * The self-improvement module: eval runs, optimizer proposals and real-use stats.
 * It proposes; only improve.apply (a user action) changes the active profile.
 */
export class ImproveService {
  readonly profiles: ProfileStore;
  private readonly runs = new Map<string, EvalRun>();
  private readonly proposals = new Map<string, ImproveProposal>();
  private readonly jobs = new Map<string, AbortController>();

  constructor(
    private readonly providers: ProviderRegistry,
    private readonly store: Store,
    opts: ImproveOptions = {},
  ) {
    this.profiles = new ProfileStore(opts.dataDir ? join(opts.dataDir, "improve", "profile.json") : undefined);
  }

  /** What the native agent reads at every turn. */
  nativeSettings = () => this.profiles.current()?.profile;

  cases() {
    return EVAL_CASES;
  }

  profile(): { current: ProfileVersion | null; history: ProfileVersion[] } {
    return { current: this.profiles.current(), history: this.profiles.list() };
  }

  setProfile(p: AgentProfile): ProfileVersion {
    if (!this.providers.get(p.accountId)) throw new Error(`Unknown provider account: ${p.accountId}`);
    return this.profiles.set(p, "manual");
  }

  private baseProfile(given?: AgentProfile): AgentProfile {
    const p = given ?? this.profiles.current()?.profile;
    if (!p) throw new Error("Pick a provider and model for the agent profile first.");
    if (!this.providers.get(p.accountId)) throw new Error(`Unknown provider account: ${p.accountId}`);
    return p;
  }

  /** Starts an eval run and returns it at once; poll evalRun(id). */
  runEvals(profile?: AgentProfile, caseIds?: string[]): EvalRun {
    const p = this.baseProfile(profile);
    const run = this.newRun(p);
    const ac = new AbortController();
    this.jobs.set(run.id, ac);
    void this.fill(run, caseIds, ac.signal).finally(() => this.jobs.delete(run.id));
    return run;
  }

  evalRun(id: string): EvalRun {
    const r = this.runs.get(id);
    if (!r) throw new Error("Eval run not found");
    return r;
  }

  private newRun(profile: AgentProfile): EvalRun {
    const run: EvalRun = { id: `eval_${ulid()}`, profile, status: "running", startedAt: new Date().toISOString(), results: [] };
    this.runs.set(run.id, run);
    // Keep the last 30 runs.
    for (const k of [...this.runs.keys()].slice(0, Math.max(0, this.runs.size - 30))) this.runs.delete(k);
    return run;
  }

  private async fill(run: EvalRun, caseIds: string[] | undefined, signal: AbortSignal, o: { budget?: Budget; trace?: (t: Trajectory) => void } = {}): Promise<EvalRun> {
    const cases = caseIds?.length ? EVAL_CASES.filter((c) => caseIds.includes(c.id)) : EVAL_CASES;
    const drawings = new DrawingIndex();
    try {
      for (const c of cases) {
        if (signal.aborted) break;
        checkBudget(o.budget);
        const { result, trajectory } = await traceCase(c, run.profile, { providers: this.providers, drawings }, signal);
        spend(o.budget, result.tokensIn + result.tokensOut);
        run.results.push(result);
        o.trace?.(trajectory);
        run.summary = summarize(run.results);
      }
      run.status = signal.aborted ? "cancelled" : "done";
    } catch (err) {
      run.status = "failed";
      run.error = err instanceof Error ? err.message : String(err);
    }
    run.summary = summarize(run.results);
    run.finishedAt = new Date().toISOString();
    return run;
  }

  /**
   * Measures the current profile, makes candidates (with an optimizer model or the
   * built-in search), measures each and picks the best. Returns at once; poll proposal(id).
   */
  optimize(opts: { optimizer?: { accountId: string; model: string }; candidates: number }): ImproveProposal {
    const base = this.baseProfile();
    if (opts.optimizer && !this.providers.get(opts.optimizer.accountId)) throw new Error(`Unknown provider account: ${opts.optimizer.accountId}`);
    const proposal: ImproveProposal = {
      id: `prop_${ulid()}`,
      status: "running",
      method: opts.optimizer ? "model" : "search",
      startedAt: new Date().toISOString(),
      step: "Measuring the current profile",
      baseline: { profile: base, rationale: "Current profile" },
      candidates: [],
    };
    this.proposals.set(proposal.id, proposal);
    const ac = new AbortController();
    this.jobs.set(proposal.id, ac);
    void this.explore(proposal, opts, ac.signal)
      .catch((err: unknown) => {
        proposal.status = "failed";
        proposal.error = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        delete proposal.step;
        this.jobs.delete(proposal.id);
      });
    return proposal;
  }

  private async measure(c: Candidate, signal: AbortSignal, o: Parameters<ImproveService["fill"]>[3] = {}): Promise<EvalCaseResult[]> {
    const run = this.newRun(c.profile);
    c.runId = run.id;
    await this.fill(run, undefined, signal, o);
    if (run.status === "failed") throw new Error(run.error);
    c.summary = run.summary!;
    c.check = summarize(run.results.filter((r) => HIDDEN_IDS.has(r.caseId)));
    return run.results;
  }

  private async explore(p: ImproveProposal, opts: { optimizer?: { accountId: string; model: string }; candidates: number }, signal: AbortSignal): Promise<void> {
    const base = p.baseline.profile;
    // The optimizer reads only the visible part; the hidden part guards the pick.
    const results = (await this.measure(p.baseline, signal)).filter((r) => !HIDDEN_IDS.has(r.caseId));
    const models = await this.models(base.accountId);
    p.step = "Making candidates";
    let candidates: Candidate[];
    if (opts.optimizer) {
      const text = await this.ask(opts.optimizer, optimizerPrompt(base, results, VISIBLE, summarize(results), models, opts.candidates), signal);
      candidates = parseModelCandidates(text, base, models, opts.candidates);
    } else {
      candidates = searchCandidates(base, results, VISIBLE, models, opts.candidates);
    }
    p.candidates = candidates;
    for (const [i, c] of candidates.entries()) {
      if (signal.aborted) break;
      p.step = `Measuring candidate ${i + 1} of ${candidates.length}`;
      await this.measure(c, signal);
    }
    if (signal.aborted) {
      p.status = "dismissed";
      return;
    }
    const best = pickBest(p.baseline.summary!, candidates, p.baseline.check);
    if (best !== undefined) p.best = best;
    p.status = "ready";
  }

  /**
   * Harness² phase 1 (harness.ts): two candidates of instructions and tool guidance, a probe of each,
   * one composed bundle with its evidence, then the whole eval set for the bundle. Returns at once;
   * poll proposal(id). The result is a proposal like any other: apply() and undo.
   */
  improveHarness(o: { writer?: { accountId: string; model: string }; maxTokens: number }): ImproveProposal {
    const base = this.baseProfile();
    const writer = o.writer ?? { accountId: base.accountId, model: base.model };
    for (const id of [base.accountId, writer.accountId]) {
      const a = this.providers.account(id);
      if (!a) throw new Error(`Unknown provider account: ${id}`);
      // Rule 4.3.6: no unattended runs on a person's subscription.
      if (a.kind === "chatgpt-plan") throw new Error("Pick a local model or an API account: this runs many requests by itself, which a personal subscription is not for.");
    }
    const harness: HarnessProposal = { writer, changes: [], spentTokens: 0, maxTokens: o.maxTokens };
    const p: ImproveProposal = {
      id: `prop_${ulid()}`, status: "running", method: "harness", startedAt: new Date().toISOString(), step: "Measuring the current profile",
      baseline: { profile: base, rationale: "Current profile" }, candidates: [], harness,
    };
    this.proposals.set(p.id, p);
    const ac = new AbortController();
    this.jobs.set(p.id, ac);
    const budget: Budget = { left: o.maxTokens, max: o.maxTokens };
    void this.exploreHarness(p, harness, budget, ac.signal)
      .catch((err: unknown) => {
        p.status = ac.signal.aborted ? "dismissed" : "failed";
        if (!ac.signal.aborted) p.error = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        harness.spentTokens = o.maxTokens - budget.left;
        delete p.step;
        this.jobs.delete(p.id);
      });
    return p;
  }

  /** The runs and tokens of improveHarness(), from the last eval run with the same model. */
  harnessEstimate(writer: { accountId: string; model: string } | undefined, prices: PriceTable = EMPTY_PRICES): HarnessEstimate {
    const base = this.baseProfile();
    const w = writer ?? base;
    const runs = 2 * EVAL_CASES.length + 2 * VISIBLE.length;
    // A run of the whole set says more than one of a few cases.
    const past = [...this.runs.values()].reverse().filter((r) => r.results.length && r.status !== "running" && r.profile.accountId === base.accountId && r.profile.model === base.model);
    const last = past.find((r) => r.results.length === EVAL_CASES.length) ?? past[0];
    const mean = (k: "tokensIn" | "tokensOut") => last!.results.reduce((s, r) => s + r[k], 0) / last!.results.length;
    const tokens = last ? Math.round((mean("tokensIn") + mean("tokensOut")) * runs) : null;
    const local = [base.accountId, w.accountId].every((id) => {
      const where = this.providers.account(id)?.where;
      return !!where && isLocalWhere(where);
    });
    const price = priceFor(prices, base.accountId, base.model);
    return {
      runs, writerRequests: 3, measureRuns: 2 * HARNESS_MEASURE_RUNS * HIDDEN_IDS.size, tokens, local,
      cost: last && price && !local ? { value: costOf(price, mean("tokensIn") * runs, mean("tokensOut") * runs), currency: prices.currency } : null,
      maxTokens: tokens ? Math.max(100_000, Math.ceil((tokens * 1.5) / 50_000) * 50_000) : 1_000_000,
    };
  }

  /** HX11: the base profile and the composed one on the hidden check part, `runs` times each, in turns. Poll proposal(id). */
  measureHarness(proposalId: string, runs: number): ImproveProposal {
    const p = this.proposal(proposalId);
    const c = p.candidates[0];
    if (!p.harness || !c?.summary || p.status === "running") throw new Error("There is no composed harness to measure");
    if (this.jobs.has(p.id)) throw new Error("It is being measured already");
    const m: HarnessMeasure = { status: "running", runs, base: [], bundle: [], spentTokens: 0 };
    p.harness.measure = m;
    const max = p.harness.maxTokens;
    const budget: Budget = { left: max, max };
    const ac = new AbortController();
    this.jobs.set(p.id, ac);
    const once = async (profile: AgentProfile, into: number[]) => {
      const run = this.newRun(profile);
      await this.fill(run, [...HIDDEN_IDS], ac.signal, { budget });
      m.spentTokens = max - budget.left;
      if (run.status === "failed") throw new Error(run.error);
      if (!ac.signal.aborted) into.push(run.summary!.accuracy);
    };
    void (async () => {
      for (let i = 0; i < runs && !ac.signal.aborted; i++) {
        await once(p.baseline.profile, m.base);
        await once(c.profile, m.bundle);
      }
      m.status = ac.signal.aborted ? "cancelled" : "done";
    })()
      .catch((err: unknown) => {
        m.status = "failed";
        m.error = err instanceof Error ? err.message : String(err);
      })
      .finally(() => this.jobs.delete(p.id));
    return p;
  }

  private async exploreHarness(p: ImproveProposal, h: HarnessProposal, budget: Budget, signal: AbortSignal): Promise<void> {
    const base = p.baseline.profile;
    const reference: Trajectory[] = [];
    await this.measure(p.baseline, signal, { budget, trace: (t) => void (HIDDEN_IDS.has(t.caseId) || reference.push(t)) });
    const stopped = () => {
      h.spentTokens = budget.max - budget.left;
      if (signal.aborted) throw new Error("Stopped");
    };
    stopped();
    const { changes, profile } = await composeHarness(base, reference, {
      cases: VISIBLE,
      allCases: EVAL_CASES,
      tools: await evalToolNames(),
      step: (s) => void (p.step = s),
      ask: async (prompt) => {
        checkBudget(budget);
        const text = await this.ask(h.writer, prompt, signal, (n) => spend(budget, n));
        stopped();
        return text;
      },
      run: async (profile) => {
        const run = this.newRun(profile);
        const out: Trajectory[] = [];
        await this.fill(run, VISIBLE.map((c) => c.id), signal, { budget, trace: (t) => out.push(t) });
        if (run.status === "failed") throw new Error(run.error);
        stopped();
        return out;
      },
    });
    h.changes = changes;
    if (profile) {
      p.step = "Measuring the composed harness";
      const c: Candidate = { profile, rationale: "Composed from the changes below that the runs support." };
      p.candidates = [c];
      await this.measure(c, signal, { budget });
      stopped();
      const best = pickBest(p.baseline.summary!, p.candidates, p.baseline.check);
      if (best !== undefined) p.best = best;
    }
    p.status = "ready";
  }

  private async models(accountId: string): Promise<ModelInfo[]> {
    try {
      return (await this.providers.get(accountId)?.listModels()) ?? [];
    } catch {
      return [];
    }
  }

  /** One plain request to the optimizer model; the answer text. */
  private async ask(o: { accountId: string; model: string }, prompt: string, signal: AbortSignal, onTokens?: (n: number) => void): Promise<string> {
    let text = "";
    let tokens = 0;
    // A background job: it waits behind chats on a local server (4.5).
    for await (const ev of this.providers.chat(o.accountId, { model: o.model, messages: [{ role: "user", parts: [{ type: "text", text: prompt }] }], signal }, "background")) {
      if (ev.type === "text_delta") text += ev.text;
      // A provider may report its usage more than once, each time for the whole request.
      if (ev.type === "usage") tokens = ev.inputTokens + ev.outputTokens;
      if (ev.type === "error") throw new Error(`Optimizer model: ${ev.message}`);
    }
    onTokens?.(tokens);
    return text;
  }

  proposal(id: string): ImproveProposal {
    const p = this.proposals.get(id);
    if (!p) throw new Error("Proposal not found");
    return p;
  }

  listProposals(): ImproveProposal[] {
    return [...this.proposals.values()].reverse();
  }

  /** The user's decision: the chosen candidate becomes the active profile (undo goes back). */
  apply(proposalId: string, candidate: number): ProfileVersion {
    const p = this.proposal(proposalId);
    if (p.status !== "ready") throw new Error("The proposal is not ready");
    const c = p.candidates[candidate];
    if (!c?.summary) throw new Error("No such measured candidate");
    p.status = "applied";
    return this.profiles.set(c.profile, `proposal ${p.id}, candidate ${candidate + 1}`);
  }

  dismiss(proposalId: string): ImproveProposal {
    const p = this.proposal(proposalId);
    this.jobs.get(p.id)?.abort();
    if (p.status !== "applied") p.status = "dismissed";
    return p;
  }

  cancel(id: string): boolean {
    const j = this.jobs.get(id);
    j?.abort();
    return !!j;
  }

  /** Names of the skills and recipes the scorecard lists even when unused; the app sets it. */
  knownItems: () => ScorecardKey[] = () => [];

  /** Skill and recipe scorecard (LM25): from the event store, with the eval score of cases tagged skill:<id> or recipe:<id>. */
  scorecard(days: number): Scorecard {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const events = this.store.recentEvents(SCORECARD_EVENTS, since);
    const latest = [...this.runs.values()].reverse().find((r) => r.status === "done");
    const evalScore = (k: ScorecardKey): number | null => {
      if (!latest) return null;
      const ids = new Set(EVAL_CASES.filter((c) => c.tags.includes(`${k.kind}:${k.id}`)).map((c) => c.id));
      const rs = latest.results.filter((r) => ids.has(r.caseId));
      return rs.length ? rs.reduce((s, r) => s + r.score, 0) / rs.length : null;
    };
    return buildScorecard({ events, since, known: this.knownItems(), evalScore });
  }

  /** Real use, from the event store: time and tokens per model, time and errors per tool. */
  stats(days: number): PerfStats {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const events = this.store.recentEvents(["run.started", "run.finished", "run.failed", "tool.result", "tool.error", "model.response", "learning.reviewed"], since);
    // The learning review's own calls (7.6): not runs, so counted apart.
    const learning = { reviews: 0, tokensIn: 0, tokensOut: 0, memories: 0, skills: 0, local: 0 };
    const started = new Map<string, { key: string; ts: number }>();
    const models = new Map<string, { ms: number[]; tin: number; tout: number; errors: number }>();
    const tools = new Map<string, { ms: number[]; errors: number }>();
    // Per-request numbers of the inference queue (4.5), per model.
    const requests = new Map<string, { queued: number[]; ttft: number[]; tps: number[] }>();
    const row = <T>(m: Map<string, T>, k: string, init: () => T) => m.get(k) ?? (m.set(k, init()), m.get(k)!);
    let runs = 0;
    for (const e of events) {
      if (e.type === "run.started") {
        const p = e.payload as RunStartedPayload;
        started.set(e.runId ?? "", { key: p.model ?? p.agentId ?? e.to?.label ?? "?", ts: Date.parse(e.ts) });
      } else if (e.type === "run.finished" || e.type === "run.failed") {
        const s = started.get(e.runId ?? "");
        if (!s) continue;
        runs++;
        const r = row(models, s.key, () => ({ ms: [], tin: 0, tout: 0, errors: 0 }));
        r.ms.push(Date.parse(e.ts) - s.ts);
        if (e.type === "run.failed") r.errors++;
        else {
          const f = e.payload as RunFinishedPayload;
          r.tin += f.inputTokens ?? 0;
          r.tout += f.outputTokens ?? 0;
        }
      } else if (e.type === "learning.reviewed") {
        const p = e.payload as LearningReviewedPayload;
        learning.reviews++;
        learning.tokensIn += p.inputTokens;
        learning.tokensOut += p.outputTokens;
        if (p.memoryId) learning.memories++;
        if (p.skillProposalId) learning.skills++;
        if (p.local) learning.local++;
      } else if (e.type === "model.response") {
        const p = e.payload as ModelResponsePayload;
        const r = row(requests, p.model, () => ({ queued: [], ttft: [], tps: [] }));
        r.queued.push(p.queuedMs);
        if (p.ttftMs !== null) r.ttft.push(p.ttftMs);
        if (p.tokensPerSec !== null) r.tps.push(p.tokensPerSec);
      } else {
        const p = e.payload as ToolResultPayload;
        const r = row(tools, p.toolId, () => ({ ms: [], errors: 0 }));
        r.ms.push(p.durationMs);
        if (p.isError) r.errors++;
      }
    }
    const pct = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(xs.length * q) - 1)] ?? 0;
    const avg = (xs: number[]) => Math.round(xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length));
    const toRow = (key: string, ms: number[], errors: number, tin = 0, tout = 0): PerfRow => ({
      key, runs: ms.length, avgMs: avg(ms), p95Ms: pct(ms, 0.95), tokensIn: Math.round(tin / Math.max(1, ms.length)), tokensOut: Math.round(tout / Math.max(1, ms.length)), errors,
    });
    return {
      since,
      runs,
      ...(learning.reviews ? { learning } : {}),
      models: [...models]
        .map(([k, v]) => {
          const r = toRow(k, v.ms, v.errors, v.tin, v.tout);
          const q = requests.get(k);
          if (q?.queued.length) r.queuedMs = avg(q.queued);
          if (q?.ttft.length) r.ttftMs = avg(q.ttft);
          if (q?.tps.length) r.tokensPerSec = Math.round((q.tps.reduce((s, v) => s + v, 0) / q.tps.length) * 10) / 10;
          return r;
        })
        .sort((a, b) => b.runs - a.runs),
      tools: [...tools].map(([k, v]) => toRow(k, v.ms, v.errors)).sort((a, b) => b.avgMs * b.runs - a.avgMs * a.runs),
    };
  }
}
