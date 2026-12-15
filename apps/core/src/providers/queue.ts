/**
 * Inference queue (docs/architecture.md 4.5). Each local account (this PC or the office
 * network) has a number of slots, "max concurrent requests" (default 1). A request
 * takes a slot or waits in line: higher priority first, first come first served within
 * a priority. A request that is stopped while it waits leaves the line at once; a
 * running one gives its slot back as soon as it is stopped. Cloud accounts are not queued.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_MAX_CONCURRENT,
  MAX_CONCURRENT_LIMIT,
  PRIORITY_ORDER,
  tokensPerSecond,
  type ChatRequest,
  type InferencePriority,
  type ModelResponsePayload,
  type ProviderAdapter,
  type QueueInfo,
  type RamGuardPayload,
  type StreamEvent,
} from "@t3lab/protocol";

export interface QueueSlot {
  /** Time spent waiting for the slot. */
  queuedMs: number;
  /** Gives the slot back. Safe to call more than once. */
  release(): void;
}

export interface AcquireOptions {
  signal?: AbortSignal;
  /** Called when the request has to wait, and again each time its place in line changes. */
  onAhead?(ahead: number): void;
}

interface Ticket {
  priority: InferencePriority;
  enqueuedAt: number;
  lastAhead: number;
  onAhead?: (ahead: number) => void;
  grant(): void;
}

interface Lane {
  running: number;
  waiting: Ticket[];
}

/** Thrown by acquire() when the request was stopped while it waited. */
export class QueueAbortError extends Error {
  constructor() {
    super("Stopped while waiting in the queue");
    this.name = "AbortError";
  }
}

export class InferenceQueue {
  private readonly lanes = new Map<string, Lane>();
  private max: Record<string, number> = {};
  private file: string | null = null;

  /** `queued(accountId)` says whether an account has a queue (local model servers). */
  constructor(private readonly queued: (accountId: string) => boolean) {}

  /** Reads the saved max concurrent values (queue.json). A broken file is ignored. */
  load(file: string): void {
    this.file = file;
    if (!existsSync(file)) return;
    try {
      const body = JSON.parse(readFileSync(file, "utf8")) as { maxConcurrent?: Record<string, unknown> };
      for (const [id, n] of Object.entries(body.maxConcurrent ?? {})) {
        if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_CONCURRENT_LIMIT) this.max[id] = n;
      }
    } catch {
      // keep the defaults
    }
  }

  has(accountId: string): boolean {
    return this.queued(accountId);
  }

  maxFor(accountId: string): number {
    return this.max[accountId] ?? DEFAULT_MAX_CONCURRENT;
  }

  setMax(accountId: string, n: number): QueueInfo {
    this.max[accountId] = n;
    this.save();
    this.pump(accountId);
    return this.info(accountId);
  }

  info(accountId: string): QueueInfo {
    const lane = this.lanes.get(accountId);
    return { accountId, maxConcurrent: this.maxFor(accountId), running: lane?.running ?? 0, waiting: lane?.waiting.length ?? 0 };
  }

  /** Waits for a slot. Accounts without a queue get one at once. Rejects with QueueAbortError when stopped first. */
  acquire(accountId: string, priority: InferencePriority, opts: AcquireOptions = {}): Promise<QueueSlot> {
    if (opts.signal?.aborted) return Promise.reject(new QueueAbortError());
    if (!this.queued(accountId)) return Promise.resolve({ queuedMs: 0, release: () => {} });
    const lane = this.lane(accountId);
    const t0 = Date.now();
    if (lane.running < this.maxFor(accountId) && lane.waiting.length === 0) {
      lane.running++;
      return Promise.resolve(this.slot(accountId, 0));
    }
    return new Promise<QueueSlot>((resolve, reject) => {
      const onAbort = () => {
        const i = lane.waiting.indexOf(ticket);
        if (i >= 0) lane.waiting.splice(i, 1);
        reject(new QueueAbortError());
        this.notify(lane);
      };
      const ticket: Ticket = {
        priority,
        enqueuedAt: t0,
        lastAhead: -1,
        ...(opts.onAhead ? { onAhead: opts.onAhead } : {}),
        grant: () => {
          opts.signal?.removeEventListener("abort", onAbort);
          resolve(this.slot(accountId, Date.now() - t0));
        },
      };
      // Behind every request of the same or a higher priority.
      const rank = PRIORITY_ORDER[priority];
      let at = lane.waiting.findIndex((w) => PRIORITY_ORDER[w.priority] > rank);
      if (at < 0) at = lane.waiting.length;
      lane.waiting.splice(at, 0, ticket);
      opts.signal?.addEventListener("abort", onAbort, { once: true });
      this.notify(lane);
    });
  }

  private lane(accountId: string): Lane {
    let lane = this.lanes.get(accountId);
    if (!lane) this.lanes.set(accountId, (lane = { running: 0, waiting: [] }));
    return lane;
  }

  private slot(accountId: string, queuedMs: number): QueueSlot {
    let held = true;
    return {
      queuedMs,
      release: () => {
        if (!held) return;
        held = false;
        const lane = this.lane(accountId);
        lane.running = Math.max(0, lane.running - 1);
        this.pump(accountId);
      },
    };
  }

  /** Starts waiting requests while there are free slots. */
  private pump(accountId: string): void {
    const lane = this.lanes.get(accountId);
    if (!lane) return;
    while (lane.running < this.maxFor(accountId) && lane.waiting.length) {
      const next = lane.waiting.shift()!;
      lane.running++;
      next.grant();
    }
    this.notify(lane);
  }

  /** Tells each waiting request its new place in line, when it changed. */
  private notify(lane: Lane): void {
    lane.waiting.forEach((t, i) => {
      const ahead = lane.running + i;
      if (ahead === t.lastAhead) return;
      t.lastAhead = ahead;
      try {
        t.onAhead?.(ahead);
      } catch {
        // a listener must not break the queue
      }
    });
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, maxConcurrent: this.max }, null, 2)}\n`);
    renameSync(tmp, this.file);
  }
}

export type RequestNumbers = Omit<ModelResponsePayload, "requestId" | "accountId" | "model" | "priority">;

export interface QueuedChatHooks {
  priority: InferencePriority;
  /** The request has to wait; called again when its place in line changes. */
  onQueued?(ahead: number): void;
  /** The wait is over (a slot was free, or the request was stopped). Only after onQueued. */
  onWaitEnd?(): void;
  /** The request goes to the server now. */
  onRequest?(queuedMs: number): void;
  /** The RAM guard (LM06) did something for this request: refused it, moved it to a smaller model, unloaded models. */
  onGuard?(p: RamGuardPayload): void;
  /** The request ended: its numbers. Not called when it was stopped while waiting. */
  onResponse?(n: RequestNumbers): void;
}

/**
 * adapter.chat() through the account's queue, with the numbers of 4.5: queue wait,
 * time to first token, duration and tokens per second. The slot is given back when
 * the stream ends or the request's signal aborts, whichever comes first.
 */
export async function* queuedChat(queue: InferenceQueue, accountId: string, adapter: ProviderAdapter, req: ChatRequest, hooks: QueuedChatHooks): AsyncGenerator<StreamEvent> {
  let waited = false;
  let slot: QueueSlot;
  try {
    slot = await queue.acquire(accountId, hooks.priority, {
      ...(req.signal ? { signal: req.signal } : {}),
      onAhead: (n) => {
        waited = true;
        hooks.onQueued?.(n);
      },
    });
  } catch (err) {
    if (err instanceof QueueAbortError) return;
    throw err;
  } finally {
    if (waited) hooks.onWaitEnd?.();
  }
  const signal = req.signal;
  const onAbort = () => slot.release();
  signal?.addEventListener("abort", onAbort, { once: true });
  hooks.onRequest?.(slot.queuedMs);
  const sent = Date.now();
  let ttftMs: number | null = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let finishReason = "stop";
  try {
    for await (const ev of adapter.chat(req)) {
      if (ttftMs === null && (ev.type === "text_delta" || ev.type === "reasoning_delta" || ev.type === "tool_call_start")) ttftMs = Date.now() - sent;
      if (ev.type === "usage") {
        inputTokens = ev.inputTokens;
        outputTokens += ev.outputTokens;
      } else if (ev.type === "finish") finishReason = ev.reason;
      else if (ev.type === "error") finishReason = "error";
      yield ev;
    }
  } catch (err) {
    finishReason = "error";
    if (!signal?.aborted) throw err;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    slot.release();
    const durationMs = Date.now() - sent;
    hooks.onResponse?.({
      queuedMs: slot.queuedMs,
      ttftMs,
      durationMs,
      inputTokens,
      outputTokens,
      tokensPerSec: tokensPerSecond(outputTokens, ttftMs, durationMs),
      finishReason: signal?.aborted ? "cancelled" : finishReason,
    });
  }
}
