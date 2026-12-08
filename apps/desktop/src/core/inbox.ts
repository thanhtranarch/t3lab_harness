/**
 * The Inbox (roadmap/m-app-features.md F01): the pure part. What waits for the user in every chat
 * and project, as one list newest first: approvals (permission.requested), questions (durable
 * ones of scheduled checks from questions.list, and an agent's ask_user in a chat) and finished
 * subagent runs not yet seen (inbox.list). No React: the provider and the view render these.
 */
import type { BusEvent, InboxChat, InboxPlan, InboxRun, PermissionRequestedPayload, PermissionResolvedPayload, Project, Question, QuestionAnsweredPayload, QuestionAskedPayload } from "@t3lab/protocol";

export type InboxKind = "approval" | "question" | "run" | "plan";

export type InboxItem =
  | { kind: "approval"; key: string; at: string; conversationId: string; runId?: string; event: BusEvent<PermissionRequestedPayload> }
  /** An agent's ask_user question in a chat (not durable): answered with one of its options, or in the chat. */
  | { kind: "question"; key: string; at: string; conversationId: string; runId?: string; ask: BusEvent<QuestionAskedPayload> }
  /** A durable question a scheduled check left ("Needs you"): answered with one of its choices. */
  | { kind: "question"; key: string; at: string; conversationId: string; runId?: string; question: Question }
  | { kind: "run"; key: string; at: string; conversationId: string; runId?: string; run: InboxRun }
  /** Agent teams (N03c): a plan waiting for Accept, or one that finished, failed or paused. Its chat is the planner chat. */
  | { kind: "plan"; key: string; at: string; conversationId: string; runId?: string; plan: InboxPlan };

export interface InboxSources {
  approvals: BusEvent<PermissionRequestedPayload>[];
  asks: BusEvent<QuestionAskedPayload>[];
  questions: Question[];
  runs: InboxRun[];
  plans?: InboxPlan[];
}

/** Every waiting item, newest first. Expired and closed questions are left out; a durable ask_user event is the same as its question. */
export function inboxItems(s: InboxSources, now: Date = new Date()): InboxItem[] {
  const t = now.getTime();
  const items: InboxItem[] = [
    ...s.approvals.map((e): InboxItem => ({ kind: "approval", key: `a:${e.payload.requestId}`, at: e.ts, conversationId: e.conversationId, ...(e.runId ? { runId: e.runId } : {}), event: e })),
    ...s.asks
      .filter((e) => !e.payload.durable && Date.parse(e.payload.expiresAt) > t)
      .map((e): InboxItem => ({ kind: "question", key: `q:${e.payload.questionId}`, at: e.ts, conversationId: e.conversationId, ...(e.runId ? { runId: e.runId } : {}), ask: e })),
    ...s.questions
      .filter((q) => q.state === "open" && Date.parse(q.expiresAt) > t)
      .map((q): InboxItem => ({ kind: "question", key: `q:${q.id}`, at: q.createdAt, conversationId: q.source.conversationId, ...(q.source.runId ? { runId: q.source.runId } : {}), question: q })),
    ...s.runs.map((r): InboxItem => ({ kind: "run", key: `r:${r.id}`, at: r.at, conversationId: r.conversationId, ...(r.runId ? { runId: r.runId } : {}), run: r })),
    ...(s.plans ?? []).map((p): InboxItem => ({ kind: "plan", key: `p:${p.id}`, at: p.at, conversationId: p.conversationId, plan: p })),
  ];
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key.localeCompare(b.key)));
}

/** Counts per kind and in all, for the rail badge and the filter. */
export function inboxCounts(items: InboxItem[]): Record<InboxKind | "all", number> {
  const c = { all: items.length, approval: 0, question: 0, run: 0, plan: 0 };
  for (const i of items) c[i.kind]++;
  return c;
}

/** The rail badge's text: empty when nothing waits, "99+" above 99. */
export function badgeText(n: number): string {
  return n <= 0 ? "" : n > 99 ? "99+" : String(n);
}

export interface InboxWhere {
  /** The chat's title, when the Core named it. */
  chat?: string;
  project?: { id: string; name: string };
  /** An agent using the `t3lab` CLI asked (its calls are not in a chat of their own). */
  cli?: boolean;
}

/** Where an item waits: its chat and project. */
export function inboxWhere(item: InboxItem, chats: ReadonlyMap<string, InboxChat>, projects: readonly Project[]): InboxWhere {
  const chat = chats.get(item.conversationId);
  const project = chat?.projectId ? projects.find((p) => p.id === chat.projectId) : undefined;
  return {
    ...(chat ? { chat: chat.title } : {}),
    ...(project ? { project: { id: project.id, name: project.name } } : {}),
    ...(item.kind === "approval" && item.runId?.startsWith("cli_") ? { cli: true } : {}),
  };
}

/** Conversation ids of items whose chat the Core has not named yet (then inbox.list is asked again). */
export function unnamedChats(items: InboxItem[], chats: ReadonlyMap<string, InboxChat>): string[] {
  return [...new Set(items.filter((i) => !chats.has(i.conversationId)).map((i) => i.conversationId))];
}

export interface Waiting {
  approvals: BusEvent<PermissionRequestedPayload>[];
  asks: BusEvent<QuestionAskedPayload>[];
  questions: Question[];
}

/**
 * One event of approvals.subscribe applied to what waits. `reloadQuestions`: a scheduled check
 * filed a durable question, whose full record (choices, objects) only questions.list gives.
 */
export function applyWaitingEvent(w: Waiting, e: BusEvent): { next: Waiting; reloadQuestions: boolean } {
  switch (e.type) {
    case "permission.requested": {
      const req = e as BusEvent<PermissionRequestedPayload>;
      if (w.approvals.some((x) => x.payload.requestId === req.payload.requestId)) break;
      return { next: { ...w, approvals: [...w.approvals, req] }, reloadQuestions: false };
    }
    case "permission.resolved": {
      const id = (e.payload as PermissionResolvedPayload).requestId;
      return { next: { ...w, approvals: w.approvals.filter((x) => x.payload.requestId !== id) }, reloadQuestions: false };
    }
    case "question.asked": {
      const ask = e as BusEvent<QuestionAskedPayload>;
      if (ask.payload.durable) return { next: w, reloadQuestions: true };
      if (w.asks.some((x) => x.payload.questionId === ask.payload.questionId)) break;
      return { next: { ...w, asks: [...w.asks, ask] }, reloadQuestions: false };
    }
    case "question.answered": {
      const id = (e.payload as QuestionAnsweredPayload).questionId;
      return { next: { ...w, asks: w.asks.filter((x) => x.payload.questionId !== id), questions: w.questions.filter((x) => x.id !== id) }, reloadQuestions: false };
    }
  }
  return { next: w, reloadQuestions: false };
}

