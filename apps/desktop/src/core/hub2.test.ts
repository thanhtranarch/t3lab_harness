import type { BusEvent, Memory, RunSummary, TimelineSpan } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { COMMANDS, parseCommand } from "./composer";
import { orchestrationLine, spanRowLabel, summaryRows, timelineRows } from "./runView";
import { continueRequest, emptyThread, handoffTarget, orchestrationOfCall, pendingProposals, reduceThread, runningGroup } from "./thread";

let seq = 0;
const ev = (type: BusEvent["type"], payload: unknown, extra: Partial<BusEvent> = {}): BusEvent => ({
  id: String(++seq), seq, ts: "", conversationId: "c", runId: "r1", type, payload, from: { kind: "system", id: "t" }, ...extra,
});
const sum = { status: "finished", wallMs: 1200, turns: 1, tokensIn: 0, tokensOut: 0, toolCalls: 0, approvals: 0, changes: 1 } as const;
const mem: Memory = { id: "mem1", projectId: "p1", kind: "fact", body: "Doors are 900 mm", status: "proposed", createdAt: "", updatedAt: "" };

describe("Hub 2 in the chat reducer", () => {
  it("subagents: a row under the tool call, each with its task, vendor and model; the end marks unstarted ones and the time", () => {
    let s = emptyThread;
    s = reduceThread(s, ev("subagents.started", { orchestrationId: "os", agents: [{ agentId: "claude-code", label: "Your Claude Code", vendor: "Anthropic", task: "check ARC sheets" }, { agentId: "codex", label: "Your Codex", vendor: "OpenAI", task: "check MEP" }, { agentId: "native", label: "Assistant · m1", vendor: "gemini", model: "m1", task: "check CnS" }], budgetShare: 2000, by: "agent", callId: "t9" }, { ts: "2026-12-07T08:00:00.000Z" }));
    expect(s.messages).toHaveLength(0);
    const o = orchestrationOfCall(s, "t9")!;
    expect(o).toMatchObject({ kind: "subagents", status: "running", budgetShare: 2000, startedAt: Date.parse("2026-12-07T08:00:00.000Z") });
    expect(o.parts.map((p) => [p.status, p.task, p.vendor])).toEqual([["waiting", "check ARC sheets", "Anthropic"], ["waiting", "check MEP", "OpenAI"], ["waiting", "check CnS", "gemini"]]);
    expect(o.parts[2]!.model).toBe("m1");
    s = reduceThread(s, ev("subagents.child", { orchestrationId: "os", index: 0, agentId: "claude-code", agentLabel: "Your Claude Code", childConversationId: "c0", childRunId: "r0", status: "running" }));
    s = reduceThread(s, ev("subagents.child", { orchestrationId: "os", index: 0, agentId: "claude-code", agentLabel: "Your Claude Code", childConversationId: "c0", childRunId: "r0", status: "finished", text: "3 sheets lack a scale.", summary: sum, changeSetIds: ["cs0"] }));
    s = reduceThread(s, ev("subagents.finished", { orchestrationId: "os", status: "cancelled", finished: 1, failed: 2, message: "The subagents were stopped." }, { ts: "2026-12-07T08:00:20.000Z" }));
    const end = s.orchestrations.os!;
    expect(end.status).toBe("cancelled");
    expect(end.endedAt! - end.startedAt!).toBe(20_000);
    expect(end.parts.map((p) => p.status)).toEqual(["finished", "cancelled", "cancelled"]);
    expect(end.parts[0]).toMatchObject({ text: "3 sheets lack a scale.", changeSetIds: ["cs0"], childConversationId: "c0" });
  });

  it("a parallel run: a card row, children with their change sets, the judge's choice and the discarded sets", () => {
    let s = emptyThread;
    s = reduceThread(s, ev("run.started", { agentId: "hub:parallel", coordinator: "parallel", accountId: "mock", model: "m" }));
    s = reduceThread(s, ev("parallel.started", { orchestrationId: "o1", task: "check walls", rubric: "pick B", agents: [{ agentId: "a", label: "A1" }, { agentId: "b", label: "B1" }], judge: { agentId: "j", label: "Judge" }, budgetShare: 3000, by: "user" }));
    expect(s.messages.map((m) => m.orchestrationId)).toEqual(["o1"]);
    expect(s.orchestrations.o1!.parts.map((p) => p.status)).toEqual(["waiting", "waiting"]);
    s = reduceThread(s, ev("parallel.child", { orchestrationId: "o1", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "ca", childRunId: "ra", status: "running" }));
    s = reduceThread(s, ev("parallel.child", { orchestrationId: "o1", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "ca", childRunId: "ra", status: "finished", text: "A says", summary: sum, changeSetIds: ["csa"] }));
    s = reduceThread(s, ev("parallel.child", { orchestrationId: "o1", index: 1, agentId: "b", agentLabel: "B1", childConversationId: "cb", childRunId: "rb", status: "finished", text: "B says", summary: sum, changeSetIds: ["csb"] }));
    s = reduceThread(s, ev("parallel.judged", { orchestrationId: "o1", status: "finished", judge: { agentId: "j", label: "Judge", childConversationId: "cj" }, choice: 1, merged: false, reason: "Better", text: "B says", kept: [{ index: 1, changeSetIds: ["csb"], childConversationId: "cb" }], discarded: [{ index: 0, changeSetIds: ["csa"], childConversationId: "ca", note: "Discarded: Judge chose B" }] }));
    const o = s.orchestrations.o1!;
    expect(o).toMatchObject({ status: "finished", budgetShare: 3000, rubric: "pick B", judge: { choice: 1, reason: "Better", childConversationId: "cj" } });
    expect(o.parts.map((p) => [p.status, p.sets, p.note])).toEqual([["finished", "discarded", "Discarded: Judge chose B"], ["finished", "kept", undefined]]);
    // Continue after a stopped pipeline or parallel run goes to the chat's model, not to "hub:parallel".
    s = reduceThread(s, ev("run.failed", { code: "budget", message: "x", retryable: true }));
    expect(continueRequest(s)).toEqual({ text: "Continue.", accountId: "mock", model: "m" });
  });

  it("a pipeline started by an agent's tool call goes under that tool row; a stopped one marks the steps", () => {
    let s = emptyThread;
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "t1", name: "hub__pipeline_run", args: {} }] }));
    s = reduceThread(s, ev("pipeline.started", { orchestrationId: "o2", name: "Review", task: "t", steps: [{ agentId: "a", label: "A1", instruction: "x" }, { agentId: "b", label: "B1", instruction: "y" }], by: "agent", callId: "t1" }));
    expect(s.messages.some((m) => m.orchestrationId)).toBe(false);
    expect(orchestrationOfCall(s, "t1")?.name).toBe("Review");
    s = reduceThread(s, ev("pipeline.step", { orchestrationId: "o2", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "ca", childRunId: "ra", status: "running" }));
    s = reduceThread(s, ev("pipeline.finished", { orchestrationId: "o2", status: "cancelled", done: 0, text: "", message: "The pipeline was stopped." }));
    expect(s.orchestrations.o2!.parts.map((p) => p.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("a group chat: a card row, turns added as they start with how the speaker was picked, and why it ended", () => {
    let s = emptyThread;
    s = reduceThread(s, ev("run.started", { agentId: "hub:group", coordinator: "group", accountId: "mock", model: "m" }));
    s = reduceThread(s, ev("group.started", { orchestrationId: "o3", task: "walls", agents: [{ agentId: "a", label: "A1" }, { agentId: "b", label: "B1" }], moderator: { label: "round-robin" }, maxTurns: 4, by: "user" }));
    expect(s.messages.map((m) => m.orchestrationId)).toEqual(["o3"]);
    expect(s.orchestrations.o3).toMatchObject({ kind: "group", parts: [], moderator: "round-robin", maxTurns: 4 });
    s = reduceThread(s, ev("group.turn", { orchestrationId: "o3", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "ca", childRunId: "ra", status: "running", pick: { by: "round-robin" } }));
    s = reduceThread(s, ev("group.turn", { orchestrationId: "o3", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "ca", childRunId: "ra", status: "finished", text: "A says", summary: sum, pick: { by: "round-robin" } }));
    s = reduceThread(s, ev("group.turn", { orchestrationId: "o3", index: 1, agentId: "b", agentLabel: "B1", childConversationId: "cb", childRunId: "rb", status: "running", pick: { by: "fallback", note: "bad answer" } }));
    expect(s.orchestrations.o3!.parts.map((p) => [p.index, p.label, p.status, p.pick?.by])).toEqual([[0, "A1", "finished", "round-robin"], [1, "B1", "running", "fallback"]]);
    s = reduceThread(s, ev("group.finished", { orchestrationId: "o3", status: "cancelled", reason: "cancelled", turns: 1, text: "A says", message: "The group chat was stopped." }));
    expect(s.orchestrations.o3).toMatchObject({ status: "cancelled", reason: "cancelled", text: "A says" });
    expect(s.orchestrations.o3!.parts.map((p) => p.status)).toEqual(["finished", "cancelled"]);
    // Started by an agent's group_chat: under that tool row.
    let a = reduceThread(emptyThread, ev("message.created", { messageId: "a1", role: "assistant", text: "", toolCalls: [{ id: "t9", name: "hub__group_chat", args: {} }] }));
    a = reduceThread(a, ev("group.started", { orchestrationId: "o4", task: "t", agents: [], moderator: { agentId: "m", label: "Mod" }, maxTurns: 2, by: "agent", callId: "t9" }));
    expect(orchestrationOfCall(a, "t9")?.kind).toBe("group");
    expect(a.messages.some((m) => m.orchestrationId)).toBe(false);
  });

  it("a group chat: what the user wrote is placed after the turns that had started; every moderator run is kept; runningGroup says where the composer writes", () => {
    let s = emptyThread;
    s = reduceThread(s, ev("run.started", { agentId: "hub:group", coordinator: "group", accountId: "mock", model: "m" }));
    s = reduceThread(s, ev("group.started", { orchestrationId: "o5", task: "walls", agents: [{ agentId: "a", label: "A1" }, { agentId: "b", label: "B1" }], moderator: { agentId: "m", label: "Mod" }, maxTurns: 4, by: "user" }));
    expect(runningGroup(s)?.id).toBe("o5");
    const said = ev("group.said", { orchestrationId: "o5", messageId: "u0", text: "Hello all." }, { from: { kind: "user", id: "user" } });
    s = reduceThread(s, said);
    s = reduceThread(s, said);
    s = reduceThread(s, ev("group.moderated", { orchestrationId: "o5", index: 0, childConversationId: "cm0", childRunId: "rm0", status: "finished", pick: { by: "moderator", agentId: "a" } }));
    s = reduceThread(s, ev("group.turn", { orchestrationId: "o5", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "ca", childRunId: "ra", status: "running", pick: { by: "moderator", moderatorRunId: "rm0", moderatorConversationId: "cm0" } }));
    s = reduceThread(s, ev("group.said", { orchestrationId: "o5", messageId: "u1", text: "Check the stairs." }));
    s = reduceThread(s, ev("group.moderated", { orchestrationId: "o5", index: 1, childConversationId: "cm1", childRunId: "rm1", status: "finished", pick: { by: "done" } }));
    expect(s.orchestrations.o5!.said).toEqual([{ messageId: "u0", text: "Hello all.", afterTurns: 0 }, { messageId: "u1", text: "Check the stairs.", afterTurns: 1 }]);
    expect(s.orchestrations.o5!.moderators?.map((m) => [m.index, m.childConversationId, m.status])).toEqual([[0, "cm0", "finished"], [1, "cm1", "finished"]]);
    s = reduceThread(s, ev("group.finished", { orchestrationId: "o5", status: "finished", reason: "done", turns: 1, text: "x" }));
    expect(runningGroup(s)).toBeUndefined();
    s = reduceThread(s, ev("run.finished", { finishReason: "stop" }));
    expect(runningGroup(s)).toBeUndefined();
    // A group chat in another run (not the active one) is not where the composer writes.
    let other = reduceThread(emptyThread, ev("run.started", { agentId: "native" }, { runId: "r2" }));
    other = reduceThread(other, ev("group.started", { orchestrationId: "o6", task: "t", agents: [], moderator: { label: "round-robin" }, maxTurns: 2, by: "user" }, { runId: "r1" }));
    expect(runningGroup(other)).toBeUndefined();
  });

  it("a group chat in the run summary rows and the timeline", () => {
    const o: RunSummary["orchestrations"][number] = { id: "o3", kind: "group", name: "walls", status: "finished", moderator: "round-robin", maxTurns: 8, reason: "done", parts: [{ index: 0, agentId: "a", label: "A1", status: "finished" }, { index: 1, agentId: "b", label: "B1", status: "finished" }] };
    expect(orchestrationLine(o)).toBe("walls: 2 turns of at most 8, moderator: Round-robin (take turns); the moderator said the task is done");
    expect(orchestrationLine({ ...o, moderator: "Fake", status: "failed", reason: "guard", message: "Stopped before turn 3." })).toBe("walls: 2 turns of at most 8, moderator: Fake; a run guard stopped it (Stopped before turn 3.)");
    const spans: TimelineSpan[] = [{ lane: "moderator", label: "Moderator: turn 1", startMs: 0, endMs: 10, status: "ok" }, { lane: "group", label: "Turn 1: A1", startMs: 10, endMs: 50, status: "ok" }];
    expect(timelineRows(spans).map((r) => r.label)).toEqual(["Moderator", "Group chat turns"]);
    expect(spans.map(spanRowLabel)).toEqual(["Moderator", "Group chat turns"]);
    expect(COMMANDS.find((c) => c.name === "group")).toMatchObject({ arg: "<task>" });
    expect(parseCommand("/group discuss the walls")).toMatchObject({ command: { name: "group" }, arg: "discuss the walls" });
  });

  it("a handoff is a note row; a memory proposal is a card that follows the user's accept or reject", () => {
    let s = emptyThread;
    s = reduceThread(s, ev("agent.handoff", { handoffId: "h1", fromAgentId: "native", fromLabel: "Assistant", toAgentId: "fake", toLabel: "Fake", by: "user", summary: "Handoff in T3Lab Harness…", tokens: 120 }));
    s = reduceThread(s, ev("agent.handoff", { handoffId: "h1", fromLabel: "Assistant", toAgentId: "fake", toLabel: "Fake", by: "user", summary: "", tokens: 0 }));
    expect(s.messages.filter((m) => m.handoff)).toHaveLength(1);
    expect(s.messages[0]!.handoff).toMatchObject({ fromLabel: "Assistant", toLabel: "Fake" });
    s = reduceThread(s, ev("memory.proposed", { memory: mem, agentLabel: "Fake", via: { agentId: "fake", label: "Fake", conversationId: "c2", runId: "r2" } }));
    s = reduceThread(s, ev("memory.proposed", { memory: { ...mem, id: "mem2", body: "Walls W3" }, agentLabel: "Fake" }));
    expect(pendingProposals(s).map((p) => p.memory.id)).toEqual(["mem1", "mem2"]);
    expect(s.proposals.mem1!.via).toBe("Fake");
    s = reduceThread(s, ev("memory.write", { memory: { ...mem, status: "active", body: "Doors are 900 mm wide" } }));
    s = reduceThread(s, ev("memory.rejected", { memoryId: "mem2" }));
    expect(s.proposals.mem1).toMatchObject({ status: "accepted", memory: { body: "Doors are 900 mm wide" } });
    expect(s.proposals.mem2!.status).toBe("rejected");
    expect(pendingProposals(s)).toEqual([]);
  });

  it("the handoff approval names the agent; the composer has the Hub 2 commands", () => {
    expect(handoffTarget({ server: "hub", name: "handoff", args: { agentId: "fake2", agentLabel: "Second", note: "take over" } })).toEqual({ label: "Second", note: "take over" });
    expect(handoffTarget({ server: "files", name: "write", args: {} })).toBeUndefined();
    expect(COMMANDS.map((c) => c.name)).toEqual(expect.arrayContaining(["pipeline", "parallel", "handoff"]));
    expect(parseCommand("/parallel check the walls")).toMatchObject({ command: { name: "parallel" }, arg: "check the walls" });
  });
});

describe("Hub 2 in the run summary card", () => {
  const span = (p: Partial<TimelineSpan>): TimelineSpan => ({ lane: "parallel", label: "x", startMs: 0, endMs: 10, status: "ok", ...p });
  it("parallel lanes: one row per child, nested spans in their child's lane, then the judge", () => {
    const rows = timelineRows([
      span({ label: "A: A1", parallel: 0 }), span({ label: "B: B1", parallel: 1 }),
      span({ lane: "model", depth: 1, via: "A1", parallel: 0 }), span({ lane: "model", depth: 1, via: "B1", parallel: 1 }),
      span({ lane: "judge", label: "Judge: J", startMs: 10, endMs: 20 }),
    ]);
    expect(rows.map((r) => r.label)).toEqual(["Parallel A", "Parallel B", "Judge", "A1 (A)", "B1 (B)"]);
    expect(spanRowLabel(span({ parallel: 1 }))).toBe("Parallel B");
  });

  it("rows for orchestrations and handoffs", () => {
    const o: RunSummary["orchestrations"][number] = {
      id: "o1", kind: "parallel", name: "t", status: "finished",
      parts: [{ index: 0, agentId: "a", label: "A1", status: "finished" }, { index: 1, agentId: "b", label: "B1", status: "failed" }],
      judge: { label: "Judge", choice: 0, merged: false, reason: "B failed" }, kept: 1, discarded: 1,
    };
    expect(orchestrationLine(o)).toBe("2 agents (A A1, B B1), 1 finished; Judge chose A: B failed; 1 change set kept, 1 discarded");
    expect(orchestrationLine({ ...o, kind: "pipeline", name: "Review", judge: undefined, kept: undefined, discarded: undefined, status: "cancelled" } as RunSummary["orchestrations"][number])).toBe("Review: 1 of 2 steps finished, stopped");
    const s = { actor: { kind: "agent", id: "x", label: "Fake" }, wallMs: 0, turns: { count: 0, tokensIn: 0, tokensOut: 0, timeMs: 0 }, tools: { calls: 0, failed: 0, denied: 0, stopped: 0, timeMs: 0, byTool: [] }, approvals: { asked: 0, allowed: 0, denied: 0, open: 0, waitMs: 0 }, delegations: [], questions: { asked: 0, answered: 0, waitMs: 0 }, checks: [], status: "finished", orchestrations: [o], handoff: { in: { fromLabel: "Assistant", handoffId: "h" } } } as unknown as RunSummary;
    expect(summaryRows(s).map((r) => r.label)).toEqual(["Agent", "Time", "Model turns", "Parallel", "Continued from"]);
  });
});
