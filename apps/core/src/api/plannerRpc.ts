/**
 * "Plan with a team" RPCs (roadmap/n-agent-teams-plan.md NP.1.1): `planner.*`. The contract only
 * (task N01a): the params are checked by the shared schema in server.ts, then every method answers
 * `internal` "Not built yet". N03a builds them.
 *
 * Scopes (devices.ts DEVICE_SCOPE_METHODS): a device with send may start, accept (only the team the
 * proposal names, checked per call) and control a plan; a device with read may get and list
 * sessions. The CLI token gets none of them.
 */
import { PlannerRequestSchemas, type RpcError } from "@t3lab/protocol";
import { NOT_BUILT_MESSAGE } from "./agentTeamsRpc.js";

export const isPlannerRpc = (m: string): boolean => Object.hasOwn(PlannerRequestSchemas, m);

/** What the RPCs work with. Empty until N03a (the planner store and service). */
export type PlannerRpcDeps = Record<string, never>;

export class PlannerRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export async function plannerRpc(_d: PlannerRpcDeps, method: string, _params: Record<string, unknown>, _signal?: AbortSignal): Promise<unknown> {
  if (!isPlannerRpc(method)) throw new PlannerRpcError("unknown_method", `Unknown method: ${method}`);
  throw new PlannerRpcError("internal", NOT_BUILT_MESSAGE);
}
