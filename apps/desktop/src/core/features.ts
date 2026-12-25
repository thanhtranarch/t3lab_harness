import type { FeatureId, FeatureRow } from "@t3lab/protocol";
import { useCallback, useEffect } from "react";
import { useCoreData } from "./coreData";
import { useCore } from "./useCore";

/**
 * The feature switches as the Core has them (roadmap/al-tasks-assistant-switches.md AL.3). Read once,
 * then the Core pushes each change. `rows` is undefined while loading.
 */
export function useFeatures() {
  const core = useCore();
  const { data, error, set, refresh } = useCoreData("features.get", {});
  useEffect(() => core.onFeatures?.((s) => set(s)), [core, set]);
  /** The user's switch of one feature; rejects with the Core's text when it refuses. */
  const turn = useCallback((id: FeatureId, on: boolean) => core.call("features.set", { id, on }).then((s) => set(s), async (e: unknown) => {
    await refresh();
    throw e;
  }), [core, set, refresh]);
  return { rows: data?.features, error, turn };
}

/** The row of a feature that is off now (for a card that says why); undefined while it is on or still loading. */
export function useFeatureOff(id: FeatureId): FeatureRow | undefined {
  const row = useFeature(id);
  return row && !row.on ? row : undefined;
}

/** One feature: on or off, and what locks it. Undefined while loading, so treat that as "as today". */
export function useFeature(id: FeatureId): FeatureRow | undefined {
  return useFeatures().rows?.find((r) => r.id === id);
}
