import type { BusEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { scriptOutputForUser, changeSetById, changeSummary, continueRequest, emptyThread, guardStop, isArtifactWrite, openChangeSet, openChangeSets, pendingPermission, pendingQuestion, reduceThread, runCards } from "./thread";
import { spanRowLabel, timelineRows } from "./runView";

let seq = 0;
const ev = (type: BusEvent["type"], payload: unknown, extra: Partial<BusEvent> = {}): BusEvent => ({
  id: String(++seq), seq, ts: "", conversationId: "c", type, payload, from: { kind: "system", id: "t" }, ...extra,
});

describe("reduceThread", () => {
  it("puts the calls a Code Mode script made under the script's row, with their approval", () => {
    const model = { kind: "model" as const, id: "p:m", label: "m" };
    let s = reduceThread(emptyThread, ev("run.started", { accountId: "p", model: "m" }, { runId: "r1" }));
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "c1", name: "harness__code_run", args: { code: "print(1)" } }] }, { runId: "r1", from: model }));
    s = reduceThread(s, ev("tool.call", { callId: "c1", toolId: "harness__code_run", server: "harness", name: "code_run", args: { code: "print(1)" }, risk: "read" }, { runId: "r1", from: model }));
    s = reduceThread(s, ev("tool.call", { callId: "c1.1", toolId: "files__write", server: "files", name: "write", args: { path: "a" }, risk: "write", parentCallId: "c1" }, { runId: "r1", from: model, parentId: "x" }));
    s = reduceThread(s, ev("permission.requested", { requestId: "p1", callId: "c1.1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write", parentCallId: "c1" }, { runId: "r1" }));
    // No row of its own: it is a child of the script, and its approval is the pending one.
    expect(s.messages.some((m) => m.toolCallIds?.includes("c1.1"))).toBe(false);
    expect(s.tools.c1!.children).toEqual(["c1.1"]);
    expect(pendingPermission(s)?.callId).toBe("c1.1");
    s = reduceThread(s, ev("tool.result", { callId: "c1", toolId: "harness__code_run", text: "1\n[script: 1 tool call, 0.0 s]", isError: false, durationMs: 9, script: { calls: 1, failed: 0, denied: 0, cpuMs: 1 } }, { runId: "r1" }));
    expect(s.tools.c1).toMatchObject({ status: "done", script: { calls: 1 } });
  });

  it("shows a script's result without the lines written for the model", () => {
    expect(scriptOutputForUser("3 doors: D-1, D-2, D-3\n[script: 4 tool calls, 0.2 s]")).toBe("3 doors: D-1, D-2, D-3");
    expect(scriptOutputForUser("(The script printed nothing. Use print(...) or return a value.)\n[script: 0 tool calls, 0.0 s]")).toBe("");
  });

  it("restores the answer view (CLI mode) from the user message", () => {
    const s = reduceThread(emptyThread, ev("message.created", { messageId: "u1", role: "user", text: "x", lean: true }));
    expect(s.messages[0]!.lean).toBe(true);
  });

  it("builds a streamed reply and finalises it", () => {
    let s = emptyThread;
    s = reduceThread(s, ev("message.created", { messageId: "u1", role: "user", text: "hi" }));
    s = reduceThread(s, ev("run.started", { accountId: "mock", model: "m" }, { runId: "r1" }));
    s = reduceThread(s, ev("reasoning.delta", { messageId: "a1", text: "think" }));
    s = reduceThread(s, ev("message.delta", { messageId: "a1", text: "Hel" }));
    s = reduceThread(s, ev("message.delta", { messageId: "a1", text: "lo" }));
    expect(s.activeRun).toEqual({ runId: "r1", model: "m", messageId: "a1", startedAt: expect.any(Number) });
    expect(s.messages[1]).toMatchObject({ text: "Hello", reasoning: "think", streaming: true });
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "Hello", model: "m" }, { meta: { tokensOut: 3 } }));
    s = reduceThread(s, ev("run.finished", { finishReason: "stop", inputTokens: 2, outputTokens: 3 }));
    expect(s.activeRun).toBeUndefined();
    expect(s.messages).toHaveLength(2);
    expect(s.messages[1]).toMatchObject({ text: "Hello", reasoning: "think", streaming: false, tokensOut: 3 });
    expect(s.lastUsage).toEqual({ inputTokens: 2, outputTokens: 3 });
  });

  it("keeps what the user attached on the message (rebuilt from message.created)", () => {
    const att = { kind: "file", format: "pdf", name: "fire.pdf", path: "Specs/fire.pdf", text: "EI 60", chars: 5, truncated: false, tokens: 30, refs: [{ path: "Specs/fire.pdf", page: 1 }] };
    const s = reduceThread(emptyThread, ev("message.created", { messageId: "u1", role: "user", text: "check", attachments: [att] }));
    expect(s.messages[0]!.attachments).toEqual([att]);
    expect(reduceThread(emptyThread, ev("message.created", { messageId: "u2", role: "user", text: "x" })).messages[0]!.attachments).toBeUndefined();
  });

  it("shows 'Waiting for <server>, N ahead' while queued and the request numbers on the reply", () => {
    const model = { kind: "model" as const, id: "gpu:m", label: "m" };
    let s = reduceThread(emptyThread, ev("run.started", { accountId: "gpu", model: "m" }, { runId: "r1" }));
    const q = { requestId: "q1", accountId: "gpu", model: "m", server: "Office GPU", priority: "chat" };
    s = reduceThread(s, ev("model.queued", { ...q, ahead: 2 }, { runId: "r1", from: model }));
    expect(s.activeRun?.queued).toEqual({ server: "Office GPU", ahead: 2 });
    s = reduceThread(s, ev("model.queued", { ...q, ahead: 1 }, { runId: "r1", from: model }));
    expect(s.activeRun?.queued).toEqual({ server: "Office GPU", ahead: 1 });
    // Queue events of another run do not touch this one.
    expect(reduceThread(s, ev("model.queued", { ...q, ahead: 5 }, { runId: "r2", from: model })).activeRun?.queued?.ahead).toBe(1);
    s = reduceThread(s, ev("model.request", { requestId: "q1", accountId: "gpu", model: "m", priority: "chat", queuedMs: 1500 }, { runId: "r1", from: model }));
    expect(s.activeRun?.queued).toBeUndefined();
    s = reduceThread(s, ev("model.response", { requestId: "q1", accountId: "gpu", model: "m", priority: "chat", queuedMs: 1500, ttftMs: 300, durationMs: 2000, inputTokens: 5, outputTokens: 40, tokensPerSec: 23.5, finishReason: "stop" }, { runId: "r1", from: model }));
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "Hi", model: "m" }, { runId: "r1", from: model }));
    expect(s.messages[0]!.timing).toEqual({ queuedMs: 1500, ttftMs: 300, tokensPerSec: 23.5 });
    expect(s.pendingTiming).toBeUndefined();
  });

  it("a run stopped while queued ends the waiting state", () => {
    let s = reduceThread(emptyThread, ev("run.started", { accountId: "gpu", model: "m" }, { runId: "r1" }));
    s = reduceThread(s, ev("model.queued", { requestId: "q1", accountId: "gpu", model: "m", server: "GPU", priority: "chat", ahead: 1 }, { runId: "r1" }));
    expect(s.activeRun?.queued?.ahead).toBe(1);
    s = reduceThread(s, ev("run.cancelled", {}, { runId: "r1" }));
    expect(s.activeRun).toBeUndefined();
  });

  it("keeps attached images and the sheet refs of tool results", () => {
    let s = reduceThread(emptyThread, ev("message.created", { messageId: "u1", role: "user", text: "what is this", images: [{ mediaType: "image/png", data: "AAAA", label: "A-101" }] }));
    expect(s.messages[0]!.images).toEqual([{ mediaType: "image/png", data: "AAAA", label: "A-101" }]);
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "t1", name: "drawings__find", args: { text: "D-104" } }] }));
    s = reduceThread(s, ev("tool.call", { callId: "t1", toolId: "drawings__find", server: "drawings", name: "find", args: { text: "D-104" }, risk: "read" }));
    s = reduceThread(s, ev("tool.result", { callId: "t1", toolId: "drawings__find", text: "1 hit", isError: false, durationMs: 4, refs: [{ path: "a.pdf", page: 2, label: "A-102" }] }));
    expect(s.tools.t1).toMatchObject({ status: "done", refs: [{ path: "a.pdf", page: 2, label: "A-102" }] });
  });

  it("puts an external agent's tool calls under the message it is writing", () => {
    const agent = { kind: "agent" as const, id: "codex", label: "Codex" };
    let s = reduceThread(emptyThread, ev("run.started", { agentId: "codex" }, { runId: "r1", to: agent }));
    expect(s.activeRun?.model).toBe("Codex");
    s = reduceThread(s, ev("reasoning.delta", { messageId: "a1", text: "plan" }, { runId: "r1", from: agent }));
    s = reduceThread(s, ev("tool.call", { callId: "t1", toolId: "codex__read", server: "codex", name: "Read notes.txt", args: {}, risk: "read" }, { runId: "r1", from: agent }));
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "Done" }, { runId: "r1", from: agent }));
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]).toMatchObject({ who: "Codex", text: "Done", toolCallIds: ["t1"] });
  });

  it("keeps the error of a failed run until the next run starts", () => {
    let s = reduceThread(emptyThread, ev("run.failed", { code: "auth", message: "bad key", retryable: false }));
    expect(s.lastError?.code).toBe("auth");
    s = reduceThread(s, ev("run.started", { accountId: "a", model: "m" }, { runId: "r2" }));
    expect(s.lastError).toBeUndefined();
  });

  it("tracks a tool call through permission to its result", () => {
    let s = reduceThread(emptyThread, ev("run.started", { accountId: "a", model: "m" }, { runId: "r1" }));
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "t1", name: "files__write", args: { path: "x" } }] }));
    expect(s.messages[0]!.toolCallIds).toEqual(["t1"]);
    expect(s.tools.t1!.status).toBe("queued");
    s = reduceThread(s, ev("tool.call", { callId: "t1", toolId: "files__write", server: "files", name: "write", args: { path: "x" }, risk: "write" }));
    s = reduceThread(s, ev("permission.requested", { requestId: "p1", callId: "t1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write" }));
    expect(pendingPermission(s)).toMatchObject({ callId: "t1", requestId: "p1", name: "write" });
    s = reduceThread(s, ev("permission.resolved", { requestId: "p1", callId: "t1", decision: "allow_once" }));
    expect(pendingPermission(s)).toBeUndefined();
    s = reduceThread(s, ev("tool.result", { callId: "t1", toolId: "files__write", text: "Wrote 3 characters", isError: false, durationMs: 4 }));
    expect(s.tools.t1).toMatchObject({ status: "done", result: "Wrote 3 characters", durationMs: 4 });
  });

  it("marks denied calls and calls cut off by the end of the run", () => {
    let s = reduceThread(emptyThread, ev("message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "t1", name: "w", args: {} }, { id: "t2", name: "w", args: {} }] }));
    s = reduceThread(s, ev("tool.call", { callId: "t1", toolId: "w", server: "s", name: "w", args: {}, risk: "write" }));
    s = reduceThread(s, ev("permission.requested", { requestId: "p1", callId: "t1", toolId: "w", server: "s", name: "w", args: {}, risk: "write" }));
    s = reduceThread(s, ev("permission.resolved", { requestId: "p1", callId: "t1", decision: "deny" }));
    s = reduceThread(s, ev("tool.error", { callId: "t1", toolId: "w", text: "The user did not allow this tool call.", isError: true, durationMs: 0 }));
    s = reduceThread(s, ev("run.cancelled", {}));
    expect(s.tools.t1!.status).toBe("denied");
    expect(s.tools.t2!.status).toBe("stopped");
  });

  it("shows a tool call from the CLI as its own row", () => {
    const s = reduceThread(emptyThread, ev("tool.call", { callId: "c1", toolId: "files__read", server: "files", name: "read", args: { path: "a" }, risk: "read" }, { from: { kind: "agent", id: "cli:codex", label: "codex (CLI)" } }));
    expect(s.messages).toEqual([{ id: "call:c1", role: "assistant", text: "", reasoning: "", streaming: false, who: "codex (CLI)", toolCallIds: ["c1"] }]);
    expect(s.tools.c1!.status).toBe("running");
  });

  it("knows a guard stop and continues with the same agent and model", () => {
    let s = reduceThread(emptyThread, ev("run.started", { accountId: "ollama", model: "qwen" }, { runId: "r1" }));
    s = reduceThread(s, ev("run.failed", { code: "repeat_output", message: "Stopped: the model kept repeating the same text.", retryable: true }));
    expect(guardStop(s)?.code).toBe("repeat_output");
    expect(continueRequest(s)).toEqual({ text: "Continue.", accountId: "ollama", model: "qwen" });
    // The next run clears the stop.
    s = reduceThread(s, ev("run.started", { agentId: "codex" }, { runId: "r2" }));
    expect(guardStop(s)).toBeUndefined();
    expect(continueRequest(s)).toBeUndefined();
    s = reduceThread(s, ev("run.failed", { code: "stream_idle", message: "Stopped: Codex sent nothing for 2 min.", retryable: true }));
    expect(continueRequest(s)).toEqual({ text: "Continue.", agentId: "codex" });
  });

  it("does not offer Continue for other errors", () => {
    let s = reduceThread(emptyThread, ev("run.started", { accountId: "a", model: "m" }, { runId: "r1" }));
    s = reduceThread(s, ev("run.failed", { code: "auth", message: "Bad key", retryable: false }));
    expect(guardStop(s)).toBeUndefined();
    expect(continueRequest(s)).toBeUndefined();
  });

  it("shows the open change set from changeset events, and hides it once applied or discarded", () => {
    const item = (id: string, over: Record<string, unknown> = {}) => ({ id, kind: "file", path: `${id}.txt`, op: "create", mode: "staged", status: "pending", excluded: false, from: { kind: "model", id: "m" }, beforeSize: null, afterSize: 3, added: 2, removed: 1, updatedAt: "", ...over });
    const set = (state: string, items: unknown[]) => ({ changeSet: { id: "cs1", conversationId: "c", target: "files", state, items, createdAt: "", updatedAt: "" } });
    let s = reduceThread(emptyThread, ev("tool.call", { callId: "w1", toolId: "files__write", server: "files", name: "write", args: { path: "a.txt" }, risk: "write", staged: true }));
    expect(s.tools.w1!.staged).toBe(true);
    expect(openChangeSet(s)).toBeUndefined();
    s = reduceThread(s, ev("changeset.updated", set("open", [item("a"), item("b", { excluded: true }), item("c", { mode: "written", status: "applied" })])));
    const open = openChangeSet(s)!;
    expect(open.id).toBe("cs1");
    expect(changeSummary(open)).toEqual({ files: 3, added: 6, removed: 3, pending: 1, written: 1, elements: 0 });
    s = reduceThread(s, ev("changeset.applied", set("applied", [item("a", { status: "applied" })])));
    expect(openChangeSet(s)).toBeUndefined();
    expect(s.changeSets?.files?.state).toBe("applied");
    s = reduceThread(s, ev("changeset.updated", set("open", [])));
    expect(openChangeSet(s)).toBeUndefined();
  });

  it("keeps a Revit change set next to the file one and counts its elements", () => {
    const row = (id: string, elementId: number, over: Record<string, unknown> = {}) => ({ id, kind: "revit", mode: "staged", status: "pending", excluded: false, from: { kind: "model", id: "m" }, op: { kind: "setParameter", elementId, parameter: "Comments", value: "x" }, elementId, category: "Walls", elementName: "W", parameter: "Comments", before: null, after: "x", beforeRaw: null, warnings: [], updatedAt: "", ...over });
    const file = { id: "f", kind: "file", path: "a.txt", op: "create", mode: "staged", status: "pending", excluded: false, from: { kind: "model", id: "m" }, beforeSize: null, afterSize: 1, added: 1, removed: 0, updatedAt: "" };
    let s = reduceThread(emptyThread, ev("changeset.updated", { changeSet: { id: "cs1", conversationId: "c", target: "files", state: "open", items: [file], createdAt: "", updatedAt: "" } }));
    s = reduceThread(s, ev("changeset.updated", { changeSet: { id: "cs2", conversationId: "c", target: "revit", state: "open", document: { title: "ARC" }, items: [row("a", 1), row("b", 1, { parameter: "Mark" }), row("c", 2, { excluded: true })], createdAt: "", updatedAt: "" } }));
    expect(openChangeSets(s).map((c) => c.id)).toEqual(["cs1", "cs2"]);
    expect(changeSummary(openChangeSet(s, "revit")!)).toEqual({ files: 0, added: 0, removed: 0, pending: 2, written: 0, elements: 2 });
    s = reduceThread(s, ev("changeset.applied", { changeSet: { id: "cs2", conversationId: "c", target: "revit", state: "applied", items: [], createdAt: "", updatedAt: "" } }));
    expect(openChangeSets(s).map((c) => c.id)).toEqual(["cs1"]);
  });

  it("keeps one Revit change set per document, each with its own counts, until it is applied", () => {
    const row = (id: string, elementId: number) => ({ id, kind: "revit", mode: "staged", status: "pending", excluded: false, from: { kind: "model", id: "m" }, op: { kind: "setParameter", elementId, parameter: "Comments", value: "x" }, elementId, category: "Walls", elementName: "W", parameter: "Comments", before: null, after: "x", beforeRaw: null, warnings: [], updatedAt: "" });
    const set = (id: string, path: string, state: string, items: unknown[]) => ({ changeSet: { id, conversationId: "c", target: "revit", state, document: { title: path.replace(/^.*\\|\.rvt$/g, ""), path }, items, createdAt: id, updatedAt: "" } });
    let s = reduceThread(emptyThread, ev("changeset.updated", set("csB", "C:\\P\\B.rvt", "open", [row("b1", 7), row("b2", 8), row("b3", 9), row("b4", 9), row("b5", 9)])));
    s = reduceThread(s, ev("changeset.updated", set("csA", "C:\\P\\A.rvt", "open", [row("a1", 1), row("a2", 2), row("a3", 2)])));
    // A later event for B (the same document, path written differently) replaces B, not A.
    s = reduceThread(s, ev("changeset.updated", set("csB", "c:/p/b.rvt", "open", [row("b1", 7), row("b2", 8), row("b3", 9), row("b4", 9), row("b5", 9)])));
    const open = openChangeSets(s);
    expect(open.map((c) => c.id)).toEqual(["csA", "csB"]);
    expect(open.map((c) => changeSummary(c).pending)).toEqual([3, 5]);
    expect(open.map((c) => changeSummary(c).elements)).toEqual([2, 3]);
    expect(Object.keys(s.changeSets!)).toHaveLength(2);
    // Apply A: only B stays open; A keeps its applied state for the run summary.
    s = reduceThread(s, ev("changeset.applied", set("csA", "C:\\P\\A.rvt", "applied", [{ ...row("a1", 1), status: "applied" }])));
    expect(openChangeSets(s).map((c) => c.id)).toEqual(["csB"]);
    expect(changeSetById(s, "csA")!.state).toBe("applied");
    // A new set for A later takes the place of the applied one.
    s = reduceThread(s, ev("changeset.updated", set("csA2", "C:\\P\\A.rvt", "open", [row("n1", 1)])));
    expect(openChangeSets(s).map((c) => c.id)).toEqual(["csA2", "csB"]);
    expect(changeSetById(s, "csA")).toBeUndefined();
  });

  it("keeps run events and places a summary card after the last message of each ended run", () => {
    const at = (s: number) => ({ ts: new Date(Date.UTC(2026, 10, 27, 10, 0, s)).toISOString() });
    let s = emptyThread;
    s = reduceThread(s, ev("message.created", { messageId: "u1", role: "user", text: "list files" }, { runId: "r1", ...at(0) }));
    s = reduceThread(s, ev("run.started", { accountId: "mock", model: "m" }, { runId: "r1", ...at(0) }));
    s = reduceThread(s, ev("message.delta", { messageId: "a1", text: "I'll" }, { runId: "r1", ...at(1) }));
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "I'll use a tool.", toolCalls: [{ id: "t1", name: "files__list", args: {} }] }, { runId: "r1", ...at(1), meta: { tokensIn: 10, tokensOut: 5, durationMs: 1000 } }));
    expect(s.runEvents.r1!.map((e) => e.type)).toEqual(["message.created", "run.started", "message.created"]);
    expect(runCards(s)).toEqual([]);
    s = reduceThread(s, ev("tool.call", { callId: "t1", toolId: "files__list", server: "files", name: "list", args: {}, risk: "read" }, { runId: "r1", ...at(1) }));
    s = reduceThread(s, ev("tool.result", { callId: "t1", toolId: "files__list", text: "a.txt", isError: false, durationMs: 1000 }, { runId: "r1", ...at(2) }));
    s = reduceThread(s, ev("message.created", { messageId: "a2", role: "assistant", text: "a.txt" }, { runId: "r1", ...at(3), meta: { tokensIn: 20, tokensOut: 5, durationMs: 1000 } }));
    s = reduceThread(s, ev("run.finished", { finishReason: "stop" }, { runId: "r1", ...at(3) }));
    // A CLI call has no run events and gets no card.
    s = reduceThread(s, ev("tool.call", { callId: "k1", toolId: "files__list", server: "files", name: "list", args: {}, risk: "read" }, { runId: "cli_1", from: { kind: "agent", id: "cli:x", label: "x (CLI)" } }));
    const cards = runCards(s);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ afterMessageId: "a2", summary: { runId: "r1", status: "finished", wallMs: 3000, turns: { count: 2, tokensIn: 30, tokensOut: 10 }, tools: { calls: 1 } } });
  });

  it("puts the card of a run that failed before any answer after the user's message", () => {
    let s = reduceThread(emptyThread, ev("message.created", { messageId: "u1", role: "user", text: "hi" }, { runId: "r1" }));
    s = reduceThread(s, ev("run.started", { accountId: "a", model: "m" }, { runId: "r1" }));
    s = reduceThread(s, ev("run.failed", { code: "auth", message: "bad key", retryable: false }, { runId: "r1" }));
    expect(runCards(s).map((c) => [c.afterMessageId, c.summary.status])).toEqual([["u1", "failed"]]);
  });
});

describe("Hub rows (5.4)", () => {
  const agent = { kind: "agent" as const, id: "fake", label: "Fake Agent" };
  const model = { kind: "model" as const, id: "mock:m", label: "m" };
  const at = (ms: number) => new Date(Date.parse("2026-11-27T10:00:00.000Z") + ms).toISOString();

  it("shows a delegate row with live status, the answer and summary, on the agent_delegate call", () => {
    let s = reduceThread(emptyThread, ev("run.started", { accountId: "mock", model: "m" }, { runId: "r1", ts: at(0) }));
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "t1", name: "hub__agent_delegate", args: { agentId: "fake", task: "read" } }] }, { runId: "r1", from: model, ts: at(100) }));
    s = reduceThread(s, ev("tool.call", { callId: "t1", toolId: "hub__agent_delegate", server: "hub", name: "agent_delegate", args: {}, risk: "read" }, { runId: "r1", from: model, ts: at(100) }));
    s = reduceThread(s, ev("agent.delegated", { delegationId: "d1", callId: "t1", agentId: "fake", agentLabel: "Fake Agent", task: "read", childConversationId: "c2", childRunId: "r2", depth: 1 }, { runId: "r1", from: model, to: agent, ts: at(110) }));
    expect(s.delegations.t1).toMatchObject({ label: "Fake Agent", task: "read", status: "running", childConversationId: "c2" });
    expect(s.messages[0]!.toolCallIds).toEqual(["t1"]);
    // The delegate's approval is asked here, "via" the delegate, though its tool row is in the child chat.
    s = reduceThread(s, ev("permission.requested", { requestId: "p1", callId: "acp_x", toolId: "fake__fs_write", server: "fake", name: "write file", args: { path: "r.md" }, risk: "write", via: { agentId: "fake", label: "Fake Agent", conversationId: "c2", runId: "r2" } }, { runId: "r2", ts: at(200) }));
    expect(pendingPermission(s)).toMatchObject({ requestId: "p1", via: "Fake Agent", status: "asking" });
    s = reduceThread(s, ev("permission.resolved", { requestId: "p1", callId: "acp_x", decision: "allow_once" }, { runId: "r2", ts: at(300) }));
    expect(pendingPermission(s)).toBeUndefined();
    expect(s.activeRun?.runId).toBe("r1");
    const summary = { status: "finished", wallMs: 800, turns: 1, tokensIn: 0, tokensOut: 0, toolCalls: 1, approvals: 1, changes: 1 };
    s = reduceThread(s, ev("agent.returned", { delegationId: "d1", callId: "t1", agentId: "fake", agentLabel: "Fake Agent", childConversationId: "c2", childRunId: "r2", text: "Done.", summary }, { runId: "r1", from: agent, ts: at(900) }));
    expect(s.delegations.t1).toMatchObject({ status: "finished", text: "Done.", summary });
    s = reduceThread(s, ev("tool.result", { callId: "t1", toolId: "hub__agent_delegate", text: "Fake Agent answered", isError: false, durationMs: 800 }, { runId: "r1", ts: at(900) }));
    s = reduceThread(s, ev("message.created", { messageId: "a2", role: "assistant", text: "ok" }, { runId: "r1", from: model, ts: at(1000) }));
    s = reduceThread(s, ev("run.finished", { finishReason: "stop" }, { runId: "r1", ts: at(1010) }));

    // The run card nests the child's run when its chat's events are given.
    const child: BusEvent[] = [
      ev("run.started", { agentId: "fake", parent: { runId: "r1", conversationId: "c", label: "m", depth: 1 } }, { runId: "r2", conversationId: "c2", from: model, to: agent, ts: at(120) }),
      ev("message.created", { messageId: "b1", role: "assistant", text: "Done." }, { runId: "r2", conversationId: "c2", from: agent, ts: at(880) }),
      ev("run.finished", { finishReason: "stop" }, { runId: "r2", conversationId: "c2", from: agent, ts: at(890) }),
    ];
    const card = runCards(s, child)[0]!.summary;
    expect(card.delegations[0]!.summary).toMatchObject({ runId: "r2", status: "finished" });
    // The delegate's approval (shown here, with the child's run id) counts in the child's summary.
    expect(card.delegations[0]!.summary!.approvals.asked).toBe(1);
    const rows = timelineRows(card.timeline);
    expect(rows.map((r) => [r.label, r.depth])).toEqual([["Model", 0], ["Tools", 0], ["Delegates", 0], ["Fake Agent", 1]]);
    expect(spanRowLabel(rows[3]!.spans.find((t) => t.lane === "model")!)).toBe("↳ Fake Agent · Model");
  });

  it("an ask_user question card opens, then closes when answered, timed out or cancelled", () => {
    let s = reduceThread(emptyThread, ev("question.asked", { questionId: "q1", question: "Which level?", options: ["L1", "L2"], agentLabel: "Fake Agent", expiresAt: "" }, { runId: "r1" }));
    expect(pendingQuestion(s)).toMatchObject({ questionId: "q1", options: ["L1", "L2"], status: "open" });
    s = reduceThread(s, ev("question.asked", { questionId: "q1", question: "Which level?", agentLabel: "Fake Agent", expiresAt: "" }, { runId: "r1" }));
    expect(s.questions).toHaveLength(1);
    s = reduceThread(s, ev("question.answered", { questionId: "q1", status: "answered", answer: "L2" }, { runId: "r1" }));
    expect(pendingQuestion(s)).toBeUndefined();
    expect(s.questions[0]).toMatchObject({ status: "answered", answer: "L2" });
    s = reduceThread(s, ev("question.asked", { questionId: "q2", question: "Still there?", agentLabel: "Second", expiresAt: "", via: { agentId: "fake2", label: "Second", conversationId: "c3", runId: "r3" } }, { runId: "r3" }));
    expect(pendingQuestion(s)).toMatchObject({ via: "Second" });
    s = reduceThread(s, ev("question.answered", { questionId: "q2", status: "timeout" }, { runId: "r3" }));
    expect(pendingQuestion(s)).toBeUndefined();
  });

  it("a delegate's chat links back to the chat that asked", () => {
    const s = reduceThread(emptyThread, ev("run.started", { agentId: "fake", parent: { runId: "r1", conversationId: "c1", label: "Assistant", depth: 1 } }, { runId: "r2" }));
    expect(s.parent).toEqual({ runId: "r1", conversationId: "c1", label: "Assistant", depth: 1 });
  });
});

describe("artifacts (A10, roadmap/e-artifacts.md E.4.2)", () => {
  const ART = "art_01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const model = { kind: "model" as const, id: "p:m", label: "Assistant" };
  const user = { kind: "user" as const, id: "user", label: "You" };
  const pay = (version: number, title = "Door schedule") => ({ artifactId: ART, title, type: "csv", version, bytes: 10 + version, sha256: String(version).repeat(64) });
  /** A run that creates the artifact and updates it by a patch; then the user restores v1 and deletes it. */
  const events = (): BusEvent[] => {
    seq = 100;
    return [
      ev("run.started", { accountId: "p", model: "m" }, { runId: "r1" }),
      ev("message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "c1", name: "artifacts__create", args: {} }, { id: "c2", name: "artifacts__update", args: {} }] }, { runId: "r1", from: model }),
      ev("tool.call", { callId: "c1", toolId: "artifacts__create", server: "artifacts", name: "create", args: { title: "Door schedule" }, risk: "write" }, { id: "evt-c1", runId: "r1", from: model }),
      ev("artifact.created", pay(1), { runId: "r1", from: model, causedBy: "evt-c1", ts: "2026-12-01T10:00:00.000Z" }),
      ev("tool.result", { callId: "c1", toolId: "artifacts__create", text: `Created artifact ${ART} v1`, isError: false, durationMs: 3 }, { runId: "r1" }),
      ev("tool.call", { callId: "c2", toolId: "artifacts__update", server: "artifacts", name: "update", args: { id: ART }, risk: "write" }, { id: "evt-c2", runId: "r1", from: model }),
      ev("artifact.updated", pay(2, "Door schedule, level 1"), { runId: "r1", from: model, causedBy: "evt-c2", ts: "2026-12-01T10:01:00.000Z" }),
      ev("tool.result", { callId: "c2", toolId: "artifacts__update", text: `Updated ${ART} to v2`, isError: false, durationMs: 2 }, { runId: "r1" }),
      ev("run.finished", { stopReason: "end" }, { runId: "r1" }),
      ev("artifact.updated", pay(3, "Door schedule, level 1"), { from: user, ts: "2026-12-01T10:02:00.000Z" }),
      ev("artifact.deleted", pay(3, "Door schedule, level 1"), { from: user }),
    ];
  };

  it("created: the artifact with v1, its card on the tool row that made it", () => {
    const s = events().slice(0, 5).reduce(reduceThread, emptyThread);
    expect(s.artifacts?.[ART]).toEqual({
      id: ART, title: "Door schedule", type: "csv", latestVersion: 1,
      versions: [{ version: 1, bytes: 11, sha256: "1".repeat(64), at: "2026-12-01T10:00:00.000Z", by: "Assistant", runId: "r1" }],
    });
    expect(s.tools.c1).toMatchObject({ status: "done", eventId: "evt-c1", artifact: { id: ART, version: 1 } });
    // No extra row: the card is where the tool row is.
    expect(s.messages.map((m) => m.id)).toEqual(["a1"]);
    expect(isArtifactWrite(s.tools.c1!)).toBe(true);
  });

  it("updated: v2 with the new title on its own tool row; the user's restore adds v3 without a row", () => {
    const evs = events();
    let s = evs.slice(0, 9).reduce(reduceThread, emptyThread);
    expect(s.artifacts?.[ART]).toMatchObject({ title: "Door schedule, level 1", latestVersion: 2 });
    expect(s.artifacts?.[ART]!.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(s.tools.c2!.artifact).toEqual({ id: ART, version: 2 });
    expect(s.tools.c1!.artifact).toEqual({ id: ART, version: 1 });
    s = reduceThread(s, evs[9]!);
    expect(s.artifacts?.[ART]).toMatchObject({ latestVersion: 3 });
    expect(s.artifacts?.[ART]!.versions.at(-1)).toMatchObject({ version: 3, by: "You" });
    expect(s.messages.map((m) => m.id)).toEqual(["a1"]);
  });

  it("deleted: marked, versions kept for the muted cards", () => {
    const s = events().reduce(reduceThread, emptyThread);
    expect(s.artifacts?.[ART]).toMatchObject({ deleted: true, latestVersion: 3 });
    expect(s.artifacts?.[ART]!.versions).toHaveLength(3);
    expect(s.tools.c1!.artifact).toEqual({ id: ART, version: 1 });
  });

  it("a replay of the stored events gives the same state, and a repeated event changes nothing", () => {
    const evs = events();
    const live = evs.reduce(reduceThread, emptyThread);
    const replayed = evs.reduce(reduceThread, emptyThread);
    expect(replayed.artifacts).toEqual(live.artifacts);
    expect(replayed.tools).toEqual(live.tools);
    expect(replayed.messages).toEqual(live.messages);
    const once = evs.slice(0, 5).reduce(reduceThread, emptyThread);
    expect(reduceThread(once, evs[3]!).artifacts).toEqual(once.artifacts);
  });

  it("a version an agent made without a tool row of this chat gets a card row of its own, once", () => {
    const agent = { kind: "agent" as const, id: "claude-code", label: "Claude Code" };
    let s = reduceThread(emptyThread, ev("artifact.created", pay(1), { runId: "r9", from: agent }));
    s = reduceThread(s, ev("artifact.created", pay(1), { runId: "r9", from: agent }));
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]).toMatchObject({ id: `art:${ART}:1`, artifact: { id: ART, version: 1 }, who: "Claude Code", runId: "r9" });
  });

  it("the write tools count as artifact rows before their event arrives; read and list do not", () => {
    expect(isArtifactWrite({ toolId: "artifacts__create" })).toBe(true);
    expect(isArtifactWrite({ toolId: "artifacts__update" })).toBe(true);
    expect(isArtifactWrite({ toolId: "artifacts__read" })).toBe(false);
    expect(isArtifactWrite({ toolId: "artifacts__list" })).toBe(false);
  });
});

describe("team notes (agent teams)", () => {
  const attached = { teamId: "t", teamName: "BIM coordination", leadAgentId: "native", members: [{ agentId: "native", name: "Assistant", role: "Coordinator" }], by: "user" as const };
  it("adds a note row for team.attached, team.detached and team.lead_changed, once each", () => {
    let s = reduceThread(emptyThread, ev("team.attached", attached));
    s = reduceThread(s, ev("team.lead_changed", { teamId: "t", fromAgentId: "native", fromLabel: "Assistant", toAgentId: "codex", toLabel: "Codex", note: "check doors", summary: "Summary text", tokens: 1800 }));
    const dup = ev("team.detached", { teamId: "t", teamName: "BIM coordination" });
    s = reduceThread(reduceThread(s, dup), dup);
    expect(s.messages.map((m) => m.teamNote?.kind)).toEqual(["attached", "lead_changed", "detached"]);
    expect(s.messages[1]!.teamNote).toMatchObject({ kind: "lead_changed", p: { toLabel: "Codex", note: "check doors", tokens: 1800 } });
    expect(s.messages[0]).toMatchObject({ role: "assistant", text: "", streaming: false });
  });
  it("does not touch a run in progress", () => {
    let s = reduceThread(emptyThread, ev("run.started", { accountId: "a", model: "m" }, { runId: "r1" }));
    s = reduceThread(s, ev("team.attached", attached));
    expect(s.activeRun?.runId).toBe("r1");
  });
});
