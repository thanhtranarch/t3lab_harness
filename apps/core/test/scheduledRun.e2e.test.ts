/**
 * End to end: one night run of a scheduled check (roadmap/j-scheduled-checks.md, J08; phase 3
 * measure (a): "a nightly check leaves questions in one list by morning").
 *
 * The real pieces, wired as apps/core/src/app.ts wires them: the schedule service (J03) with a fake
 * clock, its executor with the checks step (J05) and the agent step (J04), the Runner with the mock
 * provider ("test-model"), the Hub's ask_later, the fake Revit add-in (with review before apply),
 * change sets, and the answer RPC with its follow-up run (J06).
 *
 * Monday 02:00 (Asia/Ho_Chi_Minh, no daylight saving) → checks step + agent step → 2 questions →
 * the coordinator answers one in the morning → the follow-up run stages a change set that is not
 * applied → the audit log has the rows of J.3.10.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildAuditLog,
  type ChangeSetEventPayload,
  type ChatRequest,
  type CheckDef,
  type ProviderAdapter,
  type Schedule,
  type StreamEvent,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentRegistry } from "../src/agents/runtime.js";
import { answerDurable, schedulesRpc, whoFromVia } from "../src/api/schedulesRpc.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { ChecksStore } from "../src/checks/checks.js";
import { openDatabase } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { Hub } from "../src/hub/hub.js";
import { HubToolServer } from "../src/hub/tools.js";
import { Runner } from "../src/orchestrator/runner.js";
import { RunScheduler } from "../src/orchestrator/scheduler.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { scheduleExecutor } from "../src/schedules/executor.js";
import { ScheduleService, agentRefusal, modelStateFrom, probeHost } from "../src/schedules/service.js";
import { ScheduleStore } from "../src/schedules/store.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const TZ = "Asia/Ho_Chi_Minh";
/** Local time in TZ (UTC+7). 2026-03-02 is a Monday. */
const local = (s: string) => new Date(`${s}:00+07:00`);
const TOKEN = "c".repeat(64);
const DOC = "Tower.rvt";

/** The project's check: sheet numbers like A-101. */
const NAMING: CheckDef = { id: "sheet-names", name: "Sheet numbers", enabled: true, kind: "revit_naming", target: "sheets", field: "number", pattern: "^A-\\d{3}$", scope: "changed" };

/** Three sheets, two of them named wrong (3002, 3003). */
const SHEETS = {
  3001: { category: "OST_Sheets", name: "Ground floor", params: { "Sheet Number": "A-101" } },
  3002: { category: "OST_Sheets", name: "First floor", params: { "Sheet Number": "X1" } },
  3003: { category: "OST_Sheets", name: "Roof", params: { "Sheet Number": "a 103" } },
};

const call = (id: string, name: string, args: unknown): StreamEvent[] => [
  { type: "tool_call_start", id, name },
  { type: "tool_call_end", id, args },
];

/**
 * The mock provider ("test-model"). A scheduled run (it is offered hub__ask_later) reads the sheets,
 * files one question, then sums up. Any other run (the follow-up) previews a fix of sheet 3002.
 * Each model turn is counted from the last user message, as the schedule's chat keeps its history.
 */
function nightModel(seen: { scheduled: boolean; tools: string[] }[]): ProviderAdapter {
  return {
    kind: "mock",
    // The live list the schedule's precondition 3 reads (only the id is looked at).
    listModels: async () => [{ id: "test-model", displayName: "Test model" }] as unknown as Awaited<ReturnType<ProviderAdapter["listModels"]>>,
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      const tools = (req.tools ?? []).map((t) => t.name);
      const scheduled = tools.includes("hub__ask_later");
      seen.push({ scheduled, tools });
      const lastUser = req.messages.map((m) => m.role).lastIndexOf("user");
      const turn = req.messages.slice(lastUser + 1).filter((m) => m.role === "assistant").length;
      yield { type: "usage", inputTokens: 1000, outputTokens: 200 };
      if (scheduled && turn === 0) {
        yield* call("r1", "revit__query_elements", { categories: ["OST_Sheets"], fields: ["Sheet Number"] });
        yield { type: "finish", reason: "tool_calls" };
        return;
      }
      if (scheduled && turn === 1) {
        yield* call("a1", "hub__ask_later", {
          question: "Sheet 3001 (Ground floor) has no revision. Should it be issued in the next set?",
          choices: [{ label: "Yes, add it", follow_up: "Add sheet 3001 to the next issue set; stage it for my review." }, { label: "No" }],
          objects: { host: "revit", document: DOC, ids: [3001] },
        });
        yield { type: "finish", reason: "tool_calls" };
        return;
      }
      if (!scheduled && turn === 0) {
        yield* call("w1", "revit__set_parameter", { element_ids: [3002], values: { "Sheet Number": "A-102" } });
        yield { type: "finish", reason: "tool_calls" };
        return;
      }
      yield { type: "text_delta", text: scheduled ? "Checked the sheets; one question filed." : "Staged the fix for your review." };
      yield { type: "finish", reason: "stop" };
    },
  };
}

const open: { addins: FakeAddin[]; runners: Runner[]; services: ScheduleService[] } = { addins: [], runners: [], services: [] };
afterEach(async () => {
  await Promise.all(open.services.splice(0).map((s) => s.stop()));
  await Promise.all(open.runners.splice(0).map((r) => r.closeSessions()));
  await Promise.all(open.addins.splice(0).map((a) => a.close()));
});

/** Waits (real time) until a run has its end event. */
async function ended(store: Store, runId: string): Promise<void> {
  await vi.waitFor(() => expect(store.runEvents(runId).some((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled")).toBe(true), { timeout: 10_000, interval: 10 });
}

describe("scheduled checks: one night, end to end", () => {
  it("02:00 → checks + agent → 2 questions → answer one → follow-up stages, not applied → audit rows of J.3.10", async () => {
    // ── The fake clock: the service's time, the schedule store's time and its 60 s timer.
    const clock = { t: local("2026-03-02T01:00").getTime() };
    const now = () => new Date(clock.t);
    let tick: (() => void) | undefined;

    // ── Revit: the fake add-in with Tower.rvt open and review before apply ("dry_run").
    const ports = await freePorts(1);
    const model = fakeModel(SHEETS);
    const addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model, version: "1.2.0", token: TOKEN, activeDocument: DOC });
    open.addins.push(addin);
    const dir = mkdtempSync(join(tmpdir(), "t3-night-"));
    writeFileSync(join(dir, "auth_token"), TOKEN);
    const revitClient = () => new HostClient("revit", { ports, tokenFile: join(dir, "auth_token") });
    const revit = revitClient();
    const revitTools = new HostToolServer(revitClient());
    await revitTools.refresh();

    // ── The Core's pieces.
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const bus = new EventBus(store);
    const seen: { scheduled: boolean; tools: string[] }[] = [];
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, nightModel(seen));
    const project = store.createProject("Tower", "", dir);
    const checks = new ChecksStore(null);
    checks.set(project.id, [NAMING]);
    const changes = new ChangeSets({
      dir: null, bus, rootFor: () => dir, revit: revitClient(), checks, projectFor: () => project.id,
      projectConversations: () => store.listConversations(project.id).map((c) => c.id),
      conversationTitle: (id) => store.getConversation(id)?.title,
    });
    const tools = new ToolHost();
    tools.add(revitTools);
    // The chat's own mode is Ask (an IT policy cap now; a user picks Accept edits or Auto).
    const runner = new Runner(store, bus, providers, tools, new PermissionEngine({ policy: { maxMode: "ask" } }), { agents: new AgentRegistry(), scheduler: new RunScheduler(), changes });
    open.runners.push(runner);
    const schedules = new ScheduleStore(db, now);
    let hub: Hub | undefined;
    tools.add(new HubToolServer(() => hub, () => runner));
    hub = new Hub({ store, bus, runner, schedules });

    const svc = new ScheduleService({
      store: schedules,
      chats: store,
      bus,
      policyAllows: () => true,
      agentRefusal: (id) => agentRefusal(id, { descriptor: () => undefined, blocked: () => undefined, delegatable: () => false }),
      modelState: (a) => modelStateFrom(providers, a),
      projectFolder: (id) => store.getProject(id)?.rootFolder ?? null,
      hostState: (host, document) => probeHost({ scan: () => revit.scan() }, host, document),
      executor: scheduleExecutor({
        runner, store, bus, schedules, checks,
        projectRoot: (id) => store.getProject(id)?.rootFolder ?? undefined,
        revit: (name, args) => revit.callTool(name, args, { lane: "auto", agent: "Schedules" }),
      }),
      now,
      timeZone: () => TZ,
      setInterval: (fn) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      // The wall-clock limit (30 min) never fires here: the clock does not move during the run.
      setTimeout: () => 0,
      clearTimeout: () => {},
      log: () => {},
    });
    open.services.push(svc);

    // ── Evening: the coordinator saves the schedule (the editor's schedules.set).
    const desk = { who: whoFromVia({ osUser: "lan", machine: "PC-01" }), via: { osUser: "lan", machine: "PC-01" } };
    const rpcDeps = { schedules: { schedules, store, bus, runner, service: svc } };
    const saved = (await schedulesRpc(rpcDeps, desk, "schedules.set", {
      projectId: project.id, title: "Nightly sheet check", enabled: true,
      when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] },
      target: { kind: "model", host: "revit", document: DOC },
      checks: "all",
      agent: { agentId: "native", accountId: "mock", model: "test-model", prompt: "Review the sheets of Tower.rvt; file a question for anything I must decide." },
      limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 },
      catchUp: "once",
    })) as Schedule;
    const chat = saved.conversationId!;
    expect(svc.enabledCount()).toBe(1);

    // ── Night: the 60 s tick. 01:59 is not due; 02:00 is.
    svc.start();
    expect(tick).toBeDefined();
    clock.t = local("2026-03-02T01:59").getTime();
    await svc.tick();
    expect(schedules.runs(saved.id)).toHaveLength(0);
    clock.t = local("2026-03-02T02:00").getTime() + 20_000;
    await svc.tick();
    const [started] = schedules.runs(saved.id);
    expect(started).toMatchObject({ state: "running", dueAt: local("2026-03-02T02:00").toISOString() });
    await vi.waitFor(() => expect(schedules.getRun(started!.id)!.state).not.toBe("running"), { timeout: 10_000, interval: 10 });
    // The next tick the same night starts nothing more.
    clock.t = local("2026-03-02T02:05").getTime();
    await svc.tick();
    expect(schedules.runs(saved.id)).toHaveLength(1);

    const run = schedules.getRun(started!.id)!;
    expect(run).toMatchObject({ state: "done", runId: expect.any(String), checks: { passed: 0, failed: 1, errors: 0 } });
    expect(run.usage!.tokens).toBeGreaterThan(0);

    // Checks step + agent step: the scheduled run was offered reads and ask_later only.
    const nightTurns = seen.filter((s) => s.scheduled);
    expect(nightTurns.length).toBe(3);
    expect(nightTurns[0]!.tools).toContain("revit__query_elements");
    expect(nightTurns[0]!.tools).not.toContain("revit__set_parameter");
    expect(nightTurns[0]!.tools).not.toContain("hub__ask_user");
    // Every Revit call of the night went in lane "auto"; nothing was written.
    const nightCalls = addin.calls.filter((c) => c.method === "tools/call");
    expect(nightCalls.length).toBeGreaterThanOrEqual(2);
    expect(nightCalls.every((c) => c.params?.lane === "auto")).toBe(true);
    expect(model.changes).toBe(0);

    // ── Morning: two open questions in one list ("Needs you": questions.list).
    clock.t = local("2026-03-02T08:30").getTime();
    const list = (await schedulesRpc(rpcDeps, desk, "questions.list", { state: "open", projectId: project.id })) as { id: string; text: string; source: { checkId?: string; runId?: string } }[];
    expect(list).toHaveLength(2);
    expect(run.questions.sort()).toEqual(list.map((q) => q.id).sort());
    const checkQ = list.find((q) => q.source.checkId === "sheet-names")!;
    const agentQ = list.find((q) => !q.source.checkId)!;
    expect(checkQ.text.split("\n")[0]).toBe(`Sheet numbers: 2 of 3 fail in ${DOC}.`);
    expect(schedules.getQuestion(checkQ.id)!.objects).toEqual({ host: "revit", document: DOC, ids: [3002, 3003] });
    expect(agentQ.source.runId).toBe(run.runId);

    // The coordinator answers the check question with "Open a chat to fix"; the other stays open.
    const answer = answerDurable(rpcDeps.schedules, desk, checkQ.id, "fix", "Only A-102 for now");
    expect(answer.question).toMatchObject({ state: "answered", answer: { choiceId: "fix", answeredBy: { windowsUser: "lan" } } });
    expect(answer.followUp).toMatchObject({ conversationId: chat, runId: expect.any(String) });
    await ended(store, answer.followUp!.runId!);
    expect(schedules.listQuestions({ state: "open" }).map((q) => q.id)).toEqual([agentQ.id]);

    // ── The follow-up run (chat's own Ask mode) staged a Revit change set; it is not applied.
    await vi.waitFor(() => expect(changes.openSets(chat)).toHaveLength(1), { timeout: 5_000, interval: 10 });
    const [set] = changes.openSets(chat);
    expect(set).toMatchObject({ target: "revit", state: "open", preview: { tool: "set_parameter", canApply: true } });
    expect(set!.items[0]).toMatchObject({ elementId: 3002, parameter: "Sheet Number", before: "X1", after: "A-102", status: "pending" });
    expect(model.elements.get(3002)!.params["Sheet Number"]).toBe("X1");
    expect(model.changes).toBe(0);
    const writes = addin.calls.filter((c) => c.method === "tools/call" && c.params?.name === "set_parameter").map((c) => c.params!.arguments as Record<string, unknown>);
    expect(writes).toEqual([expect.objectContaining({ dry_run: true })]);
    const csEvents = store.events(chat).filter((e) => e.type.startsWith("changeset."));
    expect(csEvents.some((e) => e.type === "changeset.applied")).toBe(false);
    const updated = csEvents.filter((e) => e.type === "changeset.updated");
    expect(updated.length).toBeGreaterThan(0);
    expect((updated.at(-1)!.payload as ChangeSetEventPayload).changeSet.state).toBe("open");

    // ── The audit log of the schedule's chat: the rows of J.3.10.
    const rows = buildAuditLog(store.events(chat));
    const ours = rows.filter((r) => ["schedule_changed", "schedule_run", "question_asked", "question_answered"].includes(r.action));
    expect(ours.map((r) => [r.action, r.who.kind, r.target, r.result, r.detail])).toEqual([
      ["schedule_changed", "user", project.id, "ok", "created: Nightly sheet check, daily 02:00 Mon–Fri"],
      ["schedule_run", "system", DOC, "ok", "started, due 02:00"],
      ["question_asked", "system", DOC, "ok", expect.stringMatching(/^Sheet numbers: 2 of 3 fail in Tower\.rvt\./)],
      ["question_asked", expect.stringMatching(/^(agent|model)$/), DOC, "ok", expect.stringMatching(/^Sheet 3001 \(Ground floor\) has no revision/)],
      ["schedule_run", "system", DOC, "ok", expect.stringMatching(/^done: 1 check failed, 2 questions, \d+ k tokens$/)],
      ["question_answered", "user", DOC, "ok", "Open a chat to fix: Only A-102 for now"],
    ]);
    expect(ours.find((r) => r.action === "question_answered")!.who).toMatchObject({ kind: "user", windowsUser: "lan" });
    // The follow-up gives no new kind of row: its own staged write is a tool_call row, and no change set was applied.
    expect(rows.some((r) => r.action === "tool_call" && /set_parameter/.test(r.tool ?? r.detail ?? ""))).toBe(true);
    expect(rows.some((r) => r.action === "changeset_applied")).toBe(false);
    // Read tool calls of the scheduled run give no rows.
    expect(rows.some((r) => /query_elements/.test(r.tool ?? ""))).toBe(false);
  });
});
