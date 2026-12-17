/**
 * The rule engine (roadmap/t-bim-knowledge.md T.3.1, card BK03): runs the rules of a pack
 * (`t3lab.rules/1`) on facts and gives one outcome per rule. Pure: facts come in (from a host, a
 * file or a test), outcomes go out. It never calls a model and never runs code from a rule.
 */
import { ifcGuidFromUniqueId, type CheckFailure, type Rule, type RulePack, type RuleTest } from "@t3lab/protocol";

/** Facts per source (the first part of a rule's `reads`); `errors` has the sources that could not be read. */
export interface Facts {
  values: Record<string, unknown>;
  errors?: Record<string, string>;
}

/** The error of a source no rule may read (not in the reader's list): the rule is broken, not skipped. */
export const UNKNOWN_SOURCE = "not a known read-only fact source";

export interface RuleOutcome {
  rule: Rule;
  /** error: the facts were there but not of the right shape; skipped: no facts for the rule. */
  outcome: "pass" | "warn" | "fail" | "error" | "skipped";
  message: string;
  /** The number the limits were compared with (value, length, or items that broke the rule), or the value for eq. */
  value?: number | string | boolean | null;
  /** Items (or values) looked at. */
  checked: number;
  /** Items that broke the rule (1 for a value rule that did not pass). */
  failed: number;
  failures: CheckFailure[];
}

export interface EvaluateOptions {
  /** Item rules look only at items whose `id` is in this list (scope "changed"). Counts are not filtered. */
  changedIds?: readonly number[];
}

/** "model_health_stats.cadImports.0" → source "model_health_stats", path ["cadImports", "0"]. */
export function splitReads(reads: string): { source: string; path: string[] } {
  const [source, ...path] = reads.split(".");
  return { source: source!, path };
}

/** The value at a path of keys (and list indexes); undefined when a step is missing. */
export function valueAt(v: unknown, path: readonly string[]): unknown {
  let cur = v;
  for (const k of path) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

const fieldOf = (item: unknown, field: string | undefined): unknown => (field ? valueAt(item, field.split(".")) : item);
const isEmpty = (x: unknown) => x === null || x === undefined || (typeof x === "string" && x.trim() === "") || (Array.isArray(x) && !x.length);
const text = (x: unknown): string => (x === null || x === undefined ? "" : typeof x === "string" ? x : typeof x === "object" ? JSON.stringify(x) : String(x));
const show = (x: unknown): string => (isEmpty(x) ? "(empty)" : `"${text(x).slice(0, 120)}"`);
const same = (a: unknown, b: unknown) => a === b || (a !== null && a !== undefined && b !== null && text(a) === text(b));

/** An item's element id, when it has one ("id" or "elementId", a number or a number in text). */
function itemId(item: unknown): number | undefined {
  if (!item || typeof item !== "object") return undefined;
  const o = item as Record<string, unknown>;
  const v = o.id ?? o.elementId;
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** A failure for one item, with what the item tells about itself (element id, name, category, file). */
function failureOf(item: unknown, message: string): CheckFailure {
  if (!item || typeof item !== "object" || Array.isArray(item)) return { message };
  const o = item as Record<string, unknown>;
  const id = itemId(item);
  const str = (k: string) => (typeof o[k] === "string" && o[k] ? (o[k] as string) : undefined);
  const uniqueId = str("uniqueId");
  const ifcGuid = str("ifcGuid") ?? (uniqueId ? ifcGuidFromUniqueId(uniqueId) : undefined);
  const name = str("name");
  const category = str("category");
  const path = str("path");
  const line = typeof o.line === "number" ? o.line : undefined;
  return { message, ...(id !== undefined ? { elementId: id } : {}), ...(category ? { category } : {}), ...(name ? { name } : {}), ...(uniqueId ? { uniqueId } : {}), ...(ifcGuid ? { ifcGuid } : {}), ...(path ? { path } : {}), ...(line ? { line } : {}) };
}

type Band = "pass" | "warn" | "fail";
/** For counts that must stay low: above fail fails, above warn warns. */
const bandMax = (v: number, warn: number | undefined, fail: number): Band => (v > fail ? "fail" : warn !== undefined && v > warn ? "warn" : "pass");
const bandMin = (v: number, warn: number | undefined, fail: number): Band => (v < fail ? "fail" : warn !== undefined && v < warn ? "warn" : "pass");
const limits = (warn: number | undefined, fail: number, word: string, unit = "") => `${warn !== undefined ? `warn ${word} ${warn}${unit}, ` : ""}fail ${word} ${fail}${unit}`;
const round = (n: number) => Math.round(n * 10) / 10;

/** Why one value breaks an item test, or undefined when it passes. */
function itemProblem(test: RuleTest, v: unknown, tables: Record<string, string[]>): string | undefined {
  switch (test.op) {
    case "eq":
      return same(v, test.value) ? undefined : `${show(v)} is not ${show(test.value)}`;
    case "regex": {
      if (isEmpty(v)) return "(empty) does not match";
      return new RegExp(test.pattern, `${(test.flags ?? "").replace("u", "")}u`).test(text(v)) ? undefined : `${show(v)} does not match ${test.pattern}`;
    }
    case "in_table":
      return (tables[test.table] ?? []).includes(text(v)) ? undefined : `${show(v)} is not in table ${test.table}`;
    case "filled":
      return isEmpty(v) ? "Empty" : undefined;
    case "fields":
      return nameProblem(text(v), test, tables);
    default:
      return undefined;
  }
}

/** Which field of a name is wrong (T.6.1), or undefined when every field fits. */
export function nameProblem(name: string, test: Extract<RuleTest, { op: "fields" }>, tables: Record<string, string[]>): string | undefined {
  if (!name) return "(empty) has no fields";
  const parts = name.split(test.separator);
  if (parts.length !== test.fields.length) return `"${name}" has ${parts.length} ${parts.length === 1 ? "field" : "fields"}, expected ${test.fields.length} (${test.fields.map((f) => f.name).join(test.separator)})`;
  const wrong: string[] = [];
  test.fields.forEach((f, i) => {
    const p = parts[i]!;
    const bad =
      f.type === "list" ? (f.values.includes(p) ? undefined : `not one of ${f.values.slice(0, 8).join(", ")}${f.values.length > 8 ? " …" : ""}`)
      : f.type === "table" ? ((tables[f.table] ?? []).includes(p) ? undefined : `not in table ${f.table}`)
      : f.type === "pattern" ? (new RegExp(f.pattern, "u").test(p) ? undefined : `does not match ${f.pattern}`)
      : new RegExp(`^\\d{${f.digits}}$`).test(p) ? undefined : `is not a ${f.digits}-digit number`;
    if (bad) wrong.push(`field ${i + 1} "${f.name}" is "${p}": ${bad}`);
  });
  return wrong.length ? `"${name}": ${wrong.join("; ")}` : undefined;
}

function whereMatches(w: Extract<RuleTest, { op: "count_where" }>["where"], item: unknown): boolean {
  const v = fieldOf(item, w.field);
  switch (w.is) {
    case "eq":
      return same(v, w.value);
    case "ne":
      return !same(v, w.value);
    case "regex":
      return !isEmpty(v) && new RegExp(String(w.value), "u").test(text(v));
    case "in":
      return Array.isArray(w.value) && w.value.some((x) => same(v, x));
    case "filled":
      return !isEmpty(v);
    case "empty":
      return isEmpty(v);
    case "gt":
    case "lt": {
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
      return Number.isFinite(n) && (w.is === "gt" ? n > (w.value as number) : n < (w.value as number));
    }
  }
}

/** Runs one rule on the facts. Never throws. */
export function evaluateRule(rule: Rule, facts: Facts, tables: Record<string, string[]> = {}, o: EvaluateOptions = {}): RuleOutcome {
  const base = { rule, checked: 0, failed: 0, failures: [] as CheckFailure[] };
  const { source, path } = splitReads(rule.reads);
  const err = facts.errors?.[source];
  if (err !== undefined) return { ...base, outcome: err === UNKNOWN_SOURCE ? "error" : "skipped", message: err === UNKNOWN_SOURCE ? `${source} is ${UNKNOWN_SOURCE}` : `${source} could not be read: ${err}` };
  if (!(source in facts.values)) return { ...base, outcome: "skipped", message: `No facts from ${source}` };
  const v = valueAt(facts.values[source], path);
  if (v === undefined) return { ...base, outcome: "skipped", message: `${rule.reads} is not in the facts` };
  const t = rule.test;
  try {
    if (t.op === "lte" || t.op === "gte") {
      const n = Array.isArray(v) ? v.length : typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : NaN;
      if (!Number.isFinite(n)) return { ...base, outcome: "error", message: `${rule.reads} is not a number or a list (${show(v)})` };
      const band = t.op === "lte" ? bandMax(n, t.warn, t.fail) : bandMin(n, t.warn, t.fail);
      const word = t.op === "lte" ? "above" : "below";
      const message = band === "pass" ? `${n} (${limits(t.warn, t.fail, word)})` : `${band === "warn" ? "Warning: " : ""}${n}, ${word} ${band === "warn" ? t.warn : t.fail} (${limits(t.warn, t.fail, word)})`;
      return { ...base, outcome: band, message, value: n, checked: 1, failed: band === "pass" ? 0 : 1 };
    }
    if (t.op === "eq" && !Array.isArray(v)) {
      const ok = same(v, t.value);
      const value = v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : text(v);
      return { ...base, outcome: ok ? "pass" : "fail", message: ok ? `${show(v)} as expected` : `${show(v)}, expected ${show(t.value)}`, value, checked: 1, failed: ok ? 0 : 1 };
    }

    // Item tests: a list, or one value as a list of one.
    let items = Array.isArray(v) ? v : [v];
    if (o.changedIds && items.some((x) => itemId(x) !== undefined)) {
      const want = new Set(o.changedIds);
      items = items.filter((x) => {
        const id = itemId(x);
        return id !== undefined && want.has(id);
      });
    }
    const bad: CheckFailure[] = [];
    if (t.op === "count_where") {
      // A field no item has means the facts are not of the shape the rule expects: an error, never a pass.
      if (t.where.field && items.length && items.every((x) => fieldOf(x, t.where.field) === undefined)) {
        return { ...base, outcome: "error", message: `No item of ${rule.reads} has the field "${t.where.field}"` };
      }
      for (const item of items) if (whereMatches(t.where, item)) bad.push(failureOf(item, `${t.where.field ? `${t.where.field} ` : ""}${t.where.is}${t.where.value !== undefined ? ` ${show(Array.isArray(t.where.value) ? t.where.value.join(", ") : t.where.value)}` : ""}: ${show(fieldOf(item, t.where.field))}`));
    } else if (t.op === "unique") {
      const groups = new Map<string, Map<string, unknown[]>>();
      for (const item of items) {
        const val = fieldOf(item, rule.field);
        if (isEmpty(val)) continue;
        const g = text(t.within ? fieldOf(item, t.within) : "");
        if (!groups.has(g)) groups.set(g, new Map());
        const byVal = groups.get(g)!;
        const key = text(val);
        byVal.set(key, [...(byVal.get(key) ?? []), item]);
      }
      for (const [g, byVal] of groups) for (const [val, list] of byVal) if (list.length > 1) for (const item of list) bad.push(failureOf(item, `"${val}" is used ${list.length} times${t.within ? ` in ${t.within} ${show(g)}` : ""}`));
    } else {
      for (const item of items) {
        const p = itemProblem(t, fieldOf(item, rule.field), tables);
        if (p) bad.push(failureOf(item, `${rule.field ? `${rule.field}: ` : ""}${p}`));
      }
    }
    const n = items.length;
    const measure = t.unit === "percent" ? (n ? (bad.length * 100) / n : 0) : bad.length;
    const band = bandMax(measure, t.warn, t.fail);
    const pct = t.unit === "percent" ? ` (${round(measure)} %)` : "";
    const what = t.op === "count_where" ? "match" : "break the rule";
    const lim = limits(t.warn, t.fail, "above", t.unit === "percent" ? " %" : "");
    const message =
      !n ? "Nothing to check"
      : band === "pass" ? (bad.length ? `${bad.length} of ${n}${pct} ${what}, within the limit (${lim})` : `${n} checked, none ${t.op === "count_where" ? "match" : "break the rule"}`)
      : `${band === "warn" ? "Warning: " : ""}${bad.length} of ${n}${pct} ${what} (${lim})`;
    return { ...base, outcome: band, message, value: t.unit === "percent" ? round(measure) : bad.length, checked: n, failed: band === "pass" ? 0 : bad.length, failures: band === "pass" ? [] : bad };
  } catch (e) {
    return { ...base, outcome: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/** Runs the enabled rules of a pack for one host (default all hosts). */
export function evaluatePack(pack: RulePack, facts: Facts, o: EvaluateOptions & { host?: Rule["host"]; only?: readonly string[] } = {}): RuleOutcome[] {
  const only = o.only?.length ? new Set(o.only) : undefined;
  return pack.rules.filter((r) => r.enabled && (!o.host || r.host === o.host) && (!only || only.has(r.id))).map((r) => evaluateRule(r, facts, pack.tables ?? {}, o));
}

/**
 * What the `elements` source must read for the enabled rules of a pack: per categories list (the
 * path after "elements."), the parameters named by `field`, `where.field` or `within` as "values.<name>".
 */
export function elementNeeds(pack: RulePack, o: { host?: Rule["host"]; only?: readonly string[] } = {}): Map<string, string[]> {
  const only = o.only?.length ? new Set(o.only) : undefined;
  const out = new Map<string, Set<string>>();
  for (const r of pack.rules) {
    if (!r.enabled || (o.host && r.host !== o.host) || (only && !only.has(r.id))) continue;
    const { source, path } = splitReads(r.reads);
    if (source !== "elements" || !path[0]) continue;
    const set = out.get(path[0]) ?? new Set<string>();
    const t = r.test;
    for (const f of [r.field, t.op === "count_where" ? t.where.field : undefined, t.op === "unique" ? t.within : undefined]) {
      if (f?.startsWith("values.")) set.add(f.slice("values.".length));
    }
    out.set(path[0], set);
  }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}

/** The fact sources the enabled rules of a pack read. */
export function factSources(pack: RulePack, o: { host?: Rule["host"]; only?: readonly string[] } = {}): string[] {
  const only = o.only?.length ? new Set(o.only) : undefined;
  return [...new Set(pack.rules.filter((r) => r.enabled && (!o.host || r.host === o.host) && (!only || only.has(r.id))).map((r) => splitReads(r.reads).source))];
}
