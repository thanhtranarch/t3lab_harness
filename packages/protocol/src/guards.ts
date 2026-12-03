/**
 * Run guards, the "watchdog" (docs/architecture.md 5.6). Each guard stops a run with
 * a run.failed event that has its own code. The limits are user settings.
 */
import { z } from "zod";

const ms = z.number().int().min(0).max(24 * 60 * 60 * 1000);

export const GuardSettingsSchema = z.object({
  /** The same tool with the same input 3 times in a row, or the same failing call twice. */
  toolLoop: z.boolean(),
  /** The model's text or reasoning repeats the same block many times. */
  repeatOutput: z.boolean(),
  /** Characters of reasoning in one model turn with no text and no tool call. 0 turns it off. */
  noAnswerChars: z.number().int().min(0).max(10_000_000),
  /** No data from the model before the first token of a request. 0 turns it off. */
  idleFirstMs: ms,
  /** No data from the model after the first token. 0 turns it off. */
  idleNextMs: ms,
  /** Longest run time of one tool call. 0 turns it off. */
  toolTimeoutMs: ms,
  /** The same for Revit tools, which can take longer on big models. */
  revitToolTimeoutMs: ms,
  /**
   * An external agent (ACP) sends nothing while none of its actions is open and nothing waits
   * for the user. We do not see its model work (it can think or write a long script without a
   * word), so this is longer than the limits of a model stream. 0 turns it off.
   */
  agentIdleMs: ms.default(10 * 60_000),
  /** Longest run time of one action of an external agent (a shell command, an install). 0 turns it off. */
  agentToolTimeoutMs: ms.default(30 * 60_000),
  /** Tokens (in + out) of one run. null turns it off. */
  budgetTokens: z.number().int().min(1).nullable(),
  /** Estimated cost of one run in the price table's currency (models with a price only). null turns it off. */
  budgetCost: z.number().positive().nullable().default(null),
  /** Longest run, not counting time spent waiting for your approval or in a server queue. 0 turns it off. */
  runTimeoutMs: ms,
  /**
   * Provider accounts (or external agent ids) where the model guards are off, for
   * unusual servers: tool loop, repeating text, no answer, idle stream and budget.
   * Tool timeouts, the wall clock and the step limit still apply.
   */
  disabledAccounts: z.array(z.string().min(1).max(200)).max(200),
});

export type GuardSettings = z.infer<typeof GuardSettingsSchema>;

/** Defaults [ASSUMPTION — tune with real runs]. */
export const DEFAULT_GUARDS: GuardSettings = {
  toolLoop: true,
  repeatOutput: true,
  noAnswerChars: 80_000,
  idleFirstMs: 5 * 60_000,
  idleNextMs: 2 * 60_000,
  toolTimeoutMs: 2 * 60_000,
  revitToolTimeoutMs: 10 * 60_000,
  agentIdleMs: 10 * 60_000,
  agentToolTimeoutMs: 30 * 60_000,
  budgetTokens: null,
  budgetCost: null,
  runTimeoutMs: 30 * 60_000,
  disabledAccounts: [],
};

/** run.failed codes of the guards. The UI shows Continue and Choose another model for them. */
export const GUARD_CODES = ["max_steps", "tool_loop", "repeat_output", "no_answer", "stream_idle", "tool_timeout", "budget", "run_timeout"] as const;
export type GuardCode = (typeof GUARD_CODES)[number];

export function isGuardStop(code: string | undefined): code is GuardCode {
  return !!code && (GUARD_CODES as readonly string[]).includes(code);
}
