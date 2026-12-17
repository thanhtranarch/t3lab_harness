import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { questionKey, type QuestionChoice, type ScheduleInput, type ScheduleWho } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "../src/db/database.js";
import { ScheduleStore, ScheduleStoreError, MAX_SCHEDULES_PER_PROJECT } from "../src/schedules/store.js";

const who: ScheduleWho = { kind: "user", id: "user", label: "You" };
const other: ScheduleWho = { kind: "user", id: "u2", label: "Lan", device: "phone" };
const DAY = 86_400_000;

function setup(start = "2026-03-02T10:00:00.000Z") {
  const db = openDatabase(":memory:");
  const clock = { t: new Date(start).getTime() };
  const store = new ScheduleStore(db, () => new Date(clock.t));
  db.prepare("INSERT INTO project (id, name, created_at) VALUES ('p1', 'P1', 'x'), ('p2', 'P2', 'x')").run();
  return { db, store, clock };
}

const input = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  projectId: "p1",
  title: "Nightly naming",
  enabled: true,
  when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] },
  target: { kind: "model", host: "revit" },
  checks: "all",
  limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 },
  catchUp: "once",
  ...over,
});

const choices: QuestionChoice[] = [
  { id: "fix", label: "Open a chat to fix", followUp: "Fix it" },
  { id: "mute", label: "Ignore for 7 days", mute: { days: 7 } },
  { id: "ok", label: "Not a problem" },
];

function fileInput(scheduleId: string, runId: string, key: string, over: Record<string, unknown> = {}) {
  return { scheduleId, scheduleRunId: runId, conversationId: "c1", key, text: "3 of 10 fail", choices, ...over };
}

describe("schedule store: schedules", () => {
  it("creates, reads, edits and deletes", () => {
    const { store, clock } = setup();
    const s = store.save(input(), who);
    expect(s.id).toMatch(/^sch_/);
    expect(s.createdBy).toEqual(who);
    expect(store.get(s.id)).toEqual(s);
    clock.t += 1000;
    store.setConversation(s.id, "c9");
    const e = store.save(input({ id: s.id, title: "Renamed", enabled: false, checks: ["a", "b"], agent: { agentId: "native", prompt: "hi" } }), other);
    expect(e).toMatchObject({ id: s.id, title: "Renamed", enabled: false, conversationId: "c9", checks: ["a", "b"], createdBy: who, createdAt: s.createdAt });
    expect(e.updatedAt > s.updatedAt).toBe(true);
    expect(e.agent?.prompt).toBe("hi");
    expect(store.delete(s.id)).toBe(true);
    expect(store.get(s.id)).toBeNull();
    expect(store.delete(s.id)).toBe(false);
  });

  it("lists by project and enabled", () => {
    const { store } = setup();
    store.save(input(), who);
    store.save(input({ projectId: "p2", enabled: false }), who);
    expect(store.list()).toHaveLength(2);
    expect(store.list({ projectId: "p2" })).toHaveLength(1);
    expect(store.list({ enabled: true }).map((s) => s.projectId)).toEqual(["p1"]);
    const s = store.list({ projectId: "p2" })[0]!;
    expect(store.setEnabled(s.id, true).enabled).toBe(true);
  });

  it("refuses invalid input, unknown ids, other projects and the 11th schedule", () => {
    const { store } = setup();
    expect(() => store.save(input({ title: "" }), who)).toThrow(ScheduleStoreError);
    expect(() => store.save(input({ projectId: "nope" }), who)).toThrow(/does not exist/);
    expect(() => store.save(input({ id: "sch_missing" }), who)).toThrow(/does not exist/);
    const s = store.save(input(), who);
    expect(() => store.save(input({ id: s.id, projectId: "p2" }), who)).toThrow(/another project/);
    for (let i = 1; i < MAX_SCHEDULES_PER_PROJECT; i++) store.save(input(), who);
    expect(() => store.save(input(), who)).toThrow(expect.objectContaining({ code: "limit" }));
    store.save(input({ projectId: "p2" }), who);
  });

  it("goes with its project", () => {
    const { store, db } = setup();
    const s = store.save(input(), who);
    store.createRun({ scheduleId: s.id, dueAt: "2026-03-02T01:00:00.000Z", state: "running" });
    db.prepare("DELETE FROM project WHERE id = 'p1'").run();
    expect(store.get(s.id)).toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS n FROM schedule_run").get()).toEqual({ n: 0 });
  });
});

describe("schedule store: runs", () => {
  it("records skipped and running runs and updates them", () => {
    const { store, clock } = setup();
    const s = store.save(input(), who);
    const skipped = store.createRun({ scheduleId: s.id, dueAt: "2026-03-01T01:00:00.000Z", state: "skipped", skipReason: "host_not_running" });
    expect(skipped).toMatchObject({ state: "skipped", skipReason: "host_not_running", questions: [] });
    expect(skipped.endedAt).toBeDefined();
    const run = store.createRun({ scheduleId: s.id, dueAt: "2026-03-02T01:00:00.000Z", state: "running" });
    expect(run.startedAt).toBe("2026-03-02T10:00:00.000Z");
    expect(store.runningRuns(s.id).map((r) => r.id)).toEqual([run.id]);
    clock.t += 5000;
    const done = store.updateRun(run.id, { state: "done", runId: "run_1", checks: { passed: 7, failed: 3, errors: 0 }, usage: { tokens: 10, ms: 5000 } });
    expect(done).toMatchObject({ state: "done", runId: "run_1", checks: { passed: 7, failed: 3, errors: 0 }, usage: { tokens: 10, ms: 5000 }, endedAt: "2026-03-02T10:00:05.000Z" });
    expect(store.runs(s.id).map((r) => r.id)).toEqual([run.id, skipped.id]);
    expect(store.runs(s.id, 1)).toHaveLength(1);
    expect(store.lastRun(s.id)?.id).toBe(run.id);
    expect(() => store.createRun({ scheduleId: "sch_x", dueAt: "x", state: "running" })).toThrow(/does not exist/);
    expect(() => store.updateRun("nope", { state: "done" })).toThrow(/does not exist/);
  });

  it("marks running runs cancelled at start", () => {
    const { store } = setup();
    const s = store.save(input(), who);
    const a = store.createRun({ scheduleId: s.id, dueAt: "2026-03-02T01:00:00.000Z", state: "running" });
    const b = store.createRun({ scheduleId: s.id, dueAt: "2026-03-02T02:00:00.000Z", state: "done" });
    expect(store.cancelStaleRuns()).toBe(1);
    expect(store.getRun(a.id)).toMatchObject({ state: "cancelled", endedAt: expect.any(String) });
    expect(store.getRun(b.id)?.state).toBe("done");
    expect(store.cancelStaleRuns()).toBe(0);
  });

  it("deletes runs older than 90 days but never a running one", () => {
    const { store, clock } = setup("2026-06-01T00:00:00.000Z");
    const s = store.save(input(), who);
    const iso = (days: number) => new Date(clock.t - days * DAY).toISOString();
    const old = store.createRun({ scheduleId: s.id, dueAt: iso(100), state: "done", startedAt: iso(100), endedAt: iso(100) });
    const oldRunning = store.createRun({ scheduleId: s.id, dueAt: iso(100), state: "running", startedAt: iso(100) });
    const fresh = store.createRun({ scheduleId: s.id, dueAt: iso(10), state: "done", startedAt: iso(10), endedAt: iso(10) });
    const skippedOld = store.createRun({ scheduleId: s.id, dueAt: iso(95), state: "skipped", skipReason: "missed_pc_off", endedAt: iso(95) });
    expect(store.cleanupRuns()).toBe(2);
    expect(store.getRun(old.id)).toBeNull();
    expect(store.getRun(skippedOld.id)).toBeNull();
    expect(store.getRun(oldRunning.id)).not.toBeNull();
    expect(store.getRun(fresh.id)).not.toBeNull();
  });
});

describe("schedule store: questions", () => {
  const key = (s: string, check = "naming") => questionKey({ scheduleId: s, checkId: check, host: "revit", ids: [1, 2, 3] });

  it("files a question and lists it by state, project and schedule", () => {
    const { store } = setup();
    const s1 = store.save(input(), who);
    const s2 = store.save(input({ projectId: "p2" }), who);
    const r1 = store.createRun({ scheduleId: s1.id, dueAt: "d", state: "running" });
    const r2 = store.createRun({ scheduleId: s2.id, dueAt: "d", state: "running" });
    const res = store.fileQuestion(fileInput(s1.id, r1.id, key(s1.id), { checkId: "naming", runId: "run_1", objects: { host: "revit", ids: [1, 2, 3] } }));
    expect(res.status).toBe("created");
    if (res.status !== "created") return;
    expect(res.question).toMatchObject({
      state: "open",
      seen: 1,
      source: { scheduleId: s1.id, scheduleRunId: r1.id, conversationId: "c1", runId: "run_1", checkId: "naming" },
      objects: { host: "revit", ids: [1, 2, 3] },
      expiresAt: "2026-03-09T10:00:00.000Z",
    });
    expect(res.question.choices).toEqual(choices);
    expect(store.getRun(r1.id)?.questions).toEqual([res.question.id]);
    store.fileQuestion(fileInput(s2.id, r2.id, key(s2.id)));
    expect(store.listQuestions()).toHaveLength(2);
    expect(store.listQuestions({ projectId: "p1" }).map((q) => q.id)).toEqual([res.question.id]);
    expect(store.listQuestions({ scheduleId: s2.id })).toHaveLength(1);
    expect(store.listQuestions({ state: "answered" })).toHaveLength(0);
    expect(store.openByKey(s1.id, key(s1.id))?.id).toBe(res.question.id);
  });

  it("dedups by key: the same key updates seen, text and objects and files nothing new", () => {
    const { store, clock } = setup();
    const s = store.save(input(), who);
    const r1 = store.createRun({ scheduleId: s.id, dueAt: "d1", state: "running" });
    const r2 = store.createRun({ scheduleId: s.id, dueAt: "d2", state: "running" });
    const k = key(s.id);
    const a = store.fileQuestion(fileInput(s.id, r1.id, k, { objects: { host: "revit", ids: [1] } }));
    clock.t += 1000;
    const b = store.fileQuestion(fileInput(s.id, r2.id, k, { text: "4 of 10 fail", objects: { host: "revit", ids: [1, 2] } }));
    expect(b.status).toBe("seen");
    if (a.status !== "created" || b.status !== "seen") throw new Error("unexpected");
    expect(b.question).toMatchObject({ id: a.question.id, seen: 2, text: "4 of 10 fail", objects: { host: "revit", ids: [1, 2] }, createdAt: a.question.createdAt });
    expect(store.getRun(r2.id)?.questions).toEqual([]);
    expect(store.listQuestions()).toHaveLength(1);
    // another schedule with the same key is a different question
    const s2 = store.save(input(), who);
    const r3 = store.createRun({ scheduleId: s2.id, dueAt: "d", state: "running" });
    expect(store.fileQuestion(fileInput(s2.id, r3.id, k)).status).toBe("created");
  });

  it("the database refuses two open questions with one key", () => {
    const { store, db } = setup();
    const s = store.save(input(), who);
    const r = store.createRun({ scheduleId: s.id, dueAt: "d", state: "running" });
    const k = key(s.id);
    store.fileQuestion(fileInput(s.id, r.id, k));
    expect(() =>
      db.prepare("INSERT INTO question (id, schedule_id, project_id, schedule_run_id, conversation_id, key, text, choices_json, state, expires_at, created_at, updated_at) VALUES ('q_dup', ?, 'p1', 'r', 'c', ?, 't', '[]', 'open', 'x', 'x', 'x')").run(s.id, k),
    ).toThrow(/UNIQUE/);
  });

  it("answers once, stores who and refuses a second answer and bad choices", () => {
    const { store, clock } = setup();
    const s = store.save(input(), who);
    const r = store.createRun({ scheduleId: s.id, dueAt: "d", state: "running" });
    const res = store.fileQuestion(fileInput(s.id, r.id, key(s.id)));
    if (res.status !== "created") throw new Error("x");
    const id = res.question.id;
    expect(() => store.answer(id, "nope", who)).toThrow(expect.objectContaining({ code: "bad_choice" }));
    clock.t += 1000;
    const a = store.answer(id, "fix", other, "please");
    expect(a).toMatchObject({ state: "answered", answer: { choiceId: "fix", note: "please", answeredBy: other, answeredAt: "2026-03-02T10:00:01.000Z" } });
    expect(() => store.answer(id, "ok", who)).toThrow(/Already answered by Lan at 2026-03-02T10:00:01.000Z/);
    expect(() => store.answer("q_none", "ok", who)).toThrow(expect.objectContaining({ code: "not_found" }));
    // an answered question without a mute lets the key be asked again at once
    expect(store.fileQuestion(fileInput(s.id, r.id, key(s.id))).status).toBe("created");
  });

  it("a mute silences the key until it ends", () => {
    const { store, clock } = setup();
    const s = store.save(input(), who);
    const r = store.createRun({ scheduleId: s.id, dueAt: "d", state: "running" });
    const k = key(s.id);
    const res = store.fileQuestion(fileInput(s.id, r.id, k));
    if (res.status !== "created") throw new Error("x");
    store.answer(res.question.id, "mute", who);
    clock.t += 6 * DAY;
    expect(store.fileQuestion(fileInput(s.id, r.id, k))).toEqual({ status: "muted", until: "2026-03-09T10:00:00.000Z" });
    expect(store.listQuestions({ state: "open" })).toHaveLength(0);
    // another key is not muted
    expect(store.fileQuestion(fileInput(s.id, r.id, key(s.id, "other"))).status).toBe("created");
    clock.t += 2 * DAY;
    expect(store.fileQuestion(fileInput(s.id, r.id, k)).status).toBe("created");
  });

  it("expires due questions and lets the key be asked again", () => {
    const { store, clock } = setup();
    const s = store.save(input(), who);
    const r = store.createRun({ scheduleId: s.id, dueAt: "d", state: "running" });
    const k = key(s.id);
    const res = store.fileQuestion(fileInput(s.id, r.id, k, { ttlDays: 1 }));
    const long = store.fileQuestion(fileInput(s.id, r.id, key(s.id, "b")));
    if (res.status !== "created" || long.status !== "created") throw new Error("x");
    expect(store.expireDue()).toEqual([]);
    clock.t += 2 * DAY;
    const expired = store.expireDue();
    expect(expired.map((q) => q.id)).toEqual([res.question.id]);
    expect(expired[0]).toMatchObject({ state: "expired" });
    expect(() => store.answer(res.question.id, "ok", who)).toThrow(expect.objectContaining({ code: "not_open" }));
    expect(store.fileQuestion(fileInput(s.id, r.id, k)).status).toBe("created");
    clock.t += 8 * DAY;
    expect(store.expireDue()).toHaveLength(2);
  });

  it("withdraws the open question with a key", () => {
    const { store } = setup();
    const s = store.save(input(), who);
    const r = store.createRun({ scheduleId: s.id, dueAt: "d", state: "running" });
    const k = key(s.id);
    store.fileQuestion(fileInput(s.id, r.id, k));
    expect(store.withdrawByKey(s.id, k)).toMatchObject({ state: "withdrawn" });
    expect(store.withdrawByKey(s.id, k)).toBeNull();
    expect(store.openByKey(s.id, k)).toBeNull();
  });

  it("keeps at most 50 open questions per schedule, the oldest expire first", () => {
    const { store, clock } = setup();
    const s = store.save(input(), who);
    const r = store.createRun({ scheduleId: s.id, dueAt: "d", state: "running" });
    const ids: string[] = [];
    for (let i = 0; i < 52; i++) {
      clock.t += 1000;
      const res = store.fileQuestion(fileInput(s.id, r.id, key(s.id, `c${i}`)));
      if (res.status === "created") ids.push(res.question.id);
    }
    expect(store.listQuestions({ scheduleId: s.id, state: "open" })).toHaveLength(50);
    expect(store.listQuestions({ scheduleId: s.id, state: "expired" }).map((q) => q.id).sort()).toEqual([ids[0]!, ids[1]!].sort());
  });

  it("validates what it files", () => {
    const { store } = setup();
    const s = store.save(input(), who);
    const r = store.createRun({ scheduleId: s.id, dueAt: "d", state: "running" });
    const k = key(s.id);
    expect(() => store.fileQuestion(fileInput(s.id, r.id, k, { choices: [choices[0]] }))).toThrow(/choices/);
    expect(() => store.fileQuestion(fileInput(s.id, r.id, k, { choices: [choices[0], choices[0]] }))).toThrow(/unique/);
    expect(() => store.fileQuestion(fileInput(s.id, r.id, k, { text: "x".repeat(4001) }))).toThrow(/characters/);
    expect(() => store.fileQuestion(fileInput(s.id, r.id, k, { objects: { host: "revit", ids: Array.from({ length: 5001 }, (_, i) => i) } }))).toThrow(/object ids/);
    expect(() => store.fileQuestion(fileInput("sch_x", r.id, k))).toThrow(/does not exist/);
  });

  it("deletes a schedule's questions with it", () => {
    const { store } = setup();
    const s = store.save(input(), who);
    const r = store.createRun({ scheduleId: s.id, dueAt: "d", state: "running" });
    store.fileQuestion(fileInput(s.id, r.id, key(s.id)));
    store.delete(s.id);
    expect(store.listQuestions()).toEqual([]);
  });
});

describe("schedule migration", () => {
  let dir = "";
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

  it("adds the tables to a database file made before it and keeps its data", () => {
    dir = mkdtempSync(join(tmpdir(), "t3-sched-"));
    let db: Db = openDatabase(dir);
    db.prepare("INSERT INTO project (id, name, created_at) VALUES ('p1', 'Old', 'x')").run();
    db.prepare("INSERT INTO conversation (id, title, created_at, updated_at) VALUES ('c1', 'Old chat', 'x', 'x')").run();
    // Put the file back to how it was before this migration.
    // The inbox table (F01), the team column (N02a), the planner sessions (N03a) the assistant tables (BA05) the Outlook tables (BA13) and the assistant settings and audit (BA15) came after it: back out of those too.
    db.exec("DROP TABLE assistant_audit; DROP TABLE assistant_setting; DROP TABLE assistant_outlook_delta; DROP TABLE assistant_outlook; DROP TABLE assistant_alias; DROP TABLE assistant_scan; DROP TABLE assistant_file; DROP TABLE assistant_card_key; DROP TABLE assistant_card; DROP TABLE assistant_signal; DROP TABLE planner_session; ALTER TABLE conversation DROP COLUMN team_json; DROP TABLE inbox_seen; DROP TABLE question; DROP TABLE schedule_run; DROP TABLE schedule;");
    const v = (db.prepare("SELECT version FROM schema_version").get() as { version: number }).version;
    db.prepare("UPDATE schema_version SET version = ?").run(v - 7);
    db.close();
    const raw = new DatabaseSync(join(dir, "harness.db"));
    expect(raw.prepare("SELECT name FROM sqlite_master WHERE name = 'schedule'").all()).toEqual([]);
    raw.close();

    db = openDatabase(dir);
    expect((db.prepare("SELECT version FROM schema_version").get() as { version: number }).version).toBe(v);
    expect(db.prepare("SELECT name FROM project").all()).toEqual([{ name: "Old" }]);
    const store = new ScheduleStore(db);
    expect(store.save(input(), who).id).toMatch(/^sch_/);
    db.close();
    // and opening again changes nothing
    db = openDatabase(dir);
    expect(new ScheduleStore(db).list()).toHaveLength(1);
    db.close();
  });
});
