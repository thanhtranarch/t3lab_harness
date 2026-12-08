/**
 * Review guide for a change set (T27, idea I3): a long set as an ordered tour, risky things
 * first and routine things grouped. Pure: no I/O and no model call.
 */
import type { ChangeItem, ChangeSet } from "./changesets.js";

export type ReviewStopLevel = "look_closely" | "normal" | "routine";

/** Which rule made a stop, so a UI can word it in its own language. */
export type ReviewStopRule = "deleted" | "created" | "type_change" | "other_discipline" | "empty_value" | "group";

export interface ReviewStop {
  /** English title, e.g. "Deleted elements (3)" or "Walls · Comments (200)". */
  title: string;
  level: ReviewStopLevel;
  /** Ids of the set's items in this stop. Every item of the set is in exactly one stop. */
  itemIds: string[];
  /** Why this stop is here (English). */
  why: string;
  rule: ReviewStopRule;
  /** Distinct elements (Revit, AutoCAD) or files in the stop. */
  elements: number;
  /** "group" stops: the category and parameter they share. */
  category?: string | null;
  parameter?: string;
  /** Up to 3 examples, e.g. "1001 Wall A: — → Checked". */
  examples: string[];
}

export interface ReviewGuideOptions {
  /**
   * Categories of the chat's own discipline (e.g. ["Walls", "Doors"]). Changes to elements of any
   * other category get their own "look closely" stop. Absent or empty: no such stop.
   */
  ownCategories?: string[];
}

/** A stop's same old → new value on more than this many elements makes it routine. */
export const ROUTINE_MIN_ELEMENTS = 20;
const EXAMPLES = 3;

/**
 * Fields that change an element's type or family. [ASSUMPTION] the Revit add-in names them this
 * way in preview rows (its `field`) or as parameters; compared without case.
 */
const TYPE_FIELDS = new Set(["type", "family", "family and type", "type id", "type name", "family name", "symbol", "element type"]);

/** One item in the shape the rules read, whatever its target. */
interface Row {
  id: string;
  /** Element key: Revit element id, AutoCAD target, or file path. */
  element: string;
  category: string | null;
  parameter: string;
  before: string | null;
  after: string | null;
  change?: "created" | "deleted" | "modified";
  label: string;
  /** A file of a files set: it has no values to compare. */
  file?: true;
}

function rowOf(i: ChangeItem): Row {
  if (i.kind === "revit") {
    return { id: i.id, element: String(i.elementId), category: i.category, parameter: i.parameter, before: i.before, after: i.after, ...(i.change ? { change: i.change } : {}), label: `${i.elementId}${i.elementName ? ` ${i.elementName}` : ""}` };
  }
  if (i.kind === "autocad") {
    return { id: i.id, element: i.target, category: i.objectType, parameter: i.field, before: i.before, after: i.after, label: `${i.target}${i.objectName ? ` ${i.objectName}` : ""}` };
  }
  if (i.kind === "host") {
    return { id: i.id, element: i.objectId, category: i.category, parameter: i.parameter, before: i.before, after: i.after, ...(i.change ? { change: i.change } : {}), label: `${i.objectId}${i.elementName ? ` ${i.elementName}` : ""}` };
  }
  if (i.kind === "issue") return { id: i.id, element: i.id, category: "Issues", parameter: "New issue", before: null, after: null, change: "created" as const, label: i.draft.title, file: true };
  return { id: i.id, element: i.path, category: "Files", parameter: i.op === "create" ? "New file" : "Changed file", before: null, after: null, ...(i.op === "create" ? { change: "created" as const } : {}), label: i.path, file: true };
}

const shown = (v: string | null) => (v === null || v === "" ? "—" : v);
const isEmpty = (v: string | null) => v === null || v.trim() === "";
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function example(r: Row): string {
  if (r.change === "created" || r.change === "deleted") return `${r.label}${r.category ? ` (${r.category})` : ""}`;
  return `${r.label}: ${r.parameter} ${shown(r.before)} → ${shown(r.after)}`;
}

function stop(rows: Row[], s: Omit<ReviewStop, "itemIds" | "elements" | "examples">): ReviewStop {
  return { ...s, itemIds: rows.map((r) => r.id), elements: new Set(rows.map((r) => r.element)).size, examples: rows.slice(0, EXAMPLES).map(example) };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The tour of a change set. Each item goes to the first rule it matches, in this order:
 * 1. deleted elements; 2. created elements (every row of an element the set creates or deletes
 * goes with it); 3. changes to an element's type or family; 4. elements whose category is not in
 * `ownCategories` (another discipline's); 5. a parameter whose new value is empty; then
 * 6. one stop per (category, parameter) with its count and 3 examples. Stops 1–5 are "look
 * closely"; a group stop is "routine" when all its rows have the same old → new value on more than
 * 20 elements, else "normal". Group stops come normal first, then routine, each by size. An empty
 * set gives no stops.
 */
export function buildReviewGuide(set: ChangeSet, opts: ReviewGuideOptions = {}): ReviewStop[] {
  const rows = set.items.map(rowOf);
  const own = opts.ownCategories?.length ? new Set(opts.ownCategories.map((c) => c.toLowerCase())) : null;
  const deleted = new Set(rows.filter((r) => r.change === "deleted").map((r) => r.element));
  const created = new Set(rows.filter((r) => r.change === "created" && !deleted.has(r.element)).map((r) => r.element));

  const buckets: Record<Exclude<ReviewStopRule, "group">, Row[]> = { deleted: [], created: [], type_change: [], other_discipline: [], empty_value: [] };
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (deleted.has(r.element)) buckets.deleted.push(r);
    else if (created.has(r.element)) buckets.created.push(r);
    else if (TYPE_FIELDS.has(r.parameter.trim().toLowerCase())) buckets.type_change.push(r);
    else if (own && !r.file && (r.category === null || !own.has(r.category.toLowerCase()))) buckets.other_discipline.push(r);
    else if (!r.file && isEmpty(r.after)) buckets.empty_value.push(r);
    else {
      const key = JSON.stringify([r.category, r.parameter]);
      const g = groups.get(key);
      if (g) g.push(r);
      else groups.set(key, [r]);
    }
  }

  const out: ReviewStop[] = [];
  const els = (rs: Row[]) => new Set(rs.map((r) => r.element)).size;
  const cats = (rs: Row[]) => [...new Set(rs.map((r) => r.category ?? "No category"))].sort(cmp).join(", ");
  const b = buckets;
  if (b.deleted.length) out.push(stop(b.deleted, { title: `Deleted elements (${els(b.deleted)})`, level: "look_closely", rule: "deleted", why: `Deleting ${plural(els(b.deleted), "element")} (${cats(b.deleted)}) also removes what is hosted on or tagged to them. Check each one.` }));
  if (b.created.length) {
    const files = set.target === "files";
    const why = files ? `${plural(els(b.created), "new file")}: nothing was there before. Check what they hold.` : `${plural(els(b.created), "new element")} (${cats(b.created)}). Check where they go and what they are.`;
    out.push(stop(b.created, { title: `${files ? "New files" : "New elements"} (${els(b.created)})`, level: "look_closely", rule: "created", why }));
  }
  if (b.type_change.length) out.push(stop(b.type_change, { title: `Type or family changes (${els(b.type_change)})`, level: "look_closely", rule: "type_change", why: `A new type or family changes size, materials and every type parameter of ${plural(els(b.type_change), "element")}.` }));
  if (b.other_discipline.length) out.push(stop(b.other_discipline, { title: `Other disciplines' elements (${els(b.other_discipline)})`, level: "look_closely", rule: "other_discipline", why: `${cats(b.other_discipline)}: not in this chat's own categories. Check with the discipline that owns them.` }));
  if (b.empty_value.length) out.push(stop(b.empty_value, { title: `Values cleared (${b.empty_value.length})`, level: "look_closely", rule: "empty_value", why: `The new value is empty on ${plural(b.empty_value.length, "change")}: the old value is lost.` }));

  const grouped = [...groups.values()].map((rs) => {
    const { category, parameter } = rs[0]!;
    const pairs = new Set(rs.map((r) => JSON.stringify([r.before, r.after])));
    const n = els(rs);
    const routine = pairs.size === 1 && n > ROUTINE_MIN_ELEMENTS;
    const where = `${category ?? "No category"} · ${parameter}`;
    const why = routine
      ? `The same change on ${plural(n, "element")}: ${shown(rs[0]!.before)} → ${shown(rs[0]!.after)}. A few examples are enough.`
      : `${plural(rs.length, "change")} to ${plural(n, "element")}${pairs.size === 1 ? `, all ${shown(rs[0]!.before)} → ${shown(rs[0]!.after)}` : `, ${plural(pairs.size, "different value change")}`}.`;
    return stop(rs, { title: `${where} (${rs.length})`, level: routine ? "routine" : "normal", rule: "group", category, parameter, why });
  });
  grouped.sort((x, y) => (x.level === y.level ? 0 : x.level === "normal" ? -1 : 1) || y.itemIds.length - x.itemIds.length || cmp(x.title, y.title));
  return [...out, ...grouped];
}
