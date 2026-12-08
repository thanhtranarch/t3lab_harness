/**
 * "Plan with a team" (roadmap/n-agent-teams.md N03; build design roadmap/n-agent-teams-plan.md NP.2.8,
 * NP.3.1, NP.3.5). A planner session is a chat plus a Core driver: the planner agent (a native agent)
 * talks and calls one tool, `plan_propose`. After the user accepts, Core code (not a model) sends the
 * plan's steps to the team chat's lead one by one and records each result. The planner never
 * delegates and never applies.
 *
 * Like agentTeams.ts, this file must not import api.ts at run time (api.ts spreads PlannerRequestSchemas).
 */
import { z } from "zod";
import type { Conversation } from "./api.js";
import { AGENT_TEAM_LIMITS, AgentTeamInputSchema, type AgentTeamInput } from "./agentTeams.js";
import { ClientRequestIdSchema } from "./idempotency.js";

export const PLANNER_LIMITS = {
  steps: 20,
  titleChars: 120,
  detailChars: 2000,
  /** The proposal's summary (plan_propose `summary`, NP.1.3). */
  summaryChars: 1000,
  /** plan_propose calls per chat run. */
  proposalsPerRun: 5,
  /** planner.list answers at most this many sessions. */
  listed: 100,
} as const;

export const PLANNER_STATES = ["drafting", "proposed", "starting", "running", "pausing", "paused", "failed", "done", "stopped"] as const;
export type PlannerState = (typeof PLANNER_STATES)[number];
export const PLANNER_REASONS = ["user", "step_mode", "stopped_run", "restart", "step_failed", "budget", "policy", "team"] as const;
export type PlannerReason = (typeof PLANNER_REASONS)[number];
export const PLAN_STEP_STATES = ["todo", "running", "done", "failed", "skipped"] as const;
export type PlanStepState = (typeof PLAN_STEP_STATES)[number];
export const PLANNER_MODES = ["auto", "step"] as const;
export type PlannerMode = (typeof PLANNER_MODES)[number];
export const PLANNER_ACTIONS = ["pause", "resume", "next", "retry", "skip", "stop"] as const;
export type PlannerAction = (typeof PLANNER_ACTIONS)[number];
/** States in which a session is still in progress (one per planner chat); `done` and `stopped` end it. */
export const PLANNER_ACTIVE_STATES: readonly PlannerState[] = ["drafting", "proposed", "starting", "running", "pausing", "paused", "failed"];
/** States in which the plan runs: its team chat is locked for the user (NP.2.8). */
export const PLANNER_RUNNING_STATES: readonly PlannerState[] = ["starting", "running", "pausing"];

/** The team a proposal names: a saved team, or a new one (saved with origin "planner" on accept). */
export type PlanTeam = { kind: "existing"; teamId: string; teamName: string } | { kind: "new"; team: AgentTeamInput };

export interface PlanStep {
  /** "s1" … "s20". */
  id: string;
  title: string;
  detail: string;
  /** A hint: who should do it. */
  memberAgentId?: string;
  state: PlanStepState;
  runId?: string;
  startedAt?: string;
  endedAt?: string;
  summary?: string;
  error?: { code: string; message: string };
}

export interface PlannerSession {
  /** pls_<ulid>. */
  id: string;
  projectId: string | null;
  /** The planner chat. */
  conversationId: string;
  state: PlannerState;
  reason?: PlannerReason;
  title?: string;
  summary?: string;
  /** 0 until the first proposal. */
  revision: number;
  artifactId?: string;
  artifactVersion?: number;
  /** The proposal's team; after accept always kind "existing". */
  team?: PlanTeam;
  teamConversationId?: string;
  mode: PlannerMode;
  steps: PlanStep[];
  budgetTokens?: number | null;
  spentTokens: number;
  /** planner.start `teamId`: a team the planner is told to prefer (a hint; the proposal decides). */
  suggestedTeamId?: string;
  createdAt: string;
  updatedAt: string;
}

/** A plan in the Inbox (inbox.list `plans`). */
export interface InboxPlan {
  /** "<sessionId>:<kind>:<revision>": what inbox.seen marks. */
  id: string;
  sessionId: string;
  conversationId: string;
  title: string;
  kind: "proposed" | "done" | "failed" | "paused";
  done: number;
  total: number;
  at: string;
}

/* ── The plan_propose Hub tool (NP.1.3) ── */

/** plan_propose's team: an existing team (preferred), or a new one with 2–12 members, the lead included. */
export const PlanProposeTeamSchema = z.union([
  z.object({ teamId: z.string().min(1).max(100) }).strict(),
  z
    .object({
      name: z.string().trim().min(1).max(AGENT_TEAM_LIMITS.nameChars),
      leadAgentId: z.string().min(1).max(100),
      members: z
        .array(z.object({ agentId: z.string().min(1).max(100), role: z.string().trim().min(1).max(AGENT_TEAM_LIMITS.roleChars), brief: z.string().max(AGENT_TEAM_LIMITS.briefChars).optional() }))
        .min(AGENT_TEAM_LIMITS.minMembers)
        .max(AGENT_TEAM_LIMITS.maxMembers),
    })
    .strict(),
]);

export const PlanProposeArgsSchema = z.object({
  title: z.string().trim().min(1).max(PLANNER_LIMITS.titleChars),
  /** Shown above the steps. */
  summary: z.string().max(PLANNER_LIMITS.summaryChars).optional(),
  steps: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(PLANNER_LIMITS.titleChars),
        /** What the lead should get done in this step. */
        detail: z.string().max(PLANNER_LIMITS.detailChars),
        /** A hint: who should do it. */
        memberAgentId: z.string().min(1).max(100).optional(),
      }),
    )
    .min(1)
    .max(PLANNER_LIMITS.steps),
  team: PlanProposeTeamSchema,
});
export type PlanProposeArgs = z.infer<typeof PlanProposeArgsSchema>;

/* ── Events (stored in the planner chat; events.ts EVENT_TYPES) ── */

export interface PlannerProposedPayload {
  sessionId: string;
  revision: number;
  title: string;
  steps: { id: string; title: string; memberAgentId?: string }[];
  team: PlanTeam;
  artifactId: string;
  artifactVersion: number;
}
export interface PlannerAcceptedPayload {
  sessionId: string;
  revision: number;
  teamId: string;
  teamName: string;
  teamConversationId: string;
  mode: PlannerMode;
  budgetTokens?: number | null;
}
export interface PlannerStepPayload {
  sessionId: string;
  stepId: string;
  index: number;
  total: number;
  title: string;
  state: PlanStepState;
  runId?: string;
  summary?: string;
  error?: { code: string; message: string };
}
export interface PlannerStatePayload {
  sessionId: string;
  state: PlannerState;
  reason?: PlannerReason;
  done: number;
  total: number;
}

/** `run.started.planner`: a run in a planner chat, or a plan step's run in the team chat. */
export interface RunStartedPlanner {
  sessionId: string;
  stepId?: string;
}

/* ── RPC (NP.1.1) ── */

const IdSchema = z.string().min(1).max(100);

/** planner.accept's team: the one the proposal names, or a new or edited one (not from a device). */
export const PlannerAcceptTeamSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("existing"), teamId: IdSchema }),
  z.object({ kind: z.literal("new"), team: AgentTeamInputSchema }),
]);

export const PlannerRequestSchemas = {
  /** Starts a planner session in a new chat ("Plan: New plan") or an existing ordinary chat. `teamId`: a team the planner is told to prefer. UI and a device with send. */
  "planner.start": z.object({ projectId: IdSchema.optional(), conversationId: IdSchema.optional(), teamId: IdSchema.optional() }),
  /** One session, by its id or its planner chat. UI and a device with read. */
  "planner.get": z
    .object({ sessionId: IdSchema.optional(), conversationId: IdSchema.optional() })
    .refine((q) => !!q.sessionId !== !!q.conversationId, { message: "Give sessionId or conversationId" }),
  /** Sessions, newest first, at most 100. UI and a device with read. */
  "planner.list": z.object({ projectId: IdSchema.optional(), active: z.boolean().optional() }),
  /** Accepts the proposal of `revision`. A device may accept only kind "existing" with the team the proposal names. UI and a device with send. */
  "planner.accept": z.object({
    sessionId: IdSchema,
    revision: z.number().int().min(1),
    team: PlannerAcceptTeamSchema,
    mode: z.enum(PLANNER_MODES).optional(),
    budgetTokens: z.number().int().min(1).nullable().optional(),
    clientRequestId: ClientRequestIdSchema,
  }),
  /** Pause, resume, next, retry, skip or stop a running plan (the transition table of NP.2.8). UI and a device with send. */
  "planner.control": z.object({ sessionId: IdSchema, action: z.enum(PLANNER_ACTIONS), clientRequestId: ClientRequestIdSchema }),
} as const;

export interface PlannerResults {
  "planner.start": { session: PlannerSession; conversation: Conversation };
  "planner.get": PlannerSession;
  "planner.list": PlannerSession[];
  "planner.accept": { session: PlannerSession; teamConversation: Conversation };
  "planner.control": PlannerSession;
}
