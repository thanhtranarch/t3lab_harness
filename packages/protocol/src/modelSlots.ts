/**
 * Model slots (roadmap/q-local-model.md, LM19): one small model per function instead of one big
 * model for everything. Each slot names an account and a model the person picked from the
 * server's live list (no model id is in this file), how long it stays loaded, and other models to
 * try when that one is missing. On a PC with Revit, the slot manager loads them in an order that
 * keeps RAM free: a slot that needs room unloads other slots first, the main chat model before the
 * small ones (it is the biggest and the chat loads it again when it is needed).
 */
import { z } from "zod";

export const MODEL_SLOTS = ["router", "embed", "rerank", "helper", "ocr", "vision", "main", "speech"] as const;
export type ModelSlot = (typeof MODEL_SLOTS)[number];

/** Which loaded slot is unloaded first when another slot needs room: the biggest and easiest to load again first. */
export const SLOT_UNLOAD_ORDER: readonly ModelSlot[] = ["main", "vision", "ocr", "helper", "speech", "rerank", "router", "embed"];

/** When a slot has no model of its own (or its models are missing), the slot it borrows from. */
export const SLOT_BORROWS: Partial<Record<ModelSlot, ModelSlot>> = { router: "helper", helper: "main", ocr: "vision", vision: "main" };

export const SlotTargetSchema = z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300) });
export type SlotTarget = z.infer<typeof SlotTargetSchema>;

export const SlotConfigSchema = z.object({
  /** Tried in order: the first whose model the server lists is used. */
  targets: z.array(SlotTargetSchema).max(4).default([]),
  /** Minutes the model stays loaded after use; missing: Settings → Local model's time. */
  keepLoadedMinutes: z.number().int().min(0).max(24 * 60).optional(),
});
export type SlotConfig = z.infer<typeof SlotConfigSchema>;

export const ModelSlotsSchema = z.object({
  slots: z.record(z.enum(MODEL_SLOTS), SlotConfigSchema).default({}),
});
export type ModelSlots = z.infer<typeof ModelSlotsSchema>;

/** A model that is loaded now, with the slot it serves (unknown slot: loaded by a chat or another program). */
export interface LoadedSlotModel {
  accountId: string;
  model: string;
  sizeMb: number;
  slot?: ModelSlot;
}

export interface SlotLoadPlan {
  fits: boolean;
  /** Models to unload first, in order. */
  unload: LoadedSlotModel[];
  /** Free RAM after the unloads and the load, in MB. */
  freeAfterMb: number;
}

const unloadRank = (m: LoadedSlotModel): number => {
  const i = m.slot ? SLOT_UNLOAD_ORDER.indexOf(m.slot) : -1;
  // A model of no slot (a chat loaded it) goes with "main".
  return i < 0 ? 0 : i;
};

/**
 * Plans loading `want` (size in MB) for `slot`: what to unload so that free RAM stays above the margin.
 * Unloads in SLOT_UNLOAD_ORDER (main first), biggest first within a rank, and never the model itself.
 */
export function planSlotLoad(i: { slot: ModelSlot; target: SlotTarget; sizeMb: number; loaded: LoadedSlotModel[]; freeMb: number; marginMb: number }): SlotLoadPlan {
  const same = (m: LoadedSlotModel) => m.accountId === i.target.accountId && m.model === i.target.model;
  if (i.loaded.some(same)) return { fits: true, unload: [], freeAfterMb: i.freeMb };
  let free = i.freeMb;
  const unload: LoadedSlotModel[] = [];
  const order = i.loaded.filter((m) => !same(m) && m.slot !== i.slot).sort((a, b) => unloadRank(a) - unloadRank(b) || b.sizeMb - a.sizeMb);
  // The slot's own older model goes first of all: the slot gets a new one.
  const own = i.loaded.filter((m) => !same(m) && m.slot === i.slot);
  for (const m of [...own, ...order]) {
    if (free - i.sizeMb >= i.marginMb) break;
    unload.push(m);
    free += m.sizeMb;
  }
  const fits = free - i.sizeMb >= i.marginMb;
  return { fits, unload: fits ? unload : [], freeAfterMb: fits ? free - i.sizeMb : i.freeMb - i.sizeMb };
}

/** The targets to try for a slot, its own first, then the slots it borrows from (no loops). */
export function slotTargets(slots: ModelSlots, slot: ModelSlot): { slot: ModelSlot; target: SlotTarget }[] {
  const out: { slot: ModelSlot; target: SlotTarget }[] = [];
  const seen = new Set<ModelSlot>();
  for (let s: ModelSlot | undefined = slot; s && !seen.has(s); s = SLOT_BORROWS[s]) {
    seen.add(s);
    for (const t of slots.slots[s]?.targets ?? []) out.push({ slot: s, target: t });
  }
  return out;
}

export interface SlotView {
  slot: ModelSlot;
  config: SlotConfig;
  /** The model the slot would use now (its own or borrowed), when one is there. */
  resolved?: { slot: ModelSlot; target: SlotTarget; loaded: boolean };
  /** Why none is there. */
  missing?: string;
}

export const ModelSlotsRequestSchemas = {
  "modelSlots.get": z.object({}),
  "modelSlots.set": z.object({ slot: z.enum(MODEL_SLOTS), config: SlotConfigSchema }),
};

export interface ModelSlotsResults {
  "modelSlots.get": { slots: SlotView[] };
  "modelSlots.set": { slots: SlotView[] };
}
