import { changeSetKey, COMMAND_ARGUMENTS, EPHEMERAL_EVENT_TYPES, isGuardStop, renderSkill, revitDocumentName, summarizeRun } from "@t3lab/protocol";
import type {
  DeleteConsentSummary,
  ModelChangesSummary,
  ArtifactEventPayload,
  ArtifactType,
  ScriptReport,
  AgentHandoffPayload,
  TeamAttachedPayload,
  TeamDetachedPayload,
  TeamLeadChangedPayload,
  Memory,
  PermissionWhy,
  MemoryProposedPayload,
  MemoryRejectedPayload,
  SkillProposal,
  SkillProposedPayload,
  SkillResolvedPayload,
  MemoryWritePayload,
  OrchestrationStatus,
  GroupEndReason,
  GroupFinishedPayload,
  GroupModeratedPayload,
  GroupSaidPayload,
  GroupPick,
  GroupStartedPayload,
  GroupTurnPayload,
  ParallelChildPayload,
  ParallelJudgedPayload,
  MultiFinishedPayload,
  MultiLanePayload,
  MultiMode,
  MultiPickedPayload,
  MultiStartedPayload,
  ParallelStartedPayload,
  PipelineFinishedPayload,
  PipelineStartedPayload,
  PipelineStepPayload,
  SubagentsChildPayload,
  SubagentsFinishedPayload,
  SubagentsStartedPayload,
  AgentDelegatedPayload,
  AgentReturnedPayload,
  DelegateSummary,
  QuestionAnsweredPayload,
  QuestionAskedPayload,
  BusEvent,
  ChangeSet,
  ChangeSetEventPayload,
  ContextCompactedPayload,
  ChangeSetTarget,
  DrawingRef,
  ImageAttachment,
  KnowledgeToolResult,
  MessageAttachment,
  MessageCreatedPayload,
  ModelQueuedPayload,
  ModelResponsePayload,
  PermissionRequestedPayload,
  PermissionModeChangedPayload,
  PermissionResolvedPayload,
  RunFailedPayload,
  RunFinishedPayload,
  RunStartedPayload,
  AgentStatusPayload,
  RunSummary,
  Skill,
  AttachmentRef,
  ToolCallPayload,
  ToolResultPayload,
  ToolRisk,
} from "@t3lab/protocol";
import { t, type MessageKey } from "../i18n";
import type { Draft } from "./appState";
import { refKey, type DraftAttachment } from "./composer";
import { foldPlannerEvent, type PlannerView } from "./planner";

/**
 * One tool call as the chat shows it.
 * queued: the model asked for it. asking: waiting for the user. running: started.
 * done / error: has a result. denied: the user said no. stopped: the run ended first.
 */
export interface ThreadTool {
  callId: string;
  toolId: string;
  name: string;
  server?: string;
  args: unknown;
  risk?: ToolRisk;
  /** What the Permission Engine decided and why (9.3), from tool.call; the reason it asks, from permission.requested. */
  permission?: PermissionWhy;
  reason?: string;
  status: "queued" | "asking" | "running" | "done" | "error" | "denied" | "stopped";
  requestId?: string;
  result?: string;
  durationMs?: number;
  /** Sheets the result points to, shown as buttons that open the viewer. */
  refs?: DrawingRef[];
  /** The write went to the change set, not the project folder. */
  staged?: boolean;
  /** A delegated agent asks (Hub): its approval is shown here, "via" this agent. */
  via?: string;
  /** A remote A2A caller started the run (9.8): only Allow once / Deny. */
  remote?: { caller: string; agent: string };
  /** A website asked through the web connector (F.4.3): only Allow once / Deny. */
  web?: { connection: string };
  /** The call asks every time (9.3): the card offers only Allow once / Deny. */
  alwaysAsk?: boolean;
  /** The add-in's delete guard (delete_needs_consent): what the call would also delete; the card asks before it runs again. */
  deletes?: DeleteConsentSummary;
  /** A write in the design app ran: what it changed and what the add-in read back (the "Model changes" card). */
  modelChanges?: ModelChangesSummary;
  /** knowledge.search: queries, numbered passages, reranker and dropped count. */
  knowledge?: KnowledgeToolResult;
  /** Code Mode: the harness__code_run call whose script made this call. */
  parentCallId?: string;
  /** Code Mode: the calls this script made, in order (a harness__code_run row). */
  children?: string[];
  /** Code Mode: what the script did. */
  script?: ScriptReport;
  /** The tool.call event's id: artifact events name it as causedBy. */
  eventId?: string;
  /** The artifact version this call made (artifacts__create / update), from artifact.created / updated. */
  artifact?: { id: string; version: number };
}

/** One version of an artifact as the chat knows it from the events (no text: it is loaded with artifact.get). */
export interface ThreadArtifactVersion {
  version: number;
  bytes: number;
  sha256: string;
  /** The event's time. */
  at: string;
  /** Who wrote it (the agent's or the user's label). */
  by?: string;
  runId?: string;
}

/** An artifact of the chat, from artifact.created / updated / deleted (roadmap/e-artifacts.md E.4.2). */
export interface ThreadArtifact {
  id: string;
  title: string;
  type: ArtifactType;
  /** In version order. Old versions the Core dropped stay here; loading one fails and says so. */
  versions: ThreadArtifactVersion[];
  latestVersion: number;
  deleted?: boolean;
}

/** One agent_delegate as the chat shows it: "Asked <agent>: <task>" with live status (Hub, 5.4). */
export interface ThreadDelegation {
  delegationId: string;
  callId: string;
  agentId: string;
  label: string;
  task: string;
  childConversationId: string;
  childRunId: string;
  status: "running" | DelegateSummary["status"];
  /** The delegate's answer and short summary, once it returned. */
  text?: string;
  summary?: DelegateSummary;
}

/** An ask_user question (Hub, 5.4). */
export interface ThreadQuestion {
  questionId: string;
  question: string;
  options: string[];
  agentLabel: string;
  via?: string;
  status: "open" | QuestionAnsweredPayload["status"];
  answer?: string;
}

/** One step of a pipeline or one child of a parallel run (Hub 2). */
export interface ThreadPart {
  index: number;
  agentId: string;
  label: string;
  status: OrchestrationStatus | "waiting";
  childConversationId?: string;
  childRunId?: string;
  text?: string;
  summary?: DelegateSummary;
  /** Parallel children: the change sets it staged in its own chat. */
  changeSetIds?: string[];
  /** Parallel children: kept open for review, or discarded with a note, after the judge. */
  sets?: "kept" | "discarded";
  note?: string;
  /** Group chat turns: how the speaker was picked. */
  pick?: GroupPick;
  /** Subagents: the subagent's own task, who makes it (for its avatar) and the model of a native one. */
  task?: string;
  vendor?: string;
  model?: string;
  /** Several agents (CX12): the one agent that may edit, a local model, and its place in the local queue. */
  canEdit?: boolean;
  local?: boolean;
  waiting?: { place: number; of: number };
}

/** A pipeline, a parallel + judge run, a group chat (Hub 2) or the subagents of a run, as the chat shows it. */
export interface ThreadOrchestration {
  id: string;
  kind: "pipeline" | "parallel" | "group" | "subagents" | "multi";
  /** Several agents in one message (CX10): how they work together; compare waits for a pick. */
  mode?: MultiMode;
  awaitingPick?: boolean;
  picked?: { choice: number | null; by: "user" | "judge"; judge?: string; reason?: string };
  /** Subagents: when they were opened and when the last one ended (ms), for "Worked for". */
  startedAt?: number;
  endedAt?: number;
  /** Group chats: the moderator's name ("round-robin" when none), the turn limit and why it ended. */
  moderator?: string;
  maxTurns?: number;
  reason?: GroupEndReason;
  name: string;
  task: string;
  rubric?: string;
  by: "user" | "agent";
  runId?: string;
  status: OrchestrationStatus;
  parts: ThreadPart[];
  judge?: { label: string; choice: number | null; merged: boolean; reason: string; childConversationId?: string };
  budgetShare?: number;
  text?: string;
  message?: string;
  /** Group chats: what the user wrote while it ran (group.said), after `afterTurns` turns had started. */
  said?: ThreadGroupSaid[];
  /** Group chats: every moderator run (group.moderated), the one that said DONE too. */
  moderators?: { index: number; childConversationId: string; childRunId: string; status: OrchestrationStatus }[];
}

/** A message the user wrote to a running group chat, shown in its card where it was sent. */
export interface ThreadGroupSaid {
  messageId: string;
  text: string;
  /** Turns started when it was sent: it is shown after them (it reaches the next turn). */
  afterTurns: number;
}

/** An agent's memory proposal (memory_save) and what the user did with it. */
export interface ThreadProposal {
  memory: Memory;
  agentLabel: string;
  via?: string;
  status: "proposed" | "accepted" | "rejected";
}

/** An agent's (or the learning review's) skill proposal and what the user did with it. */
export interface ThreadSkillProposal {
  proposal: SkillProposal;
  via?: string;
  status: SkillProposal["status"];
}

/** A note row about the chat's team (agent teams, N02d): it joined a team, left it, or got another lead. */
export type TeamNote =
  | { kind: "attached"; p: TeamAttachedPayload }
  | { kind: "detached"; p: TeamDetachedPayload }
  | { kind: "lead_changed"; p: TeamLeadChangedPayload };

export interface ThreadMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  reasoning: string;
  /** Files, documents and text the user attached (step 17). */
  attachments?: MessageAttachment[];
  /** User messages sent with "Answer only from sources" on. */
  grounded?: boolean;
  /** User messages sent with CLI mode on. */
  lean?: boolean;
  /** Images the user attached. */
  images?: ImageAttachment[];
  model?: string;
  streaming: boolean;
  tokensIn?: number;
  tokensOut?: number;
  durationMs?: number;
  /** Who acted, when it is not the chat's assistant (an agent using the CLI). */
  who?: string;
  /** Tool calls this message made, in order. Details are in ThreadState.tools. */
  toolCallIds?: string[];
  /** The run this message belongs to. */
  runId?: string;
  /** Numbers of the model request behind this message (4.5). */
  timing?: Pick<ModelResponsePayload, "queuedMs" | "ttftMs" | "tokensPerSec">;
  /** Seq of the event that created it. */
  seq?: number;
  /** Summarised: no longer sent to the model as it is (7.4). Still shown, greyed. */
  compacted?: boolean;
  /** A note row: earlier messages were summarised, with the summary. */
  compaction?: ContextCompactedPayload;
  /** A note row: the chat was handed to another agent (Hub 2). */
  handoff?: AgentHandoffPayload;
  /** A note row: the chat joined a team, left it, or its lead changed (agent teams). */
  teamNote?: TeamNote;
  /** A card row: a pipeline or parallel run (id in ThreadState.orchestrations). */
  orchestrationId?: string;
  /** A card row: an agent's memory proposal (id in ThreadState.proposals). */
  proposalId?: string;
  /** A card row: a skill proposal (id in ThreadState.skillProposals). */
  skillProposalId?: string;
  /** A card row: an artifact version no tool row of this chat made (ThreadState.artifacts). */
  artifact?: { id: string; version: number };
}

export interface ThreadState {
  messages: ThreadMessage[];
  /** "Plan with a team" (N03): the plan of this planner chat, from its planner.* events. */
  planner?: PlannerView;
  tools: Record<string, ThreadTool>;
  /** Run in progress, if any. */
  activeRun?: {
    runId: string;
    model: string;
    messageId?: string;
    /** Set while the run's model request waits in a local server's queue (4.5). */
    queued?: { server: string; ahead: number };
    /** When the run started (ms), for the elapsed time while nothing has arrived yet. */
    startedAt?: number;
    /** An external agent's program and session are still starting. */
    starting?: boolean;
    /**
     * An external agent's last "still working" report: the action that is still open (`name`),
     * or none when the agent has gone quiet, and when that began (ms). Any other event of the
     * run clears it.
     */
    working?: { name?: string; since: number };
  };
  /** The last model.response, until the assistant message it belongs to arrives. */
  pendingTiming?: ThreadMessage["timing"];
  lastError?: RunFailedPayload;
  lastUsage?: { inputTokens: number; outputTokens: number };
  /** Agent, account and model of the latest run, so Continue goes to the same one. */
  lastRun?: RunStartedPayload;
  /**
   * The latest change set of the chat per target and document (5.8), from the last
   * changeset.* events, keyed by changeSetKey: "files", and "revit:<document>" for each
   * Revit document. A set that is applied stays until a new set for the same key opens.
   */
  changeSets?: Record<string, ChangeSet>;
  /** Stored events of each run, for the run summary card (step 14). */
  runEvents: Record<string, BusEvent[]>;
  /** Hub delegations, by the tool call that asked for them. */
  delegations: Record<string, ThreadDelegation>;
  /** ask_user questions, in order. */
  questions: ThreadQuestion[];
  /** Set when this chat is a delegate's chat: the run that asked, in its chat. */
  parent?: NonNullable<RunStartedPayload["parent"]>;
  /** Pipelines and parallel runs (Hub 2), by orchestration id. */
  orchestrations: Record<string, ThreadOrchestration>;
  /** Memory proposals of agents (Hub 2), by memory id. */
  proposals: Record<string, ThreadProposal>;
  /** The latest change of the chat's permission mode during a run (the circuit breaker of the old Auto-approve; kept for stored events). */
  modeChange?: PermissionModeChangedPayload & { seq?: number };
  /** Skill proposals of agents and the learning review (11), by proposal id. */
  skillProposals?: Record<string, ThreadSkillProposal>;
  /** Artifacts of the chat, by id, in the order they were made. */
  artifacts?: Record<string, ThreadArtifact>;
}

export const emptyThread: ThreadState = { messages: [], tools: {}, runEvents: {}, delegations: {}, questions: [], orchestrations: {}, proposals: {}, skillProposals: {} };

/** A note or card row in the chat (not a message). */
const row = (id: string, e: BusEvent, patch: Partial<ThreadMessage>): ThreadMessage => ({ id, role: "assistant", text: "", reasoning: "", streaming: false, seq: e.seq, ...(e.runId ? { runId: e.runId } : {}), ...patch });

/** The name of each way several agents work together (CX11, W.2.6). */
export const MULTI_MODE_KEY = { each: "lanes.modeEach", compare: "lanes.modeCompare", lead: "lanes.modeLead", pipeline: "lanes.modePipeline" } as const satisfies Record<MultiMode, MessageKey>;

const setOrch = (state: ThreadState, id: string, f: (o: ThreadOrchestration) => ThreadOrchestration): ThreadState => {
  const cur = state.orchestrations[id];
  return cur ? { ...state, orchestrations: { ...state.orchestrations, [id]: f(cur) } } : state;
};

/** The pending memory proposals of the chat, oldest first. */
export function pendingProposals(state: ThreadState): ThreadProposal[] {
  return Object.values(state.proposals).filter((p) => p.status === "proposed");
}

/** The agent a handoff permission request names (Hub 2), for the approval card's text. */
export function handoffTarget(tool: { server?: string; name: string; args: unknown }): { label: string; note?: string } | undefined {
  if (tool.server !== "hub" || tool.name !== "handoff") return undefined;
  const a = (tool.args ?? {}) as { agentId?: string; agentLabel?: string; note?: string };
  return { label: a.agentLabel ?? a.agentId ?? t("hub.anotherAgent"), ...(a.note ? { note: a.note } : {}) };
}

/** The question card to show: the first ask_user question still open. */
export function pendingQuestion(state: ThreadState): ThreadQuestion | undefined {
  return state.questions.find((q) => q.status === "open");
}

/**
 * The group chat the user can write to now (group.say): one that runs in this chat, in the run
 * that is active (started with /group, or by the agent answering here).
 */
export function runningGroup(state: ThreadState): ThreadOrchestration | undefined {
  const run = state.activeRun?.runId;
  if (!run) return undefined;
  return Object.values(state.orchestrations).find((o) => o.kind === "group" && o.status === "running" && o.runId === run);
}

/** The pipeline, parallel run, group chat or subagents behind a tool row (pipeline_run, parallel_judge, group_chat, subagents_run), if any. */
const ORCH_STARTED = new Set(["pipeline.started", "parallel.started", "group.started", "subagents.started", "multi.started"]);
/** The orchestration each tool call started, per runEvents object: built once, not once per call (CX09). */
const orchestrationIndex = new WeakMap<ThreadState["runEvents"], Map<string, string>>();
export function orchestrationOfCall(state: ThreadState, callId: string): ThreadOrchestration | undefined {
  let index = orchestrationIndex.get(state.runEvents);
  if (!index) {
    index = new Map();
    for (const evs of Object.values(state.runEvents)) {
      for (const e of evs) {
        const p = e.payload as { callId?: string; orchestrationId?: string };
        if (ORCH_STARTED.has(e.type) && p.callId && p.orchestrationId && !index.has(p.callId)) index.set(p.callId, p.orchestrationId);
      }
    }
    orchestrationIndex.set(state.runEvents, index);
  }
  const id = index.get(callId);
  return id ? state.orchestrations[id] : undefined;
}

/** The delegation behind a tool row, if the row is an agent_delegate call. */
export function delegationOf(state: ThreadState, callId: string): ThreadDelegation | undefined {
  return state.delegations[callId];
}

/**
 * Summary cards to show: one per ended chat run, placed after the last message of the run.
 * Calls an agent made through the CLI have no run events and get no card.
 */
export function runCards(state: ThreadState, childEvents: readonly BusEvent[] = []): { afterMessageId: string; summary: RunSummary }[] {
  const out: { afterMessageId: string; summary: RunSummary }[] = [];
  // Delegated runs (Hub): their own chat's events, plus their approvals and questions shown here.
  const children = [...childEvents, ...Object.values(state.runEvents).filter((evs) => !evs.some((e) => e.type === "run.started")).flat()].sort((a, b) => a.ts.localeCompare(b.ts));
  for (const [runId, evs] of Object.entries(state.runEvents)) {
    if (!evs.some((e) => e.type === "run.started")) continue;
    const summary = summarizeRun(evs, { runId, latest: Object.values(state.changeSets ?? {}), ...(children.length ? { children } : {}) });
    if (!summary || summary.status === "running") continue;
    const last = [...state.messages].reverse().find((m) => m.runId === runId);
    if (last) out.push({ afterMessageId: last.id, summary });
  }
  return out;
}

/** Folds the event into the chat state, without its run's event list (reduceThread adds that). */
function foldOne(state: ThreadState, e: BusEvent): ThreadState {
  const next = foldThread(state, e);
  // Something else of the run arrived: the "still working" line is out of date.
  if (next.activeRun?.working && e.type !== "agent.status" && e.runId === next.activeRun.runId) {
    const { working: _w, ...run } = next.activeRun;
    return { ...next, activeRun: run };
  }
  return next;
}

const keepsRunEvent = (e: BusEvent): e is BusEvent & { runId: string } => !!e.runId && !EPHEMERAL_EVENT_TYPES.has(e.type);

/** Keeps the stored events of runs, then folds the event into the chat state. */
export function reduceThread(state: ThreadState, e: BusEvent): ThreadState {
  const next = foldOne(state, e);
  if (!keepsRunEvent(e)) return next;
  return { ...next, runEvents: { ...next.runEvents, [e.runId]: [...(next.runEvents[e.runId] ?? []), e] } };
}

/**
 * Older events loaded above the ones a chat shows (O02): both lists merged by event id and ordered by
 * seq. The first page also carried the state events that were older than itself, so those repeat here.
 */
export function mergeOlderEvents(have: readonly BusEvent[], older: readonly BusEvent[]): BusEvent[] {
  const seen = new Set(have.map((e) => e.id));
  return [...older.filter((e) => !seen.has(e.id)), ...have].sort((a, b) => a.seq - b.seq);
}

/**
 * The thread folded again from a whole list of stored events, then the streaming events of the
 * message in progress (`tail`: deltas since the last stored event) on top. Older events change what
 * the earlier part of the thread shows, so they cannot be folded in front of an existing state.
 */
export function foldEvents(stored: readonly BusEvent[], tail: readonly BusEvent[] = []): ThreadState {
  // The same result as reducing with reduceThread, but each run's list is built once (CX09): copying
  // the map of run lists for every event made opening a long chat grow with the square of its length.
  const runs: Record<string, BusEvent[]> = {};
  // The fold's own tool map, written in place (bulkFold): no state of the fold is seen before it returns.
  let state: ThreadState = { ...emptyThread, tools: {} };
  bulkFold = true;
  try {
    for (const list of [stored, tail]) {
      for (const e of list) {
        state = foldOne(state, e);
        if (keepsRunEvent(e)) (runs[e.runId] ??= []).push(e);
      }
    }
  } finally {
    bulkFold = false;
  }
  return { ...state, tools: { ...state.tools }, runEvents: runs };
}

/** The run guard (watchdog) that stopped the last run, if one did. */
export function guardStop(state: ThreadState): RunFailedPayload | undefined {
  return state.lastError && isGuardStop(state.lastError.code) ? state.lastError : undefined;
}

/** What Continue sends after a guard stop: "Continue." to the same agent and model. */
export function continueRequest(state: ThreadState): { text: string; agentId?: string; accountId?: string; model?: string } | undefined {
  if (!guardStop(state) || state.activeRun) return undefined;
  const r = state.lastRun ?? {};
  // A pipeline or parallel run is not an agent: Continue goes to the chat's model.
  if (r.coordinator) return { text: "Continue.", ...(r.accountId && r.model ? { accountId: r.accountId, model: r.model } : {}) };
  return {
    text: "Continue.",
    ...(r.agentId && r.agentId !== "native" ? { agentId: r.agentId } : {}),
    ...(r.accountId && r.model ? { accountId: r.accountId, model: r.model } : {}),
  };
}

/** The last message the user wrote in the chat. */
export function lastUserMessage(state: ThreadState): ThreadMessage | undefined {
  for (let i = state.messages.length - 1; i >= 0; i--) if (state.messages[i]!.role === "user") return state.messages[i];
  return undefined;
}

/**
 * The reference that attaches a stored attachment again, or undefined when the message does not keep
 * enough for that. Files, documents and skills are read again as they are now.
 */
function refOfAttachment(a: MessageAttachment, said: string, skills: readonly Skill[]): AttachmentRef | undefined {
  if (a.origin === "skill") {
    const skill = skills.find((s) => s.id === a.skill?.id);
    if (!a.skill || !skill) return undefined;
    const ref = { kind: "skill" as const, id: skill.id, args: a.skill.args };
    if (!skill.command) return ref;
    // A command's text after /name is not stored with the arguments: find it by what it rendered.
    const renders = (args: Record<string, string>) => {
      try {
        return renderSkill(skill, args) === a.text;
      } catch {
        return false;
      }
    };
    if (renders(ref.args)) return ref;
    const args = { ...ref.args, [COMMAND_ARGUMENTS]: said };
    return renders(args) ? { ...ref, args } : undefined;
  }
  if (a.kind === "knowledge") return a.documentId ? { kind: "knowledge", documentId: a.documentId } : undefined;
  if (a.kind === "file") return a.path ? { kind: "file", path: a.path } : undefined;
  // Text from disk or a search: only the part the model got is stored.
  if (a.truncated || !a.origin || a.origin === "pdf" && a.scannedPages && !a.native) return undefined;
  return {
    kind: "text", name: a.name, origin: a.origin, text: a.text,
    ...(a.size !== undefined ? { size: a.size } : {}), ...(a.pages !== undefined ? { pages: a.pages } : {}), ...(a.scannedPages !== undefined ? { scannedPages: a.scannedPages } : {}),
    ...(a.refs?.length ? { refs: a.refs } : {}), ...(a.native ? { blob: a.native.blob } : {}),
  };
}

/** A sent message as a new draft; `missing` names the attachments it cannot take along. */
export interface ResendDraft {
  draft: Draft;
  missing: string[];
}

export function resendDraft(m: ThreadMessage, skills: readonly Skill[] = []): ResendDraft {
  const attachments: DraftAttachment[] = [];
  const missing: string[] = [];
  for (const a of m.attachments ?? []) {
    const ref = refOfAttachment(a, m.text, skills);
    if (ref) attachments.push({ key: refKey(ref), ref, resolved: a });
    else missing.push(a.name);
  }
  return { draft: { text: m.text, images: m.images ?? [], attachments }, missing };
}

/** Why a retry needs a second look: the run used tools that may have changed something, or an external agent ran it. */
export type RetryCaution = "changes" | "external";

/**
 * What Retry sends after a failed run: the last user message again, as a new message with the chat's
 * current model and settings. None after a guard stop (that has Continue), for a run of several
 * agents, a team or a plan, or when the failed run is not the one that message started.
 */
export function retryRequest(state: ThreadState, skills: readonly Skill[] = []): (ResendDraft & { caution?: RetryCaution }) | undefined {
  const r = state.lastRun;
  if (!state.lastError || guardStop(state) || state.activeRun || state.parent || state.planner) return undefined;
  if (r && (r.coordinator || r.orchestration || r.team || r.planner || r.parent)) return undefined;
  const m = lastUserMessage(state);
  const events = m?.runId ? state.runEvents[m.runId] : undefined;
  if (!m || !events?.some((e) => e.type === "run.failed" && e.payload === state.lastError)) return undefined;
  const changes = events.some((e) => {
    if (e.type !== "tool.call") return false;
    const c = e.payload as ToolCallPayload;
    if (state.tools[c.callId]?.status === "denied") return false;
    // Agents this run started work in their own chats: what they did is not listed here.
    return c.risk !== "read" || !!state.delegations[c.callId] || !!orchestrationOfCall(state, c.callId);
  });
  const caution: RetryCaution | undefined = changes ? "changes" : r?.agentId && r.agentId !== "native" ? "external" : undefined;
  return { ...resendDraft(m, skills), ...(caution ? { caution } : {}) };
}

const reviewable = (cs: ChangeSet | undefined): cs is ChangeSet => cs?.state === "open" && cs.items.length > 0;

/**
 * The change set of one target that the change bar shows: the open one, if it has anything
 * to review. For "revit", the first Revit document's (see openChangeSets for all of them).
 */
export function openChangeSet(state: ThreadState, target: ChangeSetTarget = "files"): ChangeSet | undefined {
  return openChangeSets(state).find((cs) => cs.target === target);
}

/** All open change sets with something to review: files first, then one per Revit document, by name. */
export function openChangeSets(state: ThreadState): ChangeSet[] {
  const all = Object.values(state.changeSets ?? {}).filter(reviewable);
  const name = (cs: ChangeSet) => (cs.document ? revitDocumentName(cs.document).toLowerCase() : "");
  return all.sort((a, b) => (a.target === b.target ? name(a).localeCompare(name(b)) || a.createdAt.localeCompare(b.createdAt) : a.target === "files" ? -1 : 1));
}

/** A change set of the chat by id (the open one or an earlier state). */
export function changeSetById(state: ThreadState, id: string | undefined): ChangeSet | undefined {
  return id ? Object.values(state.changeSets ?? {}).find((cs) => cs.id === id) : undefined;
}

/**
 * Numbers for the change bar: files and lines (files), elements (Revit) or objects (other hosts), and how many
 * rows are still waiting for Apply.
 */
export function changeSummary(cs: ChangeSet): { files: number; added: number; removed: number; pending: number; written: number; elements: number } {
  const live = cs.items.filter((i) => i.status !== "discarded" && i.status !== "undone");
  const files = live.flatMap((i) => (i.kind === "file" ? [i] : []));
  const pending = cs.items.filter((i) => i.mode === "staged" && i.status === "pending" && !i.excluded);
  return {
    files: new Set(files.map((i) => i.path)).size,
    added: files.reduce((n, i) => n + i.added, 0),
    removed: files.reduce((n, i) => n + i.removed, 0),
    pending: pending.length,
    written: cs.items.filter((i) => i.mode === "written" && i.status === "applied").length,
    elements: new Set(live.flatMap((i): (number | string)[] => (i.kind === "revit" ? [i.elementId] : i.kind === "host" ? [i.objectId] : []))).size,
  };
}

/** The permission card to show: the first call still waiting for the user. */
export function pendingPermission(state: ThreadState): ThreadTool | undefined {
  return Object.values(state.tools).find((t) => t.status === "asking");
}

/**
 * Every call of the chat and its child runs that waits for the user, oldest first (CX14): the one
 * approval queue above the composer. A tool row keeps the order its call came in.
 */
export function pendingPermissions(state: ThreadState): ThreadTool[] {
  return Object.values(state.tools).filter((t) => t.status === "asking");
}

/**
 * Set while foldEvents reads a chat's stored events (CX09): the tool map is then the fold's own, so a
 * tool row is written into it in place instead of copying a map of thousands of rows for every event.
 */
let bulkFold = false;
const withTool = (tools: Record<string, ThreadTool>, callId: string, row: ThreadTool): Record<string, ThreadTool> => {
  if (!bulkFold) return { ...tools, [callId]: row };
  tools[callId] = row;
  return tools;
};

const setTool = (state: ThreadState, callId: string, patch: Partial<ThreadTool>, base?: ThreadTool): ThreadState => {
  const cur = state.tools[callId] ?? base;
  if (!cur) return state;
  return { ...state, tools: withTool(state.tools, callId, { ...cur, ...patch }) };
};

/**
 * What a Code Mode script printed, for the user: without the "[script: …]" line and the notes
 * written for the model (both stay in the stored result and under "Technical details").
 */
export function scriptOutputForUser(result: string): string {
  return result
    .split("\n")
    .filter((l) => !/^\[script: .*\]$/.test(l) && !l.startsWith("(The script printed nothing") && !l.startsWith("Scripts are off for the rest of this run"))
    .join("\n")
    .trim();
}

/** Folds bus events into what the chat view shows. Pure, so it is easy to test. */
/** The artifacts__create / update tools of the native agent (toolId of server "artifacts"). */
export const ARTIFACT_WRITE_TOOLS: ReadonlySet<string> = new Set(["artifacts__create", "artifacts__update"]);

/** A tool row that writes an artifact: it shows as an artifact card, not in a run's steps. */
export const isArtifactWrite = (tool: Pick<ThreadTool, "toolId" | "artifact">): boolean => !!tool.artifact || ARTIFACT_WRITE_TOOLS.has(tool.toolId);

/**
 * artifact.created / updated / deleted (E.4.2): the artifact's title, type, versions and deleted
 * flag. A new version goes on the tool row that made it (the event's causedBy is that tool.call);
 * a version no tool row of this chat made, by an agent, gets a card row of its own. The user's
 * own writes (Restore) add no row. A replay of the same events gives the same state.
 */
function foldArtifact(state: ThreadState, e: BusEvent<ArtifactEventPayload>): ThreadState {
  const p = e.payload;
  const all = state.artifacts ?? {};
  const cur = all[p.artifactId];
  const base: ThreadArtifact = cur ?? { id: p.artifactId, title: p.title, type: p.type, versions: [], latestVersion: p.version };
  if (e.type === "artifact.deleted") return { ...state, artifacts: { ...all, [p.artifactId]: { ...base, deleted: true } } };
  if (cur?.versions.some((v) => v.version === p.version)) return state;
  const by = e.from.label ?? e.from.id;
  const v: ThreadArtifactVersion = { version: p.version, bytes: p.bytes, sha256: p.sha256, at: e.ts, ...(by ? { by } : {}), ...(e.runId ? { runId: e.runId } : {}) };
  const art: ThreadArtifact = {
    ...base,
    // The title of the newest version (an update may rename it).
    ...(p.version >= base.latestVersion ? { title: p.title } : {}),
    versions: [...base.versions, v].sort((a, b) => a.version - b.version),
    latestVersion: Math.max(base.latestVersion, p.version),
  };
  const next: ThreadState = { ...state, artifacts: { ...all, [p.artifactId]: art } };
  const mark = { id: p.artifactId, version: p.version };
  const call = e.causedBy ? Object.values(state.tools).find((tl) => tl.eventId === e.causedBy) : undefined;
  if (call) return setTool(next, call.callId, { artifact: mark });
  if (e.from.kind === "user") return next;
  const id = `art:${p.artifactId}:${p.version}`;
  if (state.messages.some((m) => m.id === id)) return next;
  return { ...next, messages: [...next.messages, row(id, e, { artifact: mark, ...(by ? { who: by } : {}) })] };
}

function foldThread(state: ThreadState, e: BusEvent): ThreadState {
  switch (e.type) {
    case "message.created": {
      const p = e.payload as MessageCreatedPayload;
      const msg: ThreadMessage = {
        id: p.messageId, role: p.role, text: p.text, reasoning: (p.reasoning ?? []).map((r) => r.text).join("\n\n"), streaming: false,
        ...(p.model ? { model: p.model } : {}),
        ...(p.images?.length ? { images: p.images } : {}),
        ...(p.attachments?.length ? { attachments: p.attachments } : {}),
        ...(p.grounded ? { grounded: true } : {}),
        ...(p.lean ? { lean: true } : {}),
        // An external agent answers under its own name.
        ...(p.role === "assistant" && e.from.kind === "agent" ? { who: e.from.label ?? e.from.id } : {}),
        ...(e.meta?.tokensIn !== undefined ? { tokensIn: e.meta.tokensIn } : {}),
        ...(e.meta?.tokensOut !== undefined ? { tokensOut: e.meta.tokensOut } : {}),
        ...(typeof e.meta?.durationMs === "number" ? { durationMs: e.meta.durationMs } : {}),
        ...(p.toolCalls?.length ? { toolCallIds: p.toolCalls.map((c) => c.id) } : {}),
        ...(e.runId ? { runId: e.runId } : {}),
        seq: e.seq,
      };
      // The model.response of the request comes just before its message.
      const { pendingTiming, ...without } = state;
      if (p.role === "assistant" && e.from.kind === "model" && pendingTiming) {
        msg.timing = pendingTiming;
        state = without;
      }
      let tools = state.tools;
      for (const c of p.toolCalls ?? []) {
        if (!tools[c.id]) tools = withTool(tools, c.id, { callId: c.id, toolId: c.name, name: c.name, args: c.args, status: "queued" });
      }
      const i = state.messages.findIndex((m) => m.id === p.messageId);
      // Keep tool rows an external agent attached while the message streamed.
      const messages = i === -1 ? [...state.messages, msg] : state.messages.map((m, j) => (j === i ? { ...msg, reasoning: msg.reasoning || m.reasoning, ...(msg.toolCallIds || m.toolCallIds ? { toolCallIds: [...(m.toolCallIds ?? []), ...(msg.toolCallIds ?? [])] } : {}) } : m));
      return { ...state, messages, tools };
    }
    case "tool.call": {
      const p = e.payload as ToolCallPayload;
      const base: ThreadTool = { callId: p.callId, toolId: p.toolId, name: p.name, args: p.args, status: "running" };
      const next = setTool(state, p.callId, { toolId: p.toolId, name: p.name, server: p.server, risk: p.risk, args: p.args, status: "running", eventId: e.id, ...(p.staged ? { staged: true } : {}), ...(p.permission ? { permission: p.permission } : {}), ...(p.parentCallId ? { parentCallId: p.parentCallId } : {}) }, base);
      if (state.tools[p.callId]) return next;
      // A call a Code Mode script made: it goes under the script's row, not in a row of its own.
      if (p.parentCallId) {
        const parent = next.tools[p.parentCallId];
        return parent ? { ...next, tools: withTool(next.tools, p.parentCallId, { ...parent, children: [...(parent.children ?? []), p.callId] }) } : next;
      }
      // An external agent reports its own tool calls: put them under the message it is writing.
      const streaming = state.activeRun?.messageId && e.runId === state.activeRun.runId ? next.messages.find((m) => m.id === state.activeRun!.messageId && m.streaming) : undefined;
      if (streaming && e.from.kind === "agent") {
        return { ...next, messages: next.messages.map((m) => (m === streaming ? { ...m, toolCallIds: [...(m.toolCallIds ?? []), p.callId] } : m)) };
      }
      // A call no model message asked for came from an agent through the CLI: give it its own row.
      const row: ThreadMessage = { id: `call:${p.callId}`, role: "assistant", text: "", reasoning: "", streaming: false, who: e.from.label ?? e.from.id, toolCallIds: [p.callId], ...(e.runId ? { runId: e.runId } : {}) };
      return { ...next, messages: [...next.messages, row] };
    }
    case "permission.requested": {
      const p = e.payload as PermissionRequestedPayload;
      // A delegated agent's request: its tool row is in the child chat, the card is here.
      if (p.via && !state.tools[p.callId]) {
        return { ...state, tools: withTool(state.tools, p.callId, { callId: p.callId, toolId: p.toolId, name: p.name, server: p.server, args: p.args, risk: p.risk, status: "asking", requestId: p.requestId, via: p.via.label, ...(p.reason ? { reason: p.reason } : {}), ...(p.alwaysAsk ? { alwaysAsk: true } : {}), ...(p.deletes ? { deletes: p.deletes } : {}) }) };
      }
      return setTool(state, p.callId, { status: "asking", requestId: p.requestId, ...(p.reason ? { reason: p.reason } : {}), ...(p.remote ? { remote: p.remote } : {}), ...(p.web ? { web: p.web } : {}), ...(p.alwaysAsk ? { alwaysAsk: true } : {}), ...(p.deletes ? { deletes: p.deletes } : {}) });
    }
    case "permission.mode": {
      const p = e.payload as PermissionModeChangedPayload;
      return { ...state, modeChange: { ...p, seq: e.seq } };
    }
    case "agent.delegated": {
      const p = e.payload as AgentDelegatedPayload;
      const d: ThreadDelegation = { delegationId: p.delegationId, callId: p.callId, agentId: p.agentId, label: p.agentLabel, task: p.task, childConversationId: p.childConversationId, childRunId: p.childRunId, status: "running" };
      return { ...state, delegations: { ...state.delegations, [p.callId]: d } };
    }
    case "agent.returned": {
      const p = e.payload as AgentReturnedPayload;
      const cur = state.delegations[p.callId];
      if (!cur) return state;
      return { ...state, delegations: { ...state.delegations, [p.callId]: { ...cur, status: p.summary.status, text: p.text, summary: p.summary } } };
    }
    case "question.asked": {
      const p = e.payload as QuestionAskedPayload;
      if (state.questions.some((q) => q.questionId === p.questionId)) return state;
      return { ...state, questions: [...state.questions, { questionId: p.questionId, question: p.question, options: p.options ?? [], agentLabel: p.agentLabel, ...(p.via ? { via: p.via.label } : {}), status: "open" }] };
    }
    case "question.answered": {
      const p = e.payload as QuestionAnsweredPayload;
      return { ...state, questions: state.questions.map((q) => (q.questionId === p.questionId ? { ...q, status: p.status, ...(p.answer !== undefined ? { answer: p.answer } : {}) } : q)) };
    }
    case "permission.resolved": {
      const p = e.payload as PermissionResolvedPayload;
      return setTool(state, p.callId, { status: p.decision === "deny" ? "denied" : "running" });
    }
    case "tool.result":
    case "tool.error": {
      const p = e.payload as ToolResultPayload;
      const cur = state.tools[p.callId];
      const status = cur?.status === "denied" ? "denied" : p.isError ? "error" : "done";
      return setTool(state, p.callId, { status, result: p.text, durationMs: p.durationMs, ...(p.refs?.length ? { refs: p.refs } : {}), ...(p.knowledge ? { knowledge: p.knowledge } : {}), ...(p.script ? { script: p.script } : {}), ...(p.modelChanges ? { modelChanges: p.modelChanges } : {}) });
    }
    case "message.delta":
    case "reasoning.delta": {
      const { messageId, text } = e.payload as { messageId: string; text: string };
      const field = e.type === "message.delta" ? "text" : "reasoning";
      const i = state.messages.findIndex((m) => m.id === messageId);
      if (i === -1) {
        const fresh: ThreadMessage = { id: messageId, role: "assistant", text: "", reasoning: "", streaming: true, ...(state.activeRun ? { model: state.activeRun.model } : {}), ...(e.runId ? { runId: e.runId } : {}) };
        fresh[field] = text;
        return { ...state, messages: [...state.messages, fresh], ...(state.activeRun ? { activeRun: { ...state.activeRun, messageId } } : {}) };
      }
      return { ...state, messages: state.messages.map((m, j) => (j === i ? { ...m, [field]: m[field] + text } : m)) };
    }
    case "run.started": {
      const p = e.payload as RunStartedPayload;
      const { lastError: _drop, ...rest } = state;
      // An external agent has no model of ours: label the run with the agent's name.
      return { ...rest, activeRun: { runId: e.runId ?? "", model: p.model ?? e.to?.label ?? "", startedAt: Date.parse(e.ts) || Date.now() }, lastRun: p, ...(p.parent ? { parent: p.parent } : {}) };
    }
    case "agent.status": {
      const p = e.payload as AgentStatusPayload;
      if (!state.activeRun || (e.runId && e.runId !== state.activeRun.runId)) return state;
      if (p.state === "working") {
        const since = (Date.parse(e.ts) || Date.now()) - (p.elapsedMs ?? 0);
        return { ...state, activeRun: { ...state.activeRun, working: { ...(p.tool ? { name: p.tool.name } : {}), since } } };
      }
      return { ...state, activeRun: { ...state.activeRun, starting: p.state === "starting" } };
    }
    case "run.finished":
    case "run.failed":
    case "run.cancelled": {
      // Only the chat's own run ends here (a delegate's run ends in its chat).
      if (state.activeRun && e.runId && e.runId !== state.activeRun.runId) return state;
      const { activeRun: _a, pendingTiming: _t, ...rest } = state;
      // A call still waiting when the run ends will never run.
      const tools = Object.fromEntries(
        Object.entries(state.tools).map(([id, t]) => [id, t.status === "queued" || t.status === "asking" || t.status === "running" ? { ...t, status: "stopped" as const } : t]),
      );
      const next: ThreadState = { ...rest, tools, messages: state.messages.map((m) => (m.streaming ? { ...m, streaming: false } : m)) };
      if (e.type === "run.failed") next.lastError = e.payload as RunFailedPayload;
      if (e.type === "run.finished") {
        const p = e.payload as RunFinishedPayload;
        next.lastUsage = { inputTokens: p.inputTokens ?? 0, outputTokens: p.outputTokens ?? 0 };
      }
      return next;
    }
    case "model.queued": {
      const p = e.payload as ModelQueuedPayload;
      if (!state.activeRun || e.runId !== state.activeRun.runId) return state;
      return { ...state, activeRun: { ...state.activeRun, queued: { server: p.server, ahead: p.ahead } } };
    }
    case "model.request": {
      if (!state.activeRun?.queued || e.runId !== state.activeRun.runId) return state;
      const { queued: _q, ...run } = state.activeRun;
      return { ...state, activeRun: run };
    }
    case "model.response": {
      const p = e.payload as ModelResponsePayload;
      return { ...state, pendingTiming: { queuedMs: p.queuedMs, ttftMs: p.ttftMs, tokensPerSec: p.tokensPerSec } };
    }
    case "context.compacted": {
      const p = e.payload as ContextCompactedPayload;
      const id = `compact:${e.id}`;
      if (state.messages.some((m) => m.id === id)) return state;
      const note: ThreadMessage = { id, role: "assistant", text: "", reasoning: "", streaming: false, seq: e.seq, compaction: p };
      const messages = state.messages.map((m) => (!m.compaction && m.seq !== undefined && m.seq <= p.coversToSeq ? { ...m, compacted: true } : m));
      // The note goes after the last summarised message, before the turns that were kept.
      const at = messages.findIndex((m) => m.seq !== undefined && m.seq > p.coversToSeq && !m.compaction);
      return { ...state, messages: at === -1 ? [...messages, note] : [...messages.slice(0, at), note, ...messages.slice(at)] };
    }
    case "pipeline.started":
    case "parallel.started": {
      const p = e.payload as PipelineStartedPayload | ParallelStartedPayload;
      if (state.orchestrations[p.orchestrationId]) return state;
      const pipeline = e.type === "pipeline.started";
      const agents = pipeline ? (p as PipelineStartedPayload).steps : (p as ParallelStartedPayload).agents;
      const par = p as ParallelStartedPayload;
      const o: ThreadOrchestration = {
        id: p.orchestrationId, kind: pipeline ? "pipeline" : "parallel", name: pipeline ? (p as PipelineStartedPayload).name : t("run.parallelJudge"), task: p.task, by: p.by,
        ...(e.runId ? { runId: e.runId } : {}), status: "running",
        parts: agents.map((a, i) => ({ index: i, agentId: a.agentId, label: a.label, status: "waiting" })),
        ...(!pipeline ? { judge: { label: par.judge.label, choice: null, merged: false, reason: "" }, ...(par.rubric ? { rubric: par.rubric } : {}), ...(par.budgetShare !== undefined ? { budgetShare: par.budgetShare } : {}) } : {}),
      };
      // Started by an agent's tool call: the card goes under that tool row; else it is a row of its own.
      const messages = p.callId ? state.messages : [...state.messages, row(`orch:${p.orchestrationId}`, e, { orchestrationId: p.orchestrationId })];
      return { ...state, messages, orchestrations: { ...state.orchestrations, [o.id]: o } };
    }
    case "pipeline.step":
    case "parallel.child": {
      const p = e.payload as PipelineStepPayload | ParallelChildPayload;
      return setOrch(state, p.orchestrationId, (o) => ({
        ...o,
        parts: o.parts.map((x) => (x.index === p.index ? {
          ...x, status: p.status, childConversationId: p.childConversationId, childRunId: p.childRunId,
          ...(p.text !== undefined ? { text: p.text } : {}), ...(p.summary ? { summary: p.summary } : {}),
          ...("changeSetIds" in p && p.changeSetIds ? { changeSetIds: p.changeSetIds } : {}),
        } : x)),
      }));
    }
    case "pipeline.finished": {
      const p = e.payload as PipelineFinishedPayload;
      return setOrch(state, p.orchestrationId, (o) => ({ ...o, status: p.status, text: p.text, ...(p.message ? { message: p.message } : {}), parts: o.parts.map((x) => (x.status === "waiting" || x.status === "running" ? { ...x, status: p.status === "cancelled" ? "cancelled" : x.status } : x)) }));
    }
    case "parallel.judged": {
      const p = e.payload as ParallelJudgedPayload;
      return setOrch(state, p.orchestrationId, (o) => ({
        ...o, status: p.status, text: p.text, ...(p.message ? { message: p.message } : {}),
        judge: { label: p.judge.label, choice: p.choice, merged: p.merged, reason: p.reason, ...(p.judge.childConversationId ? { childConversationId: p.judge.childConversationId } : {}) },
        parts: o.parts.map((x) => {
          const d = p.discarded.find((k) => k.index === x.index);
          if (d) return { ...x, sets: "discarded" as const, note: d.note };
          return p.kept.some((k) => k.index === x.index) ? { ...x, sets: "kept" as const } : x;
        }),
      }));
    }
    case "multi.started": {
      const p = e.payload as MultiStartedPayload;
      if (state.orchestrations[p.orchestrationId]) return state;
      const o: ThreadOrchestration = {
        id: p.orchestrationId, kind: "multi", mode: p.mode, name: t(MULTI_MODE_KEY[p.mode]), task: p.task, by: "user",
        ...(e.runId ? { runId: e.runId } : {}), status: "running", startedAt: Date.parse(e.ts),
        parts: p.agents.map((a, i) => ({ index: i, agentId: a.agentId, label: a.label, status: "waiting", canEdit: a.canEdit, ...(a.model ? { model: a.model } : {}), ...(a.local ? { local: true } : {}) })),
        ...(p.budgetShare !== undefined ? { budgetShare: p.budgetShare } : {}),
      };
      return { ...state, messages: [...state.messages, row(`orch:${p.orchestrationId}`, e, { orchestrationId: p.orchestrationId })], orchestrations: { ...state.orchestrations, [o.id]: o } };
    }
    case "multi.lane": {
      const p = e.payload as MultiLanePayload;
      return setOrch(state, p.orchestrationId, (o) => ({
        ...o,
        parts: o.parts.map((x) => {
          if (x.index !== p.index) return x;
          const { waiting: _w, ...rest } = x;
          return {
            ...rest, status: p.status, childConversationId: p.childConversationId, ...(p.childRunId ? { childRunId: p.childRunId } : {}),
            ...(p.waiting ? { waiting: p.waiting } : {}),
            ...(p.text !== undefined ? { text: p.text } : {}), ...(p.summary ? { summary: p.summary } : {}),
            ...(p.changeSetIds ? { changeSetIds: p.changeSetIds } : {}),
          };
        }),
      }));
    }
    case "multi.finished": {
      const p = e.payload as MultiFinishedPayload;
      return setOrch(state, p.orchestrationId, (o) => ({
        ...o, status: p.status, endedAt: Date.parse(e.ts), ...(p.awaitingPick ? { awaitingPick: true } : {}), ...(p.message ? { message: p.message } : {}),
        parts: o.parts.map((x) => (x.status === "waiting" || x.status === "running" ? { ...x, status: p.status === "cancelled" ? "cancelled" : x.status } : x)),
      }));
    }
    case "multi.picked": {
      const p = e.payload as MultiPickedPayload;
      return setOrch(state, p.orchestrationId, (o) => {
        const { awaitingPick: _a, ...rest } = o;
        return {
          ...rest,
          picked: { choice: p.choice, by: p.by, ...(p.judge ? { judge: p.judge.label } : {}), ...(p.reason ? { reason: p.reason } : {}) },
          parts: o.parts.map((x) => {
            const d = p.discarded.find((k) => k.index === x.index);
            if (d) return { ...x, sets: "discarded" as const, note: d.note };
            return p.kept.some((k) => k.index === x.index) && p.choice !== null ? { ...x, sets: "kept" as const } : x;
          }),
        };
      });
    }
    case "subagents.started": {
      const p = e.payload as SubagentsStartedPayload;
      if (state.orchestrations[p.orchestrationId]) return state;
      const o: ThreadOrchestration = {
        id: p.orchestrationId, kind: "subagents", name: t("sub.title"), task: p.agents.map((a) => a.task).join("\n"), by: p.by, ...(e.runId ? { runId: e.runId } : {}), status: "running",
        startedAt: Date.parse(e.ts) || Date.now(),
        parts: p.agents.map((a, i) => ({ index: i, agentId: a.agentId, label: a.label, status: "waiting", task: a.task, ...(a.vendor ? { vendor: a.vendor } : {}), ...(a.model ? { model: a.model } : {}) })),
        ...(p.budgetShare !== undefined ? { budgetShare: p.budgetShare } : {}),
      };
      const messages = p.callId ? state.messages : [...state.messages, row(`orch:${p.orchestrationId}`, e, { orchestrationId: p.orchestrationId })];
      return { ...state, messages, orchestrations: { ...state.orchestrations, [o.id]: o } };
    }
    case "subagents.child": {
      const p = e.payload as SubagentsChildPayload;
      return setOrch(state, p.orchestrationId, (o) => ({
        ...o,
        parts: o.parts.map((x) => (x.index === p.index ? {
          ...x, status: p.status, childConversationId: p.childConversationId, childRunId: p.childRunId,
          ...(p.text !== undefined ? { text: p.text } : {}), ...(p.summary ? { summary: p.summary } : {}), ...(p.changeSetIds ? { changeSetIds: p.changeSetIds } : {}),
        } : x)),
      }));
    }
    case "subagents.finished": {
      const p = e.payload as SubagentsFinishedPayload;
      return setOrch(state, p.orchestrationId, (o) => ({
        ...o, status: p.status, endedAt: Date.parse(e.ts) || Date.now(), ...(p.message ? { message: p.message } : {}),
        parts: o.parts.map((x) => (x.status === "waiting" || x.status === "running" ? { ...x, status: p.status === "cancelled" ? "cancelled" : "failed" } : x)),
      }));
    }
    case "group.started": {
      const p = e.payload as GroupStartedPayload;
      if (state.orchestrations[p.orchestrationId]) return state;
      // Turns are added as they start: who speaks is only known then.
      const o: ThreadOrchestration = {
        id: p.orchestrationId, kind: "group", name: t("run.group"), task: p.task, by: p.by, ...(e.runId ? { runId: e.runId } : {}), status: "running", parts: [],
        moderator: p.moderator.label, maxTurns: p.maxTurns,
      };
      const messages = p.callId ? state.messages : [...state.messages, row(`orch:${p.orchestrationId}`, e, { orchestrationId: p.orchestrationId })];
      return { ...state, messages, orchestrations: { ...state.orchestrations, [o.id]: o } };
    }
    case "group.turn": {
      const p = e.payload as GroupTurnPayload;
      return setOrch(state, p.orchestrationId, (o) => {
        const part: ThreadPart = {
          ...(o.parts.find((x) => x.index === p.index) ?? {}), index: p.index, agentId: p.agentId, label: p.agentLabel, status: p.status, childConversationId: p.childConversationId, childRunId: p.childRunId, pick: p.pick,
          ...(p.text !== undefined ? { text: p.text } : {}), ...(p.summary ? { summary: p.summary } : {}),
        };
        const parts = o.parts.some((x) => x.index === p.index) ? o.parts.map((x) => (x.index === p.index ? part : x)) : [...o.parts, part].sort((a, b) => a.index - b.index);
        return { ...o, parts };
      });
    }
    case "group.moderated": {
      const p = e.payload as GroupModeratedPayload;
      return setOrch(state, p.orchestrationId, (o) => (o.moderators?.some((m) => m.childRunId === p.childRunId) ? o : { ...o, moderators: [...(o.moderators ?? []), { index: p.index, childConversationId: p.childConversationId, childRunId: p.childRunId, status: p.status }] }));
    }
    case "group.said": {
      const p = e.payload as GroupSaidPayload;
      return setOrch(state, p.orchestrationId, (o) => (o.said?.some((x) => x.messageId === p.messageId) ? o : { ...o, said: [...(o.said ?? []), { messageId: p.messageId, text: p.text, afterTurns: o.parts.length }] }));
    }
    case "group.finished": {
      const p = e.payload as GroupFinishedPayload;
      return setOrch(state, p.orchestrationId, (o) => ({ ...o, status: p.status, reason: p.reason, text: p.text, ...(p.message ? { message: p.message } : {}), parts: o.parts.map((x) => (x.status === "running" ? { ...x, status: p.status === "cancelled" ? "cancelled" : x.status } : x)) }));
    }
    case "agent.handoff": {
      const p = e.payload as AgentHandoffPayload;
      const id = `handoff:${p.handoffId}`;
      if (state.messages.some((m) => m.id === id)) return state;
      return { ...state, messages: [...state.messages, row(id, e, { handoff: p })] };
    }
    case "team.attached":
    case "team.detached":
    case "team.lead_changed": {
      const id = `team:${e.type}:${e.seq}`;
      if (state.messages.some((m) => m.id === id)) return state;
      const teamNote: TeamNote = e.type === "team.attached" ? { kind: "attached", p: e.payload as TeamAttachedPayload } : e.type === "team.detached" ? { kind: "detached", p: e.payload as TeamDetachedPayload } : { kind: "lead_changed", p: e.payload as TeamLeadChangedPayload };
      return { ...state, messages: [...state.messages, row(id, e, { teamNote })] };
    }
    case "planner.proposed":
    case "planner.accepted":
    case "planner.step":
    case "planner.state": {
      const planner = foldPlannerEvent(state.planner, e);
      return planner === state.planner || !planner ? state : { ...state, planner };
    }
    case "memory.proposed": {
      const p = e.payload as MemoryProposedPayload;
      if (state.proposals[p.memory.id]) return state;
      const pr: ThreadProposal = { memory: p.memory, agentLabel: p.agentLabel, ...(p.via ? { via: p.via.label } : {}), status: "proposed" };
      return { ...state, proposals: { ...state.proposals, [p.memory.id]: pr }, messages: [...state.messages, row(`mem:${p.memory.id}`, e, { proposalId: p.memory.id })] };
    }
    case "memory.write": {
      const m = (e.payload as MemoryWritePayload).memory;
      const cur = state.proposals[m.id];
      return cur ? { ...state, proposals: { ...state.proposals, [m.id]: { ...cur, memory: m, status: "accepted" } } } : state;
    }
    case "memory.rejected": {
      const id = (e.payload as MemoryRejectedPayload).memoryId;
      const cur = state.proposals[id];
      return cur ? { ...state, proposals: { ...state.proposals, [id]: { ...cur, status: "rejected" } } } : state;
    }
    case "skill.proposed": {
      const p = e.payload as SkillProposedPayload;
      const all = state.skillProposals ?? {};
      if (all[p.proposal.id]) return state;
      const sp: ThreadSkillProposal = { proposal: p.proposal, ...(p.via ? { via: p.via.label } : {}), status: "proposed" };
      return { ...state, skillProposals: { ...all, [p.proposal.id]: sp }, messages: [...state.messages, row(`skp:${p.proposal.id}`, e, { skillProposalId: p.proposal.id })] };
    }
    case "skill.resolved": {
      const p = e.payload as SkillResolvedPayload;
      const cur = state.skillProposals?.[p.proposalId];
      return cur ? { ...state, skillProposals: { ...state.skillProposals, [p.proposalId]: { ...cur, status: p.status } } } : state;
    }
    case "artifact.created":
    case "artifact.updated":
    case "artifact.deleted":
      return foldArtifact(state, e as BusEvent<ArtifactEventPayload>);
    case "changeset.updated":
    case "changeset.applied":
    case "changeset.discarded":
    {
      const cs = (e.payload as ChangeSetEventPayload).changeSet;
      // One entry per key; the same set under an old key (its document named differently) is dropped.
      const rest = Object.fromEntries(Object.entries(state.changeSets ?? {}).filter(([, v]) => v.id !== cs.id));
      return { ...state, changeSets: { ...rest, [changeSetKey(cs)]: cs } };
    }
    default:
      return state;
  }
}
