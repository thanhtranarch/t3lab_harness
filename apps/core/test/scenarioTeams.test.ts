/**
 * Agent teams end to end (roadmap/n-agent-teams-plan.md N03d), on the offline mock provider only (no
 * keys, no network, the model id from the mock's own list): the BIM coordination template makes the
 * presets and the team → a team chat → the lead gives work to two members at once (subagents_run)
 * and then to one (agent_delegate) whose write asks first → the user answers the approval → the
 * lead changes → a "Plan with a team" chat proposes a two-step plan with plan_propose → accept →
 * the driver runs both steps in the plan's team chat → the plan is done. The events along the way
 * (team.*, run.*, planner.*), the statuses (teamChat.status, planner.*, inbox.list) and the final
 * states are checked over the socket, as the desktop sees them.
 */
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentDelegatedPayload,
  AgentPreset,
  AgentTeamInfo,
  BusEvent,
  Conversation,
  InboxList,
  PermissionRequestedPayload,
  PlannerAcceptedPayload,
  PlannerProposedPayload,
  PlannerSession,
  PlannerStatePayload,
  PlannerStepPayload,
  RunStartedPayload,
  ServerMessage,
  SubagentsChildPayload,
  TeamAttachedPayload,
  TeamChatStatus,
  TeamLeadChangedPayload,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | false, ms = 30_000): Promise<T> {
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
    if ("error" in m) throw Object.assign(new Error(`${m.error.code}: ${m.error.message}`), { code: m.error.code });
    return (m as { result: T }).result;
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  /** Pushed messages of a kind ("approval", "inbox", "team" …) whose event has this type. */
  const pushed = (kind: string, type?: string) => inbox.filter((m) => "type" in m && m.type === kind && (!type || (m as { event?: BusEvent }).event?.type === type)) as unknown as { event: BusEvent }[];
  return { ws, call, open, inbox, pushed };
}

const CLASH = "preset-team-bim-clash";
const NAMING = "preset-team-bim-naming";
const LEAD = "preset-team-bim-coordinator";

const types = (c: Core, conv: string) => c.store.events(conv).map((e) => e.type);
const ofType = <P>(c: Core, conv: string, type: string) => c.store.events(conv, 0, [type]).map((e) => e.payload as P);
const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
/** The run's end once nothing runs in the chat any more. */
const settled = (c: Core, conv: string, runId: string) => until(() => !c.runner.busy(conv) && ended(c, runId));

describe("agent teams scenario (N03d)", () => {
  it("template → team chat → work for two members → an approval → change lead → plan of two steps → done", async () => {
    const providers = new ProviderRegistry();
    const mock = new MockAdapter();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, mock);
    // The model id from the provider's own list (never hard-coded).
    const model = (await mock.listModels())[0]!.id;
    const tools = new ToolHost();
    tools.add(new FilesServer());
    // Chats in Ask, so the member's write asks (Ask is an IT policy cap now; a user picks Accept edits or Auto).
    core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, hubTools: true, hubRelay: null, policy: { maxMode: "ask" } });
    const c = core;
    const ui = connect(c.port);
    await ui.open;
    await ui.call("approvals.subscribe");
    await ui.call("inbox.list");
    const root = mkdtempSync(join(tmpdir(), "t3-scenario-"));
    const project = await ui.call<{ id: string }>("project.create", { name: "Riverside", rootFolder: root });

    /* 1. The team from the BIM coordination template: five presets on the picked model, the team. */
    const made = await ui.call<{ team: AgentTeamInfo; presets: AgentPreset[] }>("agentTeams.fromTemplate", { templateId: "bim-coordination", accountId: "mock", model });
    const team = made.team;
    expect(made.presets.map((p) => [p.id, p.accountId, p.model])).toEqual([LEAD, CLASH, NAMING, "preset-team-bim-schedule-qa", "preset-team-bim-spec-reader"].map((id) => [id, "mock", model]));
    expect(team).toMatchObject({ id: "team-bim-coordination", name: "BIM coordination", origin: "template", leadAgentId: LEAD, usable: true });
    expect(team.members.map((m) => [m.agentId, m.isLead, m.ready])).toEqual([[LEAD, true, true], [CLASH, false, true], [NAMING, false, true], ["preset-team-bim-schedule-qa", false, true], ["preset-team-bim-spec-reader", false, true]]);
    expect((await ui.call<AgentTeamInfo[]>("agentTeams.list")).map((t) => t.id)).toEqual([team.id]);

    /* 2. A team chat. */
    const chat = await ui.call<Conversation>("conversation.create", { teamId: team.id, projectId: project.id, title: "Level 2 coordination" });
    expect(chat.team).toEqual({ role: "lead", teamId: team.id, leadAgentId: LEAD });
    expect(ofType<TeamAttachedPayload>(c, chat.id, "team.attached")).toEqual([expect.objectContaining({ teamId: team.id, teamName: "BIM coordination", leadAgentId: LEAD, by: "user" })]);
    const status0 = await ui.call<TeamChatStatus[]>("teamChat.status", { conversationId: chat.id });
    expect(status0).toEqual([expect.objectContaining({ conversationId: chat.id, title: "Level 2 coordination", projectId: project.id, teamId: team.id, leadAgentId: LEAD, state: "idle", waiting: 0 })]);

    /* 3. The lead gives work to two members at once. */
    const r1 = await ui.call<{ runId: string }>("chat.send", { conversationId: chat.id, text: `open ${CLASH}, ${NAMING} as subagents: check the level 2 model` });
    expect((await settled(c, chat.id, r1.runId)).type).toBe("run.finished");
    const started1 = c.store.runEvents(r1.runId).find((e) => e.type === "run.started")!.payload as RunStartedPayload;
    expect(started1).toMatchObject({ agentId: LEAD, accountId: "mock", model, team: { teamId: team.id, role: "lead", leadAgentId: LEAD } });
    const children = ofType<SubagentsChildPayload>(c, chat.id, "subagents.child").filter((p) => p.status === "finished");
    expect(children.map((p) => p.agentId).sort()).toEqual([CLASH, NAMING]);
    // Each member works in its own member chat of this team chat.
    for (const p of children) expect(c.store.getConversation(p.childConversationId)!.team).toMatchObject({ role: "member", teamId: team.id, parentConversationId: chat.id, memberAgentId: p.agentId });
    expect(ofType(c, chat.id, "subagents.finished")).toEqual([expect.objectContaining({ status: "finished", finished: 2, failed: 0 })]);

    /* 4. The lead gives Naming a write; with writes not staged it asks first, in the team chat. */
    await ui.call("changeset.setSettings", { settings: { stageWrites: false } });
    const r2 = await ui.call<{ runId: string }>("chat.send", { conversationId: chat.id, text: `ask ${NAMING} to write a note with the view renames` });
    const asked = (await until(() => ui.pushed("approval", "permission.requested")[0])).event as BusEvent<PermissionRequestedPayload>;
    expect(asked.conversationId).toBe(chat.id);
    expect(asked.payload).toMatchObject({ toolId: "files__write", args: { path: "notes/mock-note.txt" }, via: { agentId: NAMING } });
    const delegated = ofType<AgentDelegatedPayload>(c, chat.id, "agent.delegated");
    expect(delegated).toEqual([expect.objectContaining({ agentId: NAMING, task: "write a note with the view renames", childConversationId: children.find((p) => p.agentId === NAMING)!.childConversationId })]);
    // The waiting approval shows on the team chat's status and in approvals.subscribe.
    expect((await ui.call<TeamChatStatus[]>("teamChat.status", { conversationId: chat.id }))[0]).toMatchObject({ state: "waiting_user", waiting: 1 });
    expect((await ui.call<{ pending: BusEvent[] }>("approvals.subscribe")).pending.map((e) => e.id)).toEqual([asked.id]);
    expect(await ui.call("permission.respond", { requestId: asked.payload.requestId, decision: "allow_once" })).toEqual({ ok: true });
    expect((await settled(c, chat.id, r2.runId)).type).toBe("run.finished");
    expect(ofType(c, chat.id, "permission.resolved")).toEqual([expect.objectContaining({ requestId: asked.payload.requestId })]);
    expect(existsSync(join(root, "notes", "mock-note.txt"))).toBe(true);
    expect((await ui.call<{ pending: BusEvent[] }>("approvals.subscribe")).pending).toEqual([]);
    expect((await ui.call<TeamChatStatus[]>("teamChat.status", { conversationId: chat.id }))[0]).toMatchObject({ state: "idle", waiting: 0 });

    /* 5. Change the lead: Clash leads; the next message goes to Clash with the summary. */
    const swap = await ui.call<{ conversation: Conversation; handoffTokens: number }>("teamChat.setLead", { conversationId: chat.id, agentId: CLASH, note: "Clash leads the next round." });
    expect(swap.conversation.team).toEqual({ role: "lead", teamId: team.id, leadAgentId: CLASH });
    const changed = ofType<TeamLeadChangedPayload>(c, chat.id, "team.lead_changed");
    expect(changed).toEqual([expect.objectContaining({ teamId: team.id, fromAgentId: LEAD, fromLabel: "Coordinator", toAgentId: CLASH, toLabel: "Clash", note: "Clash leads the next round.", tokens: swap.handoffTokens })]);
    expect(changed[0]!.summary).toContain("check the level 2 model");
    const r3 = await ui.call<{ runId: string }>("chat.send", { conversationId: chat.id, text: "Which clash group is the largest?" });
    expect((await settled(c, chat.id, r3.runId)).type).toBe("run.finished");
    expect(c.store.runEvents(r3.runId).find((e) => e.type === "run.started")!.payload).toMatchObject({ agentId: CLASH, team: { role: "lead", leadAgentId: CLASH } });
    expect((await ui.call<TeamChatStatus[]>("teamChat.status", { conversationId: chat.id }))[0]).toMatchObject({ leadAgentId: CLASH, state: "idle", members: expect.arrayContaining([expect.objectContaining({ agentId: CLASH, isLead: true })]) });

    /* 6. Plan with a team: the planner proposes two steps with plan_propose. */
    const start = await ui.call<{ session: PlannerSession; conversation: Conversation }>("planner.start", { projectId: project.id, teamId: team.id });
    const planChat = start.conversation.id;
    expect(start.session).toMatchObject({ state: "drafting", revision: 0, conversationId: planChat, projectId: project.id });
    const r4 = await ui.call<{ runId: string }>("chat.send", { conversationId: planChat, text: `propose a plan for team ${team.id}: Level 2 check: Group the clashes; Report the renames`, accountId: "mock", model });
    expect((await settled(c, planChat, r4.runId)).type).toBe("run.finished");
    expect(c.store.runEvents(r4.runId).find((e) => e.type === "run.started")!.payload).toMatchObject({ planner: { sessionId: start.session.id } });
    const proposed = ofType<PlannerProposedPayload>(c, planChat, "planner.proposed");
    expect(proposed).toEqual([
      {
        sessionId: start.session.id,
        revision: 1,
        title: "Level 2 check",
        steps: [{ id: "s1", title: "Group the clashes" }, { id: "s2", title: "Report the renames" }],
        team: { kind: "existing", teamId: team.id, teamName: "BIM coordination" },
        artifactId: expect.any(String),
        artifactVersion: 1,
      },
    ]);
    expect(await ui.call<PlannerSession>("planner.get", { conversationId: planChat })).toMatchObject({ id: start.session.id, state: "proposed", revision: 1, title: "Level 2 check" });
    expect((await ui.call<{ plans: BusEvent[] }>("approvals.subscribe")).plans.map((e) => e.type)).toEqual(["planner.proposed"]);
    expect((await ui.call<InboxList>("inbox.list")).plans).toEqual([expect.objectContaining({ kind: "proposed", sessionId: start.session.id, total: 2, done: 0 })]);

    /* 7. Accept: the plan's own team chat; the driver runs both steps with the team's lead. */
    const acc = await ui.call<{ session: PlannerSession; teamConversation: Conversation }>("planner.accept", { sessionId: start.session.id, revision: 1, team: { kind: "existing", teamId: team.id } });
    const stepChat = acc.teamConversation.id;
    expect(acc.teamConversation).toMatchObject({ title: "Team · Level 2 check", projectId: project.id, team: { role: "lead", teamId: team.id, leadAgentId: LEAD } });
    const done = await until(() => (c.planner!.get(start.session.id)!.state === "done" && !c.runner.busy(stepChat) ? c.planner!.get(start.session.id)! : undefined));
    expect(done).toMatchObject({ state: "done", revision: 1, mode: "auto", teamConversationId: stepChat });
    expect(done.steps.map((s) => [s.id, s.state])).toEqual([["s1", "done"], ["s2", "done"]]);
    for (const s of done.steps) expect(s.summary).toBeTruthy();
    expect(done.spentTokens).toBeGreaterThan(0);

    // The planner chat's events: proposed, accepted, the state and each step's start and end.
    const plannerTypes = types(c, planChat).filter((t) => t.startsWith("planner."));
    expect(plannerTypes[0]).toBe("planner.proposed");
    expect(plannerTypes[1]).toBe("planner.accepted");
    expect(ofType<PlannerAcceptedPayload>(c, planChat, "planner.accepted")).toEqual([{ sessionId: start.session.id, revision: 1, teamId: team.id, teamName: "BIM coordination", teamConversationId: stepChat, mode: "auto" }]);
    expect(ofType<PlannerStepPayload>(c, planChat, "planner.step").map((p) => [p.stepId, p.state])).toEqual([["s1", "running"], ["s1", "done"], ["s2", "running"], ["s2", "done"]]);
    const states = ofType<PlannerStatePayload>(c, planChat, "planner.state");
    expect(states.map((p) => [p.state, p.done])).toEqual([["starting", 0], ["running", 0], ["done", 2]]);
    expect(states.at(-1)).toEqual({ sessionId: start.session.id, state: "done", done: 2, total: 2 });
    // The plan's team chat: the team attached by the planner, then one lead run per step.
    expect(ofType<TeamAttachedPayload>(c, stepChat, "team.attached")).toEqual([expect.objectContaining({ teamId: team.id, by: "planner" })]);
    const stepRuns = ofType<RunStartedPayload>(c, stepChat, "run.started");
    expect(stepRuns.map((p) => [p.agentId, p.planner?.stepId])).toEqual([[LEAD, "s1"], [LEAD, "s2"]]);
    expect(types(c, stepChat).filter((t) => t.startsWith("run.") && t !== "run.started")).toEqual(["run.finished", "run.finished"]);
    expect(done.steps.map((s) => s.runId)).toEqual(c.store.events(stepChat, 0, ["run.started"]).map((e) => e.runId));

    /* 8. The final statuses. */
    expect(await ui.call<PlannerSession[]>("planner.list", { active: true })).toEqual([]);
    expect((await ui.call<PlannerSession[]>("planner.list", { active: false })).map((s) => [s.id, s.state])).toEqual([[start.session.id, "done"]]);
    const statuses = await ui.call<TeamChatStatus[]>("teamChat.status", { projectId: project.id });
    expect(statuses.map((s) => [s.conversationId, s.leadAgentId, s.state, s.waiting])).toEqual([
      [stepChat, LEAD, "idle", 0],
      [chat.id, CLASH, "idle", 0],
    ]);
    expect(statuses[0]!.plannerSessionId).toBe(start.session.id);
    const inbox = await ui.call<InboxList>("inbox.list");
    expect(inbox.plans).toEqual([expect.objectContaining({ id: `${start.session.id}:done:1`, kind: "done", sessionId: start.session.id, title: "Level 2 check", done: 2, total: 2 })]);
    expect((await ui.call<{ plans: BusEvent[] }>("approvals.subscribe")).plans).toEqual([]);
    // The desktop was told: team pushes, planner events in the inbox stream.
    expect(ui.pushed("team").length).toBeGreaterThan(0);
    expect(ui.pushed("inbox", "planner.state").length).toBeGreaterThan(0);
    ui.ws.close();
  }, 120_000);
});
