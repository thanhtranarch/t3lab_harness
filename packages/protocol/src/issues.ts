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
  /** Imported from a BCF file: the topic's GUID, so importing it again updates this issue. */
  | { kind: "bcf"; topicGuid: string; bcfVersion?: string }
  /** Filed by an agent with the issues.add tool, in this chat and run. */
  | { kind: "agent"; conversationId: string; runId?: string }
  | { kind: string; [key: string]: unknown };

/** Most issues one issues.add tool call may file. */
export const ISSUES_ADD_MAX = 50;

/** One comment on an issue (a BCF comment). */
export interface IssueComment {
  author: string;
  /** ISO time, when the comment gave one. */
  date?: string;
  text: string;
}

/** A viewpoint's camera as BCF gives it (model units): where it is, where it looks, which way is up. */
export interface IssueCamera {
  type: "perspective" | "orthogonal";
  position: [number, number, number];
  direction: [number, number, number];
  up: [number, number, number];
  /** Perspective: field of view in degrees. */
  fieldOfView?: number;
  /** Orthogonal: view-to-world scale. */
  viewToWorldScale?: number;
}

export interface IssueViewpoint {
  camera?: IssueCamera;
}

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
  /**
   * Task fields (issues as tasks). All optional: issues stored before they existed load as they
   * are. `assignee` is free text (a name or an e-mail, at most ISSUE_ASSIGNEE_MAX characters),
   * `discipline` a discipline profile id ("arc", "mep"), `dueDate` a calendar day `YYYY-MM-DD`.
   */
  assignee?: string;
  discipline?: string;
  dueDate?: string;
  /** Last change made with issues.update (ISO time). */
  updatedAt?: string;
  /** Comments (from a BCF import). */
  comments?: IssueComment[];
  /** The camera of the first BCF viewpoint that had one. */
  viewpoint?: IssueViewpoint;
}

/** Most comments kept on one issue, and the longest comment. */
export const ISSUE_COMMENTS_MAX = 500;
export const ISSUE_COMMENT_MAX = 20_000;

export const ISSUE_ASSIGNEE_MAX = 120;
export const ISSUE_TITLE_MAX = 300;
export const ISSUE_DESCRIPTION_MAX = 20_000;
export const ISSUE_LABEL_MAX = 100;
export const ISSUE_LABELS_MAX = 50;
/** The id pattern of a discipline profile (the same as the profile schema's `id`). */
export const ISSUE_DISCIPLINE_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

/** True for a real calendar day written `YYYY-MM-DD` (2026-02-30 is false). */
export function isIssueDueDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/**
 * What issues.update may change. A field left out stays as it is; `null` clears an optional
 * field (assignee, discipline, due date).
 */
export interface IssuePatch {
  title?: string;
  description?: string;
  status?: IssueStatus;
  priority?: IssuePriority;
  labels?: string[];
  assignee?: string | null;
  discipline?: string | null;
  dueDate?: string | null;
}
