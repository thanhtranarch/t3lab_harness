/**
 * Secret masking (docs/review-opencode-harnessrouter.md P2). The Core learns every secret
 * value it reads (provider keys, cloud keys, custom server keys, its own tokens) and the
 * bus masks them in event payloads before they are stored or sent to any client. A tool
 * result, an MCP server's stderr or an external agent that echoes a key therefore never
 * puts the key into SQLite, exports, the phone view or the replay.
 */
import type { SecretSource } from "../providers/registry.js";

export const MASK = "••••";
/** Shorter values are not masked: they would hide ordinary words (dev tokens such as "dev"). */
export const MIN_SECRET_LENGTH = 8;

export class SecretMasker {
  private readonly values = new Set<string>();
  /** Longest first, so a secret that contains another is masked whole. */
  private sorted: string[] = [];

  add(value: string | undefined | null): void {
    const v = value?.trim();
    if (!v || v.length < MIN_SECRET_LENGTH || this.values.has(v)) return;
    this.values.add(v);
    this.sorted = [...this.values].sort((a, b) => b.length - a.length);
  }

  get size(): number {
    return this.values.size;
  }

  /** True when the text holds a secret the Core has read (team sync refuses to write such an item). */
  holds(text: string): boolean {
    return !!text && this.sorted.some((s) => text.includes(s));
  }

  mask(text: string): string {
    if (!this.sorted.length || !text) return text;
    let out = text;
    for (const s of this.sorted) if (out.includes(s)) out = out.split(s).join(MASK);
    return out;
  }

  /** A copy of `value` with every string masked; the input is returned as is when nothing changes. */
  maskDeep<T>(value: T): T {
    if (!this.sorted.length) return value;
    return this.walk(value, new WeakSet()) as T;
  }

  /** A SecretSource that registers every value it hands out. */
  wrap(source: SecretSource): SecretSource {
    return {
      get: (name) => {
        const v = source.get(name);
        this.add(v);
        return v;
      },
    };
  }

  private walk(v: unknown, seen: WeakSet<object>): unknown {
    if (typeof v === "string") return this.mask(v);
    if (!v || typeof v !== "object") return v;
    if (seen.has(v)) return v;
    seen.add(v);
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((x) => {
        const y = this.walk(x, seen);
        if (y !== x) changed = true;
        return y;
      });
      return changed ? out : v;
    }
    if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return v;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      const y = this.walk(x, seen);
      if (y !== x) changed = true;
      out[k] = y;
    }
    return changed ? out : v;
  }
}
