/**
 * The "who is doing what" and chat-queue RPCs (ops.*, chatQueue.*): runs and their tree, the slot
 * queue, run limits (ops.json), Stop all, and the chat message queue the Core sends by itself.
 * Limits and Stop all are the person at the desktop's (USER_ONLY_METHODS); a paired phone may read
 * ops.status and use the chat queue of its scopes (DEVICE_SCOPE_METHODS).
 */
import { DEFAULT_RUN_LIMITS, OpsRequestSchemas, type OpsResults, type OpsStatus, type RpcError, type RunLimits } from "@t3lab/protocol";
import type { z } from "zod";
import { ChatQueueError, type ChatQueue } from "../orchestrator/chatQueue.js";
import type { OpsStore } from "../orchestrator/opsStore.js";
import type { Runner } from "../orchestrator/runner.js";
import type { RunScheduler } from "../orchestrator/scheduler.js";

export const isOpsRpc = (m: string) => m.startsWith("ops.") || m.startsWith("chatQueue.");

/** What the RPCs work with (app.ts wires it next to the Runner). */
export interface OpsService {
  runner: Runner;
  scheduler: RunScheduler;
  queue: ChatQueue;
  /** ops.json; without it, limits last until the Core stops. */
  store?: OpsStore;
}

export class OpsRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

type P<M extends keyof typeof OpsRequestSchemas> = z.infer<(typeof OpsRequestSchemas)[M]>;

/** Runs, the slot queue and the chat queues at a glance. Leases are filled once they exist (P9). */
export function opsStatus(s: OpsService): OpsStatus {
  const snap = s.scheduler.snapshot();
  return {
    runs: s.runner.opsRuns(),
    queue: snap.queue,
    leases: [],
    limits: snap.limits,
    chatQueues: s.queue.list().map((q) => ({ conversationId: q.conversationId, items: q.items.length, ...(q.paused ? { paused: q.paused } : {}) })),
  };
}

function setLimits(s: OpsService, patch: Partial<RunLimits>): RunLimits {
  const limits = s.store ? s.store.setLimits(patch) : { ...s.scheduler.getLimits(), ...patch };
  return s.scheduler.setLimits(limits);
}

export async function opsRpc(d: { ops?: OpsService }, method: string, raw: Record<string, unknown>, _signal: AbortSignal): Promise<unknown> {
  const s = d.ops;
  if (!s) throw new OpsRpcError("internal", "Run operations are not available in this setup");
  const schema = (OpsRequestSchemas as Record<string, z.ZodTypeAny>)[method];
  if (!schema) throw new OpsRpcError("unknown_method", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new OpsRpcError("bad_request", parsed.error.issues[0]?.message ?? "Invalid params");
  const p = parsed.data as Record<string, unknown>;
  try {
    switch (method) {
      case "ops.status":
        return opsStatus(s) satisfies OpsResults["ops.status"];
      case "ops.limits":
        return { limits: s.scheduler.getLimits(), defaults: DEFAULT_RUN_LIMITS } satisfies OpsResults["ops.limits"];
      case "ops.setLimits":
        return { limits: setLimits(s, p as P<"ops.setLimits">), defaults: DEFAULT_RUN_LIMITS } satisfies OpsResults["ops.setLimits"];
      case "ops.cancelAll":
        return { cancelled: s.runner.cancelAll() } satisfies OpsResults["ops.cancelAll"];
      case "chatQueue.list": {
        const q = p as P<"chatQueue.list">;
        return (q.conversationId ? [s.queue.get(q.conversationId)] : s.queue.list()) satisfies OpsResults["chatQueue.list"];
      }
      case "chatQueue.add": {
        const q = p as P<"chatQueue.add">;
        return (await s.queue.add(q.conversationId, q.send)) satisfies OpsResults["chatQueue.add"];
      }
      case "chatQueue.remove": {
        const q = p as P<"chatQueue.remove">;
        return s.queue.remove(q.conversationId, q.id) satisfies OpsResults["chatQueue.remove"];
      }
      case "chatQueue.move": {
        const q = p as P<"chatQueue.move">;
        return s.queue.move(q.conversationId, q.id, q.index) satisfies OpsResults["chatQueue.move"];
      }
      case "chatQueue.resume": {
        const q = p as P<"chatQueue.resume">;
        return (await s.queue.resume(q.conversationId)) satisfies OpsResults["chatQueue.resume"];
      }
      default:
        throw new OpsRpcError("unknown_method", `Unknown method: ${method}`);
    }
  } catch (err) {
    if (err instanceof ChatQueueError) throw new OpsRpcError(err.code, err.message);
    throw err;
  }
}
