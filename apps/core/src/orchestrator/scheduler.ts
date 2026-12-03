/**
 * RunScheduler (multi-agent operation, A.4a): every agent run takes a slot before its session
 * opens. Limits: runs at once (all chats), runs per external agent (each is a session and a
 * process), runs per cloud account. Local model servers keep their own request queue.
 *
 * Order: the user's runs, then delegated runs, then background work (evals); first come first
 * served within one priority. A parent that waits for its delegate gives its slot up (suspend) and
 * takes it back when the delegate ends (resume), so parent → child → grandchild never deadlocks,
 * even with one slot. Waiting never asks the user, in any permission mode: it only waits.
 *
 * Memory only and independent of the Runner, so it can be tested on its own.
 */
import { DEFAULT_RUN_LIMITS, RunLimitsSchema, type OpsQueued, type RunLimits, type RunWaitReason } from "@t3lab/protocol";

export type SlotPriority = "user" | "child" | "background";

const RANK: Record<SlotPriority, number> = { user: 0, child: 1, background: 2 };

export interface SlotRequest {
  runId: string;
  agentId: string;
  /** The chat, for the Activity panel. */
  conversationId?: string;
  /** An external agent: counts against perExternalAgent. */
  external: boolean;
  /** A cloud account the run uses: counts against perCloudAccount. Left out for local servers and external agents. */
  cloudAccount?: string;
  priority: SlotPriority;
  /** Aborting leaves the queue at once (the promise rejects). */
  signal?: AbortSignal;
  /** Called when the run has to wait, and each time its place or reason changes. */
  onWait?: (ahead: number, reason: RunWaitReason) => void;
}

interface Slot {
  runId: string;
  agentId: string;
  external: boolean;
  cloudAccount?: string;
  /** Delegates it waits for: while above 0 the slot does not count. */
  suspended: number;
  since: number;
}

interface Waiter {
  req: SlotRequest;
  seq: number;
  since: number;
  resolve: () => void;
  reject: (err: Error) => void;
  off?: () => void;
  last?: { ahead: number; reason: RunWaitReason };
}

/** The error a waiting acquire rejects with when its signal aborts. */
export class SlotAborted extends Error {
  constructor() {
    super("The run was stopped while it waited for a slot.");
    this.name = "AbortError";
  }
}

export class RunScheduler {
  private limits: RunLimits;
  private readonly slots = new Map<string, Slot>();
  private readonly waiting: Waiter[] = [];
  private seq = 0;

  constructor(limits: Partial<RunLimits> = {}, private readonly now: () => number = Date.now) {
    this.limits = RunLimitsSchema.parse({ ...DEFAULT_RUN_LIMITS, ...limits });
  }

  getLimits(): RunLimits {
    return { ...this.limits };
  }

  /** New limits apply at once: raising one starts waiting runs; lowering one never stops a running run. */
  setLimits(patch: Partial<RunLimits>): RunLimits {
    this.limits = RunLimitsSchema.parse({ ...this.limits, ...patch });
    this.pump();
    return this.getLimits();
  }

  /** Resolves when the run has a slot; rejects with SlotAborted when its signal aborts first. */
  acquire(req: SlotRequest): Promise<void> {
    if (req.signal?.aborted) return Promise.reject(new SlotAborted());
    if (this.slots.has(req.runId)) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const w: Waiter = { req, seq: this.seq++, since: this.now(), resolve, reject };
      if (req.signal) {
        const onAbort = () => {
          const i = this.waiting.indexOf(w);
          if (i < 0) return;
          this.waiting.splice(i, 1);
          reject(new SlotAborted());
          // The others move up.
          this.pump();
        };
        req.signal.addEventListener("abort", onAbort, { once: true });
        w.off = () => req.signal!.removeEventListener("abort", onAbort);
      }
      this.waiting.push(w);
      this.pump();
    });
  }

  /** The run waits for a delegate: its slot is free for others until resume(). Nests (several delegates). */
  suspend(runId: string): void {
    const s = this.slots.get(runId);
    if (!s) return;
    s.suspended++;
    if (s.suspended === 1) this.pump();
  }

  /**
   * The delegate ended: the run has its slot again at once (it is ahead of everyone waiting), even
   * when that briefly goes over a limit, which is what keeps nested delegates from deadlocking.
   */
  resume(runId: string): void {
    const s = this.slots.get(runId);
    if (s && s.suspended > 0) s.suspended--;
  }

  /** The run ended: its slot goes to the next run that fits. Also leaves the queue if it still waited. */
  release(runId: string): void {
    const i = this.waiting.findIndex((w) => w.req.runId === runId);
    if (i >= 0) {
      const [w] = this.waiting.splice(i, 1);
      w!.off?.();
      w!.reject(new SlotAborted());
    }
    if (this.slots.delete(runId) || i >= 0) this.pump();
  }

  /** Whether the run holds a slot (suspended or not). */
  holds(runId: string): boolean {
    return this.slots.has(runId);
  }

  /** Runs with a slot, and the queue in the order slots will be given. */
  snapshot(): { running: { runId: string; agentId: string; suspended: boolean; since: string }[]; queue: OpsQueued[]; limits: RunLimits } {
    const iso = (t: number) => new Date(t).toISOString();
    return {
      running: [...this.slots.values()].map((s) => ({ runId: s.runId, agentId: s.agentId, suspended: s.suspended > 0, since: iso(s.since) })),
      queue: this.ordered().map((w, ahead) => ({
        runId: w.req.runId, agentId: w.req.agentId, ...(w.req.conversationId ? { conversationId: w.req.conversationId } : {}),
        ahead, reason: w.last?.reason ?? this.blockedBy(w.req) ?? "max_runs", priority: w.req.priority, since: iso(w.since),
      })),
      limits: this.getLimits(),
    };
  }

  private ordered(): Waiter[] {
    return [...this.waiting].sort((a, b) => RANK[a.req.priority] - RANK[b.req.priority] || a.seq - b.seq);
  }

  private counts(pred: (s: Slot) => boolean): number {
    let n = 0;
    for (const s of this.slots.values()) if (s.suspended === 0 && pred(s)) n++;
    return n;
  }

  /** What holds a request back now, or undefined when it may start. */
  private blockedBy(r: SlotRequest): RunWaitReason | undefined {
    if (this.counts(() => true) >= this.limits.maxRuns) return "max_runs";
    if (r.external && this.counts((s) => s.external && s.agentId === r.agentId) >= this.limits.perExternalAgent) return "agent_limit";
    if (r.cloudAccount && this.counts((s) => s.cloudAccount === r.cloudAccount) >= this.limits.perCloudAccount) return "account_limit";
    return undefined;
  }

  /**
   * Gives free slots in queue order. A run held back by its own agent's or account's limit does not
   * hold back runs of other agents behind it; the total limit holds everyone back in order.
   */
  private pump(): void {
    for (const w of this.ordered()) {
      if (this.blockedBy(w.req)) continue;
      this.waiting.splice(this.waiting.indexOf(w), 1);
      w.off?.();
      const r = w.req;
      this.slots.set(r.runId, { runId: r.runId, agentId: r.agentId, external: r.external, ...(r.cloudAccount ? { cloudAccount: r.cloudAccount } : {}), suspended: 0, since: this.now() });
      w.resolve();
    }
    // Tell each waiting run where it is, when that changed.
    this.ordered().forEach((w, ahead) => {
      const reason = this.blockedBy(w.req) ?? "max_runs";
      if (w.last && w.last.ahead === ahead && w.last.reason === reason) return;
      w.last = { ahead, reason };
      try {
        w.req.onWait?.(ahead, reason);
      } catch {
        // A listener's error must not stop the queue.
      }
    });
  }
}
