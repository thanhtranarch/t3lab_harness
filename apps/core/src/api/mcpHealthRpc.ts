/**
 * The MCP server health RPCs (mcp.health, mcp.restart). The seam only: the service behind it
 * does not exist yet, so every call answers "not available".
 */
import type { RpcError } from "@t3lab/protocol";

export const isMcpHealthRpc = (m: string) => m === "mcp.health" || m === "mcp.restart";

/** Placeholder for the service the work package that implements these RPCs provides. */
export type McpHealthService = Record<string, unknown>;

export class McpHealthRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export async function mcpHealthRpc(_d: { mcpHealth?: McpHealthService }, _method: string, _p: Record<string, unknown>, _signal: AbortSignal): Promise<unknown> {
  throw new McpHealthRpcError("internal", "not available");
}
