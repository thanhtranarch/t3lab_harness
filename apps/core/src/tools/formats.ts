/**
 * Read tools over DXF drawings, IFC models and PDF tables in the project folder (v1 formats):
 * dxf.inspect, ifc.inspect, ifc.query and tables.extract. They run in the knowledge worker
 * (CAD/IFC formats, installed by the user) and read each file once (cached by its hash).
 * All are risk "read": no file is changed and nothing leaves the PC.
 */
import type { DrawingRef, ToolServerInfo } from "@t3lab/protocol";
import { fold } from "../drawings/sheets.js";
import { csvTable, DWG_NOTE, isDwg, type DxfExtract, type Formats, type IfcElement, type IfcExtract, type IfcNode } from "../knowledge/formats.js";
import { insideRoot } from "./files.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string, refs?: DrawingRef[]): ToolOutput => ({ text, isError: false, ...(refs?.length ? { refs } : {}) });
const fail = (text: string): ToolOutput => ({ text, isError: true });
const cell = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/").trim();
const MAX_OUT = 30_000;
const cut = (s: string) => (s.length > MAX_OUT ? `${s.slice(0, MAX_OUT)}\n… cut at ${MAX_OUT} characters; narrow the query` : s);
const pathProp = (what: string) => ({ type: "string", description: `${what} path relative to the project folder` });

abstract class FormatServer implements ToolServer {
  abstract readonly id: string;
  abstract readonly label: string;
  abstract readonly detail: string;
  readonly kind = "builtin" as const;

  constructor(protected readonly formats: Formats) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    const on = this.formats.available();
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: on ? this.detail : `${this.detail}. Needs CAD/IFC formats (Connections, Knowledge worker)`, toolCount: this.listTools().length };
  }

  abstract listTools(): ToolDef[];
  protected abstract run(name: string, file: string, rel: string, args: Record<string, unknown>, ctx: CallContext): Promise<ToolOutput>;

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (!this.listTools().some((t) => t.name === name)) return fail(`Unknown tool: ${name}`);
    if (!ctx.rootFolder) return fail("No project folder is set. Set one in the project settings.");
    const a = (args ?? {}) as Record<string, unknown>;
    const rel = typeof a.path === "string" ? a.path.trim() : "";
    if (!rel) return fail("path is required");
    if (isDwg(rel)) return fail(DWG_NOTE);
    let file: string;
    try {
      file = insideRoot(ctx.rootFolder, rel.replace(/\\/g, "/"));
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
    try {
      return await this.run(name, file, rel, a, ctx);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return fail(/ENOENT/.test(msg) ? `Not found in the project folder: ${rel}` : msg);
    }
  }
}

/* ── DXF ── */

export class DxfServer extends FormatServer {
  readonly id = "dxf";
  readonly label = "DXF drawings";
  readonly detail = "Layers, blocks, title blocks and texts of DXF files";

  listTools(): ToolDef[] {
    return [
      {
        name: "inspect",
        title: "Inspect a DXF drawing",
        description:
          "Read a DXF drawing: layouts, layers (on/off, entity counts), block counts, title block attributes (drawing number, title, revision), and a summary per layout. Give `find` to search texts, dimensions and block attributes (case and diacritics ignored), `layer` or `layout` to list what is on them. DWG is not supported: ask for a DXF export.",
        inputSchema: {
          type: "object",
          properties: {
            path: pathProp("DXF"),
            find: { type: "string", description: "Text to find" },
            layer: { type: "string", description: "Only this layer" },
            layout: { type: "string", description: "Only this layout (\"Model\" for model space)" },
            max: { type: "integer", minimum: 1, maximum: 200, description: "Most texts to list, default 50" },
          },
          required: ["path"],
          additionalProperties: false,
        },
        risk: "read",
      },
    ];
  }

  protected async run(_name: string, file: string, rel: string, a: Record<string, unknown>, ctx: CallContext): Promise<ToolOutput> {
    return ok(cut(dxfReport(await this.formats.dxf(file, ctx.signal), rel, a)));
  }
}

export function dxfReport(x: DxfExtract, rel: string, a: { find?: unknown; layer?: unknown; layout?: unknown; max?: unknown }): string {
  const max = Math.min(Math.max(1, Math.floor(Number(a.max) || 50)), 200);
  const layer = typeof a.layer === "string" ? a.layer.trim().toLowerCase() : "";
  const layoutQ = typeof a.layout === "string" ? a.layout.trim().toLowerCase() : "";
  const layouts = x.layouts.filter((l) => !layoutQ || l.name.toLowerCase() === layoutQ || (layoutQ === "model" && l.kind === "model"));
  const out: string[] = [`${rel}: DXF ${x.release || x.version}, units ${x.units}, ${x.layouts.length} layouts, ${x.layers.length} layers, ${x.blocks.length} block definitions${x.repaired ? ` (${x.repaired} structure errors repaired when read)` : ""}`];
  const find = typeof a.find === "string" && a.find.trim() ? fold(a.find.trim()) : "";
  if (find || layer) {
    const rows: string[] = [];
    for (const l of layouts) {
      const where = l.kind === "model" ? "Model" : l.name;
      const take = (lay: string, text: string, at: [number, number], kind: string) => {
        if (rows.length >= max) return;
        if (layer && lay.toLowerCase() !== layer) return;
        if (find && !fold(text).includes(find)) return;
        rows.push(`${where} | ${lay} | ${kind} | ${at[0]}, ${at[1]} | ${cell(text).slice(0, 300)}`);
      };
      for (const t of l.texts) take(t.layer, t.text, t.at, t.kind);
      for (const d of l.dimensions) take(d.layer, d.text, d.at, "DIMENSION");
      for (const i of l.inserts) take(i.layer, `${i.block}: ${Object.entries(i.attribs).map(([k, v]) => `${k}=${v}`).join("; ")}`, i.at, "BLOCK");
    }
    out.push(rows.length ? `${rows.length} match${rows.length === 1 ? "" : "es"}${rows.length >= max ? " (more may exist; raise max)" : ""}` : `Nothing found${find ? ` for "${a.find}"` : ""}${layer ? ` on layer ${a.layer}` : ""}.`);
    if (rows.length) out.push("layout | layer | kind | x, y | text", ...rows);
    return out.join("\n");
  }
  out.push("", "Layouts:");
  for (const l of layouts) out.push(`- ${l.summary}`);
  const tbs = layouts.flatMap((l) => l.titleBlocks.map((t) => ({ l, t })));
  if (tbs.length) {
    out.push("", "Title blocks:");
    for (const { l, t } of tbs.slice(0, 20)) out.push(`- ${l.kind === "model" ? "Model" : l.name} | ${t.block} | ${Object.entries(t.attribs).map(([k, v]) => `${k}=${cell(v)}`).join("; ")}`);
  }
  out.push("", "layer | on | frozen | entities");
  for (const l of [...x.layers].sort((p, q) => q.entities - p.entities).slice(0, 80)) out.push(`${l.name} | ${l.on ? "yes" : "no"} | ${l.frozen ? "yes" : "no"} | ${l.entities}`);
  const used = x.blocks.filter((b) => b.count).sort((p, q) => q.count - p.count);
  if (used.length) {
    out.push("", "block | references | attributes");
    for (const b of used.slice(0, 60)) out.push(`${b.name} | ${b.count} | ${b.attdefs.map((d) => d.tag).join(", ") || "-"}`);
  }
  return out.join("\n");
}

/* ── IFC ── */

function treeLines(n: IfcNode | null, depth = 0, out: string[] = []): string[] {
  if (!n || out.length > 200) return out;
  const classes = n.classes ? `: ${Object.entries(n.classes).slice(0, 8).map(([c, k]) => `${k} ${c}`).join(", ")}` : "";
  out.push(`${"  ".repeat(depth)}- ${n.cls} "${n.name}" ${n.id}${n.elevation !== undefined ? ` elevation ${n.elevation}` : ""}${classes}`);
  for (const c of n.children ?? []) treeLines(c, depth + 1, out);
  return out;
}

const propText = (e: IfcElement, only?: string) =>
  Object.entries({ ...(e.psets ?? {}), ...(e.qtos ?? {}) })
    .flatMap(([set, p]) => Object.entries(p).map(([k, v]) => ({ set, k, v })))
    .filter((p) => !only || p.k.toLowerCase() === only || `${p.set}.${p.k}`.toLowerCase() === only)
    .map((p) => `${p.set}.${p.k}=${cell(p.v)}`)
    .join("; ");

export class IfcServer extends FormatServer {
  readonly id = "ifc";
  readonly label = "IFC models";
  readonly detail = "Spatial tree, element counts and properties of IFC models (text, no geometry)";

  listTools(): ToolDef[] {
    const path = pathProp("IFC");
    return [
      {
        name: "inspect",
        title: "Inspect an IFC model",
        description: "Read an IFC model: schema, project, sites, buildings and storeys, element counts by IFC class, and the spatial tree. No geometry. Use ifc.query for elements and their properties.",
        inputSchema: { type: "object", properties: { path }, required: ["path"], additionalProperties: false },
        risk: "read",
      },
      {
        name: "query",
        title: "Query IFC elements",
        description:
          "List elements of an IFC model with GlobalId, class, name, type and storey, filtered by IFC class (IfcWall, IfcDoor… subclasses by prefix), storey name, property name (FireRating, or Pset_WallCommon.FireRating) and property value (contains, case ignored). Shows the matched property, or all properties with `properties: true`.",
        inputSchema: {
          type: "object",
          properties: {
            path,
            class: { type: "string", description: "IFC class, e.g. IfcWall" },
            storey: { type: "string", description: "Storey name, e.g. Level 1" },
            property: { type: "string", description: "Property name, or Pset.Property" },
            value: { type: "string", description: "Property value contains this (needs property, or any property when left out)" },
            name: { type: "string", description: "Element name contains this" },
            properties: { type: "boolean", description: "Show every property set and quantity of each element" },
            max: { type: "integer", minimum: 1, maximum: 500, description: "Most elements, default 100" },
          },
          required: ["path"],
          additionalProperties: false,
        },
        risk: "read",
      },
    ];
  }

  protected async run(name: string, file: string, rel: string, a: Record<string, unknown>, ctx: CallContext): Promise<ToolOutput> {
    const x = await this.formats.ifc(file, ctx.signal);
    return ok(cut(name === "inspect" ? ifcInspect(x, rel) : ifcQuery(x, rel, a)));
  }
}

export function ifcInspect(x: IfcExtract, rel: string): string {
  const out = [`${rel}: ${x.schema}, project ${x.project ? `"${x.project.name}"${x.project.longName ? ` (${x.project.longName})` : ""}` : "none"}, ${x.total} elements${x.truncated ? ` (properties read for the first ${x.elements.length})` : ""}`];
  out.push(`Sites: ${x.sites.map((s) => `${s.name} ${s.id}`).join(", ") || "none"}`, `Buildings: ${x.buildings.map((s) => `${s.name} ${s.id}`).join(", ") || "none"}`);
  out.push("", "storey | elevation | GlobalId");
  for (const s of x.storeys) out.push(`${s.name} | ${s.elevation ?? "-"} | ${s.id}`);
  out.push("", "class | count");
  for (const [c, n] of Object.entries(x.counts)) out.push(`${c} | ${n}`);
  out.push("", "Spatial tree:", ...treeLines(x.spatial));
  return out.join("\n");
}

export function ifcQuery(x: IfcExtract, rel: string, a: Record<string, unknown>): string {
  const s = (k: string) => (typeof a[k] === "string" && (a[k] as string).trim() ? (a[k] as string).trim().toLowerCase() : "");
  const [cls, storey, prop, value, name] = [s("class"), s("storey"), s("property"), s("value"), s("name")];
  const max = Math.min(Math.max(1, Math.floor(Number(a.max) || 100)), 500);
  const props = (e: IfcElement) => Object.entries({ ...(e.psets ?? {}), ...(e.qtos ?? {}) }).flatMap(([set, p]) => Object.entries(p).map(([k, v]) => ({ set, k, v: String(v ?? "") })));
  const match = x.elements.filter((e) => {
    if (cls && !e.cls.toLowerCase().startsWith(cls)) return false;
    if (storey && (e.storey ?? "").toLowerCase() !== storey) return false;
    if (name && !fold(e.name).includes(fold(name))) return false;
    if (prop || value) {
      const ps = props(e).filter((p) => !prop || p.k.toLowerCase() === prop || `${p.set}.${p.k}`.toLowerCase() === prop);
      if (!ps.some((p) => !value || fold(p.v).includes(fold(value)))) return false;
    }
    return true;
  });
  const head = `${rel}: ${match.length} element${match.length === 1 ? "" : "s"} match${match.length > max ? ` (showing ${max}; raise max or narrow the filter)` : ""}${x.truncated ? `. Only the first ${x.elements.length} of ${x.total} elements have properties read` : ""}`;
  if (!match.length) return `${head}. Classes in the model: ${Object.keys(x.counts).join(", ")}. Storeys: ${x.storeys.map((st) => st.name).join(", ")}.`;
  const rows = match.slice(0, max).map((e) => {
    const shown = a.properties === true ? propText(e) : prop ? propText(e, prop) : value ? props(e).filter((p) => fold(p.v).includes(fold(value))).map((p) => `${p.set}.${p.k}=${cell(p.v)}`).join("; ") : "";
    return `${e.id} | ${e.cls} | ${cell(e.name) || "-"} | ${cell(e.type) || "-"} | ${cell(e.storey) || "-"}${shown ? ` | ${shown}` : ""}`;
  });
  return [head, `GlobalId | class | name | type | storey${prop || value || a.properties === true ? " | properties" : ""}`, ...rows].join("\n");
}

/* ── Tables ── */

export class TablesServer extends FormatServer {
  readonly id = "tables";
  readonly label = "PDF tables";
  readonly detail = "Tables in PDFs with a text layer, as CSV";

  listTools(): ToolDef[] {
    return [
      {
        name: "extract",
        title: "Extract tables from a PDF",
        description:
          "Find ruled tables (schedules, legends, door and finish schedules) in a PDF with a text layer and return each as CSV with its page. Give `page` for one page, `table` for one table (numbered through the document). Scanned pages are not read: say so to the user.",
        inputSchema: {
          type: "object",
          properties: { path: pathProp("PDF"), page: { type: "integer", minimum: 1 }, table: { type: "integer", minimum: 1, description: "Table number, as in an earlier answer" } },
          required: ["path"],
          additionalProperties: false,
        },
        risk: "read",
      },
    ];
  }

  protected async run(_name: string, file: string, rel: string, a: Record<string, unknown>, ctx: CallContext): Promise<ToolOutput> {
    if (!/\.pdf$/i.test(rel)) return fail("tables.extract reads PDF files");
    const t = await this.formats.tables(file, ctx.signal);
    const numbered = t.tables.map((x, i) => ({ ...x, n: i + 1 }));
    const page = Number(a.page) || undefined;
    const want = numbered.filter((x) => (!page || x.page === page) && (!a.table || x.n === Number(a.table)));
    const scanNote = t.scanned.length ? `\n${t.scanned.length} scanned page${t.scanned.length === 1 ? "" : "s"} (${t.scanned.slice(0, 20).join(", ")}${t.scanned.length > 20 ? ", …" : ""}) without a text layer: tables there are not read.` : "";
    if (!want.length) return ok(`No ruled tables found in ${rel}${page ? ` on page ${page}` : ""} (${t.read} of ${t.pages} pages read).${scanNote}`);
    const name = rel.split("/").pop() ?? rel;
    const parts = want.map((x) => `# Table ${x.n}, page ${x.page} (${x.rows.length} rows x ${x.rows[0]?.length ?? 0} columns)${x.truncated ? ", cut" : ""}\n${csvTable(x.rows)}`);
    const refs = want.slice(0, 20).map((x) => ({ path: rel, page: x.page, box: x.box, label: `${name}, p. ${x.page}, table ${x.n}` }));
    return ok(cut(`${want.length} table${want.length === 1 ? "" : "s"} in ${rel}${scanNote}\n\n${parts.join("\n\n")}`), refs);
  }
}

