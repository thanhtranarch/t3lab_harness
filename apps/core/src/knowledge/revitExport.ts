/**
 * Revit model export to knowledge (roadmap v2). Reads the open Revit model through the external
 * T3Lab Revit MCP add-in (its read tools: get_revit_context, list_datums, query_elements,
 * list_sheets, list_views) and writes one Markdown file into the project folder: document facts,
 * levels, grids, element counts per category, the main categories with their identifying
 * parameters, sheets and views. A knowledge base then indexes it like any other file, so agents
 * find model facts with knowledge_search even when Revit is closed. It only reads the model.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resultJson, type HostClient } from "../hosts/client.js";

type Row = Record<string, unknown>;

/** Calls one read tool of the add-in and returns its JSON answer. */
export type RevitReader = (tool: string, args: Row) => Promise<Row>;

/** The reader over the TCP client. */
export function revitReader(client: Pick<HostClient, "callTool">): RevitReader {
  return async (tool, args) => resultJson<Row>(await client.callTool(tool, args, { agent: "T3Lab Harness (export)" }));
}

/** Categories that matter most in BIM questions come first; the rest follow by count. */
const PRIORITY = ["Rooms", "Doors", "Windows", "Walls", "Floors", "Ceilings", "Roofs", "Stairs", "Railings", "Columns", "Structural Columns", "Structural Framing", "Structural Foundations", "Curtain Panels", "Plumbing Fixtures", "Mechanical Equipment", "Electrical Equipment", "Lighting Fixtures", "Ducts", "Pipes", "Furniture", "Generic Models"];
const PARAMETERS = ["Mark", "Name", "Number", "Area", "Fire Rating", "Comments"];
/** The add-in's page size limit for query_elements, list_sheets and list_views. */
const PAGE = 200;

export interface RevitExportOptions {
  /** A document title or path open in Revit (the add-in's revit_document); the active one when left out. */
  document?: string;
  /** Most categories with an element table. */
  maxCategories?: number;
  /** Most rows per category table. */
  maxRows?: number;
  now?: () => Date;
}

export interface RevitExport {
  title: string;
  markdown: string;
  categories: number;
  elements: number;
  truncated: boolean;
}

const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/\|/g, "/").replace(/\s+/g, " ").trim();

/** An element row with its `values` (parameters asked for) as columns. */
const flat = (r: Row): Row => {
  const { values, ...rest } = r;
  return { ...rest, ...(values && typeof values === "object" ? (values as Row) : {}) };
};

function mdTable(rows: Row[], columns?: string[]): string {
  const all = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r).filter((k) => r[k] === null || typeof r[k] !== "object")))];
  const cols = all.filter((c) => rows.some((r) => cell(r[c]) !== ""));
  if (!rows.length || !cols.length) return "_None._\n";
  return [`| ${cols.join(" | ")} |`, `| ${cols.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${cols.map((c) => cell(r[c])).join(" | ")} |`)].join("\n") + "\n";
}

const list = (v: unknown): Row[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Row[]) : []);

/** Every page of a listing tool (offset / limit, rows under `key`), up to `max` rows. */
async function pages(read: RevitReader, tool: string, key: string, args: Row, max: number): Promise<{ rows: Row[]; total: number }> {
  const rows: Row[] = [];
  let total = 0;
  for (let offset = 0; offset < max; offset += PAGE) {
    const r = await read(tool, { ...args, offset, limit: Math.min(PAGE, max - offset) });
    const got = list(r[key]);
    total = Number(r.total ?? total) || rows.length + got.length;
    rows.push(...got);
    if (got.length < PAGE || r.next_offset === undefined) break;
  }
  return { rows, total: Math.max(total, rows.length) };
}

export async function exportRevitModel(read: RevitReader, o: RevitExportOptions = {}): Promise<RevitExport> {
  const maxCategories = o.maxCategories ?? 25;
  const maxRows = o.maxRows ?? 1000;
  const doc: Row = o.document ? { revit_document: o.document } : {};

  const context = await read("get_revit_context", {});
  const docs = list(context.documents ?? context.open_documents ?? context.models);
  const active = docs.find((d) => d.active === true) ?? docs[0];
  const title = cell(o.document ?? context.document ?? context.active_document ?? active?.title ?? active?.name) || "Revit model";
  const datums = await read("list_datums", doc).catch(() => ({}) as Row);
  const counted = await read("query_elements", { ...doc, group_by: "category", limit: 500 });
  const cats = list(counted.groups).map((g) => ({ name: cell(g.key), count: Number(g.count) || 0 })).filter((c) => c.count > 0 && c.name && c.name !== "(none)");
  const order = [...cats].sort((a, b) => {
    const pa = PRIORITY.indexOf(a.name);
    const pb = PRIORITY.indexOf(b.name);
    return (pa < 0 ? 999 : pa) - (pb < 0 ? 999 : pb) || b.count - a.count;
  }).slice(0, maxCategories);

  let elements = 0;
  let truncated = cats.length > order.length;
  const sections: string[] = [];
  for (const c of order) {
    const { rows, total } = await pages(read, "query_elements", "elements", { ...doc, categories: [c.name], detail: "summary", fields: PARAMETERS }, maxRows);
    elements += rows.length;
    const shown = Math.max(total, c.count);
    if (shown > rows.length) truncated = true;
    sections.push(`### ${c.name} (${c.count})\n\n${mdTable(rows.map(flat), ["id", "family", "type", "level", ...PARAMETERS])}${shown > rows.length ? `\n_First ${rows.length} of ${shown} shown._\n` : ""}`);
  }
  const sheets = await pages(read, "list_sheets", "sheets", doc, 2000).catch(() => ({ rows: [] as Row[], total: 0 }));
  const views = await pages(read, "list_views", "views", doc, 2000).catch(() => ({ rows: [] as Row[], total: 0 }));

  const facts = Object.entries(context).filter(([, v]) => v === null || typeof v !== "object");
  const when = (o.now?.() ?? new Date()).toISOString().slice(0, 16).replace("T", " ");
  const markdown = [
    `# Revit model: ${title}`,
    "",
    `Exported by T3Lab Harness on ${when} (UTC) from the open Revit model, through the T3Lab Revit MCP add-in. Element ids are Revit ElementIds of this model; lengths are mm.`,
    "",
    "## Document",
    "",
    ...facts.map(([k, v]) => `- ${k}: ${cell(v)}`),
    ...(docs.length ? ["", "Open models:", "", mdTable(docs)] : [""]),
    "## Levels",
    "",
    mdTable(list(datums.levels), ["id", "name", "elevation_mm"]),
    "## Grids",
    "",
    mdTable(list(datums.grids), ["id", "name"]),
    "## Element counts by category",
    "",
    mdTable(cats.map((c) => ({ category: c.name, count: c.count })), ["category", "count"]),
    "## Elements",
    "",
    ...sections,
    "## Sheets",
    "",
    mdTable(sheets.rows),
    "## Views",
    "",
    mdTable(views.rows),
  ].join("\n");
  return { title, markdown, categories: order.length, elements, truncated };
}

/** Where the export goes in the project folder (relative, forward slashes). */
export function revitExportPath(title: string): string {
  const safe = title.replace(/\.rvt$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_").trim().slice(0, 120) || "model";
  return `T3Lab/Revit export/${safe}.md`;
}

export function writeRevitExport(rootFolder: string, rel: string, markdown: string): void {
  const file = join(rootFolder, ...rel.split("/"));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, markdown, "utf8");
}
