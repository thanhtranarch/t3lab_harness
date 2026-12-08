import { AGENT_TEAM_LIMITS, AgentTeamInputSchema, type AgentTeamInfo } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import {
  dropAction, draftOfTeam, emptyTeamDraft, leadOf, memberErrors, newMember, otherMembers, reduceTeam, sameTeam, teamInputOf, teamKeyAction, teamProblem,
  type TeamAction, type TeamDraft,
} from "./agentTeamMap";

const draftOf = (ids: string[], lead = ids[0]!): TeamDraft => ({ ...emptyTeamDraft(), name: "T", leadAgentId: lead, members: ids.map((id) => newMember(id, id.toUpperCase())) });
const order = (d: TeamDraft) => d.members.map((m) => m.agentId);
const run = (d: TeamDraft, ...a: TeamAction[]) => a.reduce(reduceTeam, d);

describe("team map moves (pure reducer)", () => {
  it("the first member added becomes the lead; a second one is a member; an agent is in a team once", () => {
    const d = run(emptyTeamDraft(), { type: "add", member: newMember("a") }, { type: "add", member: newMember("b") }, { type: "add", member: newMember("a") });
    expect(order(d)).toEqual(["a", "b"]);
    expect(d.leadAgentId).toBe("a");
  });

  it("at most 12 members", () => {
    let d = emptyTeamDraft();
    for (let i = 0; i < 15; i++) d = reduceTeam(d, { type: "add", member: newMember(`m${i}`) });
    expect(d.members).toHaveLength(AGENT_TEAM_LIMITS.maxMembers);
  });

  it("reorders members under the lead and leaves the lead's place", () => {
    const d = draftOf(["lead", "a", "b", "c"]);
    expect(order(run(d, { type: "shift", agentId: "c", by: -1 }))).toEqual(["lead", "a", "c", "b"]);
    expect(order(run(d, { type: "moveTo", agentId: "a", index: 2 }))).toEqual(["lead", "b", "c", "a"]);
    expect(order(run(d, { type: "shift", agentId: "a", by: -1 }))).toEqual(["lead", "a", "b", "c"]);
    expect(order(run(d, { type: "shift", agentId: "c", by: 1 }))).toEqual(["lead", "a", "b", "c"]);
    // A lead in the middle of the array keeps its slot while the members move around it.
    const mid = draftOf(["a", "lead", "b", "c"], "lead");
    expect(order(run(mid, { type: "shift", agentId: "a", by: 1 }))).toEqual(["b", "lead", "a", "c"]);
    expect(order(run(mid, { type: "shift", agentId: "lead", by: 1 }))).toEqual(["a", "lead", "b", "c"]);
  });

  it("make lead swaps the lead with the member", () => {
    const d = run(draftOf(["lead", "a", "b"]), { type: "makeLead", agentId: "b" });
    expect(d.leadAgentId).toBe("b");
    expect(order(d)).toEqual(["b", "a", "lead"]);
    expect(otherMembers(d).map((m) => m.agentId)).toEqual(["a", "lead"]);
    expect(leadOf(d)?.agentId).toBe("b");
    const same = draftOf(["lead", "a"]);
    expect(reduceTeam(same, { type: "makeLead", agentId: "lead" })).toBe(same);
    expect(reduceTeam(same, { type: "makeLead", agentId: "nobody" })).toBe(same);
  });

  it("removing the lead makes the next member lead; the last one falls back to the one before; the last member leaves no lead", () => {
    expect(run(draftOf(["lead", "a", "b"]), { type: "remove", agentId: "lead" }).leadAgentId).toBe("a");
    const mid = run(draftOf(["a", "lead", "b"], "lead"), { type: "remove", agentId: "lead" });
    expect(mid.leadAgentId).toBe("b");
    expect(order(mid)).toEqual(["a", "b"]);
    expect(run(draftOf(["a", "b", "lead"], "lead"), { type: "remove", agentId: "lead" }).leadAgentId).toBe("b");
    expect(run(draftOf(["lead", "a"]), { type: "remove", agentId: "a" }).leadAgentId).toBe("lead");
    const none = run(draftOf(["only"]), { type: "remove", agentId: "only" });
    expect(none.members).toEqual([]);
    expect(none.leadAgentId).toBe("");
  });

  it("update sets role and brief, and null clears model, tools and knowledge", () => {
    const d = run(draftOf(["lead", "a"]), {
      type: "update", agentId: "a", patch: { role: "Clash", brief: "Reads clash sets", model: { accountId: "acc", model: "m1" }, tools: { mode: "all", servers: [], tools: [], readOnly: true }, knowledge: { mode: "only", kbIds: ["k1"] } },
    });
    expect(d.members[1]).toMatchObject({ role: "Clash", brief: "Reads clash sets", model: { accountId: "acc", model: "m1" }, tools: { readOnly: true }, knowledge: { kbIds: ["k1"] } });
    const cleared = reduceTeam(d, { type: "update", agentId: "a", patch: { model: null, tools: null, knowledge: null } });
    expect(cleared.members[1]).toEqual({ agentId: "a", role: "Clash", brief: "Reads clash sets" });
  });
});

describe("team map keys (Alt + ← / →, L)", () => {
  const d = draftOf(["lead", "a", "b"]);
  it("Alt + ← / → moves a member among the members", () => {
    expect(teamKeyAction(d, "b", { key: "ArrowLeft", altKey: true })).toEqual({ type: "shift", agentId: "b", by: -1 });
    expect(teamKeyAction(d, "a", { key: "ArrowRight", altKey: true })).toEqual({ type: "shift", agentId: "a", by: 1 });
    expect(order(run(d, teamKeyAction(d, "b", { key: "ArrowLeft", altKey: true })!))).toEqual(["lead", "b", "a"]);
  });
  it("L makes a member the lead", () => {
    const a = teamKeyAction(d, "b", { key: "l" });
    expect(a).toEqual({ type: "makeLead", agentId: "b" });
    expect(teamKeyAction(d, "b", { key: "L" })).toEqual(a);
    expect(run(d, a!).leadAgentId).toBe("b");
  });
  it("does nothing for the lead's moves, other keys, other modifiers and unknown cards", () => {
    expect(teamKeyAction(d, "lead", { key: "ArrowLeft", altKey: true })).toBeUndefined();
    expect(teamKeyAction(d, "lead", { key: "l" })).toBeUndefined();
    expect(teamKeyAction(d, "a", { key: "ArrowLeft" })).toBeUndefined();
    expect(teamKeyAction(d, "a", { key: "ArrowLeft", altKey: true, ctrlKey: true })).toBeUndefined();
    expect(teamKeyAction(d, "a", { key: "l", metaKey: true })).toBeUndefined();
    expect(teamKeyAction(d, "a", { key: "x" })).toBeUndefined();
    expect(teamKeyAction(d, "ghost", { key: "l" })).toBeUndefined();
  });
});

describe("dropping a card", () => {
  const d = draftOf(["lead", "a", "b", "c"]);
  it("onto the lead card makes it the lead; the lead onto a member makes that member the lead", () => {
    expect(dropAction(d, "b", "lead")).toEqual({ type: "makeLead", agentId: "b" });
    expect(dropAction(d, "lead", "c")).toEqual({ type: "makeLead", agentId: "c" });
  });
  it("onto another member puts it in that member's place; onto itself or a stranger does nothing", () => {
    expect(dropAction(d, "c", "a")).toEqual({ type: "moveTo", agentId: "c", index: 0 });
    expect(order(run(d, dropAction(d, "c", "a")!))).toEqual(["lead", "c", "a", "b"]);
    expect(dropAction(d, "a", "a")).toBeUndefined();
    expect(dropAction(d, "a", "ghost")).toBeUndefined();
  });
});

describe("the save payload", () => {
  const info = (over: Partial<AgentTeamInfo> = {}): AgentTeamInfo => ({
    id: "team-bim", name: "BIM", description: "Checks", leadAgentId: "a", maxParallel: 3, origin: "user", revision: 2, createdAt: "", updatedAt: "", usable: true,
    members: [
      { agentId: "a", role: "Lead", name: "A", isLead: true, ready: true, brief: "Leads" },
      { agentId: "b", role: "Clash", name: "B", isLead: false, ready: true, brief: "", model: { accountId: "acc", model: "m" }, tools: { mode: "only", servers: ["revit"], tools: [], readOnly: true } },
    ],
    ...over,
  });

  it("is the whole team with its id, in map order, trimmed, and passes the protocol's schema", () => {
    const d = { ...draftOfTeam(info()), name: "  BIM  " };
    const input = teamInputOf(d);
    expect(input).toEqual({
      id: "team-bim", name: "BIM", description: "Checks", leadAgentId: "a", maxParallel: 3,
      members: [
        { agentId: "a", role: "Lead", brief: "Leads" },
        { agentId: "b", role: "Clash", brief: "", model: { accountId: "acc", model: "m" }, tools: { mode: "only", servers: ["revit"], tools: [], readOnly: true } },
      ],
    });
    expect(AgentTeamInputSchema.safeParse(input).success).toBe(true);
    expect(teamInputOf(emptyTeamDraft())).not.toHaveProperty("id");
  });

  it("a moved card changes the order of members in the payload", () => {
    const d = run(draftOfTeam(info()), { type: "makeLead", agentId: "b" });
    expect(teamInputOf(d)).toMatchObject({ leadAgentId: "b", members: [{ agentId: "b" }, { agentId: "a" }] });
    expect(sameTeam(d, draftOfTeam(info()))).toBe(false);
    expect(sameTeam(draftOfTeam(info()), draftOfTeam(info()))).toBe(true);
  });

  it("says why a draft cannot be saved", () => {
    expect(teamProblem(emptyTeamDraft())).toBe("name");
    expect(teamProblem(draftOf(["a"]))).toBe("members");
    expect(teamProblem({ ...draftOf(["a", "b"]), leadAgentId: "" })).toBe("members");
    expect(teamProblem(run(draftOf(["a", "b"]), { type: "update", agentId: "b", patch: { role: "  " } }))).toBe("role");
    expect(teamProblem(draftOf(["a", "b"]))).toBeUndefined();
  });

  it("finds the members a Core error is about", () => {
    const d = draftOf(["agent-x", "agent-y"]);
    const names = { "agent-x": "Gemini CLI", "agent-y": "Clash" };
    expect(memberErrors("Gemini CLI signs in with a Google account and cannot be in a team.", d, names)).toEqual({ "agent-x": "Gemini CLI signs in with a Google account and cannot be in a team." });
    expect(memberErrors("Unknown agent: agent-y", d, names)).toEqual({ "agent-y": "Unknown agent: agent-y" });
    expect(memberErrors("At most 50 teams.", d, names)).toEqual({});
  });
});
