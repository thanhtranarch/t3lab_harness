/**
 * The "who is doing what" and chat-queue RPCs (ops.*, chatQueue.*). The seam only: the service
 * behind it does not exist yet, so every call answers "not available".
 */
import type { RpcError } from "@t3lab/protocol";

export const isOpsRpc = (m: string) => m.startsWith("ops.") || m.startsWith("chatQueue.");

/** Placeholder for the service the work package that implements these RPCs provides. */
export type OpsService = Record<string, unknown>;

export class OpsRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export async function opsRpc(_d: { ops?: OpsService }, _method: string, _p: Record<string, unknown>, _signal: AbortSignal): Promise<unknown> {
  throw new OpsRpcError("internal", "not available");
}
