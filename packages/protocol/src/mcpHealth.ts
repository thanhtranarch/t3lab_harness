/**
 * Health of the MCP servers the Core runs, and a restart. The methods are registered with
 * open schemas; the work package that implements them writes the real ones in this file.
 */
import { z } from "zod";

const Open = z.object({}).passthrough();

export const McpHealthRequestSchemas = {
  "mcp.health": Open,
  /** UI only. */
  "mcp.restart": Open,
};

export interface McpHealthResults {
  "mcp.health": unknown;
  "mcp.restart": unknown;
}
