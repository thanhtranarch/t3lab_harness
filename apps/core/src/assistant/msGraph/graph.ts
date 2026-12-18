/**
 * Microsoft Graph reads for the assistant's Outlook source (card BA13). GET only: this client has no
 * way to write, so nothing is ever written back to Outlook. Every request goes through
 * MicrosoftAuth.request (Settings → Network calls) with the delegated access token.
 *
 * Throttling: HTTP 429 and 503 (and 504) are retried after Graph's Retry-After (seconds or an HTTP
 * date), at most `maxRetries` times; 401 drops the access token and tries once more with a fresh one.
 */
import { MS_GRAPH_BASE, type RpcError } from "@t3lab/protocol";
import type { MicrosoftAuth } from "../../microsoft/auth.js";

export class GraphError extends Error {
  constructor(readonly code: RpcError["code"], message: string, readonly status?: number) {
    super(message);
  }
}

export interface GraphClientOptions {
  auth: MicrosoftAuth;
  /** https://graph.microsoft.com/v1.0; tests point it at a fake Graph. */
  base?: string;
  /** Waits before a retry (tests record the wait instead). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  maxRetries?: number;
  now?: () => number;
}

/** The longest wait for one Retry-After; a longer one ends this read (the next timer tick tries again). */
export const MAX_RETRY_AFTER_MS = 120_000;

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new GraphError("internal", "Stopped"));
    const t = setTimeout(resolve, ms);
    t.unref?.();
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(new GraphError("internal", "Stopped"))), { once: true });
  });

/** Retry-After as milliseconds: delta-seconds or an HTTP date; undefined when absent or unreadable. */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const s = value.trim();
  if (/^\d+$/.test(s)) return Number(s) * 1000;
  const at = Date.parse(s);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

export class GraphClient {
  readonly base: string;
  private readonly origin: string;
  constructor(private readonly o: GraphClientOptions) {
    this.base = (o.base ?? MS_GRAPH_BASE).replace(/\/+$/, "");
    this.origin = new URL(this.base).origin;
  }

  /** A path under the Graph base, or a nextLink / deltaLink Graph gave (only on Graph's own origin: the token goes nowhere else). */
  private url(pathOrUrl: string): string {
    if (/^https?:\/\//i.test(pathOrUrl)) {
      if (new URL(pathOrUrl).origin !== this.origin) throw new GraphError("bad_request", "A Graph link pointed to another host; it was not followed.");
      return pathOrUrl;
    }
    return `${this.base}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
  }

  async get<T>(pathOrUrl: string, purpose: string, init: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
    const url = this.url(pathOrUrl);
    const max = this.o.maxRetries ?? 3;
    const sleep = this.o.sleep ?? defaultSleep;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await this.o.auth.accessToken();
      const res = await this.o.auth.request("GET", url, purpose, { token, ...(init.headers ? { headers: init.headers } : {}), ...(init.signal ? { signal: init.signal } : {}) });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        this.o.auth.expire();
        continue;
      }
      if ((res.status === 429 || res.status === 503 || res.status === 504) && attempt < max) {
        const wait = retryAfterMs(res.headers.get("retry-after"), this.o.now?.() ?? Date.now()) ?? 2 ** attempt * 1000;
        if (wait > MAX_RETRY_AFTER_MS) throw new GraphError("internal", `Microsoft Graph asked to wait ${Math.round(wait / 1000)} s; the next check tries again.`, res.status);
        await sleep(wait, init.signal);
        continue;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      const why = body.error?.message ?? body.error?.code ?? `HTTP ${res.status}`;
      throw new GraphError(res.status === 401 ? "unauthorized" : res.status === 403 ? "forbidden" : res.status === 404 ? "not_found" : "internal", `Microsoft Graph refused the read: ${why.slice(0, 300)}`, res.status);
    }
  }
}
