/**
 * Scheduled runs (roadmap/j-scheduled-checks.md, J04 / J.3.5): read tools and ask_later only, never a
 * write or ask_user, approvals refused instead of asked, background priority, the schedule's limits
 * as run guards, lane "auto" on host calls, and the outcome recorded in schedule_run.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_GUARDS,
  type BusEvent,
  type ChatRequest,
  type ProviderAdapter,
  type QuestionAskedPayload,
  type Schedule,
  type ScheduleInput,
  type ScheduleRunPayload,
  type ToolResultPayload,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AgentRegistry } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { Hub } from "../src/hub/hub.js";
import { HubToolServer } from "../src/hub/tools.js";
import { limitsFor } from "../src/orchestrator/guards.js";
import { ASK_LATER_TOOL_ID, Runner, scheduledLimits } from "../src/orchestrator/runner.js";
import { RunScheduler } from "../src/orchestrator/scheduler.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { startScheduledRun } from "../src/schedules/run.js";
import { ScheduleStore } from "../src/schedules/store.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../src/tools/types.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

/** One read tool and one write tool; it records what reached it. */
class FakeServer implements ToolServer {
  readonly id = "fake";
  readonly label = "Fake";
  readonly kind = "builtin" as const;
  readonly calls: string[] = [];
  async start() {}
  async stop() {}
  info() {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready" as const, toolCount: 2 };
  }
  listTools(): ToolDef[] {
    const schema = { type: "object", properties: {}, additionalProperties: false } as const;
    return [
      { name: "count", description: "Count things", inputSchema: schema, risk: "read" },
      { name: "change", description: "Change something", inputSchema: schema, risk: "write" },
    ];
  }
  async call(name: string, _args: unknown, _ctx: CallContext): Promise<ToolOutput> {
    this.calls.push(name);
    return { text: `${name} ran`, isError: false };
  }
}

type Call = { name: string; args?: unknown };

/**
 * A mock provider ("test-model") that makes the given tool calls, one batch per model turn, and then
 * answers; it records the tools it was offered each turn.
 */
function scripted(turns: Call[][], seen: string[][], usage = 0): ProviderAdapter {
  return {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      seen.push((req.tools ?? []).map((t) => t.name));
      // Model turns since the last user message (the schedule's chat keeps earlier runs).
      const lastUser = req.messages.map((m) => m.role).lastIndexOf("user");
      const turn = req.messages.slice(lastUser + 1).filter((m) => m.role === "assistant").length;
      if (usage) yield { type: "usage", inputTokens: usage, outputTokens: 1 };
      const calls = turns[turn];
      if (calls?.length) {
        for (const [i, c] of calls.entries()) {
          yield { type: "tool_call_start", id: `t${turn}_${i}`, name: c.name };
          yield { type: "tool_call_end", id: `t${turn}_${i}`, args: c.args ?? {} };
        }
        yield { type: "finish", reason: "tool_calls" };
        return;
      }
      yield { type: "text_delta", text: "Checked." };
      yield { type: "finish", reason: "stop" };
    },
  };
}

const open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((a) => a.close()));
});

function setup(adapter: ProviderAdapter, extra: ToolServer[] = []) {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, adapter);
  const server = new FakeServer();
  const tools = new ToolHost();
  tools.add(server);
  for (const s of extra) tools.add(s);
  // Ask (an IT policy cap now; a user picks Accept edits or Auto), as chats were before.
  const permissions = new PermissionEngine({ policy: { maxMode: "ask" } });
  const scheduler = new RunScheduler();
  let hub: Hub | undefined;
  const runner = new Runner(store, bus, providers, tools, permissions, { agents: new AgentRegistry(), scheduler });
  tools.add(new HubToolServer(() => hub, () => runner));
  const schedules = new ScheduleStore(db);
  hub = new Hub({ store, bus, runner, schedules });
  const project = store.createProject("Tower", "", mkdtempSync(join(tmpdir(), "t3-sched-")));
  const save = (over: Partial<ScheduleInput> = {}): Schedule =>
    schedules.save(
      {
        projectId: project.id, title: "Nightly review", enabled: true,
        when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] }, target: { kind: "folder" }, checks: "none",
        agent: { agentId: "native", accountId: "mock", model: "test-model", prompt: "Review the model and file questions." },
        limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 }, catchUp: "once",
        ...over,
      },
      { kind: "user", id: "user", label: "You" },
    );
  const begin = (s: Schedule) => schedules.createRun({ scheduleId: s.id, dueAt: new Date().toISOString(), state: "running" });
  const deps = { runner, store, bus, schedules };
  return { db, store, bus, runner, hub, schedules, server, permissions, scheduler, project, save, begin, deps };
}

const results = (store: Store, runId: string) =>
  store.runEvents(runId).filter((e) => e.type === "tool.result" || e.type === "tool.error").map((e) => e.payload as ToolResultPayload);
const ask = (question: string, ids?: number[]): Call => ({
  name: ASK_LATER_TOOL_ID,
  args: { question, choices: [{ label: "Open a chat to fix", follow_up: "Fix it" }, { label: "Not a problem" }], ...(ids ? { objects: { host: "revit", document: "Tower.rvt", ids } } : {}) },
});

describe("scheduled run: tools (J.3.5)", () => {
  it("offers read tools and ask_later only; a write tool and ask_user are refused even when the model names them, whatever the chat's mode", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[{ name: "fake__count" }, { name: "fake__change" }, { name: "hub__ask_user", args: { question: "May I?" } }, { name: "hub__agent_delegate", args: { agentId: "x", task: "y" } }]], seen));
    const s = t.save();
    const conv = t.store.createConversation("Schedule", t.project.id);
    t.schedules.setConversation(s.id, conv.id);
    // Auto in the chat lends a scheduled run nothing.
    t.permissions.setPolicy({});
    t.permissions.setMode("auto", conv.id);
    const h = startScheduledRun(t.deps, t.schedules.get(s.id)!, t.begin(s));
    const run = await h.done;

    expect(h.conversationId).toBe(conv.id);
    expect(seen[0]).toContain("fake__count");
    expect(seen[0]).toContain(ASK_LATER_TOOL_ID);
    for (const name of ["fake__change", "hub__ask_user", "hub__agent_delegate", "hub__pipeline_run", "hub__subagents_run", "hub__handoff", "hub__memory_save", "hub__agents_list"]) expect(seen[0]).not.toContain(name);
    expect(t.server.calls).toEqual(["count"]);
    const r = results(t.store, h.runId!);
    expect(r.find((x) => x.toolId === "fake__change")).toMatchObject({ isError: true, text: expect.stringMatching(/^Not allowed/) });
    expect(r.find((x) => x.toolId === "hub__ask_user")).toMatchObject({ isError: true });
    expect(r.find((x) => x.toolId === "hub__agent_delegate")).toMatchObject({ isError: true });
    // Nothing was asked of the user: no approval card, no blocking question.
    expect(t.store.events(conv.id).some((e) => e.type === "permission.requested" || e.type === "question.asked")).toBe(false);
    expect(run).toMatchObject({ state: "done", runId: h.runId });
  });

  it("a read tool that would ask is refused at once, never left waiting", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[{ name: "fake__count" }]], seen));
    // A rule that makes the read tool ask.
    t.permissions.addRule({ effect: "ask", scope: "global", tool: "fake__count" });
    const s = t.save();
    const h = startScheduledRun(t.deps, s, t.begin(s));
    const run = await h.done;
    expect(t.server.calls).toEqual([]);
    expect(results(t.store, h.runId!)[0]).toMatchObject({ isError: true, text: expect.stringMatching(/scheduled run/) });
    expect(t.runner.pendingApprovals()).toEqual([]);
    expect(run.state).toBe("done");
  });

  it("runs in the background slot, and ask_later is never offered or run outside a scheduled run", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[ask("Is this fine?")]], seen));
    const conv = t.store.createConversation("Chat", t.project.id);
    const chat = t.runner.send({ conversationId: conv.id, accountId: "mock", model: "test-model", text: "hi" });
    await chat.done;
    expect(seen[0]).not.toContain(ASK_LATER_TOOL_ID);
    expect(results(t.store, chat.runId)[0]).toMatchObject({ isError: true, text: expect.stringMatching(/only in a scheduled run/) });
    expect(t.schedules.listQuestions()).toEqual([]);

    const prios: string[] = [];
    const acquire = t.scheduler.acquire.bind(t.scheduler);
    t.scheduler.acquire = (req) => {
      prios.push(req.priority);
      return acquire(req);
    };
    const s = t.save();
    await startScheduledRun(t.deps, s, t.begin(s)).done;
    expect(prios).toEqual(["background"]);
  });
});

describe("scheduled run: ask_later", () => {
  it("files a durable question and returns at once; the same question is filed once; the per-run limit is kept", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[ask("Walls W3 lack a fire rating. Fix?", [1002, 1001]), ask("Walls  w3 lack a fire rating. fix?", [1001, 1002])], [ask("Doors D1 have no mark.")], [ask("Rooms R2 have no number.")]], seen));
    const s = t.save({ limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 2 } });
    const h = startScheduledRun(t.deps, s, t.begin(s));
    const run = await h.done;

    const r = results(t.store, h.runId!).filter((x) => x.toolId === ASK_LATER_TOOL_ID);
    expect(r[0]).toMatchObject({ isError: false, text: expect.stringMatching(/^Filed as question q_\w+; the user answers later\. Do not wait for it\./) });
    expect(r[1]).toMatchObject({ isError: false, text: expect.stringMatching(/^Already filed in this run/) });
    expect(r[2]).toMatchObject({ isError: false, text: expect.stringMatching(/^Filed as question/) });
    expect(r[3]).toMatchObject({ isError: true, text: expect.stringMatching(/already filed 2 questions/) });

    const qs = t.schedules.listQuestions({ scheduleId: s.id });
    expect(qs).toHaveLength(2);
    const walls = qs.find((q) => q.text.startsWith("Walls"))!;
    expect(walls).toMatchObject({ state: "open", seen: 1, source: { scheduleId: s.id, scheduleRunId: run.id, conversationId: h.conversationId, runId: h.runId }, objects: { host: "revit", document: "Tower.rvt", ids: [1002, 1001] } });
    expect(walls.choices).toEqual([{ id: "c1", label: "Open a chat to fix", followUp: "Fix it" }, { id: "c2", label: "Not a problem" }]);
    expect(run).toMatchObject({ state: "done" });
    expect([...run.questions].sort()).toEqual(qs.map((q) => q.id).sort());

    // One durable question.asked per new question, for "Needs you" and the audit log.
    const asked = t.store.events(h.conversationId).filter((e) => e.type === "question.asked") as BusEvent<QuestionAskedPayload>[];
    expect(asked).toHaveLength(2);
    expect(asked[0]!.payload).toMatchObject({ questionId: walls.id, durable: true, document: "Tower.rvt", options: ["Open a chat to fix", "Not a problem"] });
    // Nothing waits in memory.
    expect(t.hub.pendingQuestions()).toEqual([]);
  });

  it("the next run finds the open question again (seen) instead of filing a new one", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[ask("Walls W3 lack a fire rating. Fix?", [1001])]], seen));
    const s = t.save();
    await startScheduledRun(t.deps, s, t.begin(s)).done;
    const h2 = startScheduledRun(t.deps, t.schedules.get(s.id)!, t.begin(s));
    const run2 = await h2.done;
    const qs = t.schedules.listQuestions({ scheduleId: s.id });
    expect(qs).toHaveLength(1);
    expect(qs[0]).toMatchObject({ seen: 2, state: "open" });
    expect(results(t.store, h2.runId!)[0]).toMatchObject({ isError: false, text: expect.stringMatching(/still open as q_/) });
    expect(run2.questions).toEqual([]);
    expect(t.store.events(h2.conversationId).filter((e) => e.type === "question.asked")).toHaveLength(1);
  });

  it("refuses bad arguments without filing anything", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[{ name: ASK_LATER_TOOL_ID, args: { question: "Only one choice?", choices: [{ label: "Yes" }] } }, { name: ASK_LATER_TOOL_ID, args: { choices: ["a", "b"] } }]], seen));
    const s = t.save();
    const h = startScheduledRun(t.deps, s, t.begin(s));
    await h.done;
    const r = results(t.store, h.runId!);
    expect(r.map((x) => x.isError)).toEqual([true, true]);
    expect(t.schedules.listQuestions()).toEqual([]);
  });
});

describe("scheduled run: outcome in schedule_run", () => {
  it("records done with the run id, tokens and time, and publishes schedule.run ended", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[{ name: "fake__count" }]], seen, 50));
    const s = t.save();
    const sr = t.begin(s);
    const h = startScheduledRun(t.deps, s, sr);
    const run = await h.done;
    expect(run).toMatchObject({ id: sr.id, state: "done", runId: h.runId, usage: { tokens: expect.any(Number), ms: expect.any(Number) } });
    expect(run.usage!.tokens).toBeGreaterThan(0);
    expect(run.endedAt).toBeTruthy();
    expect(t.schedules.getRun(sr.id)).toEqual(run);
    // The schedule's chat was made and kept.
    expect(t.schedules.get(s.id)!.conversationId).toBe(h.conversationId);
    const ended = t.store.events(h.conversationId).filter((e) => e.type === "schedule.run").map((e) => e.payload as ScheduleRunPayload);
    expect(ended).toEqual([expect.objectContaining({ scheduleId: s.id, scheduleRunId: sr.id, phase: "ended", state: "done", questions: 0, tokens: run.usage!.tokens })]);
  });

  it("records failed when a schedule limit stops the run", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[{ name: "fake__count" }], [{ name: "fake__count" }]], seen, 500));
    const s = t.save({ limits: { maxTokens: 100, maxMinutes: 30, maxQuestionsPerRun: 10 } });
    const h = startScheduledRun(t.deps, s, t.begin(s));
    const run = await h.done;
    expect(t.store.runEvents(h.runId!).find((e) => e.type === "run.failed")).toMatchObject({ payload: { code: "budget" } });
    expect(run).toMatchObject({ state: "failed", runId: h.runId });
  });

  it("records cancelled when the run is stopped, failed when it cannot start, and done at once without an agent step", async () => {
    const seen: string[][] = [];
    const t = setup(scripted([[{ name: "fake__count" }]], seen));
    const s = t.save();
    const h = startScheduledRun(t.deps, s, t.begin(s));
    t.runner.cancel(h.runId!);
    expect((await h.done).state).toBe("cancelled");

    const gone = t.save({ agent: { agentId: "no-such-agent", prompt: "x" } });
    const h2 = startScheduledRun(t.deps, gone, t.begin(gone));
    expect(h2.runId).toBeUndefined();
    expect((await h2.done).state).toBe("failed");

    const none = t.save({ agent: undefined });
    const h3 = startScheduledRun(t.deps, none, t.begin(none));
    expect(h3.runId).toBeUndefined();
    expect(await h3.done).toMatchObject({ state: "done", usage: { tokens: 0 } });
  });

  it("the schedule's limits become the run's guards, capped by the user's settings", () => {
    const own = limitsFor({ ...DEFAULT_GUARDS, budgetTokens: 50_000, runTimeoutMs: 10 * 60_000 });
    expect(scheduledLimits(own, { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 })).toMatchObject({ budgetTokens: 50_000, runTimeoutMs: 10 * 60_000, budgetCost: null });
    const open = limitsFor({ ...DEFAULT_GUARDS, runTimeoutMs: 0 });
    expect(scheduledLimits(open, { maxTokens: 1000, maxMinutes: 5, maxCost: 0.5, maxQuestionsPerRun: 10 })).toMatchObject({ budgetTokens: 1000, runTimeoutMs: 5 * 60_000, budgetCost: 0.5 });
  });
});

describe("scheduled run: host lane", () => {
  it("sends lane auto on every host call of a scheduled run, person in a chat", async () => {
    const ports = await freePorts(1);
    const addin = await fakeAddin(ports.min, {
      tools: [{ name: "query_elements", description: "Find", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }],
      onCall: () => ({ total: 2 }),
    });
    open.push(addin);
    const revit = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
    await revit.refresh();
    const seen: string[][] = [];
    const t = setup(scripted([[{ name: "revit__query_elements" }]], seen), [revit]);
    const s = t.save({ target: { kind: "model", host: "revit" } });
    const h = startScheduledRun(t.deps, s, t.begin(s));
    await h.done;
    const conv = t.store.createConversation("Chat", t.project.id);
    await t.runner.send({ conversationId: conv.id, accountId: "mock", model: "test-model", text: "count" }).done;
    const lanes = addin.calls.filter((c) => c.method === "tools/call").map((c) => c.params?.lane);
    expect(lanes).toEqual(["auto", "person"]);
  });
});
