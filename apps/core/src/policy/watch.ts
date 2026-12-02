import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import type { ItPolicyState } from "@t3lab/protocol";
import { loadItPolicy } from "./policy.js";

export interface PolicyWatcherOptions {
  /** The machine-wide file and the per-user file (loadItPolicy). */
  files: { machine?: string | null; user?: string | null };
  /** Called with the policy read again after one of the files changed (also when it did not really change). */
  onChange: (state: ItPolicyState) => void | Promise<void>;
  /** Wait this long after the last change before reading (an editor writes a file in several steps). Default 500 ms. */
  debounceMs?: number;
  /** Also compare the files this often, because fs.watch misses changes on some Windows shares and network drives. Default 10 s; 0 turns it off. */
  pollMs?: number;
  /** Use fs.watch (default true; tests turn it off to check the poll alone). */
  fsWatch?: boolean;
  /** Wait this long before reading again after a file was unreadable. Default 200 ms. */
  retryMs?: number;
}

const MAX_UNREADABLE_RETRIES = 5;

/** What a file looks like now: missing, or its size, time and a hash of its text. */
function fingerprint(file: string | null | undefined): string {
  if (!file) return "-";
  try {
    if (!existsSync(file)) return "missing";
    const st = statSync(file);
    let hash = "";
    try {
      hash = createHash("sha256").update(readFileSync(file)).digest("hex");
    } catch (err) {
      hash = `unreadable:${(err as NodeJS.ErrnoException).code ?? ""}`;
    }
    return `${st.size}:${st.mtimeMs}:${hash}`;
  } catch {
    return "missing";
  }
}

/**
 * Reads the IT policy files again when they change (docs/it-deployment.md section 5), without a
 * restart. fs.watch on each file's folder (a file that does not exist yet can still appear) with a
 * debounce, plus a periodic compare of size, time and content as the fallback. Reads only local
 * files: it never opens a network connection.
 */
export class PolicyWatcher {
  private readonly watchers: FSWatcher[] = [];
  private timer: NodeJS.Timeout | undefined;
  private poll: NodeJS.Timeout | undefined;
  private last: string;
  private closed = false;
  private retries = 0;
  private running: Promise<void> = Promise.resolve();

  constructor(private readonly o: PolicyWatcherOptions) {
    this.last = this.snapshot();
  }

  private snapshot(): string {
    return `${fingerprint(this.o.files.machine)}|${fingerprint(this.o.files.user)}`;
  }

  /** Starts watching. Folders that do not exist are only polled. */
  start(): this {
    for (const file of this.o.fsWatch === false ? [] : [this.o.files.machine, this.o.files.user]) {
      if (!file) continue;
      const dir = dirname(file);
      const name = basename(file);
      if (!existsSync(dir)) continue;
      try {
        const w = watch(dir, { persistent: false }, (_event, changed) => {
          // Some platforms give no file name: check anyway.
          if (!changed || changed.toString() === name) this.schedule();
        });
        w.on("error", () => {
          // The folder went away or the share dropped: the poll still covers it.
        });
        this.watchers.push(w);
      } catch {
        // Not watchable (some network shares): the poll covers it.
      }
    }
    const pollMs = this.o.pollMs ?? 10_000;
    if (pollMs > 0) {
      this.poll = setInterval(() => {
        // A change already waiting for its debounce is not pushed back by the poll.
        if (!this.timer && this.snapshot() !== this.last) this.schedule();
      }, pollMs);
      this.poll.unref();
    }
    return this;
  }

  private schedule(delay?: number): void {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.check();
    }, delay ?? this.o.debounceMs ?? 500);
    this.timer.unref();
  }

  /** Reads the files now when they differ from the last read. Resolves when the change is applied. */
  check(force = false): Promise<void> {
    // A failed run must not break the chain: later changes still have to be applied.
    this.running = this.running
      .then(async () => {
        if (this.closed) return;
        const now = this.snapshot();
        if (!force && now === this.last) return;
        // A file that could not be read (held by an editor or a scanner for a moment): try again
        // soon instead of applying a half state, and do not remember this snapshot.
        if (now.includes("unreadable:") && this.retries < MAX_UNREADABLE_RETRIES) {
          this.retries++;
          this.schedule(this.o.retryMs ?? 200);
          return;
        }
        this.retries = 0;
        const before = this.last;
        this.last = now;
        try {
          await this.o.onChange(loadItPolicy(this.o.files));
        } catch (err) {
          // The next poll or change applies it again.
          this.last = before;
          console.error("[core] policy reload failed:", err instanceof Error ? err.message : err);
        }
      })
      .catch((err) => {
        console.error("[core] policy reload failed:", err instanceof Error ? err.message : err);
      });
    return this.running;
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.poll) clearInterval(this.poll);
    for (const w of this.watchers.splice(0)) w.close();
  }
}
