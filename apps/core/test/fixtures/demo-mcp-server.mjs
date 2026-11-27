// Small MCP server over stdio, used by the tests: one read-only tool and one that changes state.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "demo", version: "1.0.0" });
let value = "empty";

server.registerTool(
  "get_value",
  { title: "Get value", description: "Returns the stored value", inputSchema: {}, annotations: { readOnlyHint: true } },
  async () => ({ content: [{ type: "text", text: `value=${value}` }] }),
);
server.registerTool(
  "set_value",
  { title: "Set value", description: "Stores a value", inputSchema: { value: z.string() } },
  async ({ value: v }) => {
    value = v;
    return { content: [{ type: "text", text: `stored ${v}` }] };
  },
);

await server.connect(new StdioServerTransport());
