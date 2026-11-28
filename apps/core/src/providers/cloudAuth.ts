import { errorEvent, isAbort } from "./errors.js";

export class CloudHttpError extends Error {
  constructor(readonly status: number, operation: string) {
    super(`${operation} failed (HTTP ${status}).`);
  }
}

export async function cloudJson<T>(fetcher: typeof fetch, url: string, init: RequestInit, operation: string): Promise<T> {
  const response = await fetcher(url, { ...init, redirect: "error", signal: init.signal ?? AbortSignal.timeout(15_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new CloudHttpError(response.status, operation);
  }
  return await response.json() as T;
}

export function accessToken(exchange: (signal?: AbortSignal) => Promise<{ access_token: string; expires_in: number }>) {
  let cached: { token: string; expires: number } | undefined;
  return async (signal?: AbortSignal): Promise<string> => {
    signal?.throwIfAborted();
    if (cached && cached.expires - 60_000 > Date.now()) return cached.token;
    const result = await exchange(signal);
    if (!result.access_token || !Number.isFinite(Number(result.expires_in))) throw new Error("The token endpoint returned an invalid response.");
    cached = { token: result.access_token, expires: Date.now() + Number(result.expires_in) * 1000 };
    return cached.token;
  };
}

export function cloudError(err: unknown, signal?: AbortSignal) {
  if (signal?.aborted || isAbort(err)) return { type: "finish", reason: "error" } as const;
  if (err instanceof CloudHttpError) return errorEvent(`http_${err.status}`, err.message, err.status === 429 || err.status >= 500);
  return errorEvent("cloud_provider", err instanceof Error ? err.message : String(err), false);
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export function form(body: Record<string, string>, signal?: AbortSignal): RequestInit {
  return { method: "POST", body: new URLSearchParams(body), ...(signal ? { signal } : {}) };
}
