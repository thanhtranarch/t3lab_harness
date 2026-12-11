/**
 * Writes from a weak model (Monday list question 29): a model or agent whose score on the router's
 * eval cases (routing.ts, RouteScore; Agent router, in Improve) is below the threshold set in Settings → Permissions has every
 * write previewed and asked, in every mode, Auto-approve included. The threshold is the user's: off
 * until they set it. The decision (permissions.ts) reads only the reason this module gives.
 */
import { ROUTE_TAGS, type RouteScore, type RouteTag } from "./routing.js";

export interface WeakModelSetting {
  /** Lowest accuracy, 0..1, on the eval cases of `tag` with which a model's writes still run as the chat's mode says. */
  minAccuracy: number;
  /** The router's task tag whose score counts. Default "revit" (tool use on the Revit tools). */
  tag: RouteTag;
  /** A model with no score on that tag yet: "trust" (default: decided as the mode says) or "ask" (treated as weak). */
  unmeasured: "trust" | "ask";
}

/** Who makes the calls: a native model (its account and model id) or an external agent. */
export interface ScoredCaller {
  accountId?: string;
  model?: string;
  agentId?: string;
  label?: string;
}

/** The setting from a stored value, or undefined (off) when it is missing or not a number from 0 to 1. */
export function parseWeakModelSetting(raw: unknown): WeakModelSetting | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const min = typeof o.minAccuracy === "number" && Number.isFinite(o.minAccuracy) ? o.minAccuracy : NaN;
  if (!(min > 0 && min <= 1)) return undefined;
  const tag = typeof o.tag === "string" && (ROUTE_TAGS as readonly string[]).includes(o.tag) ? (o.tag as RouteTag) : "revit";
  return { minAccuracy: min, tag, unmeasured: o.unmeasured === "ask" ? "ask" : "trust" };
}

/** A native model's actor id is `account:model`; the model id may itself hold colons (qwen2.5:7b). */
export function callerOfActor(actor: { kind: string; id: string; label?: string }): ScoredCaller | undefined {
  if (actor.kind === "agent") return { agentId: actor.id, ...(actor.label ? { label: actor.label } : {}) };
  if (actor.kind !== "model" || actor.id === "auto") return undefined;
  const i = actor.id.indexOf(":");
  if (i <= 0 || i === actor.id.length - 1) return undefined;
  return { accountId: actor.id.slice(0, i), model: actor.id.slice(i + 1), ...(actor.label ? { label: actor.label } : {}) };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * Why this caller's writes always preview and ask, or undefined: its accuracy on the eval cases of
 * the setting's tag is below the threshold (or it has none and unmeasured is "ask"). No setting: undefined.
 */
export function weakModelReason(scores: readonly RouteScore[], who: ScoredCaller | undefined, setting: WeakModelSetting | undefined): string | undefined {
  if (!setting || !who) return undefined;
  const name = who.label ?? who.model ?? who.agentId ?? "this model";
  const mine = scores.filter((s) => s.tag === setting.tag && s.cases > 0 && (
    s.target.kind === "native" ? !!who.model && s.target.model === who.model && (!who.accountId || s.target.accountId === who.accountId) : !!who.agentId && s.target.agentId === who.agentId));
  if (!mine.length) {
    return setting.unmeasured === "ask" ? `${name} has no score on the ${setting.tag} eval cases yet, and Settings asks for every write of a model without one` : undefined;
  }
  // Several rows (an account measured twice): the lowest counts.
  const low = mine.reduce((a, b) => (b.accuracy < a.accuracy ? b : a));
  if (low.accuracy >= setting.minAccuracy) return undefined;
  return `${name} scored ${pct(low.accuracy)} on the ${setting.tag} eval cases, below the ${pct(setting.minAccuracy)} set in Settings`;
}
