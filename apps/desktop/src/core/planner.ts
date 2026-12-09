/**
 * "Plan with a team" on the desktop and the phone (roadmap/n-agent-teams-plan.md NP.2.8, task N03c):
 * the pure part. The `planner.*` events folded into what the chat shows, which `planner.control`
 * actions the transition table allows, the composer's lock, and what a device may accept.
 * No React: `views/PlannerParts.tsx` renders these.
 */
import {
  PLANNER_RUNNING_STATES,
  type BusEvent,
  type PlanStep,
  type PlanStepState,
  type PlanTeam,
  type PlannerAcceptedPayload,
  type PlannerAction,
  type PlannerMode,
  type PlannerProposedPayload,
  type PlannerReason,
  type PlannerSession,
  type PlannerState,
  type PlannerStatePayload,
  type PlannerStepPayload,
} from "@t3lab/protocol";

/** What the planner chat's events say so far (a replay of the same events gives the same view). */
export interface PlannerView {
  sessionId: string;
  revision: number;
  title: string;
  steps: PlanStep[];
  team?: PlanTeam;
  artifactId?: string;
  artifactVersion?: number;
  state: PlannerState;
  reason?: PlannerReason;
  done: number;
  total: number;
  mode?: PlannerMode;
  teamConversationId?: string;
  budgetTokens?: number | null;
  /** Counts the planner events seen: a change tells the card to ask the Core for the full session. */
  ticks: number;
}

/** One planner event applied to the view. Other events change nothing. */
export function foldPlannerEvent(v: PlannerView | undefined, e: BusEvent): PlannerView | undefined {
  switch (e.type) {
    case "planner.proposed": {
      const p = e.payload as PlannerProposedPayload;
      if (v && v.sessionId === p.sessionId && v.revision > p.revision) return v;
      const steps = p.steps.map((s): PlanStep => ({ id: s.id, title: s.title, detail: "", ...(s.memberAgentId ? { memberAgentId: s.memberAgentId } : {}), state: "todo" }));
      return {
        sessionId: p.sessionId, revision: p.revision, title: p.title, steps, team: p.team, artifactId: p.artifactId, artifactVersion: p.artifactVersion,
        state: "proposed", done: 0, total: steps.length, ticks: (v?.ticks ?? 0) + 1,
      };
    }
    case "planner.accepted": {
      const p = e.payload as PlannerAcceptedPayload;
      if (!v || v.sessionId !== p.sessionId) return v;
      return {
        ...v, state: "starting", mode: p.mode, teamConversationId: p.teamConversationId, team: { kind: "existing", teamId: p.teamId, teamName: p.teamName },
        ...(p.budgetTokens !== undefined ? { budgetTokens: p.budgetTokens } : {}), ticks: v.ticks + 1,
      };
    }
    case "planner.step": {
      const p = e.payload as PlannerStepPayload;
      if (!v || v.sessionId !== p.sessionId) return v;
      const steps = v.steps.map((s): PlanStep => {
        if (s.id !== p.stepId) return s;
        const { summary: _summary, error: _error, runId: _runId, ...rest } = s;
        return { ...rest, state: p.state as PlanStepState, ...(p.runId ? { runId: p.runId } : {}), ...(p.summary ? { summary: p.summary } : {}), ...(p.error ? { error: p.error } : {}) };
      });
      return { ...v, steps, total: p.total, ticks: v.ticks + 1 };
    }
    case "planner.state": {
      const p = e.payload as PlannerStatePayload;
      if (!v || v.sessionId !== p.sessionId) return v;
      const { reason: _reason, ...rest } = v;
      return { ...rest, state: p.state, ...(p.reason ? { reason: p.reason } : {}), done: p.done, total: p.total, ticks: v.ticks + 1 };
    }
    default:
      return v;
  }
}

/** A session drawn from the events alone (before planner.get answers, and in tests). */
export function sessionOfView(v: PlannerView, conversationId: string): PlannerSession {
  return {
    id: v.sessionId, projectId: null, conversationId, state: v.state, ...(v.reason ? { reason: v.reason } : {}), title: v.title, revision: v.revision,
    ...(v.artifactId ? { artifactId: v.artifactId } : {}), ...(v.artifactVersion ? { artifactVersion: v.artifactVersion } : {}),
    ...(v.team ? { team: v.team } : {}), ...(v.teamConversationId ? { teamConversationId: v.teamConversationId } : {}),
    mode: v.mode ?? "auto", steps: v.steps, ...(v.budgetTokens !== undefined ? { budgetTokens: v.budgetTokens } : {}), spentTokens: 0, createdAt: "", updatedAt: "",
  };
}

/**
 * The Core's answer is the truth; the events only fill the gap before it arrives, and cover a proposal
 * newer than the answer (the card asks again as soon as an event arrives).
 */
export function fetchedIsCurrent(fetched: PlannerSession | undefined, v: PlannerView | undefined): boolean {
  if (!fetched) return false;
  if (!v || fetched.id !== v.sessionId) return true;
  return fetched.revision >= v.revision;
}

type Gate = Pick<PlannerSession, "state" | "reason">;

/** The transition table of NP.2.8: what `planner.control` accepts now (anything else is `bad_request`). */
export function controlAllowed(s: Gate, action: PlannerAction): boolean {
  switch (action) {
    case "pause": return s.state === "running";
    case "resume": return s.state === "paused";
    case "next": return s.state === "paused" && s.reason === "step_mode";
    case "retry": return s.state === "failed" && s.reason !== "policy";
    case "skip": return s.state === "failed" || s.state === "paused";
    case "stop": return s.state !== "done" && s.state !== "stopped";
  }
}

/** The buttons of the progress card, in order. The phone shows the second list. */
export const PLANNER_CONTROLS: readonly PlannerAction[] = ["pause", "resume", "next", "retry", "skip", "stop"];
export const PHONE_CONTROLS: readonly PlannerAction[] = ["pause", "resume", "next", "stop"];

/** The plan runs: its team chat is locked for the user (the Core refuses chat.send there). */
export const planLocked = (s: Pick<PlannerSession, "state"> | undefined): boolean => !!s && PLANNER_RUNNING_STATES.includes(s.state);

/** The proposal can be accepted now. */
export const canAcceptPlan = (s: Pick<PlannerSession, "state" | "revision" | "team">): boolean => s.state === "proposed" && s.revision >= 1 && !!s.team;

/** The plan has ended: "Plan again" starts a new session in the same chat. */
export const planEnded = (s: Pick<PlannerSession, "state">): boolean => s.state === "done" || s.state === "stopped";

/**
 * What a paired device may accept: only the team the proposal names, and only when that is a saved
 * team. A proposal with a new team is changed at the PC.
 */
export function deviceAccept(s: Pick<PlannerSession, "team">): { kind: "existing"; teamId: string } | undefined {
  return s.team?.kind === "existing" ? { kind: "existing", teamId: s.team.teamId } : undefined;
}

export const stepsDone = (s: Pick<PlannerSession, "steps">): number => s.steps.filter((x) => x.state === "done").length;

/** The card the chat shows: nothing while drafting, the proposal, then the progress of an accepted plan. */
export const planCardKind = (s: Pick<PlannerSession, "state">): "none" | "proposal" | "progress" => (s.state === "drafting" ? "none" : s.state === "proposed" ? "proposal" : "progress");

/** What the user chose on the proposal card. */
export interface AcceptChoice {
  team: { kind: "existing"; teamId: string } | { kind: "new"; team: Extract<PlanTeam, { kind: "new" }>["team"] };
  mode?: PlannerMode;
  budgetTokens?: number;
}

/** The `planner.accept` params: always the revision on screen, so an old proposal is refused by the Core. */
export function acceptParams(s: Pick<PlannerSession, "id" | "revision">, c: AcceptChoice) {
  return { sessionId: s.id, revision: s.revision, team: c.team, ...(c.mode ? { mode: c.mode } : {}), ...(c.budgetTokens ? { budgetTokens: c.budgetTokens } : {}) };
}
