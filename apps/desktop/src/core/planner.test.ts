import { PLANNER_ACTIONS, PLANNER_STATES, type BusEvent, type PlannerSession, type PlannerState } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { acceptParams, canAcceptPlan, controlAllowed, deviceAccept, fetchedIsCurrent, foldPlannerEvent, planCardKind, planLocked, sessionOfView, type PlannerView } from "./planner";
import { emptyThread, reduceThread } from "./thread";

let seq = 0;
const ev = (type: string, payload: unknown): BusEvent => ({ id: String(++seq), seq, ts: "", conversationId: "planner_chat", type: type as BusEvent["type"], payload, from: { kind: "system", id: "core" } });

const proposed = (revision = 1, over: Record<string, unknown> = {}) =>
  ev("planner.proposed", { sessionId: "pls_1", revision, title: "Check the doors", steps: [{ id: "s1", title: "Read the schedule" }, { id: "s2", title: "Fix the ratings", memberAgentId: "preset-clash" }], team: { kind: "existing", teamId: "team-bim", teamName: "BIM coordination" }, artifactId: "art_1", artifactVersion: revision, ...over });

describe("foldPlannerEvent", () => {
  it("builds the view from proposed, accepted, step and state events, and a replay gives the same view", () => {
    const events = [
      proposed(),
      ev("planner.accepted", { sessionId: "pls_1", revision: 1, teamId: "team-bim", teamName: "BIM coordination", teamConversationId: "conv_team", mode: "step" }),
      ev("planner.state", { sessionId: "pls_1", state: "running", done: 0, total: 2 }),
      ev("planner.step", { sessionId: "pls_1", stepId: "s1", index: 0, total: 2, title: "Read the schedule", state: "done", runId: "run_1", summary: "212 doors" }),
      ev("planner.state", { sessionId: "pls_1", state: "paused", reason: "step_mode", done: 1, total: 2 }),
    ];
    const run = () => events.reduce<PlannerView | undefined>(foldPlannerEvent, undefined);
    const v = run()!;
    expect(v).toMatchObject({ sessionId: "pls_1", revision: 1, state: "paused", reason: "step_mode", done: 1, total: 2, mode: "step", teamConversationId: "conv_team" });
    expect(v.steps.map((s) => s.state)).toEqual(["done", "todo"]);
    expect(v.steps[0]).toMatchObject({ summary: "212 doors", runId: "run_1" });
    expect(v.steps[1]).toMatchObject({ memberAgentId: "preset-clash" });
    expect(run()).toEqual(v);
  });

  it("a new revision replaces the proposal; an older one is ignored; leaving paused clears the reason", () => {
    let v = foldPlannerEvent(undefined, proposed(2, { title: "Check the doors, revised" }));
    expect(v).toMatchObject({ revision: 2, title: "Check the doors, revised", state: "proposed" });
    v = foldPlannerEvent(v, proposed(1));
    expect(v!.revision).toBe(2);
    v = foldPlannerEvent(v, ev("planner.accepted", { sessionId: "pls_1", revision: 2, teamId: "t", teamName: "T", teamConversationId: "c", mode: "auto" }));
    v = foldPlannerEvent(v, ev("planner.state", { sessionId: "pls_1", state: "paused", reason: "user", done: 0, total: 2 }));
    expect(v!.reason).toBe("user");
    v = foldPlannerEvent(v, ev("planner.state", { sessionId: "pls_1", state: "running", done: 0, total: 2 }));
    expect(v!.reason).toBeUndefined();
  });

  it("a failed step keeps its error; a retry clears it", () => {
    let v = [proposed(), ev("planner.step", { sessionId: "pls_1", stepId: "s2", index: 1, total: 2, title: "x", state: "failed", error: { code: "budget", message: "Out of tokens" } })].reduce<PlannerView | undefined>(foldPlannerEvent, undefined);
    expect(v!.steps[1]).toMatchObject({ state: "failed", error: { code: "budget" } });
    v = foldPlannerEvent(v, ev("planner.step", { sessionId: "pls_1", stepId: "s2", index: 1, total: 2, title: "x", state: "todo" }));
    expect(v!.steps[1]!.error).toBeUndefined();
  });

  it("ignores events of another session and other event types", () => {
    const v = foldPlannerEvent(undefined, proposed())!;
    expect(foldPlannerEvent(v, ev("planner.state", { sessionId: "other", state: "running", done: 0, total: 1 }))).toBe(v);
    expect(foldPlannerEvent(v, ev("message.created", {}))).toBe(v);
  });

  it("the thread reducer keeps the view of the planner chat", () => {
    const s = [proposed(), ev("planner.state", { sessionId: "pls_1", state: "stopped", done: 0, total: 2 })].reduce(reduceThread, emptyThread);
    expect(s.planner).toMatchObject({ sessionId: "pls_1", state: "stopped" });
    expect(reduceThread(emptyThread, ev("message.created", { messageId: "m", role: "user", text: "x" })).planner).toBeUndefined();
  });
});

describe("what planner.control allows (the transition table of NP.2.8)", () => {
  const allowed = (state: PlannerState, reason?: PlannerSession["reason"]) => PLANNER_ACTIONS.filter((a) => controlAllowed({ state, ...(reason ? { reason } : {}) }, a));
  it("matches the table, state by state", () => {
    expect(allowed("drafting")).toEqual(["stop"]);
    expect(allowed("proposed")).toEqual(["stop"]);
    expect(allowed("starting")).toEqual(["stop"]);
    expect(allowed("running")).toEqual(["pause", "stop"]);
    expect(allowed("pausing")).toEqual(["stop"]);
    expect(allowed("paused", "user")).toEqual(["resume", "skip", "stop"]);
    expect(allowed("paused", "step_mode")).toEqual(["resume", "next", "skip", "stop"]);
    expect(allowed("failed", "step_failed")).toEqual(["retry", "skip", "stop"]);
    expect(allowed("failed", "policy")).toEqual(["skip", "stop"]);
    expect(allowed("done")).toEqual([]);
    expect(allowed("stopped")).toEqual([]);
  });
  it("covers every state", () => {
    for (const s of PLANNER_STATES) expect(Array.isArray(allowed(s))).toBe(true);
  });
});

describe("lock, accept and the device limit", () => {
  const base: PlannerSession = { id: "pls_1", projectId: null, conversationId: "c", state: "proposed", revision: 2, mode: "auto", steps: [], spentTokens: 0, createdAt: "", updatedAt: "", team: { kind: "existing", teamId: "team-bim", teamName: "BIM" } };
  it("locks the team chat only while the plan runs", () => {
    for (const s of PLANNER_STATES) expect(planLocked({ state: s })).toBe(s === "starting" || s === "running" || s === "pausing");
    expect(planLocked(undefined)).toBe(false);
  });
  it("accepts only a proposed plan that names a team, with the revision on screen", () => {
    expect(canAcceptPlan(base)).toBe(true);
    expect(canAcceptPlan({ ...base, state: "running" })).toBe(false);
    const { team: _team, ...noTeam } = base;
    expect(canAcceptPlan(noTeam)).toBe(false);
    expect(acceptParams(base, { team: { kind: "existing", teamId: "other" }, mode: "step", budgetTokens: 5000 })).toEqual({ sessionId: "pls_1", revision: 2, team: { kind: "existing", teamId: "other" }, mode: "step", budgetTokens: 5000 });
    expect(acceptParams(base, { team: { kind: "existing", teamId: "team-bim" } })).toEqual({ sessionId: "pls_1", revision: 2, team: { kind: "existing", teamId: "team-bim" } });
  });
  it("a device may accept only the saved team the proposal names", () => {
    expect(deviceAccept(base)).toEqual({ kind: "existing", teamId: "team-bim" });
    expect(deviceAccept({ team: { kind: "new", team: { name: "N", leadAgentId: "a", members: [] } as never } })).toBeUndefined();
    expect(deviceAccept({})).toBeUndefined();
  });
  it("shows no card while drafting, then the proposal, then the progress", () => {
    expect(PLANNER_STATES.map((s) => planCardKind({ state: s }))).toEqual(["none", "proposal", "progress", "progress", "progress", "progress", "progress", "progress", "progress"]);
  });
  it("prefers the events over an older answer of the Core", () => {
    const v = foldPlannerEvent(undefined, proposed())!;
    const old: PlannerSession = { ...base, revision: 1, state: "proposed" };
    expect(fetchedIsCurrent({ ...base, revision: 1 }, v)).toBe(true);
    expect(fetchedIsCurrent({ ...old, revision: 0 }, v)).toBe(false);
    // The same revision in another state is the Core's word: the events do not override it.
    expect(fetchedIsCurrent({ ...base, revision: 1, state: "running" }, v)).toBe(true);
    expect(fetchedIsCurrent(undefined, v)).toBe(false);
    expect(sessionOfView(v, "planner_chat")).toMatchObject({ id: "pls_1", conversationId: "planner_chat", state: "proposed", steps: [{ id: "s1" }, { id: "s2" }] });
  });
});
