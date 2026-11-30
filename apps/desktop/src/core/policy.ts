import { useEffect, useState } from "react";
import type { ItPolicyState } from "@t3lab/protocol";
import type { CoreClient } from "./client";
import { useCore } from "./useCore";

/** One request per client; the Core pushes the policy again when its file changes. */
const cache = new WeakMap<CoreClient, Promise<ItPolicyState | undefined>>();
const watched = new WeakSet<CoreClient>();

export function loadPolicy(core: CoreClient): Promise<ItPolicyState | undefined> {
  let p = cache.get(core);
  if (!p) {
    // A device token cannot read it (UI token only): no notes there.
    p = core.call("policy.get", {}).catch(() => undefined);
    cache.set(core, p);
  }
  if (!watched.has(core)) {
    watched.add(core);
    // Keep the cache current, so a view opened later shows the new policy too.
    core.onPolicy?.((s) => cache.set(core, Promise.resolve(s)));
  }
  return p;
}

/** The IT policy in force (docs/it-deployment.md), or undefined while loading or when there is none. Updates live. */
export function usePolicy(): ItPolicyState | undefined {
  const core = useCore();
  const [state, setState] = useState<ItPolicyState>();
  useEffect(() => {
    let live = true;
    void loadPolicy(core).then((s) => live && setState(s));
    const off = core.onPolicy?.((s) => live && setState(s));
    return () => {
      live = false;
      off?.();
    };
  }, [core]);
  return state;
}
