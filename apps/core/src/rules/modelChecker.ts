/**
 * Autodesk Model Checker check sets → T3Lab rules (card BK16, roadmap T.8). Best effort, import only.
 *
 * The user picks an XML check set they own (made with the Model Checker Configurator). We convert
 * what our engine can run into `t3lab.rules/1` rules with `source.kind: "imported"` and the file's
 * hash, and report every check as mapped, mapped with a difference (and what), or not mapped (and
 * why). We ship no Autodesk check set.
 *
 * The XML shape (MCSettings > Heading > Section > Check > Filter, with Filter attributes Operator,
 * Category, Property, Condition, Value) is NOT a documented standard. This importer was written from
 * general knowledge of that shape and tested only on T3Lab's own synthetic sample, not on a real
 * check set from the owner (QBK6 is open). A different shape gives "no checks found", never a pass.
 */
import { createHash } from "node:crypto";
import { RULES_SCHEMA, type Rule, type RulePack } from "@t3lab/protocol";

/* ── A small XML reader: elements and attributes only (check sets carry everything in attributes). ── */

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e.toLowerCase()] ?? m));

/** Parses XML into elements with attributes. Text, comments, CDATA, processing instructions and DOCTYPE are skipped. Throws on broken nesting. */
export function parseXml(text: string): XmlNode {
  const root: XmlNode = { name: "#root", attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let m: RegExpExecArray | null;
  let nodes = 0;
  while ((m = re.exec(text))) {
    if (m[1]) {
      const top = stack.pop();
      if (!top || top.name !== m[1] || !stack.length) throw new Error(`XML: </${m[1]}> does not close <${top?.name ?? "?"}>`);
      continue;
    }
    if (!m[2]) continue;
    if (++nodes > 200_000) throw new Error("XML: more than 200000 elements");
    const attrs: Record<string, string> = {};
    for (const a of m[3]!.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = decode(a[2] ?? a[3] ?? "");
    const node: XmlNode = { name: m[2], attrs, children: [] };
    stack[stack.length - 1]!.children.push(node);
    if (!m[4]) stack.push(node);
  }
  if (stack.length !== 1) throw new Error(`XML: <${stack[stack.length - 1]!.name}> is not closed`);
  return root;
}

const local = (n: string) => n.split(":").pop()!;
const attr = (n: XmlNode, k: string): string | undefined => {
  const hit = Object.keys(n.attrs).find((a) => a.toLowerCase() === k.toLowerCase());
  return hit === undefined ? undefined : n.attrs[hit];
};
const yes = (v: string | undefined, dflt: boolean) => (v === undefined ? dflt : /^true$/i.test(v));

/* ── The check set ── */

export interface McFilter {
  operator: string;
  category: string;
  property: string;
  condition: string;
  value: string;
}

export interface McCheck {
  id: string;
  name: string;
  description: string;
  failureMessage: string;
  resultCondition: string;
  required: boolean;
  checked: boolean;
  heading: string;
  section: string;
  filters: McFilter[];
}

export interface McCheckSet {
  name: string;
  description?: string;
  checks: McCheck[];
}

/** The checks of a Model Checker XML (Heading > Section > Check > Filter). */
export function readCheckSet(text: string): McCheckSet {
  const root = parseXml(text);
  const top = root.children.find((c) => local(c.name) === "MCSettings");
  if (!top) throw new Error(`Not a Model Checker check set: the root element is <${root.children[0]?.name ?? "none"}>, expected <MCSettings>`);
  const checks: McCheck[] = [];
  for (const h of top.children.filter((c) => local(c.name) === "Heading")) {
    for (const s of h.children.filter((c) => local(c.name) === "Section")) {
      for (const c of s.children.filter((x) => local(x.name) === "Check")) {
        checks.push({
          id: attr(c, "ID") ?? "",
          name: attr(c, "CheckName") ?? attr(c, "Name") ?? "",
          description: attr(c, "Description") ?? "",
          failureMessage: attr(c, "FailureMessage") ?? "",
          resultCondition: attr(c, "ResultCondition") ?? "",
          required: yes(attr(c, "IsRequired"), false),
          checked: yes(attr(c, "IsChecked"), true),
          heading: attr(h, "HeadingText") ?? attr(h, "Name") ?? "",
          section: attr(s, "SectionName") ?? attr(s, "Title") ?? "",
          filters: c.children.filter((f) => local(f.name) === "Filter").map((f) => ({
            operator: attr(f, "Operator") ?? "And",
            category: attr(f, "Category") ?? "",
            property: attr(f, "Property") ?? "",
            condition: attr(f, "Condition") ?? "",
            value: attr(f, "Value") ?? "",
          })),
        });
      }
    }
  }
  return { name: attr(top, "Name") ?? "Model Checker check set", ...(attr(top, "Description") ? { description: attr(top, "Description")! } : {}), checks };
}

/* ── Mapping to rules ── */

/** Revit built-in category ids → the names query_elements takes. Our own table; unknown ids are kept as written. */
export const OST_NAMES: Readonly<Record<string, string>> = {
  OST_Walls: "Walls", OST_Doors: "Doors", OST_Windows: "Windows", OST_Floors: "Floors", OST_Roofs: "Roofs", OST_Ceilings: "Ceilings",
  OST_Rooms: "Rooms", OST_Areas: "Areas", OST_Stairs: "Stairs", OST_Railings: "Railings", OST_Furniture: "Furniture", OST_GenericModel: "Generic Models",
  OST_StructuralColumns: "Structural Columns", OST_StructuralFraming: "Structural Framing", OST_StructuralFoundation: "Structural Foundations", OST_Columns: "Columns",
  OST_PlumbingFixtures: "Plumbing Fixtures", OST_MechanicalEquipment: "Mechanical Equipment", OST_DuctCurves: "Ducts", OST_PipeCurves: "Pipes",
  OST_LightingFixtures: "Lighting Fixtures", OST_ElectricalEquipment: "Electrical Equipment", OST_Sheets: "Sheets", OST_Views: "Views", OST_Levels: "Levels", OST_Grids: "Grids",
};

export type McMapState = "mapped" | "difference" | "unmapped";

export interface McReportRow {
  check: string;
  heading: string;
  section: string;
  state: McMapState;
  ruleId?: string;
  note?: string;
}

export interface McImport {
  pack: RulePack;
  report: McReportRow[];
  counts: Record<McMapState, number>;
  sha256: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The `where` of a count_where rule for one parameter condition, or why there is none. */
function whereOf(f: McFilter): { where?: Extract<Rule["test"], { op: "count_where" }>["where"]; why?: string } {
  const field = `values.${f.property}`;
  const v = f.value;
  const num = Number(v);
  switch (f.condition.replace(/\s+/g, "").toLowerCase()) {
    case "equal": case "equals": return { where: { field, is: "eq", value: v } };
    case "notequal": case "doesnotequal": return { where: { field, is: "ne", value: v } };
    case "greaterthan": return Number.isFinite(num) && v.trim() ? { where: { field, is: "gt", value: num } } : { why: `"${v}" is not a number` };
    case "lessthan": return Number.isFinite(num) && v.trim() ? { where: { field, is: "lt", value: num } } : { why: `"${v}" is not a number` };
    case "contains": return { where: { field, is: "regex", value: esc(v) } };
    case "doesnotcontain": return { where: { field, is: "regex", value: `^(?![\\s\\S]*${esc(v)})` } };
    case "beginswith": return { where: { field, is: "regex", value: `^${esc(v)}` } };
    case "endswith": return { where: { field, is: "regex", value: `${esc(v)}$` } };
    case "wildcard": return { where: { field, is: "regex", value: `^${v.split("*").map((p) => p.split("?").map(esc).join(".")).join(".*")}$` } };
    case "hasvalue": case "defined": return { where: { field, is: "filled" } };
    case "hasnovalue": case "undefined": return { where: { field, is: "empty" } };
    default: return { why: `the condition "${f.condition}" has no rule form` };
  }
}

/** The check's test, or why it has none. */
function testOf(c: McCheck): { reads?: string; test?: Rule["test"]; note?: string; why?: string } {
  const cats = c.filters.filter((f) => /^category$/i.test(f.category));
  const included = cats.filter((f) => /^included$/i.test(f.condition) && !/^false$/i.test(f.value));
  const others = c.filters.filter((f) => !/^category$/i.test(f.category));
  if (!included.length) return { why: "no category is included: the importer needs at least one category filter" };
  if (cats.length !== included.length) return { why: "a category is excluded: exclusions have no rule form" };
  if (c.filters.some((f) => /^or$/i.test(f.operator))) return { why: "it combines filters with Or" };
  const names = included.map((f) => OST_NAMES[f.property] ?? f.property);
  const unknown = included.filter((f) => !OST_NAMES[f.property]).map((f) => f.property);
  const reads = `elements.${names.join(",")}`;
  const note = unknown.length ? `categories kept as written (${unknown.join(", ")}); check that the add-in reads them` : undefined;
  const params = others.filter((f) => /^parameter$/i.test(f.category));
  const unsupported = others.filter((f) => !/^parameter$/i.test(f.category));
  if (unsupported.length) return { why: `filters on ${[...new Set(unsupported.map((f) => f.category || "?"))].join(", ")} have no rule form` };
  if (params.length > 1) return { why: "more than one parameter condition: a rule tests one" };
  const rc = c.resultCondition.replace(/\s+/g, "").toLowerCase();
  if (rc === "failnoelements") {
    if (params.length) return { why: "\"fail when nothing matches\" with a parameter condition has no rule form" };
    return { reads, test: { op: "gte", fail: 1 }, ...(note ? { note } : {}) };
  }
  if (rc !== "failmatchingelements") return { why: rc.startsWith("count") ? "a count or list check has no pass or fail" : `the result condition "${c.resultCondition}" has no rule form` };
  if (!params.length) return { reads, test: { op: "lte", fail: 0 }, note: [note, "fails when any element of the category exists"].filter(Boolean).join("; ") };
  const w = whereOf(params[0]!);
  if (!w.where) return { why: w.why! };
  return { reads, test: { op: "count_where", where: w.where, fail: 0, unit: "count" }, ...(note ? { note } : {}) };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Converts a check set. `file` names it in the rules' source; the pack id is mc-<file name>. */
export function importCheckSet(text: string, file: string): McImport {
  const set = readCheckSet(text);
  const sha256 = createHash("sha256").update(text).digest("hex");
  const stem = file.replace(/\\/g, "/").split("/").pop()!.replace(/\.xml$/i, "");
  const pack = `mc-${slug(stem).slice(0, 55) || "checks"}`;
  const rules: Rule[] = [];
  const report: McReportRow[] = [];
  set.checks.forEach((c, i) => {
    const name = c.name || `Check ${i + 1}`;
    const row = { check: name, heading: c.heading, section: c.section };
    const t = testOf(c);
    if (!t.test) {
      report.push({ ...row, state: "unmapped", note: t.why! });
      return;
    }
    const id = `MC-${String(i + 1).padStart(3, "0")}`;
    rules.push({
      id,
      title: name.slice(0, 200),
      host: "revit",
      reads: t.reads!,
      test: t.test,
      severity: c.required ? "major" : "minor",
      ...(c.description || c.failureMessage ? { why: (c.description || c.failureMessage).slice(0, 1000) } : {}),
      ...(c.failureMessage ? { fix: c.failureMessage.slice(0, 1000) } : {}),
      source: { kind: "imported", ref: `${file}: ${[c.heading, c.section, name].filter(Boolean).join(" / ")}`.slice(0, 300), hash: `sha256:${sha256}` },
      enabled: c.checked,
    });
    report.push({ ...row, state: t.note ? "difference" : "mapped", ruleId: id, ...(t.note ? { note: t.note } : {}) });
  });
  const counts = { mapped: 0, difference: 0, unmapped: 0 };
  for (const r of report) counts[r.state]++;
  const out = { schema: RULES_SCHEMA, pack, version: "1.0.0", title: `Model Checker: ${set.name}`.slice(0, 200), rules } as RulePack;
  return { pack: out, report, counts, sha256 };
}

/** The import report as text. */
export function importReportText(r: McImport, file: string): string {
  const c = r.counts;
  const lines = [
    `${file} (SHA-256 ${r.sha256.slice(0, 12)}…): ${r.report.length} check(s): ${c.mapped} mapped, ${c.difference} mapped with a difference, ${c.unmapped} not mapped. Rule pack "${r.pack.pack}" with ${r.pack.rules.length} rule(s).`,
    "",
    "| check | heading / section | result | rule | note |",
    "|---|---|---|---|---|",
    ...r.report.map((x) => `| ${x.check.replace(/\|/g, "/")} | ${[x.heading, x.section].filter(Boolean).join(" / ").replace(/\|/g, "/")} | ${x.state === "difference" ? "mapped, differs" : x.state === "unmapped" ? "not mapped" : "mapped"} | ${x.ruleId ?? ""} | ${(x.note ?? "").replace(/\|/g, "/")} |`),
    "",
    "Checks that are not mapped are not run by T3Lab: keep running them in Model Checker. The importer was tested on T3Lab's own sample only.",
  ];
  return lines.join("\n");
}
