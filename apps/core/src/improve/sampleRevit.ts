/**
 * A small sample Revit model for the eval set (agent router, Revit tasks). It answers the read
 * tools of the external T3Lab Revit MCP add-in in process (same names and answer shapes), so the
 * real HostToolServer runs unchanged: an agent that learns to use revit__query_elements /
 * revit__list_datums / revit__list_sheets here uses the same tools on a real model. Writes are
 * refused, as everywhere in evals.
 */
import { HOST_ADDIN_LOCK, HOST_ADDINS, type HostAddinInstance } from "@t3lab/protocol";
import type { WireCallResult, WireTool } from "../hosts/client.js";
import type { HostConnection } from "../hosts/tools.js";

type Row = Record<string, string | number | boolean | null>;

const LEVELS: Row[] = [
  { id: 311, name: "Level 1", elevation_mm: 0 },
  { id: 312, name: "Level 2", elevation_mm: 3600 },
  { id: 313, name: "Roof", elevation_mm: 7200 },
];

interface El { id: number; category: string; family: string; type: string; level: string; params: Row }

const ELEMENTS: El[] = [
  { id: 410101, category: "Doors", family: "Single-Flush", type: "900 x 2100", level: "Level 1", params: { Mark: "D-101", "Fire Rating": "60 min" } },
  { id: 410102, category: "Doors", family: "Single-Flush", type: "900 x 2100", level: "Level 1", params: { Mark: "D-102", "Fire Rating": null } },
  { id: 410103, category: "Doors", family: "Double-Flush", type: "1800 x 2100", level: "Level 1", params: { Mark: "D-103", "Fire Rating": "90 min" } },
  { id: 410104, category: "Doors", family: "Single-Flush", type: "800 x 2100", level: "Level 1", params: { Mark: "D-104", "Fire Rating": "" } },
  { id: 410201, category: "Doors", family: "Single-Flush", type: "900 x 2100", level: "Level 2", params: { Mark: "D-201", "Fire Rating": null } },
  { id: 410202, category: "Doors", family: "Single-Flush", type: "900 x 2100", level: "Level 2", params: { Mark: "D-202", "Fire Rating": "60 min" } },
  { id: 420101, category: "Walls", family: "Basic Wall", type: "Generic - 200mm", level: "Level 1", params: { Mark: "", "Fire Rating": "120 min" } },
  { id: 420102, category: "Walls", family: "Basic Wall", type: "Generic - 100mm", level: "Level 1", params: { Mark: "", "Fire Rating": null } },
  { id: 430101, category: "Rooms", family: "", type: "", level: "Level 1", params: { Name: "Lobby", Number: "101", Area: "48.5 m²" } },
  { id: 430102, category: "Rooms", family: "", type: "", level: "Level 1", params: { Name: "Office", Number: "102", Area: "22.0 m²" } },
  { id: 430201, category: "Rooms", family: "", type: "", level: "Level 2", params: { Name: "Meeting", Number: "201", Area: "30.0 m²" } },
];

const SHEETS: Row[] = [
  { id: 510001, number: "A-101", name: "Level 1 Floor Plan", current_revision: "B", issue_date: "2026-10-01", drawn_by: "TT", checked_by: "NV", views: 1 },
  { id: 510002, number: "A-102", name: "Level 2 Floor Plan", current_revision: "A", issue_date: "2026-10-01", drawn_by: "TT", checked_by: "NV", views: 1 },
  { id: 510003, number: "A-201", name: "Elevations", current_revision: "C", issue_date: "2026-11-15", drawn_by: "TT", checked_by: "NV", views: 4 },
];

const DOC = { title: "Sample Office", path: "C:\\Projects\\Sample Office.rvt", active: true, workshared: false, read_only: false, family: false };

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/^ost_/, "");
const read = (name: string, title: string, description: string, properties: Record<string, unknown> = {}): WireTool => ({
  name, title, description, inputSchema: { type: "object", properties }, annotations: { title, readOnlyHint: true, destructiveHint: false, openWorldHint: false },
});
const doc = { revit_document: { type: "string", description: "Model to work in: title or path of an open model." } };
const page = { limit: { type: "integer" }, offset: { type: "integer" } };

/** The add-in's read tools the sample answers (names and annotations as in the known release's tools_snapshot.json). */
export const SAMPLE_TOOLS: WireTool[] = [
  read("get_revit_context", "Revit context", "Start here. Revit version, open models, active view, levels and project info."),
  read("list_datums", "Levels and grids", "Levels (elevation_mm) and grids of a model.", doc),
  read("query_elements", "Find elements", "Find elements by category, level, type or parameter; group_by returns counts; fields adds parameter values per element.", {
    categories: { type: "array", items: { type: "string" } }, level: { type: "string" }, fields: { type: "array", items: { type: "string" } },
    group_by: { type: "string", enum: ["category", "family", "type", "level"] }, detail: { type: "string", enum: ["count", "summary", "full"] }, ...page, ...doc,
  }),
  read("list_types", "List family types", "Family types of a category with instance counts.", { category: { type: "string" }, ...page, ...doc }),
  read("list_sheets", "List sheets", "Sheets with number, name and current revision.", { number_contains: { type: "string" }, ...page, ...doc }),
  read("list_views", "List views", "Views with type, level, scale and sheet.", { type: { type: "string" }, ...page, ...doc }),
  read("get_element_info", "Element details", "All parameters of elements.", { element_ids: { type: "array", items: { type: "integer" } }, ...doc }),
  read("get_selection", "Get selection", "Elements selected in Revit."),
];

function answer(name: string, p: Record<string, unknown>): unknown {
  const offset = Number(p.offset ?? 0);
  const limit = Number(p.limit ?? 200);
  switch (name) {
    case "get_revit_context":
      return { addin: "T3LabRevit sample", revit: "Autodesk Revit 2025", documents: [DOC], active_view: { id: 700001, name: "Level 1", type: "FloorPlan" }, levels: LEVELS, project: { name: "Sample Office", number: "P-001" } };
    case "list_datums":
      return { levels: LEVELS, grids: [{ id: 321, name: "A" }, { id: 322, name: "B" }, { id: 323, name: "1" }, { id: 324, name: "2" }] };
    case "query_elements": {
      const cats = Array.isArray(p.categories) ? (p.categories as unknown[]).map(norm) : [];
      const all = ELEMENTS.filter((e) => (!cats.length || cats.includes(norm(e.category))) && (!p.level || norm(e.level) === norm(p.level)));
      if (p.group_by || (p.detail === "count" && !cats.length)) {
        const key = (e: El) => (p.group_by === "level" ? e.level : p.group_by === "type" ? `${e.family}: ${e.type}` : p.group_by === "family" ? e.family : e.category);
        const counts = new Map<string, number>();
        for (const e of all) counts.set(key(e), (counts.get(key(e)) ?? 0) + 1);
        return { total: all.length, group_by: p.group_by ?? "category", groups: [...counts].map(([k, count]) => ({ key: k, count })) };
      }
      if (p.detail === "count") return { total: all.length };
      const fields = Array.isArray(p.fields) ? (p.fields as unknown[]).map(String) : [];
      const elements = all.slice(offset, offset + limit).map((e) => ({
        id: e.id, category: e.category, name: e.type || String(e.params.Name ?? ""), ...(e.family ? { family: e.family, type: e.type } : {}), level: e.level,
        ...(fields.length ? { values: Object.fromEntries(fields.map((f) => [f, e.params[f] ?? null])) } : {}),
      }));
      return { total: all.length, offset, elements, ...(offset + elements.length < all.length ? { next_offset: offset + elements.length } : {}) };
    }
    case "list_types": {
      const counts = new Map<string, Row>();
      for (const e of ELEMENTS.filter((x) => !p.category || norm(x.category) === norm(p.category))) {
        const k = `${e.family}|${e.type}`;
        const r = counts.get(k) ?? { id: 600000 + counts.size, category: e.category, family: e.family, name: e.type, instances: 0 };
        r.instances = Number(r.instances) + 1;
        counts.set(k, r);
      }
      return { total: counts.size, offset: 0, types: [...counts.values()] };
    }
    case "list_sheets":
      return { total: SHEETS.length, offset: 0, sheets: SHEETS.filter((s) => !p.number_contains || String(s.number).includes(String(p.number_contains))) };
    case "list_views":
      return { total: 2, offset: 0, views: [{ id: 700001, name: "Level 1", type: "FloorPlan", level: "Level 1", scale: 100, sheet: "A-101" }, { id: 700002, name: "Level 2", type: "FloorPlan", level: "Level 2", scale: 100, sheet: "A-102" }] };
    case "get_element_info": {
      const ids = Array.isArray(p.element_ids) ? (p.element_ids as unknown[]).map(Number) : [];
      return { elements: ELEMENTS.filter((e) => ids.includes(e.id)).map((e) => ({ id: e.id, category: e.category, name: e.type, parameters: Object.entries(e.params).map(([n, v]) => ({ name: n, value: v })) })) };
    }
    case "get_selection":
      return { count: 0, elements: [] };
    default:
      throw new Error(`The sample model cannot answer ${name}: evals only read.`);
  }
}

/** A client stand-in with one running Revit holding the sample model. */
export function sampleRevitConnection(): HostConnection {
  const instance: HostAddinInstance = { port: 48910, pid: 1, version: HOST_ADDIN_LOCK.revit.version, hostVersion: "2025 (sample)", activeDocument: DOC.title, supported: true };
  return {
    id: "revit",
    spec: HOST_ADDINS.revit,
    scan: async () => [instance],
    listTools: async () => SAMPLE_TOOLS,
    callTool: async (name: string, args: Record<string, unknown>): Promise<WireCallResult & { instance: HostAddinInstance }> => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(answer(name, args)) }], instance };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify({ error_code: "sample", message: err instanceof Error ? err.message : String(err) }) }], isError: true, instance };
      }
    },
  } as HostConnection;
}
