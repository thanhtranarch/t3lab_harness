/**
 * Team chat status (roadmap/n-agent-teams-plan.md N02c, NP.2.2, NP.2.3): the team and member states
 * from fake runs and approvals (table-driven), and the push held to one per chat per 250 ms.
 */
import type { AgentDescriptor, AgentTeam, BusEvent, Conversation, PermissionRequestedPayload, QuestionAskedPayload, TeamChatStatus } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { TeamStatusService, teamChatStatus, type StatusHistory, type StatusRun, type TeamStatusInput } from "../src/agentTeams/status.js";

const agent = (id: string, o: Partial<AgentDescriptor> = {}): AgentDescriptor => ({ id, name: id.toUpperCase(), kind: "acp", caps: { choosesModel: false, tools: true, images: false, reasoning: false }, status: "ready", ...o });
const TEAM: AgentTeam = {
  id: "team-1", name: "BIM", leadAgentId: "lead", origin: "user", revision: 1, createdAt: "", updatedAt: "", maxParallel: 3,
  members: [{ agentId: "lead", role: "Coordinator", brief: "" }, { agentId: "m1", role: "Clash", brief: "" }, { agentId: "m2", role: "Naming", brief: "" }],
} as unknown as AgentTeam;
const CONV: Conversation = { id: "c1", projectId: "p1", title: "Team", createdAt: "", updatedAt: "", team: { role: "lead", teamId: "team-1", leadAgentId: "lead" } };

const run = (o: Partial<StatusRun> & { runId: string; conversationId: string; agentId: string }): StatusRun => ({ since: "2026-01-01T00:00:00Z", ...o });
const approval = (conversationId: string, via?: string): BusEvent<PermissionRequestedPayload> =>
  ({ conversationId, type: "permission.requested", payload: { requestId: "r", callId: "c", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write", ...(via ? { via: { agentId: via, label: via, conversationId: "mc", runId: "x" } } : {}) } }) as unknown as BusEvent<PermissionRequestedPayload>;
const question = (conversationId: string, via?: string): BusEvent<QuestionAskedPayload> =>
  ({ conversationId, type: "question.asked", payload: { questionId: "q", question: "?", agentLabel: "x", expiresAt: "", ...(via ? { via: { agentId: via, label: via, conversationId: "mc", runId: "x" } } : {}) } }) as unknown as BusEvent<QuestionAskedPayload>;

function input(o: Partial<TeamStatusInput> & { agents?: Record<string, AgentDescriptor> } = {}): TeamStatusInput {
  const agents = o.agents ?? { lead: agent("lead"), m1: agent("m1"), m2: agent("m2") };
  const { agents: _a, ...rest } = o;
  return { conv: CONV, team: TEAM, agent: (id) => agents[id], runs: [], approvals: [], questions: [], memberChats: { m1: "mc1", m2: "mc2" }, history: { lead: {}, members: {} }, now: new Date("2026-01-01T00:00:00Z"), ...rest };
}
const state = (s: TeamChatStatus, id: string) => s.members.find((m) => m.agentId === id)!.state;

describe("teamChatStatus: team state (NP.2.2)", () => {
  const leadRun = run({ runId: "r1", conversationId: "c1", agentId: "lead" });
  const table: { name: string; in: Partial<TeamStatusInput> & { agents?: Record<string, AgentDescriptor> }; team: TeamChatStatus["state"]; waiting?: number }[] = [
    { name: "nothing happens", in: {}, team: "idle" },
    { name: "the lead runs", in: { runs: [leadRun] }, team: "running" },
    { name: "an approval in the team chat while the lead works", in: { runs: [leadRun], approvals: [approval("c1")] }, team: "waiting_user", waiting: 1 },
    { name: "a question in the team chat while the lead works", in: { runs: [leadRun], questions: [question("c1")] }, team: "waiting_user", waiting: 1 },
    { name: "an approval of another chat does not count", in: { runs: [leadRun], approvals: [approval("other")] }, team: "running", waiting: 0 },
    { name: "a durable question does not block", in: { runs: [leadRun], questions: [{ ...question("c1"), payload: { ...question("c1").payload, durable: true } }] }, team: "running", waiting: 0 },
    { name: "the last run failed", in: { history: { lead: { lastEnd: "failed" }, members: {} } }, team: "failed" },
    { name: "the last run was stopped", in: { history: { lead: { lastEnd: "cancelled" }, members: {} } }, team: "stopped" },
    { name: "the last run finished", in: { history: { lead: { lastEnd: "finished" }, members: {} } }, team: "idle" },
    { name: "the team was removed", in: { team: undefined }, team: "broken" },
    { name: "the lead is unavailable", in: { agents: { lead: agent("lead", { status: "unavailable", detail: "Not installed" }), m1: agent("m1") } }, team: "broken" },
    { name: "the lead is missing", in: { agents: { m1: agent("m1") } }, team: "broken" },
    { name: "broken wins over a failed last run", in: { team: undefined, history: { lead: { lastEnd: "failed" }, members: {} } }, team: "broken" },
    { name: "a running lead is running even when the team is gone", in: { team: undefined, runs: [leadRun] }, team: "running" },
  ];
  it.each(table)("$name -> $team", (t) => {
    const s = teamChatStatus(input(t.in));
    expect(s.state).toBe(t.team);
    expect(s.waiting).toBe(t.waiting ?? 0);
    if (t.team === "broken") expect(s.problem).toBeTruthy();
    else expect(s.problem).toBeUndefined();
  });

  it("marks a removed team with teamGone (the lead stays in the roster), and only then", () => {
    const gone = teamChatStatus(input({ team: undefined }));
    expect(gone.teamGone).toBe(true);
    expect(gone.members.length).toBeGreaterThan(0);
    expect(teamChatStatus(input()).teamGone).toBeUndefined();
  });

  it("carries the chat's facts: ids, order (lead first, then the team's), lead of this chat", () => {
    const s = teamChatStatus(input({ conv: { ...CONV, team: { role: "lead", teamId: "team-1", leadAgentId: "m2" } } }));
    expect(s).toMatchObject({ conversationId: "c1", title: "Team", projectId: "p1", teamId: "team-1", teamName: "BIM", leadAgentId: "m2", updatedAt: "2026-01-01T00:00:00.000Z" });
    expect(s.members.map((m) => m.agentId)).toEqual(["m2", "lead", "m1"]);
    expect(s.members.map((m) => m.isLead)).toEqual([true, false, false]);
    expect(s.members[0]).toMatchObject({ conversationId: "c1" });
    expect(s.members[2]).toMatchObject({ conversationId: "mc1", role: "Clash" });
    expect(teamChatStatus(input({ team: undefined, fallbackName: "Old name" })).teamName).toBe("Old name");
  });
});

describe("teamChatStatus: member state (NP.2.3)", () => {
  const memberRun = (agentId: string, o: Partial<StatusRun> = {}) => run({ runId: `r_${agentId}`, conversationId: agentId === "m1" ? "mc1" : "mc2", agentId, ...o });
  const lead = run({ runId: "r1", conversationId: "c1", agentId: "lead" });
  const table: { name: string; in: Partial<TeamStatusInput> & { agents?: Record<string, AgentDescriptor> }; m1: string; m2?: string }[] = [
    { name: "idle", in: {}, m1: "idle", m2: "idle" },
    { name: "the lead gave it work", in: { runs: [lead, memberRun("m1", { tool: { name: "files__read" } })] }, m1: "running", m2: "idle" },
    { name: "waits for a run slot", in: { runs: [lead, memberRun("m1", { queued: true })] }, m1: "queued" },
    { name: "an approval via the member", in: { runs: [lead, memberRun("m1")], approvals: [approval("c1", "m1")] }, m1: "waiting_approval", m2: "idle" },
    { name: "a question via the member", in: { runs: [lead, memberRun("m1")], questions: [question("c1", "m1")] }, m1: "waiting_question" },
    { name: "an approval via another member does not move this one", in: { runs: [lead, memberRun("m1"), memberRun("m2")], approvals: [approval("c1", "m2")] }, m1: "running", m2: "waiting_approval" },
    { name: "the agent is unavailable", in: { agents: { lead: agent("lead"), m1: agent("m1", { status: "unavailable" }), m2: agent("m2") } }, m1: "offline" },
    { name: "managed by policy", in: { agents: { lead: agent("lead"), m1: agent("m1", { managed: true }), m2: agent("m2") } }, m1: "offline" },
    { name: "not delegatable", in: { agents: { lead: agent("lead"), m1: agent("m1", { delegatable: false }), m2: agent("m2") } }, m1: "offline" },
    { name: "signs in with Google", in: { agents: { lead: agent("lead"), m1: agent("m1", { googleLogin: true }), m2: agent("m2") } }, m1: "offline" },
    { name: "no longer in the registry", in: { agents: { lead: agent("lead"), m2: agent("m2") } }, m1: "missing" },
    { name: "a running member stays running when the agent turns offline", in: { runs: [lead, memberRun("m1")], agents: { lead: agent("lead"), m1: agent("m1", { status: "unavailable" }), m2: agent("m2") } }, m1: "running" },
  ];
  it.each(table)("$name -> $m1", (t) => {
    const s = teamChatStatus(input(t.in));
    expect(state(s, "m1")).toBe(t.m1);
    if (t.m2) expect(state(s, "m2")).toBe(t.m2);
    if (t.m1 === "offline" || t.m1 === "missing") expect(s.members.find((m) => m.agentId === "m1")!.detail).toBeTruthy();
  });

  it("keeps the tool of a running member, and the last tool and how the last run ended of an idle one", () => {
    const hist: StatusHistory = { lastEnd: "failed", lastTool: { name: "files__read", at: "2026-01-01T00:00:01Z" } };
    const s = teamChatStatus(input({ runs: [lead, memberRun("m1", { tool: { name: "revit__query" } })], history: { lead: {}, members: { m1: hist, m2: hist } } }));
    const m1 = s.members.find((m) => m.agentId === "m1")!;
    expect(m1).toMatchObject({ state: "running", runId: "r_m1", tool: { name: "revit__query" }, lastEnd: "failed", lastTool: { name: "files__read" } });
    expect(s.members.find((m) => m.agentId === "m2")).toMatchObject({ state: "idle", lastEnd: "failed" });
    expect(s.members.find((m) => m.agentId === "m2")!.runId).toBeUndefined();
  });
});

describe("TeamStatusService: the push (NP.1.2)", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  function setup() {
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const conv = store.createConversation("Team", null, { role: "lead", teamId: "team-1", leadAgentId: "lead" });
    const member = store.createConversation("m1", null, { role: "member", teamId: "team-1", parentConversationId: conv.id, memberAgentId: "m1" });
    const plain = store.createConversation("plain");
    const svc = new TeamStatusService({ store, bus, team: () => TEAM, agent: (id) => agent(id), runs: () => [], approvals: () => [], questions: () => [] });
    const pushes: TeamChatStatus[] = [];
    const off = svc.watch((s) => pushes.push(s));
    const fire = (conversationId: string, type = "tool.call") => bus.publish({ conversationId, type, from: { kind: "agent", id: "x" }, payload: { callId: "c", toolId: "t", server: "s", name: "n", args: {}, risk: "read" } } as never);
    return { store, bus, conv, member, plain, svc, pushes, off, fire };
  }

  it("holds a burst to one push per 250 ms per chat, ends with the latest status, and ignores other chats", () => {
    const t = setup();
    for (let i = 0; i < 20; i++) t.fire(t.conv.id);
    expect(t.pushes).toHaveLength(1);
    vi.advanceTimersByTime(249);
    expect(t.pushes).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(t.pushes).toHaveLength(2);
    // Nothing more is pending after the trailing push.
    vi.advanceTimersByTime(1000);
    expect(t.pushes).toHaveLength(2);
    // After a quiet time the next change goes out at once.
    t.fire(t.conv.id);
    expect(t.pushes).toHaveLength(3);
    // An event in a member's chat is a change of its team chat; a plain chat is none.
    vi.advanceTimersByTime(300);
    t.fire(t.member.id);
    expect(t.pushes).toHaveLength(4);
    expect(t.pushes.at(-1)!.conversationId).toBe(t.conv.id);
    vi.advanceTimersByTime(300);
    t.fire(t.plain.id);
    expect(t.pushes).toHaveLength(4);
  });

  it("stops after the last watcher leaves", () => {
    const t = setup();
    t.off();
    vi.advanceTimersByTime(1000);
    t.fire(t.conv.id);
    expect(t.pushes).toHaveLength(0);
  });

  it("close drops a waiting push, so nothing reads the database after the Core closed it", () => {
    const t = setup();
    t.fire(t.conv.id);
    t.fire(t.conv.id);
    expect(t.pushes).toHaveLength(1);
    t.svc.close();
    const read = vi.spyOn(t.store, "getConversation");
    vi.advanceTimersByTime(1000);
    expect(read).not.toHaveBeenCalled();
    expect(t.pushes).toHaveLength(1);
  });

  it("list and forChat read the same status; a plain chat has none", () => {
    const t = setup();
    expect(t.svc.list().map((s) => s.conversationId)).toEqual([t.conv.id]);
    expect(t.svc.forChat(t.conv.id)).toMatchObject({ state: "idle", teamName: "BIM" });
    expect(t.svc.forChat(t.plain.id)).toBeUndefined();
    t.off();
  });
});
