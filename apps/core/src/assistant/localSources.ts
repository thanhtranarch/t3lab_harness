/**
 * Signals from what the Core already holds about a project (roadmap/ab-bim-assistant.md AB.4, card
 * BA05): issues, scheduled-check results, "Needs you" questions and applied change sets. Each source
 * item gives one signal per event (a new issue; an issue changed; a question asked; answered; a run
 * with failing checks; a change set applied), with an external id that names the item and the event,
 * so reading the same item again adds nothing.
 *
 * Pure functions of the source data; the service reads the stores and stores the signals. Text from
 * the items (titles, descriptions, question text) is data: it is cut short and shown, never obeyed.
 */
import type { SignalInput } from "@t3lab/assistant-core";
import { revitDocumentName, type ChangeSet, type Issue, type Question, type Schedule, type ScheduleRun } from "@t3lab/protocol";
import type { SignalHints } from "./store.js";

/** A signal before it has an id, with what the source knows about its item. */
export interface SignalDraft {
  input: Omit<SignalInput, "id">;
  hints: SignalHints;
}

/** Element ids a signal carries at most (they are the cluster's exact keys). */
export const MAX_SIGNAL_ELEMENTS = 50;

const OPEN_ISSUE: ReadonlySet<Issue["status"]> = new Set(["open", "in_progress"]);

function elementIds(issue: Issue): string[] {
  const ids: string[] = [];
  for (const e of issue.elements) {
    const id = e.elementId !== undefined ? String(e.elementId) : e.guid;
    if (id && !ids.includes(id)) ids.push(id);
    if (ids.length >= MAX_SIGNAL_ELEMENTS) break;
  }
  return ids;
}

const STATUS_WORDS: Record<Issue["status"], string> = { open: "reopened", in_progress: "in progress", resolved: "resolved", closed: "closed" };

/**
 * The signals of one issue: "new" when it was filed, and one per later change (`updatedAt`). With
 * `baseline` (the first read of a project) only an open issue gives its "new" signal: old history is
 * not replayed.
 */
export function issueSignals(projectId: string, issue: Issue, opts: { baseline?: boolean } = {}): SignalDraft[] {
  const clash = issue.source.kind === "clash";
  const ids = elementIds(issue);
  const refs = { issueId: issue.id, ...(ids.length ? { elementIds: ids } : {}) };
  const issueHints: SignalHints["issue"] = {
    clash,
    status: issue.status,
    priority: issue.priority,
    ...(issue.discipline ? { discipline: issue.discipline } : {}),
    ...(issue.location?.level ? { level: issue.location.level } : {}),
    ...(issue.labels.length ? { labels: issue.labels.slice(0, 20) } : {}),
  };
  const due = issue.dueDate ? { due: { date: issue.dueDate, from: "issue due date" } } : {};
  const out: SignalDraft[] = [];
  const open = OPEN_ISSUE.has(issue.status);
  if (!opts.baseline || open) {
    out.push({
      input: {
        projectId,
        source: "issue",
        externalId: issue.id,
        time: issue.createdAt,
        author: issue.createdBy,
        title: `${clash ? "New clash" : "New issue"}: ${issue.title}`,
        excerpt: issue.description,
        kind: "request",
        refs,
      },
      hints: { event: "new", itemTitle: issue.title, issue: issueHints, ...due },
    });
  }
  if (!opts.baseline && issue.updatedAt && issue.updatedAt !== issue.createdAt) {
    const closed = issue.status === "resolved" || issue.status === "closed";
    out.push({
      input: {
        projectId,
        source: "issue",
        externalId: `${issue.id}@${issue.updatedAt}`,
        time: issue.updatedAt,
        title: `Issue ${closed ? STATUS_WORDS[issue.status] : `updated (${STATUS_WORDS[issue.status]})`}: ${issue.title}`,
        excerpt: [issue.assignee ? `Assignee: ${issue.assignee}` : "", issue.dueDate ? `Due ${issue.dueDate}` : ""].filter(Boolean).join(" · "),
        kind: closed ? "decision" : "change",
        refs,
      },
      hints: { event: closed ? "closed" : "changed", itemTitle: issue.title, issue: issueHints, ...due },
    });
  }
  return out;
}

/**
 * The signals of a "Needs you" question of a scheduled check: asked (kind `question`) and answered
 * (kind `decision`). With `baseline` only an open question gives a signal.
 */
export function questionSignals(projectId: string, q: Question, opts: { baseline?: boolean; scheduleTitle?: string } = {}): SignalDraft[] {
  const ids = (q.objects?.ids ?? []).slice(0, MAX_SIGNAL_ELEMENTS).map(String);
  const refs = ids.length ? { elementIds: ids } : undefined;
  const label = opts.scheduleTitle ? { label: opts.scheduleTitle } : {};
  const out: SignalDraft[] = [];
  if (!opts.baseline || q.state === "open") {
    out.push({
      input: {
        projectId,
        source: "check",
        externalId: `question:${q.id}`,
        time: q.createdAt,
        author: opts.scheduleTitle ?? "Scheduled check",
        title: `Question: ${q.text}`,
        excerpt: q.text,
        kind: "question",
        ...(refs ? { refs } : {}),
      },
      hints: { event: "new", itemTitle: q.text, ...label },
    });
  }
  if (!opts.baseline && q.state === "answered" && q.answer) {
    const choice = q.choices.find((c) => c.id === q.answer!.choiceId)?.label ?? q.answer.choiceId;
    out.push({
      input: {
        projectId,
        source: "check",
        externalId: `question:${q.id}:answered`,
        time: q.answer.answeredAt,
        ...(q.answer.answeredBy.label ? { author: q.answer.answeredBy.label } : {}),
        title: `Answered "${choice}": ${q.text}`,
        excerpt: q.answer.note ?? "",
        kind: "decision",
        ...(refs ? { refs } : {}),
      },
      hints: { event: "answered", itemTitle: q.text, ...label },
    });
  }
  return out;
}

/**
 * A finished scheduled run whose checks failed gives one signal. Runs of one schedule share a thread,
 * so night after night of the same failures stays one card. With `baseline` only the newest run counts.
 */
export function checkRunSignals(projectId: string, schedule: Pick<Schedule, "id" | "title">, runs: readonly ScheduleRun[], opts: { baseline?: boolean } = {}): SignalDraft[] {
  const done = runs.filter((r) => r.state === "done" && r.endedAt && r.checks && r.checks.failed + r.checks.errors > 0);
  const pick = opts.baseline ? [...done].sort((a, b) => (b.endedAt! < a.endedAt! ? -1 : 1)).slice(0, 1) : done;
  return pick.map((r) => {
    const failed = r.checks!.failed + r.checks!.errors;
    return {
      input: {
        projectId,
        source: "check" as const,
        externalId: `run:${r.id}`,
        threadId: `schedule:${schedule.id}`,
        time: r.endedAt!,
        author: schedule.title,
        title: `${schedule.title}: ${failed} check${failed === 1 ? "" : "s"} failed`,
        excerpt: `${r.checks!.passed} passed, ${r.checks!.failed} failed, ${r.checks!.errors} could not run`,
        kind: "fyi" as const,
      },
      hints: { event: "failed" as const, itemTitle: schedule.title, failedChecks: failed, label: schedule.title },
    };
  });
}

/** An applied change set gives one signal, with the files and Revit / AutoCAD elements it changed as cluster keys. */
export function changeSetSignal(projectId: string | null, cs: ChangeSet, opts: { chatTitle?: string } = {}): SignalDraft | undefined {
  if (cs.state !== "applied" && cs.state !== "applied-to-copy") return undefined;
  const applied = cs.items.filter((i) => i.status === "applied" || i.status === "copied");
  if (!applied.length) return undefined;
  const elementIds: string[] = [];
  let filePath: string | undefined;
  for (const i of applied) {
    if (i.kind === "revit" && elementIds.length < MAX_SIGNAL_ELEMENTS && !elementIds.includes(String(i.elementId))) elementIds.push(String(i.elementId));
    if (i.kind === "file" && !filePath) filePath = i.path;
  }
  const where = cs.target === "files" ? "project files" : cs.document ? revitDocumentName(cs.document) : cs.target;
  const n = applied.length;
  const refs = { ...(elementIds.length ? { elementIds } : {}), ...(filePath ? { filePath } : {}) };
  return {
    input: {
      projectId,
      source: "changeset",
      externalId: cs.id,
      time: cs.updatedAt,
      title: `Change set applied: ${n} change${n === 1 ? "" : "s"} in ${where}`,
      excerpt: opts.chatTitle ? `From the chat "${opts.chatTitle}"` : "",
      kind: "change",
      ...(Object.keys(refs).length ? { refs } : {}),
    },
    hints: { event: "applied", itemTitle: `${n} change${n === 1 ? "" : "s"} in ${where}`, changeSetId: cs.id, ...(filePath ? { path: filePath } : {}), ...(opts.chatTitle ? { label: opts.chatTitle } : {}) },
  };
}
