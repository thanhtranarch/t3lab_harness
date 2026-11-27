import type { AutocadOperation, ToolServerInfo } from "@t3lab/protocol";
import { HostBridge, HostError } from "../bridge/hostBridge.js";
import { table } from "./revit.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

/**
 * Tools for the drawing open in AutoCAD, answered by the T3Lab AutoCAD plug-in inside
 * AutoCAD (docs/architecture.md 6.7, AutoCAD). Same bridge as Revit: the plug-in connects to
 * the Core's named pipe and says hello with app "AutoCAD". Output is a compact TSV table.
 *
 * Reads: drawing facts, layers, blocks, block attributes (title blocks), text search, layouts,
 * xrefs and entity counts. DWG files are read here, through AutoCAD itself: the Python worker
 * reads DXF only.
 *
 * The two write tools (set_attributes, rename_layers) never change the drawing. The plug-in
 * runs a dry run (inside a transaction that is aborted) and the rows go to the chat's AutoCAD
 * change set for that drawing. The user presses Apply in the review panel; the plug-in then
 * makes the changes in one transaction between one undo mark, so one U in AutoCAD undoes them.
 */

type Row = Record<string, unknown>;
type Page<T = Row> = { total?: number; items: T[] };

const target = { type: "string", description: "Session id, only when more than one AutoCAD window is connected (see autocad.status)." };
const document = { type: "string", description: "Path, file name or title of an open drawing (see autocad.status). Default: the active drawing." };
const paging = {
  offset: { type: "integer", minimum: 0, description: "Skip this many rows (default 0)." },
  limit: { type: "integer", minimum: 1, maximum: 500, description: "Rows to return (default 100, max 500)." },
};
const pageOf = (a: Record<string, unknown>) => ({ offset: Math.max(0, Number(a.offset ?? 0) || 0), limit: Math.min(Math.max(1, Number(a.limit ?? 100) || 100), 500) });
const targetArg = (a: Record<string, unknown>) => (typeof a.target === "string" && a.target ? a.target : undefined);
const documentArg = (a: Record<string, unknown>) => (typeof a.document === "string" && a.document.trim() ? a.document.trim() : undefined);

const APP = "AutoCAD";

/** One request to the plug-in, to the window and drawing the arguments name. */
function req<T>(bridge: HostBridge, method: string, a: Record<string, unknown>, params: Record<string, unknown> = {}): Promise<T> {
  const d = documentArg(a);
  if (!d) return bridge.request<T>(APP, method, params, targetArg(a));
  const where = bridge.locate(APP, targetArg(a), d);
  return bridge.request<T>(APP, method, { ...params, document: where.document!.path || where.document!.title }, where.session.id);
}

/** Most operations one write call may stage. */
export const MAX_AUTOCAD_OPS = 500;

interface PreviewRow {
  index: number;
  ok: boolean;
  target?: string;
  objectType?: string;
  objectName?: string | null;
  field?: string;
  before?: string | null;
  after?: string | null;
  warnings?: string[];
  error?: string;
}

async function stage(ops: AutocadOperation[], a: Record<string, unknown>, bridge: HostBridge, ctx: CallContext): Promise<ToolOutput> {
  if (!ops.length) return { text: "Nothing to change.", isError: true };
  if (ops.length > MAX_AUTOCAD_OPS) return { text: `Too many changes in one call (${ops.length}). Stage at most ${MAX_AUTOCAD_OPS} at a time.`, isError: true };
  if (!ctx.autocadStaging) return { text: "AutoCAD changes must be reviewed in a change set, and none is available here. Nothing was changed.", isError: true };
  const d = documentArg(a);
  const { session, document: open } = bridge.locate(APP, targetArg(a), d);
  if (open?.readOnly) return { text: `"${open.title}" is open read-only in AutoCAD, so changes cannot be staged for it. Nothing was changed.`, isError: true };
  const r = await bridge.request<{ document: { title: string; path?: string }; rows: PreviewRow[] }>(APP, "changes.preview", { ops, ...(d && open ? { document: open.path || open.title } : {}) }, session.id);
  const good = r.rows.filter((x) => x.ok && ops[x.index]);
  const bad = r.rows.filter((x) => !x.ok);
  const opTarget = (op: AutocadOperation | undefined) => (!op ? "" : op.kind === "setAttribute" ? op.handle : op.name);
  const opField = (op: AutocadOperation | undefined) => (!op ? "" : op.kind === "setAttribute" ? op.tag : "Name");
  const refused = bad.length ? `\nNot staged (${bad.length}):\n${table(bad.map((x) => ({ target: x.target ?? opTarget(ops[x.index]), field: x.field ?? opField(ops[x.index]), reason: x.error ?? "refused" })), ["target", "field", "reason"])}` : "";
  if (!good.length) return { text: `Nothing was staged. The drawing is not changed.${refused}`, isError: true };
  const doc = { title: r.document.title, ...(r.document.path ? { path: r.document.path } : { session: session.id }), version: session.version };
  const items = ctx.autocadStaging.stage(
    doc,
    good.map((x) => {
      const op = ops[x.index]!;
      return { op, target: x.target ?? opTarget(op), objectType: x.objectType ?? (op.kind === "setAttribute" ? "Block reference" : "Layer"), objectName: x.objectName ?? null, field: x.field ?? opField(op), before: x.before ?? null, after: x.after ?? null, warnings: x.warnings ?? [] };
    }),
  );
  const out = {
    message: `Staged ${items.length} ${items.length === 1 ? "change" : "changes"} in "${doc.title}" (AutoCAD ${session.version}). A dry run checked them and was aborted, so the drawing is not changed yet. The user reviews the table and presses Apply, which makes one undo mark in AutoCAD.`,
    document: doc.title,
    staged: table(items.map((i) => ({ target: i.target, type: i.objectType, name: i.objectName, field: i.field, before: i.before, after: i.after, warnings: i.warnings.join("; ") })), ["target", "type", "name", "field", "before", "after", "warnings"]),
    ...(bad.length ? { notStaged: refused.trim() } : {}),
    warnings: [...new Set(items.flatMap((i) => i.warnings))],
  };
  return { text: JSON.stringify(out, null, 1), isError: false };
}

interface AutocadTool extends ToolDef {
  run(a: Record<string, unknown>, bridge: HostBridge, ctx: CallContext): Promise<string | ToolOutput>;
}

const TOOLS: AutocadTool[] = [
  {
    name: "status",
    description: "Which AutoCAD windows are connected to T3Lab Harness, their AutoCAD version and the drawings open in each (active or not, read-only, path). Call this first if an AutoCAD tool says AutoCAD is not connected.",
    inputSchema: { type: "object", properties: {} },
    risk: "read",
    run: async (_a, bridge) => {
      const s = bridge.sessions().filter((x) => x.app === APP);
      if (!s.length) return "No AutoCAD window is connected. Open AutoCAD with the T3Lab plug-in loaded (Settings → Connections → Autodesk → AutoCAD plug-in).";
      return table(
        s.flatMap((x) => ((x.documents ?? []).length ? x.documents!.map((d) => ({ session: x.id, autocad: x.version, drawing: d.title, active: d.active ? "yes" : "", readOnly: d.readOnly ? "yes" : "", path: d.path ?? "" })) : [{ session: x.id, autocad: x.version, drawing: "(none)", active: "", readOnly: "", path: "" }])),
        ["session", "autocad", "drawing", "active", "readOnly", "path"],
      );
    },
  },
  {
    name: "drawing",
    description: "Facts about a drawing (default: the active one): title, path, DWG version, units, current layout, extents and counts of layers, blocks, layouts, xrefs and entities.",
    inputSchema: { type: "object", properties: { target, document } },
    risk: "read",
    run: async (a, bridge) => Object.entries(await req<Row>(bridge, "document.info", a)).map(([k, v]) => `${k}: ${v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)}`).join("\n"),
  },
  {
    name: "layers",
    description: "Layers with on / frozen / locked / plot, colour, linetype and how many entities each has.",
    inputSchema: { type: "object", properties: { target, document } },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "layers.list", a)).items, ["name", "on", "frozen", "locked", "plot", "color", "linetype", "entities", "current"]),
  },
  {
    name: "blocks",
    description: "Block definitions (not layouts or xrefs) with how many references each has and their attribute tags. Title blocks are usually the blocks with attributes.",
    inputSchema: { type: "object", properties: { withAttributes: { type: "boolean", description: "Only blocks that have attributes." }, target, document } },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "blocks.list", a, { withAttributes: a.withAttributes === true })).items, ["name", "references", "attributes", "dynamic", "description"]),
  },
  {
    name: "block_attributes",
    description:
      "Block references with their attribute values, e.g. the title block on every layout (sheet number, title, revision, date). Filter by block name and layout. Each row has the reference's handle for autocad.set_attributes. Paged.",
    inputSchema: { type: "object", properties: { block: { type: "string", description: "Block name (case ignored); * and ? wildcards work." }, layout: { type: "string", description: "Layout name, or Model." }, ...paging, target, document } },
    risk: "read",
    run: async (a, bridge) => {
      const { offset, limit } = pageOf(a);
      const r = await req<Page<Row & { attributes?: Record<string, string> }>>(bridge, "attributes.query", a, { block: a.block ?? null, layout: a.layout ?? null, offset, limit });
      const tags = [...new Set(r.items.flatMap((i) => Object.keys(i.attributes ?? {})))];
      const rows = r.items.map(({ attributes, ...rest }) => ({ ...rest, ...(attributes ?? {}) }));
      return table(rows, ["handle", "block", "layout", ...tags], { offset, ...(r.total !== undefined ? { total: r.total } : {}) });
    },
  },
  {
    name: "text_search",
    description: "Finds text in the drawing: TEXT, MTEXT (formatting removed) and block attribute values, in model space and every layout. Plain text or a regular expression. Paged.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for." },
        regex: { type: "boolean", description: "query is a regular expression (.NET syntax)." },
        matchCase: { type: "boolean" },
        layout: { type: "string", description: "Only this layout (or Model)." },
        ...paging,
        target,
        document,
      },
      required: ["query"],
    },
    risk: "read",
    run: async (a, bridge) => {
      if (typeof a.query !== "string" || !a.query) return { text: "query is required.", isError: true };
      const { offset, limit } = pageOf(a);
      const r = await req<Page>(bridge, "text.search", a, { query: a.query, regex: a.regex === true, matchCase: a.matchCase === true, layout: a.layout ?? null, offset, limit });
      return table(r.items, ["handle", "kind", "layout", "layer", "block", "tag", "text", "x", "y"], { offset, ...(r.total !== undefined ? { total: r.total } : {}) });
    },
  },
  {
    name: "layouts",
    description: "Layouts (paper space sheets) in tab order with plot device, paper size, viewports and entity counts.",
    inputSchema: { type: "object", properties: { target, document } },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "layouts.list", a)).items, ["name", "tabOrder", "current", "device", "paper", "viewports", "entities"]),
  },
  {
    name: "xrefs",
    description: "External references (DWG xrefs) with their saved path, the path AutoCAD found, status (resolved, unresolved, unloaded), attach or overlay, and nesting.",
    inputSchema: { type: "object", properties: { target, document } },
    risk: "read",
    run: async (a, bridge) => table((await req<Page>(bridge, "xrefs.list", a)).items, ["name", "status", "type", "path", "foundPath", "nested"]),
  },
  {
    name: "entity_counts",
    description: "How many entities the drawing has, by type (Line, Polyline, BlockReference…), by layer or by layout. Optionally in one layout only.",
    inputSchema: { type: "object", properties: { by: { type: "string", enum: ["type", "layer", "layout"], description: "Group by (default type)." }, layout: { type: "string" }, target, document } },
    risk: "read",
    run: async (a, bridge) => {
      const by = a.by === "layer" || a.by === "layout" ? a.by : "type";
      const r = await req<Page & { total?: number }>(bridge, "entities.count", a, { by, layout: a.layout ?? null });
      return `${r.total ?? r.items.reduce((n, i) => n + Number(i.count ?? 0), 0)} entities\n${table(r.items, [by, "count"])}`;
    },
  },
  {
    name: "set_attributes",
    title: "Set block attributes in AutoCAD (staged for review)",
    description:
      "Propose new attribute values of block references, e.g. title block fields: a list of { handle, tag, value } (handles from autocad.block_attributes). " +
      "Nothing changes in the drawing now: a dry run checks each change and the user applies them from the review table, as one undo mark.",
    inputSchema: {
      type: "object",
      properties: {
        changes: { type: "array", items: { type: "object", properties: { handle: { type: "string" }, tag: { type: "string" }, value: { type: "string" } }, required: ["handle", "tag", "value"] } },
        target,
        document,
      },
      required: ["changes"],
    },
    risk: "write",
    staged: true,
    run: async (a, bridge, ctx) => {
      const ops: AutocadOperation[] = [];
      for (const c of Array.isArray(a.changes) ? (a.changes as Record<string, unknown>[]) : []) {
        if (typeof c?.handle !== "string" || !/^[0-9A-Fa-f]{1,16}$/.test(c.handle) || typeof c.tag !== "string" || !c.tag.trim()) return { text: "Each change needs a handle (hex), a tag and a value.", isError: true };
        ops.push({ kind: "setAttribute", handle: c.handle.toUpperCase(), tag: c.tag.trim(), value: c.value === null || c.value === undefined ? "" : String(c.value) });
      }
      return stage(ops, a, bridge, ctx);
    },
  },
  {
    name: "rename_layers",
    title: "Rename layers in AutoCAD (staged for review)",
    description: "Propose new layer names: a list of { name, newName }. Layer 0, Defpoints and xref-dependent layers cannot be renamed. Nothing changes now: the user applies them from the review table, as one undo mark.",
    inputSchema: {
      type: "object",
      properties: { items: { type: "array", items: { type: "object", properties: { name: { type: "string" }, newName: { type: "string" } }, required: ["name", "newName"] } }, target, document },
      required: ["items"],
    },
    risk: "write",
    staged: true,
    run: async (a, bridge, ctx) => {
      const ops: AutocadOperation[] = [];
      for (const it of Array.isArray(a.items) ? (a.items as Record<string, unknown>[]) : []) {
        if (typeof it?.name !== "string" || !it.name || typeof it.newName !== "string" || !it.newName.trim()) return { text: "Each item needs name and newName.", isError: true };
        // AutoCAD symbol names: up to 255 characters, none of < > / \ " : ; ? * | , = `
        if (/[<>/\\":;?*|,=`]/.test(it.newName) || it.newName.length > 255) return { text: `"${it.newName}" is not a valid layer name (no < > / \\ " : ; ? * | , = \`).`, isError: true };
        ops.push({ kind: "renameLayer", name: it.name, newName: it.newName.trim() });
      }
      return stage(ops, a, bridge, ctx);
    },
  },
];

export class AutocadServer implements ToolServer {
  readonly id = "autocad";
  readonly label = "AutoCAD";
  readonly kind = "builtin" as const;

  constructor(private readonly bridge: HostBridge) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    const s = this.bridge.sessions().filter((x) => x.app === APP);
    if (this.bridge.error) return { id: this.id, label: this.label, kind: this.kind, status: "error", detail: this.bridge.error, toolCount: TOOLS.length };
    const hosts = s.map((x) => ({ app: x.app, version: x.version, ...(x.addinVersion ? { addinVersion: x.addinVersion } : {}) }));
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: s.length ? `Connected: ${s.map((x) => `${x.document?.title ?? "no drawing"} (AutoCAD ${x.version})`).join(", ")}` : "Waiting for AutoCAD with the T3Lab plug-in", toolCount: TOOLS.length, hosts };
  }

  listTools(): ToolDef[] {
    return TOOLS.map(({ run: _run, ...def }) => def);
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const t = TOOLS.find((x) => x.name === name);
    if (!t) return { text: `Unknown AutoCAD tool: ${name}`, isError: true };
    try {
      const out = await t.run((args ?? {}) as Record<string, unknown>, this.bridge, ctx);
      return typeof out === "string" ? { text: out, isError: false } : out;
    } catch (err) {
      return { text: err instanceof HostError || err instanceof Error ? err.message : String(err), isError: true };
    }
  }
}
