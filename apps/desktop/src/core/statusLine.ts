import type { TeamChatStatus } from "@t3lab/protocol";
import { guardStop, pendingPermissions, pendingQuestion, type ThreadState, type ThreadTool } from "./thread";

/**
 * The chat's one status line (roadmap/w-chat-ux.md W.2.2, CX04): the most urgent state only, in
 * this order: approval waiting, question waiting, error, queued, running, idle (hidden). It stands
 * for the old run progress rows, the queue-wait row, "still working" and the team's lead chip.
 */
export type StatusLineState =
  | { kind: "idle" }
  | { kind: "approval"; count: number; agents?: AgentCount }
  | { kind: "question"; agents?: AgentCount }
  | { kind: "error"; message: string; guard: boolean }
  | { kind: "queued"; server: string; ahead: number; since?: number; agents?: AgentCount }
  | {
      kind: "running";
      /** What runs now: a tool (its step sentence), an external agent that is starting or still working, or the model thinking. */
      what: { tool: ThreadTool } | { starting: string } | { stillRunning: string } | { stillWorking: string } | { writing: true } | { thinking: true };
      since?: number;
      agents?: AgentCount;
      team?: { working: number };
    };

/** Several agents in one turn (CX12): how many, how many work, how many wait for the user. */
export interface AgentCount {
  total: number;
  working: number;
  waiting: number;
}

export interface StatusLineInput {
  thread: ThreadState;
  /** The team chat's status (its members' runs). */
  team?: Pick<TeamChatStatus, "members" | "leadAgentId"> | undefined;
  /** The open multi-agent turn's lanes (CX12). */
  agents?: AgentCount | undefined;
}

export function statusLineState({ thread, team, agents }: StatusLineInput): StatusLineState {
  const ag = agents && agents.total > 1 ? { agents } : {};
  const asking = pendingPermissions(thread);
  if (asking.length) return { kind: "approval", count: asking.length, ...ag };
  if (pendingQuestion(thread)) return { kind: "question", ...ag };
  const stop = guardStop(thread);
  if (stop) return { kind: "error", message: stop.message, guard: true };
  if (thread.lastError && !thread.activeRun) return { kind: "error", message: thread.lastError.message, guard: false };
  const run = thread.activeRun;
  if (!run) return { kind: "idle" };
  const since = run.startedAt;
  if (run.queued) return { kind: "queued", server: run.queued.server, ahead: run.queued.ahead, ...(since ? { since } : {}), ...ag };
  const working = team ? team.members.filter((m) => !m.isLead && m.state === "running").length : 0;
  const extra = { ...(since ? { since } : {}), ...ag, ...(working ? { team: { working } } : {}) };
  const tool = Object.values(thread.tools).filter((x) => x.status === "running").at(-1);
  if (tool) return { kind: "running", what: { tool }, ...extra };
  if (run.starting) return { kind: "running", what: { starting: run.model }, ...extra };
  if (run.working) return { kind: "running", what: run.working.name ? { stillRunning: run.working.name } : { stillWorking: run.model }, since: run.working.since, ...ag, ...(working ? { team: { working } } : {}) };
  const streaming = thread.messages.some((m) => m.streaming);
  return { kind: "running", what: streaming ? { writing: true } : { thinking: true }, ...extra };
}
