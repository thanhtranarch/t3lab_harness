/**
 * Revit documents and batch runs (docs/architecture.md 6.7, 5.8).
 *
 * The add-in reports every document open in a Revit window (linked models are left out),
 * so tools can read and stage changes in a document that is not the active one.
 * A batch run opens closed .rvt files one at a time in the background, runs a read-only
 * check or a staged write on each, and closes them again. Only the user starts a batch
 * and applies its changes.
 */
import { z } from "zod";
import type { RevitOperation, RevitRawValue } from "./changesets.js";

/** One document open in a Revit window, as the add-in reports it. */
export interface RevitOpenDocument {
  title: string;
  /** Empty or missing for a document that was never saved. */
  path?: string;
  workshared: boolean;
  readOnly: boolean;
  /** A family (.rfa) document. */
  family?: boolean;
  /** The document of the window's active view. */
  active: boolean;
}

/* ---------- batch runs ---------- */

/** Read-only checks a batch can run on each file, each through existing read methods of the add-in. */
export const BATCH_CHECKS = ["counts", "warnings", "sheets", "views", "levels", "naming"] as const;
export type BatchCheckId = (typeof BATCH_CHECKS)[number];

export const BATCH_CHECK_LABELS: Record<BatchCheckId, string> = {
  counts: "Element counts",
  warnings: "Warnings",
  sheets: "Sheet list",
  views: "Views",
  levels: "Levels",
  naming: "Naming check",
};

const value = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);

/** A write rule applied in each file. The Core turns it into operations from the file's own elements. */
export const BatchRuleSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("setParameter"),
    /** Category name or built-in name, e.g. Doors or OST_Doors. */
    category: z.string().trim().min(1).max(200),
    parameter: z.string().trim().min(1).max(200),
    value,
    /** Only elements whose parameter has this value (as Revit shows it). */
    where: z.object({ parameter: z.string().trim().min(1).max(200), equals: z.string().max(2000) }).optional(),
  }),
  z.object({
    kind: z.literal("rename"),
    what: z.enum(["sheets", "views"]),
    /** Sheet number or name; views have only a name. */
    field: z.enum(["number", "name"]),
    /** A regular expression (JavaScript syntax), replaced everywhere it matches. */
    find: z.string().min(1).max(500),
    replace: z.string().max(500),
  }),
]);
export type BatchRule = z.infer<typeof BatchRuleSchema>;

export const BatchTaskSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("check"),
    checks: z.array(z.enum(BATCH_CHECKS)).min(1),
    /** Regular expressions for the naming check (JavaScript syntax). */
    naming: z.object({ sheetNumber: z.string().max(500).optional(), viewName: z.string().max(500).optional() }).optional(),
  }),
  z.object({ kind: z.literal("write"), rules: z.array(BatchRuleSchema).min(1).max(20) }),
]);
export type BatchTask = z.infer<typeof BatchTaskSchema>;

export const BatchOptionsSchema = z.object({
  /** Open files saved in an older Revit (they upgrade on open). Writes then go to a saved copy only. */
  allowUpgrade: z.boolean().default(false),
  /** Per-file time limit in seconds. */
  fileTimeoutSec: z.number().int().min(1).max(3600).default(600),
});
export type BatchOptions = z.infer<typeof BatchOptionsSchema>;

/**
 * proposed: an agent suggested it; nothing runs until the user presses Start.
 * running: files are being opened one at a time. review: a write batch waits for Apply.
 * applying: Apply is running. done / applied / cancelled: finished.
 */
export type BatchState = "proposed" | "running" | "review" | "applying" | "done" | "applied" | "cancelled";

/**
 * waiting: not reached yet. running: open in Revit now. done: checked (or staged, for writes).
 * refused: not opened or not saved, for a reason (newer version, upgrade not allowed, a workshared file saved in place).
 * failed: an error or a time-out; the next file still runs. cancelled: the batch stopped first.
 * applied: Apply saved it. skipped: left out of Apply.
 */
export type BatchFileStatus = "waiting" | "running" | "done" | "refused" | "failed" | "cancelled" | "applied" | "skipped";

/** What the add-in reads from a closed file without opening it (BasicFileInfo). */
export interface BatchFileInfo {
  /** Revit version the file was saved in, e.g. "2023". */
  format?: string;
  workshared: boolean;
  central: boolean;
  /** Saved in the Revit version that runs the batch. */
  currentVersion: boolean;
  /** Saved in a newer Revit: it cannot be opened. */
  laterVersion: boolean;
}

/**
 * A Revit dialog or failure message that came up while a batch file opened, ran or saved, and how
 * the add-in answered it (Batch.cs, BatchDialogs.cs). Only during batch requests; the answers are
 * the safe ones: links that cannot be found are ignored (not loaded), warnings are dismissed, an
 * error that would delete elements is cancelled (never "Delete elements"), and anything unknown is
 * cancelled. A cancelled one fails its file, with the dialog id and text in the report.
 */
export interface BatchDialog {
  /** Revit's DialogId (e.g. TaskDialog_Unresolved_References), or the failure definition id for a failure message. */
  id: string;
  kind: "dialog" | "failure";
  text: string;
  /** What was pressed, e.g. "Ignore and continue opening the project", "Dismissed (warning)", "Cancelled". */
  answer: string;
  /** continued / dismissed: the file went on. cancelled: the file failed. */
  outcome: "continued" | "dismissed" | "cancelled";
  /** When it came up. */
  stage: "open" | "run" | "save";
}

/** The note in the review step of a write batch with a workshared file. */
export const BATCH_WORKSHARED_NOTE = "Workshared: saved as a new central copy; the original central is not touched.";

/** The safe answer to a Revit dialog during a batch (the same rules as BatchDialogs.cs; the fake add-in in the tests uses this). */
export function batchDialogAnswer(d: { id: string; kind: "dialog" | "failure"; severity?: "warning" | "error"; deletesElements?: boolean }): Pick<BatchDialog, "answer" | "outcome"> {
  if (d.kind === "failure") {
    if (d.severity === "warning") return { answer: "Dismissed (warning)", outcome: "dismissed" };
    return d.deletesElements
      ? { answer: "Cancelled: Revit offered to delete elements. Nothing was deleted; this file failed.", outcome: "cancelled" }
      : { answer: "Cancelled: an error. The change was rolled back; this file failed.", outcome: "cancelled" };
  }
  if (d.id === "TaskDialog_Unresolved_References") return { answer: "Ignore and continue opening the project", outcome: "continued" };
  return { answer: "Cancelled: an unknown dialog. This file failed.", outcome: "cancelled" };
}

/** One measured value of a check, e.g. { check: "warnings", metric: "count", value: 12 }. */
export interface BatchCheckValue {
  check: BatchCheckId;
  metric: string;
  value: string | number;
}

/** A row of a write batch's dry run in one file. */
export interface BatchRow {
  op: RevitOperation;
  elementId: number;
  category: string | null;
  elementName: string | null;
  parameter: string;
  before: string | null;
  after: string | null;
  beforeRaw: RevitRawValue;
  warnings: string[];
  status: "pending" | "applied" | "conflict" | "failed";
  message?: string;
}

export interface BatchFile {
  path: string;
  name: string;
  status: BatchFileStatus;
  info?: BatchFileInfo;
  /** Opened detached from central, worksets kept (every workshared file, for checks and writes). */
  detached?: boolean;
  /** Opened from an older version, so it was upgraded in memory. */
  upgraded?: boolean;
  message?: string;
  durationMs?: number;
  /** Check results. */
  values?: BatchCheckValue[];
  /** Details of a check, e.g. sheet numbers that break the naming rule. */
  details?: { check: BatchCheckId; item: string; value: string }[];
  /** Dry-run rows of a write batch. */
  rows?: BatchRow[];
  /** Rows the dry run refused, with the reason. */
  refusedRows?: { elementId: number; parameter: string; reason: string }[];
  /** Left out of Apply by the user. */
  excluded?: boolean;
  /** Where Apply saved it. */
  savedTo?: string;
  /** How Apply saved it: a copy, in place, or (a workshared file) a new central model in the copy folder. */
  savedAs?: "copy" | "inPlace" | "newCentral";
  /** Revit dialogs and failure messages while the file opened, ran and saved, with the answers. */
  dialogs?: BatchDialog[];
}

export type BatchSave = { mode: "copy"; folder: string } | { mode: "inPlace" };
export const BatchSaveSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("copy"), folder: z.string().min(1).max(1000) }),
  z.object({ mode: z.literal("inPlace") }),
]);

export interface BatchRun {
  id: string;
  title: string;
  state: BatchState;
  task: BatchTask;
  options: BatchOptions;
  /** Folder the files came from, if picked as a folder. */
  folder?: string;
  files: BatchFile[];
  /** The Revit window (bridge session) that opens the files. */
  session?: string;
  revitVersion?: string;
  /** Who proposed it: "You" or an agent. */
  proposedBy: string;
  /** The chat an agent proposed it from. */
  conversationId?: string;
  save?: BatchSave;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  /** Goes up by one on every change, so a client keeps the newest copy when pushes and answers cross. */
  rev?: number;
  /** Index of the file being worked on while running or applying. */
  current?: number;
  message?: string;
}

/** Short status line of a batch: "3 files: 2 done, 1 failed". */
export function batchCounts(b: Pick<BatchRun, "files">): Record<BatchFileStatus, number> {
  const out: Record<BatchFileStatus, number> = { waiting: 0, running: 0, done: 0, refused: 0, failed: 0, cancelled: 0, applied: 0, skipped: 0 };
  for (const f of b.files) out[f.status]++;
  return out;
}

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * The batch report as CSV: one line per file and value (checks) or per row (writes),
 * so it opens in Excel as a table. Files without results get one line with the status.
 */
export function batchCsv(b: BatchRun): string {
  const lines: string[][] = [];
  if (b.task.kind === "check") {
    lines.push(["file", "path", "status", "check", "metric", "value", "message"]);
    for (const f of b.files) {
      const vals = [...(f.values ?? []).map((v) => [v.check, v.metric, v.value] as const), ...(f.details ?? []).map((d) => [d.check, d.item, d.value] as const)];
      if (!vals.length) lines.push([f.name, f.path, f.status, "", "", "", f.message ?? ""]);
      for (const [c, m, v] of vals) lines.push([f.name, f.path, f.status, c, m, String(v), f.message ?? ""]);
      for (const d of f.dialogs ?? []) lines.push([f.name, f.path, f.status, "dialog", d.id, d.answer, d.text]);
    }
  } else {
    lines.push(["file", "path", "status", "element", "category", "name", "parameter", "before", "after", "row status", "message"]);
    for (const f of b.files) {
      if (!f.rows?.length) lines.push([f.name, f.path, f.status, "", "", "", "", "", "", "", f.message ?? ""]);
      for (const r of f.rows ?? []) lines.push([f.name, f.path, f.status, String(r.elementId), r.category ?? "", r.elementName ?? "", r.parameter, r.before ?? "", r.after ?? "", r.status, r.message ?? f.message ?? ""]);
      for (const d of f.dialogs ?? []) lines.push([f.name, f.path, f.status, "", "dialog", d.id, "", "", "", d.answer, d.text]);
    }
  }
  return lines.map((l) => l.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
