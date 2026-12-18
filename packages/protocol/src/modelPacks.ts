/**
 * Model pack manifest (Q.4.2 / LM16): which local model packs exist, their files, URLs, SHA-256, size,
 * licence and minimum RAM. Fetched from the newest release like addins.lock.json, so it can change without an
 * app release. No model id or URL is hard-coded in the app: they come only from a manifest.
 */

export interface ModelPackFile {
  /** Relative path inside the pack folder, forward slashes, no "..". */
  path: string;
  url: string;
  /** Lower-case hex SHA-256 of the whole file. */
  sha256: string;
  size: number;
}

export interface ModelPackLicense {
  name: string;
  url?: string;
}

/** What a pack's model does (the slot it fills, Q.4.3 / LM19). Default "chat". */
export type ModelPackKind = "chat" | "embed" | "rerank" | "vision" | "speech";
export const MODEL_PACK_KINDS: readonly ModelPackKind[] = ["chat", "embed", "rerank", "vision", "speech"];

/**
 * When a pack is fetched at first run (Q.4.2, QLM10): "starter" at once when the user picks a local model,
 * "background" after it and asked once, "optional" only on the user's click. Default "optional".
 */
export type ModelPackStage = "starter" | "background" | "optional";
export const MODEL_PACK_STAGES: readonly ModelPackStage[] = ["starter", "background", "optional"];

/**
 * Runtime settings of the pack's model (O18), written next to it as t3lab-runtime.json and read by the
 * built-in server: CPU threads (default the physical cores), execution provider (default "cpu"), the
 * context to load, and whether the KV cache of a stable prompt head is reused (default true).
 */
export interface ModelPackSettings {
  threads?: number;
  provider?: string;
  contextTokens?: number;
  reusePrefix?: boolean;
}

export interface ModelPack {
  id: string;
  title: string;
  kind?: ModelPackKind;
  stage?: ModelPackStage;
  settings?: ModelPackSettings;
  /** What runs the files (for example a runtime name the app knows). */
  runtime: string;
  license: ModelPackLicense;
  /** Minimum RAM in GB to run the pack. */
  minRamGb: number;
  files: ModelPackFile[];
}

export interface ModelPackManifest {
  version: 1;
  packs: ModelPack[];
}

export type ModelPackManifestResult = { ok: true; manifest: ModelPackManifest } | { ok: false; errors: string[] };

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SHA_RE = /^[0-9a-f]{64}$/;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function safeRelPath(p: string): boolean {
  if (!p || p.startsWith("/") || p.includes("\\") || /^[a-zA-Z]:/.test(p)) return false;
  return p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

function httpUrl(u: unknown): u is string {
  if (typeof u !== "string") return false;
  try {
    const p = new URL(u).protocol;
    return p === "https:" || p === "http:";
  } catch {
    return false;
  }
}

/** Checks an unknown value (parsed JSON) and returns the typed manifest or every problem found. */
export function validateModelPackManifest(input: unknown): ModelPackManifestResult {
  const errors: string[] = [];
  if (!isObj(input)) return { ok: false, errors: ["manifest must be an object"] };
  if (input.version !== 1) errors.push("version must be 1");
  if (!Array.isArray(input.packs)) return { ok: false, errors: [...errors, "packs must be an array"] };
  const packs: ModelPack[] = [];
  const ids = new Set<string>();
  input.packs.forEach((raw, i) => {
    const at = `packs[${i}]`;
    if (!isObj(raw)) return void errors.push(`${at} must be an object`);
    const id = raw.id;
    if (typeof id !== "string" || !ID_RE.test(id)) errors.push(`${at}.id must be a short lower-case id`);
    else if (ids.has(id)) errors.push(`${at}.id "${id}" is used twice`);
    else ids.add(id);
    if (typeof raw.title !== "string" || !raw.title) errors.push(`${at}.title is required`);
    if (typeof raw.runtime !== "string" || !raw.runtime) errors.push(`${at}.runtime is required`);
    if (raw.kind !== undefined && !MODEL_PACK_KINDS.includes(raw.kind as ModelPackKind)) errors.push(`${at}.kind must be one of ${MODEL_PACK_KINDS.join(", ")}`);
    if (raw.stage !== undefined && !MODEL_PACK_STAGES.includes(raw.stage as ModelPackStage)) errors.push(`${at}.stage must be one of ${MODEL_PACK_STAGES.join(", ")}`);
    if (raw.settings !== undefined) {
      const s = raw.settings;
      if (!isObj(s)) errors.push(`${at}.settings must be an object`);
      else {
        if (s.threads !== undefined && (typeof s.threads !== "number" || !Number.isInteger(s.threads) || s.threads < 1 || s.threads > 256)) errors.push(`${at}.settings.threads must be an integer 1..256`);
        if (s.provider !== undefined && (typeof s.provider !== "string" || !/^[a-z0-9_-]{1,32}$/i.test(s.provider))) errors.push(`${at}.settings.provider must be a short name`);
        if (s.contextTokens !== undefined && (typeof s.contextTokens !== "number" || !Number.isInteger(s.contextTokens) || s.contextTokens < 512)) errors.push(`${at}.settings.contextTokens must be an integer >= 512`);
        if (s.reusePrefix !== undefined && typeof s.reusePrefix !== "boolean") errors.push(`${at}.settings.reusePrefix must be true or false`);
      }
    }
    const lic = raw.license;
    if (!isObj(lic) || typeof lic.name !== "string" || !lic.name) errors.push(`${at}.license.name is required`);
    else if (lic.url !== undefined && !httpUrl(lic.url)) errors.push(`${at}.license.url must be an http(s) URL`);
    if (typeof raw.minRamGb !== "number" || !Number.isFinite(raw.minRamGb) || raw.minRamGb < 0) errors.push(`${at}.minRamGb must be a number >= 0`);
    const files: ModelPackFile[] = [];
    if (!Array.isArray(raw.files) || raw.files.length === 0) errors.push(`${at}.files must be a non-empty array`);
    else {
      const paths = new Set<string>();
      raw.files.forEach((fr, j) => {
        const fa = `${at}.files[${j}]`;
        if (!isObj(fr)) return void errors.push(`${fa} must be an object`);
        if (typeof fr.path !== "string" || !safeRelPath(fr.path)) errors.push(`${fa}.path must be a relative path without ".."`);
        else if (paths.has(fr.path)) errors.push(`${fa}.path "${fr.path}" is used twice`);
        else paths.add(fr.path);
        if (!httpUrl(fr.url)) errors.push(`${fa}.url must be an http(s) URL`);
        if (typeof fr.sha256 !== "string" || !SHA_RE.test(fr.sha256)) errors.push(`${fa}.sha256 must be 64 lower-case hex characters`);
        if (typeof fr.size !== "number" || !Number.isInteger(fr.size) || fr.size <= 0) errors.push(`${fa}.size must be a positive integer`);
        files.push(fr as unknown as ModelPackFile);
      });
    }
    packs.push({ ...(raw as unknown as ModelPack), files });
  });
  return errors.length ? { ok: false, errors } : { ok: true, manifest: { version: 1, packs } };
}

/** The kind and stage of a pack with their defaults. */
export const packKind = (p: Pick<ModelPack, "kind">): ModelPackKind => p.kind ?? "chat";
export const packStage = (p: Pick<ModelPack, "stage">): ModelPackStage => p.stage ?? "optional";

/** Total download size of a pack in bytes. */
export function modelPackSize(pack: ModelPack): number {
  return pack.files.reduce((n, f) => n + f.size, 0);
}
