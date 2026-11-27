/**
 * The Hub (docs/architecture.md 5.4): how agents reach each other.
 *
 * - Four tools: agents_list, agent_delegate, knowledge_search, ask_user. External agents
 *   get them as an MCP server (`t3lab hub`, stdio, relayed to the Hub listener with a
 *   token of their session); the native agent gets three of them from the tool host
 *   (plus the knowledge__search it already has: the same tool).
 * - Tokens: one per external agent session, created when the Harness starts the session
 *   and deleted when it ends. A token acts only for the session's run while that run is
 *   active: between runs and after the session, every call is refused. A token can call
 *   the four tools in its run's project and nothing else (it is not a UI, CLI or device token).
 * - agent_delegate: a child run of the target agent in a child chat, linked to the parent
 *   run. Guards: depth limit, no cycles, one delegate at a time per run, the child
 *   inherits what is left of the parent's run guards, and stopping the parent stops the
 *   child. The child's writes go to the parent chat's change set and its approvals are
 *   asked in the parent chat ("via <agent>"): the Runner does that through RunInfo.home.
 * - Agents with a Google consumer sign-in are never offered or accepted (4.3 rule 9).
 */
import { randomBytes } from "node:crypto";
import {
  delegateSummary,
  delegateSummaryLine,
  HUB_DEFAULTS,
  HUB_SERVER_NAME,
  summarizeRun,
  type Actor,
  type AgentDelegatedPayload,
  type AgentDescriptor,
  type AgentReturnedPayload,
  type HubAgentInfo,
  type HubToolName,
  type MessageCreatedPayload,
  type QuestionAnsweredPayload,
  type QuestionAskedPayload,
  type RunStartedPayload,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { StdioServerSpec, ToolRunResult } from "../agents/runtime.js";
import type { AgentStateStore } from "../agents/state.js";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import { SendError, type HubLink, type Runner, type RunInfo } from "../orchestrator/runner.js";
import type { ToolOutput } from "../tools/types.js";

/** The Hub tools as tool host ids (what a run's tool.call events show). */
export const HUB_TOOL_IDS: Record<HubToolName, string> = {
  agents_list: "hub__agents_list",
  agent_delegate: "hub__agent_delegate",
  ask_user: "hub__ask_user",
  // The project's knowledge search is the existing tool, with its citations.
  knowledge_search: "knowledge__search",
};

export interface HubOptions {
  store: Store;
  bus: EventBus;
  runner: Runner;
  /** The user's "Can be delegated to" switches; memory only without it (tests). */
  state?: AgentStateStore;
  /** The `t3lab hub` relay: program and arguments. Without it external agents get no Hub. */
  relay?: () => { command: string; args: string[] } | undefined;
  /** Port of the Hub listener (known once it listens). */
  port?: () => number;
  /** Account and model for a native delegate when the calling agent has none (the agent profile). */
  nativeModel?: () => { accountId: string; model: string } | undefined;
  maxDepth?: number;
  askTimeoutMs?: number;
}

interface Grant {
  conversationId: string;
  agentId: string;
  /** The session's active run; calls are refused while there is none. */
  runId?: string;
}

interface Question {
  homeConversationId: string;
  runId: string;
  resolve: (r: QuestionAnsweredPayload) => void;
}

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });

export class Hub implements HubLink {
  readonly maxDepth: number;
  readonly askTimeoutMs: number;
  private readonly grants = new Map<string, Grant>();
  private readonly bySession = new Map<string, string>();
  private readonly questions = new Map<string, Question>();
  /** One child chat per parent chat and delegate agent, so a delegate keeps its context. */
  private readonly childChats = new Map<string, string>();
  private readonly delegatableMem = new Map<string, boolean>();

  constructor(private readonly o: HubOptions) {
    this.maxDepth = o.maxDepth ?? HUB_DEFAULTS.maxDepth;
    this.askTimeoutMs = o.askTimeoutMs ?? HUB_DEFAULTS.askTimeoutMs;
    o.runner.setHub(this);
  }

  /* ── Tokens (HubLink) ── */

  sessionServer(conversationId: string, agentId: string): StdioServerSpec | undefined {
    const relay = this.o.relay?.();
    const port = this.o.port?.() ?? 0;
    if (!relay || !port) return undefined;
    this.revokeSession(conversationId, agentId);
    const token = randomBytes(24).toString("base64url");
    this.grants.set(token, { conversationId, agentId });
    this.bySession.set(`${conversationId}|${agentId}`, token);
    return {
      name: HUB_SERVER_NAME,
      command: relay.command,
      args: [...relay.args],
      env: [
        { name: "T3_HUB_PORT", value: String(port) },
        { name: "T3_HUB_TOKEN", value: token },
      ],
    };
  }

  bindRun(conversationId: string, agentId: string, runId: string): void {
    const t = this.bySession.get(`${conversationId}|${agentId}`);
    const g = t ? this.grants.get(t) : undefined;
    if (g) g.runId = runId;
  }

  endRun(runId: string): void {
    for (const g of this.grants.values()) if (g.runId === runId) delete g.runId;
    // Questions of the run end with it.
    for (const [id, q] of this.questions) if (q.runId === runId) this.finishQuestion(id, "cancelled");
  }

  revokeSession(conversationId: string, agentId: string): void {
    const key = `${conversationId}|${agentId}`;
    const t = this.bySession.get(key);
    if (t) this.grants.delete(t);
    this.bySession.delete(key);
  }

  /** The grant of a token, for the listener's upgrade check. */
  knows(token: string): boolean {
    return this.grants.has(token);
  }

  /** A Hub tool call from an external agent's MCP client. */
  async callFromMcp(token: string, name: string, args: unknown, signal?: AbortSignal): Promise<ToolRunResult> {
    const g = this.grants.get(token);
    if (!g) return { text: "This Hub token is not valid any more: the agent session ended.", isError: true, durationMs: 0 };
    if (!g.runId || !this.o.runner.run(g.runId)) return { text: "No run is active for this agent session. Hub tools work only while the agent answers a message.", isError: true, durationMs: 0 };
    const toolId = HUB_TOOL_IDS[name as HubToolName];
    if (!toolId) return { text: `Unknown Hub tool: ${name}`, isError: true, durationMs: 0 };
    return this.o.runner.runHubTool(g.runId, toolId, args, signal);
  }

  /* ── "Can be delegated to" ── */

  /** Default: on for the native agent and ACP agents; never for a Google sign-in. */
  delegatable(d: AgentDescriptor): boolean {
    if (d.googleLogin) return false;
    return this.o.state ? this.o.state.delegatable(d.id, true) : (this.delegatableMem.get(d.id) ?? true);
  }

  describe(d: AgentDescriptor): AgentDescriptor {
    return {
      ...d,
      delegatable: this.delegatable(d),
      ...(d.googleLogin ? { delegationLocked: "Signs in with a Google account: Google's terms do not allow other software to give it work, so it is never offered to other agents." } : {}),
    };
  }

  setDelegatable(id: string, on: boolean): AgentDescriptor {
    const a = this.o.runner.agents.get(id);
    if (!a) throw new SendError("not_found", `Unknown agent: ${id}`);
    if (a.descriptor.googleLogin && on) throw new SendError("bad_request", `${a.descriptor.name} signs in with a Google account and cannot be delegated to.`);
    if (this.o.state) this.o.state.setDelegatable(id, on);
    else this.delegatableMem.set(id, on);
    return this.describe(a.descriptor);
  }

  /** Agents a run may delegate to: ready, switched on, not the caller, never a Google sign-in. */
  targets(run: RunInfo): AgentDescriptor[] {
    return this.o.runner.agents.list().filter((d) => d.id !== run.agentId && d.status === "ready" && this.delegatable(d));
  }

  /* ── Tools ── */

  async call(tool: string, args: unknown, run: RunInfo, call: { callId?: string; callEventId?: string }, signal: AbortSignal): Promise<ToolOutput> {
    switch (tool) {
      case "agents_list":
        return this.agentsList(run);
      case "agent_delegate":
        return this.delegate(run, args, call, signal);
      case "ask_user":
        return this.askUser(run, args, signal);
      default:
        return fail(`Unknown Hub tool: ${tool}`);
    }
  }

  private agentsList(run: RunInfo): ToolOutput {
    const list: HubAgentInfo[] = this.targets(run).map((d) => ({
      id: d.id,
      name: d.name,
      kind: d.kind,
      ...(d.description ? { description: d.description } : {}),
      caps: { tools: d.caps.tools, images: d.caps.images, reasoning: d.caps.reasoning, choosesModel: d.caps.choosesModel },
      status: "ready",
    }));
    const note = run.depth >= this.maxDepth ? " You are at the delegation depth limit: agent_delegate will refuse." : "";
    return ok(`${list.length ? `${list.length} agent${list.length === 1 ? "" : "s"} can take a task with agent_delegate.` : "No other agent can take a task now."}${note}\n${JSON.stringify(list, null, 1)}`);
  }

  /** Account and model of a native delegate: the caller's own, the chat's last, or the agent profile. */
  private modelFor(run: RunInfo): { accountId: string; model: string } | undefined {
    for (let r: RunInfo | undefined = run; r; r = r.parentRunId ? this.o.runner.run(r.parentRunId) : undefined) {
      if (r.accountId && r.model) return { accountId: r.accountId, model: r.model };
    }
    const last = this.o.store.events(run.home.conversationId, 0, ["run.started"]).map((e) => e.payload as RunStartedPayload).reverse().find((p) => p.accountId && p.model);
    if (last?.accountId && last.model) return { accountId: last.accountId, model: last.model };
    return this.o.nativeModel?.();
  }

  private childChat(run: RunInfo, target: AgentDescriptor, task: string): string {
    const key = `${run.conversationId}|${target.id}`;
    const known = this.childChats.get(key);
    if (known && this.o.store.getConversation(known)) return known;
    const short = task.replace(/\s+/g, " ").trim();
    const c = this.o.store.createConversation(`↳ ${target.name}: ${short.length > 50 ? `${short.slice(0, 49)}…` : short}`, run.projectId);
    this.childChats.set(key, c.id);
    return c.id;
  }

  private async delegate(run: RunInfo, raw: unknown, call: { callId?: string; callEventId?: string }, signal: AbortSignal): Promise<ToolOutput> {
    const a = (raw ?? {}) as { agentId?: unknown; task?: unknown; context?: unknown; expectedOutput?: unknown };
    if (typeof a.agentId !== "string" || !a.agentId) return fail("agentId is required. Call agents_list to see who can take a task.");
    if (typeof a.task !== "string" || !a.task.trim()) return fail("task is required: say what the other agent should do.");
    const agentId = a.agentId;
    if (run.depth >= this.maxDepth) return fail(`Not delegated: the delegation depth limit (${this.maxDepth}) is reached. Do the task yourself, or tell the user.`);
    if (run.chain.includes(agentId)) return fail(`Not delegated: ${[...run.chain, agentId].join(" → ")} would be a cycle. Agents cannot hand a task back up their own chain.`);
    if (run.delegating) return fail("Not delegated: this run already waits for a delegate. One delegate at a time; wait for its answer first.");
    const empty = run.guard.exhausted();
    if (empty) return fail(`Not delegated: ${empty}.`);
    const all = this.o.runner.agents.get(agentId)?.descriptor;
    if (!all) return fail(`Unknown agent "${agentId}". Call agents_list to see who can take a task.`);
    if (all.googleLogin) return fail(`${all.name} signs in with a Google account and is never given work by other agents.`);
    const target = this.targets(run).find((d) => d.id === agentId);
    if (!target) return fail(`${all.name} cannot take a task now${all.status !== "ready" ? ` (${all.detail ?? "unavailable"})` : " (the user turned off \"Can be delegated to\")"}.`);
    const model = target.caps.choosesModel ? this.modelFor(run) : undefined;
    if (target.caps.choosesModel && !model) return fail(`${target.name} needs a provider and model, and none is known for this chat. Ask the user to pick one for the Assistant first.`);

    const task = a.task.trim();
    const prompt = [
      `Task from ${run.label}, delegated through T3Lab Harness:`,
      task,
      typeof a.context === "string" && a.context.trim() ? `\nContext:\n${a.context.trim()}` : "",
      typeof a.expectedOutput === "string" && a.expectedOutput.trim() ? `\nExpected output:\n${a.expectedOutput.trim()}` : "",
      "\nAnswer with the result only. Your answer goes back to the agent that asked.",
    ].filter(Boolean).join("\n");
    const childConversationId = this.childChat(run, target, task);
    const delegationId = `dlg_${ulid()}`;
    const callId = call.callId ?? delegationId;
    const toActor: Actor = { kind: "agent", id: target.id, label: target.name };
    const base = { conversationId: run.conversationId, runId: run.runId };

    let child: ReturnType<Runner["send"]>;
    run.delegating = true;
    try {
      try {
        child = this.o.runner.send({ conversationId: childConversationId, agentId, text: prompt, priority: "agent", parentRunId: run.runId, ...(model ?? {}) });
      } catch (err) {
        return fail(`Not delegated: ${err instanceof Error ? err.message : String(err)}`);
      }
      const delegated = this.o.bus.publish<AgentDelegatedPayload>({
        ...base, type: "agent.delegated", from: run.actor, to: toActor, ...(call.callEventId ? { causedBy: call.callEventId } : {}),
        payload: { delegationId, callId, agentId, agentLabel: target.name, task, childConversationId, childRunId: child.runId, depth: run.depth + 1 },
      });
      // Stopping the tool call (an MCP cancel) stops the child too; stopping the run does already.
      const stop = () => this.o.runner.cancel(child.runId);
      signal.addEventListener("abort", stop, { once: true });
      try {
        await child.done;
      } finally {
        signal.removeEventListener("abort", stop);
      }

      const evs = this.o.store.runEvents(child.runId);
      const summary = delegateSummary(summarizeRun(evs, { runId: child.runId }));
      const answer = evs.filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text).filter(Boolean).at(-1) ?? "";
      const text = answer.length > HUB_DEFAULTS.answerChars ? `${answer.slice(0, HUB_DEFAULTS.answerChars)}\n… cut at ${HUB_DEFAULTS.answerChars} of ${answer.length} characters` : answer;
      // The child's tokens count for the parent's budget too.
      run.guard.spend(summary.tokensIn + summary.tokensOut);
      this.o.bus.publish<AgentReturnedPayload>({
        ...base, type: "agent.returned", from: toActor, to: run.actor, causedBy: delegated.id,
        payload: { delegationId, callId, agentId, agentLabel: target.name, childConversationId, childRunId: child.runId, text, summary },
      });
      const line = `Run summary: ${target.name} ${delegateSummaryLine(summary)}.`;
      if (summary.status === "finished") return ok(`${target.name} answered:\n\n${text || "(no text)"}\n\n${line}`);
      return fail(`${target.name} did not finish the task${summary.endMessage ? `: ${summary.endMessage}` : ""}.${text ? `\n\nWhat it said:\n${text}` : ""}\n\n${line}`);
    } finally {
      run.delegating = false;
    }
  }

  /* ── ask_user ── */

  private async askUser(run: RunInfo, raw: unknown, signal: AbortSignal): Promise<ToolOutput> {
    const a = (raw ?? {}) as { question?: unknown; options?: unknown };
    if (typeof a.question !== "string" || !a.question.trim()) return fail("question is required.");
    const options = Array.isArray(a.options) ? a.options.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim().slice(0, 200)).slice(0, 6) : [];
    const questionId = `q_${ulid()}`;
    const delegated = run.home.runId !== run.runId;
    const expiresAt = new Date(Date.now() + this.askTimeoutMs).toISOString();
    // In the chat the user looks at, as an event of the asking run.
    this.o.bus.publish<QuestionAskedPayload>({
      conversationId: run.home.conversationId, runId: run.runId, type: "question.asked", from: run.actor, to: { kind: "user", id: "user", label: "You" },
      payload: {
        questionId, question: a.question.trim().slice(0, 4000), ...(options.length ? { options } : {}), agentLabel: run.label, expiresAt,
        ...(delegated ? { via: { agentId: run.agentId, label: run.label, conversationId: run.conversationId, runId: run.runId } } : {}),
      },
    });
    // Waiting for the user does not count for the wall clock (also of the parent runs).
    const resume = this.o.runner.waitForUser(run);
    let timer: NodeJS.Timeout | undefined;
    const onAbort = () => this.settle(questionId, { status: "cancelled" });
    try {
      const r = await new Promise<QuestionAnsweredPayload>((resolve) => {
        this.questions.set(questionId, { homeConversationId: run.home.conversationId, runId: run.runId, resolve });
        timer = setTimeout(() => this.settle(questionId, { status: "timeout" }), this.askTimeoutMs);
        timer.unref?.();
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      });
      if (r.status === "answered") return ok(`The user answered: ${r.answer}`);
      if (r.status === "timeout") return fail(`The user did not answer within ${Math.max(1, Math.round(this.askTimeoutMs / 60_000))} min. Go on without the answer, or stop and say what you need.`);
      return fail("The question was cancelled: the run was stopped.");
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resume();
    }
  }

  /** Ends a question once: records question.answered and wakes the waiting tool call. */
  private settle(questionId: string, r: { status: QuestionAnsweredPayload["status"]; answer?: string }): boolean {
    const q = this.questions.get(questionId);
    if (!q) return false;
    this.questions.delete(questionId);
    const payload: QuestionAnsweredPayload = { questionId, status: r.status, ...(r.answer !== undefined ? { answer: r.answer } : {}) };
    const from: Actor = r.status === "answered" ? { kind: "user", id: "user", label: "You" } : { kind: "system", id: "hub", label: "Hub" };
    this.o.bus.publish<QuestionAnsweredPayload>({ conversationId: q.homeConversationId, runId: q.runId, type: "question.answered", from, payload });
    q.resolve(payload);
    return true;
  }

  private finishQuestion(questionId: string, status: "timeout" | "cancelled"): void {
    this.settle(questionId, { status });
  }

  /**
   * The user's answer (UI only, `question.respond`). It answers this question and nothing
   * else: it can never resolve a permission request, so an agent cannot approve itself.
   */
  answer(questionId: string, answer: string): boolean {
    return this.settle(questionId, { status: "answered", answer });
  }

  /** Questions still waiting, so a UI that connects late can show them. */
  pendingQuestions(): string[] {
    return [...this.questions.keys()];
  }
}

