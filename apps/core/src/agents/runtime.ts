/**
 * The seam every agent goes through (docs/architecture.md 5.2). The Runner owns the
 * run: it records the user message, run.started and how the run ended. An agent's
 * session only does the turn, through a context that publishes its events and runs
 * tools with the same Permission Engine for every kind of agent.
 */
import type { AgentInstallTarget } from "./install.js";
import type { RunGuards } from "../orchestrator/guards.js";
import { NATIVE_AGENT_ID, FEATURE_OFF_MESSAGE, POLICY_OFF_MESSAGE, type AgentRuntimeSettings, type FallbackReason, type FallbackSide } from "@t3lab/protocol";
import type { Actor, AgentCheck, InferencePriority, AgentDescriptor, BusEvent, ChatMessage, DrawingRef, EventMeta, EventType, ImageAttachment, KnowledgeToolResult, MessageAttachment, ModelPool, PermissionDecision, ReasoningLevel, RunFailedPayload, ToolRisk, ToolSpec } from "@t3lab/protocol";

/** What the native agent asks the context engine for. */
export interface ContextRequest {
  accountId: string;
  model: string;
  /** Harness instructions (agent profile). */
  instructions?: string;
  toolResultChars?: number;
  tools?: ToolSpec[];
  /** Tools on demand (toolLoading.ts): the index of every tool, sent with the loaded definitions. */
  toolIndex?: { text: string; loaded: number; indexed: number };
}

export interface AgentStartOptions {
  conversationId: string;
  /** The project folder, where an external agent works; null when the project has none. */
  cwd: string | null;
  /**
   * The Hub (5.4) as a stdio MCP server for this session: the `t3lab hub` relay with a
   * token of its own. External agents add it to session/new; the native agent ignores it.
   */
  hubServer?: StdioServerSpec;
  /** Aborts a start that is still under way (initialize, session/new). */
  signal?: AbortSignal;
}

/** A stdio MCP server in the shape ACP's session/new takes it. */
export interface StdioServerSpec {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
}

export interface AgentPrompt {
  text: string;
  images?: ImageAttachment[];
  /** Attachments of the user message (step 17). The native agent reads them from the history; external agents get them as content blocks. */
  attachments?: MessageAttachment[];
  /** Set for agents whose caps.choosesModel is true. */
  accountId?: string;
  model?: string;
  reasoning?: ReasoningLevel;
  /**
   * "Answer only from sources" (Knowledge 3). The native agent searches first and answers only
   * from cited passages; external agents get the rule as text, which they may not follow.
   */
  grounded?: boolean;
  /** CLI mode: short plain answers, no UI blocks, tighter token savers (lean.ts). */
  lean?: boolean;
  /** Auto model: the pool to pick this message's model from (the native agent; accountId and model are then not set). */
  autoPool?: ModelPool;
  /**
   * Text added after the harness instructions for this run only (agent teams: the lead's roster
   * brief, a member's role). The native agent appends it; external agents get it in front of the message instead.
   */
  instructionsExtra?: string;
}

export interface EmitInput<P = unknown> {
  type: EventType;
  from: Actor;
  to?: Actor;
  causedBy?: string;
  payload: P;
  meta?: EventMeta;
}

export interface ToolRunResult {
  text: string;
  isError: boolean;
  durationMs: number;
  refs?: DrawingRef[];
  knowledge?: KnowledgeToolResult;
}

export interface TurnContext {
  runId: string;
  conversationId: string;
  /** The run.started event; events of the turn point to it. */
  startedId: string;
  signal: AbortSignal;
  /** Publishes one event of this run on the bus (stored unless it is a delta). */
  emit<P>(e: EmitInput<P>): BusEvent<P>;
  /** The conversation so far as model messages, with project instructions first. */
  history(): ChatMessage[];
  /**
   * The native agent's request (7.3): harness and project instructions, memories,
   * summary of older turns, then the conversation. May summarise older turns first
   * (7.4). Missing when the Core has no context engine: use history().
   */
  context?(opts: ContextRequest): Promise<ChatMessage[]>;
  /**
   * The harness tools this run may offer to its model: every tool, less what the agent's tool
   * list (an agent preset) or the run (a wizard test: reads only) leaves out. Missing: all tools.
   * The Runner also refuses a call to a tool outside it, so a model cannot call around the list.
   */
  tools?(): ToolSpec[];
  /**
   * Runs a harness tool: tool.call, permission if it writes, tool.result. `parent`: the call is made
   * by a Code Mode script; its events point to the harness__code_run call (envelope parentId and
   * payload parentCallId), and they never go back to the model as messages.
   */
  runTool(call: { id: string; name: string; args: unknown }, from: Actor, opts?: { parent?: { eventId: string; callId: string } }): Promise<ToolRunResult>;
  /** The risk class of a harness tool (Code Mode: search results and the script's write policy). Missing: unknown. */
  toolRisk?(name: string): ToolRisk | undefined;
  /**
   * The agent wants to do something itself (an ACP permission request, a file write
   * through the client). Asks the user through the Permission Engine; `causedBy` is
   * the tool.call event it belongs to.
   */
  askPermission(req: { callId: string; toolId: string; server: string; name: string; args: unknown; risk?: ToolRisk; /** The ACP tool kind, or "fs_write". */ kind?: string; /** Files the action names (absolute, or relative to the project folder). */ paths?: string[] }, causedBy?: string): Promise<PermissionDecision>;
  /**
   * A model request would fall back from a local server to a cloud account (4.5): asks the user
   * once per chat (or uses "always for this project"). Missing: nobody can answer, so it is refused.
   */
  consent?(from: FallbackSide, to: FallbackSide, reason: FallbackReason, detail: string): Promise<"chat" | "project" | "deny">;
  /** Place of this run's model requests in a local server's queue (4.5): chat, agent or background. */
  priority: InferencePriority;
  /** The run guards (5.6): limits for this run, and stop() to end it with a guard code. */
  guards: RunGuards;
  /**
   * Writes a file the user allowed an external agent to write, after keeping a
   * snapshot of the old text so the user can Undo it (5.8). Path relative to the
   * project folder. Missing when there are no change sets: write directly.
   */
  writeFile?(path: string, text: string, from: Actor): Promise<void>;
}

/** How a turn ended; the Runner turns it into run.finished or run.failed. */
export interface TurnOutcome {
  finishReason: string;
  inputTokens?: number;
  outputTokens?: number;
  failed?: RunFailedPayload;
}

export interface AgentSession {
  prompt(input: AgentPrompt, ctx: TurnContext): Promise<TurnOutcome>;
  close(): Promise<void>;
  /** False once the session cannot take another prompt (its process ended); the Runner starts a new one. */
  alive?(): boolean;
  /**
   * Switches the external agent's own sandbox and approvals (9.3). Agents that offer no such mode
   * stay in the mode they started in.
   */
  setAccess?(access: AgentAccess): Promise<void>;
}

/**
 * What an external agent's own tools may do: "full" without its sandbox and approvals (Auto: Codex
 * "agent-full-access", Claude Code "bypassPermissions"), "own" the mode it started in, or "ask" before
 * every change (an isolated or a read-only run: Codex "read-only", Claude Code "default").
 */
export type AgentAccess = "full" | "own" | "ask";

/**
 * What an agent may reach (agent presets, Builder → Agents). The Runner applies it to every run
 * of the agent: the tools offered to the model, the tool calls it runs and knowledge search.
 */
export interface AgentScope {
  /** Whether the agent may use this harness tool. */
  allowsTool(tool: { id: string; server: string; risk: ToolRisk }): boolean;
  /** Knowledge bases its knowledge search may read; undefined: every base of the chat's project. */
  knowledgeBases?: string[];
}

export interface AgentRuntime {
  readonly descriptor: AgentDescriptor;
  /** Limits on tools and knowledge (agent presets); none: everything. */
  readonly scope?: AgentScope;
  /** The account and model the agent always runs with (agent presets; caps.choosesModel is false). */
  readonly fixedModel?: { accountId: string; model: string };
  /** The pool an Auto agent preset picks its model from per message (caps.choosesModel is false). */
  readonly autoPool?: ModelPool;
  /** The discipline profile id of an agent preset made from one (run.started records it). */
  readonly discipline?: string;
  /** The per-agent switch (external agents). */
  setEnabled?(enabled: boolean, acceptNotice?: boolean): AgentDescriptor;
  /** The program path and environment variables the user set (external command agents); undefined clears them. */
  setRuntime?(r: AgentRuntimeSettings | undefined): AgentDescriptor;
  /** Passive health check (external agents). */
  check?(): Promise<AgentCheck>;
  /** Install's steps for this agent (known agents with package-manager steps). */
  installTarget?(): AgentInstallTarget | undefined;
  /** One session per conversation; external agents keep their process and session here. */
  start(opts: AgentStartOptions): Promise<AgentSession>;
}

/** The agents the Core knows, by id. */
export class AgentRegistry {
  private readonly agents = new Map<string, AgentRuntime>();
  /** The IT policy's externalAgents check; undefined allows every agent. */
  private allowed?: (id: string) => boolean;

  /** The External agents feature switch is off (not by the policy). */
  private switchedOff?: () => boolean;

  setSwitch(off: () => boolean): void {
    this.switchedOff = off;
  }

  /** Sets the IT policy check. The built-in agent is always allowed. */
  setPolicy(allowed: (id: string) => boolean): void {
    this.allowed = allowed;
  }

  /**
   * Why the IT policy does not allow this agent, or undefined when it may run. Native agents
   * (the built-in one and agent presets) are not external agents: the policy's provider rules
   * apply to their accounts instead.
   */
  blocked(id: string): string | undefined {
    if (id === NATIVE_AGENT_ID || this.agents.get(id)?.descriptor.kind === "native") return undefined;
    if (this.allowed && !this.allowed(id)) return POLICY_OFF_MESSAGE;
    return this.switchedOff?.() ? FEATURE_OFF_MESSAGE : undefined;
  }

  /** The agent's descriptor with the policy applied, or undefined when there is no such agent. */
  descriptor(id: string): AgentDescriptor | undefined {
    const a = this.agents.get(id);
    return a ? this.describe(a.descriptor) : undefined;
  }

  /** A descriptor with the policy applied: a blocked agent is unavailable, off and managed. */
  describe(d: AgentDescriptor): AgentDescriptor {
    const why = this.blocked(d.id);
    return why ? { ...d, status: "unavailable", detail: why, enabled: false, managed: true } : d;
  }

  add(agent: AgentRuntime): this {
    this.agents.set(agent.descriptor.id, agent);
    return this;
  }

  get(id: string): AgentRuntime | undefined {
    return this.agents.get(id);
  }

  remove(id: string): boolean {
    return this.agents.delete(id);
  }

  /** The built-in agent first, then the others in the order they were added. */
  list(): AgentDescriptor[] {
    const all = [...this.agents.values()].map((a) => this.describe(a.descriptor));
    return [...all.filter((a) => a.kind === "native"), ...all.filter((a) => a.kind !== "native")];
  }
}
