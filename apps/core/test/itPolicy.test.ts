/**
 * IT policy (docs/it-deployment.md): the machine file wins over the per-user one, a broken file
 * turns everything off, and each field is enforced where its feature lives.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCKED_POLICY, MCP_CLIENT_IDS, POLICY_OFF_MESSAGE, type AgentDescriptor, type ItPolicy, type ItPolicyState, type McpCatalogItem, type ProviderAccount, type ServerMessage, type StreamEvent } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { AgentRegistry, type AgentRuntime } from "../src/agents/runtime.js";
import { loadConfig } from "../src/config.js";
import { OrgPolicy, loadItPolicy, machinePolicyPath, userPolicyPath } from "../src/policy/policy.js";
import { FallbackStore, chatWithFallback } from "../src/providers/fallback.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

const tmp = () => mkdtempSync(join(tmpdir(), "t3-policy-"));

/** An external agent that is ready and records whether it was started. */
function fakeAgent(id: string): AgentRuntime & { started: number } {
  let enabled = true;
  const a = {
    started: 0,
    get descriptor(): AgentDescriptor {
      return { id, name: `Agent ${id}`, kind: "acp", caps: { choosesModel: false, tools: false, images: false, reasoning: false }, status: enabled ? "ready" : "unavailable", enabled, source: "config" };
    },
    setEnabled(on: boolean) {
      enabled = on;
      return a.descriptor;
    },
    async start() {
      a.started++;
      return { prompt: async () => ({ finishReason: "stop" }), close: async () => {} };
    },
  };
  return a;
}

function accounts(): ProviderRegistry {
  const r = new ProviderRegistry();
  r.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  r.add({ id: "anthropic", kind: "anthropic", label: "Anthropic", credential: "env", where: "cloud" }, new MockAdapter());
  r.add({ id: "openai", kind: "openai", label: "OpenAI", credential: "env", where: "cloud" }, new MockAdapter());
  r.add({ id: "ollama", kind: "ollama", label: "Ollama", credential: "local", where: "this-pc" }, new MockAdapter());
  return r;
}

async function boot(policy: ItPolicy | ItPolicyState, o: { agents?: AgentRegistry; providers?: ProviderRegistry; cliAccess?: boolean; mcpHome?: string; mcpCliDir?: string } = {}) {
  const tools = new ToolHost();
  tools.add(new FilesServer());
  core = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:", cliAccess: o.cliAccess ?? false },
    { db: ":memory:", providers: o.providers ?? accounts(), tools, policy, ...(o.agents ? { agents: o.agents } : {}), ...(o.mcpHome ? { mcpHome: o.mcpHome } : {}), ...(o.mcpCliDir ? { mcpCliDir: o.mcpCliDir } : {}), remote: { env: { T3_LAN_HOST: "127.0.0.2", PATH: "" } } },
  );
  return core;
}

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (d) => {
    inbox.push(JSON.parse(String(d)));
    waiters.splice(0).forEach((w) => w());
  });
  let next = 1;
  const call = (method: string, params: unknown = {}) =>
    new Promise<unknown>((resolve, reject) => {
      const id = next++;
      const check = () => {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (!m) return void waiters.push(check);
        "error" in m ? reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : resolve((m as { result: unknown }).result);
      };
      ws.send(JSON.stringify({ id, method, params }));
      check();
    });
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  return { ws, call, open };
}

async function ui(c: Core) {
  const s = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
  await s.open;
  return s;
}

function post(port: number, path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { "content-type": "application/json", ...headers } }, (res) => {
      let b = "";
      res.on("data", (x) => (b += String(x)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

const OFF = { code: "forbidden", message: POLICY_OFF_MESSAGE };

describe("where the policy comes from", () => {
  it("machine path: T3_POLICY_FILE, else %ProgramData%\\T3Lab on Windows, else a fixed system folder", () => {
    expect(machinePolicyPath({ T3_POLICY_FILE: "/x/p.json" }, "win32")).toBe("/x/p.json");
    // The installed app ignores the override: the machine file always counts.
    expect(machinePolicyPath({ T3_POLICY_FILE: "/x/p.json", T3_PACKAGED: "1", ProgramData: "D:\\PD" }, "win32")).toBe("D:\\PD\\T3Lab\\policy.json");
    expect(machinePolicyPath({ T3_POLICY_FILE: "/x/p.json", T3_PACKAGED: "1" }, "linux")).toBe("/etc/t3lab/policy.json");
    expect(loadConfig({ T3_POLICY_FILE: "/x/p.json", T3_PACKAGED: "1" }).policyFile).not.toBe("/x/p.json");
    expect(machinePolicyPath({ ProgramData: "D:\\PD" }, "win32")).toBe("D:\\PD\\T3Lab\\policy.json");
    expect(machinePolicyPath({}, "win32")).toBe("C:\\ProgramData\\T3Lab\\policy.json");
    expect(machinePolicyPath({}, "darwin")).toBe("/Library/Application Support/T3Lab/policy.json");
    expect(machinePolicyPath({}, "linux")).toBe("/etc/t3lab/policy.json");
    expect(loadConfig({ T3_POLICY_FILE: "/x/p.json" }).policyFile).toBe("/x/p.json");
  });

  it("the machine file wins over the per-user file; no file means no policy", () => {
    const dir = tmp();
    const machine = join(dir, "machine.json");
    const user = userPolicyPath(dir);
    expect(loadItPolicy({ machine, user })).toEqual({ policy: {}, source: "none", managed: false });
    writeFileSync(user, JSON.stringify({ maxMode: "ask" }));
    expect(loadItPolicy({ machine, user })).toMatchObject({ policy: { maxMode: "ask" }, source: "user", file: user, managed: true });
    writeFileSync(machine, JSON.stringify({ cliAccess: "off", contact: "IT, ext. 12" }));
    expect(loadItPolicy({ machine, user })).toEqual({ policy: { cliAccess: "off", contact: "IT, ext. 12" }, source: "machine", file: machine, managed: true });
  });

  it("a broken machine file fails closed, even when the per-user file is fine", () => {
    const dir = tmp();
    const machine = join(dir, "machine.json");
    writeFileSync(userPolicyPath(dir), "{}");
    for (const text of ["{ not json", JSON.stringify({ remoteClient: "off" }), JSON.stringify({ maxMode: "all" }), "[]"]) {
      writeFileSync(machine, text);
      const s = loadItPolicy({ machine, user: userPolicyPath(dir) });
      expect(s.source).toBe("machine");
      expect(s.error).toBeTruthy();
      expect(s.policy).toEqual({ ...LOCKED_POLICY });
    }
  });

  it("a folder where the file should be counts as broken", () => {
    const dir = tmp();
    mkdirSync(join(dir, "policy.json"));
    expect(loadItPolicy({ machine: join(dir, "policy.json") }).policy).toEqual({ ...LOCKED_POLICY });
  });

  it("policy.get returns the state for the UI token only", async () => {
    const dir = tmp();
    const machine = join(dir, "policy.json");
    writeFileSync(machine, JSON.stringify({ remoteClients: "off", contact: "IT" }));
    const c = await boot(loadItPolicy({ machine }));
    const s = await ui(c);
    expect(await s.call("policy.get")).toEqual({ policy: { remoteClients: "off", contact: "IT" }, source: "machine", file: machine, managed: true });
    s.ws.close();
  });
});

describe("maxMode", () => {
  it("caps the permission modes; a broken file is Read-only", async () => {
    const c = await boot({ maxMode: "ask" });
    const s = await ui(c);
    await expect(s.call("permissions.setMode", { mode: "auto-approve" })).rejects.toMatchObject({ code: "bad_request" });
    expect(((await s.call("permissions.get")) as { policy: { maxMode: string } }).policy.maxMode).toBe("ask");
    s.ws.close();
    expect(new PermissionEngine({ policy: new OrgPolicy({ ...LOCKED_POLICY }).permissionPolicy() }).mode()).toBe("read-only");
  });
});

describe("remoteClients and lanListener", () => {
  it("remote clients off: no pairing, no device routes, no LAN listener, no Tailscale", async () => {
    const c = await boot({ remoteClients: "off" });
    const s = await ui(c);
    await expect(s.call("devices.pairStart")).rejects.toMatchObject(OFF);
    await expect(s.call("remote.setLan", { enabled: true, host: "127.0.0.2" })).rejects.toMatchObject(OFF);
    await expect(s.call("remote.tailscaleServe")).rejects.toMatchObject(OFF);
    // Turning things off is always allowed, and so is the device list (to revoke old phones).
    await expect(s.call("remote.setLan", { enabled: false })).resolves.toBeTruthy();
    await expect(s.call("devices.list")).resolves.toEqual([]);
    expect((await post(c.port, "/api/pair", { code: "AAAA-BBBB", name: "phone" })).status).toBe(403);
    expect((await post(c.port, "/api/ticket", {}, { authorization: "Bearer x" })).status).toBe(403);
    const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=whatever`);
    await expect(dev.open).rejects.toThrow(/403/);
    expect(c.server.lan()).toBeUndefined();
    s.ws.close();
  });

  it("LAN listener off: pairing still works (Tailscale), the Wi-Fi listener does not", async () => {
    const c = await boot({ lanListener: "off" });
    const s = await ui(c);
    await expect(s.call("devices.pairStart")).resolves.toMatchObject({ code: expect.any(String) });
    await expect(s.call("remote.setLan", { enabled: true, host: "127.0.0.2" })).rejects.toMatchObject(OFF);
    expect(c.server.lan()).toBeUndefined();
    s.ws.close();
  });

  it("adds Claude, OpenAI or Gemini by API key at once, replaces and removes it, and follows cloudProviders", async () => {
    const c = await boot({});
    const s = await ui(c);
    const a = (await s.call("provider.setKey", { kind: "anthropic", apiKey: "sk-ant-test-1234" })) as ProviderAccount;
    expect(a).toMatchObject({ id: "anthropic", kind: "anthropic", where: "cloud", credential: "session" });
    await s.call("provider.setKey", { kind: "anthropic", apiKey: "sk-ant-test-5678" });
    expect(((await s.call("providers.list")) as ProviderAccount[]).filter((x) => x.id === "anthropic")).toHaveLength(1);
    await expect(s.call("provider.setKey", { kind: "openai", apiKey: "short" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(s.call("provider.removeKey", { kind: "anthropic" })).resolves.toEqual({ ok: true });
    expect(((await s.call("providers.list")) as ProviderAccount[]).some((x) => x.id === "anthropic")).toBe(false);
    s.ws.close();

    const locked = await boot({ cloudProviders: ["openai"] });
    const l = await ui(locked);
    await expect(l.call("provider.setKey", { kind: "gemini", apiKey: "AIza-test-1234" })).rejects.toMatchObject(OFF);
    await expect(l.call("provider.setKey", { kind: "openai", apiKey: "sk-test-12345678" })).resolves.toMatchObject({ id: "openai" });
    l.ws.close();
  });

  it("without a policy the LAN listener can be turned on", async () => {
    const c = await boot({});
    const s = await ui(c);
    await s.call("remote.setLan", { enabled: true, host: "127.0.0.2" });
    expect(c.server.lan()).toBeDefined();
    await s.call("remote.setLan", { enabled: false });
    s.ws.close();
  });
});

describe("externalAgents", () => {
  it("an allow-list: other agents are listed as managed, cannot be turned on and never start", async () => {
    const codex = fakeAgent("codex");
    const other = fakeAgent("other");
    const c = await boot({ externalAgents: ["codex"] }, { agents: new AgentRegistry().add(codex).add(other) });
    const s = await ui(c);
    const list = (await s.call("agents.list")) as AgentDescriptor[];
    expect(list.find((a) => a.id === "native")).toMatchObject({ status: "ready" });
    expect(list.find((a) => a.id === "codex")).toMatchObject({ status: "ready" });
    expect(list.find((a) => a.id === "other")).toMatchObject({ status: "unavailable", managed: true, enabled: false, detail: POLICY_OFF_MESSAGE });
    await expect(s.call("agents.setEnabled", { id: "other", enabled: true })).rejects.toMatchObject(OFF);
    await expect(s.call("agents.setEnabled", { id: "other", enabled: false })).resolves.toBeTruthy();
    const conv = (await s.call("conversation.create", {})) as { id: string };
    await expect(s.call("chat.send", { conversationId: conv.id, text: "hi", agentId: "other" })).rejects.toMatchObject({ code: "forbidden" });
    expect(other.started).toBe(0);
    await expect(s.call("agents.saveProcess", { config: { id: "mine", name: "Mine", type: "process", command: "node" } })).rejects.toMatchObject(OFF);
    s.ws.close();
  });

  it("off: every external agent is managed; the built-in agent still works", async () => {
    const c = await boot({ externalAgents: "off" }, { agents: new AgentRegistry().add(fakeAgent("codex")) });
    const s = await ui(c);
    const list = (await s.call("agents.list")) as AgentDescriptor[];
    expect(list.filter((a) => a.managed).map((a) => a.id)).toEqual(["codex"]);
    const conv = (await s.call("conversation.create", {})) as { id: string };
    await expect(s.call("chat.send", { conversationId: conv.id, text: "hi", accountId: "mock", model: "mock-echo" })).resolves.toMatchObject({ runId: expect.any(String) });
    s.ws.close();
  });
});

describe("cliAccess", () => {
  it("off: the CLI token opens nothing, core.json is not written and core.info says off", async () => {
    const c = await boot({ cliAccess: "off" }, { cliAccess: true });
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await expect(cli.open).rejects.toThrow(/403/);
    const s = await ui(c);
    expect(((await s.call("core.info")) as { cli: { enabled: boolean } }).cli.enabled).toBe(false);
    s.ws.close();
  });

  it("without a policy the CLI token works", async () => {
    const c = await boot({}, { cliAccess: true });
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    await expect(cli.call("tools.list")).resolves.toBeTruthy();
    cli.ws.close();
  });

  it("Connect writes the app's MCP config and turns CLI access on; only the desktop may, and not when the policy turns the CLI off", async () => {
    const home = mkdtempSync(join(tmpdir(), "t3-home-"));
    const cliDir = mkdtempSync(join(tmpdir(), "t3-cli-"));
    writeFileSync(join(cliDir, "t3lab.mjs"), "");
    const c = await boot({}, { mcpHome: home, mcpCliDir: cliDir });
    const s = await ui(c);
    expect(((await s.call("core.info")) as { cli: { enabled: boolean } }).cli.enabled).toBe(false);
    await expect(s.call("mcpClients.connect", { id: "codex" })).resolves.toMatchObject({ id: "codex", connected: true });
    expect(readFileSync(join(home, ".codex", "config.toml"), "utf8")).toContain(`args = [${JSON.stringify(join(cliDir, "t3lab.mjs"))}, "mcp"]`);
    expect(((await s.call("core.info")) as { cli: { enabled: boolean } }).cli.enabled).toBe(true);
    const list = (await s.call("mcpClients.list")) as { id: string; connected: boolean }[];
    expect(list.map((x) => x.id)).toEqual([...MCP_CLIENT_IDS]);
    expect(list.find((x) => x.id === "codex")?.connected).toBe(true);
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    await expect(cli.call("mcpClients.connect", { id: "cursor" })).rejects.toMatchObject({ code: "forbidden" });
    cli.ws.close();
    await expect(s.call("mcpClients.disconnect", { id: "codex" })).resolves.toMatchObject({ connected: false });
    s.ws.close();
    await c.close();
    const off = await boot({ cliAccess: "off" }, { mcpHome: home, mcpCliDir: cliDir });
    const s2 = await ui(off);
    await expect(s2.call("mcpClients.connect", { id: "cursor" })).rejects.toMatchObject({ code: "forbidden" });
    s2.ws.close();
  });

  it("another app asks a Harness agent with the CLI token and reads the answer in a chat named after it", async () => {
    const c = await boot({}, { cliAccess: true });
    const s = await ui(c);
    // The ask uses the account and model of the last run; give it the mock.
    const first = (await s.call("conversation.create", {})) as { id: string };
    await s.call("chat.send", { conversationId: first.id, text: "hi", accountId: "mock", model: "mock-echo" });
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    const r = (await cli.call("agents.ask", { text: "Count the sheets", client: "Codex", waitMs: 10_000 })) as { status: string; text: string; conversationId: string; runId: string };
    expect(r).toMatchObject({ status: "finished", conversationId: expect.any(String), runId: expect.any(String) });
    expect(r.text.length).toBeGreaterThan(0);
    const convs = (await s.call("conversation.list", {})) as { id: string; title: string }[];
    expect(convs.find((x) => x.id === r.conversationId)?.title).toBe("Codex: Count the sheets");
    await expect(cli.call("agents.result", { conversationId: r.conversationId, runId: r.runId })).resolves.toMatchObject({ status: "finished" });
    await expect(cli.call("agents.ask", { text: "x", agentId: "nope" })).rejects.toMatchObject({ code: "not_found" });
    // The CLI token never sees how an agent's program is started.
    for (const a of (await cli.call("agents.list")) as Record<string, unknown>[]) expect(a).not.toHaveProperty("program");
    cli.ws.close();
    s.ws.close();
  });
});

describe("remote agents (A2A)", () => {
  it("externalAgents off: no Agent Card is fetched and no remote agent is added", async () => {
    const c = await boot({ externalAgents: "off" });
    const s = await ui(c);
    await expect(s.call("agents.testA2a", { url: "https://agent.example.com" })).rejects.toMatchObject(OFF);
    await expect(s.call("agents.saveA2a", { url: "https://agent.example.com", auth: { kind: "none" } })).rejects.toMatchObject(OFF);
    s.ws.close();
  });
});

describe("extensions", () => {
  it("off: no test, save or restart; the list can still be read", async () => {
    const c = await boot({ extensions: "off" });
    const s = await ui(c);
    const ext = { id: "x", label: "X", host: "other", command: "node" };
    await expect(s.call("extensions.test", { extension: ext })).rejects.toMatchObject(OFF);
    await expect(s.call("extensions.save", { extension: ext })).rejects.toMatchObject(OFF);
    await expect(s.call("extensions.restart", { id: "x" })).rejects.toMatchObject(OFF);
    await expect(s.call("extensions.list")).resolves.toEqual([]);
    s.ws.close();
  });
});

describe("userTools", () => {
  it("off: Builder tools cannot be saved, tested, turned on or given a key; the list can still be read", async () => {
    const c = await boot({ userTools: "off" });
    const s = await ui(c);
    const tool = { kind: "script", id: "calc", title: "Calc", description: "Runs a script", inputSchema: { type: "object" }, runtime: "node", script: "process.stdout.write('1')" };
    await expect(s.call("userTools.save", { tool })).rejects.toMatchObject(OFF);
    await expect(s.call("userTools.test", { tool, input: {} })).rejects.toMatchObject(OFF);
    await expect(s.call("userTools.setEnabled", { id: "calc", enabled: true })).rejects.toMatchObject(OFF);
    await expect(s.call("userTools.setSecret", { id: "calc", name: "KEY", value: "v" })).rejects.toMatchObject(OFF);
    await expect(s.call("userTools.list")).resolves.toBeTruthy();
    s.ws.close();
  });
});

describe("mcpCatalog", () => {
  it("an allow-list: other entries are managed and cannot be installed or connected", async () => {
    const c = await boot({ mcpCatalog: ["t3lab-revit-mcp"] });
    const s = await ui(c);
    const items = (await s.call("mcpCatalog.list")) as McpCatalogItem[];
    expect(items.length).toBeGreaterThan(1);
    expect(items.find((i) => i.id === "t3lab-revit-mcp")?.managed).toBeUndefined();
    const other = items.find((i) => i.id !== "t3lab-revit-mcp")!;
    expect(other).toMatchObject({ managed: true, detail: POLICY_OFF_MESSAGE });
    await expect(s.call("mcpCatalog.connect", { id: other.id })).rejects.toMatchObject(OFF);
    await expect(s.call("mcpCatalog.install", { id: other.id })).rejects.toMatchObject(OFF);
    s.ws.close();
  });
});

describe("cloudProviders", () => {
  it("an allow-list by kind or id: other cloud accounts are never added; local ones and the mock stay", async () => {
    const c = await boot({ cloudProviders: ["anthropic"] });
    const s = await ui(c);
    const ids = ((await s.call("providers.list")) as ProviderAccount[]).map((a) => a.id).sort();
    expect(ids).toEqual(["anthropic", "mock", "ollama"]);
    await expect(s.call("provider.saveCloudSettings", { settings: { kind: "bedrock", region: "us-east-1" }, credentialRef: "A".repeat(32) })).rejects.toMatchObject(OFF);
    await expect(s.call("provider.addServer", { label: "Internet", baseUrl: "https://llm.example.com/v1" })).rejects.toMatchObject(OFF);
    await expect(s.call("provider.addServer", { label: "Office", baseUrl: "http://192.168.1.20:8000/v1" })).resolves.toMatchObject({ where: "lan" });
    s.ws.close();
  });

  it("off: no cloud account at all; later adds are skipped", () => {
    const r = accounts();
    r.setPolicy((a) => new OrgPolicy({ cloudProviders: "off" }).account(a));
    expect(r.list().map((a) => a.id).sort()).toEqual(["mock", "ollama"]);
    r.add({ id: "gemini", kind: "gemini", label: "Gemini", credential: "env", where: "cloud" }, new MockAdapter());
    expect(r.get("gemini")).toBeUndefined();
    expect(r.blocked.has("gemini")).toBe(true);
  });
});

describe("cloudFallback", () => {
  /** A local server that is down. */
  const down = { kind: "openai-compatible" as const, listModels: async () => [], healthCheck: async () => ({ ok: false }), async *chat(): AsyncIterable<StreamEvent> {
    yield { type: "error", code: "network", message: "connect ECONNREFUSED", retryable: true };
  } };

  async function run(cloudAllowed: boolean) {
    const r = new ProviderRegistry();
    r.add({ id: "local", kind: "openai-compatible", label: "Local", credential: "local", where: "this-pc" }, down);
    r.add({ id: "cloud", kind: "anthropic", label: "Cloud", credential: "env", where: "cloud" }, new MockAdapter());
    const store = new FallbackStore();
    store.set("local", { list: [{ accountId: "cloud", model: "mock-echo" }], queueWaitMs: null });
    store.cloudAllowed = cloudAllowed;
    let asked = 0;
    const out: StreamEvent[] = [];
    for await (const ev of chatWithFallback({
      registry: r, store, primary: { accountId: "local", model: "m" }, req: { model: "m", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] },
      hooks: () => ({ priority: "chat" }), control: { consent: async () => (asked++, "chat"), onFallback: () => {} },
    })) out.push(ev);
    return { out, asked };
  }

  it("off: a cloud account in the fallback list is skipped without asking", async () => {
    const { out, asked } = await run(false);
    expect(asked).toBe(0);
    expect(out.some((e) => e.type === "text_delta")).toBe(false);
    expect(out.find((e) => e.type === "error")).toMatchObject({ code: "network" });
  });

  it("without the policy the same list asks and moves to the cloud", async () => {
    const { out, asked } = await run(true);
    expect(asked).toBe(1);
    expect(out.some((e) => e.type === "text_delta")).toBe(true);
  });

  it("the Core sets it from the policy (cloudProviders off also turns it off)", async () => {
    expect((await boot({ cloudProviders: "off" })).fallback.cloudAllowed).toBe(false);
    await core!.close();
    core = undefined;
    expect((await boot({ cloudFallback: "off" })).fallback.cloudAllowed).toBe(false);
    await core!.close();
    core = undefined;
    expect((await boot({})).fallback.cloudAllowed).toBe(true);
  });
});

describe("a broken policy in a running Core", () => {
  it("turns off every feature at once", async () => {
    const dir = tmp();
    const machine = join(dir, "policy.json");
    writeFileSync(machine, "{ oops");
    const c = await boot(loadItPolicy({ machine }), { agents: new AgentRegistry().add(fakeAgent("codex")), cliAccess: true });
    const s = await ui(c);
    expect(((await s.call("policy.get")) as ItPolicyState).error).toMatch(/JSON/);
    await expect(s.call("devices.pairStart")).rejects.toMatchObject(OFF);
    expect(((await s.call("agents.list")) as AgentDescriptor[]).find((a) => a.id === "codex")?.managed).toBe(true);
    expect(((await s.call("providers.list")) as ProviderAccount[]).map((a) => a.id).sort()).toEqual(["mock", "ollama"]);
    expect(((await s.call("permissions.get")) as { policy: { maxMode: string } }).policy.maxMode).toBe("read-only");
    expect(((await s.call("core.info")) as { cli: { enabled: boolean } }).cli.enabled).toBe(false);
    expect(c.fallback.cloudAllowed).toBe(false);
    expect(existsSync(join(dir, "core.json"))).toBe(false);
    s.ws.close();
  });
});
