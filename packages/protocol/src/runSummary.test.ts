import { describe, expect, it } from "vitest";
import type { ChangeSet, FileChangeItem } from "./changesets.js";
import type { CheckResult } from "./checks.js";
import type { Actor, BusEvent, EventType } from "./events.js";
import { runIds, runNaming, summarizeRun } from "./runSummary.js";

const USER: Actor = { kind: "user", id: "local", label: "You" };
const MODEL: Actor = { kind: "model", id: "mock:m1", label: "m1" };
const T0 = Date.parse("2026-11-27T10:00:00.000Z");

/** Records events of one run; `at` is ms from the run start. */
function recorder(runId = "r1") {
  const out: BusEvent[] = [];
  let seq = 0;
  const add = (at: number, type: EventType, payload: unknown, extra: Partial<BusEvent> = {}) => {
    out.push({ id: String(++seq), seq, ts: new Date(T0 + at).toISOString(), conversationId: "c1", runId, type, payload, from: MODEL, ...extra });
  };
  return { out, add };
}

const item = (id: string, at: number, patch: Partial<FileChangeItem> = {}): FileChangeItem => ({
  id, kind: "file", path: `notes/${id}.txt`, op: "create", mode: "staged", status: "pending", excluded: false, from: MODEL,
  beforeSize: null, afterSize: 10, added: 2, removed: 0, updatedAt: new Date(T0 + at).toISOString(), ...patch,
});
const set = (items: FileChangeItem[], state: ChangeSet["state"] = "open"): ChangeSet => ({
  id: "cs1", conversationId: "c1", target: "files", state, items, createdAt: "", updatedAt: "",
});

describe("summarizeRun", () => {
  it("sums a normal run: turns, tokens, tools and sheet sources", () => {
    const { out, add } = recorder();
    add(0, "message.created", { messageId: "u1", role: "user", text: "find D-104" }, { from: USER });
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(1200, "message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "t1", name: "drawings__find", args: {} }] }, { meta: { tokensIn: 100, tokensOut: 20, durationMs: 1200 } });
    add(1200, "tool.call", { callId: "t1", toolId: "drawings__find", server: "drawings", name: "find", args: {}, risk: "read" });
    add(1500, "tool.result", { callId: "t1", toolId: "drawings__find", text: "2 hits", isError: false, durationMs: 300, refs: [{ path: "a.pdf", page: 2, label: "A-102" }, { path: "a.pdf", page: 2, label: "A-102" }, { path: "a.pdf", page: 5 }] });
    add(2500, "message.created", { messageId: "a2", role: "assistant", text: "On A-102." }, { meta: { tokensIn: 150, tokensOut: 30, durationMs: 1000 } });
    add(2510, "run.finished", { finishReason: "stop", inputTokens: 150, outputTokens: 30 });

    const s = summarizeRun(out)!;
    expect(s).toMatchObject({
      runId: "r1", status: "finished", endCode: "stop", model: "m1", accountId: "mock", wallMs: 2510,
      actor: { kind: "model", label: "m1" },
      turns: { count: 2, tokensIn: 250, tokensOut: 50, timeMs: 2200 },
      tools: { calls: 1, failed: 0, denied: 0, stopped: 0, timeMs: 300, byTool: [{ name: "find", server: "drawings", calls: 1, timeMs: 300 }] },
      approvals: { asked: 0, waitMs: 0 },
      checks: [],
    });
    expect(s.sources).toEqual([
      { kind: "sheet", ref: { path: "a.pdf", page: 2, label: "A-102" }, hits: 2 },
      { kind: "sheet", ref: { path: "a.pdf", page: 5 }, hits: 1 },
    ]);
    expect(s.timeline.map((t) => [t.lane, t.startMs, t.endMs, t.status])).toEqual([
      ["model", 0, 1200, "ok"],
      ["tool", 1200, 1500, "ok"],
      ["model", 1500, 2500, "ok"],
    ]);
    expect(s.changes).toBeUndefined();
  });

  it("keeps cited knowledge passages of Word, Excel, text and web documents as sources", () => {
    const { out, add } = recorder();
    add(0, "run.started", {}, { from: USER, to: MODEL });
    add(10, "tool.call", { callId: "k1", toolId: "knowledge__search", server: "knowledge", name: "search", args: {}, risk: "read" });
    const cite = { kbId: "kb1", title: "t", text: "…" };
    add(20, "tool.result", {
      callId: "k1", toolId: "knowledge__search", text: "…", isError: false, durationMs: 10, refs: [{ path: "spec.pdf", page: 4, label: "spec.pdf, p. 4" }],
      knowledge: { queries: ["q"], dropped: 0, citations: [
        { ...cite, n: 1, chunkId: 1, documentId: "d1", path: "spec.pdf", kind: "pdf", page: 4, ref: { path: "spec.pdf", page: 4 } },
        { ...cite, n: 2, chunkId: 2, documentId: "d2", path: "Schedules/doors.xlsx", kind: "xlsx", range: "Doors!A2:D9" },
        { ...cite, n: 3, chunkId: 3, documentId: "d3", path: "https://example.org/codes/fire", kind: "web", url: "https://example.org/codes/fire" },
      ] },
    });
    add(30, "run.finished", { finishReason: "stop" });
    const s = summarizeRun(out)!;
    expect(s.sources.map((x) => [x.kind, x.ref.label, x.cite?.n])).toEqual([
      ["sheet", "spec.pdf, p. 4", undefined],
      ["knowledge", "doors.xlsx, Doors!A2:D9", 2],
      ["knowledge", "example.org/…/fire", 3],
    ]);
  });

  it("counts failed and denied tools and the time spent waiting for approval", () => {
    const { out, add } = recorder();
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(100, "tool.call", { callId: "t1", toolId: "files__read", server: "files", name: "read", args: {}, risk: "read" });
    add(150, "tool.error", { callId: "t1", toolId: "files__read", text: "Not found", isError: true, durationMs: 50 });
    add(200, "tool.call", { callId: "t2", toolId: "files__delete", server: "files", name: "delete", args: {}, risk: "write" });
    add(210, "permission.requested", { requestId: "p1", callId: "t2", toolId: "files__delete", server: "files", name: "delete", args: {}, risk: "write" });
    add(4210, "permission.resolved", { requestId: "p1", callId: "t2", decision: "deny" }, { from: USER });
    add(4211, "tool.error", { callId: "t2", toolId: "files__delete", text: "The user did not allow", isError: true, durationMs: 4011 });
    add(4300, "tool.call", { callId: "t3", toolId: "files__move", server: "files", name: "move", args: {}, risk: "write" });
    add(4310, "permission.requested", { requestId: "p2", callId: "t3", toolId: "files__move", server: "files", name: "move", args: {}, risk: "write" });
    add(5310, "permission.resolved", { requestId: "p2", callId: "t3", decision: "allow_once" }, { from: USER });
    add(5410, "tool.result", { callId: "t3", toolId: "files__move", text: "ok", isError: false, durationMs: 1110 });
    add(5500, "run.finished", { finishReason: "stop" });

    const s = summarizeRun(out)!;
    expect(s.tools).toMatchObject({ calls: 3, failed: 1, denied: 1, stopped: 0, timeMs: 150 });
    expect(s.approvals).toEqual({ asked: 2, allowed: 1, denied: 1, open: 0, waitMs: 5000 });
    expect(s.timeline.filter((t) => t.lane === "approval").map((t) => [t.startMs, t.endMs, t.status])).toEqual([[210, 4210, "denied"], [4310, 5310, "ok"]]);
    expect(s.timeline.find((t) => t.label === "files.delete")!.status).toBe("denied");
  });

  it("shows an approval still waiting while the run is running", () => {
    const { out, add } = recorder();
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(100, "tool.call", { callId: "t1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write" });
    add(100, "permission.requested", { requestId: "p1", callId: "t1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write" });
    const s = summarizeRun(out)!;
    expect(s.status).toBe("running");
    expect(s.approvals).toMatchObject({ asked: 1, open: 1 });
    expect(s.timeline.find((t) => t.lane === "approval")!.status).toBe("open");
  });

  it("lists only the change set items of this run, with their latest state", () => {
    const { out, add } = recorder();
    const old = item("old", -60_000);
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(100, "tool.call", { callId: "t1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write", staged: true });
    add(120, "changeset.updated", { changeSet: set([old, item("a", 120)]) });
    add(130, "tool.result", { callId: "t1", toolId: "files__write", text: "Staged", isError: false, durationMs: 30 });
    add(200, "changeset.updated", { changeSet: set([old, item("a", 120), item("b", 200, { op: "replace", added: 3, removed: 1 })]) });
    add(300, "run.finished", { finishReason: "stop" });

    const stats = { files: 2, staged: 2, written: 0, pending: 2, applied: 0, copied: 0, dropped: 0, added: 5, removed: 1, elements: 0 };
    expect(summarizeRun(out)!.changes).toEqual({ changeSetId: "cs1", open: true, ...stats, sets: [{ changeSetId: "cs1", target: "files", open: true, ...stats }] });
    // Later the user applies one item and drops the other.
    const latest = set([{ ...old, status: "applied" }, { ...item("a", 120), status: "applied" }, { ...item("b", 200), status: "discarded" }], "applied");
    expect(summarizeRun(out, { latest })!.changes).toMatchObject({ open: false, pending: 0, applied: 1, dropped: 1, added: 2, removed: 0 });
  });

  it("counts the elements of a Revit change set and the dry run warnings of a staging call", () => {
    const { out, add } = recorder();
    const row = (id: string, elementId: number) => ({
      id, kind: "revit" as const, mode: "staged" as const, status: "pending" as const, excluded: false, from: MODEL,
      op: { kind: "setParameter" as const, elementId, parameter: "Mark", value: "W1" }, elementId, category: "Walls", elementName: "W",
      parameter: "Mark", before: null, after: "W1", beforeRaw: null, warnings: [], updatedAt: new Date(T0 + 120).toISOString(),
    });
    const files: ChangeSet = { ...set([item("f", 110)]) };
    const revit: ChangeSet = { id: "cs2", conversationId: "c1", target: "revit", state: "open", document: { title: "ARC" }, items: [row("a", 1), row("b", 2)], createdAt: "", updatedAt: "" };
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(100, "tool.call", { callId: "t1", toolId: "revit__set_parameters", server: "revit", name: "set_parameters", args: {}, risk: "write", staged: true });
    add(110, "changeset.updated", { changeSet: files });
    add(120, "changeset.updated", { changeSet: revit });
    add(130, "tool.result", { callId: "t1", toolId: "revit__set_parameters", text: JSON.stringify({ message: "Staged 2 changes", warnings: ["Duplicate Mark"] }), isError: false, durationMs: 30 });
    add(200, "run.finished", { finishReason: "stop" });
    const s = summarizeRun(out, { latest: [files, revit] })!;
    expect(s.changes).toMatchObject({ changeSetId: "cs1", files: 1, staged: 3, pending: 3, elements: 2 });
    expect(s.changes!.sets.map((x) => [x.changeSetId, x.target, x.name, x.staged, x.elements])).toEqual([["cs1", "files", undefined, 1, 0], ["cs2", "revit", "ARC", 2, 2]]);
    expect(s.checks).toEqual([{ kind: "revit_warnings", before: 1, after: 1 }]);
  });

  it("uses changed item IDs for a delayed first snapshot and ignores items staged by another run", () => {
    const { out, add } = recorder();
    const other = item("other", 80);
    const a = item("a", 90);
    const b = item("b", 100);
    add(100, "changeset.updated", { changeSet: set([other, a]), changedItemIds: [a.id] });
    add(100, "changeset.updated", { changeSet: set([other, a, b]), changedItemIds: [b.id] });

    const latest = set([other, a, b].map((i) => ({ ...i, status: "copied" })), "applied-to-copy");
    expect(summarizeRun(out, { latest })?.changes).toMatchObject({ files: 2, copied: 2, applied: 0 });
  });

  it("gives one entry per Revit document, with its element count", () => {
    const { out, add } = recorder();
    const row = (id: string, elementId: number, t = 120) => ({
      id, kind: "revit" as const, mode: "staged" as const, status: "pending" as const, excluded: false, from: MODEL,
      op: { kind: "setParameter" as const, elementId, parameter: "Mark", value: "W1" }, elementId, category: "Walls", elementName: "W",
      parameter: "Mark", before: null, after: "W1", beforeRaw: null, warnings: [], updatedAt: new Date(T0 + t).toISOString(),
    });
    const a: ChangeSet = { id: "csA", conversationId: "c1", target: "revit", state: "open", document: { title: "A", path: "C:\\P\\A.rvt" }, items: [row("a1", 1), row("a2", 1), row("a3", 2)], createdAt: "", updatedAt: "" };
    const b: ChangeSet = { id: "csB", conversationId: "c1", target: "revit", state: "open", document: { title: "B", path: "C:\\P\\B.rvt" }, items: [row("b1", 7, 150)], createdAt: "", updatedAt: "" };
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(120, "changeset.updated", { changeSet: a });
    add(150, "changeset.updated", { changeSet: b });
    add(200, "run.finished", { finishReason: "stop" });
    // B is applied later; A is still open.
    const bDone: ChangeSet = { ...b, state: "applied", items: [{ ...row("b1", 7, 150), status: "applied" }] };
    const s = summarizeRun(out, { latest: [a, bDone] })!;
    expect(s.changes!.sets.map((x) => [x.name, x.open, x.pending, x.applied, x.elements])).toEqual([["A.rvt", true, 3, 0, 2], ["B.rvt", false, 0, 1, 1]]);
    expect(s.changes).toMatchObject({ changeSetId: "csA", open: true, pending: 3, applied: 1, elements: 3 });
  });

  it("reports a guard stop, stops open calls and reads Revit warning counts", () => {
    const { out, add } = recorder();
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(10, "tool.call", { callId: "t1", toolId: "revit__warnings", server: "revit", name: "warnings", args: {}, risk: "read" });
    add(20, "tool.result", { callId: "t1", toolId: "revit__warnings", text: JSON.stringify({ warnings: [{ text: "a" }, { text: "b" }, { text: "c" }] }), isError: false, durationMs: 10 });
    add(30, "tool.call", { callId: "t2", toolId: "revit__warnings", server: "revit", name: "warnings", args: {}, risk: "read" });
    add(40, "tool.result", { callId: "t2", toolId: "revit__warnings", text: JSON.stringify({ warningCount: 1 }), isError: false, durationMs: 10 });
    add(50, "tool.call", { callId: "t3", toolId: "revit__elements", server: "revit", name: "elements", args: {}, risk: "read" });
    add(120_050, "run.failed", { code: "tool_timeout", message: "Stopped: Elements ran longer than 2 min.", retryable: false });

    const s = summarizeRun(out)!;
    expect(s).toMatchObject({ status: "failed", endCode: "tool_timeout" });
    expect(s.checks).toEqual([
      { kind: "revit_warnings", before: 3, after: 1 },
      { kind: "guard", code: "tool_timeout", message: "Stopped: Elements ran longer than 2 min." },
    ]);
    expect(s.tools).toMatchObject({ calls: 3, stopped: 1 });
    expect(s.timeline.at(-1)).toMatchObject({ label: "revit.elements", status: "stopped", endMs: 120_050 });
  });

  it("sums the naming checks stored on the applied change sets and keeps the discipline of the preset", () => {
    const { out, add } = recorder();
    const row = (id: string, elementId: number) => ({
      id, kind: "revit" as const, mode: "staged" as const, status: "pending" as const, excluded: false, from: MODEL,
      op: { kind: "setParameter" as const, elementId, parameter: "Sheet Number", value: "M101" }, elementId, category: "Sheets", elementName: "S",
      parameter: "Sheet Number", before: null, after: "M101", beforeRaw: null, warnings: [], updatedAt: new Date(T0 + 120).toISOString(),
    });
    const res = (checkId: string, kind: CheckResult["kind"], status: CheckResult["status"], checked: number, failed: number): CheckResult => ({ checkId, name: checkId, kind, status, message: "", failures: [], failed, checked, ranAt: "" });
    const a: ChangeSet = { id: "csA", conversationId: "c1", target: "revit", state: "open", document: { title: "A", path: "C:\\P\\A.rvt" }, items: [row("a1", 1)], createdAt: "", updatedAt: "" };
    const b: ChangeSet = { ...a, id: "csB", document: { title: "B", path: "C:\\P\\B.rvt" }, items: [row("b1", 2)] };
    add(0, "run.started", { agentId: "preset-disc-mep", discipline: "mep" }, { from: USER, to: { kind: "agent", id: "preset-disc-mep", label: "MEP" } });
    add(120, "changeset.updated", { changeSet: a });
    add(130, "changeset.updated", { changeSet: b });
    add(200, "run.finished", { finishReason: "stop" });
    const aDone: ChangeSet = { ...a, state: "applied", checks: [res("mep-sheet-numbers", "revit_naming", "failed", 40, 3), res("mep-system-name", "revit_parameters", "failed", 10, 10), res("views", "revit_naming", "skipped", 0, 0)] };
    const bDone: ChangeSet = { ...b, state: "applied", checks: [res("mep-sheet-numbers", "revit_naming", "passed", 5, 0)] };
    const s = summarizeRun(out, { latest: [aDone, bDone] })!;
    expect(s.discipline).toBe("mep");
    expect(s.naming).toEqual({ passed: 42, failed: 3, checks: 3, notRun: 1 });
    expect(runNaming(s.checks)).toEqual(s.naming);

    // No naming rule ran (or nothing was applied): no row; a preset without a discipline: none.
    const plain = summarizeRun(out.map((e) => (e.type === "run.started" ? { ...e, payload: { agentId: "preset-x" } } : e)), { latest: [a, b] })!;
    expect(plain.naming).toBeUndefined();
    expect(plain.discipline).toBeUndefined();
    expect(runNaming([{ kind: "changeset", changeSetId: "x", result: res("p", "revit_parameters", "failed", 3, 1) }])).toBeUndefined();
  });

  it("a plain failure is not a guard check", () => {
    const { out, add } = recorder();
    add(0, "run.started", {}, { from: USER, to: MODEL });
    add(10, "run.failed", { code: "auth", message: "Bad key", retryable: false });
    const s = summarizeRun(out)!;
    expect(s).toMatchObject({ status: "failed", endCode: "auth", endMessage: "Bad key", checks: [] });
  });

  it("handles an external agent run with no token meta and tool times from timestamps", () => {
    const agent: Actor = { kind: "agent", id: "codex", label: "Codex" };
    const { out, add } = recorder();
    add(0, "run.started", { agentId: "codex" }, { from: USER, to: agent });
    add(500, "tool.call", { callId: "x1", toolId: "codex__read", server: "codex", name: "Read README.md", args: {}, risk: "read" }, { from: agent });
    add(900, "tool.result", { callId: "x1", toolId: "codex__read", text: "…", isError: false, durationMs: 0 }, { from: agent });
    add(3000, "message.created", { messageId: "a1", role: "assistant", text: "Done." }, { from: agent });
    add(3010, "run.finished", { finishReason: "end_turn", inputTokens: 0, outputTokens: 0 }, { from: agent });

    const s = summarizeRun(out)!;
    expect(s.actor).toEqual({ kind: "agent", id: "codex", label: "Codex" });
    expect(s.agentId).toBe("codex");
    expect(s.model).toBeUndefined();
    expect(s.turns).toEqual({ count: 1, tokensIn: 0, tokensOut: 0, timeMs: 0 });
    expect(s.tools.timeMs).toBe(400);
    expect(s.timeline.find((t) => t.lane === "model")).toMatchObject({ startMs: 0, endMs: 3000 });
    expect(s.timeline.find((t) => t.lane === "model")!.tokensIn).toBeUndefined();
  });

  it("a cancelled run stops its open calls and approvals", () => {
    const { out, add } = recorder();
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(100, "tool.call", { callId: "t1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write" });
    add(110, "permission.requested", { requestId: "p1", callId: "t1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write" });
    add(2110, "run.cancelled", {}, { from: USER });

    const s = summarizeRun(out)!;
    expect(s).toMatchObject({ status: "cancelled", wallMs: 2110, tools: { calls: 1, stopped: 1 }, approvals: { asked: 1, open: 0, waitMs: 2000 } });
    expect(s.endCode).toBeUndefined();
    expect(s.timeline.map((t) => t.status)).toEqual(["stopped", "stopped"]);
  });

  it("a CLI call is its own run without run events", () => {
    const cli: Actor = { kind: "agent", id: "cli:codex", label: "codex (CLI)" };
    const { out, add } = recorder("cli_1");
    add(0, "tool.call", { callId: "k1", toolId: "files__list", server: "files", name: "list", args: {}, risk: "read" }, { from: cli });
    add(30, "tool.result", { callId: "k1", toolId: "files__list", text: "a.txt", isError: false, durationMs: 30 }, { from: { kind: "tool", id: "files__list" } });
    expect(summarizeRun(out)).toMatchObject({ actor: { kind: "cli", label: "codex (CLI)" }, status: "finished", wallMs: 30, tools: { calls: 1, timeMs: 30 } });
  });

  it("picks one run out of a whole conversation", () => {
    const a = recorder("r1");
    a.add(0, "run.started", {}, { from: USER, to: MODEL });
    a.add(10, "run.finished", { finishReason: "stop" });
    const b = recorder("r2");
    b.add(20, "run.started", {}, { from: USER, to: MODEL });
    b.add(25, "run.finished", { finishReason: "stop" });
    const all = [...a.out, ...b.out];
    expect(runIds(all)).toEqual(["r1", "r2"]);
    expect(summarizeRun(all, { runId: "r2" })).toMatchObject({ runId: "r2", wallMs: 5 });
    expect(summarizeRun(all, { runId: "nope" })).toBeUndefined();
    expect(summarizeRun([])).toBeUndefined();
  });

  it("nests delegated runs (Hub): a delegate lane, the child's summary and its spans as a nested lane", () => {
    const AGENT: Actor = { kind: "agent", id: "fake", label: "Fake Agent" };
    const p = recorder("r1");
    p.add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    p.add(1000, "tool.call", { callId: "t1", toolId: "hub__agent_delegate", server: "hub", name: "agent_delegate", args: {}, risk: "read" });
    p.add(1000, "agent.delegated", { delegationId: "d1", callId: "t1", agentId: "fake", agentLabel: "Fake Agent", task: "read", childConversationId: "c2", childRunId: "r2", depth: 1 });
    p.add(4000, "agent.returned", { delegationId: "d1", callId: "t1", agentId: "fake", agentLabel: "Fake Agent", childConversationId: "c2", childRunId: "r2", text: "done", summary: { status: "finished", wallMs: 2900, turns: 1, tokensIn: 0, tokensOut: 0, toolCalls: 1, approvals: 0, changes: 0 } });
    p.add(4000, "tool.result", { callId: "t1", toolId: "hub__agent_delegate", text: "done", isError: false, durationMs: 3000 });
    p.add(4500, "run.finished", { finishReason: "stop" });
    const c = recorder("r2");
    c.add(1100, "run.started", { agentId: "fake", parent: { runId: "r1", conversationId: "c1", label: "m1", depth: 1 } }, { from: MODEL, to: AGENT, conversationId: "c2" });
    c.add(1500, "tool.call", { callId: "x1", toolId: "fake__read", server: "fake", name: "Read notes", args: {}, risk: "read" }, { from: AGENT, conversationId: "c2" });
    c.add(1600, "question.asked", { questionId: "q1", question: "Which level?", agentLabel: "Fake Agent", expiresAt: "" }, { from: AGENT });
    c.add(2600, "question.answered", { questionId: "q1", status: "answered", answer: "L2" }, { from: USER });
    c.add(3000, "tool.result", { callId: "x1", toolId: "fake__read", text: "ok", isError: false, durationMs: 1500 }, { conversationId: "c2" });
    c.add(3900, "message.created", { messageId: "a1", role: "assistant", text: "done" }, { from: AGENT, conversationId: "c2" });
    c.add(3950, "run.finished", { finishReason: "stop" }, { from: AGENT, conversationId: "c2" });

    // Without the child's events: the delegate lane and the delegation, no nested summary.
    const flat = summarizeRun(p.out)!;
    expect(flat.timeline.filter((t) => t.lane === "delegate")).toEqual([{ lane: "delegate", label: "Asked Fake Agent", startMs: 1000, endMs: 4000, status: "ok" }]);
    expect(flat.delegations).toMatchObject([{ agentId: "fake", childRunId: "r2", status: "finished", startMs: 1000, endMs: 4000 }]);
    expect(flat.delegations[0]!.summary).toBeUndefined();

    const s = summarizeRun(p.out, { children: c.out })!;
    const child = s.delegations[0]!.summary!;
    expect(child).toMatchObject({ runId: "r2", status: "finished", actor: { kind: "agent", label: "Fake Agent" }, parent: { runId: "r1", depth: 1 }, questions: { asked: 1, answered: 1, waitMs: 1000 } });
    expect(child.tools.calls).toBe(1);
    // Child spans on the parent's clock, one level down, labelled with the delegate.
    const nested = s.timeline.filter((t) => t.depth === 1);
    expect(nested.map((t) => [t.lane, t.startMs, t.endMs, t.via])).toEqual([
      ["tool", 1500, 3000, "Fake Agent"],
      ["question", 1600, 2600, "Fake Agent"],
      ["model", 1100, 3900, "Fake Agent"],
    ].sort((a, b) => (a[1] as number) - (b[1] as number)));
    // The parent's own numbers stay its own.
    expect(s.tools.calls).toBe(1);
  });

  it("a delegation still open when the parent was stopped ends as cancelled", () => {
    const p = recorder("r1");
    p.add(0, "run.started", {}, { from: USER, to: MODEL });
    p.add(100, "agent.delegated", { delegationId: "d1", callId: "t1", agentId: "fake", agentLabel: "Fake Agent", task: "x", childConversationId: "c2", childRunId: "r2", depth: 1 });
    p.add(900, "run.cancelled", {});
    const s = summarizeRun(p.out)!;
    expect(s.delegations[0]).toMatchObject({ status: "cancelled", endMs: 900 });
    expect(s.timeline.find((t) => t.lane === "delegate")!.status).toBe("stopped");
  });

  it("lists the artifacts the run made or changed: latest title and version, created wins over updated", () => {
    const { out, add } = recorder();
    const art = (id: string, title: string, version: number, type = "markdown") => ({ artifactId: id, title, type, version, bytes: 10, sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(100, "tool.call", { callId: "t1", toolId: "artifacts__create", server: "artifacts", name: "create", args: {}, risk: "write" });
    add(110, "artifact.created", art("art_00000000000000000000000001", "Report", 1), { causedBy: "2" });
    add(120, "tool.result", { callId: "t1", toolId: "artifacts__create", text: "Created", isError: false, durationMs: 10 });
    add(200, "artifact.updated", art("art_00000000000000000000000001", "Report, rev B", 2));
    add(300, "artifact.updated", art("art_00000000000000000000000002", "Door schedule", 4, "csv"));
    add(400, "artifact.updated", art("art_00000000000000000000000002", "Door schedule", 5, "csv"));
    add(500, "run.finished", { finishReason: "stop", inputTokens: 1, outputTokens: 1 });
    // Another run's artifact event is not this run's.
    add(600, "artifact.created", art("art_00000000000000000000000003", "Other", 1), { runId: "r2" });
    expect(summarizeRun(out)!.artifacts).toEqual([
      { id: "art_00000000000000000000000001", title: "Report, rev B", type: "markdown", version: 2, action: "created" },
      { id: "art_00000000000000000000000002", title: "Door schedule", type: "csv", version: 5, action: "updated" },
    ]);
  });

  it("an artifact deleted in the run reads deleted; a run without artifact events has none", () => {
    const { out, add } = recorder();
    const art = (version: number) => ({ artifactId: "art_00000000000000000000000001", title: "Report", type: "markdown", version, bytes: 10, sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
    add(0, "run.started", { accountId: "mock", model: "m1" }, { from: USER, to: MODEL });
    add(10, "artifact.created", art(1));
    add(20, "artifact.deleted", art(1), { from: USER });
    add(30, "artifact.updated", art(2));
    add(40, "run.finished", { finishReason: "stop", inputTokens: 1, outputTokens: 1 });
    expect(summarizeRun(out)!.artifacts).toEqual([{ id: "art_00000000000000000000000001", title: "Report", type: "markdown", version: 2, action: "deleted" }]);
    const plain = recorder();
    plain.add(0, "run.started", {}, { from: USER, to: MODEL });
    plain.add(10, "run.finished", { finishReason: "stop", inputTokens: 1, outputTokens: 1 });
    expect(summarizeRun(plain.out)!.artifacts).toEqual([]);
  });
});
