/**
 * Knowledge packs (card BK04, roadmap/t-bim-knowledge.md T.2): a folder with a `pack.json`
 * manifest (`t3lab.knowledgepack/1`) and the files it names: rule files (`t3lab.rules/1`, rules.ts),
 * glossary files and skill files. The manifest carries the licence, so a pack can be shown, shared
 * or removed knowing what it is. Packs load from three layers; a later layer overrides an earlier
 * pack with the same id: the app's built-in packs, the Team sync folder, the project's `.t3lab/packs/`.
 */
import { z } from "zod";

export const KNOWLEDGE_PACK_SCHEMA = "t3lab.knowledgepack/1";
export const KNOWLEDGE_PACK_FILE = "pack.json";

/** Load order: a later layer wins over an earlier one for the same pack id. */
export const PACK_LAYERS = ["builtin", "team", "project"] as const;
export type PackLayer = (typeof PACK_LAYERS)[number];

const PACK_ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
/** A path inside the pack's folder: relative, forward slashes, no `..`, no drive. */
const RELATIVE = /^(?![\\/])(?![A-Za-z]:)(?!.*(^|\/)\.\.(\/|$))[^\\\0]{1,200}$/;
const file = z.string().regex(RELATIVE, "A file path inside the pack folder, with /");

export const KnowledgePackManifestSchema = z
  .object({
    schema: z.literal(KNOWLEDGE_PACK_SCHEMA),
    id: z.string().regex(PACK_ID, "Pack ids are lower-case letters, digits and '-'"),
    version: z.string().regex(SEMVER, "version is MAJOR.MINOR.PATCH"),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1000).optional(),
    /** SPDX id or a short plain text ("CC-BY-4.0", "Company internal"). Required: no pack without one. */
    licence: z.string().trim().min(1).max(200),
    /** Rule files (`t3lab.rules/1`). */
    rules: z.array(file).max(100).default([]),
    /** Glossary files (VN / EN terms, merged into glossary.json by the knowledge worker). */
    glossary: z.array(file).max(50).default([]),
    /** Skill files (Markdown). */
    skills: z.array(file).max(100).default([]),
  })
  .strict();
export type KnowledgePackManifest = z.infer<typeof KnowledgePackManifestSchema>;

export function parseKnowledgePackManifest(input: unknown): { ok: true; manifest: KnowledgePackManifest } | { ok: false; errors: string[] } {
  const r = KnowledgePackManifestSchema.safeParse(input);
  if (r.success) return { ok: true, manifest: r.data };
  return { ok: false, errors: r.error.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`) };
}

/** One rule file of a loaded pack. */
export interface KnowledgePackRules {
  /** The rule pack's id (`pack` in the rule file); a check names this. */
  pack: string;
  version: string;
  file: string;
  rules: number;
}

/** A loaded knowledge pack, as `rules.list` and the pack page show it. */
export interface KnowledgePackInfo {
  id: string;
  version: string;
  title: string;
  licence: string;
  description?: string;
  layer: PackLayer;
  /** The pack's folder. */
  dir: string;
  rulePacks: KnowledgePackRules[];
  glossary: string[];
  skills: string[];
  /** Layers whose pack with this id this one replaced (with their versions). */
  overrides: { layer: PackLayer; version: string }[];
  /** Files the manifest names that did not load, with why. */
  problems: string[];
}

/** rules.run / the rule_pack check ended: one `rules_run` audit row per rule pack (card BK13). */
export interface RulesRunPayload {
  pack: string;
  packVersion: string;
  /** The knowledge pack the rule pack came from, and the layer it loaded from. */
  knowledgePack?: string;
  layer?: PackLayer | "data";
  /** Who ran it: an agent's `rules.run`, a check after a change set, or a scheduled run. */
  trigger: "tool" | "check" | "schedule";
  /** The open document, when known. */
  target?: string;
  rules: number;
  passed: number;
  warned: number;
  failed: number;
  errors: number;
  skipped: number;
  /** Rules changed by overrides, and the schema hash the rules ran under. */
  overridden?: number;
  schemaHash?: string;
  /** Issues filed from the failed rules (card BK09). */
  issues?: { created: number; updated: number; resolved: number };
}

/** cde.state: a file or change set moved to another ISO 19650 state (WIP, Shared, Published, Archived; card BK11 sets it). */
export const CDE_STATES = ["wip", "shared", "published", "archived"] as const;
export type CdeState = (typeof CDE_STATES)[number];
export interface CdeStatePayload {
  /** The file or document the state is about (a name, never a folder). */
  document: string;
  from?: CdeState;
  to: CdeState;
  /** The revision the file carries, when it has one. */
  revision?: string;
  reason?: string;
}
