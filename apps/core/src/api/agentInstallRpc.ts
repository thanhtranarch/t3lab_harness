/**
 * Install for known agents (agents.install, agents.installStatus, agents.installCancel,
 * agents.installTools). The UI starts one install and polls its status; installing every
 * missing agent is the UI starting them one after another.
 */
import type { RpcError } from "@t3lab/protocol";
import { InstallError, type AgentInstallService } from "../agents/install.js";
import type { AgentRegistry } from "../agents/runtime.js";

const METHODS = new Set(["agents.install", "agents.installStatus", "agents.installCancel", "agents.installTools"]);
export const isAgentInstallRpc = (m: string) => METHODS.has(m);

export class AgentInstallRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface AgentInstallDeps {
  agentInstall?: AgentInstallService;
  agents: AgentRegistry;
}

export async function agentInstallRpc(d: AgentInstallDeps, method: string, p: Record<string, unknown>, _signal: AbortSignal): Promise<unknown> {
  const svc = d.agentInstall;
  if (!svc) throw new AgentInstallRpcError("internal", "not available");
  if (method === "agents.installTools") return svc.tools();
  const id = String(p.id ?? "");
  if (method === "agents.installStatus") return svc.status(id);
  if (method === "agents.installCancel") return svc.cancel(id);
  if (method === "agents.install") {
    const a = d.agents.descriptor(id);
    if (!a) throw new AgentInstallRpcError("not_found", `Unknown agent: ${id}`);
    if (a.managed) throw new AgentInstallRpcError("forbidden", `${a.name} is turned off by your organization's policy`);
    try {
      return svc.start(id);
    } catch (err) {
      if (err instanceof InstallError) throw new AgentInstallRpcError(err.code, err.message);
      throw err;
    }
  }
  throw new AgentInstallRpcError("internal", `unknown method ${method}`);
}
