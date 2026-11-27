import type { RevitOperation, RevitRawValue, ToolServerInfo } from "@t3lab/protocol";
import { HostBridge, HostError } from "../bridge/hostBridge.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

/**
 * Tools for the open Revit model, answered by the T3Lab add-in inside Revit
 * (docs/architecture.md 6.7). Output is a compact tab-separated table, not JSON,
 * because tables cost far fewer tokens for long lists of elements.
 *
 * The write tools (set_parameters, rename) never change the model. They ask the add-in
 * for a dry run (run in a transaction, read before and after, roll back) and put the rows
 * in the chat's Revit change set. The user applies them from the review panel (5.8).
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
  run(args: Record<string, unknown>, bridge: HostBridge, ctx: CallContext): Promise<string | ToolOutput>;
}

/** Most operations one write tool call may stage. */
export const MAX_OPS = 500;

/** One row of the add-in's dry run (changes.preview). */
interface PreviewRow {
  index: number;
  ok: boolean;
  elementId: number;
  category?: string | null;
  elementName?: string | null;
  parameter?: string;
  before?: string | null;
  after?: string | null;
  beforeRaw?: RevitRawValue;
  warnings?: string[];
  error?: string;
}

/** Dry run in the add-in, then stage the rows that worked. */
async function stageOps(ops: RevitOperation[], args: Record<string, unknown>, bridge: HostBridge, ctx: CallContext): Promise<ToolOutput> {
  if (!ops.length) return { text: "Nothing to change: give at least one element.", isError: true };
  if (ops.length > MAX_OPS) return { text: `Too many changes in one call (${ops.length}). Stage at most ${MAX_OPS} at a time.`, isError: true };
  if (!ctx.revitStaging) return { text: "Revit changes must be reviewed in a change set, and none is available here. Nothing was changed.", isError: true };
  const session = bridge.pick("Revit", typeof args.target === "string" ? args.target : undefined);
  const r = await bridge.request<{ document: { title: string; path?: string }; rows: PreviewRow[] }>("Revit", "changes.preview", { ops }, session.id);
  const good = r.rows.filter((x) => x.ok && ops[x.index]);
  const bad = r.rows.filter((x) => !x.ok);
  const refused = bad.length
    ? `\nNot staged (${bad.length}):\n${table(bad.map((x) => ({ id: x.elementId, parameter: x.parameter ?? opParameter(ops[x.index]), reason: x.error ?? "refused" })), ["id", "parameter", "reason"])}`
    : "";
  if (!good.length) return { text: `Nothing was staged. The model is not changed.${refused}`, isError: true };
  const doc = { title: r.document.title, ...(r.document.path ? { path: r.document.path } : {}), version: session.version };
  const items = ctx.revitStaging.stage(
    doc,
    good.map((x) => ({
      op: ops[x.index]!,
      elementId: x.elementId,
      category: x.category ?? null,
      elementName: x.elementName ?? null,
      parameter: x.parameter ?? opParameter(ops[x.index]),
      before: x.before ?? null,
      after: x.after ?? null,
      beforeRaw: x.beforeRaw ?? null,
      warnings: x.warnings ?? [],
    })),
  );
  const elements = new Set(items.map((i) => i.elementId)).size;
  const head = `Staged ${items.length} ${items.length === 1 ? "change" : "changes"} to ${elements} ${elements === 1 ? "element" : "elements"} in "${doc.title}" (Revit ${session.version}). A dry run checked them and was rolled back, so the model is not changed yet. The user reviews the table and presses Apply, which makes one item in Revit's Undo list.`;
  const rows = items.map((i) => ({ id: i.elementId, category: i.category, name: i.elementName, parameter: i.parameter, before: i.before, after: i.after, warnings: i.warnings.join("; ") }));
  // JSON with a "warnings" list, so the run summary can count the Revit warnings (step 14).
  // The rows stay a compact table inside it.
  const out = {
    message: head,
    document: doc.title,
    staged: table(rows, ["id", "category", "name", "parameter", "before", "after", "warnings"]),
    ...(bad.length ? { notStaged: refused.trim() } : {}),
    warnings: [...new Set(items.flatMap((i) => i.warnings))],
  };
  return { text: JSON.stringify(out, null, 1), isError: false };
}

const opParameter = (op: RevitOperation | undefined) => (!op ? "" : op.kind === "setParameter" ? op.parameter : op.field === "number" ? "Sheet Number" : "Name");

const intIds = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n)) : []);

/** A parameter value as the model gave it: text, number, true / false, or null. */
function paramValue(v: unknown): string | number | boolean | null {
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v === null ? v : v === undefined ? null : String(v);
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
  {
    name: "set_parameters",
    title: "Set parameters in Revit (staged for review)",
    description:
      "Propose new parameter values: one parameter and value for many elements (ids, parameter, value), or a list of changes with their own values. " +
      "Numbers are in the project's units as Revit shows them (e.g. mm); text such as \"2400 mm\" also works for lengths. Yes/No parameters take true or false; element id parameters take an id. " +
      "Only instance parameters of the given elements: for a type parameter, pass the type's id. Read-only parameters are refused. " +
      "Nothing changes in the model now: a dry run checks each change and the user applies them from the review table.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "integer" }, description: "Element ids that get the same value." },
        parameter: { type: "string", description: "Parameter name as shown in Revit, e.g. Comments, Mark, Fire Rating." },
        value: { type: ["string", "number", "boolean", "null"], description: "The new value." },
        changes: {
          type: "array",
          description: "Different values per element.",
          items: { type: "object", properties: { id: { type: "integer" }, parameter: { type: "string" }, value: { type: ["string", "number", "boolean", "null"] } }, required: ["id", "parameter", "value"] },
        },
        target,
      },
    },
    risk: "write",
    staged: true,
    run: async (a, bridge, ctx) => {
      const ops: RevitOperation[] = [];
      if (a.ids !== undefined || a.parameter !== undefined) {
        if (typeof a.parameter !== "string" || !a.parameter.trim()) return { text: "parameter is required with ids.", isError: true };
        for (const id of intIds(a.ids)) ops.push({ kind: "setParameter", elementId: id, parameter: a.parameter, value: paramValue(a.value) });
      }
      for (const c of Array.isArray(a.changes) ? (a.changes as Record<string, unknown>[]) : []) {
        if (!Number.isInteger(Number(c?.id)) || typeof c.parameter !== "string") return { text: "Each change needs id, parameter and value.", isError: true };
        ops.push({ kind: "setParameter", elementId: Number(c.id), parameter: c.parameter, value: paramValue(c.value) });
      }
      return stageOps(ops, a, bridge, ctx);
    },
  },
  {
    name: "rename",
    title: "Rename sheets and views in Revit (staged for review)",
    description:
      "Propose new sheet numbers, sheet names and view names. Each item is a sheet or view id with a new number (sheets only) and / or name. " +
      "Nothing changes in the model now: a dry run checks each change (for example a duplicate sheet number) and the user applies them from the review table.",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: { type: "object", properties: { id: { type: "integer" }, number: { type: "string" }, name: { type: "string" } }, required: ["id"] },
        },
        target,
      },
      required: ["items"],
    },
    risk: "write",
    staged: true,
    run: async (a, bridge, ctx) => {
      const ops: RevitOperation[] = [];
      for (const it of Array.isArray(a.items) ? (a.items as Record<string, unknown>[]) : []) {
        const id = Number(it?.id);
        if (!Number.isInteger(id)) return { text: "Each item needs an id.", isError: true };
        if (typeof it.number === "string") ops.push({ kind: "rename", elementId: id, field: "number", value: it.number });
        if (typeof it.name === "string") ops.push({ kind: "rename", elementId: id, field: "name", value: it.name });
      }
      return stageOps(ops, a, bridge, ctx);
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

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const t = TOOLS.find((x) => x.name === name);
    if (!t) return { text: `Unknown Revit tool: ${name}`, isError: true };
    try {
      const out = await t.run((args ?? {}) as Record<string, unknown>, this.bridge, ctx);
      return typeof out === "string" ? { text: out, isError: false } : out;
    } catch (err) {
      return { text: err instanceof HostError || err instanceof Error ? err.message : String(err), isError: true };
    }
  }
}
