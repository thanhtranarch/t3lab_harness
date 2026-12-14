import { afterEach, describe, expect, it, vi } from "vitest";
import { startRamGuardFeed } from "./ramGuardFeed";
import type { HardwareProbe, HwWatchEvent } from "./shell";

const probe = (free: number, revit: number | null): HardwareProbe => ({ totalRamBytes: 32, freeRamBytes: free, logicalCores: 8, physicalCores: 4, cpuName: "x", gpus: [], freeDiskBytes: null, meteredNetwork: null, revitWorkingSetBytes: revit });

function setup() {
  let fire: ((e: HwWatchEvent) => void) | undefined;
  const calls: { method: string; params: unknown }[] = [];
  const hw = {
    probe: vi.fn(async () => probe(5, 9)),
    watchStart: vi.fn(async () => true),
    watchStop: vi.fn(async () => {}),
    onWatch: vi.fn(async (fn: (e: HwWatchEvent) => void) => ((fire = fn), vi.fn() as unknown as never)),
  };
  const core = {
    call: vi.fn(async (method: string, params: unknown) => {
      calls.push({ method, params });
      return { settings: { marginMb: 4096, revitGrowthMb: 1024 } };
    }),
  };
  return { hw, core, calls, fire: (e: HwWatchEvent) => fire!(e) };
}

describe("startRamGuardFeed", () => {
  afterEach(() => vi.useRealTimers());

  it("starts the watcher with the guard's thresholds, reports now, and again with the event when the watcher fires", async () => {
    const s = setup();
    const stop = startRamGuardFeed({ hw: s.hw, core: s.core as never });
    await vi.waitFor(() => expect(s.calls.filter((c) => c.method === "ramguard.report")).toHaveLength(1));
    expect(s.hw.watchStart).toHaveBeenCalledWith({ minFreeRamMb: 4096, revitGrowthMb: 1024 });
    expect(s.calls.find((c) => c.method === "ramguard.report")!.params).toEqual({ snapshot: { totalRamBytes: 32, freeRamBytes: 5, revitWorkingSetBytes: 9 } });
    s.fire({ kind: "lowFreeRam", freeRamBytes: 5, thresholdMb: 4096 });
    await vi.waitFor(() => expect(s.calls.filter((c) => c.method === "ramguard.report")).toHaveLength(2));
    expect((s.calls.filter((c) => c.method === "ramguard.report")[1]!.params as { event: string }).event).toBe("lowFreeRam");
    stop();
    expect(s.hw.watchStop).toHaveBeenCalled();
  });

  it("reports on a timer, and a failing Shell or Core does not throw", async () => {
    vi.useFakeTimers();
    const s = setup();
    s.hw.probe.mockRejectedValue(new Error("no shell"));
    const stop = startRamGuardFeed({ hw: s.hw, core: s.core as never, intervalMs: 1000 });
    await vi.advanceTimersByTimeAsync(3500);
    expect(s.core.call).toHaveBeenCalledWith("ramguard.get", {});
    expect(s.calls.some((c) => c.method === "ramguard.report")).toBe(false);
    stop();
  });
});

describe("ramGuardNoteText", () => {
  it("says why in the UI language", async () => {
    const { ramGuardNoteText } = await import("../i18n/labels");
    const base = { accountId: "ollama", model: "big", needMb: 23000, freeMb: 8000, marginMb: 4096, revitMb: 6000 };
    expect(ramGuardNoteText({ kind: "refused", ...base })).toContain("big was not loaded");
    expect(ramGuardNoteText({ kind: "switched", ...base, to: "mid" })).toContain("Switched to mid");
    expect(ramGuardNoteText({ kind: "unloaded", ...base, unloaded: ["a", "b"] })).toContain("Unloaded a, b");
  });
});
