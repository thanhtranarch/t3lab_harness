/**
 * Issue report export (docs/architecture.md 5.8 "Export issue report"): one issue list built from a
 * change set, a batch report or check results, written as CSV, PDF or a BCF 2.1 zip by the Core.
 * The list is a pure function here, so the UI, the Core and the tests build the same rows.
 */
import { z } from "zod";
import { revitDocumentName, type ChangeSet } from "./changesets.js";
import type { CheckResult } from "./checks.js";
import type { BatchRun } from "./revit.js";
import type { Issue, IssueComment, IssueViewpoint } from "./issues.js";
import { ifcGuidFromUniqueId } from "./ifcGuid.js";

export type IssueRowStatus = "Open" | "Closed" | "Info";

export interface IssueRow {
  /** Stable within the report; the BCF topic GUID is made from the report id and this. */
  key: string;
  title: string;
  description: string;
  status: IssueRowStatus;
  /** Topic type for BCF: "Issue", "Change", "Check". */
  type: "Issue" | "Change" | "Check";
  /** Revit document or file the issue is in. */
  where?: string;
  elementId?: number;
  uniqueId?: string;
  ifcGuid?: string;
  category?: string;
  elementName?: string;
  path?: string;
  line?: number;
  /** More elements of the same issue (a clash has two): extra BCF components. */
  more?: { elementId?: number; ifcGuid?: string }[];
  /** Task fields of a stored issue (issues.ts): owner, discipline profile id, due day YYYY-MM-DD. */
  assignee?: string;
  discipline?: string;
  dueDate?: string;
  /**
   * Set for a stored issue (projectIssueRows): the BCF export then writes the issue as it is,
   * so an import reads the same issue back. `topicGuid` is the BCF topic GUID it was imported from.
   */
  stored?: {
    topicGuid?: string;
    /** BCF TopicStatus: the issue's own status word ("Open", "In Progress", "Resolved", "Closed"). */
    topicStatus: string;
    priority: string;
    labels: string[];
    /** The description as stored, without the lines the CSV and PDF add. */
    description: string;
    comments: IssueComment[];
    viewpoint?: IssueViewpoint;
    createdBy: string;
    createdAt: string;
  };
}

export interface IssueReport {
  id: string;
  title: string;
  source: ReportSource;
  createdAt: string;
  author: string;
  issues: IssueRow[];
}

export type ReportFormat = "csv" | "pdf" | "bcf" | "xlsx";
/** The most issue ids one export or Teams post may name. */
export const ISSUE_EXPORT_IDS_MAX = 2000;
export const ReportSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("changeset"), id: z.string().min(1).max(100) }),
  z.object({ kind: z.literal("batch"), id: z.string().min(1).max(100) }),
  /** Only the check results of a change set. */
  z.object({ kind: z.literal("checks"), id: z.string().min(1).max(100) }),
  /** A project's issues (clash import and others, issues.ts): `id` is the project id. */
  z.object({ kind: z.literal("issues"), id: z.string().min(1).max(100) }),
  /**
   * Only these issues of the project. Its own kind, not an option of `issues`: the web page can be
   * newer than the Core on the PC, and an older Core must refuse it, not export every issue.
   */
  z.object({ kind: z.literal("issues-some"), id: z.string().min(1).max(100), ids: z.array(z.string().min(1).max(100)).min(1).max(ISSUE_EXPORT_IDS_MAX) }),
]);
export type ReportSource = z.infer<typeof ReportSourceSchema>;

/** A project's stored issues (issues.ts) as report rows: status Open or Closed, the elements as components. */
export function projectIssueRows(issues: readonly Issue[]): IssueRow[] {
  return issues.map((i): IssueRow => {
    const [first, ...rest] = i.elements;
    const loc = [i.location?.grid, i.location?.level].filter(Boolean).join(", ");
    return {
      key: i.id,
      title: i.title,
      description: [i.description, loc ? `Location: ${loc}` : "", `Priority: ${i.priority}`].filter(Boolean).join("\n"),
      status: i.status === "resolved" || i.status === "closed" ? "Closed" : "Open",
      type: "Issue",
      ...(first?.file ? { where: first.file } : {}),
      ...(first?.elementId !== undefined ? { elementId: first.elementId } : {}),
      ...(first?.guid ? { ifcGuid: first.guid } : {}),
      ...(first?.name ? { elementName: first.name } : {}),
      ...(i.labels.length ? { category: i.labels.join(", ") } : {}),
      ...(rest.length ? { more: rest.map((e) => ({ ...(e.elementId !== undefined ? { elementId: e.elementId } : {}), ...(e.guid ? { ifcGuid: e.guid } : {}) })) } : {}),
      ...(i.assignee ? { assignee: i.assignee } : {}),
      ...(i.discipline ? { discipline: i.discipline } : {}),
      ...(i.dueDate ? { dueDate: i.dueDate } : {}),
      stored: {
        ...(i.source.kind === "bcf" && typeof i.source.topicGuid === "string" ?{ topicGuid: i.source.topicGuid } : {}),
        topicStatus: { open: "Open", in_progress: "In Progress", resolved: "Resolved", closed: "Closed" }[i.status],
        priority: i.priority,
        labels: i.labels,
        description: i.description,
        comments: i.comments ?? [],
        ...(i.viewpoint ? { viewpoint: i.viewpoint } : {}),
        createdBy: i.createdBy,
        createdAt: i.createdAt,
      },
    };
  });
}

/** The answer of report.export: the file's bytes for the browser download, and where the Core saved it. */
export interface ReportFile {
  name: string;
  mime: string;
  size: number;
  base64: string;
  /** Saved under data/reports/ on this PC. */
  file?: string;
  issues: number;
}

export const REPORT_MIME: Record<ReportFormat, string> = { csv: "text/csv;charset=utf-8", pdf: "application/pdf", bcf: "application/octet-stream", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
export const REPORT_EXT: Record<ReportFormat, string> = { csv: "csv", pdf: "pdf", bcf: "bcfzip", xlsx: "xlsx" };

/** Issues of check results: one per failure, or one per failed check without element rows. */
export function checkIssues(results: readonly CheckResult[], where?: string): IssueRow[] {
  const out: IssueRow[] = [];
  for (const r of results) {
    if (r.status === "passed") continue;
    const status: IssueRowStatus = r.status === "skipped" ? "Info" : "Open";
    if (!r.failures.length) {
      out.push({ key: `check:${r.checkId}`, title: `${r.name}: ${r.message}`, description: r.message, status, type: "Check", ...(where ? { where } : {}) });
      continue;
    }
    r.failures.forEach((f, i) => {
      const subject = f.elementId !== undefined ? `${f.category ? `${f.category} ` : ""}${f.elementId}${f.name ? ` "${f.name}"` : ""}` : f.path ? `${f.path}${f.line ? `:${f.line}` : ""}` : "";
      out.push({
        key: `check:${r.checkId}:${i}`,
        title: `${r.name}${subject ? `: ${subject}` : ""}`,
        description: f.message,
        status,
        type: "Check",
        ...(where ? { where } : {}),
        ...(f.elementId !== undefined ? { elementId: f.elementId } : {}),
        ...(f.uniqueId ? { uniqueId: f.uniqueId } : {}),
        ...(f.ifcGuid ? { ifcGuid: f.ifcGuid } : {}),
        ...(f.category ? { category: f.category } : {}),
        ...(f.name ? { elementName: f.name } : {}),
        ...(f.path ? { path: f.path } : {}),
        ...(f.line ? { line: f.line } : {}),
      });
    });
    if (r.failed > r.failures.length) out.push({ key: `check:${r.checkId}:more`, title: `${r.name}: ${r.failed - r.failures.length} more not listed`, description: r.message, status, type: "Check", ...(where ? { where } : {}) });
  }
  return out;
}

const show = (v: string | null) => (v === null || v === "" ? "(empty)" : v);

/** A change set's issue list: one issue per change (Info when applied, Open when it needs attention), then the check failures. */
export function changeSetIssues(cs: ChangeSet): IssueRow[] {
  const where = cs.document ? revitDocumentName(cs.document) : cs.copy?.path;
  const out: IssueRow[] = [];
  for (const i of cs.items) {
    const needs = i.status === "conflict" || i.status === "failed";
    const status: IssueRowStatus = needs || i.status === "pending" ? "Open" : i.status === "discarded" || i.status === "undone" ? "Closed" : "Info";
    if (i.kind === "revit") {
      const ifc = i.ifcGuid ?? (i.uniqueId ? ifcGuidFromUniqueId(i.uniqueId) : undefined);
      out.push({
        key: i.id, type: needs ? "Issue" : "Change", status,
        title: `${i.category ?? "Element"} ${i.elementId}: ${i.parameter} ${show(i.before)} → ${show(i.after)}`,
        description: [`State: ${i.status}${i.excluded ? " (left out)" : ""}`, i.message, ...i.warnings.map((w) => `Revit warning: ${w}`)].filter(Boolean).join("\n"),
        ...(where ? { where } : {}), elementId: i.elementId,
        ...(i.uniqueId ? { uniqueId: i.uniqueId } : {}), ...(ifc ? { ifcGuid: ifc } : {}),
        ...(i.category ? { category: i.category } : {}), ...(i.elementName ? { elementName: i.elementName } : {}),
      });
    } else if (i.kind === "autocad") {
      out.push({
        key: i.id, type: needs ? "Issue" : "Change", status,
        title: `${i.objectType} ${i.objectName ?? i.target}: ${i.field} ${show(i.before)} → ${show(i.after)}`,
        description: [`State: ${i.status}${i.excluded ? " (left out)" : ""}`, `Handle or name: ${i.target}`, i.message, ...i.warnings.map((w) => `AutoCAD warning: ${w}`)].filter(Boolean).join("\n"),
        ...(where ? { where } : {}),
      });
    } else if (i.kind === "host") {
      out.push({
        key: i.id, type: needs ? "Issue" : "Change", status,
        title: `${i.elementName ?? i.objectId}: ${i.parameter} ${show(i.before)} → ${show(i.after)}`,
        description: [`State: ${i.status}${i.excluded ? " (left out)" : ""}`, `Object: ${i.objectId}`, i.message, ...i.warnings.map((w) => `Warning: ${w}`)].filter(Boolean).join("\n"),
        ...(where ? { where } : {}),
      });
    } else if (i.kind === "issue") {
      out.push({
        key: i.id, type: needs ? "Issue" : "Change", status,
        title: `New issue: ${i.draft.title}`,
        description: [`State: ${i.status}${i.excluded ? " (left out)" : ""}`, i.issueId ? `Issue: ${i.issueId}` : "", i.message].filter(Boolean).join("\n"),
      });
    } else {
      out.push({
        key: i.id, type: needs ? "Issue" : "Change", status,
        title: `${i.op === "create" ? "New" : "Changed"} ${i.path} (+${i.added} −${i.removed})`,
        description: [`State: ${i.status}${i.excluded ? " (left out)" : ""}`, i.message].filter(Boolean).join("\n"),
        path: i.path,
      });
    }
  }
  return [...out, ...checkIssues(cs.checks ?? [], where)];
}

/** A batch report's issue list: per file, its refusal or failure, the naming details, and the write rows. */
export function batchIssues(b: BatchRun): IssueRow[] {
  const out: IssueRow[] = [];
  for (const f of b.files) {
    if (f.status === "failed" || f.status === "refused") out.push({ key: `${f.path}:status`, type: "Issue", status: "Open", title: `${f.name}: ${f.status}`, description: f.message ?? f.status, where: f.name, path: f.path });
    for (const [k, d] of (f.details ?? []).entries()) out.push({ key: `${f.path}:d${k}`, type: "Check", status: "Open", title: `${f.name}: ${d.check} ${d.item}`, description: `${d.item}: ${d.value}`, where: f.name, path: f.path });
    for (const v of f.values ?? []) if (v.check === "warnings" && Number(v.value) > 0 && v.metric === "count") out.push({ key: `${f.path}:w`, type: "Check", status: "Open", title: `${f.name}: ${v.value} Revit warnings`, description: `Revit reports ${v.value} warnings in this file.`, where: f.name, path: f.path });
    for (const [k, r] of (f.rows ?? []).entries()) {
      const needs = r.status === "conflict" || r.status === "failed";
      out.push({
        key: `${f.path}:r${k}`, type: needs ? "Issue" : "Change", status: needs || r.status === "pending" ? "Open" : "Info",
        title: `${f.name}: ${r.category ?? "Element"} ${r.elementId} ${r.parameter} ${show(r.before)} → ${show(r.after)}`,
        description: [`State: ${r.status}`, r.message, ...r.warnings.map((w) => `Revit warning: ${w}`)].filter(Boolean).join("\n"),
        where: f.name, path: f.path, elementId: r.elementId, ...(r.category ? { category: r.category } : {}), ...(r.elementName ? { elementName: r.elementName } : {}),
      });
    }
  }
  return out;
}

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : String(v);
  // A leading = + - @ would run as a formula in Excel: prefix it with a quote mark.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const ISSUE_CSV_COLUMNS = ["#", "Title", "Status", "Type", "Where", "Element id", "IFC GUID", "Unique id", "Category", "Name", "File", "Line", "Description", "Assignee", "Discipline", "Due"] as const;

/** One row of the Issues sheet of an xlsx report: the CSV columns, with numbers kept as numbers. */
export function issueSheetRow(i: IssueRow, n: number): (string | number | null)[] {
  return [n + 1, i.title, i.status, i.type, i.where ?? "", i.elementId ?? null, i.ifcGuid ?? "", i.uniqueId ?? "", i.category ?? "", i.elementName ?? "", i.path ?? "", i.line ?? null, i.description];
}

/** Counts of the Summary sheet: by status, then by discipline (the row's category or label; "(none)" when empty), in the order first met. */
export function issueSummaryCounts(r: IssueReport): { status: [string, number][]; discipline: [string, number][] } {
  const count = (key: (i: IssueRow) => string) => {
    const m = new Map<string, number>();
    for (const i of r.issues) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
    return [...m];
  };
  return { status: count((i) => i.status), discipline: count((i) => i.category?.trim() || "(none)") };
}

/** The issue list as CSV (UTF-8 with a BOM so Excel reads Vietnamese text, CRLF lines). */
export function issuesCsv(r: IssueReport): string {
  const lines = [ISSUE_CSV_COLUMNS.map(csvCell).join(",")];
  r.issues.forEach((i, n) =>
    lines.push([n + 1, i.title, i.status, i.type, i.where ?? "", i.elementId ?? "", i.ifcGuid ?? "", i.uniqueId ?? "", i.category ?? "", i.elementName ?? "", i.path ?? "", i.line ?? "", i.description, i.assignee ?? "", i.discipline ?? "", i.dueDate ?? ""].map(csvCell).join(",")),
  );
  return `﻿${lines.join("\r\n")}\r\n`;
}
