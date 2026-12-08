/**
 * The schedule service with its real executor (roadmap/j-scheduled-checks.md J.3.1 steps 3 and 4):
 * a due schedule runs the checks step (J05), files its questions, then runs the agent step (J04),
 * and the run is recorded once with the check counts and the agent run's outcome.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatRequest, NewEvent, ProviderAdapter, ScheduleRunPayload } from "@t3lab/protocol";
import { describe, expect, it, vi } from "vitest";
import { AgentRegistry } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChecksStore } from "../src/checks/checks.js";
import { openDatabase } from "../src/db/database.js";
import { Hub } from "../src/hub/hub.js";
import { HubToolServer } from "../src/hub/tools.js";
import { Runner } from "../src/orchestrator/runner.js";
import { RunScheduler } from "../src/orchestrator/scheduler.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { scheduleExecutor } from "../src/schedules/executor.js";
import { ScheduleService } from "../src/schedules/service.js";
import { ScheduleStore } from "../src/schedules/store.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

/** A mock model that answers once; it records each request's last user message. */
function answering(prompts: string[]): ProviderAdapter {
  return {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      const user = [...req.messages].reverse().find((m) => m.role === "user");
      prompts.push(JSON.stringify(user ?? null));
      yield { type: "usage", inputTokens: 120, outputTokens: 30 };
      yield { type: "text_delta", text: "Reviewed." };
      yield { type: "finish", reason: "stop" };
    },
  };
}

describe("scheduled run: checks step, then agent step", () => {
  it("a due schedule with both steps runs the checks, files a question, runs the agent and records the run once", async () => {
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const bus = new EventBus(store);
    const events: NewEvent[] = [];
    const publish = bus.publish.bind(bus);
    bus.publish = ((e: NewEvent) => {
      events.push(e);
      return publish(e);
    }) as typeof bus.publish;
    const prompts: string[] = [];
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, answering(prompts));
    const tools = new ToolHost();
    const runner = new Runner(store, bus, providers, tools, new PermissionEngine(), { agents: new AgentRegistry(), scheduler: new RunScheduler() });
    const schedules = new ScheduleStore(db);
    let hub: Hub | undefined;
    tools.add(new HubToolServer(() => hub, () => runner));
    hub = new Hub({ store, bus, runner, schedules });
    const dir = mkdtempSync(join(tmpdir(), "t3-sched-exec-"));
    writeFileSync(join(dir, "bad.json"), "{ nope");
    writeFileSync(join(dir, "ok.json"), "{}");
    const project = store.createProject("Tower", "", dir);
    const checks = new ChecksStore(null);
    checks.set(project.id, [{ id: "json", name: "JSON files parse", enabled: true, kind: "json_parse", glob: "**/*.json" }]);
    const schedule = schedules.save(
      {
        projectId: project.id, title: "Nightly", enabled: true,
        when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] }, target: { kind: "folder" }, checks: "all",
        agent: { agentId: "native", accountId: "mock", model: "test-model", prompt: "Review the project folder." },
        limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 }, catchUp: "once",
      },
      { kind: "user", id: "user", label: "You" },
    );
    const revitCalls: string[] = [];
    const svc = new ScheduleService({
      store: schedules,
      chats: store,
      bus,
      policyAllows: () => true,
      agentRefusal: () => undefined,
      projectFolder: (id) => store.getProject(id)?.rootFolder ?? null,
      executor: scheduleExecutor({
        runner, store, bus, schedules, checks,
        projectRoot: (id) => store.getProject(id)?.rootFolder ?? undefined,
        revit: async (name) => {
          revitCalls.push(name);
          throw new Error("not used for a folder target");
        },
      }),
      log: () => {},
    });

    const started = await svc.fire(schedule, new Date(), "due");
    expect(started.state).toBe("running");
    await vi.waitFor(() => expect(schedules.getRun(started.id)!.state).not.toBe("running"), { timeout: 5_000 });
    const run = schedules.getRun(started.id)!;

    // Checks step: one failure, one question in "Needs you" on this run.
    expect(run.checks).toEqual({ passed: 0, failed: 1, errors: 0 });
    const questions = schedules.listQuestions({ scheduleId: schedule.id });
    expect(questions).toHaveLength(1);
    expect(questions[0]!.text).toContain("JSON files parse");
    expect(run.questions).toEqual([questions[0]!.id]);
    expect(revitCalls).toEqual([]);

    // Agent step: it ran in the schedule's chat with the schedule's prompt, after the checks.
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Review the project folder.");
    expect(run).toMatchObject({ state: "done", runId: expect.any(String), usage: { tokens: 150 } });
    expect(store.runEvents(run.runId!)[0]?.conversationId).toBe(schedules.get(schedule.id)!.conversationId);

    // Recorded once: one "started" and one "ended", the ended one with both steps' results.
    const phases = events.filter((e) => e.type === "schedule.run").map((e) => e.payload as ScheduleRunPayload);
    expect(phases.map((p) => p.phase)).toEqual(["started", "ended"]);
    expect(phases[1]).toMatchObject({ state: "done", checks: { passed: 0, failed: 1, errors: 0 }, questions: 1, tokens: 150 });
    await svc.stop();
  });
});
