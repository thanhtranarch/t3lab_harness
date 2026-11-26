import type { Actor, ChatMessage, MessageCreatedPayload, ReasoningLevel, RunFailedPayload, RunFinishedPayload, RunStartedPayload } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { ProviderRegistry } from "../providers/registry.js";

export interface SendInput {
  conversationId: string;
  accountId: string;
  model: string;
  text: string;
  reasoning?: ReasoningLevel;
}

const USER: Actor = { kind: "user", id: "user", label: "You" };

/**
 * Runs one chat turn: user message -> model stream -> assistant message.
 * Tool calls, permissions and multi-agent runs plug in here in later steps.
 */
export class Runner {
  private readonly active = new Map<string, AbortController>();

  constructor(private readonly store: Store, private readonly bus: EventBus, private readonly providers: ProviderRegistry) {}

  /** Rebuilds the chat history from stored message events. */
  history(conversationId: string): ChatMessage[] {
    return this.store.events(conversationId, 0, ["message.created"]).map((e) => {
      const p = e.payload as MessageCreatedPayload;
      const parts: ChatMessage["parts"] = [];
      for (const r of p.reasoning ?? []) parts.push({ type: "reasoning", text: r.text, opaque: r.opaque });
      if (p.text) parts.push({ type: "text", text: p.text });
      return { role: p.role, parts };
    });
  }

  /** Starts a run and returns at once; progress arrives as bus events. */
  send(input: SendInput): { runId: string; messageId: string; done: Promise<void> } {
    const adapter = this.providers.get(input.accountId);
    if (!adapter) throw new Error(`Unknown provider account: ${input.accountId}`);
    const conv = this.store.getConversation(input.conversationId);
    if (!conv) throw new Error(`Unknown conversation: ${input.conversationId}`);

    const runId = `run_${ulid()}`;
    const messageId = `msg_${ulid()}`;
    const model: Actor = { kind: "model", id: `${input.accountId}:${input.model}`, label: input.model };
    const base = { conversationId: input.conversationId, runId };

    // First message names the conversation, like Claude.ai does.
    if (conv.title === "New chat") this.store.renameConversation(conv.id, input.text.slice(0, 60).replace(/\s+/g, " ").trim());

    this.bus.publish<MessageCreatedPayload>({ ...base, type: "message.created", from: USER, payload: { messageId: `msg_${ulid()}`, role: "user", text: input.text } });
    const started = this.bus.publish<RunStartedPayload>({ ...base, type: "run.started", from: USER, to: model, payload: { accountId: input.accountId, model: input.model } });

    const ac = new AbortController();
    this.active.set(runId, ac);
    const t0 = Date.now();

    const done = (async () => {
      let text = "";
      const reasoning: NonNullable<MessageCreatedPayload["reasoning"]> = [];
      let usage = { inputTokens: 0, outputTokens: 0 };
      let finishReason = "stop";
      let failed: RunFailedPayload | undefined;
      try {
        const stream = adapter.chat({ model: input.model, messages: this.history(input.conversationId), signal: ac.signal, ...(input.reasoning ? { reasoning: input.reasoning } : {}) });
        for await (const ev of stream) {
          if (ev.type === "text_delta") {
            text += ev.text;
            this.bus.publish({ ...base, type: "message.delta", from: model, payload: { messageId, text: ev.text } });
          } else if (ev.type === "reasoning_delta") {
            this.bus.publish({ ...base, type: "reasoning.delta", from: model, payload: { messageId, text: ev.text } });
          } else if (ev.type === "reasoning_block") {
            reasoning.push({ text: ev.text, opaque: ev.opaque });
          } else if (ev.type === "usage") {
            usage = { inputTokens: ev.inputTokens, outputTokens: ev.outputTokens };
          } else if (ev.type === "finish") {
            finishReason = ev.reason;
          } else if (ev.type === "error") {
            failed = { code: ev.code, message: ev.message, retryable: ev.retryable };
          }
        }
      } catch (err) {
        failed = { code: "internal", message: err instanceof Error ? err.message : String(err), retryable: false };
      } finally {
        this.active.delete(runId);
      }

      if (text || reasoning.length) {
        this.bus.publish<MessageCreatedPayload>({
          ...base, type: "message.created", from: model, causedBy: started.id,
          payload: { messageId, role: "assistant", text, model: input.model, accountId: input.accountId, ...(reasoning.length ? { reasoning } : {}) },
          meta: { tokensIn: usage.inputTokens, tokensOut: usage.outputTokens, durationMs: Date.now() - t0 },
        });
      }
      if (ac.signal.aborted) {
        this.bus.publish({ ...base, type: "run.cancelled", from: USER, causedBy: started.id, payload: {} });
      } else if (failed) {
        this.bus.publish<RunFailedPayload>({ ...base, type: "run.failed", from: model, causedBy: started.id, payload: failed });
      } else {
        this.bus.publish<RunFinishedPayload>({ ...base, type: "run.finished", from: model, causedBy: started.id, payload: { finishReason, ...usage }, meta: { durationMs: Date.now() - t0 } });
      }
    })();

    return { runId, messageId, done };
  }

  cancel(runId: string): boolean {
    const ac = this.active.get(runId);
    if (!ac) return false;
    ac.abort();
    return true;
  }
}
