/**
 * Records the event fixtures of packages/protocol/fixtures/graph (live graph and sequence
 * diagram tests, 5.7) from real runs of the Core: the offline mock, two fake ACP agents and the
 * real `t3lab hub` relay. Run with T3_RECORD_FIXTURES=1 to write them again; otherwise it only
 * checks that buildGraph and buildSequence read live events of every pattern.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildGraph, buildSequence, toMermaid, type BusEvent, type PermissionRequestedPayload, type ServerMessage } from "@t3lab/protocol";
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
const outDir = fileURLToPath(new URL("../../../packages/protocol/fixtures/graph/", import.meta.url));
const agentCfg = (id: string, name: string): AcpAgentConfig => ({ id, name, command: process.execPath, args: [fake], env: { FAKE_NAME: id }, enabled: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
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
  return { ws, call, open };
}

async function boot() {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const agents = new AgentRegistry().add(new AcpAgent(agentCfg("fake", "Fake Agent"), { clientVersion: "test" })).add(new AcpAgent(agentCfg("fake2", "Second Agent"), { clientVersion: "test" }));
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, agents, hubTools: true, hubRelay: relay });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  const root = mkdtempSync(join(tmpdir(), "t3-graph-"));
  writeFileSync(join(root, "notes.txt"), "Corridor clear height 2.6 m\n");
  const project = (await ui.call("project.create", { name: "Graph", rootFolder: root })) as { id: string };
  const conv = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
  // The user at the PC allows every request.
  const s = connect(core.port, "ui-token");
  await s.open;
  await s.call("approvals.subscribe");
  s.ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as ServerMessage;
    if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") void s.call("permission.respond", { requestId: (m.event.payload as PermissionRequestedPayload).requestId, decision: "allow_once" });
  });
  return { c: core, ui, conv, project };
}

const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
async function until<T>(f: () => T | undefined, ms = 40_000): Promise<T> {
  for (let t = 0; t < ms; t += 20) {
    const v = f();
    if (v) return v;
    await sleep(20);
  }
  throw new Error("timed out waiting");
}

/** The chat's events and those of every child chat it reaches. */
function allEvents(c: Core, conv: string): BusEvent[] {
  const seen = new Set<string>();
  const out: BusEvent[] = [];
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const evs = c.store.events(id);
    out.push(...evs);
    for (const e of evs) {
      const p = e.payload as { childConversationId?: string; judge?: { childConversationId?: string } };
      if (p.childConversationId) visit(p.childConversationId);
      if (p.judge?.childConversationId) visit(p.judge.childConversationId);
    }
  };
  visit(conv);
  return out;
}

function save(name: string, events: BusEvent[]) {
  const g = buildGraph(events);
  const seq = buildSequence(events);
  expect(g.nodes.length).toBeGreaterThan(1);
  expect(toMermaid(seq)).toMatch(/^sequenceDiagram\n/);
  if (process.env.T3_RECORD_FIXTURES !== "1") return;
  mkdirSync(outDir, { recursive: true });
  // Ephemeral deltas are never stored; the fixture is what the store holds.
  writeFileSync(join(outDir, `${name}.json`), `${JSON.stringify(events, null, 1)}\n`);
}

describe("graph fixtures from live runs (5.7)", () => {
  it("delegate, tool calls and approvals", async () => {
    const { c, ui, conv, project } = await boot();
    await ui.call("changeset.setSettings", { settings: { stageWrites: false } });
    const a = (await ui.call("chat.send", { conversationId: conv.id, text: "list files", accountId: "mock", model: "mock-echo" })) as { runId: string };
    await until(() => ended(c, a.runId));
    const b = (await ui.call("chat.send", { conversationId: conv.id, text: "write a note", accountId: "mock", model: "mock-echo" })) as { runId: string };
    await until(() => ended(c, b.runId));
    save("tools-approvals", allEvents(c, conv.id));
    const conv2 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const d = (await ui.call("chat.send", { conversationId: conv2.id, text: "ask fake to hello", accountId: "mock", model: "mock-echo" })) as { runId: string };
    await until(() => ended(c, d.runId));
    save("delegate", allEvents(c, conv2.id));
  }, 90_000);

  it("pipeline", async () => {
    const { c, ui, conv } = await boot();
    const { runId } = (await ui.call("pipeline.run", { conversationId: conv.id, steps: [{ agentId: "fake", instruction: "Read the task." }, { agentId: "fake2", instruction: "Check {{previous}}." }, { agentId: "native", instruction: "Summarise." }], task: "corridor heights", accountId: "mock", model: "mock-echo" })) as { runId: string };
    await until(() => ended(c, runId), 60_000);
    save("pipeline", allEvents(c, conv.id));
  }, 90_000);

  it("parallel + judge", async () => {
    const { c, ui, conv } = await boot();
    const { runId } = (await ui.call("parallel.run", { conversationId: conv.id, agentIds: ["fake", "fake2", "native"], judgeId: "fake", task: "par-write and write a note", rubric: "pick B", accountId: "mock", model: "mock-echo" })) as { runId: string };
    await until(() => ended(c, runId), 60_000);
    // Child events are stored after the parallel run's end; give the store a moment.
    await sleep(200);
    save("parallel", allEvents(c, conv.id));
  }, 90_000);

  it("handoff", async () => {
    const { c, ui, conv } = await boot();
    const a = (await ui.call("chat.send", { conversationId: conv.id, text: "hello there", accountId: "mock", model: "mock-echo" })) as { runId: string };
    await until(() => ended(c, a.runId));
    const { runId } = (await ui.call("chat.handoff", { conversationId: conv.id, agentId: "fake", note: "check the notes" })) as { runId: string };
    await until(() => ended(c, runId));
    save("handoff", allEvents(c, conv.id));
  }, 60_000);
});
