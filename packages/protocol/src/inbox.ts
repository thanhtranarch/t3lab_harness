/**
 * Inbox (roadmap/m-app-features.md F01; B.7.4 L1, A.6 P4): one list of what waits for the user in
 * every chat and project. Approvals and questions come from the events the desktop already gets
 * (approvals.subscribe) and from questions.list; `inbox.list` adds what no existing call gives: the
 * finished subagent runs (subagents_run) the user has not seen yet, and the names of the chats the
 * waiting items are in. UI token only: a phone answers approvals and questions in its own tabs.
 */
import type { OrchestrationStatus } from "./hub2.js";
import type { InboxPlan } from "./planner.js";

export const INBOX_LIMITS = {
  /** Finished subagent runs older than this are not listed. */
  runDays: 14,
  /** At most this many finished runs, newest first. */
  runs: 100,
  /** Ids per inbox.seen call. */
  seenIds: 200,
} as const;

/** A subagents_run that ended (subagents.finished) and was not marked seen. */
export interface InboxRun {
  /** The orchestration id (orc_…): what inbox.seen marks. */
  id: string;
  /** The chat the run was opened in (the parent chat), and its run. */
  conversationId: string;
  runId?: string;
  status: OrchestrationStatus;
  finished: number;
  failed: number;
  /** The subagents' labels, from subagents.started. */
  agents: string[];
  message?: string;
  /** When it ended (ISO). */
  at: string;
}

/** The name and project of a chat an inbox item is in. */
export interface InboxChat {
  id: string;
  title: string;
  projectId: string | null;
}

export interface InboxList {
  runs: InboxRun[];
  /** Agent teams (N03): plans waiting for Accept, and plans that finished, failed or paused, not marked seen (InboxPlan.id). */
  plans?: InboxPlan[];
  /** Every chat a run, a waiting approval or an open question is in. */
  chats: InboxChat[];
}
