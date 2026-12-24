/**
 * Review before apply with the external Revit add-in (docs/architecture.md 5.8 and 6.7; the contract is
 * hosts/revit/docs/review-before-apply.md in thanhtranarch/t3lab_mcp).
 *
 * The Harness does not go by the add-in's version (install takes the newest release): it uses review
 * before apply whenever the running add-in advertises it, and an add-in without it (1.0.0) keeps the
 * direct writes that ask first.
 * - Add-in: the wire `health` lists `capabilities: ["dry_run"]` (1.0.0 has no `capabilities`).
 * - Tool: its inputSchema lists `preview_token` (and `dry_run`): the source of truth, per tool.
 *   Tools with only a report-only `dry_run` (purge_unused, manage_types …) are not previews.
 * - (The bridge's MCP `initialize` also says `experimental["t3lab/reviewBeforeApply"]`; that is for
 *   MCP clients of bridge.py. The Harness talks to the add-in's wire directly and reads health.)
 *
 * - Preview: tools/call with the arguments plus "dry_run": true. The add-in runs the tool in a
 *   transaction it rolls back and answers the tool's result plus dry_run, tool, changes, warnings,
 *   errors, effects, can_apply and preview_token.
 * - Apply: the same tool with the same arguments plus "preview_token". The add-in runs it once (one
 *   Undo step) and adds applied_preview: true, or refuses with error_code stale_preview and a
 *   `reason` (nothing ran). dry_run / preview_token on a tool without review before apply is refused
 *   with dry_run_unsupported (nothing ran).
 *
 * These helpers read those answers and turn the change list into change set rows.
 */
import { HOST_DESCRIPTORS, previewRefusalReason, type HostId, type HostDescriptor, type HostAddinInstance, type HostPreviewFidelity, type PreviewRefusalReason, type HostVerify, type RevitChangeItem, type RevitDocumentRef, type RevitPreviewError, type RevitPreviewWarning } from "@t3lab/protocol";
import { resultText, type WireCallResult, type WireTool } from "./client.js";

/** The health capability of an add-in that previews and applies by token. */
export const DRY_RUN = "dry_run";

/** The arguments the review step owns: never taken from the agent on a staged call. */
export const PREVIEW_ARGS = ["dry_run", "preview_token"] as const;

/** Refusals of review before apply (error_code of an isError result). Nothing ran for either. */
export const STALE_PREVIEW = "stale_preview";
export const DRY_RUN_UNSUPPORTED = "dry_run_unsupported";

/**
 * Why the add-in refused a preview token (`reason` of stale_preview), in words for the user. An
 * unknown reason (a newer add-in) is shown as the add-in's code.
 */
export const STALE_REASONS: Record<string, string> = {
  model_changed: "the model changed in Revit since the preview",
  arguments_changed: "the arguments are not the ones that were previewed",
  expired: "the preview is older than its lifetime (15 minutes)",
  already_used: "this preview was already used or refused once",
  unknown_token: "Revit or the add-in restarted since the preview",
  other_document: "the preview was made in another model",
  other_tool: "the preview was made for another tool",
};

export function staleReasonText(reason: string | undefined, app = "Revit"): string {
  if (!reason) return "the model or the arguments changed since the preview";
  const text = STALE_REASONS[reason];
  if (!text) return `the add-in said "${reason}"`;
  const words = text.replace("Revit", app);
  // AutoCAD works on drawings, not models.
  return app === "AutoCAD" ? words.replace("the model", "the drawing").replace("another model", "another drawing") : words;
}

/** A tool has review before apply when its inputSchema lists preview_token (the add-in's tools/list is the source). */
export function supportsPreview(t: Pick<WireTool, "inputSchema">): boolean {
  const props = (t.inputSchema as { properties?: unknown } | undefined)?.properties;
  return !!props && typeof props === "object" && Object.prototype.hasOwnProperty.call(props, "preview_token");
}

/** The arguments without dry_run / preview_token. */
export function withoutPreviewArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out = { ...args };
  for (const k of PREVIEW_ARGS) delete out[k];
  return out;
}

/** One entry of `changes`. */
export interface WireChange {
  /** Revit element id; 0 when the row has a text id (objectId). */
  elementId: number;
  /** Text id of a host that is not Revit: an AutoCAD handle, an Archicad GUID, a SketchUp or Tekla id. */
  objectId?: string;
  uniqueId?: string;
  category?: string | null;
  name?: string | null;
  field: string;
  before: unknown;
  after: unknown;
  unit?: string;
}

export interface ParsedPreview {
  changes: WireChange[];
  changesTotal: number;
  warnings: RevitPreviewWarning[];
  errors: RevitPreviewError[];
  effects?: { created: number; modified: number; deleted: number };
  canApply: boolean;
  token: string | null;
  /** A missing preview_fidelity reads as "executed" (the Revit add-in before K.3). */
  fidelity: HostPreviewFidelity;
  /** The text the program's undo list will show for the apply (undo_name), when the host sent it. */
  undoName?: string;
}

export interface ParsedApply {
  /** The add-in confirmed it applied the previewed call (applied_preview: true). */
  confirmed: boolean;
  changes: WireChange[];
  warnings: RevitPreviewWarning[];
  errors: RevitPreviewError[];
  /** The text the program's undo list shows (undo_name), when the host sent it. */
  undoName?: string;
  /** A missing verify reads as outcome "not_checked". */
  verify: HostVerify;
}

/** A coded refusal: error_code, and the reason stale_preview gives. */
export interface Refusal {
  code: string;
  reason?: string;
}

/** The refusal of an isError result with JSON text and an error_code, if any. */
export function refusalOf(r: WireCallResult): Refusal | undefined {
  if (!r.isError) return undefined;
  try {
    const j = JSON.parse(resultText(r)) as { error_code?: unknown; reason?: unknown };
    if (typeof j.error_code !== "string") return undefined;
    return { code: j.error_code, ...(typeof j.reason === "string" && j.reason ? { reason: j.reason } : {}) };
  } catch {
    return undefined;
  }
}

/** The error_code of a refusal (isError result with JSON text), if any. */
export function refusalCode(r: WireCallResult): string | undefined {
  return refusalOf(r)?.code;
}

/** The known reason word of a stale_preview refusal (K.3 rule 9), if the host sent one. */
export function refusalReason(r: WireCallResult): PreviewRefusalReason | undefined {
  return previewRefusalReason(refusalOf(r)?.reason);
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : null);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** A text id: a non-empty string, or a number (an id sent as a number by a host that is not Revit). */
const textId = (v: unknown): string | undefined => (typeof v === "string" && v ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : undefined);

/**
 * The id of a row: elementId (Revit) as a number, else `id` (or a non-numeric elementId) as text.
 * Text ids are kept as they are: "1A2B" and "007" are not numbers.
 */
function idOf(o: Record<string, unknown>): { elementId: number; objectId?: string } {
  const n = num(o.elementId);
  if (n !== null) return { elementId: n };
  const t = textId(o.id) ?? textId(o.elementId);
  return t ? { elementId: 0, objectId: t } : { elementId: 0 };
}

function changesOf(v: unknown): WireChange[] {
  if (!Array.isArray(v)) return [];
  const out: WireChange[] = [];
  for (const c of v) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const field = str(o.field);
    if (!field) continue;
    const uniqueId = str(o.uniqueId);
    const unit = str(o.unit);
    out.push({
      ...idOf(o),
      ...(uniqueId ? { uniqueId } : {}),
      category: typeof o.category === "string" ? o.category : null,
      name: typeof o.name === "string" ? o.name : null,
      field,
      before: o.before,
      after: o.after,
      ...(unit ? { unit } : {}),
    });
  }
  return out;
}

function warningsOf(v: unknown): RevitPreviewWarning[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((w) => {
    if (typeof w === "string") return [{ message: w, elementIds: [] }];
    if (!w || typeof w !== "object") return [];
    const o = w as Record<string, unknown>;
    const message = str(o.message);
    if (!message) return [];
    const ids = Array.isArray(o.ids) ? o.ids : Array.isArray(o.objectIds) ? o.objectIds : [];
    const objectIds = ids.map(textId).filter((t): t is string => t !== undefined);
    return [{ message, elementIds: Array.isArray(o.elementIds) ? o.elementIds.map(num).filter((n): n is number => n !== null) : [], ...(objectIds.length ? { objectIds } : {}) }];
  });
}

function errorsOf(v: unknown): RevitPreviewError[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((e) => {
    if (typeof e === "string") return [{ elementId: null, field: null, message: e }];
    if (!e || typeof e !== "object") return [];
    const o = e as Record<string, unknown>;
    const message = str(o.message);
    if (!message) return [];
    const { objectId } = idOf(o);
    return [{ elementId: objectId ? null : num(o.elementId), ...(objectId ? { objectId } : {}), field: str(o.field) ?? null, message }];
  });
}

function json(r: WireCallResult): Record<string, unknown> {
  const text = resultText(r);
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(`The Revit add-in answered text, not JSON: ${text.slice(0, 200)}`);
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("The Revit add-in's answer is not a JSON object.");
  return j as Record<string, unknown>;
}

/** The dry run's answer. Throws when the answer is not a preview (dry_run is not true). */
export function parsePreview(r: WireCallResult): ParsedPreview {
  const j = json(r);
  if (j.dry_run !== true) throw new Error("The Revit add-in did not answer with a preview (no dry_run: true in its result).");
  const changes = changesOf(j.changes);
  const token = typeof j.preview_token === "string" && /^pv1:[0-9a-f]{64}$/i.test(j.preview_token) ? j.preview_token : null;
  const e = j.effects as Record<string, unknown> | undefined;
  const effects = e && typeof e === "object" ? { created: num(e.created) ?? 0, modified: num(e.modified) ?? 0, deleted: num(e.deleted) ?? 0 } : undefined;
  const undoName = str(j.undo_name);
  return {
    changes,
    changesTotal: num(j.changes_total) ?? changes.length,
    warnings: warningsOf(j.warnings),
    errors: errorsOf(j.errors),
    ...(effects ? { effects } : {}),
    canApply: j.can_apply === true && token !== null,
    token,
    fidelity: j.preview_fidelity === "computed" ? "computed" : "executed",
    ...(undoName ? { undoName } : {}),
  };
}

const NOT_CHECKED: HostVerify = { checked: 0, matched: 0, mismatched: [], outcome: "not_checked" };

/** The verify block of an apply (K.3 rule 10). Anything that is not a well-formed block reads as not_checked. */
export function parseVerify(v: unknown): HostVerify {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ...NOT_CHECKED };
  const o = v as Record<string, unknown>;
  if (o.outcome !== "verified" && o.outcome !== "partial" && o.outcome !== "not_checked") return { ...NOT_CHECKED };
  const mismatched = (Array.isArray(o.mismatched) ? o.mismatched : []).slice(0, 200).flatMap((m) => {
    if (!m || typeof m !== "object") return [];
    const r = m as Record<string, unknown>;
    const id = textId(r.id) ?? textId(r.elementId);
    const field = str(r.field);
    return id && field ? [{ id, field, expected: r.expected, actual: r.actual }] : [];
  });
  return { checked: num(o.checked) ?? 0, matched: num(o.matched) ?? 0, mismatched, outcome: o.outcome };
}

/** The answer of an apply by token. */
export function parseApply(r: WireCallResult): ParsedApply {
  const j = json(r);
  const undoName = str(j.undo_name);
  return { confirmed: j.applied_preview === true, changes: changesOf(j.changes), warnings: warningsOf(j.warnings), errors: errorsOf(j.errors), ...(undoName ? { undoName } : {}), verify: parseVerify(j.verify) };
}

/** A value as the review table shows it: text as is, numbers with their unit, anything else as JSON. */
export function formatValue(v: unknown, unit?: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v;
  if (typeof v === "number") return unit ? `${v} ${unit}` : String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return JSON.stringify(v);
}

/** The fields of a change set row a preview entry gives (the store adds id, status and so on). */
export type PreviewRow = Pick<RevitChangeItem, "elementId" | "category" | "elementName" | "parameter" | "before" | "after" | "beforeRaw" | "warnings"> & Partial<Pick<RevitChangeItem, "uniqueId" | "change" | "unit">> & {
    /** Text id of a host that is not Revit; elementId is 0 then. */
    objectId?: string;
  };

/** Rows for the change set: one per element and field; created and deleted elements are kept as rows. */
export function previewRows(changes: readonly WireChange[], warnings: readonly RevitPreviewWarning[] = []): PreviewRow[] {
  return changes.map((c) => {
    const change = c.field === "exists" ? (c.after === true || c.after === "true" ? "created" : c.before === true || c.before === "true" ? "deleted" : undefined) : c.field === "modified" ? "modified" : undefined;
    return {
      elementId: c.elementId,
      category: c.category ?? null,
      elementName: c.name ?? null,
      parameter: c.field,
      before: formatValue(c.before, c.unit),
      after: formatValue(c.after, c.unit),
      beforeRaw: typeof c.before === "string" || typeof c.before === "number" ? c.before : null,
      warnings: warnings.filter((w) => (c.objectId ? w.objectIds?.includes(c.objectId) : w.elementIds.includes(c.elementId))).map((w) => w.message),
      ...(c.objectId ? { objectId: c.objectId } : {}),
      ...(c.uniqueId ? { uniqueId: c.uniqueId } : {}),
      ...(change ? { change } : {}),
      ...(c.unit ? { unit: c.unit } : {}),
    } satisfies PreviewRow;
  });
}

/**
 * The document a wire host's call works in: the tool's document pin when given (`revit_document`,
 * AutoCAD `autocad_document`), else the window's active document. A path is kept as the path; an
 * unsaved model or drawing ("Drawing1.dwg") is known by its title in that window. `host` is any
 * host's id or descriptor (its id, app and documentArg); a host with no document argument
 * (SketchUp, Tekla) always works in the window's open document.
 */
export function previewDocument(instance: Pick<HostAddinInstance, "port" | "activeDocument" | "hostVersion">, args: Record<string, unknown>, host: HostId | Pick<HostDescriptor, "id" | "app" | "documentArg"> = "revit"): RevitDocumentRef {
  // Any host by id (its built-in descriptor), or a descriptor as started (an installed t3lab-host.json).
  const d = typeof host === "string" ? HOST_DESCRIPTORS[host] : host;
  const pinArg = d.documentArg ? args[d.documentArg] : undefined;
  const pin = typeof pinArg === "string" && pinArg.trim() ? pinArg.trim() : undefined;
  const name = pin ?? instance.activeDocument ?? (d.id === "autocad" ? `${d.app} drawing` : `${d.app} model`);
  // Revit names its year ("2026"); AutoCAD sends ACADVER ("25.0s (LMS Tech)"), which is not kept as a version.
  const version = d.id === "revit" ? instance.hostVersion?.match(/\d{4}/)?.[0] : undefined;
  const isPath = /[\\/]/.test(name);
  const title = isPath ? (name.split(/[\\/]/).pop() || name) : name;
  return { title, ...(isPath ? { path: name } : { session: String(instance.port) }), ...(version ? { version } : {}) };
}

/**
 * Whether a new dry run worked in the document of an earlier one: same path when both have one,
 * else the same file name / title (the window may have a new port after Revit restarted).
 */
export function sameDocument(a: RevitDocumentRef, b: RevitDocumentRef): boolean {
  const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
  if (a.path && b.path) return norm(a.path) === norm(b.path);
  const name = (d: RevitDocumentRef) => (d.path?.split(/[\\/]/).pop() || d.title).toLowerCase();
  return name(a) === name(b);
}

/**
 * The tool result of a staged call (the model reads it): the message, the set id, and the first 200
 * rows as a tab table. JSON with a "warnings" list, so the run summary can count the host warnings.
 */
export function stagedAnswer(o: { head: string; changeSetId: string; document: string; preview: ParsedPreview; rows: readonly PreviewRow[]; fidelity?: boolean }): string {
  const { preview: p, rows } = o;
  const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(/[\t\r\n]+/g, " "));
  const shown = rows.slice(0, 200);
  const table = [["id", "category", "name", "field", "before", "after"].join("\t"), ...shown.map((x) => [x.objectId ?? x.elementId, x.category, x.elementName, x.change ?? x.parameter, x.before, x.after].map(cell).join("\t"))];
  if (rows.length > shown.length || p.changesTotal > shown.length) table.push(`[${shown.length} of ${p.changesTotal} changes shown]`);
  return JSON.stringify({
    message: o.head, changeSet: o.changeSetId, document: o.document, can_apply: p.canApply, ...(o.fidelity ? { preview_fidelity: p.fidelity } : {}), staged: table.join("\n"),
    ...(p.effects ? { effects: p.effects } : {}), ...(p.errors.length ? { errors: p.errors } : {}), warnings: [...new Set(p.warnings.map((w) => w.message))],
  }, null, 1);
}

/** The number of distinct objects the rows touch (Revit element ids or text ids). */
export function objectCount(rows: readonly PreviewRow[]): number {
  return new Set(rows.map((x) => x.objectId ?? x.elementId)).size;
}
