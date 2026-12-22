/**
 * Self-improvement (docs/architecture.md 4.6 and 12.2): measure the native agent on
 * a BIM eval set and in real use, let an optimizer try other settings, and apply a
 * better profile only when the user says so (with undo).
 */
import type { HarnessProposal } from "./harnessBundle.js";
import type { ReasoningLevel } from "./provider.js";

/** Settings of the native agent that the optimizer may change. */
export interface AgentProfile {
  /** Provider account and model the chat picks by default, and evals use. */
  accountId: string;
  model: string;
  reasoning: ReasoningLevel;
  /** Harness instructions sent before the project instructions. */
  instructions: string;
  /** Extra guidance per tool ("drawings__find") or server ("drawings"), sent when the run has that tool. */
  toolGuidance?: Record<string, string>;
  /** Model turns per run. */
  maxSteps: number;
  /** Longest tool result given back to the model (characters); less is cheaper. */
  toolResultChars: number;
}

export interface ProfileVersion {
  version: number;
  profile: AgentProfile;
  at: string;
  /** "manual", "proposal <id>" or "undo". */
  source: string;
}

export type EvalCheck =
  | { kind: "contains"; text: string }
  | { kind: "not_contains"; text: string }
  | { kind: "regex"; pattern: string }
  | { kind: "tool_used"; tool: string };

export interface EvalCase {
  id: string;
  title: string;
  tags: string[];
  prompt: string;
  checks: EvalCheck[];
  /**
   * Part of the hidden check (roadmap HX07): the optimizer never sees this case, its runs or its checks,
   * and what it proposes may not score lower here.
   */
  hidden?: boolean;
  /** Run with "Answer only from sources" on, with the sample specs as a knowledge base. */
  grounded?: boolean;
}

export interface EvalCaseResult {
  caseId: string;
  /** Share of checks that passed, 0..1. */
  score: number;
  checks: { label: string; ok: boolean }[];
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  toolCalls: number;
  steps: number;
  error?: string;
  /** The final answer, cut to 2000 characters. */
  answer: string;
}

export interface EvalSummary {
  /** Mean score over cases, 0..1. */
  accuracy: number;
  passed: number;
  cases: number;
  avgMs: number;
  p95Ms: number;
  tokensPerCase: number;
  toolCallsPerCase: number;
}

export interface EvalRun {
  id: string;
  profile: AgentProfile;
  status: "running" | "done" | "failed" | "cancelled";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  results: EvalCaseResult[];
  summary?: EvalSummary;
}

export interface Candidate {
  profile: AgentProfile;
  /** Why the optimizer tried it. */
  rationale: string;
  runId?: string;
  /** Every measured case. */
  summary?: EvalSummary;
  /** Only the hidden check cases. */
  check?: EvalSummary;
}

export interface ImproveProposal {
  id: string;
  status: "running" | "ready" | "applied" | "dismissed" | "failed";
  /** "model" when a model wrote the candidates, "search" for the built-in search, "harness" for Propose, Probe and Compose. */
  method: "model" | "search" | "harness";
  harness?: HarnessProposal;
  startedAt: string;
  error?: string;
  /** What the optimizer is doing now, for the progress line. */
  step?: string;
  baseline: Candidate;
  candidates: Candidate[];
  /** Index of the best candidate that beats the baseline, if any. */
  best?: number;
}

export interface PerfRow {
  key: string;
  runs: number;
  avgMs: number;
  p95Ms: number;
  tokensIn: number;
  tokensOut: number;
  errors: number;
  /** Models only, from model.response events (4.5): average queue wait, time to first token, output tokens per second. */
  queuedMs?: number;
  ttftMs?: number;
  tokensPerSec?: number;
}

/** Numbers from real use, read from the event store. */
export interface PerfStats {
  since: string;
  runs: number;
  /** Per model (or agent). Tokens are per run. */
  models: PerfRow[];
  /** Per tool. */
  tools: PerfRow[];
  /** The post-run learning review (7.6): what it cost and what it proposed in the period. */
  learning?: { reviews: number; tokensIn: number; tokensOut: number; memories: number; skills: number; /** Reviews by a model on this PC or the LAN, at no cost (LM23). */ local?: number };
}
