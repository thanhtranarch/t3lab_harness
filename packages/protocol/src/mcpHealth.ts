/**
 * Health of the MCP servers the Core runs, and a restart.
 */
import { z } from "zod";
import type { ToolServerInfo } from "./tools.js";

export const McpHealthRequestSchemas = {
  /** Every `mcp-stdio` / `mcp-http` server with its health. */
  "mcp.health": z.object({}).passthrough(),
  /** UI only. Stops the server and starts it again, whatever state it is in. */
  "mcp.restart": z.object({ id: z.string().min(1) }),
};

export interface McpHealthResults {
  "mcp.health": ToolServerInfo[];
  "mcp.restart": ToolServerInfo;
}
