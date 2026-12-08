/**
 * provider.rename and agents.setRuntime (roadmap/h-providers.md, P02): the display name of a
 * provider account and the program path and environment variables of an external (ACP) agent.
 * Both are the person at the desktop's (DEVICE_NEVER_METHODS); neither is in CLI_METHODS.
 *
 * The variables are passed to the agent's own program when it starts. The Core never opens the
 * folders they point to, and no value is written to an error, a log or an event here.
 */
import { ConnSettingsRequestSchemas, type AgentDescriptor, type AgentRuntimeSettings, type ProviderAccount, type RpcError } from "@t3lab/protocol";
import type { AgentRegistry } from "../agents/runtime.js";
import type { ProviderRegistry } from "../providers/registry.js";

const METHODS = new Set(Object.keys(ConnSettingsRequestSchemas));
export const isConnSettingsRpc = (m: string) => METHODS.has(m);

export class ConnSettingsRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface ConnSettingsDeps {
  providers: ProviderRegistry;
  agents: AgentRegistry;
}

export function connSettingsRpc(d: ConnSettingsDeps, method: string, raw: Record<string, unknown>): ProviderAccount | AgentDescriptor {
  const schema = (ConnSettingsRequestSchemas as Record<string, (typeof ConnSettingsRequestSchemas)[keyof typeof ConnSettingsRequestSchemas]>)[method];
  if (!schema) throw new ConnSettingsRpcError("unknown_method", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ConnSettingsRpcError("bad_request", parsed.error.issues.map((i) => i.message).join("; "));
  if (method === "provider.rename") {
    const q = parsed.data as { accountId: string; label: string };
    let renamed: ProviderAccount | undefined;
    try {
      renamed = d.providers.rename(q.accountId, q.label);
    } catch (err) {
      throw new ConnSettingsRpcError("internal", `The name could not be saved: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!renamed) throw new ConnSettingsRpcError("not_found", "Unknown provider account");
    return renamed;
  }
  const q = parsed.data as { id: string; program?: string; env?: Record<string, string> };
  const agent = d.agents.get(q.id);
  if (!agent) throw new ConnSettingsRpcError("not_found", `Unknown agent: ${q.id}`);
  if (agent.descriptor.kind !== "acp" || !agent.setRuntime) throw new ConnSettingsRpcError("bad_request", "Program and environment can be set for external command agents only");
  const program = q.program?.trim();
  const settings: AgentRuntimeSettings = { ...(program ? { program } : {}), ...(q.env && Object.keys(q.env).length ? { env: q.env } : {}) };
  try {
    return d.agents.describe(agent.setRuntime(Object.keys(settings).length ? settings : undefined));
  } catch (err) {
    throw new ConnSettingsRpcError("bad_request", err instanceof Error ? err.message : String(err));
  }
}
