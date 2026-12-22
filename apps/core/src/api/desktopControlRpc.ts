/** desktop.get, desktop.set and desktop.stop: the person at the PC only (USER_ONLY_METHODS, DEVICE_NEVER_METHODS). */
import { DesktopControlRequestSchemas, type DesktopControlState } from "@t3lab/protocol";
import type { DesktopControl } from "../desktop/control.js";

const METHODS = new Set(Object.keys(DesktopControlRequestSchemas));
export const isDesktopControlRpc = (m: string) => METHODS.has(m);

export class DesktopControlRpcError extends Error {
  constructor(readonly code: "bad_request" | "not_found", message: string) {
    super(message);
  }
}

export function desktopControlRpc(control: DesktopControl | undefined, method: string, raw: Record<string, unknown>): DesktopControlState {
  if (!control) throw new DesktopControlRpcError("not_found", "Desktop control is not available in this Core");
  if (method === "desktop.get") return control.state();
  if (method === "desktop.stop") return control.stopByUser();
  const p = DesktopControlRequestSchemas["desktop.set"].safeParse(raw);
  if (!p.success) throw new DesktopControlRpcError("bad_request", p.error.issues.map((i) => i.message).join("; "));
  return control.set(p.data.mode);
}
