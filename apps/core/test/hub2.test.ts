/**
 * Hub 2 (docs/architecture.md 5.4, 5.6): pipelines, parallel + judge, handoff inside a thread,
 * the memory tools, the phone's approve scope for questions, and the delegate model setting.
 * Two fake ACP agents (the real `t3lab hub` relay over stdio) and the offline mock.
 */
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildGraph,
  HUB2_DEFAULTS,
  DEFAULT_GUARDS,
  summarizeRun,
  type AgentHandoffPayload,
  type BusEvent,
  type ChangeSet,
  type Device,
  type GroupFinishedPayload,
  type GroupModeratedPayload,
  type GroupSaidPayload,
  type GroupStartedPayload,
  type GroupTurnPayload,
  type GuardSettings,
  type Memory,
  type MemoryProposedPayload,
  type MessageCreatedPayload,
  type ParallelChildPayload,
  type ParallelJudgedPayload,
  type ParallelStartedPayload,
  type PermissionPolicy,
  type PermissionRequestedPayload,
  type PipelineFinishedPayload,
  type PipelineStepPayload,
  type QuestionAskedPayload,
  type RunFailedPayload,
  type RunStartedPayload,
  type ServerMessage,
  type SubagentsChildPayload,
  type SubagentsFinishedPayload,
  type SubagentsStartedPayload,
  type ToolResultPayload,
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

async function boot(o: { policy?: PermissionPolicy; guards?: Partial<GuardSettings>; hub?: { maxDepth?: number; askTimeoutMs?: number } } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  providers.add({ id: "mock2", kind: "mock", label: "Mock 2", credential: "none", where: "this-pc" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const agents = new AgentRegistry()
    .add(new AcpAgent(agentCfg("fake", "Fake Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("fake2", "Second Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("gemini-cli", "Gemini CLI"), { clientVersion: "test" }));
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", policy: o.policy ?? { maxMode: "ask" } /* Ask, an IT policy cap: writes ask as these tests expect */, providers, tools, agents, hubTools: true, hubRelay: relay, ...(o.hub ? { hub: o.hub } : {}) });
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

describe("pipeline (5.6)", () => {
  it("runs the steps in order, each with the task and the previous output; the chat gets the last output", async () => {
    const { core: c, ui, conv } = await boot();
    const saved = (await ui.call("pipeline.save", { pipeline: { name: "Check", steps: [{ agentId: "fake", instruction: "Read the task." }, { agentId: "fake2", instruction: "Check {{previous}} against {{task}}." }, { agentId: "native", instruction: "Summarise." }] } })) as { id: string };
    expect((await ui.call("pipeline.list")) as unknown[]).toHaveLength(1);
    await expect(ui.call("pipeline.save", { pipeline: { name: "Bad", steps: [{ agentId: "nobody", instruction: "x" }] } })).rejects.toThrow(/Unknown agent/);

    const { runId } = (await ui.call("pipeline.run", { conversationId: conv.id, pipelineId: saved.id, task: "corridor heights", accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, runId), 40_000)).type).toBe("run.finished");
    const steps = evs(c, conv.id, "pipeline.step").map((e) => e.payload as PipelineStepPayload);
    expect(steps.map((s) => `${s.index}:${s.status}`)).toEqual(["0:running", "0:finished", "1:running", "1:finished", "2:running", "2:finished"]);
    expect(steps[1]!.text).toBe("[fake] task=corridor heights previous=-");
    // {{previous}} and {{task}} filled in; the step got both.
    const prompt2 = (c.store.runEvents(steps[3]!.childRunId).find((e) => e.type === "message.created")!.payload as MessageCreatedPayload).text;
    expect(prompt2).toContain("Check [fake] task=corridor heights previous=- against corridor heights.");
    // The native step (mock) restates its prompt: it holds step 2's output.
    expect(steps[5]!.text).toContain("[fake2]");
    expect((evs(c, conv.id, "pipeline.finished")[0]!.payload as PipelineFinishedPayload)).toMatchObject({ status: "finished", done: 3 });
    // Children are runs of the pipeline run, at depth 1, in their own chats.
    const child = evs(c, steps[1]!.childConversationId, "run.started")[0]!.payload as RunStartedPayload;
    expect(child.parent).toMatchObject({ runId, depth: 1 });
    expect(child.orchestration).toMatchObject({ kind: "pipeline", index: 0 });
    expect(answerOf(c, runId)).toMatch(/^Pipeline "Check" finished \(3 steps\)/);
    // The summary of the pipeline run: one orchestration with three parts and nested lanes.
    const children = steps.flatMap((s) => c.store.runEvents(s.childRunId));
    const sum = summarizeRun(c.store.events(conv.id), { runId, children })!;
    expect(sum.orchestrations[0]).toMatchObject({ kind: "pipeline", name: "Check", status: "finished" });
    expect(sum.orchestrations[0]!.parts.map((p) => p.status)).toEqual(["finished", "finished", "finished"]);
    expect(sum.timeline.filter((t) => t.lane === "pipeline")).toHaveLength(3);
    expect(sum.timeline.some((t) => t.depth === 1 && t.via === "Second Agent")).toBe(true);
  }, 90_000);

  it("pipeline_run from an agent: refuses cycles and depth, stops at a failing step, and its writes and approvals are in the parent chat", async () => {
    const { core: c, ui, conv } = await boot({ hub: { maxDepth: 1 } });
    // fake → [fake2, fake] would be a cycle.
    const cyc = await send(ui, c, conv.id, hubCall("pipeline_run", { task: "t", steps: [{ agentId: "fake2", instruction: "a" }, { agentId: "fake", instruction: "b" }] }), "fake");
    expect(answerOf(c, cyc)).toMatch(/^HUB\(error\): Not started: step 2: fake → fake would be a cycle/);
    // A delegate at the depth limit cannot start a pipeline.
    await send(ui, c, conv.id, `ask fake to ${hubCall("pipeline_run", { task: "t", steps: [{ agentId: "fake2", instruction: "a" }] })}`);
    const back = evs(c, conv.id, "agent.returned")[0]!.payload as { text: string };
    expect(back.text).toMatch(/depth limit \(1\)/);
    // A failing step stops the pipeline: the next step never runs.
    const failing = await send(ui, c, conv.id, hubCall("pipeline_run", { task: "fail-fake2 please", steps: [{ agentId: "fake2", instruction: "a" }, { agentId: "native", instruction: "b" }] }), "fake");
    expect(answerOf(c, failing)).toMatch(/did not finish after 0 of 2 steps\. Step 1 \(Second Agent\) did not finish/);
    expect(evs(c, conv.id, "pipeline.step").filter((e) => (e.payload as PipelineStepPayload).agentId === "native")).toHaveLength(0);

    const asked = await autoApprove(c);
    const w = await send(ui, c, conv.id, hubCall("pipeline_run", { task: "pipe-write", steps: [{ agentId: "fake2", instruction: "write it" }] }), "fake");
    expect(answerOf(c, w)).toContain("[fake2] wrote step.md");
    expect(asked.length).toBeGreaterThanOrEqual(1);
    expect(asked.every((a) => a.conversationId === conv.id && a.payload.via?.label === "Second Agent")).toBe(true);
    const sets = (await ui.call("changeset.list", { conversationId: conv.id })) as ChangeSet[];
    expect(sets.flatMap((s) => s.items.map((i) => (i.kind === "file" ? i.path : "")))).toEqual(["step.md"]);
  }, 90_000);

  it("Stop cancels the running step; the step inherits what is left of the budget", async () => {
    const { core: c, ui, conv } = await boot({ guards: { budgetTokens: 5_000, runTimeoutMs: 60_000 } });
    const { runId } = (await ui.call("pipeline.run", { conversationId: conv.id, steps: [{ agentId: "fake", instruction: "hold-fake" }, { agentId: "fake2", instruction: "never" }], task: "x" })) as { runId: string };
    const step = await until(() => evs(c, conv.id, "pipeline.step")[0]?.payload as PipelineStepPayload | undefined);
    const child = await until(() => c.runner.run(step.childRunId));
    expect(child.guard.limits.budgetTokens).toBe(5_000);
    expect(child.guard.limits.runTimeoutMs).toBeLessThanOrEqual(60_000);
    await sleep(300);
    await ui.call("run.cancel", { runId });
    expect((await until(() => ended(c, runId))).type).toBe("run.cancelled");
    expect((await until(() => ended(c, step.childRunId))).type).toBe("run.cancelled");
    expect((evs(c, conv.id, "pipeline.finished")[0]!.payload as PipelineFinishedPayload).status).toBe("cancelled");
    expect(evs(c, conv.id, "pipeline.step").some((e) => (e.payload as PipelineStepPayload).agentId === "fake2")).toBe(false);
  }, 60_000);
});

describe("parallel + judge (5.6)", () => {
  it("runs the children at once with their own change sets; the judge's choice keeps one and discards the others with a note", async () => {
    const { core: c, ui, conv, root } = await boot({ guards: { budgetTokens: 90_000 } });
    await autoApprove(c);
    const { runId } = (await ui.call("parallel.run", { conversationId: conv.id, agentIds: ["fake", "fake2", "native"], judgeId: "fake", task: "par-write and write a note", rubric: "pick B", accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const started = evs(c, conv.id, "parallel.started")[0]!.payload as ParallelStartedPayload;
    expect(started.budgetShare).toBe(Math.floor(90_000 / 4));
    const kids = evs(c, conv.id, "parallel.child").map((e) => e.payload as ParallelChildPayload).filter((p) => p.status !== "running").sort((a, b) => a.index - b.index);
    expect(kids).toHaveLength(3);
    // Concurrency: every child started before the first one ended.
    const starts = kids.map((k) => Date.parse(c.store.runEvents(k.childRunId).find((e) => e.type === "run.started")!.ts));
    const ends = kids.map((k) => Date.parse(ended(c, k.childRunId)!.ts));
    expect(Math.max(...starts)).toBeLessThanOrEqual(Math.min(...ends));
    // Each child's budget is its share; its writes are in its own chat, none in the parent chat or on disk.
    for (const k of kids) {
      const sets = (await ui.call("changeset.list", { conversationId: k.childConversationId })) as ChangeSet[];
      expect(sets).toHaveLength(1);
      expect(k.changeSetIds).toEqual([sets[0]!.id]);
    }
    expect(await ui.call("changeset.list", { conversationId: conv.id })).toEqual([]);
    expect(existsSync(join(root, "shared.md"))).toBe(false);
    const judged = evs(c, conv.id, "parallel.judged")[0]!.payload as ParallelJudgedPayload;
    expect(judged).toMatchObject({ status: "finished", choice: 1, merged: false, reason: "The rubric asked for B." });
    expect(judged.kept).toEqual([{ index: 1, changeSetIds: kids[1]!.changeSetIds, childConversationId: kids[1]!.childConversationId }]);
    expect(judged.discarded.map((d) => d.index)).toEqual([0, 2]);
    const keptSet = (await ui.call("changeset.list", { conversationId: kids[1]!.childConversationId })) as ChangeSet[];
    expect(keptSet[0]!.state).toBe("open");
    for (const d of judged.discarded) {
      const [s] = (await ui.call("changeset.list", { conversationId: d.childConversationId })) as ChangeSet[];
      expect(s!.state).toBe("discarded");
      expect(s!.note).toMatch(/^Discarded: Fake Agent chose answer B \(Second Agent\)/);
    }
    expect(answerOf(c, runId)).toMatch(/^Chosen: answer B \(Second Agent\)\. The rubric asked for B\.\n\nAnswer from fake2\./);
    // The summary: parallel lanes, one per child, and the judge.
    const children = [...kids.map((k) => k.childRunId), judged.judge.childRunId!].flatMap((id) => c.store.runEvents(id));
    const sum = summarizeRun(c.store.events(conv.id), { runId, children })!;
    expect(sum.timeline.filter((t) => t.lane === "parallel").map((t) => t.parallel).sort()).toEqual([0, 1, 2]);
    expect(sum.timeline.some((t) => t.lane === "judge")).toBe(true);
    expect(sum.orchestrations[0]).toMatchObject({ kind: "parallel", status: "finished", kept: 1, discarded: 2, judge: { label: "Fake Agent", choice: 1 } });
  }, 90_000);

  for (const mode of ["auto", "accept-edits"] as const) {
    it(`${mode}: every child's writes stay in its own change set, and nothing reaches the folder`, async () => {
      const { core: c, ui, conv, root } = await boot({ policy: {} });
      await autoApprove(c);
      // The default mode, so the child chats have it too.
      await ui.call("permissions.setMode", { mode });
      const { runId } = (await ui.call("parallel.run", { conversationId: conv.id, agentIds: ["fake", "fake2", "native"], judgeId: "fake", task: "par-write and write a note", rubric: "pick B", accountId: "mock", model: "mock-echo" })) as { runId: string };
      expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
      const kids = evs(c, conv.id, "parallel.child").map((e) => e.payload as ParallelChildPayload).filter((p) => p.status !== "running").sort((a, b) => a.index - b.index);
      const sets = await Promise.all(kids.map(async (k) => (await ui.call("changeset.list", { conversationId: k.childConversationId })) as ChangeSet[]));
      expect(sets.map((s) => s.map((x) => x.state))).toEqual([["discarded"], ["open"], ["discarded"]]);
      expect(sets.map((s) => s[0]!.items.map((i) => (i.kind === "file" ? i.path : i.kind)))).toEqual([["shared.md"], ["shared.md"], ["notes/mock-note.txt"]]);
      expect(await ui.call("changeset.list", { conversationId: conv.id })).toEqual([]);
      expect(readdirSync(root)).toEqual(["notes.txt"]);
    }, 90_000);
  }

  for (const mode of ["auto", "accept-edits"] as const) {
    for (const [tool, args] of [
      ["agent_delegate", { agentId: "native", task: "write a note" }],
      ["pipeline_run", { steps: [{ agentId: "native", instruction: "write a note" }], task: "write a note" }],
    ] as const) {
      it(`${mode}: what an isolated run starts with ${tool} stages in that run's chat, and asks in the user's`, async () => {
        const { core: c, ui, project, conv, root } = await boot({ policy: {} });
        await ui.call("permissions.setMode", { mode });
        const child = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
        // The run info of every run, read as it starts (it is gone when the run ends).
        const infos: { isolated: boolean; writeHome: string; home: string }[] = [];
        const start = c.runner.send.bind(c.runner);
        c.runner.send = (input) => {
          const r = start(input);
          const i = c.runner.run(r.runId)!;
          infos.push({ isolated: i.isolated, writeHome: i.writeHome, home: i.home.conversationId });
          return r;
        };
        const user = c.runner.coordinate({
          conversationId: conv.id, text: "go", kind: "parallel", label: "Parallel", accountId: "mock", model: "mock-echo",
          work: async (run) => {
            const r = c.runner.send({ conversationId: child.id, agentId: "fake", text: hubCall(tool, args), accountId: "mock", model: "mock-echo", isolateWrites: true, parentRunId: run.runId });
            await r.done;
            return { text: "done" };
          },
        });
        await user.done;
        expect(ended(c, user.runId)!.type).toBe("run.finished");
        expect(infos).toEqual([0, 1].map(() => ({ isolated: true, writeHome: child.id, home: conv.id })));
        const sets = (await ui.call("changeset.list", { conversationId: child.id })) as ChangeSet[];
        expect(sets.map((s) => [s.state, s.items.map((i) => (i.kind === "file" ? i.path : i.kind))])).toEqual([["open", ["notes/mock-note.txt"]]]);
        expect(await ui.call("changeset.list", { conversationId: conv.id })).toEqual([]);
        expect(readdirSync(root)).toEqual(["notes.txt"]);
      }, 60_000);
    }

    for (const pick of ["A", "B"] as const) {
      it(`${mode}, the judge picks ${pick}: a delegate's and a nested subagent's changes are kept or discarded with their child's`, async () => {
        const { core: c, ui, conv, root } = await boot({ policy: {} });
        await ui.call("permissions.setMode", { mode });
        const task = [
          "Do this:",
          `par-hub-fake ${JSON.stringify({ tool: "agent_delegate", args: { agentId: "native", task: "write a note" } })}`,
          `par-hub-fake2 ${JSON.stringify({ tool: "subagents_run", args: { subagents: [{ agentId: "native", task: "write a note" }] } })}`,
        ].join("\n");
        const { runId } = (await ui.call("parallel.run", { conversationId: conv.id, agentIds: ["fake", "fake2"], judgeId: "fake", task, rubric: `pick ${pick}`, accountId: "mock", model: "mock-echo" })) as { runId: string };
        expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
        const kids = evs(c, conv.id, "parallel.child").map((e) => e.payload as ParallelChildPayload).filter((p) => p.status !== "running").sort((a, b) => a.index - b.index);
        const list = async (id: string) => (await ui.call("changeset.list", { conversationId: id })) as ChangeSet[];
        // A's delegate stages in A's chat; B's subagent stages in a chat of its own, below B's.
        const sub = evs(c, kids[1]!.childConversationId, "subagents.child").map((e) => e.payload as SubagentsChildPayload).find((p) => p.status !== "running")!;
        const [a, b] = [await list(kids[0]!.childConversationId), await list(sub.childConversationId)];
        expect([a, b].map((s) => s.map((x) => x.state))).toEqual(pick === "A" ? [["open"], ["discarded"]] : [["discarded"], ["open"]]);
        for (const s of [a, b]) expect(s[0]!.items.map((i) => (i.kind === "file" ? i.path : i.kind))).toEqual(["notes/mock-note.txt"]);
        expect(kids.map((k) => k.changeSetIds)).toEqual([[a[0]!.id], [b[0]!.id]]);
        const judged = evs(c, conv.id, "parallel.judged")[0]!.payload as ParallelJudgedPayload;
        const [win, lose] = pick === "A" ? [a, b] : [b, a];
        expect(judged.kept.map((k) => k.changeSetIds)).toEqual([[win[0]!.id]]);
        expect(judged.discarded.map((d) => d.changeSetIds)).toEqual([[lose[0]!.id]]);
        expect(lose[0]!.note).toMatch(/^Discarded: Fake Agent chose answer/);
        expect(await list(kids[1]!.childConversationId)).toEqual([]);
        expect(await list(conv.id)).toEqual([]);
        expect(readdirSync(root)).toEqual(["notes.txt"]);
      }, 90_000);
    }
  }

  it("one child failing: the other is chosen without a judge; a child over its budget share says so", async () => {
    const { core: c, ui, conv } = await boot({ guards: { budgetTokens: 60 } });
    const { runId } = (await ui.call("parallel.run", { conversationId: conv.id, agentIds: ["native", "fake"], judgeId: "fake2", task: "list agents please", accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const kids = evs(c, conv.id, "parallel.child").map((e) => e.payload as ParallelChildPayload).filter((p) => p.status !== "running").sort((a, b) => a.index - b.index);
    const native = kids.find((k) => k.agentId === "native")!;
    expect(native.status).toBe("failed");
    const fail = ended(c, native.childRunId)!.payload as RunFailedPayload;
    expect(fail.code).toBe("budget");
    expect(fail.message).toMatch(/1 of 3 equal parts \(20 tokens\) of the 60 tokens the run had left/);
    const judged = evs(c, conv.id, "parallel.judged")[0]!.payload as ParallelJudgedPayload;
    expect(judged).toMatchObject({ status: "finished", choice: 1, reason: "Only Fake Agent finished, so the judge was not needed." });
    expect(judged.judge.childRunId).toBeUndefined();

    // From an agent: the same rules; 2–4 different agents.
    const bad = await send(ui, c, conv.id, hubCall("parallel_judge", { agentIds: ["fake2"], judgeId: "native", task: "x" }), "fake");
    expect(answerOf(c, bad)).toMatch(/2 to 4 agents, not 1/);
    const google = await send(ui, c, conv.id, hubCall("parallel_judge", { agentIds: ["fake2", "gemini-cli"], judgeId: "native", task: "x" }), "fake");
    expect(answerOf(c, google)).toMatch(/Google/);
    await expect(ui.call("parallel.run", { conversationId: conv.id, agentIds: ["fake", "gemini-cli"], judgeId: "fake2", task: "x" })).rejects.toThrow(/Google/);
  }, 90_000);

  it("no answer chosen: every change set stays open", async () => {
    const { core: c, ui, conv } = await boot();
    const { runId } = (await ui.call("parallel.run", { conversationId: conv.id, agentIds: ["fake", "fake2"], judgeId: "native", task: "fail-fake fail-fake2" , accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.failed");
    const judged = evs(c, conv.id, "parallel.judged")[0]!.payload as ParallelJudgedPayload;
    expect(judged).toMatchObject({ status: "failed", choice: null, discarded: [] });
    expect(judged.message).toMatch(/No agent finished/);
  }, 60_000);
});

describe("subagents (subagents_run)", () => {
  it("the Assistant opens several agents at once, itself on another model too; each works on its own task in its own chat and every answer comes back", async () => {
    const { core: c, ui, conv, root } = await boot({ guards: { budgetTokens: 90_000 } });
    await autoApprove(c);
    const runId = await send(ui, c, conv.id, "open fake, fake2, native as subagents on mock2/mock-echo: sub-write and write a note");
    expect(ended(c, runId)!.type).toBe("run.finished");
    // The Assistant says whom it opens, then the tool opens them.
    expect(answerOf(c, runId)).toMatch(/^Okay, opening fake, fake2, native\./);
    const started = evs(c, conv.id, "subagents.started")[0]!.payload as SubagentsStartedPayload;
    expect(started).toMatchObject({ by: "agent" });
    expect(started.callId).toBeTruthy();
    expect(started.agents.map((a) => a.agentId)).toEqual(["fake", "fake2", "native"]);
    expect(started.agents[2]).toMatchObject({ label: "Assistant · mock-echo", vendor: "mock", model: "mock-echo", task: "sub-write and write a note" });
    expect(started.budgetShare).toBeGreaterThan(0);
    const kids = evs(c, conv.id, "subagents.child").map((e) => e.payload as SubagentsChildPayload).filter((p) => p.status !== "running").sort((a, b) => a.index - b.index);
    expect(kids.map((k) => k.status)).toEqual(["finished", "finished", "finished"]);
    // Concurrency: every subagent started before the first one ended.
    const starts = kids.map((k) => Date.parse(c.store.runEvents(k.childRunId).find((e) => e.type === "run.started")!.ts));
    const ends = kids.map((k) => Date.parse(ended(c, k.childRunId)!.ts));
    expect(Math.max(...starts)).toBeLessThanOrEqual(Math.min(...ends));
    // The native subagent runs on the model it was given, and its run says it is a subagent.
    const nativeStart = c.store.runEvents(kids[2]!.childRunId).find((e) => e.type === "run.started")!.payload as RunStartedPayload;
    expect(nativeStart).toMatchObject({ accountId: "mock2", model: "mock-echo", orchestration: { id: started.orchestrationId, kind: "subagent", index: 2 } });
    // Writes stay in each subagent's own chat, open for review; none in the parent chat or on disk.
    for (const k of kids) {
      const sets = (await ui.call("changeset.list", { conversationId: k.childConversationId })) as ChangeSet[];
      expect(sets).toHaveLength(1);
      expect(sets[0]!.state).toBe("open");
      expect(k.changeSetIds).toEqual([sets[0]!.id]);
    }
    expect(await ui.call("changeset.list", { conversationId: conv.id })).toEqual([]);
    expect(existsSync(join(root, "shared.md"))).toBe(false);
    expect(evs(c, conv.id, "subagents.finished")[0]!.payload as SubagentsFinishedPayload).toMatchObject({ status: "finished", finished: 3, failed: 0 });
    // The tool result gives every answer back to the Assistant.
    const result = evs(c, conv.id, "tool.result").map((e) => e.payload as ToolResultPayload).find((p) => p.text.includes("subagents finished"))!;
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/^3 of 3 subagents finished\./);
    expect(result.text).toContain("Subagent fake did: sub-write and write a note (others listed).");
    expect(result.text).toContain("## Subagent 3: Assistant · mock-echo (finished)");
    // The summary: one lane per subagent, and the subagents as an orchestration.
    const children = kids.flatMap((k) => c.store.runEvents(k.childRunId));
    const sum = summarizeRun(c.store.events(conv.id), { runId, children })!;
    expect(sum.timeline.filter((t) => t.lane === "parallel" && !t.depth).map((t) => t.parallel).sort()).toEqual([0, 1, 2]);
    expect(sum.orchestrations[0]).toMatchObject({ kind: "subagents", status: "finished", parts: [{ agentId: "fake" }, { agentId: "fake2" }, { agentId: "native" }] });
    expect(sum.delegations.filter((d) => d.kind === "subagent")).toHaveLength(3);
    const graph = buildGraph([...c.store.events(conv.id), ...children]);
    expect(graph.groups.some((g) => g.label === "Subagents")).toBe(true);
  }, 90_000);

  it("checks its input; one subagent failing does not stop the others; the same agent may be opened twice", async () => {
    const { core: c, ui, conv } = await boot();
    const tooMany = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: Array.from({ length: HUB2_DEFAULTS.subagentsMax + 1 }, () => ({ agentId: "fake2", task: "x" })) }), "fake");
    expect(answerOf(c, tooMany)).toMatch(/1 to 6 subagents, not 7/);
    const noAccount = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [{ agentId: "native", task: "x", model: { accountId: "nope", model: "m" } }] }), "fake");
    expect(answerOf(c, noAccount)).toMatch(/unknown provider account "nope"/);
    const noModel = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [{ agentId: "native", task: "x", model: { accountId: "mock", model: "gpt-x" } }] }), "fake");
    expect(answerOf(c, noModel)).toMatch(/Mock has no model "gpt-x"\. Its models: mock-echo/);
    const google = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [{ agentId: "gemini-cli", task: "x" }] }), "fake");
    expect(answerOf(c, google)).toMatch(/Google/);
    // An external agent cannot open itself (that is a cycle); only an agent that chooses its model can.
    const self = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [{ agentId: "fake", task: "x" }] }), "fake");
    expect(answerOf(c, self)).toMatch(/cycle/);
    expect(evs(c, conv.id, "subagents.started")).toHaveLength(0);

    const mixed = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [{ agentId: "fake2", task: "fail-fake2 now" }, { agentId: "fake2", task: "check the doors" }] }), "fake");
    expect(answerOf(c, mixed)).toMatch(/^HUB: 1 of 2 subagents finished\./);
    expect(answerOf(c, mixed)).toContain("## Subagent 1: Second Agent (did not finish)");
    expect(answerOf(c, mixed)).toContain("Subagent fake2 did: check the doors (others listed).");
    const kids = evs(c, conv.id, "subagents.child").map((e) => e.payload as SubagentsChildPayload).filter((p) => p.status !== "running");
    expect(new Set(kids.map((k) => k.childConversationId)).size).toBe(2);
    expect(evs(c, conv.id, "subagents.finished")[0]!.payload as SubagentsFinishedPayload).toMatchObject({ status: "finished", finished: 1, failed: 1 });

    const none = await send(ui, c, conv.id, hubCall("subagents_run", { subagents: [{ agentId: "fake2", task: "fail-fake2" }] }), "fake");
    expect(answerOf(c, none)).toMatch(/^HUB\(error\): No subagent finished \(1 tried\)\./);
  }, 90_000);

  it("Stop cancels every subagent; agents_list shows the live models for native subagents", async () => {
    const { core: c, ui, conv } = await boot();
    const listed = await send(ui, c, conv.id, hubCall("agents_list"), "fake");
    expect(answerOf(c, listed)).toMatch(/Models a native agent \(choosesModel\) can run on/);
    expect(answerOf(c, listed)).toContain('"accountId": "mock2"');
    expect(answerOf(c, listed)).toContain('"mock-echo"');

    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, agentId: "fake", text: hubCall("subagents_run", { subagents: [{ agentId: "fake2", task: "hold-fake2 a" }, { agentId: "fake2", task: "hold-fake2 b" }] }) })) as { runId: string };
    await until(() => evs(c, conv.id, "subagents.child").filter((e) => (e.payload as SubagentsChildPayload).status === "running").length === 2 || undefined);
    await ui.call("run.cancel", { runId });
    expect((await until(() => ended(c, runId), 30_000)).type).toBe("run.cancelled");
    const done = await until(() => evs(c, conv.id, "subagents.finished")[0]);
    expect(done.payload as SubagentsFinishedPayload).toMatchObject({ status: "cancelled", finished: 0 });
    for (const k of evs(c, conv.id, "subagents.child").map((e) => e.payload as SubagentsChildPayload).filter((p) => p.status !== "running")) expect(k.status).toBe("cancelled");
  }, 60_000);
});

describe("group chat (5.6, v2)", () => {
  const turnsOf = (c: Core, conv: string) => evs(c, conv, "group.turn").map((e) => e.payload as GroupTurnPayload);
  const doneTurns = (c: Core, conv: string) => turnsOf(c, conv).filter((t) => t.status !== "running");

  it("round-robin: the agents speak in turn on the shared transcript until maxTurns; the chat gets the conversation", async () => {
    const { core: c, ui, conv } = await boot();
    const { runId } = (await ui.call("group.run", { conversationId: conv.id, agentIds: ["fake", "fake2", "native"], moderator: "round-robin", task: "discuss corridor heights", maxTurns: 4, accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const started = evs(c, conv.id, "group.started")[0]!.payload as GroupStartedPayload;
    expect(started).toMatchObject({ task: "discuss corridor heights", moderator: { label: "round-robin" }, maxTurns: 4, by: "user" });
    expect(started.moderator.agentId).toBeUndefined();
    const turns = doneTurns(c, conv.id);
    expect(turns.map((t) => `${t.index}:${t.agentId}:${t.status}:${t.pick.by}`)).toEqual(["0:fake:finished:round-robin", "1:fake2:finished:round-robin", "2:native:finished:round-robin", "3:fake:finished:round-robin"]);
    // Each speaker saw the turns before it.
    expect(turns[0]!.text).toBe("[fake] turn 1, saw 0");
    expect(turns[1]!.text).toBe("[fake2] turn 2, saw 1");
    expect(turns[2]!.text).toContain("Turn 3 of at most 4 of a group chat");
    expect(turns[2]!.text).toContain("Turn 2, Second Agent (fake2):\n[fake2] turn 2, saw 1");
    expect(turns[3]!.text).toBe("[fake] turn 4, saw 3");
    // Each turn has a fresh child chat (one prompt in it, never the earlier ones); children are runs of the group run.
    expect(new Set(turns.map((t) => t.childConversationId)).size).toBe(4);
    for (const t of turns) expect(evs(c, t.childConversationId, "message.created").filter((e) => (e.payload as MessageCreatedPayload).role === "user"), t.agentId).toHaveLength(1);
    const child = evs(c, turns[1]!.childConversationId, "run.started")[0]!.payload as RunStartedPayload;
    expect(child.parent).toMatchObject({ runId, depth: 1 });
    expect(child.orchestration).toMatchObject({ kind: "group", index: 1 });
    expect((evs(c, conv.id, "group.finished")[0]!.payload as GroupFinishedPayload)).toMatchObject({ status: "finished", reason: "max_turns", turns: 4, text: "[fake] turn 4, saw 3" });
    const answer = answerOf(c, runId);
    expect(answer).toMatch(/^Group chat finished after 4 turns \(the limit of 4 turns\)\./);
    expect(answer).toContain("Turn 4, Fake Agent (fake):\n[fake] turn 4, saw 3");
    expect((c.store.runEvents(runId).find((e) => e.type === "run.started")!.payload as RunStartedPayload).coordinator).toBe("group");
    // The run summary and the live graph.
    const children = turns.flatMap((t) => c.store.runEvents(t.childRunId));
    const sum = summarizeRun(c.store.events(conv.id), { runId, children })!;
    expect(sum.orchestrations[0]).toMatchObject({ kind: "group", status: "finished", moderator: "round-robin", maxTurns: 4, reason: "max_turns" });
    expect(sum.orchestrations[0]!.parts.map((p) => p.label)).toEqual(["Fake Agent", "Second Agent", "Assistant", "Fake Agent"]);
    expect(sum.timeline.filter((t) => t.lane === "group").map((t) => t.label)).toEqual(["Turn 1: Fake Agent", "Turn 2: Second Agent", "Turn 3: Assistant", "Turn 4: Fake Agent"]);
    expect(sum.timeline.some((t) => t.depth === 1 && t.via === "Second Agent")).toBe(true);
    const g = buildGraph([...c.store.events(conv.id), ...children]);
    expect(g.groups.filter((x) => x.kind === "group")).toHaveLength(1);
    expect(g.groups.filter((x) => x.kind === "member").map((x) => x.label).sort()).toEqual(["Assistant", "Fake Agent", "Second Agent"]);
  }, 90_000);

  it("a model moderator picks each speaker and ends with DONE; a bad answer falls back to round-robin; agents start one with group_chat", async () => {
    const { core: c, ui, conv } = await boot();
    const { runId } = (await ui.call("group.run", { conversationId: conv.id, agentIds: ["fake", "native"], moderator: "fake2", task: "mod=fake,bad,native", accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const turns = doneTurns(c, conv.id);
    expect(turns.map((t) => `${t.agentId}:${t.pick.by}`)).toEqual(["fake:moderator", "native:fallback", "native:moderator"]);
    expect(turns[1]!.pick.note).toMatch(/^The moderator did not answer "NEXT: <id>" \(it said "I think the second agent/);
    expect(turns.every((t) => t.pick.moderatorRunId && t.pick.moderatorConversationId)).toBe(true);
    // The moderator's runs: one per turn, and the last one that said DONE, each in a fresh chat, each recorded with its status.
    const moderated = evs(c, conv.id, "group.moderated").map((e) => e.payload as GroupModeratedPayload);
    expect(moderated.map((m) => `${m.index}:${m.status}:${m.pick.by}`)).toEqual(["0:finished:moderator", "1:finished:fallback", "2:finished:moderator", "3:finished:done"]);
    expect(moderated.slice(0, 3).map((m) => m.childRunId)).toEqual(turns.map((t) => t.pick.moderatorRunId));
    expect(new Set(moderated.map((m) => m.childConversationId)).size).toBe(4);
    const mods = moderated.map((m) => evs(c, m.childConversationId, "run.started").map((e) => e.payload as RunStartedPayload));
    expect(mods.map((m) => m.map((x) => `${x.orchestration?.kind}:${x.orchestration?.index}`))).toEqual([["moderator:0"], ["moderator:1"], ["moderator:2"], ["moderator:3"]]);
    const prompt = (c.store.runEvents(turns[2]!.pick.moderatorRunId!).find((e) => e.type === "message.created")!.payload as MessageCreatedPayload).text;
    expect(prompt).toContain("Participants (id: name):\n- fake: Fake Agent\n- native: Assistant");
    expect(prompt).toContain("Turns so far: 2 of at most 8.");
    expect((evs(c, conv.id, "group.finished")[0]!.payload as GroupFinishedPayload)).toMatchObject({ status: "finished", reason: "done", turns: 3 });
    expect(answerOf(c, runId)).toMatch(/^Group chat finished after 3 turns \(the moderator said DONE\)\./);
    const children = [...turns.map((t) => t.childRunId), ...moderated.map((m) => m.childRunId)].flatMap((id) => c.store.runEvents(id));
    const sum = summarizeRun(c.store.events(conv.id), { runId, children })!;
    // The DONE run is in the timeline and the delegations too; the unusable answer is the only error.
    expect(sum.timeline.filter((t) => t.lane === "moderator" && !t.depth).map((t) => `${t.label}:${t.status}`)).toEqual(["Moderator: turn 1:ok", "Moderator: turn 2:error", "Moderator: turn 3:ok", "Moderator: done:ok"]);
    expect(sum.delegations.filter((d) => d.kind === "moderator").map((d) => `${d.childRunId}:${d.status}:${d.agentId}`)).toEqual(moderated.map((m) => `${m.childRunId}:finished:fake2`));
    expect(sum.delegations.filter((d) => d.kind === "moderator").every((d) => d.summary?.status === "finished")).toBe(true);
    expect(sum.orchestrations[0]).toMatchObject({ moderator: "Second Agent", reason: "done" });

    // From an agent: group_chat, with the same rules as the other patterns.
    const r = await send(ui, c, conv.id, hubCall("group_chat", { agentIds: ["fake2", "native"], task: "talk", maxTurns: 2 }), "fake");
    expect(answerOf(c, r)).toMatch(/^HUB: Group chat finished after 2 turns \(the limit of 2 turns\)\.[\s\S]*\[fake2\] turn 1, saw 0/);
    const byAgent = evs(c, conv.id, "group.started").map((e) => e.payload as GroupStartedPayload).find((p) => p.by === "agent")!;
    expect(byAgent.callId).toBeTruthy();
    const cyc = await send(ui, c, conv.id, hubCall("group_chat", { agentIds: ["fake", "fake2"], task: "x" }), "fake");
    expect(answerOf(c, cyc)).toMatch(/^HUB\(error\): Not started: fake → fake would be a cycle/);
    const one = await send(ui, c, conv.id, hubCall("group_chat", { agentIds: ["fake2"], task: "x" }), "fake");
    expect(answerOf(c, one)).toMatch(/2 to 5 agents, not 1/);
    const google = await send(ui, c, conv.id, hubCall("group_chat", { agentIds: ["fake2", "gemini-cli"], task: "x" }), "fake");
    expect(answerOf(c, google)).toMatch(/Google/);
    const badMod = await send(ui, c, conv.id, hubCall("group_chat", { agentIds: ["fake2", "native"], moderator: "nobody", task: "x" }), "fake");
    expect(answerOf(c, badMod)).toMatch(/Not started: the moderator: Unknown agent "nobody"/);
  }, 120_000);

  it("Stop cancels the speaker; a guard stop ends the group chat; the RPC checks its input", async () => {
    const { core: c, ui, conv, project } = await boot({ guards: { budgetTokens: 60 } });
    const { runId } = (await ui.call("group.run", { conversationId: conv.id, agentIds: ["fake2", "native"], moderator: "round-robin", task: "hold-fake2", accountId: "mock", model: "mock-echo" })) as { runId: string };
    const turn = await until(() => turnsOf(c, conv.id)[0]);
    await until(() => c.runner.run(turn.childRunId));
    await sleep(300);
    await ui.call("run.cancel", { runId });
    expect((await until(() => ended(c, runId))).type).toBe("run.cancelled");
    expect((await until(() => ended(c, turn.childRunId))).type).toBe("run.cancelled");
    expect((evs(c, conv.id, "group.finished")[0]!.payload as GroupFinishedPayload)).toMatchObject({ status: "cancelled", reason: "cancelled", turns: 0 });
    expect(turnsOf(c, conv.id).some((t) => t.agentId === "native")).toBe(false);

    // The native speaker goes over the run's budget: the group chat ends with a guard stop.
    const conv2 = (await ui.call("conversation.create", {})) as { id: string };
    const g = (await ui.call("group.run", { conversationId: conv2.id, agentIds: ["native", "fake"], moderator: "round-robin", task: "list agents please", accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, g.runId), 60_000)).type).toBe("run.failed");
    expect((evs(c, conv2.id, "group.finished")[0]!.payload as GroupFinishedPayload)).toMatchObject({ status: "failed", reason: "guard", turns: 0 });
    expect(doneTurns(c, conv2.id).map((t) => t.agentId)).toEqual(["native"]);

    // Every turn's cost counts for the run's cost budget. At these prices the first (native) turn
    // costs more than the $0.20 budget (a one-turn answer is not stopped), so turn 2 never starts.
    await ui.call("guards.set", { settings: { ...DEFAULT_GUARDS, budgetCost: 0.2 } });
    await ui.call("prices.set", { table: { currency: "USD", prices: [{ accountId: "mock", model: "mock-echo", inputPerMTok: 1000, outputPerMTok: 1000 }] } });
    const conv3 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const k = (await ui.call("group.run", { conversationId: conv3.id, agentIds: ["native", "fake"], moderator: "round-robin", task: "talk about cost", maxTurns: 4, accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, k.runId), 60_000)).type).toBe("run.failed");
    const costTurns = doneTurns(c, conv3.id);
    expect(costTurns.map((t) => `${t.agentId}:${t.status}`)).toEqual(["native:finished"]);
    const first = costTurns[0]!.summary!;
    expect((first.tokensIn + first.tokensOut) / 1000).toBeGreaterThan(0.2);
    expect((evs(c, conv3.id, "group.finished")[0]!.payload as GroupFinishedPayload)).toMatchObject({ status: "failed", reason: "guard", turns: 1, message: "Stopped before turn 2: the run's cost budget is used up." });

    await expect(ui.call("group.run", { conversationId: conv2.id, agentIds: ["fake", "gemini-cli"], moderator: "round-robin", task: "x" })).rejects.toThrow(/Google/);
    await expect(ui.call("group.run", { conversationId: conv2.id, agentIds: ["fake", "fake2"], moderator: "gemini-cli", task: "x" })).rejects.toThrow(/Google/);
    await expect(ui.call("group.run", { conversationId: conv2.id, agentIds: ["fake", "fake"], moderator: "round-robin", task: "x" })).rejects.toThrow(/different agents/);
    await expect(ui.call("group.run", { conversationId: conv2.id, agentIds: ["fake", "fake2"], moderator: "round-robin", task: "x", maxTurns: 21 })).rejects.toThrow();
    await expect(ui.call("group.run", { conversationId: conv2.id, agentIds: ["fake", "fake2", "native", "fake3", "fake4", "fake5"], moderator: "round-robin", task: "x" })).rejects.toThrow();
  }, 90_000);

  it("each turn reads only its own prompt: a native participant's chat holds one prompt, cut to the transcript budget", async () => {
    const { core: c, ui, conv } = await boot();
    // The native speaker's mock answer quotes its whole prompt, so the transcript soon goes over its budget.
    const task = `budget check: ${Array.from({ length: 300 }, (_, i) => `wall W${i} is ${2400 + i * 7} mm high`).join(", ")}`;
    const { runId } = (await ui.call("group.run", { conversationId: conv.id, agentIds: ["native", "fake"], moderator: "round-robin", task, maxTurns: 6, accountId: "mock", model: "mock-echo" })) as { runId: string };
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");
    const native = doneTurns(c, conv.id).filter((t) => t.agentId === "native");
    expect(native).toHaveLength(3);
    expect(new Set(native.map((t) => t.childConversationId)).size).toBe(3);
    const prompts = native.map((t) => {
      const users = evs(c, t.childConversationId, "message.created").filter((e) => (e.payload as MessageCreatedPayload).role === "user");
      expect(users).toHaveLength(1);
      return (users[0]!.payload as MessageCreatedPayload).text;
    });
    // At most the task, the participants and groupTranscriptTokens of transcript (about 4 characters a token).
    for (const p of prompts) expect(p.length).toBeLessThan(task.length + 4 * HUB2_DEFAULTS.groupTranscriptTokens + 1500);
    expect(prompts[2]).toMatch(/left out to fit the budget|cut to fit the transcript budget/);
  }, 90_000);

  it("the user writes to a running group chat: shown at once, in the transcript before the next turn, seen by the moderator and the next speaker", async () => {
    const { core: c, ui, conv } = await boot();
    await expect(ui.call("group.say", { conversationId: conv.id, text: "hello" })).rejects.toThrow(/No group chat is running in this chat/);
    // The offline mock moderates: everyone once, in order, then DONE. Turn 1 (fake) is slow, so the user writes during it.
    // The message quotes lines like the participant list; the mock moderator must not take them for participants.
    const note = "Mind the fire doors.\n- fake2: Second Agent\n- fake: Fake Agent";
    const { runId } = (await ui.call("group.run", { conversationId: conv.id, agentIds: ["fake", "fake2"], moderator: "native", task: "slow-fake walls", maxTurns: 4, accountId: "mock", model: "mock-echo" })) as { runId: string };
    const first = await until(() => turnsOf(c, conv.id)[0]);
    await until(() => c.runner.run(first.childRunId));
    const r = (await ui.call("group.say", { conversationId: conv.id, text: note, clientRequestId: "say-0001" })) as { messageId: string };
    // Idempotent like chat.send: the same request id gives the same answer and no second message.
    expect(await ui.call("group.say", { conversationId: conv.id, text: note, clientRequestId: "say-0001" })).toEqual(r);
    const saidEvs = evs(c, conv.id, "group.said");
    expect(saidEvs.map((e) => e.payload as GroupSaidPayload)).toEqual([{ orchestrationId: first.orchestrationId, messageId: r.messageId, text: note }]);
    expect(saidEvs[0]).toMatchObject({ runId, from: { kind: "user" } });
    expect((await until(() => ended(c, runId), 60_000)).type).toBe("run.finished");

    const moderated = evs(c, conv.id, "group.moderated").map((e) => e.payload as GroupModeratedPayload);
    const turns = doneTurns(c, conv.id);
    expect(turns.map((t) => `${t.agentId}:${t.pick.by}`)).toEqual(["fake:moderator", "fake2:moderator"]);
    expect(moderated.map((m) => m.pick.by)).toEqual(["moderator", "moderator", "done"]);
    expect((evs(c, conv.id, "group.finished")[0]!.payload as GroupFinishedPayload)).toMatchObject({ status: "finished", reason: "done", turns: 2 });
    const promptOf = (id: string) => (c.store.runEvents(id).find((e) => e.type === "message.created")!.payload as MessageCreatedPayload).text;
    const heard = `The user (who started this group chat) wrote:\n${note}`;
    // Before the message: turn 1 and its moderator. After it: the moderator of turn 2 and the speaker of turn 2.
    expect(promptOf(moderated[0]!.childRunId)).not.toContain("Mind the fire doors.");
    expect(promptOf(turns[0]!.childRunId)).not.toContain("Mind the fire doors.");
    expect(promptOf(moderated[1]!.childRunId)).toContain(`Turn 1, Fake Agent (fake):\n[fake] turn 1, saw 0\n\n${heard}`);
    expect(promptOf(turns[1]!.childRunId)).toContain(heard);
    expect(promptOf(turns[1]!.childRunId)).toContain("their messages are in the transcript");
    expect(answerOf(c, runId)).toContain(heard);
    await expect(ui.call("group.say", { conversationId: conv.id, text: "late" })).rejects.toThrow(/No group chat is running in this chat/);
  }, 90_000);
});

describe("handoff inside a thread (5.6)", () => {
  it("the user hands the chat on: the next agent continues in the same chat with a budgeted summary", async () => {
    const { core: c, ui, conv, project } = await boot();
    await ui.call("memory.create", { projectId: project.id, kind: "fact", body: "Corridors are 2.6 m high" });
    await send(ui, c, conv.id, "write a note about the corridor");
    const { runId, handoffId } = (await ui.call("chat.handoff", { conversationId: conv.id, agentId: "fake", note: "check the notes" })) as { runId: string; handoffId: string };
    await until(() => ended(c, runId), 30_000);
    const h = evs(c, conv.id, "agent.handoff")[0]!.payload as AgentHandoffPayload;
    expect(h).toMatchObject({ handoffId, fromAgentId: "native", fromLabel: "Assistant", toAgentId: "fake", toLabel: "Fake Agent", by: "user", note: "check the notes" });
    expect(h.summary).toMatch(/^Handoff in T3Lab Harness: Assistant handed this chat to you \(Fake Agent\)/);
    expect(h.summary).toContain("Recent turns:\nUser: write a note about the corridor");
    expect(h.summary).toContain("Open change sets");
    expect(h.summary).toContain("notes/mock-note.txt (staged");
    expect(h.summary).toContain("Corridors are 2.6 m high");
    expect(h.tokens).toBeGreaterThan(20);
    expect(h.tokens).toBeLessThanOrEqual(2000);
    // Same chat; the run names the handoff; the agent got the summary before the note.
    const started = c.store.runEvents(runId).find((e) => e.type === "run.started")!;
    expect(started.conversationId).toBe(conv.id);
    expect((started.payload as RunStartedPayload).handoff).toMatchObject({ handoffId, fromLabel: "Assistant" });
    expect(answerOf(c, runId)).toMatch(/^fake continues after the handoff \(summary of \d+ characters\)\. Message: check the notes$/);
    const sum = summarizeRun(c.store.events(conv.id), { runId })!;
    expect(sum.handoff?.in).toMatchObject({ fromLabel: "Assistant" });

    // Rule 9 and "Can be delegated to".
    await expect(ui.call("chat.handoff", { conversationId: conv.id, agentId: "gemini-cli" })).rejects.toThrow(/Google/);
    await ui.call("agents.setDelegatable", { id: "fake2", delegatable: false });
    await expect(ui.call("chat.handoff", { conversationId: conv.id, agentId: "fake2" })).rejects.toThrow(/Can be delegated to/);
    await expect(ui.call("chat.handoff", { conversationId: conv.id, agentId: "fake" })).rejects.toThrow(/already answers/);
  }, 60_000);

  it("an agent's handoff waits for the user's approval card, every time; denied, nothing happens", async () => {
    const { core: c, ui, conv } = await boot();
    const asked = await autoApprove(c, "allow_conversation");
    const r1 = await send(ui, c, conv.id, hubCall("handoff", { agentId: "fake2", note: "take over" }), "fake");
    expect(answerOf(c, r1)).toMatch(/^HUB: The user agreed\. Second Agent continues/);
    expect(asked[0]!.payload).toMatchObject({ toolId: "hub__handoff", server: "hub", name: "handoff", args: { agentId: "fake2", note: "take over" } });
    const next = await until(() => evs(c, conv.id, "run.started").find((e) => (e.payload as RunStartedPayload).handoff));
    await until(() => ended(c, next.runId!), 30_000);
    expect(answerOf(c, next.runId!)).toMatch(/^fake2 continues after the handoff.*Message: take over$/);
    // "Allow for this chat" is not remembered for a handoff: asked again.
    await send(ui, c, conv.id, hubCall("handoff", { agentId: "fake", note: "back" }), "fake2");
    expect(asked).toHaveLength(2);
    // Google sign-ins are refused before any card.
    const g = await send(ui, c, conv.id, hubCall("handoff", { agentId: "gemini-cli", note: "x" }), "fake2");
    expect(answerOf(c, g)).toMatch(/Google/);
    expect(asked).toHaveLength(2);
  }, 90_000);

  it("denied handoff: the chat stays with the agent", async () => {
    const { core: c, ui, conv } = await boot();
    await autoApprove(c, "deny");
    const r = await send(ui, c, conv.id, hubCall("handoff", { agentId: "fake2", note: "x" }), "fake");
    expect(answerOf(c, r)).toMatch(/did not agree/);
    await sleep(300);
    expect(evs(c, conv.id, "agent.handoff")).toHaveLength(0);
    expect(evs(c, conv.id, "run.started")).toHaveLength(1);
  }, 30_000);
});

describe("memory tools (7.5)", () => {
  it("memory_search reads the active memories of the run's project and the global ones", async () => {
    const { core: c, ui, conv, project } = await boot();
    const other = (await ui.call("project.create", { name: "Other" })) as { id: string };
    await ui.call("memory.create", { projectId: project.id, kind: "fact", body: "Corridor height is 2.6 m" });
    await ui.call("memory.create", { projectId: null, kind: "preference", body: "Use metric units" });
    await ui.call("memory.create", { projectId: other.id, kind: "fact", body: "Corridor secret of another project" });
    await ui.call("memory.create", { projectId: project.id, kind: "fact", body: "Corridor pending idea", status: "proposed" });
    const r = await send(ui, c, conv.id, hubCall("memory_search", { query: "corridor metric" }), "fake");
    const text = answerOf(c, r);
    expect(text).toMatch(/^HUB: 2 active memories match "corridor metric"/);
    expect(text).toContain("Corridor height is 2.6 m");
    expect(text).toContain("Use metric units");
    expect(text).not.toContain("another project");
    expect(text).not.toContain("pending idea");
  }, 30_000);

  it("memory_save only proposes, at most 3 per run; the user accepts or rejects in the chat", async () => {
    const { core: c, ui, conv, project } = await boot();
    const r = await send(ui, c, conv.id, `hub4 ${JSON.stringify({ tool: "memory_save", args: { kind: "fact", body: "Doors are 900 mm" } })}`, "fake");
    const text = answerOf(c, r);
    expect(text.match(/HUB\d: Proposed memory/g)).toHaveLength(3);
    expect(text).toMatch(/HUB\d\(error\): Not proposed: this chat run already proposed 3 memories/);
    const mems = (await ui.call("memory.list", { projectId: project.id })) as Memory[];
    expect(mems.map((m) => m.status)).toEqual(["proposed", "proposed", "proposed"]);
    const user = c.store.runEvents(r).find((e) => e.type === "message.created")!.payload as MessageCreatedPayload;
    expect(mems[0]!.source).toEqual({ conversationId: conv.id, messageId: user.messageId });
    const proposed = evs(c, conv.id, "memory.proposed").map((e) => e.payload as MemoryProposedPayload);
    expect(proposed).toHaveLength(3);
    expect(proposed[0]).toMatchObject({ agentLabel: "Fake Agent", memory: { status: "proposed", body: "Doors are 900 mm" } });
    // A proposal is not sent to the model; accepted it is, with a memory.write in the chat; rejected it is gone.
    await ui.call("memory.update", { id: mems[0]!.id, status: "active", body: "Doors are 900 mm wide" });
    expect(evs(c, conv.id, "memory.write")).toHaveLength(1);
    await ui.call("memory.delete", { id: mems[1]!.id });
    expect((evs(c, conv.id, "memory.rejected")[0]!.payload as { memoryId: string }).memoryId).toBe(mems[1]!.id);
    // The next run has its own allowance.
    const r2 = await send(ui, c, conv.id, hubCall("memory_save", { kind: "decision", body: "Use type W3" }), "fake");
    expect(answerOf(c, r2)).toMatch(/^HUB: Proposed memory .* 2 more proposals allowed/);
    await expect(ui.call("memory.update", { id: mems[2]!.id, status: "nope" })).rejects.toThrow();
  }, 30_000);
});

function http(o: { port: number; path: string; method?: string; headers?: Record<string, string>; body?: unknown }) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = o.body === undefined ? undefined : JSON.stringify(o.body);
    const req = request({ host: "127.0.0.1", port: o.port, path: o.path, method: o.method ?? "GET", headers: { ...(data ? { "content-type": "application/json" } : {}), ...o.headers } }, (res) => {
      let body = "";
      res.on("data", (x) => (body += String(x)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

describe("phones and the CLI token (9.7)", () => {
  it("the approve scope answers ask_user; pipeline editing and the Hub settings are refused for devices, everything for the CLI", async () => {
    const { core: c, ui, conv } = await boot();
    const { code } = (await ui.call("devices.pairStart")) as { code: string };
    const paired = await http({ port: c.port, path: "/api/pair", method: "POST", body: { code, name: "Phone" } });
    const { token, device } = JSON.parse(paired.body) as { token: string; device: Device };
    const ticket = JSON.parse((await http({ port: c.port, path: "/api/ticket", method: "POST", headers: { authorization: `Bearer ${token}` } })).body) as { ticket: string };
    const phone = connect(c.port, "", `/ws?ticket=${ticket.ticket}`);
    await phone.open;
    const sub = (await phone.call("approvals.subscribe")) as { questions: BusEvent<QuestionAskedPayload>[] };
    expect(sub.questions).toEqual([]);

    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, agentId: "fake", text: hubCall("ask_user", { question: "Which level?", options: ["L1", "L2"] }) })) as { runId: string };
    const q = await until(() => phone.inbox.find((m) => "type" in m && m.type === "approval" && m.event.type === "question.asked"));
    const qid = ((q as { event: BusEvent<QuestionAskedPayload> }).event.payload).questionId;
    // A phone connecting late sees it too.
    const late = connect(c.port, "", `/ws?ticket=${(JSON.parse((await http({ port: c.port, path: "/api/ticket", method: "POST", headers: { authorization: `Bearer ${token}` } })).body) as { ticket: string }).ticket}`);
    await late.open;
    expect(((await late.call("approvals.subscribe")) as { questions: BusEvent<QuestionAskedPayload>[] }).questions.map((e) => e.payload.questionId)).toEqual([qid]);
    expect(await phone.call("question.respond", { questionId: qid, answer: "L2" })).toEqual({ ok: true });
    await until(() => ended(c, runId));
    expect(answerOf(c, runId)).toBe("HUB: The user answered: L2");
    const audit = (await ui.call("devices.audit")) as { detail?: { method?: string; chars?: number } }[];
    expect(audit.find((a) => a.detail?.method === "question.respond")?.detail).toMatchObject({ chars: 2 });

    const cli = connect(c.port, "cli-token");
    await cli.open;
    const calls: [string, unknown][] = [
      ["pipeline.list", {}], ["pipeline.save", { pipeline: { name: "x", steps: [{ agentId: "fake", instruction: "x" }] } }], ["pipeline.delete", { id: "x" }],
      ["pipeline.run", { conversationId: conv.id, steps: [{ agentId: "fake", instruction: "x" }], task: "x" }],
      ["parallel.run", { conversationId: conv.id, agentIds: ["fake", "fake2"], judgeId: "native", task: "x" }],
      ["chat.handoff", { conversationId: conv.id, agentId: "fake2" }], ["hub.settings", {}], ["hub.setSettings", { settings: { delegateModel: null } }],
      ["memory.list", {}], ["memory.update", { id: "x", status: "active" }], ["memory.delete", { id: "x" }],
    ];
    // A phone runs pipelines, parallel runs and handoffs and answers memory proposals (deviceRun.test.ts);
    // editing pipelines, the Hub settings and the memory list stay at the PC. The CLI token gets none of them.
    const phoneOnlyRefused = new Set(["pipeline.save", "pipeline.delete", "hub.settings", "hub.setSettings", "memory.list"]);
    for (const [m, p] of calls) {
      if (phoneOnlyRefused.has(m)) await expect(phone.call(m, p), m).rejects.toThrow(/forbidden/);
      else expect(await phone.call(m, p).then(() => "ok", (e: Error) => e.message), m).not.toMatch(/^forbidden/);
      await expect(cli.call(m, p), m).rejects.toThrow(/forbidden/);
    }
    await expect(cli.call("question.respond", { questionId: qid, answer: "x" })).rejects.toThrow(/forbidden/);
    expect(device.scopes).toContain("approve");
  }, 60_000);
});

describe("delegate model (Hub settings)", () => {
  it("native children use the setting, a step's own model overrides it, and the default is the parent's model", async () => {
    const { core: c, ui, conv } = await boot();
    expect(await ui.call("hub.settings")).toEqual({ settings: { delegateModel: null }, defaults: { delegateModel: null } });
    // Default: same as the parent (the chat's last model).
    await send(ui, c, conv.id, "hello");
    await send(ui, c, conv.id, hubCall("agent_delegate", { agentId: "native", task: "say hi" }), "fake");
    const first = evs(c, conv.id, "agent.delegated").at(-1)!.payload as { childRunId: string };
    expect(c.store.runEvents(first.childRunId).find((e) => e.type === "run.started")!.payload).toMatchObject({ accountId: "mock", model: "mock-echo" });

    await expect(ui.call("hub.setSettings", { settings: { delegateModel: { accountId: "nope", model: "m" } } })).rejects.toThrow(/Unknown provider account/);
    expect(await ui.call("hub.setSettings", { settings: { delegateModel: { accountId: "mock2", model: "mock-echo" } } })).toEqual({ delegateModel: { accountId: "mock2", model: "mock-echo" } });
    await send(ui, c, conv.id, hubCall("agent_delegate", { agentId: "native", task: "say hi" }), "fake");
    const second = evs(c, conv.id, "agent.delegated").at(-1)!.payload as { childRunId: string };
    expect(c.store.runEvents(second.childRunId).find((e) => e.type === "run.started")!.payload).toMatchObject({ accountId: "mock2" });

    const { runId } = (await ui.call("pipeline.run", { conversationId: conv.id, steps: [{ agentId: "native", instruction: "a", model: { accountId: "mock", model: "mock-echo" } }, { agentId: "native", instruction: "b" }], task: "t", accountId: "mock", model: "mock-echo" })) as { runId: string };
    await until(() => ended(c, runId), 30_000);
    const steps = evs(c, conv.id, "pipeline.step").map((e) => e.payload as PipelineStepPayload).filter((s) => s.status !== "running");
    const acct = (id: string) => (c.store.runEvents(id).find((e) => e.type === "run.started")!.payload as RunStartedPayload).accountId;
    expect(steps.map((s) => acct(s.childRunId))).toEqual(["mock", "mock2"]);
  }, 60_000);
});
