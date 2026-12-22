/**
 * The IT policy read again without a restart (docs/it-deployment.md section 5): the file watcher,
 * and every field's change from on to off and back in a running Core.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEVICE_CLOSED_CODE, LOCKED_POLICY, POLICY_OFF_MESSAGE, type AgentDescriptor, type ItPolicy, type ItPolicyState, type NetworkState, type ProviderAccount, type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core, type CoreOptions } from "../src/app.js";
import { AgentRegistry, type AgentRuntime } from "../src/agents/runtime.js";
import { loadConfig } from "../src/config.js";
import { OrgPolicy } from "../src/policy/policy.js";
import { PolicyWatcher } from "../src/policy/watch.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

const demo = fileURLToPath(new URL("./fixtures/demo-mcp-server.mjs", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "t3-reload-"));

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function waitFor(check: () => boolean | Promise<boolean>, what: string, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function accounts(): ProviderRegistry {
  const r = new ProviderRegistry();
  r.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  r.add({ id: "anthropic", kind: "anthropic", label: "Anthropic", credential: "env", where: "cloud" }, new MockAdapter());
  r.add({ id: "openai", kind: "openai", label: "OpenAI", credential: "env", where: "cloud" }, new MockAdapter());
  r.add({ id: "ollama", kind: "ollama", label: "Ollama", credential: "local", where: "this-pc" }, new MockAdapter());
  return r;
}

/** An external agent that counts its sessions. */
function fakeAgent(id: string) {
  const a = {
    started: 0,
    closed: 0,
    get descriptor(): AgentDescriptor {
      return { id, name: `Agent ${id}`, kind: "acp", caps: { choosesModel: false, tools: false, images: false, reasoning: false }, status: "ready", enabled: true, source: "config" };
    },
    setEnabled() {
      return a.descriptor;
    },
    async start() {
      a.started++;
      return { prompt: async () => ({ finishReason: "stop" as const }), close: async () => void a.closed++ };
    },
  };
  return a as typeof a & AgentRuntime;
}

async function boot(policy: ItPolicy, o: Partial<CoreOptions> & { cliAccess?: boolean; dataDir?: string } = {}) {
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const { cliAccess, dataDir, ...opts } = o;
  core = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: dataDir ?? ":memory:", cliAccess: cliAccess ?? false },
    { ...(dataDir ? {} : { db: ":memory:" as const }), providers: accounts(), tools, policy, remote: { env: { T3_LAN_HOST: "127.0.0.2", PATH: "" } }, ...opts },
  );
  return core;
}

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  let next = 1;
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 500; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) return "result" in m ? m.result : Promise.reject(rpcError(m as { error: { message: string; code: string } }));
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`no answer to ${method}`);
  };
  const closed = new Promise<number>((r) => ws.once("close", (code) => r(code)));
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("unexpected-response", (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  return { ws, inbox, call, open, closed };
}

async function ui(c: Core) {
  const s = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
  await s.open;
  return s;
}

function post(port: number, path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { "content-type": "application/json", ...headers } }, (res) => {
      let b = "";
      res.on("data", (x) => (b += String(x)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

const OFF = { code: "forbidden", message: POLICY_OFF_MESSAGE };
const rpcError = (m: { error: { message: string; code: string } }) => Object.assign(new Error(m.error.message), { code: m.error.code });

describe("the policy files are watched", () => {
  it("a new, changed, broken and removed file each give a new state (fs.watch)", async () => {
    const dir = tmp();
    const machine = join(dir, "policy.json");
    const seen: ItPolicyState[] = [];
    const w = new PolicyWatcher({ files: { machine, user: join(dir, "user", "policy.json") }, onChange: (s) => void seen.push(s), debounceMs: 30, pollMs: 40 }).start();
    try {
      writeFileSync(machine, JSON.stringify({ cliAccess: "off" }));
      await waitFor(() => seen.at(-1)?.policy.cliAccess === "off", "the new file");
      writeFileSync(machine, JSON.stringify({ cliAccess: "off", maxMode: "ask" }));
      await waitFor(() => seen.at(-1)?.policy.maxMode === "ask", "the change");
      writeFileSync(machine, "{ broken");
      await waitFor(() => !!seen.at(-1)?.error, "the broken file");
      expect(seen.at(-1)!.policy).toEqual({ ...LOCKED_POLICY });
      rmSync(machine);
      await waitFor(() => seen.at(-1)?.source === "none", "the removed file");
    } finally {
      w.close();
    }
  });

  it("the periodic check catches what fs.watch misses (some Windows shares), and several writes count once", async () => {
    const dir = tmp();
    const machine = join(dir, "policy.json");
    const seen: ItPolicyState[] = [];
    const w = new PolicyWatcher({ files: { machine }, onChange: (s) => void seen.push(s), debounceMs: 50, pollMs: 40, fsWatch: false }).start();
    try {
      for (const mode of ["read-only", "ask", "auto-writes"]) writeFileSync(machine, JSON.stringify({ maxMode: mode }));
      await waitFor(() => seen.at(-1)?.policy.maxMode === "auto", "the poll");
      await new Promise((r) => setTimeout(r, 200));
      expect(seen.length).toBe(1);
    } finally {
      w.close();
    }
  });

  it("a failing onChange does not stop later changes from being applied", async () => {
    const dir = tmp();
    const machine = join(dir, "policy.json");
    const seen: ItPolicyState[] = [];
    let fail = true;
    const w = new PolicyWatcher({
      files: { machine },
      onChange: (s) => {
        if (fail) {
          fail = false;
          throw new Error("apply failed once");
        }
        seen.push(s);
      },
      debounceMs: 20,
      pollMs: 40,
      fsWatch: false,
    }).start();
    try {
      writeFileSync(machine, JSON.stringify({ cliAccess: "off" }));
      // The first apply throws; the poll applies the same file again, and a later change still arrives.
      await waitFor(() => seen.at(-1)?.policy.cliAccess === "off", "the retry after a failed apply");
      writeFileSync(machine, JSON.stringify({ cliAccess: "off", maxMode: "ask" }));
      await waitFor(() => seen.at(-1)?.policy.maxMode === "ask", "a change after the failure");
    } finally {
      w.close();
    }
  });

  it("check() resolves when onChange throws, and the next check still runs", async () => {
    const dir = tmp();
    const machine = join(dir, "policy.json");
    writeFileSync(machine, JSON.stringify({}));
    let calls = 0;
    const w = new PolicyWatcher({ files: { machine }, onChange: () => { if (++calls === 1) throw new Error("boom"); }, pollMs: 0, fsWatch: false });
    await expect(w.check(true)).resolves.toBeUndefined();
    await w.check(true);
    expect(calls).toBe(2);
    w.close();
  });

  it("a policy that did not change runs nothing", async () => {
    const p = new OrgPolicy({ cliAccess: "off" });
    let runs = 0;
    p.onChange(() => void runs++);
    expect(await p.update({ cliAccess: "off" })).toEqual([]);
    expect(await p.update({ cliAccess: "off", maxMode: "ask" })).toEqual(["maxMode"]);
    expect(runs).toBe(1);
  });

  it("a running Core applies a changed file and fails closed on a broken one, then recovers", async () => {
    const dir = tmp();
    const machine = join(dir, "machine", "policy.json");
    mkdirSync(join(dir, "machine"));
    writeFileSync(machine, JSON.stringify({ cloudProviders: ["anthropic"] }));
    // No policy given: this Core reads the files and watches them.
    core = await startCore(
      { ...loadConfig({ T3_POLICY_FILE: machine }), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: join(dir, "data") },
      { providers: accounts(), tools: new ToolHost(), policyWatch: { debounceMs: 20, pollMs: 50 } },
    );
    const s = await ui(core);
    const ids = async () => ((await s.call("providers.list")) as ProviderAccount[]).map((a) => a.id).sort();
    expect(await ids()).toEqual(["anthropic", "mock", "ollama"]);
    writeFileSync(machine, "{ not json");
    await waitFor(async () => ((await s.call("policy.get")) as ItPolicyState).error !== undefined, "the broken file");
    expect(await ids()).toEqual(["mock", "ollama"]);
    expect(((await s.call("permissions.get")) as { policy: { maxMode?: string } }).policy.maxMode).toBe("read-only");
    await waitFor(() => s.inbox.some((m) => "type" in m && m.type === "policy" && !!m.state.error), "the policy push to the UI");
    writeFileSync(machine, JSON.stringify({}));
    await waitFor(async () => (await ids()).length === 4, "the fixed file");
    expect(((await s.call("policy.get")) as ItPolicyState).managed).toBe(false);
    s.ws.close();
  });
});

describe("each field, on → off and back, in a running Core", () => {
  it("pushes the new policy to the desktop UI", async () => {
    const c = await boot({});
    const s = await ui(c);
    await c.policy.update({ cliAccess: "off", contact: "IT, ext. 12" });
    await waitFor(() => s.inbox.some((m) => "type" in m && m.type === "policy"), "the push");
    const m = s.inbox.find((x): x is Extract<ServerMessage, { type: "policy" }> => "type" in x && x.type === "policy")!;
    expect(m.state).toMatchObject({ policy: { cliAccess: "off", contact: "IT, ext. 12" }, managed: true });
    s.ws.close();
  });

  it("maxMode: the cap applies at once and goes away again", async () => {
    const c = await boot({});
    const s = await ui(c);
    await s.call("permissions.setMode", { mode: "auto" });
    await c.policy.update({ maxMode: "read-only" });
    expect(((await s.call("permissions.get")) as { policy: { maxMode: string } }).policy.maxMode).toBe("read-only");
    await expect(s.call("permissions.setMode", { mode: "accept-edits" })).rejects.toMatchObject({ code: "bad_request" });
    await c.policy.update({});
    await expect(s.call("permissions.setMode", { mode: "auto" })).resolves.toBeTruthy();
    s.ws.close();
  });

  it("remoteClients: paired devices are cut and the LAN listener stops; allowed again, the listener comes back", async () => {
    const c = await boot({});
    const s = await ui(c);
    await s.call("remote.setLan", { enabled: true, host: "127.0.0.2" });
    expect(c.server.lan()).toBeDefined();
    const { code } = (await s.call("devices.pairStart")) as { code: string };
    const paired = JSON.parse((await post(c.port, "/api/pair", { code, name: "phone" })).body) as { token: string };
    const { ticket } = JSON.parse((await post(c.port, "/api/ticket", {}, { authorization: `Bearer ${paired.token}` })).body) as { ticket: string };
    const phone = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
    await phone.open;
    await c.policy.update({ remoteClients: "off" });
    expect(await phone.closed).toBe(DEVICE_CLOSED_CODE);
    expect(c.server.lan()).toBeUndefined();
    await expect(s.call("devices.pairStart")).rejects.toMatchObject(OFF);
    expect((await post(c.port, "/api/ticket", {}, { authorization: `Bearer ${paired.token}` })).status).toBe(403);
    // Allowed again: the user's LAN choice is back and the phone may connect again.
    await c.policy.update({});
    expect(c.server.lan()).toBeDefined();
    expect((await post(c.port, "/api/ticket", {}, { authorization: `Bearer ${paired.token}` })).status).toBe(200);
    // lanListener alone: the listener stops, pairing still works.
    await c.policy.update({ lanListener: "off" });
    expect(c.server.lan()).toBeUndefined();
    await expect(s.call("devices.pairStart")).resolves.toMatchObject({ code: expect.any(String) });
    await c.policy.update({});
    expect(c.server.lan()).toBeDefined();
    await s.call("remote.setLan", { enabled: false });
    s.ws.close();
  });

  it("externalAgents: running sessions of a blocked agent end and it shows as managed; allowed again, it runs", async () => {
    const codex = fakeAgent("codex");
    const c = await boot({}, { agents: new AgentRegistry().add(codex) });
    const s = await ui(c);
    const conv = (await s.call("conversation.create", {})) as { id: string };
    await s.call("chat.send", { conversationId: conv.id, text: "hi", agentId: "codex" });
    await waitFor(() => codex.started === 1, "the session");
    await c.policy.update({ externalAgents: "off" });
    expect(codex.closed).toBe(1);
    expect(((await s.call("agents.list")) as AgentDescriptor[]).find((a) => a.id === "codex")).toMatchObject({ managed: true, enabled: false });
    await expect(s.call("chat.send", { conversationId: conv.id, text: "again", agentId: "codex" })).rejects.toMatchObject({ code: "forbidden" });
    await c.policy.update({ externalAgents: ["codex"] });
    expect(((await s.call("agents.list")) as AgentDescriptor[]).find((a) => a.id === "codex")?.managed).toBeUndefined();
    await s.call("chat.send", { conversationId: conv.id, text: "again", agentId: "codex" });
    await waitFor(() => codex.started === 2, "a new session");
    s.ws.close();
  });

  it("cliAccess: core.json is removed and CLI connections cut; allowed again, core.json is back", async () => {
    const dir = tmp();
    const c = await boot({}, { dataDir: dir, cliAccess: true });
    const file = join(dir, "core.json");
    expect(existsSync(file)).toBe(true);
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    await c.policy.update({ cliAccess: "off" });
    expect(existsSync(file)).toBe(false);
    expect(await cli.closed).toBe(1008);
    await expect(connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`).open).rejects.toThrow(/403/);
    await c.policy.update({});
    expect(existsSync(file)).toBe(true);
    const again = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await again.open;
    again.ws.close();
  });

  it("cloudProviders and cloudFallback: accounts are dropped and come back", async () => {
    const c = await boot({});
    const s = await ui(c);
    const ids = async () => ((await s.call("providers.list")) as ProviderAccount[]).map((a) => a.id).sort();
    await c.policy.update({ cloudProviders: ["anthropic"] });
    expect(await ids()).toEqual(["anthropic", "mock", "ollama"]);
    expect(c.fallback.cloudAllowed).toBe(true);
    await c.policy.update({ cloudProviders: "off" });
    expect(await ids()).toEqual(["mock", "ollama"]);
    expect(c.fallback.cloudAllowed).toBe(false);
    await c.policy.update({ cloudFallback: "off" });
    expect(await ids()).toEqual(["anthropic", "mock", "ollama", "openai"]);
    expect(c.fallback.cloudAllowed).toBe(false);
    await c.policy.update({});
    expect(c.fallback.cloudAllowed).toBe(true);
    s.ws.close();
  });

  // Skipped on Windows: the fake python.exe is a #!/bin/sh stub (see mcpCatalog.test.ts); no spawnable stand-in exists there.
  it.skipIf(process.platform === "win32")("mcpCatalog: saved connections stop, and start again when allowed", async () => {
    const root = tmp();
    const appData = join(root, "AppData");
    const bridge = join(appData, "T3LabRevit", "bridge.py");
    const python = join(appData, "T3LabRevit", "python", "python.exe");
    mkdirSync(join(python, ".."), { recursive: true });
    writeFileSync(bridge, "# bridge\n");
    writeFileSync(python, `#!/bin/sh\nexec "${process.execPath}" "${demo}"\n`);
    chmodSync(python, 0o755);
    const file = join(root, "mcp-catalog.json");
    writeFileSync(file, JSON.stringify({ connected: [{ id: "t3lab-revit-mcp" }] }));
    const c = await boot({ mcpCatalog: "off" }, { catalog: { env: { APPDATA: appData, PATH: "" }, platform: "win32", file } });
    expect(c.tools.has("t3lab-revit-mcp")).toBe(false);
    await c.policy.update({});
    expect(c.tools.serverInfo().find((x) => x.id === "t3lab-revit-mcp")).toMatchObject({ status: "ready" });
    await c.policy.update({ mcpCatalog: ["t3lab-autocad"] });
    expect(c.tools.has("t3lab-revit-mcp")).toBe(false);
    await c.policy.update({ mcpCatalog: ["t3lab-revit-mcp"] });
    expect(c.tools.has("t3lab-revit-mcp")).toBe(true);
  });

  it("extensions: mcp.json and Extensions servers stop and start again from their files", async () => {
    const dir = tmp();
    const mcpJson = join(dir, "mcp.json");
    writeFileSync(mcpJson, JSON.stringify({ servers: [{ id: "from-json", command: process.execPath, args: [demo] }] }));
    // A real Core with its built-in tools (that is where mcp.json and Extensions live).
    core = await startCore(
      { ...loadConfig({ T3_DATA_DIR: dir, T3_MCP_CONFIG: mcpJson, T3_BRIDGE_PIPE: join(dir, "bridge.sock"), T3_POLICY_FILE: join(dir, "none.json") }), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token" },
      { providers: accounts(), policy: {} },
    );
    const c = core;
    const s = await ui(c);
    await s.call("extensions.save", { extension: { id: "my-ext", label: "Mine", host: "other", command: process.execPath, args: [demo], env: {}, headers: {}, readTools: [] } });
    expect(c.tools.serverInfo().filter((x) => ["from-json", "my-ext"].includes(x.id)).map((x) => x.status)).toEqual(["ready", "ready"]);
    await c.policy.update({ extensions: "off" });
    expect(c.tools.has("from-json") || c.tools.has("my-ext")).toBe(false);
    await expect(s.call("extensions.save", { extension: { id: "other", label: "X", host: "other", command: "node" } })).rejects.toMatchObject(OFF);
    await c.policy.update({});
    expect(c.tools.serverInfo().filter((x) => ["from-json", "my-ext"].includes(x.id)).map((x) => [x.id, x.status]).sort()).toEqual([["from-json", "ready"], ["my-ext", "ready"]]);
    expect(((await s.call("extensions.list")) as { id: string }[]).map((e) => e.id)).toEqual(["my-ext"]);
    s.ws.close();
  }, 30_000);

  it("userTools: Builder tools are no longer offered and come back", async () => {
    const c = await boot({}, { userTools: true });
    expect(c.tools.has("user")).toBe(true);
    await c.policy.update({ userTools: "off" });
    expect(c.tools.has("user")).toBe(false);
    await c.policy.update({});
    expect(c.tools.has("user")).toBe(true);
  });

  it("desktopControl: the tools go away and come back; the user's setting stays", async () => {
    const c = await boot({}, { desktopControl: { platform: "win32", helper: "helper.exe" } });
    c.desktopControl.set("live");
    const listed = () => c.tools.list().some((t) => t.server === "desktop_control");
    expect(listed()).toBe(true);
    await c.policy.update({ desktopControl: "off" });
    expect(listed()).toBe(false);
    expect(c.desktopControl.state()).toMatchObject({ mode: "live", unavailable: "policy" });
    await c.policy.update({});
    expect(listed()).toBe(true);
  });

  it("proxy: Settings → Network becomes managed and is the user's again", async () => {
    const c = await boot({});
    const s = await ui(c);
    await c.policy.update({ proxy: { mode: "manual", url: "http://svc:policy-secret@proxy.corp.example:3128" } });
    expect((await s.call("network.get")) as NetworkState).toMatchObject({ managed: true, effective: { source: "policy", proxy: "http://svc:••••@proxy.corp.example:3128" } });
    // The policy's password never reaches the UI, in policy.get or in the push.
    expect(JSON.stringify(await s.call("policy.get"))).not.toContain("policy-secret");
    await waitFor(() => s.inbox.some((m) => "type" in m && m.type === "policy"), "the push");
    expect(JSON.stringify(s.inbox)).not.toContain("policy-secret");
    expect(c.masker.mask("failed: policy-secret")).not.toContain("policy-secret");
    await expect(s.call("network.set", { settings: { mode: "system" } })).rejects.toMatchObject({ code: "forbidden" });
    await c.policy.update({});
    expect((await s.call("network.get")) as NetworkState).toMatchObject({ managed: false, effective: { source: "none" } });
    s.ws.close();
  });
});
