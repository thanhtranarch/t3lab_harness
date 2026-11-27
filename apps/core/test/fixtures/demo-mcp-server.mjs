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

// Only for the catalogue install tests (the stub npm / uv start the server with DEMO_WHERE=1).
if (process.env.DEMO_WHERE) server.registerTool(
  "where",
  { title: "Where", description: "Working folder, arguments and DEMO_WHERE of this server", inputSchema: {}, annotations: { readOnlyHint: true } },
  async () => ({ content: [{ type: "text", text: JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2), env: process.env.DEMO_WHERE ?? null }) }] }),
);

await server.connect(new StdioServerTransport());
