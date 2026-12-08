/**
 * The work of one scheduled run (roadmap/j-scheduled-checks.md J.3.1 steps 3 and 4): the schedule
 * service (J03) calls this executor once the preconditions passed and the run row exists.
 *
 * 1. The checks step (J05, `runChecksStep`): the project's checks, no model; each failure becomes a
 *    question in "Needs you". Revit reads go to the add-in in lane "auto".
 * 2. The agent step (J04, `startScheduledRun`), when the schedule has an agent: read tools and
 *    ask_later only. It is cancelled when the service aborts the run (wall-clock limit, Core stop).
 *
 * The outcome (state, agent run id, usage, check counts) is returned to the service, which records
 * the run and publishes `schedule.run` "ended" once.
 */
import type { Actor, QuestionAskedPayload } from "@t3lab/protocol";
import type { ChecksStore, RevitRead } from "../checks/checks.js";
import { runChecksStep } from "./checksStep.js";
import { startScheduledRun, type ScheduledRunDeps } from "./run.js";
import type { ScheduleExecutionResult, ScheduleExecutor } from "./service.js";

export interface ScheduleExecutorDeps extends ScheduledRunDeps {
  checks: ChecksStore;
  /** The project folder, or undefined when the project has none. */
  projectRoot: (projectId: string) => string | undefined;
  /** Reads from the Revit add-in, in lane "auto". Absent: Revit checks are reported as skipped. */
  revit?: RevitRead;
  log?: (line: string) => void;
}

const SCHEDULER: Actor = { kind: "system", id: "schedules", label: "Schedules" };

export function scheduleExecutor(d: ScheduleExecutorDeps): ScheduleExecutor {
  return async ({ schedule, run, conversationId, signal }): Promise<ScheduleExecutionResult> => {
    const s = schedule.conversationId === conversationId ? schedule : { ...schedule, conversationId };
    let checks: ScheduleExecutionResult["checks"];
    if (s.checks !== "none") {
      const step = await runChecksStep(
        { store: d.schedules, checks: d.checks, projectRoot: d.projectRoot, ...(d.revit ? { revit: d.revit } : {}) },
        { schedule: s, scheduleRunId: run.id, conversationId, signal },
      );
      checks = step.counts;
      // New check questions are announced as ask_later's are: the "Needs you" list and the audit row
      // question_asked (J.3.10). Without this a check question had no audit row.
      for (const id of step.filed) {
        const q = d.schedules.getQuestion(id);
        if (!q) continue;
        d.bus.publish<QuestionAskedPayload>({
          conversationId, type: "question.asked", from: SCHEDULER, to: { kind: "user", id: "user", label: "You" },
          payload: { questionId: q.id, question: q.text, options: q.choices.map((c) => c.label), agentLabel: "Schedules", expiresAt: q.expiresAt, durable: true, ...(q.objects?.document ? { document: q.objects.document } : {}) },
        });
      }
    }
    if (signal.aborted) return { state: "failed", ...(checks ? { checks } : {}) };
    if (!s.agent) return { state: "done", ...(checks ? { checks } : {}) };
    const h = startScheduledRun(d, s, run, { record: false });
    const stop = () => {
      if (h.runId) d.runner.cancel(h.runId);
    };
    signal.addEventListener("abort", stop, { once: true });
    try {
      const out = await h.done;
      const state = out.state === "done" || out.state === "failed" ? out.state : "failed";
      return { state, ...(out.runId ? { runId: out.runId } : {}), ...(out.usage ? { usage: out.usage } : {}), ...(checks ? { checks } : {}) };
    } finally {
      signal.removeEventListener("abort", stop);
    }
  };
}
