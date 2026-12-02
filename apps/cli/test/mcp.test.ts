import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CLI_DISCOVERY_FILE } from "@t3lab/protocol";
import { startCore, type Core } from "../../core/src/app.js";
import { loadConfig } from "../../core/src/config.js";
import { ProviderRegistry } from "../../core/src/providers/registry.js";
import { FilesServer } from "../../core/src/tools/files.js";
import { ToolHost } from "../../core/src/tools/host.js";
import { CoreNotSent, type Rpc } from "../src/connect.js";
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

  it("sends a call again on a new connection when the first was closed before it was sent", async () => {
    const good: Rpc = { call: (async () => [{ id: "files__read", server: "files", name: "read", description: "r", inputSchema: { type: "object" }, risk: "read" }]) as Rpc["call"], close: () => {} };
    const dead: Rpc = { call: (async () => { throw new CoreNotSent("closed"); }) as Rpc["call"], close: () => {} };
    const made: Rpc[] = [dead, good];
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const lines: string[] = [];
    stdout.on("data", (c) => lines.push(...String(c).split(/\r?\n/).filter(Boolean)));
    const done = runMcp({ env: {}, stdin, stdout, err: () => {}, rpc: async () => made.shift()!, retryMs: 10 });
    stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}
`);
    for (let n = 0; n < 100 && !lines.length; n++) await new Promise((r) => setTimeout(r, 10));
    expect(JSON.parse(lines[0]!).result.tools.map((t: { name: string }) => t.name)).toContain("files__read");
    stdin.end();
    await done;
  });

  it("finds the Core again, on its new port, after the Core restarted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-mcp-cli-"));
    const start = (token: string) =>
      startCore({ ...loadConfig({}), port: 0, token: "t", cliToken: token, dataDir: ":memory:" }, { db: ":memory:", providers: new ProviderRegistry(), tools: (() => { const h = new ToolHost(); h.add(new FilesServer()); return h; })() });
    const announce = (c: Core, token: string) => writeFileSync(join(dir, CLI_DISCOVERY_FILE), JSON.stringify({ port: c.port, token }));
    const core1 = await start("tok1");
    announce(core1, "tok1");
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
    // The app that started us set the old port and token in the environment.
    const done = runMcp({ env: { T3_DATA_DIR: dir, T3_CORE_PORT: String(core1.port), T3_CORE_TOKEN: "tok1" }, stdin, stdout, err: () => {}, retryMs: 50 });
    const ask = async (id: number) => {
      stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list" })}
`);
      for (let n = 0; n < 200 && !lines.some((l) => l.id === id); n++) await new Promise((r) => setTimeout(r, 25));
      return lines.find((l) => l.id === id) as { result?: { tools: { name: string }[] }; error?: unknown };
    };
    expect((await ask(1)).result?.tools.length).toBeGreaterThan(3);
    await core1.close();
    const core2 = await start("tok2");
    announce(core2, "tok2");
    const second = await ask(2);
    expect(second.result?.tools.length).toBeGreaterThan(3);
    stdin.end();
    await done;
    await core2.close();
  });
});
