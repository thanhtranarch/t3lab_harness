/**
 * Information container naming (card BK10) and CDE states (card BK11).
 *
 * checkContainerName says, field by field, why a name does not fit the project's template, and
 * suggestContainerName proposes a fixed name when only the form is wrong (case, separators, a
 * missing leading zero, a file extension). A suggestion is given only when it fits every field: we
 * never guess a code the team did not choose.
 *
 * cdeLockFor finds the Published or Archived folder a write would land in (the Runner refuses it),
 * and reviewCde lists the project's files by state with the status code and revision problems.
 */
import {
  CDE_LOCKED_STATES,
  DEFAULT_CONTAINER_NAMING,
  cdeStateOf,
  tableCode,
  type CdeSettings,
  type CdeState,
  type ContainerNaming,
  type NameField,
} from "@t3lab/protocol";

export interface FieldResult {
  name: string;
  value: string;
  ok: boolean;
  problem?: string;
}

export interface NameResult {
  /** The name as given. */
  input: string;
  /** The name that was checked (file extension and folder removed). */
  name: string;
  ok: boolean;
  /** Each field and how it did; empty when the name has the wrong number of fields. */
  fields: FieldResult[];
  /** The first problem, in words. */
  problem?: string;
  /** A fixed name that fits every field, when only the form was wrong. */
  suggestion?: string;
}

const codesOf = (t: ContainerNaming, table: string): string[] => (t.tables?.[table] ?? []).map(tableCode);

/** Why one field value does not fit, or undefined. */
export function fieldProblem(f: NameField, value: string, t: ContainerNaming): string | undefined {
  if (!value) return "is empty";
  switch (f.type) {
    case "list":
      return f.values.includes(value) ? undefined : `is not one of ${f.values.slice(0, 8).join(", ")}${f.values.length > 8 ? " …" : ""}`;
    case "table": {
      const codes = codesOf(t, f.table);
      return codes.includes(value) ? undefined : codes.length ? `is not a code of table ${f.table}` : `table ${f.table} has no codes yet`;
    }
    case "pattern":
      return new RegExp(f.pattern, "u").test(value) ? undefined : `does not match ${f.pattern}`;
    case "number":
      return new RegExp(`^\\d{${f.digits}}$`).test(value) ? undefined : `is not a ${f.digits}-digit number`;
  }
}

/** The name without folder and file extension ("a/b/X-Y.pdf" → "X-Y"). Only a short extension with a letter counts (".0102" is a field). */
export function baseName(input: string): string {
  const file = input.replace(/\\/g, "/").split("/").pop() ?? input;
  return file.replace(/\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,5}$/, "");
}

function fieldsOf(name: string, t: ContainerNaming): FieldResult[] | string {
  const parts = name.split(t.separator);
  if (parts.length !== t.fields.length) {
    return `has ${parts.length} ${parts.length === 1 ? "field" : "fields"}, expected ${t.fields.length} (${t.fields.map((f) => f.name).join(t.separator)})`;
  }
  return t.fields.map((f, i) => {
    const value = parts[i]!;
    const problem = fieldProblem(f, value, t);
    return { name: f.name, value, ok: !problem, ...(problem ? { problem } : {}) };
  });
}

/** Checks one name against the template. `stripExtension` (default true) removes the folder and the file extension first. */
export function checkContainerName(input: string, t: ContainerNaming = DEFAULT_CONTAINER_NAMING, o: { stripExtension?: boolean } = {}): NameResult {
  const name = o.stripExtension === false ? input.trim() : baseName(input.trim());
  const r = fieldsOf(name, t);
  let out: NameResult;
  if (typeof r === "string") out = { input, name, ok: false, fields: [], problem: `"${name}" ${r}` };
  else {
    const bad = r.find((f) => !f.ok);
    out = { input, name, ok: !bad, fields: r, ...(bad ? { problem: `Field "${bad.name}" is "${bad.value}": it ${bad.problem}` } : {}) };
  }
  if (!out.ok) {
    const s = suggestContainerName(name, t);
    if (s && s !== name) out.suggestion = s;
  }
  return out;
}

/**
 * A fixed name when the form is wrong: upper case, any of space _ . – — or a repeated separator
 * becomes the template's separator, number fields get leading zeros. Undefined when the fixed name
 * still does not fit (a wrong or unknown code is the team's to choose).
 */
export function suggestContainerName(input: string, t: ContainerNaming = DEFAULT_CONTAINER_NAMING): string | undefined {
  const sepEsc = t.separator.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const split = new RegExp(`(?:${sepEsc}|[\\s_.\\u2013\\u2014-])+`, "u");
  let parts = baseName(input.trim()).split(split).filter(Boolean);
  // A list or table value written in lower case is still the code; patterns of our template are upper case.
  parts = parts.map((p) => p.toUpperCase());
  if (parts.length !== t.fields.length) return undefined;
  parts = parts.map((p, i) => {
    const f = t.fields[i]!;
    if (f.type === "number" && /^\d+$/.test(p) && p.length < f.digits) return p.padStart(f.digits, "0");
    if (f.type === "list") return f.values.find((v) => v.toUpperCase() === p) ?? p;
    return p;
  });
  const name = parts.join(t.separator);
  const r = fieldsOf(name, t);
  return typeof r !== "string" && r.every((f) => f.ok) ? name : undefined;
}

/** The value of a named field of a name, when the name has the template's fields. */
export function fieldValue(name: string, t: ContainerNaming, field: string): string | undefined {
  const parts = baseName(name).split(t.separator);
  if (parts.length !== t.fields.length) return undefined;
  const i = t.fields.findIndex((f) => f.name.toLowerCase() === field.toLowerCase());
  return i < 0 ? undefined : parts[i];
}

/* ---------------- CDE states (BK11) ---------------- */

export interface CdeLock {
  path: string;
  state: CdeState;
  folder: string;
}

/** The first path that lands in a Published or Archived folder, or undefined. Paths relative to the project folder. */
export function cdeLockFor(cde: CdeSettings | undefined, paths: readonly string[]): CdeLock | undefined {
  if (!cde?.folders.length) return undefined;
  for (const p of paths) {
    const s = cdeStateOf(p, cde.folders);
    if (s && CDE_LOCKED_STATES.includes(s.state)) return { path: p, state: s.state, folder: s.folder };
  }
  return undefined;
}

export interface CdeFileRow {
  path: string;
  state: CdeState | null;
  status?: string;
  revision?: string;
  problems: string[];
}

/**
 * Each file's CDE state from its folder, and, when the project names the fields, whether its status
 * code belongs to that state and its revision has the state's form. Files in no mapped folder have
 * state null and no problem (the project decides which folders are in the CDE).
 */
export function reviewCde(paths: readonly string[], cde: CdeSettings, t: ContainerNaming | undefined): CdeFileRow[] {
  return paths.map((path) => {
    const s = cdeStateOf(path, cde.folders);
    const row: CdeFileRow = { path, state: s?.state ?? null, problems: [] };
    if (!s || !t) return row;
    const status = cde.statusField ? fieldValue(path, t, cde.statusField) : undefined;
    const revision = cde.revisionField ? fieldValue(path, t, cde.revisionField) : undefined;
    if (status !== undefined) row.status = status;
    if (revision !== undefined) row.revision = revision;
    if (cde.statusField && status === undefined) row.problems.push(`no "${cde.statusField}" field: the name does not have the template's fields`);
    if (status !== undefined && cde.statusCodes?.length) {
      const code = cde.statusCodes.find((c) => c.code === status);
      if (!code) row.problems.push(`status "${status}" is not one of the project's status codes`);
      else if (code.state !== s.state) row.problems.push(`status "${status}" belongs to ${code.state}, but the file is in a ${s.state} folder (${s.folder})`);
    }
    const form = cde.revisions?.[s.state];
    if (form && revision !== undefined && !new RegExp(form, "u").test(revision)) row.problems.push(`revision "${revision}" does not have the ${s.state} form ${form}`);
    return row;
  });
}
