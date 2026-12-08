import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentDescriptor, NewEvent, ScheduleChangedPayload, ScheduleInput, ScheduleRunPayload, ScheduleWho } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import {
  CATCH_UP_MS,
  SPREAD_MS,
  TICK_MS,
  ScheduleService,
  agentRefusal,
  documentMatches,
  modelStateFrom,
  probeHost,
  type HostState,
  type ModelState,
  type ScheduleExecution,
  type ScheduleExecutionResult,
  type ScheduleServiceDeps,
} from "../src/schedules/service.js";
import { ScheduleStore } from "../src/schedules/store.js";

/** Vietnam: UTC+7, no daylight saving, so the wall clock is easy to read in the tests. */
const TZ = "Asia/Ho_Chi_Minh";
const who: ScheduleWho = { kind: "user", id: "user", label: "You" };
const MIN = 60_000;
const HOUR = 60 * MIN;

/** Local time in TZ (UTC+7) as a Date. "2026-03-02T01:00" is Monday 01:00 in Hanoi. */
const local = (s: string) => new Date(`${s}:00+07:00`);

const agents: Record<string, AgentDescriptor> = {
  gemini: { id: "gemini", name: "Gemini CLI", kind: "acp", caps: {} as AgentDescriptor["caps"], status: "ready", googleLogin: true },
  codex: { id: "codex", name: "Codex", kind: "acp", caps: {} as AgentDescriptor["caps"], status: "ready" },
  remote: { id: "remote", name: "Office agent", kind: "remote", caps: {} as AgentDescriptor["caps"], status: "ready" },
};
/** The Hub's rule (hub.ts delegatable): never a Google sign-in; remote agents off until turned on. */
const lookup = {
  descriptor: (id: string) => agents[id],
  blocked: () => undefined,
  delegatable: (d: AgentDescriptor) => !d.googleLogin && d.kind !== "remote",
};

interface Rig {
  svc: ScheduleService;
  store: ScheduleStore;
  chats: Store;
  projectId: string;
  folder: string;
  events: NewEvent[];
  executed: ScheduleExecution[];
  set: { policy: boolean; host: HostState; model: ModelState; result: () => Promise<ScheduleExecutionResult> };
  save: (over?: Partial<ScheduleInput>) => ReturnType<ScheduleStore["save"]>;
  runEvents: () => ScheduleRunPayload[];
}

function rig(over: Partial<ScheduleServiceDeps> = {}): Rig {
  const db = openDatabase(":memory:");
  const chats = new Store(db);
  const folder = mkdtempSync(join(tmpdir(), "t3-sched-"));
  const project = chats.createProject("Tower A", "", folder);
  const store = new ScheduleStore(db);
  const events: NewEvent[] = [];
  const executed: ScheduleExecution[] = [];
  const set: Rig["set"] = { policy: true, host: "ok", model: "listed", result: async () => ({ checks: { passed: 4, failed: 1, errors: 0 } }) };
  const svc = new ScheduleService({
    store,
    chats,
    bus: { publish: (e) => void events.push(e as NewEvent) },
    policyAllows: () => set.policy,
    agentRefusal: (id) => agentRefusal(id, lookup),
    modelState: async () => set.model,
    projectFolder: (id) => chats.getProject(id)?.rootFolder ?? null,
    hostState: async () => set.host,
    executor: async (x) => {
      executed.push(x);
      return set.result();
    },
    timeZone: () => TZ,
    log: () => {},
    ...over,
  });
  const save = (o: Partial<ScheduleInput> = {}) =>
    store.save(
      {
        projectId: project.id,
        title: "Nightly naming",
        enabled: true,
        when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] },
        target: { kind: "folder" },
        checks: "all",
        limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 },
        catchUp: "once",
        ...o,
      },
      who,
    );
  const runEvents = () => events.filter((e) => e.type === "schedule.run").map((e) => e.payload as ScheduleRunPayload);
  return { svc, store, chats, projectId: project.id, folder, events, executed, set, save, runEvents };
}

beforeEach(() => {
  vi.useFakeTimers({ now: local("2026-03-02T01:00") }); // Monday 01:00
});
afterEach(() => {
  vi.useRealTimers();
});

describe("schedule service: due times (fake clock)", () => {
  it("runs a schedule at its due time on the 60 s tick, once", async () => {
    const r = rig();
    const s = r.save();
    r.svc.start();
    await vi.advanceTimersByTimeAsync(59 * MIN);
    expect(r.executed).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(TICK_MS); // 02:00
    expect(r.executed).toHaveLength(1);
    expect(r.executed[0]!.schedule.id).toBe(s.id);
    const [run] = r.store.runs(s.id);
    expect(run).toMatchObject({ state: "done", dueAt: local("2026-03-02T02:00").toISOString(), checks: { passed: 4, failed: 1, errors: 0 } });
    expect(r.runEvents().map((p) => p.phase)).toEqual(["started", "ended"]);
    expect(r.runEvents()[0]).toMatchObject({ dueLocal: "02:00", target: r.folder });
    // The schedule's chat was made for its events.
    const chat = r.store.get(s.id)!.conversationId!;
    expect(r.chats.getConversation(chat)).toMatchObject({ projectId: r.projectId, title: "Schedule: Nightly naming" });
    expect(r.events.every((e) => e.conversationId === chat)).toBe(true);
    // Nothing more that day, and not on Saturday.
    await vi.advanceTimersByTimeAsync(20 * HOUR);
    expect(r.executed).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4 * HOUR); // Tuesday 02:00
    expect(r.executed).toHaveLength(2);
    await r.svc.stop();
  });

  it("starts schedules due in the same minute 30 s apart", async () => {
    const r = rig();
    const a = r.save({ title: "A" });
    vi.advanceTimersByTime(1000); // A was made first: it starts first
    const b = r.save({ title: "B" });
    r.svc.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(r.executed.map((x) => x.schedule.id)).toEqual([a.id]);
    await vi.advanceTimersByTimeAsync(SPREAD_MS - 1000);
    expect(r.executed).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.executed.map((x) => x.schedule.id)).toEqual([a.id, b.id]);
    const startedB = new Date(r.store.runs(b.id)[0]!.startedAt!).getTime();
    const startedA = new Date(r.store.runs(a.id)[0]!.startedAt!).getTime();
    expect(startedB - startedA).toBe(SPREAD_MS);
    await r.svc.stop();
  });

  it("a switched-off schedule does not run, and switching it on does not catch up the days it was off", async () => {
    const r = rig();
    const s = r.save({ enabled: false });
    r.svc.start();
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(r.executed).toHaveLength(0);
    r.store.setEnabled(s.id, true); // 03:00: the 02:00 of today is before the switch
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(r.executed).toHaveLength(0);
    expect(r.store.runs(s.id)).toEqual([]);
    await r.svc.stop();
  });
});

describe("schedule service: the PC was asleep or off (J.3.8)", () => {
  it("catch-up once: one run now for the newest missed due time, never a burst", async () => {
    const r = rig();
    const s = r.save();
    // The PC sleeps from Monday 01:00 to Wednesday 05:00: Monday and Tuesday and Wednesday 02:00 are missed.
    vi.setSystemTime(local("2026-03-04T05:00"));
    r.svc.start();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(r.executed).toHaveLength(1);
    expect(r.store.runs(s.id)).toMatchObject([{ state: "done", dueAt: local("2026-03-04T02:00").toISOString() }]);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(r.executed).toHaveLength(1);
    await r.svc.stop();
  });

  it("catch-up once: a miss older than 12 h is recorded as skipped (missed_pc_off)", async () => {
    const r = rig();
    const s = r.save();
    vi.setSystemTime(new Date(local("2026-03-02T02:00").getTime() + CATCH_UP_MS + HOUR));
    r.svc.start();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(r.executed).toHaveLength(0);
    expect(r.store.runs(s.id)).toMatchObject([{ state: "skipped", skipReason: "missed_pc_off", dueAt: local("2026-03-02T02:00").toISOString() }]);
    expect(r.runEvents()).toMatchObject([{ phase: "skipped", skipReason: "missed_pc_off" }]);
    await r.svc.stop();
  });

  it("catch-up skip: a missed due time is recorded as skipped and nothing runs until the next one", async () => {
    const r = rig();
    const s = r.save({ catchUp: "skip" });
    vi.setSystemTime(local("2026-03-02T05:00"));
    r.svc.start();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(r.executed).toHaveLength(0);
    expect(r.store.runs(s.id)).toMatchObject([{ state: "skipped", skipReason: "missed_pc_off" }]);
    // Once: the next ticks do not record it again.
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(r.store.runs(s.id)).toHaveLength(1);
    // Tuesday 02:00 runs as usual.
    vi.setSystemTime(local("2026-03-03T01:59"));
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(r.executed).toHaveLength(1);
    await r.svc.stop();
  });

  it("every N hours counts from the last start", async () => {
    const r = rig();
    const s = r.save({ when: { kind: "every", hours: 4 } });
    r.svc.start();
    await vi.advanceTimersByTimeAsync(4 * HOUR);
    expect(r.executed).toHaveLength(1);
    await r.svc.runNow(s.id); // 05:00
    expect(r.executed).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3 * HOUR + 59 * MIN);
    expect(r.executed).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(TICK_MS); // 09:00, four hours after Run now
    expect(r.executed).toHaveLength(3);
    await r.svc.stop();
  });

  it("a run left running by a crash is cancelled at start", () => {
    const r = rig();
    const s = r.save();
    r.store.createRun({ scheduleId: s.id, dueAt: new Date().toISOString(), state: "running" });
    r.svc.start();
    expect(r.store.runs(s.id)[0]!.state).toBe("cancelled");
    void r.svc.stop();
  });
});

describe("schedule service: preconditions (J.3.4)", () => {
  it("1. the IT policy turned off: every due time is skipped, Run now too, and no schedule keeps the app in the tray", async () => {
    const r = rig();
    const s = r.save();
    expect(r.svc.enabledCount()).toBe(1);
    r.set.policy = false;
    expect(r.svc.enabledCount()).toBe(0);
    r.svc.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(r.executed).toHaveLength(0);
    expect(r.store.runs(s.id)).toMatchObject([{ state: "skipped", skipReason: "disabled_by_policy" }]);
    expect(await r.svc.runNow(s.id)).toMatchObject({ state: "skipped", skipReason: "disabled_by_policy" });
    expect(r.executed).toHaveLength(0);
    // Back on: the next day runs.
    r.set.policy = true;
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(r.executed).toHaveLength(1);
    await r.svc.stop();
  });

  it("2. an agent with a Google sign-in is refused (rule 9) and the schedule is switched off with a notice", async () => {
    const r = rig();
    const s = r.save({ agent: { agentId: "gemini", prompt: "Review the sheets" } });
    r.svc.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(r.executed).toHaveLength(0);
    expect(r.store.runs(s.id)).toMatchObject([{ state: "skipped", skipReason: "agent_not_allowed" }]);
    expect(r.store.get(s.id)!.enabled).toBe(false);
    const notice = r.events.find((e) => e.type === "schedule.changed")!.payload as ScheduleChangedPayload;
    expect(notice).toMatchObject({ scheduleId: s.id, change: "disabled" });
    // Switched off: the next day does not even record a skip.
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(r.store.runs(s.id)).toHaveLength(1);
    await r.svc.stop();
  });

  it("2. a model account with a person's plan (Sign in with ChatGPT) never runs on a schedule (4.3 B rule 6)", async () => {
    const r = rig({ accountRefusal: (id) => (id === "chatgpt-plan" ? "plan: no unattended runs" : undefined) });
    const s = r.save({ agent: { agentId: "native", accountId: "chatgpt-plan", model: "m", prompt: "Review the sheets" } });
    r.svc.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(r.executed).toHaveLength(0);
    expect(r.store.runs(s.id)).toMatchObject([{ state: "skipped", skipReason: "agent_not_allowed" }]);
    expect(await r.svc.runNow(s.id)).toMatchObject({ state: "skipped", skipReason: "agent_not_allowed" });
    await r.svc.stop();
  });

  it("2. the rule itself: native yes; Google sign-in, delegation off, unknown or policy-blocked no", () => {
    expect(agentRefusal("native", lookup)).toBeUndefined();
    expect(agentRefusal("codex", lookup)).toBeUndefined();
    expect(agentRefusal("gemini", lookup)).toMatch(/Google account/);
    // Even if the Hub's switch were on, a Google sign-in is refused.
    expect(agentRefusal("gemini", { ...lookup, delegatable: () => true })).toMatch(/Google account/);
    expect(agentRefusal("remote", lookup)).toMatch(/Can be delegated to/);
    expect(agentRefusal("nobody", lookup)).toMatch(/Unknown agent/);
    expect(agentRefusal("codex", { ...lookup, blocked: () => "Turned off by your organization's policy." })).toMatch(/organization's policy/);
  });

  it("3. the model is gone: skipped, and one question (deduplicated) asks to pick another", async () => {
    const r = rig();
    const s = r.save({ agent: { agentId: "native", accountId: "acc1", model: "old-model", prompt: "Review" } });
    r.set.model = "missing";
    await r.svc.runNow(s.id);
    await r.svc.runNow(s.id);
    expect(r.store.runs(s.id).map((x) => x.skipReason)).toEqual(["model_unavailable", "model_unavailable"]);
    const qs = r.store.listQuestions({ scheduleId: s.id });
    expect(qs).toHaveLength(1);
    expect(qs[0]).toMatchObject({ text: expect.stringMatching(/old-model is gone/), seen: 2, state: "open" });
    expect(r.events.filter((e) => e.type === "question.asked")).toHaveLength(1);
    // The model list could not be read: skipped, no question.
    r.set.model = "unknown";
    expect(await r.svc.runNow(s.id)).toMatchObject({ skipReason: "model_unavailable" });
    expect(r.store.listQuestions({ scheduleId: s.id })[0]!.seen).toBe(2);
    expect(r.executed).toHaveLength(0);
  });

  it("4. the project folder is gone: skipped (folder_missing)", async () => {
    const r = rig({ folderExists: () => false });
    const s = r.save();
    expect(await r.svc.runNow(s.id)).toMatchObject({ state: "skipped", skipReason: "folder_missing" });
  });

  it("5. the host is not running or has another document open: skipped; we never open a model", async () => {
    const r = rig();
    const s = r.save({ target: { kind: "model", host: "revit", document: "Tower A.rvt" } });
    r.set.host = "host_not_running";
    expect(await r.svc.runNow(s.id)).toMatchObject({ skipReason: "host_not_running" });
    r.set.host = "document_not_open";
    expect(await r.svc.runNow(s.id)).toMatchObject({ skipReason: "document_not_open" });
    r.set.host = "ok";
    expect(await r.svc.runNow(s.id)).toMatchObject({ state: "running" });
    expect(r.runEvents().find((p) => p.phase === "started")).toMatchObject({ target: "Tower A.rvt" });
  });

  it("6. the previous run has not ended: skipped (previous_still_running)", async () => {
    const r = rig();
    const s = r.save();
    let finish!: () => void;
    r.set.result = () => new Promise((resolve) => (finish = () => resolve({})));
    expect(await r.svc.runNow(s.id)).toMatchObject({ state: "running" });
    expect(await r.svc.runNow(s.id)).toMatchObject({ state: "skipped", skipReason: "previous_still_running" });
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.store.runs(s.id).map((x) => x.state).sort()).toEqual(["done", "skipped"]);
  });
});

describe("schedule service: Run now and limits", () => {
  it("Run now starts at once with the schedule's chat, also for a switched-off schedule", async () => {
    const r = rig();
    const s = r.save({ enabled: false });
    const run = await r.svc.runNow(s.id);
    expect(run).toMatchObject({ scheduleId: s.id, state: "running", dueAt: new Date().toISOString() });
    expect(r.executed).toHaveLength(1);
    expect(r.executed[0]!.conversationId).toBe(r.store.get(s.id)!.conversationId);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.store.getRun(run.id)).toMatchObject({ state: "done", checks: { failed: 1 } });
    expect(r.runEvents().at(-1)).toMatchObject({ phase: "ended", state: "done", questions: 0 });
    await expect(r.svc.runNow("sch_NOPE")).rejects.toMatchObject({ code: "not_found" });
  });

  it("a run past its wall-clock limit is aborted and ends failed; one that throws ends failed", async () => {
    const r = rig();
    const s = r.save({ limits: { maxTokens: 1000, maxMinutes: 2, maxQuestionsPerRun: 10 } });
    r.set.result = () => new Promise((resolve) => r.executed.at(-1)!.signal.addEventListener("abort", () => resolve({})));
    const run = await r.svc.runNow(s.id);
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(r.executed[0]!.signal.aborted).toBe(true);
    expect(r.store.getRun(run.id)!.state).toBe("failed");
    r.set.result = async () => {
      throw new Error("boom");
    };
    const again = await r.svc.runNow(s.id);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.store.getRun(again.id)!.state).toBe("failed");
  });

  it("stopping the Core cancels the runs going", async () => {
    const r = rig();
    const s = r.save();
    r.set.result = () => new Promise((resolve) => r.executed.at(-1)!.signal.addEventListener("abort", () => resolve({})));
    const run = await r.svc.runNow(s.id);
    await r.svc.stop();
    expect(r.store.getRun(run.id)!.state).toBe("cancelled");
  });
});

describe("host and model probes", () => {
  it("Revit / AutoCAD: a supported add-in with the document open", async () => {
    const scan = async () => [{ activeDocument: "C:\\Jobs\\Tower A.rvt", supported: true }];
    expect(await probeHost({ scan }, "revit")).toBe("ok");
    expect(await probeHost({ scan }, "revit", "Tower A")).toBe("ok");
    expect(await probeHost({ scan }, "revit", "c:/jobs/tower a.rvt")).toBe("ok");
    expect(await probeHost({ scan }, "revit", "Tower B.rvt")).toBe("document_not_open");
    expect(await probeHost({ scan: async () => [] }, "autocad")).toBe("host_not_running");
    expect(await probeHost({ scan: async () => [{ supported: false }] }, "revit")).toBe("host_not_running");
    expect(documentMatches(undefined, "x")).toBe(false);
  });

  it("bridge hosts: the status tool, or not connected", async () => {
    const bridge = (text: string, isError = false) => () => ({ listTools: () => [{ name: "get_status" }], call: async () => ({ text, isError }) });
    expect(await probeHost({}, "tekla")).toBe("host_not_running");
    expect(await probeHost({ bridge: bridge("Model: Hall B (C:/Models/Hall B)") }, "tekla", "Hall B")).toBe("ok");
    expect(await probeHost({ bridge: bridge("Model: Hall B") }, "tekla", "Hall C")).toBe("document_not_open");
    expect(await probeHost({ bridge: bridge("Archicad is not running", true) }, "archicad")).toBe("host_not_running");
  });

  it("the model list is read live from the provider", async () => {
    const providers = {
      list: () => [{ id: "a" }, { id: "b" }],
      get: (id: string) => (id === "a" ? { listModels: async () => [{ id: "m1" }] } : id === "b" ? { listModels: async () => Promise.reject(new Error("down")) } : undefined),
    };
    expect(await modelStateFrom(providers, { agentId: "native", accountId: "a", model: "m1", prompt: "x" })).toBe("listed");
    expect(await modelStateFrom(providers, { agentId: "native", accountId: "a", model: "m2", prompt: "x" })).toBe("missing");
    expect(await modelStateFrom(providers, { agentId: "native", accountId: "b", model: "m1", prompt: "x" })).toBe("unknown");
    expect(await modelStateFrom(providers, { agentId: "native", accountId: "gone", model: "m1", prompt: "x" })).toBe("missing");
    expect(await modelStateFrom(providers, { agentId: "native", model: "m1", prompt: "x" })).toBe("listed");
  });
});

describe("schedule service: events for a live view (U03)", () => {
  it("a question whose time ran out is announced once as question.answered, closed: expired (no audit row)", async () => {
    const r = rig();
    const s = r.save({ enabled: false });
    const conversationId = r.svc.conversationFor(s);
    const run = r.store.createRun({ scheduleId: s.id, dueAt: new Date().toISOString(), state: "done" });
    const filed = r.store.fileQuestion({
      scheduleId: s.id, scheduleRunId: run.id, conversationId, key: "k".repeat(64), text: "Sheets fail", ttlDays: 0.0001,
      choices: [{ id: "ok", label: "Not a problem" }, { id: "later", label: "Later" }],
    });
    if (filed.status !== "created") throw new Error(filed.status);
    r.svc.start();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    const answered = r.events.filter((e) => e.type === "question.answered");
    expect(answered).toHaveLength(1);
    expect(answered[0]).toMatchObject({ conversationId, payload: { questionId: filed.question.id, status: "timeout", closed: "expired" } });
    // Already expired: the next tick says nothing more.
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(r.events.filter((e) => e.type === "question.answered")).toHaveLength(1);
  });

  it("a run emits schedule.run started and ended, a skipped one emits skipped (the view's run list follows these)", async () => {
    const r = rig();
    const s = r.save();
    const run = await r.svc.runNow(s.id);
    expect(run.state).toBe("running");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.runEvents().map((p) => [p.phase, p.scheduleId])).toEqual([["started", s.id], ["ended", s.id]]);
    r.set.policy = false;
    await r.svc.runNow(s.id);
    expect(r.runEvents().map((p) => p.phase)).toEqual(["started", "ended", "skipped"]);
  });
});
