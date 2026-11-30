import { describe, expect, it } from "vitest";
import type { Actor, BusEvent, EventType } from "./events.js";
import { budgetShare, groupSpeakerPrompt, groupTranscript, judgePrompt, JUDGE_FORMAT, moderatorPrompt, MODERATOR_FORMAT, parseJudgeAnswer, parseModeratorAnswer, pipelineStepPrompt, roundRobin } from "./hub2.js";
import { buildGraph } from "./graph.js";
import { buildSequence } from "./sequence.js";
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

describe("group chat helpers (v2)", () => {
  const turn = (index: number, agentId: string, text: string) => ({ index, agentId, label: agentId.toUpperCase(), text });

  it("the transcript keeps the newest turns that fit the budget and says how many were left out", () => {
    expect(groupTranscript([])).toEqual({ text: "(nobody has spoken yet)", tokens: 0, omitted: 0 });
    const two = groupTranscript([turn(0, "a", "hello"), turn(1, "b", "")]);
    expect(two.text).toBe("Turn 1, A (a):\nhello\n\nTurn 2, B (b):\n(no text)");
    expect(two.omitted).toBe(0);
    // A budget of 200 tokens is 800 characters: three turns of 300 characters do not all fit.
    const long = [0, 1, 2].map((i) => turn(i, `x${i}`, String(i).repeat(300)));
    const cut = groupTranscript(long, 200);
    expect(cut.omitted).toBe(1);
    expect(cut.text.startsWith("(1 earlier turn is left out to fit the budget)\n\nTurn 2, X1 (x1):")).toBe(true);
    expect(cut.text.endsWith("2".repeat(300))).toBe(true);
    expect(cut.text.length).toBeLessThanOrEqual(900);
    // The newest turn alone over the budget is cut, never dropped.
    const one = groupTranscript([turn(0, "a", "y".repeat(5000))], 100);
    expect(one.text).toMatch(/^Turn 1, A \(a\):\ny+\n… cut to fit the transcript budget$/);
    expect(one.text.length).toBeLessThanOrEqual(800);
  });

  it("parses the moderator strictly: NEXT: <a participant id> or NEXT: DONE on the first line", () => {
    const ids = ["fake", "gemini-cli", "native"];
    expect(parseModeratorAnswer("NEXT: fake", ids)).toEqual({ next: "fake" });
    expect(parseModeratorAnswer("\n  next: Gemini-CLI  \nbecause it knows", ids)).toEqual({ next: "gemini-cli" });
    expect(parseModeratorAnswer("NEXT: DONE", ids)).toEqual({ done: true });
    expect(parseModeratorAnswer("next: done", ids)).toEqual({ done: true });
    expect(parseModeratorAnswer("NEXT: nobody", ids)).toEqual({ error: 'The moderator named "nobody", who is not a participant.' });
    expect(parseModeratorAnswer("I think fake should speak.\nNEXT: fake", ids)).toMatchObject({ error: expect.stringMatching(/did not answer "NEXT: <id>"/) });
    expect(parseModeratorAnswer("NEXT: fake native", ids)).toMatchObject({ error: expect.any(String) });
    expect(parseModeratorAnswer("", ids)).toEqual({ error: "The moderator gave no answer." });
    expect([0, 1, 2, 3, 4].map((t) => roundRobin(t, 3))).toEqual([0, 1, 2, 0, 1]);
  });

  it("the moderator and speaker prompts name the participants, the turn and the transcript", () => {
    const people = [{ agentId: "fake", label: "Fake" }, { agentId: "native", label: "Assistant" }];
    const m = moderatorPrompt({ task: "walls", participants: people, transcript: "T", turn: 2, maxTurns: 8 });
    expect(m).toContain("Participants (id: name):\n- fake: Fake\n- native: Assistant");
    expect(m).toContain("Turns so far: 2 of at most 8.");
    expect(m).toContain(MODERATOR_FORMAT);
    const s = groupSpeakerPrompt({ task: "walls", me: people[1]!, participants: people, transcript: "T", turn: 2, maxTurns: 8 });
    expect(s.startsWith("Turn 3 of at most 8 of a group chat in T3Lab Harness. You are Assistant (native).")).toBe(true);
    expect(s).toContain("Transcript so far:\nT");
  });

  it("a group chat in the run summary, the graph and the sequence: one turn lane each, moderator spans, member bands", () => {
    const G: Actor = { kind: "agent", id: "hub:group", label: "Group chat" };
    const p = recorder("r1");
    p.add(0, "run.started", { agentId: "hub:group", coordinator: "group" }, { from: USER, to: G });
    p.add(10, "group.started", { orchestrationId: "o3", task: "walls", agents: [{ agentId: "A1", label: "A1" }, { agentId: "B1", label: "B1" }], moderator: { agentId: "M1", label: "M1" }, maxTurns: 4, by: "user" }, { from: G });
    p.add(200, "group.turn", { orchestrationId: "o3", index: 0, agentId: "A1", agentLabel: "A1", childConversationId: "c-ra", childRunId: "ra", status: "running", pick: { by: "moderator", moderatorRunId: "rm0", moderatorConversationId: "c-m" } }, { from: G });
    p.add(1000, "group.turn", { orchestrationId: "o3", index: 0, agentId: "A1", agentLabel: "A1", childConversationId: "c-ra", childRunId: "ra", status: "finished", text: "x", summary: done, pick: { by: "moderator", moderatorRunId: "rm0", moderatorConversationId: "c-m" } }, { from: G });
    p.add(1200, "group.turn", { orchestrationId: "o3", index: 1, agentId: "B1", agentLabel: "B1", childConversationId: "c-rb", childRunId: "rb", status: "running", pick: { by: "fallback", note: "bad", moderatorRunId: "rm1", moderatorConversationId: "c-m" } }, { from: G });
    p.add(2000, "group.turn", { orchestrationId: "o3", index: 1, agentId: "B1", agentLabel: "B1", childConversationId: "c-rb", childRunId: "rb", status: "finished", text: "y", summary: done, pick: { by: "fallback", note: "bad", moderatorRunId: "rm1", moderatorConversationId: "c-m" } }, { from: G });
    p.add(2300, "group.finished", { orchestrationId: "o3", status: "finished", reason: "done", turns: 2, text: "y" }, { from: G });
    p.add(2400, "message.created", { messageId: "a1", role: "assistant", text: "Group chat finished" }, { from: G });
    p.add(2410, "run.finished", { finishReason: "stop" }, { from: G });
    const kid = (runId: string, label: string, start: number, end: number, kind: "group" | "moderator", index: number) => {
      const out = child(runId, label, start, end);
      (out[0]!.payload as { orchestration?: unknown }).orchestration = { id: "o3", kind, index };
      out[0]!.from = G;
      return out;
    };
    const children = [...kid("rm0", "M1", 20, 190, "moderator", 0), ...kid("ra", "A1", 210, 1000, "group", 0), ...kid("rm1", "M1", 1010, 1190, "moderator", 1), ...kid("rb", "B1", 1210, 2000, "group", 1), ...kid("rm2", "M1", 2010, 2290, "moderator", 2)];
    const s = summarizeRun(p.out, { runId: "r1", children })!;
    expect(s.orchestrations).toEqual([{
      id: "o3", kind: "group", name: "walls", status: "finished", moderator: "M1", maxTurns: 4, reason: "done",
      parts: [
        { index: 0, agentId: "A1", label: "A1", status: "finished", childRunId: "ra", childConversationId: "c-ra" },
        { index: 1, agentId: "B1", label: "B1", status: "finished", childRunId: "rb", childConversationId: "c-rb" },
      ],
    }]);
    expect(s.timeline.filter((t) => !t.depth && (t.lane === "group" || t.lane === "moderator")).map((t) => [t.lane, t.label, t.startMs, t.endMs, t.status])).toEqual([
      ["moderator", "Moderator: turn 1", 10, 200, "ok"],
      ["group", "Turn 1: A1", 200, 1000, "ok"],
      ["moderator", "Moderator: turn 2", 1000, 1200, "error"],
      ["group", "Turn 2: B1", 1200, 2000, "ok"],
    ]);
    expect(s.delegations.map((d) => [d.kind, d.index])).toEqual([["moderator", 0], ["group", 0], ["moderator", 1], ["group", 1]]);
    expect(s.timeline.some((t) => t.depth === 1 && t.via === "B1")).toBe(true);

    // The graph: a group chat box with one band per participant and one for the moderator (its DONE run too).
    const g = buildGraph([...p.out, ...children]);
    expect(g.groups.filter((x) => x.kind === "group").map((x) => x.label)).toEqual(["Group chat"]);
    expect(g.groups.filter((x) => x.kind === "member").map((x) => x.label).sort()).toEqual(["A1", "B1"]);
    expect(g.groups.filter((x) => x.kind === "moderator")).toHaveLength(1);
    expect(g.nodes.filter((n) => n.label === "M1 (moderator)")).toHaveLength(1);
    // The sequence: notes for the start, each turn and the end.
    const notes = buildSequence([...p.out, ...children]).items.filter((i) => i.kind === "note").map((i) => (i as { full: string }).full);
    expect(notes).toEqual(expect.arrayContaining([
      "Group chat, 2 agents, moderator: M1, at most 4 turns",
      "Turn 1: A1 (picked by the moderator)",
      "Turn 2: B1 (round-robin: bad)",
      "Group chat ended after 2 turns: the moderator said DONE",
    ]));
  });
});
