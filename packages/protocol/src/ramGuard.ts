/**
 * RAM guard next to Revit (roadmap/q-local-model.md, LM06). A local model that would push free RAM
 * below a safe margin while Revit runs is not loaded: the Core unloads the models it has loaded,
 * moves the request to the smaller advised model, or stops the request with a clear message.
 * The Shell's watcher (O16, `hw-watch`) and the probe feed the Core through `ramguard.report`.
 *
 * Settings are the person's at the desktop (DEVICE_NEVER_METHODS). No model id is in this file.
 */
import { z } from "zod";

export const RAM_GUARD_MARGIN_MIN_MB = 512;
export const RAM_GUARD_MARGIN_MAX_MB = 65536;

export const RAM_GUARD_ACTIONS = ["refuse", "switch"] as const;
/** What to do when a model does not fit: stop the request, or move it to a smaller one that does. */
export type RamGuardAction = (typeof RAM_GUARD_ACTIONS)[number];

export interface RamGuardSettings {
  enabled: boolean;
  /** Free RAM that must stay free after a model is loaded, in MB. */
  marginMb: number;
  /** Growth of Revit's working set that counts as pressure, in MB (sent to the Shell's watcher). */
  revitGrowthMb: number;
  /** When a model does not fit. */
  action: RamGuardAction;
  /** Unload the local models that are loaded when RAM runs low or Revit grows, and before a load that needs the room. */
  unloadOnPressure: boolean;
}

export const DEFAULT_RAM_GUARD: RamGuardSettings = { enabled: true, marginMb: 4096, revitGrowthMb: 1024, action: "switch", unloadOnPressure: true };

export const RamGuardSettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  marginMb: z.number().int().min(RAM_GUARD_MARGIN_MIN_MB).max(RAM_GUARD_MARGIN_MAX_MB).optional(),
  revitGrowthMb: z.number().int().min(RAM_GUARD_MARGIN_MIN_MB).max(RAM_GUARD_MARGIN_MAX_MB).optional(),
  action: z.enum(RAM_GUARD_ACTIONS).optional(),
  unloadOnPressure: z.boolean().optional(),
});

/** Memory now, as the Shell's probe reports it. `revitWorkingSetBytes` is null when Revit is not running. */
export interface RamSnapshot {
  totalRamBytes: number;
  freeRamBytes: number;
  revitWorkingSetBytes: number | null;
}

const bytes = z.number().min(0).max(2 ** 50);

export const RamGuardRequestSchemas = {
  /** The settings, the last memory report and the recent guard notes. UI only. */
  "ramguard.get": z.object({}),
  /** Changes some settings. UI only. */
  "ramguard.set": RamGuardSettingsPatchSchema,
  /** The Shell feeds the guard: a memory snapshot and, when the watcher fired, its event. UI only. */
  "ramguard.report": z.object({
    snapshot: z.object({ totalRamBytes: bytes, freeRamBytes: bytes, revitWorkingSetBytes: bytes.nullable() }),
    event: z.enum(["lowFreeRam", "revitGrowth"]).optional(),
  }),
};

export type RamGuardNoteKind = "refused" | "switched" | "unloaded" | "warning";

/** model.ramguard: why a local model was not loaded, was switched or was unloaded. Never the prompt. */
export interface RamGuardPayload {
  kind: RamGuardNoteKind;
  accountId: string;
  model: string;
  /** The model the request went to instead (kind "switched"). */
  to?: string;
  /** Models that were unloaded (kind "unloaded"). */
  unloaded?: string[];
  needMb: number;
  freeMb: number;
  marginMb: number;
  /** Revit's working set in MB; null when Revit is not running. */
  revitMb: number | null;
}

export interface RamGuardState {
  settings: RamGuardSettings;
  snapshot: (RamSnapshot & { at: string }) | null;
  /** Newest last. */
  recent: (RamGuardPayload & { at: string })[];
}

export interface RamGuardResults {
  "ramguard.get": RamGuardState;
  "ramguard.set": RamGuardState;
  "ramguard.report": RamGuardState;
}

/** The note shown in the run, in English (the UI has its own en/vi text from the payload). */
export function ramGuardNote(p: RamGuardPayload): string {
  const rv = p.revitMb === null ? "" : ` Revit uses ${Math.round(p.revitMb)} MB.`;
  const need = `${p.model} needs about ${Math.round(p.needMb)} MB, ${Math.round(p.freeMb)} MB are free, and ${p.marginMb} MB must stay free.${rv}`;
  switch (p.kind) {
    case "refused": return `Not loaded: ${need}`;
    case "switched": return `Switched to ${p.to ?? "a smaller model"}: ${need}`;
    case "unloaded": return `Unloaded ${(p.unloaded ?? []).join(", ") || "local models"} to keep RAM free for Revit.`;
    default: return `Low RAM: ${need}`;
  }
}
