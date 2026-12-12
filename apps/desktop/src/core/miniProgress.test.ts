import { describe, expect, it } from "vitest";
import { latestRunId, miniProgress, runSteps } from "./miniProgress";
import { emptyThread, type ThreadMessage, type ThreadState, type ThreadTool } from "./thread";

const tool = (callId: string, status: ThreadTool["status"], extra: Partial<ThreadTool> = {}): ThreadTool => ({ callId, toolId: "fs_read", name: "fs_read", args: {}, status, ...extra });
const msg = (id: string, runId: string | undefined, toolCallIds: string[] = []): ThreadMessage =>
  ({ id, role: "assistant", text: "", reasoning: "", streaming: false, ...(runId ? { runId } : {}), toolCallIds }) as ThreadMessage;
const thread = (patch: Partial<ThreadState>): ThreadState => ({ ...emptyThread, ...patch });

describe("mini window progress (MW1)", () => {
  it("is idle in an empty chat", () => {
    expect(miniProgress(emptyThread)).toMatchObject({ state: "idle", steps: [], ended: 0, failed: 0 });
  });

  it("lists the latest run's top-level steps in order, once each", () => {
    const t = thread({
      messages: [msg("m1", "r1", ["a"]), msg("m2", "r2", ["b", "c"]), msg("m3", "r2", ["c", "d"])],
      tools: { a: tool("a", "done"), b: tool("b", "done"), c: tool("c", "error"), d: tool("d", "done"), e: tool("e", "done", { parentCallId: "d" }) },
    });
    expect(latestRunId(t)).toBe("r2");
    expect(runSteps(t, "r2").map((s) => s.callId)).toEqual(["b", "c", "d"]);
    expect(miniProgress(t)).toMatchObject({ state: "done", runId: "r2", ended: 3, failed: 1 });
  });

  it("follows the running run and its open step, with its start time", () => {
    const t = thread({
      messages: [msg("m1", "r1", ["a"]), msg("m2", "r2", ["b", "c"])],
      tools: { a: tool("a", "done"), b: tool("b", "done"), c: tool("c", "running") },
      activeRun: { runId: "r2", model: "m", startedAt: 1000 },
    } as Partial<ThreadState>);
    const p = miniProgress(t);
    expect(p).toMatchObject({ state: "running", runId: "r2", startedAt: 1000, ended: 1 });
    expect(p.current?.callId).toBe("c");
  });

  it("puts an approval or a question before the run", () => {
    const asking = thread({ messages: [msg("m1", "r1", ["a"])], tools: { a: tool("a", "asking") }, activeRun: { runId: "r1", model: "m", startedAt: 1 } } as Partial<ThreadState>);
    expect(miniProgress(asking).state).toBe("asking");
    const question = thread({ messages: [msg("m1", "r1")], questions: [{ questionId: "q", question: "?", options: [], status: "open" }] } as unknown as Partial<ThreadState>);
    expect(miniProgress(question).state).toBe("question");
  });

  it("says a run failed", () => {
    const t = thread({ messages: [msg("m1", "r1")], lastError: { code: "x", message: "boom" } } as Partial<ThreadState>);
    expect(miniProgress(t).state).toBe("failed");
  });

  it("shows a planner chat's plan in place of the steps", () => {
    const t = thread({
      messages: [msg("m1", "r1")],
      planner: { sessionId: "p", revision: 1, title: "Tower", state: "running", done: 1, total: 2, steps: [{ id: "s1", title: "Walls", detail: "", state: "done" }, { id: "s2", title: "Doors", detail: "", state: "running" }] },
    } as Partial<ThreadState>);
    expect(miniProgress(t).plan).toMatchObject({ title: "Tower", done: 1, total: 2 });
    expect(miniProgress(t).plan?.steps.map((s) => s.title)).toEqual(["Walls", "Doors"]);
  });
});
