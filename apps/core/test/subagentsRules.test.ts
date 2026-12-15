/**
 * Rule tests for subagents_run (roadmap T13; docs/architecture.md 4.3 rule 9, 5.6): the safety rules
 * every discipline relies on. Same helpers as hub2.test.ts (fake ACP agents and the offline mock).
 */
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  HUB2_DEFAULTS,
  DEFAULT_GUARDS,
  type BusEvent,
  type ChangeSet,
  type GuardSettings,
  type MessageCreatedPayload,
  type PermissionMode,
  type PermissionRequestedPayload,
  type ServerMessage,
  type SubagentsChildPayload,
  type SubagentsFinishedPayload,
  type SubagentsStartedPayload,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AcpAgent } from "../src/agents/acp.js";
import type { AcpAgentConfig } from "../src/agents/config.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const cliMain = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
const tsx = pathToFileURL(fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url))).href;
const relay = { command: process.execPath, args: ["--import", tsx, cliMain, "hub"] };
const agentCfg = (id: string, name: string): AcpAgentConfig => ({ id, name, command: process.execPath, args: [fake], env: { FAKE_NAME: id }, enabled: true });

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot(o: { guards?: Partial<GuardSettings>; hub?: { maxDepth?: number; askTimeoutMs?: number } } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  providers.add({ id: "mock2", kind: "mock", label: "Mock 2", credential: "none", where: "this-pc" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const agents = new AgentRegistry()
    .add(new AcpAgent(agentCfg("fake", "Fake Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("fake2", "Second Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("gemini-cli", "Gemini CLI"), { clientVersion: "test" }));
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, agents, hubTools: true, hubRelay: relay, ...(o.hub ? { hub: o.hub } : {}) });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  if (o.guards) await ui.call("guards.set", { settings: { ...DEFAULT_GUARDS, ...o.guards } });
  const root = mkdtempSync(join(tmpdir(), "t3-hub2-"));
  writeFileSync(join(root, "notes.txt"), "line one\nCorridor clear height 2.6 m\nline three\n");
  const project = (await ui.call("project.create", { name: "Hub 2", rootFolder: root })) as { id: string };
  const conv = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
  return { core, ui, root, project, conv };
}

function connect(port: number, token: string, path = "/ws") {
  const ws = new WebSocket(token ? `ws://127.0.0.1:${port}${path}?token=${token}` : `ws://127.0.0.1:${port}${path}`);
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
    ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

/** Allows every permission request (the user at the PC). */
async function autoApprove(c: Core, decision = "allow_once") {
  const asked: BusEvent<PermissionRequestedPayload>[] = [];
  const s = connect(c.port, "ui-token");
  await s.open;
  await s.call("approvals.subscribe");
  s.ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as ServerMessage;
    if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") {
      asked.push(m.event as BusEvent<PermissionRequestedPayload>);
      void s.call("permission.respond", { requestId: (m.event.payload as PermissionRequestedPayload).requestId, decision });
    }
  });
  return asked;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined, ms = 20_000): Promise<T> {
  for (let t = 0; t < ms; t += 20) {
    const v = f();
    if (v) return v;
    await sleep(20);
  }
  throw new Error("timed out waiting");
}

const evs = (c: Core, conv: string, type?: string) => c.store.events(conv).filter((e) => !type || e.type === type);
const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
const answerOf = (c: Core, runId: string) => c.store.runEvents(runId).filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text).join("\n");

async function send(ui: ReturnType<typeof connect>, c: Core, conversationId: string, text: string, agentId?: string) {
  const r = (await ui.call("chat.send", { conversationId, text, ...(agentId ? { agentId } : { accountId: "mock", model: "mock-echo" }) })) as { runId: string };
  await until(() => ended(c, r.runId), 40_000);
  return r.runId;
}
const hubCall = (tool: string, args: unknown = {}) => `hub ${JSON.stringify({ tool, args })}`;

const childrenOf = (c: Core, conv: string) => evs(c, conv, "subagents.child").map((e) => e.payload as SubagentsChildPayload).filter((p) => p.status !== "running");
const setMode = (ui: ReturnType<typeof connect>, mode: PermissionMode, conversationId?: string) => ui.call("permissions.setMode", { mode, ...(conversationId ? { conversationId } : {}) });
/** Records every permission request without answering it (a human who has not decided yet). */
async function watchApprovals(c: Core) {
  const asked: BusEvent<PermissionRequestedPayload>[] = [];
  const s = connect(c.port, "ui-token");
  await s.open;
  await s.call("approvals.subscribe");
  s.ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as ServerMessage;
    if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") asked.push(m.event as BusEvent<PermissionRequestedPayload>);
  });
  return asked;
}

describe("subagents_run rules", () => {
  it("1. an agent with a Google consumer sign-in is refused as a subagent, with a clear message, and nothing starts", async () => {
    const { core: c, ui, conv } = await boot();
    const alone = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [{ agentId: "gemini-cli", task: "x" }] }), "fake");
    expect(answerOf(c, alone)).toMatch(/^HUB\(error\): Not started: subagent 1: Gemini CLI signs in with a Google account and is never given work by other agents\./);
    // One Google agent among allowed ones refuses the whole call: nobody is started.
    const mixed = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [{ agentId: "fake2", task: "check the doors" }, { agentId: "gemini-cli", task: "x" }] }), "fake");
    expect(answerOf(c, mixed)).toMatch(/Not started: subagent 2: Gemini CLI signs in with a Google account/);
    expect(evs(c, conv.id, "subagents.started")).toHaveLength(0);
    expect(evs(c, conv.id, "subagents.child")).toHaveLength(0);
    // agents_list does not offer it either.
    const listed = await send(ui, c, conv.id, hubCall("agents_list"), "fake");
    expect(answerOf(c, listed)).not.toContain("gemini-cli");
  }, 60_000);

  it("2. an IT policy cap of Read-only holds the subagents too, though the default and the parent chat are Auto", async () => {
    const { core: c, ui, conv, root } = await boot();
    await setMode(ui, "auto");
    await setMode(ui, "auto", conv.id);
    // Read-only is a level only the IT policy sets now.
    await c.policy.update({ maxMode: "read-only" });
    const asked = await watchApprovals(c);
    const runId = await send(ui, c, conv.id, "open fake, fake2 as subagents: sub-write and write a note");
    expect(ended(c, runId)!.type).toBe("run.finished");
    const kids = childrenOf(c, conv.id);
    expect(kids).toHaveLength(2);
    // Read-only: the writes are refused (not run by the wider mode), nothing staged or on disk.
    for (const k of kids) expect(await ui.call("changeset.list", { conversationId: k.childConversationId })).toEqual([]);
    expect(existsSync(join(root, "shared.md"))).toBe(false);
    expect(asked).toHaveLength(0);
  }, 90_000);

  it("2b. a subagent's permission mode is never wider than the parent chat's: in an Accept edits parent chat with an Ask rule for writes, the subagent's write is asked, in the parent's chat, though the default is Auto", async () => {
    const { core: c, ui, conv, root } = await boot();
    await setMode(ui, "auto");
    await setMode(ui, "accept-edits", conv.id);
    // Accept edits keeps the user's Ask rules; Auto (the default) would run the write without asking.
    await ui.call("permissions.addRule", { rule: { effect: "ask", scope: "global", risk: "write" } });
    const asked = await watchApprovals(c);
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, text: "open fake as subagents: sub-write and write a note", accountId: "mock", model: "mock-echo" })) as { runId: string };
    const first = await until(() => asked[0]);
    expect(first.conversationId).toBe(conv.id);
    expect(evs(c, conv.id, "permission.requested")).toHaveLength(1);
    await ui.call("run.cancel", { runId });
    await until(() => ended(c, runId), 30_000);
    expect(existsSync(join(root, "shared.md"))).toBe(false);
  }, 60_000);

  it("3. Stop on the parent run stops every subagent", async () => {
    const { core: c, ui, conv } = await boot();
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, agentId: "fake", text: hubCall("subagents_run", { subagents: [{ agentId: "fake2", task: "hold-fake2 a" }, { agentId: "fake2", task: "hold-fake2 b" }] }) })) as { runId: string };
    await until(() => evs(c, conv.id, "subagents.child").filter((e) => (e.payload as SubagentsChildPayload).status === "running").length === 2 || undefined);
    const running = evs(c, conv.id, "subagents.child").map((e) => e.payload as SubagentsChildPayload);
    await ui.call("run.cancel", { runId });
    expect((await until(() => ended(c, runId), 30_000)).type).toBe("run.cancelled");
    expect((await until(() => evs(c, conv.id, "subagents.finished")[0])).payload as SubagentsFinishedPayload).toMatchObject({ status: "cancelled", finished: 0 });
    // Every child run ended as cancelled: none is left running.
    for (const k of running) expect((await until(() => ended(c, k.childRunId), 30_000)).type).toBe("run.cancelled");
    expect(childrenOf(c, conv.id).map((k) => k.status)).toEqual(["cancelled", "cancelled"]);
  }, 90_000);

  it("4. each subagent's writes are staged in its own chat's change set; nothing is applied", async () => {
    const { core: c, ui, conv, root } = await boot();
    await autoApprove(c);
    const runId = await send(ui, c, conv.id, "open fake, fake2 as subagents: sub-write and write a note");
    expect(ended(c, runId)!.type).toBe("run.finished");
    const kids = childrenOf(c, conv.id);
    expect(new Set(kids.map((k) => k.childConversationId)).size).toBe(2);
    expect(kids.every((k) => k.childConversationId !== conv.id)).toBe(true);
    const ids = new Set<string>();
    for (const k of kids) {
      const sets = (await ui.call("changeset.list", { conversationId: k.childConversationId })) as ChangeSet[];
      expect(sets).toHaveLength(1);
      expect(sets[0]!.state).toBe("open");
      expect(sets[0]!.conversationId).toBe(k.childConversationId);
      expect(k.changeSetIds).toEqual([sets[0]!.id]);
      ids.add(sets[0]!.id);
    }
    expect(ids.size).toBe(2);
    expect(await ui.call("changeset.list", { conversationId: conv.id })).toEqual([]);
    expect(existsSync(join(root, "shared.md"))).toBe(false);
  }, 90_000);

  it("5. more than subagentsMax agents is refused; exactly subagentsMax is accepted", async () => {
    const { core: c, ui, conv } = await boot();
    const spec = (n: number) => Array.from({ length: n }, () => ({ agentId: "fake2", task: "check the doors" }));
    const over = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: spec(HUB2_DEFAULTS.subagentsMax + 1) }), "fake");
    expect(answerOf(c, over)).toMatch(new RegExp(`1 to ${HUB2_DEFAULTS.subagentsMax} subagents, not ${HUB2_DEFAULTS.subagentsMax + 1}`));
    expect(evs(c, conv.id, "subagents.started")).toHaveLength(0);
    const none = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [] }), "fake");
    expect(answerOf(c, none)).toMatch(/takes 1 to 6 subagents, not 0/);
    const max = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: spec(HUB2_DEFAULTS.subagentsMax) }), "fake");
    expect(answerOf(c, max)).toMatch(new RegExp(`^HUB: ${HUB2_DEFAULTS.subagentsMax} of ${HUB2_DEFAULTS.subagentsMax} subagents finished`));
    expect((evs(c, conv.id, "subagents.started")[0]!.payload as SubagentsStartedPayload).agents).toHaveLength(HUB2_DEFAULTS.subagentsMax);
  }, 120_000);
});
