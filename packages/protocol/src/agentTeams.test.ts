import { describe, expect, it } from "vitest";
import {
  AGENT_TEAM_ID_RE,
  AGENT_TEAM_LEAD_MESSAGE,
  AGENT_TEAM_LIMITS,
  AGENT_TEAM_ONCE_MESSAGE,
  AGENT_TEAM_TEMPLATES,
  AgentTeamInputSchema,
  AgentTeamsRequestSchemas,
  ConversationTeamSchema,
  type AgentTeamInput,
} from "./agentTeams.js";
import { PlannerRequestSchemas } from "./planner.js";
import { IDEMPOTENT_METHODS, RequestSchemas, type Method } from "./api.js";
import { DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, deviceMayCall, type DeviceScope } from "./devices.js";
import { HUB2_DEFAULTS } from "./hub2.js";
import { AgentPresetSchema } from "./agentPresets.js";
import { EVENT_TYPES } from "./events.js";
import { HUB_TOOLS } from "./hub.js";

const member = (agentId: string, role = agentId) => ({ agentId, role });
const team = (over: Partial<AgentTeamInput> = {}): AgentTeamInput => ({ name: "BIM", leadAgentId: "native", members: [member("native", "Coordinator"), member("codex", "Clash")], ...over });
const issues = (x: unknown) => {
  const r = AgentTeamInputSchema.safeParse(x);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe("AgentTeamInputSchema", () => {
  it("accepts a team of two and fills the defaults", () => {
    const r = AgentTeamInputSchema.parse(team());
    expect(r).toMatchObject({ description: "", maxParallel: AGENT_TEAM_LIMITS.maxParallelDefault });
    expect(r.members.map((m) => m.brief)).toEqual(["", ""]);
    expect(r.id).toBeUndefined();
  });

  it("limits: 2 to 12 members, the lead included; role 60 and brief 2000 characters; 1 to 6 at once", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => member(i === 0 ? "native" : `agent-${i}`));
    expect(issues(team({ members: many(1) }))).not.toEqual([]);
    expect(issues(team({ members: many(2) }))).toEqual([]);
    expect(issues(team({ members: many(AGENT_TEAM_LIMITS.maxMembers) }))).toEqual([]);
    expect(issues(team({ members: many(AGENT_TEAM_LIMITS.maxMembers + 1) }))).not.toEqual([]);
    expect(AGENT_TEAM_LIMITS).toMatchObject({ minMembers: 2, maxMembers: 12, teams: 50 });
    expect(issues(team({ members: [member("native", "r".repeat(60)), { agentId: "codex", role: "Clash", brief: "b".repeat(2000) }] }))).toEqual([]);
    expect(issues(team({ members: [member("native", "r".repeat(61)), member("codex")] }))).not.toEqual([]);
    expect(issues(team({ members: [member("native"), { agentId: "codex", role: "Clash", brief: "b".repeat(2001) }] }))).not.toEqual([]);
    expect(issues(team({ members: [member("native", "   "), member("codex")] }))).not.toEqual([]);
    for (const n of [1, 6]) expect(issues(team({ maxParallel: n })), String(n)).toEqual([]);
    for (const n of [0, 7, 2.5]) expect(issues(team({ maxParallel: n })), String(n)).not.toEqual([]);
    // The most at once is the subagents_run limit.
    expect(AGENT_TEAM_LIMITS.maxParallelMax).toBe(HUB2_DEFAULTS.subagentsMax);
    expect(issues(team({ name: "" }))).not.toEqual([]);
    expect(issues(team({ name: "n".repeat(61) }))).not.toEqual([]);
  });

  it("an agent is in a team once", () => {
    expect(issues(team({ members: [member("native"), member("codex"), member("codex", "Second")] }))).toEqual([AGENT_TEAM_ONCE_MESSAGE]);
    const r = AgentTeamInputSchema.safeParse(team({ members: [member("native"), member("codex"), member("codex", "Second")] }));
    expect(r.success ? undefined : r.error.issues[0]!.path).toEqual(["members", 2, "agentId"]);
  });

  it("the lead must be one of the members", () => {
    expect(issues(team({ leadAgentId: "claude" }))).toEqual([AGENT_TEAM_LEAD_MESSAGE]);
    expect(issues(team({ leadAgentId: "codex" }))).toEqual([]);
  });

  it("member limits: a model choice, tools and knowledge narrow the agent", () => {
    const r = AgentTeamInputSchema.parse(team({ members: [{ agentId: "native", role: "Lead", model: { accountId: "acc", model: "m" }, tools: { readOnly: true }, knowledge: { mode: "only", kbIds: ["kb1"] } }, member("codex")] }));
    expect(r.members[0]).toMatchObject({ model: { accountId: "acc", model: "m" }, tools: { mode: "all", readOnly: true }, knowledge: { mode: "only", kbIds: ["kb1"] } });
    expect(issues(team({ members: [{ agentId: "native", role: "Lead", model: { accountId: "acc", model: "" } }, member("codex")] }))).not.toEqual([]);
  });

  it("team ids: team- and lower-case letters, digits, - and _ (at most 53 characters)", () => {
    for (const ok of ["team-bim", "team-a", "team-bim_coordination-2", `team-${"a".repeat(48)}`]) expect(AGENT_TEAM_ID_RE.test(ok), ok).toBe(true);
    for (const bad of ["bim", "team-", "team-Bim", "team--x", "team-_x", "Team-bim", "team-bim!", `team-${"a".repeat(49)}`, "preset-bim"]) expect(AGENT_TEAM_ID_RE.test(bad), bad).toBe(false);
    expect(issues(team({ id: "team-bim" }))).toEqual([]);
    expect(issues(team({ id: "bim" }))).not.toEqual([]);
  });
});

describe("ConversationTeamSchema", () => {
  it("is a union on role: lead, member, planner", () => {
    expect(ConversationTeamSchema.parse({ role: "lead", teamId: "team-a", leadAgentId: "native" })).toEqual({ role: "lead", teamId: "team-a", leadAgentId: "native" });
    expect(ConversationTeamSchema.parse({ role: "lead", teamId: "team-a", leadAgentId: "codex", plannerSessionId: "pls_1" }).role).toBe("lead");
    expect(ConversationTeamSchema.parse({ role: "member", teamId: "team-a", parentConversationId: "c1", memberAgentId: "codex" }).role).toBe("member");
    expect(ConversationTeamSchema.parse({ role: "planner", plannerSessionId: "pls_1" }).role).toBe("planner");
    // Each role needs its own fields.
    expect(ConversationTeamSchema.safeParse({ role: "member", teamId: "team-a", leadAgentId: "native" }).success).toBe(false);
    expect(ConversationTeamSchema.safeParse({ role: "planner" }).success).toBe(false);
    expect(ConversationTeamSchema.safeParse({ role: "lead", teamId: "team-a" }).success).toBe(false);
    expect(ConversationTeamSchema.safeParse({ role: "boss", teamId: "team-a", leadAgentId: "native" }).success).toBe(false);
  });
});

describe("the BIM coordination template", () => {
  const t = AGENT_TEAM_TEMPLATES.find((x) => x.id === "bim-coordination")!;

  it("has a coordinator who leads and four members, by role name only", () => {
    expect(t.members.map((m) => m.key)).toEqual(["coordinator", "clash", "naming", "schedule-qa", "spec-reader"]);
    expect(t.members.filter((m) => m.lead).map((m) => m.key)).toEqual(["coordinator"]);
    expect(t.members.map((m) => m.role)).toEqual(["Coordinator", "Clash", "Naming and standards", "Schedule QA", "Spec reader"]);
    expect(t.members.filter((m) => m.tools.readOnly).map((m) => m.key)).toEqual(["clash", "schedule-qa", "spec-reader"]);
  });

  it("guesses no tool server and names no model", () => {
    for (const m of t.members) {
      expect(m.tools, m.key).toEqual({ mode: "all", servers: [], tools: [], readOnly: m.tools.readOnly });
      const lines = m.instructions.split("\n");
      expect(lines.length, m.key).toBeGreaterThanOrEqual(5);
      expect(lines.length, m.key).toBeLessThanOrEqual(10);
    }
    expect(JSON.stringify(t)).not.toMatch(/"model"|accountId/);
  });

  it("each member makes a valid agent preset once a model is picked, and the members make a valid team", () => {
    for (const m of t.members) {
      const r = AgentPresetSchema.safeParse({ name: m.name, description: m.description, instructions: m.instructions, tools: m.tools, accountId: "acc", model: "picked-from-the-live-list" });
      expect(r.success, m.key).toBe(true);
    }
    const lead = t.members.find((m) => m.lead)!;
    expect(issues({ name: t.name, leadAgentId: `preset-${lead.key}`, members: t.members.map((m) => ({ agentId: `preset-${m.key}`, role: m.role, brief: m.description })) })).toEqual([]);
  });
});

describe("the contract of the routes (NP.1.1)", () => {
  const TEAM_METHODS = Object.keys(AgentTeamsRequestSchemas) as Method[];
  const PLANNER_METHODS = Object.keys(PlannerRequestSchemas) as Method[];
  const NEW = [...TEAM_METHODS, ...PLANNER_METHODS];
  /** Where each new method may be called from a paired device (UI-only methods: the never-list). */
  const SCOPES: Record<string, DeviceScope | "never"> = {
    "agentTeams.list": "send",
    "agentTeams.save": "never",
    "agentTeams.remove": "never",
    "agentTeams.templates": "never",
    "agentTeams.fromTemplate": "never",
    "teamChat.attach": "send",
    "teamChat.detach": "never",
    "teamChat.setLead": "send",
    "teamChat.status": "read",
    "planner.start": "send",
    "planner.get": "read",
    "planner.list": "read",
    "planner.accept": "send",
    "planner.control": "send",
  };

  it("every new method is spread into RequestSchemas", () => {
    expect(NEW.sort()).toEqual(Object.keys(SCOPES).sort());
    for (const m of NEW) expect(RequestSchemas[m], m).toBeDefined();
  });

  it("every new method is in exactly one device scope or in the never-list", () => {
    for (const m of NEW) {
      const want = SCOPES[m]!;
      const inScopes = (["read", "approve", "send"] as const).filter((s) => DEVICE_SCOPE_METHODS[s].includes(m));
      const never = DEVICE_NEVER_METHODS.includes(m);
      expect(inScopes.length + (never ? 1 : 0), m).toBe(1);
      if (want === "never") {
        expect(never, m).toBe(true);
        expect(deviceMayCall(["read", "approve", "send"], m), m).toBe(false);
      } else {
        expect(inScopes, m).toEqual([want]);
        expect(deviceMayCall([want], m), m).toBe(true);
      }
    }
    // The changed methods keep their scope.
    for (const m of ["conversation.create", "chat.send", "composer.suggest"] as Method[]) expect(DEVICE_SCOPE_METHODS.send, m).toContain(m);
  });

  it("idempotent: chat.send, teamChat.attach, teamChat.setLead, planner.accept and planner.control take clientRequestId", () => {
    for (const m of ["chat.send", "teamChat.attach", "teamChat.setLead", "planner.accept", "planner.control"] as Method[]) {
      expect(IDEMPOTENT_METHODS.has(m), m).toBe(true);
      expect(Object.keys((RequestSchemas[m] as unknown as { shape: Record<string, unknown> }).shape), m).toContain("clientRequestId");
    }
    expect(RequestSchemas["teamChat.attach"].safeParse({ conversationId: "c", teamId: "team-a", clientRequestId: "short" }).success).toBe(false);
  });

  it("changed methods keep their old params valid; the new fields are optional", () => {
    expect(RequestSchemas["conversation.create"].parse({})).toEqual({});
    expect(RequestSchemas["conversation.create"].parse({ teamId: "team-a" })).toEqual({ teamId: "team-a" });
    expect(RequestSchemas["chat.send"].parse({ conversationId: "c", text: "hi" }).memberId).toBeUndefined();
    expect(RequestSchemas["chat.send"].parse({ conversationId: "c", text: "hi", memberId: "codex" }).memberId).toBe("codex");
    expect(RequestSchemas["composer.suggest"].parse({ projectId: "p" }).kinds).toBeUndefined();
    expect(RequestSchemas["composer.suggest"].parse({ projectId: "p", kinds: ["agent", "team"] }).kinds).toEqual(["agent", "team"]);
    expect(RequestSchemas["composer.suggest"].safeParse({ projectId: "p", kinds: [] }).success).toBe(false);
    expect(RequestSchemas["composer.suggest"].safeParse({ projectId: "p", kinds: ["pipeline"] }).success).toBe(false);
  });

  it("teamChat.setLead's note is at most 4000 characters", () => {
    expect(RequestSchemas["teamChat.setLead"].safeParse({ conversationId: "c", agentId: "codex", note: "n".repeat(4000) }).success).toBe(true);
    expect(RequestSchemas["teamChat.setLead"].safeParse({ conversationId: "c", agentId: "codex", note: "n".repeat(4001) }).success).toBe(false);
  });

  it("the team and planner events are stored event types; plan_propose is a Hub tool", () => {
    for (const e of ["team.attached", "team.detached", "team.lead_changed", "planner.proposed", "planner.accepted", "planner.step", "planner.state"]) expect(EVENT_TYPES, e).toContain(e);
    expect(HUB_TOOLS).toContain("plan_propose");
  });
});
