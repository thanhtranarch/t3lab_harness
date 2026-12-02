import { DEFAULT_RUN_LIMITS, type RunWaitReason } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { RunScheduler, SlotAborted, type SlotRequest } from "../src/orchestrator/scheduler.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Acquires a slot and records when it is given, and every wait notice. */
function take(s: RunScheduler, req: Partial<SlotRequest> & { runId: string }) {
  const waits: { ahead: number; reason: RunWaitReason }[] = [];
  let granted = false;
  let error: unknown;
  const p = s
    .acquire({ agentId: "native", external: false, priority: "user", ...req, onWait: (ahead, reason) => waits.push({ ahead, reason }) })
    .then(() => void (granted = true), (err: unknown) => void (error = err));
  return { p, waits, get granted() { return granted; }, get error() { return error; } };
}

describe("RunScheduler", () => {
  it("starts with the owner's defaults: 6 runs, 2 per external agent, 4 per cloud account", () => {
    expect(new RunScheduler().getLimits()).toEqual(DEFAULT_RUN_LIMITS);
    expect(DEFAULT_RUN_LIMITS).toEqual({ maxRuns: 6, perExternalAgent: 2, perCloudAccount: 4 });
  });

  it("gives at most maxRuns slots; the next waits with its place, and starts when one is released", async () => {
    const s = new RunScheduler({ maxRuns: 2 });
    const a = take(s, { runId: "a" });
    const b = take(s, { runId: "b" });
    const c = take(s, { runId: "c" });
    const d = take(s, { runId: "d" });
    await tick();
    expect([a.granted, b.granted, c.granted, d.granted]).toEqual([true, true, false, false]);
    expect(c.waits).toEqual([{ ahead: 0, reason: "max_runs" }]);
    expect(d.waits).toEqual([{ ahead: 1, reason: "max_runs" }]);
    expect(s.snapshot().queue.map((q) => [q.runId, q.ahead])).toEqual([["c", 0], ["d", 1]]);
    s.release("a");
    await tick();
    expect(c.granted).toBe(true);
    expect(d.granted).toBe(false);
    // d moved up.
    expect(d.waits.at(-1)).toEqual({ ahead: 0, reason: "max_runs" });
  });

  it("limits each external agent and each cloud account, without holding back other agents", async () => {
    const s = new RunScheduler({ maxRuns: 6, perExternalAgent: 1, perCloudAccount: 1 });
    const codex1 = take(s, { runId: "x1", agentId: "codex", external: true });
    const codex2 = take(s, { runId: "x2", agentId: "codex", external: true });
    const claude = take(s, { runId: "y1", agentId: "claude", external: true });
    const cloud1 = take(s, { runId: "n1", cloudAccount: "anthropic" });
    const cloud2 = take(s, { runId: "n2", cloudAccount: "anthropic" });
    const local = take(s, { runId: "n3" });
    await tick();
    expect([codex1.granted, codex2.granted, claude.granted, cloud1.granted, cloud2.granted, local.granted]).toEqual([true, false, true, true, false, true]);
    expect(codex2.waits[0]?.reason).toBe("agent_limit");
    expect(cloud2.waits[0]?.reason).toBe("account_limit");
    s.release("x1");
    s.release("n1");
    await tick();
    expect([codex2.granted, cloud2.granted]).toEqual([true, true]);
  });

  it("the user's runs go before delegated runs, which go before background work; first come first served within one", async () => {
    const s = new RunScheduler({ maxRuns: 1 });
    take(s, { runId: "running" });
    const bg = take(s, { runId: "bg", priority: "background" });
    const child = take(s, { runId: "child", priority: "child" });
    const user1 = take(s, { runId: "u1" });
    const user2 = take(s, { runId: "u2" });
    await tick();
    expect(s.snapshot().queue.map((q) => q.runId)).toEqual(["u1", "u2", "child", "bg"]);
    const order: string[] = [];
    for (const [id, w] of [["u1", user1], ["u2", user2], ["child", child], ["bg", bg]] as const) void w.p.then(() => order.push(id));
    for (const id of ["running", "u1", "u2", "child"]) {
      s.release(id);
      await tick();
    }
    expect(order).toEqual(["u1", "u2", "child", "bg"]);
  });

  it("parent → child → grandchild never deadlocks with one slot (suspend / resume)", async () => {
    const s = new RunScheduler({ maxRuns: 1 });
    await s.acquire({ runId: "parent", agentId: "a", external: false, priority: "user" });
    const other = take(s, { runId: "other" });
    // The parent delegates: it gives its slot up while it waits.
    s.suspend("parent");
    const child = take(s, { runId: "child", priority: "child" });
    await tick();
    // The user's other run was first in the queue: it goes first; the child waits for it.
    expect(other.granted).toBe(true);
    expect(child.granted).toBe(false);
    s.release("other");
    await tick();
    expect(child.granted).toBe(true);
    s.suspend("child");
    const grandchild = take(s, { runId: "grandchild", priority: "child" });
    await tick();
    expect(grandchild.granted).toBe(true);
    // The grandchild ends: the child takes its slot back before anyone else.
    const late = take(s, { runId: "late" });
    s.resume("child");
    s.release("grandchild");
    await tick();
    expect(late.granted).toBe(false);
    s.resume("parent");
    s.release("child");
    await tick();
    expect(late.granted).toBe(false);
    s.release("parent");
    await tick();
    expect(late.granted).toBe(true);
  });

  it("an aborted wait leaves the queue at once and the others move up", async () => {
    const s = new RunScheduler({ maxRuns: 1 });
    take(s, { runId: "a" });
    const ac = new AbortController();
    const b = take(s, { runId: "b", signal: ac.signal });
    const c = take(s, { runId: "c" });
    await tick();
    expect(c.waits.at(-1)).toEqual({ ahead: 1, reason: "max_runs" });
    ac.abort();
    await tick();
    expect(b.error).toBeInstanceOf(SlotAborted);
    expect(c.waits.at(-1)).toEqual({ ahead: 0, reason: "max_runs" });
    expect(s.snapshot().queue.map((q) => q.runId)).toEqual(["c"]);
    await expect(s.acquire({ runId: "z", agentId: "n", external: false, priority: "user", signal: AbortSignal.abort() })).rejects.toBeInstanceOf(SlotAborted);
  });

  it("raising a limit starts waiting runs at once; lowering one stops nothing that runs", async () => {
    const s = new RunScheduler({ maxRuns: 1 });
    const a = take(s, { runId: "a" });
    const b = take(s, { runId: "b" });
    await tick();
    expect(b.granted).toBe(false);
    s.setLimits({ maxRuns: 2 });
    await tick();
    expect(b.granted).toBe(true);
    s.setLimits({ maxRuns: 1 });
    expect(a.granted && b.granted).toBe(true);
    expect(() => s.setLimits({ maxRuns: 0 })).toThrow();
  });
});
