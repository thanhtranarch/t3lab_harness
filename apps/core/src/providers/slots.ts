/**
 * Model slot manager (roadmap/q-local-model.md, LM19). Keeps model-slots.json (which account and
 * model each function uses), resolves a slot to a model the server lists now (its own, else the
 * slot it borrows from), and before a local model is loaded for a slot frees RAM in the slot order
 * (main first) so the RAM guard's margin next to Revit holds. No model id is in this code.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  MODEL_SLOTS, ModelSlotsSchema, isLocalWhere, planSlotLoad, slotTargets,
  type LoadedSlotModel, type ModelSlot, type ModelSlots, type ProviderAccount, type RamGuardSettings, type RamSnapshot, type SlotConfig, type SlotTarget, type SlotView,
} from "@t3lab/protocol";
import type { LocalModelOps } from "./ramGuard.js";

const MB = 1024 ** 2;

export interface SlotManagerOptions {
  file: string | null;
  account: (id: string) => ProviderAccount | undefined;
  /** The ids the server lists now; undefined when it does not answer. */
  listModels: (accountId: string) => Promise<string[] | undefined>;
  /** Model sizes and unload for local servers (Ollama's `ollamaOps`). */
  ops: LocalModelOps;
  /** The RAM guard's settings and the Shell's last memory report. */
  ram: () => { settings: RamGuardSettings; snapshot: RamSnapshot | null };
  /** Loads a model and keeps it for `minutes` (LocalModelService.warm). */
  load?: (target: SlotTarget, minutes: number | undefined) => Promise<void>;
}

export interface SlotAcquired {
  slot: ModelSlot;
  /** The slot whose model is used: the asked one, or the one it borrowed from. */
  from: ModelSlot;
  target: SlotTarget;
  /** Models unloaded to make room, in order. */
  unloaded: { accountId: string; model: string; slot?: ModelSlot }[];
}

export class SlotError extends Error {
  constructor(readonly code: "not_found" | "no_room", message: string) {
    super(message);
  }
}

export class SlotManager {
  private data: ModelSlots = { slots: {} };
  /** Which slot loaded which model (the server does not know slots). */
  private readonly bySlot = new Map<string, ModelSlot>();

  constructor(private readonly o: SlotManagerOptions) {}

  load(): void {
    if (!this.o.file || !existsSync(this.o.file)) return;
    try {
      const r = ModelSlotsSchema.safeParse(JSON.parse(readFileSync(this.o.file, "utf8")));
      if (r.success) this.data = r.data;
    } catch {
      // a broken file: no slots
    }
  }

  config(slot: ModelSlot): SlotConfig {
    return this.data.slots[slot] ?? { targets: [] };
  }

  set(slot: ModelSlot, config: SlotConfig): void {
    for (const t of config.targets) if (!this.o.account(t.accountId)) throw new SlotError("not_found", `Unknown provider account: ${t.accountId}`);
    if (config.targets.length || config.keepLoadedMinutes !== undefined) this.data.slots[slot] = config;
    else delete this.data.slots[slot];
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
    renameSync(tmp, this.o.file);
  }

  /** The first target of the slot (or of the slot it borrows from) whose model the server lists now. */
  async resolve(slot: ModelSlot): Promise<{ from: ModelSlot; target: SlotTarget } | undefined> {
    const lists = new Map<string, string[] | undefined>();
    for (const c of slotTargets(this.data, slot)) {
      if (!this.o.account(c.target.accountId)) continue;
      if (!lists.has(c.target.accountId)) lists.set(c.target.accountId, await this.o.listModels(c.target.accountId).catch(() => undefined));
      if (lists.get(c.target.accountId)?.includes(c.target.model)) return { from: c.slot, target: c.target };
    }
    return undefined;
  }

  private localAccounts(): string[] {
    const ids = new Set<string>();
    for (const s of MODEL_SLOTS) for (const t of this.data.slots[s]?.targets ?? []) {
      const a = this.o.account(t.accountId);
      if (a && a.kind === "ollama" && isLocalWhere(a.where)) ids.add(a.id);
    }
    return [...ids];
  }

  private async loadedNow(): Promise<LoadedSlotModel[]> {
    const out: LoadedSlotModel[] = [];
    for (const id of this.localAccounts()) {
      const list = await this.o.ops.loaded(id).catch(() => []);
      for (const m of list) {
        const slot = this.bySlot.get(`${id}|${m.id}`);
        out.push({ accountId: id, model: m.id, sizeMb: m.sizeBytes / MB, ...(slot ? { slot } : {}) });
      }
    }
    return out;
  }

  /**
   * Gets the slot's model ready: resolves it, and for a local Ollama model next to Revit unloads other
   * slots' models first (main first) so free RAM stays above the RAM guard's margin. Refuses when even
   * that is not enough. A cloud model or a server that does not report sizes is used as it is.
   */
  async acquire(slot: ModelSlot): Promise<SlotAcquired> {
    const r = await this.resolve(slot);
    if (!r) throw new SlotError("not_found", `No model for the ${slot} slot: set one in Settings → Local model → Model slots, or start its server.`);
    const unloaded: SlotAcquired["unloaded"] = [];
    const a = this.o.account(r.target.accountId);
    const ram = this.o.ram();
    const snap = ram.snapshot;
    if (a && a.kind === "ollama" && isLocalWhere(a.where) && ram.settings.enabled && snap && snap.revitWorkingSetBytes !== null) {
      const installed = await this.o.ops.installed(a.id).catch(() => []);
      const size = installed.find((m) => m.id === r.target.model || m.id === `${r.target.model}:latest`)?.sizeBytes;
      if (size !== undefined) {
        const plan = planSlotLoad({ slot, target: r.target, sizeMb: size / MB, loaded: await this.loadedNow(), freeMb: snap.freeRamBytes / MB, marginMb: ram.settings.marginMb });
        if (!plan.fits) {
          throw new SlotError("no_room", `Not loaded, to keep Revit running: the ${slot} model ${r.target.model} needs about ${Math.round(size / MB)} MB and the other models give back too little. Close something or pick a smaller model for this slot.`);
        }
        for (const m of plan.unload) {
          await this.o.ops.unload(m.accountId, m.model).catch(() => undefined);
          this.bySlot.delete(`${m.accountId}|${m.model}`);
          unloaded.push({ accountId: m.accountId, model: m.model, ...(m.slot ? { slot: m.slot } : {}) });
        }
      }
    }
    this.bySlot.set(`${r.target.accountId}|${r.target.model}`, slot);
    await this.o.load?.(r.target, this.config(r.from).keepLoadedMinutes).catch(() => undefined);
    return { slot, from: r.from, target: r.target, unloaded };
  }

  async views(): Promise<SlotView[]> {
    const loaded = await this.loadedNow();
    const out: SlotView[] = [];
    for (const slot of MODEL_SLOTS) {
      const r = await this.resolve(slot);
      out.push({
        slot,
        config: this.config(slot),
        ...(r
          ? { resolved: { slot: r.from, target: r.target, loaded: loaded.some((m) => m.accountId === r.target.accountId && (m.model === r.target.model || m.model === `${r.target.model}:latest`)) } }
          : { missing: this.config(slot).targets.length ? "its models are not listed by their servers now" : "no model set" }),
      });
    }
    return out;
  }
}
