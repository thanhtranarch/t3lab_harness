/**
 * plan_propose and the planner run (roadmap/n-agent-teams-plan.md N03b, NP.1.3, NP.2.8, NP.3.5):
 * a scripted model (a fake provider, no keys or network) runs the Assistant in a "Plan with a team"
 * chat and calls Hub tools. A proposal makes the plan artifact (version 1, then 2 with revision 2)
 * and the `planner.proposed` event; a bad team or plan is refused with the save's texts; the tool
 * is not offered outside a planner chat and refused there and after accept; a planner run cannot
 * call a write tool or agent_delegate; at most 5 proposals per run; agents_list shows the agents a
 * team may contain and the saved teams.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NO_CAPS,
  PLANNER_LIMITS,
  type AgentDescriptor,
  type AgentTeamInfo,
  type ChatRequest,
  type Conversation,
  type HubToolName,
  type MessageCreatedPayload,
  type ModelInfo,
  type PlannerProposedPayload,
  type PlannerSession,
  type ProviderAdapter,
  type ServerMessage,
  type StreamEvent,
  type ToolInfo,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentRegistry, type AgentPrompt, type AgentRuntime, type AgentSession, type TurnContext } from "../src/agents/runtime.js";
import { plannerAllowsTool } from "../src/agentTeams/runs.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { HUB_TOOL_IDS } from "../src/hub/hub.js";
import { PLAN_PROPOSE_TOOL_ID, runScope } from "../src/orchestrator/runner.js";
import { PLAN_ALREADY_RUNNING_MESSAGE, PLAN_MEMBERS_MESSAGE, PLAN_PROPOSE_ONLY_MESSAGE, PLAN_STEPS_MESSAGE, planProposeLimitMessage } from "../src/planner/service.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

/**
 * A scripted model. The last user message may hold `CALLS <json array of { name, args }>`: each
 * turn calls the next tool of the list (by tool host id); when all have run, it answers with every
 * result as `RESULT(ok|error): <text>` lines. Anything else: a plain answer. Every request is kept.
 */
class ScriptedModel implements ProviderAdapter {
  readonly kind = "mock" as const;
  requests: ChatRequest[] = [];
  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "scripted-planner", displayName: "Scripted", caps: { ...NO_CAPS, tools: true }, source: "user" }];
  }
  async healthCheck() {
    return { ok: true };
  }
  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    this.requests.push(req);
    const lastUser = req.messages.map((m, i) => ({ m, i })).filter((x) => x.m.role === "user").at(-1);
    const text = (lastUser?.m.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join(" ");
    const after = req.messages.slice((lastUser?.i ?? 0) + 1);
    const results = after.flatMap((m) => (m.role === "tool" ? m.parts.flatMap((p) => (p.type === "tool_result" ? [p] : [])) : []));
    const plan = /CALLS (\[.*\])/s.exec(text);
    const calls = plan ? (JSON.parse(plan[1]!) as { name: string; args: unknown }[]) : [];
    yield { type: "start" };
    if (results.length < calls.length) {
      const c = calls[results.length]!;
      const id = `c_${ulid()}`;
      yield { type: "tool_call_start", id, name: c.name };
      yield { type: "tool_call_end", id, args: c.args };
      yield { type: "usage", inputTokens: 20, outputTokens: 10 };
      yield { type: "finish", reason: "tool_calls" };
      return;
    }
    const out = results.length
      ? results.map((r) => `RESULT(${r.isError ? "error" : "ok"}): ${r.content.map((c) => (c.type === "text" ? c.text : "")).join("")}`).join("\n")
      : "Understood.";
    yield { type: "text_delta", text: out };
    yield { type: "usage", inputTokens: 20, outputTokens: 10 };
    yield { type: "finish", reason: "stop" };
  }
}

/** An in-process external agent: `CALL <hub tool> <json>` calls a Hub tool and answers its result; anything else "done". */
class FakeAgent implements AgentRuntime {
  descriptor: AgentDescriptor;
  constructor(d: Partial<AgentDescriptor> & { id: string }, private readonly core: () => Core) {
    this.descriptor = { name: d.id, kind: "acp", caps: { choosesModel: false, tools: true, images: false, reasoning: false }, status: "ready", ...d };
  }
  async start(): Promise<AgentSession> {
    return {
      prompt: async (input: AgentPrompt, ctx: TurnContext) => {
        const me = { kind: "agent" as const, id: this.descriptor.id, label: this.descriptor.name };
        let answer = "done";
        const call = /CALL (\w+) (\{.*\})/s.exec(input.text);
        if (call) {
          const r = await this.core().runner.runHubTool(ctx.runId, HUB_TOOL_IDS[call[1] as HubToolName], JSON.parse(call[2]!), ctx.signal);
          answer = `RESULT(${r.isError ? "error" : "ok"}): ${r.text}`;
        }
        ctx.emit<MessageCreatedPayload>({ type: "message.created", from: me, causedBy: ctx.startedId, payload: { messageId: `m_${ulid()}`, role: "assistant", text: answer } });
        return { finishReason: "stop", inputTokens: 10, outputTokens: 5 };
      },
      close: async () => {},
    };
  }
}

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async <T = unknown>(method: string, params: unknown = {}): Promise<T> => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
        return (m as { result: T }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open };
}

async function boot() {
  const providers = new ProviderRegistry();
  const model = new ScriptedModel();
  providers.add({ id: "script", kind: "mock", label: "Scripted", credential: "none", where: "this-pc" }, model);
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  // The model id from the provider's own list (never hard-coded).
  const modelId = (await model.listModels())[0]!.id;
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const ref = () => core!;
  const registry = new AgentRegistry();
  for (const a of [
    new FakeAgent({ id: "lead", name: "Coordinator" }, ref),
    new FakeAgent({ id: "m1", name: "Clash" }, ref),
    new FakeAgent({ id: "m2", name: "Naming" }, ref),
    new FakeAgent({ id: "gem", name: "Gemini", googleLogin: true }, ref),
    new FakeAgent({ id: "gone", name: "Gone", status: "unavailable", detail: "Not installed" }, ref),
  ])
    registry.add(a);
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, agents: registry, hubTools: true });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  const root = mkdtempSync(join(tmpdir(), "t3-plantool-"));
  const project = await ui.call<{ id: string }>("project.create", { name: "Plan", rootFolder: root });
  const team = await ui.call<AgentTeamInfo>("agentTeams.save", {
    team: { name: "BIM coordination", leadAgentId: "lead", members: [{ agentId: "lead", role: "Coordinator" }, { agentId: "m1", role: "Clash", brief: "Groups clashes." }, { agentId: "m2", role: "Naming" }] },
  });
  const start = await ui.call<{ session: PlannerSession; conversation: Conversation }>("planner.start", { projectId: project.id });
  return { c: core, ui, model, modelId, team, project, session: start.session, plannerChat: start.conversation.id };
}
type Env = Awaited<ReturnType<typeof boot>>;

const answerOf = (c: Core, runId: string) =>
  c.store.runEvents(runId).filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text).join("\n");

/** Runs the Assistant on the scripted model in a chat with these tool calls; returns its answer. */
async function ask(e: Env, conversationId: string, calls: { name: string; args: unknown }[]) {
  const r = e.c.runner.send({ conversationId, text: `CALLS ${JSON.stringify(calls)}`, accountId: "script", model: e.modelId });
  await r.done;
  const answer = answerOf(e.c, r.runId);
  return { runId: r.runId, answer, results: answer.split(/\n(?=RESULT\()/).filter((l) => l.startsWith("RESULT(")) };
}

const PROPOSE = "hub__plan_propose";
const steps = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Step ${i + 1}`, detail: `Do part ${i + 1}. Done when it is reported.` }));
const proposed = (c: Core, conv: string) => c.store.events(conv).filter((e) => e.type === "planner.proposed").map((e) => e.payload as PlannerProposedPayload);
const offered = (req: ChatRequest) => (req.tools ?? []).map((t) => t.name);
const textOf = (req: ChatRequest) => req.messages.flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n");

describe("plan_propose in a planner run (N03b)", () => {
  it("end to end: the planner lists agents, proposes; artifact v1 and the event; a second proposal makes v2 and revision 2", async () => {
    const e = await boot();
    const args = { title: "Check the model", summary: "Find clashes, then fix names.", steps: [{ title: "Clashes", detail: "Group the clashes by cause.", memberAgentId: "m1" }, { title: "Names", detail: "Check the view names." }], team: { teamId: e.team.id } };
    const r1 = await ask(e, e.plannerChat, [{ name: "hub__agents_list", args: {} }, { name: PROPOSE, args }]);
    expect(e.c.store.runEvents(r1.runId).some((x) => x.type === "run.finished")).toBe(true);
    // agents_list in a planner run: the agents a team may contain (no Google sign-in, nothing unavailable) and the saved teams.
    expect(r1.results[0]).toMatch(/^RESULT\(ok\): \d+ agents can be in a team/);
    expect(r1.results[0]).toContain('"id": "m1"');
    expect(r1.results[0]).not.toContain('"id": "gem"');
    expect(r1.results[0]).not.toContain('"id": "gone"');
    expect(r1.results[0]).toContain(`"id": "${e.team.id}"`);
    expect(r1.results[0]).not.toMatch(/agent_delegate|subagents_run/);
    expect(r1.results[1]).toBe(`RESULT(ok): Plan "Check the model" proposed (revision 1, 2 steps, team BIM coordination). The user now accepts or edits it. End your turn.`);

    // The planner's instructions and its scope reached the model: plan_propose offered, no writes, no delegation.
    const req = e.model.requests[0]!;
    expect(offered(req)).toContain(PROPOSE);
    expect(offered(req)).toContain("hub__agents_list");
    expect(offered(req)).not.toContain("hub__agent_delegate");
    expect(offered(req)).not.toContain("hub__subagents_run");
    expect(offered(req)).not.toContain("files__write");
    expect(offered(req)).not.toContain("hub__memory_save");
    expect(textOf(req)).toContain('This is a "Plan with a team" chat.');

    const s1 = e.c.planner!.get(e.session.id)!;
    expect(s1).toMatchObject({ state: "proposed", revision: 1, title: "Check the model", summary: "Find clashes, then fix names.", artifactVersion: 1, team: { kind: "existing", teamId: e.team.id, teamName: "BIM coordination" } });
    const ev1 = proposed(e.c, e.plannerChat);
    expect(ev1).toHaveLength(1);
    // The payload of NP.1.2.
    expect(ev1[0]).toEqual({ sessionId: e.session.id, revision: 1, title: "Check the model", steps: [{ id: "s1", title: "Clashes", memberAgentId: "m1" }, { id: "s2", title: "Names" }], team: { kind: "existing", teamId: e.team.id, teamName: "BIM coordination" }, artifactId: s1.artifactId, artifactVersion: 1 });
    // The artifact: markdown in the planner chat, written by the planner's run.
    const art = e.c.artifacts.get(s1.artifactId!, { conversationId: e.plannerChat });
    expect(art.artifact).toMatchObject({ conversationId: e.plannerChat, type: "markdown", title: "Check the model", latestVersion: 1 });
    expect(art.text).toContain("# Check the model");
    expect(art.text).toContain("1. **Clashes** — suggested: Clash");
    expect(art.text).toContain("**Coordinator** (lead)");
    expect(e.c.store.events(e.plannerChat).find((x) => x.type === "artifact.created")?.runId).toBe(r1.runId);

    // A second proposal (the user asked for a change): revision 2, the same artifact at version 2.
    const r2 = await ask(e, e.plannerChat, [{ name: PROPOSE, args: { ...args, steps: [...args.steps, { title: "Report", detail: "Write the report." }] } }]);
    expect(r2.results[0]).toContain("(revision 2, 3 steps, team BIM coordination)");
    const s2 = e.c.planner!.get(e.session.id)!;
    expect(s2).toMatchObject({ revision: 2, artifactId: s1.artifactId, artifactVersion: 2 });
    expect(proposed(e.c, e.plannerChat).at(-1)).toMatchObject({ revision: 2, artifactId: s1.artifactId, artifactVersion: 2 });
    expect(e.c.artifacts.get(s1.artifactId!, { conversationId: e.plannerChat }).text).toContain("3. **Report**");
  });

  it("a new team is checked like agentTeams.save and proposed as kind new", async () => {
    const e = await boot();
    const r = await ask(e, e.plannerChat, [{ name: PROPOSE, args: { title: "Sheets", steps: steps(1), team: { name: "Sheet crew", leadAgentId: "m1", members: [{ agentId: "m1", role: "Lead" }, { agentId: "m2", role: "Names", brief: "Fixes names." }] } } }]);
    expect(r.results[0]).toContain("(revision 1, 1 steps, team Sheet crew)");
    expect(proposed(e.c, e.plannerChat)[0]!.team).toEqual({ kind: "new", team: { name: "Sheet crew", description: "", leadAgentId: "m1", maxParallel: 4, members: [{ agentId: "m1", role: "Lead", brief: "" }, { agentId: "m2", role: "Names", brief: "Fixes names." }] } });
    // Nothing is saved before the user accepts.
    expect((await e.ui.call<AgentTeamInfo[]>("agentTeams.list")).map((t) => t.name)).toEqual(["BIM coordination"]);
  });

  it("refuses a bad team or plan with the save's texts; nothing is proposed", async () => {
    const e = await boot();
    const newTeam = (members: { agentId: string; role: string }[], leadAgentId = members[0]!.agentId) => ({ title: "Plan", steps: steps(1), team: { name: "T", leadAgentId, members } });
    const many = Array.from({ length: 13 }, (_, i) => ({ agentId: `a${i}`, role: "R" }));
    const r = await ask(e, e.plannerChat, [
      { name: PROPOSE, args: newTeam([{ agentId: "lead", role: "Lead" }, { agentId: "nobody", role: "X" }]) },
      { name: PROPOSE, args: newTeam([{ agentId: "lead", role: "Lead" }, { agentId: "gem", role: "X" }]) },
      { name: PROPOSE, args: newTeam([{ agentId: "lead", role: "Lead" }, { agentId: "lead", role: "X" }]) },
      { name: PROPOSE, args: newTeam([{ agentId: "lead", role: "Lead" }, { agentId: "m1", role: "X" }], "m2") },
      { name: PROPOSE, args: newTeam(many) },
      { name: PROPOSE, args: newTeam([{ agentId: "lead", role: "Lead" }]) },
      { name: PROPOSE, args: { title: "Plan", steps: steps(PLANNER_LIMITS.steps + 1), team: { teamId: e.team.id } } },
      { name: PROPOSE, args: { title: "Plan", steps: [], team: { teamId: e.team.id } } },
      { name: PROPOSE, args: { title: "Plan", steps: steps(1), team: { teamId: "team-nope" } } },
      { name: PROPOSE, args: { title: "Plan", steps: [{ title: "S", detail: "D", memberAgentId: "gem" }], team: { teamId: e.team.id } } },
    ]);
    expect(r.results).toEqual([
      "RESULT(error): Unknown agent: nobody",
      "RESULT(error): Gemini signs in with a Google account and cannot be in a team.",
      "RESULT(error): An agent can be in a team once.",
      "RESULT(error): The lead must be one of the members.",
      `RESULT(error): ${PLAN_MEMBERS_MESSAGE}`,
      `RESULT(error): ${PLAN_MEMBERS_MESSAGE}`,
      `RESULT(error): ${PLAN_STEPS_MESSAGE}`,
      `RESULT(error): ${PLAN_STEPS_MESSAGE}`,
      "RESULT(error): Unknown team: team-nope. Call agents_list to see the saved teams.",
      "RESULT(error): Step 1 suggests gem, who is not a member of team BIM coordination.",
    ]);
    expect(PLAN_MEMBERS_MESSAGE).toBe("A team has 2 to 12 members, the lead included.");
    expect(PLAN_STEPS_MESSAGE).toBe("A plan has 1 to 20 steps.");
    expect(e.c.planner!.get(e.session.id)).toMatchObject({ state: "drafting", revision: 0 });
    expect(proposed(e.c, e.plannerChat)).toEqual([]);
    expect(e.c.artifacts.list(e.plannerChat)).toEqual([]);
  });

  it("at most 5 proposals per run: the 6th is refused, the next run may propose again", async () => {
    const e = await boot();
    const one = (n: number) => ({ name: PROPOSE, args: { title: `Plan ${n}`, steps: steps(1), team: { teamId: e.team.id } } });
    const r = await ask(e, e.plannerChat, [1, 2, 3, 4, 5, 6].map(one));
    expect(r.results.slice(0, 5).every((x) => x.startsWith("RESULT(ok): Plan"))).toBe(true);
    expect(r.results[5]).toBe(`RESULT(error): ${planProposeLimitMessage(5)}`);
    expect(planProposeLimitMessage(5)).toBe("Not proposed: this chat run already proposed 5 plans, the most one run may. End your turn; the user can ask for changes.");
    expect(proposed(e.c, e.plannerChat).map((p) => p.revision)).toEqual([1, 2, 3, 4, 5]);
    const again = await ask(e, e.plannerChat, [one(7)]);
    expect(again.results[0]).toContain("(revision 6,");
  });

  it("a planner run cannot call a write tool, agent_delegate or a memory proposal", async () => {
    const e = await boot();
    const r = await ask(e, e.plannerChat, [
      { name: "files__write", args: { path: "x.txt", text: "x" } },
      { name: "hub__agent_delegate", args: { agentId: "m1", task: "x" } },
      { name: "hub__subagents_run", args: { subagents: [{ agentId: "m1", task: "x" }] } },
      { name: "hub__memory_save", args: { kind: "fact", body: "x" } },
      { name: "files__read", args: { path: "x.txt" } },
    ]);
    expect(r.results.slice(0, 4)).toEqual([
      'RESULT(error): Not allowed in a "Plan with a team" chat: files.write. Here you only read, ask and propose the plan with plan_propose; the team does the work after the user accepts. Do not try it again.',
      'RESULT(error): Not allowed in a "Plan with a team" chat: hub.agent_delegate. Here you only read, ask and propose the plan with plan_propose; the team does the work after the user accepts. Do not try it again.',
      'RESULT(error): Not allowed in a "Plan with a team" chat: hub.subagents_run. Here you only read, ask and propose the plan with plan_propose; the team does the work after the user accepts. Do not try it again.',
      'RESULT(error): Not allowed in a "Plan with a team" chat: hub.memory_save. Here you only read, ask and propose the plan with plan_propose; the team does the work after the user accepts. Do not try it again.',
    ]);
    // A read tool runs (here it reports the missing file, not a refusal).
    expect(r.results[4]).not.toContain("Not allowed");
    expect(e.c.store.events(e.plannerChat).some((x) => x.type === "agent.delegated" || x.type === "subagents.started")).toBe(false);
  });

  it("is refused after accept", async () => {
    const e = await boot();
    await ask(e, e.plannerChat, [{ name: PROPOSE, args: { title: "Plan", steps: steps(1), team: { teamId: e.team.id } } }]);
    await e.ui.call("planner.accept", { sessionId: e.session.id, revision: 1, team: { kind: "existing", teamId: e.team.id } });
    // The plan runs (or already ran) in the team chat; the planner chat is free to talk about it.
    for (let i = 0; i < 400 && e.c.runner.busy(e.plannerChat); i++) await sleep(5);
    const r = await ask(e, e.plannerChat, [{ name: PROPOSE, args: { title: "Plan B", steps: steps(1), team: { teamId: e.team.id } } }]);
    expect(r.results[0]).toBe(`RESULT(error): ${PLAN_ALREADY_RUNNING_MESSAGE}`);
    expect(proposed(e.c, e.plannerChat)).toHaveLength(1);
    // The run's instructions are now the progress line.
    expect(textOf(e.model.requests.at(-1)!)).toContain("plan_propose is not available now");
  });
});

describe("plan_propose outside a planner chat (N03b)", () => {
  it("is not offered to an ordinary chat run and is refused when named anyway", async () => {
    const e = await boot();
    const chat = e.c.store.createConversation("Ordinary", e.project.id);
    const r = await ask(e, chat.id, [{ name: PROPOSE, args: { title: "Plan", steps: steps(1), team: { teamId: e.team.id } } }]);
    const req = e.model.requests.find((x) => JSON.stringify(x.messages).includes("CALLS") && !JSON.stringify(x.messages).includes("Plan with a team"))!;
    expect(offered(req)).not.toContain(PROPOSE);
    expect(offered(req).length).toBeGreaterThan(0);
    expect(r.results[0]).toBe(`RESULT(error): ${PLAN_PROPOSE_ONLY_MESSAGE}`);
    expect(PLAN_PROPOSE_ONLY_MESSAGE).toBe('plan_propose works only in a "Plan with a team" chat.');
    expect(proposed(e.c, chat.id)).toEqual([]);
  });

  it("is refused for a team chat's lead and an external agent's MCP call", async () => {
    const e = await boot();
    const teamChat = e.c.store.createConversation("Team chat", e.project.id, { role: "lead", teamId: e.team.id, leadAgentId: "lead" });
    const r = e.c.runner.send({ conversationId: teamChat.id, text: `CALL plan_propose ${JSON.stringify({ title: "Plan", steps: steps(1), team: { teamId: e.team.id } })}` });
    await r.done;
    expect(answerOf(e.c, r.runId)).toBe(`RESULT(error): ${PLAN_PROPOSE_ONLY_MESSAGE}`);
    const plain = e.c.store.createConversation("External", e.project.id);
    const r2 = e.c.runner.send({ conversationId: plain.id, agentId: "m1", text: `CALL plan_propose ${JSON.stringify({ title: "Plan", steps: steps(1), team: { teamId: e.team.id } })}` });
    await r2.done;
    expect(answerOf(e.c, r2.runId)).toBe(`RESULT(error): ${PLAN_PROPOSE_ONLY_MESSAGE}`);
    expect(e.c.planner!.get(e.session.id)).toMatchObject({ state: "drafting", revision: 0 });
  });
});

describe("the planner scope (N03b)", () => {
  const tool = (t: Partial<ToolInfo> & { server: string; name: string }): ToolInfo => ({ id: `${t.server}__${t.name}`, title: t.name, description: "", inputSchema: { type: "object" }, risk: "read", ...t }) as ToolInfo;

  it("offers reads, the planner's Hub tools, the chat's artifacts and plan_propose; nothing else", () => {
    const yes = [tool({ server: "files", name: "read" }), tool({ server: "knowledge", name: "search" }), tool({ server: "hub", name: "agents_list" }), tool({ server: "hub", name: "ask_user" }), tool({ server: "hub", name: "memory_search" }), tool({ server: "hub", name: "history_search" }), tool({ server: "hub", name: "plan_propose", risk: "write" }), tool({ server: "artifacts", name: "create", risk: "write" }), tool({ server: "artifacts", name: "update", risk: "write" })];
    const no = [tool({ server: "files", name: "write", risk: "write" }), tool({ server: "hub", name: "agent_delegate", risk: "execute" }), tool({ server: "hub", name: "subagents_run", risk: "execute" }), tool({ server: "hub", name: "memory_save", risk: "write" }), tool({ server: "hub", name: "ask_later" }), tool({ server: "skills", name: "propose", risk: "write" }), tool({ server: "artifacts", name: "export", risk: "write" }), tool({ server: "revit", name: "run", risk: "execute" })];
    for (const t of yes) expect(plannerAllowsTool(t), t.id).toBe(true);
    for (const t of no) expect(plannerAllowsTool(t), t.id).toBe(false);
  });

  it("plan_propose is never in a run's own scope outside a planner run, and a preset's tool list does not take it from a planner", () => {
    const propose = tool({ server: "hub", name: "plan_propose", risk: "write" });
    expect(propose.id).toBe(PLAN_PROPOSE_TOOL_ID);
    const readOnlyPreset = { allowsTool: (t: { risk: string }) => t.risk === "read" };
    expect(runScope(readOnlyPreset).allowTool!(propose)).toBe(false);
    expect(runScope(undefined, true).allowTool!(propose)).toBe(false);
    expect(runScope(readOnlyPreset, false, true).allowTool!(propose)).toBe(true);
    expect(runScope(readOnlyPreset, false, true).allowTool!(tool({ server: "files", name: "write", risk: "write" }))).toBe(false);
    expect(runScope(undefined, false, true).allowTool!(tool({ server: "hub", name: "ask_later" }))).toBe(false);
  });
});
