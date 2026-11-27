/**
 * Clash results imported from a coordination tool: a Navisworks Clash Detective report
 * (XML, or the HTML tabular report) or a generic CSV (docs/architecture.md 12.2, v1).
 */
import { z } from "zod";
import type { Issue } from "./issues.js";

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
  "clash.makeIssues": z.object({ projectId: z.string(), setId: z.string(), clashIds: z.array(z.string()).min(1).max(2000) }),
  /** Selects the clash's elements in Revit through the bridge, by ElementId. Changes only the selection. UI only. */
  "clash.showInRevit": z.object({ projectId: z.string(), setId: z.string(), clashId: z.string(), side: z.enum(["a", "b", "both"]).default("both") }),
  "issues.list": z.object({ projectId: z.string() }),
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
}
