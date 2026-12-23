/**
 * Several agents in one message (roadmap/w-chat-ux.md W.4, CX10, CX15, CX16): chat.send with
 * `agents` and `mode` runs one coordinator run with a lane per agent; compare waits for the user's
 * pick and discards the other answers' staged changes; one agent edits, the others read only; the
 * limits (4, or the IT policy's agentTeamMaxParallel) and the local-model rule refuse before a start;
 * host calls of several agents wait in line.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildAuditLog,
  type BusEvent,
  type ChangeSet,
  type ItPolicy,
  type MultiFinishedPayload,
  type MultiLanePayload,
  type MultiPickedPayload,
  type MultiStartedPayload,
  type PermissionRequestedPayload,
  type RunStartedPayload,
  type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AcpAgent } from "../src/agents/acp.js";
import type { AcpAgentConfig } from "../src/agents/config.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const cliMain = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
const tsx = pathToFileURL(fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url))).href;
const relay = { command: process.execPath, args: ["--import", tsx, cliMain, "hub"] };
const agentCfg = (id: string, name: string): AcpAgentConfig => ({ id, name, command: process.execPath, args: [fake], env: { FAKE_NAME: id, FAKE_ACP_MODES: "1" }, enabled: true });

let core: Core | undefined;
let addin: FakeAddin | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
  await addin?.close();
  addin = undefined;
});

const REVIT_TOOLS = [
  { name: "query_elements", description: "Find elements", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
];

async function boot(o: { policy?: Partial<ItPolicy>; revit?: boolean } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  // Two local model servers (the mock answers for both): different local models are refused together.
  providers.add({ id: "lan1", kind: "openai-compatible", label: "Office GPU 1", credential: "none", where: "lan", baseUrl: "http://10.0.0.9:8000/v1", custom: true }, new MockAdapter());
  providers.add({ id: "lan2", kind: "openai-compatible", label: "Office GPU 2", credential: "none", where: "lan", baseUrl: "http://10.0.0.10:8000/v1", custom: true }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  if (o.revit) {
    const ports = await freePorts(1);
    addin = await fakeAddin(ports.min, { tools: REVIT_TOOLS, activeDocument: "Riverside-ARC", onCall: (name) => ({ tool: name, count: 3 }) });
    const revit = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
    await revit.refresh();
    tools.add(revit);
  }
  const agents = new AgentRegistry()
    .add(new AcpAgent(agentCfg("fake", "Fake Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("fake2", "Second Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("fake3", "Third Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("fake4", "Fourth Agent"), { clientVersion: "test" }));
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", policy: { maxMode: "ask", ...o.policy }, providers, tools, agents, hubTools: true, hubRelay: relay });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  const root = mkdtempSync(join(tmpdir(), "t3-multi-"));
  mkdirSync(join(root, "notes"));
  writeFileSync(join(root, "notes.txt"), "Corridor clear height 2.6 m\n");
  const project = (await ui.call("project.create", { name: "Multi", rootFolder: root })) as { id: string };
  const conv = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
  return { core, ui, root, project, conv };
}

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

/** Allows every permission request (the user at the PC). */
async function autoApprove(c: Core) {
  const asked: BusEvent<PermissionRequestedPayload>[] = [];
  const s = connect(c.port, "ui-token");
  await s.open;
  await s.call("approvals.subscribe");
  s.ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as ServerMessage;
    if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") {
      asked.push(m.event as BusEvent<PermissionRequestedPayload>);
      void s.call("permission.respond", { requestId: (m.event.payload as PermissionRequestedPayload).requestId, decision: "allow_once" });
    }
  });
  return asked;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | false, ms = 30_000): Promise<T> {
  for (let t = 0; t < ms; t += 20) {
    const v = f();
    if (v) return v;
    await sleep(20);
  }
  throw new Error("timed out waiting");
}
const evs = (c: Core, conv: string, type?: string) => c.store.events(conv).filter((e) => !type || e.type === type);
const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
const lanes = (c: Core, conv: string) => evs(c, conv, "multi.lane").map((e) => e.payload as MultiLanePayload).filter((l) => l.status !== "running").sort((a, b) => a.index - b.index);
const NATIVE = { agentId: "native", accountId: "mock", model: "mock-echo" };

describe("several agents in one message (CX10)", () => {
  it("Ask each: three agents answer one message, each in its own lane, in one run of the chat", async () => {
    const { core: c, ui, conv } = await boot();
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, text: "check the corridor heights", agents: [{ agentId: "fake" }, { agentId: "fake2" }, NATIVE], mode: "each" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const started = evs(c, conv.id, "run.started")[0]!.payload as RunStartedPayload;
    expect(started.coordinator).toBe("multi");
    const s = evs(c, conv.id, "multi.started")[0]!.payload as MultiStartedPayload;
    expect(s).toMatchObject({ mode: "each", task: "check the corridor heights" });
    // Ask each: the first agent edits, the others read.
    expect(s.agents.map((a) => [a.agentId, a.canEdit])).toEqual([["fake", true], ["fake2", false], ["native", false]]);
    const done = lanes(c, conv.id);
    expect(done.map((l) => [l.index, l.status])).toEqual([[0, "finished"], [1, "finished"], [2, "finished"]]);
    expect(done[0]!.text).toBe("Answer from fake.");
    expect(done[1]!.text).toBe("Answer from fake2.");
    // Each lane is a child run at depth 1, in its own chat, marked as a lane of this message.
    for (const l of done) {
      const child = evs(c, l.childConversationId, "run.started")[0]!.payload as RunStartedPayload;
      expect(child.parent).toMatchObject({ runId, depth: 1 });
      expect(child.orchestration).toMatchObject({ kind: "multi", index: l.index });
    }
    // Concurrency: every lane started before the first ended.
    const starts = done.map((l) => Date.parse(c.store.runEvents(l.childRunId).find((e) => e.type === "run.started")!.ts));
    const ends = done.map((l) => Date.parse(ended(c, l.childRunId)!.ts));
    expect(Math.max(...starts)).toBeLessThanOrEqual(Math.min(...ends));
    expect((evs(c, conv.id, "multi.finished")[0]!.payload as MultiFinishedPayload)).toMatchObject({ status: "finished" });
    expect(evs(c, conv.id, "multi.finished")[0]!.payload).not.toHaveProperty("awaitingPick");
  }, 90_000);

  it("Compare: the user picks one answer; the others' staged changes are discarded and the pick is in the audit log", async () => {
    const { core: c, ui, conv, root } = await boot();
    await autoApprove(c);
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, text: "par-write the notes", agents: [{ agentId: "fake" }, { agentId: "fake2" }], mode: "compare" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const fin = evs(c, conv.id, "multi.finished")[0]!.payload as MultiFinishedPayload;
    expect(fin).toMatchObject({ status: "finished", awaitingPick: true });
    const done = lanes(c, conv.id);
    // Compare stages apart: each answer's change set is in its own chat; nothing on disk, nothing in this chat.
    for (const l of done) {
      const sets = (await ui.call("changeset.list", { conversationId: l.childConversationId })) as ChangeSet[];
      expect(sets).toHaveLength(1);
      expect(l.changeSetIds).toEqual([sets[0]!.id]);
    }
    expect(existsSync(join(root, "shared.md"))).toBe(false);
    const orchestrationId = (evs(c, conv.id, "multi.started")[0]!.payload as MultiStartedPayload).orchestrationId;
    // A lane index that does not exist, or a second pick, is refused.
    await expect(ui.call("multi.pick", { conversationId: conv.id, orchestrationId: "orc_nope", index: 0 })).rejects.toThrow(/No such answers/);
    expect(await ui.call("multi.pick", { conversationId: conv.id, orchestrationId, index: 1 })).toEqual({ ok: true, choice: 1, discarded: 1 });
    await expect(ui.call("multi.pick", { conversationId: conv.id, orchestrationId, index: 0 })).rejects.toThrow(/kept already/);
    const [lost] = (await ui.call("changeset.list", { conversationId: done[0]!.childConversationId })) as ChangeSet[];
    expect(lost!.state).toBe("discarded");
    expect(lost!.note).toMatch(/^Discarded: you kept answer 2 \(Second Agent\), not 1 \(Fake Agent\)/);
    const [kept] = (await ui.call("changeset.list", { conversationId: done[1]!.childConversationId })) as ChangeSet[];
    expect(kept!.state).toBe("open");
    const picked = evs(c, conv.id, "multi.picked")[0]!;
    expect(picked.payload as MultiPickedPayload).toMatchObject({ choice: 1, by: "user", kept: [{ index: 1 }], discarded: [{ index: 0 }] });
    expect(picked.from.kind).toBe("user");
    const audit = buildAuditLog(c.store.events(conv.id)).filter((r) => r.action === "answer_picked");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ who: { kind: "user" }, result: "ok", detail: "the user kept answer 2, discarded 1 change set" });
  }, 90_000);

  it("Compare: a judge agent picks only when the user asks", async () => {
    const { core: c, ui, conv } = await boot();
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, text: "which wall type pick B", agents: [{ agentId: "fake" }, { agentId: "fake2" }], mode: "compare" })) as { runId: string };
    await until(() => ended(c, runId), 60_000);
    expect(evs(c, conv.id, "multi.picked")).toHaveLength(0);
    const orchestrationId = (evs(c, conv.id, "multi.started")[0]!.payload as MultiStartedPayload).orchestrationId;
    const j = (await ui.call("multi.judge", { conversationId: conv.id, orchestrationId, judgeId: "fake3" })) as { runId: string };
    expect((await until(() => ended(c, j.runId), 60_000)).type).toBe("run.finished");
    const picked = evs(c, conv.id, "multi.picked")[0]!.payload as MultiPickedPayload;
    expect(picked).toMatchObject({ choice: 1, by: "judge", judge: { agentId: "fake3", label: "Third Agent" } });
  }, 90_000);

  it("limits: a fifth agent is refused, the IT policy lowers the limit, and two different local models are refused", async () => {
    const { ui, conv } = await boot({ policy: { agentTeamMaxParallel: 2 } });
    const five = ["fake", "fake2", "fake3", "fake4", "native"].map((agentId) => (agentId === "native" ? NATIVE : { agentId }));
    await expect(ui.call("chat.send", { conversationId: conv.id, text: "x", agents: five, mode: "each" })).rejects.toThrow(/bad_request/);
    await expect(ui.call("chat.send", { conversationId: conv.id, text: "x", agents: [{ agentId: "fake" }, { agentId: "fake2" }, { agentId: "fake3" }], mode: "each" })).rejects.toThrow(/at most 2 agents can answer one message \(your IT policy sets this limit\)/);
    await expect(ui.call("chat.send", { conversationId: conv.id, text: "x", agents: [{ agentId: "fake" }, { agentId: "fake" }], mode: "each" })).rejects.toThrow(/Each agent answers once/);
    await expect(ui.call("chat.send", { conversationId: conv.id, text: "x", agents: [{ agentId: "fake", canEdit: true }, { agentId: "fake2", canEdit: true }], mode: "each" })).rejects.toThrow(/Only one agent of a message can edit/);
    await expect(ui.call("chat.send", { conversationId: conv.id, text: "x", agents: [{ agentId: "gemini-cli" }, { agentId: "fake" }], mode: "each" })).rejects.toThrow(/Unknown agent/);
    expect(evs(core!, conv.id, "run.started")).toHaveLength(0);
  }, 60_000);

  it("two different local models in one message are refused (QCX7); one local model for all runs", async () => {
    const { ui, conv } = await boot();
    const a = (await ui.call("agentPresets.save", { preset: { name: "Local A", accountId: "lan1", model: "qwen-a" } })) as { preset: { id: string } };
    const b = (await ui.call("agentPresets.save", { preset: { name: "Local B", accountId: "lan2", model: "qwen-b" } })) as { preset: { id: string } };
    await expect(ui.call("chat.send", { conversationId: conv.id, text: "x", agents: [{ agentId: a.preset.id }, { agentId: b.preset.id }], mode: "each" })).rejects.toThrow(/different local models/);
    await expect(ui.call("chat.send", { conversationId: conv.id, text: "x", agents: [{ agentId: "native", accountId: "lan2", model: "qwen-c" }, { agentId: a.preset.id }], mode: "each" })).rejects.toThrow(/use one model for all of them/);
    const ok = (await ui.call("chat.send", { conversationId: conv.id, text: "x", agents: [{ agentId: "native", accountId: "lan1", model: "qwen-a" }, { agentId: a.preset.id }], mode: "each" })) as { runId: string };
    expect(ok.runId).toMatch(/^run_/);
    const s = await until(() => evs(core!, conv.id, "multi.started").map((e) => e.payload as MultiStartedPayload)[0]);
    expect(s.agents.map((x) => [x.model, x.local])).toEqual([["qwen-a", true], ["qwen-a", true]]);
    await until(() => ended(core!, ok.runId), 60_000);
  }, 90_000);
});

describe("one writer and host calls in line (CX15)", () => {
  it("Ask each: only the agent that can edit stages a change; a read-only agent's write is refused with a clear message", async () => {
    const { core: c, ui, conv, root } = await boot();
    await autoApprove(c);
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, text: "par-write the notes", agents: [{ agentId: "fake" }, { agentId: "fake2", canEdit: true }], mode: "each" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const done = lanes(c, conv.id);
    expect(done[0]!.text).toBe("Write refused: Not allowed: Fake Agent reads only in this message of several agents: Second Agent is the one agent that can edit.");
    expect(done[1]!.text).toBe("Answer from fake2.");
    // The writer's change is staged in this chat (not written: a several-agent turn always stages).
    const sets = (await ui.call("changeset.list", { conversationId: conv.id })) as ChangeSet[];
    expect(sets).toHaveLength(1);
    expect(sets[0]!.items.map((i) => ("path" in i ? i.path : "?"))).toEqual(["shared.md"]);
    expect(existsSync(join(root, "shared.md"))).toBe(false);
  }, 90_000);

  for (const mode of ["auto", "accept-edits"] as const) {
    it(`Ask each, ${mode}: a read-only agent's edit with its own tools is refused too, without a question`, async () => {
      const { core: c, ui, conv, root } = await boot({ policy: { maxMode: "auto" } });
      const asked = await autoApprove(c);
      // The default mode, so the lanes' chats have it too.
      await ui.call("permissions.setMode", { mode });
      // The agent that can edit is the native one: it does not write own.md.
      const { runId } = (await ui.call("chat.send", { conversationId: conv.id, text: "own-edit", agents: [{ agentId: "native", accountId: "mock", model: "mock-echo", canEdit: true }, { agentId: "fake" }], mode: "each" })) as { runId: string };
      expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
      expect(lanes(c, conv.id)[1]!.text).toBe("not allowed");
      expect(existsSync(join(root, "own.md"))).toBe(false);
      expect(asked).toEqual([]);
    }, 90_000);
  }

  it("a read-only agent's Hub tool call is refused by its tool scope, with the reason", async () => {
    const { core: c, ui, conv } = await boot();
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, text: "multi-hub", agents: [{ agentId: "fake" }, { agentId: "fake2" }], mode: "each" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const done = lanes(c, conv.id);
    expect(done[1]!.text).toMatch(/^HUB\(error\): Not allowed: Second Agent reads only in this message of several agents: Fake Agent is the one agent that can edit\. hub\.memory_save changes something/);
    expect(done[0]!.text).not.toMatch(/Not allowed/);
  }, 90_000);

  it("two agents reading one Revit element: their host calls run one at a time", async () => {
    const { core: c, ui, conv } = await boot({ revit: true });
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, text: "multi-hold", agents: [{ agentId: "fake" }, { agentId: "fake2" }], mode: "each" })) as { runId: string };
    const running = await until(() => {
      const l = evs(c, conv.id, "multi.lane").map((e) => e.payload as MultiLanePayload).filter((x) => x.status === "running" && x.childRunId);
      return l.length === 2 && l.every((x) => c.runner.run(x.childRunId)) ? l : undefined;
    });
    // Count host calls in flight: the line lets one through at a time.
    const r = c.runner as unknown as { runToolNow: (...a: unknown[]) => Promise<unknown> };
    const orig = r.runToolNow.bind(c.runner);
    let live = 0;
    let most = 0;
    r.runToolNow = async (...a: unknown[]) => {
      live++;
      most = Math.max(most, live);
      try {
        await sleep(150);
        return await orig(...a);
      } finally {
        live--;
      }
    };
    const [a, b] = await Promise.all(running.map((l) => c.runner.runHubTool(l.childRunId, "revit__query_elements", { element_ids: [1001] })));
    expect(most).toBe(1);
    expect(a!.isError).toBe(false);
    expect(b!.isError).toBe(false);
    expect(addin!.calls.filter((x) => x.method === "tools/call" && x.params?.name === "query_elements")).toHaveLength(2);
    await ui.call("run.cancel", { runId });
    await until(() => ended(c, runId), 30_000);
  }, 90_000);
});
