/**
 * Knowledge pack loader (card BK04). A pack is a folder with `pack.json` (`t3lab.knowledgepack/1`,
 * protocol packs.ts) and the rule, glossary and skill files it names. Three layers, a later one
 * replaces an earlier pack with the same id: the app's built-in packs, the Team sync folder and the
 * project's `.t3lab/packs/`. The interim `data/rules/<pack>.json` store (RulePackStore) stays
 * readable as the last fallback for a rule pack no knowledge pack has.
 *
 * Nothing here runs a file: rule files are parsed as data (parseRulePack). A file that does not load
 * is listed in the pack's `problems` and the rest of the pack still loads.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { PACK_LAYERS, KNOWLEDGE_PACK_FILE, packFreshness, parseKnowledgePackManifest, parseRulePack, type KnowledgePackInfo, type PackLayer, type RulePack } from "@t3lab/protocol";
import type { RulePackSource } from "../rules/run.js";

/** Biggest pack file read (a rule file with big code tables is a few hundred kB). */
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Where a project keeps its own packs, under its folder. */
export const PROJECT_PACKS_DIR = join(".t3lab", "packs");

/** A rule pack and where it came from. `layer: "data"` is the interim data/rules store. */
export interface RuleSource {
  pack: RulePack;
  layer: PackLayer | "data";
  /** The knowledge pack that holds it; absent for the interim store. */
  knowledge?: KnowledgePackInfo;
}

export interface PackLookup {
  /** The open project's folder: its `.t3lab/packs/` is the top layer. */
  projectRoot?: string | null;
  /** List the packs turned off for this project too (marked `disabled`); rules from them never load. */
  includeDisabled?: boolean;
}

export interface PackRegistryOptions {
  /** Built-in packs shipped with the app. */
  builtin?: string | null;
  /** Packs installed by a pack update (BK20), over the built-in ones and under the Team sync folder and the project. */
  updates?: string | null;
  /** Pack ids turned off for a project (by its folder). */
  disabled?: (projectRoot: string) => readonly string[];
  /** The Team sync folder's packs, read again when asked (the folder can change). */
  team?: () => string | null | undefined;
  /** The interim store, read when no knowledge pack has the rule pack. */
  fallback?: RulePackSource & { list(): string[] };
}

interface Scan {
  packs: KnowledgePackInfo[];
  rules: Map<string, RuleSource>;
}

function readJson(file: string): unknown {
  if (statSync(file).size > MAX_FILE_BYTES) throw new Error("file is too big");
  return JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
}

/** The packs in one folder: each subfolder with a pack.json. Never throws. */
export function loadPackDir(dir: string, layer: PackLayer, updated = false): { info: KnowledgePackInfo; rules: RulePack[] }[] {
  if (!existsSync(dir)) return [];
  const out: { info: KnowledgePackInfo; rules: RulePack[] }[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return [];
  }
  for (const name of names) {
    const packDir = join(dir, name);
    const manifestFile = join(packDir, KNOWLEDGE_PACK_FILE);
    try {
      if (!statSync(packDir).isDirectory() || !existsSync(manifestFile)) continue;
      const m = parseKnowledgePackManifest(readJson(manifestFile));
      if (!m.ok) {
        console.error(`[core] ${manifestFile} not loaded: ${m.errors[0]}`);
        continue;
      }
      const man = m.manifest;
      const problems: string[] = [];
      const inside = (rel: string): string | undefined => {
        const abs = resolve(packDir, rel);
        if (!abs.startsWith(resolve(packDir) + sep)) {
          problems.push(`${rel}: outside the pack folder`);
          return undefined;
        }
        if (!existsSync(abs)) {
          problems.push(`${rel}: file not found`);
          return undefined;
        }
        return abs;
      };
      const rules: RulePack[] = [];
      const info: KnowledgePackInfo = { id: man.id, version: man.version, title: man.title, ...(man.description ? { description: man.description } : {}), licence: man.licence, layer, dir: packDir, ...(man.publishedBy ? { publishedBy: man.publishedBy } : {}), ...(man.publishedAt ? { publishedAt: man.publishedAt } : {}), ...(updated ? { updated: true } : {}), rulePacks: [], glossary: [], skills: [], documents: [], ...(man.review ? { review: man.review } : {}), freshness: packFreshness(man, new Date().toISOString().slice(0, 10)), overrides: [], problems };
      for (const rel of man.rules) {
        const abs = inside(rel);
        if (!abs) continue;
        try {
          const r = parseRulePack(readJson(abs));
          if (!r.ok) {
            problems.push(`${rel}: ${r.errors[0]}`);
            continue;
          }
          rules.push(r.pack);
          info.rulePacks.push({ pack: r.pack.pack, version: r.pack.version, file: rel, rules: r.pack.rules.length });
        } catch (err) {
          problems.push(`${rel}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      for (const [list, key] of [[man.glossary, "glossary"], [man.skills, "skills"], [man.documents, "documents"]] as const) {
        for (const rel of list) if (inside(rel)) (info[key] ??= []).push(rel);
      }
      out.push({ info, rules });
    } catch (err) {
      console.error(`[core] ${manifestFile} not loaded: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

/** The installed knowledge packs, and the rule packs in them, over the three layers and the interim store. */
export class PackRegistry implements RulePackSource {
  constructor(private readonly o: PackRegistryOptions = {}) {}

  private dirs(look: PackLookup): { layer: PackLayer; dir: string; updated?: boolean }[] {
    const team = this.o.team?.();
    const by: Record<PackLayer, string | null | undefined> = { builtin: this.o.builtin, team: team || null, project: look.projectRoot ? join(look.projectRoot, PROJECT_PACKS_DIR) : null };
    return PACK_LAYERS.flatMap((layer) => [
      ...(by[layer] ? [{ layer, dir: by[layer]! }] : []),
      ...(layer === "builtin" && this.o.updates ? [{ layer, dir: this.o.updates, updated: true }] : []),
    ]);
  }

  private scan(look: PackLookup): Scan {
    const byId = new Map<string, { info: KnowledgePackInfo; rules: RulePack[] }>();
    for (const { layer, dir, updated } of this.dirs(look)) {
      for (const p of loadPackDir(dir, layer, updated)) {
        const before = byId.get(p.info.id);
        if (before) p.info.overrides = [...before.info.overrides, { layer: before.info.layer, version: before.info.version }];
        byId.set(p.info.id, p);
      }
    }
    const off = new Set(look.projectRoot ? this.o.disabled?.(look.projectRoot) ?? [] : []);
    for (const id of off) {
      const p = byId.get(id);
      if (!p) continue;
      if (look.includeDisabled) p.info.disabled = true;
      else byId.delete(id);
    }
    const rules = new Map<string, RuleSource>();
    for (const { info, rules: packs } of byId.values()) {
      if (info.disabled) continue;
      for (const pack of packs) {
        const had = rules.get(pack.pack);
        // The same rule pack id in two knowledge packs: the later layer wins; in one layer the later folder name.
        if (had?.knowledge && PACK_LAYERS.indexOf(had.layer as PackLayer) > PACK_LAYERS.indexOf(info.layer)) continue;
        rules.set(pack.pack, { pack, layer: info.layer, knowledge: info });
      }
    }
    return { packs: [...byId.values()].map((p) => p.info), rules };
  }

  /** The knowledge packs there are, built-in first. */
  list(look: PackLookup = {}): KnowledgePackInfo[] {
    return this.scan(look).packs;
  }

  /** Every rule pack there is: from knowledge packs, then the interim store for ids no pack has. */
  ruleSources(look: PackLookup = {}): RuleSource[] {
    const s = this.scan(look);
    const out = [...s.rules.values()];
    for (const id of this.o.fallback?.list() ?? []) {
      if (s.rules.has(id)) continue;
      const pack = this.o.fallback!.get(id);
      if (pack) out.push({ pack, layer: "data" });
    }
    return out.sort((a, b) => (a.pack.pack < b.pack.pack ? -1 : 1));
  }

  /** One rule pack with its origin. */
  resolve(id: string, look: PackLookup = {}): RuleSource | undefined {
    const hit = this.scan(look).rules.get(id);
    if (hit) return hit;
    const pack = this.o.fallback?.get(id);
    return pack ? { pack, layer: "data" } : undefined;
  }

  get(id: string, look: PackLookup = {}): RulePack | undefined {
    return this.resolve(id, look)?.pack;
  }
}
