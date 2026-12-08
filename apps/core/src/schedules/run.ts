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
import type { Actor, EventVia, Question, QuestionChoice, RunFinishedPayload, RunStartedPayload, Schedule, ScheduleRun, ScheduleRunPayload } from "@t3lab/protocol";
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
 *
 * `record: false` (the schedule service's executor): the outcome is not written and no "ended" event
 * is published; `done` resolves with the outcome (state, runId, usage) on a copy of the row, and the
 * caller records the run once, with the checks step's counts.
 */
export function startScheduledRun(deps: ScheduledRunDeps, schedule: Schedule, run: ScheduleRun, opts: { record?: boolean } = {}): ScheduledRunHandle {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const conversationId = scheduleConversation(deps, schedule);

  const finish = (state: ScheduleRun["state"], extra: { runId?: string; tokens?: number; cost?: number } = {}): ScheduleRun => {
    const before = deps.schedules.getRun(run.id) ?? run;
    const usage = { tokens: Math.max(0, Math.round(extra.tokens ?? 0)), ms: Math.max(0, now() - t0), ...(extra.cost ? { cost: extra.cost } : {}) };
    if (opts.record === false) return { ...before, state, usage, ...(extra.runId ? { runId: extra.runId } : {}) };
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

// ---------------------------------------------------------------- Follow-up runs (J.3.7)

/** Ids listed in a follow-up message; the rest are counted ("Select in <host>" still has them all). */
const FOLLOW_UP_IDS = 1000;

/**
 * The message of a follow-up run: the choice's follow-up text, then the question itself with its
 * elements. A check question's follow-up does not name the q_ id (the id exists only once filed),
 * so the run gets the question's text and failing ids here.
 */
export function followUpText(question: Question, choice: QuestionChoice, note?: string): string {
  const lines = [choice.followUp ?? "", "", `This follows the answer "${choice.label}" to question ${question.id} of a scheduled check.`];
  if (note?.trim()) lines.push(`Note from the person who answered: ${note.trim()}`);
  lines.push("", "The question:", question.text);
  const o = question.objects;
  if (o?.ids.length) {
    const shown = o.ids.slice(0, FOLLOW_UP_IDS).join(", ");
    const more = o.ids.length > FOLLOW_UP_IDS ? ` … and ${o.ids.length - FOLLOW_UP_IDS} more` : "";
    lines.push("", `Elements (${o.ids.length}) in ${o.host}${o.document ? `, ${o.document}` : ""}: ${shown}${more}`);
  }
  return lines.join("\n").trim();
}

export interface FollowUpDeps {
  runner: Runner;
  store: Store;
  schedules: ScheduleStore;
}

export interface FollowUpResult {
  conversationId: string;
  runId?: string;
  /** Why no run started (the answer is stored all the same). */
  error?: string;
}

/**
 * One follow-up run for an answer whose choice has `followUp` (J.3.7). It runs in the schedule's
 * chat on behalf of the person who answered: the chat's priority and the chat's **own** permission
 * mode (no `scheduled` input, so writes ask or stage as in any chat; an answer never raises the
 * mode). The agent is the schedule's agent step; a checks-only schedule uses the chat's last agent.
 * Like startScheduledRun it goes through Runner.send in the schedule's chat; it records no
 * `schedule_run` row (the run's own events give the audit rows).
 */
export function startFollowUpRun(deps: FollowUpDeps, question: Question, choice: QuestionChoice, opts: { note?: string; via?: EventVia } = {}): FollowUpResult {
  const schedule = deps.schedules.get(question.source.scheduleId);
  const conversationId = deps.store.getConversation(question.source.conversationId)
    ? question.source.conversationId
    : schedule
      ? scheduleConversation(deps, schedule)
      : question.source.conversationId;
  if (!deps.store.getConversation(conversationId)) return { conversationId, error: "The schedule's chat no longer exists." };
  let agent: { agentId?: string; accountId?: string; model?: string } | undefined = schedule?.agent
    ? { agentId: schedule.agent.agentId, ...(schedule.agent.accountId ? { accountId: schedule.agent.accountId } : {}), ...(schedule.agent.model ? { model: schedule.agent.model } : {}) }
    : undefined;
  if (!agent) {
    const last = deps.store.events(conversationId, 0, ["run.started"]).map((e) => e.payload as RunStartedPayload).filter((p) => !p.coordinator && !p.parent).at(-1);
    if (last && (last.agentId && last.agentId !== "native" ? true : !!(last.accountId && last.model))) {
      agent = { ...(last.agentId ? { agentId: last.agentId } : {}), ...(last.accountId ? { accountId: last.accountId } : {}), ...(last.model ? { model: last.model } : {}) };
    }
  }
  if (!agent) return { conversationId, error: "No agent to run the follow-up: the schedule has no agent step and its chat has no earlier run. Open the chat and send the request." };
  try {
    const started = deps.runner.send({ conversationId, ...agent, text: followUpText(question, choice, opts.note), priority: "chat", ...(opts.via ? { via: opts.via } : {}) });
    started.done.catch(() => undefined);
    return { conversationId, runId: started.runId };
  } catch (err) {
    return { conversationId, error: err instanceof SendError || err instanceof Error ? err.message : String(err) };
  }
}
