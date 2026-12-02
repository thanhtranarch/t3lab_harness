import type { StreamEvent } from "@t3lab/protocol";

export const errorEvent = (code: string, message: string, retryable: boolean): StreamEvent => ({ type: "error", code, message, retryable });

export function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "APIUserAbortError");
}

/**
 * How long the provider asked us to wait, from `retry-after-ms` or `Retry-After` (seconds or an
 * HTTP date). Undefined when it did not say.
 */
export function retryAfterMs(headers: { get(name: string): string | null } | undefined | null, now = Date.now()): number | undefined {
  if (!headers) return undefined;
  const ms = Number(headers.get("retry-after-ms"));
  if (Number.isFinite(ms) && ms > 0) return ms;
  const raw = headers.get("retry-after")?.trim();
  if (!raw) return undefined;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return secs >= 0 ? secs * 1000 : undefined;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/** An error event that carries the provider's Retry-After (read back with retryAfterOf). */
export function withRetryAfter(ev: StreamEvent, ms: number | undefined): StreamEvent {
  return ms === undefined || ev.type !== "error" ? ev : Object.assign(ev, { retryAfterMs: ms });
}

export function retryAfterOf(ev: StreamEvent): number | undefined {
  const v = (ev as { retryAfterMs?: unknown }).retryAfterMs;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
}

/**
 * A failure worth sending again unchanged: rate limits, server errors, a dropped connection or a
 * stream cut short. Not a malformed answer of the model, and not a queue that was waited out.
 */
export function isTransientError(ev: StreamEvent): boolean {
  return ev.type === "error" && ev.retryable && !/^(invalid_|queue_timeout$|max_steps$|fallback_)/.test(ev.code);
}

/**
 * The output limit a 400 names when max_tokens was too high. Anthropic and Vertex say
 * "max_tokens: 64000 > 8192, which is the maximum allowed…"; Bedrock says "…exceeds the model
 * limit of 8192". When the request did not fit the window ("input length and `max_tokens` exceed
 * context limit: 190000 + 32000 > 200000") the room left is returned as `room` (this request only).
 * `mentioned`: the message is about the output limit, even if no number could be read.
 */
export function outputLimitError(message: string): { limit?: number; room?: number; mentioned: boolean } | undefined {
  const fit = /context limit:\s*(\d+)\s*\+\s*(\d+)\s*>\s*(\d+)/i.exec(message);
  if (fit) return { room: Number(fit[3]) - Number(fit[1]), mentioned: true };
  const anth = /max_tokens:\s*\d+\s*>\s*(\d+)/i.exec(message);
  if (anth) return { limit: Number(anth[1]), mentioned: true };
  const limitOf = /(?:max(?:imum)?[ _-]?tokens?|output tokens?)[^.]*?(?:model limit of|maximum of|limit of|at most|<=?)\s*(\d+)/i.exec(message);
  if (limitOf) return { limit: Number(limitOf[1]), mentioned: true };
  if (/max[ _-]?tokens|maxTokens|output tokens/i.test(message)) return { mentioned: true };
  return undefined;
}

/** Output tokens to ask for when the model list does not say (Bedrock, Vertex): a provider default, lowered per model when the API names a smaller limit. */
export const DEFAULT_CLOUD_MAX_OUTPUT = 32_000;
/** The old fixed value: every Claude model takes it. Used when a 400 is about the output limit but names no number. */
export const SAFE_MAX_OUTPUT = 4_096;

/** The smallest room worth a retry when a request did not fit the window. */
const MIN_ROOM = 1_024;

/**
 * The next max_tokens after a 400 about the output limit, or undefined when a retry would not
 * help. Remembers a model's limit in `limits` (learned at run time, never a table of model ids).
 */
export function nextOutputLimit(message: string, sent: number, model: string, limits: Map<string, number>): { maxTokens: number; learned: boolean } | undefined {
  const e = outputLimitError(message);
  if (!e) return undefined;
  if (e.room !== undefined) {
    const room = e.room - 256;
    return room >= MIN_ROOM && room < sent ? { maxTokens: room, learned: false } : undefined;
  }
  const limit = e.limit ?? SAFE_MAX_OUTPUT;
  if (limit <= 0 || limit >= sent) return undefined;
  limits.set(model, limit);
  return { maxTokens: limit, learned: true };
}
