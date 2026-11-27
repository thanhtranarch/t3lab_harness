import {
  DEFAULT_GUARDS,
  NATIVE_AGENT_ID,
  type Actor,
  type AgentDescriptor,
  type BusEvent,
  type ChatMessage,
  type ActiveRun,
  type DrawingRef,
  type GuardSettings,
  type ImageAttachment,
  type MessageAttachment,
  type InferencePriority,
  type MessageCreatedPayload,
  type PermissionDecision,
  type PermissionRequestedPayload,
  type PermissionResolvedPayload,
  type ReasoningLevel,
  type RevitDocumentRef,
  type RunFailedPayload,
  type RunFinishedPayload,
  type RunStartedPayload,
  type ToolCallPayload,
  type ToolResultPayload,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import { NativeAgent, type NativeSettings } from "../agents/native.js";
import { AgentRegistry, type AgentSession, type ContextRequest, type EmitInput, type ToolRunResult } from "../agents/runtime.js";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { ToolHost } from "../tools/host.js";
import type { PermissionEngine } from "../tools/permissions.js";
import type { ToolOutput } from "../tools/types.js";
import type { ChangeSets, RevitRow } from "../changesets/changesets.js";
import { RunGuard, fmtDuration, limitsFor } from "./guards.js";
import { HISTORY_EVENT_TYPES, eventToMessage } from "../context/assembly.js";
import type { ContextEngine } from "../context/engine.js";

export interface SendInput {
  conversationId: string;
  /** The native agent when left out. */
  agentId?: string;
  accountId?: string;
  model?: string;
  text: string;
  images?: ImageAttachment[];
  /** Files, knowledge documents and text the user attached, already resolved by the Composer (step 17). */
  attachments?: MessageAttachment[];
  reasoning?: ReasoningLevel;
  /** Place in a local server's queue (4.5). The Runner's default when left out. */
  priority?: InferencePriority;
}

export interface DirectCallInput {
  toolId: string;
  args: unknown;
  projectId?: string;
  conversationId?: string;
  client?: string;
  signal?: AbortSignal;
}

export interface RunnerOptions {
  /** Model turns per run of the native agent, so a tool loop cannot run forever. */
  maxSteps?: number;
  /** Agents besides the native one (tests, and external agents from step 5). */
  agents?: AgentRegistry;
  /** The active profile of the native agent (self-improvement). */
  nativeSettings?: () => NativeSettings | undefined;
  /** The run guard settings (5.6), read at the start of every run and tool call. */
  guards?: () => GuardSettings;
  /** Change sets (5.8): staged writes for our tools, snapshots and undo for external agents. */
  changes?: ChangeSets;
  /** Queue priority of this Runner's runs: "chat" (default) for the user's chats, "background" for evals. */
  priority?: InferencePriority;
  /** Context assembly and compaction for the native agent (7.3, 7.4). Without it, the plain history is sent. */
  context?: ContextEngine;
}

/** A request the Runner refuses before it starts (unknown agent, missing model). */
export class SendError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

const USER: Actor = { kind: "user", id: "user", label: "You" };

/**
 * Every tool call must be followed by its result, or providers reject the history.
 * A run stopped mid-way can leave calls without results; give those an error result.
 * Results with no matching call (tools run from the CLI) are dropped for the same reason.
 */
export function closeOpenToolCalls(messages: ChatMessage[]): ChatMessage[] {
  const called = new Set(messages.flatMap((m) => (m.role === "assistant" ? m.parts.flatMap((p) => (p.type === "tool_call" ? [p.id] : [])) : [])));
  messages = messages.flatMap((m) => {
    if (m.role !== "tool") return [m];
    const parts = m.parts.filter((p) => p.type !== "tool_result" || called.has(p.callId));
    return parts.length ? [{ ...m, parts }] : [];
  });
  const out: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    out.push(m);
    if (m.role !== "assistant") continue;
    const callIds = m.parts.flatMap((p) => (p.type === "tool_call" ? [p.id] : []));
    if (!callIds.length) continue;
    const answered = new Set<string>();
    for (let j = i + 1; j < messages.length && messages[j]!.role === "tool"; j++) {
      for (const p of messages[j]!.parts) if (p.type === "tool_result") answered.add(p.callId);
    }
    const missing = callIds.filter((id) => !answered.has(id));
    if (missing.length) {
      out.push({ role: "tool", parts: missing.map((id) => ({ type: "tool_result" as const, callId: id, content: [{ type: "text" as const, text: "This tool call did not run because the run was stopped." }], isError: true })) });
    }
  }
  return out;
}
/** Title of the per-project chat where CLI tool calls are recorded. */
export const CLI_CHAT = "Agent CLI";

const SYSTEM: Actor = { kind: "system", id: "permissions", label: "Permissions" };

/**
 * Runs one user request with the agent the chat names: records the user message,
 * run.started and how the run ended, keeps one agent session per conversation,
 * and runs every tool call through the Permission Engine, whichever agent asks.
 */
export class Runner {
  private readonly active = new Map<string, AbortController>();
  /** permission.requested events still waiting for an answer, so a UI that connects late can show them. */
  private readonly openApprovals = new Map<string, BusEvent<PermissionRequestedPayload>>();
  readonly agents: AgentRegistry;
  private readonly sessions = new Map<string, Promise<AgentSession>>();
  /** Which agent each active run uses, so a kill switch can stop its runs. */
  private readonly runInfo = new Map<string, { agentId: string; conversationId: string; startedAt: string }>();
  /** The watchdog of each active run. */
  private readonly guards = new Map<string, RunGuard>();
  private readonly guardSettings: () => GuardSettings;
  private readonly changes: ChangeSets | undefined;
  private readonly priority: InferencePriority;
  private readonly context: ContextEngine | undefined;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    providers: ProviderRegistry,
    private readonly tools?: ToolHost,
    private readonly permissions?: PermissionEngine,
    opts: RunnerOptions = {},
  ) {
    this.agents = opts.agents ?? new AgentRegistry();
    this.guardSettings = opts.guards ?? (() => DEFAULT_GUARDS);
    this.changes = opts.changes;
    this.priority = opts.priority ?? "chat";
    this.context = opts.context;
    if (!this.agents.get(NATIVE_AGENT_ID)) {
      this.agents.add(new NativeAgent(providers, () => this.tools?.specs() ?? [], { ...(opts.maxSteps ? { maxSteps: opts.maxSteps } : {}), ...(opts.nativeSettings ? { settings: opts.nativeSettings } : {}) }));
    }
  }

  /** Rebuilds the model history from stored events: messages, tool calls and tool results, in order. */
  history(conversationId: string): ChatMessage[] {
    const out: ChatMessage[] = [];
    const conv = this.store.getConversation(conversationId);
    const project = conv?.projectId ? this.store.getProject(conv.projectId) : undefined;
    if (project?.instructions.trim()) out.push({ role: "system", parts: [{ type: "text", text: project.instructions }] });

    for (const e of this.store.events(conversationId, 0, HISTORY_EVENT_TYPES)) {
      const m = eventToMessage(e);
      if (m) out.push(m);
    }
    return closeOpenToolCalls(out);
  }

  /** Checks the request, starts the run and returns at once; progress arrives as bus events. */
  send(input: SendInput): { runId: string; messageId: string; done: Promise<void> } {
    const agentId = input.agentId ?? NATIVE_AGENT_ID;
    const agent = this.agents.get(agentId);
    if (!agent) throw new SendError("not_found", `Unknown agent: ${agentId}`);
    const d: AgentDescriptor = agent.descriptor;
    if (d.status !== "ready") throw new SendError("bad_request", `${d.name} is not available${d.detail ? `: ${d.detail}` : ""}`);
    if (d.caps.choosesModel && (!input.accountId || !input.model)) throw new SendError("bad_request", `${d.name} needs a provider account and a model`);
    if (input.images?.length && !d.caps.images) throw new SendError("bad_request", `${d.name} does not accept images`);
    const conv = this.store.getConversation(input.conversationId);
    if (!conv) throw new SendError("not_found", `Unknown conversation: ${input.conversationId}`);

    const runId = `run_${ulid()}`;
    const userMessageId = `msg_${ulid()}`;
    const base = { conversationId: input.conversationId, runId };
    const project = conv.projectId ? this.store.getProject(conv.projectId) : undefined;
    const target: Actor = d.caps.choosesModel ? { kind: "model", id: `${input.accountId}:${input.model}`, label: input.model! } : { kind: "agent", id: agentId, label: d.name };

    // The first message names the conversation, like Claude.ai does.
    if (conv.title === "New chat") this.store.renameConversation(conv.id, input.text.slice(0, 60).replace(/\s+/g, " ").trim());

    this.bus.publish<MessageCreatedPayload>({ ...base, type: "message.created", from: USER, payload: { messageId: userMessageId, role: "user", text: input.text, ...(input.images?.length ? { images: input.images } : {}), ...(input.attachments?.length ? { attachments: input.attachments } : {}) } });
    const started = this.bus.publish<RunStartedPayload>({
      ...base, type: "run.started", from: USER, to: target,
      payload: { ...(agentId !== NATIVE_AGENT_ID ? { agentId } : {}), ...(input.accountId ? { accountId: input.accountId } : {}), ...(input.model ? { model: input.model } : {}) },
    });

    const ac = new AbortController();
    this.active.set(runId, ac);
    this.runInfo.set(runId, { agentId, conversationId: input.conversationId, startedAt: new Date().toISOString() });
    const guard = new RunGuard(limitsFor(this.guardSettings(), input.accountId, agentId), ac);
    this.guards.set(runId, guard);
    guard.start();
    const t0 = Date.now();
    const rootFolder = project?.rootFolder ?? null;

    const done = (async () => {
      let outcome: { finishReason: string; inputTokens?: number; outputTokens?: number; failed?: RunFailedPayload };
      try {
        const key = `${input.conversationId}|${agentId}`;
        let session = this.sessions.get(key);
        // An external agent whose process ended starts again with a new session.
        if (session && !(await session.then((s) => s.alive?.() ?? true, () => false))) {
          this.sessions.delete(key);
          session = undefined;
        }
        if (!session) {
          session = agent.start({ conversationId: input.conversationId, cwd: rootFolder });
          this.sessions.set(key, session);
          session.catch(() => this.sessions.delete(key)); // a failed start is tried again next time
        }
        outcome = await (await session).prompt(
          { text: input.text, ...(input.images ? { images: input.images } : {}), ...(input.attachments?.length ? { attachments: input.attachments } : {}), ...(input.accountId ? { accountId: input.accountId } : {}), ...(input.model ? { model: input.model } : {}), ...(input.reasoning ? { reasoning: input.reasoning } : {}) },
          {
            runId,
            conversationId: input.conversationId,
            startedId: started.id,
            signal: ac.signal,
            emit: <P>(e: EmitInput<P>) => this.bus.publish<P>({ ...base, ...e }),
            history: () => this.history(input.conversationId),
            ...(this.context ? { context: (o: ContextRequest) => this.context!.prepare({ ...o, conversationId: input.conversationId, runId, signal: ac.signal }) } : {}),
            runTool: (call, from) => this.runTool(base, from, input.conversationId, rootFolder, call, ac.signal, this.changes?.settings().stageWrites ?? false),
            askPermission: (req, causedBy) => this.agentPermission(base, req, causedBy, ac.signal),
            guards: guard,
            priority: input.priority ?? this.priority,
            ...(this.changes ? { writeFile: (path: string, text: string, from: Actor) => this.changes!.writeWithUndo(input.conversationId, path, text, from, runId).then(() => {}) } : {}),
          },
        );
      } catch (err) {
        outcome = { finishReason: "error", failed: { code: "internal", message: err instanceof Error ? err.message : String(err), retryable: false } };
      } finally {
        this.active.delete(runId);
        this.runInfo.delete(runId);
        this.guards.delete(runId);
        guard.dispose();
      }

      const usage = { inputTokens: outcome.inputTokens ?? 0, outputTokens: outcome.outputTokens ?? 0 };
      // A guard aborts the run too, but the run ends as failed with the guard's code, not as cancelled.
      if (guard.failure) {
        this.bus.publish<RunFailedPayload>({ ...base, type: "run.failed", from: target, causedBy: started.id, payload: guard.failure, meta: { durationMs: Date.now() - t0 } });
      } else if (ac.signal.aborted) {
        this.bus.publish({ ...base, type: "run.cancelled", from: USER, causedBy: started.id, payload: {} });
      } else if (outcome.failed) {
        this.bus.publish<RunFailedPayload>({ ...base, type: "run.failed", from: target, causedBy: started.id, payload: outcome.failed });
      } else {
        this.bus.publish<RunFinishedPayload>({ ...base, type: "run.finished", from: target, causedBy: started.id, payload: { finishReason: outcome.finishReason, ...usage }, meta: { durationMs: Date.now() - t0 } });
      }
    })();

    return { runId, messageId: userMessageId, done };
  }

  /** Ends the sessions of one agent (its kill switch), or of every agent (on shutdown). Running turns are cancelled first. */
  async closeSessions(agentId?: string): Promise<void> {
    const keys = [...this.sessions.keys()].filter((k) => agentId === undefined || k.endsWith(`|${agentId}`));
    for (const [runId, info] of this.runInfo) if (agentId === undefined || info.agentId === agentId) this.active.get(runId)?.abort();
    const all = keys.map((k) => this.sessions.get(k)!);
    for (const k of keys) this.sessions.delete(k);
    await Promise.all(all.map((s) => s.then((x) => x.close()).catch(() => {})));
  }

  private async runTool(
    base: { conversationId: string; runId: string },
    model: Actor,
    conversationId: string,
    rootFolder: string | null,
    call: { id: string; name: string; args: unknown },
    signal: AbortSignal,
    stage = false,
  ): Promise<ToolRunResult> {
    const tool = this.tools?.find(call.name);
    const toolActor: Actor = { kind: "tool", id: call.name, label: tool?.title ?? tool?.name ?? call.name };
    const t0 = Date.now();
    const result = (text: string, isError: boolean, causedBy: string, refs?: DrawingRef[]) => {
      const durationMs = Date.now() - t0;
      const r = refs?.length ? { refs: refs.slice(0, 100) } : {};
      this.bus.publish<ToolResultPayload>({ ...base, type: isError ? "tool.error" : "tool.result", from: toolActor, to: model, causedBy, payload: { callId: call.id, toolId: call.name, text, isError, durationMs, ...r } });
      return { text, isError, durationMs, ...r };
    };

    if (!tool || !this.tools) {
      const ev = this.bus.publish<ToolCallPayload>({ ...base, type: "tool.call", from: model, to: toolActor, payload: { callId: call.id, toolId: call.name, server: "?", name: call.name, args: call.args, risk: "write" } });
      return result(`Unknown tool: ${call.name}`, true, ev.id);
    }

    // With change sets on, a staged tool only proposes; Apply is the user's approval (5.8).
    // Revit write tools always stage (also for CLI calls and with file staging off): the
    // model never changes without the user's Apply.
    const staged = !!tool.staged && !!this.changes && (tool.server === "revit" || (stage && !!rootFolder));
    const callEv = this.bus.publish<ToolCallPayload>({
      ...base, type: "tool.call", from: model, to: toolActor,
      payload: { callId: call.id, toolId: tool.id, server: tool.server, name: tool.name, args: call.args, risk: tool.risk, ...(staged ? { staged: true } : {}) },
    });

    if (!staged && (this.permissions?.needsAsk(conversationId, tool) ?? tool.risk !== "read")) {
      if (!this.permissions) {
        return result("This tool changes data and no one is available to approve it.", true, callEv.id);
      }
      const d = await this.askUser(base, { callId: call.id, toolId: tool.id, server: tool.server, name: tool.name, args: call.args, risk: tool.risk }, callEv.id, signal);
      if (d === "deny") {
        return result("The user did not allow this tool call. Do not try it again; ask the user what to do instead.", true, callEv.id);
      }
    }

    // Tool timeout (5.6): the clock starts after the approval. Revit tools get a longer limit.
    const s = this.guardSettings();
    const limit = tool.server === "revit" ? s.revitToolTimeoutMs : s.toolTimeoutMs;
    const tc = new AbortController();
    const onAbort = () => tc.abort();
    if (signal.aborted) tc.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;
    const late = new Promise<ToolOutput>((resolve) => {
      if (!limit) return;
      timer = setTimeout(() => {
        timedOut = true;
        tc.abort();
        resolve({ text: `Stopped: ${tool.title ?? tool.name} ran longer than ${fmtDuration(limit)}.`, isError: true });
      }, limit);
    });
    try {
      // Reads see the overlay whenever staging is on; writes of staged tools go to it.
      const staging = stage && this.changes && rootFolder ? { staging: this.changes.staging(conversationId, model, base.runId) } : {};
      const changes = this.changes;
      const revit = changes ? { revitStaging: { stage: (doc: RevitDocumentRef, rows: RevitRow[]) => changes.stageRevit(conversationId, doc, rows, model, base.runId) } } : {};
      const out = await Promise.race([this.tools.call(tool.id, call.args, { conversationId, rootFolder, signal: tc.signal, actorLabel: model.label ?? model.id, ...staging, ...revit }), late]);
      const r = result(out.text, out.isError, callEv.id, out.refs);
      if (timedOut) this.guards.get(base.runId)?.stop("tool_timeout", out.text);
      return r;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  }

  /** Asks the user through the Permission Engine and records the question and the answer. */
  private async askUser(base: { conversationId: string; runId: string }, req: Omit<PermissionRequestedPayload, "requestId">, causedBy: string | undefined, signal: AbortSignal): Promise<PermissionDecision> {
    const { requestId, decision } = this.permissions!.ask(base.conversationId, req.toolId, signal);
    const asked = this.bus.publish<PermissionRequestedPayload>({ ...base, type: "permission.requested", from: SYSTEM, to: USER, ...(causedBy ? { causedBy } : {}), payload: { requestId, ...req } });
    this.openApprovals.set(requestId, asked);
    // Time spent waiting for the user does not count for the wall clock.
    const guard = this.guards.get(base.runId);
    guard?.waitStart();
    let d: PermissionDecision;
    try {
      d = await decision;
    } finally {
      guard?.waitEnd();
      this.openApprovals.delete(requestId);
    }
    this.bus.publish<PermissionResolvedPayload>({ ...base, type: "permission.resolved", from: USER, ...(causedBy ? { causedBy } : {}), payload: { requestId, callId: req.callId, decision: d } });
    return d;
  }

  /**
   * An agent's own permission request (ACP): always the user's decision, unless the
   * user already allowed this kind of action for the chat. Without a Permission
   * Engine nobody can answer, so it is denied.
   */
  private async agentPermission(base: { conversationId: string; runId: string }, req: Omit<PermissionRequestedPayload, "requestId" | "risk">, causedBy: string | undefined, signal: AbortSignal): Promise<PermissionDecision> {
    if (!this.permissions) return "deny";
    if (!this.permissions.needsAsk(base.conversationId, { id: req.toolId, server: req.server, name: req.name, description: "", inputSchema: {}, risk: "write" })) return "allow_conversation";
    return this.askUser(base, { ...req, risk: "write" }, causedBy, signal);
  }

  pendingApprovals(): BusEvent<PermissionRequestedPayload>[] {
    return [...this.openApprovals.values()];
  }

  /**
   * Runs one tool outside a model turn (the `t3lab` CLI). It goes through the same
   * permission engine and is recorded in a per-project "Agent CLI" chat.
   * Tool ids may be given as `files__read`, `files.read`, or `read` if unique.
   */
  async callTool(input: DirectCallInput): Promise<{ text: string; isError: boolean; durationMs: number; conversationId: string }> {
    const toolId = this.resolveToolId(input.toolId);
    let conv = input.conversationId ? this.store.getConversation(input.conversationId) : undefined;
    if (input.conversationId && !conv) throw new Error(`Unknown conversation: ${input.conversationId}`);
    if (!conv) {
      const project = input.projectId ? this.store.getProject(input.projectId) : this.store.listProjects()[0];
      if (!project) throw new Error(input.projectId ? `Unknown project: ${input.projectId}` : "No project exists yet");
      conv = this.store.listConversations(project.id).find((c) => c.title === CLI_CHAT) ?? this.store.createConversation(CLI_CHAT, project.id);
    }
    const project = conv.projectId ? this.store.getProject(conv.projectId) : undefined;
    const client = input.client?.trim() || "agent";
    const actor: Actor = { kind: "agent", id: `cli:${client}`, label: `${client} (CLI)` };
    const base = { conversationId: conv.id, runId: `cli_${ulid()}` };
    const out = await this.runTool(base, actor, conv.id, project?.rootFolder ?? null, { id: `cli_${ulid()}`, name: toolId, args: input.args }, input.signal ?? new AbortController().signal);
    return { ...out, conversationId: conv.id };
  }

  private resolveToolId(given: string): string {
    const all = this.tools?.list() ?? [];
    const exact = all.find((t) => t.id === given || `${t.server}.${t.name}` === given);
    if (exact) return exact.id;
    const byName = all.filter((t) => t.name === given);
    if (byName.length === 1) return byName[0]!.id;
    if (byName.length > 1) throw new Error(`"${given}" matches ${byName.map((t) => `${t.server}.${t.name}`).join(", ")}. Use the full name.`);
    return given; // runTool reports it as an unknown tool
  }

  /** Runs in progress, so the UI can ask before an update restarts the app. */
  activeRuns(): ActiveRun[] {
    return [...this.runInfo].filter(([runId]) => this.active.has(runId)).map(([runId, i]) => ({ runId, conversationId: i.conversationId, agentId: i.agentId, startedAt: i.startedAt }));
  }

  cancel(runId: string): boolean {
    const ac = this.active.get(runId);
    if (!ac) return false;
    ac.abort();
    return true;
  }
}
