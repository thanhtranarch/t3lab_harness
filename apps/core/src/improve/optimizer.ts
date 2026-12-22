/**
 * How the self-improvement module finds better settings. Pure functions: the
 * service runs the evals and calls these to make and judge candidates.
 *
 * - search: changes one setting at a time, guided by what failed and what it cost.
 * - model: a model the user picks reads the failures and writes candidates.
 * A candidate only wins if it is at least as accurate as the current profile.
 */
import { z } from "zod";
import type { AgentProfile, Candidate, EvalCase, EvalCaseResult, EvalSummary, ModelInfo, ReasoningLevel } from "@t3lab/protocol";

/** Instructions the search may add, keyed by the eval tag they help with. */
export const TACTICS: Record<string, string> = {
  sheets: "For questions about sheets (numbers, titles, revisions), call drawings.sheets first and answer from its table.",
  search: "To find a tag, room or note on the drawings, call drawings.find with the exact text, then name the sheet number of each hit.",
  files: "For questions about specifications, find the file with files.find or files.list, read it with files.read, and quote the value with its unit.",
  naming: "When checking names against a rule, check every item one by one and list only the items that break the rule.",
  brief: "Answer briefly. Do not repeat the tool output; give the facts the user asked for.",
  vietnamese: "Answer in the language of the question. Keep numbers and units exactly as written in the source.",
};

const LEVELS: ReasoningLevel[] = ["off", "low", "medium", "high"];
const key = (p: AgentProfile) => JSON.stringify([p.accountId, p.model, p.reasoning, p.instructions.trim(), p.toolGuidance ?? {}, p.maxSteps, p.toolResultChars]);

/** Built-in search: one change per candidate, the most promising first. */
export function searchCandidates(base: AgentProfile, results: EvalCaseResult[], cases: EvalCase[], models: ModelInfo[], n: number): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set([key(base)]);
  const add = (patch: Partial<AgentProfile>, rationale: string) => {
    const p = { ...base, ...patch };
    if (seen.has(key(p)) || out.length >= n) return;
    seen.add(key(p));
    out.push({ profile: p, rationale });
  };
  const failed = results.filter((r) => r.score < 1);
  const model = models.find((m) => m.id === base.model);
  const tags = new Map<string, number>();
  for (const r of failed) for (const t of cases.find((c) => c.id === r.caseId)?.tags ?? []) tags.set(t, (tags.get(t) ?? 0) + 1);

  // 1. Add the instruction for the tag that fails most.
  for (const [tag] of [...tags].sort((a, b) => b[1] - a[1])) {
    const tactic = TACTICS[tag];
    if (tactic && !base.instructions.includes(tactic)) {
      add({ instructions: [base.instructions.trim(), tactic].filter(Boolean).join("\n") }, `${tags.get(tag)} failed case(s) tagged "${tag}": add an instruction for them.`);
      break;
    }
  }
  // 2. Ran out of turns: allow more. Otherwise, fewer turns cap the cost of a runaway loop.
  const maxUsed = Math.max(0, ...results.map((r) => r.steps));
  if (results.some((r) => r.error?.includes("model turns"))) add({ maxSteps: Math.min(64, base.maxSteps * 2) }, "Some cases ran out of model turns.");
  else if (maxUsed + 2 < base.maxSteps) add({ maxSteps: Math.max(4, maxUsed + 2) }, `No case needed more than ${maxUsed} turns: a lower limit stops loops sooner.`);
  // 3. More thinking when answers are wrong; less when everything passes (faster, cheaper).
  if (model?.caps.reasoning) {
    const i = LEVELS.indexOf(base.reasoning);
    if (failed.length && i < LEVELS.length - 1) add({ reasoning: LEVELS[i + 1]! }, "Some answers were wrong: try more reasoning.");
    if (!failed.length && i > 0) add({ reasoning: LEVELS[i - 1]! }, "Every case passed: try less reasoning to save time and tokens.");
  }
  // 4. Shorter tool results when the context is large.
  const avgIn = results.reduce((s, r) => s + r.tokensIn, 0) / Math.max(1, results.length);
  if (avgIn > 6000 && base.toolResultChars > 4000) add({ toolResultChars: Math.max(4000, Math.round(base.toolResultChars / 3)) }, `About ${Math.round(avgIn)} input tokens per case: give shorter tool results back to the model.`);
  // 5. Another model of the same provider, tools required.
  for (const m of models.filter((x) => x.id !== base.model && x.caps.tools).slice(0, 2)) add({ model: m.id }, `Try ${m.displayName} with the same settings.`);
  // 6. Brevity, if nothing else is left to try.
  if (TACTICS.brief && !base.instructions.includes(TACTICS.brief)) add({ instructions: [base.instructions.trim(), TACTICS.brief].filter(Boolean).join("\n") }, "Shorter answers use fewer output tokens.");
  return out;
}

const ModelCandidates = z.object({
  candidates: z
    .array(
      z.object({
        instructions: z.string().max(4000).optional(),
        reasoning: z.enum(["off", "low", "medium", "high"]).optional(),
        maxSteps: z.number().int().optional(),
        toolResultChars: z.number().int().optional(),
        model: z.string().optional(),
        rationale: z.string().max(600).default(""),
      }),
    )
    .max(8),
});

/** The request to an optimizer model: current settings, scores and what failed. */
export function optimizerPrompt(base: AgentProfile, results: EvalCaseResult[], cases: EvalCase[], summary: EvalSummary, models: ModelInfo[], n: number): string {
  const rows = results.map((r) => {
    const c = cases.find((x) => x.id === r.caseId);
    return {
      case: c?.title,
      question: c?.prompt,
      score: r.score,
      failedChecks: r.checks.filter((x) => !x.ok).map((x) => x.label),
      toolCalls: r.toolCalls,
      tokens: r.tokensIn + r.tokensOut,
      ms: r.durationMs,
      error: r.error,
      answer: r.answer.slice(0, 400),
    };
  });
  return [
    "You tune the settings of an AI assistant that helps BIM engineers with drawings, specifications and Revit models.",
    `It was tested on ${results.length} questions with automatic checks. Propose up to ${n} different settings that should raise the accuracy first, then cut time and tokens.`,
    "You may change: instructions (text added before every chat; keep it short and general, never answer a specific test question in it), reasoning (off|low|medium|high), maxSteps (1-64), toolResultChars (500-200000), model (one of the available ids).",
    "Tools the assistant has: files.list, files.read, files.find, drawings.sets, drawings.sheets, drawings.find, drawings.page_text, drawings.ocr.",
    `Current settings: ${JSON.stringify(base)}`,
    `Summary: ${JSON.stringify(summary)}`,
    `Results: ${JSON.stringify(rows)}`,
    `Available models: ${JSON.stringify(models.map((m) => ({ id: m.id, tools: m.caps.tools, reasoning: m.caps.reasoning })))}`,
    'Reply with JSON only: {"candidates":[{"instructions":"...","reasoning":"low","maxSteps":8,"toolResultChars":12000,"model":"...","rationale":"one sentence"}]}. Leave out fields you do not change.',
  ].join("\n\n");
}

/** Reads the optimizer's reply leniently and keeps only valid, new candidates within limits. */
export function parseModelCandidates(text: string, base: AgentProfile, models: ModelInfo[], n: number): Candidate[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("The optimizer model did not answer with JSON");
  const parsed = ModelCandidates.safeParse(JSON.parse(text.slice(start, end + 1)));
  if (!parsed.success) throw new Error(`The optimizer's JSON does not fit: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  const seen = new Set([key(base)]);
  const out: Candidate[] = [];
  for (const c of parsed.data.candidates) {
    const p: AgentProfile = {
      ...base,
      ...(c.instructions !== undefined ? { instructions: c.instructions } : {}),
      ...(c.reasoning ? { reasoning: c.reasoning } : {}),
      ...(c.maxSteps !== undefined ? { maxSteps: Math.min(64, Math.max(1, c.maxSteps)) } : {}),
      ...(c.toolResultChars !== undefined ? { toolResultChars: Math.min(200_000, Math.max(500, c.toolResultChars)) } : {}),
      ...(c.model && models.some((m) => m.id === c.model) ? { model: c.model } : {}),
    };
    if (seen.has(key(p))) continue;
    seen.add(key(p));
    out.push({ profile: p, rationale: c.rationale || "Proposed by the optimizer model." });
    if (out.length >= n) break;
  }
  return out;
}

/**
 * Cost of a result relative to the baseline: time and tokens weigh the same.
 * 2.0 means "as fast and as cheap as the baseline".
 */
export function relativeCost(s: EvalSummary, base: EvalSummary): number {
  return s.avgMs / Math.max(1, base.avgMs) + s.tokensPerCase / Math.max(1, base.tokensPerCase);
}

/**
 * The best candidate that beats the baseline: more accurate, or as accurate and at
 * least 10 % cheaper. Never one that is less accurate, however cheap, nor one that scores lower
 * on the hidden check cases than the baseline did (HX07).
 */
export function pickBest(baseline: EvalSummary, candidates: Candidate[], check?: EvalSummary): number | undefined {
  let best: number | undefined;
  candidates.forEach((c, i) => {
    const s = c.summary;
    if (!s || s.accuracy < baseline.accuracy) return;
    if (check && c.check && c.check.accuracy < check.accuracy) return;
    const better = s.accuracy > baseline.accuracy || relativeCost(s, baseline) <= 1.8;
    if (!better) return;
    const b = best === undefined ? undefined : candidates[best]!.summary!;
    if (!b || s.accuracy > b.accuracy || (s.accuracy === b.accuracy && relativeCost(s, baseline) < relativeCost(b, baseline))) best = i;
  });
  return best;
}
