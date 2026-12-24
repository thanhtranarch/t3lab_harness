/**
 * A fake external add-in on 127.0.0.1 speaking the T3Lab Revit / CAD MCP wire: one JSON object per
 * line, methods health, tools/list and tools/call (MCP-shaped results).
 * - Protocol 1 (with `token`): every request carries "auth"; health answers the full record with
 *   protocol 1, auth_required and authorized: true for the right token, and only app, version, pid,
 *   port, protocol, auth_required, authorized: false otherwise; other methods answer
 *   {code: -32001, error_code: "unauthorized"} without the right token.
 * - Protocol 0 (no `token`): no `protocol` field and no auth, as add-ins before 1.2.0 / 1.6.0.
 * - Review before apply (`model`, hosts/revit/docs/review-before-apply.md of thanhtranarch/t3lab_mcp, as its
 *   tests/mock_revit.py does it): health lists capabilities ["dry_run"]; set_parameter and
 *   delete_elements work on a small model held here, with dry_run (preview, nothing changes) and
 *   preview_token (apply, or the stale_preview refusal with its reason: unknown_token, already_used,
 *   expired, other_tool, arguments_changed, model_changed; a token is used up by an apply or a refusal);
 *   dry_run / preview_token on another write tool answer dry_run_unsupported; user_edit is a change
 *   by the person in Revit; get_warnings and query_elements read the model. The drawing-set tools
 *   (list_views, create_view, create_sheets …) are in fakeDrawing.ts.
 * - AutoCAD review before apply (`drawing`, hosts/autocad/docs/review-before-apply.md of thanhtranarch/t3lab_mcp,
 *   as its tests/mock_autocad.py does it): entities by handle (text ids); update_entities,
 *   delete_entities, add_entities and set_layer take dry_run (rows keyed by `id`, preview_fidelity,
 *   undo_name, a single-use pv1: token kept here) and preview_token (apply with applied_preview and
 *   verify, or stale_preview with the add-in's reason words); set_layer with make_current and
 *   run_command answer dry_run_unsupported; user_edit is a change by the person in AutoCAD.
 */
import { createHash, randomBytes } from "node:crypto";
import net from "node:net";
import type { WireTool } from "../src/hosts/client.js";
import { drawingCall } from "./fakeDrawing.js";

/** One element of the fake model. */
export interface FakeElement {
  category: string;
  name: string;
  params: Record<string, string | null>;
  /** Bounding box in mm, returned by query_elements with detail "full". */
  bbox?: { min: number[]; max: number[] };
  /** Pinned in Revit: query_elements lists it as pinned: true (write-safety scenarios). */
  pinned?: boolean;
  /** The Model Group the element is in: query_elements lists its name as group. */
  group?: string;
}

/** The fake add-in's model: element id -> element, a counter of every committed change, and Revit's warning count. */
export interface FakeModel {
  elements: Map<number, FakeElement>;
  changes: number;
  epoch: string;
  warnings: number;
  /** Tools that list preview_token but refuse dry_run (dry_run_unsupported), to test the fallback. */
  unsupported?: string[];
  /** Tokens issued by dry runs: tool, canonical arguments, model change counter, used. */
  issued: Map<string, { tool: string; args: string; changes: number; used: boolean }>;
  /**
   * The add-in reads every write back (health "write_verify", Monday list question 8–9): a direct write
   * answers model_changes, an apply by token answers verify, and read_back gives values by "u-<id>".
   */
  writeVerify?: boolean;
  /** "id:field" values Revit puts back at the commit (a join), so the read-back finds they did not land. */
  revert?: string[];
  /** Every issued token is past its lifetime (the add-in's 15 minutes). */
  expired?: boolean;
  /**
   * "id:field" → element ids Revit also deletes when that value changes (a door that no longer fits
   * its wall, a join). The add-in's delete guard (t3lab_mcp hosts/revit/docs/delete-guard.md): a dry run lists
   * them as deleted rows and an Apply by token deletes them; a direct write refuses with
   * delete_needs_consent (nothing ran) unless it carries allow_delete: true.
   */
  cascade?: Record<string, number[]>;
}

export function fakeModel(elements: Record<number, FakeElement> = { 1001: { category: "Walls", name: "Wall 1001", params: { Comments: null, Mark: "W1" } }, 1002: { category: "Walls", name: "Wall 1002", params: { Comments: "old", Mark: "W2" } } }): FakeModel {
  return { elements: new Map(Object.entries(elements).map(([k, v]) => [Number(k), structuredClone(v)])), changes: 0, epoch: randomBytes(8).toString("hex"), warnings: 3, issued: new Map() };
}

const PREVIEW_PROPS = {
  dry_run: { type: "boolean", description: "Preview only" },
  preview_token: { type: "string", description: "Apply what a dry run previewed" },
};

/** The tools of an add-in with review before apply (a part of the list in fixtures/addins/revit-v1.3.0-1cb046d.tools_snapshot.json). */
export const DRY_RUN_TOOLS: WireTool[] = [
  { name: "query_elements", description: "Find elements", inputSchema: { type: "object", properties: { categories: { type: "array" }, fields: { type: "array" }, limit: { type: "integer" }, offset: { type: "integer" } } }, annotations: { readOnlyHint: true } },
  { name: "get_warnings", description: "Revit warnings", inputSchema: { type: "object", properties: { limit: { type: "integer" } } }, annotations: { readOnlyHint: true } },
  { name: "set_selection", description: "Select", inputSchema: { type: "object", properties: { element_ids: { type: "array" } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "set_parameter", description: "Set parameter values. Numbers are mm, m2, m3, degrees", inputSchema: { type: "object", properties: { element_ids: { type: "array" }, values: { type: "object" }, revit_document: { type: "string" }, ...PREVIEW_PROPS } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "delete_elements", description: "Delete elements", inputSchema: { type: "object", properties: { element_ids: { type: "array" }, ...PREVIEW_PROPS } }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "send_code_to_revit", description: "Python", inputSchema: { type: "object", properties: { code: { type: "string" } } }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "user_edit", description: "The person edits the model", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false } },
];

/** Canonical arguments as the token covers them (keys sorted, null members and dry_run / preview_token / pin left out). */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== null).map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  }
  return v;
}

const canonicalArgs = (args: Record<string, unknown>) => JSON.stringify(canonical(Object.fromEntries(Object.entries(args).filter(([k]) => k !== "dry_run" && k !== "preview_token" && k !== "revit_document"))));

/** A new token for a dry run, remembered with what it is bound to. */
function issueToken(m: FakeModel, tool: string, args: Record<string, unknown>): string {
  const token = `pv1:${createHash("sha256").update(`${m.epoch}|${m.issued.size}|${randomBytes(8).toString("hex")}`).digest("hex")}`;
  m.issued.set(token, { tool, args: canonicalArgs(args), changes: m.changes, used: false });
  return token;
}

/** Why a token cannot apply this call (the refusal's reason), or undefined when it can. Uses it up. */
function redeem(m: FakeModel, tool: string, args: Record<string, unknown>, token: unknown): string | undefined {
  const t = typeof token === "string" ? m.issued.get(token) : undefined;
  if (!t) return "unknown_token";
  if (t.used) return "already_used";
  t.used = true;
  if (m.expired) return "expired";
  if (t.tool !== tool) return "other_tool";
  if (t.args !== canonicalArgs(args)) return "arguments_changed";
  if (t.changes !== m.changes) return "model_changed";
  return undefined;
}

/** What the add-in reads back after a commit: each row's field against its "after". */
function readCheck(m: FakeModel, changes: Record<string, unknown>[]) {
  const mismatched: { id: string; uniqueId: string; field: string; expected: unknown; actual: unknown }[] = [];
  for (const c of changes) {
    const id = c.elementId as number;
    const e = m.elements.get(id);
    const field = c.field as string;
    const actual = field === "exists" ? !!e : e ? (e.params[field] ?? null) : "(element no longer exists)";
    const expected = field === "exists" ? c.after : c.after === null ? null : String(c.after);
    if (actual !== expected) mismatched.push({ id: String(id), uniqueId: `u-${id}`, field, expected, actual });
  }
  return { checked: changes.length, matched: changes.length - mismatched.length, mismatched, outcome: mismatched.length ? "partial" : "verified" };
}

/** The delete guard's refusal (t3lab_mcp hosts/revit/docs/delete-guard.md): the call would delete elements it did not name; nothing ran. */
function deleteRefusal(m: FakeModel, name: string, ids: number[]) {
  const gone = ids.map((id) => ({ elementId: id, uniqueId: `u-${id}`, category: m.elements.get(id)!.category, name: m.elements.get(id)!.name }));
  const byCategory = [...new Set(gone.map((g) => g.category))].map((category) => ({ category, count: gone.filter((g) => g.category === category).length }));
  return { isError: true, body: { error_code: "delete_needs_consent", message: `${name} would also delete ${gone.length} element(s) that the call did not name. It was rolled back: nothing was changed.`, retryable: true, nothing_ran: true, rolled_back: true, hint: "Nothing was changed. Show the user what would be deleted.", deleted_total: gone.length, by_category: byCategory, deleted: gone } };
}

const coded = (code: string, message: string, retryable: boolean, hint: string, reason?: string) => ({ isError: true, body: { error_code: code, ...(reason ? { reason } : {}), message, retryable, nothing_ran: true, hint } });

/** One tools/call on the model; undefined when the tool is not one of the model's. */
function modelCall(m: FakeModel, tools: WireTool[], name: string, args: Record<string, unknown>): { isError?: boolean; body: unknown } | undefined {
  const ids = (Array.isArray(args.element_ids) ? args.element_ids : []).map(Number);
  const wantsPreview = args.dry_run === true || args.preview_token !== undefined;
  const tool = tools.find((t) => t.name === name);
  const previewable = !!(tool?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties?.preview_token;
  if (wantsPreview && (!previewable || m.unsupported?.includes(name)) && tool?.annotations?.readOnlyHint !== true) {
    return coded("dry_run_unsupported", `${name} has no dry run: it would change the model. Nothing was run.`, false, "Call it without dry_run after the user agreed.");
  }
  if (name === "set_parameter" || name === "delete_elements") {
    const values = (args.values ?? {}) as Record<string, unknown>;
    const changes: Record<string, unknown>[] = [];
    const errors: Record<string, unknown>[] = [];
    const warnings: Record<string, unknown>[] = [];
    for (const id of ids) {
      const e = m.elements.get(id);
      if (!e) {
        errors.push({ elementId: id, field: name === "set_parameter" ? Object.keys(values)[0] ?? null : "exists", message: "no such element" });
        continue;
      }
      if (name === "delete_elements") changes.push({ elementId: id, uniqueId: `u-${id}`, category: e.category, name: e.name, field: "exists", before: true, after: false });
      else for (const [k, v] of Object.entries(values)) changes.push({ elementId: id, uniqueId: `u-${id}`, category: e.category, name: e.name, field: k, before: e.params[k] ?? null, after: v });
    }
    // Elements Revit would also delete (the delete guard): rows for the preview, a refusal for a direct write.
    const hidden = name === "set_parameter" ? [...new Set(changes.flatMap((c) => m.cascade?.[`${c.elementId as number}:${c.field as string}`] ?? []))].filter((id) => m.elements.has(id) && !ids.includes(id)) : [];
    for (const id of hidden) {
      const e = m.elements.get(id)!;
      changes.push({ elementId: id, uniqueId: `u-${id}`, category: e.category, name: e.name, field: "exists", before: true, after: false });
    }
    // A read-only parameter: Revit would roll the whole call back.
    const locked = name === "set_parameter" && "Locked" in values;
    if (locked) errors.push({ elementId: null, field: "Locked", message: "The parameter Locked is read-only." });
    // A duplicate Mark raises a Revit warning (dismissed on apply, counted in the model).
    const marks = name === "set_parameter" && typeof values.Mark === "string" ? ids.filter((id) => m.elements.has(id)) : [];
    if (marks.length > 1) warnings.push({ message: "Elements have duplicate Mark values.", elementIds: marks });
    if (args.dry_run === true) {
      const canApply = !locked;
      return { body: { dry_run: true, tool: name, changes, changes_total: changes.length, warnings, errors, effects: { created: 0, modified: name === "set_parameter" ? changes.length - hidden.length : 0, deleted: name === "delete_elements" ? changes.length : hidden.length }, can_apply: canApply, preview_token: canApply ? issueToken(m, name, args) : null } };
    }
    const given = args.preview_token;
    const refused = given !== undefined ? redeem(m, name, args, given) : undefined;
    if (refused) {
      return coded("stale_preview", `'mock.rvt' changed since the preview of ${name} (${refused}). Nothing was changed.`, true, "Call the tool again with dry_run=true, show the new changes, then apply with the new preview_token.", refused);
    }
    if (locked) return { isError: true, body: "The parameter Locked is read-only." };
    if (hidden.length && given === undefined && args.allow_delete !== true) return deleteRefusal(m, name, hidden);
    for (const c of changes) {
      const id = c.elementId as number;
      if (m.revert?.includes(`${id}:${c.field as string}`)) continue;
      if (name === "delete_elements" || c.field === "exists") m.elements.delete(id);
      else m.elements.get(id)!.params[c.field as string] = c.after === null ? null : String(c.after);
    }
    m.changes += 1;
    m.warnings += warnings.length;
    const verify = m.writeVerify ? readCheck(m, changes) : undefined;
    if (given !== undefined) return { body: { done: changes.length, applied_preview: true, changes, errors, warnings, ...(verify ? { verify } : {}) } };
    const effects = { created: 0, modified: name === "set_parameter" ? ids.filter((id) => m.elements.has(id)).length : 0, deleted: name === "delete_elements" ? changes.length : hidden.length };
    return { body: { done: changes.length, ...(verify ? { model_changes: { effects, deleted_other: 0, changes, changes_total: changes.length, verify } } : {}) } };
  }
  if (name === "read_back" && m.writeVerify) {
    const items = (Array.isArray(args.items) ? args.items : []) as { unique_id?: string; element_id?: number; field?: string }[];
    return {
      body: {
        items: items.map((it) => {
          const id = typeof it.unique_id === "string" ? Number(it.unique_id.replace(/^u-/, "")) : Number(it.element_id);
          const e = m.elements.get(id);
          const field = it.field ?? "exists";
          return { unique_id: e ? `u-${id}` : (it.unique_id ?? null), element_id: e ? id : null, field, exists: !!e, value: field === "exists" ? !!e : (e?.params[field] ?? null) };
        }),
        count: items.length,
      },
    };
  }
  // send_code_to_revit that deletes (doc.Delete(eid(n))): everything a script deletes is a hidden delete for the guard.
  if (name === "send_code_to_revit" && /doc\.Delete\(/.test(String(args.code ?? ""))) {
    const gone = [...String(args.code).matchAll(/doc\.Delete\(\s*eid\((\d+)\)\s*\)/g)].map((x) => Number(x[1])).filter((id) => m.elements.has(id));
    if (gone.length && args.allow_delete !== true) return deleteRefusal(m, name, gone);
    for (const id of gone) m.elements.delete(id);
    if (gone.length) m.changes += 1;
    return { body: { result: gone.length, output: [] } };
  }
  if (name === "user_edit") {
    const e = m.elements.get(1002);
    if (e) e.params.Comments = "edited in Revit";
    m.changes += 1;
    return { body: {} };
  }
  if (name === "get_warnings") return { body: { total: m.warnings, groups: [] } };
  if (name === "query_elements") {
    const cats = (Array.isArray(args.categories) ? args.categories : []).map(String);
    const fields = (Array.isArray(args.fields) ? args.fields : []).map(String);
    const all = [...m.elements].filter(([, e]) => !cats.length || cats.includes(e.category));
    const offset = Number(args.offset ?? 0);
    const limit = Number(args.limit ?? 200);
    const rows = all.slice(offset, offset + limit).map(([id, e]) => ({ id, category: e.category, name: e.name, ...(e.pinned ? { pinned: true } : {}), ...(e.group ? { group: e.group } : {}), ...(fields.length ? { values: Object.fromEntries(fields.map((f) => [f, e.params[f] ?? null])) } : {}), ...(args.detail === "full" && e.bbox ? { bbox: e.bbox } : {}) }));
    return { body: { total: all.length, offset, elements: rows, ...(offset + rows.length < all.length ? { next_offset: offset + rows.length } : {}) } };
  }
  return drawingCall(m, tools, name, args);
}

/** One entity of the fake AutoCAD drawing. */
export interface FakeEntity {
  type: string;
  layer: string;
  text?: string;
}

/** The fake AutoCAD add-in's drawing: entities by handle, the change counter and the issued preview tokens. */
export interface FakeDrawing {
  entities: Map<string, FakeEntity>;
  changes: number;
  nextHandle: number;
  tokens: Map<string, { tool: string; hash: string; state: number; expires: number }>;
  spent: Map<string, string>;
  /** Fields that do not land on apply (verify answers partial for them), to test the read-back. */
  dropFields?: string[];
}

export function fakeDrawing(entities: Record<string, FakeEntity> = { "2F1": { type: "LINE", layer: "0" }, "2F4": { type: "TEXT", layer: "A-ANNO", text: "P.KHÁCH" } }): FakeDrawing {
  return { entities: new Map(Object.entries(entities).map(([k, v]) => [k, { ...v }])), changes: 0, nextHandle: 0x300, tokens: new Map(), spent: new Map() };
}

/** The tools of T3Lab AutoCAD MCP with review before apply (a part of its tools_snapshot.json, with its argument names). */
export const CAD_DRY_RUN_TOOLS: WireTool[] = [
  { name: "query_entities", description: "Find entities", inputSchema: { type: "object", properties: { layer: { type: "string" } } }, annotations: { readOnlyHint: true } },
  { name: "update_entities", title: "Modify entities", description: "Modify entities", inputSchema: { type: "object", properties: { handles: { type: "array" }, set: { type: "object" }, items: { type: "array" }, autocad_document: { type: "string" }, ...PREVIEW_PROPS } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "delete_entities", title: "Delete entities", description: "Delete entities", inputSchema: { type: "object", properties: { handles: { type: "array" }, autocad_document: { type: "string" }, ...PREVIEW_PROPS } }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "add_entities", title: "Draw entities", description: "Draw entities", inputSchema: { type: "object", properties: { space: { type: "string" }, items: { type: "array" }, autocad_document: { type: "string" }, ...PREVIEW_PROPS } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "set_layer", title: "Create or edit layer", description: "Create or edit layer", inputSchema: { type: "object", properties: { name: { type: "string" }, make_current: { type: "boolean" }, on: { type: "boolean" }, autocad_document: { type: "string" }, ...PREVIEW_PROPS } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "run_command", title: "Run command", description: "Send a command", inputSchema: { type: "object", properties: { command: { type: "string" } } }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "user_edit", description: "The person edits the drawing", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false } },
];

/** As ArgsHash.Canonical of the AutoCAD add-in: keys lower-cased and sorted; nulls, dry_run, preview_token and autocad_document left out. */
function cadArgsHash(args: Record<string, unknown>): string {
  const canon = (v: unknown, top: boolean): unknown => {
    if (Array.isArray(v)) return v.map((x) => canon(x, false));
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) if (x !== null && !(top && ["dry_run", "preview_token", "autocad_document"].includes(k.toLowerCase()))) o[k.toLowerCase()] = canon(x, false);
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    }
    return v;
  };
  return createHash("sha256").update(JSON.stringify(canon(args, true))).digest("hex");
}

const UNDO_NAMES: Record<string, string> = { update_entities: "T3Lab: Modify entities", delete_entities: "T3Lab: Delete entities", add_entities: "T3Lab: Draw entities", set_layer: "T3Lab: Create or edit layer" };
const CAD_PREVIEW = ["update_entities", "delete_entities", "add_entities", "set_layer"];

/** One tools/call on the fake drawing; undefined when the tool is not one of the drawing's. */
function cadCall(d: FakeDrawing, tools: WireTool[], name: string, args: Record<string, unknown>): { isError?: boolean; body: unknown } | undefined {
  const dry = args.dry_run === true;
  const token = typeof args.preview_token === "string" ? args.preview_token : undefined;
  const tool = tools.find((t) => t.name === name);
  const previewable = !!(tool?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties?.preview_token;
  if ((dry || token !== undefined) && tool && tool.annotations?.readOnlyHint !== true && (!previewable || (name === "set_layer" && args.make_current === true))) {
    return coded("dry_run_unsupported", `${name} has no review before apply${name === "set_layer" ? " with make_current" : ""}. Nothing was run.`, false, "Call it without dry_run / preview_token after the user agreed to the change.");
  }
  if (CAD_PREVIEW.includes(name)) {
    const handles = (Array.isArray(args.handles) ? args.handles : []).map(String);
    const set = (args.set ?? {}) as Record<string, unknown>;
    const rows: Record<string, unknown>[] = [];
    const errors: Record<string, unknown>[] = [];
    const created = new Map<string, FakeEntity>();
    if (name === "update_entities" || name === "delete_entities") {
      for (const h of handles) {
        const e = d.entities.get(h);
        if (!e) {
          errors.push({ id: h, field: null, message: `No object with handle '${h}' in this drawing.` });
          continue;
        }
        if (name === "delete_entities") rows.push({ id: h, category: e.type, name: e.layer, field: "exists", before: true, after: false });
        else {
          if (typeof set.layer === "string") rows.push({ id: h, category: e.type, name: e.layer, field: "Layer", before: e.layer, after: set.layer });
          if (typeof set.text === "string" && e.text !== undefined) rows.push({ id: h, category: e.type, name: e.text, field: "Text", before: e.text, after: set.text });
        }
      }
    } else if (name === "add_entities") {
      // Handles of created objects are provisional in a preview; the apply's answer has the real ones.
      let next = d.nextHandle + 0x1000;
      for (const it of Array.isArray(args.items) ? (args.items as Record<string, unknown>[]) : []) {
        const h = (next++).toString(16).toUpperCase();
        const entity = { type: String(it.type ?? "LINE").toUpperCase(), layer: String(it.layer ?? "0") };
        created.set(h, entity);
        rows.push({ id: h, category: entity.type, name: entity.layer, field: "exists", before: false, after: true });
      }
    } else if (args.name === "LOCKED") {
      // A whole-call failure: one error row with id null, can_apply false, no token.
      errors.push({ id: null, field: null, message: "Layer LOCKED is locked." });
    } else {
      rows.push({ id: `L-${String(args.name)}`, category: "LAYER", name: String(args.name), field: "On", before: true, after: args.on !== false });
    }
    const whole = errors.some((e) => e.id === null);
    const effects = { created: created.size, modified: name === "update_entities" || name === "set_layer" ? new Set(rows.map((r) => r.id)).size : 0, deleted: name === "delete_entities" ? rows.length : 0 };
    if (dry) {
      const tok = whole ? null : `pv1:${randomBytes(32).toString("hex")}`;
      if (tok) d.tokens.set(tok, { tool: name, hash: cadArgsHash(args), state: d.changes, expires: Date.now() + 900_000 });
      const warnings = errors.length && !whole ? [{ message: `skipped: ${errors.length}`, ids: errors.map((e) => e.id) }] : [];
      return { body: { dry_run: true, tool: name, preview_fidelity: "executed", changes: rows, changes_total: rows.length, warnings, errors, effects, can_apply: !whole, preview_token: tok, ...(tok ? { expires_in_s: 900 } : {}), undo_name: UNDO_NAMES[name], note: "Nothing was changed." } };
    }
    if (token !== undefined) {
      const ticket = d.tokens.get(token);
      d.tokens.delete(token);
      const reason = !ticket ? (d.spent.get(token) ?? "unknown_token") : ticket.tool !== name ? "other_tool" : ticket.hash !== cadArgsHash(args) ? "arguments_changed" : ticket.expires < Date.now() ? "expired" : ticket.state !== d.changes ? "model_changed" : undefined;
      d.spent.set(token, "already_used");
      if (reason) {
        const r = coded("stale_preview", `'Plan.dwg' changed since the preview of ${name}. Nothing was changed.`, true, "Call the tool again with dry_run=true, show the new changes, then apply with the new preview_token.");
        return { isError: true, body: { ...(r.body as object), reason } };
      }
    }
    if (whole) return { isError: true, body: { error_code: "autocad_error", message: String(errors[0]!.message), nothing_ran: true } };
    const applied: Record<string, unknown>[] = [];
    const mismatched: Record<string, unknown>[] = [];
    for (const r of rows) {
      const id = String(r.id);
      if (name === "add_entities") {
        const h = (d.nextHandle++).toString(16).toUpperCase();
        d.entities.set(h, created.get(id)!);
        applied.push({ ...r, id: h });
        continue;
      }
      applied.push(r);
      if (d.dropFields?.includes(String(r.field))) {
        mismatched.push({ id, field: r.field, expected: r.after, actual: r.before });
        continue;
      }
      const e = d.entities.get(id);
      if (name === "delete_entities") d.entities.delete(id);
      else if (e && r.field === "Layer") e.layer = String(r.after);
      else if (e && r.field === "Text") e.text = String(r.after);
    }
    d.changes += 1;
    if (token === undefined) return { body: { done: rows.length } };
    return {
      body: {
        applied_preview: true, preview_fidelity: "executed", changes: applied, changes_total: applied.length, warnings: [], errors, effects, undo_name: UNDO_NAMES[name],
        verify: { checked: applied.length, matched: applied.length - mismatched.length, mismatched, outcome: mismatched.length ? "partial" : "verified" },
      },
    };
  }
  if (name === "user_edit") {
    const e = d.entities.get("2F1");
    if (e) e.layer = "EDITED";
    d.changes += 1;
    return { body: { changes: d.changes } };
  }
  if (name === "run_command") {
    d.changes += 1;
    return { body: { ran: args.command } };
  }
  if (name === "query_entities") return { body: { entities: [...d.entities].map(([id, e]) => ({ id, ...e })) } };
  return undefined;
}

export interface FakeCall {
  method: string;
  params?: Record<string, unknown>;
  auth?: string;
}

export interface FakeAddinOptions {
  /** What health answers as `app` (T3LabRevit, T3LabCAD, T3LabSketchUp, T3LabTekla). */
  app?: string;
  /** More health fields (a host's own version and document keys, e.g. Tekla's `tekla` and `model`). */
  health?: Record<string, unknown>;
  version?: string;
  activeDocument?: string;
  tools?: WireTool[];
  /** Answer of a tool call (JSON value → text block), or throw for an error result. */
  onCall?: (name: string, args: Record<string, unknown>) => unknown;
  /** The content blocks of a tool call's answer as they are (an image block from export_image); undefined: onCall answers. */
  onContent?: (name: string, args: Record<string, unknown>) => { type: string; text?: string; data?: string; mimeType?: string }[] | undefined;
  /** Protocol 1: require this token on every request (health answers a short record without it). */
  token?: string;
  /** Called when a request is refused for its token (e.g. to write a new token file, as a restarted add-in does). */
  onRefuse?: () => void;
  /** Never answer tools/call (a busy Revit). */
  hang?: boolean;
  /** Review before apply on this model (health lists "dry_run"); see the top of this file. */
  model?: FakeModel;
  /** AutoCAD review before apply on this drawing (health lists "dry_run"); see the top of this file. */
  drawing?: FakeDrawing;
  /** Health capabilities; default ["dry_run"] with a model or drawing, none without. */
  capabilities?: string[];
  /**
   * An apply by token (preview_token) is never answered, as when the call times out: "commit" changes
   * the model first (Revit ran it), "drop" does not (it never ran).
   */
  applyUnanswered?: "commit" | "drop";
}

export interface FakeAddin {
  port: number;
  /** Change the token (an add-in restart). */
  setToken(t: string): void;
  calls: FakeCall[];
  close(): Promise<void>;
}

/** Starts one fake add-in on `port` (0 = any free port). */
export async function fakeAddin(port: number, o: FakeAddinOptions = {}): Promise<FakeAddin> {
  const calls: FakeCall[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on("close", () => sockets.delete(sock));
    let buf = "";
    sock.on("data", (b) => {
      buf += b.toString("utf8");
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        const req = JSON.parse(line) as { id: unknown; method: string; params?: Record<string, unknown>; auth?: string };
        calls.push({ method: req.method, ...(req.params ? { params: req.params } : {}), ...(req.auth ? { auth: req.auth } : {}) });
        const reply = (body: Record<string, unknown>) => sock.write(JSON.stringify({ id: req.id, ...body }) + "\n");
        const authorized = !o.token || req.auth === o.token;
        if (!authorized) o.onRefuse?.();
        if (req.method === "health") {
          const base = { app: o.app ?? "T3LabRevit", version: o.version ?? (o.token ? "1.2.0" : "1.1.0"), pid: 4242, port: (server.address() as net.AddressInfo).port };
          if (o.token && !authorized) reply({ result: { ...base, protocol: 1, auth_required: true, authorized: false } });
          else {
            const capabilities = o.capabilities ?? (o.model || o.drawing ? ["dry_run"] : undefined);
            reply({ result: { ...base, revit: "2026 (test)", autocad: "R25.1 (test)", active_document: o.activeDocument ?? "A.rvt", calls: 0, queue: { busy: false, waiting: 0 }, ...(o.token ? { protocol: 1, auth_required: true, authorized: true } : {}), ...(capabilities ? { capabilities } : {}), ...(o.health ?? {}) } });
          }
          continue;
        }
        if (!authorized) {
          reply({ error: { code: -32001, error_code: "unauthorized", message: "Missing or wrong auth token." } });
          continue;
        }
        if (req.method === "tools/list") reply({ result: { tools: o.tools ?? [] } });
        else if (req.method === "tools/call") {
          if (o.hang) continue;
          const name = String(req.params?.name ?? "");
          const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
          if (o.applyUnanswered && o.model && args.preview_token !== undefined) {
            if (o.applyUnanswered === "commit") modelCall(o.model, o.tools ?? [], name, args);
            continue;
          }
          const fromModel = o.model ? modelCall(o.model, o.tools ?? [], name, args) : o.drawing ? cadCall(o.drawing, o.tools ?? [], name, args) : undefined;
          if (fromModel) {
            reply({ result: { content: [{ type: "text", text: typeof fromModel.body === "string" ? fromModel.body : JSON.stringify(fromModel.body) }], ...(fromModel.isError ? { isError: true } : {}) } });
            continue;
          }
          const blocks = o.onContent?.(name, args);
          if (blocks) {
            reply({ result: { content: blocks } });
            continue;
          }
          try {
            const v = o.onCall ? o.onCall(name, args) : { echo: args, tool: name };
            reply({ result: { content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] } });
          } catch (err) {
            reply({ result: { content: [{ type: "text", text: JSON.stringify({ error_code: "revit_busy", message: err instanceof Error ? err.message : String(err), nothing_ran: true }) }], isError: true } });
          }
        } else reply({ error: { code: -32601, error_code: "unknown_method", message: `Unknown method: ${req.method}` } });
      }
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  return {
    port: (server.address() as net.AddressInfo).port,
    setToken: (t: string) => {
      o.token = t;
    },
    calls,
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
  };
}

/** A free range of `n` ports on 127.0.0.1 (best effort: probed now, used right after). */
export async function freePorts(n: number): Promise<{ min: number; max: number }> {
  for (let attempt = 0; attempt < 50; attempt++) {
    // Below 48000: the add-ins' own ranges (48900-48918) and the pyRevit ports that a scan skips
    // (48884-48894, isPyRevitPort) are never picked, or a Revit scan would find nothing.
    const min = 20000 + Math.floor(Math.random() * (28000 - n));
    const ok = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        new Promise<boolean>((resolve) => {
          const s = net.createServer();
          s.once("error", () => resolve(false));
          s.listen(min + i, "127.0.0.1", () => s.close(() => resolve(true)));
        }),
      ),
    );
    if (ok.every(Boolean)) return { min, max: min + n - 1 };
  }
  throw new Error("no free port range");
}
