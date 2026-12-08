import { describe, expect, it } from "vitest";
import { AGENT_TEAM_LIMITS } from "./agentTeams.js";
import { PLANNER_ACTIONS, PLANNER_LIMITS, PLANNER_STATES, PlanProposeArgsSchema, PlannerRequestSchemas } from "./planner.js";

const step = (i: number) => ({ title: `Step ${i}`, detail: `Do part ${i}.` });
const args = (over: Record<string, unknown> = {}) => ({ title: "Coordination round", steps: [step(1)], team: { teamId: "team-bim" }, ...over });
const ok = (x: unknown) => PlanProposeArgsSchema.safeParse(x).success;

describe("plan_propose args (NP.1.3)", () => {
  it("1 to 20 steps; title 1–120; detail at most 2000; summary at most 1000", () => {
    expect(ok(args())).toBe(true);
    expect(ok(args({ steps: [] }))).toBe(false);
    expect(ok(args({ steps: Array.from({ length: PLANNER_LIMITS.steps }, (_, i) => step(i + 1)) }))).toBe(true);
    expect(ok(args({ steps: Array.from({ length: PLANNER_LIMITS.steps + 1 }, (_, i) => step(i + 1)) }))).toBe(false);
    expect(PLANNER_LIMITS).toMatchObject({ steps: 20, titleChars: 120, detailChars: 2000, proposalsPerRun: 5, listed: 100 });
    expect(ok(args({ title: "t".repeat(120) }))).toBe(true);
    expect(ok(args({ title: "t".repeat(121) }))).toBe(false);
    expect(ok(args({ title: "  " }))).toBe(false);
    expect(ok(args({ steps: [{ title: "x", detail: "d".repeat(2000) }] }))).toBe(true);
    expect(ok(args({ steps: [{ title: "x", detail: "d".repeat(2001) }] }))).toBe(false);
    expect(ok(args({ steps: [{ title: "x", detail: "d", memberAgentId: "codex" }] }))).toBe(true);
    expect(ok(args({ summary: "s".repeat(PLANNER_LIMITS.summaryChars) }))).toBe(true);
    expect(ok(args({ summary: "s".repeat(PLANNER_LIMITS.summaryChars + 1) }))).toBe(false);
  });

  it("the team: an existing team id, or a new team of 2–12 members (the lead included)", () => {
    const members = (n: number) => Array.from({ length: n }, (_, i) => ({ agentId: `a${i}`, role: `R${i}` }));
    expect(ok(args({ team: { name: "New", leadAgentId: "a0", members: members(2) } }))).toBe(true);
    expect(ok(args({ team: { name: "New", leadAgentId: "a0", members: members(1) } }))).toBe(false);
    expect(ok(args({ team: { name: "New", leadAgentId: "a0", members: members(AGENT_TEAM_LIMITS.maxMembers) } }))).toBe(true);
    expect(ok(args({ team: { name: "New", leadAgentId: "a0", members: members(AGENT_TEAM_LIMITS.maxMembers + 1) } }))).toBe(false);
    // Not both, not neither.
    expect(ok(args({ team: { teamId: "team-bim", name: "New", leadAgentId: "a0", members: members(2) } }))).toBe(false);
    expect(ok(args({ team: {} }))).toBe(false);
  });
});

describe("planner RPC params (NP.1.1)", () => {
  it("planner.get takes a session id or a chat id, exactly one", () => {
    const get = PlannerRequestSchemas["planner.get"];
    expect(get.safeParse({ sessionId: "pls_1" }).success).toBe(true);
    expect(get.safeParse({ conversationId: "c1" }).success).toBe(true);
    expect(get.safeParse({}).success).toBe(false);
    expect(get.safeParse({ sessionId: "pls_1", conversationId: "c1" }).success).toBe(false);
  });

  it("planner.accept: a revision from 1, an existing or a new team, auto or step, a budget or null", () => {
    const accept = PlannerRequestSchemas["planner.accept"];
    const base = { sessionId: "pls_1", revision: 1, team: { kind: "existing", teamId: "team-bim" } };
    expect(accept.safeParse(base).success).toBe(true);
    expect(accept.safeParse({ ...base, revision: 0 }).success).toBe(false);
    expect(accept.safeParse({ ...base, mode: "step", budgetTokens: null }).success).toBe(true);
    expect(accept.safeParse({ ...base, mode: "fast" }).success).toBe(false);
    expect(accept.safeParse({ ...base, budgetTokens: 0 }).success).toBe(false);
    const newTeam = { kind: "new", team: { name: "New", leadAgentId: "a", members: [{ agentId: "a", role: "Lead" }, { agentId: "b", role: "Clash" }] } };
    expect(accept.safeParse({ ...base, team: newTeam }).success).toBe(true);
    // A new team goes through the team schema: the lead must be a member.
    expect(accept.safeParse({ ...base, team: { ...newTeam, team: { ...newTeam.team, leadAgentId: "z" } } }).success).toBe(false);
  });

  it("planner.control takes the actions of the transition table", () => {
    expect([...PLANNER_ACTIONS]).toEqual(["pause", "resume", "next", "retry", "skip", "stop"]);
    for (const action of PLANNER_ACTIONS) expect(PlannerRequestSchemas["planner.control"].safeParse({ sessionId: "pls_1", action }).success, action).toBe(true);
    expect(PlannerRequestSchemas["planner.control"].safeParse({ sessionId: "pls_1", action: "apply" }).success).toBe(false);
    expect([...PLANNER_STATES]).toEqual(["drafting", "proposed", "starting", "running", "pausing", "paused", "failed", "done", "stopped"]);
  });
});
