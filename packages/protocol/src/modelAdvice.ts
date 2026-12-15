/**
 * Local model advice (LM04): a data file maps hardware tiers (RAM, VRAM) to advised local models. The file is
 * data, not code: no model tag is hard-coded in the app. The default is modelAdvice.json (shipped with the app
 * like addins.lock.json); a file with the same shape at `<data dir>/local-model/advice.json` replaces it
 * without an app release. Tiers are tried in order and the first whose `match` fits wins.
 */
import defaultAdvice from "./modelAdvice.json" with { type: "json" };

export type AdviceToolCalling = "native" | "template" | "unverified";

export interface AdviceModel {
  /** Tag to pull from the runtime (for example an Ollama tag). */
  tag: string;
  name: string;
  params: string;
  quant: string;
  /** File size in GB; also the memory the weights need. */
  sizeGb: number;
  /** Which memory holds the weights: graphics memory or system RAM. */
  pool: "ram" | "vram";
  /** Context window to load for this tier. */
  contextTokens: number;
  license: string;
  toolCalling: AdviceToolCalling;
  note?: string;
}

export interface AdviceMatch {
  minRamGb?: number;
  maxRamGb?: number;
  minVramGb?: number;
  maxVramGb?: number;
}

export interface AdviceTier {
  id: string;
  title: string;
  match: AdviceMatch;
  /** Preferred first. The first one that fits the free memory is advised, the others that fit are alternatives. */
  models: AdviceModel[];
}

export interface ModelAdviceFile {
  version: 1;
  /** Date of the last check of the list, YYYY-MM-DD. */
  updated: string;
  source?: string;
  /** GB kept free for the context, the runtime and the system next to the weights. */
  overheadGb: number;
  tiers: AdviceTier[];
}

export type ModelAdviceFileResult = { ok: true; file: ModelAdviceFile } | { ok: false; errors: string[] };

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Checks an unknown value (parsed JSON) and returns the typed advice file or every problem found. */
export function validateModelAdviceFile(input: unknown): ModelAdviceFileResult {
  const errors: string[] = [];
  if (!isObj(input)) return { ok: false, errors: ["advice file must be an object"] };
  if (input.version !== 1) errors.push("version must be 1");
  if (typeof input.updated !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.updated)) errors.push("updated must be YYYY-MM-DD");
  if (!num(input.overheadGb)) errors.push("overheadGb must be a number >= 0");
  if (!Array.isArray(input.tiers) || input.tiers.length === 0) return { ok: false, errors: [...errors, "tiers must be a non-empty array"] };
  const ids = new Set<string>();
  input.tiers.forEach((t, i) => {
    const at = `tiers[${i}]`;
    if (!isObj(t)) return void errors.push(`${at} must be an object`);
    if (typeof t.id !== "string" || !t.id) errors.push(`${at}.id is required`);
    else if (ids.has(t.id)) errors.push(`${at}.id "${t.id}" is used twice`);
    else ids.add(t.id);
    if (typeof t.title !== "string" || !t.title) errors.push(`${at}.title is required`);
    if (!isObj(t.match)) errors.push(`${at}.match must be an object`);
    else for (const k of ["minRamGb", "maxRamGb", "minVramGb", "maxVramGb"]) if (t.match[k] !== undefined && !num(t.match[k])) errors.push(`${at}.match.${k} must be a number >= 0`);
    if (!Array.isArray(t.models) || t.models.length === 0) return void errors.push(`${at}.models must be a non-empty array`);
    t.models.forEach((m, j) => {
      const ma = `${at}.models[${j}]`;
      if (!isObj(m)) return void errors.push(`${ma} must be an object`);
      for (const k of ["tag", "name", "params", "quant", "license"]) if (typeof m[k] !== "string" || !m[k]) errors.push(`${ma}.${k} is required`);
      if (!num(m.sizeGb) || m.sizeGb <= 0) errors.push(`${ma}.sizeGb must be a number > 0`);
      if (m.pool !== "ram" && m.pool !== "vram") errors.push(`${ma}.pool must be "ram" or "vram"`);
      if (typeof m.contextTokens !== "number" || !Number.isInteger(m.contextTokens) || m.contextTokens < 512) errors.push(`${ma}.contextTokens must be an integer >= 512`);
      if (m.toolCalling !== "native" && m.toolCalling !== "template" && m.toolCalling !== "unverified") errors.push(`${ma}.toolCalling must be native, template or unverified`);
    });
  });
  return errors.length ? { ok: false, errors } : { ok: true, file: input as unknown as ModelAdviceFile };
}

/** The advice file shipped with the app (the fallback when no replacement file is in the data folder). */
export const DEFAULT_MODEL_ADVICE: ModelAdviceFile = defaultAdvice as unknown as ModelAdviceFile;

/** The part of the hardware probe the advice needs (a subset of the Shell's `HardwareProbe`). */
export interface AdviceHardware {
  totalRamBytes: number;
  freeRamBytes: number;
  gpus: { name: string; dedicatedVramBytes: number; integrated: boolean }[];
}

export interface ModelAdviceResult {
  tierId: string;
  tierTitle: string;
  totalRamGb: number;
  freeRamGb: number;
  /** Graphics memory of the best real graphics card; 0 for integrated graphics (they use system RAM). */
  vramGb: number;
  /** The model to show for this PC; null when nothing fits the free memory. */
  advised: AdviceModel | null;
  /** Other models of the tier that fit, preferred first. */
  alternatives: AdviceModel[];
  /** Models of the tier that do not fit the free memory now, with the reason. */
  tooBig: { model: AdviceModel; needGb: number; haveGb: number; pool: "ram" | "vram" }[];
  /** True when nothing fits or the advised model has unverified tool calling: a cloud model is the better choice. */
  cloudAdvised: boolean;
  updated: string;
}
