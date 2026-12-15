/** ramguard.get, ramguard.set and ramguard.report (LM06): the RAM guard's settings and the Shell's memory reports. UI only. */
import { RamGuardRequestSchemas, type RamGuardState } from "@t3lab/protocol";
import type { RamGuard } from "../providers/ramGuard.js";

const METHODS = new Set(Object.keys(RamGuardRequestSchemas));
export const isRamGuardRpc = (m: string) => METHODS.has(m);

export class RamGuardRpcError extends Error {
  constructor(readonly code: "bad_request" | "not_found", message: string) {
    super(message);
  }
}

export async function ramGuardRpc(guard: RamGuard | undefined, method: string, raw: Record<string, unknown>): Promise<RamGuardState> {
  if (!guard) throw new RamGuardRpcError("not_found", "The RAM guard is not available in this Core");
  const schema = (RamGuardRequestSchemas as Record<string, (typeof RamGuardRequestSchemas)[keyof typeof RamGuardRequestSchemas]>)[method];
  if (!schema) throw new RamGuardRpcError("not_found", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new RamGuardRpcError("bad_request", parsed.error.issues.map((i) => i.message).join("; "));
  if (method === "ramguard.get") return guard.state();
  if (method === "ramguard.set") return guard.set(parsed.data as Parameters<RamGuard["set"]>[0]);
  const q = parsed.data as { snapshot: { totalRamBytes: number; freeRamBytes: number; revitWorkingSetBytes: number | null }; event?: "lowFreeRam" | "revitGrowth" };
  return guard.report(q.snapshot, q.event);
}
