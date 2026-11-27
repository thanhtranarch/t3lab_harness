import type { ContextSnapshot, Memory, MemoryStatus } from "@t3lab/protocol";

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
}

/**
 * The composer's context meter: estimated tokens of the next request against the
 * model's window. The window comes from the Core's estimate, else from the model list.
 */
export function contextMeter(snap: ContextSnapshot | undefined, modelWindow?: number): ContextMeter | undefined {
  if (!snap) return undefined;
  const used = snap.tokens;
  const window = snap.window ?? modelWindow;
  const estimate = "Estimate: about 4 characters per token.";
  if (!window) return { used, level: "ok", label: `${fmtTokens(used)} context`, title: `${estimate} The model does not report its context window.` };
  const pct = Math.round((used / window) * 100);
  const compactAt = snap.compactAt ?? Math.floor(window * 0.8);
  const level = used >= window ? "full" : used >= compactAt * 0.9 ? "warn" : "ok";
  const why = level === "full"
    ? "The next request is larger than the model's context window."
    : level === "warn" ? "Close to the limit: older messages will be summarised soon." : `Older messages are summarised at ${fmtTokens(compactAt)} tokens.`;
  return { used, window, pct, level, label: `${fmtTokens(used)} / ${fmtTokens(window)} (${pct}%)`, title: `${estimate} ${why}${snap.windowSource === "override" ? " The window is set in Memory, Context settings." : ""}` };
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
