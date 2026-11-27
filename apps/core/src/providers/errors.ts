import type { StreamEvent } from "@t3lab/protocol";

export const errorEvent = (code: string, message: string, retryable: boolean): StreamEvent => ({ type: "error", code, message, retryable });

export function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "APIUserAbortError");
}
