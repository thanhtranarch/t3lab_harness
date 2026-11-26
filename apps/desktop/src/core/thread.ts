import type { BusEvent, MessageCreatedPayload, RunFailedPayload, RunFinishedPayload, RunStartedPayload } from "@t3lab/protocol";

export interface ThreadMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  reasoning: string;
  model?: string;
  streaming: boolean;
  tokensIn?: number;
  tokensOut?: number;
  durationMs?: number;
}

export interface ThreadState {
  messages: ThreadMessage[];
  /** Run in progress, if any. */
  activeRun?: { runId: string; model: string; messageId?: string };
  lastError?: RunFailedPayload;
  lastUsage?: { inputTokens: number; outputTokens: number };
}

export const emptyThread: ThreadState = { messages: [] };

/** Folds bus events into what the chat view shows. Pure, so it is easy to test. */
export function reduceThread(state: ThreadState, e: BusEvent): ThreadState {
  switch (e.type) {
    case "message.created": {
      const p = e.payload as MessageCreatedPayload;
      const msg: ThreadMessage = {
        id: p.messageId, role: p.role, text: p.text, reasoning: (p.reasoning ?? []).map((r) => r.text).join("\n\n"), streaming: false,
        ...(p.model ? { model: p.model } : {}),
        ...(e.meta?.tokensIn !== undefined ? { tokensIn: e.meta.tokensIn } : {}),
        ...(e.meta?.tokensOut !== undefined ? { tokensOut: e.meta.tokensOut } : {}),
        ...(typeof e.meta?.durationMs === "number" ? { durationMs: e.meta.durationMs } : {}),
      };
      const i = state.messages.findIndex((m) => m.id === p.messageId);
      const messages = i === -1 ? [...state.messages, msg] : state.messages.map((m, j) => (j === i ? { ...msg, reasoning: msg.reasoning || m.reasoning } : m));
      return { ...state, messages };
    }
    case "message.delta":
    case "reasoning.delta": {
      const { messageId, text } = e.payload as { messageId: string; text: string };
      const field = e.type === "message.delta" ? "text" : "reasoning";
      const i = state.messages.findIndex((m) => m.id === messageId);
      if (i === -1) {
        const fresh: ThreadMessage = { id: messageId, role: "assistant", text: "", reasoning: "", streaming: true, ...(state.activeRun ? { model: state.activeRun.model } : {}) };
        fresh[field] = text;
        return { ...state, messages: [...state.messages, fresh], ...(state.activeRun ? { activeRun: { ...state.activeRun, messageId } } : {}) };
      }
      return { ...state, messages: state.messages.map((m, j) => (j === i ? { ...m, [field]: m[field] + text } : m)) };
    }
    case "run.started": {
      const p = e.payload as RunStartedPayload;
      const { lastError: _drop, ...rest } = state;
      return { ...rest, activeRun: { runId: e.runId ?? "", model: p.model } };
    }
    case "run.finished":
    case "run.failed":
    case "run.cancelled": {
      const { activeRun: _a, ...rest } = state;
      const next: ThreadState = { ...rest, messages: state.messages.map((m) => (m.streaming ? { ...m, streaming: false } : m)) };
      if (e.type === "run.failed") next.lastError = e.payload as RunFailedPayload;
      if (e.type === "run.finished") {
        const p = e.payload as RunFinishedPayload;
        next.lastUsage = { inputTokens: p.inputTokens ?? 0, outputTokens: p.outputTokens ?? 0 };
      }
      return next;
    }
    default:
      return state;
  }
}
