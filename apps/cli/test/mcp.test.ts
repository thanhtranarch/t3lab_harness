import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { Rpc } from "../src/connect.js";
import { runMcp } from "../src/mcp.js";

function harness(calls: { method: string; params: unknown }[]) {
  const rpc: Rpc = {
    call: (async (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "tools.list") return [{ id: "files__read", server: "files", name: "read", description: "Read a file.", inputSchema: { type: "object", properties: { path: { type: "string" } } }, risk: "read" }, { id: "files__write", server: "files", name: "write", description: "Write a file.", inputSchema: { type: "object" }, risk: "write" }];
      if (method === "tools.call") return { text: "file text", isError: false, durationMs: 1, conversationId: "c" };
      if (method === "agents.list") return [{ id: "native", name: "Assistant", status: "ready", description: "x" }, { id: "codex", name: "Codex", status: "ready" }, { id: "off", name: "Off", status: "disabled" }];
      if (method === "agents.ask") return { conversationId: "conv1", runId: "run1", status: "finished", text: "Done: 3 doors." };
      throw new Error(`unexpected ${method}`);
    }) as Rpc["call"],
    close: () => {},
  };
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const lines: Record<string, unknown>[] = [];
  let buf = "";
  stdout.on("data", (c) => {
    buf += String(c);
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      lines.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
    }
  });
  const done = runMcp({ env: {}, stdin, stdout, err: () => {}, rpc: async () => rpc });
  const send = (m: unknown) => stdin.write(`${JSON.stringify(m)}\n`);
  const answer = async (id: number) => {
    for (let n = 0; n < 100 && !lines.some((l) => l.id === id); n++) await new Promise((r) => setTimeout(r, 5));
    return lines.find((l) => l.id === id) as { result?: Record<string, unknown>; error?: { code: number } };
  };
  return { send, answer, end: () => (stdin.end(), done) };
}

describe("t3lab mcp", () => {
  it("initializes, lists the Harness tools and its agent tools, and runs a tool as the client that asked", async () => {
    const calls: { method: string; params: unknown }[] = [];
    const h = harness(calls);
    h.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-ai" }, capabilities: {} } });
    expect((await h.answer(1)).result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "t3lab-harness" }, capabilities: { tools: {} } });
    h.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    h.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (await h.answer(2)).result!.tools as { name: string; description: string; annotations?: { readOnlyHint?: boolean } }[];
    expect(tools.map((t) => t.name)).toEqual(["harness_agents", "harness_ask_agent", "harness_agent_result", "files__read", "files__write"]);
    expect(tools.find((t) => t.name === "files__write")!.description).toMatch(/approves it in T3Lab Harness/);
    expect(tools.find((t) => t.name === "files__read")!.annotations?.readOnlyHint).toBe(true);
    h.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "files__read", arguments: { path: "a.txt" } } });
    expect((await h.answer(3)).result).toEqual({ content: [{ type: "text", text: "file text" }], isError: false });
    expect(calls.find((c) => c.method === "tools.call")!.params).toMatchObject({ toolId: "files__read", args: { path: "a.txt" }, client: "claude-ai" });
    await h.end();
  });

  it("lets the app list the agents and give one a task", async () => {
    const calls: { method: string; params: unknown }[] = [];
    const h = harness(calls);
    h.send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "harness_agents", arguments: {} } });
    const listed = ((await h.answer(1)).result!.content as { text: string }[])[0]!.text;
    expect(listed).toContain("codex  Codex");
    expect(listed).not.toContain("off");
    h.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "harness_ask_agent", arguments: { message: "Check the doors", agentId: "codex", waitSeconds: 30 } } });
    const asked = ((await h.answer(2)).result!.content as { text: string }[])[0]!.text;
    expect(asked).toMatch(/^Done: 3 doors\.\n\n\(conversationId: conv1, runId: run1\)$/);
    expect(calls.find((c) => c.method === "agents.ask")!.params).toMatchObject({ text: "Check the doors", agentId: "codex", waitMs: 30_000, client: "Another app" });
    h.send({ jsonrpc: "2.0", id: 3, method: "nope" });
    expect((await h.answer(3)).error?.code).toBe(-32601);
    await h.end();
  });
});
