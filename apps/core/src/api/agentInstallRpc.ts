/**
 * Install for known agents (agents.install, agents.installStatus, agents.installCancel,
 * agents.installTools). The UI starts one install and polls its status; installing every
 * missing agent is the UI starting them one after another. agents.openSignIn opens the agent's
 * own sign-in page in the system browser, and nothing else (docs/architecture.md 4.3 B rules 1-3).
 */
import type { AgentInstallStep, RpcError } from "@t3lab/protocol";
import { InstallError, type AgentInstallService } from "../agents/install.js";
import type { AgentRegistry } from "../agents/runtime.js";
import { terminalStep } from "../agents/signInTerminal.js";
import { openInBrowser } from "../aps/auth.js";

const METHODS = new Set(["agents.install", "agents.installStatus", "agents.installCancel", "agents.installTools", "agents.openSignIn", "agents.openTerminal"]);
export const isAgentInstallRpc = (m: string) => METHODS.has(m);

export class AgentInstallRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface AgentInstallDeps {
  agentInstall?: AgentInstallService;
  agents: AgentRegistry;
  /** Opens a page in the system browser (tests pass a fake). */
  openUrl?: (url: string) => boolean;
  /** Opens a terminal that shows the step's command (signInTerminal.ts); false when there is no terminal program. */
  openTerminal?: (step: AgentInstallStep) => boolean;
}

/** Only an https page is opened: never a file, a custom scheme or an address with a user name. */
export function safeSignInUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export async function agentInstallRpc(d: AgentInstallDeps, method: string, p: Record<string, unknown>, _signal: AbortSignal): Promise<unknown> {
  if (method === "agents.openSignIn") {
    const id = String(p.id ?? "");
    const a = d.agents.descriptor(id);
    if (!a) throw new AgentInstallRpcError("not_found", `Unknown agent: ${id}`);
    const url = safeSignInUrl(a.signInUrl);
    if (!url) throw new AgentInstallRpcError("bad_request", `${a.name} has no sign-in page to open`);
    // Opens the vendor's page and returns. The Core never reads, copies or relays what happens there.
    return { url, opened: (d.openUrl ?? openInBrowser)(url) };
  }
  if (method === "agents.openTerminal") {
    const id = String(p.id ?? "");
    const a = d.agents.descriptor(id);
    if (!a) throw new AgentInstallRpcError("not_found", `Unknown agent: ${id}`);
    if (a.managed) throw new AgentInstallRpcError("forbidden", `${a.name} is turned off by your organization's policy`);
    const step = terminalStep(a.installSteps);
    if (!step) throw new AgentInstallRpcError("bad_request", `${a.name} has no command to sign in with`);
    return { opened: d.openTerminal?.(step) ?? false };
  }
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
