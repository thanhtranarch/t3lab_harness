import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_DESCRIPTORS, type WireHostId } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { createHostAdapter, type HostMcpClient } from "../src/hosts/adapter.js";
import { HostToolServer } from "../src/hosts/tools.js";
import type { CallContext } from "../src/tools/types.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const TOOL = { name: "query", description: "Find", inputSchema: { type: "object", properties: { q: { type: "string" } } }, annotations: { readOnlyHint: true } };
const ctx = { conversationId: "c", rootFolder: null, actorLabel: "Claude", lane: "auto" } as CallContext;

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

const WIRE: { id: WireHostId; app: string; health: Record<string, unknown>; protocol: number }[] = [
  { id: "revit", app: "T3LabRevit", health: {}, protocol: 0 },
  { id: "autocad", app: "T3LabCAD", health: { active_document: "Plan.dwg" }, protocol: 1 },
  { id: "sketchup", app: "T3LabSketchUp", health: { sketchup: "25.0", active_document: "House.skp" }, protocol: 1 },
  { id: "tekla", app: "T3LabTekla", health: { tekla: "2025", model: "Bridge" }, protocol: 1 },
];

describe("HostToolServer on a HostAdapter", () => {
  for (const h of WIRE) {
    it(`lists and calls ${h.id} tools over the wire`, async () => {
      const ports = await freePorts(1);
      const dir = mkdtempSync(join(tmpdir(), "t3-hts-"));
      const tokenFile = join(dir, "auth_token");
      const token = h.protocol ? "t".repeat(64) : undefined;
      if (token) writeFileSync(tokenFile, token);
      const a = await fakeAddin(ports.min, { app: h.app, tools: [TOOL], health: h.health, ...(token ? { token } : {}) });
      open.push(a);
      const server = new HostToolServer(createHostAdapter(HOST_DESCRIPTORS[h.id], { wire: { ports, tokenFile: token ? tokenFile : null } }), { cacheFile: null, pollMs: 0 });
      await server.start();
      expect(server.id).toBe(h.id);
      expect(server.running()).toHaveLength(1);
      const names = server.listTools().map((t) => t.name);
      expect(names).toEqual(["status", "query"]);
      const out = await server.call("query", { q: "x", instance: a.port }, ctx);
      expect(out.isError).toBe(false);
      expect(JSON.parse(out.text)).toEqual({ echo: { q: "x" }, tool: "query" });
      const call = a.calls.find((c) => c.method === "tools/call")!;
      expect(call.params).toMatchObject({ name: "query", lane: "auto", client: { name: "Claude" } });
      expect((await server.call("status", {}, ctx)).text).toContain(String(a.port));
    });
  }

  it("lists and calls Archicad tools through its MCP bridge", async () => {
    const calls: { env: Record<string, string>; name: string; args: Record<string, unknown> }[] = [];
    const connect = async (env: Record<string, string>): Promise<HostMcpClient> => ({
      listTools: async () => ({ tools: [TOOL, { name: "archicad_command", inputSchema: { type: "object", properties: {} } }] }),
      callTool: async (p) => {
        calls.push({ env, name: p.name, args: p.arguments });
        return { content: [{ type: "text", text: "ok" }] };
      },
    });
    const server = new HostToolServer(createHostAdapter(HOST_DESCRIPTORS.archicad, { mcp: connect }), { cacheFile: null, pollMs: 0 });
    await server.start();
    expect(server.id).toBe("archicad");
    const tools = server.listTools();
    expect(tools.map((t) => t.name)).toEqual(["status", "query", "archicad_command"]);
    expect(tools.find((t) => t.name === "archicad_command")?.risk).toBe("execute");
    expect(tools.find((t) => t.name === "query")?.risk).toBe("read");
    const out = await server.call("query", { q: "y" }, ctx);
    expect(out).toMatchObject({ text: "ok", isError: false });
    expect(calls).toEqual([{ env: { T3LABARCHICAD_LANE: "auto", T3LABARCHICAD_AGENT: "Claude" }, name: "query", args: { q: "y" } }]);
    expect((await server.call("status", {}, ctx)).text).toMatch(/No Archicad window/);
  });
});
