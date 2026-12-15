import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_DESCRIPTORS, type HostAppId } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { HostApps, hostAppServers } from "../src/hosts/apps.js";
import type { HostMcpClient } from "../src/hosts/adapter.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const TOOL = { name: "query", description: "Find", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } };
let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

/** An %APPDATA% with a fake installed descriptor (and bridge) for the named hosts. */
function appData(hosts: Partial<Record<HostAppId, unknown>>, bridge = true): string {
  const root = mkdtempSync(join(tmpdir(), "t3-apps-"));
  for (const [id, body] of Object.entries(hosts)) {
    const d = HOST_DESCRIPTORS[id as HostAppId];
    mkdirSync(join(root, d.dataDir), { recursive: true });
    writeFileSync(join(root, d.dataDir, "t3lab-host.json"), typeof body === "string" ? body : JSON.stringify(body));
    if (bridge) writeFileSync(join(root, d.dataDir, d.mcp.bridge), "# bridge");
  }
  return root;
}

const fake = (id: HostAppId, version: string, ports?: { portMin: number; portMax: number }) => {
  const d = structuredClone(HOST_DESCRIPTORS[id]) as unknown as { version: string; wire?: { portMin: number; portMax: number; tokenFile: string | null; protocol: number } };
  d.version = version;
  if (ports && d.wire) Object.assign(d.wire, ports, { tokenFile: null, protocol: 0 });
  return d;
};

describe("SketchUp, Tekla and Archicad from the installed descriptor", () => {
  it("starts SketchUp on the port range its installed descriptor names, and reports it running", async () => {
    const ports = await freePorts(1);
    const a = await fakeAddin(ports.min, { app: "T3LabSketchUp", tools: [TOOL], health: { sketchup: "25.0", active_document: "House.skp" } });
    open.push(a);
    const root = appData({ sketchup: fake("sketchup", "1.4.0", { portMin: ports.min, portMax: ports.max }) });
    const servers = hostAppServers({ appData: root, mcp: async () => ({}) as HostMcpClient });
    expect(Object.keys(servers).sort()).toEqual(["sketchup", "tekla"]);
    const sk = servers.sketchup!;
    expect(sk.adapter.descriptor.version).toBe("1.4.0");
    await sk.start();
    expect(sk.running()).toHaveLength(1);
    expect(sk.listTools().map((t) => t.name)).toEqual(["status", "query"]);

    const apps = new HostApps({ appData: root, platform: "win32", scan: (id) => servers[id]!.adapter.transport.scan() });
    const [s] = await apps.status();
    expect(s).toMatchObject({ id: "sketchup", app: "SketchUp", transport: "wire", installed: { version: "1.4.0", descriptor: "installed" } });
    expect(s!.running).toMatchObject([{ port: ports.min, hostVersion: "25.0", activeDocument: "House.skp", supported: true }]);
    const c = await apps.check("sketchup");
    expect(c.ok).toBe(true);
    expect(c.output).toContain("Installed: 1.4.0");
    expect(c.output).toContain(`SketchUp answering on port ${ports.min}`);
  });

  it("uses the built-in descriptor and says so when the installed file is damaged", async () => {
    const warned: string[] = [];
    const root = appData({ tekla: "{ not json" });
    const servers = hostAppServers({ appData: root, warn: (m) => warned.push(m) });
    expect(servers.tekla!.adapter.descriptor).toEqual(HOST_DESCRIPTORS.tekla);
    expect(warned.join()).toContain("was not used");
    const apps = new HostApps({ appData: root, platform: "win32", scan: async () => [] });
    const t = (await apps.status()).find((x) => x.id === "tekla")!;
    // The bridge file is there, so it is installed; its version is not known from a damaged descriptor.
    expect(t.installed).toMatchObject({ version: "unknown", descriptor: "builtin" });
    expect(t.running).toEqual([]);
    expect(t.note).toContain("was not used");
  });

  it("shows a program that is not installed, and starts no bridge for Archicad", async () => {
    const root = appData({});
    const servers = hostAppServers({ appData: root, mcp: async () => { throw new Error("must not start"); } });
    expect(Object.keys(servers).sort()).toEqual(["sketchup", "tekla"]);
    const apps = new HostApps({ appData: root, platform: "win32", scan: async () => [], fetch: (async () => { throw new Error("closed"); }) as unknown as typeof fetch });
    const all = await apps.status();
    expect(all.map((s) => [s.id, s.installed, s.running.length])).toEqual([["sketchup", null, 0], ["tekla", null, 0], ["archicad", null, 0]]);
    expect((await apps.check("archicad")).output).toContain("not installed");
  });

  it("starts Archicad over its bridge with lane and agent from the descriptor, and finds the running program on its JSON API", async () => {
    const seen: Record<string, string>[] = [];
    const mcp = async (env: Record<string, string>): Promise<HostMcpClient> => {
      seen.push(env);
      return { listTools: async () => ({ tools: [TOOL] }), callTool: async () => ({ content: [{ type: "text", text: "ok" }] }) };
    };
    const root = appData({ archicad: fake("archicad", "1.2.0") });
    const servers = hostAppServers({ appData: root, mcp });
    const ac = servers.archicad!;
    expect(ac.adapter.transport.kind).toBe("mcp");
    await ac.start();
    expect(ac.listTools().map((t) => t.name)).toContain("query");
    expect(seen[0]).toMatchObject({ [HOST_DESCRIPTORS.archicad.mcp.laneEnv]: "person" });

    const asked: string[] = [];
    const fetchFake = (async (url: string) => {
      asked.push(url);
      if (!url.endsWith(":19723")) throw new Error("closed");
      return new Response(JSON.stringify({ succeeded: true, result: { version: 28, buildNumber: 4000 } }));
    }) as unknown as typeof fetch;
    const apps = new HostApps({ appData: root, platform: "win32", scan: async () => [], fetch: fetchFake });
    const s = await apps.statusOf("archicad");
    expect(s).toMatchObject({ installed: { version: "1.2.0" }, running: [{ port: 19723, hostVersion: "Archicad 28 (build 4000)", supported: true }] });
    expect(asked.every((u) => u.startsWith("http://127.0.0.1:"))).toBe(true);
    expect((await apps.check("archicad")).output).toContain("Archicad answering on port 19723");
  });

  it("does not look for running windows when asked not to, and on another system than Windows", async () => {
    const root = appData({ sketchup: fake("sketchup", "1.4.0") });
    let scans = 0;
    const apps = new HostApps({ appData: root, platform: "win32", scan: async () => (scans++, []) });
    expect((await apps.statusOf("sketchup", { probe: false })).probed).toBe(false);
    expect(scans).toBe(0);
    const mac = new HostApps({ appData: undefined, platform: "darwin", scan: async () => (scans++, []) });
    expect((await mac.statusOf("tekla")).windowsOnly).toBe(true);
    expect(scans).toBe(0);
  });
});
