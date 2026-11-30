/**
 * Vision "reader" models for the table reader (tables/scan.ts) and the page reader
 * (drawings/vision.ts): the live model lists filtered to image input. No model id in the code.
 */
import { supportsImages, type ModelInfo } from "@t3lab/protocol";
import type { ProviderRegistry } from "../providers/registry.js";

export interface ReaderAccount {
  accountId: string;
  label: string;
  where?: "this-pc" | "lan" | "cloud";
  host?: string;
  models: ModelInfo[];
  error?: string;
}

export const hostOf = (url: string | undefined): string | undefined => {
  try {
    return url ? new URL(url).host : undefined;
  } catch {
    return undefined;
  }
};

/** Image input from the model's capabilities, else the server's own probe (Ollama `/api/show`). */
export async function takesImages(reg: ProviderRegistry | undefined, accountId: string, m: ModelInfo): Promise<boolean> {
  if (supportsImages(m)) return true;
  const probe = (reg?.get(accountId) as { visionOf?: (model: string) => Promise<boolean | undefined> } | undefined)?.visionOf;
  return probe ? (await probe(m.id).catch(() => undefined)) === true : false;
}

/** The model as its account lists it now, and whether it takes images; undefined when the server is off or the model is gone. */
export async function readerModel(reg: ProviderRegistry | undefined, accountId: string, model: string): Promise<(ModelInfo & { images: boolean }) | undefined> {
  const adapter = reg?.get(accountId);
  if (!adapter) return undefined;
  let list: ModelInfo[];
  try {
    list = await adapter.listModels();
  } catch {
    return undefined; // the server is off: checked again when a run starts
  }
  const m = list.find((x) => x.id === model);
  if (!m) return undefined;
  return { ...m, images: await takesImages(reg, accountId, m) };
}

/** Every connected account with its models that take images. */
export async function listReaders(reg: ProviderRegistry | undefined): Promise<ReaderAccount[]> {
  if (!reg) return [];
  return Promise.all(
    reg.list().filter((a) => a.kind !== "mock").map(async (a) => {
      const host = hostOf(a.baseUrl);
      const base = { accountId: a.id, label: a.label, ...(a.where ? { where: a.where } : {}), ...(host ? { host } : {}) };
      try {
        const all = await reg.get(a.id)!.listModels();
        const models: ModelInfo[] = [];
        for (const m of all.slice(0, 200)) if (await takesImages(reg, a.id, m)) models.push(m);
        return { ...base, models };
      } catch (err) {
        return { ...base, models: [], error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
}
