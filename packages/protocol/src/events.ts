/**
 * Event envelope for the agent bus (docs/architecture.md section 5.3).
 * Every thing that happens becomes one append-only event.
 */
import type { MessageAttachment } from "./composer.js";
import type { ImageAttachment } from "./drawings.js";
import type { RunStartedTeam } from "./agentTeams.js";
import type { RunStartedPlanner } from "./planner.js";

export type ActorKind = "user" | "agent" | "model" | "tool" | "knowledge" | "memory" | "system";

export interface Actor {
  kind: ActorKind;
  id: string;
  label?: string;
}

export const EVENT_TYPES = [
  "run.started",
  "run.finished",
  "run.failed",
  "run.cancelled",
  "message.created",
  "message.delta",
  "reasoning.delta",
  "reasoning.summary",
  "model.queued",
  "model.request",
  "model.response",
  "tool.call",
  "tool.result",
  "tool.error",
  "permission.requested",
  "permission.resolved",
  "permission.mode",
  "agent.handoff",
  "agent.status",
  "agent.delegated",
  "agent.returned",
  "question.asked",
  "question.answered",
  "pipeline.started",
  "pipeline.step",
  "pipeline.finished",
  "parallel.started",
  "parallel.child",
  "parallel.judged",
  "multi.started",
  "multi.lane",
  "multi.finished",
  "multi.picked",
  "subagents.started",
  "subagents.child",
  "subagents.finished",
  "group.started",
  "group.turn",
  "group.moderated",
  "group.said",
  "group.finished",
  "knowledge.query",
  "knowledge.result",
  "memory.read",
  "memory.write",
  "memory.proposed",
  "memory.rejected",
  "skill.proposed",
  "skill.resolved",
  "learning.reviewed",
  "recipe.suggested",
  "context.compacted",
  "plan.updated",
  "changeset.updated",
  "changeset.applied",
  "changeset.discarded",
  "changeset.previewed",
  "changeset.refused",
  "model.fallback",
  "model.switched",
  "model.ramguard",
  "consent.requested",
  "consent.resolved",
  "lease.wait",
  "board.item",
  "board.message",
  "artifact.created",
  "artifact.updated",
  "artifact.deleted",
  "schedule.changed",
  "schedule.run",
  // Knowledge (rules.ts, packs.ts): a rule pack ran; a file moved to another CDE state.
  "rules.run",
  "cde.state",
  // Agent teams (agentTeams.ts): in the team chat.
  "team.attached",
  "team.detached",
  "team.lead_changed",
  // "Plan with a team" (planner.ts): in the planner chat.
  "planner.proposed",
  "planner.accepted",
  "planner.step",
  "planner.state",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

/** Streaming events are sent to the UI but never stored. */
/** Events a UI shows per page when it opens a chat or loads older ones (O02). A request without `limit` still gets every event. */
export const EVENT_PAGE_SIZE = 2000;

/**
 * Events that fold into state which outlives the page the UI shows: the open change sets, the
 * artifacts, the team and its lead, the permission mode, proposals waiting for an answer, the
 * plan and the planner state. The first page of a chat carries the ones older than the page too,
 * so paging does not lose them. They are small and few; at most one more page of them is sent.
 */
export const PAGE_STATE_EVENT_TYPES: ReadonlySet<EventType> = new Set([
  "permission.mode",
  "memory.proposed",
  "memory.write",
  "memory.rejected",
  "skill.proposed",
  "skill.resolved",
  "context.compacted",
  "plan.updated",
  "changeset.updated",
  "changeset.applied",
  "changeset.discarded",
  "artifact.created",
  "artifact.updated",
  "artifact.deleted",
  "team.attached",
  "team.detached",
  "team.lead_changed",
  "planner.proposed",
  "planner.accepted",
  "planner.step",
  "planner.state",
]);

export const EPHEMERAL_EVENT_TYPES: ReadonlySet<EventType> = new Set(["message.delta", "reasoning.delta", "agent.status"]);

/**
 * Who stands behind an event a person causes (T25): the paired device that sent the call, and the
 * Windows user and PC name of the Core. Stored on this PC only: `osUser` and `machine` are removed
 * from what a paired device receives, and from every export that leaves the PC.
 */
export interface EventVia {
  device?: { id: string; name: string };
  osUser?: string;
  machine?: string;
}

export interface EventMeta {
  /** Set only on events a person causes: the chat message, a permission or consent answer, apply and discard. */
  via?: EventVia;
  tokensIn?: number;
  tokensOut?: number;
  durationMs?: number | null;
  redacted?: boolean;
}

export interface BusEvent<P = unknown> {
  /** ULID, sortable by time. */
  id: string;
  /** Strictly increasing per conversation. Ephemeral events carry the seq of the last stored event. */
  seq: number;
  ts: string;
  conversationId: string;
  runId?: string;
  parentId?: string;
  causedBy?: string;
  from: Actor;
  to?: Actor;
  type: EventType;
  payload: P;
  meta?: EventMeta;
}

export type NewEvent<P = unknown> = Omit<BusEvent<P>, "id" | "seq" | "ts">;

/* Payloads for the events the MVP emits */
export interface MessageCreatedPayload {
  messageId: string;
  role: "user" | "assistant";
  text: string;
  /** Images the user attached (user messages only). */
  images?: ImageAttachment[];
  /** Files, knowledge documents and text the user attached, as resolved by the Core (user messages only). */
  attachments?: MessageAttachment[];
  model?: string;
  accountId?: string;
  /** Provider reasoning blocks kept for round trips; not shown as text. */
  reasoning?: { text: string; opaque?: unknown }[];
  /** Tool calls the assistant made in this message. Their results follow as tool.result events. */
  toolCalls?: { id: string; name: string; args: unknown }[];
  /** User messages: "Answer only from sources" was on for this question. The chat's toggle restores from it. */
  grounded?: boolean;
  /** User messages: CLI mode was on for this question. The chat's toggle restores from it. */
  lean?: boolean;
}
export interface MessageDeltaPayload {
  messageId: string;
  text: string;
}
/**
 * What an external agent is doing when no text arrives (ephemeral). "starting" then "ready":
 * its program and session start for this run (seconds). "working": sent again every few seconds
 * while an action of the agent is still open, or while the agent has gone quiet.
 */
export interface AgentStatusPayload {
  agentId: string;
  state: "starting" | "ready" | "working" | "queued";
  /** working: the open action that has run longest. Without one, the agent sends nothing. */
  tool?: { callId: string; name: string };
  /** working: how long that action has run, or how long the agent has been quiet. */
  elapsedMs?: number;
  /** queued: how many runs are ahead. */
  ahead?: number;
  /** queued: what holds the run back. */
  reason?: "max_runs" | "agent_limit" | "account_limit" | "chat_busy";
}

export interface RunStartedPayload {
  /** The agent that runs this request. Older events have none: the native agent. */
  agentId?: string;
  /** Provider account and model, when the agent uses the user's choice. */
  accountId?: string;
  model?: string;
  /** Set for a run another agent delegated through the Hub (5.4): the run that asked, in its chat. */
  parent?: { runId: string; conversationId: string; label: string; depth: number };
  /** Set for the first run after a handoff (Hub 2): it continues the chat with a budgeted summary. */
  handoff?: { handoffId: string; fromAgentId?: string; fromLabel: string };
  /** Set for a run of a pipeline step, a parallel child, a judge, a group chat turn or its moderator (Hub 2), or a subagent. */
  orchestration?: { id: string; kind: "pipeline" | "parallel" | "judge" | "group" | "moderator" | "subagent" | "multi"; index: number };
  /** Auto model: the Core picks the model per message (model.switched says which). */
  autoModel?: boolean;
  /** Set for a coordinator run: a pipeline, parallel run or group chat the user started in this chat, or a recipe run (no model). */
  coordinator?: "pipeline" | "parallel" | "group" | "recipe" | "multi";
  /** Set for a recipe run (recipes.ts): which recipe ran. It calls no model. */
  recipe?: { id: string; title: string };
  /** The discipline profile id of the agent preset that runs (disciplines.ts), when it has one. */
  discipline?: string;
  /** Agent teams: every run in a team chat or a member's chat, with the roster it really had. */
  team?: RunStartedTeam;
  /** "Plan with a team": a run in a planner chat, or a plan step's run in the team chat. */
  planner?: RunStartedPlanner;
}
export interface RunFinishedPayload {
  finishReason: string;
  inputTokens?: number;
  outputTokens?: number;
}
export interface RunFailedPayload {
  code: string;
  message: string;
  retryable: boolean;
}
