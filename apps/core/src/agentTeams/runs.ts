/**
 * TeamRuns (roadmap/n-agent-teams-plan.md NP.3.4, task N02a): what a run in a team chat, a member's
 * chat or a planning chat starts with. The Runner asks `forChat` at every run start that has no
 * parent run. The team's roster is read live from agent-teams.json and checked against the agent
 * registry each time; `run.started.team` records what the run really had.
 *
 * - A team chat (role lead): the chat's lead always answers. Another `agentId` is refused (the
 *   `auto` agent id is ignored), a missing or unavailable lead is refused, a removed team is
 *   refused. A member that cannot take work now is left out of `memberIds` and listed in
 *   `unavailable`. The lead gets the roster brief as extra harness instructions.
 * - A member's chat (role member): the member answers; its role and brief go in front.
 * - A planning chat (role planner): a native agent only (QN5), with the planner instructions of
 *   its session's state (N03a) and the planner tool scope (N03b, `plannerAllowsTool`).
 * - A team chat whose plan runs (N03a): only the plan driver's step (`plannerStep`) may send; the
 *   user is told to pause the plan first.
 * - The IT policy's `agentTeams: "off"` refuses every send into a team or member chat.
 */
import {
  AUTO_AGENT_ID,
  NATIVE_AGENT_ID,
  POLICY_OFF_MESSAGE,
  presetAllowsTool,
  presetKnowledgeBases,
  type AgentDescriptor,
  type AgentTeam,
  type AgentTeamMember,
  type Conversation,
  type ModelChoice,
  type RunStartedTeam,
  type TeamMemberProblem,
  type ToolInfo,
} from "@t3lab/protocol";
import { HUB_TOOL_SERVER, SendError } from "../orchestrator/runner.js";
import { leadBrief, memberPreface, problemText } from "./brief.js";

export interface ResolvedMember {
  agentId: string;
  name: string;
  role: string;
  brief: string;
  model?: ModelChoice;
  allowsTool?: (t: ToolInfo) => boolean;
  knowledgeBases?: string[];
}

export interface TeamRunContext {
  teamId: string;
  teamName: string;
  /** The team chat (for a member's chat: its parent). */
  conversationId: string;
  role: "lead" | "member";
  leadAgentId: string;
  /** Members that can take work now (never the lead). */
  memberIds: string[];
  /** Every member, by agent id. */
  members: Record<string, ResolvedMember>;
  unavailable: { agentId: string; problem: TeamMemberProblem; detail?: string }[];
  /** min(team.maxParallel, the policy's agentTeamMaxParallel). */
  maxParallel: number;
}

export interface TeamRunStart {
  agentId: string;
  team?: TeamRunContext;
  planner?: { sessionId: string };
  /** Added to the harness instructions (native agents), or in front of the message (external agents). */
  instructionsExtra?: string;
  /** Text an external agent gets before the message (a lead change's handoff summary, N02c). */
  preamble?: string;
  allowTool?: (t: ToolInfo) => boolean;
  knowledgeBases?: string[];
}

export interface TeamRuns {
  /** For a run that has no parent. Throws SendError (the NP.1.1 texts). undefined: not a team chat. */
  forChat(conv: Conversation, input: { agentId?: string; memberId?: string; plannerStep?: boolean }): TeamRunStart | undefined;
}

export interface TeamRunsDeps {
  /** A saved team (agent-teams.json). */
  team(id: string): AgentTeam | undefined;
  /** The agent as the registry shows it now (policy applied, "Can be delegated to" filled in). */
  agent(id: string): AgentDescriptor | undefined;
  /** Another chat (a member chat's parent). */
  conversation(id: string): Conversation | undefined;
  /** The IT policy has agentTeams on. Missing: on. */
  allowed?(): boolean;
  /** The policy's cap on a team's maxParallel. Missing: the team's own. */
  maxParallel?(teamMaxParallel: number): number;
  /** The handoff summary of a lead change this lead has not run since (N02c); it goes in front of an external lead's first message. */
  handoff?(conversationId: string, leadAgentId: string): string | undefined;
  /** The plan of this planner session runs now (N03a): its team chat takes only the driver's steps. */
  planRunning?(sessionId: string): boolean;
  /** The planner instructions for a run in this session's planner chat (N03a, NP.3.5). */
  plannerInstructions?(sessionId: string): string | undefined;
}

/** chat.send into a team chat whose plan runs (NP.1.1). */
export const PLAN_RUNNING_MESSAGE = "The plan is running. Pause it to write to the lead.";
/** A planning chat runs a native agent only (QN5). */
export const PLANNER_NATIVE_MESSAGE = "A planning chat works with the Assistant or an agent preset only.";

/** The Hub tools a planner run may use (NP.1.3): ask the user, list agents and teams, the two searches, and its proposal. */
export const PLANNER_HUB_TOOLS: ReadonlySet<string> = new Set(["ask_user", "agents_list", "memory_search", "history_search", "plan_propose"]);

/**
 * The planner run scope (NP.1.3, task N03b), ANDed with the agent's own by the Runner: risk-read
 * tools, the Hub tools above, the chat's artifact tools (not export, which writes a file) and
 * plan_propose. No write tool, no delegation, no other proposal.
 */
export function plannerAllowsTool(t: ToolInfo): boolean {
  if (t.server === HUB_TOOL_SERVER) return PLANNER_HUB_TOOLS.has(t.name);
  if (t.server === "artifacts") return t.name !== "export";
  return t.risk === "read";
}

/** "The team was removed" (NP.2.5). */
export const teamGoneMessage = (teamId: string): string => `Team ${teamId} no longer exists. Pick another team or take this chat out of the team.`;
/** A name that is not a member (NP.1.1). */
export const notInTeamMessage = (name: string, teamName: string): string => `${name} is not in team ${teamName}.`;

/** Why a member cannot take work now; undefined: it can. The lead is never "not delegatable". */
export function memberProblem(a: AgentDescriptor | undefined, isLead: boolean): TeamMemberProblem | undefined {
  if (!a) return "missing";
  if (a.googleLogin) return "google_login";
  if (a.managed) return "policy";
  if (a.status !== "ready") return "unavailable";
  if (!isLead && a.delegatable === false) return "not_delegatable";
  return undefined;
}

function resolve(m: AgentTeamMember, a: AgentDescriptor | undefined): ResolvedMember {
  const tools = m.tools;
  const kb = m.knowledge ? presetKnowledgeBases(m.knowledge) : undefined;
  return {
    agentId: m.agentId,
    name: a?.name ?? m.agentId,
    role: m.role,
    brief: m.brief,
    ...(m.model ? { model: { ...m.model } } : {}),
    ...(tools ? { allowsTool: (t: ToolInfo) => presetAllowsTool(tools, t) } : {}),
    ...(kb ? { knowledgeBases: kb } : {}),
  };
}

/** `run.started.team`: the roster a run really had. */
export function startedTeam(t: TeamRunContext): RunStartedTeam {
  return {
    teamId: t.teamId,
    teamName: t.teamName,
    role: t.role,
    leadAgentId: t.leadAgentId,
    members: [...t.memberIds],
    ...(t.unavailable.length ? { unavailable: t.unavailable.map((u) => ({ agentId: u.agentId, problem: u.problem })) } : {}),
  };
}

/** The agent id a send names, with `auto` ignored (in a team chat the lead always answers, QN6). */
const named = (agentId: string | undefined): string | undefined => (agentId && agentId !== AUTO_AGENT_ID ? agentId : undefined);

export class AgentTeamRuns implements TeamRuns {
  constructor(private readonly d: TeamRunsDeps) {}

  forChat(conv: Conversation, input: { agentId?: string; memberId?: string; plannerStep?: boolean }): TeamRunStart | undefined {
    const ct = conv.team;
    if (!ct) return undefined;
    // The agentTeams policy gates every team, member and planning chat.
    if (this.d.allowed && !this.d.allowed()) throw new SendError("forbidden", POLICY_OFF_MESSAGE);
    // A planning chat: the native agent the user picked, with the planner instructions and the planner tool scope.
    if (ct.role === "planner") {
      const agentId = named(input.agentId) ?? NATIVE_AGENT_ID;
      const a = this.d.agent(agentId);
      if (a && a.kind !== "native") throw new SendError("bad_request", PLANNER_NATIVE_MESSAGE);
      const extra = this.d.plannerInstructions?.(ct.plannerSessionId);
      return { agentId, planner: { sessionId: ct.plannerSessionId }, ...(extra ? { instructionsExtra: extra } : {}), allowTool: plannerAllowsTool };
    }
    // The plan lock: while the chat's plan runs, only the driver writes to the lead.
    if (ct.role === "lead" && ct.plannerSessionId && !input.plannerStep && this.d.planRunning?.(ct.plannerSessionId)) throw new SendError("bad_request", PLAN_RUNNING_MESSAGE);
    const team = this.d.team(ct.teamId);
    if (!team) throw new SendError("bad_request", teamGoneMessage(ct.teamId));

    // The chat's lead: a team chat's own; a member's chat follows its team chat's lead.
    let leadId = team.leadAgentId;
    if (ct.role === "lead") leadId = ct.leadAgentId;
    else {
      const parent = this.d.conversation(ct.parentConversationId)?.team;
      if (parent?.role === "lead" && parent.teamId === team.id) leadId = parent.leadAgentId;
    }
    const ctx = this.context(team, ct.role === "lead" ? conv.id : ct.parentConversationId, ct.role, leadId);
    const nameOf = (id: string) => ctx.members[id]?.name ?? this.d.agent(id)?.name ?? id;
    const want = named(input.agentId);

    if (ct.role === "member") {
      const me = ctx.members[ct.memberAgentId];
      if (!me) throw new SendError("bad_request", notInTeamMessage(nameOf(ct.memberAgentId), team.name));
      if (want && want !== me.agentId) {
        throw new SendError("bad_request", `This is the chat of ${me.name} (${me.role}) in team ${team.name}: only ${me.name} answers here. Write in the team chat to reach the lead.`);
      }
      return {
        agentId: me.agentId,
        team: ctx,
        instructionsExtra: memberPreface({ role: me.role, teamName: team.name, leadName: nameOf(leadId), brief: me.brief }),
        ...(me.allowsTool ? { allowTool: me.allowsTool } : {}),
        ...(me.knowledgeBases ? { knowledgeBases: [...me.knowledgeBases] } : {}),
      };
    }

    // A team chat: the lead answers.
    const lead = ctx.members[leadId];
    if (!lead) throw new SendError("bad_request", `${team.name} cannot run: its lead ${nameOf(leadId)} is no longer a member of the team.`);
    const leadAgent = this.d.agent(leadId);
    const leadProblem = memberProblem(leadAgent, true);
    if (leadProblem === "missing") throw new SendError("bad_request", `${team.name} cannot run: its lead ${lead.name} is missing.`);
    if (leadProblem) throw new SendError("bad_request", `${team.name} cannot run: its lead ${lead.name} is not available (${problemText(leadProblem, leadAgent?.detail ?? leadAgent?.delegationLocked)}).`);
    if (want && want !== leadId) {
      throw new SendError("bad_request", `This chat belongs to team ${team.name}: its lead ${lead.name} answers. Change the lead to talk to ${nameOf(want)}.`);
    }
    let addressed: { name: string; role: string } | undefined;
    if (input.memberId) {
      const m = ctx.members[input.memberId];
      if (!m) throw new SendError("bad_request", notInTeamMessage(nameOf(input.memberId), team.name));
      if (m.agentId !== leadId) addressed = { name: m.name, role: m.role };
    }
    const problems = new Map(ctx.unavailable.map((u) => [u.agentId, u]));
    const brief = leadBrief({
      teamName: team.name,
      members: team.members
        .filter((m) => m.agentId !== leadId)
        .map((m) => {
          const r = ctx.members[m.agentId]!;
          const p = problems.get(m.agentId);
          return { agentId: m.agentId, name: r.name, role: r.role, brief: r.brief, ...(p ? { problem: p.problem, ...(p.detail ? { detail: p.detail } : {}) } : {}) };
        }),
      maxParallel: ctx.maxParallel,
      ...(addressed ? { addressed } : {}),
    });
    const preamble = this.d.handoff?.(conv.id, leadId);
    return {
      agentId: leadId,
      team: ctx,
      instructionsExtra: brief,
      ...(preamble ? { preamble } : {}),
      ...(lead.allowsTool ? { allowTool: lead.allowsTool } : {}),
      ...(lead.knowledgeBases ? { knowledgeBases: [...lead.knowledgeBases] } : {}),
    };
  }

  /** The team as a run sees it now: every member resolved, the ones that can take work, and why the others cannot. */
  context(team: AgentTeam, conversationId: string, role: "lead" | "member", leadAgentId: string): TeamRunContext {
    const members: Record<string, ResolvedMember> = {};
    const memberIds: string[] = [];
    const unavailable: TeamRunContext["unavailable"] = [];
    for (const m of team.members) {
      const a = this.d.agent(m.agentId);
      members[m.agentId] = resolve(m, a);
      if (m.agentId === leadAgentId) continue;
      const problem = memberProblem(a, false);
      if (!problem) memberIds.push(m.agentId);
      else {
        const detail = a?.detail ?? a?.delegationLocked;
        unavailable.push({ agentId: m.agentId, problem, ...(detail ? { detail } : {}) });
      }
    }
    const maxParallel = this.d.maxParallel ? this.d.maxParallel(team.maxParallel) : team.maxParallel;
    return { teamId: team.id, teamName: team.name, conversationId, role, leadAgentId, memberIds, members, unavailable, maxParallel };
  }
}
