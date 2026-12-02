import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionInput } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { USER_ONLY_METHODS } from "../src/api/server.js";
import { ExtensionStore } from "../src/tools/extensions.js";
import { ToolHost } from "../src/tools/host.js";

const demo = fileURLToPath(new URL("./fixtures/demo-mcp-server.mjs", import.meta.url));
const input = (patch: Partial<ExtensionInput> = {}): ExtensionInput => ({
  id: "my-revit", label: "My Revit MCP", host: "revit", command: process.execPath, args: [demo], env: {}, headers: {}, readTools: [], ...patch,
});

describe("Extensions", () => {
  it("tests a server without saving it: lists its tools with their risk, then stops it", async () => {
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file: null, reservedIds: () => [] });
    const r = await ext.test(input());
    expect(r.ok).toBe(true);
    expect(r.tools.map((t) => [t.name, t.risk])).toEqual([["get_value", "read"], ["set_value", "write"]]);
    expect(tools.serverInfo()).toEqual([]);
    expect(ext.list()).toEqual([]);
  });

  it("reports a command that fails, and one that never answers within the time limit", async () => {
    const ext = new ExtensionStore({ tools: new ToolHost(), file: null, reservedIds: () => [], testTimeoutMs: 1500 });
    const bad = await ext.test(input({ command: join(tmpdir(), "no-such-program-t3") }));
    expect(bad.ok).toBe(false);
    expect(bad.error).toBeTruthy();
    const silent = await ext.test(input({ args: ["-e", "setInterval(() => {}, 1000)"] }));
    expect(silent).toMatchObject({ ok: false, error: expect.stringMatching(/did not answer within 2 s/) });
  }, 20_000);

  it("saves, starts, trusts the ticked tools, keeps the file private, restarts and removes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-ext-"));
    const file = join(dir, "extensions.json");
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file, reservedIds: () => [] });
    const saved = await ext.save(input({ readTools: ["set_value"] }));
    expect(saved).toMatchObject({ id: "my-revit", host: "revit", status: "ready", toolCount: 2 });
    expect(tools.list().find((t) => t.id === "my-revit__set_value")?.risk).toBe("read");
    expect(JSON.parse(readFileSync(file, "utf8")).extensions[0]).toMatchObject({ id: "my-revit", readTools: ["set_value"] });
    if (process.platform !== "win32") expect(statSync(file).mode & 0o077).toBe(0);
    expect(ext.agentServers()).toEqual([expect.objectContaining({ id: "my-revit", command: process.execPath, trustedReadTools: ["set_value"] })]);

    // A new Core reads the file and starts it with the others.
    const tools2 = new ToolHost();
    const ext2 = new ExtensionStore({ tools: tools2, file, reservedIds: () => [] });
    ext2.load();
    await tools2.startAll();
    expect(ext2.list()).toMatchObject([{ id: "my-revit", status: "ready", toolCount: 2 }]);
    await tools2.stopAll();

    expect((await ext.restart("my-revit")).status).toBe("ready");
    await ext.remove("my-revit");
    expect(tools.serverInfo()).toEqual([]);
    expect(JSON.parse(readFileSync(file, "utf8")).extensions).toEqual([]);
  }, 30_000);

  it("turns a server off (stopped, kept, offered to nobody, still off after an edit or a restart of the Core) and on again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-ext-"));
    const file = join(dir, "extensions.json");
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file, reservedIds: () => [] });
    await ext.save(input());
    const off = await ext.setEnabled("my-revit", false);
    expect(off).toMatchObject({ id: "my-revit", disabled: true, status: "stopped", toolCount: 0 });
    expect(tools.serverInfo()).toEqual([]);
    expect(ext.agentServers()).toEqual([]);
    expect(JSON.parse(readFileSync(file, "utf8")).extensions[0]).toMatchObject({ id: "my-revit", disabled: true });
    expect((await ext.save(input({ label: "Renamed" })))).toMatchObject({ label: "Renamed", disabled: true, status: "stopped" });

    const tools2 = new ToolHost();
    const ext2 = new ExtensionStore({ tools: tools2, file, reservedIds: () => [] });
    ext2.load();
    expect(tools2.serverInfo()).toEqual([]);

    const on = await ext.setEnabled("my-revit", true);
    expect(on).toMatchObject({ status: "ready", toolCount: 2 });
    expect(on.disabled).toBeUndefined();
    expect(ext.agentServers()).toHaveLength(1);
    await ext.remove("my-revit");
    await expect(ext.setEnabled("my-revit", true)).rejects.toThrow(/No extension/);
  }, 30_000);

  it("refuses ids that mcp.json or the catalogue use, and unknown ids", async () => {
    const ext = new ExtensionStore({ tools: new ToolHost(), file: null, reservedIds: () => ["t3lab-revit-mcp"] });
    await expect(ext.save(input({ id: "t3lab-revit-mcp" }))).rejects.toThrow(/already used/);
    await expect(ext.remove("nope")).rejects.toThrow(/No extension/);
  });

  it("connects to an MCP server over HTTP, sends its headers and lets the masker learn them", async () => {
    const seenAuth: (string | undefined)[] = [];
    const httpServer = createServer(async (req, res) => {
      seenAuth.push(req.headers.authorization);
      const mcp = new McpServer({ name: "http-demo", version: "1.0.0" });
      mcp.registerTool("list_levels", { description: "Levels", inputSchema: {}, annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: "Level 1, Level 2" }] }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => void transport.close());
      await mcp.connect(transport);
      let body = "";
      for await (const chunk of req) body += chunk;
      await transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
    });
    await new Promise<void>((r) => httpServer.listen(0, "127.0.0.1", () => r()));
    const port = (httpServer.address() as AddressInfo).port;
    const learned: string[] = [];
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file: null, reservedIds: () => [], onSecret: (v) => learned.push(v) });
    try {
      const http = input({ id: "revit-http", command: "", args: [], url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: "Bearer token-123456789" } });
      const r = await ext.test(http);
      expect(r).toMatchObject({ ok: true, tools: [{ name: "list_levels", risk: "read" }] });
      expect(seenAuth).toContain("Bearer token-123456789");
      expect(learned).toContain("token-123456789");
      const saved = await ext.save(http);
      expect(saved).toMatchObject({ status: "ready", toolCount: 1 });
      expect(tools.serverInfo().find((s) => s.id === "revit-http")?.kind).toBe("mcp-http");
      expect((await tools.call("revit-http__list_levels", {}, { conversationId: "c", rootFolder: null })).text).toBe("Level 1, Level 2");
      // External agents get stdio servers only.
      expect(ext.agentServers()).toEqual([]);
      await ext.remove("revit-http");
    } finally {
      await new Promise((r) => httpServer.close(r));
    }
  }, 20_000);

  it("only the desktop app may manage extensions", () => {
    for (const m of ["extensions.list", "extensions.parse", "extensions.test", "extensions.save", "extensions.remove", "extensions.restart"] as const) expect(USER_ONLY_METHODS.has(m)).toBe(true);
  });
});
