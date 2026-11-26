import type { ToolServerInfo } from "@t3lab/protocol";
import { HostBridge, HostError } from "../bridge/hostBridge.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

/**
 * Read tools for the open Revit model, answered by the T3Lab add-in inside Revit
 * (docs/architecture.md 6.7). Output is a compact tab-separated table, not JSON,
 * because tables cost far fewer tokens for long lists of elements.
 */

type Row = Record<string, unknown>;
type Page<T = Row> = { total?: number; items: T[] };

const target = { type: "string", description: "Session id or document title, only when more than one Revit window is connected (see revit.status)." };
const paging = {
  offset: { type: "integer", minimum: 0, description: "Skip this many rows (default 0)." },
  limit: { type: "integer", minimum: 1, maximum: 500, description: "Rows to return (default 100, max 500)." },
};

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return s.replace(/[\t\r\n]+/g, " ");
};

/** Rows as a TSV table with a header, plus a paging note when not everything is shown. */
export function table(rows: Row[], columns: string[], page?: { offset: number; total?: number }): string {
  if (!rows.length) return page?.total ? `No rows after offset ${page.offset} (total ${page.total}).` : "No results.";
  const lines = [columns.join("\t"), ...rows.map((r) => columns.map((c) => cell(r[c])).join("\t"))];
  if (page && page.total !== undefined && page.offset + rows.length < page.total) {
    lines.push(`[rows ${page.offset + 1}-${page.offset + rows.length} of ${page.total}; next: offset=${page.offset + rows.length}]`);
  }
  return lines.join("\n");
}

interface RevitTool extends ToolDef {
  run(args: Record<string, unknown>, bridge: HostBridge): Promise<string>;
}

const req = <T>(bridge: HostBridge, method: string, args: Record<string, unknown>, params: Record<string, unknown> = {}) =>
  bridge.request<T>("Revit", method, params, typeof args.target === "string" ? args.target : undefined);

const pageOf = (args: Record<string, unknown>) => ({ offset: Number(args.offset ?? 0), limit: Math.min(Number(args.limit ?? 100), 500) });

const TOOLS: RevitTool[] = [
  {
    name: "status",
    description: "Which Revit windows are connected to T3Lab Harness, their Revit version and open document. Call this first if a Revit tool says Revit is not connected.",
    inputSchema: { type: "object", properties: {} },
    risk: "read",
    run: async (_a, bridge) => {
      const s = bridge.sessions();
      if (!s.length) return "No Revit window is connected. Open Revit with the T3Lab add-in loaded.";
      return table(s.map((x) => ({ session: x.id, revit: x.version, document: x.document?.title ?? "(none)", path: x.document?.path ?? "" })), ["session", "revit", "document", "path"]);
    },
  },
  {
    name: "document",
    description: "Facts about the active Revit document: title, path, Revit version, workshared or not, active view, and counts of levels, sheets and views.",
    inputSchema: { type: "object", properties: { target } },
    risk: "read",
    run: async (a, bridge) => {
      const d = await req<Row>(bridge, "document.info", a);
      return Object.entries(d).map(([k, v]) => `${k}: ${cell(v)}`).join("\n");
    },
  },
  {
    name: "levels",
    description: "Levels of the active document with elevations in millimetres, lowest first.",
    inputSchema: { type: "object", properties: { target } },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "levels.list", a)).items, ["id", "name", "elevationMm"]),
  },
  {
    name: "grids",
    description: "Grid lines of the active document.",
    inputSchema: { type: "object", properties: { target } },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "grids.list", a)).items, ["id", "name", "kind"]),
  },
  {
    name: "categories",
    description: "Model categories that have elements in the active document, with element counts. Use the names with revit.elements.",
    inputSchema: { type: "object", properties: { target } },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "categories.list", a)).items, ["name", "builtIn", "count"]),
  },
  {
    name: "elements",
    description:
      "Elements of one category (name such as Walls or a built-in name such as OST_Walls), optionally on one level. Returns id, family, type and level, plus the parameters you name. Paged.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", description: "Category name, e.g. Walls, Doors, Rooms, or OST_Walls." },
        level: { type: "string", description: "Only elements on this level (level name)." },
        parameters: { type: "array", items: { type: "string" }, description: "Parameter names to include as columns, e.g. [\"Mark\", \"Fire Rating\"]." },
        ...paging,
        target,
      },
      required: ["category"],
    },
    risk: "read",
    run: async (a, bridge) => {
      const { offset, limit } = pageOf(a);
      const params = Array.isArray(a.parameters) ? (a.parameters as unknown[]).map(String) : [];
      const r = await req<Page<Row & { params?: Row }>>(bridge, "elements.query", a, { category: a.category, level: a.level ?? null, parameters: params, offset, limit });
      const rows = r.items.map(({ params: p, ...rest }) => ({ ...rest, ...(p ?? {}) }));
      return table(rows, ["id", "family", "type", "level", ...params], { offset, ...(r.total !== undefined ? { total: r.total } : {}) });
    },
  },
  {
    name: "parameters",
    description: "All parameters of one element (instance and type) with their values as shown in Revit, storage type and whether they are read only.",
    inputSchema: { type: "object", properties: { id: { type: "integer", description: "Element id." }, target }, required: ["id"] },
    risk: "read",
    run: async (a, bridge) => {
      const r = await req<Page & { name?: string; category?: string }>(bridge, "element.parameters", a, { id: a.id });
      return `element ${String(a.id)}: ${r.name ?? ""} (${r.category ?? ""})\n${table(r.items, ["name", "value", "group", "storage", "readOnly", "isType"])}`;
    },
  },
  {
    name: "types",
    description: "Families and types used in one category, with how many instances each type has.",
    inputSchema: { type: "object", properties: { category: { type: "string" }, target }, required: ["category"] },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "types.list", a, { category: a.category })).items, ["id", "family", "type", "count"]),
  },
  {
    name: "sheets",
    description: "Sheets with number, name, current revision, issue date, drawn / checked by, and how many views are placed. Paged.",
    inputSchema: { type: "object", properties: { ...paging, target } },
    risk: "read",
    run: async (a, bridge) => {
      const { offset, limit } = pageOf(a);
      const r = await req<Page>(bridge, "sheets.list", a, { offset, limit });
      return table(r.items, ["id", "number", "name", "revision", "issueDate", "drawnBy", "checkedBy", "views"], { offset, ...(r.total !== undefined ? { total: r.total } : {}) });
    },
  },
  {
    name: "views",
    description: "Views (not templates) with type, level, scale and the sheet they are placed on. Filter by view type, e.g. FloorPlan, Section, ThreeD, Schedule. Paged.",
    inputSchema: { type: "object", properties: { viewType: { type: "string" }, ...paging, target } },
    risk: "read",
    run: async (a, bridge) => {
      const { offset, limit } = pageOf(a);
      const r = await req<Page>(bridge, "views.list", a, { viewType: a.viewType ?? null, offset, limit });
      return table(r.items, ["id", "name", "viewType", "level", "scale", "sheet"], { offset, ...(r.total !== undefined ? { total: r.total } : {}) });
    },
  },
  {
    name: "schedule",
    description: "Read a schedule as a table: give its id or exact name. Without id or name, lists the schedules in the document.",
    inputSchema: { type: "object", properties: { id: { type: "integer" }, name: { type: "string" }, ...paging, target } },
    risk: "read",
    run: async (a, bridge) => {
      if (a.id === undefined && a.name === undefined) return table((await req<Page>(bridge, "schedules.list", a)).items, ["id", "name"]);
      const { offset, limit } = pageOf(a);
      const r = await req<{ name: string; headers: string[]; rows: string[][]; total: number }>(bridge, "schedule.read", a, { id: a.id ?? null, name: a.name ?? null, offset, limit });
      const rows = r.rows.map((cells) => Object.fromEntries(r.headers.map((h, i) => [h, cells[i]])));
      return `${r.name}\n${table(rows, r.headers, { offset, total: r.total })}`;
    },
  },
  {
    name: "selection",
    description: "Elements the user has selected in Revit right now.",
    inputSchema: { type: "object", properties: { target } },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "selection.get", a)).items, ["id", "category", "family", "type"]),
  },
  {
    name: "select",
    title: "Select and show elements in Revit",
    description: "Select these elements in Revit and zoom to them, so the user can see what you mean. Changes only the selection, never the model.",
    inputSchema: { type: "object", properties: { ids: { type: "array", items: { type: "integer" } }, zoom: { type: "boolean", description: "Zoom to them (default true)." }, target }, required: ["ids"] },
    risk: "read",
    run: async (a, bridge) => {
      const r = await req<{ selected: number; missing?: number[] }>(bridge, "selection.set", a, { ids: a.ids, zoom: a.zoom !== false });
      return `Selected ${r.selected} element(s) in Revit.${r.missing?.length ? ` Not found: ${r.missing.join(", ")}` : ""}`;
    },
  },
];

export class RevitServer implements ToolServer {
  readonly id = "revit";
  readonly label = "Revit";
  readonly kind = "builtin" as const;

  constructor(private readonly bridge: HostBridge) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    const n = this.bridge.sessions().length;
    if (this.bridge.error) return { id: this.id, label: this.label, kind: this.kind, status: "error", detail: this.bridge.error, toolCount: TOOLS.length };
    const docs = this.bridge.sessions().map((s) => `${s.document?.title ?? "no document"} (Revit ${s.version})`);
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: n ? `Connected: ${docs.join(", ")}` : "Waiting for Revit with the T3Lab add-in", toolCount: TOOLS.length };
  }

  listTools(): ToolDef[] {
    return TOOLS.map(({ run: _run, ...def }) => def);
  }

  async call(name: string, args: unknown, _ctx: CallContext): Promise<ToolOutput> {
    const t = TOOLS.find((x) => x.name === name);
    if (!t) return { text: `Unknown Revit tool: ${name}`, isError: true };
    try {
      return { text: await t.run((args ?? {}) as Record<string, unknown>, this.bridge), isError: false };
    } catch (err) {
      return { text: err instanceof HostError || err instanceof Error ? err.message : String(err), isError: true };
    }
  }
}
