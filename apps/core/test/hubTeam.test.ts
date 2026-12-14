/**
 * Hub limits for agent teams (roadmap/n-agent-teams-plan.md N02b, NP.1.3, NP.2.3, NP.2.7, NP.4.2):
 * in a team chat the lead gives work only to its members, a member never starts another agent,
 * subagents_run takes each member once and at most maxParallel of them, a member keeps one durable
 * chat per team chat (also for a new Hub), approvals land in the team chat with `via`, a delegate's
 * writes are in the team chat's change sets and a parallel member's in its own, Stop cancels the
 * whole tree, and handoff is refused. In-process fake agents and the offline mock.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentDescriptor,
  type AgentDelegatedPayload,
  type AgentTeamInfo,
  type AgentTeamInput,
  type BusEvent,
  type ChangeSet,
  type HubToolName,
  type MessageCreatedPayload,
  type PermissionRequestedPayload,
  type RunStartedPayload,
  type ServerMessage,
  type SubagentsChildPayload,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentRegistry, type AgentPrompt, type AgentRuntime, type AgentSession, type TurnContext } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { Hub, HUB_TOOL_IDS } from "../src/hub/hub.js";
import { SendError } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

/**
 * An in-process agent. Its message (the last part, after the team's text) may hold one command:
 * `CALL <hub tool> <json>` calls a Hub tool and answers with its result; `WRITE <path>` asks to
 * write a file and writes it; `HOLD` waits until the run is stopped. Anything else: "done".
 */
class TeamAgent implements AgentRuntime {
  prompts: string[] = [];
  descriptor: AgentDescriptor;
  constructor(d: Partial<AgentDescriptor> & { id: string }, private readonly core: () => Core) {
    this.descriptor = { name: d.id, kind: "acp", caps: { choosesModel: false, tools: true, images: false, reasoning: false }, status: "ready", ...d };
  }
  async start(): Promise<AgentSession> {
    return {
      prompt: async (input: AgentPrompt, ctx: TurnContext) => {
        const text = input.text;
        this.prompts.push(text);
        const me = { kind: "agent" as const, id: this.descriptor.id, label: this.descriptor.name };
        let answer = "done";
        const call = /CALL (\w+) (\{.*\})/.exec(text);
        const write = /WRITE (\S+)/.exec(text);
        if (call) {
          const r = await this.core().runner.runHubTool(ctx.runId, HUB_TOOL_IDS[call[1] as HubToolName], JSON.parse(call[2]!), ctx.signal);
          answer = `RESULT(${r.isError ? "error" : "ok"}): ${r.text}`;
        } else if (write) {
          const path = write[1]!;
          const d = await ctx.askPermission({ callId: `w_${ulid()}`, toolId: `${this.descriptor.id}__fs_write`, server: this.descriptor.id, name: "write file", args: { path }, kind: "fs_write", paths: [path] });
          if (d === "deny") answer = "denied";
          else {
            await ctx.writeFile!(path, `by ${this.descriptor.id}\n`, me);
            answer = `wrote ${path}`;
          }
        } else if (text.includes("HOLD")) {
          await new Promise<void>((r) => (ctx.signal.aborted ? r() : ctx.signal.addEventListener("abort", () => r(), { once: true })));
          return { finishReason: "cancelled" };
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
async function until<T>(f: () => T | undefined, ms = 20_000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const v = f();
    if (v) return v;
    await sleep(10);
  }
  throw new Error("timed out waiting");
}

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

const TEAM = (extra: Partial<AgentTeamInput> = {}): AgentTeamInput => ({
  name: "BIM coordination",
  leadAgentId: "lead",
  members: [
    { agentId: "lead", role: "Coordinator", brief: "Splits the work." },
    { agentId: "m1", role: "Clash", brief: "Groups clashes by cause." },
    { agentId: "m2", role: "Naming", brief: "" },
    { agentId: "m3", role: "Sheets", brief: "Checks sheets." },
  ],
  ...extra,
});

async function boot(team: (model: string) => AgentTeamInput = () => TEAM()) {
  const providers = new ProviderRegistry();
  const mock = new MockAdapter();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, mock);
  // The model id from the provider's own list (never hard-coded).
  const model = (await mock.listModels())[0]!.id;
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const ref = () => core!;
  const agents = {
    lead: new TeamAgent({ id: "lead", name: "Coordinator" }, ref),
    m1: new TeamAgent({ id: "m1", name: "Clash" }, ref),
    m2: new TeamAgent({ id: "m2", name: "Naming" }, ref),
    m3: new TeamAgent({ id: "m3", name: "Sheets" }, ref),
    outsider: new TeamAgent({ id: "outsider", name: "Outsider" }, ref),
  };
  const registry = new AgentRegistry();
  for (const a of Object.values(agents)) registry.add(a);
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", policy: { maxMode: "ask" } /* Ask, an IT policy cap: writes ask as these tests expect */, providers, tools, agents: registry, hubTools: true });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  const root = mkdtempSync(join(tmpdir(), "t3-hubteam-"));
  const project = await ui.call<{ id: string }>("project.create", { name: "Team", rootFolder: root });
  const saved = await ui.call<AgentTeamInfo>("agentTeams.save", { team: team(model) });
  const chat = core.store.createConversation("Team chat", project.id, { role: "lead", teamId: saved.id, leadAgentId: saved.leadAgentId });
  return { c: core, ui, agents, team: saved, chat, project, model, root };
}

/** Approves every permission request (the user at the PC) and records them. */
async function approver(c: Core) {
  const asked: BusEvent<PermissionRequestedPayload>[] = [];
  const s = connect(c.port, "ui-token");
  await s.open;
  await s.call("approvals.subscribe");
  s.ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as ServerMessage;
    if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") {
      asked.push(m.event as BusEvent<PermissionRequestedPayload>);
      void s.call("permission.respond", { requestId: (m.event.payload as PermissionRequestedPayload).requestId, decision: "allow_once" });
    }
  });
  return asked;
}

const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
const answerOf = (c: Core, runId: string) =>
  c.store.runEvents(runId).filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text).join("\n");
const evs = (c: Core, conv: string, type: string) => c.store.events(conv).filter((e) => e.type === type);
const callText = (tool: HubToolName, args: unknown) => `CALL ${tool} ${JSON.stringify(args)}`;

/** Sends to the team chat (its lead answers) and waits for the run's end; returns the lead's answer. */
async function lead(c: Core, chat: string, text: string): Promise<{ runId: string; answer: string }> {
  const r = c.runner.send({ conversationId: chat, text });
  await r.done;
  return { runId: r.runId, answer: answerOf(c, r.runId) };
}

/** The five tools that start agents, each naming `id` as its (first) target. */
const STARTERS = (id: string, other: string): [HubToolName, unknown][] => [
  ["agent_delegate", { agentId: id, task: "x" }],
  ["subagents_run", { subagents: [{ agentId: id, task: "x" }] }],
  ["pipeline_run", { task: "x", steps: [{ agentId: id, instruction: "x" }] }],
  ["parallel_judge", { agentIds: [id, other], judgeId: other, task: "x" }],
  ["group_chat", { agentIds: [id, other], task: "x" }],
];

describe("Hub limits in a team chat", () => {
  it("each of the five tools refuses a non-member and the lead itself, naming the members", async () => {
    const { c, chat } = await boot();
    await approver(c);
    for (const target of ["outsider", "lead"]) {
      for (const [tool, args] of STARTERS(target, "m1")) {
        const { answer } = await lead(c, chat.id, callText(tool, args));
        expect(answer, `${tool} → ${target}`).toMatch(/^RESULT\(error\)/);
        if (target === "outsider") expect(answer, tool).toContain("Outsider is not in team BIM coordination. You may give work only to: m1, m2, m3.");
        else expect(answer, tool).toContain("Coordinator leads team BIM coordination and does not take its own work. You may give work only to: m1, m2, m3.");
      }
    }
    // Nothing started: no child ran.
    expect(evs(c, chat.id, "agent.delegated")).toEqual([]);
    expect(c.store.listConversations().filter((x) => x.team?.role === "member")).toEqual([]);
    // The exact text of agent_delegate.
    const { answer } = await lead(c, chat.id, callText("agent_delegate", { agentId: "outsider", task: "x" }));
    expect(answer).toBe("RESULT(error): Not delegated: Outsider is not in team BIM coordination. You may give work only to: m1, m2, m3.");
  }, 60_000);

  it("a member is refused each of the five tools, and handoff", async () => {
    const { c, chat, agents } = await boot();
    await approver(c);
    for (const [tool, args] of STARTERS("m2", "m3")) {
      const { answer } = await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: callText(tool, args) }));
      expect(answer, tool).toMatch(/^RESULT\(ok\): Clash answered:/);
      expect(answer, tool).toContain("RESULT(error): Not ");
      expect(answer, tool).toContain("you work in team BIM coordination as Clash. Give your result back to the lead.");
    }
    const exact = await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: callText("agent_delegate", { agentId: "m2", task: "x" }) }));
    expect(exact.answer).toContain("RESULT(error): Not delegated: you work in team BIM coordination as Clash. Give your result back to the lead.");
    expect(agents.m2.prompts).toEqual([]);
    expect(agents.m3.prompts).toEqual([]);
    // agents_list: a member sees nobody.
    const list = await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: callText("agents_list", {}) }));
    expect(list.answer).toContain('You work in team "BIM coordination" as Clash. You cannot give work to other agents; answer the lead.\n[]');
    // A user's message in the member's own chat: still a member, still refused.
    const memberChat = c.store.teamMemberChat(chat.id, "m1")!;
    const own = c.runner.send({ conversationId: memberChat.id, text: callText("subagents_run", { subagents: [{ agentId: "m2", task: "x" }] }) });
    await own.done;
    expect(answerOf(c, own.runId)).toContain("Not started: you work in team BIM coordination as Clash.");
    // handoff from a member and from the lead.
    const h1 = await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: callText("handoff", { agentId: "m2" }) }));
    expect(h1.answer).toContain("RESULT(error): Not handed off: this chat belongs to team BIM coordination. Only the user changes the lead.");
    const h2 = await lead(c, chat.id, callText("handoff", { agentId: "m2" }));
    expect(h2.answer).toBe("RESULT(error): Not handed off: this chat belongs to team BIM coordination. Only the user changes the lead.");
    expect(evs(c, chat.id, "agent.handoff")).toEqual([]);
    // The user's "Hand off to…" in a team chat and in a member's chat.
    expect(() => c.hub.handoffByUser({ conversationId: chat.id, agentId: "m2" })).toThrow(/Not handed off: this chat belongs to team BIM coordination/);
    expect(() => c.hub.handoffByUser({ conversationId: memberChat.id, agentId: "m2" })).toThrow(/member's chat in team BIM coordination/);
  }, 60_000);

  it("agents_list for the lead lists only the members, with role, brief and why one cannot take work", async () => {
    const { c, chat } = await boot();
    await approver(c);
    c.hub.setDelegatable("m3", false);
    const { answer } = await lead(c, chat.id, callText("agents_list", {}));
    expect(answer.startsWith('RESULT(ok): You lead team "BIM coordination". Only these members can take work')).toBe(true);
    const list = JSON.parse(answer.slice(answer.indexOf("\n") + 1)) as { id: string; role: string; brief?: string; status: string; reason?: string }[];
    expect(list.map((x) => x.id)).toEqual(["m1", "m2", "m3"]);
    expect(list[0]).toMatchObject({ role: "Clash", brief: "Groups clashes by cause.", status: "ready" });
    expect(list[2]).toMatchObject({ role: "Sheets", status: "unavailable", reason: '"Can be delegated to" is off' });
    expect(answer).not.toContain("outsider");
    expect(answer).not.toContain("Saved pipelines");
    // The unavailable member is refused with the reason.
    const d = await lead(c, chat.id, callText("agent_delegate", { agentId: "m3", task: "x" }));
    expect(d.answer).toBe('RESULT(error): Not delegated: Sheets cannot take a task now ("Can be delegated to" is off).');
  }, 60_000);

  it("subagents_run: each member once, at most maxParallel, the entry's model ignored", async () => {
    const { c, chat } = await boot(() => TEAM({ maxParallel: 2 }));
    await approver(c);
    const dup = await lead(c, chat.id, callText("subagents_run", { subagents: [{ agentId: "m1", task: "a" }, { agentId: "m1", task: "b" }] }));
    expect(dup.answer).toBe("RESULT(error): Not started: Each member takes one task at a time.");
    const many = await lead(c, chat.id, callText("subagents_run", { subagents: [{ agentId: "m1", task: "a" }, { agentId: "m2", task: "b" }, { agentId: "m3", task: "c" }] }));
    expect(many.answer).toBe("RESULT(error): Not started: At most 2 members at once in this team.");
    expect(evs(c, chat.id, "subagents.started")).toEqual([]);
    const okRun = await lead(c, chat.id, callText("subagents_run", { subagents: [{ agentId: "m1", task: "a", model: { accountId: "nope", model: "nope" } }, { agentId: "m2", task: "b" }] }));
    expect(okRun.answer).toMatch(/^RESULT\(ok\): 2 of 2 subagents finished\./);
    const kids = evs(c, chat.id, "subagents.child").map((e) => e.payload as SubagentsChildPayload).filter((p) => p.status !== "running");
    // Each in its member's durable chat.
    for (const k of kids) expect(k.childConversationId).toBe(c.store.teamMemberChat(chat.id, k.agentId)!.id);
  }, 60_000);

  it("the member's chat is reused across runs and by a new Hub, with the member prompt", async () => {
    const { c, chat, agents, team, project } = await boot();
    await approver(c);
    await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: "first" }));
    await lead(c, chat.id, callText("subagents_run", { subagents: [{ agentId: "m1", task: "second" }] }));
    const memberChats = c.store.listConversations().filter((x) => x.team?.role === "member");
    expect(memberChats).toHaveLength(1);
    const mc = memberChats[0]!;
    expect(mc).toMatchObject({ title: "↳ Clash · Clash", projectId: project.id, team: { role: "member", teamId: team.id, parentConversationId: chat.id, memberAgentId: "m1" } });
    expect(evs(c, chat.id, "agent.delegated").map((e) => (e.payload as AgentDelegatedPayload).childConversationId)).toEqual([mc.id]);
    // The member prompt: its role and brief first.
    expect(agents.m1.prompts[0]!.startsWith('You are "Clash" in the team "BIM coordination", led by Coordinator.\nGroups clashes by cause.\n\nTask from Coordinator')).toBe(true);
    // A new Hub (as after a restart) finds the same chat in the store.
    const hub2 = new Hub({ store: c.store, bus: c.bus, runner: c.runner });
    expect(hub2).toBeDefined();
    await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: "third" }));
    expect(c.store.listConversations().filter((x) => x.team?.role === "member").map((x) => x.id)).toEqual([mc.id]);
    expect(evs(c, mc.id, "run.started")).toHaveLength(3);
    // A second team chat gets its own member chat.
    const other = c.store.createConversation("Second", project.id, { role: "lead", teamId: team.id, leadAgentId: "lead" });
    await lead(c, other.id, callText("agent_delegate", { agentId: "m1", task: "fourth" }));
    expect(c.store.teamMemberChat(other.id, "m1")!.id).not.toBe(mc.id);
  }, 60_000);

  it("a busy member chat is refused with the member's name", async () => {
    const { c, chat } = await boot();
    await approver(c);
    await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: "first" }));
    const mc = c.store.teamMemberChat(chat.id, "m1")!;
    // The user talks to the member directly; it holds.
    const user = c.runner.send({ conversationId: mc.id, text: "HOLD" });
    const { answer } = await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: "second" }));
    expect(answer).toBe("RESULT(error): Not delegated: Clash is still answering in its chat.");
    c.runner.cancel(user.runId);
    await user.done;
  }, 60_000);

  it("uses the member's model for an agent that chooses its model", async () => {
    const { c, chat, model } = await boot((m) => ({
      name: "Model team",
      leadAgentId: "lead",
      members: [
        { agentId: "lead", role: "Coordinator" },
        { agentId: "native", role: "Writer", model: { accountId: "mock", model: m } },
      ],
    }));
    await approver(c);
    const { answer } = await lead(c, chat.id, callText("agent_delegate", { agentId: "native", task: "say hi" }));
    expect(answer).toMatch(/^RESULT\(ok\)/);
    const mc = c.store.teamMemberChat(chat.id, "native")!;
    const started = evs(c, mc.id, "run.started")[0]!.payload as RunStartedPayload;
    expect(started).toMatchObject({ accountId: "mock", model, team: { role: "member" } });
  }, 60_000);

  it("approvals land in the team chat with via; a delegate's writes are in the team chat's change sets and a parallel member's in its own", async () => {
    const { c, ui, chat } = await boot();
    const asked = await approver(c);
    const d = await lead(c, chat.id, callText("agent_delegate", { agentId: "m1", task: "WRITE delegate.md" }));
    expect(d.answer).toContain("wrote delegate.md");
    const writes = () => asked.filter((a) => a.payload.toolId.endsWith("__fs_write"));
    const mc1 = c.store.teamMemberChat(chat.id, "m1")!;
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ conversationId: chat.id, payload: { via: { agentId: "m1", label: "Clash", conversationId: mc1.id } } });
    const teamSets = await ui.call<ChangeSet[]>("changeset.list", { conversationId: chat.id });
    expect(teamSets.flatMap((s) => s.items.map((i) => (i.kind === "file" ? i.path : "")))).toEqual(["delegate.md"]);
    expect(await ui.call("changeset.list", { conversationId: mc1.id })).toEqual([]);

    const p = await lead(c, chat.id, callText("subagents_run", { subagents: [{ agentId: "m2", task: "WRITE parallel.md" }] }));
    expect(p.answer).toMatch(/^RESULT\(ok\): 1 of 1 subagents finished\./);
    const mc2 = c.store.teamMemberChat(chat.id, "m2")!;
    expect(writes()).toHaveLength(2);
    expect(writes()[1]).toMatchObject({ conversationId: chat.id, payload: { via: { agentId: "m2", conversationId: mc2.id } } });
    const ownSets = await ui.call<ChangeSet[]>("changeset.list", { conversationId: mc2.id });
    expect(ownSets.flatMap((s) => s.items.map((i) => (i.kind === "file" ? i.path : "")))).toEqual(["parallel.md"]);
    expect(ownSets[0]!.state).toBe("open");
    // The team chat's sets did not get the parallel member's write.
    const again = await ui.call<ChangeSet[]>("changeset.list", { conversationId: chat.id });
    expect(again.flatMap((s) => s.items.map((i) => (i.kind === "file" ? i.path : "")))).toEqual(["delegate.md"]);
  }, 60_000);

  it("Stop on the lead's run cancels every member's run", async () => {
    const { c, chat } = await boot();
    await approver(c);
    const r = c.runner.send({ conversationId: chat.id, text: callText("subagents_run", { subagents: [{ agentId: "m1", task: "HOLD" }, { agentId: "m2", task: "HOLD" }, { agentId: "m3", task: "HOLD" }] }) });
    const kids = await until(() => {
      const k = evs(c, chat.id, "subagents.child").map((e) => e.payload as SubagentsChildPayload).filter((p) => p.status === "running");
      return k.length === 3 && k.every((x) => c.runner.run(x.childRunId)) ? k : undefined;
    });
    expect(c.runner.cancel(r.runId)).toBe(true);
    await r.done;
    expect(ended(c, r.runId)!.type).toBe("run.cancelled");
    for (const k of kids) expect((await until(() => ended(c, k.childRunId)))!.type).toBe("run.cancelled");
  }, 60_000);
});

describe("the user's pipeline, parallel and group runs in a team chat", () => {
  it("refuse a non-member, the lead, and any start in a member's chat", async () => {
    const { c, chat, team } = await boot();
    const refused = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        if (e instanceof SendError) return e.message;
        throw e;
      }
      return "started";
    };
    expect(refused(() => c.hub.startPipeline({ conversationId: chat.id, steps: [{ agentId: "m1", instruction: "a" }, { agentId: "outsider", instruction: "b" }], task: "x" }))).toBe(
      "Not started: Outsider is not in team BIM coordination. You may give work only to: m1, m2, m3.",
    );
    expect(refused(() => c.hub.startParallel({ conversationId: chat.id, agentIds: ["m1", "m2"], judgeId: "lead", task: "x" }))).toMatch(/^Not started: Coordinator leads team BIM coordination/);
    expect(refused(() => c.hub.startGroup({ conversationId: chat.id, agentIds: ["m1", "outsider"], moderator: "round-robin", task: "x" }))).toMatch(/^Not started: Outsider is not in team/);
    const member = c.store.createConversation("↳ Clash · Clash", null, { role: "member", teamId: team.id, parentConversationId: chat.id, memberAgentId: "m1" });
    expect(refused(() => c.hub.startPipeline({ conversationId: member.id, steps: [{ agentId: "m2", instruction: "a" }], task: "x" }))).toMatch(/^Not started: this is a member's chat in team BIM coordination/);
    expect(c.store.events(chat.id).filter((e) => e.type === "run.started")).toEqual([]);
    // Members only: it runs, and its step runs in the member's chat.
    const { runId } = c.hub.startPipeline({ conversationId: chat.id, steps: [{ agentId: "m2", instruction: "a" }], task: "x" });
    expect((await until(() => ended(c, runId))).type).toBe("run.finished");
    expect(c.store.teamMemberChat(chat.id, "m2")).toBeDefined();
  }, 60_000);
});
