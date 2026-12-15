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

export interface ModelPack {
  id: string;
  title: string;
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

/** Total download size of a pack in bytes. */
export function modelPackSize(pack: ModelPack): number {
  return pack.files.reduce((n, f) => n + f.size, 0);
}
