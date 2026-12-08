/**
 * Agent teams RPCs (roadmap/n-agent-teams-plan.md NP.1.1): team definitions (`agentTeams.*`) and a
 * chat's team (`teamChat.*`). The `agentTeams.*` methods are built (task N01b); the `teamChat.*` methods
 * still answer `internal` "Not built yet" (N02c). The params are checked by the shared schema in server.ts.
 *
 * Scopes (server.ts USER_ONLY_METHODS, devices.ts DEVICE_SCOPE_METHODS): agentTeams.save, remove,
 * templates, fromTemplate and teamChat.detach are the person at the desktop's; a device with send
 * may list teams, attach a chat and change its lead; a device with read may read teamChat.status.
 * The CLI token gets none of them.
 */
import { AgentTeamsRequestSchemas, AGENT_TEAM_TEMPLATES, POLICY_OFF_MESSAGE, type AgentTeamInfo, type AgentTeamInput, type AgentTeamsResults, type RpcError } from "@t3lab/protocol";
import { AgentTeamError, type AgentTeamService } from "../agentTeams/service.js";
import { fromTemplate, type TemplateDeps } from "../agentTeams/template.js";

export const isAgentTeamsRpc = (m: string): boolean => Object.hasOwn(AgentTeamsRequestSchemas, m);

/** What the RPCs work with (server.ts fills it; the service is made in app.ts). */
export interface AgentTeamsRpcDeps {
  service?: AgentTeamService;
  /** The preset and model access fromTemplate needs (without the service, which is above). */
  template?: Omit<TemplateDeps, "service">;
  /** The IT policy has agentTeams on. Reading stays allowed when it is off. */
  allowed?: () => boolean;
  /** A paired device gets members without brief, tools and knowledge. */
  device?: boolean;
}

export class AgentTeamsRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export const NOT_BUILT_MESSAGE = "Not built yet";

/** The methods marked with the policy sign in NP.1.1. */
const POLICY_GATED = new Set(["agentTeams.save", "agentTeams.fromTemplate"]);

/** A team as a device sees it: no brief, tools or knowledge of the members. */
function forDevice(t: AgentTeamInfo): AgentTeamInfo {
  return { ...t, members: t.members.map(({ brief: _b, tools: _t, knowledge: _k, ...m }) => m) };
}

export async function agentTeamsRpc(d: AgentTeamsRpcDeps, method: string, params: Record<string, unknown>, _signal?: AbortSignal): Promise<unknown> {
  if (!isAgentTeamsRpc(method)) throw new AgentTeamsRpcError("unknown_method", `Unknown method: ${method}`);
  if (!method.startsWith("agentTeams.")) throw new AgentTeamsRpcError("internal", NOT_BUILT_MESSAGE);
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
