import { BUILTIN_DISCIPLINES, checkLine, ROUND_ROBIN, type GroupEndReason, type RunChangeSet, type RunSummary, type TimelineSpan } from "@t3lab/protocol";
import { formatDuration, formatNumber, t, type MessageKey } from "../i18n";
import { switchReasonLabel } from "../i18n/labels";

/** "350 ms", "2.4 s", "3 min 05 s". */
export function fmtDuration(ms: number): string {
  return formatDuration(ms);
}

export const fmtTokens = (n: number) => (n >= 1000 ? `${formatNumber(Math.round(n / 100) / 10, undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}K` : String(n));


export const RUN_STATUS: Record<RunSummary["status"], [string, MessageKey]> = {
  running: ["t3-status--run", "common.running"],
  finished: ["t3-status--ok", "run.finished"],
  failed: ["t3-status--err", "common.failed"],
  cancelled: ["t3-status--ring", "run.stoppedByYou"],
};

export const SPAN_STATUS: Record<TimelineSpan["status"], MessageKey> = {
  ok: "common.done",
  error: "common.failed",
  denied: "chat.toolDenied",
  open: "common.waiting",
  stopped: "run.didNotFinish",
};

/** "3 changes to 2 elements in A.rvt, waiting for review" or "2 files, +5 −1, applied". */
export function changeLine(c: RunChangeSet): string {
  const state = c.pending ? t("run.csPending", { n: c.pending }) : c.applied ? t("run.csApplied", { n: c.applied }) : c.copied ? t("run.csCopied", { n: c.copied }) : c.dropped ? t("run.csDiscarded") : c.written ? t("run.csWritten") : "";
  if (c.target === "revit") return `${t("run.revitChanges", { changes: t("run.changes", { count: c.staged }), elements: t("run.elements", { count: c.elements }), name: c.name ?? "Revit" })}${state ? `, ${state}` : ""}`;
  return `${t("run.files", { count: c.files })}, +${c.added} −${c.removed}${state ? `, ${state}` : ""}`;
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
  return `${line} (${where.join(", ")}${r.failed > 5 ? `, ${t("common.more", { count: r.failed - 5 })}` : ""})`;
}

/** A discipline id as its badge: the built-in profile's code (prefab → PRE), else the id in capitals. */
export const disciplineCode = (id: string): string => BUILTIN_DISCIPLINES.find((p) => p.id === id)?.code ?? id.toUpperCase();

/** "37 pass / 3 fail", and how many naming checks could not run. */
export function namingLine(n: NonNullable<RunSummary["naming"]>): string {
  const line = t("run.namingLine", { passed: n.passed, failed: n.failed });
  return n.notRun ? `${line}, ${t("run.namingNotRun", { count: n.notRun })}` : line;
}

/**
 * Quiet label / value rows of the summary card. Rows with nothing to say are left out.
 * Changes get one row per change set (the files, then each Revit document), with the set's id
 * so the card can offer Review for a set that is still open.
 */
export function summaryRows(s: RunSummary): SummaryRow[] {
  const rows: SummaryRow[] = [];
  rows.push({ label: s.actor.kind === "model" ? t("common.model") : t("common.agent"), value: s.actor.label });
  if (s.discipline) rows.push({ label: t("run.discipline"), value: disciplineCode(s.discipline) });
  const wait = s.approvals.waitMs > 0 ? `, ${t("run.waitingForYou", { time: fmtDuration(s.approvals.waitMs) })}` : "";
  rows.push({ label: t("run.time"), value: `${fmtDuration(s.wallMs)}${wait}` });
  const tokens = s.turns.tokensIn + s.turns.tokensOut > 0 ? `, ${t("chat.tokensInOut", { in: fmtTokens(s.turns.tokensIn), out: fmtTokens(s.turns.tokensOut) })}` : "";
  rows.push({ label: t("run.modelTurns"), value: `${s.turns.count}${tokens}` });
  if (s.tools.calls) {
    const parts = [t("run.calls", { count: s.tools.calls })];
    if (s.tools.failed) parts.push(t("run.nFailed", { n: s.tools.failed }));
    if (s.tools.denied) parts.push(t("run.nNotAllowed", { n: s.tools.denied }));
    if (s.tools.stopped) parts.push(t("run.nUnfinished", { n: s.tools.stopped }));
    parts.push(fmtDuration(s.tools.timeMs));
    rows.push({ label: t("run.tools"), value: parts.join(", ") });
  }
  if (s.approvals.asked) {
    const parts = [t("run.nAsked", { n: s.approvals.asked })];
    if (s.approvals.allowed) parts.push(t("run.nAllowed", { n: s.approvals.allowed }));
    if (s.approvals.denied) parts.push(t("run.nDenied", { n: s.approvals.denied }));
    rows.push({ label: t("run.approvals"), value: parts.join(", ") });
  }
  for (const c of s.changes?.sets ?? []) rows.push({ label: t("run.changesLabel"), value: changeLine(c), changeSetId: c.changeSetId, open: c.open });
  if (s.delegations.some((d) => d.kind === "delegate")) rows.push({ label: t("run.delegated"), value: delegationRows(s).join("; ") });
  for (const o of s.orchestrations) rows.push({ label: o.kind === "pipeline" ? t("run.pipeline") : o.kind === "group" ? t("run.group") : t("run.parallel"), value: orchestrationLine(o) });
  if (s.handoff?.in) rows.push({ label: t("run.continuedFrom"), value: t("run.fromHandoff", { name: s.handoff.in.fromLabel }) });
  if (s.handoff?.out) rows.push({ label: t("run.handedTo"), value: s.handoff.out.toLabel });
  // Auto model: the model picked for the message, then each switch to a stronger one and why.
  if (s.switches?.length) rows.push({ label: t("auto.summaryModels"), value: s.switches.map((w) => (w.fromLabel ? `${w.toLabel} (${switchReasonLabel(w.reason)})` : w.toLabel)).join(" → ") });
  // Fallback server (4.5): which account answered instead, and why.
  for (const f of s.fallbacks ?? []) {
    const why = f.reason === "unreachable" ? t("run.fbNoAnswer") : f.reason === "queue_wait" ? t("run.fbQueue") : t("run.fbError");
    const consent = f.consent === "chat" ? `, ${t("run.fbChat")}` : f.consent === "project" ? `, ${t("run.fbProject")}` : f.toLocal ? `, ${t("run.fbDiffer")}` : "";
    rows.push({ label: t("run.fallback"), value: `${t("run.fbLine", { from: f.fromLabel, why, to: f.toLabel, model: f.toModel })}${consent}` });
  }
  if (s.questions.asked) rows.push({ label: t("run.questions"), value: t("run.questionsLine", { asked: s.questions.asked, answered: s.questions.answered }) });
  if (s.parent) rows.push({ label: t("run.askedBy"), value: s.parent.label });
  if (s.naming) rows.push({ label: t("run.naming"), value: namingLine(s.naming), check: true });
  for (const c of s.checks) {
    if (c.kind === "revit_warnings") rows.push({ label: t("run.revitWarnings"), value: c.before === c.after ? `${c.after}` : t("run.beforeAfter", { before: c.before, after: c.after }) });
    else if (c.kind === "changeset") rows.push({ label: t("run.check"), value: `${c.name ? `${c.name}: ` : ""}${checkRowLine(c.result)}`, changeSetId: c.changeSetId, check: true });
    else rows.push({ label: t("run.runGuard"), value: c.message });
  }
  if (s.status === "failed" && !s.checks.some((c) => c.kind === "guard") && s.endMessage) rows.push({ label: t("common.error"), value: s.endMessage });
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

export const LANES: { lane: TimelineSpan["lane"]; label: MessageKey }[] = [
  { lane: "model", label: "common.model" },
  { lane: "tool", label: "run.tools" },
  { lane: "approval", label: "run.approvals" },
  { lane: "delegate", label: "run.laneDelegates" },
  { lane: "question", label: "run.questions" },
  { lane: "pipeline", label: "run.lanePipeline" },
  { lane: "judge", label: "run.laneJudge" },
  { lane: "moderator", label: "run.laneModerator" },
  { lane: "group", label: "run.laneGroup" },
];

/** Letter of a parallel lane: A, B, C, D. */
const letter = (i: number) => String.fromCharCode(65 + i);

const GROUP_END: Record<GroupEndReason, MessageKey> = { done: "run.groupDone", max_turns: "run.groupMax", guard: "run.groupGuard", failed: "run.groupFailed", cancelled: "run.stopped" };

/** Why a group chat ended, in words. */
export const groupEndText = (reason: GroupEndReason): string => t(GROUP_END[reason]);

/** The moderator's name; round-robin in the UI language. */
export const moderatorName = (label: string | undefined): string => (!label || label === ROUND_ROBIN ? t("hub.roundRobin") : label);

/** "Review: 3 of 3 steps finished", "2 agents; Judge chose B: reason; 1 change set kept, 2 discarded" or "walls: 3 turns of at most 8, moderator: …; the moderator said it is done". */
export function orchestrationLine(o: RunSummary["orchestrations"][number]): string {
  const fin = o.parts.filter((p) => p.status === "finished").length;
  if (o.kind === "group") {
    const line = t("run.groupLine", { name: o.name, turns: t("run.groupTurns", { count: fin }), max: o.maxTurns ?? o.parts.length, moderator: moderatorName(o.moderator) });
    return `${line}${o.reason ? `; ${groupEndText(o.reason)}` : ""}${o.message && o.status === "failed" ? ` (${o.message})` : ""}`;
  }
  if (o.kind === "pipeline") return `${t("run.pipeLine", { name: o.name, fin, steps: t("run.steps", { count: o.parts.length }) })}${o.status === "cancelled" ? `, ${t("run.stopped")}` : o.status === "failed" ? `, ${o.message ?? t("run.stoppedAtFailed")}` : ""}`;
  const parts = [t("run.parLine", { agents: t("run.agents", { count: o.parts.length }), list: o.parts.map((p, i) => `${letter(i)} ${p.label}`).join(", "), fin })];
  if (o.judge?.choice !== null && o.judge?.choice !== undefined) parts.push(t(o.judge.merged ? "run.judgeMerged" : "run.judgeChose", { judge: o.judge.label, letter: letter(o.judge.choice), reason: o.judge.reason }));
  else if (o.message) parts.push(o.message);
  if (o.kept || o.discarded) parts.push(t("run.keptDiscarded", { kept: t("run.changeSets", { count: o.kept ?? 0 }), discarded: o.discarded ?? 0 }));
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
    if (spans.length) rows.push({ key: l.lane, label: t(l.label), depth: 0, spans });
    // Parallel children (Hub 2): one lane each, after the delegates.
    if (l.lane === "delegate") {
      const lanes = [...new Set(timeline.filter((t) => !t.depth && t.lane === "parallel").map((t) => t.parallel ?? 0))].sort();
      for (const i of lanes) rows.push({ key: `parallel|${i}`, label: t("run.parallelN", { letter: letter(i) }), depth: 0, spans: timeline.filter((t) => !t.depth && t.lane === "parallel" && (t.parallel ?? 0) === i) });
    }
  }
  const nested = new Map<string, TimelineRow>();
  for (const s of timeline) {
    if (!s.depth) continue;
    const key = `${s.depth}|${s.via ?? "Delegate"}|${s.parallel ?? ""}`;
    let row = nested.get(key);
    if (!row) nested.set(key, (row = { key, label: `${s.via ?? t("run.delegate")}${s.parallel !== undefined ? ` (${letter(s.parallel)})` : ""}`, depth: s.depth, spans: [] }));
    row.spans.push(s);
  }
  return [...rows, ...[...nested.values()].sort((a, b) => a.depth - b.depth || (a.spans[0]?.startMs ?? 0) - (b.spans[0]?.startMs ?? 0))];
}

/** The table's "Row" cell: the lane, and for a delegate's span whose lane it is. */
export const spanRowLabel = (s: TimelineSpan) => {
  const lane = LANES.find((l) => l.lane === s.lane)?.label;
  return `${s.depth ? `${"↳ ".repeat(s.depth)}${s.via ?? t("run.delegate")} · ` : ""}${s.lane === "parallel" ? t("run.parallelN", { letter: letter(s.parallel ?? 0) }) : lane ? t(lane) : s.lane}`;
};

/** "Asked Fake Agent: read the notes" with its state, for the summary card's Delegates row. */
export function delegationRows(s: RunSummary): string[] {
  return s.delegations.filter((d) => d.kind === "delegate").map((d) => `${d.label}: ${d.task.length > 60 ? `${d.task.slice(0, 59)}…` : d.task} (${t(RUN_STATUS[d.status][1]).toLowerCase()}, ${fmtDuration(d.endMs - d.startMs)})`);
}
