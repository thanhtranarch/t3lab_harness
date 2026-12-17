/**
 * IDS (buildingSMART Information Delivery Specification 1.0), cards BK14 and BK15.
 *
 * The knowledge worker reads an .ids file (ids_read) and checks an IFC file with it (ids_check), with
 * T3Lab's own checker. This file holds the data shapes it returns, and turns a check into check
 * results, so the failures become issues (with the IFC GlobalId, for the BCF export) the same way
 * rule results do.
 */
import { RULES_SCHEMA, type CheckFailure, type CheckResult, type Rule, type RulePack, type RuleSeverity } from "@t3lab/protocol";

/** An IDS value: a simple value, or an xs:restriction. */
export interface IdsValue {
  simple?: string;
  base?: string;
  enumeration?: string[];
  pattern?: string[];
  minInclusive?: string;
  maxInclusive?: string;
  minExclusive?: string;
  maxExclusive?: string;
  length?: string;
  minLength?: string;
  maxLength?: string;
  unsupported?: string[];
}

export type IdsFacetKind = "entity" | "attribute" | "property" | "classification" | "material" | "partOf";

export interface IdsFacet {
  facet: IdsFacetKind | string;
  /** A facet this reader does not know (kept so it is reported, never dropped). */
  unknown?: boolean;
  cardinality?: "required" | "optional" | "prohibited";
  dataType?: string;
  relation?: string;
  instructions?: string;
  name?: IdsValue;
  predefinedType?: IdsValue;
  propertySet?: IdsValue;
  baseName?: IdsValue;
  value?: IdsValue;
  system?: IdsValue;
  entity?: IdsFacet;
}

export interface IdsSpecification {
  name: string;
  identifier?: string | null;
  description?: string | null;
  instructions?: string | null;
  ifcVersion: string[];
  minOccurs: number;
  maxOccurs: number | null;
  applicability: IdsFacet[];
  requirements: IdsFacet[];
  requirementsDescription?: string | null;
}

export interface IdsDocument {
  title?: string;
  version?: string;
  author?: string;
  date?: string;
  purpose?: string;
  milestone?: string;
  description?: string;
  copyright?: string;
  specifications: IdsSpecification[];
  sha256?: string;
}

export interface IdsSpecResult {
  name: string;
  identifier?: string | null;
  description?: string | null;
  status: "pass" | "fail" | "not_checked" | "skipped";
  reason?: string;
  applicable: number;
  passed: number;
  failed_count: number;
  failed: { guid: string | null; ifc_class: string; name: string | null; id: number; reasons: string[] }[];
  unsupported: string[];
  occurs_problem?: string;
}

export interface IdsCheck {
  ids: { title?: string; version?: string; author?: string; date?: string };
  ids_sha256: string;
  ifc_schema: string;
  length_unit_m?: number;
  counts: { pass: number; fail: number; not_checked: number; skipped: number };
  specifications: IdsSpecResult[];
  checker: string;
}

/** The pack id IDS results are filed under: one per IDS file name, so a re-run finds its issues. */
export function idsPackId(idsRel: string): string {
  const stem = idsRel.replace(/\\/g, "/").split("/").pop()!.replace(/\.ids$/i, "");
  const slug = stem.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "file";
  return `ids-${slug}`;
}

/** The rule id of one specification: its identifier when it has a usable one, else S<n>. */
export function idsRuleId(spec: { identifier?: string | null }, i: number): string {
  const id = (spec.identifier ?? "").trim();
  return /^[A-Za-z0-9_.-]{1,40}$/.test(id) ? id : `S${String(i + 1).padStart(2, "0")}`;
}

/**
 * One check result per specification. A failed specification is a "fail" rule outcome, so
 * rules-style issue filing gives one issue per specification with the failing GlobalIds.
 * Not checked and skipped specifications are "skipped" (never a pass).
 */
export function idsCheckResults(check: IdsCheck, idsRel: string, ifcRel: string, severity: RuleSeverity = "major"): CheckResult[] {
  const pack = idsPackId(idsRel);
  const version = check.ids_sha256.slice(0, 12);
  const ranAt = new Date().toISOString();
  return check.specifications.map((s, i) => {
    const ruleId = idsRuleId(s, i);
    const failures: CheckFailure[] = s.failed.map((f) => ({
      message: f.reasons.join("; "),
      ...(f.guid ? { ifcGuid: f.guid } : {}),
      ...(f.name ? { name: f.name } : {}),
      category: f.ifc_class,
      path: ifcRel,
    }));
    const status: CheckResult["status"] = s.status === "pass" ? "passed" : s.status === "fail" ? "failed" : "skipped";
    const message =
      s.status === "pass" ? `${s.applicable} applicable element(s), all pass.`
      : s.status === "fail" ? [s.occurs_problem, s.failed_count ? `${s.failed_count} of ${s.applicable} applicable element(s) fail.` : undefined].filter(Boolean).join(" ")
      : s.status === "skipped" ? `Skipped: ${s.reason ?? "not for this IFC schema"}.`
      : `Not checked: this checker does not support ${s.unsupported.join(", ")}.`;
    return {
      checkId: `${pack}:${ruleId}`,
      name: s.name,
      kind: "rule_pack",
      status,
      message,
      failures,
      failed: s.status === "fail" ? Math.max(s.failed_count, 1) : 0,
      checked: s.applicable,
      rule: { pack, version, ruleId, severity, ...(s.status === "pass" ? { outcome: "pass" as const } : s.status === "fail" ? { outcome: "fail" as const } : {}) },
      ranAt,
    };
  });
}

const BOUND_WORDS: [keyof IdsValue, string][] = [["minInclusive", "≥"], ["maxInclusive", "≤"], ["minExclusive", ">"], ["maxExclusive", "<"], ["length", "length"], ["minLength", "min length"], ["maxLength", "max length"]];

/** An IDS value in words ("EI60", "EI60 | EI90", "pattern D-[0-9]{3}", "≥ 1, ≤ 3"). */
export function idsValueText(v: IdsValue | undefined): string {
  if (!v) return "any";
  if (v.simple !== undefined) return v.simple;
  const parts: string[] = [];
  if (v.enumeration?.length) parts.push(v.enumeration.join(" | "));
  if (v.pattern?.length) parts.push(`pattern ${v.pattern.join(" ")}`);
  for (const [k, w] of BOUND_WORDS) if (v[k] !== undefined) parts.push(`${w} ${String(v[k])}`);
  return parts.join(", ") || "a restriction";
}

/** One facet in words, e.g. "property Pset_WallCommon.FireRating = EI60 (required)". */
export function idsFacetText(f: IdsFacet): string {
  const card = f.cardinality && f.cardinality !== "required" ? ` (${f.cardinality})` : "";
  switch (f.facet) {
    case "entity":
      return `${idsValueText(f.name)}${f.predefinedType ? `.${idsValueText(f.predefinedType)}` : ""}`;
    case "attribute":
      return `attribute ${idsValueText(f.name)}${f.value ? ` = ${idsValueText(f.value)}` : ""}${card}`;
    case "property":
      return `property ${idsValueText(f.propertySet)}.${idsValueText(f.baseName)}${f.value ? ` = ${idsValueText(f.value)}` : ""}${f.dataType ? ` [${f.dataType}]` : ""}${card}`;
    case "classification":
      return `classification ${idsValueText(f.system)}${f.value ? ` ${idsValueText(f.value)}` : ""}${card}`;
    case "material":
      return `material${f.value ? ` ${idsValueText(f.value)}` : ""}${card}`;
    case "partOf":
      return `part of ${f.entity ? idsFacetText(f.entity) : "?"}${f.relation ? ` by ${f.relation}` : ""}${card}`;
    default:
      return `<${f.facet}> (not supported)`;
  }
}

/* ───────────────────────── BK15: IDS → Revit rules, and the IDS writer ───────────────────────── */

/**
 * IFC class → Revit category (display names, as query_elements takes them). Our own table, from
 * how Revit's IFC exporter commonly maps categories; a project's export settings can differ.
 */
export const IFC_TO_REVIT_CATEGORY: Readonly<Record<string, string>> = {
  IFCWALL: "Walls",
  IFCWALLSTANDARDCASE: "Walls",
  IFCCURTAINWALL: "Walls",
  IFCDOOR: "Doors",
  IFCWINDOW: "Windows",
  IFCSLAB: "Floors",
  IFCROOF: "Roofs",
  IFCCOVERING: "Ceilings",
  IFCCOLUMN: "Structural Columns",
  IFCBEAM: "Structural Framing",
  IFCMEMBER: "Structural Framing",
  IFCFOOTING: "Structural Foundations",
  IFCSTAIR: "Stairs",
  IFCRAILING: "Railings",
  IFCRAMP: "Ramps",
  IFCSPACE: "Rooms",
  IFCFURNISHINGELEMENT: "Furniture",
  IFCFURNITURE: "Furniture",
  IFCSANITARYTERMINAL: "Plumbing Fixtures",
  IFCDUCTSEGMENT: "Ducts",
  IFCPIPESEGMENT: "Pipes",
  IFCCABLECARRIERSEGMENT: "Cable Trays",
  IFCLIGHTFIXTURE: "Lighting Fixtures",
  IFCBUILDINGELEMENTPROXY: "Generic Models",
};

/**
 * IFC property (set.name, or any set with `*.name`) → Revit parameter. Our own table of the
 * parameters Revit's IFC exporter fills from built-in parameters; anything else is assumed to be a
 * Revit parameter with the same name as the IFC property, and the report says so.
 */
export const IFC_TO_REVIT_PARAMETER: Readonly<Record<string, string>> = {
  "*.FireRating": "Fire Rating",
  "*.Reference": "Type Name",
  "*.Mark": "Mark",
  "*.Tag": "Mark",
  "Pset_SpaceCommon.Reference": "Number",
  "*.Description": "Description",
  "*.Comments": "Comments",
};

export type IdsMapState = "mapped" | "difference" | "unmapped";

export interface IdsMapItem {
  spec: string;
  ruleId?: string;
  facet: string;
  state: IdsMapState;
  /** What differs from the IDS, or why it is not mapped. */
  note?: string;
}

export interface IdsRevitMapping {
  pack: RulePack;
  items: IdsMapItem[];
  counts: Record<IdsMapState, number>;
}

const attrParam = (name: string): string | undefined => ({ Name: "name" } as Record<string, string>)[name];

function propertyParam(f: IdsFacet, params: Readonly<Record<string, string>>): { param?: string; assumed?: boolean; why?: string } {
  const set = f.propertySet?.simple;
  const name = f.baseName?.simple;
  if (!name) return { why: "the property name is a pattern or a list, not one name" };
  const key = set ? `${set}.${name}` : undefined;
  const mapped = (key && params[key]) ?? params[`*.${name}`];
  if (mapped) return { param: mapped };
  return { param: name, assumed: true };
}

/** The rule test an IDS value gives, or why it has none (`table` is the code table it needs). */
function valueTest(v: IdsValue | undefined, tableId: string): { test?: Rule["test"]; table?: string[]; why?: string } {
  if (!v) return { test: { op: "filled", fail: 0, unit: "count" } };
  if (v.simple !== undefined) return { test: { op: "eq", value: v.simple, fail: 0, unit: "count" } as Rule["test"] };
  const extra = BOUND_WORDS.filter(([k]) => v[k] !== undefined).map(([k]) => String(k));
  if (extra.length || v.unsupported?.length) return { why: `the value has ${[...extra, ...(v.unsupported ?? [])].join(", ")}, which the Revit rules cannot test` };
  if (v.enumeration?.length && !v.pattern?.length) return { test: { op: "in_table", table: tableId, fail: 0, unit: "count" }, table: v.enumeration };
  if (v.pattern?.length === 1 && !v.enumeration?.length) {
    try {
      new RegExp(`^(?:${v.pattern[0]})$`, "u");
      return { test: { op: "regex", pattern: `^(?:${v.pattern[0]})$`, fail: 0, unit: "count" } };
    } catch {
      return { why: `the pattern ${v.pattern[0]} is not a JavaScript regular expression` };
    }
  }
  return { why: "the value combines a list and patterns" };
}

/**
 * Turns the specifications of an IDS into Revit rules (`t3lab.rules/1`, source "imported" with the
 * file's hash) that run on the open model. Every facet is listed as mapped, mapped with a difference
 * (and what), or not mapped (and why): nothing is dropped silently.
 */
export function idsToRevitPack(doc: IdsDocument, idsRel: string, o: { parameters?: Readonly<Record<string, string>>; categories?: Readonly<Record<string, string>> } = {}): IdsRevitMapping {
  const params = { ...IFC_TO_REVIT_PARAMETER, ...(o.parameters ?? {}) };
  const cats = { ...IFC_TO_REVIT_CATEGORY, ...(o.categories ?? {}) };
  const hash = `sha256:${(doc.sha256 ?? "").toLowerCase()}`;
  const pack = idsPackId(idsRel);
  const rules: Rule[] = [];
  const tables: Record<string, string[]> = {};
  const items: IdsMapItem[] = [];
  doc.specifications.forEach((s, i) => {
    const sid = idsRuleId(s, i);
    const entities = s.applicability.filter((f) => f.facet === "entity");
    const filters = s.applicability.filter((f) => f.facet !== "entity");
    const ent = entities[0];
    const cls = ent?.name?.simple?.toUpperCase();
    const cat = cls ? cats[cls] : undefined;
    if (!ent || !cls || !cat) {
      items.push({ spec: s.name, facet: ent ? idsFacetText(ent) : "(no entity)", state: "unmapped", note: !ent ? "the specification names no IFC class, so it has no Revit category" : !cls ? "the IFC class is a pattern or a list" : `no Revit category for ${cls} in the mapping table` });
      for (const r of s.requirements) items.push({ spec: s.name, facet: idsFacetText(r), state: "unmapped", note: "its applicability is not mapped" });
      return;
    }
    const entNote = ent.predefinedType ? `the predefined type ${idsValueText(ent.predefinedType)} is not checked: every ${cat} element` : undefined;
    items.push({ spec: s.name, facet: idsFacetText(ent), state: entNote ? "difference" : "mapped", note: entNote ?? `Revit category ${cat}` });
    for (const f of filters) items.push({ spec: s.name, facet: idsFacetText(f), state: "difference", note: `applicability filter not applied: the rules check every ${cat} element` });
    if (s.maxOccurs === 0 || s.minOccurs > 0) items.push({ spec: s.name, facet: s.maxOccurs === 0 ? "prohibited elements" : "required elements", state: "unmapped", note: "how many elements must exist is not tested on the Revit model" });
    s.requirements.forEach((f, j) => {
      const ruleId = `${sid}.${j + 1}`.slice(0, 40);
      const card = f.cardinality ?? "required";
      if (f.unknown || !["property", "attribute"].includes(f.facet)) {
        items.push({ spec: s.name, facet: idsFacetText(f), state: "unmapped", note: f.unknown ? "a facet this reader does not know" : `${f.facet} facets have no Revit rule yet (best effort is listed, not guessed)` });
        return;
      }
      if (card !== "required") {
        items.push({ spec: s.name, facet: idsFacetText(f), state: "unmapped", note: `${card} facets have no Revit rule yet` });
        return;
      }
      let field: string | undefined;
      let note: string | undefined;
      if (f.facet === "attribute") {
        const a = f.name?.simple;
        const p = a ? attrParam(a) : undefined;
        if (!p) {
          items.push({ spec: s.name, facet: idsFacetText(f), state: "unmapped", note: `the IFC attribute ${a ?? "(pattern)"} has no Revit value in the mapping table` });
          return;
        }
        field = p;
      } else {
        const p = propertyParam(f, params);
        if (!p.param) {
          items.push({ spec: s.name, facet: idsFacetText(f), state: "unmapped", note: p.why! });
          return;
        }
        field = `values.${p.param}`;
        const notes = [p.assumed ? `assumed Revit parameter "${p.param}" (same name as the IFC property)` : undefined, f.dataType ? `data type ${f.dataType} not checked` : undefined].filter(Boolean);
        if (notes.length) note = notes.join("; ");
      }
      const tableId = `${pack}-${ruleId}`.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60);
      const t = valueTest(f.value, tableId);
      if (!t.test) {
        items.push({ spec: s.name, facet: idsFacetText(f), state: "unmapped", note: t.why! });
        return;
      }
      if (t.table) tables[tableId] = t.table;
      rules.push({
        id: ruleId,
        title: `${s.name}: ${idsFacetText(f)}`.slice(0, 200),
        host: "revit",
        reads: `elements.${cat}`,
        field,
        test: t.test,
        severity: "major",
        why: (s.description ?? `Required by the IDS ${idsRel}.`).slice(0, 1000),
        source: { kind: "imported", ref: `${idsRel}: ${s.name}`.slice(0, 300), hash },
        enabled: true,
      });
      items.push({ spec: s.name, ruleId, facet: idsFacetText(f), state: note ? "difference" : "mapped", ...(note ? { note } : {}) });
    });
  });
  const counts = { mapped: 0, difference: 0, unmapped: 0 };
  for (const it of items) counts[it.state]++;
  const out: RulePack = { schema: RULES_SCHEMA, pack, version: "1.0.0", title: `IDS ${doc.title ?? idsRel}`.slice(0, 200), ...(Object.keys(tables).length ? { tables } : {}), rules } as RulePack;
  return { pack: out, items, counts };
}

/* ── The writer ── */

/** IFC versions an IDS 1.0 specification may name. */
export const IDS_IFC_VERSIONS = ["IFC2X3", "IFC4", "IFC4X3_ADD2"] as const;

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function valueXml(tag: string, v: IdsValue, pad: string): string {
  if (v.simple !== undefined) return `${pad}<${tag}><simpleValue>${xml(v.simple)}</simpleValue></${tag}>`;
  const inner: string[] = [];
  for (const e of v.enumeration ?? []) inner.push(`<xs:enumeration value="${xml(e)}"/>`);
  for (const p of v.pattern ?? []) inner.push(`<xs:pattern value="${xml(p)}"/>`);
  for (const [k] of BOUND_WORDS) if (v[k] !== undefined) inner.push(`<xs:${k} value="${xml(String(v[k]))}"/>`);
  return `${pad}<${tag}><xs:restriction base="${xml(v.base || "xs:string")}">${inner.join("")}</xs:restriction></${tag}>`;
}

function facetXml(f: IdsFacet, pad: string, inRequirements: boolean): string {
  const attrs = [
    f.dataType ? ` dataType="${xml(f.dataType)}"` : "",
    f.relation ? ` relation="${xml(f.relation)}"` : "",
    inRequirements && f.facet !== "entity" && f.cardinality ? ` cardinality="${f.cardinality}"` : "",
  ].join("");
  const kids: string[] = [];
  const add = (tag: keyof IdsFacet) => {
    const v = f[tag] as IdsValue | undefined;
    if (v) kids.push(valueXml(tag, v, `${pad}  `));
  };
  if (f.facet === "entity") (["name", "predefinedType"] as const).forEach(add);
  if (f.facet === "attribute") (["name", "value"] as const).forEach(add);
  if (f.facet === "property") (["propertySet", "baseName", "value"] as const).forEach(add);
  if (f.facet === "classification") (["value", "system"] as const).forEach(add);
  if (f.facet === "material") (["value"] as const).forEach(add);
  if (f.facet === "partOf" && f.entity) kids.push(facetXml(f.entity, `${pad}  `, false));
  return kids.length ? `${pad}<${f.facet}${attrs}>\n${kids.join("\n")}\n${pad}</${f.facet}>` : `${pad}<${f.facet}${attrs}/>`;
}

/**
 * What would make the document invalid against IDS 1.0, in words; empty when it is fine. Our own
 * structural check of the rules of the IDS 1.0 schema we write to (the schema file itself, CC BY-ND,
 * is not shipped).
 */
export function idsProblems(doc: IdsDocument): string[] {
  const out: string[] = [];
  if (!doc.title?.trim()) out.push("info: a title is required");
  if (!doc.specifications.length) out.push("specifications: at least one is required");
  const checkValue = (where: string, v: IdsValue | undefined, required: boolean) => {
    if (!v) {
      if (required) out.push(`${where}: required`);
      return;
    }
    if (v.simple === undefined && !v.enumeration?.length && !v.pattern?.length && !BOUND_WORDS.some(([k]) => v[k] !== undefined)) out.push(`${where}: a value needs a simpleValue or a restriction`);
    if (v.simple !== undefined && !v.simple.trim()) out.push(`${where}: empty simpleValue`);
  };
  doc.specifications.forEach((s, i) => {
    const at = `specification ${i + 1} (${s.name || "no name"})`;
    if (!s.name.trim()) out.push(`${at}: a name is required`);
    if (!s.ifcVersion.length) out.push(`${at}: ifcVersion is required`);
    for (const v of s.ifcVersion) if (!(IDS_IFC_VERSIONS as readonly string[]).includes(v)) out.push(`${at}: ifcVersion ${v} is not one of ${IDS_IFC_VERSIONS.join(", ")}`);
    if (!s.applicability.length) out.push(`${at}: applicability needs at least one facet`);
    if (s.maxOccurs !== null && s.maxOccurs < s.minOccurs) out.push(`${at}: maxOccurs is below minOccurs`);
    const facets = [...s.applicability.map((f) => ({ f, req: false })), ...s.requirements.map((f) => ({ f, req: true }))];
    for (const { f, req } of facets) {
      const w = `${at}: ${f.facet}`;
      if (f.unknown || !["entity", "attribute", "property", "classification", "material", "partOf"].includes(f.facet)) out.push(`${w}: not an IDS 1.0 facet`);
      if (f.cardinality && !["required", "optional", "prohibited"].includes(f.cardinality)) out.push(`${w}: cardinality ${f.cardinality}`);
      if (f.facet === "entity") {
        checkValue(`${w} name`, f.name, true);
        if (f.name?.simple !== undefined && !/^IFC[A-Z0-9_]+$/.test(f.name.simple)) out.push(`${w} name: an IFC class in upper case, e.g. IFCWALL`);
      }
      if (f.facet === "attribute") checkValue(`${w} name`, f.name, true);
      if (f.facet === "property") {
        checkValue(`${w} propertySet`, f.propertySet, true);
        checkValue(`${w} baseName`, f.baseName, true);
        if (f.dataType && !/^IFC[A-Z0-9_]+$/.test(f.dataType)) out.push(`${w}: dataType in upper case, e.g. IFCLABEL`);
      }
      if (f.facet === "partOf") {
        if (!f.entity) out.push(`${w}: an entity is required`);
        else checkValue(`${w} entity name`, f.entity.name, true);
      }
      for (const k of ["value", "system", "predefinedType"] as const) if (f[k]) checkValue(`${w} ${k}`, f[k], false);
      if (!req && f.cardinality) out.push(`${w}: cardinality is only for requirements`);
    }
  });
  return out;
}

/** The IDS 1.0 XML of a document. Throws when idsProblems finds any: an invalid file is never written. */
export function idsWrite(doc: IdsDocument): string {
  const problems = idsProblems(doc);
  if (problems.length) throw new Error(`The IDS is not valid: ${problems.slice(0, 10).join("; ")}`);
  const info = (["title", "copyright", "version", "description", "author", "date", "purpose", "milestone"] as const)
    .filter((k) => doc[k])
    .map((k) => `    <${k}>${xml(doc[k]!)}</${k}>`);
  const specs = doc.specifications.map((s) => {
    const attrs = [` name="${xml(s.name)}"`, ` ifcVersion="${s.ifcVersion.join(" ")}"`, s.identifier ? ` identifier="${xml(s.identifier)}"` : "", s.description ? ` description="${xml(s.description)}"` : "", s.instructions ? ` instructions="${xml(s.instructions)}"` : ""].join("");
    const occurs = ` minOccurs="${s.minOccurs}" maxOccurs="${s.maxOccurs === null ? "unbounded" : s.maxOccurs}"`;
    const app = `      <applicability${occurs}>\n${s.applicability.map((f) => facetXml(f, "        ", false)).join("\n")}\n      </applicability>`;
    const req = s.requirements.length ? `      <requirements>\n${s.requirements.map((f) => facetXml(f, "        ", true)).join("\n")}\n      </requirements>` : "";
    return `    <specification${attrs}>\n${app}${req ? `\n${req}` : ""}\n    </specification>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ids xmlns="http://standards.buildingsmart.org/IDS" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://standards.buildingsmart.org/IDS http://standards.buildingsmart.org/IDS/1.0/ids.xsd">',
    "  <info>",
    ...info,
    "  </info>",
    "  <specifications>",
    ...specs,
    "  </specifications>",
    "</ids>",
    "",
  ].join("\n");
}

/** One row of an EIR table: the element (IFC class or Revit category), the property, an optional value or list, the stage. */
export interface EirRow {
  element: string;
  property: string;
  value?: string | string[];
  stage?: string;
}

const REVIT_TO_IFC = (): Map<string, string> => {
  const m = new Map<string, string>();
  for (const [ifc, cat] of Object.entries(IFC_TO_REVIT_CATEGORY)) if (!m.has(cat.toLowerCase())) m.set(cat.toLowerCase(), ifc);
  return m;
};

/** The IFC class of a table's element: an IFC class as is, else a Revit category through the mapping table. */
export function ifcClassOf(element: string): string | undefined {
  const e = element.trim();
  if (/^ifc[a-z0-9_]+$/i.test(e)) return e.toUpperCase();
  return REVIT_TO_IFC().get(e.toLowerCase());
}

/**
 * An IDS from an EIR table: one specification per element and stage, one property requirement per
 * row. A property written "Pset.Name" keeps its set; a bare name goes to the element's
 * Pset_<Class>Common set (IFC4 convention). Rows whose element has no IFC class are returned unused.
 */
export function idsFromTable(rows: readonly EirRow[], o: { title: string; ifcVersion?: (typeof IDS_IFC_VERSIONS)[number]; author?: string; date?: string }): { doc: IdsDocument; unused: { row: EirRow; why: string }[] } {
  const groups = new Map<string, { cls: string; stage?: string; facets: IdsFacet[] }>();
  const unused: { row: EirRow; why: string }[] = [];
  for (const row of rows) {
    const cls = ifcClassOf(row.element);
    if (!cls) {
      unused.push({ row, why: `no IFC class for "${row.element}"` });
      continue;
    }
    const prop = row.property.trim();
    if (!prop) {
      unused.push({ row, why: "no property" });
      continue;
    }
    const dot = prop.indexOf(".");
    const pset = dot > 0 ? prop.slice(0, dot) : `Pset_${cls.slice(3, 4)}${cls.slice(4).toLowerCase()}Common`;
    const name = dot > 0 ? prop.slice(dot + 1) : prop;
    const value: IdsValue | undefined = Array.isArray(row.value) ? (row.value.length ? { base: "xs:string", enumeration: [...row.value] } : undefined) : row.value?.trim() ? { simple: row.value.trim() } : undefined;
    const key = `${cls}\n${row.stage ?? ""}`;
    const g = groups.get(key) ?? { cls, ...(row.stage ? { stage: row.stage } : {}), facets: [] };
    g.facets.push({ facet: "property", propertySet: { simple: pset }, baseName: { simple: name }, ...(value ? { value } : {}), cardinality: "required" });
    groups.set(key, g);
  }
  const specs: IdsSpecification[] = [...groups.values()].map((g) => ({
    name: `${g.cls}${g.stage ? ` at ${g.stage}` : ""}`,
    ifcVersion: [o.ifcVersion ?? "IFC4"],
    minOccurs: 0,
    maxOccurs: null,
    applicability: [{ facet: "entity", name: { simple: g.cls } }],
    requirements: g.facets,
    ...(g.stage ? { description: `Information required at ${g.stage}.` } : {}),
  }));
  return { doc: { title: o.title, ...(o.author ? { author: o.author } : {}), ...(o.date ? { date: o.date } : {}), specifications: specs }, unused };
}

/**
 * An IDS from Revit rules of kind filled, in_table, regex and eq on element parameters
 * (reads "elements.<categories>", field "values.<parameter>"). Other rules are returned unused, with why.
 */
export function idsFromRules(pack: RulePack, o: { title?: string; ifcVersion?: (typeof IDS_IFC_VERSIONS)[number] } = {}): { doc: IdsDocument; unused: { rule: string; why: string }[] } {
  // Revit parameter → the IFC property it comes from (the first entry wins: "Mark" is "*.Mark", not "*.Tag").
  const back = new Map<string, string>();
  for (const [k, v] of Object.entries(IFC_TO_REVIT_PARAMETER)) if (!back.has(v)) back.set(v, k);
  const specs: IdsSpecification[] = [];
  const unused: { rule: string; why: string }[] = [];
  for (const r of pack.rules) {
    if (!r.enabled) continue;
    if (!r.reads.startsWith("elements.") || !r.field?.startsWith("values.")) {
      unused.push({ rule: r.id, why: "it does not test a parameter of elements" });
      continue;
    }
    const cats = r.reads.slice("elements.".length).split(",").map((c) => c.trim());
    const classes = cats.map((c) => ifcClassOf(c));
    if (classes.some((c) => !c)) {
      unused.push({ rule: r.id, why: `no IFC class for ${cats.filter((_, i) => !classes[i]).join(", ")}` });
      continue;
    }
    const param = r.field.slice("values.".length);
    const ifcProp = back.get(param);
    const [pset, name] = ifcProp ? [ifcProp.split(".")[0]!, ifcProp.split(".")[1]!] : ["", param];
    let value: IdsValue | undefined;
    const t = r.test;
    if (t.op === "filled") value = undefined;
    else if (t.op === "eq" && (typeof t.value === "string" || typeof t.value === "number")) value = { simple: String(t.value) };
    else if (t.op === "in_table" && pack.tables?.[t.table]?.length) value = { base: "xs:string", enumeration: pack.tables[t.table]! };
    else if (t.op === "regex") value = { base: "xs:string", pattern: [t.pattern.replace(/^\^(?:\(\?:)?/, "").replace(/(?:\))?\$$/, "")] };
    else {
      unused.push({ rule: r.id, why: `a ${t.op} test has no IDS form` });
      continue;
    }
    for (const cls of new Set(classes as string[])) {
      const psetName = pset === "*" || !pset ? `Pset_${cls.slice(3, 4)}${cls.slice(4).toLowerCase()}Common` : pset;
      specs.push({
        name: `${r.title} (${cls})`.slice(0, 200),
        identifier: r.id,
        ifcVersion: [o.ifcVersion ?? "IFC4"],
        minOccurs: 0,
        maxOccurs: null,
        applicability: [{ facet: "entity", name: { simple: cls } }],
        requirements: [{ facet: "property", propertySet: { simple: psetName }, baseName: { simple: name }, ...(value ? { value } : {}), cardinality: "required" }],
        ...(r.why ? { description: r.why } : {}),
      });
    }
  }
  return { doc: { title: o.title ?? `${pack.title ?? pack.pack} ${pack.version}`, specifications: specs }, unused };
}
