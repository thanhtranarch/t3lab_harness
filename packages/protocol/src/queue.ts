/**
 * Inference queue (docs/architecture.md 4.5): local model servers take turns, so chats,
 * agents and background jobs do not overload one GPU. Shared by the Core and the UI.
 */
import { z } from "zod";

/** Who is asking. Higher first: interactive chat, then agent sub-tasks, then background jobs. */
export type InferencePriority = "chat" | "agent" | "background";

export const PRIORITY_ORDER: Record<InferencePriority, number> = { chat: 0, agent: 1, background: 2 };

export const PRIORITY_LABEL: Record<InferencePriority, string> = { chat: "Chat", agent: "Agent", background: "Background" };

export const DEFAULT_MAX_CONCURRENT = 1;
export const MAX_CONCURRENT_LIMIT = 16;

export const QueueSetSchema = z.object({
  accountId: z.string().min(1).max(200),
  maxConcurrent: z.number().int().min(1).max(MAX_CONCURRENT_LIMIT),
});

/** One local account's queue, for Connections → AI services → Providers. */
export interface QueueInfo {
  accountId: string;
  maxConcurrent: number;
  running: number;
  waiting: number;
}

/** model.queued: the request waits for a free slot. Sent again each time the place in line changes. */
export interface ModelQueuedPayload {
  requestId: string;
  accountId: string;
  model: string;
  /** The account label, for "Waiting for <server>". */
  server: string;
  priority: InferencePriority;
  /** Requests ahead of this one: the running ones and those waiting before it. */
  ahead: number;
}

/** model.request: the request goes to the server. Never the prompt text. */
export interface ModelRequestPayload {
  requestId: string;
  accountId: string;
  model: string;
  priority: InferencePriority;
  /** Time spent in the queue (0 when it did not wait or the account has no queue). */
  queuedMs: number;
}

/** model.response: numbers of one request. Never the text. */
export interface ModelResponsePayload {
  requestId: string;
  accountId: string;
  model: string;
  priority: InferencePriority;
  queuedMs: number;
  /** From sending the request to the first text, reasoning or tool call. Null when none came. */
  ttftMs: number | null;
  /** From sending the request to its end (queue time not included). */
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  /** Output tokens per second after the first token. Null when it cannot be measured. */
  tokensPerSec: number | null;
  /** "stop", "tool_calls", ..., "error" or "cancelled". */
  finishReason: string;
}

/** Output tokens per second after the first token; null for too little data. */
export function tokensPerSecond(outputTokens: number, ttftMs: number | null, durationMs: number): number | null {
  if (ttftMs === null || outputTokens <= 0) return null;
  const genMs = durationMs - ttftMs;
  if (genMs < 1) return null;
  return Math.round((outputTokens / genMs) * 10_000) / 10;
}
