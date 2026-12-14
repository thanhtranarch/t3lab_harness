/**
 * The mini chat window (roadmap/tasks.md MW1): the left pane's progress and tasks, worked out from
 * the chat's thread. Pure, no React: `mini/MiniApp.tsx` renders it.
 *
 * - The state says what the chat waits on now: an approval, an answer to a question, the agent, or nothing.
 * - The tasks are the plan's steps in a "Plan with a team" chat, else the steps (tool calls) of the
 *   latest run, so the user sees what the agent does while the chat is small.
 */
import type { PlanStep, PlannerState } from "@t3lab/protocol";
import { pendingPermission, pendingQuestion, type ThreadState, type ThreadTool } from "./thread";
import { stepFailed } from "./steps";

export type MiniState = "idle" | "running" | "asking" | "question" | "failed" | "done";

export interface MiniProgress {
  state: MiniState;
  /** The run the tasks belong to: the one running, else the latest one. */
  runId?: string;
  /** When the running run started (ms), for the elapsed time. */
  startedAt?: number;
  /** The run's steps (top-level tool calls, in order); a script's own calls stay under the script. */
  steps: ThreadTool[];
  /** Steps that ended (done, failed, denied or stopped). */
  ended: number;
  failed: number;
  /** The step running now. */
  current?: ThreadTool;
  /** A "Plan with a team" chat: its plan. */
  plan?: { title: string; state: PlannerState; steps: PlanStep[]; done: number; total: number };
}

const OPEN: ReadonlySet<ThreadTool["status"]> = new Set(["queued", "asking", "running"]);

/** The latest run of the chat: the one running, else the run of the last message that has one. */
export function latestRunId(thread: ThreadState): string | undefined {
  if (thread.activeRun) return thread.activeRun.runId;
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    const id = thread.messages[i]!.runId;
    if (id) return id;
  }
  return undefined;
}

/** The top-level tool calls of a run, in the order the chat shows them. */
export function runSteps(thread: ThreadState, runId: string | undefined): ThreadTool[] {
  if (!runId) return [];
  const seen = new Set<string>();
  const out: ThreadTool[] = [];
  for (const m of thread.messages) {
    if (m.runId !== runId) continue;
    for (const id of m.toolCallIds ?? []) {
      const tool = thread.tools[id];
      if (!tool || tool.parentCallId || seen.has(id)) continue;
      seen.add(id);
      out.push(tool);
    }
  }
  return out;
}

export function miniProgress(thread: ThreadState): MiniProgress {
  const runId = latestRunId(thread);
  const steps = runSteps(thread, runId);
  const current = thread.activeRun ? [...steps].reverse().find((s) => OPEN.has(s.status)) : undefined;
  const state: MiniState = pendingPermission(thread)
    ? "asking"
    : pendingQuestion(thread)
      ? "question"
      : thread.activeRun
        ? "running"
        : thread.lastError
          ? "failed"
          : thread.messages.length
            ? "done"
            : "idle";
  const p = thread.planner;
  return {
    state,
    ...(runId ? { runId } : {}),
    ...(thread.activeRun?.startedAt ? { startedAt: thread.activeRun.startedAt } : {}),
    steps,
    ended: steps.filter((s) => !OPEN.has(s.status)).length,
    failed: steps.filter(stepFailed).length,
    ...(current ? { current } : {}),
    ...(p && p.steps.length ? { plan: { title: p.title, state: p.state, steps: p.steps, done: p.done, total: p.total } } : {}),
  };
}
