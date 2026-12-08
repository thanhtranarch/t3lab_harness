/**
 * The agent step of a scheduled run (roadmap/j-scheduled-checks.md, J.3.1 step 4 and J.3.5).
 *
 * `startScheduledRun(deps, schedule, run)` starts the schedule's agent in the schedule's chat through
 * the Runner with `SendInput.scheduled`: read tools and ask_later only, never ask_user or a write,
 * every approval refused instead of asked, background priority, the schedule's limits as run guards,
 * and host calls in lane "auto". It returns at once; `done` resolves (never rejects) when the run
 * ended and its outcome is in `schedule_run`: state, the agent run's id, tokens, time and cost.
 * Questions the run filed are already on the row (ScheduleStore.fileQuestion appends them).
 *
 * The caller (the schedule service, J03) checks the preconditions, creates the `schedule_run` row
 * in state "running" and publishes `schedule.run` "started" or "skipped". This step publishes
 * `schedule.run` "ended" in the schedule's chat, so the audit log gets its row.
 */
import type { Actor, RunFinishedPayload, Schedule, ScheduleRun, ScheduleRunPayload } from "@t3lab/protocol";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import { SendError, type Runner } from "../orchestrator/runner.js";
import type { ScheduleStore } from "./store.js";

export interface ScheduledRunDeps {
  runner: Runner;
  store: Store;
  bus: EventBus;
  schedules: ScheduleStore;
  now?: () => number;
}

export interface ScheduledRunHandle {
  /** The agent step's run id; undefined when no run could start (no agent step, or the Runner refused). */
  runId?: string;
  /** The schedule's chat. */
  conversationId: string;
  /** Resolves with the stored run once its outcome is recorded. Never rejects. */
  done: Promise<ScheduleRun>;
}

const SCHEDULER: Actor = { kind: "system", id: "schedules", label: "Schedules" };

/** The schedule's chat: the one it has, or a new one in its project (stored on the schedule). */
export function scheduleConversation(deps: Pick<ScheduledRunDeps, "store" | "schedules">, schedule: Schedule): string {
  const existing = schedule.conversationId ? deps.store.getConversation(schedule.conversationId) : undefined;
  if (existing) return existing.id;
  const conv = deps.store.createConversation(`Schedule: ${schedule.title}`.slice(0, 200), schedule.projectId);
  deps.schedules.setConversation(schedule.id, conv.id);
  return conv.id;
}

/** What the schedule checks: the open document or the project folder (the audit row's target). */
function targetLabel(deps: Pick<ScheduledRunDeps, "store">, schedule: Schedule): string | undefined {
  if (schedule.target.kind === "model") return schedule.target.document ?? schedule.target.host;
  return deps.store.getProject(schedule.projectId)?.rootFolder ?? undefined;
}

/**
 * Runs the schedule's agent step for a `schedule_run` row in state "running". A schedule without an
 * agent step ends the run as done at once (the checks step, J05, is the caller's).
 */
export function startScheduledRun(deps: ScheduledRunDeps, schedule: Schedule, run: ScheduleRun): ScheduledRunHandle {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const conversationId = scheduleConversation(deps, schedule);

  const finish = (state: ScheduleRun["state"], extra: { runId?: string; tokens?: number; cost?: number } = {}): ScheduleRun => {
    const before = deps.schedules.getRun(run.id) ?? run;
    const usage = { tokens: Math.max(0, Math.round(extra.tokens ?? 0)), ms: Math.max(0, now() - t0), ...(extra.cost ? { cost: extra.cost } : {}) };
    const saved = deps.schedules.updateRun(run.id, { state, usage, ...(extra.runId ? { runId: extra.runId } : {}) });
    const target = targetLabel(deps, schedule);
    deps.bus.publish<ScheduleRunPayload>({
      conversationId, ...(extra.runId ? { runId: extra.runId } : {}), type: "schedule.run", from: SCHEDULER,
      payload: {
        scheduleId: schedule.id, scheduleRunId: run.id, title: schedule.title, phase: "ended", dueAt: run.dueAt,
        ...(target ? { target } : {}), state, ...(before.checks ? { checks: before.checks } : {}),
        questions: saved.questions.length, tokens: usage.tokens,
      },
    });
    return saved;
  };

  const agent = schedule.agent;
  if (!agent) return { conversationId, done: Promise.resolve(finish("done")) };

  let started: ReturnType<Runner["send"]>;
  try {
    started = deps.runner.send({
      conversationId,
      agentId: agent.agentId,
      ...(agent.accountId ? { accountId: agent.accountId } : {}),
      ...(agent.model ? { model: agent.model } : {}),
      text: agent.prompt,
      priority: "background",
      scheduled: { scheduleId: schedule.id, scheduleRunId: run.id, limits: schedule.limits },
    });
  } catch (err) {
    // The Runner refused before a run started (agent unavailable, the chat busy, no model).
    const message = err instanceof SendError || err instanceof Error ? err.message : String(err);
    console.warn(`[schedules] run ${run.id} of ${schedule.id} could not start: ${message}`);
    return { conversationId, done: Promise.resolve(finish("failed")) };
  }
  const runId = started.runId;
  deps.schedules.updateRun(run.id, { runId });
  // Read the guard while the run is known: after it ends the Runner forgets it.
  const guard = deps.runner.run(runId)?.guard;

  const done = started.done
    .catch(() => undefined)
    .then(() => {
      const events = deps.store.runEvents(runId);
      const end = [...events].reverse().find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
      const state: ScheduleRun["state"] = end?.type === "run.finished" ? "done" : end?.type === "run.cancelled" ? "cancelled" : "failed";
      const fin = end?.type === "run.finished" ? (end.payload as RunFinishedPayload) : undefined;
      const tokens = Math.max(guard?.spent ?? 0, (fin?.inputTokens ?? 0) + (fin?.outputTokens ?? 0));
      return finish(state, { runId, tokens, ...(guard?.cost ? { cost: guard.cost } : {}) });
    })
    .catch((err: unknown) => {
      console.error(`[schedules] run ${run.id}: ${err instanceof Error ? err.message : String(err)}`);
      try {
        return deps.schedules.updateRun(run.id, { state: "failed" });
      } catch {
        return { ...run, state: "failed" as const };
      }
    });
  return { runId, conversationId, done };
}
