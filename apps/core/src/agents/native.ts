/**
 * The native agent: the tool loop that runs in the Core with the provider and model
 * the user picks (section 4.2: adapters stream tool calls, the agent runs them).
 * model turn -> tool calls (with permission checks) -> results back to the model -> ...
 */
import { NATIVE_AGENT_ID, type Actor, type AgentDescriptor, type AgentProfile, type ChatMessage, type MessageCreatedPayload, type RunFailedPayload, type ToolSpec } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { ProviderRegistry } from "../providers/registry.js";
import type { AgentPrompt, AgentRuntime, AgentSession, TurnContext, TurnOutcome } from "./runtime.js";

export interface NativeAgentOptions {
  /** Model turns per run before stopping, so a tool loop cannot run forever. */
  maxSteps?: number;
  /** The active profile (self-improvement); read at every turn, so an applied change works at once. */
  settings?: () => NativeSettings | undefined;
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

  constructor(
    private readonly providers: ProviderRegistry,
    private readonly tools: () => ToolSpec[],
    opts: NativeAgentOptions = {},
  ) {
    this.maxSteps = opts.maxSteps ?? 16;
    this.settings = opts.settings ?? (() => undefined);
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
    const set = this.settings();
    const maxSteps = set?.maxSteps ?? this.maxSteps;
    const effort = input.reasoning ?? (set && set.reasoning !== "off" ? set.reasoning : undefined);
    const history = () => {
      let h = ctx.history();
      if (set) h = withInstructions(limitToolResults(h, set.toolResultChars), set.instructions);
      return h;
    };

    for (let step = 0; step < maxSteps && !ctx.signal.aborted; step++) {
      const messageId = `msg_${ulid()}`;
      let text = "";
      const reasoning: NonNullable<MessageCreatedPayload["reasoning"]> = [];
      const names = new Map<string, string>();
      const calls: NonNullable<MessageCreatedPayload["toolCalls"]> = [];
      const stepStart = Date.now();

      const stream = adapter.chat({
        model: input.model,
        messages: history(),
        signal: ctx.signal,
        ...(specs.length ? { tools: specs, toolChoice: "auto" as const } : {}),
        ...(effort ? { reasoning: effort } : {}),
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
      if (step === maxSteps - 1) {
        failed = { code: "max_steps", message: `Stopped after ${maxSteps} model turns. Ask again to continue.`, retryable: true };
      }
    }
    return { finishReason, ...usage, ...(failed ? { failed } : {}) };
  }
}
