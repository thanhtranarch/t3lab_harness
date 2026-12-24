/**
 * Model health (roadmap/t-bim-knowledge.md T.5, cards BK06, BK07, BK08).
 *
 * `model_health_stats` is the one read-only method the Revit add-in (thanhtranarch/t3lab_mcp, hosts/revit,
 * card BK06) is asked to add: every count of the T.5.1 rule catalogue in one pass over the model.
 * The add-in side is NOT built yet. This file is the contract the Core BIM pack (BK07) is written
 * against; the Core tests use a fake add-in that answers with this shape. Every field is optional:
 * a field the add-in does not send makes its rule "skipped" (not checked), never "passed".
 *
 * All lists hold only the items with a problem (or the biggest ones), at most 500 each, so the
 * answer stays small on big models. Ids are Revit element ids (integers).
 */
export interface ModelHealthStats {
  /** "t3lab.modelhealth/1" when the add-in follows this contract. */
  schema?: typeof MODEL_HEALTH_SCHEMA;
  /** The model's file size in MB (MH-010); local or cache copy. */
  fileSizeMb?: number;
  /** CAD files imported, not linked (MH-020), and linked (MH-021). */
  cadImports?: number;
  cadLinks?: number;
  /** Revit links (MH-022, MH-023). `pathKind`: relative, absolute, personal (a user folder such as C:\Users\…), cloud. */
  links?: { id: number; name: string; path?: string; loaded: boolean; pinned: boolean; pathKind?: "relative" | "absolute" | "personal" | "cloud" }[];
  /** In-place families (MH-030). */
  inPlaceFamilies?: number;
  /** The largest loadable families, biggest first, with their size in kB (MH-031). */
  familySizes?: { id: number; name: string; category?: string; sizeKb: number }[];
  /** Families, types and other definitions Purge would remove: a dry count only, nothing is purged (MH-032). */
  purgeable?: number;
  /** Model group types (MH-040): instances, types used once, groups inside groups. */
  groups?: { types: number; instances: number; usedOnce: number; nested: number };
  /** Detail items, detail lines and filled regions drawn in model views (MH-041). */
  detailInModelViews?: number;
  /** Views (MH-050, MH-051, MH-053). `withoutTemplatePercent` counts printable views only. */
  views?: { total: number; notOnSheets: number; withoutTemplatePercent: number };
  sheets?: { total: number };
  /** Worksets with their element counts (MH-060 needs the project's table of what goes where). */
  worksets?: { id: number; name: string; elements: number }[];
  /** Design options still in the model (MH-061). */
  designOptions?: number;
  /** Phase names in order (MH-062). */
  phases?: string[];
  /** Rooms and spaces with a problem (MH-070). */
  rooms?: { id: number; name: string; number?: string; problem: "unplaced" | "not_enclosed" | "redundant" }[];
  /** Areas not placed (MH-071). */
  areasUnplaced?: number;
  /** Model elements with no level, or more than 10 m from it (MH-082). */
  elementsOffLevel?: { id: number; name?: string; category?: string; problem: "no_level" | "far_from_level" }[];
  /** Project base point and survey point in mm and degrees (MH-090). */
  coordinates?: { projectBasePoint: { x: number; y: number; z: number; angle: number }; surveyPoint: { x: number; y: number; z: number } };
  /** Levels and grids (MH-091). */
  datums?: { id: number; name: string; kind: "level" | "grid"; pinned: boolean }[];
  /** Materials, line, fill and text styles whose names come from imports, e.g. "IMPORT-…" (MH-100). */
  importedStyles?: number;
  /** The starting view (MH-110). `kind`: drafting, sheet, legend, plan, 3d, section, schedule, other. */
  startingView?: { name: string; kind: string };
  /** MEP (off unless the MEP profile turns them on). */
  mep?: { noSystem: number; unconnectedConnectors: number };
  /** Structure (off unless the CnS profile turns them on). */
  structure?: { rebarWithoutHost: number; analyticalOff: number };
}

export const MODEL_HEALTH_SCHEMA = "t3lab.modelhealth/1";

/** The tool name BK06 adds to the Revit add-in. The Core finds it at run time and also takes these other names. */
export const MODEL_HEALTH_TOOL = "model_health_stats";
export const MODEL_HEALTH_TOOL_ALIASES = ["model_health_stats", "model_health", "get_model_health"] as const;

/* ── Score and history (BK08) ── */

/** One rule's line in a health run: outcome and the value it tested. */
export interface HealthRuleValue {
  outcome: "pass" | "warn" | "fail" | "error" | "skipped";
  severity: "info" | "minor" | "major" | "blocker";
  value?: number | string | boolean | null;
}

/** One line of `data/health/<projectId>/<modelKey>.jsonl`: one run of one or more rule packs on one model. */
export interface HealthRun {
  at: string;
  /** The model (document title or path) the run looked at; "active" when it was not named. */
  model: string;
  packs: { pack: string; version: string }[];
  /** 0..100: 100 minus the pack's points for each failed rule (warn counts half), never below 0. */
  score: number;
  /** Rules that ran (pass / warn / fail); error and skipped rules do not count in the score. */
  ran: number;
  notChecked: number;
  /** Per "<pack>:<rule id>". */
  rules: Record<string, HealthRuleValue>;
  trigger: "tool" | "check" | "schedule";
}

/** A rule whose result changed between two runs. */
export interface HealthMove {
  rule: string;
  before?: HealthRuleValue;
  after?: HealthRuleValue;
  /** better: fail→warn→pass; worse: the other way; changed: only the value moved. */
  change: "better" | "worse" | "changed" | "new" | "gone";
}

/** health.history: the runs of each model of a project (newest last) and what moved in the last run. */
export interface HealthModelHistory {
  model: string;
  key: string;
  runs: { at: string; score: number; ran: number; notChecked: number }[];
  last?: HealthRun;
  moved: HealthMove[];
}
