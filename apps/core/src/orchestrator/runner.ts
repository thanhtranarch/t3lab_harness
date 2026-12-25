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
  type ToolRisk,
  type PermissionRequestedPayload,
  type PermissionResolvedPayload,
  type ReasoningLevel,
  type RunFailedPayload,
  type RunFinishedPayload,
  type RevitDocumentRef,
  type RevitPreview,
  type RunStartedPayload,
  type ToolCallPayload,
  type ToolResultPayload,
  type KnowledgeToolResult,
  type IssueDraft,
  type ToolInfo,
  type ToolSpec,
  type A2aPublishMode,
  type PermissionAgent,
  type PermissionCall,
  type PermissionMode,
  type PermissionVerdict,
  type OpsRun,
  type RunWaitReason,
  type AgentStatusPayload,
  type ScheduleLimits,
  acceptEditsAsks,
  alwaysAsks,
  DESKTOP_CONTROL_SERVER,
  hardListReason,
  cleanDenyReason,
  deniedText,
  argValues,
  protectedWritePath,
  isProjectSettingsPath,
  remoteCallVerdict,
  webCallVerdict,
  webStagedText,
  webWaitingText,
  WEB_LIMITS,
  type WebMode,
  CODE_RUN_TOOL,
  RECIPE_ACTOR_PREFIX,
  driftText,
  formatScriptResult,
  recipeDrift,
  recipeProgram,
  recipeWriteKey,
  type Recipe,
  type RecipeInputValue,
  acpKindRisk,
} from "@t3lab/protocol";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { ulid } from "ulid";
import { NativeAgent, type NativeAgentOptions, type NativeSettings } from "../agents/native.js";
import { AgentRegistry, type AgentScope, type AgentSession, type ContextRequest, type EmitInput, type StdioServerSpec, type ToolRunResult } from "../agents/runtime.js";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { ToolHost } from "../tools/host.js";
import type { PermissionEngine } from "../tools/permissions.js";
import type { ToolOutput } from "../tools/types.js";
import type { ChangeSets } from "../changesets/changesets.js";
import { WebWriteTracker } from "../web/writes.js";
import type { PreviewRow } from "../hosts/preview.js";
import { deleteSummaryText } from "../hosts/deleteGuard.js";
import { RunGuard, fmtDuration, limitsFor, type GuardLimits } from "./guards.js";
import { HISTORY_EVENT_TYPES, eventToMessage } from "../context/assembly.js";
import type { ContextEngine } from "../context/engine.js";
import type { ConsentBroker, FallbackStore } from "../providers/fallback.js";
import type { AutoPlanner } from "../agents/autoModel.js";
import type { EventVia, PriceTable, ConsentRequestedPayload, ConsentResolvedPayload, FallbackReason, FallbackSide, ModelPool, RouteScore } from "@t3lab/protocol";
import { callerOfActor, cdeLockedReason, weakModelReason } from "@t3lab/protocol";
import type { RunScheduler, SlotPriority } from "./scheduler.js";
import { startedTeam, type TeamRunContext, type TeamRunStart, type TeamRuns } from "../agentTeams/runs.js";
import { runScript } from "../code/sandbox.js";
import { schemaPin } from "../recipes/pin.js";
import { rosterText } from "./roster.js";

/** A tool result that means the call was refused (runTool), not that the tool failed: as in Code Mode (native.ts). */
const RECIPE_REFUSED = /^(Not allowed|The user did not allow|This tool changes data and no one)/;

/** A call made by a Code Mode script: the harness__code_run call it belongs to. */
export interface ToolParent {
  eventId: string;
  callId: string;
  /** A recipe's write: its idempotency key (recipeWriteKey), recorded on its tool.call. */
  clientRequestId?: string;
}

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
  /** Internal: the run that delegated this one through the Hub (5.4). Never from chat.send. */
  parentRunId?: string;
  /** Who sent the message (T25): stored in the user message's `meta.via`. Set by chat.send only. */
  via?: EventVia;
  /** "Answer only from sources" (Knowledge 3). */
  grounded?: boolean;
  /** CLI mode (lean.ts). */
  lean?: boolean;
  /**
   * Internal (Hub 2, parallel children): the run's writes are always staged, in the change sets
   * of its own chat, apart from its siblings'; an external agent's file writes are staged too.
   */
  isolateWrites?: boolean;
  /** Internal (Hub 2, parallel children): this run gets one part of what is left of the parent's token budget. */
  budgetShare?: { parts: number; note: string };
  /** Internal (Hub 2, handoff): text an external agent gets before the message; the chat shows only the message. */
  preamble?: string;
  /** Internal (Hub 2): extra run.started fields; `planner` for a plan step's run (N03a). */
  startedExtra?: Pick<RunStartedPayload, "handoff" | "orchestration" | "planner">;
  /** Agent teams (chat.send memberId): the member the user addressed this message to in a team chat; the lead is told. */
  memberId?: string;
  /** Internal (the plan driver, N03a): this send is a plan step, allowed into a team chat whose plan runs. Never from chat.send. */
  plannerStep?: boolean;
  /** Internal (agent wizard test): only read tools, and no Hub tools, are offered and run. Never from chat.send. */
  readOnly?: boolean;
  /**
   * Internal (several agents, CX15): read tools only, as readOnly, and an agent's own edits are refused;
   * this text says why when it tries a write ("Not allowed: …").
   */
  readOnlyWhy?: string;
  /**
   * Internal (several agents, CX10/CX15): the run belongs to a several-agent message. Its writes are
   * always staged and the chat's mode (Auto, Accept edits) does not apply; host calls wait in line.
   * `writer`: the one agent that may edit ("all" in compare); runs it delegates keep the rule.
   */
  multi?: { orchestrationId: string; writer: string | "all" | undefined; label: string };
  /** Auto model for the native agent: the model is picked per message from the Assistant's pool. */
  autoModel?: boolean;
  /**
   * Internal (scheduled checks, J.3.5): a run of a schedule, nobody at the PC. Never from chat.send.
   * Read tools only plus ask_later (no ask_user, no delegation, no write or execute tool), every
   * approval refused instead of asked, background priority, the schedule's limits as run guards,
   * and host calls in the add-ins' "auto" lane.
   */
  scheduled?: { scheduleId: string; scheduleRunId: string; limits: ScheduleLimits };
}

/** A chat a remote A2A caller runs (9.8). */
export interface RemoteChat {
  mode: A2aPublishMode;
  /** The caller key's name. */
  caller: string;
  /** The published agent's name. */
  agent: string;
}

/** A pipeline, parallel run or group chat the user started (Hub 2): the run the steps, children and turns belong to. */
export interface CoordinateInput {
  conversationId: string;
  /** The user's message: what is run, on which task. */
  text: string;
  kind: "pipeline" | "parallel" | "group" | "recipe" | "multi";
  /** Shown as the run's agent, e.g. "Pipeline: Review". */
  label: string;
  /** A recipe run: which recipe. The run's agent is then `recipe:<id>`, not `hub:recipe`. */
  recipe?: { id: string; title: string };
  /** The chat's model: what "same as the parent" means for native children. */
  accountId?: string;
  model?: string;
  /** Several agents (CX10): the rule every run of the message keeps. */
  multi?: SendInput["multi"];
  work: (run: RunInfo) => Promise<{ text: string; failed?: RunFailedPayload }>;
}

/** The tool server id of the Hub tools in the tool host (src/hub). */
export const HUB_TOOL_SERVER = "hub";

/** The durable question tool: offered in scheduled runs only. */
export const ASK_LATER_TOOL_ID = `${HUB_TOOL_SERVER}__ask_later`;

/** The planner's proposal tool: offered in planner runs only (roadmap/n-agent-teams-plan.md NP.1.3, task N03b). */
export const PLAN_PROPOSE_TOOL_ID = `${HUB_TOOL_SERVER}__plan_propose`;

/** Tools a run is offered only when its kind of run asks for them: ask_later (scheduled runs), plan_propose (planner runs). */
const offeredByDefault = (t: { id: string }): boolean => t.id !== ASK_LATER_TOOL_ID && t.id !== PLAN_PROPOSE_TOOL_ID;

/** Hub tools a scheduled run may use: ask_later and the read-only searches. Never ask_user, delegation or proposals. */
export const SCHEDULED_HUB_TOOLS: ReadonlySet<string> = new Set(["ask_later", "memory_search", "history_search"]);

/** What a scheduled run (SendInput.scheduled) carries while it runs. */
export interface ScheduledRunState {
  scheduleId: string;
  scheduleRunId: string;
  /** ask_later refuses after this many distinct questions in the run. */
  maxQuestions: number;
  /** Questions this run filed (or found open again), by dedup key -> question id. */
  filed: Map<string, string>;
}

export interface DirectCallInput {
  toolId: string;
  args: unknown;
  projectId?: string;
  conversationId?: string;
  client?: string;
  signal?: AbortSignal;
  /**
   * Who calls (the token's scope). "cli": the `t3lab` CLI token, which may only use its project's
   * "Agent CLI" chat; naming another chat is refused (that chat's mode is not the CLI's). "ui": the
   * person at the desktop (a chat's "select in Revit" button), any chat. Left out (an API server that
   * does not pass it yet): another chat may be named, but the call is decided as in Ask there, so a
   * chat in Auto lends the caller nothing.
   */
  caller?: "ui" | "cli" | "device" | "web";
  /**
   * caller "web" only: the website connection (web connector, roadmap/f-web-chats.md F.4.2). The
   * call is recorded in the project's "Web · <name>" chat, decided by `webCallVerdict` in the
   * connection's mode, and the tool id must be exact. `projectId` is required; `conversationId` is refused.
   */
  web?: { grantId: string; name: string; mode: WebMode };
}

export interface RunnerOptions {
  /** How long a website's write waits for approval before the "waiting" answer (web connector, F.4.3). Default `WEB_LIMITS.approvalWaitMs`; tests shorten it. */
  webApprovalWaitMs?: number;
  /** Model turns per run of the native agent, so a tool loop cannot run forever. */
  maxSteps?: number;
  /** Agents besides the native one (tests, and external agents from step 5). */
  agents?: AgentRegistry;
  /** The active profile of the native agent (self-improvement). */
  nativeSettings?: () => NativeSettings | undefined;
  /** LM08: Auto leaves a local model that sends nothing for this long (Settings → Local model); 0: off. */
  slowFirstTokenMs?: () => number;
  /** LM09: the small-model profile and its worked examples (NativeAgentOptions). */
  smallModel?: NativeAgentOptions["smallModel"];
  fewShot?: NativeAgentOptions["fewShot"];
  /** The line on the answer language for the native agent's harness instructions (12.2); none for "same as my message". */
  answerLanguage?: () => string | undefined;
  /** CLI mode may run the native agent's tools from scripts (Code Mode): the user's setting and the IT policy. */
  codeMode?: () => boolean;
  /** The run guard settings (5.6), read at the start of every run and tool call. */
  guards?: () => GuardSettings;
  /** Change sets (5.8): staged writes for our tools, snapshots and undo for external agents. */
  changes?: ChangeSets;
  /** Queue priority of this Runner's runs: "chat" (default) for the user's chats, "background" for evals. */
  priority?: InferencePriority;
  /** Context assembly and compaction for the native agent (7.3, 7.4). Without it, the plain history is sent. */
  context?: ContextEngine;
  /** The Hub (5.4): tokens for external agents' sessions. Can also be set later with setHub(). */
  hub?: HubLink;
  /** Fallback lists and the consent questions for local → cloud (4.5). */
  fallback?: { store: FallbackStore; consents: ConsentBroker };
  /** The user's model prices: cost per turn and the cost budget. */
  prices?: () => PriceTable;
  /** Auto model: the planner and the built-in Assistant's pool. */
  autoModel?: { planner: AutoPlanner; assistantPool: () => ModelPool };
  /** The router's eval scores (Agent router, in Improve): a model below the weak-model threshold in Settings → Permissions has its writes previewed and asked (question 29). */
  routeScores?: () => readonly RouteScore[];
  /**
   * CDE states (BK11): the Published or Archived folder a write lands in, from the project file.
   * `paths` are relative to the project folder, with "/" separators. Undefined: the write may go on.
   */
  cdeGuard?: (projectId: string, paths: readonly string[]) => CdeLock | undefined;
  /** The roles file of the team folder in use, there or not (AJ.5): no agent writes it, in any mode. */
  rolesFile?: () => string | undefined;
  /** Run slots (multi-agent operation): every agent run waits for one before its session opens. None: no limit. */
  scheduler?: RunScheduler;
  /** An external agent's session with no run for this long is closed (its process ends). Default 15 minutes; 0 keeps sessions until shutdown. */
  sessionIdleMs?: number;
  /** How often idle sessions are looked for. Default 60 s. */
  sessionSweepMs?: number;
  /** Agent teams (NP.3.4): what a run in a team, member or planning chat starts with. Can also be set later with setTeams(). */
  teams?: TeamRuns;
}

/** A request the Runner refuses before it starts (unknown agent, missing model, a busy chat). */
export class SendError extends Error {
  constructor(
    readonly code: "not_found" | "bad_request" | "forbidden",
    message: string,
    /** busy: the agent is still answering in this chat (add the message to the chat's queue instead). */
    readonly reason?: "busy",
  ) {
    super(message);
  }
}

/** Default: an external agent's session idle this long is closed. */
export const SESSION_IDLE_MS = 15 * 60_000;

/** How a run ended, for listeners (the chat queue). */
export interface RunEndInfo {
  runId: string;
  conversationId: string;
  agentId: string;
  parentRunId?: string;
  end: "finished" | "failed" | "cancelled";
  /**
   * Tokens (in + out) the run used, its delegated runs included (the run guard's `spent`), for a
   * plan's budget. An external agent's own reported usage is added: it does not count into the guard.
   */
  spentTokens: number;
}

/** The message a scheduled run into a team, member or planning chat gets (QN: no team in a schedule). */
export const SCHEDULED_TEAM_MESSAGE = "A scheduled run cannot use a team chat";

/**
 * A team member's limits on top of a run's own scope (NP.3.4 change 3): a tool must be allowed by
 * both, and knowledge search reads only the bases both allow (undefined on one side: that side allows all).
 */
export function teamScope(
  own: Pick<RunInfo, "allowTool" | "knowledgeBases">,
  member: { allowTool?: (t: ToolInfo) => boolean; knowledgeBases?: string[] } | undefined,
): Pick<RunInfo, "allowTool" | "knowledgeBases"> {
  if (!member || (!member.allowTool && !member.knowledgeBases)) return own;
  const a = own.allowTool;
  const b = member.allowTool;
  // Without a scope of its own a run is never offered ask_later or plan_propose (runScope); keep that when the member adds one.
  const allowTool = a || b ? (t: ToolInfo) => (a ? a(t) : offeredByDefault(t)) && (!b || b(t)) : undefined;
  const kb = own.knowledgeBases && member.knowledgeBases ? own.knowledgeBases.filter((id) => member.knowledgeBases!.includes(id)) : (own.knowledgeBases ?? member.knowledgeBases);
  return { ...(allowTool ? { allowTool } : {}), ...(kb ? { knowledgeBases: [...kb] } : {}) };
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
/**
 * A run's tool and knowledge limits: the agent's scope (agent presets), and reads only for a wizard
 * test. ask_later is never offered here; plan_propose only in a planner run (`planner`), where the
 * agent's own tool list does not take it away (it only proposes; the planner scope narrows the rest).
 */
export function runScope(scope: AgentScope | undefined, readOnly?: boolean, planner?: boolean): Pick<RunInfo, "allowTool" | "knowledgeBases"> {
  if (!scope && !readOnly && !planner) return {};
  const allowTool = (t: ToolInfo) =>
    (planner && !readOnly && t.id === PLAN_PROPOSE_TOOL_ID) ||
    (offeredByDefault(t) && (!scope || scope.allowsTool(t)) && (!readOnly || (t.risk === "read" && t.server !== HUB_TOOL_SERVER)));
  return { allowTool, ...(scope?.knowledgeBases ? { knowledgeBases: [...scope.knowledgeBases] } : {}) };
}

/**
 * A scheduled run's tools (J.3.5): ask_later always; otherwise only read tools the agent's scope
 * allows, and of the Hub only the read-only searches (no ask_user, agents_list or delegation).
 */
export function scheduledScope(scope: AgentScope | undefined): Pick<RunInfo, "allowTool" | "knowledgeBases"> {
  const allowTool = (t: ToolInfo) =>
    t.id === ASK_LATER_TOOL_ID ||
    (t.risk === "read" && (t.server !== HUB_TOOL_SERVER || SCHEDULED_HUB_TOOLS.has(t.name)) && (!scope || scope.allowsTool(t)));
  return { allowTool, ...(scope?.knowledgeBases ? { knowledgeBases: [...scope.knowledgeBases] } : {}) };
}

/**
 * A scheduled run's guard limits: the schedule's tokens, minutes and cost, each capped by the
 * user's own guard settings when those are set (J.3.9).
 */
export function scheduledLimits(own: GuardLimits, l: ScheduleLimits): GuardLimits {
  const min = (setting: number | null | undefined, schedule: number) => (setting ? Math.min(setting, schedule) : schedule);
  return {
    ...own,
    budgetTokens: min(own.budgetTokens, l.maxTokens),
    runTimeoutMs: min(own.runTimeoutMs, Math.round(l.maxMinutes * 60_000)),
    ...(l.maxCost ? { budgetCost: min(own.budgetCost, l.maxCost) } : {}),
  };
}

/** The promise's value, or a rejection as soon as the signal aborts (the promise itself goes on). */
export function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("The run was stopped."));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("The run was stopped."));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/** Title of the per-project chat where CLI tool calls are recorded. */
export const CLI_CHAT = "Agent CLI";

/** Title of the chat where one website connection's calls are recorded (web connector, F.4.2). */
export const webChatTitle = (connectionName: string): string => `Web · ${connectionName}`;

const SYSTEM: Actor = { kind: "system", id: "permissions", label: "Permissions" };

/**
 * Runs one user request with the agent the chat names: records the user message,
 * run.started and how the run ended, keeps one agent session per conversation,
 * and runs every tool call through the Permission Engine, whichever agent asks.
 */
/** What the Runner needs from the Hub (5.4); the Hub itself is in src/hub. */
export interface HubLink {
  /** The `t3lab hub` stdio server, with a new token, for an external agent's session. */
  sessionServer(conversationId: string, agentId: string): StdioServerSpec | undefined;
  /** The session's token now acts for this run (and only while it runs). */
  bindRun(conversationId: string, agentId: string, runId: string): void;
  /** The run ended: its hub calls are refused from now on. */
  endRun(runId: string): void;
  /** The session ended: its token is deleted. */
  revokeSession(conversationId: string, agentId: string): void;
  /** A spare session's token now acts for the chat that took the session. */
  moveSession(fromConversationId: string, toConversationId: string, agentId: string): void;
}

/**
 * A session started on the new-chat screen, before its chat exists (Runner.warmSpare): one per
 * agent, in one project's folder. The next chat in that folder that needs the agent takes it.
 */
interface SpareSession {
  rootFolder: string;
  /** Stands in for the chat in the Hub token until a chat takes the session. */
  placeholderId: string;
  session: Promise<AgentSession>;
  /** Set once the start has finished, so a dead spare is not handed to a chat. */
  ready?: AgentSession;
  timer: NodeJS.Timeout;
}

/** One active run, as the Hub and the tool path see it. */
export interface RunInfo {
  runId: string;
  conversationId: string;
  agentId: string;
  /** The agent's (or model's) actor, and the agent's name. */
  actor: Actor;
  label: string;
  projectId: string | null;
  rootFolder: string | null;
  /** 0 for a chat's run; 1 for a run it delegated; 2 below that. */
  depth: number;
  /** Agent ids from the chat's run down to this one, for the cycle check. */
  chain: string[];
  parentRunId?: string;
  /** The chat the user looks at: approvals, questions and change sets of delegated runs go there. */
  home: { conversationId: string; runId: string };
  signal: AbortSignal;
  guard: RunGuard;
  accountId?: string;
  model?: string;
  /** A delegate of this run is running (one at a time). */
  delegating?: boolean;
  /** The chat whose change sets get this run's writes: home, or its own chat for a parallel child (Hub 2), also for the runs that child delegates. */
  writeHome: string;
  /** Writes always staged, in every permission mode, apart from sibling runs (a parallel child, a subagent, and every run below one). */
  isolated: boolean;
  /** The user message (or task) this run answers. */
  userMessageId: string;
  /** Set for a pipeline, parallel run or group chat the user started (no agent of its own). */
  coordinator?: "pipeline" | "parallel" | "group" | "recipe" | "multi";
  /** Several agents (CX10/CX15): see SendInput.multi. */
  multi?: NonNullable<SendInput["multi"]>;
  /** Several agents (CX15): this run reads only; the refusal says why. */
  readOnlyWhy?: string;
  startedId: string;
  /** When the run started (ISO time), for runs.active. */
  startedAt: string;
  /** The tools this run may use (an agent preset's list, a read-only test); undefined: all. Checked on every call. */
  allowTool?: (tool: ToolInfo) => boolean;
  /** Knowledge bases its knowledge search may read (an agent preset); undefined: all of the project. */
  knowledgeBases?: string[];
  /** The Assistant or a preset, or an external agent (Codex, Claude Code …). Auto and Accept edits are the same for both. */
  agentKind: "assistant" | "external";
  /** What the mode (Auto or Accept edits) counted in this run (9.3, 9.5). */
  auto: AutoRunState;
  /** Waiting for a run slot (the RunScheduler), not running yet. */
  queued?: { ahead: number; reason: RunWaitReason };
  /** The tool call running now (our tools, and an external agent's own actions), for ops.status. */
  tool?: { callId: string; name: string };
  /** A scheduled run (SendInput.scheduled): read-only, never asks, files questions with ask_later. */
  scheduled?: ScheduledRunState;
  /** Agent teams (NP.3.4): the team this run belongs to, as the lead or a member. The Hub narrows its targets with it. */
  team?: TeamRunContext;
  /** "Plan with a team": a run in a planning chat (N03a/N03b). */
  planner?: { sessionId: string };
}

/** What the mode (Auto or Accept edits) counts in one run. */
export interface AutoRunState {
  /** Calls approved by the mode in this run (no cap): our tools and external agents' own actions. */
  approved: number;
  /** The run has read outside content (PDF, web, MCP, Revit / AutoCAD text): in Ask, network and execute ask even with a rule. */
  tainted: boolean;
}

export const newAutoState = (): AutoRunState => ({ approved: 0, tainted: false });

/**
 * The files a call writes, resolved against the project folder: whether all of them are inside it,
 * and the first protected one (protectedWritePath; the project file before any other). Undefined when the call names no file.
 */
export function writeTargets(paths: readonly string[], rootFolder: string | null): { inProject: boolean; protectedPath?: string } | undefined {
  if (!paths.length) return undefined;
  let inProject = !!rootFolder;
  let protectedPath: string | undefined;
  for (const p of paths) {
    let rel = p;
    if (rootFolder) {
      const base = resolve(rootFolder);
      const r = relative(base, resolve(base, p));
      if (r === ".." || r.startsWith(`..${sep}`) || isAbsolute(r)) inProject = false;
      else rel = r;
    } else inProject = false;
    if (protectedWritePath(rel) && (!protectedPath || isProjectSettingsPath(rel))) protectedPath = rel.split(sep).join("/");
  }
  return { inProject, ...(protectedPath ? { protectedPath } : {}) };
}

/** A write into a Published or Archived CDE folder (BK11). */
export interface CdeLock {
  path: string;
  state: string;
  folder?: string;
}

/** The paths a call writes, relative to the project folder ("/" separators); paths outside it are left out. */
export function projectRelativePaths(paths: readonly string[], rootFolder: string | null): string[] {
  if (!rootFolder) return [];
  const base = resolve(rootFolder);
  const out: string[] = [];
  for (const p of paths) {
    const r = relative(base, resolve(base, p));
    if (r && r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r)) out.push(r.split(sep).join("/"));
  }
  return out;
}

/** Where one tool call runs: its own run, and the chat that approves it. */
interface ToolCtx {
  base: { conversationId: string; runId: string };
  rootFolder: string | null;
  signal: AbortSignal;
  home: { conversationId: string; runId: string };
  /** The run, when the call is part of one (not a CLI call). */
  run?: RunInfo;
  /** A CLI call into a chat other than Agent CLI from a caller of unknown scope: decided as in Ask (DirectCallInput.caller). */
  askCap?: boolean;
  /** A recipe's first run in its project (RECIPE_PREVIEW_FIRST_RUN): decided as in Ask, with previews, even under Auto or Accept edits. */
  previewFirst?: boolean;
  /**
   * A call from a website (web connector): decided by `webCallVerdict` in this mode; never
   * the chat's mode. A write only stages, asks with Allow once / Deny only, and tells `onAsk` the
   * request id of its approval card and `onAnswer` the user's answer (F.4.3).
   */
  web?: { mode: WebMode; connection: string; onAsk?: (requestId: string) => void; onAnswer?: (d: PermissionDecision) => void };
}

/**
 * Runs one user request with the agent the chat names: records the user message,
 * run.started and how the run ended, keeps one agent session per conversation,
 * and runs every tool call through the Permission Engine, whichever agent asks.
 */
/** How long a warm external-agent session waits for its first message before it closes. */
export const WARM_IDLE_MS = 5 * 60_000;

/** Agents whose session does not depend on the chat, so one can start before the chat exists. */
const spareKinds: ReadonlySet<string> = new Set(["acp", "process"]);

export class Runner {
  private readonly active = new Map<string, AbortController>();
  /** permission.requested events still waiting for an answer, so a UI that connects late can show them. */
  private readonly openApprovals = new Map<string, BusEvent<PermissionRequestedPayload>>();
  readonly agents: AgentRegistry;
  private readonly sessions = new Map<string, Promise<AgentSession>>();
  /** Sessions still starting (the program and its ACP session), by `conversationId|agentId`. */
  private readonly opening = new Set<string>();
  /** Warm sessions no run has used yet: each closes when its timer ends. */
  private readonly warmTimers = new Map<string, NodeJS.Timeout>();
  /** Spare sessions from the new-chat screen, by agent id (at most one each). */
  private readonly spares = new Map<string, SpareSession>();
  /** Each active run, so a kill switch can stop its runs and the Hub can act for it. */
  private readonly runInfo = new Map<string, RunInfo>();
  private readonly guardSettings: () => GuardSettings;
  private readonly prices: (() => PriceTable) | undefined;

  private withPrices(l: GuardLimits): GuardLimits {
    const prices = this.prices?.();
    return prices?.prices.length ? { ...l, prices } : l;
  }
  private readonly changes: ChangeSets | undefined;
  private readonly priority: InferencePriority;
  private readonly context: ContextEngine | undefined;
  private hub: HubLink | undefined;
  private readonly fallback: RunnerOptions["fallback"];
  private readonly autoModel: RunnerOptions["autoModel"];
  private readonly routeScores: RunnerOptions["routeScores"];
  private readonly cdeGuard: RunnerOptions["cdeGuard"];
  private readonly rolesFile: RunnerOptions["rolesFile"];
  /** Cloud accounts the user allowed per chat for a fallback (4.5). In memory: a restart asks again. */
  private readonly chatConsents = new Map<string, Set<string>>();
  /** consent.requested events still open, so a UI that connects late can show them. */
  private readonly openConsents = new Map<string, BusEvent<ConsentRequestedPayload>>();
  /** The device that answered a consent card, read when consent.resolved is published. */
  private readonly consentBy = new Map<string, string>();
  /** Who answered a consent card or a permission request (T25), read when the resolved event is published. */
  private readonly consentVia = new Map<string, EventVia>();
  private readonly approvalVia = new Map<string, EventVia>();
  /** Deny with reason: the user's words, kept from permission.respond until askUser reads them. */
  private readonly denyReasons = new Map<string, string>();
  /** Called once a run ended and its end event is stored (a handoff starts the next agent then). */
  private readonly after = new Map<string, (() => void)[]>();
  /** Chats a remote A2A caller runs (9.8): their mode and who called. Every tool call in them is checked again. */
  private readonly remoteChats = new Map<string, RemoteChat>();
  /** Run slots (multi-agent operation); none: no limit. */
  readonly scheduler: RunScheduler | undefined;
  /** When each session was last used by a run, by `conversationId|agentId` (idle sessions close). */
  private readonly lastUsed = new Map<string, number>();
  private readonly sessionIdleMs: number;
  private sweepTimer: NodeJS.Timeout | undefined;
  /** Called once a run ended and its end event is stored, after the run's own afterRun callbacks. */
  private readonly endListeners: ((e: RunEndInfo) => void)[] = [];
  /** Writes from websites (web connector, F.4.3): what waits for approval, for `harness_status`, and the switch that ends them. */
  readonly webWrites = new WebWriteTracker();
  private readonly webApprovalWaitMs: number;
  /** Agent teams: what a run in a team, member or planning chat starts with (none: chats run as ordinary chats). */
  private teams: TeamRuns | undefined;

  /** The active profile's toolResultChars: a tool may cut a very long result at this before it is stored. */
  private readonly resultChars: () => number | undefined;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly providers: ProviderRegistry,
    private readonly tools?: ToolHost,
    private readonly permissions?: PermissionEngine,
    opts: RunnerOptions = {},
  ) {
    this.agents = opts.agents ?? new AgentRegistry();
    this.guardSettings = opts.guards ?? (() => DEFAULT_GUARDS);
    this.resultChars = () => opts.nativeSettings?.()?.toolResultChars;
    this.prices = opts.prices;
    this.changes = opts.changes;
    this.priority = opts.priority ?? "chat";
    this.context = opts.context;
    this.hub = opts.hub;
    this.fallback = opts.fallback;
    this.autoModel = opts.autoModel;
    this.routeScores = opts.routeScores;
    this.cdeGuard = opts.cdeGuard;
    this.rolesFile = opts.rolesFile;
    this.webApprovalWaitMs = opts.webApprovalWaitMs ?? WEB_LIMITS.approvalWaitMs;
    this.scheduler = opts.scheduler;
    this.teams = opts.teams;
    this.sessionIdleMs = opts.sessionIdleMs ?? SESSION_IDLE_MS;
    if (this.sessionIdleMs > 0) {
      this.sweepTimer = setInterval(() => this.closeIdleSessions(), opts.sessionSweepMs ?? 60_000);
      this.sweepTimer.unref?.();
    }
    if (!this.agents.get(NATIVE_AGENT_ID)) {
      this.agents.add(new NativeAgent(providers, () => (this.tools?.specs() ?? []).filter((t) => offeredByDefault({ id: t.name })), { ...(opts.maxSteps ? { maxSteps: opts.maxSteps } : {}), ...(opts.nativeSettings ? { settings: opts.nativeSettings } : {}), ...(opts.answerLanguage ? { answerLanguage: opts.answerLanguage } : {}), ...(opts.codeMode ? { codeMode: opts.codeMode } : {}), frequentTools: (id: string) => this.store.frequentTools(this.store.getConversation(id)?.projectId ?? null), ...(opts.fallback ? { fallback: opts.fallback.store, localOnly: (id: string) => opts.fallback!.store.isLocalOnly(this.store.getConversation(id)?.projectId ?? null) } : {}), ...(opts.slowFirstTokenMs ? { slowFirstTokenMs: opts.slowFirstTokenMs } : {}), ...(opts.smallModel ? { smallModel: opts.smallModel } : {}), ...(opts.fewShot ? { fewShot: opts.fewShot } : {}), ...(opts.autoModel ? { planner: opts.autoModel.planner } : {}) }));
    }
  }

  /** Marks a chat as run by a remote A2A caller (9.8), or clears it. */
  setRemoteChat(conversationId: string, info: RemoteChat | undefined): void {
    if (info) this.remoteChats.set(conversationId, info);
    else this.remoteChats.delete(conversationId);
  }

  remoteChat(conversationId: string): RemoteChat | undefined {
    return this.remoteChats.get(conversationId);
  }

  /** Connects the Hub after both exist. */
  setHub(hub: HubLink): void {
    this.hub = hub;
  }

  /** Connects agent teams after the team service exists. */
  setTeams(teams: TeamRuns): void {
    this.teams = teams;
  }

  /** An active run, or undefined once it ended. */
  run(runId: string): RunInfo | undefined {
    return this.runInfo.get(runId);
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
    // Agent teams (NP.3.4 change 1): a run with no parent in a team, member or planning chat. The
    // team decides who answers (the chat's lead, or the member of a member's chat); a scheduled run never runs there.
    let teamRun: TeamRunStart | undefined;
    if (!input.parentRunId) {
      const c = this.store.getConversation(input.conversationId);
      if (c?.team) {
        if (input.scheduled) throw new SendError("bad_request", SCHEDULED_TEAM_MESSAGE);
        teamRun = this.teams?.forChat(c, { ...(input.agentId ? { agentId: input.agentId } : {}), ...(input.memberId ? { memberId: input.memberId } : {}), ...(input.plannerStep ? { plannerStep: true } : {}) });
        if (teamRun) input = { ...input, agentId: teamRun.agentId };
      }
    }
    const agentId = input.agentId ?? NATIVE_AGENT_ID;
    const agent = this.agents.get(agentId);
    if (!agent) throw new SendError("not_found", `Unknown agent: ${agentId}`);
    const d: AgentDescriptor = this.agents.describe(agent.descriptor);
    if (d.managed) throw new SendError("forbidden", d.detail ?? `${d.name} is turned off by your organization's policy.`);
    if (d.status !== "ready") throw new SendError("bad_request", `${d.name} is not available${d.detail ? `: ${d.detail}` : ""}`);
    // A lead that chooses its model (the Assistant) runs on the member's model when the chat names none.
    const teamModel = teamRun?.team?.members[agentId]?.model;
    if (teamModel && d.caps.choosesModel && !input.autoModel && (!input.accountId || !input.model)) input = { ...input, accountId: teamModel.accountId, model: teamModel.model };
    // Auto model: an Auto preset always; the Assistant when the chat says "Auto".
    let autoPool = agent.autoPool;
    if (input.autoModel && agentId === NATIVE_AGENT_ID) {
      if (!this.autoModel) throw new SendError("bad_request", "Auto model is not available. Pick a model.");
      autoPool = this.autoModel.assistantPool();
      if (!autoPool.models.length) throw new SendError("bad_request", "Auto has no models yet. Pick the models Auto may use in Improve → Agent router, or pick one model.");
      input = { ...input };
      delete input.accountId;
      delete input.model;
    }
    if (d.caps.choosesModel && !autoPool && (!input.accountId || !input.model)) throw new SendError("bad_request", `${d.name} needs a provider account and a model`);
    // An agent preset runs with its own account and model; they are recorded like a chosen one.
    if (agent.fixedModel) input = { ...input, accountId: agent.fixedModel.accountId, model: agent.fixedModel.model };
    if (input.images?.length && !d.caps.images) throw new SendError("bad_request", `${d.name} does not accept images`);
    const conv = this.store.getConversation(input.conversationId);
    if (!conv) throw new SendError("not_found", `Unknown conversation: ${input.conversationId}`);
    // A run delegated through the Hub (5.4) belongs to its parent run.
    const parent = input.parentRunId ? this.runInfo.get(input.parentRunId) : undefined;
    if (input.parentRunId && !parent) throw new SendError("not_found", "The run that delegated this task has ended");
    if (input.scheduled && parent) throw new SendError("bad_request", "A scheduled run cannot be a delegated run");
    // A child of a team run is a member's run (change 2): same team, role member, the member's limits.
    const team: TeamRunContext | undefined = teamRun?.team ?? (parent?.team ? { ...parent.team, role: "member" } : undefined);
    const planner = teamRun?.planner;
    const asMember = parent?.team?.members[agentId];
    const memberLimits = teamRun
      ? { ...(teamRun.allowTool ? { allowTool: teamRun.allowTool } : {}), ...(teamRun.knowledgeBases ? { knowledgeBases: teamRun.knowledgeBases } : {}) }
      : asMember
        ? { ...(asMember.allowsTool ? { allowTool: asMember.allowsTool } : {}), ...(asMember.knowledgeBases ? { knowledgeBases: asMember.knowledgeBases } : {}) }
        : undefined;
    // One run per agent per chat: a second message would interleave with the first in the same
    // session and history. It waits in the chat's queue instead (chatQueue.add).
    if (this.busyWith(input.conversationId, agentId)) throw new SendError("bad_request", `${d.name} is still answering in this chat. Add the message to the chat's queue, or wait until it is done.`, "busy");

    const runId = `run_${ulid()}`;
    const userMessageId = `msg_${ulid()}`;
    const base = { conversationId: input.conversationId, runId };
    const project = conv.projectId ? this.store.getProject(conv.projectId) : undefined;
    const target: Actor = d.caps.choosesModel ? (autoPool ? { kind: "model", id: "auto", label: "Auto" } : { kind: "model", id: `${input.accountId}:${input.model}`, label: input.model! }) : { kind: "agent", id: agentId, label: d.name };
    const asker: Actor = parent ? { kind: "agent", id: parent.agentId, label: parent.label } : USER;

    // The first message names the conversation, like Claude.ai does.
    if (conv.title === "New chat") this.store.renameConversation(conv.id, input.text.slice(0, 60).replace(/\s+/g, " ").trim());

    this.bus.publish<MessageCreatedPayload>({ ...base, type: "message.created", from: asker, payload: { messageId: userMessageId, role: "user", text: input.text, ...(input.images?.length ? { images: input.images } : {}), ...(input.attachments?.length ? { attachments: input.attachments } : {}), ...(input.grounded ? { grounded: true } : {}), ...(input.lean ? { lean: true } : {}) }, ...(input.via && !parent ? { meta: { via: input.via } } : {}) });
    const started = this.bus.publish<RunStartedPayload>({
      ...base, type: "run.started", from: asker, to: target,
      payload: {
        ...(agentId !== NATIVE_AGENT_ID ? { agentId } : {}), ...(input.accountId ? { accountId: input.accountId } : {}), ...(input.model ? { model: input.model } : {}),
        ...(parent ? { parent: { runId: parent.runId, conversationId: parent.conversationId, label: parent.label, depth: parent.depth + 1 } } : {}),
        ...(autoPool ? { autoModel: true } : {}),
        ...(agent.discipline ? { discipline: agent.discipline } : {}),
        // The roster this run really had (change 4); a later edit of the team does not change it.
        ...(team ? { team: startedTeam(team) } : {}),
        ...(planner ? { planner: { sessionId: planner.sessionId } } : {}),
        ...(input.startedExtra ?? {}),
      },
    });

    const ac = new AbortController();
    this.active.set(runId, ac);
    // Stopping the parent stops the child; the child inherits what is left of the parent's guards.
    const onParentAbort = () => ac.abort();
    if (parent) {
      if (parent.signal.aborted) ac.abort();
      else parent.signal.addEventListener("abort", onParentAbort, { once: true });
    }
    const settingsLimits = this.withPrices(limitsFor(this.guardSettings(), input.accountId, agentId));
    const own = input.scheduled ? scheduledLimits(settingsLimits, input.scheduled.limits) : settingsLimits;
    // A scheduled run always waits behind a person's runs (J.3.5).
    if (input.scheduled) input = { ...input, priority: "background" };
    const guard = new RunGuard(parent ? parent.guard.childLimits(own, input.budgetShare) : own, ac);
    const rootFolder = project?.rootFolder ?? null;
    const info: RunInfo = {
      runId, conversationId: input.conversationId, agentId, actor: target, label: d.name, projectId: conv.projectId, rootFolder,
      depth: parent ? parent.depth + 1 : 0, chain: [...(parent?.chain ?? []), agentId],
      ...(parent ? { parentRunId: parent.runId } : {}),
      home: parent ? parent.home : base, signal: ac.signal, guard,
      ...(input.accountId ? { accountId: input.accountId } : {}), ...(input.model ? { model: input.model } : {}),
      // A parallel child writes to its own chat; another delegate writes where its parent writes: the
      // chat the user looks at, or the isolated child's chat when that child started it (kept or discarded with it).
      writeHome: input.isolateWrites || !parent ? input.conversationId : parent.writeHome,
      isolated: !!input.isolateWrites || !!parent?.isolated,
      userMessageId,
      startedId: started.id,
      startedAt: new Date().toISOString(),
      // The agent's own scope AND, in a team, the member's tools and knowledge bases (change 3).
      ...teamScope(input.scheduled ? scheduledScope(agent.scope) : runScope(agent.scope, input.readOnly || !!input.readOnlyWhy, !!planner), memberLimits),
      ...(input.multi ? { multi: input.multi } : {}),
      ...(input.readOnlyWhy ? { readOnlyWhy: input.readOnlyWhy } : {}),
      ...(team ? { team } : {}),
      ...(planner ? { planner: { sessionId: planner.sessionId } } : {}),
      ...(input.scheduled ? { scheduled: { scheduleId: input.scheduled.scheduleId, scheduleRunId: input.scheduled.scheduleRunId, maxQuestions: input.scheduled.limits.maxQuestionsPerRun, filed: new Map<string, string>() } } : {}),
      // The Assistant and presets, or an external agent: Auto treats both the same (no exceptions).
      agentKind: d.kind === "native" ? "assistant" : "external",
      auto: newAutoState(),
    };
    this.runInfo.set(runId, info);
    guard.start();
    const t0 = Date.now();
    const tc: ToolCtx = { base, rootFolder, signal: ac.signal, home: info.home, run: info };
    const external = agent.descriptor.kind !== "native";
    const key = `${input.conversationId}|${agentId}`;
    const status = (payload: AgentStatusPayload) => this.bus.publish<AgentStatusPayload>({ ...base, type: "agent.status", from: target, causedBy: started.id, payload });
    // A parent that waits for this delegate gives its slot up meanwhile (no deadlock with nested delegates).
    if (parent) this.scheduler?.suspend(parent.runId);

    const done = (async () => {
      let outcome: { finishReason: string; inputTokens?: number; outputTokens?: number; failed?: RunFailedPayload };
      try {
        // A slot first (RunScheduler). Waiting is not the run's time: the wall clocks of the run and
        // the runs above it pause. It only waits, in every permission mode; Stop leaves the queue.
        if (this.scheduler) {
          const resume = this.waitForUser(info);
          try {
            const cloud = input.accountId && this.providers.account(input.accountId)?.where === "cloud" ? input.accountId : undefined;
            const priority: SlotPriority = parent ? "child" : (input.priority ?? this.priority) === "background" ? "background" : "user";
            await this.scheduler.acquire({
              runId, agentId, conversationId: input.conversationId, external, ...(cloud ? { cloudAccount: cloud } : {}), priority, signal: ac.signal,
              onWait: (ahead, reason) => {
                info.queued = { ahead, reason };
                status({ agentId, state: "queued", ahead, reason });
              },
            });
          } finally {
            resume();
          }
          if (info.queued) {
            delete info.queued;
            status({ agentId, state: "ready" });
          }
        }
        this.lastUsed.set(key, Date.now());
        const { session } = await this.sessionFor(input.conversationId, agentId, agent, rootFolder, ac.signal);
        this.clearWarm(key);
        // An external agent takes seconds to start: say so, so the chat does not look stuck.
        const starting = external && this.opening.has(key);
        if (starting) status({ agentId, state: "starting" });
        // Stop works while the agent still starts (initialize, session/new): the run ends at once.
        let s: AgentSession;
        try {
          s = await untilAborted(session, ac.signal);
        } catch (err) {
          if (ac.signal.aborted) this.abandonStart(input.conversationId, agentId, session);
          throw err;
        }
        if (starting) status({ agentId, state: "ready" });
        this.hub?.bindRun(input.conversationId, agentId, runId);
        // Auto has no exceptions: an external agent's own sandbox and approvals go too
        // (Codex otherwise blocks its node and shell children with "spawn EPERM" on Windows).
        // Accept edits keeps them: its commands still ask. In every mode, these runs ask before each change
        // of the agent's own tools: an isolated run (what they write cannot be staged), and a read-only one
        // (scheduled, or a reader of a several-agent message), whose questions agentPermission refuses.
        // On a Viewer's PC every agent only reads, the one with the pencil too (roles, AJ.6).
        const ask = info.isolated || !!info.readOnlyWhy || !!info.scheduled || !!this.permissions?.policyFor(conv.projectId).roleCap;
        const full = !this.remoteChats.has(input.conversationId) && this.permissions?.mode(input.conversationId, conv.projectId ?? null) === "auto";
        await s.setAccess?.(ask ? "ask" : full ? "full" : "own");
        // The team's text (the lead's roster, a member's role): harness instructions for a native agent,
        // in front of the preamble and the message for an external one.
        // A plain Assistant run (no team, no parent): the user's own agents, so the Assistant hands them the work they were made for.
        const roster = !teamRun && !parent && !external && agentId === NATIVE_AGENT_ID ? rosterText(this.agents.list()) : "";
        const extra = teamRun?.instructionsExtra?.trim() || roster || undefined;
        const pre = external ? [extra, teamRun?.preamble, input.preamble].filter((x): x is string => !!x?.trim()).join("\n\n") : "";
        outcome = await s.prompt(
          { text: pre ? `${pre}\n\n---\n\n${input.text}` : input.text, ...(extra && !external ? { instructionsExtra: extra } : {}), ...(input.images ? { images: input.images } : {}), ...(input.attachments?.length ? { attachments: input.attachments } : {}), ...(input.accountId ? { accountId: input.accountId } : {}), ...(input.model ? { model: input.model } : {}), ...(input.reasoning ? { reasoning: input.reasoning } : {}), ...(input.grounded ? { grounded: true } : {}), ...(input.lean ? { lean: true } : {}), ...(autoPool ? { autoPool } : {}) },
          {
            runId,
            conversationId: input.conversationId,
            startedId: started.id,
            signal: ac.signal,
            emit: <P>(e: EmitInput<P>) => {
              // An external agent's own actions: the one running now, for ops.status.
              if (e.type === "tool.call") {
                const p = e.payload as unknown as ToolCallPayload;
                info.tool = { callId: p.callId, name: p.name };
              } else if ((e.type === "tool.result" || e.type === "tool.error") && info.tool?.callId === (e.payload as unknown as ToolResultPayload).callId) delete info.tool;
              return this.bus.publish<P>({ ...base, ...e });
            },
            history: () => this.history(input.conversationId),
            ...(info.allowTool ? { tools: () => this.toolSpecs(info) } : {}),
            ...(this.context ? { context: (o: ContextRequest) => this.context!.prepare({ ...o, conversationId: input.conversationId, runId, signal: ac.signal }) } : {}),
            runTool: (call, from, opts) => {
              if (!opts?.parent) info.tool = { callId: call.id, name: call.name };
              return this.runTool(tc, from, call, info.isolated || !!info.multi || (this.changes?.settings().stageWrites ?? false), opts?.parent).finally(() => {
                if (info.tool?.callId === call.id) delete info.tool;
              });
            },
            toolRisk: (name: string) => this.tools?.find(name)?.risk,
            askPermission: (req, causedBy) => this.agentPermission(tc, req, causedBy),
            ...(this.fallback ? { consent: (from: FallbackSide, to: FallbackSide, reason: FallbackReason, detail: string) => this.askConsent(tc, from, to, reason, detail) } : {}),
            guards: guard,
            priority: input.priority ?? this.priority,
            // A delegated agent's writes go to the chat the user looks at (5.4, 5.8).
            // A parallel child's writes, and its delegates', are staged in its own chat, so siblings never race (Hub 2).
            // A several-agent run's writes are always staged (CX15); a read-only one's are refused.
            ...(this.changes ? { writeFile: (path: string, text: string, from: Actor) => (info.readOnlyWhy ? Promise.reject(new Error(`Not allowed: ${info.readOnlyWhy}`)) : info.isolated || info.multi ? this.changes!.stage(info.writeHome, path, text, from, runId) : this.changes!.writeWithUndo(info.writeHome, path, text, from, runId)).then(() => {}) } : {}),
          },
        );
      } catch (err) {
        outcome = { finishReason: "error", failed: { code: "internal", message: err instanceof Error ? err.message : String(err), retryable: false } };
      } finally {
        this.hub?.endRun(runId);
        this.active.delete(runId);
        this.runInfo.delete(runId);
        parent?.signal.removeEventListener("abort", onParentAbort);
        guard.dispose();
        this.lastUsed.set(key, Date.now());
        // The parent takes its slot back before this one is given to a waiting run.
        if (parent) this.scheduler?.resume(parent.runId);
        this.scheduler?.release(runId);
      }

      const usage = { inputTokens: outcome.inputTokens ?? 0, outputTokens: outcome.outputTokens ?? 0 };
      let end: RunEndInfo["end"];
      // A guard aborts the run too, but the run ends as failed with the guard's code, not as cancelled.
      if (guard.failure) {
        end = "failed";
        this.bus.publish<RunFailedPayload>({ ...base, type: "run.failed", from: target, causedBy: started.id, payload: guard.failure, meta: { durationMs: Date.now() - t0 } });
      } else if (ac.signal.aborted) {
        end = "cancelled";
        this.bus.publish({ ...base, type: "run.cancelled", from: parent ? asker : USER, causedBy: started.id, payload: {} });
      } else if (outcome.failed) {
        end = "failed";
        this.bus.publish<RunFailedPayload>({ ...base, type: "run.failed", from: target, causedBy: started.id, payload: outcome.failed });
      } else {
        end = "finished";
        this.bus.publish<RunFinishedPayload>({ ...base, type: "run.finished", from: target, causedBy: started.id, payload: { finishReason: outcome.finishReason, ...usage }, meta: { durationMs: Date.now() - t0 } });
      }
      this.runAfter(runId, { runId, conversationId: input.conversationId, agentId, ...(parent ? { parentRunId: parent.runId } : {}), end, spentTokens: guard.spent + (external ? usage.inputTokens + usage.outputTokens : 0) });
    })();

    return { runId, messageId: userMessageId, done };
  }

  /** Whether this agent has a run going in this chat now. */
  busyWith(conversationId: string, agentId: string): boolean {
    for (const r of this.runInfo.values()) if (r.conversationId === conversationId && r.agentId === agentId && !r.coordinator) return true;
    return false;
  }

  /** Whether any run (an agent's, or a pipeline, parallel run or group chat) is going in this chat now. */
  busy(conversationId: string): boolean {
    for (const r of this.runInfo.values()) if (r.conversationId === conversationId) return true;
    return false;
  }

  /** Listens for every run's end (after its end event and its afterRun callbacks). Returns the unsubscribe. */
  onRunEnded(fn: (e: RunEndInfo) => void): () => void {
    this.endListeners.push(fn);
    return () => {
      const i = this.endListeners.indexOf(fn);
      if (i >= 0) this.endListeners.splice(i, 1);
    };
  }

  /** Runs `fn` once the run ended (its end event is stored); at once if it already ended. */
  afterRun(runId: string, fn: () => void): void {
    if (!this.runInfo.has(runId)) return void queueMicrotask(fn);
    this.after.set(runId, [...(this.after.get(runId) ?? []), fn]);
  }

  private runAfter(runId: string, ended: RunEndInfo): void {
    const fns = this.after.get(runId) ?? [];
    this.after.delete(runId);
    // The run's own callbacks first (a handoff starts the next agent), then the listeners (the chat queue sees it).
    for (const fn of [...fns, ...this.endListeners.map((l) => () => l(ended))]) {
      try {
        fn();
      } catch (err) {
        console.error(`[runner] after run ${runId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /**
   * A pipeline or parallel run the user started (Hub 2): a run of its own in the chat, with
   * guards and Stop like any run, whose steps or children are child runs (parentRunId). It has
   * no agent session; its answer is what the work returns.
   */
  coordinate(input: CoordinateInput): { runId: string; messageId: string; done: Promise<void> } {
    const conv = this.store.getConversation(input.conversationId);
    if (!conv) throw new SendError("not_found", `Unknown conversation: ${input.conversationId}`);
    // Agent teams (change 5): in a team chat the coordinator stands for the lead, so its steps,
    // children and turns are members' runs and the Hub holds them to the team.
    const team = conv.team?.role === "lead" || conv.team?.role === "member" ? this.teams?.forChat(conv, {})?.team : undefined;
    const runId = `run_${ulid()}`;
    const userMessageId = `msg_${ulid()}`;
    const base = { conversationId: input.conversationId, runId };
    const agentId = input.recipe ? `${RECIPE_ACTOR_PREFIX}${input.recipe.id}` : `hub:${input.kind}`;
    const me: Actor = { kind: "agent", id: agentId, label: input.label };
    if (conv.title === "New chat") this.store.renameConversation(conv.id, input.text.slice(0, 60).replace(/\s+/g, " ").trim());
    this.bus.publish<MessageCreatedPayload>({ ...base, type: "message.created", from: USER, payload: { messageId: userMessageId, role: "user", text: input.text } });
    const started = this.bus.publish<RunStartedPayload>({
      ...base, type: "run.started", from: USER, to: me,
      payload: { agentId, coordinator: input.kind, ...(input.recipe ? { recipe: input.recipe } : {}), ...(input.accountId ? { accountId: input.accountId } : {}), ...(input.model ? { model: input.model } : {}), ...(team ? { team: startedTeam(team) } : {}) },
    });
    const ac = new AbortController();
    this.active.set(runId, ac);
    const guard = new RunGuard(this.withPrices(limitsFor(this.guardSettings(), input.accountId)), ac);
    const project = conv.projectId ? this.store.getProject(conv.projectId) : undefined;
    const info: RunInfo = {
      runId, conversationId: input.conversationId, agentId, actor: me, label: input.label, projectId: conv.projectId, rootFolder: project?.rootFolder ?? null,
      depth: 0, chain: [], home: base, signal: ac.signal, guard,
      ...(input.accountId ? { accountId: input.accountId } : {}), ...(input.model ? { model: input.model } : {}),
      writeHome: input.conversationId, isolated: false, userMessageId, coordinator: input.kind, ...(input.multi ? { multi: input.multi } : {}),
      startedId: started.id, startedAt: new Date().toISOString(),
      agentKind: "assistant", auto: newAutoState(),
      ...(team ? { team } : {}),
    };
    this.runInfo.set(runId, info);
    guard.start();
    const t0 = Date.now();
    const done = (async () => {
      let out: { text: string; failed?: RunFailedPayload };
      try {
        out = await input.work(info);
      } catch (err) {
        out = { text: "", failed: { code: "internal", message: err instanceof Error ? err.message : String(err), retryable: false } };
      } finally {
        this.active.delete(runId);
        this.runInfo.delete(runId);
        guard.dispose();
        this.hub?.endRun(runId);
      }
      if (out.text) this.bus.publish<MessageCreatedPayload>({ ...base, type: "message.created", from: me, causedBy: started.id, payload: { messageId: `msg_${ulid()}`, role: "assistant", text: out.text } });
      const end: RunEndInfo["end"] = guard.failure || (!ac.signal.aborted && out.failed) ? "failed" : ac.signal.aborted ? "cancelled" : "finished";
      if (guard.failure) this.bus.publish<RunFailedPayload>({ ...base, type: "run.failed", from: me, causedBy: started.id, payload: guard.failure, meta: { durationMs: Date.now() - t0 } });
      else if (ac.signal.aborted) this.bus.publish({ ...base, type: "run.cancelled", from: USER, causedBy: started.id, payload: {} });
      else if (out.failed) this.bus.publish<RunFailedPayload>({ ...base, type: "run.failed", from: me, causedBy: started.id, payload: out.failed, meta: { durationMs: Date.now() - t0 } });
      else this.bus.publish<RunFinishedPayload>({ ...base, type: "run.finished", from: me, causedBy: started.id, payload: { finishReason: "stop", inputTokens: 0, outputTokens: 0 }, meta: { durationMs: Date.now() - t0 } });
      this.runAfter(runId, { runId, conversationId: input.conversationId, agentId, end, spentTokens: guard.spent });
    })();
    return { runId, messageId: userMessageId, done };
  }

  /** A tool's pin for recipes (the hash of its input schema), or undefined when no such tool is connected. */
  toolPin(toolId: string): string | undefined {
    const t = this.tools?.find(toolId);
    return t ? schemaPin(t.inputSchema) : undefined;
  }

  /**
   * Runs a saved recipe (recipes.ts, BH04): its script in the Code Mode sandbox, without a model.
   * Every tool call goes through runTool like a model's (rules, modes, asks, previews, change sets),
   * under a harness__code_run call of the run. Refuses before it starts when a pinned tool is gone
   * or its input schema changed (drift), or when something else runs in the chat. Each write's
   * tool.call carries its own clientRequestId (recipeWriteKey) from the run's.
   */
  runRecipe(input: { conversationId: string; recipe: Recipe; values: Record<string, RecipeInputValue>; text: string; previewFirst?: boolean; onOk?: () => void; clientRequestId?: string }): { runId: string; messageId: string; done: Promise<void> } {
    const { recipe } = input;
    const drift = recipeDrift(recipe, (id) => this.toolPin(id));
    if (drift.length) throw new SendError("bad_request", driftText(drift));
    if (this.busy(input.conversationId)) throw new SendError("bad_request", "Something is still running in this chat. Wait for it to end or stop it, then run the recipe again.", "busy");
    return this.coordinate({
      conversationId: input.conversationId, text: input.text, kind: "recipe", label: `Recipe: ${recipe.title}`, recipe: { id: recipe.id, title: recipe.title },
      work: async (run) => {
        const tc: ToolCtx = { base: { conversationId: run.conversationId, runId: run.runId }, rootFolder: run.rootFolder, signal: run.signal, home: run.home, run, ...(input.previewFirst ? { previewFirst: true } : {}) };
        const stage = run.isolated || (this.changes?.settings().stageWrites ?? false);
        const callId = `recipe_${ulid()}`;
        const scriptActor: Actor = { kind: "tool", id: CODE_RUN_TOOL, label: "Run script" };
        const t0 = Date.now();
        const ev = this.bus.publish<ToolCallPayload>({ ...tc.base, type: "tool.call", from: run.actor, to: scriptActor, payload: { callId, toolId: CODE_RUN_TOOL, server: "harness", name: CODE_RUN_TOOL.replace(/^harness__/, ""), args: { code: recipe.script, input: input.values }, risk: "read" } });
        const allowed = new Set(Object.keys(recipe.pins));
        const maxWrites = recipe.expect?.maxWrites;
        let n = 0;
        let writes = 0;
        let refusedWrite = false;
        const refs: DrawingRef[] = [];
        const r = await runScript(recipeProgram(recipe.script, input.values), {
          toolIds: [...allowed],
          signal: run.signal,
          ...(recipe.expect?.maxCalls ? { limits: { calls: recipe.expect.maxCalls } } : {}),
          onCall: async (toolId, args) => {
            if (!allowed.has(toolId)) return { text: `${toolId} is not one of this recipe's tools (${[...allowed].join(", ") || "none"}).`, isError: true };
            const risk = this.tools?.find(toolId)?.risk;
            if (risk !== "read") {
              if (refusedWrite) return { text: "Not run: an earlier change in this recipe was refused.", isError: true, denied: true };
              if (maxWrites !== undefined && writes >= maxWrites) return { text: `Not run: this recipe makes at most ${maxWrites} change${maxWrites === 1 ? "" : "s"}.`, isError: true, denied: true };
              writes++;
            }
            // Each write has its own key: the run's clientRequestId (or its id) and the write's place.
            const key = risk !== "read" ? recipeWriteKey(input.clientRequestId ?? run.runId, writes) : undefined;
            const res = await this.runTool(tc, run.actor, { id: `${callId}.${++n}`, name: toolId, args }, stage, { eventId: ev.id, callId, ...(key ? { clientRequestId: key } : {}) });
            const denied = res.isError && RECIPE_REFUSED.test(res.text);
            if (denied && risk !== "read") refusedWrite = true;
            if (res.refs) refs.push(...res.refs.slice(0, Math.max(0, 100 - refs.length)));
            return { text: res.text, isError: res.isError, denied };
          },
        });
        const text = formatScriptResult(r);
        this.bus.publish<ToolResultPayload>({ ...tc.base, type: r.report.error ? "tool.error" : "tool.result", from: scriptActor, to: run.actor, causedBy: ev.id, payload: { callId, toolId: CODE_RUN_TOOL, text, isError: !!r.report.error, durationMs: Date.now() - t0, script: r.report, ...(refs.length ? { refs } : {}) } });
        if (r.report.error && r.report.limit !== "stopped") return { text, failed: { code: "recipe_failed", message: r.report.error, retryable: false } };
        if (!r.report.error && !run.signal.aborted) input.onOk?.();
        return { text };
      },
    });
  }

  /** The agent's session in this chat; a new one when there is none or its process ended. */
  private async sessionFor(conversationId: string, agentId: string, agent: NonNullable<ReturnType<Runner["agents"]["get"]>>, rootFolder: string | null, signal?: AbortSignal): Promise<{ session: Promise<AgentSession> }> {
    const key = `${conversationId}|${agentId}`;
    let session = this.sessions.get(key);
    // An external agent whose process ended starts again with a new session.
    if (session && !this.opening.has(key) && !(await session.then((s) => s.alive?.() ?? true, () => false))) {
      if (this.sessions.get(key) === session) this.sessions.delete(key);
      this.hub?.revokeSession(conversationId, agentId);
      session = undefined;
    }
    if (!session) {
      const spare = this.takeSpare(conversationId, agentId, rootFolder);
      const hubServer = spare || agent.descriptor.kind === "native" ? undefined : this.hub?.sessionServer(conversationId, agentId);
      // The run's Stop also stops a start still under way (initialize, session/new).
      const started = spare ?? agent.start({ conversationId, cwd: rootFolder, ...(hubServer ? { hubServer } : {}), ...(signal ? { signal } : {}) });
      session = started;
      this.sessions.set(key, started);
      this.opening.add(key);
      // Only this start's own entries: a start given up on Stop may end after a new one began.
      const mine = () => this.sessions.get(key) === started;
      started.then(() => {
        if (mine()) this.opening.delete(key);
      }, () => {
        if (!mine()) return;
        this.opening.delete(key);
        this.sessions.delete(key);
        this.hub?.revokeSession(conversationId, agentId);
      }); // a failed start is tried again next time
    }
    return { session };
  }

  /**
   * The run was stopped while its agent was still starting: that start is given up (the next
   * message starts a new one) and its session closed if it still comes up, so no process is left.
   */
  private abandonStart(conversationId: string, agentId: string, session: Promise<AgentSession>): void {
    const key = `${conversationId}|${agentId}`;
    if (this.sessions.get(key) !== session || !this.opening.has(key)) return;
    this.sessions.delete(key);
    this.opening.delete(key);
    this.lastUsed.delete(key);
    this.hub?.revokeSession(conversationId, agentId);
    session.then((s) => s.close()).catch(() => {});
  }

  /** Closes external agents' sessions that no run used for sessionIdleMs (their processes end). */
  closeIdleSessions(now = Date.now()): Promise<void> {
    const due: Promise<void>[] = [];
    for (const key of this.sessions.keys()) {
      if (this.opening.has(key) || this.warmTimers.has(key)) continue;
      const used = this.lastUsed.get(key);
      if (used === undefined || now - used < this.sessionIdleMs) continue;
      const [conv, agentId] = key.split("|") as [string, string];
      if (this.agents.get(agentId)?.descriptor.kind === "native") continue;
      if (this.busyWith(conv, agentId)) continue;
      this.lastUsed.delete(key);
      due.push(this.closeSession(conv, agentId));
    }
    return Promise.all(due).then(() => {});
  }

  /**
   * Starts an external agent's session for a chat ahead of the first message (picking the agent
   * or opening its chat is the user's action). Unused, it closes after WARM_IDLE_MS.
   */
  async warm(conversationId: string, agentId: string): Promise<{ started: boolean }> {
    const agent = this.agents.get(agentId);
    if (!agent || agent.descriptor.kind === "native") return { started: false };
    const d = this.agents.describe(agent.descriptor);
    if (d.managed || d.status !== "ready") return { started: false };
    const conv = this.store.getConversation(conversationId);
    if (!conv) throw new SendError("not_found", `Unknown conversation: ${conversationId}`);
    const rootFolder = conv.projectId ? this.store.getProject(conv.projectId)?.rootFolder ?? null : null;
    if (!rootFolder) return { started: false };
    const key = `${conversationId}|${agentId}`;
    const had = this.sessions.has(key);
    // A chat that already has a run keeps its session as before; only an idle one is warmed.
    if (had && !this.warmTimers.has(key)) return { started: false };
    const { session } = await this.sessionFor(conversationId, agentId, agent, rootFolder);
    session.catch(() => {});
    clearTimeout(this.warmTimers.get(key));
    const timer = setTimeout(() => {
      this.warmTimers.delete(key);
      void this.closeSession(conversationId, agentId);
    }, WARM_IDLE_MS);
    timer.unref?.();
    this.warmTimers.set(key, timer);
    return { started: !had };
  }

  /**
   * The new-chat screen: no chat exists yet, so the agent's session starts in the project's folder
   * as a spare, and the next chat there that needs the agent takes it (sessionFor). One spare per
   * agent: a spare for another folder is closed. Unused, it closes after WARM_IDLE_MS. Only agents
   * whose session does not depend on the chat (ACP and process agents) get one.
   */
  async warmSpare(projectId: string, agentId: string): Promise<{ started: boolean }> {
    const agent = this.agents.get(agentId);
    if (!agent || !spareKinds.has(agent.descriptor.kind)) return { started: false };
    const d = this.agents.describe(agent.descriptor);
    if (d.managed || d.status !== "ready") return { started: false };
    const project = this.store.getProject(projectId);
    if (!project) throw new SendError("not_found", `Unknown project: ${projectId}`);
    const rootFolder = project.rootFolder ?? null;
    if (!rootFolder) return { started: false };
    const old = this.spares.get(agentId);
    if (old?.rootFolder === rootFolder) {
      old.timer.refresh();
      return { started: false };
    }
    if (old) this.dropSpare(agentId);
    const placeholderId = `spare_${ulid()}`;
    const hubServer = this.hub?.sessionServer(placeholderId, agentId);
    const session = agent.start({ conversationId: placeholderId, cwd: rootFolder, ...(hubServer ? { hubServer } : {}) });
    const timer = setTimeout(() => this.dropSpare(agentId, spare), WARM_IDLE_MS);
    timer.unref?.();
    const spare: SpareSession = { rootFolder, placeholderId, session, timer };
    this.spares.set(agentId, spare);
    session.then((s) => void (spare.ready = s), () => {
      // A failed start is not kept: the first message starts the agent as usual.
      if (this.spares.get(agentId) === spare) this.dropSpare(agentId, spare);
      else this.hub?.revokeSession(placeholderId, agentId);
    });
    return { started: true };
  }

  /** The agent's spare session for this folder, handed to the chat (its Hub token moves too); none when there is no live one. */
  private takeSpare(conversationId: string, agentId: string, rootFolder: string | null): Promise<AgentSession> | undefined {
    const spare = this.spares.get(agentId);
    if (!spare || !rootFolder || spare.rootFolder !== rootFolder) return undefined;
    if (spare.ready && spare.ready.alive?.() === false) {
      this.dropSpare(agentId, spare);
      return undefined;
    }
    clearTimeout(spare.timer);
    this.spares.delete(agentId);
    this.hub?.moveSession(spare.placeholderId, conversationId, agentId);
    return spare.session;
  }

  /** Closes the agent's spare session (or only this one, when it is still the agent's spare). */
  private dropSpare(agentId: string, only?: SpareSession): void {
    const spare = this.spares.get(agentId);
    if (!spare || (only && spare !== only)) return;
    clearTimeout(spare.timer);
    this.spares.delete(agentId);
    this.hub?.revokeSession(spare.placeholderId, agentId);
    spare.session.then((x) => x.close()).catch(() => {});
  }

  private clearWarm(key: string): void {
    clearTimeout(this.warmTimers.get(key));
    this.warmTimers.delete(key);
  }

  /**
   * Ends one agent's session in one chat, when nothing runs there: for a child chat used once
   * (a group chat turn), so an external agent's process does not stay open until shutdown.
   */
  async closeSession(conversationId: string, agentId: string): Promise<void> {
    const key = `${conversationId}|${agentId}`;
    const s = this.sessions.get(key);
    if (!s || [...this.runInfo.values()].some((r) => r.conversationId === conversationId && r.agentId === agentId)) return;
    this.sessions.delete(key);
    this.hub?.revokeSession(conversationId, agentId);
    await s.then((x) => x.close()).catch(() => {});
  }

  /** Ends the sessions of one agent (its kill switch), or of every agent (on shutdown). Running turns are cancelled first. */
  async closeSessions(agentId?: string): Promise<void> {
    if (agentId === undefined) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
    for (const id of [...this.spares.keys()]) if (agentId === undefined || id === agentId) this.dropSpare(id);
    const keys = [...this.sessions.keys()].filter((k) => agentId === undefined || k.endsWith(`|${agentId}`));
    for (const [runId, info] of this.runInfo) if (agentId === undefined || info.agentId === agentId) this.active.get(runId)?.abort();
    const all = keys.map((k) => this.sessions.get(k)!);
    for (const k of keys) {
      this.sessions.delete(k);
      const [conv, agent] = k.split("|") as [string, string];
      this.hub?.revokeSession(conv, agent);
    }
    await Promise.all(all.map((s) => s.then((x) => x.close()).catch(() => {})));
  }

  /**
   * Runs a Hub tool for an external agent's MCP call (5.4): the same tool.call,
   * permission and tool.result path as every other tool, in the agent's run.
   */
  runHubTool(runId: string, toolId: string, args: unknown, signal?: AbortSignal): Promise<ToolRunResult> {
    const run = this.runInfo.get(runId);
    if (!run) return Promise.resolve({ text: "The run this call belongs to has ended.", isError: true, durationMs: 0 });
    const sig = signal ? AbortSignal.any([run.signal, signal]) : run.signal;
    return this.runTool({ base: { conversationId: run.conversationId, runId }, rootFolder: run.rootFolder, signal: sig, home: run.home, run }, run.actor, { id: `hub_${ulid()}`, name: toolId, args }, run.isolated || !!run.multi || (this.changes?.settings().stageWrites ?? false));
  }

  /**
   * Host calls of several-agent messages wait in line, one at a time per host server (CX15, W.4.4
   * rule 7): a Revit add-in answers one request at a time. Other runs' calls are not held.
   */
  private readonly hostLines = new Map<string, Promise<void>>();

  /** How many several-agent host calls wait for a host server now (tests, lanes). */
  hostQueue(server: string): number {
    return this.hostWaiting.get(server) ?? 0;
  }
  private readonly hostWaiting = new Map<string, number>();

  private async runTool(tc: ToolCtx, model: Actor, call: { id: string; name: string; args: unknown }, stage = false, parent?: ToolParent): Promise<ToolRunResult> {
    const tool = tc.run?.multi ? this.tools?.find(call.name) : undefined;
    if (!tool || !(tool.hostScope || tool.hostReview)) return this.runToolNow(tc, model, call, stage, parent);
    const server = tool.server;
    const before = this.hostLines.get(server) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const line = before.then(() => mine);
    this.hostLines.set(server, line);
    this.hostWaiting.set(server, (this.hostWaiting.get(server) ?? 0) + 1);
    try {
      await before;
      this.hostWaiting.set(server, (this.hostWaiting.get(server) ?? 1) - 1);
      return await this.runToolNow(tc, model, call, stage, parent);
    } finally {
      release();
      if (this.hostLines.get(server) === line) this.hostLines.delete(server);
    }
  }

  private async runToolNow(tc: ToolCtx, model: Actor, call: { id: string; name: string; args: unknown }, stage = false, parent?: ToolParent): Promise<ToolRunResult> {
    const { rootFolder, signal, home } = tc;
    // A call made by a Code Mode script: its events point to the harness__code_run call.
    const base = parent ? { ...tc.base, parentId: parent.eventId } : tc.base;
    const nested = parent ? { parentCallId: parent.callId } : {};
    const nestedCall = { ...nested, ...(parent?.clientRequestId ? { clientRequestId: parent.clientRequestId } : {}) };
    const tool = this.tools?.find(call.name);
    const toolActor: Actor = { kind: "tool", id: call.name, label: tool?.title ?? tool?.name ?? call.name };
    const t0 = Date.now();
    const result = (text: string, isError: boolean, causedBy: string, refs?: DrawingRef[], knowledge?: KnowledgeToolResult, undo?: ToolResultPayload["undo"], images?: ToolResultPayload["images"], modelChanges?: ToolResultPayload["modelChanges"]) => {
      const durationMs = Date.now() - t0;
      const r = { ...(refs?.length ? { refs: refs.slice(0, 100) } : {}), ...(knowledge ? { knowledge } : {}) };
      // Images go to the model with the result; a Code Mode script's call gives its result to the script, so it keeps none.
      const img = images?.length && !isError && !parent ? { images } : {};
      this.bus.publish<ToolResultPayload>({ ...base, type: isError ? "tool.error" : "tool.result", from: toolActor, to: model, causedBy, payload: { callId: call.id, toolId: call.name, text, isError, durationMs, ...r, ...(undo ? { undo } : {}), ...img, ...(modelChanges ? { modelChanges } : {}), ...nested } });
      return { text, isError, durationMs, ...r };
    };

    if (!tool || !this.tools) {
      const ev = this.bus.publish<ToolCallPayload>({ ...base, type: "tool.call", from: model, to: toolActor, payload: { callId: call.id, toolId: call.name, server: "?", name: call.name, args: call.args, risk: "write", ...nestedCall } });
      return result(`Unknown tool: ${call.name}`, true, ev.id);
    }
    // The agent's tool list (agent presets) is enforced here too, not only by what the model is offered.
    if (tc.run?.allowTool && !tc.run.allowTool(tool)) {
      const ev = this.bus.publish<ToolCallPayload>({ ...base, type: "tool.call", from: model, to: toolActor, payload: { callId: call.id, toolId: tool.id, server: tool.server, name: tool.name, args: call.args, risk: tool.risk, ...nestedCall } });
      // A planner run (NP.1.3): it reads, asks and proposes; the team does the work after the user accepts.
      if (tc.run.readOnlyWhy) return result(`Not allowed: ${tc.run.readOnlyWhy} ${tool.server}.${tool.name} changes something, so it was refused. Do not try it again; read, then say in your answer what should change.`, true, ev.id);
      if (tc.run.planner && tool.id !== PLAN_PROPOSE_TOOL_ID) return result(`Not allowed in a "Plan with a team" chat: ${tool.server}.${tool.name}. Here you only read, ask and propose the plan with plan_propose; the team does the work after the user accepts. Do not try it again.`, true, ev.id);
      return result(`Not allowed: ${tc.run.label} may not use ${tool.server}.${tool.name} (it is outside its tool list in Builder → Agents, or a write in a test run). Do not try it again; use the tools you were given.`, true, ev.id);
    }

    // With change sets on, a staged tool only proposes; Apply is the user's approval (5.8).
    // A host write tool with review before apply (hostReview: its host, over its wire or MCP, lists
    // dry_run) always previews and stages through the one review path (hosts/review.ts), also for CLI
    // calls and with file staging off, as Revit writes did before the add-in moved out.
    // Rules, modes and risk classes (9.3) of the chat the user looks at, also for a delegated agent.
    const projectId = this.store.getConversation(home.conversationId)?.projectId ?? null;
    const remote = this.remoteChats.get(home.conversationId);
    // Auto stages no files: the tools change the files directly (owner, 2026-12). A host write
    // with review before apply still previews first (question 2, owner 2026-12): the add-in dry-runs it,
    // and Auto presses Apply itself only when the preview can apply, has no errors and deletes
    // nothing. Anything else waits in the change set for the user's Apply, as in Ask.
    // Accept edits does the same for the calls it counts as edits (acceptEditsAsks): file writes in
    // the project and host writes on the open document; everything else is decided as in Ask.
    // A CLI call that names another chat (askCap) does not get that chat's mode: it is decided as in Ask.
    // A website's call (web connector) never gets a chat's mode either.
    // A scheduled run is read-only whatever the chat's mode (J.3.5).
    const scheduled = !!tc.run?.scheduled;
    // A several-agent message (CX15): no Auto or Accept edits for its runs; every write stages and asks.
    // An isolated run (a parallel child, a subagent) neither: its writes wait in its own change set, in every mode.
    const isolated = !!tc.run?.isolated;
    const chatMode = !remote && !tc.askCap && !tc.previewFirst && !tc.web && !scheduled && !tc.run?.multi && !isolated ? this.permissions?.mode(home.conversationId, projectId) : undefined;
    const autoMode = chatMode === "auto";
    // A weak model (question 29): its writes always preview and ask, also in Auto, so they stage
    // as in Ask and are never applied by the mode itself. Off until the user sets the threshold.
    const weakSetting = tool.risk !== "read" && !tool.selfApproval && this.routeScores ? this.permissions?.settings().weakModels : undefined;
    const weak = weakSetting ? weakModelReason(this.routeScores?.() ?? [], callerOfActor(model), weakSetting) : undefined;
    const run = tc.run;
    // Who calls: a remote caller's run, the CLI (no run), or the run's agent (the Assistant or a preset, or an external agent).
    const agent: PermissionAgent = remote || tc.web ? "remote" : !run ? "cli" : run.agentKind;
    // The files it writes, resolved: "in the project" means every target is inside the project folder.
    const writePaths = tool.fileWrite ? tool.fileWrite.args.flatMap((a) => argValues(call.args, a) ?? []) : [];
    const targets = tool.fileWrite ? writeTargets(writePaths, rootFolder) : undefined;
    const cdeLocked = tool.risk !== "read" ? this.cdeLockOf(projectId, writePaths, rootFolder) : undefined;
    const rolesLocked = this.writesRolesFile(writePaths, rootFolder);
    const pcall: PermissionCall = {
      toolId: tool.id, server: tool.server, name: tool.name, risk: tool.risk, args: call.args, conversationId: home.conversationId, projectId,
      inProject: targets ? targets.inProject : !!rootFolder, agent,
      ...(targets ? { writesFiles: true } : {}),
      ...(targets?.protectedPath ? { protectedPath: targets.protectedPath } : {}),
      ...(tool.selfApproval ? { selfApproval: true } : {}), ...(tool.hostScope ? { hostScope: tool.hostScope } : {}), ...(tool.unannotated ? { unannotated: true } : {}), ...(tool.untrusted ? { untrusted: true } : {}),
      ...(tool.fileWrite?.undo && this.changes && rootFolder ? { undoable: true } : {}),
      ...(weak ? { weakModel: weak } : {}),
      ...(cdeLocked ? { cdeLocked } : {}),
    };
    // The chat's mode runs this call's edits itself: Auto (but the hard list), or Accept edits for an edit.
    const modeEdits = !weak && (autoMode || (chatMode === "accept-edits" && !acceptEditsAsks(pcall)));
    const stageNow = stage && !modeEdits;
    const hostPreview = !!tool.staged && !!tool.hostReview && !!this.changes;
    // A website's call to a tool that only the web stages (issues.add): a staged item of the chat's change set, whatever the project folder.
    const webStaged = !!tc.web && !!tool.webStaged && !!this.changes;
    const staged = hostPreview || webStaged || (!!tool.staged && !!this.changes && stageNow && !!rootFolder);
    const decide = (asStaged: boolean): PermissionVerdict | undefined => {
      // A Published or Archived file (BK11) is never written, whoever calls and in every mode, also without a Permission Engine.
      if (cdeLocked) return { decision: "deny", source: "guard", reason: cdeLockedReason(cdeLocked) };
      if (rolesLocked) return { decision: "deny", source: "guard", reason: "Owner only: an agent does not change the team's roles file." };
      const decided = this.permissions?.decide({
        ...pcall, ...(asStaged ? { staged: true } : {}),
        ...(run?.auto.tainted ? { tainted: true } : {}),
      });
      if (tc.askCap && decided?.auto) return { decision: "ask", source: "mode", reason: "A t3lab CLI call made in a chat other than Agent CLI: it asks, whatever that chat's mode." };
      if (tc.previewFirst && decided?.auto) return { decision: "ask", source: "mode", reason: "The first run of this recipe in this project asks before each change, even under Auto or Accept edits." };
      // An isolated run's file or host write that cannot be staged (a PDF export, a host without a dry run) would
      // change the folder or the model although its answer may be discarded: the mode does not run it, the user decides.
      if (isolated && !asStaged && tool.risk !== "read" && (tool.fileWrite || tool.hostScope || tool.hostReview) && decided?.auto) {
        return { decision: "ask", source: "mode", reason: "This agent's changes are kept apart for review, but this one cannot be staged: it would change the project or the model at once. It asks, even under Auto or Accept edits." };
      }
      // A website's call (web connector, F.4.3): reads as decided; in Read-only everything else is denied, in Ask it asks.
      // A write from a website is only ever staged (a change set or a host preview): one that cannot be staged here never runs.
      if (tc.web && tool.risk !== "read" && !asStaged && tc.web.mode === "ask" && !tool.selfApproval) {
        return { decision: "deny", source: "mode", reason: "A website's change is only ever staged for review, and this one cannot be staged here (the tool has no review before apply now, or the project has no folder). Nothing was changed." };
      }
      if (tc.web) return webCallVerdict(decided ?? { decision: "ask", source: "default", reason: "" }, { risk: tool.risk, ...(tool.selfApproval ? { selfApproval: true } : {}) }, tc.web.mode);
      // A remote caller's run (A2A, 9.8): reads as usual; everything else asks at the PC, or is denied in Read-only.
      return remote ? remoteCallVerdict(decided ?? { decision: "ask", source: "default", reason: "" }, { risk: tool.risk, ...(tool.selfApproval ? { selfApproval: true } : {}) }, remote.mode) : decided;
    };
    const alwaysAsk = !!alwaysAsks(pcall);
    const verdict = decide(staged);
    /** The verdict let the call run through the mode (Auto or Accept edits): count it for the run summary. */
    const useAuto = (v: PermissionVerdict | undefined): boolean => {
      if (!v?.auto || v.decision !== "allow") return false;
      if (run) run.auto.approved++;
      return true;
    };
    let auto = useAuto(verdict);
    const callEv = this.bus.publish<ToolCallPayload>({
      ...base, type: "tool.call", from: model, to: toolActor,
      payload: {
        callId: call.id, toolId: tool.id, server: tool.server, name: tool.name, args: call.args, risk: tool.risk, ...(staged ? { staged: true } : {}),
        ...(verdict ? { permission: { decision: verdict.decision, reason: verdict.reason, ...(verdict.ruleId ? { ruleId: verdict.ruleId } : {}), ...(auto ? { auto: true } : {}) } } : {}),
        ...nestedCall,
      },
    });

    // Hub tools work only inside a run (never for the CLI token: 5.4).
    if (tool.server === HUB_TOOL_SERVER && !tc.run) return result("Hub tools can only be used by an agent inside a chat run.", true, callEv.id);
    // The screen and the mouse are for a chat run of the user, whatever the rules say.
    if (tool.server === DESKTOP_CONTROL_SERVER && (!tc.run || remote || tc.web || scheduled)) return result("Desktop control works only in a chat run, not from the CLI, a schedule, a website or another computer.", true, callEv.id);
    // Network tools (an APS download) only inside a chat run: never for the CLI token, and before any prompt.
    // A `cliAsk` tool (tables.verify) is the exception: the CLI may call it, and every call asks the
    // user, except in Auto, which asks nothing (owner, 2026-12).
    if (tool.risk === "network" && !tc.run && !tool.cliAsk) return result(`${tool.server}.${tool.name} cannot be called through the t3lab CLI. Ask the user to do it in the app.`, true, callEv.id);
    const cliMustAsk = !!tool.cliAsk && !tc.run && !autoMode;

    /** The verdict's prompt; a message when the call may not run. */
    const gate = async (v: typeof verdict, asStaged: boolean): Promise<string | undefined> => {
      if (v?.decision === "deny") return `Not allowed: ${v.reason} Do not try it again; ask the user what to do instead.`;
      if (cliMustAsk || (v ? v.decision === "ask" : !asStaged && !tool.selfApproval && tool.risk !== "read")) {
        // Nobody is at the PC during a scheduled run: what would ask is refused, never left waiting.
        if (scheduled) return `Not allowed in a scheduled run: ${tool.server}.${tool.name} would need the user's approval, and nobody is there to give it. Do not try it again; use ask_later if the user must decide something.`;
        if (!this.permissions) return "This tool changes data and no one is available to approve it.";
        const { decision: d, reason } = await this.askUserWithReason(tc, { callId: call.id, toolId: tool.id, server: tool.server, name: tool.name, args: call.args, risk: tool.risk, ...(v ? { reason: v.reason } : {}), ...(remote ? { remote: { caller: remote.caller, agent: remote.agent } } : {}), ...(tc.web ? { web: { connection: tc.web.connection } } : {}), ...(alwaysAsk ? { alwaysAsk: true } : {}), ...nested }, callEv.id, projectId, parent);
        tc.web?.onAnswer?.(d);
        if (d === "deny") return deniedText(reason);
      }
      return undefined;
    };
    const blocked = await gate(verdict, staged);
    if (blocked) return result(blocked, true, callEv.id);

    // Tool timeout (5.6): the clock starts after the approval. Revit tools get a longer limit.
    // Hub tools that wait for another agent or the user have their own limits.
    const s = this.guardSettings();
    const limit = tool.server === HUB_TOOL_SERVER ? 0 : tool.server === "revit" || tool.server === "autocad" ? s.revitToolTimeoutMs : s.toolTimeoutMs;
    const tcAbort = new AbortController();
    const onAbort = () => tcAbort.abort();
    if (signal.aborted) tcAbort.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;
    // A clock per run of the tool (a Revit call that could not be previewed asks first, then runs again).
    const clock = () => new Promise<ToolOutput>((resolve) => {
      clearTimeout(timer);
      if (!limit) return;
      timer = setTimeout(() => {
        timedOut = true;
        tcAbort.abort();
        resolve({ text: `Stopped: ${tool.title ?? tool.name} ran longer than ${fmtDuration(limit)}.`, isError: true });
      }, limit);
    });
    try {
      // Reads see the overlay whenever staging is on; writes of staged tools go to it.
      // A delegated agent stages into the change set of the chat the user looks at (5.4).
      // A parallel child, and what it delegates, stages into that child's chat instead (Hub 2).
      const writeTo = tc.run?.writeHome ?? home.conversationId;
      const staging = stageNow && this.changes && rootFolder ? { staging: this.changes.staging(writeTo, model, base.runId) } : {};
      // The tool.call event's id goes to every call, also one from tools.call (CLI, an external agent),
      // so what a tool records points at its call: Delete of an artifact finds and scrubs it (A20).
      const hubCtx = tc.run ? { runId: base.runId, callEventId: callEv.id, callId: call.id } : { callEventId: callEv.id };
      const kb = tc.run?.knowledgeBases ? { knowledgeBases: tc.run.knowledgeBases } : {};
      const changes = this.changes;
      // The set the preview made, for the mode's own Apply below.
      let previewSet: ReturnType<ChangeSets["stagePreview"]> | undefined;
      const preview = hostPreview && changes ? { hostPreview: { stage: (doc: RevitDocumentRef, p: RevitPreview, rows: PreviewRow[], target?: Parameters<ChangeSets["stagePreview"]>[6]) => (previewSet = changes.stagePreview(writeTo, doc, p, rows, model, base.runId, target, call.id)) } } : {};
      // A file write the mode ran goes through the change set, which keeps the old text for Undo (9.3).
      const undoWrite = () => (auto && tool.fileWrite?.undo && changes && rootFolder && !("staging" in staging)
        ? {
            undoWrite: async (path: string, text: string | Buffer) => {
              const item = await changes.writeWithUndo(writeTo, path, text, model, base.runId);
              const set = changes.open(writeTo);
              return { text: `Wrote ${text.length} ${typeof text === "string" ? "characters" : "bytes"} to ${item.path} (the chat's mode ran it without asking; the user can undo it from the run summary or the change set).`, undo: { changeSetId: set?.id ?? "", itemId: item.id } };
            },
          }
        : {});
      const issueStaging = webStaged && changes ? { issueStaging: { stage: (drafts: IssueDraft[]) => changes.stageIssues(writeTo, drafts, model, base.runId) } } : {};
      const ctx = { conversationId: base.conversationId, rootFolder, signal: tcAbort.signal, actorLabel: model.label ?? model.id, ...staging, ...issueStaging, ...hubCtx, ...kb, ...(this.resultChars() ? { maxResultChars: this.resultChars()! } : {}), ...(scheduled ? { lane: "auto" as const } : {}) };
      let out = await Promise.race([this.tools.call(tool.id, call.args, { ...ctx, ...preview, ...undoWrite() }), clock()]);
      if (out.previewUnavailable && !timedOut) {
        // The add-in cannot preview this call (no dry_run, or dry_run_unsupported): nothing ran. It is a
        // direct write now, so it asks like any write (or runs through the mode, counted), as one Undo step in Revit.
        clearTimeout(timer);
        const direct = decide(false);
        auto = useAuto(direct);
        const why = await gate(direct, false);
        out = why ? { text: `${out.text} ${why}`, isError: true } : await Promise.race([this.tools.call(tool.id, call.args, ctx), clock()]);
      }
      if (out.deleteConsent && !timedOut) {
        // The add-in's delete guard: the call would also delete elements it did not name, so it rolled
        // back and nothing changed. That always asks, in every mode (Auto too): only the user's
        // Allow lets the same call run again with allow_delete. The permission events are the audit record.
        clearTimeout(timer);
        const deletes = out.deleteConsent;
        const what = deleteSummaryText(deletes);
        if (scheduled) out = { text: `${out.text} Nothing was changed. Not allowed in a scheduled run: deleting ${what} that the call did not name needs the user's approval, and nobody is there to give it. Do not try it again; use ask_later if the user must decide something.`, isError: true };
        else if (!this.permissions) out = { text: `${out.text} Nothing was changed, and no one is available to approve the deletes.`, isError: true };
        else {
          const d = await this.askUser(tc, {
            callId: call.id, toolId: tool.id, server: tool.server, name: tool.name, args: call.args, risk: tool.risk,
            reason: `Revit would also delete ${what} that this call did not name. It rolled back, so nothing has changed yet.`,
            alwaysAsk: true, deletes,
            ...(remote ? { remote: { caller: remote.caller, agent: remote.agent } } : {}), ...(tc.web ? { web: { connection: tc.web.connection } } : {}), ...nested,
          }, callEv.id, projectId, parent);
          tc.web?.onAnswer?.(d);
          if (d === "deny") out = { text: `${out.text} Nothing was changed. The user did not allow deleting ${what}. Do not try it again; ask the user what to do instead.`, isError: true };
          else {
            out = await Promise.race([this.tools.call(tool.id, call.args, { ...ctx, allowDelete: true }), clock()]);
            if (!out.isError) out = { ...out, text: `The user allowed deleting ${what} that the call did not name.\n${out.text}` };
          }
        }
      }
      // Auto or Accept edits after a clean dry run (question 2): the preview is staged; when the chat's
      // mode approved the call (not the hard list, which leaves it to the user's Apply; in Accept edits
      // only an edit), the host could apply it, it has no errors and it deletes nothing, the harness
      // applies it now, as one Undo step. A staged call's verdict is "only proposes" (no auto mark), so
      // the mode's approval is read here.
      const modeApproved = modeEdits && verdict?.decision === "allow" && !hardListReason(pcall);
      if (modeApproved && previewSet && changes && !timedOut && !out.isError) {
        const why = autoApplyBlocker(previewSet);
        if (why) out = { ...out, text: `${out.text}\n${modeName(chatMode)} did not apply this preview: ${why}. It waits in the change set for the user's Apply.` };
        else {
          try {
            const done = await changes.apply(previewSet.id, { auto: { by: model, runId: base.runId } });
            out = { ...out, text: autoAppliedText(tool.name, done, modeName(chatMode)) };
          } catch (err) {
            out = { ...out, text: `${out.text}\n${modeName(chatMode)} tried to apply this preview, but it was refused: ${err instanceof Error ? err.message : String(err)} It waits in the change set for the user.` };
          }
        }
      }
      // Outside content read by this call: from now on network and execute ask even with a rule (9.5).
      if (run && (tool.externalContent || tool.risk === "network")) run.auto.tainted = true;
      const r = result(out.text, out.isError, callEv.id, out.refs, out.knowledge, out.undo, out.images, out.modelChanges);
      if (timedOut) tc.run?.guard.stop("tool_timeout", out.text);
      return r;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  }

  /** The tools a scoped run may offer to its model. */
  private toolSpecs(run: RunInfo): ToolSpec[] {
    const all = this.tools?.list() ?? [];
    return all.filter((t) => !run.allowTool || run.allowTool(t)).map((t) => ({ name: t.id, description: t.description || t.title || t.name, inputSchema: t.inputSchema }));
  }

  /** The run and the runs above it: waiting for the user pauses all their wall clocks. */
  private chain(run: RunInfo | undefined): RunInfo[] {
    const out: RunInfo[] = [];
    for (let r = run; r; r = r.parentRunId ? this.runInfo.get(r.parentRunId) : undefined) out.push(r);
    return out;
  }

  /** Pauses the wall clocks of a run and its parents while it waits for the user; returns the resume. */
  waitForUser(run: RunInfo | undefined): () => void {
    const runs = this.chain(run);
    for (const r of runs) r.guard.waitStart();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      for (const r of runs) r.guard.waitEnd();
    };
  }

  /**
   * Asks the user through the Permission Engine and records the question and the answer.
   * A delegated agent's request is shown in the chat the user looks at, "via" that agent.
   */
  private async askUser(tc: ToolCtx, req: Omit<PermissionRequestedPayload, "requestId">, causedBy: string | undefined, projectId?: string | null, parent?: ToolParent): Promise<PermissionDecision> {
    return (await this.askUserWithReason(tc, req, causedBy, projectId, parent)).decision;
  }

  /** askUser, with the reason the user gave when they denied (Deny with reason). */
  private async askUserWithReason(tc: ToolCtx, req: Omit<PermissionRequestedPayload, "requestId">, causedBy: string | undefined, projectId?: string | null, parent?: ToolParent): Promise<{ decision: PermissionDecision; reason?: string }> {
    const { home, run } = tc;
    const delegated = home.runId !== tc.base.runId;
    // In the parent chat, but still an event of the delegated run (its summary counts it).
    const where = { ...(delegated ? { conversationId: home.conversationId, runId: tc.base.runId } : tc.base), ...(parent ? { parentId: parent.eventId } : {}) };
    const via = delegated && run ? { via: { agentId: run.agentId, label: run.label, conversationId: run.conversationId, runId: run.runId } } : {};
    const project = projectId !== undefined ? projectId : (this.store.getConversation(home.conversationId)?.projectId ?? null);
    // A remote caller's or a website's request is answered once: no rule is stored from it.
    const { requestId, decision } = this.permissions!.ask(home.conversationId, req.toolId, tc.signal, { projectId: project, risk: req.risk, ...(req.remote || req.web ? { once: true } : {}), ...(req.alwaysAsk ? { alwaysAsk: true } : {}) });
    const asked = this.bus.publish<PermissionRequestedPayload>({ ...where, type: "permission.requested", from: SYSTEM, to: USER, ...(causedBy ? { causedBy } : {}), payload: { requestId, ...req, ...via } });
    this.openApprovals.set(requestId, asked);
    if (req.web) tc.web?.onAsk?.(requestId);
    // Time spent waiting for the user does not count for the wall clock (of the parents either).
    const resume = this.waitForUser(run);
    let d: PermissionDecision;
    try {
      d = await decision;
    } finally {
      resume();
      this.openApprovals.delete(requestId);
    }
    const answeredBy = this.approvalVia.get(requestId);
    this.approvalVia.delete(requestId);
    // Only a Deny carries the user's reason; one given with an allow answer is dropped.
    const reason = d === "deny" ? this.denyReasons.get(requestId) : undefined;
    this.denyReasons.delete(requestId);
    this.bus.publish<PermissionResolvedPayload>({ ...where, type: "permission.resolved", from: USER, ...(causedBy ? { causedBy } : {}), payload: { requestId, callId: req.callId, decision: d, ...(reason ? { reason } : {}) }, ...(answeredBy ? { meta: { via: answeredBy } } : {}) });
    return { decision: d, ...(reason ? { reason } : {}) };
  }

  /** True when one of these paths is the team's roles file. */
  private writesRolesFile(paths: readonly string[], rootFolder: string | null): boolean {
    const file = paths.length ? this.rolesFile?.() : undefined;
    const same = (p: string) => (rootFolder ? resolve(rootFolder, p) : resolve(p)).toLowerCase();
    return !!file && paths.some((p) => same(p) === resolve(file).toLowerCase());
  }

  /** The Published or Archived CDE folder (BK11) one of these paths lands in, or undefined. Never throws. */
  private cdeLockOf(projectId: string | null, paths: readonly string[], rootFolder: string | null): CdeLock | undefined {
    if (!this.cdeGuard || !projectId || !paths.length) return undefined;
    const rel = projectRelativePaths(paths, rootFolder);
    if (!rel.length) return undefined;
    try {
      return this.cdeGuard(projectId, rel);
    } catch {
      return undefined;
    }
  }

  /**
   * An agent's own permission request (ACP): always the user's decision, unless the
   * user already allowed this kind of action for the chat. Without a Permission
   * Engine nobody can answer, so it is denied.
   */
  private async agentPermission(tc: ToolCtx, req: Omit<PermissionRequestedPayload, "requestId" | "risk"> & { risk?: ToolRisk; kind?: string; paths?: string[] }, causedBy: string | undefined): Promise<PermissionDecision> {
    if (!this.permissions) return "deny";
    // A scheduled run is read-only and nobody is there to approve: an external agent's own actions are refused.
    if (tc.run?.scheduled) return "deny";
    // A read-only agent of a several-agent message (CX15): its own edits are refused too. A file write
    // goes on to writeFile, which refuses it with the reason (clearer to the agent than "the user did not allow").
    if (tc.run?.readOnlyWhy) return req.kind === "fs_write" ? "allow_once" : "deny";
    // The agent's own tools have no read class here: it asks only for actions that change something.
    const risk: ToolRisk = req.risk && req.risk !== "read" ? req.risk : "write";
    const projectId = this.store.getConversation(tc.home.conversationId)?.projectId ?? null;
    // The files it names (an edit's locations, fs/write_text_file's path): inside the project? protected?
    const targets = writeTargets(req.paths ?? [], tc.rootFolder);
    const cdeLocked = this.cdeLockOf(projectId, req.paths ?? [], tc.rootFolder);
    if (cdeLocked || this.writesRolesFile(req.paths ?? [], tc.rootFolder)) return "deny";
    const remote = this.remoteChats.has(tc.home.conversationId);
    const call: PermissionCall = {
      toolId: req.toolId, server: req.server, name: req.name, risk, args: req.args, conversationId: tc.home.conversationId, projectId,
      inProject: targets ? targets.inProject : false, agent: remote ? "remote" : (tc.run?.agentKind ?? "external"),
      ...(targets?.protectedPath ? { protectedPath: targets.protectedPath } : {}), ...(req.kind ? { acpKind: req.kind } : {}),
      ...(tc.run?.auto.tainted ? { tainted: true } : {}),
    };
    let v = this.permissions.decide(call);
    if (v.decision === "deny") return "deny";
    // An isolated run (a parallel child, a subagent): a change the agent makes with its own tools cannot be
    // staged, so the mode does not run it. A write through fs/write_text_file is staged by writeFile.
    if (tc.run?.isolated && v.auto && req.kind !== "fs_write" && ["write", "destructive", "execute"].includes(acpKindRisk(req.kind ?? "other"))) {
      v = { decision: "ask", source: "mode", reason: "This agent's changes are kept apart for review, but what it does with its own tools cannot be staged: it would change the project at once. It asks, even under Auto or Accept edits." };
    }
    if (v.decision === "allow" && !remote) {
      // Let run by the mode (Auto or Accept edits): counted like our own tools' calls it ran (ops.status, the run's count).
      if (v.auto && tc.run) tc.run.auto.approved++;
      return "allow_conversation";
    }
    const { risk: _r, kind: _k, paths: _p, ...rest } = req;
    const always = alwaysAsks(call);
    return this.askUser(tc, { ...rest, risk, reason: v.reason, ...(always ? { alwaysAsk: true } : {}) }, causedBy, projectId);
  }

  /**
   * Asks the user to confirm something a Hub tool does (a handoff, Hub 2): an approval card in
   * the chat the user looks at, every time ("Allow for this chat" is not remembered for it).
   * Without a Permission Engine nobody can answer, so it is denied.
   */
  async confirm(run: RunInfo, req: { callId: string; toolId: string; name: string; args: unknown }, causedBy?: string): Promise<PermissionDecision> {
    if (!this.permissions) return "deny";
    const tc: ToolCtx = { base: { conversationId: run.conversationId, runId: run.runId }, rootFolder: run.rootFolder, signal: run.signal, home: run.home, run };
    return this.askUser(tc, { ...req, server: HUB_TOOL_SERVER, risk: "write" }, causedBy);
  }

  /**
   * Local → cloud fallback (4.5): allowed for this chat, or "always" for the project, or asked now
   * with a card in the chat the user looks at. Waiting does not count for the wall clock.
   */
  private async askConsent(tc: ToolCtx, from: FallbackSide, to: FallbackSide, reason: FallbackReason, detail: string): Promise<"chat" | "project" | "deny"> {
    const fb = this.fallback;
    if (!fb) return "deny";
    const home = tc.home.conversationId;
    const projectId = tc.run?.projectId ?? this.store.getConversation(home)?.projectId ?? null;
    // LM08: a "local only" project never sends a chat to the cloud; nobody is asked.
    if (fb.store.isLocalOnly(projectId)) return "deny";
    const consentKey = this.providers.consentKey(to.accountId);
    if (this.chatConsents.get(home)?.has(consentKey)) return "chat";
    if (fb.store.projectAllows(projectId, consentKey)) return "project";
    // A scheduled run never asks and never takes a grant from the chat's mode: no consent, no fallback.
    if (tc.run?.scheduled) return "deny";
    const delegated = tc.home.runId !== tc.base.runId;
    const where = delegated ? { conversationId: home, runId: tc.base.runId } : tc.base;
    const project = projectId ? this.store.getProject(projectId) : undefined;
    const card = { kind: "cloud_fallback" as const, from, to, reason, detail: detail.slice(0, 300), projectId, ...(project ? { projectName: project.name } : {}) };
    // An Auto chat (the owner's decision, plan E.1): the mode grants it for this chat, and the
    // trace says so. IT policy already left cloud accounts out when cloud fallback is off. A remote
    // A2A caller's chat and a CLI call that may not use the chat's mode still ask at the PC.
    if (!this.remoteChats.has(home) && !tc.askCap && this.permissions?.mode(home, projectId) === "auto") {
      const consentId = `consent_${ulid()}`;
      const asked = this.bus.publish<ConsentRequestedPayload>({ ...where, type: "consent.requested", from: SYSTEM, to: USER, payload: { consentId, ...card } });
      this.bus.publish<ConsentResolvedPayload>({ ...where, type: "consent.resolved", from: SYSTEM, causedBy: asked.id, payload: { consentId, decision: "allow_chat", byMode: "auto" } });
      let granted = this.chatConsents.get(home);
      if (!granted) this.chatConsents.set(home, (granted = new Set()));
      granted.add(consentKey);
      return "chat";
    }
    const { consentId, decision } = fb.consents.ask(tc.signal);
    const asked = this.bus.publish<ConsentRequestedPayload>({ ...where, type: "consent.requested", from: SYSTEM, to: USER, payload: { consentId, ...card } });
    this.openConsents.set(consentId, asked);
    const resume = this.waitForUser(tc.run);
    let d: Awaited<typeof decision>;
    try {
      d = await decision;
    } finally {
      resume();
      this.openConsents.delete(consentId);
    }
    const byDevice = this.consentBy.get(consentId);
    this.consentBy.delete(consentId);
    const viaConsent = this.consentVia.get(consentId);
    this.consentVia.delete(consentId);
    this.bus.publish<ConsentResolvedPayload>({ ...where, type: "consent.resolved", from: USER, causedBy: asked.id, payload: { consentId, decision: d, ...(byDevice ? { byDevice } : {}) }, ...(viaConsent ? { meta: { via: viaConsent } } : {}) });
    if (d === "deny") return "deny";
    if (d === "allow_project" && projectId) {
      fb.store.allowProject(projectId, consentKey);
      return "project";
    }
    let set = this.chatConsents.get(home);
    if (!set) this.chatConsents.set(home, (set = new Set()));
    set.add(consentKey);
    return "chat";
  }

  /** Answers a consent card (consent.respond: the UI token, or a device with approve, whose name is `byDevice`). */
  respondConsent(consentId: string, decision: "allow_chat" | "allow_project" | "deny", byDevice?: string, via?: EventVia): boolean {
    if (!this.fallback?.consents.has(consentId)) return false;
    if (byDevice) this.consentBy.set(consentId, byDevice);
    if (via) this.consentVia.set(consentId, via);
    return this.fallback.consents.respond(consentId, decision);
  }

  /** The reason the user typed with Deny (permission.respond), read when the answer arrives. */
  noteDenyReason(requestId: string, reason: string | undefined): void {
    const r = cleanDenyReason(reason);
    if (r && this.openApprovals.has(requestId)) this.denyReasons.set(requestId, r);
  }

  /** Remembers who is answering an open permission request, so `permission.resolved` can name them (T25). */
  noteApprovalVia(requestId: string, via: EventVia): void {
    if (this.openApprovals.has(requestId)) this.approvalVia.set(requestId, via);
  }

  pendingConsents(): BusEvent<ConsentRequestedPayload>[] {
    return [...this.openConsents.values()];
  }

  pendingApprovals(): BusEvent<PermissionRequestedPayload>[] {
    return [...this.openApprovals.values()];
  }

  /**
   * Runs one tool outside a model turn (the `t3lab` CLI). It goes through the same
   * permission engine and is recorded in a per-project "Agent CLI" chat.
   * Tool ids may be given as `files__read`, `files.read`, or `read` if unique.
   */
  async callTool(input: DirectCallInput): Promise<{ text: string; isError: boolean; durationMs: number; conversationId: string; waiting?: boolean }> {
    if (input.caller === "web" || input.web) return this.callWebTool(input);
    const toolId = this.resolveToolId(input.toolId);
    let conv = input.conversationId ? this.store.getConversation(input.conversationId) : undefined;
    if (input.conversationId && !conv) throw new Error(`Unknown conversation: ${input.conversationId}`);
    if (!conv) {
      const project = input.projectId ? this.store.getProject(input.projectId) : this.store.listProjects()[0];
      if (!project) throw new Error(input.projectId ? `Unknown project: ${input.projectId}` : "No project exists yet");
      conv = this.store.listConversations(project.id).find((c) => c.title === CLI_CHAT) ?? this.store.createConversation(CLI_CHAT, project.id);
    }
    // The CLI token works in its project's Agent CLI chat only: another chat's mode (an Auto
    // chat) is not the CLI's. The person at the desktop may name any chat.
    let askCap = false;
    if (conv.title !== CLI_CHAT && input.caller !== "ui") {
      if (input.caller === "cli" || input.caller === "device") throw new SendError("forbidden", `The t3lab CLI records its calls in the "${CLI_CHAT}" chat of a project. Leave conversationId out (or pass the ${CLI_CHAT} chat), and pass projectId to choose the project.`);
      askCap = true;
    }
    const project = conv.projectId ? this.store.getProject(conv.projectId) : undefined;
    const client = input.client?.trim() || "agent";
    const actor: Actor = { kind: "agent", id: `cli:${client}`, label: `${client} (CLI)` };
    const base = { conversationId: conv.id, runId: `cli_${ulid()}` };
    const out = await this.runTool({ base, rootFolder: project?.rootFolder ?? null, signal: input.signal ?? new AbortController().signal, home: base, ...(askCap ? { askCap } : {}) }, actor, { id: `cli_${ulid()}`, name: toolId, args: input.args });
    return { ...out, conversationId: conv.id };
  }

  /**
   * A tool call from a website (web connector, roadmap/f-web-chats.md F.4.2): recorded in the
   * project's "Web · <connection name>" chat with the actor "<name> (web)", decided by
   * `webCallVerdict`. The tool id must be exact (no `files.read` or bare-name forms), and only the
   * connector's one project is used: naming a chat is refused.
   */
  private async callWebTool(input: DirectCallInput): Promise<{ text: string; isError: boolean; durationMs: number; conversationId: string; waiting?: boolean }> {
    const web = input.web;
    if (input.caller !== "web" || !web) throw new SendError("forbidden", "A web connector call needs its connection.");
    if (input.conversationId) throw new SendError("forbidden", "A web connector call is recorded in its own chat; it cannot name another.");
    if (!input.projectId) throw new SendError("bad_request", "The web connector has no project. Choose one in T3Lab Harness: Connections → Desktop remote.");
    const project = this.store.getProject(input.projectId);
    if (!project) throw new SendError("not_found", "The web connector's project no longer exists. Choose another in T3Lab Harness: Connections → Desktop remote.");
    const title = webChatTitle(web.name);
    const conv = this.store.listConversations(project.id).find((c) => c.title === title) ?? this.store.createConversation(title, project.id);
    const actor: Actor = { kind: "agent", id: `web:${web.grantId}`, label: `${web.name} (web)` };
    const base = { conversationId: conv.id, runId: `web_${ulid()}` };
    const call = { id: `web_${ulid()}`, name: input.toolId, args: input.args };
    const rootFolder = project.rootFolder ?? null;
    const tool = this.tools?.find(input.toolId);
    if (!tool || tool.risk === "read" || web.mode !== "ask") {
      const out = await this.runTool({ base, rootFolder, signal: input.signal ?? new AbortController().signal, home: base, web: { mode: web.mode, connection: web.name } }, actor, call);
      return { ...out, conversationId: conv.id };
    }
    // A write (mode Ask, F.4.3): it runs under its own signal, not the website's request, so the
    // approval card stays open when the website stops waiting; revoke and the policy end it.
    const t0 = Date.now();
    const w = this.webWrites.begin(web.grantId, tool.id);
    const before = new Set((this.changes?.openSets(conv.id) ?? []).map((x) => `${x.id}:${x.updatedAt}:${x.items.length}`));
    let denied = false;
    const done = this.runTool(
      {
        base, rootFolder, signal: w.signal, home: base,
        web: {
          mode: web.mode, connection: web.name,
          onAsk: (requestId) => this.webWrites.asked(w.id, requestId),
          onAnswer: (d) => {
            if (d === "deny") denied = true;
            else this.webWrites.resumed(w.id);
          },
        },
      },
      actor, call, true,
    ).then((out) => {
      // The change set this call staged in: the open set of the chat that changed.
      const set = out.isError ? undefined : (this.changes?.openSets(conv.id) ?? []).filter((x) => !before.has(`${x.id}:${x.updatedAt}:${x.items.length}`)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];
      this.webWrites.end(w.id, set ? "staged" : denied || /^Not allowed:/.test(out.text) ? "denied" : "failed", set?.id);
      return set ? { ...out, text: `${webStagedText(set.id, set.items.length)}\n\n${out.text}` } : out;
    }, (err: unknown) => {
      this.webWrites.end(w.id, "failed");
      throw err;
    });
    let timer: NodeJS.Timeout | undefined;
    const wait = new Promise<"wait">((res) => {
      timer = setTimeout(() => res("wait"), this.webApprovalWaitMs);
    });
    try {
      const r = await Promise.race([done, wait]);
      if (r !== "wait") return { ...r, conversationId: conv.id };
    } finally {
      clearTimeout(timer);
    }
    // Nobody answered in 100 seconds: the website gets the "waiting" text (not an error); the card
    // stays open, and a later Allow still stages the write (`harness_status` reports it).
    done.catch(() => {});
    return { text: webWaitingText(this.webWrites.requestOf(w.id) ?? w.id), isError: false, waiting: true, durationMs: Date.now() - t0, conversationId: conv.id };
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

  /** Stops every run ("Stop all"): queued ones leave the queue, running ones stop their agent. Returns how many. */
  cancelAll(): number {
    let n = 0;
    for (const ac of this.active.values()) {
      if (ac.signal.aborted) continue;
      ac.abort();
      n++;
    }
    return n;
  }

  /** Every run going now as the Activity panel shows it (ops.status). */
  opsRuns(): OpsRun[] {
    const waitingUser = new Set<string>();
    for (const e of this.openApprovals.values()) if (e.runId) waitingUser.add(e.runId);
    for (const e of this.openConsents.values()) if (e.runId) waitingUser.add(e.runId);
    const delegating = new Set<string>();
    for (const r of this.runInfo.values()) if (r.parentRunId) delegating.add(r.parentRunId);
    return [...this.runInfo.values()].map((r) => ({
      runId: r.runId, conversationId: r.conversationId, agentId: r.agentId, label: r.label,
      ...(r.parentRunId ? { parentRunId: r.parentRunId } : {}), ...(r.coordinator ? { coordinator: r.coordinator } : {}),
      state: r.queued ? "queued" : waitingUser.has(r.runId) ? "waiting_user" : delegating.has(r.runId) || r.delegating ? "delegating" : "running",
      since: r.startedAt, ...(r.tool ? { tool: { ...r.tool } } : {}), autoApproved: r.auto.approved,
    }));
  }
}

/**
 * Why the mode (Auto or Accept edits) leaves a host preview for the user's Apply (question 2), or
 * undefined when it may apply it: the host must say it can apply, report no errors, and delete nothing
 * (deletes are on the hard list, also a delete the call did not name).
 */
export function autoApplyBlocker(set: { preview?: { canApply: boolean; token: string | null; errors: readonly unknown[]; effects?: { deleted: number } }; items: readonly { kind: string; change?: string }[] }): string | undefined {
  const p = set.preview;
  if (!p) return "it is not a host preview";
  if (!p.canApply || !p.token) return "the host would roll it back (can_apply is false)";
  if (p.errors.length) return `the preview has ${p.errors.length} ${p.errors.length === 1 ? "error" : "errors"}`;
  const deleted = Math.max(p.effects?.deleted ?? 0, set.items.filter((i) => i.change === "deleted").length);
  if (deleted) return `it would delete ${deleted} ${deleted === 1 ? "element" : "elements"}, and deletes always ask`;
  return undefined;
}

/** The mode's name in a tool result ("Auto", "Accept edits"). */
const modeName = (mode: PermissionMode | undefined): string => (mode === "accept-edits" ? "Accept edits" : "Auto");

/** The tool result after the mode (Auto or Accept edits) applied a clean preview. */
function autoAppliedText(name: string, set: ReturnType<ChangeSets["stagePreview"]>, by = "Auto"): string {
  const n = set.items.length;
  const failed = set.items.filter((i) => i.status === "failed").length;
  const undo = set.undoName ? ` Undo in the host: "${set.undoName}".` : "";
  return [
    `Previewed ${name} as a dry run, then applied it through ${by} (change set ${set.id}): ${n} ${n === 1 ? "change" : "changes"}${failed ? `, ${failed} did not land` : ""}.${undo}`,
    ...(set.note ? [set.note] : []),
  ].join("\n");
}
