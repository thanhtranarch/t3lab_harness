import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { McpHealthRpcError, createMcpHealthService, mcpHealthRpc } from "../src/api/mcpHealthRpc.js";
import { ToolHost } from "../src/tools/host.js";
import { McpStdioServer } from "../src/tools/mcp.js";

const FAKE = fileURLToPath(new URL("./fixtures/fake-mcp-flaky.mjs", import.meta.url));
const signal = new AbortController().signal;
const tools = new ToolHost();
afterEach(() => tools.stopAll());

describe("mcp.health and mcp.restart", () => {
  it("lists the MCP servers with their health and restarts one by id", async () => {
    tools.add(new McpStdioServer({ id: "flaky", command: process.execPath, args: [FAKE] }, { pingEveryMs: 0 }));
    await tools.startAll();
    const d = { mcpHealth: createMcpHealthService(tools) };
    const list = (await mcpHealthRpc(d, "mcp.health", {}, signal)) as { id: string; status: string; restarts: number }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "flaky", status: "ready", restarts: 0 });
    const after = (await mcpHealthRpc(d, "mcp.restart", { id: "flaky" }, signal)) as { status: string; restarts: number };
    expect(after).toMatchObject({ status: "ready", restarts: 1 });
    await expect(mcpHealthRpc(d, "mcp.restart", { id: "nope" }, signal)).rejects.toBeInstanceOf(McpHealthRpcError);
  });
});
