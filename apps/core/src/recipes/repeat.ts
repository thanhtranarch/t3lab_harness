/**
 * "Save as recipe" suggestion (roadmap/q-local-model.md LM26). When the same multi-step tool
 * sequence has run successfully N times (setting `recipeSuggestAfter`, 3 by default), the run that
 * reaches N gets one `recipe.suggested` event; the run summary shows a chip. It is only a hint:
 * nothing is saved without the user (the save is the recipe service's, from the UI).
 */
import {
  CODE_RUN_TOOL,
  RECIPE_SUGGEST_MIN_STEPS,
  type BusEvent,
  type PermissionResolvedPayload,
  type RecipeSuggestedPayload,
  type RunStartedPayload,
  type ToolCallPayload,
  type ToolResultPayload,
} from "@t3lab/protocol";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";

export const REPEAT_EVENTS = ["run.started", "run.finished", "run.failed", "tool.call", "tool.result", "tool.error", "permission.resolved", "recipe.suggested"] as const;

/** Tools of the harness itself are not steps of a procedure. */
const NOT_STEPS = /^(harness|hub|skills|memory|knowledge)__/;

export interface RunSequence {
  runId: string;
  conversationId: string;
  steps: string[];
  /** Ended well: finished, no tool error, nothing denied. */
  ok: boolean;
}

export const signatureOf = (steps: readonly string[]): string => steps.join(" > ");

/** The tool sequence of one run's events, or undefined when it is not a candidate (recipe run, coordinator run, too short). */
export function sequenceOf(events: readonly BusEvent[]): RunSequence | undefined {
  const started = events.find((e) => e.type === "run.started");
  if (!started) return undefined;
  const sp = started.payload as RunStartedPayload;
  if (sp.recipe || sp.coordinator || sp.orchestration || sp.parent) return undefined;
  const steps: string[] = [];
  let ok = events.some((e) => e.type === "run.finished");
  for (const e of events) {
    if (e.type === "tool.call") {
      const p = e.payload as ToolCallPayload;
      if (p.toolId !== CODE_RUN_TOOL && !NOT_STEPS.test(p.toolId)) steps.push(p.toolId);
    } else if ((e.type === "tool.result" || e.type === "tool.error") && (e.payload as ToolResultPayload).isError) ok = false;
    else if (e.type === "permission.resolved" && (e.payload as PermissionResolvedPayload).decision === "deny") ok = false;
  }
  if (steps.length < RECIPE_SUGGEST_MIN_STEPS) return undefined;
  return { runId: started.runId ?? "", conversationId: started.conversationId, steps, ok };
}

/** Sequences of every run in the events, oldest first. */
export function sequencesOf(events: readonly BusEvent[]): RunSequence[] {
  const byRun = new Map<string, BusEvent[]>();
  for (const e of events) if (e.runId) (byRun.get(e.runId) ?? byRun.set(e.runId, []).get(e.runId)!).push(e);
  return [...byRun.values()].flatMap((evs) => sequenceOf(evs) ?? []);
}

/**
 * The suggestion for `current`, or undefined: it ran ok, `n` runs (itself included) ran the same
 * sequence ok, and the sequence was not suggested before. n of 0 is off.
 */
export function repeatSuggestion(history: readonly RunSequence[], current: RunSequence, n: number, suggested: ReadonlySet<string>): RecipeSuggestedPayload | undefined {
  if (n < 1 || !current.ok) return undefined;
  const signature = signatureOf(current.steps);
  if (suggested.has(signature)) return undefined;
  const ids = new Set(history.filter((s) => s.ok && signatureOf(s.steps) === signature).map((s) => s.runId));
  ids.add(current.runId);
  return ids.size >= n ? { runId: current.runId, signature, steps: current.steps, count: ids.size } : undefined;
}

export interface RecipeSuggesterDeps {
  store: Store;
  bus: EventBus;
  /** The setting: runs of the same sequence after which to suggest; 0 is off. */
  after: () => number;
  /** How far back the same runs count, in days. */
  days?: number;
}

export class RecipeSuggester {
  private stop?: () => void;

  constructor(private readonly d: RecipeSuggesterDeps) {}

  start(): this {
    this.stop ??= this.d.bus.subscribeAll((e) => {
      if (e.type !== "run.finished" || !e.runId) return;
      const runId = e.runId;
      // After the run's own listeners: the end event is stored already.
      queueMicrotask(() => this.afterRun(runId));
    });
    return this;
  }

  close(): void {
    this.stop?.();
    this.stop = undefined;
  }

  /** A run ended: publishes recipe.suggested when its sequence reached the setting. Returns what it published. */
  afterRun(runId: string): RecipeSuggestedPayload | undefined {
    const n = this.d.after();
    if (n < 1) return undefined;
    try {
      const current = sequenceOf(this.d.store.runEvents(runId));
      if (!current) return undefined;
      const since = new Date(Date.now() - (this.d.days ?? 180) * 86_400_000).toISOString();
      const all = this.d.store.recentEvents(REPEAT_EVENTS, since);
      const suggested = new Set(all.filter((e) => e.type === "recipe.suggested").map((e) => (e.payload as RecipeSuggestedPayload).signature));
      const hit = repeatSuggestion(sequencesOf(all), current, n, suggested);
      if (!hit) return undefined;
      this.d.bus.publish<RecipeSuggestedPayload>({
        conversationId: current.conversationId, runId, type: "recipe.suggested", from: { kind: "system", id: "recipes", label: "Recipes" }, payload: hit,
      });
      return hit;
    } catch (err) {
      console.error(`[recipes] suggestion for ${runId} failed: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }
}
