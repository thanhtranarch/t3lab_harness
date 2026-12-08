/**
 * The drawing-set part of the fake Revit add-in (roadmap S04): levels, grids, rooms, stairs, views,
 * view templates, title blocks and sheets as elements of the model of fakeHostAddin.ts, and the
 * tools the drawing-set skills use on them: list_datums, list_views, manage_view_templates (list),
 * list_types, list_sheets, export_room_data, create_view, manage_view, tag_all_in_view,
 * create_sheets and place_views_on_sheet.
 *
 * Model conventions (the scenario's JSON, element id → { category, name, params, bbox }):
 * - "Levels": params.Elevation (mm). "Grids": params.Start and params.End, "x,y" in mm.
 * - "Rooms": params.Number, params.Level, params.Area (m²), any other parameter (Department …);
 *   bbox in mm. "Stairs": params.Mark, "Base Level", "Top Level"; bbox in mm (with z).
 * - "Views": params.Type (Floor Plan, Elevation, Section, 3D View …), Level, Scale, Template, Sheet.
 *   "View Templates", "Title Blocks": name only (a title block may carry a bbox, the sheet's drawing
 *   area in mm). "Sheets": "Sheet Number" and "Sheet Name".
 *
 * The result shapes of the list tools are [ASSUMPTION]: the add-in's own answers are not in the
 * tool snapshot, only its input schemas. The checks the fake makes are the ones the skills rely on:
 * a kind outside the tool's `kind` enum is refused, a name or sheet number that exists is refused
 * (nothing is overwritten), an elevation needs an existing room and plan, placing needs an existing
 * sheet and view. A refused call changes nothing.
 *
 * Writes bump `changes` (the model's revision) once per call, so a scenario can tell "nothing was made yet".
 */
import type { WireTool } from "../src/hosts/client.js";
import type { FakeElement, FakeModel } from "./fakeHostAddin.js";

type Result = { isError?: boolean; body: unknown };

const refuse = (code: string, message: string): Result => ({ isError: true, body: { error_code: code, message, retryable: false, nothing_ran: true } });

const VIEW_TYPES: Record<string, string> = { floor_plan: "Floor Plan", ceiling_plan: "Ceiling Plan", structural_plan: "Structural Plan", "3d": "3D View", drafting: "Drafting View", duplicate: "Duplicate", section: "Section", elevation: "Elevation", callout: "Callout" };
const DIRECTIONS = ["north", "east", "south", "west"];

const ofCategory = (m: FakeModel, category: string) => [...m.elements].filter(([, e]) => e.category === category);
const text = (v: unknown) => (v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v));
const has = (hay: string, needle: unknown) => typeof needle !== "string" || !needle || hay.toLowerCase().includes(needle.toLowerCase());
const nextId = (m: FakeModel) => Math.max(9000, ...m.elements.keys()) + 1;
const point = (s: string | null | undefined) => (s ?? "0,0").split(",").map(Number);

function page<T>(rows: T[], args: Record<string, unknown>) {
  const offset = Number(args.offset ?? 0);
  const limit = Number(args.limit ?? 200);
  const part = rows.slice(offset, offset + limit);
  return { total: rows.length, offset, part, ...(offset + part.length < rows.length ? { next_offset: offset + part.length } : {}) };
}

function viewByName(m: FakeModel, name: unknown): [number, FakeElement] | undefined {
  return ofCategory(m, "Views").find(([id, e]) => e.name === name || String(id) === String(name));
}

function sheetByNumber(m: FakeModel, key: unknown): [number, FakeElement] | undefined {
  return ofCategory(m, "Sheets").find(([id, e]) => e.params["Sheet Number"] === key || e.name === key || String(id) === String(key));
}

/** The drawing tools of the fake add-in; undefined when `name` is not one of them. */
export function drawingCall(m: FakeModel, tools: WireTool[], name: string, args: Record<string, unknown>): Result | undefined {
  switch (name) {
    case "list_datums": {
      const levels = ofCategory(m, "Levels").map(([id, e]) => ({ id, name: e.name, elevation_mm: Number(e.params.Elevation ?? 0) })).sort((a, b) => a.elevation_mm - b.elevation_mm);
      const grids = ofCategory(m, "Grids").map(([id, e]) => ({ id, name: e.name, start: point(e.params.Start), end: point(e.params.End) }));
      return { body: { levels, grids } };
    }
    case "list_views": {
      if (args.templates === true) {
        const rows = ofCategory(m, "View Templates").map(([id, e]) => ({ id, name: e.name }));
        const p = page(rows, args);
        return { body: { total: p.total, offset: p.offset, templates: p.part, ...(p.next_offset !== undefined ? { next_offset: p.next_offset } : {}) } };
      }
      const rows = ofCategory(m, "Views")
        .filter(([, e]) => has(e.name, args.name_contains) && (typeof args.type !== "string" || !args.type || (e.params.Type ?? "").toLowerCase() === args.type.toLowerCase()) && (typeof args.level !== "string" || !args.level || e.params.Level === args.level) && (typeof args.placed !== "boolean" || !!e.params.Sheet === args.placed))
        .map(([id, e]) => ({ id, name: e.name, type: e.params.Type ?? null, level: e.params.Level ?? null, scale: e.params.Scale ? Number(e.params.Scale) : null, template: e.params.Template ?? null, sheet: e.params.Sheet ?? null }));
      const p = page(rows, args);
      return { body: { total: p.total, offset: p.offset, views: p.part, ...(p.next_offset !== undefined ? { next_offset: p.next_offset } : {}) } };
    }
    case "manage_view_templates": {
      if (args.action !== "list") return refuse("unsupported_in_fake", `The fake add-in only lists view templates (action ${String(args.action)}).`);
      return { body: { templates: ofCategory(m, "View Templates").map(([id, e]) => ({ id, name: e.name })) } };
    }
    case "list_types": {
      const rows = ofCategory(m, String(args.category ?? "")).filter(([, e]) => has(e.name, args.name_contains)).map(([id, e]) => ({ id, name: e.name }));
      const p = page(rows, args);
      return { body: { total: p.total, offset: p.offset, types: p.part } };
    }
    case "list_sheets": {
      const rows = ofCategory(m, "Sheets")
        .filter(([, e]) => has(e.params["Sheet Number"] ?? "", args.number_contains) && has(e.params["Sheet Name"] ?? "", args.name_contains))
        .map(([id, e]) => ({ id, number: e.params["Sheet Number"], name: e.params["Sheet Name"], views: ofCategory(m, "Views").filter(([, v]) => v.params.Sheet === e.params["Sheet Number"]).map(([, v]) => v.name) }));
      const p = page(rows, args);
      return { body: { total: p.total, offset: p.offset, sheets: p.part } };
    }
    case "export_room_data": {
      const fields = (Array.isArray(args.fields) ? args.fields : []).map(String);
      const rows = ofCategory(m, "Rooms")
        .filter(([, e]) => typeof args.level !== "string" || !args.level || e.params.Level === args.level)
        .map(([id, e]) => ({ id, number: e.params.Number ?? null, name: e.name, level: e.params.Level ?? null, area_m2: e.params.Area ? Number(e.params.Area) : null, ...(fields.length ? { values: Object.fromEntries(fields.map((f) => [f, e.params[f] ?? null])) } : {}) }));
      const p = page(rows, args);
      return { body: { kind: "rooms", total: p.total, offset: p.offset, rooms: p.part, ...(p.next_offset !== undefined ? { next_offset: p.next_offset } : {}) } };
    }
    case "create_view":
      return createView(m, tools, args);
    case "manage_view": {
      const v = viewByName(m, args.view);
      if (!v) return refuse("not_found", `No view ${text(args.view)}.`);
      const p = v[1].params;
      if (args.crop !== undefined) p.Crop = String(args.crop);
      if (args.crop_box !== undefined) p["Crop Box"] = text(args.crop_box);
      if (args.section_box !== undefined) p["Section Box"] = text(args.section_box);
      if (args.section_box_active !== undefined) p["Section Box Active"] = String(args.section_box_active);
      if (typeof args.display === "string") p.Display = args.display;
      if (typeof args.scale === "number") p.Scale = String(args.scale);
      m.changes += 1;
      return { body: { done: true, view: v[1].name } };
    }
    case "tag_all_in_view": {
      const v = viewByName(m, args.view);
      if (!v) return refuse("not_found", `No view ${text(args.view)}.`);
      const cats = (Array.isArray(args.categories) ? args.categories : []).map(String);
      v[1].params.Tagged = [...new Set([...(v[1].params.Tagged ? v[1].params.Tagged.split(", ") : []), ...cats])].join(", ");
      m.changes += 1;
      return { body: { view: v[1].name, categories: cats, tagged: 0 } };
    }
    case "create_sheets":
      return createSheets(m, args);
    case "place_views_on_sheet":
      return placeViews(m, args);
    default:
      return undefined;
  }
}

function createView(m: FakeModel, tools: WireTool[], args: Record<string, unknown>): Result {
  const kind = String(args.kind ?? "");
  const kinds = ((tools.find((t) => t.name === "create_view")?.inputSchema as { properties?: { kind?: { enum?: string[] } } } | undefined)?.properties?.kind?.enum ?? []) as string[];
  if (!kinds.includes(kind)) return refuse("invalid_argument", `kind must be one of ${kinds.join(", ")}; got ${JSON.stringify(kind)}.`);
  const name = typeof args.name === "string" ? args.name.trim() : "";
  if (!name) return refuse("invalid_argument", "name is required.");
  const base: Record<string, string | null> = { Kind: kind, Type: VIEW_TYPES[kind] ?? kind, Scale: args.scale === undefined ? null : String(args.scale), Template: typeof args.template === "string" ? args.template : null };
  const made: { name: string; params: Record<string, string | null> }[] = [];

  if (kind === "floor_plan" || kind === "ceiling_plan" || kind === "structural_plan") {
    const level = ofCategory(m, "Levels").find(([, e]) => e.name === args.level);
    if (!level) return refuse("not_found", `No level ${text(args.level)}.`);
    made.push({ name, params: { ...base, Level: level[1].name } });
  } else if (kind === "3d" || kind === "drafting") {
    made.push({ name, params: base });
  } else if (kind === "section") {
    const el = args.element_id !== undefined ? m.elements.get(Number(args.element_id)) : undefined;
    if (args.element_id !== undefined && !el) return refuse("not_found", `No element ${text(args.element_id)}.`);
    if (!el && !(Array.isArray(args.line) && args.line.length === 2 && typeof args.depth_mm === "number" && Array.isArray(args.z_range))) return refuse("invalid_argument", "A section needs element_id, or line, depth_mm and z_range.");
    made.push({ name, params: { ...base, ...(el ? { Element: String(args.element_id), ...(args.axis ? { Axis: String(args.axis) } : {}) } : { Line: text(args.line), "Depth (mm)": String(args.depth_mm), "Z Range": text(args.z_range) }), ...(args.margin_mm !== undefined ? { Margin: String(args.margin_mm) } : {}) } });
  } else if (kind === "elevation") {
    const room = ofCategory(m, "Rooms").find(([, e]) => e.params.Number === String(args.room));
    if (!room) return refuse("not_found", `No room ${text(args.room)}.`);
    const plan = typeof args.plan_view === "string" ? viewByName(m, args.plan_view) : undefined;
    if (!plan) return refuse("not_found", `No plan view ${text(args.plan_view)}: the elevation markers go in an existing plan.`);
    const dirs = (Array.isArray(args.directions) && args.directions.length ? args.directions : DIRECTIONS).map((d) => String(d).toLowerCase());
    const bad = dirs.filter((d) => !DIRECTIONS.includes(d));
    if (bad.length) return refuse("invalid_argument", `directions must be among ${DIRECTIONS.join(", ")}; got ${bad.join(", ")}.`);
    for (const d of dirs) made.push({ name: name.includes("{DIR}") ? name.replace("{DIR}", d.toUpperCase()) : `${name} ${d.toUpperCase()}`, params: { ...base, Room: room[1].params.Number!, Direction: d, "Plan View": plan[1].name } });
  } else {
    return refuse("unsupported_in_fake", `The fake add-in does not make views of kind ${kind}.`);
  }

  const taken = made.find((v) => viewByName(m, v.name));
  if (taken) return refuse("name_exists", `A view named ${taken.name} exists. Nothing was changed.`);
  const created = made.map((v) => {
    const id = nextId(m);
    m.elements.set(id, { category: "Views", name: v.name, params: v.params });
    return { id, name: v.name };
  });
  m.changes += 1;
  return { body: { created } };
}

function createSheets(m: FakeModel, args: Record<string, unknown>): Result {
  const rows = Array.isArray(args.sheets) ? (args.sheets as Record<string, unknown>[]) : [];
  if (!rows.length) return refuse("invalid_argument", "sheets is empty.");
  const block = typeof args.title_block === "string" && args.title_block !== "default" ? args.title_block : null;
  if (block && !ofCategory(m, "Title Blocks").some(([, e]) => e.name === block)) return refuse("not_found", `No title block ${block}.`);
  const seen = new Set<string>();
  for (const r of rows) {
    const number = String(r.number ?? "");
    if (!number || !String(r.name ?? "").trim()) return refuse("invalid_argument", "Every sheet needs a number and a name.");
    if (seen.has(number) || sheetByNumber(m, number)) return refuse("number_exists", `A sheet numbered ${number} exists. Nothing was changed.`);
    seen.add(number);
  }
  const titleBlock = block ?? ofCategory(m, "Title Blocks")[0]?.[1].name ?? null;
  const created = rows.map((r) => {
    const id = nextId(m);
    m.elements.set(id, { category: "Sheets", name: `${String(r.number)} - ${String(r.name)}`, params: { "Sheet Number": String(r.number), "Sheet Name": String(r.name), "Title Block": titleBlock } });
    return { id, number: String(r.number), name: String(r.name) };
  });
  m.changes += 1;
  return { body: { created } };
}

function placeViews(m: FakeModel, args: Record<string, unknown>): Result {
  const sheet = sheetByNumber(m, args.sheet);
  if (!sheet) return refuse("not_found", `No sheet ${text(args.sheet)}.`);
  const wanted = (Array.isArray(args.views) ? args.views : []).map((v) => (v && typeof v === "object" ? (v as Record<string, unknown>).view ?? (v as Record<string, unknown>).name ?? (v as Record<string, unknown>).id : v));
  if (!wanted.length) return refuse("invalid_argument", "views is empty.");
  const found = wanted.map((w) => viewByName(m, w));
  const missing = wanted.filter((_, i) => !found[i]);
  if (missing.length) return refuse("not_found", `No view ${missing.map(text).join(", ")}. Nothing was changed.`);
  const placed = found.find((f) => f![1].params.Sheet && f![1].params.Sheet !== sheet[1].params["Sheet Number"]);
  if (placed) return refuse("already_placed", `${placed![1].name} is on sheet ${placed![1].params.Sheet}. Nothing was changed.`);
  for (const f of found) f![1].params.Sheet = sheet[1].params["Sheet Number"] ?? null;
  m.changes += 1;
  return { body: { sheet: sheet[1].params["Sheet Number"], placed: found.length } };
}
