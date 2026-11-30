/**
 * Remote agents over A2A 1.0 (docs/architecture.md 5.1, 5.2): card fetch, add and turn on,
 * SendMessage, SendStreamingMessage (SSE), CancelTask, the key header, contexts per chat,
 * errors, the masker and the run guards. Against a fake A2A server on 127.0.0.1.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GUARDS, a2aKeyRef, type A2aCardTest, type AgentDescriptor, type BusEvent, type MessageCreatedPayload, type RunFailedPayload, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { A2aAgentStore, chatContext, takeA2aSecrets } from "../src/agents/a2a.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { fakeCard, startFakeA2a, type FakeA2a, type FakeA2aOptions } from "./fakeA2a.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let core: Core | undefined;
let fake: FakeA2a | undefined;
afterEach(async () => {
  await core?.close();
  await fake?.close();
  core = undefined;
  fake = undefined;
});

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
        return (m as { result: unknown }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

async function boot(o: FakeA2aOptions = {}, secrets?: Record<string, string>) {
  fake = await startFakeA2a(o);
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents: new AgentRegistry(), tools: new ToolHost(), ...(secrets ? { secrets: { get: (n: string) => secrets[n] } } : {}) });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  const conv = (await ui.call("conversation.create", {})) as { id: string };
  return { c: core, ui, conv, fake };
}

async function until<T>(f: () => T | undefined, ms = 15_000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const v = f();
    if (v) return v;
    await sleep(10);
  }
  throw new Error("timed out waiting");
}
const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
const said = (c: Core, runId: string) => c.store.runEvents(runId).filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text);

/** Adds the fake agent and turns it on (accepting the notice). */
async function addAndTurnOn(ui: ReturnType<typeof connect>, f: FakeA2a, extra: Record<string, unknown> = {}) {
  const d = (await ui.call("agents.saveA2a", { url: f.url, ...extra })) as AgentDescriptor;
  return (await ui.call("agents.setEnabled", { id: d.id, enabled: true, acceptNotice: true })) as AgentDescriptor;
}
async function send(ui: ReturnType<typeof connect>, conversationId: string, text: string, agentId: string) {
  return ((await ui.call("chat.send", { conversationId, text, agentId })) as { runId: string }).runId;
}

describe("A2A remote agents", () => {
  it("Test fetches the card at the well-known place and summarises it; no key, no message", async () => {
    const { ui, fake: f } = await boot({ streaming: true, auth: "bearer" });
    const t = (await ui.call("agents.testA2a", { url: `${f.url}/some/page` })) as A2aCardTest;
    expect(t).toMatchObject({
      ok: true,
      cardUrl: `${f.url}/.well-known/agent-card.json`,
      endpoint: { url: f.rpcUrl, protocolVersion: "1.0" },
      where: "this-pc",
      card: { name: "Fake Spec Checker", version: "2.1.0", provider: "Fake Office", streaming: true, authRequired: true, skills: [{ id: "spec-check", name: "Spec check", tags: ["spec", "bim"] }] },
    });
    expect(t.card!.authSchemes).toEqual([{ name: "bearer", kind: "bearer", usable: true }]);
    expect(f.requests).toEqual([]);
    expect(f.cardRequests[0]!.authorization).toBeUndefined();
    // The CLI token cannot test, add or remove remote agents.
    const cli = connect(core!.port, "cli-token");
    await cli.open;
    await expect(cli.call("agents.testA2a", { url: f.url })).rejects.toThrow(/forbidden/);
    await expect(cli.call("agents.saveA2a", { url: f.url })).rejects.toThrow(/forbidden/);
  });

  it("reports cards it cannot use in plain words", async () => {
    const { ui, fake: f } = await boot({ card: () => ({ name: "Old", url: "http://x/a2a", protocolVersion: "0.3.0", capabilities: {}, skills: [] }) });
    expect(((await ui.call("agents.testA2a", { url: f.url })) as A2aCardTest).error).toMatch(/older A2A 0\.3\.0 format/);
    await fake!.close();
    fake = await startFakeA2a({ card: (b) => ({ ...fakeCard(b), supportedInterfaces: [{ url: `${b}/grpc`, protocolBinding: "GRPC", protocolVersion: "1.0" }] }) });
    expect(((await ui.call("agents.testA2a", { url: fake.url })) as A2aCardTest).error).toMatch(/offers GRPC 1\.0.*JSONRPC only/);
    await fake.close();
    fake = await startFakeA2a({ cardPath: "/agents/checker.json" });
    expect(((await ui.call("agents.testA2a", { url: fake.url })) as A2aCardTest).error).toMatch(/HTTP 404: no agent card there/);
    // A URL ending in .json is the card itself.
    expect(((await ui.call("agents.testA2a", { url: `${fake.url}/agents/checker.json` })) as A2aCardTest).ok).toBe(true);
    expect(((await ui.call("agents.testA2a", { url: "ftp://x" })) as A2aCardTest).error).toMatch(/Only http/);
    await expect(ui.call("agents.saveA2a", { url: "http://127.0.0.1:1" })).rejects.toThrow(/Could not reach/);
  });

  it("is added off, turns on only with its notice, and is not offered to other agents by default", async () => {
    const { ui, fake: f } = await boot();
    const d = (await ui.call("agents.saveA2a", { url: f.url, name: "Checker" })) as AgentDescriptor;
    expect(d).toMatchObject({ kind: "remote", name: "Checker", status: "unavailable", enabled: false, delegatable: false, caps: { tools: false, choosesModel: false, images: false } });
    expect(d.id).toMatch(/^a2a-checker-[0-9a-f]{4}$/);
    expect(d.notice).toContain(new URL(f.url).host);
    expect(d.notice).toMatch(/sent to that host/);
    expect(d.remote).toMatchObject({ url: f.rpcUrl, where: "this-pc", streaming: false, auth: "none", keySet: false, keyRef: a2aKeyRef(d.id) });
    await expect(ui.call("agents.setEnabled", { id: d.id, enabled: true })).rejects.toThrow(/notice/);
    const on = (await ui.call("agents.setEnabled", { id: d.id, enabled: true, acceptNotice: true })) as AgentDescriptor;
    expect(on.status).toBe("ready");
    // Adding fetched the card again (the user's action) and sent no message.
    expect(f.cardRequests.length).toBe(1);
    expect(f.requests).toEqual([]);
    expect(await ui.call("agents.removeA2a", { id: d.id })).toEqual({ ok: true });
    expect(((await ui.call("agents.list")) as AgentDescriptor[]).some((a) => a.id === d.id)).toBe(false);
  });

  it("SendMessage: answers, keeps the A2A context per chat, sends the chat so far once, A2A-Version on every call", async () => {
    const { c, ui, conv, fake: f } = await boot();
    const a = await addAndTurnOn(ui, f);
    // An earlier turn with the built-in agent: the remote agent gets it as context on its first message.
    const n = ((await ui.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "the lobby is on level 2" })) as { runId: string }).runId;
    await until(() => ended(c, n));
    const r = await send(ui, conv.id, "check the doors", a.id);
    expect((await until(() => ended(c, r))).type).toBe("run.finished");
    expect(said(c, r)).toEqual(["Echo: check the doors\n\n(I got the chat so far.)"]);
    const first = f.requests[0]!;
    expect(first.method).toBe("SendMessage");
    expect(first.headers["a2a-version"]).toBe("1.0");
    const msg = first.params.message as { role: string; messageId: string; contextId?: string; parts: { text: string }[] };
    expect(msg).toMatchObject({ role: "ROLE_USER" });
    expect(msg.contextId).toBeUndefined();
    expect(msg.parts[0]!.text).toMatch(/Earlier messages of this chat[\s\S]*the lobby is on level 2/);
    expect(msg.parts.at(-1)!.text).toBe("check the doors");

    const r2 = await send(ui, conv.id, "and the windows", a.id);
    await until(() => ended(c, r2));
    expect(said(c, r2)).toEqual(["Echo: and the windows"]);
    const second = f.requests[1]!.params.message as { contextId?: string; taskId?: string; parts: unknown[] };
    expect(second.contextId).toBe("ctx-1");
    expect(second.taskId).toBeUndefined();
    expect(second.parts).toHaveLength(1);

    // A direct Message answer (no task).
    const r3 = await send(ui, conv.id, "direct please", a.id);
    await until(() => ended(c, r3));
    expect(said(c, r3)).toEqual(["Direct: direct please"]);
  });

  it("input required: the question is the answer and the follow-up continues the same task", async () => {
    const { c, ui, conv, fake: f } = await boot();
    const a = await addAndTurnOn(ui, f);
    const r = await send(ui, conv.id, "ask me", a.id);
    expect((await until(() => ended(c, r))).type).toBe("run.finished");
    expect(said(c, r)).toEqual(["Which level?"]);
    const r2 = await send(ui, conv.id, "3", a.id);
    await until(() => ended(c, r2));
    expect(said(c, r2)).toEqual(["Checked level 3."]);
    const follow = f.requests[1]!.params.message as { taskId?: string; contextId?: string };
    expect(follow).toMatchObject({ taskId: "task-2", contextId: "ctx-1" });
  });

  it("a task that is still working is asked for until it ends (GetTask)", async () => {
    const { c, ui, conv, fake: f } = await boot();
    const a = await addAndTurnOn(ui, f);
    const r = await send(ui, conv.id, "slow one", a.id);
    expect((await until(() => ended(c, r))).type).toBe("run.finished");
    expect(said(c, r)).toEqual(["Slow answer."]);
    expect(f.requests.map((q) => q.method)).toEqual(["SendMessage", "GetTask", "GetTask", "GetTask"]);
  });

  it("SendStreamingMessage: streams artifact text and progress over SSE", async () => {
    const { c, ui, conv, fake: f } = await boot({ streaming: true });
    const a = await addAndTurnOn(ui, f);
    await ui.call("events.subscribe", { conversationId: conv.id });
    const r = await send(ui, conv.id, "stream the answer", a.id);
    expect((await until(() => ended(c, r))).type).toBe("run.finished");
    expect(said(c, r)).toEqual(["Echo: stream the answer"]);
    expect(f.requests[0]!.method).toBe("SendStreamingMessage");
    expect(f.requests[0]!.headers.accept).toBe("text/event-stream");
    const events = () => ui.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    // The socket may still be delivering the run's events.
    await until(() => events().some((e) => e.type === "run.finished") || undefined);
    const evs = events();
    expect(evs.filter((e) => e.type === "message.delta").map((e) => (e.payload as { text: string }).text)).toEqual(["Echo: ", "stream ", "the ", "answer"]);
    expect(evs.filter((e) => e.type === "reasoning.delta").map((e) => (e.payload as { text: string }).text)).toEqual(["Reading the sheets\n"]);
    // Input required over a stream works the same way.
    const q = await send(ui, conv.id, "ask again", a.id);
    await until(() => ended(c, q));
    expect(said(c, q)).toEqual(["Which level?"]);
  });

  it("Stop cancels the remote task (CancelTask) and the run ends cancelled", async () => {
    const { c, ui, conv, fake: f } = await boot({ streaming: true });
    const a = await addAndTurnOn(ui, f);
    const r = await send(ui, conv.id, "slow work", a.id);
    await until(() => (c.store.runEvents(r).length && f.requests.length ? true : undefined));
    await sleep(100);
    await ui.call("run.cancel", { runId: r });
    expect((await until(() => ended(c, r))).type).toBe("run.cancelled");
    await until(() => f.requests.find((q) => q.method === "CancelTask"));
    expect(f.requests.find((q) => q.method === "CancelTask")!.params).toEqual({ id: "task-2" });
  });

  it("the idle guard stops a stream that goes quiet", async () => {
    const { c, ui, conv, fake: f } = await boot({ streaming: true });
    await ui.call("guards.set", { settings: { ...DEFAULT_GUARDS, idleFirstMs: 300, idleNextMs: 300 } });
    const a = await addAndTurnOn(ui, f);
    const r = await send(ui, conv.id, "slow quiet", a.id);
    const end = await until(() => ended(c, r));
    expect(end.type).toBe("run.failed");
    expect((end.payload as RunFailedPayload).code).toBe("stream_idle");
    await until(() => f.requests.find((q) => q.method === "CancelTask"));
  });

  it("maps failed, rejected, auth required and JSON-RPC errors to run.failed codes", async () => {
    const { c, ui, conv, fake: f } = await boot();
    const a = await addAndTurnOn(ui, f);
    const fail = async (text: string) => {
      const r = await send(ui, conv.id, text, a.id);
      const end = await until(() => ended(c, r));
      expect(end.type).toBe("run.failed");
      return { failed: end.payload as RunFailedPayload, said: said(c, r) };
    };
    expect(await fail("fail now")).toMatchObject({ failed: { code: "agent_error", message: expect.stringContaining("No access to the model") }, said: ["No access to the model"] });
    expect((await fail("reject it")).failed).toMatchObject({ code: "refusal", message: expect.stringContaining("Not my job") });
    expect((await fail("rpcerror")).failed).toMatchObject({ code: "agent_error", message: expect.stringContaining("ContentTypeNotSupportedError") });
    expect((await fail("auth please")).failed).toMatchObject({ code: "auth_required", message: expect.stringContaining("Sign in to the drawing store") });
    // Auth required is an interrupted state: the next message continues the same task.
    const r = await send(ui, conv.id, "signed in now", a.id);
    await until(() => ended(c, r));
    expect(said(c, r)).toEqual(["Checked level signed in now."]);
    expect((f.requests.at(-1)!.params.message as { taskId?: string }).taskId).toBe("task-4");
  });

  it("sends the key only to the endpoint, as a bearer or API key header; a wrong key is auth_required; the key is masked", async () => {
    const { c, ui, conv, fake: f } = await boot({ auth: "bearer" });
    const noKey = (await ui.call("agents.saveA2a", { url: f.url, auth: { kind: "bearer" } })) as AgentDescriptor;
    expect(noKey.detail).toBe("turned off");
    const on = (await ui.call("agents.setEnabled", { id: noKey.id, enabled: true, acceptNotice: true })) as AgentDescriptor;
    expect(on).toMatchObject({ status: "unavailable", detail: "its key is not set" });
    await expect(ui.call("agents.saveA2a", { url: f.url, apiKey: "x" })).rejects.toThrow(/Choose how the key is sent/);

    let d = (await ui.call("agents.setA2aKey", { id: noKey.id, apiKey: "wrong-key-000" })) as AgentDescriptor;
    expect(d).toMatchObject({ status: "ready", remote: { keySet: true, keyFrom: "session" } });
    const bad = await send(ui, conv.id, "hello", noKey.id);
    expect(((await until(() => ended(c, bad))).payload as RunFailedPayload)).toMatchObject({ code: "auth_required", message: expect.stringMatching(/HTTP 401/) });

    d = (await ui.call("agents.setA2aKey", { id: noKey.id, apiKey: "secret-token-123" })) as AgentDescriptor;
    const r = await send(ui, conv.id, "echo key", noKey.id);
    expect((await until(() => ended(c, r))).type).toBe("run.finished");
    // The agent echoed the key: the stored answer has it masked.
    expect(said(c, r)).toEqual(["You sent Bearer ••••"]);
    expect(JSON.stringify(c.store.events(conv.id, 0))).not.toContain("secret-token-123");
    expect(f.requests.at(-1)!.headers.authorization).toBe("Bearer secret-token-123");
    expect(f.cardRequests.every((h) => !h.authorization)).toBe(true);
    expect(JSON.stringify(await ui.call("agents.list"))).not.toContain("secret-token-123");
  });

  it("an API key header from the keychain (Shell secrets)", async () => {
    // The id is random: the key is put under the descriptor's key name, as the Shell would at start.
    const keys: Record<string, string> = {};
    const { c, ui, conv } = await boot({ auth: "apiKey" }, keys);
    const d = (await ui.call("agents.saveA2a", { url: fake!.url, auth: { kind: "apiKey", header: "X-API-Key" } })) as AgentDescriptor;
    keys[d.remote!.keyRef] = "secret-token-123";
    const on = (await ui.call("agents.setEnabled", { id: d.id, enabled: true, acceptNotice: true })) as AgentDescriptor;
    expect(on).toMatchObject({ status: "ready", remote: { auth: "apiKey", keySet: true, keyFrom: "env" } });
    const r = await send(ui, conv.id, "echo key", d.id);
    await until(() => ended(c, r));
    expect(said(c, r)).toEqual(["You sent ••••"]);
    expect(fake!.requests[0]!.headers["x-api-key"]).toBe("secret-token-123");
  });
});

describe("A2A store and secrets", () => {
  it("keeps agents and contexts in a2a-agents.json, never a key", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-a2a-")), "a2a-agents.json");
    const s = new A2aAgentStore(file);
    s.add({
      id: "a2a-x-0001", name: "X", type: "a2a", cardUrl: "http://127.0.0.1:1/.well-known/agent-card.json", endpoint: { url: "http://127.0.0.1:1/rpc", protocolVersion: "1.0" },
      auth: { kind: "bearer" }, enabled: false, timeoutMs: 60_000,
      card: { name: "X", description: "", version: "1", streaming: false, pushNotifications: false, skills: [], inputModes: [], outputModes: [], authSchemes: [], authRequired: false, requiredExtensions: [], signed: false },
    });
    s.setContext("a2a-x-0001", "conv1", { contextId: "ctx-9", taskId: "t-1" });
    const again = new A2aAgentStore(file);
    expect(again.all().map((a) => a.id)).toEqual(["a2a-x-0001"]);
    expect(again.context("a2a-x-0001", "conv1")).toMatchObject({ contextId: "ctx-9", taskId: "t-1" });
    again.remove("a2a-x-0001");
    expect(new A2aAgentStore(file).context("a2a-x-0001", "conv1")).toBeUndefined();
    expect(readFileSync(file, "utf8")).not.toMatch(/key/i);
  });

  it("takes T3_A2A_KEY_* out of the environment children inherit", () => {
    const env: NodeJS.ProcessEnv = { T3_A2A_KEY_X_0001: "k-123456789", PATH: "/bin" };
    const s = takeA2aSecrets(env);
    expect(env).toEqual({ PATH: "/bin" });
    expect(s.get("T3_A2A_KEY_X_0001")).toBe("k-123456789");
  });

  it("chat context: last user and assistant texts, without the message being sent", () => {
    const history = () => [
      { role: "system" as const, parts: [{ type: "text" as const, text: "project secret instructions" }] },
      { role: "user" as const, parts: [{ type: "text" as const, text: "a" }] },
      { role: "assistant" as const, parts: [{ type: "text" as const, text: "b" }] },
      { role: "user" as const, parts: [{ type: "text" as const, text: "now" }] },
    ];
    expect(chatContext({ history }, "now")).toBe("User: a\n\nAssistant: b");
  });
});
