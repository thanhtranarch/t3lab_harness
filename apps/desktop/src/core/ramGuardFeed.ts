/**
 * Feeds the Core's RAM guard (LM06) with what the Shell's hardware watcher sees (O16): a memory
 * snapshot now and then, and at once when the watcher fires (free RAM low, Revit's working set grew).
 * In a browser there is no Shell and nothing is sent.
 */
import type { HardwareProbe, HwWatchConfig, HwWatchEvent } from "./shell";
import { shellHardware } from "./shell";
import type { CoreClient } from "./client";

export const RAM_FEED_INTERVAL_MS = 30_000;

type Hw = NonNullable<ReturnType<typeof shellHardware>>;
export interface RamFeedDeps {
  hw: Pick<Hw, "probe" | "watchStart" | "watchStop" | "onWatch">;
  core: Pick<CoreClient, "call">;
  intervalMs?: number;
}

const snapshotOf = (p: HardwareProbe) => ({ totalRamBytes: p.totalRamBytes, freeRamBytes: p.freeRamBytes, revitWorkingSetBytes: p.revitWorkingSetBytes });

/** Starts the feed; returns the stop function. Failures are ignored: the guard then simply has no report and allows. */
export function startRamGuardFeed({ hw, core, intervalMs = RAM_FEED_INTERVAL_MS }: RamFeedDeps): () => void {
  let stopped = false;
  const report = async (event?: HwWatchEvent["kind"]) => {
    try {
      const snapshot = snapshotOf(await hw.probe());
      if (!stopped) await core.call("ramguard.report", { snapshot, ...(event ? { event } : {}) });
    } catch {
      // no Shell answer or no Core: nothing to report
    }
  };
  let unlisten: (() => void) | undefined;
  void (async () => {
    try {
      const st = await core.call("ramguard.get", {});
      const config: HwWatchConfig = { minFreeRamMb: st.settings.marginMb, revitGrowthMb: st.settings.revitGrowthMb };
      await hw.watchStart(config);
      const off = await hw.onWatch((e) => void report(e.kind));
      if (stopped) off();
      else unlisten = off;
    } catch {
      // the watcher is optional
    }
    await report();
  })();
  const timer = setInterval(() => void report(), intervalMs);
  return () => {
    stopped = true;
    clearInterval(timer);
    unlisten?.();
    void hw.watchStop().catch(() => {});
  };
}
