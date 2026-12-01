/**
 * Publishing Harness agents over A2A 1.0 (docs/architecture.md 9.8): the Agent Card, caller keys
 * (none, wrong, revoked), rate limit and running-task cap, SendMessage, SendStreamingMessage (SSE),
 * GetTask, CancelTask, the IT policy, approvals for writes, the audit, and the A2A client of
 * agents/a2a.ts talking to this server end to end.
 */
import { existsSync, mkdtempSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  A2A_WELL_KNOWN_PATH,
  parseAgentCard,
  pickInterface,
  type A2aAuditEntry,
  type A2aPublishStatus,
  type AgentDescriptor,
  type ItPolicy,
  type MessageCreatedPayload,
  type PermissionRequestedPayload,
  type PublishedAgent,
  type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cores: Core[] = [];
afterEach(async () => {
  for (const c of cores.splice(0)) await c.close();
});

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async <T = unknown>(method: string, params: unknown = {}): Promise<T> => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
        return (m as { result: T }).result;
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

async function until<T>(f: () => T | undefined | false, ms = 15_000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const v = f();
    if (v) return v;
    await sleep(10);
  }
  throw new Error("timed out waiting");
}

async function boot(o: { policy?: ItPolicy; chunkDelayMs?: number; root?: string } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter(o.chunkDelayMs ? { chunkDelayMs: o.chunkDelayMs } : {}));
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const c = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" },
    { db: ":memory:", providers, agents: new AgentRegistry(), tools, ...(o.policy ? { policy: o.policy } : {}), remote: { env: { PATH: "" } } },
  );
  cores.push(c);
  const ui = connect(c.port, "ui-token");
  await ui.open;
  return { c, ui, base: `http://127.0.0.1:${c.port}` };
}

const agent = (extra: Partial<PublishedAgent> = {}): PublishedAgent => ({ id: "spec-reader", agentId: "native", name: "Spec Reader", description: "Reads specs.", accountId: "mock", model: "mock-echo", mode: "read-only", enabled: true, ...extra });

/** Publishes the agent, turns publishing on and makes a key. */
async function publish(ui: ReturnType<typeof connect>, extra: Partial<PublishedAgent> = {}, key: Record<string, unknown> = {}) {
  await ui.call("a2aPublish.saveAgent", { agent: agent(extra) });
  await ui.call("a2aPublish.setEnabled", { enabled: true });
  return ui.call<{ key: string; caller: { id: string } }>("a2aPublish.createKey", { name: "Office laptop", ...key });
}

let rpcId = 0;
async function rpc(url: string, key: string | undefined, method: string, params: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "a2a-version": "1.0", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as { result?: Record<string, unknown>; error?: { code: number; message: string } } };
}
const userMsg = (text: string, extra: Record<string, unknown> = {}) => ({ message: { messageId: `m-${Math.random()}`, role: "ROLE_USER", parts: [{ text }], ...extra } });

describe("A2A publish", () => {
  it("is off by default: no card, no endpoint", async () => {
    const { ui, base } = await boot();
    const s = await ui.call<A2aPublishStatus>("a2aPublish.status");
    expect(s).toMatchObject({ settings: { enabled: false, agents: [] }, allowed: true, keys: [], running: 0 });
    expect(s.endpoints).toEqual([{ where: "this-pc", base }]);
    expect((await fetch(`${base}${A2A_WELL_KNOWN_PATH}`)).status).toBe(404);
    // Saved but the switch is off: still nothing.
    await ui.call("a2aPublish.saveAgent", { agent: agent() });
    expect((await fetch(`${base}/a2a/spec-reader/.well-known/agent-card.json`)).status).toBe(404);
    expect((await rpc(`${base}/a2a/spec-reader/rpc`, undefined, "SendMessage", userMsg("hi"))).status).toBe(404);
  });

  it("serves an A2A 1.0 Agent Card the client's parser accepts, with a bearer key scheme", async () => {
    const { ui, base } = await boot();
    await publish(ui);
    const res = await fetch(`${base}/a2a/spec-reader/.well-known/agent-card.json`);
    expect(res.status).toBe(200);
    const raw = await res.json();
    const card = parseAgentCard(raw);
    expect(card.ok).toBe(true);
    if (!card.ok) return;
    expect(card.card).toMatchObject({ name: "Spec Reader", capabilities: { streaming: true, pushNotifications: false }, securityRequirements: [{ schemes: { harnessKey: { list: [] } } }] });
    expect(card.card.description).toMatch(/Read-only/);
    const pick = pickInterface(card.card);
    expect(pick.ok && pick.value).toEqual({ url: `${base}/a2a/spec-reader/rpc`, protocolBinding: "JSONRPC", protocolVersion: "1.0" });
    // The root well-known place serves the first published agent; the card never names the model.
    expect(await (await fetch(`${base}${A2A_WELL_KNOWN_PATH}`)).json()).toEqual(raw);
    expect(JSON.stringify(raw)).not.toContain("mock-echo");
    // A Host that is not this listener's is refused (DNS rebinding).
    const status = await new Promise<number>((resolve, reject) => {
      http.get(`${base}${A2A_WELL_KNOWN_PATH}`, { headers: { host: "evil.example" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }).on("error", reject);
    });
    expect(status).toBe(421);
  });

  it("refuses calls without a key, with a wrong or revoked key, and every token of the app", async () => {
    const { ui, base, c } = await boot();
    const { key, caller } = await publish(ui);
    const url = `${base}/a2a/spec-reader/rpc`;
    const none = await rpc(url, undefined, "SendMessage", userMsg("hi"));
    expect(none.status).toBe(401);
    expect(none.body.error?.message).toMatch(/API key is needed/);
    expect((await rpc(url, "t3a_wrong", "SendMessage", userMsg("hi"))).status).toBe(401);
    expect((await rpc(url, "ui-token", "SendMessage", userMsg("hi"))).status).toBe(401);
    expect((await rpc(url, "cli-token", "SendMessage", userMsg("hi"))).status).toBe(401);
    // A browser page on another site cannot call it.
    expect((await rpc(url, key, "GetTask", { id: "x" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await rpc(url, key, "GetTask", { id: "x" })).body.error?.code).toBe(-32001);
    expect(await ui.call("a2aPublish.revokeKey", { id: caller.id })).toEqual({ ok: true });
    const revoked = await rpc(url, key, "GetTask", { id: "x" });
    expect(revoked.status).toBe(401);
    expect(revoked.body.error?.message).toMatch(/revoked/);
    const keys = (await ui.call<A2aPublishStatus>("a2aPublish.status")).keys;
    expect(keys[0]).toMatchObject({ name: "Office laptop", revokedAt: expect.any(String) });
    // The key is shown once: the status has its first characters only.
    expect(keys[0]!.prefix).toBe(`${key.slice(0, 10)}…`);
    expect(JSON.stringify(keys)).not.toContain(key);
    const audit = await ui.call<A2aAuditEntry[]>("a2aPublish.audit");
    expect(audit.filter((a) => a.method === "refused").length).toBeGreaterThanOrEqual(5);
    expect(audit.find((a) => a.outcome === "http 401" && a.address)).toBeTruthy();
    // The CLI token cannot manage publishing.
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("a2aPublish.status")).rejects.toThrow(/forbidden/);
    await expect(cli.call("a2aPublish.createKey", { name: "x" })).rejects.toThrow(/forbidden/);
  });

  it("SendMessage runs the agent and returns the completed task; GetTask reads it; the call is audited with tokens", async () => {
    const { ui, base, c } = await boot();
    const { key } = await publish(ui);
    const url = `${base}/a2a/spec-reader/rpc`;
    const r = await rpc(url, key, "SendMessage", userMsg("check the doors"));
    expect(r.status).toBe(200);
    const task = r.body.result!.task as { id: string; contextId: string; status: { state: string }; artifacts: { parts: { text: string }[] }[] };
    expect(task.status.state).toBe("TASK_STATE_COMPLETED");
    expect(task.artifacts[0]!.parts[0]!.text).toMatch(/You said: "check the doors"/);
    const got = await rpc(url, key, "GetTask", { id: task.id, historyLength: 2 });
    expect(got.body.result).toMatchObject({ id: task.id, contextId: task.contextId, status: { state: "TASK_STATE_COMPLETED" } });
    expect((got.body.result!.history as unknown[]).length).toBe(2);
    // The run is a chat of its own in the A2A project, named after the key.
    const convs = c.store.listConversations().filter((x) => x.title.startsWith("A2A · Office laptop"));
    expect(convs).toHaveLength(1);
    // A second message in the same context continues that chat.
    const r2 = await rpc(url, key, "SendMessage", userMsg("and the windows", { contextId: task.contextId }));
    expect((r2.body.result!.task as { contextId: string }).contextId).toBe(task.contextId);
    expect(c.store.listConversations().filter((x) => x.title.startsWith("A2A · "))).toHaveLength(1);
    // Another key cannot read this task or use its context.
    const other = await ui.call<{ key: string }>("a2aPublish.createKey", { name: "Other" });
    expect((await rpc(url, other.key, "GetTask", { id: task.id })).body.error?.code).toBe(-32001);
    expect((await rpc(url, other.key, "SendMessage", userMsg("x", { contextId: task.contextId }))).body.error?.code).toBe(-32602);
    // Wrong version, unknown method, files.
    expect((await rpc(url, key, "GetTask", { id: task.id }, { "a2a-version": "0.3" })).body.error?.code).toBe(-32009);
    expect((await rpc(url, key, "message/send", userMsg("x"))).body.error?.code).toBe(-32601);
    expect((await rpc(url, key, "SendMessage", { message: { messageId: "f", role: "ROLE_USER", parts: [{ url: "http://x/a.pdf" }] } })).body.error?.code).toBe(-32005);
    const audit = await until(() => {
      const a = c.a2aPublish.store.auditTrail(50);
      return a.filter((x) => x.method === "SendMessage" && x.outcome === "TASK_STATE_COMPLETED").length >= 2 && a;
    });
    const sent = audit.find((x) => x.method === "SendMessage" && x.taskId === task.id)!;
    expect(sent).toMatchObject({ keyName: "Office laptop", agentId: "spec-reader", chars: "check the doors".length, outputTokens: expect.any(Number) });
    expect(sent.outputTokens).toBeGreaterThan(0);
    expect(JSON.stringify(audit)).not.toContain("check the doors");
  });

  it("SendStreamingMessage streams the task, artifact chunks and the final status over SSE", async () => {
    const { ui, base } = await boot({ chunkDelayMs: 2 });
    const { key } = await publish(ui);
    const res = await fetch(`${base}/a2a/spec-reader/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream", "a2a-version": "1.0", authorization: `Bearer ${key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "SendStreamingMessage", params: userMsg("stream this answer please") }),
    });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const text = await res.text();
    const events = text.split("\n\n").filter((b) => b.startsWith("data: ")).map((b) => JSON.parse(b.slice(6)) as { id: number; result: Record<string, { status?: { state: string }; append?: boolean; lastChunk?: boolean; artifact?: { parts: { text: string }[] } }> });
    expect(events.every((e) => e.id === 7)).toBe(true);
    expect(Object.keys(events[0]!.result)).toEqual(["task"]);
    const chunks = events.filter((e) => e.result.artifactUpdate).map((e) => e.result.artifactUpdate!);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks[0]!.append).toBe(false);
    expect(chunks[1]!.append).toBe(true);
    expect(chunks.at(-1)).toMatchObject({ append: false, lastChunk: true });
    expect(chunks.at(-1)!.artifact!.parts[0]!.text).toMatch(/You said: "stream this answer please"/);
    expect(events.at(-1)!.result.statusUpdate!.status!.state).toBe("TASK_STATE_COMPLETED");
  });

  it("CancelTask stops a running task; an ended task cannot be cancelled; the running-task cap and rate limit hold", async () => {
    const { ui, base, c } = await boot({ chunkDelayMs: 40 });
    const { key } = await publish(ui, {}, { maxConcurrent: 1, perMinute: 6 });
    const url = `${base}/a2a/spec-reader/rpc`;
    const long = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
    const r = await rpc(url, key, "SendMessage", { ...userMsg(long), configuration: { returnImmediately: true } });
    const task = r.body.result!.task as { id: string; status: { state: string } };
    expect(task.status.state).toBe("TASK_STATE_WORKING");
    expect((await ui.call<A2aPublishStatus>("a2aPublish.status")).running).toBe(1);
    // One task at a time for this key.
    expect((await rpc(url, key, "SendMessage", userMsg("second"))).body.error?.message).toMatch(/Too many tasks at once/);
    const cancelled = await rpc(url, key, "CancelTask", { id: task.id });
    expect((cancelled.body.result as { status: { state: string } }).status.state).toBe("TASK_STATE_CANCELED");
    const conv = c.store.listConversations().find((x) => x.title.startsWith("A2A · "))!;
    await until(() => c.store.events(conv.id).some((e) => e.type === "run.cancelled"));
    expect((await rpc(url, key, "CancelTask", { id: task.id })).body.error?.code).toBe(-32002);
    // 6 calls a minute: these are the 5th and 6th; the 7th is refused with 429.
    expect((await rpc(url, key, "GetTask", { id: task.id })).status).toBe(200);
    expect((await rpc(url, key, "GetTask", { id: task.id })).status).toBe(200);
    const limited = await rpc(url, key, "GetTask", { id: task.id });
    expect(limited.status).toBe(429);
  });

  it("revoking a key cancels its running tasks; turning publishing off stops everything", async () => {
    const { ui, base, c } = await boot({ chunkDelayMs: 40 });
    const { key, caller } = await publish(ui);
    const long = Array.from({ length: 200 }, (_, i) => `w${i}`).join(" ");
    const r = await rpc(`${base}/a2a/spec-reader/rpc`, key, "SendMessage", { ...userMsg(long), configuration: { returnImmediately: true } });
    expect((r.body.result!.task as { status: { state: string } }).status.state).toBe("TASK_STATE_WORKING");
    await ui.call("a2aPublish.revokeKey", { id: caller.id });
    expect(c.a2aPublish.host.running()).toBe(0);
    await ui.call("a2aPublish.setEnabled", { enabled: false });
    expect((await fetch(`${base}/a2a/spec-reader/.well-known/agent-card.json`)).status).toBe(404);
  });

  it("IT policy a2aPublish off: cannot be turned on; no card and no endpoint", async () => {
    const { ui, base } = await boot({ policy: { a2aPublish: "off" } });
    await ui.call("a2aPublish.saveAgent", { agent: agent() });
    await expect(ui.call("a2aPublish.setEnabled", { enabled: true })).rejects.toThrow(/forbidden: Turned off by your organization's policy/);
    expect((await ui.call<A2aPublishStatus>("a2aPublish.status")).allowed).toBe(false);
    expect((await fetch(`${base}${A2A_WELL_KNOWN_PATH}`)).status).toBe(404);
    const r = await rpc(`${base}/a2a/spec-reader/rpc`, "t3a_x", "SendMessage", userMsg("hi"));
    expect(r.status).toBe(403);
  });

  it("a write tool waits for the user's approval at the PC (Ask), even with an allow rule; Read-only denies it", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-a2a-pub-"));
    const { ui, base, c } = await boot();
    const project = await ui.call<{ id: string }>("project.create", { name: "Riverside", rootFolder: root });
    // A stored rule that would let files__write run without asking in a local chat.
    await ui.call("permissions.addRule", { rule: { effect: "allow", scope: "global", tool: "files__write" } });
    const { key } = await publish(ui, { mode: "ask", projectId: project.id });
    const url = `${base}/a2a/spec-reader/rpc`;
    const r = await rpc(url, key, "SendMessage", { ...userMsg("write a note"), configuration: { returnImmediately: true } });
    const task = r.body.result!.task as { id: string };
    const conv = c.store.listConversations().find((x) => x.title.startsWith("A2A · "))!;
    const asked = await until(() => c.store.events(conv.id).find((e) => e.type === "permission.requested"));
    const p = asked.payload as PermissionRequestedPayload;
    expect(p).toMatchObject({ toolId: "files__write", remote: { caller: "Office laptop", agent: "Spec Reader" } });
    expect(p.reason).toMatch(/remote caller/);
    // Nothing written yet; the task says it waits for the PC.
    expect(existsSync(join(root, "notes", "mock-note.txt"))).toBe(false);
    const waiting = await rpc(url, key, "GetTask", { id: task.id });
    expect(waiting.body.result).toMatchObject({ status: { state: "TASK_STATE_WORKING", message: { parts: [{ text: expect.stringMatching(/Waiting for approval at the PC/) }] } } });
    // "Allow for this chat" from a remote request counts as Allow once: no rule is stored.
    const rulesBefore = (await ui.call<{ rules: unknown[] }>("permissions.get")).rules.length;
    await ui.call("permission.respond", { requestId: p.requestId, decision: "allow_conversation" });
    const done = await until(() => c.store.events(conv.id).find((e) => e.type === "run.finished"));
    expect(done).toBeTruthy();
    // Allowed, the write is still only staged (change sets are on by default): the file changes when the user presses Apply.
    expect(c.store.events(conv.id).find((e) => e.type === "tool.result")?.payload).toMatchObject({ toolId: "files__write", isError: false });
    expect(existsSync(join(root, "notes", "mock-note.txt"))).toBe(false);
    expect((await ui.call<{ rules: unknown[] }>("permissions.get")).rules.length).toBe(rulesBefore);

    // Read-only (the default): the write is denied without asking.
    await ui.call("a2aPublish.saveAgent", { agent: agent({ id: "reader", name: "Reader", mode: "read-only", projectId: project.id }) });
    await rpc(`${base}/a2a/reader/rpc`, key, "SendMessage", userMsg("write a note again"));
    const conv2 = c.store.listConversations().find((x) => x.title.includes("Reader") && x.id !== conv.id)!;
    const evs = c.store.events(conv2.id);
    expect(evs.some((e) => e.type === "permission.requested")).toBe(false);
    expect(evs.find((e) => e.type === "tool.result" || e.type === "tool.error")?.payload).toMatchObject({ isError: true, text: expect.stringMatching(/read-only/) });
  });

  it("end to end: the A2A client (Connections → Agents → Remote agent) talks to a published agent", async () => {
    const server = await boot({ chunkDelayMs: 1 });
    const { key } = await publish(server.ui);
    const client = await boot();
    const cardUrl = `${server.base}/a2a/spec-reader/.well-known/agent-card.json`;
    const test = await client.ui.call<{ ok: boolean; card: { authSchemes: { kind: string; usable: boolean }[]; streaming: boolean } }>("agents.testA2a", { url: cardUrl });
    expect(test.ok).toBe(true);
    expect(test.card.authSchemes).toEqual([expect.objectContaining({ kind: "bearer", usable: true })]);
    expect(test.card.streaming).toBe(true);
    const d = await client.ui.call<AgentDescriptor>("agents.saveA2a", { url: cardUrl, auth: { kind: "bearer" }, apiKey: key });
    await client.ui.call("agents.setEnabled", { id: d.id, enabled: true, acceptNotice: true });
    const conv = await client.ui.call<{ id: string }>("conversation.create", {});
    const { runId } = await client.ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, text: "hello from the other PC", agentId: d.id });
    const end = await until(() => client.c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed"));
    expect(end.type).toBe("run.finished");
    const answer = client.c.store.runEvents(runId).filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text);
    expect(answer.join("")).toMatch(/You said: "hello from the other PC"/);
    // A follow-up keeps the same A2A context: one chat on the server.
    const r2 = await client.ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, text: "and again", agentId: d.id });
    await until(() => client.c.store.runEvents(r2.runId).find((e) => e.type === "run.finished"));
    expect(server.c.store.listConversations().filter((x) => x.title.startsWith("A2A · "))).toHaveLength(1);
    const audit = await until(() => {
      const a = server.c.a2aPublish.store.auditTrail(20).filter((x) => x.method === "SendStreamingMessage");
      return a.length >= 2 && a;
    });
    expect(audit[0]).toMatchObject({ keyName: "Office laptop", outcome: "TASK_STATE_COMPLETED" });
  });
});
