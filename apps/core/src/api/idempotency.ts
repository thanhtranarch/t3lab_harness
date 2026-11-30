/**
 * Idempotency keys (docs/review-opencode-harnessrouter.md P3). One cache per Core, shared by
 * every connection, so a phone that reconnects and resends "Apply" gets the first result and
 * the change set is not applied twice. A request still in flight is shared, not started again.
 * A failed request is forgotten, so the client may retry it with the same key.
 */
export const IDEMPOTENCY_TTL_MS = 10 * 60_000;
export const IDEMPOTENCY_MAX = 1000;

interface Entry {
  result: Promise<unknown>;
  at: number;
  /** The request it answered, so the same key with different params is refused. */
  fingerprint: string;
}

export class IdempotencyConflict extends Error {}

export class IdempotencyCache {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now, private readonly ttlMs = IDEMPOTENCY_TTL_MS, private readonly max = IDEMPOTENCY_MAX) {}

  get size(): number {
    return this.entries.size;
  }

  /**
   * Runs `fn` once per (scope, method, key). `scope` keeps callers apart (the desktop app,
   * one paired device, the CLI), so one caller cannot read another's result by its key.
   */
  run<T>(scope: string, method: string, key: string, params: unknown, fn: () => Promise<T>): Promise<T> {
    this.prune();
    const id = `${scope}\u0000${method}\u0000${key}`;
    const fingerprint = stableJson(params);
    const hit = this.entries.get(id);
    if (hit) {
      if (hit.fingerprint !== fingerprint) return Promise.reject(new IdempotencyConflict(`clientRequestId ${key} was already used for a different ${method} request`));
      return hit.result as Promise<T>;
    }
    const result = fn();
    this.entries.set(id, { result, at: this.now(), fingerprint });
    result.catch(() => {
      if (this.entries.get(id)?.result === result) this.entries.delete(id);
    });
    return result;
  }

  private prune(): void {
    const old = this.now() - this.ttlMs;
    for (const [k, e] of this.entries) if (e.at < old) this.entries.delete(k);
    while (this.entries.size >= this.max) this.entries.delete(this.entries.keys().next().value!);
  }
}

/** JSON with sorted keys, without the key itself. */
function stableJson(v: unknown): string {
  return JSON.stringify(v, (k, x) => {
    if (k === "clientRequestId") return undefined;
    if (x && typeof x === "object" && !Array.isArray(x)) return Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)));
    return x;
  });
}
