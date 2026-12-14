/**
 * The checks step of a scheduled run (roadmap/j-scheduled-checks.md, J.3.1 step 3 and J.3.6).
 * No model is used: the project's enabled checks run with scope "document" on the project folder
 * and, for a schedule whose target is an open Revit model, on that model through query_elements.
 * Each failing check becomes one templated question in the schedule store (deduplicated by key, so
 * the same failure the next night only counts `seen`); an open question whose check now passes is
 * withdrawn. The run's check counts are written on the schedule run.
 *
 * The caller (the schedule service) checks the preconditions, makes the run and the schedule's chat,
 * and picks how Revit is called (window, agent name, lane): this step only reads.
 */
import { checkTarget, questionKey, SCHEDULE_LIMITS, type CheckDef, type CheckFailure, type CheckResult, type QuestionChoice, type Schedule, type ScheduleRun } from "@t3lab/protocol";
import { errorResult, evaluateRevitChecks, projectFiles, readElementValues, revitQueries, runFileChecks, type ChecksStore, type ElementValues, type RevitRead } from "../checks/checks.js";
import { runRulePackChecks } from "../rules/run.js";
import type { ScheduleStore } from "./store.js";

/** Failures listed in a question's text (J.3.6). */
export const QUESTION_FAILURES_LISTED = 20;
/** "Ignore for 7 days". */
export const CHECK_MUTE_DAYS = 7;

export interface ChecksStepDeps {
  store: ScheduleStore;
  checks: ChecksStore;
  /** The project folder, or undefined when the project has none (file checks are then not run). */
  projectRoot: (projectId: string) => string | undefined;
  /** Reads from the Revit add-in. Absent: Revit checks are reported as skipped. */
  revit?: RevitRead;
}

export interface ChecksStepInput {
  schedule: Schedule;
  scheduleRunId: string;
  /** The schedule's chat; defaults to schedule.conversationId. */
  conversationId?: string;
  /** The open document as the host names it (for the question text and the dedup key); defaults to target.document. */
  document?: string;
  signal?: AbortSignal;
}

export interface ChecksStepResult {
  results: CheckResult[];
  counts: NonNullable<ScheduleRun["checks"]>;
  /** Ids of new questions. */
  filed: string[];
  /** Ids of open questions found again (`seen` + 1). */
  seen: string[];
  /** Ids of open questions withdrawn because their check passed. */
  withdrawn: string[];
  /** Check ids whose question is muted by an earlier answer. */
  muted: string[];
  /** Check ids that failed but got no question: the run's question cap was reached. */
  capped: string[];
}

/** The checks a schedule asks for, enabled in the project, forced to look at the whole document. */
export function scheduledChecks(schedule: Schedule, checks: ChecksStore): CheckDef[] {
  if (schedule.checks === "none") return [];
  const want = schedule.checks === "all" ? undefined : new Set(schedule.checks);
  return checks
    .get(schedule.projectId)
    .checks.filter((c) => c.enabled && (!want || want.has(c.id)))
    .map((c) => ("scope" in c ? { ...c, scope: "document" as const } : c));
}

/** Runs the checks step of one scheduled run. Never throws for a check that fails or cannot run. */
export async function runChecksStep(deps: ChecksStepDeps, input: ChecksStepInput): Promise<ChecksStepResult> {
  const { schedule } = input;
  const conversationId = input.conversationId ?? schedule.conversationId;
  if (!conversationId) throw new Error(`Schedule ${schedule.id} has no chat yet`);
  const target = schedule.target;
  const onRevit = target.kind === "model" && target.host === "revit";
  const document = input.document ?? (target.kind === "model" ? target.document : undefined);
  const defs = scheduledChecks(schedule, deps.checks);
  const fileDefs = defs.filter((d) => checkTarget(d.kind) === "files");
  // Revit checks only on a Revit model; a folder (or another host) gives no result for them.
  const revitDefs = onRevit ? defs.filter((d) => checkTarget(d.kind) === "revit") : [];

  const results: CheckResult[] = [];
  const root = deps.projectRoot(schedule.projectId);
  if (fileDefs.length && root && !input.signal?.aborted) {
    const globs = fileDefs.flatMap((d) => ("glob" in d ? [d.glob] : []));
    const { paths } = await projectFiles(root, globs, input.signal ? { signal: input.signal } : {});
    const ran = await runFileChecks(fileDefs, root, paths);
    results.push(...ran);
    // A file check with no file to look at passed: there is nothing wrong (and an old question goes away).
    for (const d of fileDefs) {
      if (!ran.some((r) => r.checkId === d.id)) results.push({ ...errorResult(d, "No file of the project folder matches."), status: "passed", message: "No file to check" });
    }
  }
  if (revitDefs.length && !input.signal?.aborted) results.push(...(await revitResults(revitDefs, deps.revit, target.kind === "model" ? target.document : undefined, deps.checks, deps.projectRoot(schedule.projectId))));

  const out: ChecksStepResult = {
    results,
    counts: { passed: results.filter((r) => r.status === "passed").length, failed: results.filter((r) => r.status === "failed").length, errors: results.filter((r) => r.status === "error").length },
    filed: [],
    seen: [],
    withdrawn: [],
    muted: [],
    capped: [],
  };

  const host = onRevit ? "revit" : target.kind === "model" ? target.host : "folder";
  const keyOf = (checkId: string) => questionKey({ scheduleId: schedule.id, checkId, host, ...(document ? { document } : {}) });
  const cap = schedule.limits.maxQuestionsPerRun ?? SCHEDULE_LIMITS.questionsPerRun;
  for (const r of results) {
    if (r.status === "passed") {
      const w = deps.store.withdrawByKey(schedule.id, keyOf(r.checkId));
      if (w) out.withdrawn.push(w.id);
      continue;
    }
    // An error or a skip says nothing about the model: an open question stays as it is.
    if (r.status !== "failed") continue;
    const key = keyOf(r.checkId);
    if (out.filed.length >= cap && !deps.store.openByKey(schedule.id, key)) {
      out.capped.push(r.checkId);
      continue;
    }
    const ids = onRevit ? [...new Set(r.failures.flatMap((f) => (f.elementId !== undefined ? [f.elementId] : [])))].slice(0, SCHEDULE_LIMITS.idsPerQuestion) : [];
    const filed = deps.store.fileQuestion({
      scheduleId: schedule.id,
      scheduleRunId: input.scheduleRunId,
      conversationId,
      checkId: r.checkId,
      key,
      text: questionText(r, onRevit ? (document ?? "the open model") : "the project folder"),
      choices: checkChoices(r, document),
      ...(ids.length ? { objects: { host, ...(document ? { document } : {}), ids } } : {}),
    });
    if (filed.status === "created") out.filed.push(filed.question.id);
    else if (filed.status === "seen") out.seen.push(filed.question.id);
    else out.muted.push(r.checkId);
  }

  deps.store.updateRun(input.scheduleRunId, { checks: out.counts });
  return out;
}

/** The Revit checks on the whole open document. Warning growth needs a change to compare with, so it is skipped. */
async function revitResults(defs: CheckDef[], read: RevitRead | undefined, document: string | undefined, checks: ChecksStore, projectRoot?: string): Promise<CheckResult[]> {
  if (!read) return defs.map((d) => errorResult(d, "Revit is not available here.", "skipped"));
  const pin = document ? { revit_document: document } : {};
  const values: Record<string, ElementValues[] | { error: string }> = {};
  for (const q of revitQueries(defs, [])) {
    try {
      values[q.key] = await readElementValues(read, q, pin);
    } catch (err) {
      values[q.key] = { error: errorText(err) };
    }
  }
  const ran = evaluateRevitChecks(
    defs.filter((d) => d.kind !== "revit_warnings"),
    values,
    {},
    [],
    { maxFailures: SCHEDULE_LIMITS.idsPerQuestion },
  );
  const warnings = defs.filter((d) => d.kind === "revit_warnings").map((d) => errorResult(d, "Warning growth is checked after a change is applied, not on a schedule.", "skipped"));
  const rules = defs.some((d) => d.kind === "rule_pack") ? await runRulePackChecks(defs, { ...(checks.packs ? { packs: checks.packs } : {}), read, pin, ...(projectRoot ? { projectRoot } : {}), maxFailures: SCHEDULE_LIMITS.idsPerQuestion }) : [];
  return [...ran, ...warnings, ...rules];
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const failureLine = (f: CheckFailure): string => {
  const where = f.elementId !== undefined ? `${f.name ? `${f.name} ` : ""}[${f.elementId}]` : f.path ? `${f.path}${f.line ? `:${f.line}` : ""}` : "";
  return `- ${where ? `${where}: ` : ""}${f.message}`;
};

/** "<check name>: <n> of <checked> fail in <document>" and the first 20 failures (J.3.6). */
export function questionText(r: CheckResult, where: string): string {
  const head = `${r.name}: ${r.failed} of ${r.checked} fail in ${where}.`;
  const list = r.failures.slice(0, QUESTION_FAILURES_LISTED).map(failureLine);
  const more = r.failed > list.length ? [`… and ${r.failed - list.length} more.`] : [];
  let text = [head, ...list, ...more].join("\n");
  if (text.length > SCHEDULE_LIMITS.textMax) text = `${text.slice(0, SCHEDULE_LIMITS.textMax - 2)}\n…`;
  return text;
}

/** The three choices of a check question (J.3.6). */
export function checkChoices(r: CheckResult, document: string | undefined): QuestionChoice[] {
  const inDoc = document ? ` in ${document}` : "";
  return [
    { id: "fix", label: "Open a chat to fix", followUp: `Fix the "${r.name}" failures${inDoc} listed in this scheduled check question (check ${r.checkId}); stage the changes for my review.` },
    { id: "mute", label: `Ignore for ${CHECK_MUTE_DAYS} days`, mute: { days: CHECK_MUTE_DAYS } },
    { id: "ok", label: "Not a problem" },
  ];
}
