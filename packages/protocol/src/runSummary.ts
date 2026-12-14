/**
 * Run summary and timeline (docs/architecture.md 12.2 step 14): a pure function of the
 * events of one run, so the Core and the UI compute the same card from the store.
 */
import type { ArtifactEventPayload, ArtifactType } from "./artifacts.js";
import { revitDocumentName, type ChangeItem, type ChangeSet, type ChangeSetEventPayload, type ChangeSetTarget, type RevitDocumentRef } from "./changesets.js";
import type { CheckResult } from "./checks.js";
import type { DrawingRef } from "./drawings.js";
import type { KnowledgeCitation } from "./knowledge.js";
import { knowledgeCitation } from "./composer.js";
import type { BusEvent, MessageCreatedPayload, RunFailedPayload, RunFinishedPayload, RunStartedPayload } from "./events.js";
import type { AgentDelegatedPayload, AgentReturnedPayload, QuestionAnsweredPayload, QuestionAskedPayload } from "./hub.js";
import type { AgentHandoffPayload, GroupEndReason, GroupFinishedPayload, GroupModeratedPayload, GroupStartedPayload, GroupTurnPayload, OrchestrationStatus, ParallelChildPayload, ParallelJudgedPayload, ParallelStartedPayload, PipelineFinishedPayload, PipelineStartedPayload, PipelineStepPayload, SubagentsChildPayload, SubagentsFinishedPayload, SubagentsStartedPayload } from "./hub2.js";
import { isGuardStop, type GuardCode } from "./guards.js";
import type { ModelFallbackPayload } from "./fallback.js";
import { SWITCH_REASON_LABEL, type ModelSwitchedPayload, type ModelSwitchReason } from "./autoModel.js";
import type { PermissionRequestedPayload, PermissionResolvedPayload, ToolCallPayload, ToolResultPayload } from "./tools.js";
import { CODE_RUN_TOOL } from "./codeMode.js";
import type { RecipeSuggestedPayload } from "./scorecard.js";

export type RunStatus = "running" | "finished" | "failed" | "cancelled";

/** One tool, with its calls in this run. timeMs is the time it ran, without waiting for approval. */
export interface RunToolStat {
  name: string;
  server?: string;
  calls: number;
  failed: number;
  denied: number;
  timeMs: number;
}

/** A place the run looked at: a sheet in a drawing set, or a knowledge document. */
export interface RunSource {
  kind: "sheet" | "knowledge";
  /** For a document that is not a PDF (Word, Excel, text, web page) the page is 0: open it with `cite`. */
  ref: DrawingRef;
  /** How many results pointed here. */
  hits: number;
  /** A cited knowledge passage (Knowledge 3): its number in the run and where it is. */
  cite?: Pick<KnowledgeCitation, "n" | "kbId" | "documentId" | "chunkId" | "path" | "title" | "kind" | "line" | "range" | "url" | "heading">;
}

/**
 * A check result found in tool results.
 * revit_warnings: Revit warning counts, first seen (before) and last seen (after).
 * guard: the run guard that stopped the run.
 * changeset: a check of the project's checks.json that ran after a change set this run made was
 * applied (or applied to a copy), with its failures (element ids, files).
 */
export type RunCheck =
  | { kind: "revit_warnings"; before: number; after: number }
  | { kind: "guard"; code: GuardCode; message: string }
  | { kind: "changeset"; changeSetId: string; name?: string; result: CheckResult };

/** One bar of the timeline. Times are ms from the run start. */
export interface TimelineSpan {
  /**
   * delegate: an agent_delegate call, from agent.delegated to agent.returned. question: an ask_user question.
   * pipeline: one step of a pipeline. parallel: one child of a parallel run or one subagent (its own lane, see `parallel`). judge: the judge.
   * group: one speaker turn of a group chat. moderator: the moderator picking the next speaker.
   */
  lane: "model" | "tool" | "approval" | "delegate" | "question" | "pipeline" | "parallel" | "judge" | "group" | "moderator";
  /** Spans of a delegated (child) run: 1 below the run, 2 below that. Missing for the run's own spans. */
  depth?: number;
  /** For child spans: the delegate agent's name, so each child gets its own nested lane. */
  via?: string;
  /** Parallel runs and subagents: the child's lane (0 = answer A, or the first subagent), on its own span and on its nested spans. */
  parallel?: number;
  label: string;
  startMs: number;
  endMs: number;
  status: "ok" | "error" | "denied" | "open" | "stopped";
  /** Tokens in and out of a model turn. */
  tokensIn?: number;
  tokensOut?: number;
}

/** One agent_delegate of the run: the child run in its own chat, with its summary when its events were given. */
export interface RunDelegation {
  /** delegate: agent_delegate. pipeline: a pipeline step. parallel: a parallel child. judge: a parallel run's judge. group: a group chat turn. moderator: its moderator. subagent: one subagent of subagents_run. */
  kind: "delegate" | "pipeline" | "parallel" | "judge" | "group" | "moderator" | "subagent";
  /** Step or child number (pipeline, parallel, subagent). */
  index?: number;
  delegationId: string;
  agentId: string;
  label: string;
  task: string;
  childConversationId: string;
  childRunId: string;
  startMs: number;
  endMs: number;
  status: RunStatus;
  /** The child run's own summary (needs the child's events in `children`). */
  summary?: RunSummary;
}

export interface RunSummary {
  runId: string;
  conversationId: string;
  /** Who did the work: a model of ours, an external agent, or an agent through the CLI. */
  actor: { kind: "model" | "agent" | "cli"; id: string; label: string };
  agentId?: string;
  accountId?: string;
  model?: string;
  status: RunStatus;
  /** finishReason of a finished run, or the code of a failed one. */
  endCode?: string;
  endMessage?: string;
  startedAt: string;
  endedAt?: string;
  /** Wall time from start to end (to the last event while running). */
  wallMs: number;
  turns: { count: number; tokensIn: number; tokensOut: number; timeMs: number };
  tools: { calls: number; failed: number; denied: number; stopped: number; timeMs: number; byTool: RunToolStat[] };
  approvals: { asked: number; allowed: number; denied: number; open: number; waitMs: number };
  /**
   * Change set items this run staged or wrote, with their latest state: the totals over all
   * sets, and `sets` with the same numbers per set (the file set, and one per Revit document).
   * changeSetId and open are those of the first set.
   */
  changes?: RunChangeStats & { changeSetId: string; open: boolean; sets: RunChangeSet[] };
  sources: RunSource[];
  checks: RunCheck[];
  timeline: TimelineSpan[];
  /** Agents this run delegated to (Hub, 5.4), in order. */
  delegations: RunDelegation[];
  /** ask_user questions: asked, answered, timed out or cancelled. */
  questions: { asked: number; answered: number; waitMs: number };
  /** Set for a delegated run: who delegated it. */
  parent?: { runId: string; conversationId: string; label: string; depth: number };
  /** Pipelines, parallel runs, group chats (Hub 2) and subagents this run started, in order. */
  orchestrations: RunOrchestration[];
  /** Handoffs (Hub 2): in, this run continued a chat handed to it; out, this run handed the chat on. */
  handoff?: { in?: { fromLabel: string; handoffId: string }; out?: { toLabel: string; handoffId: string } };
  /** Requests that moved to a fallback account before they started (4.5), in order. */
  fallbacks: RunFallback[];
  /** Auto model: the pick for the message, then each switch to a stronger model, in order. */
  switches: RunModelSwitch[];
  /** Calls the mode (Auto or Accept edits) let run without asking (9.3), in order: the "Auto-approved (N)" row. */
  autoApproved: RunAutoApproval[];
  /** The discipline profile id of the agent preset that ran (run.started), when it has one. */
  discipline?: string;
  /** The naming rules (revit_naming) that ran after this run's change sets were applied, summed: the "Naming" row. */
  naming?: RunNaming;
  /** Artifacts this run made or changed (roadmap/e-artifacts.md 4.2), in order: the "Artifacts (N)" row. */
  artifacts: RunArtifact[];
  /** A recipe run (recipes.ts): which recipe ran. It called no model: "Recipe · 0 tokens". */
  recipe?: { id: string; title: string };
  /** Code Mode scripts of this run that ran to their end (harness__code_run call ids): each can be saved as a recipe. Not set for a recipe run. */
  scripts?: string[];
  /** The same tool sequence has now run successfully `count` times: suggest "Save as recipe" (LM26). Only a hint. */
  recipeSuggestion?: { count: number; steps: string[] };
}

/**
 * One artifact this run touched, with its state after the run: the latest title and version the run
 * wrote, and what the run did to it (created wins over updated; deleted wins over both).
 */
export interface RunArtifact {
  id: string;
  title: string;
  type: ArtifactType;
  version: number;
  action: "created" | "updated" | "deleted";
}

/**
 * Naming checks of a run, over every applied change set: names that passed and failed (each
 * result's `checked` minus its `failed`, and its `failed`), how many naming checks ran, and how many
 * could not run (error or skipped).
 */
export interface RunNaming {
  passed: number;
  failed: number;
  checks: number;
  notRun: number;
}

/** The "Naming" row of a run's checks; undefined when no naming rule ran after a change set. */
export function runNaming(checks: readonly RunCheck[]): RunNaming | undefined {
  const results = checks.flatMap((c) => (c.kind === "changeset" && c.result.kind === "revit_naming" ? [c.result] : []));
  if (!results.length) return undefined;
  const out: RunNaming = { passed: 0, failed: 0, checks: results.length, notRun: 0 };
  for (const r of results) {
    if (r.status !== "passed" && r.status !== "failed") {
      out.notRun++;
      continue;
    }
    out.failed += r.failed;
    out.passed += Math.max(0, r.checked - r.failed);
  }
  return out;
}

/** One call the mode (Auto or Accept edits) let run: what, with which arguments, why, and the Undo of a file write. */
export interface RunAutoApproval {
  callId: string;
  toolId: string;
  server: string;
  name: string;
  args: unknown;
  reason: string;
  status: "ok" | "error" | "open";
  /** A file write with an undo snapshot: the change set item to undo. */
  undo?: { changeSetId: string; itemId: string };
}

/** One model.switched of the run. */
export interface RunModelSwitch {
  /** Missing for the pick. */
  fromLabel?: string;
  toLabel: string;
  toModel: string;
  reason: ModelSwitchReason;
  detail: string;
  atMs: number;
  summarised?: { tokensBefore: number; tokensAfter: number };
}

/** One model.fallback of the run. */
export interface RunFallback {
  fromLabel: string;
  toLabel: string;
  toModel: string;
  reason: ModelFallbackPayload["reason"];
  consent: ModelFallbackPayload["consent"];
  toLocal?: boolean;
  atMs: number;
}

/** A pipeline, a parallel + judge run, a group chat or the subagents of a run. */
export interface RunOrchestration {
  id: string;
  kind: "pipeline" | "parallel" | "group" | "subagents";
  /** The pipeline's name; for a parallel run or a group chat, the task (cut); for subagents, their names. */
  name: string;
  status: OrchestrationStatus;
  /** Steps (pipeline), children (parallel), turns (group chat, added as they start) or subagents, in order. */
  parts: { index: number; agentId: string; label: string; status: OrchestrationStatus; childRunId?: string; childConversationId?: string }[];
  /** Parallel runs: the judge and its choice. */
  judge?: { label: string; choice: number | null; merged: boolean; reason: string };
  /** Parallel runs: change sets kept open (the chosen child's) and discarded with a note. */
  kept?: number;
  discarded?: number;
  /** Group chats: the moderator ("round-robin" or an agent's name), the turn limit and why it ended. */
  moderator?: string;
  maxTurns?: number;
  reason?: GroupEndReason;
  message?: string;
}

/** Numbers of the items a run staged or wrote in one change set (or over all of them). */
export interface RunChangeStats {
  files: number;
  staged: number;
  written: number;
  pending: number;
  applied: number;
  /** Written to a copy by "Apply to a copy" (not to the project folder or the open model). */
  copied: number;
  dropped: number;
  added: number;
  removed: number;
  /** Revit elements of the rows (Revit change sets). */
  elements: number;
}

/** One change set a run touched. */
export interface RunChangeSet extends RunChangeStats {
  changeSetId: string;
  target: ChangeSetTarget;
  open: boolean;
  /** Revit sets: the document, and its short name for the card ("B.rvt"). */
  document?: RevitDocumentRef;
  name?: string;
  /** Applied to a copy: where the copy is. */
  copy?: string;
}

const ms = (ts: string) => {
  const t = Date.parse(ts);
  return Number.isFinite(t) ? t : 0;
};

/** Counts of Revit warnings in a JSON tool result: { warnings: [...] | n } or { warningCount: n }. */
function revitWarnings(text: string): number | undefined {
  if (!/warning/i.test(text)) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (Array.isArray(v)) return undefined;
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  for (const k of ["warningCount", "warningsCount", "warnings"]) {
    const x = o[k];
    if (typeof x === "number" && Number.isFinite(x)) return x;
    if (Array.isArray(x)) return x.length;
  }
  return undefined;
}

/**
 * Builds the summary of one run from its events, in store order.
 * `runId` picks the run when the list holds a whole conversation (default: the first run seen).
 * `latest` is the chat's current change set (or sets, one per target), so items applied
 * after the run show as applied.
 */
export function summarizeRun(events: readonly BusEvent[], opts: { runId?: string; latest?: ChangeSet | readonly ChangeSet[]; children?: readonly BusEvent[] } = {}, depth = 0): RunSummary | undefined {
  const runId = opts.runId ?? events.find((e) => e.runId)?.runId;
  if (!runId) return undefined;
  const evs = events.filter((e) => e.runId === runId);
  if (!evs.length) return undefined;

  const first = evs[0]!;
  const started = evs.find((e) => e.type === "run.started");
  const sp = (started?.payload ?? {}) as RunStartedPayload;
  const t0 = ms((started ?? first).ts);
  const rel = (ts: string) => Math.max(0, ms(ts) - t0);
  const end = evs.find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
  const last = end ?? evs[evs.length - 1]!;

  // Who did the work.
  let actor: RunSummary["actor"];
  if (!started) {
    const call = evs.find((e) => e.type === "tool.call");
    const f = call?.from ?? first.from;
    actor = { kind: "cli", id: f.id, label: f.label ?? f.id };
  } else if (started.to?.kind === "agent") {
    actor = { kind: "agent", id: started.to.id, label: started.to.label ?? started.to.id };
  } else {
    const label = sp.model ?? started.to?.label ?? "Model";
    actor = { kind: "model", id: started.to?.id ?? label, label };
  }

  const status: RunStatus = !end ? (started ? "running" : "finished")
    : end.type === "run.finished" ? "finished" : end.type === "run.failed" ? "failed" : "cancelled";

  const timeline: TimelineSpan[] = [];
  const turns = { count: 0, tokensIn: 0, tokensOut: 0, timeMs: 0 };
  const byTool = new Map<string, RunToolStat>();
  const calls = new Map<string, { call: ToolCallPayload; start: number; runFrom: number; span: TimelineSpan; done: boolean }>();
  const asks = new Map<string, { start: number; span: TimelineSpan }>();
  const approvals = { asked: 0, allowed: 0, denied: 0, open: 0, waitMs: 0 };
  const tools = { calls: 0, failed: 0, denied: 0, stopped: 0, timeMs: 0 };
  const sources = new Map<string, RunSource>();
  const warnings: number[] = [];
  const touched = new Set<string>();
  const delegations = new Map<string, RunDelegation & { span: TimelineSpan }>();
  const questions = new Map<string, { start: number; span: TimelineSpan }>();
  const qs = { asked: 0, answered: 0, waitMs: 0 };
  const orchestrations = new Map<string, RunOrchestration>();
  /** Spans of pipeline steps and parallel children, by orchestration and index. */
  const partSpans = new Map<string, TimelineSpan>();
  /** Group chats: when the last turn ended (or the chat started), where the next moderator span starts. */
  const groupFrom = new Map<string, number>();
  /** Group chats: the moderator agent's id. */
  const groupMod = new Map<string, string>();
  const fallbacks: RunFallback[] = [];
  const switches: RunModelSwitch[] = [];
  const autoApproved = new Map<string, RunAutoApproval>();
  const artifacts = new Map<string, RunArtifact>();
  let handoff: RunSummary["handoff"];
  if (sp.handoff) handoff = { in: { fromLabel: sp.handoff.fromLabel, handoffId: sp.handoff.handoffId } };
  // The last state of each set seen (a chat has one open set per target and document),
  // and the sets this run touched, in the order it first touched them.
  const seen = new Map<string, ChangeSet>();
  const mineSets = new Map<string, ChangeSet>();

  const addSources = (kind: RunSource["kind"], refs: DrawingRef[] | undefined) => {
    for (const r of refs ?? []) {
      const key = `${kind}|${r.path}|${r.page}`;
      const cur = sources.get(key);
      if (cur) cur.hits++;
      else sources.set(key, { kind, ref: { path: r.path, page: r.page, ...(r.label ? { label: r.label } : {}), ...(r.box ? { box: r.box } : {}) }, hits: 1 });
    }
  };

  for (const e of evs) {
    switch (e.type) {
      case "message.created": {
        const p = e.payload as MessageCreatedPayload;
        // Attachments of the user message are sources too: a PDF opens its sheet, search hits their pages.
        for (const a of p.attachments ?? []) addSources(a.kind === "file" && a.format === "pdf" ? "sheet" : "knowledge", a.refs);
        // A pipeline or parallel run (Hub 2) has no model: its answer is not a model turn.
        if (p.role !== "assistant" || sp.coordinator) break;
        const tIn = e.meta?.tokensIn ?? 0;
        const tOut = e.meta?.tokensOut ?? 0;
        const dur = typeof e.meta?.durationMs === "number" ? e.meta.durationMs : 0;
        turns.count++;
        turns.tokensIn += tIn;
        turns.tokensOut += tOut;
        turns.timeMs += dur;
        const endMs = rel(e.ts);
        // An external agent's message comes at the end of its turn with no duration: the turn ran since the last turn ended.
        const prevEnd = timeline.filter((s) => s.lane === "model").at(-1)?.endMs ?? 0;
        const startMs = dur ? Math.max(0, endMs - dur) : Math.min(endMs, prevEnd);
        timeline.push({ lane: "model", label: `Turn ${turns.count}`, startMs, endMs, status: "ok", ...(e.meta?.tokensIn !== undefined ? { tokensIn: tIn } : {}), ...(e.meta?.tokensOut !== undefined ? { tokensOut: tOut } : {}) });
        break;
      }
      case "tool.call": {
        const p = e.payload as ToolCallPayload;
        if (calls.has(p.callId)) break;
        tools.calls++;
        const key = p.server && p.server !== "?" ? `${p.server}.${p.name}` : p.name;
        const stat = byTool.get(key) ?? { name: p.name, ...(p.server && p.server !== "?" ? { server: p.server } : {}), calls: 0, failed: 0, denied: 0, timeMs: 0 };
        stat.calls++;
        byTool.set(key, stat);
        const start = rel(e.ts);
        const span: TimelineSpan = { lane: "tool", label: key, startMs: start, endMs: start, status: "open" };
        timeline.push(span);
        calls.set(p.callId, { call: p, start, runFrom: start, span, done: false });
        if (p.permission?.auto) autoApproved.set(p.callId, { callId: p.callId, toolId: p.toolId, server: p.server, name: p.name, args: p.args, reason: p.permission.reason, status: "open" });
        break;
      }
      case "permission.requested": {
        const p = e.payload as PermissionRequestedPayload;
        approvals.asked++;
        const start = rel(e.ts);
        const span: TimelineSpan = { lane: "approval", label: p.server && p.server !== "?" ? `${p.server}.${p.name}` : p.name, startMs: start, endMs: start, status: "open" };
        timeline.push(span);
        asks.set(p.requestId, { start, span });
        break;
      }
      case "permission.resolved": {
        const p = e.payload as PermissionResolvedPayload;
        const a = asks.get(p.requestId);
        const at = rel(e.ts);
        if (p.decision === "deny") approvals.denied++;
        else approvals.allowed++;
        if (a) {
          a.span.endMs = at;
          a.span.status = p.decision === "deny" ? "denied" : "ok";
          approvals.waitMs += at - a.start;
          asks.delete(p.requestId);
        }
        const c = calls.get(p.callId);
        if (c) {
          c.runFrom = at;
          if (p.decision === "deny") c.span.status = "denied";
        }
        break;
      }
      case "tool.result":
      case "tool.error": {
        const p = e.payload as ToolResultPayload;
        const c = calls.get(p.callId);
        if (!c || c.done) break;
        c.done = true;
        const auto = autoApproved.get(p.callId);
        if (auto) {
          auto.status = p.isError ? "error" : "ok";
          if (p.undo) auto.undo = p.undo;
        }
        const at = rel(e.ts);
        c.span.endMs = at;
        const key = c.span.label;
        const stat = byTool.get(key)!;
        if (c.span.status === "denied") {
          tools.denied++;
          stat.denied++;
        } else {
          const ran = Math.max(0, at - c.runFrom);
          tools.timeMs += ran;
          stat.timeMs += ran;
          if (p.isError) {
            tools.failed++;
            stat.failed++;
            c.span.status = "error";
          } else c.span.status = "ok";
          addSources("sheet", p.refs);
          // Cited passages of documents that are not PDFs (PDF passages came in as sheet refs above).
          for (const c of p.knowledge?.citations ?? []) {
            if (c.ref) continue;
            const key = `knowledge|${c.documentId}|${c.chunkId}`;
            const cur = sources.get(key);
            if (cur) cur.hits++;
            else
              sources.set(key, {
                kind: "knowledge", ref: { path: c.path, page: 0, label: knowledgeCitation(c).slice(1, -1) }, hits: 1,
                cite: { n: c.n, kbId: c.kbId, documentId: c.documentId, chunkId: c.chunkId, path: c.path, title: c.title, kind: c.kind, ...(c.line ? { line: c.line } : {}), ...(c.range ? { range: c.range } : {}), ...(c.url ? { url: c.url } : {}), ...(c.heading ? { heading: c.heading } : {}) },
              });
          }
          if (c.call.server === "revit" || /revit|warning/i.test(c.call.name)) {
            const n = revitWarnings(p.text);
            if (n !== undefined) warnings.push(n);
          }
        }
        break;
      }
      case "agent.delegated": {
        const p = e.payload as AgentDelegatedPayload;
        const start = rel(e.ts);
        const span: TimelineSpan = { lane: "delegate", label: `Asked ${p.agentLabel}`, startMs: start, endMs: start, status: "open" };
        timeline.push(span);
        delegations.set(p.delegationId, { kind: "delegate", delegationId: p.delegationId, agentId: p.agentId, label: p.agentLabel, task: p.task, childConversationId: p.childConversationId, childRunId: p.childRunId, startMs: start, endMs: start, status: "running", span });
        break;
      }
      case "agent.returned": {
        const p = e.payload as AgentReturnedPayload;
        const d = delegations.get(p.delegationId);
        if (!d) break;
        d.endMs = d.span.endMs = rel(e.ts);
        d.status = p.summary.status;
        d.span.status = p.summary.status === "finished" ? "ok" : p.summary.status === "cancelled" ? "stopped" : "error";
        break;
      }
      case "question.asked": {
        const p = e.payload as QuestionAskedPayload;
        qs.asked++;
        const start = rel(e.ts);
        const span: TimelineSpan = { lane: "question", label: p.question.length > 60 ? `${p.question.slice(0, 59)}…` : p.question, startMs: start, endMs: start, status: "open" };
        timeline.push(span);
        questions.set(p.questionId, { start, span });
        break;
      }
      case "question.answered": {
        const p = e.payload as QuestionAnsweredPayload;
        const q = questions.get(p.questionId);
        if (!q) break;
        const at = rel(e.ts);
        q.span.endMs = at;
        q.span.status = p.status === "answered" ? "ok" : "stopped";
        qs.waitMs += at - q.start;
        if (p.status === "answered") qs.answered++;
        questions.delete(p.questionId);
        break;
      }
      case "pipeline.started":
      case "parallel.started": {
        const p = e.payload as PipelineStartedPayload | ParallelStartedPayload;
        const pipeline = e.type === "pipeline.started";
        const parts = pipeline ? (p as PipelineStartedPayload).steps : (p as ParallelStartedPayload).agents;
        const task = (p as ParallelStartedPayload).task;
        orchestrations.set(p.orchestrationId, {
          id: p.orchestrationId, kind: pipeline ? "pipeline" : "parallel",
          name: pipeline ? (p as PipelineStartedPayload).name : task.length > 60 ? `${task.slice(0, 59)}…` : task,
          status: "running",
          parts: parts.map((s, i) => ({ index: i, agentId: s.agentId, label: s.label, status: "running" as OrchestrationStatus })),
        });
        break;
      }
      case "pipeline.step":
      case "parallel.child": {
        const p = e.payload as PipelineStepPayload | ParallelChildPayload;
        const kind = e.type === "pipeline.step" ? "pipeline" : "parallel";
        const o = orchestrations.get(p.orchestrationId);
        const part = o?.parts[p.index];
        if (part) Object.assign(part, { status: p.status, childRunId: p.childRunId, childConversationId: p.childConversationId });
        const key = `${p.orchestrationId}|${p.index}`;
        const at = rel(e.ts);
        const span = partSpans.get(key);
        if (!span) {
          const s: TimelineSpan = { lane: kind, label: kind === "pipeline" ? `Step ${p.index + 1}: ${p.agentLabel}` : `${String.fromCharCode(65 + p.index)}: ${p.agentLabel}`, startMs: at, endMs: at, status: "open", ...(kind === "parallel" ? { parallel: p.index } : {}) };
          timeline.push(s);
          partSpans.set(key, s);
          delegations.set(`${p.orchestrationId}:${p.index}`, { kind, index: p.index, delegationId: `${p.orchestrationId}:${p.index}`, agentId: p.agentId, label: p.agentLabel, task: o?.name ?? "", childConversationId: p.childConversationId, childRunId: p.childRunId, startMs: at, endMs: at, status: "running", span: s });
        }
        if (p.status !== "running") {
          const s = partSpans.get(key)!;
          s.endMs = at;
          s.status = p.status === "finished" ? "ok" : p.status === "cancelled" ? "stopped" : "error";
          const d = delegations.get(`${p.orchestrationId}:${p.index}`);
          if (d) Object.assign(d, { endMs: at, status: p.status });
        }
        break;
      }
      case "pipeline.finished": {
        const p = e.payload as PipelineFinishedPayload;
        const o = orchestrations.get(p.orchestrationId);
        if (o) {
          o.status = p.status;
          if (p.message) o.message = p.message;
          // Steps that never started did not run.
          for (const part of o.parts) if (part.status === "running" && !part.childRunId) part.status = p.status === "cancelled" ? "cancelled" : "failed";
        }
        break;
      }
      case "group.started": {
        const p = e.payload as GroupStartedPayload;
        orchestrations.set(p.orchestrationId, { id: p.orchestrationId, kind: "group", name: p.task.length > 60 ? `${p.task.slice(0, 59)}…` : p.task, status: "running", parts: [], moderator: p.moderator.label, maxTurns: p.maxTurns });
        groupFrom.set(p.orchestrationId, rel(e.ts));
        if (p.moderator.agentId) groupMod.set(p.orchestrationId, p.moderator.agentId);
        break;
      }
      case "group.turn": {
        const p = e.payload as GroupTurnPayload;
        const o = orchestrations.get(p.orchestrationId);
        const at = rel(e.ts);
        const key = `${p.orchestrationId}|${p.index}`;
        if (o && !o.parts.some((x) => x.index === p.index)) o.parts.push({ index: p.index, agentId: p.agentId, label: p.agentLabel, status: "running" });
        const part = o?.parts.find((x) => x.index === p.index);
        if (part) Object.assign(part, { status: p.status, childRunId: p.childRunId, childConversationId: p.childConversationId });
        if (!partSpans.has(key)) {
          // Events stored before group.moderated existed: the moderator's run is only known from the turn it picked.
          // It worked from the end of the last turn (or the start) until this turn began.
          const from = groupFrom.get(p.orchestrationId) ?? at;
          if (p.pick.moderatorRunId && !delegations.has(`${p.orchestrationId}:mod:${p.index}`)) {
            const m: TimelineSpan = { lane: "moderator", label: `Moderator: turn ${p.index + 1}`, startMs: Math.min(from, at), endMs: at, status: p.pick.by === "fallback" ? "error" : "ok" };
            timeline.push(m);
            delegations.set(`${p.orchestrationId}:mod:${p.index}`, { kind: "moderator", index: p.index, delegationId: `${p.orchestrationId}:mod:${p.index}`, agentId: groupMod.get(p.orchestrationId) ?? "", label: o?.moderator ?? "Moderator", task: o?.name ?? "", childConversationId: p.pick.moderatorConversationId ?? "", childRunId: p.pick.moderatorRunId, startMs: m.startMs, endMs: at, status: p.pick.note?.startsWith("the moderator did not finish") ? "failed" : "finished", span: m });
          }
          const s: TimelineSpan = { lane: "group", label: `Turn ${p.index + 1}: ${p.agentLabel}`, startMs: at, endMs: at, status: "open" };
          timeline.push(s);
          partSpans.set(key, s);
          delegations.set(`${p.orchestrationId}:${p.index}`, { kind: "group", index: p.index, delegationId: `${p.orchestrationId}:${p.index}`, agentId: p.agentId, label: p.agentLabel, task: o?.name ?? "", childConversationId: p.childConversationId, childRunId: p.childRunId, startMs: at, endMs: at, status: "running", span: s });
        }
        if (p.status !== "running") {
          const s = partSpans.get(key)!;
          s.endMs = at;
          s.status = p.status === "finished" ? "ok" : p.status === "cancelled" ? "stopped" : "error";
          const d = delegations.get(`${p.orchestrationId}:${p.index}`);
          if (d) Object.assign(d, { endMs: at, status: p.status });
          groupFrom.set(p.orchestrationId, at);
        }
        break;
      }
      case "group.moderated": {
        // Every moderator run, also the one that said DONE or that a guard stop followed, with its own status.
        // It worked from the end of the last turn (or the start); an error span only when it failed or its answer was not usable.
        const p = e.payload as GroupModeratedPayload;
        const o = orchestrations.get(p.orchestrationId);
        const at = rel(e.ts);
        const from = groupFrom.get(p.orchestrationId) ?? at;
        const status: TimelineSpan["status"] = p.status === "cancelled" ? "stopped" : p.status !== "finished" || p.pick.by === "fallback" ? "error" : "ok";
        const m: TimelineSpan = { lane: "moderator", label: p.pick.by === "done" ? "Moderator: done" : `Moderator: turn ${p.index + 1}`, startMs: Math.min(from, at), endMs: at, status };
        timeline.push(m);
        const id = `${p.orchestrationId}:mod:${p.index}`;
        delegations.set(id, { kind: "moderator", index: p.index, delegationId: id, agentId: groupMod.get(p.orchestrationId) ?? "", label: o?.moderator ?? "Moderator", task: o?.name ?? "", childConversationId: p.childConversationId, childRunId: p.childRunId, startMs: m.startMs, endMs: at, status: p.status, span: m });
        break;
      }
      case "group.finished": {
        const p = e.payload as GroupFinishedPayload;
        const o = orchestrations.get(p.orchestrationId);
        if (o) {
          o.status = p.status;
          o.reason = p.reason;
          if (p.message) o.message = p.message;
        }
        break;
      }
      case "subagents.started": {
        const p = e.payload as SubagentsStartedPayload;
        const names = p.agents.map((a) => a.label).join(", ");
        orchestrations.set(p.orchestrationId, {
          id: p.orchestrationId, kind: "subagents", name: names.length > 60 ? `${names.slice(0, 59)}…` : names, status: "running",
          parts: p.agents.map((a, i) => ({ index: i, agentId: a.agentId, label: a.label, status: "running" as OrchestrationStatus })),
        });
        break;
      }
      case "subagents.child": {
        const p = e.payload as SubagentsChildPayload;
        const o = orchestrations.get(p.orchestrationId);
        const part = o?.parts[p.index];
        if (part) Object.assign(part, { status: p.status, childRunId: p.childRunId, childConversationId: p.childConversationId });
        const key = `${p.orchestrationId}|${p.index}`;
        const at = rel(e.ts);
        if (!partSpans.has(key)) {
          const s: TimelineSpan = { lane: "parallel", label: `Subagent ${p.index + 1}: ${p.agentLabel}`, startMs: at, endMs: at, status: "open", parallel: p.index };
          timeline.push(s);
          partSpans.set(key, s);
          delegations.set(`${p.orchestrationId}:${p.index}`, { kind: "subagent", index: p.index, delegationId: `${p.orchestrationId}:${p.index}`, agentId: p.agentId, label: p.agentLabel, task: o?.name ?? "", childConversationId: p.childConversationId, childRunId: p.childRunId, startMs: at, endMs: at, status: "running", span: s });
        }
        if (p.status !== "running") {
          const s = partSpans.get(key)!;
          s.endMs = at;
          s.status = p.status === "finished" ? "ok" : p.status === "cancelled" ? "stopped" : "error";
          const d = delegations.get(`${p.orchestrationId}:${p.index}`);
          if (d) Object.assign(d, { endMs: at, status: p.status });
        }
        break;
      }
      case "subagents.finished": {
        const p = e.payload as SubagentsFinishedPayload;
        const o = orchestrations.get(p.orchestrationId);
        if (o) {
          o.status = p.status;
          if (p.message) o.message = p.message;
          // Subagents that never started did not run.
          for (const part of o.parts) if (part.status === "running" && !part.childRunId) part.status = p.status === "cancelled" ? "cancelled" : "failed";
        }
        break;
      }
      case "parallel.judged": {
        const p = e.payload as ParallelJudgedPayload;
        const o = orchestrations.get(p.orchestrationId);
        const at = rel(e.ts);
        if (o) {
          o.status = p.status;
          o.judge = { label: p.judge.label, choice: p.choice, merged: p.merged, reason: p.reason };
          o.kept = p.kept.reduce((n, k) => n + k.changeSetIds.length, 0);
          o.discarded = p.discarded.reduce((n, k) => n + k.changeSetIds.length, 0);
          if (p.message) o.message = p.message;
        }
        if (p.judge.childRunId) {
          const first = Math.max(0, ...[...partSpans.entries()].filter(([k]) => k.startsWith(`${p.orchestrationId}|`)).map(([, s]) => s.endMs));
          const s: TimelineSpan = { lane: "judge", label: `Judge: ${p.judge.label}`, startMs: Math.min(first, at), endMs: at, status: p.status === "finished" ? "ok" : p.status === "cancelled" ? "stopped" : "error" };
          timeline.push(s);
          delegations.set(`${p.orchestrationId}:judge`, { kind: "judge", delegationId: `${p.orchestrationId}:judge`, agentId: p.judge.agentId, label: p.judge.label, task: o?.name ?? "", childConversationId: p.judge.childConversationId ?? "", childRunId: p.judge.childRunId, startMs: s.startMs, endMs: at, status: p.judge.summary?.status ?? (p.status === "running" ? "running" : p.status), span: s });
        }
        break;
      }
      case "model.fallback": {
        const p = e.payload as ModelFallbackPayload;
        const at = rel(e.ts);
        fallbacks.push({ fromLabel: p.from.label, toLabel: p.to.label, toModel: p.to.model, reason: p.reason, consent: p.consent, ...(p.toLocal ? { toLocal: true } : {}), atMs: at });
        timeline.push({ lane: "model", label: `Fallback: ${p.from.label} to ${p.to.label}`, startMs: at, endMs: at, status: "error" });
        break;
      }
      case "model.switched": {
        const p = e.payload as ModelSwitchedPayload;
        const at = rel(e.ts);
        switches.push({ ...(p.from ? { fromLabel: p.from.label } : {}), toLabel: p.to.label, toModel: p.to.model, reason: p.reason, detail: p.detail, atMs: at, ...(p.summarised ? { summarised: p.summarised } : {}) });
        if (p.from) timeline.push({ lane: "model", label: `Switched to ${p.to.label}: ${SWITCH_REASON_LABEL[p.reason]}`, startMs: at, endMs: at, status: "error" });
        break;
      }
      case "agent.handoff": {
        const p = e.payload as AgentHandoffPayload;
        handoff = { ...handoff, out: { toLabel: p.toLabel, handoffId: p.handoffId } };
        break;
      }
      case "artifact.created":
      case "artifact.updated":
      case "artifact.deleted": {
        const p = e.payload as ArtifactEventPayload;
        const action = e.type === "artifact.created" ? "created" : e.type === "artifact.updated" ? "updated" : "deleted";
        const prev = artifacts.get(p.artifactId)?.action;
        artifacts.set(p.artifactId, { id: p.artifactId, title: p.title, type: p.type, version: p.version, action: action === "deleted" ? action : prev ?? action });
        break;
      }
      case "knowledge.result": {
        addSources("knowledge", (e.payload as { refs?: DrawingRef[] }).refs);
        break;
      }
      case "changeset.updated":
      case "changeset.applied":
      case "changeset.discarded": {
        const { changeSet: cs, changedItemIds } = e.payload as ChangeSetEventPayload;
        let ids = changedItemIds;
        if (ids === undefined) {
          // Older events carry snapshots only, so keep the timestamp comparison for replay.
          const before = new Map((seen.get(cs.id)?.items ?? []).map((i) => [i.id, i.updatedAt]));
          ids = cs.items.filter((i) => before.has(i.id) ? before.get(i.id) !== i.updatedAt : ms(i.updatedAt) >= t0).map((i) => i.id);
        }
        for (const id of ids) touched.add(id);
        seen.set(cs.id, cs);
        if (ids.length || mineSets.has(cs.id)) mineSets.set(cs.id, cs);
        break;
      }
    }
  }

  // Whatever is still open when the run ended did not finish.
  const endAt = rel(last.ts);
  for (const c of calls.values()) {
    if (c.done) continue;
    if (status === "running") c.span.endMs = endAt;
    else {
      c.span.endMs = endAt;
      c.span.status = c.span.status === "denied" ? "denied" : "stopped";
      tools.stopped++;
    }
  }
  for (const q of questions.values()) {
    q.span.endMs = endAt;
    qs.waitMs += endAt - q.start;
    if (status !== "running") q.span.status = "stopped";
  }
  for (const s of partSpans.values()) {
    if (s.status !== "open") continue;
    s.endMs = endAt;
    if (status !== "running") s.status = "stopped";
  }
  if (status !== "running") {
    for (const o of orchestrations.values()) {
      if (o.status !== "running") continue;
      o.status = "cancelled";
      for (const part of o.parts) if (part.status === "running") part.status = "cancelled";
    }
  }
  for (const d of delegations.values()) {
    if (d.status !== "running") continue;
    d.endMs = d.span.endMs = endAt;
    if (status !== "running") {
      d.status = "cancelled";
      d.span.status = "stopped";
    }
  }
  for (const a of asks.values()) {
    a.span.endMs = endAt;
    approvals.waitMs += endAt - a.start;
    if (status === "running") approvals.open++;
    else a.span.status = "stopped";
  }

  const checks: RunCheck[] = [];
  if (warnings.length) checks.push({ kind: "revit_warnings", before: warnings[0]!, after: warnings[warnings.length - 1]! });
  if (end?.type === "run.failed") {
    const f = end.payload as RunFailedPayload;
    if (isGuardStop(f.code)) checks.push({ kind: "guard", code: f.code, message: f.message });
  }

  let changes: RunSummary["changes"];
  if (mineSets.size && touched.size) {
    const latest: readonly ChangeSet[] = !opts.latest ? [] : "id" in opts.latest ? [opts.latest as ChangeSet] : (opts.latest as readonly ChangeSet[]);
    const sets: RunChangeSet[] = [];
    for (const s of mineSets.values()) {
      const cur = latest.find((l) => l.id === s.id) ?? s;
      const items = cur.items.filter((i) => touched.has(i.id));
      if (!items.length) continue;
      sets.push({
        changeSetId: cur.id,
        target: cur.target,
        open: cur.state === "open",
        ...(cur.document ? { document: cur.document, name: revitDocumentName(cur.document) } : {}),
        ...(cur.copy ? { copy: cur.copy.path } : {}),
        ...changeStats(items),
      });
      // Checks that ran after this set was applied (5.8): results with element ids and files.
      const name = cur.document ? revitDocumentName(cur.document) : undefined;
      for (const r of cur.checks ?? []) checks.push({ kind: "changeset", changeSetId: cur.id, ...(name ? { name } : {}), result: r });
    }
    if (sets.length) {
      const sum = (k: keyof RunChangeStats) => sets.reduce((n, x) => n + x[k], 0);
      changes = {
        changeSetId: sets[0]!.changeSetId,
        open: sets[0]!.open,
        files: sum("files"), staged: sum("staged"), written: sum("written"), pending: sum("pending"), applied: sum("applied"), copied: sum("copied"),
        dropped: sum("dropped"), added: sum("added"), removed: sum("removed"), elements: sum("elements"),
        sets,
      };
    }
  }

  // Tokens come from the turns; a run without turn meta may still report them at the end.
  if (end?.type === "run.finished" && turns.tokensIn + turns.tokensOut === 0) {
    const f = end.payload as RunFinishedPayload;
    turns.tokensIn = f.inputTokens ?? 0;
    turns.tokensOut = f.outputTokens ?? 0;
  }

  // Child runs (Hub delegations): their own summary, and their spans as a nested lane on this run's clock.
  const children = opts.children ?? [];
  if (children.length && depth < 4) {
    for (const d of delegations.values()) {
      const child = summarizeRun(children, { runId: d.childRunId, children, ...(opts.latest ? { latest: opts.latest } : {}) }, depth + 1);
      if (!child) continue;
      d.summary = child;
      const shift = Math.max(0, ms(child.startedAt) - t0);
      const lane = (d.kind === "parallel" || d.kind === "subagent") && d.index !== undefined ? { parallel: d.index } : {};
      for (const t of child.timeline) timeline.push({ ...t, startMs: t.startMs + shift, endMs: t.endMs + shift, depth: (t.depth ?? 0) + 1, via: t.via ?? d.label, ...lane });
    }
  }

  const fail = end?.type === "run.failed" ? (end.payload as RunFailedPayload) : undefined;
  const fin = end?.type === "run.finished" ? (end.payload as RunFinishedPayload) : undefined;
  timeline.sort((a, b) => a.startMs - b.startMs);
  const naming = runNaming(checks);
  const suggested = sp.recipe ? undefined : (evs.find((e) => e.type === "recipe.suggested")?.payload as RecipeSuggestedPayload | undefined);
  const scripts = sp.recipe
    ? []
    : evs.flatMap((e) => {
        if (e.type !== "tool.result") return [];
        const p = e.payload as ToolResultPayload;
        return p.toolId === CODE_RUN_TOOL && !p.parentCallId && !p.isError && !p.script?.error ? [p.callId] : [];
      });

  return {
    runId,
    conversationId: first.conversationId,
    actor,
    ...(sp.agentId ? { agentId: sp.agentId } : {}),
    ...(sp.accountId ? { accountId: sp.accountId } : {}),
    ...(sp.model ? { model: sp.model } : {}),
    status,
    ...(fail ? { endCode: fail.code, endMessage: fail.message } : fin ? { endCode: fin.finishReason } : {}),
    startedAt: (started ?? first).ts,
    ...(end ? { endedAt: end.ts } : {}),
    wallMs: endAt,
    turns,
    tools: { ...tools, byTool: [...byTool.values()].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name)) },
    approvals,
    ...(changes ? { changes } : {}),
    sources: [...sources.values()],
    checks,
    timeline,
    delegations: [...delegations.values()].map(({ span: _s, ...d }) => d),
    questions: qs,
    ...(sp.parent ? { parent: sp.parent } : {}),
    orchestrations: [...orchestrations.values()],
    ...(handoff ? { handoff } : {}),
    fallbacks,
    switches,
    autoApproved: [...autoApproved.values()],
    ...(sp.discipline ? { discipline: sp.discipline } : {}),
    ...(naming ? { naming } : {}),
    artifacts: [...artifacts.values()],
    ...(sp.recipe ? { recipe: { id: sp.recipe.id, title: sp.recipe.title } } : {}),
    ...(scripts.length ? { scripts } : {}),
    ...(suggested ? { recipeSuggestion: { count: suggested.count, steps: suggested.steps } } : {}),
  };
}

/** Numbers of some items of one change set. */
function changeStats(items: readonly ChangeItem[]): RunChangeStats {
  const live = items.filter((i) => i.status !== "discarded" && i.status !== "undone");
  const files = items.flatMap((i) => (i.kind === "file" ? [i] : []));
  const liveFiles = live.flatMap((i) => (i.kind === "file" ? [i] : []));
  return {
    files: new Set(files.map((i) => i.path)).size,
    staged: items.filter((i) => i.mode === "staged").length,
    written: items.filter((i) => i.mode === "written").length,
    pending: items.filter((i) => i.status === "pending" && !i.excluded).length,
    applied: items.filter((i) => i.status === "applied").length,
    copied: items.filter((i) => i.status === "copied").length,
    dropped: items.length - live.length,
    added: liveFiles.reduce((n, i) => n + i.added, 0),
    removed: liveFiles.reduce((n, i) => n + i.removed, 0),
    elements: new Set(items.flatMap((i) => (i.kind === "revit" ? [i.elementId] : []))).size,
  };
}

/** Run ids of a conversation's events, in order of first appearance. */
export function runIds(events: readonly BusEvent[]): string[] {
  const seen = new Set<string>();
  for (const e of events) if (e.runId) seen.add(e.runId);
  return [...seen];
}
