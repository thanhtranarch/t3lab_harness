import type { AgentRegistry } from "../agents/runtime.js";
import { HostToolServer } from "../hosts/tools.js";
import { sampleRevitConnection } from "./sampleRevit.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProfile, BusEvent, EvalCase, EvalCaseResult, EvalCheck, EvalSummary, MessageCreatedPayload, PermissionDecision, RunFailedPayload, RunFinishedPayload, ToolCallPayload } from "@t3lab/protocol";
import { EventBus } from "../bus/bus.js";
import { Store } from "../bus/store.js";
import { openDatabase } from "../db/database.js";
import { DrawingIndex } from "../drawings/index.js";
import { DEFAULT_GUARDS } from "@t3lab/protocol";
import { Runner } from "../orchestrator/runner.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { DrawingsServer } from "../tools/drawings.js";
import { FilesServer } from "../tools/files.js";
import { ToolHost } from "../tools/host.js";
import type { PermissionEngine } from "../tools/permissions.js";
import { KnowledgeService } from "../knowledge/service.js";
import { KnowledgeServer } from "../tools/knowledge.js";
import { writeEvalProject } from "./cases.js";
import { trajectoryOf, type Trajectory } from "./harness.js";

const norm = (s: string) => s.normalize("NFC").toLowerCase();

export function checkLabel(c: EvalCheck): string {
  switch (c.kind) {
    case "contains":
      return `mentions "${c.text}"`;
    case "not_contains":
      return `does not mention "${c.text}"`;
    case "regex":
      return `matches /${c.pattern}/`;
    case "tool_used":
      return `uses ${c.tool}`;
  }
}

export function runChecks(checks: EvalCheck[], answer: string, toolsUsed: string[]): { label: string; ok: boolean }[] {
  const a = norm(answer);
  return checks.map((c) => {
    const ok =
      c.kind === "contains" ? a.includes(norm(c.text))
      : c.kind === "not_contains" ? !a.includes(norm(c.text))
      : c.kind === "regex" ? new RegExp(c.pattern, "iu").test(answer)
      : toolsUsed.includes(c.tool);
    return { label: checkLabel(c), ok };
  });
}

export function summarize(results: EvalCaseResult[]): EvalSummary {
  const n = results.length || 1;
  const ms = results.map((r) => r.durationMs).sort((a, b) => a - b);
  return {
    accuracy: round(results.reduce((s, r) => s + r.score, 0) / n, 3),
    passed: results.filter((r) => r.score === 1).length,
    cases: results.length,
    avgMs: Math.round(ms.reduce((s, v) => s + v, 0) / n),
    p95Ms: ms[Math.min(ms.length - 1, Math.ceil(ms.length * 0.95) - 1)] ?? 0,
    tokensPerCase: Math.round(results.reduce((s, r) => s + r.tokensIn + r.tokensOut, 0) / n),
    toolCallsPerCase: round(results.reduce((s, r) => s + r.toolCalls, 0) / n, 2),
  };
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** Limits of one eval run (AC.3): a loop on one case may not eat the whole improvement. */
const EVAL_GUARDS = { ...DEFAULT_GUARDS, budgetTokens: 400_000, runTimeoutMs: 10 * 60_000 };

/** Evals only read: any write tool is denied at once, without asking anyone. */
const denyWrites = {
  decide: (call: { risk: string }) => (call.risk === "read" ? { decision: "allow", source: "default", reason: "Reads run." } : { decision: "ask", source: "default", reason: "Evals only read." }),
  needsAsk: (_c: string, tool: { risk: string }) => tool.risk !== "read",
  ask: () => ({ requestId: "eval", decision: Promise.resolve<PermissionDecision>("deny") }),
  respond: () => false,
  mode: () => "ask",
  // An eval run has no IT policy and no team role of its own: it only reads.
  policyFor: () => ({}),
} as unknown as PermissionEngine;

export interface EvalDeps {
  providers: ProviderRegistry;
  /** External agents, for router comparisons (P1); the native agent needs none. */
  agents?: AgentRegistry;
  /** Shared, so the sample set is read once per eval run. */
  drawings?: DrawingIndex;
}

/** The tools an eval run has: files, drawings and the sample Revit model of the throw-away project. No web, no connector. */
async function evalTools(drawings?: DrawingIndex): Promise<ToolHost> {
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(new DrawingsServer(drawings ?? new DrawingIndex()));
  // The sample Revit model: the real Revit tool server over an in-process stand-in for the add-in.
  const revit = new HostToolServer(sampleRevitConnection());
  await revit.refresh();
  tools.add(revit);
  return tools;
}

/** Names of those tools, and of the knowledge search of the grounded cases. */
export async function evalToolNames(): Promise<string[]> {
  return [...(await evalTools()).specs().map((s) => s.name), "knowledge__search"];
}

/** runCase() for callers that need only the score. */
export async function runCase(c: EvalCase, profile: AgentProfile, deps: EvalDeps, signal?: AbortSignal, agentId?: string): Promise<EvalCaseResult> {
  return (await traceCase(c, profile, deps, signal, agentId)).result;
}

/**
 * Runs one case with a profile in a throw-away chat on a fresh copy of the sample
 * project, and scores the final answer. Nothing touches the user's data.
 */
export async function traceCase(c: EvalCase, profile: AgentProfile, deps: EvalDeps, signal?: AbortSignal, agentId?: string): Promise<{ result: EvalCaseResult; trajectory: Trajectory }> {
  const root = mkdtempSync(join(tmpdir(), "t3-eval-"));
  const t0 = Date.now();
  // Grounded cases ("Answer only from sources"): the specs are a keyword knowledge base.
  let kb: KnowledgeService | undefined;
  try {
    writeEvalProject(root);
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const bus = new EventBus(store);
    const tools = await evalTools(deps.drawings);
    const settings = { instructions: profile.instructions, ...(profile.toolGuidance ? { toolGuidance: profile.toolGuidance } : {}), maxSteps: profile.maxSteps, toolResultChars: profile.toolResultChars, reasoning: profile.reasoning };
    const runner = new Runner(store, bus, deps.providers, tools, denyWrites, { nativeSettings: () => settings, guards: () => EVAL_GUARDS, priority: "background", ...(agentId && deps.agents ? { agents: deps.agents } : {}) });
    const project = store.createProject("Eval sample", "", root);
    if (c.grounded) {
      kb = new KnowledgeService(db, store, deps.drawings);
      tools.add(new KnowledgeServer(kb, store));
      await kb.addSources(kb.create(project.id, "Specs").id, ["Specs"]);
      await kb.idle();
    }
    const conv = store.createConversation("Eval", project.id);
    // An external agent (router comparison) works in the same throw-away project folder.
    const run = agentId
      ? runner.send({ conversationId: conv.id, agentId, text: c.prompt, ...(c.grounded ? { grounded: true } : {}) })
      : runner.send({ conversationId: conv.id, accountId: profile.accountId, model: profile.model, text: c.prompt, ...(c.grounded ? { grounded: true } : {}) });
    const stop = () => runner.cancel(run.runId);
    signal?.addEventListener("abort", stop, { once: true });
    await run.done;
    signal?.removeEventListener("abort", stop);

    const events: BusEvent[] = store.events(conv.id);
    const answers = events.filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => e.payload as MessageCreatedPayload);
    const answer = answers.map((a) => a.text).filter(Boolean).at(-1) ?? "";
    const toolsUsed = events.filter((e) => e.type === "tool.call").map((e) => (e.payload as ToolCallPayload).toolId);
    const end = events.at(-1);
    const finished = end?.type === "run.finished" ? (end.payload as RunFinishedPayload) : undefined;
    // Each model turn is billed for its whole input, so the inputs of all turns add up.
    const tokensIn = events.filter((e) => e.type === "message.created").reduce((s, e) => s + (e.meta?.tokensIn ?? 0), 0);
    const tokensOut = finished?.outputTokens ?? events.reduce((s, e) => s + (e.meta?.tokensOut ?? 0), 0);
    const checks = runChecks(c.checks, answer, toolsUsed);
    const error = end?.type === "run.failed" ? (end.payload as RunFailedPayload).message : end?.type === "run.cancelled" ? "Cancelled" : undefined;
    const result: EvalCaseResult = {
      caseId: c.id,
      score: error ? 0 : round(checks.filter((x) => x.ok).length / Math.max(1, checks.length), 3),
      checks,
      durationMs: Date.now() - t0,
      tokensIn,
      tokensOut,
      toolCalls: toolsUsed.length,
      steps: answers.length,
      ...(error ? { error } : {}),
      answer: answer.slice(0, 2000),
    };
    return { result, trajectory: trajectoryOf(events, result) };
  } finally {
    await kb?.close();
    rmSync(root, { recursive: true, force: true });
  }
}
