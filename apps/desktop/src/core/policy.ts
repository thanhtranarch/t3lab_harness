import { useEffect, useState } from "react";
import type { ItPolicyState } from "@t3lab/protocol";
import type { CoreClient } from "./client";
import { useCore } from "./useCore";

/** The policy is read once at Core start, so one request per client is enough. */
const cache = new WeakMap<CoreClient, Promise<ItPolicyState | undefined>>();

export function loadPolicy(core: CoreClient): Promise<ItPolicyState | undefined> {
  let p = cache.get(core);
  if (!p) {
    // A device token cannot read it (UI token only): no notes there.
    p = core.call("policy.get", {}).catch(() => undefined);
    cache.set(core, p);
  }
  return p;
}

/** The IT policy in force (docs/it-deployment.md), or undefined while loading or when there is none. */
export function usePolicy(): ItPolicyState | undefined {
  const core = useCore();
  const [state, setState] = useState<ItPolicyState>();
  useEffect(() => {
    let live = true;
    void loadPolicy(core).then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [core]);
  return state;
}
