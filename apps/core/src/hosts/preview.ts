/**
 * Review before apply with the external Revit add-in (docs/architecture.md 5.8 and 6.7; the add-in's
 * PROTOCOL.md section 11, capability `dry_run`, T3Lab Revit MCP >= 1.2.0).
 *
 * - Preview: tools/call with the arguments plus "dry_run": true. The add-in runs the tool in a
 *   transaction it rolls back and answers the tool's result plus dry_run, tool, changes, warnings,
 *   errors, effects, can_apply and preview_token.
 * - Apply: the same tool with the same arguments plus "preview_token". The add-in runs it once (one
 *   Undo step) and adds applied_preview: true, or refuses with error_code stale_preview (nothing ran).
 *
 * These helpers read those answers and turn the change list into change set rows.
 */
import type { HostAddinInstance, RevitChangeItem, RevitDocumentRef, RevitPreviewError, RevitPreviewWarning } from "@t3lab/protocol";
import { resultText, type WireCallResult, type WireTool } from "./client.js";

/** The health capability of an add-in that previews and applies by token. */
export const DRY_RUN = "dry_run";

/** The arguments the review step owns: never taken from the agent on a staged call. */
export const PREVIEW_ARGS = ["dry_run", "preview_token"] as const;

/** Refusals of section 11 (error_code of an isError result). */
export const STALE_PREVIEW = "stale_preview";
export const DRY_RUN_UNSUPPORTED = "dry_run_unsupported";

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
  elementId: number;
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
}

export interface ParsedApply {
  /** The add-in confirmed it applied the previewed call (applied_preview: true). */
  confirmed: boolean;
  changes: WireChange[];
  warnings: RevitPreviewWarning[];
  errors: RevitPreviewError[];
}

/** The error_code of a refusal (isError result with JSON text), if any. */
export function refusalCode(r: WireCallResult): string | undefined {
  if (!r.isError) return undefined;
  try {
    const j = JSON.parse(resultText(r)) as { error_code?: unknown };
    return typeof j.error_code === "string" ? j.error_code : undefined;
  } catch {
    return undefined;
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : null);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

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
      elementId: num(o.elementId) ?? 0,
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
    return [{ message, elementIds: Array.isArray(o.elementIds) ? o.elementIds.map(num).filter((n): n is number => n !== null) : [] }];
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
    return [{ elementId: num(o.elementId), field: str(o.field) ?? null, message }];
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
  return {
    changes,
    changesTotal: num(j.changes_total) ?? changes.length,
    warnings: warningsOf(j.warnings),
    errors: errorsOf(j.errors),
    ...(effects ? { effects } : {}),
    canApply: j.can_apply === true && token !== null,
    token,
  };
}

/** The answer of an apply by token. */
export function parseApply(r: WireCallResult): ParsedApply {
  const j = json(r);
  return { confirmed: j.applied_preview === true, changes: changesOf(j.changes), warnings: warningsOf(j.warnings), errors: errorsOf(j.errors) };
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
export type PreviewRow = Pick<RevitChangeItem, "elementId" | "category" | "elementName" | "parameter" | "before" | "after" | "beforeRaw" | "warnings"> & Partial<Pick<RevitChangeItem, "uniqueId" | "change" | "unit">>;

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
      warnings: warnings.filter((w) => w.elementIds.includes(c.elementId)).map((w) => w.message),
      ...(c.uniqueId ? { uniqueId: c.uniqueId } : {}),
      ...(change ? { change } : {}),
      ...(c.unit ? { unit: c.unit } : {}),
    } satisfies PreviewRow;
  });
}

/**
 * The document a call works in: the tool's `revit_document` pin when given, else the window's
 * active document. A path is kept as the path; an unsaved model is known by its title in that window.
 */
export function previewDocument(instance: Pick<HostAddinInstance, "port" | "activeDocument" | "hostVersion">, args: Record<string, unknown>): RevitDocumentRef {
  const pin = typeof args.revit_document === "string" && args.revit_document.trim() ? args.revit_document.trim() : undefined;
  const name = pin ?? instance.activeDocument ?? "Revit model";
  const version = instance.hostVersion?.match(/\d{4}/)?.[0];
  const isPath = /[\\/]/.test(name);
  const title = isPath ? (name.split(/[\\/]/).pop() || name) : name;
  return { title, ...(isPath ? { path: name } : { session: String(instance.port) }), ...(version ? { version } : {}) };
}
