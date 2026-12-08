/**
 * The Hub (docs/architecture.md 5.4): how agents reach each other. External agents get
 * the Hub tools as an MCP server in their ACP session; the native agent gets the same
 * tools from the tool host. Events of the Hub are below; the tool calls themselves are
 * ordinary tool.call / tool.result events.
 */
import type { RunSummary } from "./runSummary.js";

/** Name of the Hub's MCP server in an ACP session/new. */
export const HUB_SERVER_NAME = "t3lab-hub";

/**
 * The Hub tools as an MCP client sees them (step 18: the first four; Hub 2: up to memory_save;
 * learning: history_search over this project's past chats and skill_propose, which proposes a skill
 * or a patch for the user to review; subagents: subagents_run opens several agents at once, each on
 * its own task; artifacts: artifact_create, artifact_update and artifact_read are the artifacts tools
 * of the native agent, for the run's own chat; scheduled checks: ask_later files a durable question
 * and returns at once, only in a scheduled run; agent teams: plan_propose proposes a plan and a team,
 * only in a "Plan with a team" chat, roadmap/n-agent-teams-plan.md NP.1.3).
 */
export const HUB_TOOLS = ["agents_list", "agent_delegate", "knowledge_search", "ask_user", "pipeline_run", "parallel_judge", "subagents_run", "group_chat", "handoff", "memory_search", "memory_save", "history_search", "skill_propose", "artifact_create", "artifact_update", "artifact_read", "ask_later", "plan_propose"] as const;

/** Snippets history_search returns at most. */
export const HISTORY_SEARCH_LIMIT = 20;

/** One hit of history_search: a message of a past chat of the run's project. */
export interface HistoryHit {
  conversationId: string;
  title: string;
  messageId: string;
  role: "user" | "assistant";
  snippet: string;
  at: string;
}
export type HubToolName = (typeof HUB_TOOLS)[number];

/** Defaults [ASSUMPTION — tune with real use]. */
export const HUB_DEFAULTS = {
  /** Levels of delegation below a chat's run: 2 = A → B → C, and C cannot delegate. */
  maxDepth: 2,
  /** How long ask_user waits for the user. */
  askTimeoutMs: 10 * 60_000,
  /** Characters of a delegate's answer given back to the calling agent. */
  answerChars: 20_000,
} as const;

/** One agent as agents_list shows it. */
export interface HubAgentInfo {
  id: string;
  name: string;
  kind: string;
  /** Who makes it, for external agents ("OpenAI", "Anthropic"). */
  vendor?: string;
  description?: string;
  caps: { tools: boolean; images: boolean; reasoning: boolean; choosesModel: boolean };
  status: "ready";
}

/**
 * A provider account a native subagent can run on (agents_list), with model ids from the
 * provider's live list: never from a list in the code.
 */
export interface HubModelChoice {
  accountId: string;
  /** The provider kind ("anthropic", "openai", "gemini", "ollama"…). */
  provider: string;
  label: string;
  models: string[];
}

/** Where a child run came from: shown in the child chat as a link back. */
export interface RunParentRef {
  runId: string;
  conversationId: string;
  /** Who delegated: the parent run's agent or model. */
  label: string;
  /** 1 for a run delegated from a chat's run, 2 for one below that. */
  depth: number;
}

/** agent.delegated: an agent gave a task to another agent (in the parent's conversation). */
export interface AgentDelegatedPayload {
  delegationId: string;
  /** The hub tool call that asked for it. */
  callId: string;
  agentId: string;
  agentLabel: string;
  task: string;
  childConversationId: string;
  childRunId: string;
  depth: number;
}

/** A short form of the child's run summary, for the calling agent and the delegate row. */
export interface DelegateSummary {
  status: RunSummary["status"];
  endCode?: string;
  endMessage?: string;
  wallMs: number;
  turns: number;
  tokensIn: number;
  tokensOut: number;
  toolCalls: number;
  approvals: number;
  /** Change set items the child staged or wrote (they are in the parent chat's change set). */
  changes: number;
}

/** agent.returned: the delegate's run ended. */
export interface AgentReturnedPayload {
  delegationId: string;
  callId: string;
  agentId: string;
  agentLabel: string;
  childConversationId: string;
  childRunId: string;
  /** The delegate's final answer (cut to HUB_DEFAULTS.answerChars). */
  text: string;
  summary: DelegateSummary;
}

/** question.asked: an agent asks the user a question in the chat (ask_user). */
export interface QuestionAskedPayload {
  questionId: string;
  question: string;
  /** Suggested answers; the user may still type their own. */
  options?: string[];
  /** Who asks. */
  agentLabel: string;
  /** Set when a delegated agent asks: the child chat it works in. */
  via?: { agentId: string; label: string; conversationId: string; runId: string };
  /** When the question gives up (ISO time). */
  expiresAt: string;
  /** A durable question filed by a scheduled run (schedules.ts): it does not block and survives a restart. */
  durable?: boolean;
  /** The document the question is about (audit target), for a durable question. */
  document?: string;
}

/** question.answered: the user answered, or the question timed out or was cancelled. */
export interface QuestionAnsweredPayload {
  questionId: string;
  status: "answered" | "timeout" | "cancelled";
  answer?: string;
  /** Durable question: the chosen choice, its label, an optional note and who answered. */
  choiceId?: string;
  choiceLabel?: string;
  note?: string;
  who?: { id: string; label?: string; device?: string; windowsUser?: string };
  /** The document the question is about (audit target). */
  document?: string;
  /**
   * Durable question: how it was closed, so a view can tell a mute or a dismissal from an answer
   * (a mute and a dismissal keep `status: "answered"` for the audit row). `expired`: its time ran out.
   */
  closed?: "answered" | "muted" | "dismissed" | "expired";
}

/** A permission request of a delegated agent, shown in the parent chat (permission.requested). */
export interface PermissionVia {
  agentId: string;
  label: string;
  conversationId: string;
  runId: string;
}

/** A short line about a delegate run, for the calling agent. */
export function delegateSummaryLine(s: DelegateSummary): string {
  const sec = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
  const parts = [`${s.status === "finished" ? "finished" : s.status === "cancelled" ? "was stopped" : s.status === "failed" ? `failed (${s.endCode ?? "error"})` : "is running"} after ${sec(s.wallMs)}`];
  if (s.turns) parts.push(`${s.turns} model turn${s.turns === 1 ? "" : "s"}${s.tokensIn + s.tokensOut ? ` (${s.tokensIn} in, ${s.tokensOut} out)` : ""}`);
  if (s.toolCalls) parts.push(`${s.toolCalls} tool call${s.toolCalls === 1 ? "" : "s"}`);
  if (s.approvals) parts.push(`${s.approvals} approval${s.approvals === 1 ? "" : "s"} asked`);
  if (s.changes) parts.push(`${s.changes} change${s.changes === 1 ? "" : "s"} in this chat's change set, waiting for the user's review`);
  return parts.join(", ");
}

/** The short summary of a child run, from its full summary. */
export function delegateSummary(r: RunSummary | undefined): DelegateSummary {
  if (!r) return { status: "failed", endCode: "no_run", wallMs: 0, turns: 0, tokensIn: 0, tokensOut: 0, toolCalls: 0, approvals: 0, changes: 0 };
  return {
    status: r.status,
    ...(r.endCode ? { endCode: r.endCode } : {}),
    ...(r.endMessage ? { endMessage: r.endMessage } : {}),
    wallMs: r.wallMs,
    turns: r.turns.count,
    tokensIn: r.turns.tokensIn,
    tokensOut: r.turns.tokensOut,
    toolCalls: r.tools.calls,
    approvals: r.approvals.asked,
    changes: r.changes ? r.changes.staged + r.changes.written : 0,
  };
}
