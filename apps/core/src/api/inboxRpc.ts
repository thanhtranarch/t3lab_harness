/**
 * Inbox (roadmap/m-app-features.md F01): `inbox.list` gives the finished subagent runs the user
 * has not seen, the plans that wait for the user or ended (N03a), and the chats every waiting item
 * is in; `inbox.seen` marks runs and plans seen. Approvals
 * and questions are not copied here: the desktop has them from approvals.subscribe and
 * questions.list, and answers them with permission.respond and question.respond as in the chat.
 * Both methods are USER_ONLY_METHODS (the desktop's UI token).
 */
import { INBOX_LIMITS, type BusEvent, type InboxChat, type InboxList, type InboxPlan, type InboxRun, type SubagentsFinishedPayload, type SubagentsStartedPayload } from "@t3lab/protocol";
import type { Store } from "../bus/store.js";

export interface InboxDeps {
  store: Store;
  /** The conversation ids of waiting approvals, ask_user questions and open durable questions. */
  waitingIn: () => Iterable<string>;
  /** Plans waiting for Accept, and plans that finished, failed or paused, not marked seen (N03a). */
  plans?: () => InboxPlan[];
  now?: () => Date;
}

/** The finished subagent runs of the last INBOX_LIMITS.runDays days not marked seen, newest first. */
export function unseenRuns(store: Store, now: Date): InboxRun[] {
  const since = new Date(now.getTime() - INBOX_LIMITS.runDays * 86_400_000).toISOString();
  const events = store.recentEvents(["subagents.started", "subagents.finished"], since);
  const labels = new Map<string, string[]>();
  const done: BusEvent<SubagentsFinishedPayload>[] = [];
  for (const e of events) {
    if (e.type === "subagents.started") {
      const p = e.payload as SubagentsStartedPayload;
      labels.set(p.orchestrationId, (p.agents ?? []).map((a) => a.label));
    } else done.push(e as BusEvent<SubagentsFinishedPayload>);
  }
  const ids = done.map((e) => e.payload.orchestrationId);
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) for (const id of store.inboxSeen(ids.slice(i, i + 500))) seen.add(id);
  return done
    .filter((e) => !seen.has(e.payload.orchestrationId))
    .reverse()
    .slice(0, INBOX_LIMITS.runs)
    .map((e) => ({
      id: e.payload.orchestrationId,
      conversationId: e.conversationId,
      ...(e.runId ? { runId: e.runId } : {}),
      status: e.payload.status,
      finished: e.payload.finished,
      failed: e.payload.failed,
      agents: labels.get(e.payload.orchestrationId) ?? [],
      ...(e.payload.message ? { message: e.payload.message } : {}),
      at: e.ts,
    }));
}

export function inboxList(d: InboxDeps): InboxList {
  const runs = unseenRuns(d.store, (d.now ?? (() => new Date()))());
  const plans = d.plans?.() ?? [];
  const ids = new Set<string>(runs.map((r) => r.conversationId));
  for (const p of plans) ids.add(p.conversationId);
  for (const id of d.waitingIn()) ids.add(id);
  const chats: InboxChat[] = [];
  for (const id of ids) {
    const c = d.store.getConversation(id);
    if (c) chats.push({ id: c.id, title: c.title, projectId: c.projectId ?? null });
  }
  return { runs, chats, ...(d.plans ? { plans } : {}) };
}
