/**
 * Agent teams, chat binding and the Runner (roadmap/n-agent-teams-plan.md N02a, NP.3.3–NP.3.4): a
 * chat records its team in the store; at each run start with no parent the Runner asks
 * TeamRuns.forChat. The lead is forced, another agent is refused, a missing or unavailable lead is
 * refused, an unavailable member is left out and listed in run.started.team, a removed team is
 * refused, the member scope is the AND of both scopes, knowledge is the intersection, a child
 * inherits role member, a scheduled run is refused. Plus the brief, the migration and the wiring.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AgentDescriptor, AgentTeamInput, BusEvent, ChatMessage, MessageCreatedPayload, ProviderAdapter, RunStartedPayload, ScheduleLimits, ToolInfo } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { leadBrief, memberPreface } from "../src/agentTeams/brief.js";
import { AgentTeamRuns, teamGoneMessage, type TeamRunContext } from "../src/agentTeams/runs.js";
import { AgentTeamService } from "../src/agentTeams/service.js";
import { AgentTeamStore } from "../src/agentTeams/store.js";
import { AgentRegistry, type AgentPrompt, type AgentRuntime, type AgentScope, type AgentSession, type TurnContext } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { Runner, SCHEDULED_TEAM_MESSAGE, SendError, teamScope, type RunEndInfo, type RunInfo } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";

/** An external-style agent: records each prompt and the run as the Runner sees it; "delegate:<agent>:<chat>" starts a child run. */
class FakeAgent implements AgentRuntime {
  prompts: AgentPrompt[] = [];
  runs: RunInfo[] = [];
  descriptor: AgentDescriptor;
  constructor(
    d: Partial<AgentDescriptor> & { id: string },
    readonly scope?: AgentScope,
    private readonly runner?: () => Runner,
  ) {
    this.descriptor = { name: d.id, kind: "acp", caps: { choosesModel: false, tools: true, images: false, reasoning: false }, status: "ready", ...d };
  }
  async start(): Promise<AgentSession> {
    return {
      prompt: async (input: AgentPrompt, ctx: TurnContext) => {
        this.prompts.push(input);
        const run = this.runner?.().run(ctx.runId);
        if (run) this.runs.push(run);
        const m = /^delegate:([^:]+):(\S+)/.exec(input.text.split("\n---\n\n").pop()!);
        if (m) await this.runner!().send({ conversationId: m[2]!, agentId: m[1]!, parentRunId: ctx.runId, text: "the task" }).done;
        const me = { kind: "agent" as const, id: this.descriptor.id, label: this.descriptor.name };
        ctx.emit<MessageCreatedPayload>({ type: "message.created", from: me, causedBy: ctx.startedId, payload: { messageId: `m_${ctx.runId}`, role: "assistant", text: "done" } });
        return { finishReason: "stop", inputTokens: 10, outputTokens: 5 };
      },
      close: async () => {},
    };
  }
}

const tool = (server: string, name: string, risk: ToolInfo["risk"]): ToolInfo => ({ id: `${server}__${name}`, server, name, description: "", inputSchema: { type: "object" }, risk });

/** A provider that records the messages of each request (the native lead's instructions). */
function recording(): ProviderAdapter & { seen: ChatMessage[][] } {
  const seen: ChatMessage[][] = [];
  return {
    seen,
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req.messages);
      yield { type: "text_delta", text: "ok" };
      yield { type: "usage", inputTokens: 7, outputTokens: 3 };
      yield { type: "finish", reason: "stop" };
    },
  };
}

function setup(opts: { db?: Db } = {}) {
  const store = new Store(opts.db ?? openDatabase(":memory:"));
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  const adapter = recording();
  providers.add({ id: "acc", kind: "mock", label: "Mock", credential: "none" }, adapter);
  let runnerRef: Runner | undefined;
  const r = () => runnerRef!;
  const lead = new FakeAgent({ id: "lead", name: "Coordinator" }, undefined, r);
  // m1 has its own scope: files and revit, every knowledge base it knows.
  const m1 = new FakeAgent({ id: "m1", name: "Clash" }, { allowsTool: (t) => t.server === "files" || t.server === "revit", knowledgeBases: ["kb1", "kb2"] }, r);
  const m2 = new FakeAgent({ id: "m2", name: "Naming" }, undefined, r);
  const off = new FakeAgent({ id: "off", name: "Offline", status: "unavailable", detail: "Not installed" });
  const remote = new FakeAgent({ id: "remote", name: "Remote", kind: "remote" });
  const agents = new AgentRegistry().add(lead).add(m1).add(m2).add(off).add(remote);
  const teamStore = new AgentTeamStore();
  const policy = { on: true, cap: 6 };
  // As app.ts: the agent with "Can be delegated to" filled in (off for remote agents, as the Hub's default).
  const describe = (id: string) => {
    const a = agents.descriptor(id);
    return a && { ...a, delegatable: a.kind !== "remote" };
  };
  const teams = new AgentTeamRuns({
    team: (id) => teamStore.get(id),
    agent: describe,
    conversation: (id) => store.getConversation(id),
    allowed: () => policy.on,
    maxParallel: (n) => Math.min(n, policy.cap),
  });
  const runner = new Runner(store, bus, providers, undefined, undefined, { agents, teams });
  runnerRef = runner;
  const service = new AgentTeamService({ store: teamStore, agent: describe, preset: () => undefined, hasAccount: (id) => id === "acc", chatsOf: (id) => store.teamChatCount(id) });
  const ended: RunEndInfo[] = [];
  runner.onRunEnded((e) => ended.push(e));
  return { store, runner, agents, lead, m1, m2, teamStore, service, policy, adapter, ended };
}

const TEAM: AgentTeamInput = {
  name: "BIM coordination",
  leadAgentId: "lead",
  members: [
    { agentId: "lead", role: "Coordinator", brief: "Splits the work." },
    { agentId: "m1", role: "Clash", brief: "Groups clashes by cause.", tools: { mode: "only", servers: ["files"], tools: [], readOnly: true }, knowledge: { mode: "only", kbIds: ["kb2", "kb3"] } },
    { agentId: "m2", role: "Naming", brief: "" },
    { agentId: "off", role: "Schedule QA", brief: "Checks schedules." },
    { agentId: "remote", role: "Spec reader", brief: "Reads the spec." },
  ],
  maxParallel: 5,
};

/** A saved team and a team chat bound to it through the Store (as conversation.create { teamId } will). */
function teamChat(s: ReturnType<typeof setup>, input: AgentTeamInput = TEAM) {
  const team = s.service.save(input);
  const chat = s.store.createConversation("New chat", null, { role: "lead", teamId: team.id, leadAgentId: team.leadAgentId });
  return { team, chat };
}

const started = (store: Store, conversationId: string): BusEvent<RunStartedPayload>[] =>
  store.events(conversationId).filter((e) => e.type === "run.started") as BusEvent<RunStartedPayload>[];

const refusal = (fn: () => unknown): SendError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof SendError) return e;
    throw e;
  }
  throw new Error("did not throw");
};

describe("chat binding in the Store", () => {
  it("records a chat's team, reads it back in get and list, and clears it", () => {
    const { store } = setup();
    const plain = store.createConversation("Plain");
    expect(plain.team).toBeUndefined();
    const lead = store.createConversation("Team", null, { role: "lead", teamId: "team-a", leadAgentId: "lead" });
    expect(lead.team).toEqual({ role: "lead", teamId: "team-a", leadAgentId: "lead" });
    expect(store.getConversation(lead.id)!.team).toEqual({ role: "lead", teamId: "team-a", leadAgentId: "lead" });
    expect(store.listConversations().find((c) => c.id === lead.id)!.team?.role).toBe("lead");
    expect(store.getConversation(plain.id)).not.toHaveProperty("team");

    expect(store.setConversationTeam(plain.id, { role: "lead", teamId: "team-b", leadAgentId: "m1" })).toBe(true);
    expect(store.getConversation(plain.id)!.team).toEqual({ role: "lead", teamId: "team-b", leadAgentId: "m1" });
    expect(store.setConversationTeam(plain.id, null)).toBe(true);
    expect(store.getConversation(plain.id)!.team).toBeUndefined();
    expect(store.setConversationTeam("conv_nope", null)).toBe(false);
  });

  it("finds a member's durable chat, lists team chats newest first and counts them per team", () => {
    const { store } = setup();
    const a = store.createConversation("A", null, { role: "lead", teamId: "team-a", leadAgentId: "lead" });
    const p = store.createProject("Tower");
    const b = store.createConversation("B", p.id, { role: "lead", teamId: "team-a", leadAgentId: "lead" });
    store.createConversation("Plan", null, { role: "planner", plannerSessionId: "ps_1" });
    const child = store.createConversation("↳ Clash · Clash", null, { role: "member", teamId: "team-a", parentConversationId: a.id, memberAgentId: "m1" });
    expect(store.teamMemberChat(a.id, "m1")!.id).toBe(child.id);
    expect(store.teamMemberChat(a.id, "m2")).toBeUndefined();
    expect(store.teamMemberChat(b.id, "m1")).toBeUndefined();
    store.append({ conversationId: a.id, type: "message.created", from: { kind: "user", id: "user", label: "You" }, payload: { messageId: "x", role: "user", text: "hi" } });
    expect(store.teamChats().map((c) => c.id)).toEqual([a.id, b.id]);
    expect(store.teamChats(undefined, 1).map((c) => c.id)).toEqual([a.id]);
    expect(store.teamChatCount("team-a")).toBe(2);
    expect(store.teamChatCount("team-z")).toBe(0);
  });

  it("refuses a team value that is not a ConversationTeam, and ignores a broken stored one", () => {
    const { store } = setup();
    expect(() => store.createConversation("X", null, { role: "lead", teamId: "t" } as never)).toThrow();
    const c = store.createConversation("Y");
    // A row written by something else: read as no team, never an error.
    (store as unknown as { db: Db }).db.prepare("UPDATE conversation SET team_json = ? WHERE id = ?").run("{not json", c.id);
    expect(store.getConversation(c.id)!.team).toBeUndefined();
  });
});

describe("TeamRuns and the Runner in a team chat", () => {
  it("forces the lead, ignores the auto agent id, and records the roster in run.started.team", async () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    await s.runner.send({ conversationId: chat.id, text: "Coordinate level 3" }).done;
    await s.runner.send({ conversationId: chat.id, agentId: "auto", text: "And level 4" }).done;
    await s.runner.send({ conversationId: chat.id, agentId: "lead", text: "And the roof" }).done;
    const runs = started(s.store, chat.id);
    expect(runs.map((e) => e.payload.agentId)).toEqual(["lead", "lead", "lead"]);
    expect(runs[0]!.payload.team).toEqual({
      teamId: team.id,
      teamName: "BIM coordination",
      role: "lead",
      leadAgentId: "lead",
      members: ["m1", "m2"],
      unavailable: [
        { agentId: "off", problem: "unavailable" },
        { agentId: "remote", problem: "not_delegatable" },
      ],
    });
    // The lead's run carries the team; the Hub reads it (N02b).
    const info = s.lead.runs[0]!;
    expect(info.team).toMatchObject({ teamId: team.id, role: "lead", conversationId: chat.id, memberIds: ["m1", "m2"], maxParallel: 5 });
    expect(Object.keys(info.team!.members)).toEqual(TEAM.members.map((m) => m.agentId));
    // An external lead gets the roster brief in front of the message, not as instructions.
    const p = s.lead.prompts[0]!;
    expect(p.instructionsExtra).toBeUndefined();
    expect(p.text.startsWith('You lead the team "BIM coordination" in T3Lab Harness.')).toBe(true);
    expect(p.text).toContain("- off — Offline — Schedule QA: not available now (Not installed)");
    expect(p.text.endsWith("\n\n---\n\nCoordinate level 3")).toBe(true);
    // The chat shows only the user's message.
    const user = s.store.events(chat.id).find((e) => e.type === "message.created")!.payload as MessageCreatedPayload;
    expect(user.text).toBe("Coordinate level 3");
  });

  it("refuses another agent id with the lead's name", () => {
    const s = setup();
    const { chat } = teamChat(s);
    const e = refusal(() => s.runner.send({ conversationId: chat.id, agentId: "m1", text: "hi" }));
    expect(e.code).toBe("bad_request");
    expect(e.message).toBe("This chat belongs to team BIM coordination: its lead Coordinator answers. Change the lead to talk to Clash.");
    expect(started(s.store, chat.id)).toEqual([]);
  });

  it("follows the chat's own lead after a lead change, and the old lead is an ordinary member", async () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    s.store.setConversationTeam(chat.id, { role: "lead", teamId: team.id, leadAgentId: "m2" });
    await s.runner.send({ conversationId: chat.id, text: "go" }).done;
    expect(started(s.store, chat.id)[0]!.payload).toMatchObject({ agentId: "m2", team: { leadAgentId: "m2", members: ["lead", "m1"] } });
  });

  it("refuses a missing or unavailable lead, and a lead that is no longer a member", () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    s.agents.remove("lead");
    expect(refusal(() => s.runner.send({ conversationId: chat.id, text: "hi" })).message).toBe("BIM coordination cannot run: its lead lead is missing.");

    s.store.setConversationTeam(chat.id, { role: "lead", teamId: team.id, leadAgentId: "off" });
    const e = refusal(() => s.runner.send({ conversationId: chat.id, text: "hi" }));
    expect(e.code).toBe("bad_request");
    expect(e.message).toBe("BIM coordination cannot run: its lead Offline is not available (Not installed).");

    s.store.setConversationTeam(chat.id, { role: "lead", teamId: team.id, leadAgentId: "native" });
    expect(refusal(() => s.runner.send({ conversationId: chat.id, text: "hi" })).message).toBe("BIM coordination cannot run: its lead Assistant is no longer a member of the team.");
    expect(started(s.store, chat.id)).toEqual([]);
  });

  it("refuses a send once the team was removed, and agentTeams.remove counts the chats that still name it", () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    s.store.createConversation("Second", null, { role: "lead", teamId: team.id, leadAgentId: "lead" });
    expect(s.service.remove(team.id)).toEqual({ ok: true, chats: 2 });
    const e = refusal(() => s.runner.send({ conversationId: chat.id, text: "hi" }));
    expect(e.code).toBe("bad_request");
    expect(e.message).toBe(teamGoneMessage(team.id));
    expect(e.message).toBe(`Team ${team.id} no longer exists. Pick another team or take this chat out of the team.`);
  });

  it("refuses a scheduled run in a team, member or planning chat", () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    const member = s.store.createConversation("↳ Clash", null, { role: "member", teamId: team.id, parentConversationId: chat.id, memberAgentId: "m1" });
    const plan = s.store.createConversation("Plan", null, { role: "planner", plannerSessionId: "ps_1" });
    const limits: ScheduleLimits = { maxTokens: 1000, maxMinutes: 5, maxQuestionsPerRun: 3 };
    for (const c of [chat, member, plan]) {
      const e = refusal(() => s.runner.send({ conversationId: c.id, agentId: "lead", text: "nightly", scheduled: { scheduleId: "sch_1", scheduleRunId: "sr_1", limits } }));
      expect(e.code).toBe("bad_request");
      expect(e.message).toBe(SCHEDULED_TEAM_MESSAGE);
      expect(started(s.store, c.id)).toEqual([]);
    }
  });

  it("refuses every send into a team, member or planning chat while the policy turns teams off", () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    const member = s.store.createConversation("↳ Clash", null, { role: "member", teamId: team.id, parentConversationId: chat.id, memberAgentId: "m1" });
    const plan = s.store.createConversation("Plan", null, { role: "planner", plannerSessionId: "ps_1" });
    s.policy.on = false;
    expect(refusal(() => s.runner.send({ conversationId: chat.id, text: "hi" })).code).toBe("forbidden");
    expect(refusal(() => s.runner.send({ conversationId: member.id, text: "hi" })).code).toBe("forbidden");
    expect(refusal(() => s.runner.send({ conversationId: plan.id, text: "hi" })).code).toBe("forbidden");
  });

  it("caps maxParallel by the policy", async () => {
    const s = setup();
    const { chat } = teamChat(s);
    s.policy.cap = 2;
    await s.runner.send({ conversationId: chat.id, text: "hi" }).done;
    expect(s.lead.runs[0]!.team!.maxParallel).toBe(2);
    expect(s.lead.prompts[0]!.text).toContain("(at most 2 at once)");
  });

  it("tells the lead which member the user addressed, and refuses a member id that is not in the team", async () => {
    const s = setup();
    const { chat } = teamChat(s);
    await s.runner.send({ conversationId: chat.id, memberId: "m1", text: "check clashes" }).done;
    expect(s.lead.prompts[0]!.text).toContain("The user addressed this message to Clash (Clash). Give it to them.");
    const e = refusal(() => s.runner.send({ conversationId: chat.id, memberId: "native", text: "hi" }));
    expect(e.message).toBe("Assistant is not in team BIM coordination.");
  });

  it("gives a native lead the brief as harness instructions, and its member model when the chat names none", async () => {
    const s = setup();
    const { chat } = teamChat(s, {
      name: "Assistant team",
      leadAgentId: "native",
      members: [
        { agentId: "native", role: "Lead", model: { accountId: "acc", model: "listed-model" } },
        { agentId: "m2", role: "Naming", brief: "Names things." },
      ],
    });
    await s.runner.send({ conversationId: chat.id, text: "Rename the sheets" }).done;
    const ev = started(s.store, chat.id)[0]!;
    expect(ev.payload).toMatchObject({ accountId: "acc", model: "listed-model", team: { role: "lead", leadAgentId: "native", members: ["m2"] } });
    const system = s.adapter.seen[0]!.find((m) => m.role === "system")!;
    const text = system.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    expect(text).toContain('You lead the team "Assistant team" in T3Lab Harness.');
    expect(text).toContain("- m2 — Naming — Naming: Names things.");
    // The user's message stays as written.
    const last = s.adapter.seen[0]!.at(-1)!;
    expect(last.parts).toEqual([{ type: "text", text: "Rename the sheets" }]);
  });

  it("runs the member in a member's chat with its role first and its scope, and refuses another agent there", async () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    const member = s.store.createConversation("↳ Clash · Clash", null, { role: "member", teamId: team.id, parentConversationId: chat.id, memberAgentId: "m1" });
    await s.runner.send({ conversationId: member.id, text: "Only level 2" }).done;
    const ev = started(s.store, member.id)[0]!;
    expect(ev.payload).toMatchObject({ agentId: "m1", team: { role: "member", leadAgentId: "lead", members: ["m1", "m2"] } });
    expect(s.m1.prompts[0]!.text.startsWith('You are "Clash" in the team "BIM coordination", led by Coordinator.\nGroups clashes by cause.\n\n---\n\nOnly level 2')).toBe(true);
    const info = s.m1.runs[0]!;
    expect(info.team).toMatchObject({ role: "member", conversationId: chat.id });
    expect(info.knowledgeBases).toEqual(["kb2"]);
    expect(refusal(() => s.runner.send({ conversationId: member.id, agentId: "m2", text: "hi" })).message).toBe(
      "This is the chat of Clash (Clash) in team BIM coordination: only Clash answers here. Write in the team chat to reach the lead.",
    );
  });

  it("a child of the lead's run inherits the team as a member, with the member's limits, and spentTokens adds up", async () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    const childChat = s.store.createConversation("↳ Clash · Clash", null, { role: "member", teamId: team.id, parentConversationId: chat.id, memberAgentId: "m1" });
    await s.runner.send({ conversationId: chat.id, text: `delegate:m1:${childChat.id}` }).done;
    const child = s.m1.runs[0]!;
    expect(child.parentRunId).toBe(s.lead.runs[0]!.runId);
    expect(child.team).toMatchObject({ teamId: team.id, role: "member", leadAgentId: "lead", conversationId: chat.id, memberIds: ["m1", "m2"] });
    // The child got no team text of its own here (the member prompt is the Hub's, N02b).
    expect(s.m1.prompts[0]!.text).toBe("the task");
    expect(started(s.store, childChat.id)[0]!.payload).toMatchObject({ agentId: "m1", parent: { runId: s.lead.runs[0]!.runId }, team: { role: "member" } });
    // Scope: m1's own (files, revit) AND the member's (files, reads only).
    expect(child.allowTool!(tool("files", "read", "read"))).toBe(true);
    expect(child.allowTool!(tool("files", "write", "write"))).toBe(false);
    expect(child.allowTool!(tool("revit", "get", "read"))).toBe(false);
    expect(child.allowTool!(tool("other", "get", "read"))).toBe(false);
    // Knowledge: m1's own [kb1, kb2] ∩ the member's [kb2, kb3].
    expect(child.knowledgeBases).toEqual(["kb2"]);
    // The lead itself has no member limits: everything.
    expect(s.lead.runs[0]!.allowTool).toBeUndefined();
    const leadEnd = s.ended.find((e) => e.runId === s.lead.runs[0]!.runId)!;
    const childEnd = s.ended.find((e) => e.runId === child.runId)!;
    expect(childEnd.spentTokens).toBe(15);
    expect(leadEnd.spentTokens).toBeGreaterThanOrEqual(15);
  });

  it("a pipeline, parallel run or group chat in a team chat runs as the lead, so its children are members", async () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    const childChat = s.store.createConversation("step", null);
    let coord: TeamRunContext | undefined;
    await s.runner.coordinate({
      conversationId: chat.id, text: "Review", kind: "pipeline", label: "Pipeline: Review",
      work: async (run) => {
        coord = run.team;
        await s.runner.send({ conversationId: childChat.id, agentId: "m2", parentRunId: run.runId, text: "step 1" }).done;
        return { text: "ok" };
      },
    }).done;
    expect(coord).toMatchObject({ teamId: team.id, role: "lead" });
    expect(started(s.store, chat.id)[0]!.payload.team).toMatchObject({ role: "lead", leadAgentId: "lead" });
    expect(s.m2.runs[0]!.team).toMatchObject({ teamId: team.id, role: "member" });
    expect(s.ended.find((e) => e.agentId === "hub:pipeline")!.spentTokens).toBeGreaterThanOrEqual(0);
  });

  it("reads the team live: an edit between two runs changes the next run's roster", async () => {
    const s = setup();
    const { team, chat } = teamChat(s);
    await s.runner.send({ conversationId: chat.id, text: "one" }).done;
    s.service.save({ ...TEAM, id: team.id, members: TEAM.members.filter((m) => m.agentId !== "m2") });
    await s.runner.send({ conversationId: chat.id, text: "two" }).done;
    const [a, b] = started(s.store, chat.id);
    expect(a!.payload.team!.members).toEqual(["m1", "m2"]);
    expect(b!.payload.team!.members).toEqual(["m1"]);
  });

  it("leaves ordinary chats alone", async () => {
    const s = setup();
    const c = s.store.createConversation();
    await s.runner.send({ conversationId: c.id, agentId: "m2", text: "hi" }).done;
    const ev = started(s.store, c.id)[0]!;
    expect(ev.payload.agentId).toBe("m2");
    expect(ev.payload).not.toHaveProperty("team");
    expect(s.m2.runs[0]!.team).toBeUndefined();
    expect(s.m2.prompts[0]!.text).toBe("hi");
  });

  it("records the planner session of a planning chat on the run; an external agent cannot plan (QN5, N03a)", async () => {
    const s = setup();
    const plan = s.store.createConversation("Plan", null, { role: "planner", plannerSessionId: "ps_1" });
    const e = refusal(() => s.runner.send({ conversationId: plan.id, agentId: "m2", text: "plan it" }));
    expect(e).toMatchObject({ code: "bad_request", message: "A planning chat works with the Assistant or an agent preset only." });
    await s.runner.send({ conversationId: plan.id, agentId: "native", accountId: "acc", model: "listed-model", text: "plan it" }).done;
    expect(started(s.store, plan.id)[0]!.payload).toMatchObject({ accountId: "acc", planner: { sessionId: "ps_1" } });
  });
});

describe("teamScope", () => {
  const files = tool("files", "read", "read");
  const write = tool("files", "write", "write");
  const askLater = tool("hub", "ask_later", "read");
  it("is the AND of both tool scopes and the intersection of knowledge", () => {
    const own = { allowTool: (t: ToolInfo) => t.server === "files", knowledgeBases: ["a", "b"] };
    const sc = teamScope(own, { allowTool: (t) => t.risk === "read", knowledgeBases: ["b", "c"] });
    expect([sc.allowTool!(files), sc.allowTool!(write)]).toEqual([true, false]);
    expect(sc.knowledgeBases).toEqual(["b"]);
  });
  it("a member's mode all changes nothing; one side alone counts; ask_later stays out", () => {
    const own = { knowledgeBases: ["a"] };
    expect(teamScope(own, undefined)).toBe(own);
    expect(teamScope(own, {})).toBe(own);
    const sc = teamScope({}, { allowTool: () => true, knowledgeBases: ["z"] });
    expect(sc.knowledgeBases).toEqual(["z"]);
    expect([sc.allowTool!(files), sc.allowTool!(askLater)]).toEqual([true, false]);
  });
});

describe("brief", () => {
  it("the lead's roster brief (snapshot)", () => {
    const text = leadBrief({
      teamName: "BIM coordination",
      members: [
        { agentId: "preset-clash", name: "Clash", role: "Clash", brief: "Reads clash sets and the model,\ngroups clashes by cause and proposes who fixes what. ".repeat(4) },
        { agentId: "preset-naming", name: "Naming and standards", role: "Naming", brief: "" },
        { agentId: "codex", name: "Codex", role: "Scripts", brief: "Writes scripts.", problem: "unavailable", detail: "Not installed" },
        { agentId: "a2a-spec", name: "Spec service", role: "Spec reader", brief: "Reads the spec.", problem: "not_delegatable" },
      ],
      maxParallel: 4,
      addressed: { name: "Clash", role: "Clash" },
    });
    expect(text).toMatchInlineSnapshot(`
      "You lead the team "BIM coordination" in T3Lab Harness. The user talks to you. You give work to your members and you answer the user.
      Members (agent id — name — role: brief):
      - preset-clash — Clash — Clash: Reads clash sets and the model, groups clashes by cause and proposes who fixes what. Reads clash sets and the model, groups clashes by cause and proposes who fixes what. Reads clash sets and the model
      - preset-naming — Naming and standards — Naming
      - codex — Codex — Scripts: not available now (Not installed)
      - a2a-spec — Spec service — Spec reader: not available now ("Can be delegated to" is off)
      Give one task with agent_delegate, or several at once with subagents_run (at most 4 at once).
      Only these members can take work. Members cannot give work to others; they answer you.
      Changes follow the chat's permission mode: some are applied at once, others are staged for the user's review. Say which is which only from the tool results.
      Before you call a tool, say in one sentence whom you give work to.
      The user addressed this message to Clash (Clash). Give it to them."
    `);
  });

  it("the member's two lines", () => {
    expect(memberPreface({ role: "Clash", teamName: "BIM coordination", leadName: "Coordinator", brief: " Groups clashes. " })).toBe('You are "Clash" in the team "BIM coordination", led by Coordinator.\nGroups clashes.');
    expect(memberPreface({ role: "Clash", teamName: "T", leadName: "L", brief: "" })).toBe('You are "Clash" in the team "T", led by L.');
  });
});

describe("team_json migration", () => {
  let dir = "";
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

  it("an old database (before the team column) opens, keeps its chats and gets the column", () => {
    dir = mkdtempSync(join(tmpdir(), "t3-team-mig-"));
    let db = openDatabase(dir);
    db.prepare("INSERT INTO conversation (id, title, created_at, updated_at) VALUES ('c1', 'Old chat', 'x', 'x')").run();
    // Put the file back to how it was before this migration (the planner sessions, N03a, the assistant tables, BA05, the Outlook tables, BA13, and the assistant settings and audit, BA15, came after it).
    db.exec("DROP TABLE assistant_audit; DROP TABLE assistant_setting; DROP TABLE assistant_outlook_delta; DROP TABLE assistant_outlook; DROP TABLE assistant_alias; DROP TABLE assistant_scan; DROP TABLE assistant_file; DROP TABLE assistant_card_key; DROP TABLE assistant_card; DROP TABLE assistant_signal; DROP TABLE planner_session; ALTER TABLE conversation DROP COLUMN team_json; UPDATE schema_version SET version = version - 5;");
    const v = (db.prepare("SELECT version FROM schema_version").get() as { version: number }).version;
    db.close();
    const raw = new DatabaseSync(join(dir, "harness.db"));
    expect((raw.prepare("PRAGMA table_info(conversation)").all() as { name: string }[]).map((c) => c.name)).not.toContain("team_json");
    raw.close();

    db = openDatabase(dir);
    expect((db.prepare("SELECT version FROM schema_version").get() as { version: number }).version).toBe(v + 5);
    const store = new Store(db);
    expect(store.getConversation("c1")).toEqual({ id: "c1", projectId: null, title: "Old chat", createdAt: "x", updatedAt: "x" });
    expect(store.setConversationTeam("c1", { role: "lead", teamId: "team-a", leadAgentId: "lead" })).toBe(true);
    db.close();
    // Opening again changes nothing and keeps the team.
    db = openDatabase(dir);
    expect(new Store(db).getConversation("c1")!.team).toEqual({ role: "lead", teamId: "team-a", leadAgentId: "lead" });
    db.close();
  });
});
