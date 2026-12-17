/**
 * Health score, history and trend (roadmap/t-bim-knowledge.md T.5.3, card BK08).
 *
 * - Score: 100 minus the pack's points for each failed rule (blocker 15, major 6, minor 2, info 0 by
 *   default; a warn counts half), never below 0. Rules that could not run (error, skipped) do not
 *   count: they are listed as "not checked", so a model with no facts never looks healthy.
 * - History: `data/health/<projectId>/<modelKey>.jsonl`, one line per run (date, pack versions,
 *   score, value per rule). The score is per model, never per person (QBK5): it is a trend tool.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_RULE_WEIGHTS, type CheckResult, type HealthModelHistory, type HealthMove, type HealthRuleValue, type HealthRun, type RuleSeverity } from "@t3lab/protocol";

/** Runs kept in a history read (the file keeps every line). */
export const MAX_HEALTH_RUNS = 200;

type Weights = Record<RuleSeverity, number>;

/** The score of a set of rule results (rule_pack check results). `weights` per pack id; default DEFAULT_RULE_WEIGHTS. */
export function healthScore(results: readonly CheckResult[], weights: (pack: string) => Weights | undefined = () => undefined): { score: number; ran: number; notChecked: number } {
  let lost = 0;
  let ran = 0;
  let notChecked = 0;
  for (const r of results) {
    if (!r.rule) continue;
    const o = r.rule.outcome;
    if (!o) {
      notChecked++;
      continue;
    }
    ran++;
    const w = (weights(r.rule.pack) ?? DEFAULT_RULE_WEIGHTS)[r.rule.severity];
    if (o === "fail") lost += w;
    else if (o === "warn") lost += w / 2;
  }
  return { score: Math.max(0, Math.round((100 - lost) * 10) / 10), ran, notChecked };
}

/** One history line from a run's results. */
export function healthRunOf(results: readonly CheckResult[], o: { model: string; trigger: HealthRun["trigger"]; at?: string; weights?: (pack: string) => Weights | undefined }): HealthRun {
  const { score, ran, notChecked } = healthScore(results, o.weights);
  const packs = new Map<string, string>();
  const rules: Record<string, HealthRuleValue> = {};
  for (const r of results) {
    if (!r.rule) continue;
    packs.set(r.rule.pack, r.rule.version);
    rules[`${r.rule.pack}:${r.rule.ruleId}`] = { outcome: r.rule.outcome ?? (r.status === "error" ? "error" : "skipped"), severity: r.rule.severity, ...(r.rule.value !== undefined ? { value: r.rule.value } : {}) };
  }
  return { at: o.at ?? new Date().toISOString(), model: o.model, packs: [...packs].map(([pack, version]) => ({ pack, version })), score, ran, notChecked, rules, trigger: o.trigger };
}

const RANK: Record<HealthRuleValue["outcome"], number> = { pass: 2, warn: 1, fail: 0, error: -1, skipped: -1 };

/** The rules whose result changed between two runs, worse first. */
export function movedRules(before: HealthRun | undefined, after: HealthRun): HealthMove[] {
  if (!before) return [];
  const out: HealthMove[] = [];
  for (const id of new Set([...Object.keys(before.rules), ...Object.keys(after.rules)])) {
    const b = before.rules[id];
    const a = after.rules[id];
    if (!b && a) {
      if (RANK[a.outcome] >= 0) out.push({ rule: id, after: a, change: "new" });
      continue;
    }
    if (b && !a) {
      out.push({ rule: id, before: b, change: "gone" });
      continue;
    }
    if (!a || !b) continue;
    const rb = RANK[b.outcome];
    const ra = RANK[a.outcome];
    if (rb < 0 || ra < 0) {
      if (rb !== ra) out.push({ rule: id, before: b, after: a, change: ra < 0 ? "gone" : "new" });
      continue;
    }
    if (ra !== rb) out.push({ rule: id, before: b, after: a, change: ra > rb ? "better" : "worse" });
    else if (a.value !== b.value) out.push({ rule: id, before: b, after: a, change: "changed" });
  }
  const order: Record<HealthMove["change"], number> = { worse: 0, better: 1, changed: 2, new: 3, gone: 4 };
  return out.sort((x, y) => order[x.change] - order[y.change] || (x.rule < y.rule ? -1 : 1));
}

/** A file name for a model: readable part plus a short hash, so two paths with the same title stay apart. */
export function modelKey(model: string): string {
  const base = model.split(/[\\/]/).pop()!.replace(/\.(rvt|ifc)$/i, "").normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "model";
  return `${base}-${createHash("sha256").update(model.toLowerCase()).digest("hex").slice(0, 8)}`;
}

const PROJECT_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** The health history: JSON lines per project and model; in memory only when there is no folder (tests). */
export class HealthStore {
  private readonly mem = new Map<string, HealthRun[]>();

  constructor(private readonly dir: string | null) {}

  private file(projectId: string, key: string): string | undefined {
    if (!this.dir || !PROJECT_ID.test(projectId)) return undefined;
    return join(this.dir, projectId, `${key}.jsonl`);
  }

  append(projectId: string, run: HealthRun): void {
    const key = modelKey(run.model);
    const file = this.file(projectId, key);
    if (!file) {
      const k = `${projectId}/${key}`;
      this.mem.set(k, [...(this.mem.get(k) ?? []), run]);
      return;
    }
    mkdirSync(join(this.dir!, projectId), { recursive: true });
    appendFileSync(file, `${JSON.stringify(run)}\n`);
  }

  /** The runs of one model, oldest first (the last MAX_HEALTH_RUNS). Broken lines are skipped. */
  runs(projectId: string, model: string): HealthRun[] {
    return this.runsByKey(projectId, modelKey(model));
  }

  private runsByKey(projectId: string, key: string): HealthRun[] {
    const file = this.file(projectId, key);
    if (!file) return (this.mem.get(`${projectId}/${key}`) ?? []).slice(-MAX_HEALTH_RUNS);
    if (!existsSync(file)) return [];
    const out: HealthRun[] = [];
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as HealthRun;
        if (typeof r.score === "number" && r.rules && typeof r.at === "string") out.push(r);
      } catch {
        // a half-written line is skipped
      }
    }
    return out.slice(-MAX_HEALTH_RUNS);
  }

  /** The last run of a model, for the "grew since the last check" fact. */
  last(projectId: string, model: string): HealthRun | undefined {
    return this.runs(projectId, model).at(-1);
  }

  /** Every model of a project with its trend and what moved in its last run. */
  history(projectId: string): HealthModelHistory[] {
    const keys = new Set<string>();
    if (this.dir && PROJECT_ID.test(projectId) && existsSync(join(this.dir, projectId))) {
      for (const f of readdirSync(join(this.dir, projectId))) if (f.endsWith(".jsonl")) keys.add(f.slice(0, -6));
    }
    for (const k of this.mem.keys()) if (k.startsWith(`${projectId}/`)) keys.add(k.slice(projectId.length + 1));
    const out: HealthModelHistory[] = [];
    for (const key of [...keys].sort()) {
      const runs = this.runsByKey(projectId, key);
      const last = runs.at(-1);
      if (!last) continue;
      out.push({ model: last.model, key, runs: runs.map((r) => ({ at: r.at, score: r.score, ran: r.ran, notChecked: r.notChecked })), last, moved: movedRules(runs.at(-2), last) });
    }
    return out;
  }
}

/** "MH-001 Warnings count: fail → pass (812 → 120)". */
export function moveText(m: HealthMove): string {
  const v = (x?: HealthRuleValue) => (x ? `${x.outcome}${x.value !== undefined && x.value !== null ? ` ${x.value}` : ""}` : "—");
  return `${m.rule}: ${v(m.before)} → ${v(m.after)} (${m.change})`;
}
