/**
 * Run guards, the "watchdog" (docs/architecture.md 5.6). The Runner makes one RunGuard
 * per run and gives it to the agent in the TurnContext. A guard that fires stops the
 * run: it aborts the run's signal, so the provider request is cancelled upstream (the
 * GPU is free) and running tools are told to stop. The run then ends with run.failed
 * and the guard's code. Guards never retry by themselves.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_GUARDS, GuardSettingsSchema, type GuardCode, type GuardSettings, type PriceTable, type RunFailedPayload } from "@t3lab/protocol";

/**
 * The limits of one run, after the per-account switch. `maxSteps` is set only for a run
 * delegated through the Hub (5.4): the model turns its parent had left.
 */
export type GuardLimits = Omit<GuardSettings, "disabledAccounts"> & {
  maxSteps?: number;
  /** Said after a budget stop: where the budget came from (a parallel child's share, Hub 2). */
  budgetNote?: string;
  /** The user's model prices, for the cost of each model turn and budgetCost. */
  prices?: PriceTable;
};

/** Limits for a run with this provider account or external agent. */
export function limitsFor(s: GuardSettings, ...ids: (string | undefined)[]): GuardLimits {
  const { disabledAccounts, ...limits } = s;
  if (!ids.some((id) => id && disabledAccounts.includes(id))) return limits;
  // Unusual servers: the model guards are off; tool timeouts and the wall clock stay.
  return { ...limits, toolLoop: false, repeatOutput: false, noAnswerChars: 0, idleFirstMs: 0, idleNextMs: 0, agentIdleMs: 0, budgetTokens: null, budgetCost: null };
}

/** "90 s", "2 min", "1.5 h". */
export function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 120_000) return `${Math.round(ms / 100) / 10} s`;
  if (ms < 2 * 3_600_000) return `${Math.round(ms / 6_000) / 10} min`;
  return `${Math.round(ms / 360_000) / 10} h`;
}

/** The user's guard settings in the data folder (guards.json); memory only without a file. */
export class GuardStore {
  private data: GuardSettings = { ...DEFAULT_GUARDS };

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const saved = GuardSettingsSchema.partial().safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (saved.success) this.data = { ...DEFAULT_GUARDS, ...saved.data };
    } catch {
      // first start
    }
  }

  get(): GuardSettings {
    return { ...this.data, disabledAccounts: [...this.data.disabledAccounts] };
  }

  set(s: GuardSettings): GuardSettings {
    this.data = GuardSettingsSchema.parse(s);
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(this.data, null, 1));
    }
    return this.get();
  }
}

export interface IdleTimer {
  /** Data arrived: start the wait again, with the "after the first token" limit. */
  kick(): void;
  stop(): void;
}

/** What an agent sees of the run's guards (TurnContext.guards). */
export interface RunGuards {
  readonly limits: GuardLimits;
  /** Stops the run with this code. The first stop wins; a run the user stopped stays cancelled. */
  stop(code: GuardCode, message: string): void;
  /** True while the run waits for the user's approval or for a model server's queue. */
  readonly waiting: boolean;
  /** The run waits (approval, server queue): the wall clock pauses until waitEnd(). Calls nest. */
  waitStart(): void;
  waitEnd(): void;
  /** When the last wait ended (ms; 0 = never): a limit that was held by a wait counts from here. */
  readonly waitEndedAt: number;
  /** Tokens (in + out) the run has used, for the budget; delegated runs add theirs when they end. */
  readonly spent: number;
  spend(tokens: number): void;
  /** Estimated cost so far, from the user's prices (models without a price add nothing). */
  readonly cost: number;
  spendCost(value: number): void;
  /** Model turns so far, and the native agent's turn limit (for what a delegated run inherits). */
  readonly steps: number;
  step(limit: number): void;
  /**
   * Fires `onIdle` when no kick() comes for the limit: `firstMs` until the first kick,
   * `nextMs` after it (0 = off). While the run waits (the user is asked, a server queue) or
   * `holdWhile()` is true (for example a tool call is open) the wait starts again instead of
   * firing, and after a wait the limit counts from the end of that wait.
   */
  idleTimer(firstMs: number, nextMs: number, onIdle: (ms: number) => void, holdWhile?: () => boolean): IdleTimer;
}

export class RunGuard implements RunGuards {
  failure: RunFailedPayload | undefined;
  spent = 0;
  cost = 0;
  steps = 0;
  private stepLimit: number | undefined;
  private waits = 0;
  waitEndedAt = 0;
  private clock: NodeJS.Timeout | undefined;
  private clockLeft = 0;
  private clockFrom = 0;
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(
    readonly limits: GuardLimits,
    private readonly ac: AbortController,
  ) {}

  get waiting(): boolean {
    return this.waits > 0;
  }

  stop(code: GuardCode, message: string): void {
    if (this.failure || this.ac.signal.aborted) return;
    this.failure = { code, message, retryable: true };
    this.ac.abort();
  }

  spend(tokens: number): void {
    this.spent += Math.max(0, tokens);
  }

  spendCost(value: number): void {
    this.cost += Math.max(0, value);
  }

  step(limit: number): void {
    this.steps++;
    this.stepLimit = limit;
  }

  /** Wall-clock time the run has left; undefined when it has no wall clock. */
  remainingMs(): number | undefined {
    if (!this.limits.runTimeoutMs) return undefined;
    return Math.max(0, this.clock ? this.clockLeft - (Date.now() - this.clockFrom) : this.clockLeft);
  }

  /**
   * The limits of a run this run delegates to (Hub, 5.4): what is left of the time, the
   * token budget and the model turns. The child's own settings apply where this run has none.
   */
  childLimits(base: GuardLimits, share?: { parts: number; note: string }): GuardLimits {
    const left = this.remainingMs();
    const remaining = this.limits.budgetTokens ? Math.max(1, this.limits.budgetTokens - this.spent) : undefined;
    // Parallel children (Hub 2) split what is left: each gets one part (the judge gets one too).
    const tokens = remaining !== undefined ? (share ? Math.max(1, Math.floor(remaining / share.parts)) : remaining) : base.budgetTokens;
    const steps = this.stepLimit !== undefined ? Math.max(0, this.stepLimit - this.steps) : this.limits.maxSteps;
    return {
      ...base,
      ...(left !== undefined ? { runTimeoutMs: Math.max(1, base.runTimeoutMs ? Math.min(base.runTimeoutMs, left) : left) } : {}),
      budgetTokens: tokens,
      // A delegated run may spend what is left of the cost budget (parallel children split it).
      budgetCost: this.limits.budgetCost ? Math.max(1e-9, (this.limits.budgetCost - this.cost) / (share?.parts ?? 1)) : base.budgetCost,
      ...(this.limits.prices ? { prices: this.limits.prices } : {}),
      ...(steps !== undefined ? { maxSteps: steps } : {}),
      ...(share && remaining !== undefined ? { budgetNote: share.note } : {}),
    };
  }

  /** Nothing left to give a delegate: time, tokens or turns are used up. */
  exhausted(): string | undefined {
    if (this.remainingMs() === 0) return "the run has no time left";
    if (this.limits.budgetTokens && this.spent >= this.limits.budgetTokens) return "the run's token budget is used up";
    if (this.limits.budgetCost && this.cost >= this.limits.budgetCost) return "the run's cost budget is used up";
    if (this.stepLimit !== undefined && this.steps >= this.stepLimit) return "the run has no model turns left";
    return undefined;
  }

  /** Starts the wall clock (run_timeout). */
  start(): void {
    if (!this.limits.runTimeoutMs) return;
    this.clockLeft = this.limits.runTimeoutMs;
    this.arm();
  }

  private arm(): void {
    this.clockFrom = Date.now();
    this.clock = setTimeout(() => this.stop("run_timeout", `Stopped: the run took longer than ${fmtDuration(this.limits.runTimeoutMs)}. Time spent waiting for your approval or in a server queue is not counted.`), this.clockLeft);
    this.clock.unref?.();
  }

  /** The run waits for the user or a server queue: the wall clock pauses until waitEnd(). */
  waitStart(): void {
    if (this.waits++ > 0 || !this.clock) return;
    clearTimeout(this.clock);
    this.clock = undefined;
    this.clockLeft = Math.max(0, this.clockLeft - (Date.now() - this.clockFrom));
  }

  waitEnd(): void {
    if (--this.waits > 0) return;
    this.waitEndedAt = Date.now();
    if (!this.limits.runTimeoutMs || this.failure || this.ac.signal.aborted) return;
    this.arm();
  }

  idleTimer(firstMs: number, nextMs: number, onIdle: (ms: number) => void, holdWhile?: () => boolean): IdleTimer {
    let t: NodeJS.Timeout | undefined;
    let first = true;
    const clear = () => {
      if (t) {
        clearTimeout(t);
        this.timers.delete(t);
      }
      t = undefined;
    };
    const arm = (ms?: number) => {
      clear();
      const limit = first ? firstMs : nextMs;
      if (!limit || this.ac.signal.aborted) return;
      const armedAt = Date.now();
      t = setTimeout(() => {
        this.timers.delete(t!);
        if (this.waiting || holdWhile?.()) arm();
        // A wait ended since: the user's time is not the agent's silence. Count from its end.
        else if (this.waitEndedAt > armedAt) arm(Math.max(1, limit - (Date.now() - this.waitEndedAt)));
        else onIdle(limit);
      }, ms ?? limit);
      t.unref?.();
      this.timers.add(t);
    };
    arm();
    return {
      kick: () => {
        first = false;
        arm();
      },
      stop: clear,
    };
  }

  /** Stops every timer of the run. */
  dispose(): void {
    if (this.clock) clearTimeout(this.clock);
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}

/** Repeat check: the tail of the text is the same block at least this many times... */
const MIN_REPEATS = 8;
/** ...covering at least this many characters (so "ha ha" is not a loop)... */
const MIN_SPAN = 800;
/** ...with a block of at most this many characters. */
const MAX_BLOCK = 2000;
const NEEDLE = 16;

/**
 * Finds a block that repeats back to back at the end of `text`. Cheap: it looks for
 * earlier places of the last 16 characters and checks only those block lengths.
 * Returns where the repetition starts after the first copy, so the caller can keep one.
 */
export function repeatingTail(text: string): { block: string; count: number; keep: number } | undefined {
  const n = text.length;
  if (n < MIN_SPAN) return undefined;
  const needle = text.slice(n - NEEDLE);
  let pos = text.lastIndexOf(needle, n - NEEDLE - 1);
  for (let tries = 0; pos >= 0 && tries < 4; tries++) {
    const p = n - NEEDLE - pos;
    if (p > MAX_BLOCK) break;
    const block = text.slice(n - p);
    let count = 1;
    while ((count + 1) * p <= n && text.startsWith(block, n - (count + 1) * p)) count++;
    if (count >= MIN_REPEATS && count * p >= MIN_SPAN) return { block, count, keep: n - (count - 1) * p };
    pos = text.lastIndexOf(needle, pos - 1);
  }
  return undefined;
}

/** Same input, any key order. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** Tool loop check over one run: the same call 3 times in a row, or the same failing call twice. */
export class ToolLoopTracker {
  private last = "";
  private streak = 0;
  private readonly failed = new Set<string>();

  /** Before a call runs. Returns the stop message when this call would be the third in a row. */
  before(call: { name: string; args: unknown }): string | undefined {
    const sig = `${call.name} ${stableJson(call.args)}`;
    this.streak = sig === this.last ? this.streak + 1 : 1;
    this.last = sig;
    return this.streak >= 3 ? `Stopped: the model called ${call.name} with the same input 3 times in a row.` : undefined;
  }

  /** After a call ran. Returns the stop message when the same call failed before. */
  after(call: { name: string; args: unknown }, isError: boolean): string | undefined {
    if (!isError) return undefined;
    const sig = `${call.name} ${stableJson(call.args)}`;
    if (this.failed.has(sig)) return `Stopped: ${call.name} failed twice with the same input.`;
    this.failed.add(sig);
    return undefined;
  }
}
