/**
 * Clash results imported from a coordination tool: a Navisworks Clash Detective report
 * (XML, or the HTML tabular report) or a generic CSV (docs/architecture.md 12.2, v1).
 */
import { z } from "zod";
import {
  ISSUE_ASSIGNEE_MAX, ISSUE_DESCRIPTION_MAX, ISSUE_DISCIPLINE_RE, ISSUE_LABEL_MAX, ISSUE_LABELS_MAX, ISSUE_PRIORITIES, ISSUE_STATUSES, ISSUE_TITLE_MAX,
  isIssueDueDate, type Issue,
} from "./issues.js";

/**
 * The fields issues.update may change. Left out: unchanged. `null` or "" clears assignee,
 * discipline and due date. A due date must be a real day (YYYY-MM-DD).
 */
export const IssuePatchSchema = z.object({
  title: z.string().trim().min(1).max(ISSUE_TITLE_MAX).optional(),
  description: z.string().max(ISSUE_DESCRIPTION_MAX).optional(),
  status: z.enum(ISSUE_STATUSES).optional(),
  priority: z.enum(ISSUE_PRIORITIES).optional(),
  labels: z.array(z.string().trim().min(1).max(ISSUE_LABEL_MAX)).max(ISSUE_LABELS_MAX).optional(),
  assignee: z.string().trim().max(ISSUE_ASSIGNEE_MAX).nullable().optional(),
  discipline: z.union([z.literal(""), z.string().regex(ISSUE_DISCIPLINE_RE, "a discipline id: lower-case letters, digits and -")]).nullable().optional(),
  dueDate: z.union([z.literal(""), z.string().refine(isIssueDueDate, "a day as YYYY-MM-DD")]).nullable().optional(),
}).strict();

/** Largest BCF zip the import takes: 25 MB, sent as base64. */
export const BCF_IMPORT_MAX_BYTES = 25 * 1024 * 1024;
export const BCF_IMPORT_BASE64_MAX = Math.ceil((BCF_IMPORT_MAX_BYTES * 4) / 3) + 8;

/** What an import did. */
export interface BcfImportResult {
  /** "2.1" or "3.0", from bcf.version (2.1 when the file has none). */
  version: string;
  /** Topics found in the file. */
  topics: number;
  created: number;
  /** Issues imported before that changed. */
  updated: number;
  /** Issues imported before that did not change. */
  unchanged: number;
  /** Topics left out (no title, a repeated GUID). */
  skipped: number;
  /** Snapshot pictures in the file: this store keeps no pictures, so they are not kept. */
  snapshotsIgnored: number;
  /** Short notes (at most 20): unreadable viewpoints, unknown statuses and so on. */
  warnings: string[];
}

export const CLASH_STATUSES = ["new", "active", "reviewed", "approved", "resolved"] as const;
export type ClashStatus = (typeof CLASH_STATUSES)[number];

export const CLASH_FORMATS = ["navisworks-xml", "navisworks-html", "csv"] as const;
export type ClashFormat = (typeof CLASH_FORMATS)[number];

/** File types the import accepts. */
export const CLASH_FILE_EXTENSIONS = [".xml", ".html", ".htm", ".csv"] as const;

/** One side of a clash. Ids are kept as the report gives them. */
export interface ClashElement {
  /** IFC GlobalId when the model came from IFC (or the report lists one). */
  guid?: string;
  /** Revit ElementId ("Element ID" attribute of NWC files from Revit). */
  elementId?: number;
  layer?: string;
  name?: string;
  type?: string;
  /** Model file (first node of the selection tree path). */
  file?: string;
  /** Selection tree path, from the file down to the item. */
  path?: string[];
}

export interface Clash {
  /** Stable within a set: "<test>/<clash name>". */
  id: string;
  test: string;
  /** The clash's name in the report ("Clash12"). */
  name: string;
  /** Navisworks result GUID, when given. */
  guid?: string;
  status: ClashStatus;
  /** Negative = penetration depth, in the report's units. */
  distance?: number;
  description?: string;
  grid?: string;
  level?: string;
  point?: [number, number, number];
  found?: string;
  a: ClashElement;
  b: ClashElement;
}

export interface ClashTestSummary {
  name: string;
  count: number;
  /** Test type and tolerance from the report ("hard", 0.01). */
  type?: string;
  tolerance?: number;
}

export interface ClashSet {
  id: string;
  projectId: string;
  /** Path of the report, relative to the project folder. */
  file: string;
  format: ClashFormat;
  /** Length unit of distances and points ("m", "ft", "mm"), when the report says. */
  units?: string;
  importedAt: string;
  tests: ClashTestSummary[];
  count: number;
  /** Rows the parser could not read, with a reason. Shown in the import notice. */
  warnings: string[];
}

export interface ClashSetWithClashes extends ClashSet {
  clashes: Clash[];
}

/** The most clashes one clash.makeIssues call takes. */
export const CLASH_MAKE_ISSUES_MAX = 2000;

export const ClashRequestSchemas = {
  /** Reads a report from the project folder and saves it as a clash set. UI only. */
  "clash.import": z.object({ projectId: z.string(), path: z.string().min(1).max(1000) }),
  /** Clash reports (.xml, .html, .csv) in the project folder, for the import picker. UI only. */
  "clash.files": z.object({ projectId: z.string() }),
  "clash.sets": z.object({ projectId: z.string() }),
  "clash.list": z.object({
    projectId: z.string(),
    setId: z.string(),
    test: z.string().max(300).optional(),
    status: z.enum(CLASH_STATUSES).optional(),
  }),
  "clash.delete": z.object({ projectId: z.string(), setId: z.string() }),
  /** Makes one issue per clash (skips clashes that already have one). UI only. */
  "clash.makeIssues": z.object({ projectId: z.string(), setId: z.string(), clashIds: z.array(z.string()).min(1).max(CLASH_MAKE_ISSUES_MAX) }),
  /** Selects the clash's elements in Revit through the bridge, by ElementId. Changes only the selection. UI only. */
  "clash.showInRevit": z.object({ projectId: z.string(), setId: z.string(), clashId: z.string(), side: z.enum(["a", "b", "both"]).default("both") }),
  "issues.list": z.object({ projectId: z.string() }),
  /** Changes the given fields of one issue (issues as tasks). UI only. */
  "issues.update": z.object({ projectId: z.string(), id: z.string().min(1).max(100), patch: IssuePatchSchema }),
  /** Deletes one issue. UI only. */
  "issues.remove": z.object({ projectId: z.string(), id: z.string().min(1).max(100) }),
  /** Imports a BCF 2.1 or 3.0 zip (base64) as issues; a topic that was imported before is updated. UI only. */
  "issues.importBcf": z.object({ projectId: z.string(), base64: z.string().min(1).max(BCF_IMPORT_BASE64_MAX) }),
} as const;

export interface ClashResults {
  "clash.import": ClashSet;
  "clash.files": { path: string; size: number; modified: string }[];
  "clash.sets": ClashSet[];
  "clash.list": ClashSetWithClashes;
  "clash.delete": { ok: boolean };
  "clash.makeIssues": { created: Issue[]; skipped: number };
  "clash.showInRevit": { selected: number; missing: number[]; noIds: number };
  "issues.list": Issue[];
  "issues.update": Issue;
  "issues.remove": { ok: boolean };
  "issues.importBcf": BcfImportResult;
}
