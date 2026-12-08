import { describe, expect, it } from "vitest";
import { auditCsv, buildAuditLog } from "./audit.js";
import type { ChangeSet } from "./changesets.js";
import type { Actor, BusEvent, EventType } from "./events.js";
import type { ToolRisk } from "./tools.js";

const USER: Actor = { kind: "user", id: "local", label: "You" };
const MODEL: Actor = { kind: "model", id: "mock:test-model", label: "test-model" };
const T0 = Date.parse("2026-12-01T09:00:00.000Z");

function recorder() {
  const out: BusEvent[] = [];
  let seq = 0;
  const add = (at: number, type: EventType, payload: unknown, from: Actor = MODEL) => {
    out.push({ id: String(++seq), seq, ts: new Date(T0 + at).toISOString(), conversationId: "c1", runId: "r1", type, payload, from });
  };
  const call = (at: number, callId: string, risk: ToolRisk, args: unknown = {}, name = "revit_set_parameter") =>
    add(at, "tool.call", { callId, toolId: `revit:${name}`, server: "revit", name, args, risk });
  const result = (at: number, callId: string, isError = false, text = "SECRET OUTPUT") =>
    add(at, isError ? "tool.error" : "tool.result", { callId, toolId: "x", text, isError, durationMs: 40 });
  const resolve = (at: number, callId: string, decision: string) => add(at, "permission.resolved", { requestId: `q-${callId}`, callId, decision }, USER);
  return { out, add, call, result, resolve };
}

describe("buildAuditLog", () => {
  it("gives two rows, in time order, for a write call with approval", () => {
    const r = recorder();
    r.call(0, "a", "write", { documentTitle: "Tower.rvt" });
    r.resolve(2000, "a", "allow_once");
    r.result(3000, "a");
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => x.action)).toEqual(["tool_call", "approval_allowed"]);
    expect(rows[0]).toMatchObject({ result: "ok", tool: "revit_set_parameter", risk: "write", target: "Tower.rvt", who: { kind: "agent", id: "mock:test-model" } });
    expect(rows[1]).toMatchObject({ result: "ok", who: { kind: "user", id: "local" } });
    expect(rows[0]!.ts <= rows[1]!.ts).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("SECRET OUTPUT");
  });

  it("marks a denied call as denied on both rows", () => {
    const r = recorder();
    r.call(0, "a", "destructive");
    r.resolve(1000, "a", "deny");
    r.result(1100, "a", true);
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => [x.action, x.result])).toEqual([["tool_call", "denied"], ["approval_denied", "denied"]]);
  });

  it("marks a failed call as tool_failed with result error", () => {
    const r = recorder();
    r.call(0, "a", "write");
    r.result(500, "a", true);
    const rows = buildAuditLog(r.out);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "tool_failed", result: "error" });
  });

  it("leaves out read calls unless includeReads is set", () => {
    const r = recorder();
    r.call(0, "a", "read", {}, "revit_get_elements");
    r.result(100, "a");
    expect(buildAuditLog(r.out)).toEqual([]);
    expect(buildAuditLog(r.out, { includeReads: true }).map((x) => x.action)).toEqual(["tool_call"]);
  });

  it("covers mode, change set, consent, delegation and question events", () => {
    const r = recorder();
    r.add(0, "permission.mode", { mode: "auto-approve", previous: "ask", by: "user", reason: "User picked it" }, USER);
    const cs = { id: "cs1", conversationId: "c1", target: "revit", state: "applied", items: [{}, {}], document: { title: "Tower", path: "C:\\p\\Tower.rvt" }, createdAt: "", updatedAt: "" } as unknown as ChangeSet;
    r.add(10, "changeset.applied", { changeSet: cs }, USER);
    r.add(20, "changeset.discarded", { changeSet: { ...cs, state: "discarded" } }, USER);
    r.add(30, "consent.resolved", { consentId: "k", decision: "deny" }, USER);
    r.add(40, "consent.resolved", { consentId: "k2", decision: "allow_chat" }, USER);
    r.add(50, "agent.delegated", { delegationId: "d", callId: "a", agentId: "mep", agentLabel: "MEP", task: "Check ducts", childConversationId: "c2", childRunId: "r2", depth: 1 });
    r.add(60, "question.answered", { questionId: "q", status: "answered", answer: "Rename" }, USER);
    r.add(70, "question.answered", { questionId: "q2", status: "timeout" }, USER);
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => x.action)).toEqual(["mode_changed", "changeset_applied", "changeset_discarded", "consent_refused", "consent_given", "delegated", "question_answered"]);
    expect(rows[1]).toMatchObject({ target: "Tower.rvt", result: "ok" });
    expect(rows[3]!.result).toBe("denied");
  });

  it("keeps rows within 200 characters of detail", () => {
    const r = recorder();
    r.add(0, "agent.delegated", { delegationId: "d", callId: "a", agentId: "x", agentLabel: "X", task: "t".repeat(500), childConversationId: "c2", childRunId: "r2", depth: 1 });
    expect(buildAuditLog(r.out)[0]!.detail!.length).toBeLessThanOrEqual(200);
  });
});

describe("who on events (T25)", () => {
  it("shows the device as \"name (device)\", the Windows user for a local answer, and the plain label without via", () => {
    const r = recorder();
    r.call(0, "a", "write");
    r.resolve(1000, "a", "allow_once");
    r.out[1]!.meta = { via: { device: { id: "d1", name: "Site phone" }, osUser: "thanh", machine: "PC-01" } };
    r.call(2000, "b", "write");
    r.resolve(3000, "b", "allow_once");
    r.out[3]!.meta = { via: { osUser: "thanh", machine: "PC-01" } };
    r.call(4000, "c", "write");
    r.resolve(5000, "c", "allow_once");
    const who = buildAuditLog(r.out).filter((x) => x.action === "approval_allowed").map((x) => x.who);
    expect(who.map((w) => w.label)).toEqual(["Site phone (device)", "thanh", "You"]);
    expect(who.every((w) => w.kind === "user")).toBe(true);
    // The machine name is not a column of the CSV or a field of a row.
    expect(auditCsv(buildAuditLog(r.out))).not.toContain("PC-01");
  });

  it("does not rename an agent's event from a via it should not have", () => {
    const r = recorder();
    r.call(0, "a", "write");
    r.out[0]!.meta = { via: { osUser: "thanh" } };
    expect(buildAuditLog(r.out)[0]!.who.label).toBe("test-model");
  });
});

describe("scheduled checks and durable questions (J.3.10)", () => {
  const SYSTEM: Actor = { kind: "system", id: "scheduler", label: "Scheduler" };
  const run = (phase: string, extra: Record<string, unknown> = {}) => ({ scheduleId: "sch_1", scheduleRunId: "sr1", title: "Night", dueAt: "2026-12-02T02:00:00Z", dueLocal: "02:00", target: "Tower.rvt", phase, ...extra });

  it("gives a user row for a schedule change with the project as target", () => {
    const r = recorder();
    r.add(0, "schedule.changed", { scheduleId: "sch_1", projectId: "p1", title: "Night", change: "created", when: "daily 02:00 Mon–Fri" }, USER);
    expect(buildAuditLog(r.out)).toEqual([
      expect.objectContaining({ action: "schedule_changed", target: "p1", result: "ok", who: { kind: "user", id: "local", label: "You" }, detail: "created: Night, daily 02:00 Mon–Fri" }),
    ]);
  });

  it("gives system rows for a run: started, skipped (error) and ended", () => {
    const r = recorder();
    r.add(0, "schedule.run", run("started"), SYSTEM);
    r.add(1000, "schedule.run", run("skipped", { skipReason: "host_not_running" }), SYSTEM);
    r.add(2000, "schedule.run", run("ended", { state: "done", checks: { passed: 10, failed: 3, errors: 0 }, questions: 2, tokens: 41_000 }), SYSTEM);
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => x.action)).toEqual(["schedule_run", "schedule_run", "schedule_run"]);
    expect(rows.map((x) => x.result)).toEqual(["ok", "error", "ok"]);
    expect(rows.map((x) => x.detail)).toEqual(["started, due 02:00", "skipped: host_not_running", "done: 3 checks failed, 2 questions, 41 k tokens"]);
    expect(rows[0]).toMatchObject({ target: "Tower.rvt", who: { kind: "system", id: "scheduler" } });
  });

  it("audits only durable questions asked, with the first 200 characters", () => {
    const r = recorder();
    r.add(0, "question.asked", { questionId: "q1", question: "blocking ask_user", agentLabel: "x", expiresAt: "z" });
    r.add(1000, "question.asked", { questionId: "q_2", question: "w".repeat(300), agentLabel: "x", expiresAt: "z", durable: true, document: "Tower.rvt" });
    const rows = buildAuditLog(r.out);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "question_asked", target: "Tower.rvt", who: { kind: "agent" } });
    expect(rows[0]!.detail!.length).toBe(200);
  });

  it("gives a durable answer the choice label, the note, the device and the Windows user", () => {
    const r = recorder();
    r.add(0, "question.answered", { questionId: "q_2", status: "answered", answer: "b", choiceId: "b", choiceLabel: "Fix it", note: "after lunch", document: "Tower.rvt", who: { id: "local", label: "Lan", device: "Phone", windowsUser: "CORP\\lan" } }, USER);
    const rows = buildAuditLog(r.out);
    expect(rows[0]).toMatchObject({ action: "question_answered", target: "Tower.rvt", detail: "Fix it: after lunch", who: { kind: "user", id: "local", label: "Lan", device: "Phone", windowsUser: "CORP\\lan" } });
  });

  it("still gives an old ask_user answer its free text, and no row for a timeout", () => {
    const r = recorder();
    r.add(0, "question.answered", { questionId: "q1", status: "answered", answer: "Level 2" }, USER);
    r.add(1000, "question.answered", { questionId: "q3", status: "timeout" }, USER);
    const rows = buildAuditLog(r.out);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ detail: "Level 2", who: { kind: "user", id: "local" } });
  });
});

describe("auditCsv", () => {
  it("starts with a BOM, uses CRLF and a header row", () => {
    const csv = auditCsv([]);
    expect(csv.startsWith("﻿Time,")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("guards a cell that starts with =", () => {
    const r = recorder();
    r.call(0, "a", "write", { path: "=HYPERLINK(\"x\")" });
    const csv = auditCsv(buildAuditLog(r.out));
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });

  it("keeps Vietnamese text", () => {
    const r = recorder();
    r.call(0, "a", "write", { path: "Bản vẽ/Tầng 1, mặt bằng.rvt" });
    const csv = auditCsv(buildAuditLog(r.out));
    expect(csv).toContain(`"Bản vẽ/Tầng 1, mặt bằng.rvt"`);
  });

  it("artifact events give artifact rows in place of the create or update call; the text is never in a row", () => {
    const r = recorder();
    const art = (version: number, title = "Door schedule") => ({ artifactId: "art_00000000000000000000000001", title, type: "csv", version, bytes: 24, sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
    r.add(0, "tool.call", { callId: "a", toolId: "artifacts__create", server: "artifacts", name: "create", args: { title: "Door schedule", type: "csv", text: "SECRET TEXT" }, risk: "write" });
    r.out.push({ ...r.out.at(-1)!, id: "ev-art1", seq: 99, ts: new Date(T0 + 10).toISOString(), type: "artifact.created", payload: art(1), causedBy: r.out.at(-1)!.id });
    r.result(20, "a");
    // A refused update (a bad patch) made no version: it stays a tool_failed row.
    r.add(30, "tool.call", { callId: "b", toolId: "artifacts__update", server: "artifacts", name: "update", args: { id: "art_00000000000000000000000001", replace: [{ old: "x", new: "y" }] }, risk: "write" });
    r.result(40, "b", true);
    r.add(50, "artifact.deleted", art(1), USER);
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => [x.action, x.result])).toEqual([["artifact_created", "ok"], ["tool_failed", "error"], ["artifact_deleted", "ok"]]);
    expect(rows[0]).toMatchObject({ tool: "create", risk: "write", target: "Door schedule", detail: "art_00000000000000000000000001 v1, csv, 24 bytes", who: { kind: "agent", id: "mock:test-model" } });
    expect(rows[2]).toMatchObject({ who: { kind: "user", id: "local" }, target: "Door schedule" });
    expect(rows[2]!.tool).toBeUndefined();
    expect(JSON.stringify(rows)).not.toContain("SECRET TEXT");
  });

  it("an update without a recorded call still gives an artifact_updated row", () => {
    const r = recorder();
    r.add(0, "artifact.updated", { artifactId: "art_00000000000000000000000001", title: "Report", type: "markdown", version: 3, bytes: 5, sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
    expect(buildAuditLog(r.out)).toEqual([expect.objectContaining({ action: "artifact_updated", result: "ok", detail: "art_00000000000000000000000001 v3, markdown, 5 bytes" })]);
  });

  it("an export that ran is artifact_exported with its file; a denied or failed one is not", () => {
    const r = recorder();
    const exp = (at: number, callId: string) =>
      r.add(at, "tool.call", { callId, toolId: "artifacts__export", server: "artifacts", name: "export", args: { id: "art_00000000000000000000000001", path: "reports/door-schedule.csv" }, risk: "write", staged: true });
    exp(0, "a");
    r.result(10, "a");
    exp(20, "b");
    r.resolve(30, "b", "deny");
    r.result(31, "b", true);
    exp(40, "c");
    r.result(50, "c", true);
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => x.action)).toEqual(["artifact_exported", "tool_call", "approval_denied", "tool_failed"]);
    expect(rows[0]).toMatchObject({ target: "reports/door-schedule.csv", result: "ok", detail: "art_00000000000000000000000001; staged in a change set" });
    expect(rows[1]!.result).toBe("denied");
    expect(auditCsv(rows)).toContain("artifact_exported");
  });
});
