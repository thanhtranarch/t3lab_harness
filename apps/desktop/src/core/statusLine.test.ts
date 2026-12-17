import type { BusEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { statusLineState } from "./statusLine";
import { emptyThread, reduceThread, type ThreadState } from "./thread";

const at = (seq: number, type: string, payload: unknown, runId = "r1"): BusEvent => ({ id: `e${seq}`, seq, ts: "2026-12-01T08:00:00.000Z", conversationId: "c1", runId, type, payload, from: { kind: "model", id: "m", label: "m" } } as BusEvent);
const fold = (evs: BusEvent[]): ThreadState => evs.reduce(reduceThread, emptyThread);
const started = at(1, "run.started", { accountId: "mock", model: "m" });

describe("the chat's status line (CX04, W.2.2)", () => {
  it("is idle with nothing running or waiting", () => {
    expect(statusLineState({ thread: emptyThread })).toEqual({ kind: "idle" });
  });

  it("says thinking, then the running tool's step, then writing", () => {
    let s = fold([started]);
    expect(statusLineState({ thread: s })).toMatchObject({ kind: "running", what: { thinking: true } });
    s = reduceThread(s, at(2, "tool.call", { callId: "c1", toolId: "revit__get_elements", server: "revit", name: "get_elements", args: {}, risk: "read" }));
    expect(statusLineState({ thread: s })).toMatchObject({ kind: "running", what: { tool: { callId: "c1" } } });
    s = reduceThread(s, at(3, "tool.result", { callId: "c1", toolId: "revit__get_elements", text: "{}", isError: false, durationMs: 4 }));
    s = reduceThread(s, at(4, "message.delta", { messageId: "a1", text: "Fourteen" }));
    expect(statusLineState({ thread: s })).toMatchObject({ kind: "running", what: { writing: true } });
  });

  it("puts the most urgent state first: approval, then question, then error, then queued, then running", () => {
    const asking = fold([
      started,
      at(2, "tool.call", { callId: "w1", toolId: "files__write", server: "files", name: "write", args: { path: "a.md" }, risk: "write" }),
      at(3, "permission.requested", { requestId: "q1", callId: "w1", toolId: "files__write", risk: "write", reason: "ask" }),
      at(4, "tool.call", { callId: "w2", toolId: "files__write", server: "files", name: "write", args: { path: "b.md" }, risk: "write" }),
      at(5, "permission.requested", { requestId: "q2", callId: "w2", toolId: "files__write", risk: "write", reason: "ask" }),
    ]);
    expect(statusLineState({ thread: asking })).toEqual({ kind: "approval", count: 2 });
    const queued: ThreadState = { ...fold([started]), activeRun: { runId: "r1", model: "m", queued: { server: "Ollama", ahead: 2 } } };
    expect(statusLineState({ thread: queued })).toMatchObject({ kind: "queued", server: "Ollama", ahead: 2 });
    const failed = fold([started, at(2, "run.failed", { code: "provider", message: "Quota reached\nmore", retryable: true })]);
    expect(statusLineState({ thread: failed })).toMatchObject({ kind: "error", guard: false, message: "Quota reached\nmore" });
  });

  it("counts a team's working members and several agents of one turn", () => {
    const s = fold([started]);
    const team = { leadAgentId: "lead", members: [{ agentId: "lead", isLead: true, state: "running" }, { agentId: "a", isLead: false, state: "running" }, { agentId: "b", isLead: false, state: "idle" }] } as never;
    expect(statusLineState({ thread: s, team })).toMatchObject({ kind: "running", team: { working: 1 } });
    expect(statusLineState({ thread: s, agents: { total: 3, working: 2, waiting: 1 } })).toMatchObject({ kind: "running", agents: { total: 3, working: 2, waiting: 1 } });
    // One agent is not "several": the line reads as for one run.
    expect(statusLineState({ thread: s, agents: { total: 1, working: 1, waiting: 0 } })).not.toHaveProperty("agents");
  });
});
