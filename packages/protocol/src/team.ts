/**
 * Team sync (v2, docs/architecture.md 12.2 "Team sync"). A team of BIM engineers in one office shares
 * a team folder: a network share, or a OneDrive / SharePoint folder synced by Windows. There is no
 * server and no cloud account of ours. Each Harness opts in and chooses what to share:
 *
 *   <team folder>/
 *     t3lab-team.json                   { format: 1, createdBy, createdAt }: marks the folder
 *     items/<kind>/<key>.json           one envelope per item (TeamEnvelope)
 *     proposals/<kind>/<id>.json        team learning (LM28): a skill or memory a member accepted and
 *                                       offers to the team; only a lead's review makes it a team item
 *
 * There is no shared index file: two PCs rewriting one file through OneDrive would make the sync
 * program's own conflict copies. Every item file says what it is, its version, a SHA-256 of its data
 * and who changed it last (Windows user and PC name, and the Microsoft 365 account when signed in).
 * Nothing is signed in v1. Who may publish is in roles/roles.json (roles.ts).
 *
 * "follow": this PC takes the team's items and never writes to the folder. "publish": it also writes
 * its own changes. Last writer wins; the version that lost is kept on this PC as a conflict copy.
 * Secrets, keys, chats and paths of this PC are never written (the Core refuses such an item).
 */
import { z } from "zod";
import { ChecksSchema } from "./checks.js";
import { MAX_MEMORY_CHARS, MEMORY_KINDS } from "./memory.js";
import { EXTENSION_ID } from "./extensions.js";
import type { ScanFinding } from "./scan.js";
import { PriceTableSchema } from "./pricing.js";
import { MAX_SKILL_ARGUMENTS, MAX_SKILL_CHARS, SKILL_SLUG, SkillArgumentSchema } from "./skills.js";

/** What can be shared, in the order the UI lists them. */
export const TEAM_ITEM_KINDS = ["skill", "checks", "knowledge", "prices", "extension"] as const;
export type TeamItemKind = (typeof TEAM_ITEM_KINDS)[number];

/** An item key, which is also its file name: lower-case letters, digits, ".", "_" and "-". */
export const TEAM_KEY = /^[a-z0-9][a-z0-9._-]{0,99}$/;
/** The file that marks a team folder. */
export const TEAM_FOLDER_FILE = "t3lab-team.json";
/** Item files larger than this are not read. */
export const MAX_TEAM_ITEM_BYTES = 256 * 1024;

export const TeamRoleSchema = z.enum(["follow", "publish"]);
export type TeamRole = z.infer<typeof TeamRoleSchema>;

/** A project of this PC linked to the team: its checks and knowledge-base settings are shared under `key`. */
export const TeamProjectLinkSchema = z.object({
  projectId: z.string().min(1).max(100),
  key: z.string().regex(TEAM_KEY, "lower-case letters, digits, ., _ and -"),
});
export type TeamProjectLink = z.infer<typeof TeamProjectLinkSchema>;

export const TeamSettingsSchema = z
  .object({
    enabled: z.boolean().default(false),
    /** The team folder: a network share (\\server\share\…) or a synced OneDrive / SharePoint folder. */
    folder: z.string().trim().max(1000).default(""),
    role: TeamRoleSchema.default("follow"),
    /** Which kinds this PC syncs. Extensions are only offered on the other PCs, never started by sync. */
    kinds: z
      .object({
        skill: z.boolean().default(true),
        checks: z.boolean().default(true),
        knowledge: z.boolean().default(false),
        prices: z.boolean().default(false),
        extension: z.boolean().default(false),
      })
      .default({}),
    projects: z.array(TeamProjectLinkSchema).max(200).default([]),
    /** Pull every N minutes while enabled (and once at start). Changes are pushed when they are saved. */
    intervalMinutes: z.number().int().min(1).max(1440).default(10),
    /**
     * Team learning (LM28): a skill or memory accepted on this PC is offered to the team lead, who
     * reviews it before anyone else gets it. Off by default.
     */
    shareLearning: z.boolean().default(false),
  })
  .strict();
export type TeamSettings = z.infer<typeof TeamSettingsSchema>;
export const DEFAULT_TEAM_SETTINGS: TeamSettings = TeamSettingsSchema.parse({});

/** The Microsoft 365 account of a person: the Entra object id, and the username (usually the work e-mail address). */
export const TeamAccountSchema = z.object({ username: z.string().max(320).optional(), objectId: z.string().min(1).max(200) });
export type TeamAccount = z.infer<typeof TeamAccountSchema>;

/**
 * Who changed an item: the Windows user name and the PC name, and the account when signed in to
 * Microsoft 365 (older items have none). Not a proof (nothing is signed in v1).
 */
export const TeamAuthorSchema = z.object({ user: z.string().max(200), machine: z.string().max(200), account: TeamAccountSchema.optional() });
export type TeamAuthor = z.infer<typeof TeamAuthorSchema>;

/** One item file in the team folder. `data` is checked against the kind's schema below. */
export const TeamEnvelopeSchema = z
  .object({
    format: z.literal(1),
    kind: z.enum(TEAM_ITEM_KINDS),
    key: z.string().regex(TEAM_KEY),
    label: z.string().max(300),
    version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    /** SHA-256 (hex) of the canonical JSON of `data` (teamHash). A mismatch means a half-synced or hand-edited file. */
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    by: TeamAuthorSchema,
    at: z.string().max(40),
    /** The item was removed by a publisher; `data` is null. */
    deleted: z.boolean().optional(),
    data: z.unknown(),
  })
  .strict();
export type TeamEnvelope = z.infer<typeof TeamEnvelopeSchema>;

export const TeamFolderMarkerSchema = z.object({ format: z.number().int(), createdBy: TeamAuthorSchema.optional(), createdAt: z.string().optional() }).passthrough();

/* ── The shared form of each kind: what is written to the folder. Nothing per PC, nothing secret. ── */

/** A user skill (<data>/skills/<slug>.md); the key is its slug. */
export const TeamSkillDataSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).default(""),
    arguments: z.array(SkillArgumentSchema).max(MAX_SKILL_ARGUMENTS).default([]),
    agent: z.string().trim().max(100).optional(),
    body: z.string().min(1).max(MAX_SKILL_CHARS),
  })
  .strict();

/** The checks of a linked project (naming rules and other standards); the key is the project key. */
export const TeamChecksDataSchema = z.object({ checks: ChecksSchema }).strict();

/**
 * Search settings of a knowledge base in a linked project, matched by name; the key is
 * "<project key>.<base name>". Models are left out: accounts differ per PC. Embeddings are never shared.
 */
export const TeamKnowledgeDataSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    rerank: z.object({ mode: z.enum(["off", "model", "llm", "builtin"]), topN: z.number().int().min(2).max(50), minScore: z.number().min(0).max(1) }).strict(),
    vectorCutoff: z.number().min(0).max(1),
    rewrite: z.object({ glossary: z.boolean(), llm: z.boolean() }).strict(),
    groundedDefault: z.boolean(),
  })
  .strict();

/** The model price table; the key is "table". */
export const TeamPricesDataSchema = PriceTableSchema.strict();

/**
 * An extension (MCP server) without its secrets: the names of its environment variables and headers,
 * never their values, and no working folder. Other PCs only see it as offered; the user adds it.
 */
export const TeamExtensionDataSchema = z
  .object({
    id: z.string().regex(EXTENSION_ID),
    label: z.string().trim().min(1).max(100),
    host: z.enum(["revit", "autocad", "other"]),
    command: z.string().trim().max(1000),
    url: z.string().trim().max(2000).optional(),
    args: z.array(z.string().max(2000)).max(50),
    envNames: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).max(100),
    headerNames: z.array(z.string().regex(/^[A-Za-z0-9-]{1,100}$/)).max(100),
    readTools: z.array(z.string().max(200)).max(500),
  })
  .strict();
export type TeamExtensionData = z.infer<typeof TeamExtensionDataSchema>;

export const TEAM_DATA_SCHEMAS: Record<TeamItemKind, z.ZodTypeAny> = {
  skill: TeamSkillDataSchema,
  checks: TeamChecksDataSchema,
  knowledge: TeamKnowledgeDataSchema,
  prices: TeamPricesDataSchema,
  extension: TeamExtensionDataSchema,
};

/* ── Team learning (LM28): what a member offers, waiting for a lead's review ── */

export const TEAM_PROPOSAL_KINDS = ["skill", "memory"] as const;
export type TeamProposalKind = (typeof TEAM_PROPOSAL_KINDS)[number];

/** A skill a member accepted: the skill file's parts and its slug. */
export const TeamSkillProposalDataSchema = TeamSkillDataSchema.extend({ slug: z.string().regex(SKILL_SLUG) }).strict();
/** A memory a member accepted. `project` is the team key of a linked project; none: a global memory. */
export const TeamMemoryProposalDataSchema = z
  .object({ kind: z.enum(MEMORY_KINDS), body: z.string().trim().min(1).max(MAX_MEMORY_CHARS), project: z.string().regex(TEAM_KEY).optional() })
  .strict();

export const TEAM_PROPOSAL_DATA_SCHEMAS: Record<TeamProposalKind, z.ZodTypeAny> = {
  skill: TeamSkillProposalDataSchema,
  memory: TeamMemoryProposalDataSchema,
};

/** proposals/<kind>/<id>.json. The id ends with who offered it, so two members never write one file. */
export const TeamProposalSchema = z
  .object({
    format: z.literal(1),
    kind: z.enum(TEAM_PROPOSAL_KINDS),
    id: z.string().regex(TEAM_KEY),
    label: z.string().max(300),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    by: TeamAuthorSchema,
    at: z.string().max(40),
    data: z.unknown(),
  })
  .strict();
export type TeamProposal = z.infer<typeof TeamProposalSchema>;

/** The result of offering one accepted item to the team. */
export interface TeamOfferResult {
  offered: boolean;
  /** Why it was not offered (team learning off, a lead's own item, a key or path in it …). */
  reason?: string;
  id?: string;
}

/** JSON with sorted keys, so the same data always gives the same hash. */
export function canonicalJson(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonicalJson(x))).join(",")}]`;
  const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonicalJson(x)}`).join(",")}}`;
}

/** A team key from a name: "Tower A – Hà Nội" → "tower-a-ha-noi". */
export function toTeamKey(name: string): string {
  const k = name.toLowerCase().replace(/đ/g, "d").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|-+$/g, "").slice(0, 60);
  return k || "item";
}

/* ── What the UI sees ── */

/** synced; changed-here: edited on this PC since the last sync; here-only: not in the team folder; team-only: in the folder, not taken here (a project not linked, a kind not chosen); offered: an extension to add by hand; not-from-lead: in the folder, not taken because its author is not a Lead or Owner in roles.json. */
export type TeamItemStatus = "synced" | "changed-here" | "here-only" | "team-only" | "offered" | "not-from-lead";

export interface TeamItemInfo {
  kind: TeamItemKind;
  key: string;
  label: string;
  /** The team folder's version, when it has the item. */
  version?: number;
  /** Who changed it last in the team folder, and when. */
  by?: TeamAuthor;
  at?: string;
  deleted?: boolean;
  status: TeamItemStatus;
}

/** A version that lost (last writer wins), kept on this PC until the user uses or dismisses it. */
export interface TeamConflict {
  id: string;
  kind: TeamItemKind;
  key: string;
  label: string;
  /** When the copy was kept. */
  keptAt: string;
  /** "mine": this PC's version lost; "theirs": the team folder's version lost (this PC published over it). */
  copyOf: "mine" | "theirs";
  /** Who made the version that lost and the one that won. */
  copyBy: TeamAuthor;
  copyAt?: string;
  winnerBy: TeamAuthor;
  winnerAt?: string;
  /** The file on this PC that holds the copy. */
  file?: string;
  /**
   * Held: the team's version was not applied because the scanner (9.5) found something in it. It is
   * used only when the user accepts it anyway (team.conflict "use" with acceptFlagged), in any role.
   */
  held?: boolean;
  flags?: ScanFinding[];
}

/** A file in the team folder that was not used, and why. */
export interface TeamSyncProblem {
  file: string;
  message: string;
}

export interface TeamSyncResult {
  at: string;
  /** Items taken from the team folder and written on this PC. */
  pulled: number;
  /** Items written to the team folder. */
  pushed: number;
  conflicts: number;
  problems: TeamSyncProblem[];
  /** Set when the sync did not run at all (off, no folder, folder not reachable, policy). */
  skipped?: string;
}

/** An extension from the team folder that this PC does not have (or has differently). */
export interface TeamOfferedExtension extends TeamExtensionData {
  by: TeamAuthor;
  at: string;
  version: number;
  /** An extension with this id exists here already (adding replaces it). */
  installed: boolean;
}

export interface TeamState {
  settings: TeamSettings;
  /** Role and folder in force after the IT policy. */
  role: TeamRole;
  folder: string;
  /** What this PC writes as "changed by". */
  me: TeamAuthor;
  /** teamSync / teamFolder of the IT policy. */
  policy: { off: boolean; followOnly: boolean; folder?: string };
  running: boolean;
  lastSync?: TeamSyncResult;
  items: TeamItemInfo[];
  conflicts: TeamConflict[];
  offered: TeamOfferedExtension[];
  /** Team learning (LM28), on a lead's PC: offers from members waiting in the proposal lists. */
  learning?: { waiting: number; problems: TeamSyncProblem[] };
}
