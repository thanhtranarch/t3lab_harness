import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEVICE_NEVER_METHODS, POLICY_OFF_MESSAGE, deviceMayCall, type AgentDescriptor, type MessageCreatedPayload, type ProviderAccount, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AcpAgent } from "../src/agents/acp.js";
import type { AcpAgentConfig } from "../src/agents/config.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { AgentStateStore } from "../src/agents/state.js";
import { CLI_METHODS } from "../src/api/server.js";
import { ConnSettingsRpcError, connSettingsRpc } from "../src/api/connSettingsRpc.js";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { CustomServers } from "../src/providers/servers.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const cfg = (over: Partial<AcpAgentConfig> = {}): AcpAgentConfig => ({ id: "fake", name: "Fake ACP", command: process.execPath, args: [fake], env: {}, enabled: true, ...over });
const tmp = () => mkdtempSync(join(tmpdir(), "t3-conn-"));

function registry(file?: string) {
  const r = new ProviderRegistry();
  r.add({ id: "mock", kind: "mock", label: "Offline mock", credential: "none" }, new MockAdapter());
  r.add({ id: "anthropic", kind: "anthropic", label: "Claude", credential: "keychain", where: "cloud" }, new MockAdapter());
  if (file) r.labels.load(file);
  return r;
}

const call = (d: { providers: ProviderRegistry; agents: AgentRegistry }, method: string, p: Record<string, unknown>) => connSettingsRpc(d, method, p);

describe("provider.rename", () => {
  it("renames an account, keeps the name after a reload, and resets it", () => {
    const file = join(tmp(), "account-names.json");
    const d = { providers: registry(file), agents: new AgentRegistry() };
    const renamed = call(d, "provider.rename", { accountId: "anthropic", label: "  Team key  " }) as ProviderAccount;
    expect(renamed).toMatchObject({ id: "anthropic", label: "Team key", kind: "anthropic" });
    expect(d.providers.list().find((a) => a.id === "anthropic")?.label).toBe("Team key");
    expect(d.providers.list().find((a) => a.id === "mock")?.label).toBe("Offline mock");
    // A new Core on the same data folder.
    const again = registry(file);
    expect(again.account("anthropic")?.label).toBe("Team key");
    // The name stays when the key is replaced (the account is removed and added again).
    const old = again.account("anthropic")!;
    again.remove("anthropic");
    again.add({ ...old, label: "Claude" }, new MockAdapter());
    expect(again.account("anthropic")?.label).toBe("Team key");
    // An empty name is the default again, also after a reload.
    expect((call({ providers: again, agents: d.agents }, "provider.rename", { accountId: "anthropic", label: "" }) as ProviderAccount).label).toBe("Claude");
    expect(registry(file).account("anthropic")?.label).toBe("Claude");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ names: {} });
  });

  it("refuses a name that is too long, an unknown account, and sets a broken file aside", () => {
    const d = { providers: registry(), agents: new AgentRegistry() };
    expect(() => call(d, "provider.rename", { accountId: "mock", label: "x".repeat(81) })).toThrow(/at most 80/);
    expect(() => call(d, "provider.rename", { accountId: "mock", label: "a\nb" })).toThrow(ConnSettingsRpcError);
    expect(() => call(d, "provider.rename", { accountId: "nope", label: "x" })).toThrow(expect.objectContaining({ code: "not_found" }));
    const file = join(tmp(), "account-names.json");
    writeFileSync(file, "{ not json");
    const r = registry(file);
    expect(r.labels.loadError).toMatch(/account-names\.json could not be read/);
    expect(r.account("mock")?.label).toBe("Offline mock");
  });

  it("forgets the name when a server you added is removed", () => {
    const r = registry(join(tmp(), "account-names.json"));
    const servers = new CustomServers(r, { get: () => undefined }, null);
    const added = servers.add({ label: "Office server", baseUrl: "http://127.0.0.1:11999/v1" });
    expect(call({ providers: r, agents: new AgentRegistry() }, "provider.rename", { accountId: added.id, label: "Rack" })).toMatchObject({ label: "Rack" });
    expect(servers.remove(added.id)).toBe(true);
    expect(r.labels.get(added.id)).toBeUndefined();
  });
});

describe("agents.setRuntime", () => {
  const setup = (state = new AgentStateStore()) => {
    const agent = new AcpAgent(cfg(), { clientVersion: "t", state, meta: { source: "config" } });
    return { state, agent, d: { providers: registry(), agents: new AgentRegistry().add(agent) } };
  };

  it("sets, returns and clears the program and variables; they survive a reload", () => {
    const file = join(tmp(), "agents-state.json");
    const { d } = setup(new AgentStateStore(file));
    const set = call(d, "agents.setRuntime", { id: "fake", program: "  /opt/tools/agent  ", env: { CODEX_HOME: "/data/codex", A_1: "x" } }) as AgentDescriptor;
    expect(set.runtime).toEqual({ program: "/opt/tools/agent", env: { CODEX_HOME: "/data/codex", A_1: "x" } });
    expect(setup(new AgentStateStore(file)).agent.descriptor.runtime).toEqual(set.runtime);
    // An empty call clears both.
    const cleared = call(d, "agents.setRuntime", { id: "fake" }) as AgentDescriptor;
    expect(cleared.runtime).toBeUndefined();
    expect(setup(new AgentStateStore(file)).agent.descriptor.runtime).toBeUndefined();
    // Variables only: no program.
    expect((call(d, "agents.setRuntime", { id: "fake", env: { A: "1" } }) as AgentDescriptor).runtime).toEqual({ env: { A: "1" } });
  });

  it("refuses PATH, NODE_OPTIONS, T3_ names, bad names, too many and too long, with a clear message", () => {
    const { d, state } = setup();
    for (const name of ["PATH", "NODE_OPTIONS", "T3_CORE_TOKEN"]) {
      expect(() => call(d, "agents.setRuntime", { id: "fake", env: { [name]: "x" } }), name).toThrow(new RegExp(`${name} cannot be set here`));
    }
    expect(() => call(d, "agents.setRuntime", { id: "fake", env: { "my-var": "x" } })).toThrow(/not a valid variable name/);
    expect(() => call(d, "agents.setRuntime", { id: "fake", env: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`V${i}`, "1"])) })).toThrow(/At most 20/);
    expect(() => call(d, "agents.setRuntime", { id: "fake", env: { A: "x".repeat(2001) } })).toThrow(/at most 2000/);
    expect(() => call(d, "agents.setRuntime", { id: "fake", program: "a\nb" })).toThrow(ConnSettingsRpcError);
    // Nothing was saved by a refused call, and the message never repeats a value.
    expect(state.runtime("fake")).toBeUndefined();
    try {
      call(d, "agents.setRuntime", { id: "fake", env: { PATH: "secret-value-123" } });
    } catch (e) {
      expect((e as Error).message).not.toContain("secret-value-123");
    }
  });

  it("is for external command agents only", () => {
    const { d } = setup();
    expect(() => call(d, "agents.setRuntime", { id: "nope", env: {} })).toThrow(expect.objectContaining({ code: "not_found" }));
    d.agents.add({ descriptor: { id: "proc", name: "Proc", kind: "process", caps: { choosesModel: false, tools: false, images: false, reasoning: false }, status: "ready" }, start: () => Promise.reject(new Error("no")) });
    expect(() => call(d, "agents.setRuntime", { id: "proc", env: {} })).toThrow(expect.objectContaining({ code: "bad_request" }));
  });

  it("starts the program the user chose, with the variables, and checks it the same way", async () => {
    const { agent, state } = setup();
    // The entry's own command does not exist: only the user's program path makes it start.
    const brokenState = new AgentStateStore();
    brokenState.set("fake", true, true);
    const broken = new AcpAgent(cfg({ command: "no-such-agent-xyz" }), { clientVersion: "t", state: brokenState, meta: { source: "config" } });
    expect(broken.descriptor).toMatchObject({ status: "unavailable", detail: "no-such-agent-xyz was not found" });
    const set = broken.setRuntime({ program: process.execPath, env: { FAKE_RUNTIME_VAR: "from-the-user" } });
    expect(set).toMatchObject({ status: "ready", program: process.execPath, runtime: { program: process.execPath } });
    expect(await broken.check()).toEqual({ program: process.execPath, version: process.version });
    const store = new Store(openDatabase(":memory:"));
    const runner = new Runner(store, new EventBus(store), new ProviderRegistry(), undefined, new PermissionEngine(), { agents: new AgentRegistry().add(broken) });
    try {
      const project = store.createProject("P", "", tmp());
      const conv = store.createConversation("C", project.id);
      await runner.send({ conversationId: conv.id, agentId: "fake", text: "runtime env" }).done;
      const said = store.events(conv.id).filter((e) => e.type === "message.created").map((e) => (e.payload as MessageCreatedPayload).text);
      expect(JSON.parse(said.at(-1)!)).toEqual({ var: "from-the-user" });
      // Clearing the settings goes back to the entry's own command.
      expect(broken.setRuntime(undefined)).toMatchObject({ status: "unavailable" });
    } finally {
      await runner.closeSessions();
    }
    expect(agent.descriptor.runtime).toBeUndefined();
    expect(state.runtime("fake")).toBeUndefined();
  }, 30_000);

  it.skipIf(process.platform === "win32")("the program found by --version gets the variables", async () => {
    const script = join(tmp(), "ver.sh");
    writeFileSync(script, '#!/bin/sh\necho "v-$FAKE_RUNTIME_VAR"\n');
    chmodSync(script, 0o755);
    const agent = new AcpAgent(cfg({ command: "no-such-agent-xyz" }), { clientVersion: "t", state: new AgentStateStore(), meta: { source: "config" } });
    agent.setRuntime({ program: script, env: { FAKE_RUNTIME_VAR: "42" } });
    expect(await agent.check()).toEqual({ program: script, version: "v-42" });
  });
});

describe("scopes", () => {
  it("both methods are UI only: refused to every paired device scope and not for the CLI token", () => {
    for (const m of ["provider.rename", "agents.setRuntime"] as const) {
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
      expect(deviceMayCall(["read", "approve", "send"], m), m).toBe(false);
      expect(CLI_METHODS.has(m), m).toBe(false);
    }
  });
});

describe("over the API", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  function connect(url: string) {
    const ws = new WebSocket(url);
    const inbox: ServerMessage[] = [];
    const waiters: (() => void)[] = [];
    ws.on("message", (d) => {
      inbox.push(JSON.parse(String(d)));
      waiters.splice(0).forEach((w) => w());
    });
    let next = 1;
    const send = (method: string, params: unknown = {}) =>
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
    return { ws, send, open: new Promise<void>((resolve, reject) => { ws.once("open", () => resolve()); ws.once("error", reject); }) };
  }

  it("the IT policy: an agent it does not allow cannot get a program or variables, and the state file stays as it was; clearing is allowed", async () => {
    const dir = tmp();
    const stateFile = join(dir, "agents-state.json");
    const state = new AgentStateStore(stateFile);
    state.setRuntime("fake", { env: { OLD_VAR: "1" } });
    const before = readFileSync(stateFile, "utf8");
    const agents = new AgentRegistry().add(new AcpAgent(cfg(), { clientVersion: "t", state, meta: { source: "config" } }));
    core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers: registry(), agents, policy: { externalAgents: ["other"] } });
    const ui = connect(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
    await ui.open;
    try {
      await expect(ui.send("agents.setRuntime", { id: "fake", program: "/opt/x" })).rejects.toMatchObject({ code: "forbidden", message: POLICY_OFF_MESSAGE });
      await expect(ui.send("agents.setRuntime", { id: "fake", env: { A: "1" } })).rejects.toMatchObject({ code: "forbidden", message: POLICY_OFF_MESSAGE });
      expect(readFileSync(stateFile, "utf8")).toBe(before);
      expect(await ui.send("agents.setRuntime", { id: "fake" })).toMatchObject({ id: "fake" });
      expect(state.runtime("fake")).toBeUndefined();
      expect(JSON.parse(readFileSync(stateFile, "utf8")).runtime).toEqual({});
    } finally {
      ui.ws.close();
    }
  }, 30_000);

  it("the desktop renames an account and sets an agent's runtime; the CLI token and its agents.list see neither", async () => {
    const providers = registry();
    const state = new AgentStateStore();
    const agents = new AgentRegistry().add(new AcpAgent(cfg(), { clientVersion: "t", state, meta: { source: "config" } }));
    core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents });
    const ui = connect(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
    const cli = connect(`ws://127.0.0.1:${core.port}/ws?token=cli-token`);
    await Promise.all([ui.open, cli.open]);
    try {
      expect(await ui.send("provider.rename", { accountId: "mock", label: "My mock" })).toMatchObject({ id: "mock", label: "My mock" });
      expect(((await ui.send("providers.list")) as ProviderAccount[]).find((a) => a.id === "mock")?.label).toBe("My mock");
      await expect(ui.send("provider.rename", { accountId: "mock", label: "x".repeat(81) })).rejects.toMatchObject({ code: "bad_request" });
      await expect(ui.send("agents.setRuntime", { id: "fake", env: { PATH: "x" } })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/PATH cannot be set here/) });
      expect(await ui.send("agents.setRuntime", { id: "fake", env: { MY_HOME: "/x" } })).toMatchObject({ id: "fake", runtime: { env: { MY_HOME: "/x" } } });
      expect(((await ui.send("agents.list")) as AgentDescriptor[]).find((a) => a.id === "fake")?.runtime).toEqual({ env: { MY_HOME: "/x" } });
      expect(((await cli.send("agents.list")) as AgentDescriptor[]).find((a) => a.id === "fake")).not.toHaveProperty("runtime");
      await expect(cli.send("agents.setRuntime", { id: "fake" })).rejects.toMatchObject({ code: "forbidden" });
      await expect(cli.send("provider.rename", { accountId: "mock", label: "x" })).rejects.toMatchObject({ code: "forbidden" });
    } finally {
      ui.ws.close();
      cli.ws.close();
    }
  }, 30_000);
});
