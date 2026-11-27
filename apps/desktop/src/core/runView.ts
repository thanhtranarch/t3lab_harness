import type { RunChangeSet, RunSummary, TimelineSpan } from "@t3lab/protocol";

/** "350 ms", "2.4 s", "3 min 05 s". */
export function fmtDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

export const fmtTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const RUN_STATUS: Record<RunSummary["status"], [string, string]> = {
  running: ["t3-status--run", "Running"],
  finished: ["t3-status--ok", "Finished"],
  failed: ["t3-status--err", "Failed"],
  cancelled: ["t3-status--ring", "Stopped by you"],
};

export const SPAN_STATUS: Record<TimelineSpan["status"], string> = {
  ok: "Done",
  error: "Failed",
  denied: "Not allowed",
  open: "Waiting",
  stopped: "Did not finish",
};

/** "3 changes to 2 elements in A.rvt, waiting for review" or "2 files, +5 −1, applied". */
export function changeLine(c: RunChangeSet): string {
  const state = c.pending ? `${c.pending} waiting for review` : c.applied ? `${c.applied} applied` : c.dropped ? "discarded" : c.written ? "written by the agent" : "";
  if (c.target === "revit") return `${plural(c.staged, "change")} to ${plural(c.elements, "element")} in ${c.name ?? "Revit"}${state ? `, ${state}` : ""}`;
  return `${plural(c.files, "file")}, +${c.added} −${c.removed}${state ? `, ${state}` : ""}`;
}

/**
 * Quiet label / value rows of the summary card. Rows with nothing to say are left out.
 * Changes get one row per change set (the files, then each Revit document), with the set's id
 * so the card can offer Review for a set that is still open.
 */
export function summaryRows(s: RunSummary): { label: string; value: string; changeSetId?: string; open?: boolean }[] {
  const rows: { label: string; value: string; changeSetId?: string; open?: boolean }[] = [];
  rows.push({ label: s.actor.kind === "model" ? "Model" : "Agent", value: s.actor.label });
  const wait = s.approvals.waitMs > 0 ? `, ${fmtDuration(s.approvals.waitMs)} of it waiting for you` : "";
  rows.push({ label: "Time", value: `${fmtDuration(s.wallMs)}${wait}` });
  const tokens = s.turns.tokensIn + s.turns.tokensOut > 0 ? `, ${fmtTokens(s.turns.tokensIn)} in, ${fmtTokens(s.turns.tokensOut)} out` : "";
  rows.push({ label: "Model turns", value: `${s.turns.count}${tokens}` });
  if (s.tools.calls) {
    const parts = [plural(s.tools.calls, "call")];
    if (s.tools.failed) parts.push(`${s.tools.failed} failed`);
    if (s.tools.denied) parts.push(`${s.tools.denied} not allowed`);
    if (s.tools.stopped) parts.push(`${s.tools.stopped} did not finish`);
    parts.push(fmtDuration(s.tools.timeMs));
    rows.push({ label: "Tools", value: parts.join(", ") });
  }
  if (s.approvals.asked) {
    const parts = [`${s.approvals.asked} asked`];
    if (s.approvals.allowed) parts.push(`${s.approvals.allowed} allowed`);
    if (s.approvals.denied) parts.push(`${s.approvals.denied} denied`);
    rows.push({ label: "Approvals", value: parts.join(", ") });
  }
  for (const c of s.changes?.sets ?? []) rows.push({ label: "Changes", value: changeLine(c), changeSetId: c.changeSetId, open: c.open });
  for (const c of s.checks) {
    if (c.kind === "revit_warnings") rows.push({ label: "Revit warnings", value: c.before === c.after ? `${c.after}` : `${c.before} before, ${c.after} after` });
    else rows.push({ label: "Run guard", value: c.message });
  }
  if (s.status === "failed" && !s.checks.some((c) => c.kind === "guard") && s.endMessage) rows.push({ label: "Error", value: s.endMessage });
  return rows;
}

/** About five round tick marks for a time axis of `total` ms, from 0. */
export function axisTicks(total: number): number[] {
  if (total <= 0) return [0];
  const steps = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000];
  const step = steps.find((s) => total / s <= 5) ?? Math.ceil(total / 5);
  const out: number[] = [];
  for (let t = 0; t <= total; t += step) out.push(t);
  return out;
}

export const LANES: { lane: TimelineSpan["lane"]; label: string }[] = [
  { lane: "model", label: "Model" },
  { lane: "tool", label: "Tools" },
  { lane: "approval", label: "Approvals" },
];
