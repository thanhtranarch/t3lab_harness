/**
 * Revit model export to knowledge (roadmap v2). Reads the open Revit model through the add-in
 * (the same read methods the revit.* tools use) and writes one Markdown file into the project
 * folder: document facts, levels, grids, element counts per category, the main categories with
 * their identifying parameters, sheets and views. A knowledge base then indexes it like any
 * other file, so agents find model facts with knowledge_search even when Revit is closed.
 * It only reads the model.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HostBridge } from "../bridge/hostBridge.js";

type Row = Record<string, unknown>;
interface Page<T = Row> { items: T[]; total?: number }

/** Categories that matter most in BIM questions come first; the rest follow by count. */
const PRIORITY = ["Rooms", "Doors", "Windows", "Walls", "Floors", "Ceilings", "Roofs", "Stairs", "Railings", "Columns", "Structural Columns", "Structural Framing", "Structural Foundations", "Curtain Panels", "Plumbing Fixtures", "Mechanical Equipment", "Electrical Equipment", "Lighting Fixtures", "Ducts", "Pipes", "Furniture", "Generic Models"];
const PARAMETERS = ["Mark", "Name", "Number", "Area", "Fire Rating", "Comments"];

export interface RevitExportOptions {
  /** A document path, file name or title; the active document when left out. */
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

const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v)).replace(/\|/g, "/").replace(/\s+/g, " ").trim();

function mdTable(rows: Row[], columns: string[]): string {
  const cols = columns.filter((c) => rows.some((r) => cell(r[c]) !== ""));
  if (!rows.length || !cols.length) return "_None._\n";
  return [`| ${cols.join(" | ")} |`, `| ${cols.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${cols.map((c) => cell(r[c])).join(" | ")} |`)].join("\n") + "\n";
}

export async function exportRevitModel(bridge: HostBridge, o: RevitExportOptions = {}): Promise<RevitExport> {
  const maxCategories = o.maxCategories ?? 25;
  const maxRows = o.maxRows ?? 1000;
  const doc = o.document;
  const where = doc ? bridge.locate("Revit", undefined, doc) : undefined;
  const req = <T>(method: string, params: Row = {}) =>
    where ? bridge.request<T>("Revit", method, { ...params, document: where.document!.path || where.document!.title }, where.session.id) : bridge.request<T>("Revit", method, params);

  const info = await req<Row>("document.info");
  const title = cell(info.title) || "Revit model";
  const levels = await req<Page>("levels.list");
  const grids = await req<Page>("grids.list").catch(() => ({ items: [] }) as Page);
  const cats = (await req<Page<{ name: string; count: number }>>("categories.list")).items.filter((c) => c.count > 0);
  const order = [...cats].sort((a, b) => {
    const pa = PRIORITY.indexOf(a.name);
    const pb = PRIORITY.indexOf(b.name);
    return (pa < 0 ? 999 : pa) - (pb < 0 ? 999 : pb) || b.count - a.count;
  }).slice(0, maxCategories);

  let elements = 0;
  let truncated = cats.length > order.length;
  const sections: string[] = [];
  for (const c of order) {
    const rows: Row[] = [];
    let total = 0;
    for (let offset = 0; offset < maxRows; offset += 500) {
      const page = await req<Page<Row & { params?: Row }>>("elements.query", { category: c.name, level: null, parameters: PARAMETERS, offset, limit: Math.min(500, maxRows - offset) });
      total = page.total ?? total;
      rows.push(...page.items.map(({ params, ...rest }) => ({ ...rest, ...(params ?? {}) })));
      if (page.items.length < 500 || (page.total !== undefined && rows.length >= page.total)) break;
    }
    elements += rows.length;
    const cut = Math.max(total, c.count) > rows.length;
    if (cut) truncated = true;
    sections.push(`### ${c.name} (${c.count})\n\n${mdTable(rows, ["id", "family", "type", "level", ...PARAMETERS])}${cut ? `\n_First ${rows.length} of ${Math.max(total, c.count)} shown._\n` : ""}`);
  }
  const sheets = await req<Page>("sheets.list", { offset: 0, limit: 500 }).catch(() => ({ items: [] }) as Page);
  const views = await req<Page>("views.list", { viewType: null, offset: 0, limit: 500 }).catch(() => ({ items: [] }) as Page);

  const when = (o.now?.() ?? new Date()).toISOString().slice(0, 16).replace("T", " ");
  const markdown = [
    `# Revit model: ${title}`,
    "",
    `Exported by T3Lab Harness on ${when} (UTC) from the open Revit model. Element ids are Revit ElementIds of this model.`,
    "",
    "## Document",
    "",
    ...Object.entries(info).map(([k, v]) => `- ${k}: ${cell(v)}`),
    "",
    "## Levels",
    "",
    mdTable(levels.items, ["id", "name", "elevationMm"]),
    "## Grids",
    "",
    mdTable(grids.items, ["id", "name", "kind"]),
    "## Element counts by category",
    "",
    mdTable(cats.map((c) => ({ category: c.name, count: c.count })), ["category", "count"]),
    "## Elements",
    "",
    ...sections,
    "## Sheets",
    "",
    mdTable(sheets.items, ["id", "number", "name", "revision", "issueDate", "drawnBy", "checkedBy", "views"]),
    "## Views",
    "",
    mdTable(views.items, ["id", "name", "viewType", "level", "scale", "sheet"]),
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
