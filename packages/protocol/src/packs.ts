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

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** One source of a pack's facts (BK19). `confirmed: false` marks a fact a person has not read in the original yet. */
export const PackSourceSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/),
    title: z.string().trim().min(1).max(300),
    url: z.string().url().max(2000).optional(),
    checkedOn: z.string().regex(DAY, "YYYY-MM-DD"),
    reviewEvery: z.number().int().min(1).max(60).optional(),
    confirmed: z.boolean().default(true),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type PackSource = z.infer<typeof PackSourceSchema>;

export const PACK_REVIEW_STATES = ["draft", "reviewed", "published"] as const;
export type PackReviewState = (typeof PACK_REVIEW_STATES)[number];
export const PackReviewSchema = z
  .object({
    state: z.enum(PACK_REVIEW_STATES),
    by: z.string().trim().min(1).max(200).optional(),
    on: z.string().regex(DAY, "YYYY-MM-DD").optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.state !== "draft" && (!r.by || !r.on)) ctx.addIssue({ code: "custom", path: ["by"], message: `A ${r.state} pack names the person who reviewed it and the day` });
  });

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
    /** Documents (Markdown): checklists and templates the agent reads with rules.documents (BK12). */
    documents: z.array(file).max(200).default([]),
    /** Languages of the pack's text. */
    language: z.array(z.enum(["en", "vi"])).max(2).optional(),
    /** Freshness (BK19): the day the pack's sources were last checked, and after how many months to check again. */
    checkedOn: z.string().regex(DAY, "YYYY-MM-DD").optional(),
    reviewEvery: z.number().int().min(1).max(60).optional(),
    /** The sources the pack's facts come from, each with its own check date (law: 6 months, standards: 12). */
    sources: z.array(PackSourceSchema).max(200).optional(),
    /** Review before publish (T.10): draft → reviewed → published; reviewed and published name the person. */
    review: PackReviewSchema.optional(),
    /** Written when a pack is published to the Team sync folder (card BK18): who and when. */
    publishedBy: z.object({ user: z.string().max(200), machine: z.string().max(200) }).optional(),
    publishedAt: z.string().max(40).optional(),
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
  /** Who published it to the Team sync folder, and when (BK18). */
  publishedBy?: { user: string; machine: string };
  publishedAt?: string;
  /** Installed by a pack update (BK20), not shipped with the app. */
  updated?: boolean;
  /** Turned off for the project asked about (Settings > Knowledge packs). */
  disabled?: boolean;
  /** The pack's folder. */
  dir: string;
  rulePacks: KnowledgePackRules[];
  glossary: string[];
  skills: string[];
  /** Documents (checklists, templates) the agent can read (BK12). */
  documents?: string[];
  /** Review state (T.10); absent: not stated (treated as draft). */
  review?: { state: PackReviewState; by?: string; on?: string; note?: string };
  /** Freshness (BK19), worked out when the pack is listed. */
  freshness?: PackFreshness;
  /** Layers whose pack with this id this one replaced (with their versions). */
  overrides: { layer: PackLayer; version: string }[];
  /** Files the manifest names that did not load, with why. */
  problems: string[];
}

/** How fresh a pack's sources are (BK19). A stale source shows in the pack page and in answers. */
export interface PackFreshness {
  checkedOn?: string;
  /** The day the pack is due a new check (checkedOn + reviewEvery months). */
  dueOn?: string;
  stale: boolean;
  /** Sources past their own due day, and sources not confirmed yet. */
  staleSources: { id: string; title: string; dueOn: string }[];
  unconfirmed: { id: string; title: string }[];
}

/** checkedOn plus `months` months, as YYYY-MM-DD (the day is kept, or the month's last day). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${String(ny).padStart(4, "0")}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Freshness of a manifest on `today` (YYYY-MM-DD). Sources without their own interval use the pack's, else 12 months. */
export function packFreshness(m: Pick<KnowledgePackManifest, "checkedOn" | "reviewEvery" | "sources">, today: string): PackFreshness {
  const every = m.reviewEvery ?? 12;
  const dueOn = m.checkedOn ? addMonths(m.checkedOn, every) : undefined;
  const staleSources = (m.sources ?? []).map((s) => ({ id: s.id, title: s.title, dueOn: addMonths(s.checkedOn, s.reviewEvery ?? every) })).filter((s) => s.dueOn < today);
  const unconfirmed = (m.sources ?? []).filter((s) => s.confirmed === false).map((s) => ({ id: s.id, title: s.title }));
  return { ...(m.checkedOn ? { checkedOn: m.checkedOn } : {}), ...(dueOn ? { dueOn } : {}), stale: (!!dueOn && dueOn < today) || staleSources.length > 0, staleSources, unconfirmed };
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

/* ── Company packs and pack updates (cards BK18, BK20) ── */

/** The update feed: what packs there are, and the SHA-256 of every file. Signed with the same Ed25519 keys as the MCP catalogue when the app trusts a key. */
export const PACK_FEED_SCHEMA = "t3lab.packfeed/1";
export const PackFeedSchema = z
  .object({
    schema: z.literal(PACK_FEED_SCHEMA),
    packs: z
      .array(
        z.object({
          id: z.string().regex(PACK_ID),
          version: z.string().regex(SEMVER),
          title: z.string().max(200).optional(),
          licence: z.string().max(200).optional(),
          /** Every file of the pack, pack.json included, each with its hash. A file not listed is not installed. */
          files: z.array(z.object({ path: file, sha256: z.string().regex(/^[0-9a-f]{64}$/i), url: z.string().max(2000).optional() })).min(1).max(300),
        }).strict(),
      )
      .max(200),
  })
  .strict();
export type PackFeed = z.infer<typeof PackFeedSchema>;

/** Compares MAJOR.MINOR.PATCH: negative when a is older. */
export function comparePackVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** A company pack kept on this PC (not yet, or already, published to the Team sync folder). */
export interface PackDraft {
  id: string;
  version: string;
  title: string;
  licence: string;
  dir: string;
  /** The version in the Team sync folder, when it has this pack. */
  published?: string;
}

export interface PackUpdateOffer {
  id: string;
  title: string;
  /** The version installed now (absent: not installed). */
  current?: string;
  available: string;
  licence?: string;
  files: number;
}

export interface PackUpdateStatus {
  /** The feed in use: the IT pin, else the user's setting. */
  feed: string;
  pinned: boolean;
  /** Policy: off / on / auto. */
  policy: "off" | "on" | "auto";
  autoApply: boolean;
  checkedAt?: string;
  /** The feed's file was signed by a trusted key; false: hash-checked only. */
  signed?: boolean;
  offers: PackUpdateOffer[];
  error?: string;
  /** Pack ids with a previous version to roll back to. */
  rollback: { id: string; version: string }[];
}

/** packs.list: everything the Settings page shows. */
export interface PacksState {
  packs: KnowledgePackInfo[];
  drafts: PackDraft[];
  /** This PC may publish packs to the Team sync folder. */
  canPublish: boolean;
  teamFolder: string;
  /** Why publishing is not possible, for the page. */
  publishBlocked?: string;
  updates: PackUpdateStatus;
}
