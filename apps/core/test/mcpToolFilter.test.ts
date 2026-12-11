// Question 23: a tool filter per MCP server, and servers the user marks untrusted.
import { fileURLToPath } from "node:url";
import { alwaysAsks, DEFAULT_PERMISSION_SETTINGS, decidePermission, type ExtensionInput, type PermissionCall, type PermissionRule, type ToolInfo } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { directForAgents } from "../src/app.js";
import { loadMcpConfig } from "../src/tools/config.js";
import { ExtensionStore } from "../src/tools/extensions.js";
import { ToolHost } from "../src/tools/host.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const demo = fileURLToPath(new URL("./fixtures/demo-mcp-server.mjs", import.meta.url));
const input = (patch: Partial<ExtensionInput> = {}): ExtensionInput => ({
  id: "demo", label: "Demo", host: "other", command: process.execPath, args: [demo], env: {}, headers: {}, readTools: [], ...patch,
});
const ctx = { conversationId: "c1", rootFolder: null };
const callOf = (t: ToolInfo): PermissionCall => ({
  toolId: t.id, server: t.server, name: t.name, risk: t.risk, conversationId: "c1",
  ...(t.unannotated ? { unannotated: true } : {}), ...(t.untrusted ? { untrusted: true } : {}),
});
const cardRule = (tool: string): PermissionRule => ({ id: "r1", effect: "allow", scope: "chat", conversationId: "c1", tool, source: "prompt", createdAt: "2026-12-11T00:00:00Z" });

describe("MCP tool filter (question 23)", () => {
  it("offers only the tools the filter keeps, and a left-out tool does not run even when called by name", async () => {
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file: null, reservedIds: () => [] });
    try {
      await ext.save(input({ excludeTools: ["set_*"] }));
      expect(tools.list().filter((t) => t.server === "demo").map((t) => t.name)).toEqual(["get_value"]);
      const server = tools.get("demo")!;
      const out = await server.call("set_value", { value: "x" }, ctx);
      expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/does not offer the tool set_value/) });
      expect((await server.call("get_value", {}, ctx)).text).toBe("value=empty");

      await ext.save(input({ includeTools: ["set_value"] }));
      expect(tools.list().filter((t) => t.server === "demo").map((t) => t.name)).toEqual(["set_value"]);
    } finally {
      await tools.stopAll();
    }
  }, 30_000);

  it("the test lists every tool and marks the ones the filter leaves out", async () => {
    const ext = new ExtensionStore({ tools: new ToolHost(), file: null, reservedIds: () => [] });
    const r = await ext.test(input({ excludeTools: ["set_value"] }));
    expect(r.tools.map((t) => [t.name, t.offered])).toEqual([["get_value", undefined], ["set_value", false]]);
  }, 30_000);

  it("reads the filter and trust from mcp.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-mcpjson-"));
    const file = join(dir, "mcp.json");
    writeFileSync(file, JSON.stringify({ servers: [{ id: "x", command: "uvx", args: ["x"], includeTools: ["get_*"], excludeTools: ["get_secret"], trust: "untrusted" }] }));
    expect(loadMcpConfig(file).servers[0]).toMatchObject({ includeTools: ["get_*"], excludeTools: ["get_secret"], trust: "untrusted" });
  });

  it("hands only servers with no filter and no trust setting to external agents to start themselves", () => {
    expect(directForAgents({ id: "a", command: "x" })).toBe(true);
    expect(directForAgents({ id: "a", command: "x", excludeTools: ["y"] })).toBe(false);
    expect(directForAgents({ id: "a", command: "x", includeTools: ["y"] })).toBe(false);
    expect(directForAgents({ id: "a", command: "x", trust: "untrusted" })).toBe(false);
  });
});

describe("untrusted MCP servers (question 23)", () => {
  it("every tool asks: a readOnlyHint, the read list and an approval-card rule do not let it run", async () => {
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file: null, reservedIds: () => [] });
    try {
      await ext.save(input({ trust: "untrusted", readTools: ["get_value"] }));
      const get = tools.find("demo__get_value")!;
      expect(get).toMatchObject({ risk: "write", untrusted: true });
      expect(alwaysAsks(callOf(get))).toBe("you marked its MCP server untrusted");
      expect(decidePermission(callOf(get), DEFAULT_PERMISSION_SETTINGS)).toMatchObject({ decision: "ask", reason: expect.stringMatching(/untrusted/) });
      const withCard = decidePermission(callOf(get), { ...DEFAULT_PERMISSION_SETTINGS, rules: [cardRule("demo__get_value")] });
      expect(withCard).toMatchObject({ decision: "ask", source: "guard" });
      // A rule the user makes in Settings for this exact tool still can.
      expect(decidePermission(callOf(get), { ...DEFAULT_PERMISSION_SETTINGS, rules: [{ ...cardRule("demo__get_value"), source: "user" }] })).toMatchObject({ decision: "allow" });

      // The same server, trusted: the read-only tool runs without asking.
      await ext.save(input());
      const trusted = tools.find("demo__get_value")!;
      expect(trusted.risk).toBe("read");
      expect(trusted.untrusted).toBeUndefined();
      expect(decidePermission(callOf(trusted), DEFAULT_PERMISSION_SETTINGS).decision).toBe("allow");
    } finally {
      await tools.stopAll();
    }
  }, 30_000);
});
