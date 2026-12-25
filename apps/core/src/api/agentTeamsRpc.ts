/**
 * Agent teams RPCs (roadmap/n-agent-teams-plan.md NP.1.1): team definitions (`agentTeams.*`) and a
 * chat's team (`teamChat.*`). The `agentTeams.*` methods are built (task N01b), the `teamChat.*` methods
 * and the chat creation with a team (task N02c). The params are checked by the shared schema in server.ts.
 *
 * Scopes (server.ts USER_ONLY_METHODS, devices.ts DEVICE_SCOPE_METHODS): agentTeams.save, remove,
 * templates, fromTemplate and teamChat.detach are the person at the desktop's; a device with send
 * may list teams, attach a chat and change its lead; a device with read may read teamChat.status.
 * The CLI token gets none of them.
 */
import { AgentTeamsRequestSchemas, AGENT_TEAM_TEMPLATES, POLICY_OFF_MESSAGE, type Actor, type AgentTeamInfo, type AgentTeamInput, type AgentTeamsResults, type Conversation, type RpcError, type TeamAttachedPayload, type TeamDetachedPayload, type TeamLeadChangedPayload } from "@t3lab/protocol";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import { problemText } from "../agentTeams/brief.js";
import { AgentTeamError, type AgentTeamService } from "../agentTeams/service.js";
import type { TeamStatusService } from "../agentTeams/status.js";
import { fromTemplate, type TemplateDeps } from "../agentTeams/template.js";

export const isAgentTeamsRpc = (m: string): boolean => Object.hasOwn(AgentTeamsRequestSchemas, m);

/** What the RPCs work with (server.ts fills it; the service is made in app.ts). */
export interface AgentTeamsRpcDeps {
  service?: AgentTeamService;
  /** The preset and model access fromTemplate needs (without the service, which is above). */
  template?: Omit<TemplateDeps, "service">;
  /** The IT policy has agentTeams on. Reading stays allowed when it is off. */
  allowed?: () => boolean;
  /** The Agent teams feature switch is off: the text to refuse a new team chat with (the gate covers the agentTeams methods). */
  off?: string;
  /** A paired device gets members without brief, tools and knowledge. */
  device?: boolean;
  /** What a chat's team needs (teamChat.*, conversation.create with a team). */
  chat?: TeamChatDeps;
}

/** The parts of the Core a chat's team reads and changes (server.ts fills it). */
export interface TeamChatDeps {
  store: Store;
  bus: EventBus;
  status: TeamStatusService;
  /** Any run (an agent's, a pipeline, a group chat) is going in the chat. */
  busy(conversationId: string): boolean;
  /** Closes the agent's session in the chat (Runner.closeSession). */
  closeSession(conversationId: string, agentId: string): Promise<void>;
  /** The budgeted handoff summary (ContextEngine.handoff with the chat's open change sets). */
  handoff?(conversationId: string, o: { fromLabel: string; toLabel: string; note?: string }): { text: string; tokens: number };
  /** The plan of this planner session runs now (task N03a); until then none does. */
  planRunning?(sessionId: string): boolean;
}

export class AgentTeamsRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export const NOT_BUILT_MESSAGE = "Not built yet";

/** The methods marked with the policy sign in NP.1.1. */
const POLICY_GATED = new Set(["agentTeams.save", "agentTeams.fromTemplate", "teamChat.attach", "teamChat.setLead"]);

const USER: Actor = { kind: "user", id: "user", label: "You" };
const BUSY_MESSAGE = "Something is still running in this chat. Wait for it or press Stop first.";

/** "<team> cannot run: its lead <name> is not available (<why>)" (the texts of the Runner's refusal). */
export function cannotRun(t: AgentTeamInfo): string {
  const lead = t.members.find((m) => m.isLead);
  if (!lead) return `${t.name} cannot run: its lead is not a member of the team.`;
  if (lead.problem === "missing") return `${t.name} cannot run: its lead ${lead.name} is missing.`;
  return `${t.name} cannot run: its lead ${lead.name} is not available (${problemText(lead.problem ?? "unavailable", lead.detail)}).`;
}

export function attachedEvent(t: AgentTeamInfo, by: "user" | "planner", plannerSessionId?: string): TeamAttachedPayload {
  return { teamId: t.id, teamName: t.name, leadAgentId: t.leadAgentId, members: t.members.map((m) => ({ agentId: m.agentId, name: m.name, role: m.role })), by, ...(plannerSessionId ? { plannerSessionId } : {}) };
}

/** A new chat that is a team chat from the start (conversation.create with `teamId`). */
export function createTeamChat(d: AgentTeamsRpcDeps, q: { title?: string; projectId: string | null; teamId: string }): Conversation {
  if (d.allowed && !d.allowed()) throw new AgentTeamsRpcError("forbidden", POLICY_OFF_MESSAGE);
  if (d.off) throw new AgentTeamsRpcError("forbidden", d.off);
  const c = d.chat;
  if (!d.service || !c) throw new AgentTeamsRpcError("internal", "Agent teams are not available in this setup");
  const team = d.service.get(q.teamId);
  if (!team) throw new AgentTeamsRpcError("not_found", "Team not found");
  if (!team.usable) throw new AgentTeamsRpcError("bad_request", cannotRun(team));
  const conv = c.store.createConversation(q.title, q.projectId, { role: "lead", teamId: team.id, leadAgentId: team.leadAgentId });
  c.bus.publish<TeamAttachedPayload>({ conversationId: conv.id, type: "team.attached", from: USER, payload: attachedEvent(team, "user") });
  return c.store.getConversation(conv.id) ?? conv;
}

function chatOrThrow(c: TeamChatDeps, id: string): Conversation {
  const conv = c.store.getConversation(id);
  if (!conv) throw new AgentTeamError("not_found", "Conversation not found");
  return conv;
}

function attach(s: AgentTeamService, c: TeamChatDeps, q: { conversationId: string; teamId: string }): Conversation {
  const conv = chatOrThrow(c, q.conversationId);
  const team = s.get(q.teamId);
  if (!team) throw new AgentTeamError("not_found", "Team not found");
  if (conv.team?.role === "lead") throw new AgentTeamError("bad_request", "This chat already belongs to a team.");
  if (conv.team) throw new AgentTeamError("bad_request", "A member's chat or a planning chat cannot get a team.");
  if (c.busy(conv.id)) throw new AgentTeamError("bad_request", BUSY_MESSAGE);
  if (!team.usable) throw new AgentTeamError("bad_request", cannotRun(team));
  c.store.setConversationTeam(conv.id, { role: "lead", teamId: team.id, leadAgentId: team.leadAgentId });
  c.bus.publish<TeamAttachedPayload>({ conversationId: conv.id, type: "team.attached", from: USER, payload: attachedEvent(team, "user") });
  return chatOrThrow(c, conv.id);
}

function detach(s: AgentTeamService, c: TeamChatDeps, q: { conversationId: string }): Conversation {
  const conv = chatOrThrow(c, q.conversationId);
  // A chat that is not in a team is already what the caller asked for.
  if (!conv.team) return conv;
  if (conv.team.role !== "lead") throw new AgentTeamError("bad_request", "Only the team's own chat can leave its team.");
  if (conv.team.plannerSessionId && c.planRunning?.(conv.team.plannerSessionId)) throw new AgentTeamError("bad_request", "This chat is part of a running plan. Stop the plan first.");
  if (c.busy(conv.id)) throw new AgentTeamError("bad_request", BUSY_MESSAGE);
  const teamId = conv.team.teamId;
  const teamName = s.get(teamId)?.name ?? (c.store.events(conv.id, 0, ["team.attached"]).at(-1)?.payload as TeamAttachedPayload | undefined)?.teamName ?? teamId;
  c.store.setConversationTeam(conv.id, null);
  c.bus.publish<TeamDetachedPayload>({ conversationId: conv.id, type: "team.detached", from: USER, payload: { teamId, teamName } });
  return chatOrThrow(c, conv.id);
}

async function setLead(s: AgentTeamService, c: TeamChatDeps, q: { conversationId: string; agentId: string; note?: string }): Promise<{ conversation: Conversation; handoffTokens: number }> {
  const conv = chatOrThrow(c, q.conversationId);
  const ct = conv.team;
  if (!ct) throw new AgentTeamError("bad_request", "This chat does not belong to a team.");
  if (ct.role !== "lead") throw new AgentTeamError("bad_request", "Only the team's own chat has a lead to change.");
  if (ct.plannerSessionId && c.planRunning?.(ct.plannerSessionId)) throw new AgentTeamError("bad_request", "This chat is part of a running plan. Pause the plan first.");
  if (c.busy(conv.id)) throw new AgentTeamError("bad_request", BUSY_MESSAGE);
  const team = s.get(ct.teamId);
  if (!team) throw new AgentTeamError("bad_request", `Team ${ct.teamId} no longer exists. Pick another team or take this chat out of the team.`);
  const nameOf = (id: string) => team.members.find((m) => m.agentId === id)?.name ?? id;
  const to = team.members.find((m) => m.agentId === q.agentId);
  if (!to) throw new AgentTeamError("bad_request", `${nameOf(q.agentId)} is not in team ${team.name}.`);
  if (to.agentId === ct.leadAgentId) throw new AgentTeamError("bad_request", `${to.name} already leads this chat.`);
  // A lead needs no "can be delegated to"; readiness, policy and the Google sign-in rule are what count.
  if (!to.ready && to.problem !== "not_delegatable") throw new AgentTeamError("bad_request", `${to.name} is not available: ${problemText(to.problem ?? "unavailable", to.detail)}`);
  const fromLabel = nameOf(ct.leadAgentId);
  const note = q.note?.trim() || undefined;
  const summary = c.handoff?.(conv.id, { fromLabel, toLabel: to.name, ...(note ? { note } : {}) }) ?? { text: `Handoff: ${fromLabel} handed this chat to you (${to.name}).${note ? `\nNote: ${note}` : ""}`, tokens: 0 };
  const oldLead = ct.leadAgentId;
  // The column first, so the push the event causes already shows the new lead.
  c.store.setConversationTeam(conv.id, { ...ct, leadAgentId: to.agentId });
  c.bus.publish<TeamLeadChangedPayload>({
    conversationId: conv.id, type: "team.lead_changed", from: USER,
    payload: { teamId: team.id, fromAgentId: oldLead, fromLabel, toAgentId: to.agentId, toLabel: to.name, ...(note ? { note } : {}), summary: summary.text, tokens: summary.tokens },
  });
  // The old lead's session in this chat ends; it is an ordinary member now. No run starts.
  await c.closeSession(conv.id, oldLead).catch(() => undefined);
  return { conversation: chatOrThrow(c, conv.id), handoffTokens: summary.tokens };
}

function teamChat(d: AgentTeamsRpcDeps): TeamChatDeps {
  if (!d.chat) throw new AgentTeamsRpcError("internal", "Agent teams are not available in this setup");
  return d.chat;
}

/** A team as a device sees it: no brief, tools or knowledge of the members. */
function forDevice(t: AgentTeamInfo): AgentTeamInfo {
  return { ...t, members: t.members.map(({ brief: _b, tools: _t, knowledge: _k, ...m }) => m) };
}

export async function agentTeamsRpc(d: AgentTeamsRpcDeps, method: string, params: Record<string, unknown>, _signal?: AbortSignal): Promise<unknown> {
  if (!isAgentTeamsRpc(method)) throw new AgentTeamsRpcError("unknown_method", `Unknown method: ${method}`);
  if (POLICY_GATED.has(method) && d.allowed && !d.allowed()) throw new AgentTeamsRpcError("forbidden", POLICY_OFF_MESSAGE);
  const s = d.service;
  if (!s) throw new AgentTeamsRpcError("internal", "Agent teams are not available in this setup");
  try {
    switch (method) {
      case "agentTeams.list": {
        const list = s.list();
        return (d.device ? list.map(forDevice) : list) satisfies AgentTeamsResults["agentTeams.list"];
      }
      case "agentTeams.save":
        return s.save((params as { team: AgentTeamInput }).team) satisfies AgentTeamsResults["agentTeams.save"];
      case "agentTeams.remove":
        return s.remove((params as { id: string }).id) satisfies AgentTeamsResults["agentTeams.remove"];
      case "agentTeams.templates":
        return structuredClone([...AGENT_TEAM_TEMPLATES]) satisfies AgentTeamsResults["agentTeams.templates"];
      case "teamChat.attach":
        return attach(s, teamChat(d), params as { conversationId: string; teamId: string }) satisfies AgentTeamsResults["teamChat.attach"];
      case "teamChat.detach":
        return detach(s, teamChat(d), params as { conversationId: string }) satisfies AgentTeamsResults["teamChat.detach"];
      case "teamChat.setLead":
        return (await setLead(s, teamChat(d), params as { conversationId: string; agentId: string; note?: string })) satisfies AgentTeamsResults["teamChat.setLead"];
      case "teamChat.status": {
        const q = params as { conversationId?: string; projectId?: string };
        const c = teamChat(d);
        if (q.conversationId) {
          chatOrThrow(c, q.conversationId);
          const one = c.status.forChat(q.conversationId);
          return (one ? [one] : []) satisfies AgentTeamsResults["teamChat.status"];
        }
        return c.status.list(q.projectId) satisfies AgentTeamsResults["teamChat.status"];
      }
      case "agentTeams.fromTemplate": {
        if (!d.template) throw new AgentTeamsRpcError("internal", "Agent presets are not available");
        return (await fromTemplate({ ...d.template, service: s }, params as { templateId: string; accountId: string; model: string; name?: string })) satisfies AgentTeamsResults["agentTeams.fromTemplate"];
      }
    }
  } catch (err) {
    if (err instanceof AgentTeamError) throw new AgentTeamsRpcError(err.code, err.message);
    throw err;
  }
  throw new AgentTeamsRpcError("internal", NOT_BUILT_MESSAGE);
}
