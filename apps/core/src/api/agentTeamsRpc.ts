/**
 * Agent teams RPCs (roadmap/n-agent-teams-plan.md NP.1.1): team definitions (`agentTeams.*`) and a
 * chat's team (`teamChat.*`). The contract only (task N01a): the params are checked by the shared
 * schema in server.ts, then every method answers `internal` "Not built yet". N01b builds the
 * `agentTeams.*` methods, N02c the `teamChat.*` methods.
 *
 * Scopes (server.ts USER_ONLY_METHODS, devices.ts DEVICE_SCOPE_METHODS): agentTeams.save, remove,
 * templates, fromTemplate and teamChat.detach are the person at the desktop's; a device with send
 * may list teams, attach a chat and change its lead; a device with read may read teamChat.status.
 * The CLI token gets none of them.
 */
import { AgentTeamsRequestSchemas, type RpcError } from "@t3lab/protocol";

export const isAgentTeamsRpc = (m: string): boolean => Object.hasOwn(AgentTeamsRequestSchemas, m);

/** What the RPCs work with. Empty until N01b (the team store and service) and N02c (team chats). */
export type AgentTeamsRpcDeps = Record<string, never>;

export class AgentTeamsRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export const NOT_BUILT_MESSAGE = "Not built yet";

export async function agentTeamsRpc(_d: AgentTeamsRpcDeps, method: string, _params: Record<string, unknown>, _signal?: AbortSignal): Promise<unknown> {
  if (!isAgentTeamsRpc(method)) throw new AgentTeamsRpcError("unknown_method", `Unknown method: ${method}`);
  throw new AgentTeamsRpcError("internal", NOT_BUILT_MESSAGE);
}
