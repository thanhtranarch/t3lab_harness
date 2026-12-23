/**
 * Hub 2 (docs/architecture.md 5.4 and 5.6): the orchestration patterns on top of the Hub.
 * Pipeline (A → B → C, each step gets the previous output and the task), parallel + judge
 * (the same task to 2–4 agents, a judge picks one or merges), handoff inside a thread (the
 * chat goes on with another agent, which gets a budgeted summary), and the memory tools
 * (search, and proposals that wait for the user). Group chat (v2): 2–5 agents share one
 * conversation and a moderator (round-robin, or an agent) decides who speaks next. Subagents:
 * an agent opens 1–6 agents at once, each on its own task, and gets every answer back (no judge).
 */
import { z } from "zod";
import type { DelegateSummary } from "./hub.js";
import type { Memory } from "./memory.js";

/** Limits of the Hub 2 patterns [ASSUMPTION — tune with real use]. */
export const HUB2_DEFAULTS = {
  /** Steps of one pipeline. */
  pipelineMaxSteps: 8,
  /** Agents of one parallel run. */
  parallelMin: 2,
  parallelMax: 4,
  /** Memory proposals (memory_save) per chat run, its delegates included. */
  memoryProposalsPerRun: 3,
  /** Memories memory_search returns. */
  memorySearchLimit: 12,
  /** Size of the budgeted summary a handoff gives the next agent (tokens, about 4 characters each). */
  handoffSummaryTokens: 2000,
  /** Turns of the chat the handoff summary keeps word for word. */
  handoffRecentTurns: 3,
  /** Participants of one group chat. */
  groupMin: 2,
  groupMax: 5,
  /** Speaker turns of one group chat: the default and the most allowed. */
  groupTurns: 8,
  groupTurnsMax: 20,
  /** Size of the shared transcript a speaker or the moderator gets (tokens, about 4 characters each). */
  groupTranscriptTokens: 2000,
  /** Characters of one message the user sends to a running group chat (group.say). */
  groupSayChars: 4000,
  /** Messages from the user that may wait for the next turn of one group chat. */
  groupSayPending: 10,
  /** Subagents of one subagents_run: each its own agent (or model) and task, all at once. */
  subagentsMin: 1,
  subagentsMax: 6,
  /** Model ids per provider account that agents_list shows for native subagents. */
  subagentModelsPerAccount: 12,
} as const;

/**
 * Several agents in one chat (CX10, roadmap/w-chat-ux.md W.4): the agents of one message and how
 * they work together. "each": every agent answers in its own lane. "compare": the same question to
 * all, the user picks one answer (or asks a judge agent). "lead": the first agent leads and hands parts
 * to the others. "pipeline": left to right, each gets the previous output.
 */
export const MULTI_MODES = ["each", "compare", "lead", "pipeline"] as const;
export type MultiMode = (typeof MULTI_MODES)[number];
/** Agents of one message (QCX4); the IT policy's agentTeamMaxParallel can lower it (QCX5). */
export const MULTI_AGENTS_MIN = 2;
export const MULTI_AGENTS_MAX = 4;

/** One agent of a several-agent message: the agent, its model (native agent) and whether it may edit. */
export const MultiAgentSchema = z.object({
  agentId: z.string().min(1).max(100),
  accountId: z.string().min(1).max(200).optional(),
  model: z.string().min(1).max(300).optional(),
  /** The one agent of the message that may call tools above "read" (CX15). At most one per message. */
  canEdit: z.boolean().optional(),
});
export type MultiAgent = z.infer<typeof MultiAgentSchema>;

/**
 * Who may edit when no agent is marked (CX15): each → the first, lead → the lead (the first),
 * pipeline → the last step, compare → every agent (each stages apart; only the picked one's changes stay).
 */
export function multiWriter(mode: MultiMode, agents: readonly { agentId: string; canEdit?: boolean | undefined }[]): string | "all" | undefined {
  if (mode === "compare") return "all";
  const marked = agents.find((a) => a.canEdit);
  if (marked) return marked.agentId;
  return mode === "pipeline" ? agents.at(-1)?.agentId : agents[0]?.agentId;
}

/** multi.started: a several-agent message started (the coordinator run of the chat). */
export interface MultiStartedPayload {
  orchestrationId: string;
  mode: MultiMode;
  task: string;
  agents: { agentId: string; label: string; model?: string; canEdit: boolean; local?: boolean }[];
  /** Each lane's share of the run's remaining token budget; missing when the run has no budget. */
  budgetShare?: number;
}

/** multi.lane: one agent's lane started, waits, or ended, with the change sets it staged. */
export interface MultiLanePayload {
  orchestrationId: string;
  index: number;
  agentId: string;
  agentLabel: string;
  childConversationId: string;
  childRunId: string;
  status: OrchestrationStatus;
  /** Waiting for a slot of a local model server (place, of how many): "waiting 2 of 3". */
  waiting?: { place: number; of: number };
  text?: string;
  summary?: DelegateSummary;
  changeSetIds?: string[];
}

/** multi.finished: every lane ended. For compare, `awaitingPick` until the user (or a judge) picks. */
export interface MultiFinishedPayload {
  orchestrationId: string;
  status: OrchestrationStatus;
  awaitingPick?: boolean;
  message?: string;
}

/** multi.picked: the compare answer kept (null: all kept), who chose it, and the change sets discarded. */
export interface MultiPickedPayload {
  orchestrationId: string;
  choice: number | null;
  by: "user" | "judge";
  judge?: { agentId: string; label: string; childConversationId?: string; childRunId?: string };
  reason?: string;
  kept: { index: number; changeSetIds: string[] }[];
  discarded: { index: number; changeSetIds: string[]; note: string }[];
}

/** A provider account and model (from the provider's live list) for native-agent children. */
export const ModelChoiceSchema = z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300) });
export type ModelChoice = z.infer<typeof ModelChoiceSchema>;

/**
 * One step of a pipeline: an agent and its instruction. `{{task}}` and `{{previous}}` in the
 * instruction are replaced by the original task and the previous step's output; when they are
 * missing, both are added after the instruction. `model` overrides the delegate model for a
 * native step.
 */
export const PipelineStepSchema = z.object({
  agentId: z.string().min(1).max(100),
  instruction: z.string().trim().min(1).max(4000),
  model: ModelChoiceSchema.optional(),
});
export type PipelineStep = z.infer<typeof PipelineStepSchema>;

export const PipelineInputSchema = z.object({
  /** Missing: a new pipeline. */
  id: z.string().min(1).max(100).optional(),
  name: z.string().trim().min(1).max(120),
  steps: z.array(PipelineStepSchema).min(1).max(HUB2_DEFAULTS.pipelineMaxSteps),
});
export type PipelineInput = z.infer<typeof PipelineInputSchema>;

/** A saved pipeline (pipelines.json in the data folder). */
export interface Pipeline {
  id: string;
  name: string;
  steps: PipelineStep[];
  createdAt: string;
  updatedAt: string;
}

/** The Hub settings (hub.json): the delegate model; null means "same as the parent". */
export const HubSettingsSchema = z.object({ delegateModel: ModelChoiceSchema.nullable() });
export type HubSettings = z.infer<typeof HubSettingsSchema>;
export const DEFAULT_HUB_SETTINGS: HubSettings = { delegateModel: null };

/** The prompt of one pipeline step: the instruction, the original task and the previous output. */
export function pipelineStepPrompt(o: { name: string; index: number; count: number; instruction: string; task: string; previous?: { label: string; text: string } }): string {
  const prev = o.previous?.text ?? "";
  const usesTask = o.instruction.includes("{{task}}");
  const usesPrev = o.instruction.includes("{{previous}}");
  const body = o.instruction.replaceAll("{{task}}", o.task).replaceAll("{{previous}}", prev);
  return [
    `Step ${o.index + 1} of ${o.count} of the pipeline "${o.name}", run through T3Lab Harness:`,
    body,
    usesTask ? "" : `\nOriginal task:\n${o.task}`,
    o.previous && !usesPrev ? `\nOutput of step ${o.index} (${o.previous.label}):\n${prev || "(no text)"}` : "",
    "\nAnswer with the result of this step only. It goes to the next step, or to the user after the last one.",
  ].filter(Boolean).join("\n");
}

/** Letters of the answers a judge compares: A, B, C, D. */
export const answerLetter = (i: number): string => String.fromCharCode(65 + i);

/** The line a judge's prompt ends with; the offline mock and test agents look for it. */
export const JUDGE_FORMAT = "Reply with one line: CHOICE: <letter> or CHOICE: MERGE BASE <letter>, then a line REASON: <one or two sentences>.";

/** The judge's prompt: the task, the rubric and every answer, with the reply format. */
export function judgePrompt(o: { task: string; rubric?: string; answers: { label: string; text: string }[] }): string {
  return [
    "You are the judge of a parallel run in T3Lab Harness. Several agents got the same task. Compare their answers against the rubric and pick the best one, or merge them.",
    `\nTask:\n${o.task}`,
    `\nRubric:\n${o.rubric?.trim() || "Correct, complete, specific to the project, and clear. Prefer answers that cite their sources."}`,
    ...o.answers.map((a, i) => `\nAnswer ${answerLetter(i)} (${a.label}):\n${a.text || "(no text)"}`),
    `\n${JUDGE_FORMAT} With MERGE, write the merged answer after the REASON line; the base letter names the agent whose file and Revit changes are kept for review.`,
  ].join("\n");
}

/** The judge's reply: the chosen answer (index), or a merge on a base answer, and the reason. */
export function parseJudgeAnswer(text: string, count: number): { choice: number | null; merged: boolean; reason: string; mergedText?: string } {
  const m = /CHOICE:\s*(MERGE(?:\s+BASE\s+([A-Z]))?|([A-Z]))\b/i.exec(text);
  const reasonMatch = /REASON:\s*(.+)/i.exec(text);
  const reason = reasonMatch?.[1]?.trim() ?? "";
  if (!m) return { choice: null, merged: false, reason: reason || "The judge did not name an answer." };
  const merged = m[1]!.toUpperCase().startsWith("MERGE");
  const letter = (m[3] ?? m[2] ?? "A").toUpperCase();
  const idx = letter.charCodeAt(0) - 65;
  if (idx < 0 || idx >= count) return { choice: null, merged: false, reason: `The judge named answer ${letter}, which does not exist.` };
  const after = reasonMatch ? text.slice(reasonMatch.index + reasonMatch[0].length).trim() : "";
  return { choice: idx, merged, reason: reason || "No reason given.", ...(merged && after ? { mergedText: after } : {}) };
}

/**
 * Each child's share of a run's remaining token budget in a parallel run: the children and
 * the judge get equal parts. undefined when the run has no budget.
 */
export function budgetShare(budget: number | null | undefined, spent: number, children: number): number | undefined {
  if (!budget) return undefined;
  return Math.max(1, Math.floor(Math.max(0, budget - spent) / (children + 1)));
}

export type OrchestrationStatus = "running" | "finished" | "failed" | "cancelled";

/** pipeline.started: a pipeline began in this chat (by the user, or an agent's pipeline_run). */
export interface PipelineStartedPayload {
  orchestrationId: string;
  pipelineId?: string;
  name: string;
  task: string;
  steps: { agentId: string; label: string; instruction: string }[];
  /** user: "Run pipeline"; agent: the pipeline_run tool (then callId is set). */
  by: "user" | "agent";
  callId?: string;
}

/** pipeline.step: a step started (status running) or ended. */
export interface PipelineStepPayload {
  orchestrationId: string;
  index: number;
  agentId: string;
  agentLabel: string;
  childConversationId: string;
  childRunId: string;
  status: OrchestrationStatus;
  text?: string;
  summary?: DelegateSummary;
}

/** pipeline.finished: the last step ended, or a step did not finish and the pipeline stopped. */
export interface PipelineFinishedPayload {
  orchestrationId: string;
  status: OrchestrationStatus;
  /** Steps that finished. */
  done: number;
  /** The last finished step's output. */
  text: string;
  message?: string;
}

/** parallel.started: the same task to several agents, then a judge. */
export interface ParallelStartedPayload {
  orchestrationId: string;
  task: string;
  rubric?: string;
  agents: { agentId: string; label: string }[];
  judge: { agentId: string; label: string };
  /** Each child's share of the run's remaining token budget; missing when the run has no budget. */
  budgetShare?: number;
  by: "user" | "agent";
  callId?: string;
}

/** parallel.child: one child started (running) or ended, with the change sets it staged in its own chat. */
export interface ParallelChildPayload {
  orchestrationId: string;
  index: number;
  agentId: string;
  agentLabel: string;
  childConversationId: string;
  childRunId: string;
  status: OrchestrationStatus;
  text?: string;
  summary?: DelegateSummary;
  /** Open change sets of the child's work: its chat's, and those in the chats of its own subagents or parallel children. */
  changeSetIds?: string[];
}

/** parallel.judged: the judge's choice and what happened to each child's change sets. */
export interface ParallelJudgedPayload {
  orchestrationId: string;
  /** finished: a choice was made. failed: nothing to choose, or the judge did not choose. cancelled: stopped. */
  status: OrchestrationStatus;
  judge: { agentId: string; label: string; childConversationId?: string; childRunId?: string; summary?: DelegateSummary };
  /** Index of the chosen answer (the base of a merge), or null. */
  choice: number | null;
  merged: boolean;
  reason: string;
  /** The final answer: the chosen child's, or the judge's merged text. */
  text: string;
  /** Change sets left open for review (the chosen child's). */
  kept: { index: number; changeSetIds: string[]; childConversationId: string }[];
  /** Change sets discarded with a note (the other children's). */
  discarded: { index: number; changeSetIds: string[]; childConversationId: string; note: string }[];
  message?: string;
}

/**
 * One subagent of subagents_run: an agent from agents_list and its own task. A native agent may
 * name a provider account and a model from agents_list's live model lists (else the delegate
 * model rule applies, as for agent_delegate). The same agent may be opened more than once, on
 * different tasks: every subagent works in a fresh chat of its own.
 */
export const SubagentSpecSchema = z.object({
  agentId: z.string().min(1).max(100),
  task: z.string().trim().min(1).max(8000),
  model: ModelChoiceSchema.optional(),
});
export type SubagentSpec = z.infer<typeof SubagentSpecSchema>;

/** A subagent as the chat shows it: the agent, who makes it (for the avatar), the model of a native one, and its task. */
export interface SubagentInfo {
  agentId: string;
  label: string;
  /** "Anthropic", "OpenAI"… for an external agent; the provider kind ("gemini") for a native one. */
  vendor?: string;
  /** The model of a native subagent. */
  model?: string;
  task: string;
}

/** The prompt of one subagent: its own task, and what the others do so it does not repeat their work. */
export function subagentPrompt(o: { from: string; index: number; agents: { label: string; task: string }[]; context?: string }): string {
  const me = o.agents[o.index]!;
  const others = o.agents.filter((_, i) => i !== o.index);
  return [
    `Task from ${o.from}, given to you as subagent ${o.index + 1} of ${o.agents.length} through T3Lab Harness. The subagents work at the same time, each in its own chat:`,
    me.task,
    o.context?.trim() ? `\nContext:\n${o.context.trim()}` : "",
    others.length ? `\nThe other subagents work on (do not repeat their work):\n${others.map((a) => `- ${a.label}: ${a.task.length > 200 ? `${a.task.slice(0, 199)}…` : a.task}`).join("\n")}` : "",
    "\nAnswer with the result only. Your answer goes back to the agent that asked. Your file and Revit changes are staged in your own chat for the user's review; nothing is applied.",
  ].filter(Boolean).join("\n");
}

/** subagents.started: an agent opened several subagents at once (subagents_run). */
export interface SubagentsStartedPayload {
  orchestrationId: string;
  agents: SubagentInfo[];
  /** Each subagent's share of the run's remaining token budget; missing when the run has no budget. */
  budgetShare?: number;
  by: "user" | "agent";
  callId?: string;
}

/** subagents.child: one subagent started (running) or ended, with the change sets it staged in its own chat. */
export interface SubagentsChildPayload {
  orchestrationId: string;
  index: number;
  agentId: string;
  agentLabel: string;
  childConversationId: string;
  childRunId: string;
  status: OrchestrationStatus;
  text?: string;
  summary?: DelegateSummary;
  /** Open change sets of the subagent's work: its chat's, and those in the chats of its own subagents or parallel children. */
  changeSetIds?: string[];
}

/**
 * subagents.finished: every subagent ended. finished: at least one finished (the others are
 * counted in `failed`). failed: none finished. cancelled: stopped.
 */
export interface SubagentsFinishedPayload {
  orchestrationId: string;
  status: OrchestrationStatus;
  finished: number;
  failed: number;
  message?: string;
}

/** agent.handoff: the chat goes on with another agent, which gets a budgeted summary. */
export interface AgentHandoffPayload {
  handoffId: string;
  /** The agent that worked in the chat before (missing: none ran yet). */
  fromAgentId?: string;
  fromLabel: string;
  toAgentId: string;
  toLabel: string;
  note?: string;
  /** user: "Hand off to…"; agent: the handoff tool, after the user's approval. */
  by: "user" | "agent";
  /** What the next agent gets: the compaction summary, recent turns, open change sets and memories. */
  summary: string;
  /** Estimated tokens of the summary. */
  tokens: number;
}

/** memory.proposed: an agent proposed a memory (memory_save). It waits for the user; never active by itself. */
export interface MemoryProposedPayload {
  memory: Memory;
  agentLabel: string;
  /** Set when a delegated agent proposed it. */
  via?: { agentId: string; label: string; conversationId: string; runId: string };
}

/** memory.rejected: the user rejected (deleted) a proposed memory. */
export interface MemoryRejectedPayload {
  memoryId: string;
}

/* ── Group chat (v2) ── */

/** The moderator that needs no model: the participants speak in turn. */
export const ROUND_ROBIN = "round-robin";

/** The line a model moderator's prompt ends with; the offline mock and test agents look for it. */
export const MODERATOR_FORMAT = "Reply with one line: NEXT: <participant id>, or NEXT: DONE when the task is done.";

/**
 * One finished turn of a group chat, as the transcript shows it, or a message the user sent to
 * the group while it ran (`user`; its index is the turn it comes before).
 */
export interface GroupTurnText {
  /** Turn number, from 0; for a user message, the turn it comes before. */
  index: number;
  agentId: string;
  label: string;
  text: string;
  user?: boolean;
}

/** The head of one transcript entry. Speaker turns are numbered (the fake test agents count them). */
const turnHead = (t: GroupTurnText): string => (t.user ? "The user (who started this group chat) wrote:\n" : `Turn ${t.index + 1}, ${t.label} (${t.agentId}):\n`);

/**
 * The shared transcript a speaker or the moderator gets: the newest turns word for word while
 * they fit the budget (about 4 characters a token), older turns left out with a note. The
 * newest turn is cut when it alone is over the budget. The user's messages are entries too.
 */
export function groupTranscript(turns: readonly GroupTurnText[], budgetTokens: number = HUB2_DEFAULTS.groupTranscriptTokens): { text: string; tokens: number; omitted: number } {
  if (!turns.length) return { text: "(nobody has spoken yet)", tokens: 0, omitted: 0 };
  const budget = Math.max(200, budgetTokens * 4);
  const kept: string[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!;
    const head = turnHead(t);
    let body = t.text.trim() || "(no text)";
    const room = budget - used - head.length;
    if (body.length > room) {
      if (kept.length) break;
      body = `${body.slice(0, Math.max(0, room - 40))}\n… cut to fit the transcript budget`;
    }
    kept.unshift(head + body);
    used += head.length + body.length + 2;
  }
  const omitted = turns.length - kept.length;
  const text = [omitted ? `(${omitted} earlier turn${omitted === 1 ? " is" : "s are"} left out to fit the budget)` : "", ...kept].filter(Boolean).join("\n\n");
  return { text, tokens: Math.ceil(text.length / 4), omitted };
}

const participantList = (ps: readonly { agentId: string; label: string }[]) => ps.map((p) => `- ${p.agentId}: ${p.label}`).join("\n");

/** What both prompts say about the user's messages in the transcript. */
const USER_NOTE = "The user who started this group chat can write to it while it runs; their messages are in the transcript as \"The user (who started this group chat) wrote\". Take them into account.";

/** The moderator's prompt: the task, the participants, the transcript so far and the reply format. */
export function moderatorPrompt(o: { task: string; participants: readonly { agentId: string; label: string }[]; transcript: string; turn: number; maxTurns: number }): string {
  return [
    "You moderate a group chat in T3Lab Harness. Several agents share one conversation about the task below. Decide who speaks next, or end the chat when the task is done.",
    `\nTask:\n${o.task}`,
    `\nParticipants (id: name):\n${participantList(o.participants)}`,
    `\nTurns so far: ${o.turn} of at most ${o.maxTurns}.`,
    `\nTranscript:\n${o.transcript}`,
    `\n${USER_NOTE} When the user asks something, pick the participant who can answer it best.`,
    `\n${MODERATOR_FORMAT} Use an id from the list exactly.`,
  ].join("\n");
}

/** Markdown and quoting a model may wrap its answer in: emphasis, code marks, a quote, quotes and brackets, trailing punctuation. */
function unwrap(text: string): string {
  let v = text.replace(/[*`]/g, "").trim();
  for (let prev = ""; prev !== v; ) {
    prev = v;
    v = v.replace(/^[>#\s_~"'“”‘’<([{]+/, "").replace(/[\s_~"'“”‘’>)\]}.!?,;:]+$/, "");
  }
  return v;
}

/**
 * The moderator's reply: the first line that is not empty must be "NEXT: <participant>" or
 * "NEXT: DONE". Markdown around it (**bold**, `code`, a quote), quotes or brackets around the
 * name and trailing punctuation are ignored; the participant is named by its id or its display
 * name, in any case. Anything else (another first line, two names, someone who is not a
 * participant, a name two participants share) is an error, and the group chat falls back to
 * round-robin for that turn.
 */
export function parseModeratorAnswer(text: string, participants: readonly (string | { agentId: string; label: string })[]): { next: string } | { done: true } | { error: string } {
  const raw = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  const m = /^NEXT\s*:\s*(.+)$/i.exec(unwrap(raw));
  if (!m) return { error: raw ? `The moderator did not answer "NEXT: <id>" (it said "${raw.length > 80 ? `${raw.slice(0, 79)}…` : raw}").` : "The moderator gave no answer." };
  const v = unwrap(m[1]!);
  if (v.toUpperCase() === "DONE") return { done: true };
  const ps = participants.map((p) => (typeof p === "string" ? { agentId: p, label: p } : p));
  const low = v.toLowerCase();
  const byId = ps.find((p) => p.agentId === v) ?? ps.find((p) => p.agentId.toLowerCase() === low);
  if (byId) return { next: byId.agentId };
  const byName = ps.filter((p) => p.label.trim().toLowerCase() === low);
  if (byName.length === 1) return { next: byName[0]!.agentId };
  return { error: byName.length > 1 ? `The moderator named "${v}", the name of more than one participant: it must use the id.` : `The moderator named "${v}", who is not a participant.` };
}

/** The speaker's prompt: who it is, who else is there, the task and the transcript so far. */
export function groupSpeakerPrompt(o: { task: string; me: { agentId: string; label: string }; participants: readonly { agentId: string; label: string }[]; transcript: string; turn: number; maxTurns: number }): string {
  return [
    `Turn ${o.turn + 1} of at most ${o.maxTurns} of a group chat in T3Lab Harness. You are ${o.me.label} (${o.me.agentId}).`,
    `\nParticipants (id: name):\n${participantList(o.participants)}`,
    `\nTask:\n${o.task}`,
    `\nTranscript so far:\n${o.transcript}`,
    `\n${USER_NOTE}`,
    "\nAdd your message to the conversation: build on what the others said, correct them where they are wrong, answer the user if they asked something, and do not repeat them. Answer with your message only; it goes to the other participants.",
  ].join("\n");
}

/** Who speaks without a model moderator: the participants in turn. */
export const roundRobin = (turn: number, count: number): number => (count > 0 ? turn % count : 0);

/** group.started: a group chat began in this chat (by the user, or an agent's group_chat). */
export interface GroupStartedPayload {
  orchestrationId: string;
  task: string;
  agents: { agentId: string; label: string }[];
  /** The moderator: round-robin (no agentId), or an agent. */
  moderator: { agentId?: string; label: string };
  maxTurns: number;
  by: "user" | "agent";
  callId?: string;
}

/** How the speaker of a turn was picked. fallback: the moderator's answer was not usable, so round-robin. */
export interface GroupPick {
  by: "round-robin" | "moderator" | "fallback";
  /** Why the moderator's answer was not used (fallback). */
  note?: string;
  moderatorRunId?: string;
  moderatorConversationId?: string;
}

/** group.turn: a speaker's turn started (running) or ended. */
export interface GroupTurnPayload {
  orchestrationId: string;
  /** Turn number, from 0. */
  index: number;
  agentId: string;
  agentLabel: string;
  childConversationId: string;
  childRunId: string;
  status: OrchestrationStatus;
  text?: string;
  summary?: DelegateSummary;
  pick: GroupPick;
}

/**
 * group.moderated: a moderator run ended (every one, also the one that said DONE or that a guard
 * stop followed). `status` is the moderator child's own; `pick` says what came of its answer:
 * moderator (a participant), done, or fallback (it failed or its answer was not usable).
 */
export interface GroupModeratedPayload {
  orchestrationId: string;
  /** The turn it picked for, from 0. */
  index: number;
  childConversationId: string;
  childRunId: string;
  status: OrchestrationStatus;
  pick: { by: "moderator" | "done" | "fallback"; agentId?: string; note?: string };
  summary?: DelegateSummary;
}

/**
 * group.said: the user wrote to a running group chat (group.say). It goes into the shared
 * transcript before the next turn, so the moderator and the next speaker see it.
 */
export interface GroupSaidPayload {
  orchestrationId: string;
  messageId: string;
  text: string;
}

/** Why a group chat ended. */
export type GroupEndReason = "done" | "max_turns" | "guard" | "failed" | "cancelled";

/** group.finished: the moderator said DONE, the turns ran out, a guard stopped it, a turn failed, or the user stopped it. */
export interface GroupFinishedPayload {
  orchestrationId: string;
  status: OrchestrationStatus;
  reason: GroupEndReason;
  /** Turns that finished. */
  turns: number;
  /** The last finished turn's text. */
  text: string;
  message?: string;
}
