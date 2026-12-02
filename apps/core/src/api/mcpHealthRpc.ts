/**
 * The MCP server health RPCs (mcp.health, mcp.restart).
 */
import type { RpcError, ToolServerInfo } from "@t3lab/protocol";
import type { ToolHost } from "../tools/host.js";
import type { McpStdioServer } from "../tools/mcp.js";

export const isMcpHealthRpc = (m: string) => m === "mcp.health" || m === "mcp.restart";

export interface McpHealthService {
  health(): ToolServerInfo[];
  restart(id: string): Promise<ToolServerInfo>;
}

export class McpHealthRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

/** The service over the Core's tool host: every `mcp-*` server it runs. */
export function createMcpHealthService(tools: ToolHost): McpHealthService {
  return {
    health: () => tools.serverInfo().filter((s) => s.kind !== "builtin"),
    async restart(id) {
      const s = tools.get(id);
      if (!s || s.kind === "builtin") throw new McpHealthRpcError("not_found", `No MCP server ${id}`);
      const restart = (s as Partial<McpStdioServer>).restart;
      if (typeof restart === "function") await restart.call(s);
      else {
        await s.stop();
        await s.start();
      }
      return s.info();
    },
  };
}

export async function mcpHealthRpc(d: { mcpHealth?: McpHealthService }, method: string, p: Record<string, unknown>, _signal: AbortSignal): Promise<unknown> {
  if (!d.mcpHealth) throw new McpHealthRpcError("internal", "not available");
  if (method === "mcp.health") return d.mcpHealth.health();
  if (method === "mcp.restart") return d.mcpHealth.restart(String(p.id ?? ""));
  throw new McpHealthRpcError("internal", `unknown method ${method}`);
}
