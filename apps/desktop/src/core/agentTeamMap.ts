/**
 * Builder → Team (roadmap/n-agent-teams-plan.md NP.2.1): the team the user is editing and the moves
 * on its map, as pure functions. `members` is the order on the map and includes the lead; the lead
 * card sits on top and the other members below it in the order of `members`. Nothing here touches
 * the DOM or the Core: the map component turns drags and keys into `TeamAction`s, `reduceTeam`
 * applies them, and `teamInputOf` makes the payload of `agentTeams.save`.
 */
import { AGENT_TEAM_LIMITS, type AgentTeamInfo, type AgentTeamInput, type AgentTeamMember, type ModelChoice } from "@t3lab/protocol";

/** The team in the editor: an `AgentTeamInput` with every default filled in. */
export interface TeamDraft {
  /** Missing: a team that was never saved. */
  id?: string;
  name: string;
  description: string;
  /** "" while the team has no member. */
  leadAgentId: string;
  members: AgentTeamMember[];
  maxParallel: number;
}

export const emptyTeamDraft = (): TeamDraft => ({ name: "", description: "", leadAgentId: "", members: [], maxParallel: AGENT_TEAM_LIMITS.maxParallelDefault });

/** A new member: the agent with an empty role the user fills in (the form's required field). */
export const newMember = (agentId: string, role = ""): AgentTeamMember => ({ agentId, role, brief: "" });

/** The editor's draft of a saved team. */
export function draftOfTeam(t: AgentTeamInfo): TeamDraft {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    leadAgentId: t.leadAgentId,
    maxParallel: t.maxParallel,
    members: t.members.map((m) => ({
      agentId: m.agentId,
      role: m.role,
      brief: m.brief ?? "",
      ...(m.model ? { model: { ...m.model } } : {}),
      ...(m.tools ? { tools: { ...m.tools, servers: [...m.tools.servers], tools: [...m.tools.tools] } } : {}),
      ...(m.knowledge ? { knowledge: { mode: m.knowledge.mode, kbIds: [...m.knowledge.kbIds] } } : {}),
    })),
  };
}

/** What `agentTeams.save` takes: trimmed text, the whole team, its `id` when it has one. */
export function teamInputOf(d: TeamDraft): AgentTeamInput {
  return {
    ...(d.id ? { id: d.id } : {}),
    name: d.name.trim(),
    description: d.description.trim(),
    leadAgentId: d.leadAgentId,
    maxParallel: d.maxParallel,
    members: d.members.map((m) => ({
      agentId: m.agentId,
      role: m.role.trim(),
      brief: m.brief,
      ...(m.model ? { model: m.model } : {}),
      ...(m.tools ? { tools: m.tools } : {}),
      ...(m.knowledge ? { knowledge: m.knowledge } : {}),
    })),
  };
}

/** True when the two drafts would save the same team. */
export const sameTeam = (a: TeamDraft, b: TeamDraft): boolean => JSON.stringify(teamInputOf(a)) === JSON.stringify(teamInputOf(b));

/** The members under the lead, in map order. */
export const otherMembers = (d: TeamDraft): AgentTeamMember[] => d.members.filter((m) => m.agentId !== d.leadAgentId);

export const leadOf = (d: TeamDraft): AgentTeamMember | undefined => d.members.find((m) => m.agentId === d.leadAgentId);

export type TeamAction =
  | { type: "set"; patch: Partial<Pick<TeamDraft, "name" | "description" | "maxParallel">> }
  | { type: "add"; member: AgentTeamMember }
  | { type: "remove"; agentId: string }
  | { type: "makeLead"; agentId: string }
  /** One place left (-1) or right (+1) among the members under the lead. */
  | { type: "shift"; agentId: string; by: -1 | 1 }
  /** To a place among the members under the lead (0 = first). */
  | { type: "moveTo"; agentId: string; index: number }
  /** `null` clears model, tools or knowledge (back to the agent's own). */
  | { type: "update"; agentId: string; patch: { role?: string; brief?: string; model?: ModelChoice | null; tools?: AgentTeamMember["tools"] | null; knowledge?: AgentTeamMember["knowledge"] | null } };

/** Puts `others` (the members under the lead, new order) back into the slots the lead did not take. */
function withOthers(d: TeamDraft, others: AgentTeamMember[]): TeamDraft {
  let next = 0;
  return { ...d, members: d.members.map((m) => (m.agentId === d.leadAgentId ? m : others[next++]!)) };
}

/** Applies one action; an action that cannot apply returns the same draft. */
export function reduceTeam(d: TeamDraft, a: TeamAction): TeamDraft {
  switch (a.type) {
    case "set":
      return { ...d, ...a.patch };
    case "add": {
      if (d.members.length >= AGENT_TEAM_LIMITS.maxMembers || d.members.some((m) => m.agentId === a.member.agentId)) return d;
      // The first member added becomes the lead.
      return { ...d, members: [...d.members, a.member], leadAgentId: d.leadAgentId && d.members.some((m) => m.agentId === d.leadAgentId) ? d.leadAgentId : a.member.agentId };
    }
    case "remove": {
      const at = d.members.findIndex((m) => m.agentId === a.agentId);
      if (at < 0) return d;
      const members = d.members.filter((m) => m.agentId !== a.agentId);
      if (a.agentId !== d.leadAgentId) return { ...d, members };
      // The lead leaves: the next member leads (the one after it, or the last one when it was last).
      return { ...d, members, leadAgentId: (members[at] ?? members[members.length - 1])?.agentId ?? "" };
    }
    case "makeLead": {
      const to = d.members.findIndex((m) => m.agentId === a.agentId);
      const from = d.members.findIndex((m) => m.agentId === d.leadAgentId);
      if (to < 0 || a.agentId === d.leadAgentId) return d;
      if (from < 0) return { ...d, leadAgentId: a.agentId };
      // A swap: the old lead takes the new lead's place among the members.
      const members = [...d.members];
      [members[from], members[to]] = [members[to]!, members[from]!];
      return { ...d, members, leadAgentId: a.agentId };
    }
    case "shift": {
      const others = otherMembers(d);
      const at = others.findIndex((m) => m.agentId === a.agentId);
      return at < 0 ? d : reduceTeam(d, { type: "moveTo", agentId: a.agentId, index: at + a.by });
    }
    case "moveTo": {
      const others = otherMembers(d);
      const at = others.findIndex((m) => m.agentId === a.agentId);
      if (at < 0) return d;
      const to = Math.max(0, Math.min(others.length - 1, a.index));
      if (to === at) return d;
      const [m] = others.splice(at, 1);
      others.splice(to, 0, m!);
      return withOthers(d, others);
    }
    case "update":
      return {
        ...d,
        members: d.members.map((m) => {
          if (m.agentId !== a.agentId) return m;
          const { model, tools, knowledge, ...text } = a.patch;
          const next: AgentTeamMember = { ...m, ...text };
          if (model === null) delete next.model;
          else if (model) next.model = model;
          if (tools === null) delete next.tools;
          else if (tools) next.tools = tools;
          if (knowledge === null) delete next.knowledge;
          else if (knowledge) next.knowledge = knowledge;
          return next;
        }),
      };
  }
}

/** The keys of a card in the map (the part of a KeyboardEvent the map needs). */
export interface KeyLike {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

/**
 * What a key on a focused card does: Alt + ← / → moves a member one place among the members
 * (the lead has no place among them); L makes the member the lead. Anything else: undefined.
 */
export function teamKeyAction(d: TeamDraft, agentId: string, e: KeyLike): TeamAction | undefined {
  if (!d.members.some((m) => m.agentId === agentId)) return undefined;
  if (e.ctrlKey || e.metaKey || e.shiftKey) return undefined;
  const isLead = agentId === d.leadAgentId;
  if (e.altKey) {
    if (isLead) return undefined;
    if (e.key === "ArrowLeft") return { type: "shift", agentId, by: -1 };
    if (e.key === "ArrowRight") return { type: "shift", agentId, by: 1 };
    return undefined;
  }
  if ((e.key === "l" || e.key === "L") && !isLead) return { type: "makeLead", agentId };
  return undefined;
}

/**
 * What dropping the card `dragId` on the card `targetId` does: onto the lead card (or the lead onto
 * a member) swaps the lead; onto another member puts it in that member's place.
 */
export function dropAction(d: TeamDraft, dragId: string, targetId: string): TeamAction | undefined {
  if (dragId === targetId) return undefined;
  const known = (id: string) => d.members.some((m) => m.agentId === id);
  if (!known(dragId) || !known(targetId)) return undefined;
  if (targetId === d.leadAgentId) return { type: "makeLead", agentId: dragId };
  if (dragId === d.leadAgentId) return { type: "makeLead", agentId: targetId };
  return { type: "moveTo", agentId: dragId, index: otherMembers(d).findIndex((m) => m.agentId === targetId) };
}

export type TeamProblem = "name" | "members" | "role";

/** Why the draft cannot be saved yet, or undefined. The Core checks the rest (NP.3.2). */
export function teamProblem(d: TeamDraft): TeamProblem | undefined {
  if (!d.name.trim()) return "name";
  if (d.members.length < AGENT_TEAM_LIMITS.minMembers || !d.members.some((m) => m.agentId === d.leadAgentId)) return "members";
  if (d.members.some((m) => !m.role.trim())) return "role";
  return undefined;
}

/**
 * The members a Core error is about: those whose agent id or display name the message names
 * ("Unknown agent: x", "Clash signs in with a Google account…"), so their card can show it.
 */
export function memberErrors(message: string, d: TeamDraft, names: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of d.members) {
    const name = names[m.agentId];
    if (message.includes(m.agentId) || (name && message.includes(name))) out[m.agentId] = message;
  }
  return out;
}
