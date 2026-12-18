/**
 * Auto model in the Core (packages/protocol/src/autoModel.ts has the rules): fills the pool's
 * candidates from the providers' live model lists, the user's prices and where each account
 * runs; picks the model for a message; keeps what real runs taught (auto-learning.json) and the
 * settings (auto-model.json). Memory only in tests.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  AutoModelSettingsSchema, DEFAULT_AUTO_SETTINGS, EMPTY_AUTO_STATS, ROUTE_TAGS, UNKNOWN_WINDOW,
  addOutcome, blendScore, candidateKey, chooseAutoModel, costOf, decayTally, isLocalWhere, localFirstPool, priceFor, profileTask,
  type AutoChoice, type AutoModelSettings, type AutoModelStats, type AutoRunRecord, type LearnedRow, type ModelInfo, type ModelPool, type ModelSwitchReason,
  type OutcomeTally, type PoolCandidate, type PriceTable, type RouteScore, type RouteTag, type ScoreLookup, type TaskProfile, type ToolSpec,
} from "@t3lab/protocol";
import type { ProviderRegistry } from "../providers/registry.js";

/** What the model's window and caps are, after the user's overrides (the context engine has them). */
export type ModelLimitsLookup = (accountId: string, model: string) => Promise<{ window?: number; source?: "model" | "override" | "assumed"; info?: ModelInfo }>;

export interface AutoPlanInput {
  pool: ModelPool;
  /** The chat's project is "local only" (LM08): only models on this PC or the office network. */
  localOnly?: boolean;
  text: string;
  images: number;
  grounded: boolean;
  /** The tools the run may offer (before narrowing). */
  tools: ToolSpec[];
  /** Estimated request tokens (history, instructions, tool definitions). */
  promptTokens: number;
  /** What cannot be summarised away: instructions, tool definitions and the new message. */
  mustKeepTokens?: number;
  /** Code Mode: the model must write scripts (needs tools, one more difficulty point). */
  code?: boolean;
}

export interface AutoPlan {
  choice: AutoChoice;
  profile: TaskProfile;
  scores: ScoreLookup;
  settings: AutoModelSettings;
  pool: ModelPool;
}

/** How an Auto run (or a Fixed run of the native agent, for votes) ended. */
export interface AutoRunReport {
  runId: string;
  auto: boolean;
  tag: RouteTag;
  /** The model that gave the answer. */
  accountId: string;
  model: string;
  escalatedFrom: { accountId: string; model: string; reason: ModelSwitchReason }[];
  ok: boolean;
  tokensIn: number;
  tokensOut: number;
  /** Set when every model the run used has a price. */
  cost?: number;
  costIfStrongest?: number;
  saved: { tools: number; trim: number; compact: number };
}

/** What the native agent needs from Auto (tests can give a fake). */
export interface AutoPlanner {
  settings(): AutoModelSettings;
  plan(input: AutoPlanInput): Promise<AutoPlan | { error: string }>;
  price(accountId: string, model: string): { inputPerMTok: number; outputPerMTok: number } | undefined;
  record(report: AutoRunReport): void;
}

export interface AutoModelOptions {
  providers: ProviderRegistry;
  prices?: () => PriceTable;
  /** The router's latest eval scores. */
  evalScores?: () => RouteScore[];
  limits?: ModelLimitsLookup;
  /** Data folder; none keeps everything in memory (tests). */
  dir?: string | null;
  now?: () => number;
}

interface LearningData {
  version: 1;
  tallies: Record<string, OutcomeTally>;
  runs: AutoRunRecord[];
  stats: AutoModelStats;
}

/** Real outcomes: an Auto run that finished on its model counts half; a vote or an escalation counts one. */
export const OUTCOME_WEIGHT = { finished: 0.5, vote: 1, escalation: 1 } as const;
const MAX_RUNS = 500;
const MODEL_LIST_TTL_MS = 10 * 60_000;

const tallyKey = (tag: string, accountId: string, model: string) => `${tag}|${candidateKey({ accountId, model })}`;

export class AutoModelService implements AutoPlanner {
  private data: AutoModelSettings = structuredClone(DEFAULT_AUTO_SETTINGS);
  private learning: LearningData = { version: 1, tallies: {}, runs: [], stats: structuredClone(EMPTY_AUTO_STATS) };
  private readonly lists = new Map<string, { at: number; models: ModelInfo[] }>();
  private readonly now: () => number;
  loadError: string | undefined;

  constructor(private readonly o: AutoModelOptions) {
    this.now = o.now ?? Date.now;
    if (!o.dir) return;
    try {
      const raw = JSON.parse(readFileSync(join(o.dir, "auto-model.json"), "utf8")) as unknown;
      const r = AutoModelSettingsSchema.safeParse(raw);
      if (r.success) this.data = r.data;
      else this.loadError = `auto-model.json: ${r.error.message}`;
    } catch {
      /* first start */
    }
    try {
      const raw = JSON.parse(readFileSync(join(o.dir, "auto-learning.json"), "utf8")) as Partial<LearningData>;
      if (raw && raw.version === 1) this.learning = { version: 1, tallies: raw.tallies ?? {}, runs: raw.runs ?? [], stats: { ...structuredClone(EMPTY_AUTO_STATS), ...(raw.stats ?? {}) } };
    } catch {
      /* first start */
    }
  }

  settings(): AutoModelSettings {
    return structuredClone(this.data);
  }

  set(input: unknown): AutoModelSettings {
    this.data = AutoModelSettingsSchema.parse(input);
    this.write("auto-model.json", this.data);
    return this.settings();
  }

  /**
   * "Local first" (LM08): the Assistant's pool from the live lists, local models first, then the
   * cheapest and the strongest priced tool model of each cloud account; saved like autoModel.set.
   */
  async localFirst(): Promise<AutoModelSettings> {
    const accounts = [];
    for (const a of this.o.providers.list()) {
      if (a.kind === "mock") continue;
      const models = await this.models(a.id);
      if (!models.length) continue;
      const local = isLocalWhere(a.where);
      accounts.push({ accountId: a.id, local, models, ...(local ? {} : { priceOf: (m: string) => this.price(a.id, m)?.inputPerMTok }) });
    }
    const pool = localFirstPool(accounts, this.data.assistant);
    const locals = new Set(accounts.filter((a) => a.local).map((a) => a.accountId));
    if (!pool.models.some((m) => locals.has(m.accountId))) throw new Error("No local model server answered with a model that calls tools. Add Ollama, the built-in model or another server on this PC first.");
    return this.set({ ...this.data, assistant: pool });
  }

  price(accountId: string, model: string): { inputPerMTok: number; outputPerMTok: number } | undefined {
    const t = this.o.prices?.();
    const p = t ? priceFor(t, accountId, model) : undefined;
    return p ? { inputPerMTok: p.inputPerMTok, outputPerMTok: p.outputPerMTok } : undefined;
  }

  /** The pool's models as they are now: connected, live caps and window, price, local or cloud. */
  async candidates(pool: ModelPool): Promise<PoolCandidate[]> {
    const out: PoolCandidate[] = [];
    for (const m of pool.models) {
      const account = this.o.providers.account(m.accountId);
      const adapter = this.o.providers.get(m.accountId);
      const base = { accountId: m.accountId, model: m.model, label: m.model };
      if (!account || !adapter) {
        out.push({ ...base, local: false, available: false, tools: false, vision: false });
        continue;
      }
      const local = account.kind === "mock" || isLocalWhere(account.where);
      let info: ModelInfo | undefined;
      let window: number | undefined;
      let assumed = false;
      if (this.o.limits) {
        const l = await this.o.limits(m.accountId, m.model).catch(() => undefined);
        info = l?.info;
        window = l?.window;
        assumed = l?.source === "assumed";
      } else {
        info = (await this.models(m.accountId)).find((x) => x.id === m.model);
        window = info?.contextWindow ?? UNKNOWN_WINDOW[adapter.kind];
        assumed = !info?.contextWindow;
      }
      // A model the provider does not list (typed in for a local server) has unknown caps:
      // tool calling is assumed, image input is not.
      const price = local ? undefined : this.price(m.accountId, m.model);
      out.push({
        ...base,
        label: info?.displayName || m.model,
        local,
        available: true,
        tools: info ? info.caps.tools : true,
        vision: info ? info.caps.vision : false,
        ...(window ? { contextWindow: window } : {}),
        ...(assumed ? { windowAssumed: true } : {}),
        ...(price ? { price } : {}),
      });
    }
    return out;
  }

  private async models(accountId: string): Promise<ModelInfo[]> {
    const hit = this.lists.get(accountId);
    if (hit && this.now() - hit.at < MODEL_LIST_TTL_MS) return hit.models;
    const models = (await this.o.providers.get(accountId)?.listModels().catch(() => undefined)) ?? hit?.models ?? [];
    this.lists.set(accountId, { at: this.now(), models });
    return models;
  }

  /** Eval scores and real outcomes per model and tag. */
  scoreLookup(): ScoreLookup {
    const evals = new Map<string, RouteScore>();
    for (const s of this.o.evalScores?.() ?? []) if (s.target.kind === "native") evals.set(tallyKey(s.tag, s.target.accountId, s.target.model), s);
    const now = this.now();
    const half = this.data.halfLifeDays;
    return (c, tag) => {
      const k = tallyKey(tag, c.accountId, c.model);
      const t = this.learning.tallies[k];
      return blendScore(evals.get(k), t ? decayTally(t, now, half) : undefined);
    };
  }

  async plan(input: AutoPlanInput): Promise<AutoPlan | { error: string }> {
    if (!input.pool.models.length) return { error: "The Auto pool has no models. Pick the models Auto may use, or pick one model." };
    const profile = profileTask({ text: input.text, images: input.images, grounded: input.grounded, toolsAvailable: input.tools.length > 0, promptTokens: input.promptTokens, ...(input.mustKeepTokens !== undefined ? { mustKeepTokens: input.mustKeepTokens } : {}), ...(input.code ? { code: true } : {}) });
    const scores = this.scoreLookup();
    let candidates = await this.candidates(input.pool);
    if (input.localOnly) {
      candidates = candidates.filter((c) => c.local);
      if (!candidates.length) return { error: "This project is set to local only, and the Auto pool has no model on this PC or the office network. Add a local model to the pool, or turn Local only off." };
    }
    const choice = chooseAutoModel(candidates, profile, { require: input.pool.require, qualityFloor: input.pool.qualityFloor, scores });
    if ("error" in choice) return { error: choice.error };
    return { choice, profile, scores, settings: this.settings(), pool: input.pool };
  }

  record(r: AutoRunReport): void {
    const now = this.now();
    const half = this.data.halfLifeDays;
    const t = this.learning.tallies;
    if (r.auto) {
      for (const e of r.escalatedFrom) {
        const k = tallyKey(r.tag, e.accountId, e.model);
        t[k] = addOutcome(t[k], 0, OUTCOME_WEIGHT.escalation, now, half);
      }
      if (r.ok) {
        const k = tallyKey(r.tag, r.accountId, r.model);
        t[k] = addOutcome(t[k], OUTCOME_WEIGHT.finished, 0, now, half);
      }
      const s = this.learning.stats;
      s.runs++;
      s.learnedRuns++;
      s.escalations += r.escalatedFrom.length;
      for (const e of r.escalatedFrom) s.byReason[e.reason] = (s.byReason[e.reason] ?? 0) + 1;
      s.tokensIn += r.tokensIn;
      s.tokensOut += r.tokensOut;
      if (r.cost !== undefined && r.costIfStrongest !== undefined) {
        s.cost += r.cost;
        s.costIfStrongest += r.costIfStrongest;
        s.pricedRuns++;
      }
      s.currency = this.o.prices?.().currency ?? s.currency;
      s.saved.tools += r.saved.tools;
      s.saved.trim += r.saved.trim;
      s.saved.compact += r.saved.compact;
    }
    this.learning.runs.push({ runId: r.runId, tag: r.tag, accountId: r.accountId, model: r.model, escalatedFrom: r.escalatedFrom, ok: r.ok, auto: r.auto, at: new Date(now).toISOString() });
    if (this.learning.runs.length > MAX_RUNS) this.learning.runs.splice(0, this.learning.runs.length - MAX_RUNS);
    this.write("auto-learning.json", this.learning);
  }

  /** Runs with a thumbs-up, newest last (the training export's approved runs, LM11). */
  upVoted(): string[] {
    return this.learning.runs.filter((r) => r.vote === "up").map((r) => r.runId);
  }

  /** Thumbs up / down on a run's answer; null takes the vote back. False for a run it does not know. */
  feedback(runId: string, vote: "up" | "down" | null): boolean {
    const run = this.learning.runs.find((r) => r.runId === runId);
    if (!run) return false;
    if (run.vote === (vote ?? undefined)) return true;
    const now = this.now();
    const half = this.data.halfLifeDays;
    const k = tallyKey(run.tag, run.accountId, run.model);
    const t = this.learning.tallies;
    const w = OUTCOME_WEIGHT.vote;
    if (run.vote) {
      // Take the old vote back (what is left of it after decay, never below zero).
      const d = t[k] ? decayTally(t[k]!, now, half) : { ok: 0, bad: 0 };
      t[k] = { ok: Math.max(0, d.ok - (run.vote === "up" ? w : 0)), bad: Math.max(0, d.bad - (run.vote === "down" ? w : 0)), at: new Date(now).toISOString() };
    } else if (!run.auto) {
      this.learning.stats.learnedRuns++;
    }
    if (vote) t[k] = addOutcome(t[k], vote === "up" ? w : 0, vote === "down" ? w : 0, now, half);
    if (vote) run.vote = vote;
    else delete run.vote;
    this.write("auto-learning.json", this.learning);
    return true;
  }

  stats(): { stats: AutoModelStats; learned: LearnedRow[]; evalRows: number } {
    const now = this.now();
    const lookup = this.scoreLookup();
    const learned: LearnedRow[] = [];
    for (const [k, t] of Object.entries(this.learning.tallies)) {
      const [tag, , accountId, ...rest] = k.split(/[|:]/);
      const model = rest.join(":");
      if (!tag || !accountId || !(ROUTE_TAGS as readonly string[]).includes(tag)) continue;
      const d = decayTally(t, now, this.data.halfLifeDays);
      const score = lookup({ accountId, model, label: model, local: false, available: true, tools: true, vision: false }, tag as RouteTag);
      learned.push({ tag: tag as RouteTag, accountId, model, ok: round2(d.ok), bad: round2(d.bad), ...(score ? { score } : {}) });
    }
    learned.sort((a, b) => a.tag.localeCompare(b.tag) || b.ok + b.bad - (a.ok + a.bad));
    return { stats: structuredClone(this.learning.stats), learned, evalRows: this.o.evalScores?.().length ?? 0 };
  }

  /** The cost of tokens on a model, when it has a price (local models cost nothing). */
  costOn(c: PoolCandidate, tokensIn: number, tokensOut: number): number | undefined {
    if (c.local) return 0;
    return c.price ? costOf(c.price, tokensIn, tokensOut) : undefined;
  }

  private write(name: string, value: unknown): void {
    if (!this.o.dir) return;
    const file = join(this.o.dir, name);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 1));
    renameSync(tmp, file);
  }
}

const round2 = (x: number) => Math.round(x * 100) / 100;
