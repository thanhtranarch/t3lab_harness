import { describe, expect, it } from "vitest";
import type { Actor, BusEvent, EventType } from "./events.js";
import { budgetShare, judgePrompt, JUDGE_FORMAT, parseJudgeAnswer, pipelineStepPrompt } from "./hub2.js";
import { summarizeRun } from "./runSummary.js";

const USER: Actor = { kind: "user", id: "user", label: "You" };
const COORD: Actor = { kind: "agent", id: "hub:parallel", label: "Parallel + judge" };
const T0 = Date.parse("2026-11-27T10:00:00.000Z");

function recorder(runId: string, conversationId = "c1") {
  const out: BusEvent[] = [];
  let seq = 0;
  const add = (at: number, type: EventType, payload: unknown, extra: Partial<BusEvent> = {}) => {
    out.push({ id: `${runId}-${++seq}`, seq, ts: new Date(T0 + at).toISOString(), conversationId, runId, type, payload, from: COORD, ...extra });
  };
  return { out, add };
}

const done = { status: "finished", wallMs: 1000, turns: 1, tokensIn: 10, tokensOut: 5, toolCalls: 0, approvals: 0, changes: 1 } as const;

/** A child run of the parallel run r1, from `start` to `end`. */
function child(runId: string, label: string, start: number, end: number) {
  const c = recorder(runId, `c-${runId}`);
  const a: Actor = { kind: "agent", id: label, label };
  c.add(start, "run.started", { agentId: label, parent: { runId: "r1", conversationId: "c1", label: "Parallel + judge", depth: 1 } }, { from: COORD, to: a });
  c.add(end - 10, "message.created", { messageId: `${runId}-a`, role: "assistant", text: `answer of ${label}` }, { from: a });
  c.add(end, "run.finished", { finishReason: "stop" }, { from: a });
  return c.out;
}

describe("Hub 2 helpers", () => {
  it("a pipeline step gets the task and the previous output, by placeholder or appended", () => {
    const a = pipelineStepPrompt({ name: "Check", index: 1, count: 2, instruction: "Check this.", task: "walls", previous: { label: "Fake", text: "W3 is EI 60" } });
    expect(a).toContain('Step 2 of 2 of the pipeline "Check"');
    expect(a).toContain("Original task:\nwalls");
    expect(a).toContain("Output of step 1 (Fake):\nW3 is EI 60");
    const b = pipelineStepPrompt({ name: "Check", index: 1, count: 2, instruction: "Compare {{previous}} with {{task}}.", task: "walls", previous: { label: "Fake", text: "W3" } });
    expect(b).toContain("Compare W3 with walls.");
    expect(b).not.toContain("Original task");
    expect(b).not.toContain("Output of step");
  });

  it("parses the judge's reply: a letter, a merge on a base, or nothing", () => {
    expect(parseJudgeAnswer("CHOICE: B\nREASON: Cites the spec.", 3)).toEqual({ choice: 1, merged: false, reason: "Cites the spec." });
    expect(parseJudgeAnswer("CHOICE: MERGE BASE C\nREASON: Both help.\nThe merged text.", 3)).toEqual({ choice: 2, merged: true, reason: "Both help.", mergedText: "The merged text." });
    expect(parseJudgeAnswer("CHOICE: D\nREASON: x", 2).choice).toBeNull();
    expect(parseJudgeAnswer("I like both", 2)).toMatchObject({ choice: null, reason: "The judge did not name an answer." });
    expect(judgePrompt({ task: "t", answers: [{ label: "A1", text: "x" }, { label: "B1", text: "y" }] })).toContain("Answer B (B1):\ny");
    expect(judgePrompt({ task: "t", answers: [] })).toContain(JUDGE_FORMAT);
  });

  it("splits the remaining budget between the children and the judge", () => {
    expect(budgetShare(9000, 1000, 3)).toBe(2000);
    expect(budgetShare(null, 0, 3)).toBeUndefined();
    expect(budgetShare(10, 50, 2)).toBe(1);
  });
});

describe("summarizeRun with Hub 2", () => {
  it("a parallel run: one lane per child, the judge, nested child spans in their lane, kept and discarded sets", () => {
    const p = recorder("r1");
    p.add(0, "message.created", { messageId: "u1", role: "user", text: "Ask 2 agents" }, { from: USER });
    p.add(0, "run.started", { agentId: "hub:parallel", coordinator: "parallel" }, { from: USER, to: COORD });
    p.add(10, "parallel.started", { orchestrationId: "o1", task: "check walls", agents: [{ agentId: "a", label: "A1" }, { agentId: "b", label: "B1" }], judge: { agentId: "j", label: "Judge" }, by: "user" });
    p.add(20, "parallel.child", { orchestrationId: "o1", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "c-ra", childRunId: "ra", status: "running" });
    p.add(20, "parallel.child", { orchestrationId: "o1", index: 1, agentId: "b", agentLabel: "B1", childConversationId: "c-rb", childRunId: "rb", status: "running" });
    p.add(1000, "parallel.child", { orchestrationId: "o1", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "c-ra", childRunId: "ra", status: "finished", text: "x", summary: done, changeSetIds: ["cs-a"] });
    p.add(1500, "parallel.child", { orchestrationId: "o1", index: 1, agentId: "b", agentLabel: "B1", childConversationId: "c-rb", childRunId: "rb", status: "failed", text: "", summary: { ...done, status: "failed" }, changeSetIds: ["cs-b"] });
    p.add(2500, "parallel.judged", { orchestrationId: "o1", status: "finished", judge: { agentId: "j", label: "Judge", childConversationId: "c-rj", childRunId: "rj", summary: done }, choice: 0, merged: false, reason: "B failed", text: "x", kept: [{ index: 0, changeSetIds: ["cs-a"], childConversationId: "c-ra" }], discarded: [{ index: 1, changeSetIds: ["cs-b"], childConversationId: "c-rb", note: "Discarded" }] });
    p.add(2600, "message.created", { messageId: "a1", role: "assistant", text: "Chosen: A" });
    p.add(2610, "run.finished", { finishReason: "stop" });
    const children = [...child("ra", "A1", 30, 1000), ...child("rb", "B1", 30, 1500), ...child("rj", "Judge", 1600, 2500)];
    const s = summarizeRun(p.out, { runId: "r1", children })!;

    expect(s.orchestrations).toEqual([{
      id: "o1", kind: "parallel", name: "check walls", status: "finished",
      parts: [
        { index: 0, agentId: "a", label: "A1", status: "finished", childRunId: "ra", childConversationId: "c-ra" },
        { index: 1, agentId: "b", label: "B1", status: "failed", childRunId: "rb", childConversationId: "c-rb" },
      ],
      judge: { label: "Judge", choice: 0, merged: false, reason: "B failed" }, kept: 1, discarded: 1,
    }]);
    const lanes = s.timeline.filter((t) => t.lane === "parallel");
    expect(lanes.map((t) => [t.label, t.parallel, t.startMs, t.endMs, t.status])).toEqual([["A: A1", 0, 20, 1000, "ok"], ["B: B1", 1, 20, 1500, "error"]]);
    expect(s.timeline.find((t) => t.lane === "judge")).toMatchObject({ label: "Judge: Judge", startMs: 1500, endMs: 2500, status: "ok" });
    // Children's own spans come back in their lane, one level down.
    const nested = s.timeline.filter((t) => t.depth === 1);
    expect(nested.filter((t) => t.via === "A1").every((t) => t.parallel === 0)).toBe(true);
    expect(nested.filter((t) => t.via === "B1").every((t) => t.parallel === 1)).toBe(true);
    expect(nested.some((t) => t.via === "Judge" && t.parallel === undefined)).toBe(true);
    expect(s.delegations.map((d) => [d.kind, d.index, d.status])).toEqual([["parallel", 0, "finished"], ["parallel", 1, "failed"], ["judge", undefined, "finished"]]);
    expect(s.delegations[0]!.summary?.status).toBe("finished");
  });

  it("a pipeline stopped half way, and a run stopped while a child runs", () => {
    const p = recorder("r1");
    p.add(0, "run.started", { agentId: "hub:pipeline", coordinator: "pipeline" }, { from: USER, to: COORD });
    p.add(5, "pipeline.started", { orchestrationId: "o2", name: "Review", task: "t", steps: [{ agentId: "a", label: "A1", instruction: "x" }, { agentId: "b", label: "B1", instruction: "y" }], by: "user" });
    p.add(10, "pipeline.step", { orchestrationId: "o2", index: 0, agentId: "a", agentLabel: "A1", childConversationId: "c2", childRunId: "ra", status: "running" });
    p.add(900, "run.cancelled", {}, { from: USER });
    const s = summarizeRun(p.out)!;
    expect(s.status).toBe("cancelled");
    expect(s.orchestrations[0]).toMatchObject({ kind: "pipeline", name: "Review", status: "cancelled" });
    expect(s.orchestrations[0]!.parts.map((x) => x.status)).toEqual(["cancelled", "cancelled"]);
    expect(s.timeline.find((t) => t.lane === "pipeline")).toMatchObject({ label: "Step 1: A1", endMs: 900, status: "stopped" });
  });

  it("a handoff: the run that handed on, and the run that continued", () => {
    const a = recorder("r1");
    a.add(0, "run.started", { agentId: "fake" }, { from: USER, to: { kind: "agent", id: "fake", label: "Fake" } });
    a.add(500, "agent.handoff", { handoffId: "h1", fromAgentId: "fake", fromLabel: "Fake", toAgentId: "fake2", toLabel: "Second", by: "agent", summary: "s", tokens: 1 });
    a.add(600, "run.finished", { finishReason: "stop" });
    expect(summarizeRun(a.out)!.handoff).toEqual({ out: { toLabel: "Second", handoffId: "h1" } });
    const b = recorder("r2");
    b.add(700, "run.started", { agentId: "fake2", handoff: { handoffId: "h1", fromAgentId: "fake", fromLabel: "Fake" } }, { from: USER, to: { kind: "agent", id: "fake2", label: "Second" } });
    b.add(900, "run.finished", { finishReason: "stop" });
    expect(summarizeRun(b.out)!.handoff).toEqual({ in: { fromLabel: "Fake", handoffId: "h1" } });
  });
});
