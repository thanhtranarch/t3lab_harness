/**
 * A small sample Revit model for the eval set (agent router, Revit tasks). It answers the
 * add-in's read methods in process, so the real RevitServer tools run unchanged: an agent
 * that learns to use revit.levels / revit.elements / revit.sheets here uses the same tools on a
 * real model. Writes are refused, as everywhere in evals.
 */
import type { HostBridge } from "../bridge/hostBridge.js";

type Row = Record<string, string | number | boolean | null>;

const LEVELS: Row[] = [
  { id: 311, name: "Level 1", elevationMm: 0 },
  { id: 312, name: "Level 2", elevationMm: 3600 },
  { id: 313, name: "Roof", elevationMm: 7200 },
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
  { id: 510001, number: "A-101", name: "Level 1 Floor Plan", revision: "B", issueDate: "2026-10-01", drawnBy: "TT", checkedBy: "NV", views: 1 },
  { id: 510002, number: "A-102", name: "Level 2 Floor Plan", revision: "A", issueDate: "2026-10-01", drawnBy: "TT", checkedBy: "NV", views: 1 },
  { id: 510003, number: "A-201", name: "Elevations", revision: "C", issueDate: "2026-11-15", drawnBy: "TT", checkedBy: "NV", views: 4 },
];

const DOC = { title: "Sample Office", path: "C:\\Projects\\Sample Office.rvt", workshared: false, readOnly: false, active: true };

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/^ost_/, "");

function answer(method: string, p: Record<string, unknown>): unknown {
  switch (method) {
    case "document.info":
      return { title: DOC.title, path: DOC.path, revitVersion: "2025", workshared: false, activeView: "Level 1", levels: LEVELS.length, sheets: SHEETS.length, views: 8 };
    case "levels.list":
      return { items: LEVELS };
    case "grids.list":
      return { items: [{ id: 321, name: "A", kind: "line" }, { id: 322, name: "B", kind: "line" }, { id: 323, name: "1", kind: "line" }, { id: 324, name: "2", kind: "line" }] };
    case "categories.list": {
      const counts = new Map<string, number>();
      for (const e of ELEMENTS) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
      return { items: [...counts].map(([name, count]) => ({ name, builtIn: `OST_${name}`, count })) };
    }
    case "elements.query": {
      const params = Array.isArray(p.parameters) ? (p.parameters as unknown[]).map(String) : [];
      const all = ELEMENTS.filter((e) => norm(e.category) === norm(p.category) && (!p.level || norm(e.level) === norm(p.level)));
      const offset = Number(p.offset ?? 0);
      const limit = Number(p.limit ?? 100);
      const items = all.slice(offset, offset + limit).map((e) => ({
        id: e.id, family: e.family, type: e.type, level: e.level,
        params: Object.fromEntries(params.map((n) => [n, e.params[n] ?? null])),
      }));
      return { items, total: all.length };
    }
    case "element.parameters": {
      const e = ELEMENTS.find((x) => x.id === Number(p.id));
      if (!e) throw new Error(`No element with id ${String(p.id)}`);
      return { name: e.params.Mark || e.params.Name || e.type, category: e.category, items: Object.entries(e.params).map(([name, value]) => ({ name, value, group: "Identity Data", storage: "String", readOnly: false, isType: false })) };
    }
    case "types.list": {
      const counts = new Map<string, Row>();
      for (const e of ELEMENTS.filter((x) => norm(x.category) === norm(p.category))) {
        const k = `${e.family}|${e.type}`;
        const r = counts.get(k) ?? { id: 600000 + counts.size, family: e.family, type: e.type, count: 0 };
        r.count = Number(r.count) + 1;
        counts.set(k, r);
      }
      return { items: [...counts.values()] };
    }
    case "sheets.list":
      return { items: SHEETS, total: SHEETS.length };
    case "views.list":
      return { items: [{ id: 700001, name: "Level 1", viewType: "FloorPlan", level: "Level 1", scale: 100, sheet: "A-101" }, { id: 700002, name: "Level 2", viewType: "FloorPlan", level: "Level 2", scale: 100, sheet: "A-102" }], total: 2 };
    case "selection.get":
      return { items: [] };
    case "selection.set":
      return { selected: Array.isArray(p.ids) ? p.ids.length : 0 };
    case "schedules.list":
      return { items: [] };
    default:
      throw new Error(`The sample model cannot answer ${method}: evals only read.`);
  }
}

/** A HostBridge stand-in with one connected Revit window holding the sample model. */
export function sampleRevitBridge(): HostBridge {
  const session = { id: "sample", app: "Revit", version: "2025", document: { title: DOC.title, path: DOC.path }, documents: [DOC] };
  const bridge = {
    error: undefined,
    sessions: () => [session],
    locate: () => ({ session, document: DOC }),
    request: async (_app: string, method: string, params: unknown) => answer(method, (params ?? {}) as Record<string, unknown>),
  };
  return bridge as unknown as HostBridge;
}
