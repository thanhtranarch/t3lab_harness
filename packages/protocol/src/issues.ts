/**
 * Issues: one shared shape for problems found in a model or a drawing (clashes, failed checks,
 * review notes), so they can be listed, exported (CSV / PDF / BCF) and shown in a model.
 * The fields follow BCF 3.0 topics loosely: title, status, priority, labels, the elements as
 * components (IFC GlobalId, Revit ElementId), and one point as the viewpoint's target.
 */

export const ISSUE_STATUSES = ["open", "in_progress", "resolved", "closed"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_PRIORITIES = ["low", "normal", "high", "critical"] as const;
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

/** An element an issue is about. At least one id is set. */
export interface IssueElement {
  /** IFC GlobalId (22 characters), also BCF `IfcGuid`. */
  guid?: string;
  /** Revit ElementId. */
  elementId?: number;
  /** Model file, layer or discipline the element is on. */
  file?: string;
  layer?: string;
  name?: string;
}

/** Where the issue came from, so it can be found again and not made twice. */
export type IssueSource =
  | { kind: "clash"; clashSetId: string; clashId: string; test: string; file?: string }
  | { kind: "manual" }
  | { kind: string; [key: string]: unknown };

export interface Issue {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  labels: string[];
  elements: IssueElement[];
  /** Model coordinates of the problem (BCF viewpoint target), and the grid / level text. */
  location?: { point?: [number, number, number]; grid?: string; level?: string };
  source: IssueSource;
  createdAt: string;
  /** Who made it, as the UI names them ("You", "Claude Sonnet"). */
  createdBy: string;
}
