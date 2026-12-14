/**
 * Skill and recipe scorecard (roadmap/q-local-model.md LM25) and the "Save as recipe" suggestion
 * after repeated runs (LM26). Both are read from the event store; nothing here changes anything.
 */

/** What the scorecard counts. A recipe is keyed the same way as a skill. */
export const SCORECARD_KINDS = ["skill", "recipe"] as const;
export type ScorecardKind = (typeof SCORECARD_KINDS)[number];

export interface ScorecardKey {
  kind: ScorecardKind;
  id: string;
}

/** Failures in a row (newest runs) from which an item is flagged weak. */
export const SCORECARD_WEAK_STREAK = 3;

export type ScorecardFlag = "weak" | "unused";

export interface ScorecardRow extends ScorecardKey {
  /** Runs that used it: a skills.use call in the run, or a recipe run. */
  runs: number;
  /** Approval cards answered Allow in those runs. */
  approvals: number;
  /** Approval cards answered Deny in those runs. */
  rejections: number;
  /** Changes made in those runs that the user undid. */
  undos: number;
  /** Runs that failed, plus tool calls that returned an error, in those runs. */
  errors: number;
  /** Failed runs in a row, newest first. */
  failStreak: number;
  /** Mean eval score 0..1 of the latest eval run over cases tagged `skill:<id>` or `recipe:<id>`; null when none. */
  evalScore: number | null;
  /** Start time of the newest run that used it. */
  lastUsed?: string;
  flag?: ScorecardFlag;
}

export interface Scorecard {
  since: string;
  rows: ScorecardRow[];
}

/** The repeat count after which a run suggests "Save as recipe" (setting `recipeSuggestAfter`). */
export const RECIPE_SUGGEST_DEFAULT = 3;
export const RECIPE_SUGGEST_MAX = 20;
/** A sequence needs at least this many tool calls to count as "multi-step". */
export const RECIPE_SUGGEST_MIN_STEPS = 2;

/** recipe.suggested: the same successful tool sequence ran `count` times. Only a hint; nothing is saved. */
export interface RecipeSuggestedPayload {
  /** The run that made the count reach the setting. */
  runId: string;
  /** The tool ids in order, joined with " > ". */
  signature: string;
  steps: string[];
  count: number;
}
