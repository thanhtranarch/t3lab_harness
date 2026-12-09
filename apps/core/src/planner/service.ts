/**
 * PlannerService (roadmap/n-agent-teams-plan.md NP.2.8, NP.3.5, task N03a): the planner session's
 * state machine and the Core driver that runs an accepted plan.
 *
 * The driver is Core code, not a model: after the user accepts, it sends the plan's steps one by
 * one to the team chat's lead (`Runner.send` with the internal `plannerStep` marker) and follows
 * `Runner.onRunEnded` for the run of the step that is running. Every transition saves the session,
 * then publishes its event. It holds no timers. It reacts to a proposal, `planner.accept`,
 * `planner.control`, the end of a step's run and the Core's start (the restart rule).
 *
 * Rules: step mode is forced when the lead is not a native agent (4.3 rule 6, QN4); a failed step
 * fails the plan; the session's token budget is checked before each step; the IT policy's
 * `agentTeams: "off"` fails the plan before its next step; a run the user stops pauses the plan
 * and puts its step back to do. Nothing here applies a change: "done" means "the lead reported".
 */
import {
  AGENT_TEAM_LIMITS,
  PlanProposeArgsSchema,
  PLANNER_LIMITS,
  PLANNER_RUNNING_STATES,
  POLICY_OFF_MESSAGE,
  type Actor,
  type AgentDescriptor,
  type AgentTeamInfo,
  type AgentTeamInput,
  type BusEvent,
  type Conversation,
  type InboxPlan,
  type MessageCreatedPayload,
  type PlannerAcceptedPayload,
  type PlannerAction,
  type PlannerMode,
  type PlannerProposedPayload,
  type PlannerReason,
  type PlannerSession,
  type PlannerState,
  type PlannerStatePayload,
  type PlannerStepPayload,
  type PlanStep,
  type PlanTeam,
  type RunFailedPayload,
  type RunStartedPayload,
  type TeamAttachedPayload,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { RunEndInfo, SendInput } from "../orchestrator/runner.js";
import { AgentTeamError, type AgentTeamService } from "../agentTeams/service.js";
import { ArtifactError, type ArtifactService, type ArtifactWho } from "../artifacts/service.js";
import { attachedEvent, cannotRun } from "../api/agentTeamsRpc.js";
import { planMarkdown, plannerExtra, stepPrompt } from "./prompt.js";
import type { PlannerStore } from "./store.js";

export class PlannerError extends Error {
  constructor(readonly code: "not_found" | "bad_request" | "forbidden", message: string) {
    super(message);
  }
}

/** The parts of the Runner the driver uses (as they are: N03a changes nothing in runner.ts). */
export interface PlannerRunner {
  send(input: SendInput): { runId: string };
  cancel(runId: string): boolean;
  onRunEnded(fn: (e: RunEndInfo) => void): () => void;
  busy(conversationId: string): boolean;
}

export interface PlannerServiceDeps {
  store: PlannerStore;
  chats: Store;
  bus: EventBus;
  runner: PlannerRunner;
  teams: AgentTeamService;
  /** The agent as the registry shows it now (policy applied). */
  agent(id: string): AgentDescriptor | undefined;
  /** The IT policy has agentTeams on. Missing: on. */
  allowed?(): boolean;
  /** The artifact service: plan_propose writes the plan as a markdown artifact in the planner chat (N03b). */
  artifacts?: Pick<ArtifactService, "create" | "update" | "get">;
  now?(): Date;
}

/** What plan_propose answers when its run is not a planner run (NP.1.3). */
export const PLAN_PROPOSE_ONLY_MESSAGE = 'plan_propose works only in a "Plan with a team" chat.';
/** plan_propose in a session that is no longer drafting or proposed (NP.1.3). */
export const PLAN_ALREADY_RUNNING_MESSAGE = "The plan is already running. The user can stop it and plan again.";
/** The 6th plan_propose of one chat run. */
export const planProposeLimitMessage = (n: number): string => `Not proposed: this chat run already proposed ${n} plans, the most one run may. End your turn; the user can ask for changes.`;
export const PLAN_STEPS_MESSAGE = `A plan has 1 to ${PLANNER_LIMITS.steps} steps.`;
export const PLAN_MEMBERS_MESSAGE = `A team has ${AGENT_TEAM_LIMITS.minMembers} to ${AGENT_TEAM_LIMITS.maxMembers} members, the lead included.`;

export const NEW_PLAN_TITLE = "Plan: New plan";
export const BUSY_MESSAGE = "Something is still running in this chat. Wait for it or press Stop first.";
export const notPossibleMessage = (state: PlannerState): string => `Not possible now: the plan is ${state}.`;
/** A device may accept only the team the proposal names (D9, QN7). */
export const DEVICE_TEAM_MESSAGE = "Change the team at the PC.";

const USER: Actor = { kind: "user", id: "user", label: "You" };
const PLANNER: Actor = { kind: "system", id: "planner", label: "Plan" };
const SUMMARY_CHARS = 500;

/** The steps a proposal gives, numbered "s1" … "s20". */
export interface ProposalInput {
  sessionId: string;
  title: string;
  summary?: string;
  steps: { title: string; detail: string; memberAgentId?: string }[];
  team: PlanTeam;
  artifactId: string;
  artifactVersion: number;
}

export interface AcceptInput {
  sessionId: string;
  revision: number;
  team: { kind: "existing"; teamId: string } | { kind: "new"; team: AgentTeamInput };
  mode?: PlannerMode;
  budgetTokens?: number | null;
}

export class PlannerService {
  /** Step run id → session id, for the runs this driver started (also after a stop, to count their tokens). */
  private readonly stepRuns = new Map<string, string>();
  /** Runs this driver cancels itself (stop): their end does not pause the plan. */
  private readonly cancelling = new Set<string>();
  private readonly off: () => void;

  constructor(private readonly d: PlannerServiceDeps) {
    this.off = d.runner.onRunEnded((e) => this.runEnded(e));
  }

  close(): void {
    this.off();
  }

  private now(): string {
    return (this.d.now?.() ?? new Date()).toISOString();
  }

  /* ── Reading ── */

  get(id: string): PlannerSession | undefined {
    return this.d.store.get(id);
  }

  /** The newest session of a planner chat. */
  forConversation(conversationId: string): PlannerSession | undefined {
    return this.d.store.forConversation(conversationId);
  }

  list(q: { projectId?: string; active?: boolean } = {}): PlannerSession[] {
    return this.d.store.list({ ...q, limit: PLANNER_LIMITS.listed });
  }

  /** The plan of this session runs now: its team chat is locked for the user, its lead and the chat cannot change. */
  planRunning(sessionId: string): boolean {
    const s = this.d.store.get(sessionId);
    return !!s && PLANNER_RUNNING_STATES.includes(s.state);
  }

  /** The extra instructions of a run in the planner chat (NP.3.5); undefined: no such session. */
  instructionsFor(sessionId: string): string | undefined {
    const s = this.d.store.get(sessionId);
    if (!s) return undefined;
    const hint = s.suggestedTeamId ? this.d.teams.get(s.suggestedTeamId) : undefined;
    return plannerExtra(s, hint ? { id: hint.id, name: hint.name } : undefined);
  }

  /* ── Start ── */

  /** planner.start: a new planner chat "Plan: New plan", or an ordinary (or finished planner) chat that gets a new session. */
  start(q: { projectId?: string; conversationId?: string; teamId?: string }): { session: PlannerSession; conversation: Conversation } {
    if (q.teamId && !this.d.teams.get(q.teamId)) throw new PlannerError("not_found", "Team not found");
    const id = `pls_${ulid()}`;
    let conv: Conversation;
    if (q.conversationId) {
      const c = this.d.chats.getConversation(q.conversationId);
      if (!c) throw new PlannerError("not_found", "Conversation not found");
      if (c.team && c.team.role !== "planner") throw new PlannerError("bad_request", "A team chat cannot become a planning chat.");
      const cur = this.d.store.forConversation(c.id);
      if (cur && cur.state !== "done" && cur.state !== "stopped") throw new PlannerError("bad_request", "This chat already has a plan in progress.");
      if (this.d.runner.busy(c.id)) throw new PlannerError("bad_request", BUSY_MESSAGE);
      this.d.chats.setConversationTeam(c.id, { role: "planner", plannerSessionId: id });
      conv = this.d.chats.getConversation(c.id)!;
    } else {
      if (q.projectId && !this.d.chats.getProject(q.projectId)) throw new PlannerError("not_found", "Project not found");
      conv = this.d.chats.createConversation(NEW_PLAN_TITLE, q.projectId ?? null, { role: "planner", plannerSessionId: id });
    }
    const ts = this.now();
    const session: PlannerSession = {
      id,
      projectId: conv.projectId ?? null,
      conversationId: conv.id,
      state: "drafting",
      revision: 0,
      mode: "auto",
      steps: [],
      spentTokens: 0,
      ...(q.teamId ? { suggestedTeamId: q.teamId } : {}),
      createdAt: ts,
      updatedAt: ts,
    };
    this.d.store.save(session);
    return { session, conversation: conv };
  }

  /* ── Propose (the plan_propose tool, N03b; tests call it directly) ── */

  /** Stores a proposal: revision + 1, state `proposed`, event `planner.proposed`. The tool checks the team and writes the artifact first. */
  propose(p: ProposalInput): PlannerSession {
    const s = this.must(p.sessionId);
    if (s.state !== "drafting" && s.state !== "proposed") throw new PlannerError("bad_request", PLAN_ALREADY_RUNNING_MESSAGE);
    if (!p.steps.length || p.steps.length > PLANNER_LIMITS.steps) throw new PlannerError("bad_request", PLAN_STEPS_MESSAGE);
    const next: PlannerSession = {
      ...s,
      state: "proposed",
      title: p.title,
      ...(p.summary ? { summary: p.summary } : {}),
      revision: s.revision + 1,
      artifactId: p.artifactId,
      artifactVersion: p.artifactVersion,
      team: p.team,
      steps: p.steps.map((x, i): PlanStep => ({ id: `s${i + 1}`, title: x.title, detail: x.detail, ...(x.memberAgentId ? { memberAgentId: x.memberAgentId } : {}), state: "todo" })),
      updatedAt: this.now(),
    };
    if (!p.summary) delete next.summary;
    this.d.store.save(next);
    this.d.bus.publish<PlannerProposedPayload>({
      conversationId: next.conversationId, type: "planner.proposed", from: PLANNER,
      payload: { sessionId: next.id, revision: next.revision, title: p.title, steps: next.steps.map((x) => ({ id: x.id, title: x.title, ...(x.memberAgentId ? { memberAgentId: x.memberAgentId } : {}) })), team: p.team, artifactId: p.artifactId, artifactVersion: p.artifactVersion },
    });
    return next;
  }

  /**
   * The plan_propose tool (NP.1.3, task N03b), after the Hub's checks (a planner run, 5 per run):
   * (1) the session is drafting or proposed, (2) the arguments, (3) the team exactly like
   * agentTeams.save (unknown or Google sign-in agents get the save's texts), (4) the plan as a
   * markdown artifact in the planner chat with the calling run as author (created on the first
   * proposal, a full-text update after that), (5) the proposal (revision + 1, `planner.proposed`).
   * Throws PlannerError with the text the model reads, so it can fix its call.
   */
  proposeFromTool(sessionId: string, raw: unknown, who: ArtifactWho): { session: PlannerSession; teamName: string } {
    const s = this.must(sessionId);
    if (s.state !== "drafting" && s.state !== "proposed") throw new PlannerError("bad_request", PLAN_ALREADY_RUNNING_MESSAGE);
    const bad = (m: string) => new PlannerError("bad_request", m);
    // The two counts first, in words (the schema would say "Array must contain …").
    const r = (raw ?? {}) as { steps?: unknown; team?: { members?: unknown } };
    if (!Array.isArray(r.steps) || r.steps.length < 1 || r.steps.length > PLANNER_LIMITS.steps) throw bad(PLAN_STEPS_MESSAGE);
    const rawMembers = r.team && typeof r.team === "object" ? r.team.members : undefined;
    if (Array.isArray(rawMembers) && (rawMembers.length < AGENT_TEAM_LIMITS.minMembers || rawMembers.length > AGENT_TEAM_LIMITS.maxMembers)) throw bad(PLAN_MEMBERS_MESSAGE);
    const parsed = PlanProposeArgsSchema.safeParse(raw);
    if (!parsed.success) throw bad(parsed.error.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join("; "));
    const a = parsed.data;

    // The team: a saved one, or a new one checked like agentTeams.save.
    let team: PlanTeam;
    let teamName: string;
    let members: { agentId: string; role: string; brief: string }[];
    let leadAgentId: string;
    if ("teamId" in a.team) {
      const t = this.d.teams.get(a.team.teamId);
      if (!t) throw new PlannerError("not_found", `Unknown team: ${a.team.teamId}. Call agents_list to see the saved teams.`);
      team = { kind: "existing", teamId: t.id, teamName: t.name };
      teamName = t.name;
      members = t.members.map((m) => ({ agentId: m.agentId, role: m.role, brief: m.brief ?? "" }));
      leadAgentId = t.leadAgentId;
    } else {
      let input;
      try {
        input = this.d.teams.check({ name: a.team.name, leadAgentId: a.team.leadAgentId, members: a.team.members.map((m) => ({ agentId: m.agentId, role: m.role, brief: m.brief ?? "" })) });
      } catch (err) {
        if (err instanceof AgentTeamError) throw new PlannerError(err.code, err.message);
        throw err;
      }
      team = { kind: "new", team: input };
      teamName = input.name;
      members = input.members.map((m) => ({ agentId: m.agentId, role: m.role, brief: m.brief }));
      leadAgentId = input.leadAgentId;
    }
    a.steps.forEach((x, i) => {
      if (x.memberAgentId && !members.some((m) => m.agentId === x.memberAgentId)) throw bad(`Step ${i + 1} suggests ${x.memberAgentId}, who is not a member of team ${teamName}.`);
    });

    const nameOf = (id: string) => this.d.agent(id)?.name ?? id;
    const text = planMarkdown({ title: a.title, ...(a.summary?.trim() ? { summary: a.summary.trim() } : {}), steps: a.steps, teamName, leadAgentId, members, nameOf });
    const art = this.writePlanArtifact(s, a.title, text, who);
    const session = this.propose({
      sessionId: s.id, title: a.title, ...(a.summary?.trim() ? { summary: a.summary.trim() } : {}),
      steps: a.steps.map((x) => ({ title: x.title, detail: x.detail, ...(x.memberAgentId ? { memberAgentId: x.memberAgentId } : {}) })),
      team, artifactId: art.id, artifactVersion: art.version,
    });
    return { session, teamName };
  }

  /** The plan's artifact: version 1 on the first proposal, a new version after that (a new artifact when the user deleted it). */
  private writePlanArtifact(s: PlannerSession, title: string, text: string, who: ArtifactWho): { id: string; version: number } {
    const arts = this.d.artifacts;
    if (!arts) throw new PlannerError("bad_request", "Not proposed: artifacts are not available in this Core.");
    try {
      if (s.artifactId) {
        try {
          const r = arts.update(s.conversationId, { id: s.artifactId, title, text }, who);
          return { id: r.artifact.id, version: r.version.version };
        } catch (err) {
          // The same plan again: its latest version stands.
          if (err instanceof ArtifactError && err.code === "unchanged") return { id: s.artifactId, version: arts.get(s.artifactId, { conversationId: s.conversationId }).artifact.latestVersion };
          if (!(err instanceof ArtifactError && (err.code === "deleted" || err.code === "not_found"))) throw err;
        }
      }
      const r = arts.create(s.conversationId, { title, type: "markdown", text }, who);
      return { id: r.artifact.id, version: r.version.version };
    } catch (err) {
      if (err instanceof ArtifactError) throw new PlannerError("bad_request", `Not proposed: ${err.message}`);
      throw err;
    }
  }

  /** The saved teams (agents_list in a planner run). */
  savedTeams(): AgentTeamInfo[] {
    return this.d.teams.list();
  }

  /* ── Accept ── */

  /**
   * planner.accept: saves a new team (origin planner) or takes the saved one, makes the team chat
   * "Team · <title>" bound to it, then the driver sends the first step. `device`: the call came
   * from a paired phone, which may accept only the existing team the proposal names.
   */
  accept(q: AcceptInput, o: { device?: boolean } = {}): { session: PlannerSession; teamConversation: Conversation } {
    const s = this.must(q.sessionId);
    if (s.state !== "proposed") throw new PlannerError("bad_request", "This plan is not waiting for you.");
    if (q.revision !== s.revision) throw new PlannerError("bad_request", "The plan changed. Read it again.");
    if (o.device && (q.team.kind !== "existing" || s.team?.kind !== "existing" || q.team.teamId !== s.team.teamId)) throw new PlannerError("forbidden", DEVICE_TEAM_MESSAGE);

    let team: AgentTeamInfo;
    if (q.team.kind === "existing") {
      const t = this.d.teams.get(q.team.teamId);
      if (!t) throw new PlannerError("not_found", "Team not found");
      team = t;
    } else {
      // A lead that cannot run is refused before anything is saved; unknown agents get the save's own texts.
      const leadId = q.team.team.leadAgentId;
      const lead = this.d.agent(leadId);
      if (lead && !lead.googleLogin && (lead.managed || lead.status !== "ready")) {
        throw new PlannerError("bad_request", `${q.team.team.name} cannot run: its lead ${lead.name} is not available (${lead.detail ?? (lead.managed ? POLICY_OFF_MESSAGE : "not ready")}).`);
      }
      const input: AgentTeamInput = { ...q.team.team };
      delete (input as { id?: string }).id; // always a new team
      try {
        team = this.d.teams.save(input, { origin: "planner" });
      } catch (err) {
        if (err instanceof AgentTeamError) throw new PlannerError(err.code, err.message);
        throw err;
      }
    }
    if (!team.usable) throw new PlannerError("bad_request", cannotRun(team));

    // 4.3 rule 6 (QN4): automatic steps only when the lead is a native agent.
    const leadKind = this.d.agent(team.leadAgentId)?.kind;
    const mode: PlannerMode = leadKind !== "native" ? "step" : (q.mode ?? "auto");
    const title = s.title ?? "Plan";
    const conv = this.d.chats.createConversation(`Team · ${title}`.slice(0, 120), s.projectId, { role: "lead", teamId: team.id, leadAgentId: team.leadAgentId, plannerSessionId: s.id });
    this.d.bus.publish<TeamAttachedPayload>({ conversationId: conv.id, type: "team.attached", from: USER, payload: attachedEvent(team, "planner", s.id) });

    const budget = q.budgetTokens === undefined ? undefined : q.budgetTokens;
    const next: PlannerSession = {
      ...s,
      state: "starting",
      team: { kind: "existing", teamId: team.id, teamName: team.name },
      teamConversationId: conv.id,
      mode,
      ...(budget !== undefined ? { budgetTokens: budget } : {}),
      updatedAt: this.now(),
    };
    delete next.reason;
    this.d.store.save(next);
    this.d.bus.publish<PlannerAcceptedPayload>({
      conversationId: s.conversationId, type: "planner.accepted", from: USER,
      payload: { sessionId: s.id, revision: s.revision, teamId: team.id, teamName: team.name, teamConversationId: conv.id, mode, ...(budget !== undefined ? { budgetTokens: budget } : {}) },
    });
    this.publishState(next);
    const after = this.sendNext(next);
    return { session: after, teamConversation: this.d.chats.getConversation(conv.id) ?? conv };
  }

  /* ── Control ── */

  /** planner.control: the transition table of NP.2.8; anything else is "Not possible now: the plan is <state>." */
  control(sessionId: string, action: PlannerAction): PlannerSession {
    const s = this.must(sessionId);
    const refuse = () => new PlannerError("bad_request", notPossibleMessage(s.state));
    switch (action) {
      case "pause": {
        if (s.state !== "running") throw refuse();
        const running = s.steps.some((x) => x.state === "running");
        return this.transition(s, running ? "pausing" : "paused", "user");
      }
      case "resume":
        if (s.state !== "paused") throw refuse();
        return this.resume(s);
      case "next":
        if (s.state !== "paused" || s.reason !== "step_mode") throw refuse();
        return this.resume(s);
      case "retry": {
        if (s.state !== "failed" || s.reason === "policy") throw refuse();
        const steps = s.steps.map((x): PlanStep => (x.state === "failed" ? toTodo(x) : x));
        return this.resume({ ...s, steps });
      }
      case "skip": {
        if (s.state !== "failed" && s.state !== "paused") throw refuse();
        let i = s.steps.findIndex((x) => x.state === "failed");
        if (i < 0) i = s.steps.findIndex((x) => x.state === "todo");
        const steps = [...s.steps];
        if (i >= 0) {
          const { error: _e, ...rest } = steps[i]!;
          steps[i] = { ...rest, state: "skipped", endedAt: this.now() };
          this.publishStep({ ...s, steps }, i);
        }
        return this.resume({ ...s, steps });
      }
      case "stop": {
        if (s.state === "done" || s.state === "stopped") throw refuse();
        const steps = s.steps.map((x): PlanStep => {
          if (x.state !== "running") return x;
          if (x.runId) {
            this.cancelling.add(x.runId);
            this.d.runner.cancel(x.runId);
          }
          return toTodo(x);
        });
        return this.transition({ ...s, steps }, "stopped", "user");
      }
    }
    throw refuse();
  }

  /* ── The restart rule ── */

  /**
   * At the Core's start: a plan that was starting, running or pausing is paused with reason
   * `restart`, and a step that was running goes back to do. Nothing starts by itself.
   */
  recover(): number {
    let n = 0;
    for (const s of this.d.store.inStates(PLANNER_RUNNING_STATES)) {
      const back = s.steps.map((x) => (x.state === "running" ? toTodo(x) : x));
      const next = this.transition({ ...s, steps: back }, "paused", "restart");
      s.steps.forEach((x, i) => x.state === "running" && this.publishStep(next, i));
      n++;
    }
    return n;
  }

  /* ── The Inbox (inbox.list `plans`, approvals.subscribe `plans`) ── */

  /** Proposals waiting for Accept, and plans that finished, failed or paused, not marked seen. Newest first. */
  inboxPlans(): InboxPlan[] {
    const items: InboxPlan[] = [];
    for (const s of this.d.store.inStates(["proposed", "done", "failed", "paused"], PLANNER_LIMITS.listed)) {
      const kind = s.state as InboxPlan["kind"];
      const done = s.steps.filter((x) => x.state === "done").length;
      items.push({ id: `${s.id}:${kind}:${s.revision}`, sessionId: s.id, conversationId: s.conversationId, title: s.title ?? this.d.chats.getConversation(s.conversationId)?.title ?? NEW_PLAN_TITLE, kind, done, total: s.steps.length, at: s.updatedAt });
    }
    const seen = this.d.chats.inboxSeen(items.map((x) => x.id));
    return items.filter((x) => !seen.has(x.id));
  }

  /** The `planner.proposed` events of the proposals that still wait for Accept (a client that connects late sees them). */
  waitingProposals(): BusEvent<PlannerProposedPayload>[] {
    const out: BusEvent<PlannerProposedPayload>[] = [];
    for (const s of this.d.store.inStates(["proposed"], PLANNER_LIMITS.listed)) {
      const e = this.d.chats
        .events(s.conversationId, 0, ["planner.proposed"])
        .filter((x) => (x.payload as PlannerProposedPayload).sessionId === s.id && (x.payload as PlannerProposedPayload).revision === s.revision)
        .at(-1);
      if (e) out.push(e as BusEvent<PlannerProposedPayload>);
    }
    return out;
  }

  /* ── The driver ── */

  private must(id: string): PlannerSession {
    const s = this.d.store.get(id);
    if (!s) throw new PlannerError("not_found", "Plan not found");
    return s;
  }

  private resume(s: PlannerSession): PlannerSession {
    // `running` is published by sendNext when a step goes out (or the end state when none is left).
    return this.sendNext(s);
  }

  /**
   * Sends the first step to do, or ends the plan when none is left. Checks first: the policy, the
   * team, the session's budget. `planner.state` is published when the state or its reason changes.
   */
  private sendNext(s: PlannerSession): PlannerSession {
    const i = s.steps.findIndex((x) => x.state === "todo");
    if (i < 0) return this.transition(s, "done");
    if (this.d.allowed && !this.d.allowed()) return this.transition(s, "failed", "policy");
    const teamId = s.team?.kind === "existing" ? s.team.teamId : undefined;
    const team = teamId ? this.d.teams.get(teamId) : undefined;
    const teamChat = s.teamConversationId ? this.d.chats.getConversation(s.teamConversationId) : undefined;
    if (!team || !teamChat || teamChat.team?.role !== "lead") return this.transition(s, "failed", "team");
    if (s.budgetTokens != null && s.spentTokens >= s.budgetTokens) return this.transition(s, "failed", "budget");

    const step = s.steps[i]!;
    const lead = teamChat.team.leadAgentId;
    const hint = step.memberAgentId ? team.members.find((m) => m.agentId === step.memberAgentId) : undefined;
    const text = stepPrompt(s, i, hint ? { name: hint.name, role: hint.role } : undefined);
    const model = this.modelFor(s, team, lead);
    let runId: string;
    try {
      runId = this.d.runner.send({ conversationId: teamChat.id, text, plannerStep: true, ...(model ?? {}), startedExtra: { planner: { sessionId: s.id, stepId: step.id } } }).runId;
    } catch (err) {
      const steps = [...s.steps];
      steps[i] = { ...step, state: "failed", startedAt: this.now(), endedAt: this.now(), error: { code: (err as { code?: string }).code ?? "internal", message: err instanceof Error ? err.message : String(err) } };
      const failed = { ...s, steps };
      this.publishStep(failed, i);
      return this.transition(failed, "failed", "step_failed");
    }
    this.stepRuns.set(runId, s.id);
    const steps = [...s.steps];
    const { error: _e, summary: _s, endedAt: _x, ...rest } = step;
    steps[i] = { ...rest, state: "running", runId, startedAt: this.now() };
    const next: PlannerSession = { ...s, steps, state: "running", updatedAt: this.now() };
    delete next.reason;
    this.d.store.save(next);
    this.publishStep(next, i);
    if (s.state !== "running" || s.reason) this.publishState(next);
    return next;
  }

  /** The account and model of a step run for a lead that picks its model (the Assistant) and has no member model: what the team chat, else the planner chat, ran last. */
  private modelFor(s: PlannerSession, team: AgentTeamInfo, leadId: string): { accountId: string; model: string } | undefined {
    const a = this.d.agent(leadId);
    if (!a?.caps.choosesModel) return undefined;
    if (team.members.find((m) => m.agentId === leadId)?.model) return undefined;
    for (const conv of [s.teamConversationId, s.conversationId]) {
      if (!conv) continue;
      const last = this.d.chats
        .events(conv, 0, ["run.started"])
        .map((e) => e.payload as RunStartedPayload)
        .filter((p) => !p.parent && !p.coordinator && p.accountId && p.model && !p.autoModel)
        .at(-1);
      if (last) return { accountId: last.accountId!, model: last.model! };
    }
    return undefined;
  }

  /** A step's run ended (Runner.onRunEnded). */
  private runEnded(e: RunEndInfo): void {
    const sid = this.stepRuns.get(e.runId);
    if (!sid) return;
    this.stepRuns.delete(e.runId);
    const ownCancel = this.cancelling.delete(e.runId);
    const s = this.d.store.get(sid);
    if (!s) return;
    const spent = s.spentTokens + Math.max(0, e.spentTokens || 0);
    const i = s.steps.findIndex((x) => x.runId === e.runId && x.state === "running");
    if (i < 0 || ownCancel) {
      // A stopped plan: only the tokens count.
      if (spent !== s.spentTokens) this.d.store.save({ ...s, spentTokens: spent, updatedAt: this.now() });
      return;
    }
    const step = s.steps[i]!;
    const steps = [...s.steps];
    const base: PlannerSession = { ...s, spentTokens: spent, steps };
    if (e.end === "finished") {
      const summary = this.lastAnswer(e.runId).slice(0, SUMMARY_CHARS);
      steps[i] = { ...step, state: "done", endedAt: this.now(), ...(summary ? { summary } : {}) };
      this.publishStep(base, i);
      const more = steps.some((x) => x.state === "todo");
      if (!more) return void this.transition(base, "done");
      if (s.state === "pausing") return void this.transition(base, "paused", "user");
      if (s.mode === "step") return void this.transition(base, "paused", "step_mode");
      this.sendNext(base);
      return;
    }
    if (e.end === "failed") {
      const f = this.d.chats.runEvents(e.runId).find((x) => x.type === "run.failed")?.payload as RunFailedPayload | undefined;
      steps[i] = { ...step, state: "failed", endedAt: this.now(), error: { code: f?.code ?? "failed", message: f?.message ?? "The lead's run failed." } };
      this.publishStep(base, i);
      return void this.transition(base, "failed", "step_failed");
    }
    // Cancelled by the user (Stop in the team chat, or Stop everything): the step goes back to do; the plan pauses.
    steps[i] = toTodo(step);
    this.publishStep(base, i);
    this.transition(base, "paused", "stopped_run");
  }

  /** The lead's last answer in the run (the step's summary). */
  private lastAnswer(runId: string): string {
    const m = this.d.chats
      .runEvents(runId)
      .filter((x) => x.type === "message.created" && (x.payload as MessageCreatedPayload).role === "assistant" && (x.payload as MessageCreatedPayload).text.trim())
      .at(-1);
    return m ? (m.payload as MessageCreatedPayload).text.trim() : "";
  }

  /** Saves the session in a new state, then publishes `planner.state`. */
  private transition(s: PlannerSession, state: PlannerState, reason?: PlannerReason): PlannerSession {
    const next: PlannerSession = { ...s, state, updatedAt: this.now() };
    if (reason) next.reason = reason;
    else delete next.reason;
    this.d.store.save(next);
    this.publishState(next);
    return next;
  }

  private publishState(s: PlannerSession): void {
    this.d.bus.publish<PlannerStatePayload>({
      conversationId: s.conversationId, type: "planner.state", from: PLANNER,
      payload: { sessionId: s.id, state: s.state, ...(s.reason ? { reason: s.reason } : {}), done: s.steps.filter((x) => x.state === "done").length, total: s.steps.length },
    });
  }

  private publishStep(s: PlannerSession, i: number): void {
    const x = s.steps[i]!;
    this.d.bus.publish<PlannerStepPayload>({
      conversationId: s.conversationId, type: "planner.step", from: PLANNER,
      payload: { sessionId: s.id, stepId: x.id, index: i, total: s.steps.length, title: x.title, state: x.state, ...(x.runId ? { runId: x.runId } : {}), ...(x.summary ? { summary: x.summary } : {}), ...(x.error ? { error: x.error } : {}) },
    });
  }
}

/** A step back to do (retry, a stopped run, a restart): its run, times and error are cleared. */
function toTodo(x: PlanStep): PlanStep {
  const { runId: _r, startedAt: _s, endedAt: _e, error: _x, summary: _y, ...rest } = x;
  return { ...rest, state: "todo" };
}
