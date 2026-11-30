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
  type ModelQueuedPayload,
  type ModelRequestPayload,
  type ModelResponsePayload,
  type RunFailedPayload,
  type ToolSpec,
  UI_BLOCKS_INSTRUCTIONS,
  costOf,
  formatCost,
  priceFor,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import { ToolLoopTracker, fmtDuration, repeatingTail, type IdleTimer } from "../orchestrator/guards.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { chatWithFallback, type FallbackStore } from "../providers/fallback.js";
import type { FallbackTarget, ModelFallbackPayload } from "@t3lab/protocol";
import type { AgentPrompt, AgentRuntime, AgentSession, TurnContext, TurnOutcome } from "./runtime.js";
import { GROUNDED_INSTRUCTIONS, KNOWLEDGE_SEARCH_TOOL, notFoundAnswer } from "./grounded.js";

/** Characters of new text between two repeat checks (the check is cheap, but not free). */
const REPEAT_CHECK_EVERY = 256;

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
}

export type NativeSettings = Pick<AgentProfile, "instructions" | "maxSteps" | "toolResultChars" | "reasoning">;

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
  }

  async start(): Promise<AgentSession> {
    // The conversation lives in the event store, so a session holds nothing.
    return { prompt: (input, ctx) => this.turn(input, ctx), close: async () => {} };
  }

  private async turn(given: AgentPrompt, ctx: TurnContext): Promise<TurnOutcome> {
    // An agent preset always runs with its own model and reasoning level.
    const fixed = this.pinnedModel;
    const input: AgentPrompt = fixed ? { ...given, accountId: fixed.accountId, model: fixed.model, reasoning: undefined } : given;
    const adapter = input.accountId ? this.providers.get(input.accountId) : undefined;
    const accountId = input.accountId!;
    if (!adapter || !input.model) return { finishReason: "error", failed: { code: "bad_request", message: "Pick a provider and a model.", retryable: false } };
    const model: Actor = { kind: "model", id: `${input.accountId}:${input.model}`, label: input.model };
    let usage = { inputTokens: 0, outputTokens: 0 };
    let finishReason = "stop";
    let failed: RunFailedPayload | undefined;
    // The run's tool list (agent presets, wizard tests) when the Runner gives one.
    const specs = ctx.tools ? ctx.tools() : this.tools();
    const set = this.settings();
    // A delegated run gets the turns its parent had left (Hub, 5.4).
    const maxSteps = Math.min(set?.maxSteps ?? this.maxSteps, ctx.guards.limits.maxSteps ?? Infinity);
    const effort = input.reasoning ?? (set && set.reasoning !== "off" ? set.reasoning : undefined);
    // "Answer only from sources": its rules go first in the harness instructions.
    // "Agent answers in" (12.2) adds one line after them; the UI language does not change it.
    const answerIn = this.answerLanguage();
    // BIM UI blocks (P5): only when there are Revit or drawing results to show as a view.
    const blocks = specs.some((s) => /^(revit|drawings)__/.test(s.name)) ? UI_BLOCKS_INSTRUCTIONS : "";
    const parts = [input.grounded ? GROUNDED_INSTRUCTIONS : "", set?.instructions ?? "", blocks, answerIn ?? ""].filter((x) => x.trim());
    const instructions = parts.length ? parts.join("\n\n") : set?.instructions;
    const history = async () => {
      if (ctx.context) {
        return ctx.context({ accountId: input.accountId!, model: input.model!, tools: specs, ...(instructions !== undefined ? { instructions } : {}), ...(set ? { toolResultChars: set.toolResultChars } : {}) });
      }
      let h = ctx.history();
      if (set) h = limitToolResults(h, set.toolResultChars);
      if (instructions) h = withInstructions(h, instructions);
      return h;
    };

    // Run guards (5.6). A guard calls ctx.guards.stop(), which aborts the request upstream.
    const g = ctx.guards;
    const lim = g.limits;
    const loops = new ToolLoopTracker();
    /** After a fallback, the rest of the turn stays on the account that answered (4.5). */
    let use: FallbackTarget = { accountId, model: input.model };

    if (maxSteps <= 0) return { finishReason: "error", failed: { code: "max_steps", message: "No model turns were left for this delegated run.", retryable: true } };

    // Grounded: search the knowledge bases with the question before the first model turn. With
    // nothing above the score floors, answer "Not found in the sources." without a model call.
    if (input.grounded && !ctx.signal.aborted && specs.some((s) => s.name === KNOWLEDGE_SEARCH_TOOL)) {
      const call = { id: `ground_${ulid()}`, name: KNOWLEDGE_SEARCH_TOOL, args: { query: input.text.trim().slice(0, 500) } };
      ctx.emit<MessageCreatedPayload>({ type: "message.created", from: model, causedBy: ctx.startedId, payload: { messageId: `msg_${ulid()}`, role: "assistant", text: "", model: input.model, accountId, toolCalls: [call] } });
      const r = await ctx.runTool(call, model);
      if (ctx.signal.aborted) return { finishReason: "cancelled", ...usage };
      if (!r.isError && r.knowledge && r.knowledge.citations.length === 0) {
        ctx.emit<MessageCreatedPayload>({ type: "message.created", from: model, causedBy: ctx.startedId, payload: { messageId: `msg_${ulid()}`, role: "assistant", text: notFoundAnswer(r.knowledge.queries), model: input.model, accountId } });
        return { finishReason: "not_found", ...usage };
      }
    }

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
      const messages = await history();
      if (ctx.signal.aborted) break;
      let stepStart = Date.now();
      // The idle guard starts when the request goes to the server, not while it waits in the queue.
      let idle = undefined as IdleTimer | undefined;
      let paused = false;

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
          onRequest: (queuedMs: number) => {
            stepStart = Date.now();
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
        signal: ctx.signal,
        ...(specs.length ? { tools: specs, toolChoice: "auto" as const } : {}),
        ...(effort ? { reasoning: effort } : {}),
      };
      const onFallback = (p: ModelFallbackPayload) => void ctx.emit<ModelFallbackPayload>({ type: "model.fallback", from: model, causedBy: ctx.startedId, payload: p });
      const stream = this.fallback
        ? chatWithFallback({
            registry: this.providers, store: this.fallback, primary: use, req: request, hooks,
            control: { consent: ctx.consent ?? (async () => "deny" as const), onFallback },
            onUse: (t) => (use = t),
          })
        : this.providers.chat(use.accountId, request, hooks(use));
      try {
        for await (const ev of untilAborted(stream, ctx.signal)) {
          idle?.kick();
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
            g.spend(ev.inputTokens + ev.outputTokens);
            const price = lim.prices ? priceFor(lim.prices, use.accountId, use.model) : undefined;
            if (price) g.spendCost(costOf(price, ev.inputTokens, ev.outputTokens));
          } else if (ev.type === "finish") {
            finishReason = ev.reason;
          } else if (ev.type === "error") {
            failed = { code: ev.code, message: ev.message, retryable: ev.retryable };
          }
          if (ctx.signal.aborted) break;
        }
      } catch (err) {
        // A stopped request may end with an abort error; anything else is a real failure.
        if (!ctx.signal.aborted) throw err;
      } finally {
        idle?.stop();
      }

      if (text || reasoning.length || calls.length) {
        ctx.emit<MessageCreatedPayload>({
          type: "message.created",
          from: model,
          causedBy: ctx.startedId,
          payload: { messageId, role: "assistant", text, model: use.model, accountId: use.accountId, ...(reasoning.length ? { reasoning } : {}), ...(calls.length ? { toolCalls: calls } : {}) },
          meta: { tokensIn: usage.inputTokens, tokensOut: usage.outputTokens, durationMs: Date.now() - stepStart },
        });
      }
      if (failed || ctx.signal.aborted || calls.length === 0) break;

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
      for (const call of calls) {
        const looped = lim.toolLoop ? loops.before(call) : undefined;
        if (looped) {
          g.stop("tool_loop", looped);
          break;
        }
        const r = await ctx.runTool(call, model);
        const again = lim.toolLoop ? loops.after(call, r.isError) : undefined;
        if (again) g.stop("tool_loop", again);
        if (ctx.signal.aborted) break;
      }
      if (ctx.signal.aborted) break;
      if (step === maxSteps - 1) {
        failed = { code: "max_steps", message: `Stopped after ${maxSteps} model turns. Ask again to continue.`, retryable: true };
      }
    }
    return { finishReason, ...usage, ...(failed ? { failed } : {}) };
  }
}
