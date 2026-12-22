/**
 * The native agent: the tool loop that runs in the Core with the provider and model
 * the user picks (section 4.2: adapters stream tool calls, the agent runs them).
 * model turn -> tool calls (with permission checks) -> results back to the model -> ...
 */
import {
  NATIVE_AGENT_ID,
  type Actor,
  type AgentDescriptor,
  type AgentProfile,
  type ChatMessage,
  type MessageCreatedPayload,
  type RamGuardPayload,
  type ModelQueuedPayload,
  type ModelRequestPayload,
  type ModelResponsePayload,
  type RunFailedPayload,
  type StreamEvent,
  type ToolSpec,
  UI_BLOCKS_INSTRUCTIONS,
  HOST_DRAWING_RULE,
  isHostDrawingTool,
  LEAN_INSTRUCTIONS,
  LEAN_READ_CHARS,
  LEAN_SAVERS,
  READ_RESULT_SPEC,
  MORE_TOOLS_SPEC,
  CODE_FALLBACK_NOTE,
  CODE_LIMITS,
  CODE_RUN_TOOL,
  CODE_SEARCH_TOOL,
  CODE_SPECS,
  codeInstructions,
  estimateToolSpecs,
  formatScriptResult,
  searchTools,
  toolIndex,
  type CodeTool,
  type DrawingRef,
  narrowTools,
  compactMessages,
  trimToolResults,
  costOf,
  formatCost,
  priceFor,
  MORE_TOOLS_TOOL,
  READ_RESULT_TOOL,
  classifyTask,
  fallbackNeedsConsent,
  isLocalWhere,
  LOCAL_ONLY_REFUSAL,
  fewShotText,
  leanToolSpec,
  type FewShotExample,
  type SmallModelProfile,
  readResultPart,
  type ModelPool,
  type ModelSwitchReason,
  type ModelSwitchedPayload,
  type PoolCandidate,
  type ToolCallPayload,
  type ToolResultPayload,
  TOOLS_LOAD_TOOL,
  loadedTools,
  planToolLoading,
  resolveToolLoad,
  type ToolLoadPlan,
  harnessText,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import { ToolLoopTracker, fmtDuration, repeatingTail, type IdleTimer } from "../orchestrator/guards.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { chatWithFallback, type FallbackStore } from "../providers/fallback.js";
import { isTransientError, retryAfterOf } from "../providers/errors.js";
import type { FallbackTarget, ModelFallbackPayload } from "@t3lab/protocol";
import type { AgentPrompt, AgentRuntime, AgentSession, TurnContext, TurnOutcome } from "./runtime.js";
import { GROUNDED_INSTRUCTIONS, KNOWLEDGE_SEARCH_TOOL, notFoundAnswer } from "./grounded.js";
import type { AutoPlanner } from "./autoModel.js";
import { AutoRun, estimateRequest, isHarnessTool } from "./cascade.js";
import { runScript } from "../code/sandbox.js";

const HARNESS_LABEL: Record<string, string> = { [MORE_TOOLS_TOOL]: "More tools", [READ_RESULT_TOOL]: "Read more of a result", [CODE_SEARCH_TOOL]: "Find tools", [CODE_RUN_TOOL]: "Run script", [TOOLS_LOAD_TOOL]: "Load tools" };
const HARNESS_ACTOR = (name: string): Actor => ({ kind: "tool", id: name, label: HARNESS_LABEL[name] ?? name });
/** Code Mode: tools a script may not call (the harness's own, and the Hub's, which stay direct tools). */
const NOT_FROM_SCRIPTS = /^(harness|hub)__/;
/** A tool result that means the call was refused (runner.ts), not that the tool failed. */
const REFUSED = /^(Not allowed|The user did not allow|This tool changes data and no one)/;
const sideOf = (c: PoolCandidate) => ({ accountId: c.accountId, model: c.model, label: c.label });

/** Characters of new text between two repeat checks (the check is cheap, but not free). */
const REPEAT_CHECK_EVERY = 256;

/** Waits before sending a step again after a transient provider failure (three tries). */
export const RETRY_DELAYS_MS = [1_000, 4_000, 10_000] as const;
/** Multiplies the waits; tests set 0 to skip them. */
export const retryTiming = { scale: 1 };
/** A Retry-After longer than this is not waited for: the step fails and the user decides. */
const MAX_RETRY_WAIT_MS = 60_000;
/** Stream events that are output: once one came, the step is not sent again. */
const OUTPUT = new Set<StreamEvent["type"]>(["text_delta", "reasoning_delta", "reasoning_block", "tool_call_start", "tool_call_delta", "tool_call_end"]);

/** The wait before try `attempt + 2`, at least what the provider asked for; undefined: do not try again. */
export function retryDelay(attempt: number, retryAfter: number | undefined): number | undefined {
  const base = RETRY_DELAYS_MS[attempt];
  if (base === undefined) return undefined;
  if (retryAfter === undefined) return base;
  return retryAfter > MAX_RETRY_WAIT_MS ? undefined : Math.max(base, retryAfter);
}

function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * The stream's events until the signal aborts. A stopped run leaves at once, even when
 * an adapter is stuck waiting for its server; the adapter's own request is aborted by
 * the same signal.
 */
export async function* untilAborted<T>(stream: AsyncIterable<T>, signal: AbortSignal): AsyncGenerator<T> {
  const it = stream[Symbol.asyncIterator]();
  let onAbort = () => {};
  const aborted = new Promise<IteratorResult<T>>((resolve) => {
    onAbort = () => resolve({ done: true, value: undefined });
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    for (;;) {
      const next = it.next();
      next.catch(() => {}); // after an abort nobody waits for it any more
      const r = await Promise.race([next, aborted]);
      if (r.done) return;
      yield r.value;
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    // Let the adapter clean up; do not wait for an adapter that is stuck.
    void Promise.resolve(it.return?.()).catch(() => {});
  }
}

export interface NativeAgentOptions {
  /** Model turns per run before stopping, so a tool loop cannot run forever. */
  maxSteps?: number;
  /** The active profile (self-improvement); read at every turn, so an applied change works at once. */
  settings?: () => NativeSettings | undefined;
  /** Fallback lists per account (4.5). Without it, a request goes to its account only. */
  fallback?: FallbackStore;
  /** "Agent answers in" (12.2): one line added to the harness instructions, or none. */
  answerLanguage?: () => string | undefined;
  /**
   * The account and model every turn uses, whatever the message names (agent presets). The
   * reasoning level is then the settings' too.
   */
  fixedModel?: { accountId: string; model: string };
  /** Auto model: picks the model per message and keeps what runs taught. Without it, Auto is not available. */
  planner?: AutoPlanner;
  /** Auto model for every turn of this agent (an Auto agent preset); a prompt's autoPool also turns it on. */
  autoPool?: ModelPool;
  /** CLI mode may run tools from scripts (Code Mode): the user's setting and the IT policy. Missing: on. */
  codeMode?: () => boolean;
  /** The tools the chat's project uses most, most used first: always loaded when tools load on demand. */
  frequentTools?: (conversationId: string) => string[];
  /** LM08: the chat's project is "local only": Auto uses local models only and a cloud model is refused. */
  localOnly?: (conversationId: string) => boolean;
  /**
   * LM08 "too slow": in Auto, a local model that sends nothing for this long after the request went
   * out is left for the next model of the pool (cloud only with consent). 0 or missing: off.
   */
  slowFirstTokenMs?: () => number;
  /** LM09: the small-model profile of a model (a local model with a small window), or undefined. */
  smallModel?: (accountId: string, model: string) => Promise<SmallModelProfile | undefined>;
  /** LM09: worked examples for a small model, from the chat's project's recipes. */
  fewShot?: (conversationId: string) => Promise<FewShotExample[]>;
}

export type NativeSettings = Pick<AgentProfile, "instructions" | "toolGuidance" | "maxSteps" | "toolResultChars" | "reasoning">;

/** Tool results longer than `max` are cut before they go back to the model (fewer tokens). */
export function limitToolResults(messages: ChatMessage[], max: number): ChatMessage[] {
  return messages.map((m) =>
    m.role !== "tool"
      ? m
      : {
          ...m,
          parts: m.parts.map((p) =>
            p.type !== "tool_result"
              ? p
              : { ...p, content: p.content.map((c) => (c.type === "text" && c.text.length > max ? { ...c, text: `${c.text.slice(0, max)}\n… cut at ${max} of ${c.text.length} characters` } : c)) },
          ),
        },
  );
}

/**
 * The host drawing rule, when the run has tools that act on an open Revit, AutoCAD, SketchUp,
 * Archicad (the add-ins' servers and the catalogue's T3Lab bridges); "" otherwise.
 */
export function hostDrawingRule(specs: { name: string }[]): string {
  return specs.some((s) => isHostDrawingTool(s.name)) ? HOST_DRAWING_RULE : "";
}

/** The harness instructions go first, before the project's. */
export function withInstructions(messages: ChatMessage[], instructions: string): ChatMessage[] {
  if (!instructions.trim()) return messages;
  return [{ role: "system", parts: [{ type: "text", text: instructions }] }, ...messages];
}

export class NativeAgent implements AgentRuntime {
  readonly descriptor: AgentDescriptor = {
    id: NATIVE_AGENT_ID,
    name: "Assistant",
    kind: "native",
    description: "Runs in T3Lab Harness with the provider and model you pick, and uses the harness tools.",
    caps: { choosesModel: true, tools: true, images: true, reasoning: true },
    status: "ready",
  };
  private readonly maxSteps: number;
  private readonly settings: () => NativeSettings | undefined;
  private readonly fallback: FallbackStore | undefined;
  private readonly answerLanguage: () => string | undefined;
  private readonly pinnedModel: { accountId: string; model: string } | undefined;
  private readonly planner: AutoPlanner | undefined;
  private readonly ownPool: ModelPool | undefined;
  private readonly codeMode: () => boolean;
  private readonly frequentTools: (conversationId: string) => string[];
  private readonly localOnly: (conversationId: string) => boolean;
  private readonly slowFirstTokenMs: () => number;
  private readonly smallModel?: (accountId: string, model: string) => Promise<SmallModelProfile | undefined>;
  private readonly fewShot?: (conversationId: string) => Promise<FewShotExample[]>;

  constructor(
    private readonly providers: ProviderRegistry,
    private readonly tools: () => ToolSpec[],
    opts: NativeAgentOptions = {},
  ) {
    this.maxSteps = opts.maxSteps ?? 16;
    this.settings = opts.settings ?? (() => undefined);
    this.fallback = opts.fallback;
    this.answerLanguage = opts.answerLanguage ?? (() => undefined);
    this.pinnedModel = opts.fixedModel;
    this.planner = opts.planner;
    this.ownPool = opts.autoPool;
    this.codeMode = opts.codeMode ?? (() => true);
    this.frequentTools = opts.frequentTools ?? (() => []);
    this.localOnly = opts.localOnly ?? (() => false);
    this.slowFirstTokenMs = opts.slowFirstTokenMs ?? (() => 0);
    if (opts.smallModel) this.smallModel = opts.smallModel;
    if (opts.fewShot) this.fewShot = opts.fewShot;
  }

  async start(): Promise<AgentSession> {
    // The conversation lives in the event store, so a session holds nothing.
    return { prompt: (input, ctx) => this.turn(input, ctx), close: async () => {} };
  }

  private async turn(given: AgentPrompt, ctx: TurnContext): Promise<TurnOutcome> {
    // An agent preset always runs with its own model and reasoning level.
    const fixed = this.pinnedModel;
    let input: AgentPrompt = fixed ? { ...given, accountId: fixed.accountId, model: fixed.model, reasoning: undefined } : given;
    // The run's tool list (agent presets, wizard tests) when the Runner gives one.
    const specs = ctx.tools ? ctx.tools() : this.tools();
    const set = this.settings();
    // A delegated run gets the turns its parent had left (Hub, 5.4).
    const maxSteps = Math.min(set?.maxSteps ?? this.maxSteps, ctx.guards.limits.maxSteps ?? Infinity);
    // "Answer only from sources": its rules go first in the harness instructions.
    // "Agent answers in" (12.2) adds one line after them; the UI language does not change it.
    const answerIn = this.answerLanguage();
    // CLI mode: short plain answers, no visual blocks, tighter token savers (lean.ts).
    const lean = !!input.lean;
    // BIM UI blocks (P5): only when there are Revit or drawing results to show as a view, and not in CLI mode.
    const blocks = !lean && specs.some((s) => /^(revit|drawings)__/.test(s.name)) ? UI_BLOCKS_INSTRUCTIONS : "";
    // Revit / AutoCAD: draw in the open model or drawing, never through DXF/DWG/RVT files (owner rule).
    const hostRule = hostDrawingRule(specs);
    // Code Mode (codeMode.ts): CLI mode runs the tools from scripts, unless the setting or the IT
    // policy says no, the question is grounded (it must read its passages), or the tools are too few to save anything.
    const scriptable: CodeTool[] = specs.filter((s) => !NOT_FROM_SCRIPTS.test(s.name)).map((s) => ({ spec: s, ...(ctx.toolRisk?.(s.name) ? { risk: ctx.toolRisk(s.name)! } : {}) }));
    const index = toolIndex(scriptable);
    const codeText = codeInstructions(index);
    let codeOn = lean && !input.grounded && scriptable.length > 0 && this.codeMode() && estimateToolSpecs(scriptable.map((t) => t.spec)) > estimateToolSpecs([...CODE_SPECS]) + Math.ceil(codeText.length / 4);
    const direct = specs.filter((s) => NOT_FROM_SCRIPTS.test(s.name));
    const instructionsFor = (code: boolean) => {
      // instructionsExtra: this run's own text (agent teams: the lead's roster, a member's role), after the agent's.
      // A small model's worked examples go after the fixed harness text, so the head of the prompt stays the same and a local runtime reuses its cache.
      const parts = [input.grounded ? GROUNDED_INSTRUCTIONS : "", set ? harnessText(set, specs.map((s) => s.name)) : "", blocks, hostRule, lean ? LEAN_INSTRUCTIONS : "", code ? codeText : "", input.instructionsExtra ?? "", answerIn ?? "", examples].filter((x) => x.trim());
      return parts.length ? parts.join("\n\n") : set?.instructions;
    };
    /** LM09: set once the model is known (a small local model). */
    let small: SmallModelProfile | undefined;
    let examples = "";
    let instructions = instructionsFor(codeOn);
    // Tools on demand (toolLoading.ts): with many tools, only the core set and the tools this chat
    // loaded are sent, with an index of the rest and harness__tools_load. Code Mode has its own index.
    let frequent: string[] = [];
    try {
      frequent = this.frequentTools(ctx.conversationId);
    } catch (err) {
      console.error(`[tools] could not read the project's frequent tools: ${err instanceof Error ? err.message : String(err)}`);
    }
    const planTools = (): ToolLoadPlan | undefined => (codeOn ? undefined : planToolLoading(specs, { used: loadedTools(ctx.history()), frequent, ...(small ? { maxTools: small.maxTools, query: input.text } : {}) }));
    let loadPlan = planTools();
    const withIndex = (text: string | undefined) => [text ?? "", loadPlan?.instructions ?? ""].filter((x) => x.trim()).join("\n\n");

    // Auto model: pick the cheapest pool model good enough for this message.
    const pool = fixed ? undefined : (given.autoPool ?? this.ownPool);
    const localOnly = this.localOnly(ctx.conversationId);
    let auto: AutoRun | undefined;
    if (pool) {
      if (!this.planner) return { finishReason: "error", failed: { code: "bad_request", message: "Auto model is not available in this Core. Pick a model.", retryable: false } };
      const raw = withInstructions(ctx.history(), withIndex(instructions));
      const sent = loadPlan?.offered ?? specs;
      // What cannot be summarised away: the instructions, the tool definitions and the new message.
      const lastUser = raw.map((m) => m.role as string).lastIndexOf("user");
      const keep = [...raw.filter((m) => m.role === "system"), ...(lastUser >= 0 ? [raw[lastUser]!] : [])];
      const plan = await this.planner.plan({ pool, ...(localOnly ? { localOnly: true } : {}), text: input.text, images: input.images?.length ?? 0, grounded: !!input.grounded, tools: specs, promptTokens: estimateRequest(raw, sent), mustKeepTokens: estimateRequest(keep, sent), ...(codeOn ? { code: true } : {}) });
      if ("error" in plan) return { finishReason: "error", failed: { code: "bad_request", message: plan.error, retryable: false } };
      auto = new AutoRun(plan, { uiBlocks: !!blocks, text: input.text, costOn: (c, tin, tout) => (c.local ? 0 : c.price ? costOf(c.price, tin, tout) : undefined) });
      const c = auto.current;
      input = { ...input, accountId: c.accountId, model: c.model };
      ctx.emit<ModelSwitchedPayload>({ type: "model.switched", from: { kind: "model", id: "auto", label: "Auto" }, causedBy: ctx.startedId, payload: { to: sideOf(c), reason: "pick", detail: plan.choice.why, tag: plan.choice.tag, escalation: 0 } });
    }

    const adapter = input.accountId ? this.providers.get(input.accountId) : undefined;
    const accountId = input.accountId!;
    if (!adapter || !input.model) return { finishReason: "error", failed: { code: "bad_request", message: "Pick a provider and a model.", retryable: false } };
    if (localOnly) {
      const a = this.providers.account(accountId);
      if (a && a.kind !== "mock" && !isLocalWhere(a.where)) return { finishReason: "error", failed: { code: "bad_request", message: LOCAL_ONLY_REFUSAL, retryable: false } };
    }
    // LM09: a small local model (not in Auto, which narrows tools its own way) gets fewer, leaner tools,
    // worked examples from the project's recipes and no Code Mode.
    if (!auto && this.smallModel) {
      small = await this.smallModel(accountId, input.model).catch(() => undefined);
      if (small) {
        codeOn = false;
        loadPlan = planTools();
        const offeredNames = (loadPlan?.offered ?? specs).map((s) => s.name);
        examples = this.fewShot ? fewShotText(await this.fewShot(ctx.conversationId).catch(() => []), offeredNames) : "";
        instructions = instructionsFor(false);
      }
    }
    let model: Actor = { kind: "model", id: `${input.accountId}:${input.model}`, label: input.model };
    let usage = { inputTokens: 0, outputTokens: 0 };
    let finishReason = "stop";
    let failed: RunFailedPayload | undefined;
    const effort = input.reasoning ?? (set && set.reasoning !== "off" ? set.reasoning : undefined);
    /** After a fallback, the rest of the turn stays on the account that answered (4.5). */
    let use: FallbackTarget = { accountId, model: input.model };
    /** The tools offered this model turn (Auto narrows them). */
    let offered = loadPlan?.offered ?? specs;
    const history = async () => {
      let h: ChatMessage[];
      if (ctx.context) {
        const toolIndex = loadPlan ? { text: loadPlan.instructions, loaded: loadPlan.loaded, indexed: loadPlan.indexed } : undefined;
        h = await ctx.context({ accountId: use.accountId, model: use.model, tools: offered, ...(instructions !== undefined ? { instructions } : {}), ...(toolIndex ? { toolIndex } : {}), ...(set ? { toolResultChars: set.toolResultChars } : {}) });
      } else {
        h = ctx.history();
        if (set) h = limitToolResults(h, set.toolResultChars);
        const text = withIndex(instructions);
        if (text) h = withInstructions(h, text);
      }
      return h;
    };

    // Run guards (5.6). A guard calls ctx.guards.stop(), which aborts the request upstream.
    const g = ctx.guards;
    const lim = g.limits;
    let loops = new ToolLoopTracker();

    if (maxSteps <= 0) return { finishReason: "error", failed: { code: "max_steps", message: "No model turns were left for this delegated run.", retryable: true } };

    /**
     * Auto: moves the run to the next stronger pool model. The conversation stays (it is in the
     * store); a model with a smaller window gets older messages as a short summary. Respects the
     * cap, the run's budgets, the IT policy and the user's consent for local → cloud.
     */
    const escalate = async (reason: ModelSwitchReason, detail: string): Promise<boolean> => {
      if (!auto) return false;
      for (;;) {
        const to = auto.next();
        if (to === undefined) return false;
        const from = auto.current;
        const next = auto.plan.choice.ladder[to]!;
        const key = `${next.accountId}|${next.model}`;
        if (from.local && !next.local) {
          // Escalating off this PC is a cloud fallback: the IT policy and the user decide (4.5).
          if (this.fallback && !this.fallback.cloudAllowed) {
            auto.skip.add(key);
            continue;
          }
          const where = (id: string) => this.providers.account(id)?.where;
          if (fallbackNeedsConsent(where(from.accountId), where(next.accountId))) {
            const fs = { accountId: from.accountId, model: from.model, label: from.label, where: where(from.accountId) ?? "this-pc" };
            const ts = { accountId: next.accountId, model: next.model, label: next.label, where: where(next.accountId) ?? "cloud" };
            // Asked like a local → cloud fallback (4.5) where the Core asks (the Runner always does when it
            // has fallback; a "local only" project answers no there). Without a way to ask, the pool the user picked is the consent.
            const ok = ctx.consent ? await ctx.consent(fs, ts, "error", `Auto model: ${detail}`) : "chat";
            if (ok === "deny") {
              auto.skip.add(key);
              continue;
            }
          }
        }
        // The budgets: never switch into a request the run cannot pay for.
        const prompt = auto.lastPromptTokens;
        if (lim.budgetTokens && g.spent + prompt > lim.budgetTokens) {
          g.stop("budget", `Stopped: moving to ${next.label} (${detail}) would go over the run's budget of ${lim.budgetTokens} tokens (${g.spent} used).${lim.budgetNote ? ` ${lim.budgetNote}` : ""}`);
          return false;
        }
        const nextCost = next.price ? costOf(next.price, prompt, 0) : 0;
        if (lim.budgetCost && g.cost + nextCost > lim.budgetCost) {
          const cur = lim.prices?.currency ?? "USD";
          g.stop("budget", `Stopped: moving to ${next.label} (${detail}) would go over the run's cost budget of ${formatCost(lim.budgetCost, cur, "en-US")}.${lim.budgetNote ? ` ${lim.budgetNote}` : ""}`);
          return false;
        }
        auto.moveTo(to, reason);
        use = { accountId: next.accountId, model: next.model };
        model = { kind: "model", id: `${next.accountId}:${next.model}`, label: next.model };
        loops = new ToolLoopTracker();
        const sum = auto.prepare(await history(), next, false).summarised;
        const smaller = !!next.contextWindow && !!from.contextWindow && next.contextWindow < from.contextWindow;
        ctx.emit<ModelSwitchedPayload>({
          type: "model.switched", from: model, causedBy: ctx.startedId,
          payload: { from: sideOf(from), to: sideOf(next), reason, detail, tag: auto.tag, escalation: auto.escalations, ...(sum && smaller ? { summarised: sum } : {}) },
        });
        return true;
      }
    };

    /** Code Mode: failed scripts in this run (a weak model goes back to direct tools). */
    let codeFailures = 0;
    /** Runs one Code Mode script; its tool calls are nested under the harness__code_run call. */
    const codeRun = async (call: { id: string; args: unknown }, ev: { id: string }): Promise<Omit<ToolResultPayload, "callId" | "toolId" | "durationMs">> => {
      if (!codeOn) return { text: CODE_FALLBACK_NOTE, isError: true };
      const code = (call.args as { code?: unknown } | null)?.code;
      if (typeof code !== "string" || !code.trim()) return { text: "Give the script in `code`.", isError: true };
      let n = 0;
      let refusedWrite = false;
      const refs: DrawingRef[] = [];
      const r = await runScript(code, {
        toolIds: scriptable.map((t) => t.spec.name),
        signal: ctx.signal,
        onCall: async (toolId, args) => {
          if (NOT_FROM_SCRIPTS.test(toolId)) return { text: `${toolId} cannot be called from a script.${toolId.startsWith("hub__") ? " Call it directly." : ""}`, isError: true };
          const risk = ctx.toolRisk?.(toolId);
          // One refused write is enough: the script does not get to ask again and again in a loop.
          if (refusedWrite && risk !== "read") return { text: "Not run: an earlier change in this script was refused. Stop and tell the user.", isError: true, denied: true };
          const res = await ctx.runTool({ id: `${call.id}.${++n}`, name: toolId, args }, model, { parent: { eventId: ev.id, callId: call.id } });
          const denied = res.isError && REFUSED.test(res.text);
          if (denied && risk !== "read") refusedWrite = true;
          if (res.refs) refs.push(...res.refs.slice(0, Math.max(0, 100 - refs.length)));
          return { text: res.text, isError: res.isError, denied };
        },
      });
      const failed = !!r.report.error && r.report.limit !== "stopped";
      auto?.afterScript(failed);
      let text = formatScriptResult(r);
      if (failed && ++codeFailures >= CODE_LIMITS.failuresBeforeFallback) {
        codeOn = false;
        instructions = instructionsFor(false);
        text += `\n${CODE_FALLBACK_NOTE}`;
      }
      return { text, isError: !!r.report.error, script: r.report, ...(refs.length ? { refs } : {}) };
    };

    /** The harness's own tools (Auto, CLI mode, Code Mode): answered here, recorded like any tool call. */
    const harnessTool = async (call: { id: string; name: string; args: unknown }): Promise<void> => {
      const actor = HARNESS_ACTOR(call.name);
      const t0 = Date.now();
      const ev = ctx.emit<ToolCallPayload>({ type: "tool.call", from: model, to: actor, payload: { callId: call.id, toolId: call.name, server: "harness", name: call.name.replace(/^harness__/, ""), args: call.args, risk: "read" } });
      if (call.name === CODE_RUN_TOOL) {
        const out = await codeRun(call, ev);
        ctx.emit<ToolResultPayload>({ type: out.isError ? "tool.error" : "tool.result", from: actor, to: model, causedBy: ev.id, payload: { callId: call.id, toolId: call.name, durationMs: Date.now() - t0, ...out } });
        return;
      }
      let text: string;
      let isError = false;
      if (call.name === TOOLS_LOAD_TOOL) {
        // Loading only changes which definitions the next request sends; the tools' own checks stay.
        const r = resolveToolLoad(specs, call.args);
        text = r.text;
        isError = !r.loaded.length;
      } else if (call.name === CODE_SEARCH_TOOL) {
        const a = (call.args ?? {}) as { query?: unknown; server?: unknown; limit?: unknown };
        text = searchTools(scriptable, { ...(typeof a.query === "string" ? { query: a.query } : {}), ...(typeof a.server === "string" ? { server: a.server } : {}), ...(typeof a.limit === "number" ? { limit: a.limit } : {}) });
      } else if (call.name === MORE_TOOLS_TOOL) {
        if (auto) auto.expanded = true;
        else leanExpanded = true;
        text = "Every tool you may use is offered from your next turn.";
      } else {
        const a = (call.args ?? {}) as { callId?: unknown; offset?: unknown };
        const max = auto ? auto.plan.settings.savers.trimToolResultChars || 6000 : LEAN_READ_CHARS;
        text = typeof a.callId === "string" ? readResultPart(ctx.history(), a.callId, typeof a.offset === "number" && a.offset >= 0 ? Math.floor(a.offset) : 0, max) : "Give the callId of the result to read.";
      }
      ctx.emit<ToolResultPayload>({ type: isError ? "tool.error" : "tool.result", from: actor, to: model, causedBy: ev.id, payload: { callId: call.id, toolId: call.name, text, isError, durationMs: Date.now() - t0 } });
    };

    // Grounded: search the knowledge bases with the question before the first model turn. With
    // nothing above the score floors, answer "Not found in the sources." without a model call.
    if (input.grounded && !ctx.signal.aborted && specs.some((s) => s.name === KNOWLEDGE_SEARCH_TOOL)) {
      const call = { id: `ground_${ulid()}`, name: KNOWLEDGE_SEARCH_TOOL, args: { query: input.text.trim().slice(0, 500) } };
      ctx.emit<MessageCreatedPayload>({ type: "message.created", from: model, causedBy: ctx.startedId, payload: { messageId: `msg_${ulid()}`, role: "assistant", text: "", model: input.model, accountId, toolCalls: [call] } });
      const r = await ctx.runTool(call, model);
      if (ctx.signal.aborted) return this.finish(auto, ctx, { finishReason: "cancelled", ...usage }, input.text);
      if (!r.isError && r.knowledge && r.knowledge.citations.length === 0) {
        ctx.emit<MessageCreatedPayload>({ type: "message.created", from: model, causedBy: ctx.startedId, payload: { messageId: `msg_${ulid()}`, role: "assistant", text: notFoundAnswer(r.knowledge.queries), model: input.model, accountId } });
        return this.finish(auto, ctx, { finishReason: "not_found", ...usage }, input.text);
      }
    }

    /** A note for the next model after an answer in the wrong format (not stored). */
    let nudge: ChatMessage | undefined;
    /** CLI mode without Auto: a tool result was cut (the result reader is offered from then on), and how many old blocks the summary covers. */
    let leanCut = false;
    let leanDrop = 0;
    /** CLI mode without Auto: the model asked for every tool. */
    let leanExpanded = false;
    /** CLI mode: the tools of the message's kind ("other" keeps every tool), or undefined for all. */
    const leanTools = lean && LEAN_SAVERS.narrowTools ? narrowTools(specs, { tag: classifyTask(input.text, input.grounded ? { grounded: true } : {}), needsTools: true }) : undefined;

    for (let step = 0; step < maxSteps && !ctx.signal.aborted; step++) {
      g.step(maxSteps);
      const messageId = `msg_${ulid()}`;
      let text = "";
      let thought = "";
      let checkedText = 0;
      let checkedThought = 0;
      const reasoning: NonNullable<MessageCreatedPayload["reasoning"]> = [];
      const names = new Map<string, string>();
      const calls: NonNullable<MessageCreatedPayload["toolCalls"]> = [];
      // Tools on demand: what this chat has loaded so far (a harness__tools_load of the last turn included).
      loadPlan = planTools();
      if (loadPlan) offered = loadPlan.offered;
      let messages = await history();
      // Auto: cut long results and summarise old turns first, then offer the tools (the result reader only once something was cut).
      if (auto) {
        messages = auto.prepare(messages).messages;
        const read = auto.wasCut ? [READ_RESULT_SPEC] : [];
        offered = codeOn ? [...direct, ...CODE_SPECS, ...read] : loadPlan ? [...loadPlan.offered, ...read] : auto.tools(specs);
      } else if (lean) {
        // The same savers as Auto, tighter: cut long results (readable on demand), summarise old turns sooner.
        const trimmed = trimToolResults(messages, LEAN_SAVERS.trimToolResultChars);
        if (trimmed.savedChars > 0) leanCut = true;
        const c = compactMessages(trimmed.messages, { maxTokens: LEAN_SAVERS.compactAtTokens, keepRecent: LEAN_SAVERS.keepRecent, target: Math.floor(LEAN_SAVERS.compactAtTokens * 0.6), dropBlocks: leanDrop });
        leanDrop = c.dropBlocks;
        messages = c.messages;
        const base = codeOn ? [...direct, ...CODE_SPECS] : loadPlan ? loadPlan.offered : leanTools && !leanExpanded ? [...leanTools, MORE_TOOLS_SPEC] : specs;
        offered = leanCut && specs.length ? [...base, READ_RESULT_SPEC] : base;
      }
      if (nudge) {
        messages = [...messages, nudge];
        nudge = undefined;
      }
      if (ctx.signal.aborted) break;
      let stepStart = Date.now();
      // The idle guard starts when the request goes to the server, not while it waits in the queue.
      let idle = undefined as IdleTimer | undefined;
      let paused = false;
      let stepUsage = { in: 0, out: 0 };
      // LM08: a local model in Auto that sends nothing for too long is left for the next model.
      const slowMs = auto?.current.local && auto.next() !== undefined ? this.slowFirstTokenMs() : 0;
      const slowStop = new AbortController();
      let slowTimer: ReturnType<typeof setTimeout> | undefined;
      let tooSlow = false;

      // Through the account's queue (4.5): model.queued while it waits, then model.request and model.response with the numbers.
      const hooks = (t: FallbackTarget) => {
        const req = { requestId: `req_${ulid()}`, accountId: t.accountId, model: t.model, priority: ctx.priority };
        const server = this.providers.account(t.accountId)?.label ?? t.accountId;
        return {
          priority: ctx.priority,
          onQueued: (ahead: number) => {
            // Waiting in the queue does not count for the wall clock (5.6).
            if (!paused) {
              paused = true;
              g.waitStart();
            }
            ctx.emit<ModelQueuedPayload>({ type: "model.queued", from: model, causedBy: ctx.startedId, payload: { ...req, server, ahead } });
          },
          onWaitEnd: () => {
            if (paused) g.waitEnd();
            paused = false;
          },
          onGuard: (p: RamGuardPayload) => {
            // LM06: say why a local model was not loaded or was switched; later steps of the run go to the model it moved to.
            ctx.emit<RamGuardPayload>({ type: "model.ramguard", from: model, causedBy: ctx.startedId, payload: p });
            if (p.kind === "switched" && p.to && p.accountId === use.accountId) use = { ...use, model: p.to };
          },
          onRequest: (queuedMs: number) => {
            stepStart = Date.now();
            if (slowMs > 0) {
              if (slowTimer) clearTimeout(slowTimer);
              slowTimer = setTimeout(() => {
                tooSlow = true;
                slowStop.abort();
              }, slowMs);
            }
            idle?.stop();
            idle = g.idleTimer(lim.idleFirstMs, lim.idleNextMs, (ms) => g.stop("stream_idle", `Stopped: no data from the model for ${fmtDuration(ms)}.`));
            ctx.emit<ModelRequestPayload>({ type: "model.request", from: model, causedBy: ctx.startedId, payload: { ...req, queuedMs } });
          },
          onResponse: (n: Omit<ModelResponsePayload, "requestId" | "accountId" | "model" | "priority">) => {
            ctx.emit<ModelResponsePayload>({
              type: "model.response", from: model, causedBy: ctx.startedId,
              payload: { ...req, ...n },
              meta: { tokensIn: n.inputTokens, tokensOut: n.outputTokens, durationMs: n.durationMs },
            });
          },
        };
      };
      const request = {
        model: use.model,
        messages,
        signal: slowMs > 0 ? AbortSignal.any([ctx.signal, slowStop.signal]) : ctx.signal,
        ...(offered.length ? { tools: small ? offered.map(leanToolSpec) : offered, toolChoice: "auto" as const } : {}),
        ...(effort ? { reasoning: effort } : {}),
      };
      const onFallback = (p: ModelFallbackPayload) => void ctx.emit<ModelFallbackPayload>({ type: "model.fallback", from: model, causedBy: ctx.startedId, payload: p });
      let streamError: unknown;
      let failedEvent: StreamEvent | undefined;
      // A transient provider failure (rate limit, 5xx, dropped stream) before this step said
      // anything is sent again after a short wait; once output came, it fails as before. Auto
      // does not wait: it moves the request to the next model at once (escalate below).
      for (let attempt = 0; ; attempt++) {
        let produced = false;
        try {
          const stream = this.fallback
            ? chatWithFallback({
                registry: this.providers, store: this.fallback, primary: use, req: { ...request, model: use.model }, hooks,
                control: { consent: ctx.consent ?? (async () => "deny" as const), onFallback },
                onUse: (t) => (use = t),
              })
            : this.providers.chat(use.accountId, { ...request, model: use.model }, hooks(use));
          for await (const ev of untilAborted(stream, slowMs > 0 ? AbortSignal.any([ctx.signal, slowStop.signal]) : ctx.signal)) {
            idle?.kick();
            if (OUTPUT.has(ev.type)) produced = true;
            if (produced && slowTimer) {
              clearTimeout(slowTimer);
              slowTimer = undefined;
            }
            if (ev.type === "text_delta") {
              text += ev.text;
              ctx.emit({ type: "message.delta", from: model, payload: { messageId, text: ev.text } });
              if (lim.repeatOutput && text.length - checkedText >= REPEAT_CHECK_EVERY) {
                checkedText = text.length;
                const rep = repeatingTail(text);
                if (rep) {
                  text = text.slice(0, rep.keep); // keep one copy, so Continue does not feed the loop
                  g.stop("repeat_output", "Stopped: the model kept repeating the same text.");
                }
              }
            } else if (ev.type === "reasoning_delta") {
              thought += ev.text;
              ctx.emit({ type: "reasoning.delta", from: model, payload: { messageId, text: ev.text } });
              if (lim.repeatOutput && thought.length - checkedThought >= REPEAT_CHECK_EVERY) {
                checkedThought = thought.length;
                if (repeatingTail(thought)) g.stop("repeat_output", "Stopped: the model's reasoning kept repeating the same text.");
              }
              if (lim.noAnswerChars && !text && !names.size && thought.length > lim.noAnswerChars) {
                g.stop("no_answer", `Stopped: the model reasoned for ${thought.length} characters without an answer or a tool call.`);
              }
            } else if (ev.type === "reasoning_block") {
              reasoning.push({ text: ev.text, opaque: ev.opaque });
            } else if (ev.type === "tool_call_start") {
              names.set(ev.id, ev.name);
            } else if (ev.type === "tool_call_end") {
              calls.push({ id: ev.id, name: names.get(ev.id) ?? "", args: ev.args });
            } else if (ev.type === "usage") {
              usage = { inputTokens: ev.inputTokens, outputTokens: usage.outputTokens + ev.outputTokens };
              stepUsage = { in: stepUsage.in + ev.inputTokens, out: stepUsage.out + ev.outputTokens };
              g.spend(ev.inputTokens + ev.outputTokens);
              const price = lim.prices ? priceFor(lim.prices, use.accountId, use.model) : undefined;
              if (price) g.spendCost(costOf(price, ev.inputTokens, ev.outputTokens));
            } else if (ev.type === "finish") {
              finishReason = ev.reason;
            } else if (ev.type === "error") {
              failed = { code: ev.code, message: ev.message, retryable: ev.retryable };
              failedEvent = ev;
            }
            if (ctx.signal.aborted) break;
          }
        } catch (err) {
          // A stopped request may end with an abort error; anything else is a real failure.
          if (ctx.signal.aborted) {
            /* stopped */
          } else if (auto) streamError = err;
          else throw err;
        } finally {
          idle?.stop();
          if (slowTimer) clearTimeout(slowTimer);
          slowTimer = undefined;
        }
        if (tooSlow) break;
        const wait = !auto && failed && failedEvent && !produced && !ctx.signal.aborted && isTransientError(failedEvent) ? retryDelay(attempt, retryAfterOf(failedEvent)) : undefined;
        if (wait === undefined) break;
        console.warn(`[native] ${use.accountId}:${use.model} failed before any output (${failed!.code}); trying again in ${Math.round(wait / 1000)} s (${attempt + 1}/${RETRY_DELAYS_MS.length})`);
        // The wait does not count for the run's wall clock (like a queue wait).
        g.waitStart();
        try {
          await sleepUnlessAborted(wait * retryTiming.scale, ctx.signal);
        } finally {
          g.waitEnd();
        }
        if (ctx.signal.aborted) break;
        failed = undefined;
        failedEvent = undefined;
      }
      auto?.usage(stepUsage.in, stepUsage.out);

      if (text || reasoning.length || calls.length) {
        ctx.emit<MessageCreatedPayload>({
          type: "message.created",
          from: model,
          causedBy: ctx.startedId,
          payload: { messageId, role: "assistant", text, model: use.model, accountId: use.accountId, ...(reasoning.length ? { reasoning } : {}), ...(calls.length ? { toolCalls: calls } : {}) },
          meta: { tokensIn: usage.inputTokens, tokensOut: usage.outputTokens, durationMs: Date.now() - stepStart },
        });
      }
      // LM08: the local model was too slow to start; the next model of the pool answers (cloud: with consent).
      if (auto && tooSlow && !ctx.signal.aborted && !text && calls.length === 0) {
        const secs = Math.round(slowMs / 100) / 10;
        failed = undefined;
        streamError = undefined;
        if (await escalate("too_slow", `no answer from ${auto.current.label} after ${secs} s`)) continue;
        if (ctx.signal.aborted) break;
        failed = { code: "too_slow", message: `Stopped: ${auto.current.label} sent nothing for ${secs} s, and no other model of the Auto pool may answer. Load the model first (Settings → Local model), raise the time there, or allow a cloud model.`, retryable: true };
        break;
      }
      // Auto: a provider error or rate limit moves the request to a stronger model instead of failing.
      if (auto && !ctx.signal.aborted && (failed || streamError) && calls.length === 0) {
        const detail = failed ? `${failed.code}: ${failed.message}` : streamError instanceof Error ? streamError.message : String(streamError);
        if (await escalate("provider_error", detail.slice(0, 200))) {
          failed = undefined;
          continue;
        }
        if (streamError) throw streamError;
      }
      if (failed || ctx.signal.aborted) break;
      if (calls.length === 0) {
        // Auto: an answer in the wrong format (t3ui, JSON or the judge's format when asked) goes to a stronger model.
        if (auto) {
          auto.afterAnswer(text);
          const bad = auto.badOutput;
          if (bad && (await escalate("invalid_output", bad))) {
            nudge = { role: "user", parts: [{ type: "text", text: `The last answer was not valid: ${bad}. Answer again in the required format.` }] };
            continue;
          }
        }
        break;
      }

      if (lim.budgetCost && g.cost > lim.budgetCost) {
        const cur = lim.prices?.currency ?? "USD";
        g.stop("budget", `Stopped: the run cost about ${formatCost(g.cost, cur, "en-US")}, more than the budget of ${formatCost(lim.budgetCost, cur, "en-US")} (from your model prices).${lim.budgetNote ? ` ${lim.budgetNote}` : ""}`);
        break;
      }
      if (lim.budgetTokens && g.spent > lim.budgetTokens) {
        g.stop("budget", `Stopped: the run used ${g.spent} tokens, more than the budget of ${lim.budgetTokens}.${lim.budgetNote ? ` ${lim.budgetNote}` : ""}`);
        break;
      }

      // Run every tool call of this turn, then give all results back in one go.
      // While Auto can still move up, a repeated call moves the run to a stronger model instead of stopping it.
      const canMove = () => !!auto && auto.next() !== undefined;
      for (const call of calls) {
        if (isHarnessTool(call.name) && (auto || lean || call.name === TOOLS_LOAD_TOOL)) {
          // The same script again and again is a loop, as for any tool.
          const looped = call.name === CODE_RUN_TOOL && lim.toolLoop ? loops.before(call) : undefined;
          if (looped && !canMove()) {
            g.stop("tool_loop", looped);
            break;
          }
          await harnessTool(call);
          continue;
        }
        const looped = lim.toolLoop ? loops.before(call) : undefined;
        if (looped && !canMove()) {
          g.stop("tool_loop", looped);
          break;
        }
        const r = await ctx.runTool(call, model);
        auto?.afterCall(call, specs.find((s) => s.name === call.name), r);
        const again = lim.toolLoop ? loops.after(call, r.isError) : undefined;
        if (again && !canMove()) g.stop("tool_loop", again);
        if (ctx.signal.aborted) break;
      }
      if (ctx.signal.aborted) break;
      const why = auto?.endTurn();
      if (why) await escalate(why.reason, why.detail);
      if (ctx.signal.aborted) break;
      if (step === maxSteps - 1) {
        failed = { code: "max_steps", message: `Stopped after ${maxSteps} model turns. Ask again to continue.`, retryable: true };
      }
    }
    return this.finish(auto, ctx, { finishReason, ...usage, ...(failed ? { failed } : {}) }, input.text, use);
  }

  /** Tells Auto how the run ended (what real runs teach the router), then returns the outcome. */
  private finish(auto: AutoRun | undefined, ctx: TurnContext, out: TurnOutcome, text: string, use?: FallbackTarget): TurnOutcome {
    if (!this.planner) return out;
    const ok = !out.failed && !ctx.signal.aborted && out.finishReason !== "cancelled";
    try {
      if (auto) {
        // A provider outage, rate limit or dropped stream says nothing about the model: Auto does not learn from it.
        const report = auto.report(ctx.runId, ok);
        this.planner.record({ ...report, escalatedFrom: report.escalatedFrom.filter((e) => e.reason !== "provider_error" && e.reason !== "too_slow") });
      }
      else if (use) this.planner.record({ runId: ctx.runId, auto: false, tag: classifyTask(text), accountId: use.accountId, model: use.model, escalatedFrom: [], ok, tokensIn: out.inputTokens ?? 0, tokensOut: out.outputTokens ?? 0, saved: { tools: 0, trim: 0, compact: 0 } });
    } catch (err) {
      console.error(`[auto] could not record run ${ctx.runId}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return out;
  }
}
