/**
 * Local model advice (LM04). Takes the hardware probe (the Shell's `hw_probe`, O16) and the advice data file
 * and returns the model to show for this PC. No model tag is in this code: tags, sizes and licences come from
 * the file. The file is the one shipped in the protocol package, or `<data dir>/local-model/advice.json` when
 * it exists and is valid (so the list can change without an app release).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_MODEL_ADVICE,
  validateModelAdviceFile,
  type AdviceHardware,
  type AdviceMatch,
  type AdviceModel,
  type ModelAdviceFile,
  type ModelAdviceResult,
} from "@t3lab/protocol";

const GB = 1024 ** 3;
/** A card with less than this is the 128 MB window of an integrated GPU, not graphics memory for a model. */
const MIN_REAL_VRAM_GB = 2;

export function adviceFilePath(dataDir: string): string {
  return join(dataDir, "local-model", "advice.json");
}

/** The replacement file in the data folder if it is valid, else the shipped one. `problems` says why a file was skipped. */
export function loadModelAdvice(dataDir?: string): { file: ModelAdviceFile; fromDataDir: boolean; problems: string[] } {
  if (dataDir) {
    const p = adviceFilePath(dataDir);
    if (existsSync(p)) {
      try {
        const r = validateModelAdviceFile(JSON.parse(readFileSync(p, "utf8")));
        if (r.ok) return { file: r.file, fromDataDir: true, problems: [] };
        return { file: DEFAULT_MODEL_ADVICE, fromDataDir: false, problems: r.errors };
      } catch (e) {
        return { file: DEFAULT_MODEL_ADVICE, fromDataDir: false, problems: [`${p}: ${(e as Error).message}`] };
      }
    }
  }
  return { file: DEFAULT_MODEL_ADVICE, fromDataDir: false, problems: [] };
}

function vramGbOf(hw: AdviceHardware): number {
  let best = 0;
  for (const g of hw.gpus) {
    if (g.integrated) continue;
    const gb = g.dedicatedVramBytes / GB;
    if (gb >= MIN_REAL_VRAM_GB && gb > best) best = gb;
  }
  return best;
}

function matches(m: AdviceMatch, ramGb: number, vramGb: number): boolean {
  return (m.minRamGb === undefined || ramGb >= m.minRamGb)
    && (m.maxRamGb === undefined || ramGb < m.maxRamGb)
    && (m.minVramGb === undefined || vramGb >= m.minVramGb)
    && (m.maxVramGb === undefined || vramGb < m.maxVramGb);
}

/** Advice for this PC: the tier by installed RAM and VRAM, then the model by free memory now. */
export function adviseModel(hw: AdviceHardware, file: ModelAdviceFile = DEFAULT_MODEL_ADVICE): ModelAdviceResult {
  // Installed RAM is reported a little under the nominal size (a "32 GB" laptop shows about 31.6): round to 0.5 GB.
  const totalRamGb = Math.round((hw.totalRamBytes / GB) * 2) / 2;
  const freeRamGb = hw.freeRamBytes / GB;
  const vramGb = vramGbOf(hw);
  const tier = file.tiers.find((t) => matches(t.match, totalRamGb, vramGb)) ?? file.tiers[file.tiers.length - 1]!;
  const fitting: AdviceModel[] = [];
  const tooBig: ModelAdviceResult["tooBig"] = [];
  for (const model of tier.models) {
    const haveGb = model.pool === "vram" ? vramGb : freeRamGb;
    const needGb = model.sizeGb + (model.pool === "ram" ? file.overheadGb : 1);
    if (haveGb >= needGb) fitting.push(model);
    else tooBig.push({ model, needGb, haveGb: Math.round(haveGb * 10) / 10, pool: model.pool });
  }
  const advised = fitting[0] ?? null;
  return {
    tierId: tier.id,
    tierTitle: tier.title,
    totalRamGb,
    freeRamGb: Math.round(freeRamGb * 10) / 10,
    vramGb: Math.round(vramGb * 10) / 10,
    advised,
    alternatives: fitting.slice(1),
    tooBig,
    cloudAdvised: !advised || advised.toolCalling === "unverified",
    updated: file.updated,
  };
}
