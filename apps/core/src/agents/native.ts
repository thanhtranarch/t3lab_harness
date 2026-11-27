/**
 * The native agent: the tool loop that runs in the Core with the provider and model
 * the user picks (section 4.2: adapters stream tool calls, the agent runs them).
 * model turn -> tool calls (with permission checks) -> results back to the model -> ...
 */
import { NATIVE_AGENT_ID, type Actor, type AgentDescriptor, type MessageCreatedPayload, type RunFailedPayload, type ToolSpec } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { ProviderRegistry } from "../providers/registry.js";
import type { AgentPrompt, AgentRuntime, AgentSession, TurnContext, TurnOutcome } from "./runtime.js";

export interface NativeAgentOptions {
  /** Model turns per run before stopping, so a tool loop cannot run forever. */
  maxSteps?: number;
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

  constructor(
    private readonly providers: ProviderRegistry,
    private readonly tools: () => ToolSpec[],
    opts: NativeAgentOptions = {},
  ) {
    this.maxSteps = opts.maxSteps ?? 16;
  }

  async start(): Promise<AgentSession> {
    // The conversation lives in the event store, so a session holds nothing.
    return { prompt: (input, ctx) => this.turn(input, ctx), close: async () => {} };
  }

  private async turn(input: AgentPrompt, ctx: TurnContext): Promise<TurnOutcome> {
    const adapter = input.accountId ? this.providers.get(input.accountId) : undefined;
    if (!adapter || !input.model) return { finishReason: "error", failed: { code: "bad_request", message: "Pick a provider and a model.", retryable: false } };
    const model: Actor = { kind: "model", id: `${input.accountId}:${input.model}`, label: input.model };
    let usage = { inputTokens: 0, outputTokens: 0 };
    let finishReason = "stop";
    let failed: RunFailedPayload | undefined;
    const specs = this.tools();

    for (let step = 0; step < this.maxSteps && !ctx.signal.aborted; step++) {
      const messageId = `msg_${ulid()}`;
      let text = "";
      const reasoning: NonNullable<MessageCreatedPayload["reasoning"]> = [];
      const names = new Map<string, string>();
      const calls: NonNullable<MessageCreatedPayload["toolCalls"]> = [];
      const stepStart = Date.now();

      const stream = adapter.chat({
        model: input.model,
        messages: ctx.history(),
        signal: ctx.signal,
        ...(specs.length ? { tools: specs, toolChoice: "auto" as const } : {}),
        ...(input.reasoning ? { reasoning: input.reasoning } : {}),
      });
      for await (const ev of stream) {
        if (ev.type === "text_delta") {
          text += ev.text;
          ctx.emit({ type: "message.delta", from: model, payload: { messageId, text: ev.text } });
        } else if (ev.type === "reasoning_delta") {
          ctx.emit({ type: "reasoning.delta", from: model, payload: { messageId, text: ev.text } });
        } else if (ev.type === "reasoning_block") {
          reasoning.push({ text: ev.text, opaque: ev.opaque });
        } else if (ev.type === "tool_call_start") {
          names.set(ev.id, ev.name);
        } else if (ev.type === "tool_call_end") {
          calls.push({ id: ev.id, name: names.get(ev.id) ?? "", args: ev.args });
        } else if (ev.type === "usage") {
          usage = { inputTokens: ev.inputTokens, outputTokens: usage.outputTokens + ev.outputTokens };
        } else if (ev.type === "finish") {
          finishReason = ev.reason;
        } else if (ev.type === "error") {
          failed = { code: ev.code, message: ev.message, retryable: ev.retryable };
        }
      }

      if (text || reasoning.length || calls.length) {
        ctx.emit<MessageCreatedPayload>({
          type: "message.created",
          from: model,
          causedBy: ctx.startedId,
          payload: { messageId, role: "assistant", text, model: input.model, accountId: input.accountId!, ...(reasoning.length ? { reasoning } : {}), ...(calls.length ? { toolCalls: calls } : {}) },
          meta: { tokensIn: usage.inputTokens, tokensOut: usage.outputTokens, durationMs: Date.now() - stepStart },
        });
      }
      if (failed || ctx.signal.aborted || calls.length === 0) break;

      // Run every tool call of this turn, then give all results back in one go.
      for (const call of calls) await ctx.runTool(call, model);
      if (step === this.maxSteps - 1) {
        failed = { code: "max_steps", message: `Stopped after ${this.maxSteps} model turns. Ask again to continue.`, retryable: true };
      }
    }
    return { finishReason, ...usage, ...(failed ? { failed } : {}) };
  }
}
