/**
 * Skill and recipe scorecard (roadmap/q-local-model.md LM25). A pure function of the stored events
 * of the last days: for every skill the model loaded (skills.use) and every recipe that ran it
 * counts runs, approvals, denials, undos and errors, and flags the weak and the unused ones.
 * Items are keyed by {kind, id}, so any new kind fits. Read only: it changes nothing.
 */
import {
  SCORECARD_WEAK_STREAK,
  type BusEvent,
  type PermissionResolvedPayload,
  type ChangeSetEventPayload,
  type RunStartedPayload,
  type Scorecard,
  type ScorecardKey,
  type ScorecardRow,
  type ToolCallPayload,
  type ToolResultPayload,
} from "@t3lab/protocol";

/** The event types the scorecard reads. */
export const SCORECARD_EVENTS = ["run.started", "run.finished", "run.failed", "tool.call", "tool.result", "tool.error", "permission.resolved", "changeset.updated"] as const;

const SKILLS_USE = "skills__use";

const keyOf = (k: ScorecardKey) => `${k.kind}:${k.id}`;

interface RunFacts {
  runId: string;
  startedAt: string;
  items: Map<string, ScorecardKey>;
  approvals: number;
  rejections: number;
  errors: number;
  failed: boolean;
  /** Ids of change set items made in this run, and which of them were undone. */
  made: Set<string>;
}

/** What the run used: the skills it loaded and the recipe it ran. */
function usedBy(e: BusEvent, run: RunFacts): void {
  if (e.type === "run.started") {
    const r = (e.payload as RunStartedPayload).recipe;
    if (r) run.items.set(`recipe:${r.id}`, { kind: "recipe", id: r.id });
  } else if (e.type === "tool.call") {
    const p = e.payload as ToolCallPayload;
    if (p.toolId !== SKILLS_USE) return;
    const name = (p.args as { name?: unknown } | null | undefined)?.name;
    // The same spelling skills.use accepts: "/Name", "$name" and "name" are one skill.
    const slug = typeof name === "string" ? name.trim().replace(/^[/$]/, "").toLowerCase() : "";
    if (slug) run.items.set(`skill:${slug}`, { kind: "skill", id: slug });
  }
}

export interface ScorecardInput {
  events: readonly BusEvent[];
  since: string;
  /** Known items with no run in the period are listed as "unused". */
  known?: readonly ScorecardKey[];
  /** The mean eval score 0..1 of one item, or null when no eval case covers it. */
  evalScore?: (k: ScorecardKey) => number | null;
}

export function buildScorecard(input: ScorecardInput): Scorecard {
  const runs = new Map<string, RunFacts>();
  const undone = new Set<string>();
  const itemRun = new Map<string, string>();
  const run = (e: BusEvent): RunFacts | undefined => {
    if (!e.runId) return undefined;
    let r = runs.get(e.runId);
    if (!r) runs.set(e.runId, (r = { runId: e.runId, startedAt: e.ts, items: new Map(), approvals: 0, rejections: 0, errors: 0, failed: false, made: new Set() }));
    return r;
  };
  for (const e of input.events) {
    if (e.type === "changeset.updated") {
      const p = e.payload as ChangeSetEventPayload;
      if (e.runId) for (const id of p.changedItemIds ?? []) itemRun.set(id, e.runId);
      for (const it of p.changeSet.items) if (it.status === "undone") undone.add(it.id);
      continue;
    }
    const r = run(e);
    if (!r) continue;
    if (e.type === "run.started") r.startedAt = e.ts;
    usedBy(e, r);
    if (e.type === "permission.resolved") {
      if ((e.payload as PermissionResolvedPayload).decision === "deny") r.rejections++;
      else r.approvals++;
    } else if ((e.type === "tool.error" || e.type === "tool.result") && (e.payload as ToolResultPayload).isError) r.errors++;
    else if (e.type === "run.failed") (r.failed = true), r.errors++;
  }
  for (const id of undone) runs.get(itemRun.get(id) ?? "")?.made.add(id);

  const rows = new Map<string, ScorecardRow & { outcomes: { at: string; failed: boolean }[] }>();
  const row = (k: ScorecardKey) => {
    const key = keyOf(k);
    if (!rows.has(key)) rows.set(key, { ...k, runs: 0, approvals: 0, rejections: 0, undos: 0, errors: 0, failStreak: 0, evalScore: null, outcomes: [] });
    return rows.get(key)!;
  };
  for (const r of runs.values()) {
    for (const k of r.items.values()) {
      const x = row(k);
      x.runs++;
      x.approvals += r.approvals;
      x.rejections += r.rejections;
      x.undos += r.made.size;
      x.errors += r.errors;
      x.outcomes.push({ at: r.startedAt, failed: r.failed || r.errors > 0 });
      if (!x.lastUsed || r.startedAt > x.lastUsed) x.lastUsed = r.startedAt;
    }
  }
  for (const k of input.known ?? []) row(k);

  const out: ScorecardRow[] = [];
  for (const { outcomes, ...x } of rows.values()) {
    outcomes.sort((a, b) => (a.at < b.at ? 1 : -1));
    let streak = 0;
    while (streak < outcomes.length && outcomes[streak]!.failed) streak++;
    x.failStreak = streak;
    x.evalScore = input.evalScore?.(x) ?? null;
    if (x.runs === 0) x.flag = "unused";
    else if (streak >= SCORECARD_WEAK_STREAK) x.flag = "weak";
    out.push(x);
  }
  // Weak first, then the most used; unused last.
  const rank = (r: ScorecardRow) => (r.flag === "weak" ? 0 : r.flag === "unused" ? 2 : 1);
  out.sort((a, b) => rank(a) - rank(b) || b.runs - a.runs || a.id.localeCompare(b.id));
  return { since: input.since, rows: out };
}
