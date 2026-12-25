import type { MessageCreatedPayload, McpCatalogItem, ServerMessage } from "@t3lab/protocol";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AcpAgent } from "../src/agents/acp.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, toAcpMcp, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { McpCatalog, catalogPlatform, findOnPath } from "../src/tools/mcpCatalog.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const demo = fileURLToPath(new URL("./fixtures/demo-mcp-server.mjs", import.meta.url));
const fakeAcp = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));

/** A fake "python.exe": records its arguments, then runs the demo MCP server instead of the bridge. */
function fakePython(file: string): string {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `#!/bin/sh\necho "$@" > "${file}.args"\nexec "${process.execPath}" "${demo}"\n`);
  chmodSync(file, 0o755);
  return file;
}

/** A fake %APPDATA% tree; parts are added per test. */
function fakePc() {
  const root = mkdtempSync(join(tmpdir(), "t3-catalog-"));
  const appData = join(root, "AppData", "Roaming");
  const bin = join(root, "bin");
  mkdirSync(appData, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const revitBridge = join(appData, "T3LabRevit", "bridge.py");
  const cadBridge = join(appData, "T3LabCAD", "bridge.py");
  const put = (file: string) => {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "# bridge\n");
    return file;
  };
  return { root, appData, bin, revitBridge, cadBridge, put, env: { APPDATA: appData, PATH: bin } as NodeJS.ProcessEnv, file: join(root, "data", "mcp-catalog.json") };
}

const byId = (items: McpCatalogItem[], id: string) => items.find((i) => i.id === id)!;

const hosts: ToolHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.stopAll()));
});
function host() {
  const h = new ToolHost();
  hosts.push(h);
  return h;
}

describe("MCP catalogue detection (passive)", () => {
  it("lists the T3Lab servers as Windows only on other systems", async () => {
    const pc = fakePc();
    pc.put(pc.revitBridge);
    const c = new McpCatalog({ tools: host(), file: null, env: pc.env, platform: "linux" });
    const items = c.list().filter((i) => i.runtime === "bridge");
    expect(items.map((i) => [i.id, i.state, i.detail])).toEqual([
      ["t3lab-revit-mcp", "unsupported", "Windows only"],
      ["t3lab-autocad", "unsupported", "Windows only"],
      ["t3lab-sketchup", "unsupported", "Windows only"],
      ["t3lab-archicad", "unsupported", "Windows only"],
      ["t3lab-tekla", "unsupported", "Windows only"],
      ["t3lab-lite", "unsupported", "Windows only"],
    ]);
    expect(items[0]).toMatchObject({ publisher: "T3Lab", repoUrl: expect.stringContaining("github.com/thanhtranarch/"), installCommand: expect.stringContaining("install.ps1") });
    await expect(c.connect("t3lab-revit-mcp")).rejects.toThrow(/Windows only/);
  });

  it("shows not installed until the bridge and a Python are found", () => {
    const pc = fakePc();
    const c = new McpCatalog({ tools: host(), file: null, env: pc.env, platform: "win32" });
    expect(byId(c.list(), "t3lab-revit-mcp")).toMatchObject({ state: "not-installed", bridgePath: pc.revitBridge, detail: expect.stringMatching(/Bridge not found/) });
    pc.put(pc.revitBridge);
    expect(byId(c.list(), "t3lab-revit-mcp")).toMatchObject({ state: "not-installed", detail: expect.stringMatching(/no Python/) });
    const embedded = fakePython(join(pc.appData, "T3LabRevit", "python", "python.exe"));
    expect(byId(c.list(), "t3lab-revit-mcp")).toMatchObject({ state: "ready", python: embedded, toolCount: 0 });
    // AutoCAD has no Python of its own: it uses the Revit add-in's private one when there is one, else py -3 from PATH.
    pc.put(pc.cadBridge);
    expect(byId(c.list(), "t3lab-autocad")).toMatchObject({ state: "ready", python: embedded });
    const alone = fakePc();
    const c2 = new McpCatalog({ tools: host(), file: null, env: alone.env, platform: "win32" });
    alone.put(alone.cadBridge);
    expect(byId(c2.list(), "t3lab-autocad").state).toBe("not-installed");
    fakePython(join(alone.bin, "py.exe"));
    expect(byId(c2.list(), "t3lab-autocad")).toMatchObject({ state: "ready", python: `${join(alone.bin, "py.exe")} -3` });
  });

  it("prefers the embedded Python for Revit and puts Store aliases last on PATH", () => {
    const pc = fakePc();
    const alias = join(pc.root, "Microsoft", "WindowsApps");
    fakePython(join(alias, "python.exe"));
    fakePython(join(pc.bin, "python.exe"));
    const env = { PATH: [alias, pc.bin].join(delimiter) };
    expect(findOnPath("python", env, "win32")).toBe(join(pc.bin, "python.exe"));
    expect(findOnPath("python", { PATH: alias }, "win32")).toBe(join(alias, "python.exe"));
    expect(findOnPath("python3", env, "win32")).toBeUndefined();
  });

  it("honours T3_MCP_CATALOG_PLATFORM only when running from source", () => {
    expect(catalogPlatform({ T3_MCP_CATALOG_PLATFORM: "win32" }, "linux", true)).toBe("win32");
    expect(catalogPlatform({ T3_MCP_CATALOG_PLATFORM: "win32" }, "linux", false)).toBe("linux");
    expect(catalogPlatform({}, "linux", true)).toBe("linux");
  });
});

// Skipped on Windows: the fake python is a #!/bin/sh stub that records its arguments (-I <bridge>) and starts the demo server.
// Windows cannot spawn a shell script, Node refuses .cmd files without a shell, and `node -I` is not a node option,
// so no executable stand-in exists without compiling one. The code under test is platform independent (it runs with
// platform "win32" on any OS), so these tests run on Linux and macOS.
describe.skipIf(process.platform === "win32")("MCP catalogue connect", () => {
  function readyPc() {
    const pc = fakePc();
    pc.put(pc.revitBridge);
    const python = fakePython(join(pc.appData, "T3LabRevit", "python", "python.exe"));
    return { ...pc, python };
  }

  it("connects at once with risk from readOnlyHint, saves the choice, and disconnects", async () => {
    const pc = readyPc();
    const tools = host();
    const c = new McpCatalog({ tools, file: pc.file, env: pc.env, platform: "win32" });
    const item = await c.connect("t3lab-revit-mcp");
    expect(item).toMatchObject({ state: "connected", toolCount: 2, readTools: 1 });
    expect(readFileSync(`${pc.python}.args`, "utf8").trim()).toBe(`-I ${pc.revitBridge}`);
    const risk = Object.fromEntries(tools.list().filter((t) => t.server === "t3lab-revit-mcp").map((t) => [t.name, t.risk]));
    expect(risk).toEqual({ get_value: "read", set_value: "write" });
    expect(tools.serverInfo().find((s) => s.id === "t3lab-revit-mcp")).toMatchObject({ kind: "mcp-stdio", status: "ready", label: "T3Lab Revit MCP" });
    expect(JSON.parse(readFileSync(pc.file, "utf8"))).toEqual({ connected: [{ id: "t3lab-revit-mcp" }] });
    expect(c.agentServers()).toEqual([{ id: "t3lab-revit-mcp", label: "T3Lab Revit MCP", command: pc.python, args: ["-I", pc.revitBridge] }]);

    const off = await c.disconnect("t3lab-revit-mcp");
    expect(off).toMatchObject({ state: "ready", toolCount: 0 });
    expect(tools.list().some((t) => t.server === "t3lab-revit-mcp")).toBe(false);
    expect(JSON.parse(readFileSync(pc.file, "utf8"))).toEqual({ connected: [] });
    expect(c.agentServers()).toEqual([]);
  }, 20_000);

  it("starts saved servers on the next start", async () => {
    const pc = readyPc();
    await new McpCatalog({ tools: host(), file: pc.file, env: pc.env, platform: "win32" }).connect("t3lab-revit-mcp");
    const tools = host();
    const next = new McpCatalog({ tools, file: pc.file, env: pc.env, platform: "win32" });
    next.load();
    next.addSaved();
    await tools.startAll();
    expect(byId(next.list(), "t3lab-revit-mcp")).toMatchObject({ state: "connected", toolCount: 2 });
  }, 20_000);

  it("shows an error when a saved server's bridge is gone", () => {
    const pc = fakePc();
    mkdirSync(join(pc.file, ".."), { recursive: true });
    writeFileSync(pc.file, JSON.stringify({ connected: [{ id: "t3lab-revit-mcp" }] }));
    const c = new McpCatalog({ tools: host(), file: pc.file, env: pc.env, platform: "win32" });
    c.load();
    c.addSaved();
    expect(byId(c.list(), "t3lab-revit-mcp")).toMatchObject({ state: "error", detail: expect.stringMatching(/not found/) });
  });

  it("accepts a bridge path chosen by the user and refuses a missing one", async () => {
    const pc = fakePc();
    fakePython(join(pc.bin, "py.exe"));
    const elsewhere = pc.put(join(pc.root, "tools", "cad-bridge.py"));
    const c = new McpCatalog({ tools: host(), file: pc.file, env: pc.env, platform: "win32" });
    await expect(c.connect("t3lab-autocad")).rejects.toThrow(/Bridge not found/);
    await expect(c.connect("t3lab-autocad", "relative/bridge.py")).rejects.toThrow(/No bridge file/);
    const item = await c.connect("t3lab-autocad", elsewhere);
    expect(item).toMatchObject({ state: "connected", bridgePath: elsewhere, customBridge: true, python: `${join(pc.bin, "py.exe")} -3` });
    expect(readFileSync(`${join(pc.bin, "py.exe")}.args`, "utf8").trim()).toBe(`-3 -I ${elsewhere}`);
    expect(JSON.parse(readFileSync(pc.file, "utf8"))).toEqual({ connected: [{ id: "t3lab-autocad", bridgePath: elsewhere }] });
  }, 20_000);

  it("leaves a server from mcp.json alone", async () => {
    const pc = readyPc();
    const c = new McpCatalog({ tools: host(), file: null, env: pc.env, platform: "win32", mcpJsonIds: () => ["t3lab-revit-mcp"] });
    expect(byId(c.list(), "t3lab-revit-mcp")).toMatchObject({ fromMcpJson: true, state: "error" });
    await expect(c.connect("t3lab-revit-mcp")).rejects.toThrow(/mcp.json already/);
    await expect(c.disconnect("t3lab-revit-mcp")).rejects.toThrow(/mcp.json/);
  });

  it("does not save a server that fails to start", async () => {
    const pc = fakePc();
    pc.put(pc.revitBridge);
    const broken = join(pc.appData, "T3LabRevit", "python", "python.exe");
    mkdirSync(join(broken, ".."), { recursive: true });
    writeFileSync(broken, "#!/bin/sh\nexit 3\n");
    chmodSync(broken, 0o755);
    const tools = host();
    const c = new McpCatalog({ tools, file: pc.file, env: pc.env, platform: "win32" });
    expect(await c.connect("t3lab-revit-mcp")).toMatchObject({ state: "error", detail: expect.stringMatching(/Did not start/) });
    expect(tools.has("t3lab-revit-mcp")).toBe(false);
    expect(byId(c.list(), "t3lab-revit-mcp").state).toBe("ready");
  }, 20_000);

  it("hands connected servers to external agents in session/new", async () => {
    const pc = readyPc();
    const c = new McpCatalog({ tools: host(), file: null, env: pc.env, platform: "win32" });
    await c.connect("t3lab-revit-mcp");
    const store = new Store(openDatabase(":memory:"));
    const agent = new AcpAgent({ id: "fake", name: "Fake ACP", command: process.execPath, args: [fakeAcp], env: {}, enabled: true }, { clientVersion: "t", mcpServers: () => toAcpMcp([{ id: "pdf", command: "uvx", args: ["pdf-mcp"] }, ...c.agentServers()]) });
    const runner = new Runner(store, new EventBus(store), new ProviderRegistry(), undefined, new PermissionEngine(), { agents: new AgentRegistry().add(agent) });
    try {
      const project = store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-cat-acp-")));
      const conv = store.createConversation("C", project.id);
      await runner.send({ conversationId: conv.id, agentId: "fake", text: "what do you have" }).done;
      const msg = store.events(conv.id).filter((e) => e.type === "message.created").at(-1)!.payload as MessageCreatedPayload;
      expect(JSON.parse(msg.text).mcp).toEqual(["pdf", "t3lab-revit-mcp"]);
    } finally {
      await runner.closeSessions();
    }
  }, 20_000);
});

// Skipped on Windows: the fake python is a #!/bin/sh stub that records its arguments (-I <bridge>) and starts the demo server.
// Windows cannot spawn a shell script, Node refuses .cmd files without a shell, and `node -I` is not a node option,
// so no executable stand-in exists without compiling one. The code under test is platform independent (it runs with
// platform "win32" on any OS), so these tests run on Linux and macOS.
describe.skipIf(process.platform === "win32")("MCP catalogue RPCs", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  function client(port: number, token: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    const inbox: ServerMessage[] = [];
    const waiters: (() => void)[] = [];
    ws.on("message", (d) => {
      inbox.push(JSON.parse(String(d)));
      waiters.splice(0).forEach((w) => w());
    });
    let next = 1;
    const call = <T = unknown>(method: string, params: unknown = {}) =>
      new Promise<T>((resolve, reject) => {
        const id = next++;
        const check = () => {
          const m = inbox.find((x) => "id" in x && x.id === id);
          if (!m) return void waiters.push(check);
          "error" in m ? reject(new Error(`${m.error.code}: ${m.error.message}`)) : resolve((m as { result: T }).result);
        };
        ws.send(JSON.stringify({ id, method, params }));
        check();
      });
    const open = new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    return { ws, call, open };
  }

  it("lists, connects and disconnects for the UI token; the CLI token is refused", async () => {
    const pc = fakePc();
    pc.put(pc.revitBridge);
    fakePython(join(pc.appData, "T3LabRevit", "python", "python.exe"));
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers: new ProviderRegistry(), tools: new ToolHost(), catalog: { env: pc.env, platform: "win32", file: pc.file } });
    const ui = client(core.port, "ui-token");
    const cli = client(core.port, "cli-token");
    await Promise.all([ui.open, cli.open]);
    try {
      for (const m of ["mcpCatalog.list", "mcpCatalog.connect", "mcpCatalog.disconnect"]) {
        await expect(cli.call(m, { id: "t3lab-revit-mcp" })).rejects.toThrow(/forbidden/);
      }
      const list = await ui.call<McpCatalogItem[]>("mcpCatalog.list");
      expect(list.filter((i) => i.runtime === "bridge").map((i) => [i.id, i.state])).toEqual([["t3lab-revit-mcp", "ready"], ["t3lab-autocad", "not-installed"], ["t3lab-sketchup", "not-installed"], ["t3lab-archicad", "not-installed"], ["t3lab-tekla", "not-installed"], ["t3lab-lite", "not-installed"]]);
      await expect(ui.call("mcpCatalog.connect", { id: "nope" })).rejects.toThrow(/not_found/);
      await expect(ui.call("mcpCatalog.connect", { id: "t3lab-autocad" })).rejects.toThrow(/bad_request: Bridge not found/);
      expect(await ui.call("mcpCatalog.connect", { id: "t3lab-revit-mcp" })).toMatchObject({ state: "connected", toolCount: 2 });
      // The CLI sees the new tools at once, with the same approvals.
      const tools = await cli.call<{ id: string; risk: string }[]>("tools.list");
      expect(tools.filter((t) => t.id.startsWith("t3lab-revit-mcp__"))).toEqual([
        expect.objectContaining({ id: "t3lab-revit-mcp__get_value", risk: "read" }),
        expect.objectContaining({ id: "t3lab-revit-mcp__set_value", risk: "write" }),
      ]);
      expect(await ui.call("mcpCatalog.disconnect", { id: "t3lab-revit-mcp" })).toMatchObject({ state: "ready", toolCount: 0 });
      expect((await ui.call<{ id: string }[]>("tools.servers")).some((s) => s.id === "t3lab-revit-mcp")).toBe(false);
    } finally {
      ui.ws.close();
      cli.ws.close();
    }
  }, 20_000);
});
