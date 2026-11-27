import { checkLine, type RunChangeSet, type RunSummary, type TimelineSpan } from "@t3lab/protocol";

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
  const state = c.pending ? `${c.pending} waiting for review` : c.applied ? `${c.applied} applied` : c.copied ? `${c.copied} applied to a copy` : c.dropped ? "discarded" : c.written ? "written by the agent" : "";
  if (c.target === "revit") return `${plural(c.staged, "change")} to ${plural(c.elements, "element")} in ${c.name ?? "Revit"}${state ? `, ${state}` : ""}`;
  return `${plural(c.files, "file")}, +${c.added} −${c.removed}${state ? `, ${state}` : ""}`;
}

/** One label / value row of the summary card. `check`: a check result of the change set `changeSetId`. */
export interface SummaryRow {
  label: string;
  value: string;
  changeSetId?: string;
  open?: boolean;
  check?: boolean;
}

/** A check result for the card: its line, and the first element ids or files that failed. */
export function checkRowLine(r: import("@t3lab/protocol").CheckResult): string {
  const line = checkLine(r);
  if (r.status !== "failed" || !r.failures.length) return line;
  const where = r.failures.slice(0, 5).map((f) => (f.elementId !== undefined ? String(f.elementId) : `${f.path}${f.line ? `:${f.line}` : ""}`));
  return `${line} (${where.join(", ")}${r.failed > 5 ? `, ${r.failed - 5} more` : ""})`;
}

/**
 * Quiet label / value rows of the summary card. Rows with nothing to say are left out.
 * Changes get one row per change set (the files, then each Revit document), with the set's id
 * so the card can offer Review for a set that is still open.
 */
export function summaryRows(s: RunSummary): SummaryRow[] {
  const rows: SummaryRow[] = [];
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
  if (s.delegations.some((d) => d.kind === "delegate")) rows.push({ label: "Delegated", value: delegationRows(s).join("; ") });
  for (const o of s.orchestrations) rows.push({ label: o.kind === "pipeline" ? "Pipeline" : "Parallel", value: orchestrationLine(o) });
  if (s.handoff?.in) rows.push({ label: "Continued from", value: `${s.handoff.in.fromLabel} (handoff)` });
  if (s.handoff?.out) rows.push({ label: "Handed to", value: s.handoff.out.toLabel });
  // Fallback server (4.5): which account answered instead, and why.
  for (const f of s.fallbacks ?? []) {
    const why = f.reason === "unreachable" ? "did not answer" : f.reason === "queue_wait" ? "queue wait too long" : "server error";
    const consent = f.consent === "chat" ? ", you allowed it for this chat" : f.consent === "project" ? ", allowed for this project" : f.toLocal ? ", answers may differ" : "";
    rows.push({ label: "Fallback", value: `${f.fromLabel} ${why}: answered by ${f.toLabel} (${f.toModel})${consent}` });
  }
  if (s.questions.asked) rows.push({ label: "Questions", value: `${s.questions.asked} asked, ${s.questions.answered} answered` });
  if (s.parent) rows.push({ label: "Asked by", value: s.parent.label });
  for (const c of s.checks) {
    if (c.kind === "revit_warnings") rows.push({ label: "Revit warnings", value: c.before === c.after ? `${c.after}` : `${c.before} before, ${c.after} after` });
    else if (c.kind === "changeset") rows.push({ label: "Check", value: `${c.name ? `${c.name}: ` : ""}${checkRowLine(c.result)}`, changeSetId: c.changeSetId, check: true });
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
  { lane: "delegate", label: "Delegates" },
  { lane: "question", label: "Questions" },
  { lane: "pipeline", label: "Pipeline steps" },
  { lane: "judge", label: "Judge" },
];

/** Letter of a parallel lane: A, B, C, D. */
const letter = (i: number) => String.fromCharCode(65 + i);

/** "Review: 3 of 3 steps finished" or "2 agents; Judge chose B: reason; 1 change set kept, 2 discarded". */
export function orchestrationLine(o: RunSummary["orchestrations"][number]): string {
  const fin = o.parts.filter((p) => p.status === "finished").length;
  if (o.kind === "pipeline") return `${o.name}: ${fin} of ${plural(o.parts.length, "step")} finished${o.status === "cancelled" ? ", stopped" : o.status === "failed" ? `, ${o.message ?? "stopped at a failed step"}` : ""}`;
  const parts = [`${plural(o.parts.length, "agent")} (${o.parts.map((p, i) => `${letter(i)} ${p.label}`).join(", ")}), ${fin} finished`];
  if (o.judge?.choice !== null && o.judge?.choice !== undefined) parts.push(`${o.judge.label} ${o.judge.merged ? "merged on" : "chose"} ${letter(o.judge.choice)}: ${o.judge.reason}`);
  else if (o.message) parts.push(o.message);
  if (o.kept || o.discarded) parts.push(`${plural(o.kept ?? 0, "change set")} kept, ${o.discarded ?? 0} discarded`);
  return parts.join("; ");
}

/** One row of the timeline chart: the run's own lanes, then one nested lane per delegate (Hub, 5.4). */
export interface TimelineRow {
  key: string;
  label: string;
  depth: number;
  spans: TimelineSpan[];
}

export function timelineRows(timeline: readonly TimelineSpan[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const l of LANES) {
    const spans = timeline.filter((t) => !t.depth && t.lane === l.lane);
    if (spans.length) rows.push({ key: l.lane, label: l.label, depth: 0, spans });
    // Parallel children (Hub 2): one lane each, after the delegates.
    if (l.lane === "delegate") {
      const lanes = [...new Set(timeline.filter((t) => !t.depth && t.lane === "parallel").map((t) => t.parallel ?? 0))].sort();
      for (const i of lanes) rows.push({ key: `parallel|${i}`, label: `Parallel ${letter(i)}`, depth: 0, spans: timeline.filter((t) => !t.depth && t.lane === "parallel" && (t.parallel ?? 0) === i) });
    }
  }
  const nested = new Map<string, TimelineRow>();
  for (const t of timeline) {
    if (!t.depth) continue;
    const key = `${t.depth}|${t.via ?? "Delegate"}|${t.parallel ?? ""}`;
    let row = nested.get(key);
    if (!row) nested.set(key, (row = { key, label: `${t.via ?? "Delegate"}${t.parallel !== undefined ? ` (${letter(t.parallel)})` : ""}`, depth: t.depth, spans: [] }));
    row.spans.push(t);
  }
  return [...rows, ...[...nested.values()].sort((a, b) => a.depth - b.depth || (a.spans[0]?.startMs ?? 0) - (b.spans[0]?.startMs ?? 0))];
}

/** The table's "Row" cell: the lane, and for a delegate's span whose lane it is. */
export const spanRowLabel = (t: TimelineSpan) =>
  `${t.depth ? `${"↳ ".repeat(t.depth)}${t.via ?? "Delegate"} · ` : ""}${t.lane === "parallel" ? `Parallel ${letter(t.parallel ?? 0)}` : (LANES.find((l) => l.lane === t.lane)?.label ?? t.lane)}`;

/** "Asked Fake Agent: read the notes" with its state, for the summary card's Delegates row. */
export function delegationRows(s: RunSummary): string[] {
  return s.delegations.filter((d) => d.kind === "delegate").map((d) => `${d.label}: ${d.task.length > 60 ? `${d.task.slice(0, 59)}…` : d.task} (${RUN_STATUS[d.status][1].toLowerCase()}, ${fmtDuration(d.endMs - d.startMs)})`);
}
