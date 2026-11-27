/**
 * Hub 2 (docs/architecture.md 5.4 and 5.6): the orchestration patterns on top of the Hub.
 * Pipeline (A → B → C, each step gets the previous output and the task), parallel + judge
 * (the same task to 2–4 agents, a judge picks one or merges), handoff inside a thread (the
 * chat goes on with another agent, which gets a budgeted summary), and the memory tools
 * (search, and proposals that wait for the user).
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
} as const;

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
  /** Open change sets of the child's chat: its staged writes, apart from the other children's. */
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
