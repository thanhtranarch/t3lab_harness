import type { ContextSnapshot, Memory, MemoryStatus } from "@t3lab/protocol";
import { t } from "../i18n";

export const fmtTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

export interface ContextMeter {
  used: number;
  window?: number;
  /** Whole percent of the window, when the window is known. */
  pct?: number;
  /** warn: close to the point where older messages are summarised. full: over the window. */
  level: "ok" | "warn" | "full";
  label: string;
  title: string;
  /** An empty chat: only the fixed part (instructions and tool definitions) that every request carries. */
  baseline?: boolean;
}

/**
 * The composer's context meter: estimated tokens of the next request against the
 * model's window. The window comes from the Core's estimate, else from the model list.
 */
export function contextMeter(snap: ContextSnapshot | undefined, modelWindow?: number, opts: { empty?: boolean } = {}): ContextMeter | undefined {
  const m = meterOf(snap, modelWindow);
  // An empty chat is not "already used": name the fixed part instead. Warnings near the limit stay.
  if (!m || !opts.empty || m.level !== "ok") return m;
  const tokens = fmtTokens(m.used);
  return { ...m, baseline: true, label: t("context.baseLabel", { tokens }), title: t("context.baseTitle", { tokens }) };
}

function meterOf(snap: ContextSnapshot | undefined, modelWindow?: number): ContextMeter | undefined {
  if (!snap) return undefined;
  const used = snap.tokens;
  const window = snap.window ?? modelWindow;
  const estimate = t("context.estimate");
  if (!window) return { used, level: "ok", label: t("context.meterLabel", { tokens: fmtTokens(used) }), title: `${estimate} ${t("context.noWindow")}` };
  const pct = Math.round((used / window) * 100);
  const compactAt = snap.compactAt ?? Math.floor(window * 0.8);
  const level = used >= window ? "full" : used >= compactAt * 0.9 ? "warn" : "ok";
  const why = level === "full"
    ? t("context.tooBig")
    : level === "warn" ? t("context.close") : t("context.summarisedAt", { tokens: fmtTokens(compactAt) });
  return { used, window, pct, level, label: `${fmtTokens(used)} / ${fmtTokens(window)} (${pct}%)`, title: `${estimate} ${why}${snap.windowSource === "override" ? ` ${t("context.override")}` : ""}` };
}

/** Memories per status, in the order the Memory view shows them. */
export function groupMemories(memories: Memory[]): Record<MemoryStatus, Memory[]> {
  const out: Record<MemoryStatus, Memory[]> = { proposed: [], active: [], archived: [] };
  for (const m of memories) out[m.status].push(m);
  return out;
}

/** The first text of a "Remember this" form: the message on one line, cut to a short fact. */
export function rememberDraft(text: string, max = 400): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}
