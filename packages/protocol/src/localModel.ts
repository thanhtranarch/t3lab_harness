/**
 * The free local model (roadmap/q-local-model.md): first-run choice and model packs (LM03), context,
 * warm-up and keep-loaded (LM05), offline and team-share packs (LM17). No model id is in this file:
 * packs come from a manifest, models from the server's own list.
 *
 * Every method is the person's at the desktop (DEVICE_NEVER_METHODS), never the CLI.
 */
import { z } from "zod";
import type { ModelAdviceResult } from "./modelAdvice.js";
import type { ModelPackKind, ModelPackStage } from "./modelPacks.js";

/** First run, step "AI" (Q.4.2): a free local model, a cloud account, or both (local first, cloud for hard tasks). */
export const LOCAL_MODEL_CHOICES = ["local", "cloud", "both"] as const;
export type LocalModelChoice = (typeof LOCAL_MODEL_CHOICES)[number];

export interface LocalModelSettings {
  /** The first-run choice; unset until the person picks. */
  choice?: LocalModelChoice;
  /** Background packs (Standard): asked once (QLM10); unset = not asked yet. */
  backgroundPacks?: "yes" | "no";
  /** Load the model when a chat that uses it opens, so the first message has no load wait (LM05). */
  warmOnOpen: boolean;
  /** Minutes a local model stays loaded while a chat that uses it is open (LM05). */
  keepLoadedChatMinutes: number;
  /** Minutes it stays loaded after other use (summaries, background jobs). */
  keepLoadedMinutes: number;
  /** Pack download limit in KB/s; 0 = no limit. */
  maxKBps: number;
  /** Offer a cloud model when a local model's first token takes longer than this, in seconds; 0 = off (LM08). */
  slowFirstTokenSec: number;
}

export const DEFAULT_LOCAL_MODEL_SETTINGS: LocalModelSettings = {
  warmOnOpen: true,
  keepLoadedChatMinutes: 20,
  keepLoadedMinutes: 5,
  maxKBps: 0,
  slowFirstTokenSec: 90,
};

export const LocalModelSettingsPatchSchema = z.object({
  choice: z.enum(LOCAL_MODEL_CHOICES).optional(),
  backgroundPacks: z.enum(["yes", "no"]).optional(),
  warmOnOpen: z.boolean().optional(),
  keepLoadedChatMinutes: z.number().int().min(0).max(24 * 60).optional(),
  keepLoadedMinutes: z.number().int().min(0).max(24 * 60).optional(),
  maxKBps: z.number().int().min(0).max(10_000_000).optional(),
  slowFirstTokenSec: z.number().int().min(0).max(3600).optional(),
});

/** The part of the Shell's hardware probe the Core uses (LM04): memory, graphics, disk and network. */
export const LocalProbeSchema = z.object({
  totalRamBytes: z.number().min(0).max(2 ** 50),
  freeRamBytes: z.number().min(0).max(2 ** 50),
  gpus: z.array(z.object({ name: z.string().max(300), dedicatedVramBytes: z.number().min(0).max(2 ** 50), integrated: z.boolean() })).max(16),
  freeDiskBytes: z.number().min(0).max(2 ** 60).nullable().optional(),
  meteredNetwork: z.boolean().nullable().optional(),
});
export type LocalProbe = z.infer<typeof LocalProbeSchema>;

/** "queued": waits for the pack that downloads now. */
export type PackStateName = "not-installed" | "partial" | "queued" | "downloading" | "paused" | "installed";

export interface LocalPackView {
  id: string;
  title: string;
  kind: ModelPackKind;
  stage: ModelPackStage;
  license: { name: string; url?: string };
  minRamGb: number;
  /** Download size in bytes. */
  size: number;
  /** Fits the installed RAM of this PC (minRamGb); unknown without a probe. */
  fits?: boolean;
  /** The IT policy allows this pack (LM17). */
  allowed: boolean;
  state: PackStateName;
  /** Bytes on disk. */
  done: number;
  error?: string;
}

export interface LocalModelState {
  settings: LocalModelSettings;
  /** Advice for this PC (LM04), from the last probe or the Core's own memory reading. */
  advice: ModelAdviceResult | null;
  manifest: {
    /** Where the pack list came from: the newest release, a file the person imported, or none yet. */
    source: "release" | "file" | "none";
    at?: string;
    error?: string;
  };
  packs: LocalPackView[];
  /** The built-in runtime (LM15): the worker's llm part. */
  builtin: { state: "not-installed" | "stopped" | "starting" | "running"; error?: string };
  /** Ollama pulls started from Settings (LM05), newest first. */
  pulls: OllamaPullStatus[];
  /** The IT policy: the local model is allowed, and where packs may come from (LM17). */
  policy: { allowed: boolean; source: "internet" | "share" };
  /** Packs import from this team folder or share (Team sync folder or IT policy), when set. */
  shareFolder?: string;
}

export interface OllamaPullStatus {
  accountId: string;
  model: string;
  state: "pulling" | "done" | "failed" | "stopped";
  status: string;
  total?: number;
  completed?: number;
  error?: string;
}

export interface WarmResult {
  accountId: string;
  model: string;
  loaded: boolean;
  alreadyLoaded: boolean;
  /** Load time in ms (0 when it was already loaded). */
  ms: number;
  /** Minutes it stays loaded now. */
  keepMinutes: number;
}

export const LocalModelRequestSchemas = {
  /** Settings, advice for this PC, packs and their downloads. `probe`: the Shell's hardware probe, when the UI has one. */
  "localModel.state": z.object({ probe: LocalProbeSchema.optional() }),
  "localModel.setSettings": LocalModelSettingsPatchSchema,
  /** Fetches the pack list from the newest release (the person's click; IT policy may forbid the Internet). */
  "localModel.refreshManifest": z.object({}),
  /** Starts or resumes a pack download; one at a time. */
  "localModel.installPack": z.object({ packId: z.string().min(1).max(64), allowMetered: z.boolean().optional() }),
  "localModel.pausePack": z.object({ packId: z.string().min(1).max(64) }),
  "localModel.removePack": z.object({ packId: z.string().min(1).max(64) }),
  /**
   * Offline and team packs (LM17): a folder (a share or the Team sync folder) or a zip file with
   * model-packs.json and the pack folders. Every file is checked against the manifest's SHA-256.
   */
  "localModel.importPacks": z.object({ path: z.string().min(1).max(2000), packIds: z.array(z.string().min(1).max(64)).max(50).optional() }),
  /** Loads a model now (warm-up) and keeps it loaded; `chatOpen` uses the longer keep time (LM05). */
  "localModel.warm": z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300), chatOpen: z.boolean().optional() }),
  /** Ollama: pull a model by its tag (typed by the person or from the advice file), with progress. */
  "localModel.ollamaPull": z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300) }),
  "localModel.ollamaPullStop": z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300) }),
  /** Ollama: a copy of the model with `num_ctx` set (its default is 4,096 tokens), so the /v1 path gets the window. */
  "localModel.ollamaContext": z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300), contextTokens: z.number().int().min(2048).max(1_048_576) }),
};

export interface LocalModelResults {
  "localModel.state": LocalModelState;
  "localModel.setSettings": LocalModelState;
  "localModel.refreshManifest": LocalModelState;
  "localModel.installPack": LocalModelState;
  "localModel.pausePack": LocalModelState;
  "localModel.removePack": LocalModelState;
  "localModel.importPacks": { imported: string[]; skipped: { id: string; reason: string }[]; state: LocalModelState };
  "localModel.warm": WarmResult;
  "localModel.ollamaPull": LocalModelState;
  "localModel.ollamaPullStop": LocalModelState;
  "localModel.ollamaContext": { model: string; contextTokens: number; created: boolean };
}

/** The Ollama model name with a context, derived from the person's model name (no model id in code). */
export function ollamaContextName(model: string, contextTokens: number): string {
  const [name, tag] = model.includes(":") ? [model.slice(0, model.lastIndexOf(":")), model.slice(model.lastIndexOf(":") + 1)] : [model, "latest"];
  const k = contextTokens % 1024 === 0 ? `${contextTokens / 1024}k` : String(contextTokens);
  return `${name}:${tag.replace(/-ctx\d+k?$/, "")}-ctx${k}`;
}
