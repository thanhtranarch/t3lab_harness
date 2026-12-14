/**
 * The family spec (roadmap/y-bim-harness.md BH07, roadmap/z-family-in-chat.md Z.2.1): what a model
 * writes when the user asks for a Revit family. It is data only: named parameters (values with a
 * source, or formulas), reference planes, extrusions between planes and the family's types. The
 * app draws it as a form with a plan and a front view (artifact type `family`); a builder in the
 * Revit add-in makes the `.rfa` from it later. All lengths are mm.
 *
 * This file imports zod only, so artifacts.ts can use it.
 */
import { z } from "zod";

export const FAMILY_SPEC_SCHEMA = "t3lab.familyspec/1";
/** Text of one `family` artifact version, in bytes of UTF-8. */
export const FAMILY_SPEC_MAX_BYTES = 64 * 1024;

/** The Revit categories a spec may name. */
export const FAMILY_CATEGORIES = ["PlumbingFixtures", "GenericModels", "Furniture", "SpecialtyEquipment"] as const;
export type FamilyCategory = (typeof FAMILY_CATEGORIES)[number];
export const FAMILY_PARAMETER_KINDS = ["length", "angle", "yesno", "integer", "material"] as const;
export type FamilyParameterKind = (typeof FAMILY_PARAMETER_KINDS)[number];
export const FAMILY_PARAMETER_SCOPES = ["type", "instance"] as const;
/** The functions a formula may call. */
export const FAMILY_FORMULA_FUNCTIONS = ["if", "min", "max", "abs"] as const;
export const FAMILY_FORMULA_OPERATORS = ["+", "-", "*", "/", "<", ">", "<=", ">=", "=", "<>"] as const;

export const FAMILY_LIMITS = {
  parameters: 64,
  planes: 64,
  solids: 64,
  types: 32,
  /** Characters of one formula. */
  formulaChars: 300,
  /** Nested brackets and calls in one formula. */
  formulaDepth: 24,
  /** The largest length, either sign: 100 m. */
  maxMm: 100_000,
} as const;

/**
 * The format as plain data: fields, choices and limits. Its hash is pinned
 * (FAMILY_SPEC_SCHEMA_HASH), so a change to the format without a new schema id fails a test.
 */
export const FAMILY_SPEC_SHAPE = {
  schema: FAMILY_SPEC_SCHEMA,
  maxBytes: FAMILY_SPEC_MAX_BYTES,
  fields: ["schema", "name", "category", "template", "product", "parameters", "planes", "solids", "types"],
  categories: FAMILY_CATEGORIES,
  product: ["maker", "model", "datasheet"],
  parameter: ["name", "kind", "scope", "value_mm", "value", "formula", "source", "min_mm", "max_mm"],
  kinds: FAMILY_PARAMETER_KINDS,
  scopes: FAMILY_PARAMETER_SCOPES,
  source: [["file", "page"], ["url", "quote"], ["assumed"], ["user"]],
  formula: { functions: FAMILY_FORMULA_FUNCTIONS, operators: FAMILY_FORMULA_OPERATORS },
  plane: ["name", "axis", "at"],
  axes: ["x", "y"],
  solid: ["kind", "profile", "from", "to", "void"],
  solidKinds: ["extrusion"],
  type: ["name", "values_mm"],
  limits: FAMILY_LIMITS,
} as const;

/** `sha256:` + SHA-256 of the canonical JSON of FAMILY_SPEC_SHAPE. */
export const FAMILY_SPEC_SCHEMA_HASH = "sha256:3b6543fc825349c7e7e66663cdfdc50f54c0e624a68a3494a08d61fdf6c848ee";

// ---- Schema --------------------------------------------------------------------------------

/** A parameter or plane name: words of letters, digits and `_`, one space between words. */
export const FAMILY_NAME = /^[A-Za-z][A-Za-z0-9_]*(?: [A-Za-z0-9_]+)*$/;
const NameSchema = z.string().max(60).regex(FAMILY_NAME, "must be words of letters, digits and _, starting with a letter");
const Mm = z.number().finite().min(-FAMILY_LIMITS.maxMm).max(FAMILY_LIMITS.maxMm);
/** A number of mm, or a formula. */
const ExprSchema = z.union([Mm, z.string().min(1).max(FAMILY_LIMITS.formulaChars)]);
export type FamilyExpr = z.infer<typeof ExprSchema>;

const FileRef = z.object({ file: z.string().min(1).max(500), page: z.number().int().min(1).max(100_000) }).strict();

/** Where a value comes from. `user` is set by an edit of the form. */
export const FamilySourceSchema = z.union([
  FileRef,
  z.object({ url: z.string().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "must be an http(s) address"), quote: z.string().min(1).max(500) }).strict(),
  z.object({ assumed: z.literal(true) }).strict(),
  z.object({ user: z.literal(true) }).strict(),
]);
export type FamilySource = z.infer<typeof FamilySourceSchema>;

export const FamilyParameterSchema = z.object({
  name: NameSchema,
  kind: z.enum(FAMILY_PARAMETER_KINDS),
  scope: z.enum(FAMILY_PARAMETER_SCOPES),
  /** A `length` parameter's value. */
  value_mm: Mm.optional(),
  /** The value of any other kind: degrees, true / false, a whole number, a material name. */
  value: z.union([z.number().finite(), z.boolean(), z.string().max(200)]).optional(),
  formula: z.string().min(1).max(FAMILY_LIMITS.formulaChars).optional(),
  source: FamilySourceSchema.optional(),
  /** The range a `length` value and every type's value must stay in. */
  min_mm: Mm.optional(),
  max_mm: Mm.optional(),
}).strict();
export type FamilyParameter = z.infer<typeof FamilyParameterSchema>;

export const FamilyPlaneSchema = z.object({
  name: NameSchema,
  /** `x`: a plane across the width (left / right). `y`: across the depth (front / back). */
  axis: z.enum(["x", "y"]),
  at: ExprSchema,
}).strict();
export type FamilyPlane = z.infer<typeof FamilyPlaneSchema>;

export const FamilySolidSchema = z.object({
  kind: z.literal("extrusion"),
  /** Four plane names: two on x and two on y, in any order. */
  profile: z.array(NameSchema).length(4),
  /** Heights above the reference level. */
  from: ExprSchema,
  to: ExprSchema,
  void: z.boolean().default(false),
}).strict();
export type FamilySolid = z.infer<typeof FamilySolidSchema>;

export const FamilyTypeSchema = z.object({
  name: z.string().trim().min(1).max(100).refine((n) => !/[\r\n\\:{}[\]|;<>?`~]/.test(n), "has a character Revit does not allow in a type name"),
  values_mm: z.record(z.string(), Mm).default({}),
}).strict();
export type FamilyType = z.infer<typeof FamilyTypeSchema>;

export const FamilySpecSchema = z.object({
  schema: z.literal(FAMILY_SPEC_SCHEMA),
  name: z.string().trim().min(1).max(100).refine((n) => !/[\r\n\\/:*?"<>|]/.test(n), "has a character a file name cannot hold"),
  category: z.enum(FAMILY_CATEGORIES),
  /** `null`: the Generic Model template of the running Revit. Else a full path to an `.rft`. */
  template: z.string().min(1).max(500).nullable().default(null),
  product: z.object({
    maker: z.string().max(200).optional(),
    model: z.string().max(200).optional(),
    datasheet: FileRef.optional(),
  }).strict().optional(),
  parameters: z.array(FamilyParameterSchema).min(1).max(FAMILY_LIMITS.parameters),
  planes: z.array(FamilyPlaneSchema).max(FAMILY_LIMITS.planes).default([]),
  solids: z.array(FamilySolidSchema).max(FAMILY_LIMITS.solids).default([]),
  types: z.array(FamilyTypeSchema).min(1).max(FAMILY_LIMITS.types),
}).strict();
export type FamilySpec = z.infer<typeof FamilySpecSchema>;

// ---- Formulas ------------------------------------------------------------------------------

export type FamilyFormulaNode =
  | { k: "num"; v: number }
  | { k: "name"; name: string }
  | { k: "neg"; a: FamilyFormulaNode }
  | { k: "bin"; op: (typeof FAMILY_FORMULA_OPERATORS)[number]; a: FamilyFormulaNode; b: FamilyFormulaNode }
  | { k: "call"; fn: (typeof FAMILY_FORMULA_FUNCTIONS)[number]; args: FamilyFormulaNode[] };

export type FamilyFormulaResult = { ok: true; node: FamilyFormulaNode; names: string[] } | { ok: false; error: string };

type Token = { t: "num"; v: number } | { t: "name"; v: string } | { t: "op"; v: string };

const FUNCTIONS: readonly string[] = FAMILY_FORMULA_FUNCTIONS;
const ARITY: Record<string, [number, number]> = { if: [3, 3], min: [2, 8], max: [2, 8], abs: [1, 1] };

function tokens(src: string): Token[] | string {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    const num = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(src.slice(i));
    if (num) {
      out.push({ t: "num", v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    // A name may have spaces ("Bowl Width"): words are joined until something else follows.
    const name = /^[A-Za-z][A-Za-z0-9_]*(?: [A-Za-z0-9_]+)*/.exec(src.slice(i));
    if (name) {
      out.push({ t: "name", v: name[0] });
      i += name[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      out.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/()<>=,".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    return `"${c}" is not allowed in a formula`;
  }
  return out;
}

/**
 * Reads a formula: numbers, parameter names, `+ - * / ( )`, comparisons and `if`, `min`, `max`,
 * `abs`. Nothing else: no property access, no strings, no other calls. `names` are the
 * parameter names it reads.
 */
export function parseFamilyFormula(src: string): FamilyFormulaResult {
  if (src.length > FAMILY_LIMITS.formulaChars) return { ok: false, error: `a formula may hold at most ${FAMILY_LIMITS.formulaChars} characters` };
  const toks = tokens(src);
  if (typeof toks === "string") return { ok: false, error: toks };
  if (toks.length === 0) return { ok: false, error: "the formula is empty" };
  let i = 0;
  const names = new Set<string>();
  class Bad extends Error {}
  const peek = () => toks[i];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const need = (v: string) => {
    if (!isOp(v)) throw new Bad(`"${v}" is missing`);
    i++;
  };
  const primary = (depth: number): FamilyFormulaNode => {
    if (depth > FAMILY_LIMITS.formulaDepth) throw new Bad("the formula is nested too deep");
    const tk = peek();
    if (!tk) throw new Bad("the formula ends too soon");
    i++;
    if (tk.t === "num") return { k: "num", v: tk.v };
    if (tk.t === "name") {
      if (FUNCTIONS.includes(tk.v) && isOp("(")) {
        i++;
        const args: FamilyFormulaNode[] = [];
        if (!isOp(")")) {
          args.push(cmp(depth + 1));
          while (isOp(",")) {
            i++;
            args.push(cmp(depth + 1));
          }
        }
        need(")");
        const [lo, hi] = ARITY[tk.v]!;
        if (args.length < lo || args.length > hi) throw new Bad(`${tk.v}() takes ${lo === hi ? lo : `${lo} to ${hi}`} values`);
        return { k: "call", fn: tk.v as (typeof FAMILY_FORMULA_FUNCTIONS)[number], args };
      }
      if (isOp("(")) throw new Bad(`${tk.v}() is not a function a formula may call`);
      names.add(tk.v);
      return { k: "name", name: tk.v };
    }
    if (tk.v === "(") {
      const e = cmp(depth + 1);
      need(")");
      return e;
    }
    throw new Bad(`"${tk.v}" is not expected here`);
  };
  const unary = (depth: number): FamilyFormulaNode => {
    if (isOp("-")) {
      i++;
      return { k: "neg", a: unary(depth + 1) };
    }
    return primary(depth);
  };
  const chain = (ops: string[], next: (d: number) => FamilyFormulaNode, once = false) => (depth: number): FamilyFormulaNode => {
    let a = next(depth);
    for (let tk = peek(); tk?.t === "op" && ops.includes(tk.v); tk = peek()) {
      i++;
      const op = tk.v as (typeof FAMILY_FORMULA_OPERATORS)[number];
      a = { k: "bin", op, a, b: next(depth) };
      if (once) break;
    }
    return a;
  };
  const term = chain(["*", "/"], unary);
  const sum = chain(["+", "-"], term);
  const cmp: (d: number) => FamilyFormulaNode = chain(["<", ">", "<=", ">=", "=", "<>"], sum, true);
  try {
    const node = cmp(0);
    if (i < toks.length) throw new Bad(`"${toks[i]!.v}" is not expected here`);
    return { ok: true, node, names: [...names] };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

/** The value of a formula; comparisons give 1 or 0. Throws an Error with a plain message. */
export function evalFamilyFormula(node: FamilyFormulaNode, get: (name: string) => number): number {
  switch (node.k) {
    case "num":
      return node.v;
    case "name":
      return get(node.name);
    case "neg":
      return -evalFamilyFormula(node.a, get);
    case "call": {
      if (node.fn === "if") return evalFamilyFormula(node.args[0]!, get) !== 0 ? evalFamilyFormula(node.args[1]!, get) : evalFamilyFormula(node.args[2]!, get);
      const v = node.args.map((a) => evalFamilyFormula(a, get));
      return node.fn === "min" ? Math.min(...v) : node.fn === "max" ? Math.max(...v) : Math.abs(v[0]!);
    }
    case "bin": {
      const a = evalFamilyFormula(node.a, get);
      const b = evalFamilyFormula(node.b, get);
      switch (node.op) {
        case "+": return a + b;
        case "-": return a - b;
        case "*": return a * b;
        case "/":
          if (b === 0) throw new Error("division by zero");
          return a / b;
        case "<": return a < b ? 1 : 0;
        case ">": return a > b ? 1 : 0;
        case "<=": return a <= b ? 1 : 0;
        case ">=": return a >= b ? 1 : 0;
        case "=": return a === b ? 1 : 0;
        case "<>": return a !== b ? 1 : 0;
      }
    }
  }
}

// ---- Geometry ------------------------------------------------------------------------------

/** One extrusion as a box, mm. x: left to right, y: front to back, z: up. */
export interface FamilyBox {
  /** Its place in `solids`. */
  solid: number;
  x0: number; x1: number;
  y0: number; y1: number;
  z0: number; z1: number;
  void: boolean;
}

export interface FamilyGeometry {
  /** The type the values are of. */
  type: string;
  /** Every numeric parameter's value: mm, degrees, a whole number, or 1 / 0 for yes / no. */
  values: Record<string, number>;
  planes: Record<string, { axis: "x" | "y"; at: number }>;
  boxes: FamilyBox[];
}

export type FamilyGeometryResult = { ok: true; geometry: FamilyGeometry } | { ok: false; errors: string[] };

const round = (n: number) => Math.round(n * 1e6) / 1e6;

function numeric(p: FamilyParameter): number | undefined {
  if (p.kind === "length") return p.value_mm;
  if (typeof p.value === "number") return p.value;
  if (typeof p.value === "boolean") return p.value ? 1 : 0;
  return undefined;
}

/**
 * The sizes of one type (the first when left out): parameter values with the type's own values
 * in place, formulas worked out, planes placed and each extrusion as a box. The spec must have
 * the shape of FamilySpecSchema; every other fault comes back as an error.
 */
export function familyGeometry(spec: FamilySpec, typeName?: string): FamilyGeometryResult {
  const type = typeName === undefined ? spec.types[0] : spec.types.find((t) => t.name === typeName);
  if (!type) return { ok: false, errors: [`There is no type "${typeName}".`] };
  const errors: string[] = [];
  const byName = new Map(spec.parameters.map((p) => [p.name, p]));
  const values: Record<string, number> = {};
  const failed = new Set<string>();
  const busy = new Set<string>();

  const get = (name: string): number => {
    if (Object.prototype.hasOwnProperty.call(values, name)) return values[name]!;
    const p = byName.get(name);
    if (!p) throw new Error(`there is no parameter "${name}"`);
    if (failed.has(name)) throw new Error(`"${name}" has no value`);
    if (busy.has(name)) throw new Error(`"${name}" depends on itself`);
    busy.add(name);
    try {
      let v: number | undefined;
      if (p.formula !== undefined) {
        const f = parseFamilyFormula(p.formula);
        if (!f.ok) throw new Error(f.error);
        v = evalFamilyFormula(f.node, get);
      } else v = Object.prototype.hasOwnProperty.call(type.values_mm, name) ? type.values_mm[name] : numeric(p);
      if (v === undefined || !Number.isFinite(v)) throw new Error(p.kind === "material" ? `"${name}" is a material, not a number` : `"${name}" has no value`);
      return (values[name] = round(v));
    } catch (e) {
      failed.add(name);
      throw e;
    } finally {
      busy.delete(name);
    }
  };
  const expr = (e: FamilyExpr, what: string): number | undefined => {
    try {
      if (typeof e === "number") return e;
      const f = parseFamilyFormula(e);
      if (!f.ok) throw new Error(f.error);
      const v = round(evalFamilyFormula(f.node, get));
      if (!Number.isFinite(v) || Math.abs(v) > FAMILY_LIMITS.maxMm) throw new Error(`${v} mm is outside ±${FAMILY_LIMITS.maxMm} mm`);
      return v;
    } catch (err) {
      errors.push(`${what}: ${(err as Error).message}.`);
      return undefined;
    }
  };

  for (const p of spec.parameters) {
    if (p.kind === "material") continue;
    try {
      get(p.name);
    } catch (e) {
      errors.push(`Parameter "${p.name}": ${(e as Error).message}.`);
    }
  }
  const planes: FamilyGeometry["planes"] = {};
  for (const pl of spec.planes) {
    const at = expr(pl.at, `Plane "${pl.name}"`);
    if (at !== undefined) planes[pl.name] = { axis: pl.axis, at };
  }
  const boxes: FamilyBox[] = [];
  spec.solids.forEach((s, i) => {
    const what = `Solid ${i + 1}`;
    const from = expr(s.from, `${what}, from`);
    const to = expr(s.to, `${what}, to`);
    const placed = s.profile.map((n) => planes[n]);
    if (from === undefined || to === undefined || placed.some((p) => !p)) return;
    const xs = placed.filter((p) => p!.axis === "x").map((p) => p!.at);
    const ys = placed.filter((p) => p!.axis === "y").map((p) => p!.at);
    if (xs.length !== 2 || ys.length !== 2) return;
    const box: FamilyBox = { solid: i, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), z0: Math.min(from, to), z1: Math.max(from, to), void: s.void };
    if (box.x0 === box.x1 || box.y0 === box.y1 || box.z0 === box.z1) errors.push(`${what} has no size in type "${type.name}".`);
    else boxes.push(box);
  });
  return errors.length ? { ok: false, errors } : { ok: true, geometry: { type: type.name, values, planes, boxes } };
}

// ---- Validation ----------------------------------------------------------------------------

export type FamilySpecResult = { ok: true; spec: FamilySpec } | { ok: false; errors: string[] };

const MAX_ERRORS = 20;

/**
 * Checks a value against the format and its rules: unique names, a value or a formula (not
 * both), a source for every value, formulas that only read parameters of this spec with no
 * cycle, extrusions between two x and two y planes, and types whose values stay in range and
 * give every solid a size.
 */
export function checkFamilySpec(value: unknown): FamilySpecResult {
  const parsed = FamilySpecSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.slice(0, MAX_ERRORS).map((i) => `${i.path.join(".") || "spec"}: ${i.message}`) };
  }
  const spec = parsed.data;
  const errors: string[] = [];
  const dup = (names: string[], what: string) => {
    const seen = new Set<string>();
    for (const n of names) {
      if (seen.has(n)) errors.push(`${what} "${n}" is there twice.`);
      seen.add(n);
    }
  };
  dup(spec.parameters.map((p) => p.name), "Parameter");
  dup(spec.planes.map((p) => p.name), "Plane");
  dup(spec.types.map((t) => t.name), "Type");

  const byName = new Map(spec.parameters.map((p) => [p.name, p]));
  const reads = (src: string, what: string): string[] => {
    const f = parseFamilyFormula(src);
    if (!f.ok) {
      errors.push(`${what}: ${f.error}.`);
      return [];
    }
    for (const n of f.names) {
      const p = byName.get(n);
      if (!p) errors.push(`${what}: there is no parameter "${n}".`);
      else if (p.kind === "material") errors.push(`${what}: "${n}" is a material, not a number.`);
    }
    return f.names.filter((n) => byName.has(n));
  };

  const deps = new Map<string, string[]>();
  for (const p of spec.parameters) {
    const what = `Parameter "${p.name}"`;
    if (FUNCTIONS.includes(p.name)) errors.push(`${what}: this name is a formula function.`);
    const own = p.kind === "length" ? p.value_mm : p.value;
    const other = p.kind === "length" ? p.value : p.value_mm;
    if (other !== undefined) errors.push(`${what}: a ${p.kind} takes ${p.kind === "length" ? "value_mm" : "value"}, not ${p.kind === "length" ? "value" : "value_mm"}.`);
    if ((own !== undefined) === (p.formula !== undefined)) errors.push(own !== undefined ? `${what}: give a value or a formula, not both.` : `${what}: it has no value and no formula.`);
    if (own !== undefined && !p.source) errors.push(`${what}: the value has no source (file and page, url and quote, assumed, or user).`);
    if (own !== undefined) {
      const fits = p.kind === "length" || p.kind === "angle" ? typeof own === "number"
        : p.kind === "integer" ? typeof own === "number" && Number.isInteger(own)
        : p.kind === "yesno" ? typeof own === "boolean" : typeof own === "string";
      if (!fits) errors.push(`${what}: the value does not fit the kind ${p.kind}.`);
    }
    if (p.kind === "material" && p.formula !== undefined) errors.push(`${what}: a material cannot have a formula.`);
    if ((p.min_mm !== undefined || p.max_mm !== undefined) && p.kind !== "length") errors.push(`${what}: only a length has min_mm and max_mm.`);
    if (p.min_mm !== undefined && p.max_mm !== undefined && p.min_mm > p.max_mm) errors.push(`${what}: min_mm is above max_mm.`);
    if (p.kind === "length" && p.value_mm !== undefined) {
      if (p.min_mm !== undefined && p.value_mm < p.min_mm) errors.push(`${what}: ${p.value_mm} mm is below its minimum ${p.min_mm} mm.`);
      if (p.max_mm !== undefined && p.value_mm > p.max_mm) errors.push(`${what}: ${p.value_mm} mm is above its maximum ${p.max_mm} mm.`);
    }
    if (p.formula !== undefined) deps.set(p.name, reads(p.formula, what));
  }

  // Cycles: a formula that reads itself through any chain of formulas.
  const state = new Map<string, 1 | 2>();
  const cyclic = new Set<string>();
  const visit = (n: string, path: string[]): void => {
    if (state.get(n) === 2) return;
    if (state.get(n) === 1) {
      const loop = path.slice(path.indexOf(n));
      if (!loop.some((x) => cyclic.has(x))) errors.push(`Formulas go in a circle: ${[...loop, n].join(" → ")}.`);
      loop.forEach((x) => cyclic.add(x));
      return;
    }
    state.set(n, 1);
    for (const d of deps.get(n) ?? []) visit(d, [...path, n]);
    state.set(n, 2);
  };
  for (const n of deps.keys()) visit(n, []);

  const planeAxis = new Map(spec.planes.map((p) => [p.name, p.axis]));
  for (const pl of spec.planes) if (typeof pl.at === "string") reads(pl.at, `Plane "${pl.name}"`);
  spec.solids.forEach((s, i) => {
    const what = `Solid ${i + 1}`;
    if (typeof s.from === "string") reads(s.from, `${what}, from`);
    if (typeof s.to === "string") reads(s.to, `${what}, to`);
    const missing = s.profile.filter((n) => !planeAxis.has(n));
    if (missing.length) return void errors.push(`${what}: there is no plane ${missing.map((n) => `"${n}"`).join(", ")}.`);
    if (new Set(s.profile).size !== 4) return void errors.push(`${what}: the profile names a plane twice.`);
    const x = s.profile.filter((n) => planeAxis.get(n) === "x").length;
    if (x !== 2) errors.push(`${what}: the profile needs two x planes and two y planes.`);
  });

  for (const t of spec.types) {
    for (const [n, v] of Object.entries(t.values_mm)) {
      const p = byName.get(n);
      const what = `Type "${t.name}", ${n}`;
      if (!p) errors.push(`${what}: there is no parameter with this name.`);
      else if (p.kind !== "length" || p.value_mm === undefined) errors.push(`${what}: a type may only set a length that has a value, not a formula.`);
      else if (p.scope !== "type") errors.push(`${what}: this is an instance parameter; a type cannot set it.`);
      else {
        if (p.min_mm !== undefined && v < p.min_mm) errors.push(`${what}: ${v} mm is below the minimum ${p.min_mm} mm.`);
        if (p.max_mm !== undefined && v > p.max_mm) errors.push(`${what}: ${v} mm is above the maximum ${p.max_mm} mm.`);
      }
    }
  }

  // Only a spec with no fault so far is worked out: every type must give every solid a size.
  if (errors.length === 0) {
    for (const t of spec.types) {
      const g = familyGeometry(spec, t.name);
      if (!g.ok) for (const e of g.errors) errors.push(spec.types.length > 1 && !e.includes(`type "${t.name}"`) ? `Type "${t.name}": ${e}` : e);
    }
  }
  const unique = [...new Set(errors)];
  return unique.length ? { ok: false, errors: unique.slice(0, MAX_ERRORS) } : { ok: true, spec };
}

/** Reads the text of a `family` artifact: JSON, then checkFamilySpec. */
export function parseFamilySpec(text: string): FamilySpecResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`The text is not JSON: ${(e as Error).message}`] };
  }
  return checkFamilySpec(value);
}

/** The text a spec is saved as: the same spec always gives the same text. */
export function familySpecText(spec: FamilySpec): string {
  return `${JSON.stringify(spec, null, 2)}\n`;
}
