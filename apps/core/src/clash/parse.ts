import { CLASH_STATUSES, unguardCsvText, type Clash, type ClashElement, type ClashFormat, type ClashStatus, type ClashTestSummary } from "@t3lab/protocol";
import { allText, child, children, descendants, parseXml, type XmlNode } from "./xml.js";

export interface ParsedReport {
  format: ClashFormat;
  units?: string;
  tests: ClashTestSummary[];
  clashes: Clash[];
  warnings: string[];
}

/** An IFC GlobalId: 22 characters of IFC's base64 alphabet. */
export const isIfcGuid = (s: string) => /^[0-9A-Za-z_$]{22}$/.test(s);

const MAX_CLASHES = 50_000;

export function clashStatus(s: string | undefined): ClashStatus {
  const v = (s ?? "").trim().toLowerCase();
  if ((CLASH_STATUSES as readonly string[]).includes(v)) return v as ClashStatus;
  if (v === "open" || v === "") return "new";
  if (v === "closed" || v === "fixed" || v === "done") return "resolved";
  return "active";
}

const num = (s: string | undefined) => {
  if (s === undefined) return undefined;
  const n = Number(String(s).trim().replace(/\s*(m|mm|ft|in|cm)$/i, "").replace(",", "."));
  return s.trim() !== "" && Number.isFinite(n) ? n : undefined;
};

/** "x:12.30, y:4.50, z:3.10" or "12.3 4.5 3.1" → [x, y, z]. */
export function parsePoint(s: string | undefined): [number, number, number] | undefined {
  const m = (s ?? "").match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi);
  if (!m || m.length < 3) return undefined;
  const p = m.slice(0, 3).map(Number) as [number, number, number];
  return p.every(Number.isFinite) ? p : undefined;
}

/** "C-3 : Level 1" → grid "C-3", level "Level 1" (Navisworks writes the nearest grid intersection and level). */
export function splitGrid(s: string | undefined): { grid?: string; level?: string } {
  const t = (s ?? "").trim();
  if (!t) return {};
  const at = t.lastIndexOf(" : ");
  if (at < 0) return { grid: t };
  const grid = t.slice(0, at).trim();
  const level = t.slice(at + 3).trim();
  return { ...(grid ? { grid } : {}), ...(level ? { level } : {}) };
}

/** Puts an id in the right field: an IFC GlobalId, or a Revit ElementId (a whole number). */
function addId(el: ClashElement, raw: string | undefined, hint: "guid" | "id" | "auto" = "auto"): void {
  const v = (raw ?? "").trim().replace(/^element id\s*:\s*/i, "");
  if (!v) return;
  if (hint !== "id" && isIfcGuid(v)) el.guid ??= v;
  else if (hint !== "guid" && /^\d{1,12}$/.test(v)) el.elementId ??= Number(v);
}

const GUID_NAMES = /^(ifc ?guid|globalid|ifc globalid|guid|ifcguid)$/i;
const ELEMENT_ID_NAMES = /^(element ?id|id|revit element ?id)$/i;

// ---------------------------------------------------------------------------------------------
// Navisworks XML. Element names follow the "nw-exchange" clash report: exchange > batchtest >
// clashtests > clashtest (name, test_type, tolerance) > clashresults > clashresult (name, guid,
// status, distance) with resultstatus, clashpoint/pos3f (x, y, z), gridlocation,
// createddate/date, and clashobjects/clashobject with objectattribute (name, value), layer,
// pathlink/node and smarttags/smarttag (name, value).
// ---------------------------------------------------------------------------------------------

function xmlElement(o: XmlNode): ClashElement {
  const el: ClashElement = {};
  for (const a of descendants(o, "objectattribute")) {
    const name = allText(child(a, "name"));
    const value = allText(child(a, "value"));
    if (GUID_NAMES.test(name)) addId(el, value, "guid");
    else if (ELEMENT_ID_NAMES.test(name)) addId(el, value, "id");
  }
  const layer = allText(child(o, "layer"));
  if (layer) el.layer = layer;
  const path = descendants(o, "pathlink").flatMap((p) => children(p, "node").map(allText)).filter(Boolean);
  if (path.length) {
    el.path = path;
    el.file = path[0]!;
  }
  for (const t of descendants(o, "smarttag")) {
    const name = allText(child(t, "name")).toLowerCase();
    const value = allText(child(t, "value"));
    if (!value) continue;
    if (name === "item name") el.name ??= value;
    else if (name === "item type") el.type ??= value;
    else if (name === "item layer") el.layer ??= value;
    else if (GUID_NAMES.test(name) || name === "item guid" || name === "element guid" || name === "ifc globalid") addId(el, value, "guid");
    else if (name === "element id" || name === "item id" || name === "element element id") addId(el, value, "id");
  }
  return el;
}

function xmlDate(n: XmlNode | undefined): string | undefined {
  const d = child(n, "date");
  if (!d) return undefined;
  const p = (k: string, w = 2) => String(Number(d.attrs[k] ?? 0)).padStart(w, "0");
  if (!d.attrs.year) return undefined;
  return `${p("year", 4)}-${p("month")}-${p("day")}T${p("hour")}:${p("minute")}:${p("second")}`;
}

interface TestState {
  name: string;
  node: XmlNode;
  count: number;
  capped: boolean;
}

export function parseNavisworksXml(text: string): ParsedReport {
  const warnings: string[] = [];
  const clashes: Clash[] = [];
  // Tests in document order. Each clashresult is turned into a Clash when its end tag is read and
  // taken out of the tree, so a report with tens of thousands of clashes never sits in memory as one tree.
  const tests = new Map<XmlNode, TestState>();
  const convert = (r: XmlNode, t: TestState) => {
    t.count++;
    if (clashes.length >= MAX_CLASHES) {
      if (!t.capped) warnings.push(`Only the first ${MAX_CLASHES} clashes were read.`);
      t.capped = true;
      return;
    }
    const name = t.name;
    const objs = descendants(r, "clashobject");
    if (objs.length < 2) warnings.push(`${name} / ${r.attrs.name ?? "?"}: ${objs.length} clash object(s) instead of 2.`);
    const pos = descendants(child(r, "clashpoint") ?? r, "pos3f")[0];
    const point = pos ? ([num(pos.attrs.x), num(pos.attrs.y), num(pos.attrs.z)] as const) : undefined;
    const clashName = r.attrs.name || `Clash${clashes.length + 1}`;
    const distance = num(r.attrs.distance);
    const description = allText(child(r, "description"));
    const found = xmlDate(child(r, "createddate"));
    clashes.push({
      id: `${name}/${clashName}`,
      test: name,
      name: clashName,
      ...(r.attrs.guid ? { guid: r.attrs.guid } : {}),
      status: clashStatus(r.attrs.status ?? allText(child(r, "resultstatus"))),
      ...(distance !== undefined ? { distance } : {}),
      ...(description ? { description } : {}),
      ...splitGrid(allText(child(r, "gridlocation"))),
      ...(point && point.every((v) => v !== undefined) ? { point: point as unknown as [number, number, number] } : {}),
      ...(found ? { found } : {}),
      a: objs[0] ? xmlElement(objs[0]) : {},
      b: objs[1] ? xmlElement(objs[1]) : {},
    });
  };
  const doc = parseXml(text, false, {
    open(node) {
      if (node.name === "clashtest") tests.set(node, { name: node.attrs.name || `Test ${tests.size + 1}`, node, count: 0, capped: false });
    },
    close(node, ancestors) {
      if (node.name !== "clashresult") return false;
      for (let k = ancestors.length - 1; k >= 0; k--) {
        const t = tests.get(ancestors[k]!);
        if (t) {
          convert(node, t);
          return true;
        }
      }
      return false;
    },
  });
  const exchange = child(doc, "exchange");
  if (!exchange) throw new Error("This is not a Navisworks clash report: there is no <exchange> element.");
  // Results whose end tag was missing are still in the tree: read them now.
  for (const t of tests.values()) for (const r of descendants(t.node, "clashresult")) convert(r, t);
  const units = exchange.attrs.units ?? child(exchange, "batchtest")?.attrs.units;
  const summaries: ClashTestSummary[] = [...tests.values()].map((t) => {
    const tol = num(t.node.attrs.tolerance);
    return { name: t.name, count: t.count, ...(t.node.attrs.test_type ? { type: t.node.attrs.test_type } : {}), ...(tol !== undefined ? { tolerance: tol } : {}) };
  });
  if (!summaries.length) warnings.push("The report has no clash tests.");
  return { format: "navisworks-xml", ...(units ? { units } : {}), tests: summaries, clashes, warnings };
}

// ---------------------------------------------------------------------------------------------
// Tables: the Navisworks HTML (tabular) report and generic CSV share the column mapping.
// ---------------------------------------------------------------------------------------------

type Field = "test" | "name" | "guid" | "status" | "distance" | "grid" | "level" | "gridlevel" | "description" | "found" | "point" | "x" | "y" | "z";
type ElField = "guid" | "elementId" | "id" | "layer" | "name" | "type" | "file";

const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

const CLASH_FIELDS: Record<string, Field> = {
  test: "test", testname: "test", clashtest: "test",
  clash: "name", clashname: "name", clashid: "name", name: "name", id: "name",
  clashguid: "guid", resultguid: "guid",
  status: "status", clashstatus: "status",
  distance: "distance", dist: "distance", penetration: "distance",
  grid: "grid", gridlocation: "gridlevel", gridline: "grid", gridintersection: "grid",
  level: "level", storey: "level",
  description: "description", comment: "description",
  datefound: "found", found: "found", created: "found", date: "found",
  clashpoint: "point", point: "point", location: "point",
  x: "x", y: "y", z: "z", pointx: "x", pointy: "y", pointz: "z",
};

const EL_FIELDS: Record<string, ElField> = {
  guid: "guid", ifcguid: "guid", globalid: "guid", ifcglobalid: "guid",
  elementid: "elementId", revitid: "elementId", revitelementid: "elementId",
  id: "id", itemid: "id",
  layer: "layer", itemlayer: "layer", discipline: "file",
  name: "name", itemname: "name", element: "name",
  type: "type", itemtype: "type", category: "type",
  file: "file", model: "file", source: "file", sourcefile: "file",
};

/** Header text → what the column holds, with "a" / "b" for element columns. */
export function columnFor(header: string): { field: Field } | { side: "a" | "b"; el: ElField } | { el: ElField } | undefined {
  const k = key(header);
  const side = /^(a|item1|element1|elementa|object1|obj1|itema|1)(.+)$/.exec(k) ?? /^(b|item2|element2|elementb|object2|obj2|itemb|2)(.+)$/.exec(k);
  if (side) {
    const s: "a" | "b" = /^(a|item1|element1|elementa|object1|obj1|itema|1)$/.test(side[1]!) ? "a" : "b";
    const el = EL_FIELDS[side[2]!];
    if (el) return { side: s, el };
  }
  const suffix = /^(.+?)(1|2)$/.exec(k);
  if (suffix && EL_FIELDS[suffix[1]!]) return { side: suffix[2] === "1" ? "a" : "b", el: EL_FIELDS[suffix[1]!]! };
  if (CLASH_FIELDS[k]) return { field: CLASH_FIELDS[k]! };
  if (EL_FIELDS[k]) return { el: EL_FIELDS[k]! };
  return undefined;
}

function rowsToClashes(headers: string[], rows: string[][], defaultTest: string, warnings: string[]): Clash[] {
  const cols = headers.map(columnFor);
  // Unsided element columns (the HTML report repeats "Item ID", "Layer"… for item 1, then item 2).
  const seen = new Map<ElField, number>();
  const sided = cols.map((c) => {
    if (!c || !("el" in c) || "side" in c) return c;
    const n = seen.get(c.el) ?? 0;
    seen.set(c.el, n + 1);
    return { side: n === 0 ? ("a" as const) : ("b" as const), el: c.el };
  });
  if (!sided.some((c) => c && "field" in c && c.field === "name")) throw new Error("No clash name or id column was found. Expected a header like \"Clash\", \"Clash Name\" or \"Clash ID\".");
  const out: Clash[] = [];
  const ids = new Set<string>();
  for (const [ri, row] of rows.entries()) {
    if (out.length >= MAX_CLASHES) {
      warnings.push(`Only the first ${MAX_CLASHES} clashes were read.`);
      break;
    }
    if (row.every((v) => !v.trim())) continue;
    const f: Partial<Record<Field, string>> = {};
    const el: Record<"a" | "b", ClashElement> = { a: {}, b: {} };
    sided.forEach((c, i) => {
      const v = (row[i] ?? "").trim();
      if (!c || !v) return;
      if ("field" in c) f[c.field] ??= v;
      else if ("side" in c) {
        const e = el[c.side];
        if (c.el === "guid") addId(e, v, "guid");
        else if (c.el === "elementId") addId(e, v, "id");
        else if (c.el === "id") addId(e, v, "auto");
        else e[c.el] ??= v;
      }
    });
    if (!f.name) {
      warnings.push(`Row ${ri + 2}: no clash name, skipped.`);
      continue;
    }
    const test = f.test || defaultTest;
    let id = `${test}/${f.name}`;
    for (let n = 2; ids.has(id); n++) id = `${test}/${f.name} (${n})`;
    ids.add(id);
    const gl = f.gridlevel ? splitGrid(f.gridlevel) : {};
    const point = f.point ? parsePoint(f.point) : f.x && f.y && f.z ? parsePoint(`${f.x} ${f.y} ${f.z}`) : undefined;
    const distance = num(f.distance);
    out.push({
      id, test, name: f.name,
      ...(f.guid ? { guid: f.guid } : {}),
      status: clashStatus(f.status),
      ...(distance !== undefined ? { distance } : {}),
      ...(f.description ? { description: f.description } : {}),
      ...(f.grid ?? gl.grid ? { grid: (f.grid ?? gl.grid)! } : {}),
      ...(f.level ?? gl.level ? { level: (f.level ?? gl.level)! } : {}),
      ...(point ? { point } : {}),
      ...(f.found ? { found: f.found } : {}),
      a: el.a,
      b: el.b,
    });
  }
  return out;
}

function summarize(clashes: Clash[]): ClashTestSummary[] {
  const m = new Map<string, number>();
  for (const c of clashes) m.set(c.test, (m.get(c.test) ?? 0) + 1);
  return [...m].map(([name, count]) => ({ name, count }));
}

/** RFC 4180 CSV, with `;` or tab as the delimiter when the header uses them (Excel in many locales). */
export function parseCsvRows(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const delim = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function parseClashCsv(text: string, defaultTest = "Imported"): ParsedReport {
  const rows = parseCsvRows(unguardCsvText(text));
  const [headers, ...body] = rows;
  if (!headers?.length) throw new Error("The CSV file is empty.");
  const warnings: string[] = [];
  const clashes = rowsToClashes(headers, body, defaultTest, warnings);
  return { format: "csv", tests: summarize(clashes), clashes, warnings };
}

/**
 * The Navisworks HTML (tabular) report: one table per test with a header row such as
 * "Clash Name | Status | Distance | Grid Location | Description | Date Found | Clash Point |
 * Item ID | Layer | Item Name | Item Type | Item ID | Layer | Item Name | Item Type".
 * The test name is the nearest heading (or element with a "test" class) above the table.
 * Best effort: the HTML layout depends on the report template and Navisworks version.
 */
export function parseNavisworksHtml(text: string): ParsedReport {
  const doc = parseXml(text, true);
  const warnings: string[] = [];
  const clashes: Clash[] = [];
  const title = allText(descendants(doc, "title")[0]) || "Imported";
  // Walk in document order and remember the last heading before each table.
  let heading = "";
  const visit = (n: XmlNode) => {
    for (const c of n.children) {
      if (/^h[1-4]$/.test(c.name) || /test/i.test(c.attrs.class ?? "")) {
        const t = allText(c);
        if (t && t.length < 200 && c.name !== "table") heading = t.replace(/^(clash )?test:\s*/i, "");
      }
      if (c.name === "table") {
        const tn = [...descendants(c, "td"), ...descendants(c, "th")].find((x) => /testname/i.test(x.attrs.class ?? ""));
        if (tn && allText(tn)) heading = allText(tn);
        const rows = descendants(c, "tr").map((tr) => tr.children.filter((x) => x.name === "td" || x.name === "th"));
        const hi = rows.findIndex((r) => {
          const ks = r.map((x) => key(allText(x)));
          return ks.some((k) => k === "clashname" || k === "clash" || k === "name") && ks.some((k) => k === "status" || k === "distance");
        });
        if (hi >= 0) {
          // Expand colspan so cells line up with headers.
          const expand = (r: XmlNode[]) => r.flatMap((x) => Array.from({ length: Math.max(1, Number(x.attrs.colspan ?? 1) || 1) }, () => allText(x)));
          const headers = expand(rows[hi]!);
          const body = rows.slice(hi + 1).map(expand).filter((r) => r.length >= 2);
          try {
            clashes.push(...rowsToClashes(headers, body, heading || title, warnings));
          } catch (err) {
            warnings.push(err instanceof Error ? err.message : String(err));
          }
        }
        continue;
      }
      visit(c);
    }
  };
  visit(doc);
  if (!clashes.length) throw new Error("No clash table was found in this HTML file. Export the Navisworks report as \"HTML (Tabular)\" or XML.");
  return { format: "navisworks-html", tests: summarize(clashes), clashes, warnings };
}

/** Picks the parser by extension, then by content. */
export function parseClashReport(path: string, text: string): ParsedReport {
  const ext = path.toLowerCase().replace(/^.*(\.[a-z0-9]+)$/, "$1");
  const head = text.slice(0, 2000).toLowerCase();
  if (ext === ".csv") return parseClashCsv(text);
  if (ext === ".xml" || (head.includes("<exchange") && !head.includes("<html"))) return parseNavisworksXml(text);
  if (ext === ".html" || ext === ".htm" || head.includes("<html")) return parseNavisworksHtml(text);
  throw new Error("Unknown report type. Use a Navisworks XML or HTML (Tabular) report, or a CSV file.");
}
