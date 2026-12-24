/**
 * Change sets (docs/architecture.md 5.8): proposed changes the user reviews, then
 * applies or discards. A conversation has at most one open file set, at most one open
 * legacy Revit set per Revit document, and one host set per previewed tool call of the
 * external add-in (see changeSetKey and RevitPreview).
 */
import type { CheckResult } from "./checks.js";
import type { Actor } from "./events.js";
import type { IssueElement, IssuePriority } from "./issues.js";

export type ChangeSetTarget = "files" | "revit" | "autocad" | "sketchup" | "archicad" | "tekla" | "issues";
/** applied-to-copy: the changes went to a copy (a folder of changed files, or a saved copy of the model); the originals are unchanged. */
export type ChangeSetState = "open" | "applied" | "applied-to-copy" | "discarded";

/** Default folder for "Apply to a copy" of project files, under the project folder. */
export const COPY_FOLDER = "_t3lab-copies";

/**
 * One file in a change set.
 * - staged: our Files tools wrote to the overlay; nothing reached the project folder yet.
 * - written: an external agent already wrote the file; we kept a snapshot for Undo.
 *
 * Status: pending (waiting for Apply), applied, conflict (the file changed on disk
 * since it was staged, so it was not written), failed, discarded, undone.
 */
export interface FileChangeItem {
  id: string;
  kind: "file";
  /** Path relative to the project folder, with forward slashes. */
  path: string;
  /** create: the file did not exist before; replace: it did. */
  op: "create" | "replace";
  mode: "staged" | "written";
  /** copied: written to the copy folder by "Apply to a copy"; the project file is unchanged. */
  status: "pending" | "applied" | "copied" | "conflict" | "failed" | "discarded" | "undone";
  /** Left out of Apply by the user (staged items only). */
  excluded: boolean;
  /** Who proposed or made the change. */
  from: Actor;
  beforeSize: number | null;
  afterSize: number;
  /** Lines added and removed, for the change bar and the list. */
  added: number;
  removed: number;
  /** Why an item was refused or failed. */
  message?: string;
  updatedAt: string;
}

/**
 * One proposed write to the Revit model, as the add-in runs it. Element ids are Revit
 * element ids. A parameter value is a string, a number in the project's display units
 * (the add-in converts it to Revit's internal units), true / false for Yes/No, an
 * element id for an id parameter, or null to clear a text value.
 */
export type RevitOperation =
  | { kind: "setParameter"; elementId: number; parameter: string; value: string | number | boolean | null }
  /** Sheet number or name, or view name. */
  | { kind: "rename"; elementId: number; field: "number" | "name"; value: string };

/** A raw parameter value as Revit stores it (text, internal-unit number, integer or element id). */
export type RevitRawValue = string | number | null;

/**
 * One row of a Revit change set: one parameter of one element, from the add-in's dry run
 * (the operation ran in a transaction that was rolled back).
 *
 * Status: pending (waiting for Apply), applied, conflict (the value in the model is no
 * longer the "before" value, so the row was skipped), failed, discarded.
 */
export interface RevitChangeItem {
  id: string;
  kind: "revit";
  mode: "staged";
  /** copied: applied in the saved copy of the model; the open document is unchanged. */
  status: "pending" | "applied" | "copied" | "conflict" | "failed" | "discarded";
  excluded: boolean;
  from: Actor;
  /** The operation of a set staged by the earlier in-repo add-in; absent on rows of a preview (RevitPreview). */
  op?: RevitOperation;
  elementId: number;
  category: string | null;
  elementName: string | null;
  /** Revit's UniqueId and the model's IfcGUID value, when the add-in sent them (BCF export). */
  uniqueId?: string;
  ifcGuid?: string;
  /**
   * Parameter name as Revit shows it, e.g. "Comments" or "Sheet Number". For a preview row, the
   * add-in's `field`: a parameter name, Name, Sheet Number, Text, Workset, location, exists or modified.
   */
  parameter: string;
  /** Preview rows: the element is created (exists false -> true), deleted (true -> false) or changed without a field list. */
  change?: "created" | "deleted" | "modified";
  /** Preview rows: the unit of the values (mm, m2, m3, deg), when they have one. */
  unit?: string;
  /** Values as Revit shows them, with units. */
  before: string | null;
  after: string | null;
  /** Raw "before" value; Apply checks that the model still has it. */
  beforeRaw: RevitRawValue;
  /** Revit warnings the dry run (or the apply) raised for this row. */
  warnings: string[];
  message?: string;
  updatedAt: string;
}

/**
 * One proposed write to an AutoCAD drawing (docs/architecture.md 6.7, AutoCAD). Handles are
 * AutoCAD object handles (hex text). setAttribute sets the text of one attribute of a block
 * reference (a title block field); renameLayer renames a layer.
 */
export type AutocadOperation =
  | { kind: "setAttribute"; handle: string; tag: string; value: string }
  | { kind: "renameLayer"; name: string; newName: string };

/**
 * One row of an AutoCAD change set, from the plug-in's dry run (the change ran inside a
 * transaction that was aborted). Apply runs the rows in one transaction with one undo mark,
 * so one U in AutoCAD takes them all back, and skips a row whose value is no longer "before".
 */
export interface AutocadChangeItem {
  id: string;
  kind: "autocad";
  mode: "staged";
  status: "pending" | "applied" | "conflict" | "failed" | "discarded";
  excluded: boolean;
  from: Actor;
  op: AutocadOperation;
  /** The block reference's handle, or the layer's old name for a layer rename. */
  target: string;
  /** "Block reference" or "Layer". */
  objectType: string;
  /** Block name, or the layer name. */
  objectName: string | null;
  /** Attribute tag, or "Name" for a layer. */
  field: string;
  before: string | null;
  after: string | null;
  warnings: string[];
  message?: string;
  updatedAt: string;
}

/**
 * One row of a change set for a host that is not Revit (AutoCAD over the wire, SketchUp, Archicad,
 * Tekla), from the host's dry run. `objectId` is the host's text id: an AutoCAD handle, a SketchUp
 * persistent id, an Archicad GUID or a Tekla id. Statuses are those of AutocadChangeItem.
 */
export interface HostChangeItem {
  id: string;
  kind: "host";
  mode: "staged";
  status: "pending" | "applied" | "conflict" | "failed" | "discarded";
  excluded: boolean;
  from: Actor;
  objectId: string;
  /** Tekla GUID or Revit-style UniqueId, when the host sent one. */
  uniqueId?: string;
  category: string | null;
  elementName: string | null;
  /** The host's field name, e.g. a property or attribute; "exists" and "modified" as for Revit. */
  parameter: string;
  change?: "created" | "deleted" | "modified";
  unit?: string;
  before: string | null;
  after: string | null;
  beforeRaw: RevitRawValue;
  warnings: string[];
  message?: string;
  updatedAt: string;
}

/** The issue a staged "add issue" would file (the fields `issues.add` takes). */
export interface IssueDraft {
  title: string;
  description: string;
  priority: IssuePriority;
  labels: string[];
  discipline?: string;
  elements: IssueElement[];
}

/**
 * One staged "add issue" (target "issues"; U02): a website (web connector, mode Ask) asked to file
 * an issue. Nothing is in the project's issues until Apply, which files each pending item that is
 * not left out. Status: pending, applied (`issueId` is the new issue), conflict (the same finding
 * was filed meanwhile, so it was skipped), failed, discarded.
 */
export interface IssueChangeItem {
  id: string;
  kind: "issue";
  mode: "staged";
  status: "pending" | "applied" | "conflict" | "failed" | "discarded";
  excluded: boolean;
  from: Actor;
  draft: IssueDraft;
  /** The run that staged it (the issue's source). */
  runId?: string;
  /** The issue Apply filed. */
  issueId?: string;
  message?: string;
  updatedAt: string;
}

export type ChangeItem = FileChangeItem | RevitChangeItem | AutocadChangeItem | HostChangeItem | IssueChangeItem;

/** A host warning the previewed (or applied) change raises: Revit dismisses it on apply. */
export interface RevitPreviewWarning {
  message: string;
  elementIds: number[];
  /** Text ids of the objects (non-Revit hosts). */
  objectIds?: string[];
}

/** What would fail (preview) or failed (apply): one element and field, or the whole call (elementId null). */
export interface RevitPreviewError {
  elementId: number | null;
  /** Text id of the object (non-Revit hosts). */
  objectId?: string;
  field: string | null;
  message: string;
}

/** executed: the host ran the tool and rolled it back. computed: it worked the change out from current values without running it. */
export type HostPreviewFidelity = "executed" | "computed";

/** What the host read back after Apply (K.3 rule 10). A missing verify reads as not_checked. */
export interface HostVerify {
  checked: number;
  matched: number;
  mismatched: { id: string; field: string; expected: unknown; actual: unknown }[];
  outcome: "verified" | "partial" | "not_checked";
}

/**
 * A set made from one dry run of an external host add-in (for Revit: an add-in whose health lists
 * the `dry_run` capability; hosts/revit/docs/review-before-apply.md in thanhtranarch/t3lab_mcp). The add-in ran the tool in a transaction it
 * rolled back; Apply calls the same tool with the same arguments and `preview_token`, and the
 * add-in runs it once, as one Undo step, only when the model has not changed since the preview.
 * A token applies the whole call: rows cannot be left out one by one.
 */
export interface HostPreview {
  /** The add-in's tool, e.g. "set_parameter". */
  tool: string;
  /** The arguments exactly as the dry run sent them, without dry_run and preview_token. */
  args: Record<string, unknown>;
  /** The port of the Revit window that made the preview. */
  port?: number;
  /** "pv1:" and 64 hex; null when the change cannot be applied. */
  token: string | null;
  canApply: boolean;
  /** Changes the add-in counted; the rows hold at most 5000 of them. */
  changesTotal: number;
  /** Element counts the host reported. */
  effects?: { created: number; modified: number; deleted: number };
  warnings: RevitPreviewWarning[];
  errors: RevitPreviewError[];
  previewedAt: string;
  /** The last Apply was refused because the model or the arguments changed since (stale_preview): preview again. */
  stale?: boolean;
  /**
   * Why (the refusal's `reason`): model_changed, arguments_changed, expired, already_used,
   * unknown_token, other_document, other_tool, or a newer code. Missing when the add-in gave none.
   */
  staleReason?: string;
  /** Absent on sets stored before hosts other than Revit: read as "executed". */
  fidelity?: HostPreviewFidelity;
  /** The text in the program's undo list, as the host named it (the change set's undoName is set after Apply). */
  undoName?: string;
  /** Read back after Apply. */
  verify?: HostVerify;
  /** How the host is reached: its own wire (Revit, AutoCAD) or an MCP server. Absent: "wire". */
  via?: "wire" | "mcp";
  /** The MCP server id when via is "mcp". */
  server?: string;
}

/** The earlier name, kept so stored sets and callers still load. */
export type RevitPreview = HostPreview;

/** The Revit document a "revit" change set is for. */
export interface RevitDocumentRef {
  title: string;
  path?: string;
  /** Revit version of the window it was staged in, e.g. "2025". */
  version?: string;
  /**
   * The bridge session (Revit window) it was staged in. Part of the key only for a document
   * that was never saved, since two windows can each have a "Project1".
   */
  session?: string;
}

/**
 * What identifies a Revit document across tool calls: its path (Windows paths compare
 * without case and with either slash), or for an unsaved document its title in one window.
 */
export function revitDocumentKey(doc: Pick<RevitDocumentRef, "title" | "path" | "session">): string {
  if (doc.path) return `path:${doc.path.replace(/\//g, "\\").toLowerCase()}`;
  return `title:${doc.session ?? ""}:${doc.title}`;
}

/**
 * Key of the one open set a chat may have per target and document: "files", "revit:<document key>" or
 * "autocad:<drawing key>". A set made from a Revit preview has its own key ("revit:<document key>#<set id>"):
 * each previewed call is applied on its own, so a document can have several open.
 */
export function changeSetKey(cs: Pick<ChangeSet, "target" | "document"> & Partial<Pick<ChangeSet, "id" | "preview">>): string {
  if (cs.target === "files") return "files";
  if (cs.target === "issues") return "issues";
  const key = `${cs.target}:${revitDocumentKey(cs.document ?? { title: "" })}`;
  return cs.preview && cs.id ? `${key}#${cs.id}` : key;
}

/** The short name the change bar shows for a document: "B.rvt" from its path, else its title. */
export function revitDocumentName(doc: Pick<RevitDocumentRef, "title" | "path">): string {
  const file = doc.path?.split(/[\\/]/).pop();
  return file || doc.title;
}

export interface ChangeSet {
  id: string;
  conversationId: string;
  target: ChangeSetTarget;
  state: ChangeSetState;
  items: ChangeItem[];
  /** Set for target "revit". */
  document?: RevitDocumentRef;
  /** A Revit set made from one dry run of the external add-in: what Apply sends back. */
  preview?: HostPreview;
  /** Set after a Revit apply: the name of the one item in Revit's Undo list. */
  undoName?: string;
  /** A note after Apply, e.g. "Open B.rvt in Revit to see the selection." */
  note?: string;
  /** Set by "Apply to a copy": the copy folder (files) or the saved model copy (Revit). */
  copy?: { path: string; at: string };
  /** Checks that ran after Apply or Apply to a copy (checks.json of the project). */
  checks?: CheckResult[];
  /**
   * Applied by the chat's mode (Auto or Accept edits), not by the user's Apply (question 2): the host previewed the
   * call as a dry run, it could apply with no errors and deleted nothing, so the harness applied it.
   */
  autoApplied?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Payload of changeset.updated, changeset.applied and changeset.discarded: the whole set, without file text. */
export interface ChangeSetEventPayload {
  changeSet: ChangeSet;
  /** Items changed by this staging or write action, for attribution to its run. Absent on older events. */
  changedItemIds?: string[];
}

/**
 * The `reason` words a host part sends with `stale_preview` (K.3 rule 9, the words of R01's
 * PreviewTokens.cs): the token is not known (or the host restarted), it expired (15 minutes), it was
 * used once already, it was made for another tool, the arguments changed, it was made in another
 * document, or the model changed since the preview.
 */
export const PREVIEW_REFUSAL_REASONS = ["unknown_token", "expired", "already_used", "other_tool", "arguments_changed", "other_document", "model_changed"] as const;
export type PreviewRefusalReason = (typeof PREVIEW_REFUSAL_REASONS)[number];

/** A known refusal reason word, else undefined (a host's free text is never kept). */
export function previewRefusalReason(v: unknown): PreviewRefusalReason | undefined {
  return typeof v === "string" && (PREVIEW_REFUSAL_REASONS as readonly string[]).includes(v) ? (v as PreviewRefusalReason) : undefined;
}

/**
 * Payload of changeset.previewed: a host change set was made from one dry run of a staged tool call.
 * Small on purpose (no rows, no arguments, no token): the audit log reads it to name the document of
 * the staged call.
 */
export interface ChangeSetPreviewedPayload {
  changeSetId: string;
  /** The tool.call the preview was made for. */
  callId?: string;
  target: Exclude<ChangeSetTarget, "files" | "issues">;
  document?: RevitDocumentRef;
  /** The host's tool, e.g. "set_parameter". */
  tool: string;
  /** Distinct objects (elements) in the rows. */
  objects: number;
  changesTotal: number;
  canApply: boolean;
  fidelity: HostPreviewFidelity;
  via: "wire" | "mcp";
}

/**
 * Payload of changeset.refused: Apply of a host change set was refused and nothing ran. `code` is
 * the host's error_code (e.g. "stale_preview", "dry_run_unsupported") or "cannot_apply" when the
 * preview had can_apply false; `reason` the known reason word of a stale_preview. The set stays
 * open. Never carries the token.
 */
export interface ChangeSetRefusedPayload {
  changeSetId: string;
  target: Exclude<ChangeSetTarget, "files" | "issues">;
  document?: RevitDocumentRef;
  tool: string;
  code: string;
  reason?: PreviewRefusalReason;
  /** The refusal came from the Harness itself (the set was already stale, or can_apply false): the host was not called. */
  local?: boolean;
  via: "wire" | "mcp";
}

/** Both sides of one change, for the review panel's diff. null means "did not exist" (files) or "no value" (Revit). */
export interface ChangeItemContent {
  before: string | null;
  after: string | null;
  /** Set when a side is too large or not text, so only a note is shown. */
  note?: string;
}

export interface ChangeSetSettings {
  /** The native agent's file writes go to the change set first (on by default). */
  stageWrites: boolean;
}

export const DEFAULT_CHANGESET_SETTINGS: ChangeSetSettings = { stageWrites: true };

/** Two open sets would change the same thing: the same element of one Revit model (or object of one AutoCAD drawing), or the same file. */
export interface ChangeSetOverlap {
  /** "element:revit:<document key>#<element id>", "element:autocad:<drawing key>#<handle or layer:name>" or "file:<path>". */
  key: string;
  kind: "element" | "file";
  /** The sets that change it, in the order they were given; always two or more. */
  setIds: string[];
}

/** One overlap of a set with other open sets, for the review panel: the chats of the other sets. */
export interface ChangeSetOverlapInfo extends ChangeSetOverlap {
  /** Chats of the other sets, each once (the set's own chat too when two of its own sets overlap). */
  conversations: { id: string; title: string }[];
}

/** The error code of a changeset.apply refused because the set overlaps another open set (pass acceptOverlap: true to apply anyway). */
export const CHANGESET_OVERLAP = "changeset_overlap";

/** A file path as overlap keys compare it: forward slashes, no leading "./", no case (projects are on Windows). */
const overlapPath = (p: string) => p.replace(/\\/g, "/").replace(/^(\.\/)+/, "").toLowerCase();

/** What one set would change on Apply: its items still pending and not left out. A created element is new, so it overlaps nothing. */
function overlapKeys(cs: ChangeSet): Map<string, ChangeSetOverlap["kind"]> {
  const keys = new Map<string, ChangeSetOverlap["kind"]>();
  const doc = cs.document ? revitDocumentKey(cs.document) : "";
  for (const i of cs.items) {
    if (i.status !== "pending" || i.excluded) continue;
    if (i.kind === "file") keys.set(`file:${overlapPath(i.path)}`, "file");
    else if (i.kind === "issue") continue;
    else if (i.kind === "revit") {
      if (i.change !== "created") keys.set(`element:revit:${doc}#${i.elementId}`, "element");
    } else if (i.kind === "host") {
      if (i.change !== "created") keys.set(`element:${cs.target}:${doc}#${i.objectId}`, "element");
    } else keys.set(`element:autocad:${doc}#${i.op.kind === "renameLayer" ? "layer:" : ""}${i.target.toLowerCase()}`, "element");
  }
  return keys;
}

/**
 * Where open change sets overlap (T26): the same Revit document and element id (or AutoCAD
 * drawing and object), or the same file path. Pure. Give it the open sets of every chat of one
 * project (file paths are relative to the project folder); sets that are not open are skipped.
 * One entry per shared key, sorted by key, naming every set that changes it.
 */
export function changeSetOverlaps(sets: ChangeSet[]): ChangeSetOverlap[] {
  const by = new Map<string, ChangeSetOverlap>();
  for (const cs of sets) {
    if (cs.state !== "open") continue;
    for (const [key, kind] of overlapKeys(cs)) {
      const o = by.get(key);
      if (!o) by.set(key, { key, kind, setIds: [cs.id] });
      else if (!o.setIds.includes(cs.id)) o.setIds.push(cs.id);
    }
  }
  return [...by.values()].filter((o) => o.setIds.length > 1).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
