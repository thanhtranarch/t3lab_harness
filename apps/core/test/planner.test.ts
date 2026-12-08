/**
 * "Plan with a team" core (roadmap/n-agent-teams-plan.md N03a, NP.2.8): the planner session's state
 * machine, the `planner.control` transition table (every allowed row and every refused action), the
 * driver that follows `Runner.onRunEnded`, step mode (and step mode forced for an external lead),
 * a run the user stops, the restart rule, the session budget, the IT policy, accept with an old
 * revision, a new team saved with origin `planner`, the device rule, the plan lock in the team chat,
 * and the planner.* RPC. plan_propose is N03b: proposals are made through the service here.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import {
  PLANNER_ACTIONS,
  type AgentDescriptor,
  type AgentTeamInfo,
  type BusEvent,
  type Conversation,
  type InboxList,
  type ItPolicy,
  type MessageCreatedPayload,
  type PlannerAction,
  type PlannerProposedPayload,
  type PlannerSession,
  type PlannerState,
  type PlannerStatePayload,
  type PlannerStepPayload,
  type RunStartedPayload,
  type ServerMessage,
  type TeamAttachedPayload,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentRegistry, type AgentPrompt, type AgentRuntime, type AgentSession, type TurnContext } from "../src/agents/runtime.js";
import { AgentTeamService } from "../src/agentTeams/service.js";
import { AgentTeamStore } from "../src/agentTeams/store.js";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import type { RunEndInfo, SendInput } from "../src/orchestrator/runner.js";
import { PlannerError, PlannerService, type PlannerRunner } from "../src/planner/service.js";
import { PlannerStore } from "../src/planner/store.js";
import { plannerInstructions, stepPrompt } from "../src/planner/prompt.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";

/* ───────────── The service with a fake Runner (the state machine, deterministic) ───────────── */

class FakeRunner implements PlannerRunner {
  sends: SendInput[] = [];
  cancelled: string[] = [];
  busyIds = new Set<string>();
  fail: Error | undefined;
  private n = 0;
  private listeners: ((e: RunEndInfo) => void)[] = [];
  send(input: SendInput) {
    if (this.fail) throw this.fail;
    this.sends.push(input);
    return { runId: `run_${++this.n}` };
  }
  cancel(runId: string) {
    this.cancelled.push(runId);
    return true;
  }
  onRunEnded(fn: (e: RunEndInfo) => void) {
    this.listeners.push(fn);
    return () => void (this.listeners = this.listeners.filter((l) => l !== fn));
  }
  busy(id: string) {
    return this.busyIds.has(id);
  }
  end(runId: string, end: RunEndInfo["end"], conversationId = "", spentTokens = 0) {
    for (const l of [...this.listeners]) l({ runId, conversationId, agentId: "lead", end, spentTokens });
  }
}

const desc = (id: string, d: Partial<AgentDescriptor> = {}): AgentDescriptor => ({ id, name: id, kind: "acp", caps: { choosesModel: false, tools: true, images: false, reasoning: false }, status: "ready", ...d });

function mk(o: { allowed?: () => boolean } = {}) {
  const db = openDatabase(":memory:");
  const chats = new Store(db);
  const bus = new EventBus(chats);
  const agents = new Map<string, AgentDescriptor>([
    ["lead", desc("lead", { name: "Coordinator", kind: "native" })],
    ["m1", desc("m1", { name: "Clash" })],
    ["ext", desc("ext", { name: "Codex" })],
    ["g", desc("g", { name: "Gemini", googleLogin: true })],
    ["off", desc("off", { name: "Offline", status: "unavailable", detail: "Not installed" })],
  ]);
  const teams = new AgentTeamService({ store: new AgentTeamStore(), agent: (id) => agents.get(id), preset: () => undefined, hasAccount: () => true });
  const native = teams.save({ name: "Native team", leadAgentId: "lead", members: [{ agentId: "lead", role: "Coordinator" }, { agentId: "m1", role: "Clash" }] });
  const external = teams.save({ name: "External team", leadAgentId: "ext", members: [{ agentId: "ext", role: "Lead" }, { agentId: "m1", role: "Clash" }] });
  const runner = new FakeRunner();
  const store = new PlannerStore(db);
  const svc = new PlannerService({ store, chats, bus, runner, teams, agent: (id) => agents.get(id), ...(o.allowed ? { allowed: o.allowed } : {}) });
  return { db, chats, bus, agents, teams, native, external, runner, store, svc };
}
type Env = ReturnType<typeof mk>;

function propose(e: Env, sessionId: string, team: AgentTeamInfo = e.native, steps = 2) {
  return e.svc.propose({
    sessionId,
    title: "Check the model",
    steps: Array.from({ length: steps }, (_, i) => ({ title: `Step ${i + 1}`, detail: `Do part ${i + 1}.`, ...(i === 0 ? { memberAgentId: "m1" } : {}) })),
    team: { kind: "existing", teamId: team.id, teamName: team.name },
    artifactId: "art_1",
    artifactVersion: 1,
  });
}

/** A session that reached `running` (the first step sent). */
function running(e: Env, o: { team?: AgentTeamInfo; mode?: "auto" | "step"; steps?: number; budgetTokens?: number } = {}): PlannerSession {
  const { session } = e.svc.start({});
  propose(e, session.id, o.team ?? e.native, o.steps ?? 2);
  return e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "existing", teamId: (o.team ?? e.native).id }, ...(o.mode ? { mode: o.mode } : {}), ...(o.budgetTokens !== undefined ? { budgetTokens: o.budgetTokens } : {}) }).session;
}

const runOf = (s: PlannerSession, i = 0) => s.steps[i]!.runId!;
const stateOf = (e: Env, id: string) => e.svc.get(id)!;
const events = <P>(e: Env, s: PlannerSession, type: string) => e.chats.events(s.conversationId, 0, [type]).map((x) => x.payload as P);

/** Answers `text` in the run (what the step's summary is read from). */
function answer(e: Env, s: PlannerSession, runId: string, text: string) {
  e.bus.publish<MessageCreatedPayload>({ conversationId: s.teamConversationId!, runId, type: "message.created", from: { kind: "agent", id: "lead", label: "Coordinator" }, payload: { messageId: `m_${runId}`, role: "assistant", text } });
}

/** Reaches each state of the table (fresh each time). */
const REACH: Record<string, (e: Env) => PlannerSession> = {
  drafting: (e) => e.svc.start({}).session,
  proposed: (e) => {
    const s = e.svc.start({}).session;
    return propose(e, s.id);
  },
  starting: (e) => {
    const s = running(e);
    const st: PlannerSession = { ...s, state: "starting" };
    e.store.save(st);
    return st;
  },
  running: (e) => running(e),
  pausing: (e) => e.svc.control(running(e).id, "pause"),
  "paused (user)": (e) => {
    const s = e.svc.control(running(e).id, "pause");
    e.runner.end(runOf(s), "finished");
    return stateOf(e, s.id);
  },
  "paused (step_mode)": (e) => {
    const s = running(e, { mode: "step" });
    e.runner.end(runOf(s), "finished");
    return stateOf(e, s.id);
  },
  "failed (step_failed)": (e) => {
    const s = running(e);
    e.runner.end(runOf(s), "failed");
    return stateOf(e, s.id);
  },
  "failed (policy)": (e) => {
    const s = running(e);
    e.store.save({ ...stateOf(e, s.id), state: "failed", reason: "policy" });
    return stateOf(e, s.id);
  },
  done: (e) => {
    const s = running(e, { steps: 1 });
    e.runner.end(runOf(s), "finished");
    return stateOf(e, s.id);
  },
  stopped: (e) => e.svc.control(running(e).id, "stop"),
};

/** NP.2.8: the transition table. */
function allowed(name: string, s: PlannerSession, a: PlannerAction): boolean {
  switch (a) {
    case "pause":
      return s.state === "running";
    case "resume":
      return s.state === "paused";
    case "next":
      return s.state === "paused" && s.reason === "step_mode";
    case "retry":
      return s.state === "failed" && s.reason !== "policy";
    case "skip":
      return s.state === "failed" || s.state === "paused";
    case "stop":
      return s.state !== "done" && s.state !== "stopped";
  }
  return name === "never";
}

describe("planner.control: the transition table (NP.2.8)", () => {
  it("reaches every state, allows exactly the table's rows and refuses everything else with the state's name", () => {
    const seen = new Set<PlannerState>();
    let ok = 0;
    let refused = 0;
    for (const [name, reach] of Object.entries(REACH)) {
      for (const a of PLANNER_ACTIONS) {
        const e = mk();
        const s = reach(e);
        seen.add(s.state);
        if (allowed(name, s, a)) {
          expect(() => e.svc.control(s.id, a), `${name} ${a}`).not.toThrow();
          ok++;
        } else {
          let err: unknown;
          try {
            e.svc.control(s.id, a);
          } catch (x) {
            err = x;
          }
          expect(err, `${name} ${a}`).toBeInstanceOf(PlannerError);
          expect(err, `${name} ${a}`).toMatchObject({ code: "bad_request", message: `Not possible now: the plan is ${s.state}.` });
          // A refused action changes nothing.
          expect(stateOf(e, s.id).state, `${name} ${a}`).toBe(s.state);
          refused++;
        }
      }
    }
    expect([...seen].sort()).toEqual(["done", "drafting", "failed", "paused", "pausing", "proposed", "running", "starting", "stopped"]);
    // 11 reached states × 6 actions; the table allows 18 of them.
    expect(ok + refused).toBe(66);
    expect(ok).toBe(18);
    // An unknown session.
    expect(() => mk().svc.control("pls_nope", "pause")).toThrow("Plan not found");
  });

  it("pause: with a step running → pausing, the step's end → paused (user); without a running step → paused at once", () => {
    const e = mk();
    const s = e.svc.control(running(e).id, "pause");
    expect(s.state).toBe("pausing");
    e.runner.end(runOf(s), "finished");
    expect(stateOf(e, s.id)).toMatchObject({ state: "paused", reason: "user" });
    expect(e.runner.sends).toHaveLength(1); // nothing new started

    const e2 = mk();
    const r = running(e2);
    // A running plan whose step is not running (as after its run was handed back): pause is immediate.
    e2.store.save({ ...r, steps: r.steps.map((x) => ({ ...x, state: "todo" as const })) });
    expect(e2.svc.control(r.id, "pause")).toMatchObject({ state: "paused", reason: "user" });
  });

  it("pausing → done when the running step was the last; pausing → failed when it failed", () => {
    const e = mk();
    const s = e.svc.control(running(e, { steps: 1 }).id, "pause");
    e.runner.end(runOf(s), "finished");
    expect(stateOf(e, s.id).state).toBe("done");
    const e2 = mk();
    const f = e2.svc.control(running(e2).id, "pause");
    e2.runner.end(runOf(f), "failed");
    expect(stateOf(e2, f.id)).toMatchObject({ state: "failed", reason: "step_failed" });
  });

  it("resume sends the first step to do", () => {
    const e = mk();
    const s = e.svc.control(running(e).id, "pause");
    e.runner.end(runOf(s), "finished");
    const r = e.svc.control(s.id, "resume");
    expect(r.state).toBe("running");
    expect(r.steps.map((x) => x.state)).toEqual(["done", "running"]);
    expect(e.runner.sends).toHaveLength(2);
  });

  it("retry: the failed step goes back to do and is sent again as a new run", () => {
    const e = mk();
    const s = running(e);
    e.bus.publish({ conversationId: s.teamConversationId!, runId: runOf(s), type: "run.failed", from: { kind: "agent", id: "lead" }, payload: { code: "budget", message: "The run's token budget is used up.", retryable: false } });
    e.runner.end(runOf(s), "failed");
    const f = stateOf(e, s.id);
    expect(f).toMatchObject({ state: "failed", reason: "step_failed" });
    expect(f.steps[0]).toMatchObject({ state: "failed", error: { code: "budget", message: "The run's token budget is used up." } });
    const r = e.svc.control(s.id, "retry");
    expect(r.state).toBe("running");
    expect(r.steps[0]).toMatchObject({ state: "running", runId: "run_2" });
    expect(r.steps[0]!.error).toBeUndefined();
  });

  it("skip: the failed step (or the first to do) is skipped, then the next goes; done when none is left", () => {
    const e = mk();
    const s = running(e);
    e.runner.end(runOf(s), "failed");
    const r = e.svc.control(s.id, "skip");
    expect(r.steps.map((x) => x.state)).toEqual(["skipped", "running"]);
    e.runner.end(runOf(r, 1), "finished");
    expect(stateOf(e, s.id).state).toBe("done");

    // From paused (step mode): the next step to do is skipped; nothing left → done.
    const e2 = mk();
    const p = running(e2, { mode: "step" });
    e2.runner.end(runOf(p), "finished");
    expect(e2.svc.control(p.id, "skip")).toMatchObject({ state: "done" });
    expect(stateOf(e2, p.id).steps.map((x) => x.state)).toEqual(["done", "skipped"]);
  });

  it("stop cancels the running step's run and ends the session; the run's end does not pause it", () => {
    const e = mk();
    const s = running(e);
    const r = e.svc.control(s.id, "stop");
    expect(r).toMatchObject({ state: "stopped", reason: "user" });
    expect(e.runner.cancelled).toEqual([runOf(s)]);
    e.runner.end(runOf(s), "cancelled", s.teamConversationId!, 7);
    expect(stateOf(e, s.id)).toMatchObject({ state: "stopped", spentTokens: 7 });
    // drafting and proposed can be stopped too.
    const d = e.svc.start({}).session;
    expect(e.svc.control(d.id, "stop").state).toBe("stopped");
  });
});

describe("the driver follows Runner.onRunEnded", () => {
  it("auto mode: each finished step sends the next; the summary is the start of the lead's last answer; all done → done", () => {
    const e = mk();
    const s = running(e, { steps: 3 });
    expect(s.state).toBe("running");
    expect(e.runner.sends[0]).toMatchObject({ conversationId: s.teamConversationId, plannerStep: true, startedExtra: { planner: { sessionId: s.id, stepId: "s1" } } });
    expect(e.runner.sends[0]!.text).toContain('Plan "Check the model", step 1 of 3: Step 1');
    expect(e.runner.sends[0]!.text).toContain("Suggested member: Clash (Clash).");
    answer(e, s, runOf(s), "x".repeat(800));
    e.runner.end(runOf(s), "finished");
    let now = stateOf(e, s.id);
    expect(now.steps[0]).toMatchObject({ state: "done", summary: "x".repeat(500) });
    expect(now.steps[1]).toMatchObject({ state: "running", runId: "run_2" });
    expect(e.runner.sends[1]!.text).toContain("Results so far: 1. ");
    // A run that is not a step's is ignored.
    e.runner.end("run_other", "failed");
    expect(stateOf(e, s.id).state).toBe("running");
    e.runner.end("run_2", "finished");
    e.runner.end("run_3", "finished");
    now = stateOf(e, s.id);
    expect(now.state).toBe("done");
    expect(now.steps.map((x) => x.state)).toEqual(["done", "done", "done"]);
    // The events: one planner.step per start and end; planner.state for starting, running and done.
    expect(events<PlannerStepPayload>(e, s, "planner.step").map((p) => `${p.stepId}:${p.state}`)).toEqual(["s1:running", "s1:done", "s2:running", "s2:done", "s3:running", "s3:done"]);
    expect(events<PlannerStatePayload>(e, s, "planner.state").map((p) => p.state)).toEqual(["starting", "running", "done"]);
    expect(events<PlannerStatePayload>(e, s, "planner.state").at(-1)).toMatchObject({ done: 3, total: 3 });
  });

  it("step mode: after each step the plan pauses (reason step_mode) until next", () => {
    const e = mk();
    const s = running(e, { mode: "step" });
    expect(s.mode).toBe("step");
    e.runner.end(runOf(s), "finished");
    expect(stateOf(e, s.id)).toMatchObject({ state: "paused", reason: "step_mode" });
    expect(e.runner.sends).toHaveLength(1);
    expect(e.svc.control(s.id, "next").steps[1]!.state).toBe("running");
    e.runner.end("run_2", "finished");
    expect(stateOf(e, s.id).state).toBe("done");
  });

  it("an external lead forces step mode, even when auto is asked", () => {
    const e = mk();
    const s = running(e, { team: e.external, mode: "auto" });
    expect(s.mode).toBe("step");
    expect(events(e, s, "planner.accepted")[0]).toMatchObject({ mode: "step" });
    e.runner.end(runOf(s), "finished");
    expect(stateOf(e, s.id)).toMatchObject({ state: "paused", reason: "step_mode" });
  });

  it("a failed step fails the plan (reason step_failed)", () => {
    const e = mk();
    const s = running(e);
    e.runner.end(runOf(s), "failed");
    expect(stateOf(e, s.id)).toMatchObject({ state: "failed", reason: "step_failed" });
    expect(stateOf(e, s.id).steps[0]).toMatchObject({ state: "failed", error: { code: "failed" } });
  });

  it("a send the Runner refuses fails the step with the Runner's text", () => {
    const e = mk();
    e.runner.fail = Object.assign(new Error("Coordinator is not available: Not installed"), { code: "bad_request" });
    const { session } = e.svc.start({});
    propose(e, session.id);
    const r = e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "existing", teamId: e.native.id } }).session;
    expect(r).toMatchObject({ state: "failed", reason: "step_failed" });
    expect(r.steps[0]).toMatchObject({ state: "failed", error: { code: "bad_request", message: "Coordinator is not available: Not installed" } });
  });

  it("the user stops the lead's run: the step goes back to do and the plan pauses (stopped_run); resume sends it again", () => {
    const e = mk();
    const s = running(e);
    e.runner.end(runOf(s), "cancelled");
    const p = stateOf(e, s.id);
    expect(p).toMatchObject({ state: "paused", reason: "stopped_run" });
    expect(p.steps[0]!.state).toBe("todo");
    expect(p.steps[0]!.runId).toBeUndefined();
    expect(e.svc.control(s.id, "resume").steps[0]).toMatchObject({ state: "running", runId: "run_2" });
  });

  it("budget: the tokens of every step run add up; spent ≥ budget before a step → failed (budget), nothing is sent", () => {
    const e = mk();
    const s = running(e, { budgetTokens: 100, steps: 3 });
    e.runner.end(runOf(s), "finished", "", 60);
    expect(stateOf(e, s.id)).toMatchObject({ state: "running", spentTokens: 60 });
    e.runner.end("run_2", "finished", "", 50);
    expect(stateOf(e, s.id)).toMatchObject({ state: "failed", reason: "budget", spentTokens: 110 });
    expect(e.runner.sends).toHaveLength(2);
    // Retry is allowed (not a policy failure), but the budget is still used up.
    expect(e.svc.control(s.id, "retry")).toMatchObject({ state: "failed", reason: "budget" });
    // No budget (null): never checked.
    const e2 = mk();
    const n = running(e2, { steps: 2 });
    e2.runner.end(runOf(n), "finished", "", 10_000_000);
    expect(stateOf(e2, n.id).state).toBe("running");
  });

  it("policy: teams turned off while a step runs → the next step is not sent; failed (policy); retry is refused", () => {
    let on = true;
    const e = mk({ allowed: () => on });
    const s = running(e);
    on = false;
    e.runner.end(runOf(s), "finished");
    expect(stateOf(e, s.id)).toMatchObject({ state: "failed", reason: "policy" });
    expect(e.runner.sends).toHaveLength(1);
    expect(() => e.svc.control(s.id, "retry")).toThrow("Not possible now: the plan is failed.");
  });

  it("the team removed before a step → failed (team)", () => {
    const e = mk();
    const s = running(e, { mode: "step" });
    e.runner.end(runOf(s), "finished");
    e.teams.remove(e.native.id);
    expect(e.svc.control(s.id, "next")).toMatchObject({ state: "failed", reason: "team" });
  });

  it("the restart rule: starting, running and pausing → paused (restart), a running step → to do; nothing is sent", () => {
    const e = mk();
    const r = running(e);
    const p = e.svc.control(running(e).id, "pause");
    const st = running(e);
    e.store.save({ ...st, state: "starting" });
    const keep = e.svc.start({}).session;
    // A new Core on the same database.
    const runner = new FakeRunner();
    const svc = new PlannerService({ store: e.store, chats: e.chats, bus: e.bus, runner, teams: e.teams, agent: (id) => e.agents.get(id) });
    expect(svc.recover()).toBe(3);
    for (const id of [r.id, p.id, st.id]) {
      expect(svc.get(id), id).toMatchObject({ state: "paused", reason: "restart" });
      expect(svc.get(id)!.steps[0]!.state).toBe("todo");
    }
    expect(svc.get(keep.id)!.state).toBe("drafting");
    expect(runner.sends).toHaveLength(0);
    // The old run's end means nothing to the new Core; resume sends the step again.
    runner.end(runOf(r), "finished");
    expect(svc.get(r.id)!.state).toBe("paused");
    expect(svc.control(r.id, "resume").steps[0]!.state).toBe("running");
  });
});

describe("start, propose and accept", () => {
  it("start makes a planner chat \"Plan: New plan\", or turns an ordinary chat into one; the refusals", () => {
    const e = mk();
    const project = e.chats.createProject("Tower");
    const { session, conversation } = e.svc.start({ projectId: project.id, teamId: e.native.id });
    expect(conversation).toMatchObject({ title: "Plan: New plan", projectId: project.id, team: { role: "planner", plannerSessionId: session.id } });
    expect(session).toMatchObject({ state: "drafting", revision: 0, mode: "auto", steps: [], spentTokens: 0, projectId: project.id, suggestedTeamId: e.native.id });
    expect(session.id).toMatch(/^pls_/);
    expect(() => e.svc.start({ conversationId: conversation.id })).toThrow("This chat already has a plan in progress.");
    expect(() => e.svc.start({ teamId: "team-nope" })).toThrow("Team not found");
    expect(() => e.svc.start({ conversationId: "conv_nope" })).toThrow("Conversation not found");
    const plain = e.chats.createConversation("Chat");
    e.runner.busyIds.add(plain.id);
    expect(() => e.svc.start({ conversationId: plain.id })).toThrow("Something is still running in this chat. Wait for it or press Stop first.");
    e.runner.busyIds.clear();
    const again = e.svc.start({ conversationId: plain.id });
    expect(again.conversation.team).toEqual({ role: "planner", plannerSessionId: again.session.id });
    const teamChat = e.chats.createConversation("T", null, { role: "lead", teamId: e.native.id, leadAgentId: "lead" });
    expect(() => e.svc.start({ conversationId: teamChat.id })).toThrow("A team chat cannot become a planning chat.");
    // After stop the chat can plan again; the old session stays listed.
    e.svc.control(session.id, "stop");
    const second = e.svc.start({ conversationId: conversation.id });
    expect(e.chats.getConversation(conversation.id)!.team).toEqual({ role: "planner", plannerSessionId: second.session.id });
    expect(e.svc.forConversation(conversation.id)!.id).toBe(second.session.id);
    expect(e.svc.list({ projectId: project.id }).map((x) => x.id)).toEqual([second.session.id, session.id]);
    expect(e.svc.list({ active: true }).map((x) => x.id)).toEqual(expect.arrayContaining([second.session.id, again.session.id]));
    expect(e.svc.list({ active: true }).map((x) => x.id)).not.toContain(session.id);
  });

  it("propose: revision + 1 each time, steps s1…, event planner.proposed; refused once the plan runs", () => {
    const e = mk();
    const { session } = e.svc.start({});
    expect(propose(e, session.id).revision).toBe(1);
    const p2 = propose(e, session.id, e.native, 3);
    expect(p2).toMatchObject({ revision: 2, state: "proposed", title: "Check the model", artifactId: "art_1" });
    expect(p2.steps.map((x) => x.id)).toEqual(["s1", "s2", "s3"]);
    expect(events<PlannerProposedPayload>(e, session, "planner.proposed").map((x) => x.revision)).toEqual([1, 2]);
    expect(e.svc.waitingProposals().map((x) => x.payload.revision)).toEqual([2]);
    e.svc.accept({ sessionId: session.id, revision: 2, team: { kind: "existing", teamId: e.native.id } });
    expect(() => propose(e, session.id)).toThrow("The plan is already running. The user can stop it and plan again.");
    expect(e.svc.waitingProposals()).toEqual([]);
  });

  it("accept: an old revision is refused; a team chat \"Team · <title>\" bound to the team with team.attached by planner; accepted twice is refused", () => {
    const e = mk();
    const { session } = e.svc.start({});
    propose(e, session.id);
    propose(e, session.id);
    expect(() => e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "existing", teamId: e.native.id } })).toThrow("The plan changed. Read it again.");
    expect(stateOf(e, session.id).state).toBe("proposed");
    const { session: s, teamConversation } = e.svc.accept({ sessionId: session.id, revision: 2, team: { kind: "existing", teamId: e.native.id }, budgetTokens: 5000 });
    expect(teamConversation).toMatchObject({ title: "Team · Check the model", team: { role: "lead", teamId: e.native.id, leadAgentId: "lead", plannerSessionId: s.id } });
    expect(s).toMatchObject({ state: "running", teamConversationId: teamConversation.id, team: { kind: "existing", teamId: e.native.id, teamName: "Native team" }, budgetTokens: 5000, mode: "auto" });
    const att = e.chats.events(teamConversation.id, 0, ["team.attached"]).map((x) => x.payload as TeamAttachedPayload);
    expect(att).toEqual([expect.objectContaining({ teamId: e.native.id, by: "planner", plannerSessionId: s.id })]);
    expect(events(e, s, "planner.accepted")).toEqual([{ sessionId: s.id, revision: 2, teamId: e.native.id, teamName: "Native team", teamConversationId: teamConversation.id, mode: "auto", budgetTokens: 5000 }]);
    expect(() => e.svc.accept({ sessionId: s.id, revision: 2, team: { kind: "existing", teamId: e.native.id } })).toThrow("This plan is not waiting for you.");
    expect(() => e.svc.accept({ sessionId: "pls_nope", revision: 1, team: { kind: "existing", teamId: e.native.id } })).toThrow("Plan not found");
    // A drafting session is not waiting either.
    const d = e.svc.start({}).session;
    expect(() => e.svc.accept({ sessionId: d.id, revision: 1, team: { kind: "existing", teamId: e.native.id } })).toThrow("This plan is not waiting for you.");
  });

  it("accept with a new team saves it with origin planner; the save's refusals and an unusable team keep the plan proposed", () => {
    const e = mk();
    const { session } = e.svc.start({});
    propose(e, session.id);
    const fresh = { name: "Made by plan", leadAgentId: "lead", members: [{ agentId: "lead", role: "Lead", brief: "" }, { agentId: "m1", role: "Clash", brief: "" }], description: "", maxParallel: 4 };
    // The save's texts.
    expect(() => e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "new", team: { ...fresh, members: [...fresh.members, { agentId: "g", role: "X", brief: "" }] } } })).toThrow("Gemini signs in with a Google account and cannot be in a team.");
    expect(() => e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "new", team: { ...fresh, members: [...fresh.members, { agentId: "nobody", role: "X", brief: "" }] } } })).toThrow("Unknown agent: nobody");
    // A lead that cannot run: refused, nothing saved.
    const before = e.teams.list().length;
    expect(() => e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "new", team: { ...fresh, leadAgentId: "off", members: [...fresh.members, { agentId: "off", role: "Off", brief: "" }] } } })).toThrow(/cannot run: its lead Offline is not available/);
    expect(e.teams.list()).toHaveLength(before);
    expect(stateOf(e, session.id).state).toBe("proposed");
    // An existing team whose lead cannot run.
    const broken = e.teams.save({ name: "Broken", leadAgentId: "off", members: [{ agentId: "off", role: "Lead" }, { agentId: "m1", role: "Clash" }] });
    expect(() => e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "existing", teamId: broken.id } })).toThrow(/Broken cannot run: its lead Offline is not available/);
    expect(() => e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "existing", teamId: "team-nope" } })).toThrow("Team not found");
    expect(stateOf(e, session.id).state).toBe("proposed");

    const r = e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "new", team: fresh } }).session;
    const saved = e.teams.list().find((t) => t.name === "Made by plan")!;
    expect(saved).toMatchObject({ origin: "planner", revision: 1, leadAgentId: "lead" });
    expect(r.team).toEqual({ kind: "existing", teamId: saved.id, teamName: "Made by plan" });
  });

  it("a device may accept only the existing team the proposal names", () => {
    const e = mk();
    const { session } = e.svc.start({});
    propose(e, session.id);
    const other = e.external;
    expect(() => e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "existing", teamId: other.id } }, { device: true })).toThrow("Change the team at the PC.");
    const fresh = { name: "Phone team", leadAgentId: "lead", members: [{ agentId: "lead", role: "Lead", brief: "" }, { agentId: "m1", role: "Clash", brief: "" }], description: "", maxParallel: 4 };
    expect(() => e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "new", team: fresh } }, { device: true })).toThrow("Change the team at the PC.");
    // A proposal with a new team cannot be accepted from a phone at all.
    const e2 = mk();
    const n = e2.svc.start({}).session;
    e2.svc.propose({ sessionId: n.id, title: "T", steps: [{ title: "A", detail: "" }], team: { kind: "new", team: fresh }, artifactId: "a", artifactVersion: 1 });
    expect(() => e2.svc.accept({ sessionId: n.id, revision: 1, team: { kind: "existing", teamId: e2.native.id } }, { device: true })).toThrow("Change the team at the PC.");
    // The unchanged team: accepted.
    expect(e.svc.accept({ sessionId: session.id, revision: 1, team: { kind: "existing", teamId: e.native.id } }, { device: true }).session.state).toBe("running");
  });

  it("the planner instructions follow the session's state; the step prompt names the plan, the step and the results", () => {
    const e = mk();
    const { session } = e.svc.start({ teamId: e.native.id });
    expect(e.svc.instructionsFor(session.id)).toBe(plannerInstructions({ suggestedTeam: { id: e.native.id, name: "Native team" } }));
    expect(e.svc.instructionsFor(session.id)).toContain(`The user suggests the team "Native team" (${e.native.id}).`);
    const s = running(e);
    expect(e.svc.instructionsFor(s.id)).toMatch(/^This chat planned "Check the model" \(plan running; 2 steps: 0 done, 1 running, 1 to do\)/);
    expect(e.svc.instructionsFor("pls_nope")).toBeUndefined();
    const text = stepPrompt({ ...s, steps: [{ ...s.steps[0]!, state: "done", summary: "Found 3 clashes." }, s.steps[1]!] }, 1);
    expect(text.split("\n")).toEqual([
      'Plan "Check the model", step 2 of 2: Step 2',
      "Do part 2.",
      "Steps of the plan: 1. Step 1 — done · 2. Step 2 — now",
      "Results so far: 1. Found 3 clashes.",
      "Do this step with your team. Then answer with: what was done, what is staged for the user's",
      "review, and what is still open.",
    ]);
  });

  it("the inbox lists waiting, finished, failed and paused plans not marked seen", () => {
    const e = mk();
    const p = e.svc.start({}).session;
    propose(e, p.id);
    const d = running(e, { steps: 1 });
    e.runner.end(runOf(d), "finished");
    const f = running(e);
    e.runner.end(runOf(f), "failed");
    running(e); // running: not in the inbox
    const items = e.svc.inboxPlans();
    expect(items.map((x) => x.id).sort()).toEqual([`${p.id}:proposed:1`, `${d.id}:done:1`, `${f.id}:failed:1`].sort());
    expect(items.find((x) => x.kind === "done")).toMatchObject({ done: 1, total: 1, title: "Check the model", conversationId: d.conversationId });
    e.chats.markInboxSeen([`${d.id}:done:1`]);
    expect(e.svc.inboxPlans().map((x) => x.kind).sort()).toEqual(["failed", "proposed"]);
  });
});

/* ───────────── Through the Core: the RPC, the lock in the team chat, the device, the restart ───────────── */

class FakeAgent implements AgentRuntime {
  prompts: AgentPrompt[] = [];
  descriptor: AgentDescriptor;
  hold: Promise<void> | undefined;
  tokens = 1;
  constructor(d: Partial<AgentDescriptor> & { id: string }) {
    this.descriptor = { name: d.id, kind: "acp", caps: { choosesModel: false, tools: true, images: false, reasoning: false }, status: "ready", ...d };
  }
  gate(): () => void {
    let release!: () => void;
    this.hold = new Promise((r) => (release = r));
    return () => {
      this.hold = undefined;
      release();
    };
  }
  async start(): Promise<AgentSession> {
    return {
      prompt: async (input: AgentPrompt, ctx: TurnContext) => {
        this.prompts.push(input);
        await this.hold;
        const me = { kind: "agent" as const, id: this.descriptor.id, label: this.descriptor.name };
        ctx.emit<MessageCreatedPayload>({ type: "message.created", from: me, causedBy: ctx.startedId, payload: { messageId: `m_${ctx.runId}`, role: "assistant", text: `answer ${this.prompts.length}` } });
        return { finishReason: "stop", inputTokens: this.tokens, outputTokens: this.tokens };
      },
      close: async () => {},
    };
  }
}

let core: Core | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await core?.close();
  core = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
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

function connect(url: string) {
  const ws = new WebSocket(url);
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

function post(port: number, path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

async function pairedDevice(c: Core, ui: ReturnType<typeof connect>) {
  const { code } = await ui.call<{ code: string }>("devices.pairStart");
  const { token } = JSON.parse((await post(c.port, "/api/pair", { code, name: "Phone" })).body) as { token: string };
  const { ticket } = JSON.parse((await post(c.port, "/api/ticket", undefined, { authorization: `Bearer ${token}` })).body) as { ticket: string };
  const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
  await dev.open;
  return dev;
}

async function boot(o: { dataDir?: string; policy?: ItPolicy } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const lead = new FakeAgent({ id: "lead", name: "Coordinator", kind: "native" });
  const m1 = new FakeAgent({ id: "m1", name: "Clash" });
  const ext = new FakeAgent({ id: "ext", name: "Codex" });
  const agents = new AgentRegistry().add(lead).add(m1).add(ext);
  const dataDir = o.dataDir ?? ":memory:";
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir }, { ...(dataDir === ":memory:" ? { db: ":memory:" } : {}), providers, agents, hubRelay: null, ...(o.policy ? { policy: o.policy } : {}) });
  const ui = connect(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
  await ui.open;
  const teams = await ui.call<AgentTeamInfo[]>("agentTeams.list");
  const team = teams.find((t) => t.name === "BIM") ?? (await ui.call<AgentTeamInfo>("agentTeams.save", { team: { name: "BIM", leadAgentId: "lead", members: [{ agentId: "lead", role: "Coordinator" }, { agentId: "m1", role: "Clash" }] } }));
  return { c: core, ui, team, lead, m1, ext };
}

function proposeIn(c: Core, sessionId: string, team: AgentTeamInfo, steps = 2) {
  return c.planner.propose({ sessionId, title: "Check the model", steps: Array.from({ length: steps }, (_, i) => ({ title: `Step ${i + 1}`, detail: `Do part ${i + 1}.` })), team: { kind: "existing", teamId: team.id, teamName: team.name }, artifactId: "art_1", artifactVersion: 1 });
}

describe("planner.* through the Core", () => {
  it("start, get, list, accept and control; steps follow the real runs; the team chat is locked while the plan runs", async () => {
    const { c, ui, team, lead } = await boot();
    const { session, conversation } = await ui.call<{ session: PlannerSession; conversation: Conversation }>("planner.start", {});
    expect(conversation.team).toEqual({ role: "planner", plannerSessionId: session.id });
    expect(await ui.call("planner.get", { conversationId: conversation.id })).toMatchObject({ id: session.id, state: "drafting" });
    await expect(ui.call("planner.get", { sessionId: "pls_nope" })).rejects.toMatchObject({ code: "not_found" });
    // An external agent cannot plan (QN5).
    await expect(ui.call("chat.send", { conversationId: conversation.id, agentId: "ext", text: "plan" })).rejects.toMatchObject({ code: "bad_request", message: "A planning chat works with the Assistant or an agent preset only." });
    // A native planner run gets the planner instructions and the session on run.started.
    await ui.call("chat.send", { conversationId: conversation.id, agentId: "lead", text: "Check the clashes" });
    await until(() => lead.prompts.length === 1 && !c.runner.busy(conversation.id));
    expect(lead.prompts[0]!.instructionsExtra).toContain('This is a "Plan with a team" chat.');
    expect(c.store.events(conversation.id, 0, ["run.started"]).at(-1)!.payload).toMatchObject({ planner: { sessionId: session.id } });

    proposeIn(c, session.id, team);
    const release = lead.gate();
    const acc = await ui.call<{ session: PlannerSession; teamConversation: Conversation }>("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "existing", teamId: team.id }, clientRequestId: "accept-0001" });
    expect(acc.session.state).toBe("running");
    // The same clientRequestId gives the first answer.
    expect((await ui.call<{ session: PlannerSession }>("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "existing", teamId: team.id }, clientRequestId: "accept-0001" })).session.id).toBe(session.id);
    const tc = acc.teamConversation.id;
    await until(() => lead.prompts.length === 2);
    expect(lead.prompts[1]!.text).toContain('Plan "Check the model", step 1 of 2: Step 1');
    const stepStart = c.store.events(tc, 0, ["run.started"]).at(-1)!.payload as RunStartedPayload;
    expect(stepStart).toMatchObject({ planner: { sessionId: session.id, stepId: "s1" }, team: { role: "lead", leadAgentId: "lead" } });

    // The lock: the user cannot write to the lead, change the lead or leave the team.
    await expect(ui.call("chat.send", { conversationId: tc, text: "hi" })).rejects.toMatchObject({ code: "bad_request", message: "The plan is running. Pause it to write to the lead." });
    await expect(ui.call("teamChat.setLead", { conversationId: tc, agentId: "m1" })).rejects.toMatchObject({ message: "This chat is part of a running plan. Pause the plan first." });
    await expect(ui.call("teamChat.detach", { conversationId: tc })).rejects.toMatchObject({ message: "This chat is part of a running plan. Stop the plan first." });

    expect((await ui.call<PlannerSession>("planner.control", { sessionId: session.id, action: "pause" })).state).toBe("pausing");
    await expect(ui.call("planner.control", { sessionId: session.id, action: "next" })).rejects.toMatchObject({ code: "bad_request", message: "Not possible now: the plan is pausing." });
    release();
    await until(() => c.planner.get(session.id)!.state === "paused");
    expect(c.planner.get(session.id)!.steps[0]).toMatchObject({ state: "done", summary: "answer 2" });
    // Paused: the team chat is free again.
    await ui.call("chat.send", { conversationId: tc, text: "a question" });
    await until(() => lead.prompts.length === 3 && !c.runner.busy(tc));
    await ui.call("planner.control", { sessionId: session.id, action: "resume" });
    await until(() => c.planner.get(session.id)!.state === "done");
    expect(lead.prompts[3]!.text).toContain("step 2 of 2");
    expect((await ui.call<PlannerSession[]>("planner.list", { active: false })).map((x) => x.id)).toEqual([session.id]);
    expect(await ui.call<PlannerSession[]>("planner.list", { active: true })).toEqual([]);
    ui.ws.close();
  });

  it("Stop in the team chat pauses the plan (stopped_run) and puts the step back to do", async () => {
    const { c, ui, team, lead } = await boot();
    const { session } = await ui.call<{ session: PlannerSession }>("planner.start", {});
    proposeIn(c, session.id, team);
    const release = lead.gate();
    const { teamConversation } = await ui.call<{ teamConversation: Conversation }>("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "existing", teamId: team.id } });
    const runId = await until(() => c.planner.get(session.id)!.steps[0]!.runId);
    await until(() => c.runner.busy(teamConversation.id));
    await ui.call("run.cancel", { runId });
    release(); // the fake agent returns; the Runner sees the abort and ends the run as cancelled
    await until(() => c.planner.get(session.id)!.state === "paused");
    expect(c.planner.get(session.id)).toMatchObject({ state: "paused", reason: "stopped_run" });
    expect(c.planner.get(session.id)!.steps[0]!.state).toBe("todo");
    ui.ws.close();
  });

  it("an external lead: step mode, its tokens count against the budget", async () => {
    const { c, ui, ext, m1 } = await boot();
    const team = await ui.call<AgentTeamInfo>("agentTeams.save", { team: { name: "Ext", leadAgentId: "ext", members: [{ agentId: "ext", role: "Lead" }, { agentId: "m1", role: "Clash" }] } });
    void m1;
    ext.tokens = 10;
    const { session } = await ui.call<{ session: PlannerSession }>("planner.start", {});
    proposeIn(c, session.id, team, 3);
    const acc = await ui.call<{ session: PlannerSession }>("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "existing", teamId: team.id }, mode: "auto", budgetTokens: 15 });
    expect(acc.session.mode).toBe("step");
    await until(() => c.planner.get(session.id)!.state === "paused");
    expect(c.planner.get(session.id)).toMatchObject({ reason: "step_mode", spentTokens: 20 });
    expect(await ui.call<PlannerSession>("planner.control", { sessionId: session.id, action: "next" })).toMatchObject({ state: "failed", reason: "budget" });
    ui.ws.close();
  });

  it("a device: start and accept the unchanged team; any other team is refused; it reads and controls", async () => {
    const { c, ui, team, lead } = await boot();
    const dev = await pairedDevice(c, ui);
    lead.gate(); // the step's run stays open, so the plan can be stopped
    const { session } = await dev.call<{ session: PlannerSession }>("planner.start", {});
    proposeIn(c, session.id, team);
    const fresh = { name: "Phone team", leadAgentId: "lead", members: [{ agentId: "lead", role: "Lead" }, { agentId: "m1", role: "Clash" }] };
    await expect(dev.call("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "new", team: fresh } })).rejects.toMatchObject({ code: "forbidden", message: "Change the team at the PC." });
    const other = await ui.call<AgentTeamInfo>("agentTeams.save", { team: { name: "Other", leadAgentId: "lead", members: [{ agentId: "lead", role: "Lead" }, { agentId: "m1", role: "Clash" }] } });
    await expect(dev.call("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "existing", teamId: other.id } })).rejects.toMatchObject({ code: "forbidden", message: "Change the team at the PC." });
    const ok = await dev.call<{ session: PlannerSession }>("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "existing", teamId: team.id } });
    expect(ok.session.state).not.toBe("proposed");
    expect((await dev.call<PlannerSession>("planner.get", { sessionId: session.id })).id).toBe(session.id);
    await dev.call("planner.control", { sessionId: session.id, action: "stop" });
    expect(c.planner.get(session.id)!.state).toBe("stopped");
    dev.ws.close();
    ui.ws.close();
  });

  it("the IT policy off: start and accept are refused; reading and control still work", async () => {
    const { c, ui, team } = await boot();
    const { session } = await ui.call<{ session: PlannerSession }>("planner.start", {});
    proposeIn(c, session.id, team);
    c.policy.state.policy = { ...c.policy.state.policy, agentTeams: "off" } as ItPolicy;
    await expect(ui.call("planner.start", {})).rejects.toMatchObject({ code: "forbidden" });
    await expect(ui.call("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "existing", teamId: team.id } })).rejects.toMatchObject({ code: "forbidden" });
    expect((await ui.call<PlannerSession>("planner.get", { sessionId: session.id })).state).toBe("proposed");
    expect((await ui.call<PlannerSession>("planner.control", { sessionId: session.id, action: "stop" })).state).toBe("stopped");
    ui.ws.close();
  });

  it("approvals.subscribe gives the waiting proposals; inbox.list gives plans and pushes planner events", async () => {
    const { c, ui, team } = await boot();
    const { session } = await ui.call<{ session: PlannerSession }>("planner.start", {});
    const before = await ui.call<{ plans?: unknown[] }>("approvals.subscribe");
    expect(before.plans).toEqual([]);
    await ui.call<InboxList>("inbox.list");
    proposeIn(c, session.id, team);
    const sub = await ui.call<{ plans: BusEvent<PlannerProposedPayload>[] }>("approvals.subscribe");
    expect(sub.plans.map((e) => [e.type, e.payload.sessionId, e.payload.revision])).toEqual([["planner.proposed", session.id, 1]]);
    const pushed = (kind: "approval" | "inbox") => ui.inbox.some((m) => "type" in m && m.type === kind && "event" in m && (m.event as BusEvent).type === "planner.proposed");
    await until(() => pushed("approval"));
    await until(() => pushed("inbox"));
    const list = await ui.call<InboxList>("inbox.list");
    expect(list.plans).toEqual([expect.objectContaining({ id: `${session.id}:proposed:1`, kind: "proposed", sessionId: session.id, total: 2, done: 0 })]);
    expect(list.chats.map((x) => x.id)).toContain(session.conversationId);
    await ui.call("inbox.seen", { ids: [`${session.id}:proposed:1`] });
    expect((await ui.call<InboxList>("inbox.list")).plans).toEqual([]);
    ui.ws.close();
  });
});

describe("the restart rule through the Core", () => {
  it("a plan that was running when the Core stopped is paused (restart) at the next start, its step back to do; nothing is sent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-planner-"));
    dirs.push(dir);
    let b = await boot({ dataDir: dir });
    const { session } = await b.ui.call<{ session: PlannerSession }>("planner.start", {});
    proposeIn(b.c, session.id, b.team);
    b.lead.gate(); // never released: the run is still going when the Core stops
    await b.ui.call("planner.accept", { sessionId: session.id, revision: 1, team: { kind: "existing", teamId: b.team.id } });
    await until(() => b.lead.prompts.length === 1);
    b.ui.ws.close();
    await b.c.close();
    core = undefined;

    b = await boot({ dataDir: dir });
    const s = b.c.planner.get(session.id)!;
    expect(s).toMatchObject({ state: "paused", reason: "restart" });
    expect(s.steps[0]!.state).toBe("todo");
    await sleep(50);
    expect(b.lead.prompts).toHaveLength(0);
    expect(b.c.store.events(s.conversationId, 0, ["planner.state"]).map((e) => (e.payload as PlannerStatePayload).reason).at(-1)).toBe("restart");
    b.ui.ws.close();
  });
});
