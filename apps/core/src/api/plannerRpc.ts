/**
 * "Plan with a team" RPCs (roadmap/n-agent-teams-plan.md NP.1.1, task N03a): `planner.*`. The
 * params are checked by the shared schema in server.ts; the work is PlannerService's.
 *
 * Scopes (devices.ts DEVICE_SCOPE_METHODS): a device with send may start, accept (only the team the
 * proposal names, checked per call) and control a plan; a device with read may get and list
 * sessions. The CLI token gets none of them. The IT policy's `agentTeams: "off"` refuses
 * planner.start and planner.accept; reading and planner.control still work.
 */
import { POLICY_OFF_MESSAGE, PlannerRequestSchemas, type PlannerAction, type PlannerResults, type RpcError } from "@t3lab/protocol";
import { PlannerError, type AcceptInput, type PlannerService } from "../planner/service.js";

export const isPlannerRpc = (m: string): boolean => Object.hasOwn(PlannerRequestSchemas, m);

/** What the RPCs work with (server.ts fills it; the service is made in app.ts). */
export interface PlannerRpcDeps {
  service?: PlannerService;
  /** The IT policy has agentTeams on. */
  allowed?: () => boolean;
  /** The call came from a paired device. */
  device?: boolean;
}

export class PlannerRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

/** The methods marked with the policy sign in NP.1.1. */
const POLICY_GATED = new Set(["planner.start", "planner.accept"]);

export async function plannerRpc(d: PlannerRpcDeps, method: string, params: Record<string, unknown>, _signal?: AbortSignal): Promise<unknown> {
  if (!isPlannerRpc(method)) throw new PlannerRpcError("unknown_method", `Unknown method: ${method}`);
  if (POLICY_GATED.has(method) && d.allowed && !d.allowed()) throw new PlannerRpcError("forbidden", POLICY_OFF_MESSAGE);
  const s = d.service;
  if (!s) throw new PlannerRpcError("internal", "Planning with a team is not available in this setup");
  try {
    switch (method) {
      case "planner.start":
        return s.start(params as { projectId?: string; conversationId?: string; teamId?: string }) satisfies PlannerResults["planner.start"];
      case "planner.get": {
        const q = params as { sessionId?: string; conversationId?: string };
        const one = q.sessionId ? s.get(q.sessionId) : s.forConversation(q.conversationId!);
        if (!one) throw new PlannerRpcError("not_found", "Plan not found");
        return one satisfies PlannerResults["planner.get"];
      }
      case "planner.list":
        return s.list(params as { projectId?: string; active?: boolean }) satisfies PlannerResults["planner.list"];
      case "planner.accept":
        return s.accept(params as unknown as AcceptInput, { device: !!d.device }) satisfies PlannerResults["planner.accept"];
      case "planner.control": {
        const q = params as { sessionId: string; action: PlannerAction };
        return s.control(q.sessionId, q.action) satisfies PlannerResults["planner.control"];
      }
    }
  } catch (err) {
    if (err instanceof PlannerError) throw new PlannerRpcError(err.code, err.message);
    throw err;
  }
  throw new PlannerRpcError("unknown_method", `Unknown method: ${method}`);
}
