/**
 * teamChat.* and the team chat entry points (roadmap/n-agent-teams-plan.md N02c, NP.1.1, NP.2.2,
 * NP.2.4): attach, detach and setLead rules and events; a lead change writes the summary and closes
 * the old lead's session, starts no run, and the summary goes in front of the new lead's first
 * message; "auto" in a team chat goes to the lead; `memberId`; conversation.create with a team; the
 * `@` picker's agents and teams; the IT policy.
 */
import type { AgentDescriptor, AgentTeamInfo, BusEvent, ItPolicy, MessageCreatedPayload, ServerMessage, TeamLeadChangedPayload } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentRegistry, type AgentPrompt, type AgentRuntime, type AgentSession, type TurnContext } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";

class FakeAgent implements AgentRuntime {
  prompts: AgentPrompt[] = [];
  closed = 0;
  descriptor: AgentDescriptor;
  hold: Promise<void> | undefined;
  constructor(d: Partial<AgentDescriptor> & { id: string }) {
    this.descriptor = { name: d.id, kind: "acp", caps: { choosesModel: false, tools: true, images: false, reasoning: false }, status: "ready", ...d };
  }
  async start(): Promise<AgentSession> {
    return {
      prompt: async (input: AgentPrompt, ctx: TurnContext) => {
        this.prompts.push(input);
        await this.hold;
        const me = { kind: "agent" as const, id: this.descriptor.id, label: this.descriptor.name };
        ctx.emit<MessageCreatedPayload>({ type: "message.created", from: me, causedBy: ctx.startedId, payload: { messageId: `m_${ctx.runId}`, role: "assistant", text: "done" } });
        return { finishReason: "stop", inputTokens: 1, outputTokens: 1 };
      },
      close: async () => {
        this.closed++;
      },
    };
  }
}

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | false, ms = 10_000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const v = f();
    if (v) return v;
    await sleep(10);
  }
  throw new Error("timed out waiting");
}

function connect(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=ui-token`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async <T = unknown>(method: string, params: unknown = {}): Promise<T> => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    const m = await until(() => inbox.find((x) => "id" in x && x.id === id));
    if ("error" in m) throw Object.assign(new Error(m.error.message), { code: m.error.code });
    return (m as { result: T }).result;
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

async function boot(policy?: ItPolicy) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const lead = new FakeAgent({ id: "lead", name: "Coordinator" });
  const m1 = new FakeAgent({ id: "m1", name: "Clash" });
  const m2 = new FakeAgent({ id: "m2", name: "Naming" });
  const off = new FakeAgent({ id: "off", name: "Offline", status: "unavailable", detail: "Not installed" });
  const agents = new AgentRegistry().add(lead).add(m1).add(m2).add(off);
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents, hubRelay: null, ...(policy ? { policy } : {}) });
  const ui = connect(core.port);
  await ui.open;
  const team = await ui.call<AgentTeamInfo>("agentTeams.save", { team: { name: "BIM", leadAgentId: "lead", members: [{ agentId: "lead", role: "Coordinator" }, { agentId: "m1", role: "Clash" }, { agentId: "m2", role: "Naming" }, { agentId: "off", role: "QA" }] } });
  return { c: core, ui, team, lead, m1, m2 };
}

const types = (c: Core, id: string, t: string) => c.store.events(id, 0, [t]);
const finished = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");

describe("teamChat.attach", () => {
  it("makes a chat a team chat, writes team.attached, and refuses the other cases", async () => {
    const { c, ui, team } = await boot();
    const conv = await ui.call<{ id: string; team?: unknown }>("conversation.create", {});
    const out = await ui.call<{ team?: unknown }>("teamChat.attach", { conversationId: conv.id, teamId: team.id });
    expect(out.team).toEqual({ role: "lead", teamId: team.id, leadAgentId: "lead" });
    const ev = types(c, conv.id, "team.attached");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({ teamId: team.id, teamName: "BIM", leadAgentId: "lead", by: "user", members: expect.arrayContaining([{ agentId: "m1", name: "Clash", role: "Clash" }]) });
    // conversation.list shows it.
    expect((await ui.call<{ id: string; team?: unknown }[]>("conversation.list")).find((x) => x.id === conv.id)?.team).toMatchObject({ role: "lead" });

    await expect(ui.call("teamChat.attach", { conversationId: conv.id, teamId: team.id })).rejects.toMatchObject({ code: "bad_request", message: "This chat already belongs to a team." });
    const other = await ui.call<{ id: string }>("conversation.create", {});
    await expect(ui.call("teamChat.attach", { conversationId: other.id, teamId: "team-nope" })).rejects.toMatchObject({ code: "not_found", message: "Team not found" });
    await expect(ui.call("teamChat.attach", { conversationId: "conv_nope", teamId: team.id })).rejects.toMatchObject({ code: "not_found" });
    // A member's chat cannot get a team.
    const member = c.store.createConversation("m", null, { role: "member", teamId: team.id, parentConversationId: conv.id, memberAgentId: "m1" });
    await expect(ui.call("teamChat.attach", { conversationId: member.id, teamId: team.id })).rejects.toMatchObject({ code: "bad_request", message: "A member's chat or a planning chat cannot get a team." });
  });

  it("refuses a busy chat and a team whose lead is not available; the same clientRequestId gives the first answer", async () => {
    const { c, ui, team, m1 } = await boot();
    const busy = await ui.call<{ id: string }>("conversation.create", {});
    let release!: () => void;
    m1.hold = new Promise((r) => (release = r));
    const s = await ui.call<{ runId: string }>("chat.send", { conversationId: busy.id, agentId: "m1", text: "hi" });
    await until(() => m1.prompts.length);
    await expect(ui.call("teamChat.attach", { conversationId: busy.id, teamId: team.id })).rejects.toMatchObject({ code: "bad_request", message: "Something is still running in this chat. Wait for it or press Stop first." });
    release();
    await until(() => finished(c, s.runId));

    const bad = await ui.call<AgentTeamInfo>("agentTeams.save", { team: { name: "Off lead", leadAgentId: "off", members: [{ agentId: "off", role: "Lead" }, { agentId: "m1", role: "Clash" }] } });
    const conv = await ui.call<{ id: string }>("conversation.create", {});
    await expect(ui.call("teamChat.attach", { conversationId: conv.id, teamId: bad.id })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/^Off lead cannot run: its lead Offline is not available \(Not installed\)/) });
    await expect(ui.call("conversation.create", { teamId: bad.id })).rejects.toMatchObject({ code: "bad_request" });

    const a = await ui.call("teamChat.attach", { conversationId: conv.id, teamId: team.id, clientRequestId: "request-1" });
    const b = await ui.call("teamChat.attach", { conversationId: conv.id, teamId: team.id, clientRequestId: "request-1" });
    expect(b).toEqual(a);
    expect(types(c, conv.id, "team.attached")).toHaveLength(1);
  });

  it("conversation.create with teamId makes the team chat and its event; an unknown team makes no chat", async () => {
    const { c, ui, team } = await boot();
    const conv = await ui.call<{ id: string; team?: unknown }>("conversation.create", { teamId: team.id, title: "Team chat" });
    expect(conv.team).toMatchObject({ role: "lead", teamId: team.id, leadAgentId: "lead" });
    expect(types(c, conv.id, "team.attached")).toHaveLength(1);
    const before = (await ui.call<unknown[]>("conversation.list")).length;
    await expect(ui.call("conversation.create", { teamId: "team-nope" })).rejects.toMatchObject({ code: "not_found", message: "Team not found" });
    expect((await ui.call<unknown[]>("conversation.list")).length).toBe(before);
  });
});

describe("teamChat.detach", () => {
  it("takes the chat out of its team and writes team.detached; other chats are refused", async () => {
    const { c, ui, team } = await boot();
    const conv = await ui.call<{ id: string }>("conversation.create", { teamId: team.id });
    const out = await ui.call<{ team?: unknown }>("teamChat.detach", { conversationId: conv.id });
    expect(out.team).toBeUndefined();
    expect(types(c, conv.id, "team.detached")[0]!.payload).toEqual({ teamId: team.id, teamName: "BIM" });
    expect(c.store.getConversation(conv.id)!.team).toBeUndefined();
    const member = c.store.createConversation("m", null, { role: "member", teamId: team.id, parentConversationId: conv.id, memberAgentId: "m1" });
    await expect(ui.call("teamChat.detach", { conversationId: member.id })).rejects.toMatchObject({ code: "bad_request", message: "Only the team's own chat can leave its team." });
    await expect(ui.call("teamChat.detach", { conversationId: "conv_nope" })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("teamChat.setLead", () => {
  it("rules: member, not already lead, available, not busy", async () => {
    const { c, ui, team, lead } = await boot();
    const conv = await ui.call<{ id: string }>("conversation.create", { teamId: team.id });
    await expect(ui.call("teamChat.setLead", { conversationId: conv.id, agentId: "nobody" })).rejects.toMatchObject({ code: "bad_request", message: "nobody is not in team BIM." });
    await expect(ui.call("teamChat.setLead", { conversationId: conv.id, agentId: "lead" })).rejects.toMatchObject({ code: "bad_request", message: "Coordinator already leads this chat." });
    await expect(ui.call("teamChat.setLead", { conversationId: conv.id, agentId: "off" })).rejects.toMatchObject({ code: "bad_request", message: "Offline is not available: Not installed" });
    const plain = await ui.call<{ id: string }>("conversation.create", {});
    await expect(ui.call("teamChat.setLead", { conversationId: plain.id, agentId: "m1" })).rejects.toMatchObject({ code: "bad_request", message: "This chat does not belong to a team." });
    let release!: () => void;
    lead.hold = new Promise((r) => (release = r));
    const s = await ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, text: "go", accountId: "mock", model: "mock-echo" });
    await until(() => lead.prompts.length);
    await expect(ui.call("teamChat.setLead", { conversationId: conv.id, agentId: "m1" })).rejects.toMatchObject({ code: "bad_request", message: "Something is still running in this chat. Wait for it or press Stop first." });
    release();
    await until(() => finished(c, s.runId));
  });

  it("writes the summary, sets the lead, closes the old session, starts no run; the new lead's first run gets the summary once", async () => {
    const { c, ui, team, lead, m1 } = await boot();
    const conv = await ui.call<{ id: string }>("conversation.create", { teamId: team.id });
    const first = await ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, text: "first question", accountId: "mock", model: "mock-echo" });
    await until(() => finished(c, first.runId));
    expect(lead.closed).toBe(0);
    const runsBefore = types(c, conv.id, "run.started").length;
    const r = await ui.call<{ conversation: { team?: { leadAgentId: string } }; handoffTokens: number }>("teamChat.setLead", { conversationId: conv.id, agentId: "m1", note: "You take over", clientRequestId: "request-2" });
    expect(r.conversation.team).toMatchObject({ role: "lead", leadAgentId: "m1" });
    expect(r.handoffTokens).toBeGreaterThan(0);
    const ev = types(c, conv.id, "team.lead_changed");
    expect(ev).toHaveLength(1);
    const p = ev[0]!.payload as TeamLeadChangedPayload;
    expect(p).toMatchObject({ teamId: team.id, fromAgentId: "lead", fromLabel: "Coordinator", toAgentId: "m1", toLabel: "Clash", note: "You take over", tokens: r.handoffTokens });
    expect(p.summary).toContain("first question");
    // The old lead's session is closed; no run was started.
    await until(() => lead.closed === 1);
    expect(types(c, conv.id, "run.started")).toHaveLength(runsBefore);
    // The same key gives the first answer without a second event.
    expect(await ui.call("teamChat.setLead", { conversationId: conv.id, agentId: "m1", note: "You take over", clientRequestId: "request-2" })).toEqual(r);
    expect(types(c, conv.id, "team.lead_changed")).toHaveLength(1);
    // The team's default lead is not changed.
    expect((await ui.call<AgentTeamInfo[]>("agentTeams.list"))[0]!.leadAgentId).toBe("lead");

    // The old lead is an ordinary member now: it cannot be sent to; the new lead answers "auto" and gets the summary once.
    await expect(ui.call("chat.send", { conversationId: conv.id, agentId: "lead", text: "x", accountId: "mock", model: "mock-echo" })).rejects.toMatchObject({ message: expect.stringContaining("its lead Clash answers") });
    const s = await ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, agentId: "auto", text: "second", accountId: "mock", model: "mock-echo" });
    await until(() => finished(c, s.runId));
    expect(m1.prompts).toHaveLength(1);
    expect(m1.prompts[0]!.text).toContain("Handoff in T3Lab Harness");
    const s2 = await ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, text: "third", accountId: "mock", model: "mock-echo" });
    await until(() => finished(c, s2.runId));
    expect(m1.prompts[1]!.text).not.toContain("Handoff in T3Lab Harness");
  });
});

describe("chat.send in a team chat", () => {
  it("\"auto\" is not routed: the lead answers; memberId must be a member and names it in the lead's brief", async () => {
    const { c, ui, team, lead } = await boot();
    const conv = await ui.call<{ id: string }>("conversation.create", { teamId: team.id });
    const a = await ui.call<{ runId: string; route?: unknown }>("chat.send", { conversationId: conv.id, agentId: "auto", text: "hello", accountId: "mock", model: "mock-echo" });
    expect(a.route).toBeUndefined();
    await until(() => finished(c, a.runId));
    expect(lead.prompts).toHaveLength(1);
    expect(c.store.runEvents(a.runId).find((e) => e.type === "run.started")!.payload).toMatchObject({ agentId: "lead", team: { role: "lead", teamId: team.id } });

    await expect(ui.call("chat.send", { conversationId: conv.id, text: "x", memberId: "stranger", accountId: "mock", model: "mock-echo" })).rejects.toMatchObject({ code: "bad_request", message: "stranger is not in team BIM." });
    const b = await ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, text: "check clashes", memberId: "m1", accountId: "mock", model: "mock-echo" });
    await until(() => finished(c, b.runId));
    expect(lead.prompts[1]!.text).toContain("Clash");
    expect(JSON.stringify(lead.prompts[1])).toMatch(/addressed this message to Clash/);
  });
});

describe("composer.suggest kinds", () => {
  it("lists agents and teams when the kinds ask, files and knowledge otherwise left out", async () => {
    const { ui, team } = await boot();
    const project = await ui.call<{ id: string }>("project.create", { name: "P" });
    const only = await ui.call<{ kind: string; name: string; ready?: boolean; usable?: boolean; members?: number; leadName?: string }[]>("composer.suggest", { projectId: project.id, query: "", kinds: ["agent", "team"] });
    expect(only.filter((x) => x.kind === "agent").map((x) => x.name)).toEqual(expect.arrayContaining(["Coordinator", "Clash", "Offline"]));
    expect(only.find((x) => x.name === "Offline")).toMatchObject({ kind: "agent", ready: false });
    expect(only.find((x) => x.name === "Clash")).toMatchObject({ ready: true });
    expect(only.find((x) => x.kind === "team")).toMatchObject({ name: "BIM", leadName: "Coordinator", members: 4, usable: true, teamId: team.id });
    const q = await ui.call<{ kind: string; name: string }[]>("composer.suggest", { projectId: project.id, query: "clas", kinds: ["agent"] });
    expect(q.map((x) => x.name)).toEqual(["Clash"]);
    expect((await ui.call<{ kind: string }[]>("composer.suggest", { projectId: project.id, query: "bim", kinds: ["file"] })).length).toBe(0);
  });
});

describe("the IT policy", () => {
  it("agentTeams off: attach, setLead and a new team chat answer forbidden; detach and status still work", async () => {
    const { c, ui, team } = await boot();
    const conv = await ui.call<{ id: string }>("conversation.create", { teamId: team.id });
    c.policy.state.policy = { ...c.policy.state.policy, agentTeams: "off" } as ItPolicy;
    const plain = await ui.call<{ id: string }>("conversation.create", {});
    for (const [m, p] of [["teamChat.attach", { conversationId: plain.id, teamId: team.id }], ["teamChat.setLead", { conversationId: conv.id, agentId: "m1" }], ["conversation.create", { teamId: team.id }]] as const) {
      await expect(ui.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(await ui.call<unknown[]>("teamChat.status", { conversationId: conv.id })).toHaveLength(1);
    await ui.call("teamChat.detach", { conversationId: conv.id });
  });
});

void (null as unknown as BusEvent);
