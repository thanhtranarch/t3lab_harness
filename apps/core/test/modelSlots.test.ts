/**
 * LM19 model slots: on a simulated 32 GB PC with Revit, asking for the vision slot unloads the main
 * model first; each slot falls back when its model is missing; the settings persist. Fake servers
 * only: no real model id.
 */
import { DEFAULT_RAM_GUARD, planSlotLoad, slotTargets, type ProviderAccount, type RamSnapshot } from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { LocalModelOps, LocalModelSize } from "../src/providers/ramGuard.js";
import { SlotManager } from "../src/providers/slots.js";

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const ACCOUNTS: Record<string, ProviderAccount> = {
  ollama: { id: "ollama", kind: "ollama", label: "Ollama", credential: "local", baseUrl: "http://127.0.0.1:11434/v1", where: "this-pc" },
  cloud: { id: "cloud", kind: "openai", label: "Cloud", credential: "env", where: "cloud" },
};

function fakeOllama(installed: LocalModelSize[], loaded: string[]) {
  const state = { loaded: new Set(loaded), unloads: [] as string[], loads: [] as string[] };
  const ops: LocalModelOps = {
    installed: async () => installed,
    loaded: async () => installed.filter((m) => state.loaded.has(m.id)),
    unload: async (_id, model) => {
      state.unloads.push(model);
      state.loaded.delete(model);
    },
  };
  return { ops, state };
}

function manager(o: { snapshot: RamSnapshot | null; installed: LocalModelSize[]; loaded: string[]; cloudModels?: string[]; dir?: string }) {
  const f = fakeOllama(o.installed, o.loaded);
  const m = new SlotManager({
    file: o.dir ? join(o.dir, "model-slots.json") : null,
    account: (id) => ACCOUNTS[id],
    listModels: async (id) => (id === "ollama" ? o.installed.map((x) => x.id) : o.cloudModels),
    ops: f.ops,
    ram: () => ({ settings: { ...DEFAULT_RAM_GUARD, marginMb: 4096 }, snapshot: o.snapshot }),
    load: async (t) => {
      f.state.loads.push(t.model);
      if (t.accountId === "ollama") f.state.loaded.add(t.model);
    },
  });
  return { m, f };
}

/** 32 GB PC with Revit using 14 GB: 6 GB free while the 8 GB main model and two small ones are loaded. */
const WITH_REVIT: RamSnapshot = { totalRamBytes: 32 * GB, freeRamBytes: 6 * GB, revitWorkingSetBytes: 14 * GB };
const MODELS: LocalModelSize[] = [
  { id: "main-8b", sizeBytes: 8 * GB },
  { id: "vision-4b", sizeBytes: 4 * GB },
  { id: "helper-1b", sizeBytes: 1 * GB },
  { id: "embed-s", sizeBytes: 0.1 * GB },
];

describe("model slots (LM19)", () => {
  it("asking for vision next to Revit unloads the main model first, not the small ones", async () => {
    const { m, f } = manager({ snapshot: WITH_REVIT, installed: MODELS, loaded: ["main-8b", "helper-1b", "embed-s"] });
    m.set("main", { targets: [{ accountId: "ollama", model: "main-8b" }] });
    m.set("helper", { targets: [{ accountId: "ollama", model: "helper-1b" }] });
    m.set("embed", { targets: [{ accountId: "ollama", model: "embed-s" }] });
    m.set("vision", { targets: [{ accountId: "ollama", model: "vision-4b" }], keepLoadedMinutes: 2 });
    await m.acquire("main");
    await m.acquire("helper");
    await m.acquire("embed");
    const r = await m.acquire("vision");
    expect(r).toMatchObject({ slot: "vision", from: "vision", target: { model: "vision-4b" } });
    expect(r.unloaded).toEqual([{ accountId: "ollama", model: "main-8b", slot: "main" }]);
    expect(f.state.unloads).toEqual(["main-8b"]);
    expect([...f.state.loaded].sort()).toEqual(["embed-s", "helper-1b", "vision-4b"]);
  });

  it("refuses when even unloading every other slot leaves too little RAM", async () => {
    const tight: RamSnapshot = { totalRamBytes: 16 * GB, freeRamBytes: 3 * GB, revitWorkingSetBytes: 10 * GB };
    const { m, f } = manager({ snapshot: tight, installed: MODELS, loaded: ["helper-1b"] });
    m.set("main", { targets: [{ accountId: "ollama", model: "main-8b" }] });
    await expect(m.acquire("main")).rejects.toThrow(/to keep Revit running/);
    expect(f.state.unloads).toEqual([]);
  });

  it("without Revit nothing is unloaded", async () => {
    const { m, f } = manager({ snapshot: { totalRamBytes: 32 * GB, freeRamBytes: 9 * GB, revitWorkingSetBytes: null }, installed: MODELS, loaded: ["main-8b"] });
    m.set("vision", { targets: [{ accountId: "ollama", model: "vision-4b" }] });
    expect((await m.acquire("vision")).unloaded).toEqual([]);
    expect(f.state.unloads).toEqual([]);
  });

  it("each slot falls back when its model is missing: the next target, then the slot it borrows from", async () => {
    const { m } = manager({ snapshot: null, installed: MODELS, loaded: [], cloudModels: ["cloud-big"] });
    m.set("main", { targets: [{ accountId: "cloud", model: "cloud-big" }] });
    m.set("helper", { targets: [{ accountId: "ollama", model: "gone-1b" }, { accountId: "ollama", model: "helper-1b" }] });
    m.set("ocr", { targets: [{ accountId: "ollama", model: "gone-ocr" }] });
    expect(await m.resolve("helper")).toEqual({ from: "helper", target: { accountId: "ollama", model: "helper-1b" } });
    // router → helper; ocr → vision (none) → main.
    expect(await m.resolve("router")).toMatchObject({ from: "helper", target: { model: "helper-1b" } });
    expect(await m.resolve("ocr")).toMatchObject({ from: "main", target: { accountId: "cloud", model: "cloud-big" } });
    expect(await m.resolve("rerank")).toBeUndefined();
    await expect(m.acquire("rerank")).rejects.toThrow(/No model for the rerank slot/);
    const views = await m.views();
    expect(views.find((v) => v.slot === "ocr")).toMatchObject({ resolved: { slot: "main" } });
    expect(views.find((v) => v.slot === "speech")).toMatchObject({ missing: "no model set" });
  });

  it("keeps the slots in model-slots.json and refuses an unknown account", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-slots-"));
    const a = manager({ snapshot: null, installed: MODELS, loaded: [], dir }).m;
    a.set("helper", { targets: [{ accountId: "ollama", model: "helper-1b" }], keepLoadedMinutes: 30 });
    expect(() => a.set("main", { targets: [{ accountId: "nope", model: "x" }] })).toThrow(/Unknown provider account/);
    const b = manager({ snapshot: null, installed: MODELS, loaded: [], dir }).m;
    b.load();
    expect(b.config("helper")).toEqual({ targets: [{ accountId: "ollama", model: "helper-1b" }], keepLoadedMinutes: 30 });
  });

  it("plans the unload order: the slot's own old model, then main, then by size", () => {
    const loaded = [
      { accountId: "o", model: "h", sizeMb: 1000, slot: "helper" as const },
      { accountId: "o", model: "m", sizeMb: 8000, slot: "main" as const },
      { accountId: "o", model: "v-old", sizeMb: 3000, slot: "vision" as const },
    ];
    const p = planSlotLoad({ slot: "vision", target: { accountId: "o", model: "v-new" }, sizeMb: 4000, loaded, freeMb: 2000, marginMb: 2000 });
    expect(p.unload.map((x) => x.model)).toEqual(["v-old", "m"]);
    expect(p.fits).toBe(true);
    expect(slotTargets({ slots: { main: { targets: [{ accountId: "o", model: "m" }] } } }, "router").map((x) => x.slot)).toEqual(["main"]);
    void MB;
  });
});
