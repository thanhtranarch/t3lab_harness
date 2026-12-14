/**
 * Company packs (card BK18). A company pack is authored on a PC (a folder with `pack.json` and the
 * files it names, or made in the app into <data>/company-packs/<id>/) and published to the Team sync
 * folder's `packs/<id>/`. Other PCs read it there as the "team" layer; it is read-only for them: the
 * app never writes into a pack it did not publish, and a PC that only follows (role or IT policy)
 * cannot publish. The pack is copied file to file on the network share: it is never uploaded.
 *
 * Publishing stamps `publishedBy` and `publishedAt` in the copy's manifest, refuses a version that is
 * not higher than the one in the folder, refuses files that hold something that looks like a key,
 * and keeps the version it replaces in `packs/.history/<id>-<version>/`.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import {
  KNOWLEDGE_PACK_FILE,
  KNOWLEDGE_PACK_SCHEMA,
  comparePackVersions,
  parseKnowledgePackManifest,
  parseRulePack,
  scanRefusal,
  scanValues,
  type KnowledgePackManifest,
  type PackDraft,
  type TeamAuthor,
} from "@t3lab/protocol";

export class PackError extends Error {
  constructor(readonly code: "bad_request" | "not_found" | "forbidden", message: string) {
    super(message);
  }
}

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** The files a manifest names, checked: inside the folder, present, small, free of keys. Throws PackError with the first problem. */
export function readPackSource(dir: string): { manifest: KnowledgePackManifest; files: string[] } {
  const manifestFile = join(dir, KNOWLEDGE_PACK_FILE);
  if (!existsSync(manifestFile)) throw new PackError("bad_request", `No ${KNOWLEDGE_PACK_FILE} in ${dir}.`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestFile, "utf8").replace(/^﻿/, ""));
  } catch (err) {
    throw new PackError("bad_request", `${KNOWLEDGE_PACK_FILE} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const m = parseKnowledgePackManifest(raw);
  if (!m.ok) throw new PackError("bad_request", `${KNOWLEDGE_PACK_FILE}: ${m.errors[0]}`);
  const base = resolve(dir);
  const files: string[] = [];
  for (const rel of [...m.manifest.rules, ...m.manifest.glossary, ...m.manifest.skills]) {
    const abs = resolve(base, rel);
    if (!abs.startsWith(base + sep)) throw new PackError("bad_request", `${rel}: outside the pack folder.`);
    if (!existsSync(abs) || !statSync(abs).isFile()) throw new PackError("bad_request", `${rel}: file not found.`);
    if (statSync(abs).size > MAX_FILE_BYTES) throw new PackError("bad_request", `${rel}: file is too big.`);
    const text = readFileSync(abs, "utf8");
    if (m.manifest.rules.includes(rel)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text.replace(/^﻿/, ""));
      } catch {
        throw new PackError("bad_request", `${rel}: not valid JSON.`);
      }
      const r = parseRulePack(parsed);
      if (!r.ok) throw new PackError("bad_request", `${rel}: ${r.errors[0]}`);
    }
    const scan = scanValues(text);
    if (scan.findings.length) throw new PackError("bad_request", scanRefusal(scan.findings, rel));
    files.push(rel);
  }
  return { manifest: m.manifest, files: [...new Set(files)] };
}

/** The company packs made in the app, with the version the Team sync folder has. */
export function listDrafts(draftsDir: string | null, teamPacksDir: string | null): PackDraft[] {
  if (!draftsDir || !existsSync(draftsDir)) return [];
  const out: PackDraft[] = [];
  for (const name of readdirSync(draftsDir).sort()) {
    try {
      const dir = join(draftsDir, name);
      const m = parseKnowledgePackManifest(JSON.parse(readFileSync(join(dir, KNOWLEDGE_PACK_FILE), "utf8").replace(/^﻿/, "")));
      if (!m.ok) continue;
      const pub = teamPacksDir ? readVersion(join(teamPacksDir, m.manifest.id)) : undefined;
      out.push({ id: m.manifest.id, version: m.manifest.version, title: m.manifest.title, licence: m.manifest.licence, dir, ...(pub ? { published: pub } : {}) });
    } catch {
      /* not a pack folder */
    }
  }
  return out;
}

function readVersion(packDir: string): string | undefined {
  try {
    const m = parseKnowledgePackManifest(JSON.parse(readFileSync(join(packDir, KNOWLEDGE_PACK_FILE), "utf8").replace(/^﻿/, "")));
    return m.ok ? m.manifest.version : undefined;
  } catch {
    return undefined;
  }
}

export interface CreatePackInput {
  id: string;
  title: string;
  version: string;
  licence: string;
  description?: string | undefined;
  /** One rule file's text (`t3lab.rules/1`), saved as rules/<id>.json. */
  rules?: string | undefined;
}

/** Makes a company pack on this PC from what the Settings page asks for. Replaces a draft with the same id. */
export function createDraft(draftsDir: string, input: CreatePackInput): PackDraft {
  if (!ID.test(input.id)) throw new PackError("bad_request", "Pack ids are lower-case letters, digits and '-'.");
  const rules = input.rules?.trim() ? ["rules/rules.json"] : [];
  const manifest = {
    schema: KNOWLEDGE_PACK_SCHEMA,
    id: input.id,
    version: input.version,
    title: input.title,
    ...(input.description ? { description: input.description } : {}),
    licence: input.licence,
    rules,
  };
  const check = parseKnowledgePackManifest(manifest);
  if (!check.ok) throw new PackError("bad_request", check.errors[0]!);
  const dir = join(draftsDir, input.id);
  const tmp = join(draftsDir, `.tmp-${input.id}-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(join(tmp, "rules"), { recursive: true });
  if (rules.length) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.rules!.replace(/^﻿/, ""));
    } catch {
      rmSync(tmp, { recursive: true, force: true });
      throw new PackError("bad_request", "The rule file is not valid JSON.");
    }
    const r = parseRulePack(parsed);
    if (!r.ok) {
      rmSync(tmp, { recursive: true, force: true });
      throw new PackError("bad_request", `Rule file: ${r.errors[0]}`);
    }
    writeFileSync(join(tmp, "rules", "rules.json"), JSON.stringify(parsed, null, 2));
  }
  writeFileSync(join(tmp, KNOWLEDGE_PACK_FILE), JSON.stringify(check.manifest, null, 2));
  try {
    readPackSource(tmp);
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  rmSync(dir, { recursive: true, force: true });
  renameSync(tmp, dir);
  return { id: input.id, version: input.version, title: input.title, licence: input.licence, dir };
}

export interface PublishOptions {
  /** The pack's folder on this PC. */
  srcDir: string;
  /** <team folder>/packs */
  teamPacksDir: string;
  /** "publish" only: a member who follows cannot. */
  role: "publish" | "follow";
  me: TeamAuthor;
  now?: () => Date;
}

/** Copies a pack into the Team sync folder. Returns the published manifest. */
export function publishPack(o: PublishOptions): KnowledgePackManifest {
  if (o.role !== "publish") throw new PackError("forbidden", "This PC only follows the team. A lead who publishes can share company packs.");
  const { manifest, files } = readPackSource(o.srcDir);
  const target = join(o.teamPacksDir, manifest.id);
  const have = readVersion(target);
  if (have && comparePackVersions(manifest.version, have) <= 0) {
    throw new PackError("bad_request", `The team folder already has ${manifest.id} ${have}. Raise the version above ${have} to publish.`);
  }
  mkdirSync(o.teamPacksDir, { recursive: true });
  const tmp = join(o.teamPacksDir, `.tmp-${manifest.id}-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  try {
    for (const rel of files) {
      const to = join(tmp, rel);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(o.srcDir, rel), to);
    }
    const published: KnowledgePackManifest = { ...manifest, publishedBy: { user: o.me.user, machine: o.me.machine }, publishedAt: (o.now?.() ?? new Date()).toISOString() };
    mkdirSync(tmp, { recursive: true });
    writeFileSync(join(tmp, KNOWLEDGE_PACK_FILE), JSON.stringify(published, null, 2));
    if (have) {
      const hist = join(o.teamPacksDir, ".history", `${manifest.id}-${have}`);
      rmSync(hist, { recursive: true, force: true });
      mkdirSync(dirname(hist), { recursive: true });
      renameSync(target, hist);
    }
    renameSync(tmp, target);
    return published;
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}
