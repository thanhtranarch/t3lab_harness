/**
 * Answers to durable questions and follow-up runs (roadmap/j-scheduled-checks.md, J06 / J.3.7):
 * the choice is stored with who and when, published for the audit, and a choice with a follow-up
 * starts one run in the schedule's chat, in the chat's own permission mode. Mute and dismiss close a
 * question without a choice. A second answer is refused.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildAuditLog,
  questionKey,
  type ChangeSetEventPayload,
  type ChatRequest,
  type MessageCreatedPayload,
  type ProviderAdapter,
  type QuestionAnsweredPayload,
  type QuestionChoice,
  type Schedule,
  type ScheduleInput,
  type StreamEvent,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AgentRegistry } from "../src/agents/runtime.js";
import { answerDurable, schedulesRpc, whoFromVia, type SchedulesService } from "../src/api/schedulesRpc.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { followUpText } from "../src/schedules/run.js";
import { ScheduleStore } from "../src/schedules/store.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

/** A mock provider ("test-model"): one tool batch per model turn, then a text answer. Records every request. */
function scripted(turns: StreamEvent[][]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req);
      const lastUser = req.messages.map((m) => m.role).lastIndexOf("user");
      const turn = req.messages.slice(lastUser + 1).filter((m) => m.role === "assistant").length;
      yield* turns[turn] ?? [{ type: "text_delta", text: "done" }, { type: "finish", reason: "stop" } as StreamEvent];
    },
  };
  return { adapter, seen };
}

const write = (path: string, text: string): StreamEvent[] => [
  { type: "tool_call_start", id: "w1", name: "files__write" },
  { type: "tool_call_end", id: "w1", args: { path, text } },
  { type: "finish", reason: "tool_calls" },
];

const runners: Runner[] = [];
afterEach(async () => {
  await Promise.all(runners.splice(0).map((r) => r.closeSessions()));
});

const CHOICES: QuestionChoice[] = [
  { id: "fix", label: "Open a chat to fix", followUp: "Fix the failures listed below; stage the changes for my review." },
  { id: "mute", label: "Ignore for 7 days", mute: { days: 7 } },
  { id: "ok", label: "Not a problem" },
];

function setup(adapter?: ProviderAdapter, opts: { agent?: boolean } = {}) {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, adapter ?? scripted([]).adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  // Ask (an IT policy cap now: a user picks Accept edits or Auto): writes wait for review.
  const permissions = new PermissionEngine({ policy: { maxMode: "ask" } });
  const root = mkdtempSync(join(tmpdir(), "t3-answer-"));
  writeFileSync(join(root, "spec.txt"), "old\n");
  const project = store.createProject("Tower", "", root);
  const rootFor = (id: string) => {
    const c = store.getConversation(id);
    return c?.projectId ? (store.getProject(c.projectId)?.rootFolder ?? null) : null;
  };
  const changes = new ChangeSets({ dir: null, bus, rootFor });
  const runner = new Runner(store, bus, providers, tools, permissions, { agents: new AgentRegistry(), changes });
  runners.push(runner);
  const schedules = new ScheduleStore(db);
  const service: SchedulesService = { schedules, store, bus, runner };
  const input: ScheduleInput = {
    projectId: project.id, title: "Nightly naming", enabled: true,
    when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] }, target: { kind: "model", host: "revit", document: "Tower.rvt" }, checks: "all",
    ...(opts.agent === false ? {} : { agent: { agentId: "native", accountId: "mock", model: "test-model", prompt: "Check the model." } }),
    limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 }, catchUp: "once",
  };
  const schedule: Schedule = schedules.save(input, { kind: "user", id: "local", label: "You" });
  const conv = store.createConversation("Schedule: Nightly naming", project.id);
  schedules.setConversation(schedule.id, conv.id);
  const file = (text = "Sheet naming: 3 of 40 fail in Tower.rvt", ids: (string | number)[] = [101, 102, 103]) => {
    const run = schedules.createRun({ scheduleId: schedule.id, dueAt: new Date().toISOString(), state: "running" });
    const r = schedules.fileQuestion({
      scheduleId: schedule.id, scheduleRunId: run.id, conversationId: conv.id, checkId: "sheet-naming",
      key: questionKey({ scheduleId: schedule.id, checkId: "sheet-naming", host: "revit", document: "Tower.rvt", ids }),
      text, choices: CHOICES, objects: { host: "revit", document: "Tower.rvt", ids },
    });
    if (r.status !== "created") throw new Error(r.status);
    return r.question;
  };
  return { db, store, bus, runner, permissions, changes, schedules, service, schedule, conv, project, root, file };
}

const desk = { who: whoFromVia({ osUser: "lan", machine: "PC-01" }), via: { osUser: "lan", machine: "PC-01" } };
const phone = { who: whoFromVia({ device: { id: "dev1", name: "Site phone" } }), via: { device: { id: "dev1", name: "Site phone" } } };
const userTexts = (store: Store, conversationId: string) =>
  store.events(conversationId, 0, ["message.created"]).map((e) => e.payload as MessageCreatedPayload).filter((m) => m.role === "user").map((m) => m.text);

/** Waits until a run has its end event in the store. */
async function ended(store: Store, runId: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (store.runEvents(runId).some((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled")) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`run ${runId} did not end`);
}

describe("who answered (T25 fields)", () => {
  it("is the Windows user at the desktop and the device's name from a phone, never the PC's user for a phone", () => {
    expect(whoFromVia({ osUser: "lan", machine: "PC-01" })).toEqual({ kind: "user", id: "local", label: "lan", windowsUser: "lan" });
    expect(whoFromVia({ device: { id: "dev1", name: "Site phone" }, osUser: "lan" })).toEqual({ kind: "user", id: "device:dev1", label: "Site phone", device: "Site phone" });
    expect(whoFromVia(undefined)).toEqual({ kind: "user", id: "local", label: "You" });
  });
});

describe("answers (J.3.7)", () => {
  it("stores the choice with who and when, publishes it for the audit, and refuses a second answer", async () => {
    const t = setup();
    const q = t.file();
    const r = answerDurable(t.service, phone, q.id, "ok", "checked on site");
    expect(r.ok).toBe(true);
    expect(r.followUp).toBeUndefined();
    expect(r.question).toMatchObject({ state: "answered", answer: { choiceId: "ok", note: "checked on site", answeredBy: { id: "device:dev1", device: "Site phone" } } });
    expect(userTexts(t.store, t.conv.id)).toEqual([]);

    const ev = t.store.events(t.conv.id, 0, ["question.answered"]);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload as QuestionAnsweredPayload).toMatchObject({ questionId: q.id, status: "answered", choiceId: "ok", choiceLabel: "Not a problem", note: "checked on site", document: "Tower.rvt", who: { id: "device:dev1", label: "Site phone", device: "Site phone" } });
    expect((ev[0]!.payload as QuestionAnsweredPayload).closed).toBe("answered");
    expect(ev[0]!.meta?.via?.device).toEqual({ id: "dev1", name: "Site phone" });
    const rows = buildAuditLog(ev);
    expect(rows[0]).toMatchObject({ action: "question_answered", target: "Tower.rvt", detail: "Not a problem: checked on site", who: { kind: "user", device: "Site phone" } });

    expect(() => answerDurable(t.service, desk, q.id, "fix")).toThrow(/Already answered by Site phone at /);
    expect(t.store.events(t.conv.id, 0, ["question.answered"])).toHaveLength(1);
  });

  it("needs a choice for a durable question and refuses one it does not have", () => {
    const t = setup();
    const q = t.file();
    expect(() => answerDurable(t.service, desk, q.id, undefined)).toThrow(/choiceId/);
    expect(() => answerDurable(t.service, desk, q.id, "nope")).toThrow(/no choice nope/);
    expect(t.schedules.getQuestion(q.id)!.state).toBe("open");
  });

  it("the mute choice keeps the key from being asked again until it ends", () => {
    const t = setup();
    const q = t.file();
    answerDurable(t.service, desk, q.id, "mute");
    const run = t.schedules.createRun({ scheduleId: t.schedule.id, dueAt: new Date().toISOString(), state: "running" });
    const again = t.schedules.fileQuestion({ scheduleId: t.schedule.id, scheduleRunId: run.id, conversationId: t.conv.id, key: q.key, text: q.text, choices: CHOICES });
    expect(again.status).toBe("muted");
  });
});

describe("follow-up runs (J.3.7)", () => {
  it("one answer starts one run in the schedule's chat with the follow-up, the question's text and its element ids", async () => {
    const { adapter, seen } = scripted([]);
    const t = setup(adapter);
    const q = t.file();
    const r = answerDurable(t.service, desk, q.id, "fix", "Only the A-sheets");
    expect(r.followUp).toMatchObject({ conversationId: t.conv.id, runId: expect.any(String) });
    await ended(t.store, r.followUp!.runId!);
    await new Promise((res) => setTimeout(res, 20));
    const texts = userTexts(t.store, t.conv.id);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Fix the failures listed below; stage the changes for my review.");
    expect(texts[0]).toContain("Sheet naming: 3 of 40 fail in Tower.rvt");
    expect(texts[0]).toContain("Elements (3) in revit, Tower.rvt: 101, 102, 103");
    expect(texts[0]).toContain("Only the A-sheets");
    // On behalf of the person who answered: their via is on the message.
    const msg = t.store.events(t.conv.id, 0, ["message.created"]).find((e) => (e.payload as MessageCreatedPayload).role === "user")!;
    expect(msg.meta?.via?.osUser).toBe("lan");
    // A chat run, not a scheduled one: the model is offered the write tools of the chat.
    expect(seen[0]!.tools?.map((x) => x.name)).toContain("files__write");
  });

  it("in Ask mode (the chat's own) a follow-up write is staged in a change set and not applied", async () => {
    const { adapter } = scripted([write("spec.txt", "new\n")]);
    const t = setup(adapter);
    const q = t.file();
    const r = answerDurable(t.service, phone, q.id, "fix");
    await ended(t.store, r.followUp!.runId!);
    await new Promise((res) => setTimeout(res, 20));
    expect(readFileSync(join(t.root, "spec.txt"), "utf8")).toBe("old\n");
    const cs = t.store.events(t.conv.id).filter((e) => e.type.startsWith("changeset.")).map((e) => e.payload as ChangeSetEventPayload);
    expect(cs.length).toBeGreaterThan(0);
    expect(cs.at(-1)!.changeSet.state).toBe("open");
    expect(cs.at(-1)!.changeSet.items[0]).toMatchObject({ path: "spec.txt" });
    expect(t.store.events(t.conv.id).some((e) => e.type === "changeset.applied")).toBe(false);
  });

  it("a read-only chat stays read-only: an answer never raises the mode", async () => {
    const { adapter } = scripted([write("out.txt", "x")]);
    const t = setup(adapter);
    t.permissions.setPolicy({ maxMode: "read-only" });
    const q = t.file();
    const r = answerDurable(t.service, desk, q.id, "fix");
    await ended(t.store, r.followUp!.runId!);
    await new Promise((res) => setTimeout(res, 20));
    expect(existsSync(join(t.root, "out.txt"))).toBe(false);
    expect(t.store.events(t.conv.id).some((e) => e.type.startsWith("changeset."))).toBe(false);
  });

  it("a checks-only schedule uses the chat's last agent; with none, the answer is kept and the follow-up says why", async () => {
    const t = setup(undefined, { agent: false });
    const q = t.file();
    const r = answerDurable(t.service, desk, q.id, "fix");
    expect(r.question!.state).toBe("answered");
    expect(r.followUp).toMatchObject({ conversationId: t.conv.id, error: expect.stringMatching(/No agent/) });

    const first = t.runner.send({ conversationId: t.conv.id, accountId: "mock", model: "test-model", text: "hello" });
    await first.done;
    const q2 = t.file("Room names: 2 of 9 fail", [7, 8]);
    const r2 = answerDurable(t.service, desk, q2.id, "fix");
    expect(r2.followUp?.runId).toEqual(expect.any(String));
    await ended(t.store, r2.followUp!.runId!);
  });

  it("follow-up text lists at most 1000 ids and counts the rest", () => {
    const t = setup();
    const ids = Array.from({ length: 1200 }, (_, i) => i + 1);
    const q = t.file("Many fail", ids);
    const text = followUpText(q, CHOICES[0]!);
    expect(text).toContain("Elements (1200)");
    expect(text).toContain("… and 200 more");
    expect(text).not.toContain("1001,");
  });
});

describe("questions.* RPC", () => {
  it("lists by state and project, mutes and dismisses with who, and refuses both on a closed question", async () => {
    const t = setup();
    const a = t.file("A fails", [1]);
    const b = t.file("B fails", [2]);
    const c = t.file("C fails", [3]);
    const call = (m: string, p: Record<string, unknown>) => schedulesRpc({ schedules: t.service }, desk, m, p);
    expect(((await call("questions.list", { state: "open", projectId: t.project.id })) as unknown[]).length).toBe(3);

    const muted = (await call("questions.mute", { id: a.id, days: 3 })) as { state: string; dismissed: { mutedUntil?: string; by: { windowsUser?: string } } };
    expect(muted.state).toBe("dismissed");
    expect(muted.dismissed.mutedUntil).toEqual(expect.any(String));
    expect(muted.dismissed.by.windowsUser).toBe("lan");
    const dis = (await call("questions.dismiss", { id: b.id })) as { state: string; dismissed: { mutedUntil?: string } };
    expect(dis.state).toBe("dismissed");
    expect(dis.dismissed.mutedUntil).toBeUndefined();
    await expect(call("questions.dismiss", { id: a.id })).rejects.toMatchObject({ code: "bad_request" });
    answerDurable(t.service, desk, c.id, "ok");
    await expect(call("questions.mute", { id: c.id, days: 1 })).rejects.toThrow(/Already answered/);
    await expect(call("questions.get", { id: "q_NOPE" })).resolves.toBeNull();

    // The events say how each was closed, so a view tells a mute from a dismissal without asking.
    const closed = t.store.events(t.conv.id, 0, ["question.answered"]).map((e) => [(e.payload as QuestionAnsweredPayload).questionId, (e.payload as QuestionAnsweredPayload).closed]);
    expect(closed).toEqual([[a.id, "muted"], [b.id, "dismissed"], [c.id, "answered"]]);

    // A muted key is not filed again; a dismissed one may be.
    const run = t.schedules.createRun({ scheduleId: t.schedule.id, dueAt: new Date().toISOString(), state: "running" });
    expect(t.schedules.fileQuestion({ scheduleId: t.schedule.id, scheduleRunId: run.id, conversationId: t.conv.id, key: a.key, text: "A fails", choices: CHOICES }).status).toBe("muted");
    expect(t.schedules.fileQuestion({ scheduleId: t.schedule.id, scheduleRunId: run.id, conversationId: t.conv.id, key: b.key, text: "B fails", choices: CHOICES }).status).toBe("created");

    // Both closes give an audit row with who.
    const rows = buildAuditLog(t.store.events(t.conv.id)).filter((r) => r.action === "question_answered");
    expect(rows.map((r) => r.detail)).toEqual(["Muted for 3 days", "Dismissed", "Not a problem"]);
  });

  it("schedules.set creates and edits a schedule with a schedule.changed row; runNow needs the service; delete keeps the chat", async () => {
    const t = setup();
    const call = (m: string, p: Record<string, unknown>) => schedulesRpc({ schedules: t.service }, desk, m, p);
    const created = (await call("schedules.set", {
      projectId: t.project.id, title: "Weekly", enabled: true, when: { kind: "daily", time: "07:30", days: [1] }, target: { kind: "folder" }, checks: "none",
      limits: { maxTokens: 1000, maxMinutes: 10 }, catchUp: "skip",
    })) as Schedule;
    expect(created.createdBy).toMatchObject({ id: "local", windowsUser: "lan" });
    expect(created.conversationId).toEqual(expect.any(String));
    const { createdBy: _c, createdAt: _a, updatedAt: _u, conversationId: _v, ...edit } = created;
    await call("schedules.set", { ...edit, enabled: false });
    await call("schedules.set", { ...edit, enabled: false, title: "Weekly 2" });
    const changes = t.store.events(created.conversationId!, 0, ["schedule.changed"]).map((e) => (e.payload as { change: string }).change);
    expect(changes).toEqual(["created", "disabled", "edited"]);
    await expect(call("schedules.runNow", { id: created.id })).rejects.toMatchObject({ code: "internal" });
    const now = await schedulesRpc({ schedules: { ...t.service, runNow: (id) => t.schedules.createRun({ scheduleId: id, dueAt: new Date().toISOString(), state: "running" }) } }, desk, "schedules.runNow", { id: created.id });
    expect(now).toMatchObject({ scheduleId: created.id, state: "running" });
    expect(((await call("schedules.runs", { id: created.id })) as unknown[]).length).toBe(1);
    expect(await call("schedules.delete", { id: created.id })).toEqual({ ok: true });
    expect(t.store.getConversation(created.conversationId!)).toBeTruthy();
    expect(t.store.events(created.conversationId!, 0, ["schedule.changed"]).at(-1)!.payload).toMatchObject({ change: "deleted" });
    await expect(call("schedules.set", { ...edit, projectId: "nope" })).rejects.toMatchObject({ code: "not_found" });
  });
});
