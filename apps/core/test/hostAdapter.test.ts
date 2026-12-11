import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_DESCRIPTORS, type WireHostId } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { McpTransport, createHostAdapter, type HostMcpClient } from "../src/hosts/adapter.js";
import { HostAddinError } from "../src/hosts/client.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const TOOL = { name: "query", description: "Find", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } };

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

/** What each wire host answers in health, as its add-in, extension or agent does. */
const HOSTS: { id: WireHostId; app: string; health: Record<string, unknown>; version: string; doc: string; protocol: number }[] = [
  { id: "revit", app: "T3LabRevit", health: {}, version: "2026 (test)", doc: "A.rvt", protocol: 0 },
  { id: "autocad", app: "T3LabCAD", health: { active_document: "Plan.dwg" }, version: "R25.1 (test)", doc: "Plan.dwg", protocol: 1 },
  { id: "sketchup", app: "T3LabSketchUp", health: { sketchup: "25.0.574", active_document: "House.skp" }, version: "25.0.574", doc: "House.skp", protocol: 1 },
  { id: "tekla", app: "T3LabTekla", health: { tekla: "2025", model: "Bridge" }, version: "2025", doc: "Bridge", protocol: 1 },
];

describe("HostAdapter over the wire", () => {
  for (const h of HOSTS) {
    it(`reaches ${h.id} with the facts of its descriptor`, async () => {
      const ports = await freePorts(2);
      const token = h.protocol ? "t".repeat(64) : undefined;
      const dir = mkdtempSync(join(tmpdir(), "t3-adapter-"));
      const tokenFile = join(dir, "auth_token");
      if (token) writeFileSync(tokenFile, token);
      const a = await fakeAddin(ports.min, { app: h.app, tools: [TOOL], health: h.health, ...(token ? { token } : {}) });
      open.push(a);
      // A program of another host on the next port is never taken for this one.
      const other = await fakeAddin(ports.max, { app: h.app === "T3LabTekla" ? "T3LabRevit" : "T3LabTekla", tools: [TOOL] });
      open.push(other);

      const adapter = createHostAdapter(HOST_DESCRIPTORS[h.id], { wire: { ports, tokenFile: token ? tokenFile : null } });
      expect(adapter.transport.kind).toBe("wire");
      const found = await adapter.transport.scan();
      expect(found).toEqual([expect.objectContaining({ port: a.port, hostVersion: h.version, activeDocument: h.doc, supported: true })]);
      expect((await adapter.transport.listTools()).map((t) => t.name)).toEqual(["query"]);

      const r = await adapter.transport.call("query", { x: 1 }, { lane: "auto", agent: "Claude" });
      expect(JSON.parse(r.content![0]!.text!)).toEqual({ echo: { x: 1 }, tool: "query" });
      const call = a.calls.find((c) => c.method === "tools/call")!;
      expect(call.params).toMatchObject({ name: "query", lane: "auto", client: { name: "Claude" } });
      expect(call.auth).toBe(token);
      expect(other.calls.some((c) => c.method === "tools/call")).toBe(false);
      expect(adapter.isExecuteTool(HOST_DESCRIPTORS[h.id].executeTools[0]!)).toBe(true);
      expect(adapter.isExecuteTool("query")).toBe(false);
    });
  }

  it("reads the token from the descriptor's data folder", async () => {
    const ports = await freePorts(1);
    const appData = mkdtempSync(join(tmpdir(), "t3-appdata-"));
    mkdirSync(join(appData, "T3LabSketchUp"));
    writeFileSync(join(appData, "T3LabSketchUp", "auth_token"), "s".repeat(64));
    const a = await fakeAddin(ports.min, { app: "T3LabSketchUp", tools: [TOOL], token: "s".repeat(64) });
    open.push(a);
    const before = process.env.APPDATA;
    process.env.APPDATA = appData;
    try {
      const adapter = createHostAdapter(HOST_DESCRIPTORS.sketchup, { wire: { ports } });
      await adapter.transport.call("query", {}, { lane: "person" });
    } finally {
      if (before === undefined) delete process.env.APPDATA;
      else process.env.APPDATA = before;
    }
    expect(a.calls.find((c) => c.method === "tools/call")?.auth).toBe("s".repeat(64));
  });
});

describe("HostAdapter over the MCP bridge (Archicad)", () => {
  const fake = () => {
    const started: Record<string, string>[] = [];
    const calls: { env: Record<string, string>; name: string; args: Record<string, unknown> }[] = [];
    let closed = 0;
    const connect = async (env: Record<string, string>): Promise<HostMcpClient> => {
      started.push(env);
      return {
        listTools: async () => ({ tools: [TOOL, { name: "archicad_command" }] }),
        callTool: async (p) => {
          calls.push({ env, name: p.name, args: p.arguments });
          return { content: [{ type: "text", text: "ok" }] };
        },
        close: async () => {
          closed += 1;
        },
      };
    };
    return { started, calls, connect, closed: () => closed };
  };

  it("needs a bridge starter", () => {
    expect(() => createHostAdapter(HOST_DESCRIPTORS.archicad)).toThrow(/MCP bridge/);
  });

  it("keeps one bridge per lane and agent, started with the host's own variables", async () => {
    const f = fake();
    const adapter = createHostAdapter(HOST_DESCRIPTORS.archicad, { mcp: f.connect });
    expect(adapter.transport.kind).toBe("mcp");
    expect(await adapter.transport.scan()).toEqual([]);
    expect((await adapter.transport.listTools()).map((t) => t.name)).toEqual(["query", "archicad_command"]);
    await adapter.transport.call("query", { a: 1 }, { lane: "person", agent: "Claude" });
    await adapter.transport.call("query", { a: 2 }, { lane: "person", agent: "Claude" });
    await adapter.transport.call("query", { a: 3 }, { lane: "auto", agent: "Claude" });
    expect(f.started).toEqual([
      { T3LABARCHICAD_LANE: "person" },
      { T3LABARCHICAD_LANE: "person", T3LABARCHICAD_AGENT: "Claude" },
      { T3LABARCHICAD_LANE: "auto", T3LABARCHICAD_AGENT: "Claude" },
    ]);
    expect(f.calls.map((c) => c.env.T3LABARCHICAD_LANE)).toEqual(["person", "person", "auto"]);
    expect(adapter.isExecuteTool("archicad_command")).toBe(true);
    await (adapter.transport as McpTransport).close();
    expect(f.closed()).toBe(3);
  });

  it("refuses a capability it cannot check, sending nothing", async () => {
    const f = fake();
    const adapter = createHostAdapter(HOST_DESCRIPTORS.archicad, { mcp: f.connect });
    const err = await adapter.transport.call("query", {}, { lane: "person", capability: "dry_run" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HostAddinError);
    expect((err as HostAddinError).code).toBe("no_capability");
    expect(f.calls).toEqual([]);
  });

  it("starts a bridge again after one failed to start", async () => {
    let tries = 0;
    const adapter = createHostAdapter(HOST_DESCRIPTORS.archicad, {
      mcp: async () => {
        tries += 1;
        if (tries === 1) throw new Error("python not found");
        return { listTools: async () => ({ tools: [] }), callTool: async () => ({ content: [] }) };
      },
    });
    await expect(adapter.transport.call("q", {}, { lane: "person" })).rejects.toThrow(/python not found/);
    await expect(adapter.transport.call("q", {}, { lane: "person" })).resolves.toEqual({ content: [] });
    expect(tries).toBe(2);
  });
});
