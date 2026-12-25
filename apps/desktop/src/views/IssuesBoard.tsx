import { BCF_IMPORT_MAX_BYTES, ISSUE_DISCIPLINE_RE, ISSUE_EXPORT_IDS_MAX, ISSUE_PRIORITIES, ISSUE_STATUSES, isIssueDueDate, type Issue, type IssuePatch, type IssuePriority, type IssueStatus, type Project, type ReportSource } from "@t3lab/protocol";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { AssistantCard, BcfImportResult } from "@t3lab/protocol";
import { useAppState } from "../core/appState";
import { focusTodayCard } from "../core/todayFocus";
import { isOpenCard, isTask } from "../core/today";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import { formatDateTime, type MessageKey, t, useT } from "../i18n";
import { ExportButtons } from "./IssueExport";
import { T3Icon } from "./T3Icon";
import { Dot } from "./Dots";

/** The board's columns, in the order work moves. */
export const BOARD_COLUMNS: readonly IssueStatus[] = ISSUE_STATUSES;

export const STATUS_KEY: Record<IssueStatus, MessageKey> = { open: "issues.statusOpen", in_progress: "issues.statusInProgress", resolved: "issues.statusResolved", closed: "issues.statusClosed" };
const PRIORITY_KEY: Record<IssuePriority, MessageKey> = { low: "issues.priorityLow", normal: "issues.priorityNormal", high: "issues.priorityHigh", critical: "issues.priorityCritical" };
const SOURCE_KEY: Record<string, MessageKey> = { clash: "issues.sourceClash", manual: "issues.sourceManual", agent: "issues.sourceAgent", bcf: "issues.sourceBcf", revizto: "issues.sourceRevizto" };
/** Running work is blue, done work green, the rest neutral (DESIGN.md: colour is state). */
const STATUS_COLOR: Record<IssueStatus, string> = { open: "var(--t3-data-neutral)", in_progress: "var(--t3-running)", resolved: "var(--t3-ok)", closed: "var(--t3-data-neutral)" };
const PRIORITY_RANK: Record<IssuePriority, number> = { critical: 0, high: 1, normal: 2, low: 3 };

/** The owner filter's value for issues nobody owns yet (an owner is free text, so it needs a value no text has). */
export const NO_OWNER = "\u0000none";

export interface BoardFilters {
  /** "" = every discipline. */
  discipline: string;
  /** "" = every owner; NO_OWNER = issues without one. */
  owner: string;
  /** "" = every source kind ("clash", "manual", "agent", …). */
  source: string;
}
export const NO_FILTERS: BoardFilters = { discipline: "", owner: "", source: "" };

/** Today as `YYYY-MM-DD` in the PC's time zone (due dates are calendar days). */
export function localDay(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Past its due day and still open or in progress. */
export function isOverdue(i: Pick<Issue, "dueDate" | "status">, today: string): boolean {
  return !!i.dueDate && i.dueDate < today && (i.status === "open" || i.status === "in_progress");
}

export const sourceKind = (i: Pick<Issue, "source">): string => (typeof i.source?.kind === "string" ? i.source.kind : "manual");

export function filterIssues(issues: Issue[], f: BoardFilters): Issue[] {
  return issues.filter(
    (i) =>
      (!f.discipline || i.discipline === f.discipline) &&
      (!f.owner || (f.owner === NO_OWNER ? !i.assignee : i.assignee === f.owner)) &&
      (!f.source || sourceKind(i) === f.source),
  );
}

/** Issues by status after the filters; in a column the soonest due day first, then priority, then the oldest. */
export function boardColumns(issues: Issue[], f: BoardFilters): Record<IssueStatus, Issue[]> {
  const out = Object.fromEntries(BOARD_COLUMNS.map((s) => [s, [] as Issue[]])) as Record<IssueStatus, Issue[]>;
  for (const i of filterIssues(issues, f)) (out[i.status] ?? out.open).push(i);
  for (const s of BOARD_COLUMNS)
    out[s].sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.createdAt.localeCompare(b.createdAt));
  return out;
}

/** The values each filter can take: the disciplines, owners and sources the project's issues have. */
export function filterOptions(issues: Issue[]): { disciplines: string[]; owners: string[]; sources: string[]; unowned: boolean } {
  const sorted = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
  return { disciplines: sorted(issues.map((i) => i.discipline)), owners: sorted(issues.map((i) => i.assignee)), sources: sorted(issues.map(sourceKind)), unowned: issues.some((i) => !i.assignee) };
}

/** What the board's export covers: the whole project, or only what the filters show when they hide something. */
export function boardExport(issues: Issue[], f: BoardFilters, projectId: string): { source?: ReportSource; narrowed?: number } {
  const shown = filterIssues(issues, f);
  if (shown.length === issues.length) return { source: { kind: "issues", id: projectId } };
  const source: ReportSource | undefined = shown.length && shown.length <= ISSUE_EXPORT_IDS_MAX ? { kind: "issues-some", id: projectId, ids: shown.map((i) => i.id) } : undefined;
  return { ...(source ? { source } : {}), narrowed: shown.length };
}

/** What "Set for N" edits. Empty leaves a field as it is on every ticked issue. */
export interface BulkForm {
  assignee: string;
  discipline: string;
  dueDate: string;
  status: IssueStatus | "";
}
export const NO_BULK: BulkForm = { assignee: "", discipline: "", dueDate: "", status: "" };

/** Only the filled fields; undefined when none is. */
export function bulkPatch(f: BulkForm): IssuePatch | undefined {
  const p: IssuePatch = {};
  if (f.assignee.trim()) p.assignee = f.assignee.trim();
  if (f.discipline.trim()) p.discipline = f.discipline.trim().toLowerCase();
  if (f.dueDate) p.dueDate = f.dueDate;
  if (f.status) p.status = f.status;
  return Object.keys(p).length ? p : undefined;
}

export function bulkProblem(f: BulkForm): MessageKey | undefined {
  const p = bulkPatch(f);
  if (p?.discipline && !ISSUE_DISCIPLINE_RE.test(p.discipline)) return "issues.badDiscipline";
  if (p?.dueDate && !isIssueDueDate(p.dueDate)) return "issues.badDue";
  return undefined;
}

/** Splits the ticked issues into those on screen (the only ones a bulk edit changes) and those the filters hide. */
export function tickedIssues(issues: Issue[], f: BoardFilters, ticked: string[]): { shown: Issue[]; hidden: number } {
  const on = new Set(ticked);
  const all = issues.filter((i) => on.has(i.id));
  const shown = filterIssues(all, f);
  return { shown, hidden: all.length - shown.length };
}

/** issues.update for each issue in turn; one that fails does not stop the others. */
export async function updateIssues(core: Pick<CoreClient, "call">, projectId: string, issues: Issue[], patch: IssuePatch): Promise<{ done: Issue[]; failed: { issue: Issue; reason: string }[] }> {
  const done: Issue[] = [];
  const failed: { issue: Issue; reason: string }[] = [];
  for (const issue of issues) {
    try {
      done.push(await updateIssue(core, projectId, issue.id, patch));
    } catch (e) {
      failed.push({ issue, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { done, failed };
}

/** The line shown after a bulk edit; a partial failure names each issue that did not change. */
export function bulkNote(r: { done: Issue[]; failed: { issue: Issue; reason: string }[] }): { text: string; error: boolean } {
  if (!r.failed.length) return { text: t("issues.bulkDone", { count: r.done.length }), error: false };
  const list = r.failed.map((x) => `${x.issue.title} (${x.reason})`).join("; ");
  return { text: t("issues.bulkFailed", { done: r.done.length, total: r.done.length + r.failed.length, list }), error: true };
}

/** A field's suggestions: the values the project's issues already use. */
function Suggestions({ id, values }: { id: string; values: string[] }) {
  return <datalist id={id}>{values.map((v) => <option key={v} value={v} />)}</datalist>;
}

/** Above the board while issues are ticked: set owner, discipline, due day or status for all of them. */
export function BulkBar({ count, hidden, owners, disciplines, busy, onApply, onClear }: { count: number; hidden: number; owners: string[]; disciplines: string[]; busy?: boolean; onApply: (patch: IssuePatch) => void; onClear: () => void }) {
  const t = useT();
  const id = useId();
  const [form, setForm] = useState<BulkForm>(NO_BULK);
  const set = <K extends keyof BulkForm>(k: K, v: BulkForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const problem = bulkProblem(form);
  const patch = problem ? undefined : bulkPatch(form);
  return (
    <form className="ib-bulk" aria-label={t("issues.bulk")} onSubmit={(e) => { e.preventDefault(); if (patch && count && !busy) onApply(patch); }}>
      <input className="t3-input" list={`${id}o`} aria-label={t("issues.owner")} placeholder={t("issues.owner")} value={form.assignee} maxLength={120} onChange={(e) => set("assignee", e.target.value)} />
      <input className="t3-input t3-data" list={`${id}d`} aria-label={t("issues.discipline")} placeholder={t("issues.discipline")} title={t("issues.disciplineHint")} value={form.discipline} maxLength={24} onChange={(e) => set("discipline", e.target.value)} />
      <input className="t3-input t3-data" type="date" aria-label={t("issues.dueDate")} title={t("issues.dueDate")} value={form.dueDate} onChange={(e) => set("dueDate", e.target.value)} />
      <select className="t3-select" aria-label={t("common.status")} value={form.status} onChange={(e) => set("status", e.target.value as BulkForm["status"])}>
        <option value="">{t("issues.bulkKeep")}</option>
        {BOARD_COLUMNS.map((s) => <option key={s} value={s}>{t(STATUS_KEY[s])}</option>)}
      </select>
      <button type="submit" className="t3-btn t3-btn--sm" disabled={busy || !patch || !count}>{t("issues.bulkSet", { n: count })}</button>
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onClear}>{t("issues.bulkClear")}</button>
      {hidden > 0 && <span className="hint t3-muted" role="status">{t("issues.bulkHidden", { count: hidden })}</span>}
      {problem && <span className="hint err" role="alert">{t(problem)}</span>}
      <Suggestions id={`${id}o`} values={owners} />
      <Suggestions id={`${id}d`} values={disciplines} />
    </form>
  );
}

export const sourceLabel = (kind: string) => t(SOURCE_KEY[kind] ?? "issues.sourceOther");

/** The https link of the outside issue an issue mirrors (a Revizto issue), if the agent gave one. */
export function externalLink(i: Pick<Issue, "source">): string | undefined {
  const url = (i.source as { url?: unknown }).url;
  return typeof url === "string" && /^https:\/\//i.test(url) ? url : undefined;
}
/** Revit ElementIds of an issue, once each. */
export const revitIds = (i: Pick<Issue, "elements">) => [...new Set(i.elements.flatMap((e) => (e.elementId !== undefined ? [e.elementId] : [])))];

/** What the side form edits. Empty text clears an optional field. */
export interface IssueForm {
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  assignee: string;
  discipline: string;
  dueDate: string;
}

export const formOf = (i: Issue): IssueForm => ({ title: i.title, description: i.description, status: i.status, priority: i.priority, assignee: i.assignee ?? "", discipline: i.discipline ?? "", dueDate: i.dueDate ?? "" });

/** Only the fields the user changed; a cleared owner, discipline or due day is sent as null. Undefined when nothing changed. */
export function formPatch(i: Issue, f: IssueForm): IssuePatch | undefined {
  const p: IssuePatch = {};
  if (f.title.trim() !== i.title) p.title = f.title.trim();
  if (f.description !== i.description) p.description = f.description;
  if (f.status !== i.status) p.status = f.status;
  if (f.priority !== i.priority) p.priority = f.priority;
  for (const k of ["assignee", "discipline", "dueDate"] as const) {
    const v = (k === "discipline" ? f[k].trim().toLowerCase() : f[k].trim());
    if (v !== (i[k] ?? "")) p[k] = v || null;
  }
  return Object.keys(p).length ? p : undefined;
}

/** A message key when the form cannot be saved as it is. */
export function formProblem(f: IssueForm): MessageKey | undefined {
  if (!f.title.trim()) return "issues.needTitle";
  const d = f.discipline.trim().toLowerCase();
  if (d && !ISSUE_DISCIPLINE_RE.test(d)) return "issues.badDiscipline";
  if (f.dueDate.trim() && !isIssueDueDate(f.dueDate.trim())) return "issues.badDue";
  return undefined;
}

/** Changes one issue through the Core (issues.update). */
export function updateIssue(core: Pick<CoreClient, "call">, projectId: string, id: string, patch: IssuePatch): Promise<Issue> {
  return core.call("issues.update", { projectId, id, patch });
}

/** A file's bytes as base64, in slices so a large file does not overflow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** The line shown after an import: the counts, and how many snapshot pictures were left out. */
export function importNote(r: BcfImportResult): string {
  const parts = [t("issues.importDone", { version: r.version, created: r.created, updated: r.updated, unchanged: r.unchanged, skipped: r.skipped })];
  if (r.snapshotsIgnored) parts.push(t("issues.importSnapshots", { count: r.snapshotsIgnored }));
  parts.push(...r.warnings.slice(0, 3));
  return parts.join(" ");
}

/** Sends a BCF file to the Core (issues.importBcf). A file over the limit is refused here, before it is read. */
export async function importBcfFile(core: Pick<CoreClient, "call">, projectId: string, file: Pick<File, "size" | "arrayBuffer">): Promise<{ text: string; error: boolean }> {
  if (file.size > BCF_IMPORT_MAX_BYTES) return { text: t("issues.importTooBig", { mb: Math.round(BCF_IMPORT_MAX_BYTES / 1024 / 1024) }), error: true };
  try {
    const r = await core.call("issues.importBcf", { projectId, base64: bytesToBase64(new Uint8Array(await file.arrayBuffer())) });
    return { text: importNote(r), error: false };
  } catch (e) {
    return { text: t("issues.importFailed", { reason: e instanceof Error ? e.message : String(e) }), error: true };
  }
}

/**
 * Selects an issue's elements in Revit. An issue made from a clash uses the Clashes view's call
 * (clash.showInRevit); any other issue sends its ElementIds to the Revit add-in's set_selection,
 * as a "Select in Revit" button in a chat does. Returns the line to show.
 */
export async function selectInRevit(core: Pick<CoreClient, "call">, projectId: string, i: Issue): Promise<{ text: string; error: boolean }> {
  const src = i.source as { kind: string; clashSetId?: unknown; clashId?: unknown };
  if (src.kind === "clash" && typeof src.clashSetId === "string" && typeof src.clashId === "string") {
    const r = await core.call("clash.showInRevit", { projectId, setId: src.clashSetId, clashId: src.clashId, side: "both" });
    return { text: `${t("cs.selected", { elements: t("run.elements", { count: r.selected }) })}${r.missing.length ? ` ${t("cs.notFound", { ids: r.missing.join(", ") })}` : ""}`, error: false };
  }
  const r = await core.call("tools.call", { toolId: "revit__set_selection", args: { element_ids: revitIds(i), zoom: true }, projectId, client: "issues" });
  return r.isError ? { text: r.text, error: true } : { text: t("cs.selected", { elements: t("run.elements", { count: revitIds(i).length }) }), error: false };
}

/** The task card of each issue, an open one before a closed one (TK16). */
export function taskByIssue(cards: readonly AssistantCard[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of [...cards].sort((a, b) => Number(isOpenCard(b)) - Number(isOpenCard(a)))) {
    if (isTask(c) && c.links.issueId) out[c.links.issueId] ??= c.id;
  }
  return out;
}

export interface IssuesBoardViewProps {
  /** Undefined while the list loads. */
  issues: Issue[] | undefined;
  filters: BoardFilters;
  today: string;
  openId?: string;
  busy?: boolean;
  onFilters: (f: BoardFilters) => void;
  onOpen: (id: string) => void;
  onStatus: (i: Issue, status: IssueStatus) => void;
  /** Ids ticked for a bulk edit; the cards have a tick box when `onTick` is given. */
  ticked?: string[];
  onTick?: (id: string) => void;
  /** The task card of an issue (taskByIssue), and what "Open task" does with it. */
  tasks?: Record<string, string>;
  onOpenTask?: (cardId: string) => void;
}

/** The board: filters on top, one column per status, a card per issue with a status select. */
export function IssuesBoardView({ issues, filters, today, openId, busy, onFilters, onOpen, onStatus, ticked, onTick, tasks, onOpenTask }: IssuesBoardViewProps) {
  const t = useT();
  const cols = useMemo(() => boardColumns(issues ?? [], filters), [issues, filters]);
  const opts = useMemo(() => filterOptions(issues ?? []), [issues]);
  if (!issues) return <p className="t3-muted">{t("issues.loading")}</p>;
  if (!issues.length) return <p className="t3-muted">{t("issues.noIssues")}</p>;
  const shown = BOARD_COLUMNS.reduce((n, s) => n + cols[s].length, 0);
  return (
    <>
      <div className="ib-filters" role="group" aria-label={t("issues.filters")}>
        <select className="t3-select" aria-label={t("issues.discipline")} value={filters.discipline} onChange={(e) => onFilters({ ...filters, discipline: e.target.value })}>
          <option value="">{t("issues.allDisciplines")}</option>
          {opts.disciplines.map((d) => <option key={d} value={d}>{d.toUpperCase()}</option>)}
        </select>
        <select className="t3-select" aria-label={t("issues.owner")} value={filters.owner} onChange={(e) => onFilters({ ...filters, owner: e.target.value })}>
          <option value="">{t("issues.allOwners")}</option>
          {opts.unowned && <option value={NO_OWNER}>{t("issues.noOwner")}</option>}
          {opts.owners.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <select className="t3-select" aria-label={t("issues.source")} value={filters.source} onChange={(e) => onFilters({ ...filters, source: e.target.value })}>
          <option value="">{t("issues.allSources")}</option>
          {opts.sources.map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}
        </select>
        <span className="t3-faint">{t("issues.shownOf", { shown, total: issues.length })}</span>
      </div>
      {shown === 0 && <p className="t3-muted">{t("issues.noMatch")}</p>}
      <div className="ib-board">
        {BOARD_COLUMNS.map((s) => (
          <section key={s} className="ib-col" aria-label={t(STATUS_KEY[s])} data-status={s}>
            <h2 className="ib-col-head"><span className="t3-label">{t(STATUS_KEY[s])}</span> <span className="t3-data t3-faint">{cols[s].length}</span></h2>
            {cols[s].map((i) => {
              const late = isOverdue(i, today);
              return (
                <article key={i.id} className="ib-card" aria-current={i.id === openId} data-issue={i.id}>
                  <div className="ib-card-head">
                    {onTick && <input type="checkbox" aria-label={t("issues.tick", { title: i.title })} checked={!!ticked?.includes(i.id)} disabled={busy} onChange={() => onTick(i.id)} />}
                    <button type="button" className="ib-card-title" onClick={() => onOpen(i.id)}>{i.title}</button>
                  </div>
                  <div className="ib-card-meta">
                    {i.discipline && <span className="t3-tag ib-disc">{i.discipline}</span>}
                    {(i.priority === "high" || i.priority === "critical") && <span className="t3-tag" style={{ ["--c" as string]: "var(--t3-warn)" }}>{t(PRIORITY_KEY[i.priority])}</span>}
                    <span className="ib-owner">{i.assignee ?? <span className="t3-faint">{t("issues.noOwner")}</span>}</span>
                  </div>
                  <div className="ib-card-meta">
                    {i.dueDate && <span className={`ib-due${late ? " ib-late" : ""}`} title={late ? t("issues.overdue") : undefined}>{t.rich("issues.dueOn", { date: <span className="t3-data">{i.dueDate}</span> })}</span>}
                    <span className="t3-faint">{t("issues.elementsN", { count: i.elements.length })}</span>
                    <span className="grow" />
                    {tasks?.[i.id] && onOpenTask && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpenTask(tasks[i.id]!)}>{t("today.openTask")}</button>}
                    <select className="t3-select ib-status" aria-label={t("issues.statusOf", { title: i.title })} value={i.status} disabled={busy} onChange={(e) => onStatus(i, e.target.value as IssueStatus)}>
                      {BOARD_COLUMNS.map((x) => <option key={x} value={x}>{t(STATUS_KEY[x])}</option>)}
                    </select>
                  </div>
                </article>
              );
            })}
          </section>
        ))}
      </div>
    </>
  );
}

/** The side form of one issue: edit the task fields, save with issues.update, select its elements in Revit. */
export function IssueFormCard({ issue, busy, owners = [], disciplines = [], onSave, onSelect, onClose }: { issue: Issue; busy?: boolean; owners?: string[]; disciplines?: string[]; onSave: (patch: IssuePatch) => void; onSelect: () => void; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [form, setForm] = useState<IssueForm>(() => formOf(issue));
  useEffect(() => setForm(formOf(issue)), [issue]);
  const set = <K extends keyof IssueForm>(k: K, v: IssueForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const problem = formProblem(form);
  const patch = problem ? undefined : formPatch(issue, form);
  const ids = revitIds(issue);
  return (
    <section className="t3-float props-card ib-form" aria-label={t("issues.issue")}>
      <div className="clash-card-head">
        <h2 className="t3-title">{issue.title}</h2>
        <button className="t3-icon-btn" title={t("common.close")} onClick={onClose}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      <p className="t3-faint hint">{t("issues.madeBy", { who: issue.createdBy, date: formatDateTime(issue.createdAt), source: sourceLabel(sourceKind(issue)) })}
        {externalLink(issue) && <><Dot /><a href={externalLink(issue)} target="_blank" rel="noopener noreferrer">{t("issues.openExternal", { source: sourceLabel(sourceKind(issue)) })}</a></>}</p>
      <label className="t3-field"><span className="t3-label">{t("issues.title")}</span><input className="t3-input" value={form.title} maxLength={300} onChange={(e) => set("title", e.target.value)} /></label>
      <label className="t3-field"><span className="t3-label">{t("issues.description")}</span><textarea className="t3-textarea" rows={4} value={form.description} onChange={(e) => set("description", e.target.value)} /></label>
      <div className="ib-form-row">
        <label className="t3-field"><span className="t3-label">{t("common.status")}</span>
          <select className="t3-select" value={form.status} onChange={(e) => set("status", e.target.value as IssueStatus)}>{BOARD_COLUMNS.map((s) => <option key={s} value={s}>{t(STATUS_KEY[s])}</option>)}</select>
        </label>
        <label className="t3-field"><span className="t3-label">{t("issues.priority")}</span>
          <select className="t3-select" value={form.priority} onChange={(e) => set("priority", e.target.value as IssuePriority)}>{ISSUE_PRIORITIES.map((p) => <option key={p} value={p}>{t(PRIORITY_KEY[p])}</option>)}</select>
        </label>
      </div>
      <label className="t3-field"><span className="t3-label">{t("issues.owner")}</span><input className="t3-input" list={`${id}o`} value={form.assignee} maxLength={120} placeholder={t("issues.ownerPh")} onChange={(e) => set("assignee", e.target.value)} /></label>
      <div className="ib-form-row">
        <label className="t3-field"><span className="t3-label">{t("issues.discipline")}</span><input className="t3-input t3-data" list={`${id}d`} value={form.discipline} maxLength={24} placeholder="arc" title={t("issues.disciplineHint")} onChange={(e) => set("discipline", e.target.value)} /></label>
        <label className="t3-field"><span className="t3-label">{t("issues.dueDate")}</span><input className="t3-input t3-data" type="date" value={form.dueDate} onChange={(e) => set("dueDate", e.target.value)} /></label>
      </div>
      <Suggestions id={`${id}o`} values={owners} />
      <Suggestions id={`${id}d`} values={disciplines} />
      {problem && <p className="hint err" role="alert">{t(problem)}</p>}
      <div className="clash-card-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !patch} onClick={() => patch && onSave(patch)}>{t("issues.save")}</button>
        <button className="t3-btn t3-btn--sm" disabled={busy || !ids.length} title={!ids.length ? t("issues.noElementIds") : undefined} onClick={onSelect}>{ids.length ? t("issues.selectN", { n: ids.length }) : t("cs.selectInRevit")}</button>
      </div>
    </section>
  );
}

/** The Issues board of a project (Models → Issues): by status, filtered, with quick edits. */
export function IssuesBoard({ project }: { project: Project }) {
  const t = useT();
  const core = useCore();
  const [issues, setIssues] = useState<Issue[]>();
  const [filters, setFilters] = useState<BoardFilters>(NO_FILTERS);
  const [openId, setOpenId] = useState<string>();
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean }>();
  const { setView } = useAppState();
  const [tasks, setTasks] = useState<Record<string, string>>({});
  // No button when the assistant is off (the Core then answers no cards, or refuses).
  useEffect(() => {
    let live = true;
    setTasks({});
    Promise.resolve(core.call("assistant.cards", { projectId: project.id, closed: true })).then((r) => { if (live) setTasks(taskByIssue(r.cards)); }).catch(() => undefined);
    return () => { live = false; };
  }, [core, project.id]);

  const load = useCallback(() => core.call("issues.list", { projectId: project.id }).then(setIssues, (e: Error) => setNote({ text: e.message, error: true })), [core, project.id]);
  useEffect(() => {
    setIssues(undefined);
    setOpenId(undefined);
    setTicked([]);
    setFilters(NO_FILTERS);
    void load();
  }, [load]);

  const act = async (f: () => Promise<{ text: string; error: boolean } | void>) => {
    setBusy(true);
    setNote(undefined);
    try {
      const r = await f();
      if (r) setNote(r);
    } catch (err) {
      setNote({ text: err instanceof Error ? err.message : String(err), error: true });
    } finally {
      setBusy(false);
    }
  };
  const save = (id: string, patch: IssuePatch) =>
    act(async () => {
      const next = await updateIssue(core, project.id, id, patch);
      setIssues((cur) => cur?.map((i) => (i.id === id ? next : i)));
      return { text: t("issues.saved"), error: false };
    });
  const bulk = (targets: Issue[], patch: IssuePatch) =>
    act(async () => {
      const r = await updateIssues(core, project.id, targets, patch);
      const next = new Map(r.done.map((i) => [i.id, i]));
      setIssues((cur) => cur?.map((i) => next.get(i.id) ?? i));
      // What changed is unticked; a failed issue and a hidden one stay ticked.
      setTicked((cur) => cur.filter((id) => !next.has(id)));
      return bulkNote(r);
    });
  const open = issues?.find((i) => i.id === openId);
  const opts = useMemo(() => filterOptions(issues ?? []), [issues]);
  const selection = tickedIssues(issues ?? [], filters, ticked);
  const out = boardExport(issues ?? [], filters, project.id);
  const pick = useRef<HTMLInputElement>(null);
  const importFile = (file: File | undefined) => {
    if (!file) return;
    void act(async () => {
      const r = await importBcfFile(core, project.id, file);
      if (!r.error) await load();
      return r;
    });
  };

  return (
    <div className="ib-grid">
      <section className="ib-main" aria-label={t("issues.board")}>
        <div className="ib-head">
          {out.source && <ExportButtons key={JSON.stringify(out.source)} source={out.source} label={out.narrowed === undefined ? t("issues.export") : t("issues.exportShown", { count: out.narrowed })} />}
          {!out.source && !!out.narrowed && <span className="hint t3-muted">{t("issues.exportTooMany", { count: out.narrowed, max: ISSUE_EXPORT_IDS_MAX })}</span>}
          <input ref={pick} type="file" hidden accept=".bcfzip,.bcf,.zip" aria-label={t("issues.importBcf")} data-testid="bcf-file" onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" title={t("issues.importBcfTitle")} disabled={busy} onClick={() => pick.current?.click()}>
            <i className="codicon codicon-cloud-download" aria-hidden="true" />
            {busy ? t("issues.importing") : t("issues.importBcf")}
          </button>
          <span className="grow" />
          <button className="t3-icon-btn" title={t("issues.reload")} disabled={busy} onClick={() => void load()}><T3Icon name="mcp-reload" /></button>
        </div>
        {note && <p className={note.error ? "run-error notice" : "t3-status t3-status--ok clash-note"} role={note.error ? "alert" : "status"}>{note.text}</p>}
        {selection.shown.length + selection.hidden > 0 && <BulkBar count={selection.shown.length} hidden={selection.hidden} owners={opts.owners} disciplines={opts.disciplines} busy={busy} onApply={(p) => void bulk(selection.shown, p)} onClear={() => setTicked([])} />}
        <IssuesBoardView tasks={tasks} onOpenTask={(id) => { focusTodayCard(id); setView("today"); }} ticked={ticked} onTick={(id) => setTicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))} issues={issues} filters={filters} today={localDay()} busy={busy} {...(openId ? { openId } : {})} onFilters={setFilters} onOpen={setOpenId} onStatus={(i, status) => void save(i.id, { status })} />
      </section>
      {open && <IssueFormCard issue={open} busy={busy} owners={opts.owners} disciplines={opts.disciplines} onSave={(p) => void save(open.id, p)} onSelect={() => void act(() => selectInRevit(core, project.id, open))} onClose={() => setOpenId(undefined)} />}
    </div>
  );
}
