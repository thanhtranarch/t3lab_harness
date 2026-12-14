/**
 * The rule format `t3lab.rules/1` (roadmap/t-bim-knowledge.md T.3.1, card BK02): one JSON file per
 * rule pack. A rule is data a machine can test without a model: it names the facts it reads
 * (`reads`: a fact source and a path in its answer) and a test from a fixed list. No script runs
 * from a rule file.
 *
 * Tests:
 * - lte / gte: a number (or the length of a list) against warn and fail limits.
 * - eq: a value equals `value` (each item of a list, when the facts are a list).
 * - regex, in_table, filled, unique, fields: each item of a list (or its `field`) is tested; the
 *   items that break the rule are counted against `warn` / `fail` (default: any item fails).
 * - count_where: the items that match `where` are counted against `warn` / `fail`.
 *
 * `unit: "percent"` counts as a share of the items looked at. The format is pinned by
 * RULES_SCHEMA_HASH: a change to the schema below changes the hash and fails its test, so a change
 * to the format is made on purpose (and with a new schema version when old files would break).
 */
import { z } from "zod";
import { sha256Hex } from "./schedules.js";

export const RULES_SCHEMA = "t3lab.rules/1";

export const RULE_SEVERITIES = ["info", "minor", "major", "blocker"] as const;
export type RuleSeverity = (typeof RULE_SEVERITIES)[number];

export const RULE_HOSTS = ["revit", "autocad", "ifc", "files"] as const;
export type RuleHost = (typeof RULE_HOSTS)[number];

/** own: we wrote it; standard: name, part and clause given by a reviewer (no quoted text); company: their BEP; imported: Model Checker or IDS file, with its hash. */
export const RULE_SOURCE_KINDS = ["own", "standard", "company", "imported"] as const;
export type RuleSourceKind = (typeof RULE_SOURCE_KINDS)[number];

export const RULE_OPS = ["lte", "gte", "eq", "regex", "in_table", "filled", "unique", "fields", "count_where"] as const;
export type RuleOp = (typeof RULE_OPS)[number];

/** Score points per failed rule (T.5.3); a warn counts half. A pack may give its own. */
export const DEFAULT_RULE_WEIGHTS: Record<RuleSeverity, number> = { blocker: 15, major: 6, minor: 2, info: 0 };

const RULE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
const TABLE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;
/** A fact source (snake_case, e.g. a read tool's name), then a path of keys or list indexes. */
const READS = /^[a-z][a-z0-9_]{0,59}(\.[^.\s][^.]{0,119})*$/;
const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^sha256:[0-9a-f]{64}$/;

const regexText = z
  .string()
  .min(1)
  .max(500)
  .refine((s) => {
    try {
      new RegExp(s, "u");
      return true;
    } catch {
      return false;
    }
  }, "Not a valid regular expression");
const flags = z.string().regex(/^[imsu]{0,4}$/, "Flags may be i, m, s, u");
const scalar = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);
const limit = z.number().min(0).max(1e12);
const tableId = z.string().regex(TABLE_ID, "Bad table id");
/** How many items may break an item test: more than `warn` warns, more than `fail` fails. */
const itemLimits = { warn: limit.optional(), fail: limit.default(0), unit: z.enum(["count", "percent"]).default("count") };

const LteSchema = z.object({ op: z.literal("lte"), warn: limit.optional(), fail: limit }).strict();
const GteSchema = z.object({ op: z.literal("gte"), warn: limit.optional(), fail: limit }).strict();
const EqSchema = z.object({ op: z.literal("eq"), value: scalar, ...itemLimits }).strict();
const RegexSchema = z.object({ op: z.literal("regex"), pattern: regexText, flags: flags.optional(), ...itemLimits }).strict();
const InTableSchema = z.object({ op: z.literal("in_table"), table: tableId, ...itemLimits }).strict();
const FilledSchema = z.object({ op: z.literal("filled"), ...itemLimits }).strict();
/** unique: no two items share a value; `within` groups the items first (e.g. Mark per category). */
const UniqueSchema = z.object({ op: z.literal("unique"), within: z.string().min(1).max(120).optional(), ...itemLimits }).strict();

const fieldName = z.string().trim().min(1).max(60);
/** One field of a name (T.6.1): a fixed list, a code table, a pattern, or a number of `digits` digits. */
export const NameFieldSchema = z.discriminatedUnion("type", [
  z.object({ name: fieldName, type: z.literal("list"), values: z.array(z.string().min(1).max(60)).min(1).max(500) }).strict(),
  z.object({ name: fieldName, type: z.literal("table"), table: tableId }).strict(),
  z.object({ name: fieldName, type: z.literal("pattern"), pattern: regexText }).strict(),
  z.object({ name: fieldName, type: z.literal("number"), digits: z.number().int().min(1).max(12) }).strict(),
]);
export type NameField = z.infer<typeof NameFieldSchema>;
const FieldsSchema = z.object({ op: z.literal("fields"), separator: z.string().min(1).max(5), fields: z.array(NameFieldSchema).min(1).max(20), ...itemLimits }).strict();

export const WHERE_OPS = ["eq", "ne", "regex", "in", "filled", "empty", "gt", "lt"] as const;
const WhereSchema = z
  .object({ field: z.string().min(1).max(120).optional(), is: z.enum(WHERE_OPS), value: z.union([scalar, z.array(scalar).max(500)]).optional() })
  .strict()
  .superRefine((w, ctx) => {
    const needs = w.is !== "filled" && w.is !== "empty";
    if (needs && w.value === undefined) ctx.addIssue({ code: "custom", path: ["value"], message: `"${w.is}" needs a value` });
    if (w.is === "in" && !Array.isArray(w.value)) ctx.addIssue({ code: "custom", path: ["value"], message: '"in" needs a list' });
    if ((w.is === "gt" || w.is === "lt") && typeof w.value !== "number") ctx.addIssue({ code: "custom", path: ["value"], message: `"${w.is}" needs a number` });
    if (w.is === "regex" && (typeof w.value !== "string" || !regexText.safeParse(w.value).success)) ctx.addIssue({ code: "custom", path: ["value"], message: '"regex" needs a valid regular expression' });
  });
const CountWhereSchema = z.object({ op: z.literal("count_where"), where: WhereSchema, ...itemLimits }).strict();

export const RuleTestSchema = z
  .discriminatedUnion("op", [LteSchema, GteSchema, EqSchema, RegexSchema, InTableSchema, FilledSchema, UniqueSchema, FieldsSchema, CountWhereSchema])
  .superRefine((t, ctx) => {
    if ("unit" in t && t.unit === "percent" && (t.fail > 100 || (t.warn ?? 0) > 100)) ctx.addIssue({ code: "custom", path: ["fail"], message: "A percent is at most 100" });
    if (t.warn === undefined) return;
    if (t.op === "gte" ? t.warn < t.fail : t.warn > t.fail) ctx.addIssue({ code: "custom", path: ["warn"], message: t.op === "gte" ? "warn must be at least fail" : "warn must not be more than fail" });
  });
export type RuleTest = z.infer<typeof RuleTestSchema>;

export const RuleSourceSchema = z
  .object({
    kind: z.enum(RULE_SOURCE_KINDS),
    ref: z.string().trim().min(1).max(300),
    /** imported: the hash of the file the rule came from. */
    hash: z.string().regex(SHA256, "sha256:<64 hex>").optional(),
  })
  .strict();

export const RuleSchema = z
  .object({
    id: z.string().regex(RULE_ID, "Rule ids are letters, digits, '_', '.', '-' (at most 40)"),
    title: z.string().trim().min(1).max(200),
    host: z.enum(RULE_HOSTS),
    reads: z.string().max(400).regex(READS, 'reads is "<source>.<path>", e.g. "model_health_stats.cadImports"'),
    /** Item tests: the property of each item to test (a dotted path); default the item itself. */
    field: z.string().min(1).max(120).optional(),
    test: RuleTestSchema,
    severity: z.enum(RULE_SEVERITIES),
    disciplines: z.array(z.string().trim().min(1).max(30)).max(30).optional(),
    why: z.string().trim().max(1000).optional(),
    fix: z.string().trim().max(1000).optional(),
    source: RuleSourceSchema,
    reviewed: z.string().regex(DAY, "YYYY-MM-DD").optional(),
    enabled: z.boolean().default(true),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.source.kind === "imported" && !r.source.hash) ctx.addIssue({ code: "custom", path: ["source", "hash"], message: "An imported rule keeps the hash of its file" });
    if (r.source.kind === "standard" && !r.reviewed) ctx.addIssue({ code: "custom", path: ["reviewed"], message: "A rule from a standard needs the date a reviewer read it" });
  });
export type Rule = z.infer<typeof RuleSchema>;

export const RulePackSchema = z
  .object({
    schema: z.literal(RULES_SCHEMA),
    pack: z.string().regex(PACK_ID, "Pack ids are lower-case letters, digits and '-'"),
    version: z.string().regex(SEMVER, "version is MAJOR.MINOR.PATCH"),
    title: z.string().trim().min(1).max(200).optional(),
    /** Score points per severity (T.5.3); default DEFAULT_RULE_WEIGHTS. */
    weights: z.object({ info: limit, minor: limit, major: limit, blocker: limit }).strict().optional(),
    /** Code tables (layer d) the rules use by name: in_table and fields of type "table". */
    tables: z.record(tableId, z.array(z.string().max(200)).max(10_000)).optional(),
    rules: z.array(RuleSchema).min(1).max(1000),
  })
  .strict()
  .superRefine((p, ctx) => {
    const ids = new Set<string>();
    p.rules.forEach((r, i) => {
      if (ids.has(r.id)) ctx.addIssue({ code: "custom", path: ["rules", i, "id"], message: `Two rules have the id "${r.id}"` });
      ids.add(r.id);
      const tables = r.test.op === "in_table" ? [r.test.table] : r.test.op === "fields" ? r.test.fields.flatMap((f) => (f.type === "table" ? [f.table] : [])) : [];
      for (const t of tables) if (!p.tables?.[t]) ctx.addIssue({ code: "custom", path: ["rules", i, "test"], message: `Table "${t}" is not in the pack` });
    });
  });
export type RulePack = z.infer<typeof RulePackSchema>;

/** Parses a pack file's JSON; the errors say where ("rules.3.test.fail: …"). */
export function parseRulePack(input: unknown): { ok: true; pack: RulePack } | { ok: false; errors: string[] } {
  const r = RulePackSchema.safeParse(input);
  if (r.success) return { ok: true, pack: r.data };
  return { ok: false, errors: r.error.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`) };
}

/* ── Overrides ── */

/** A project's change to one rule (T.3.1): off, other limits or severity, always with a reason (for the audit log). */
export const RuleOverrideSchema = z
  .object({
    rule: z.string().regex(RULE_ID),
    off: z.boolean().optional(),
    warn: limit.optional(),
    fail: limit.optional(),
    severity: z.enum(RULE_SEVERITIES).optional(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type RuleOverride = z.infer<typeof RuleOverrideSchema>;

/**
 * The pack with the overrides applied. `unknown` lists overrides of rules the pack does not have;
 * `refused` those whose new limits break the test (warn above fail …): those rules keep their limits.
 */
export function applyRuleOverrides(pack: RulePack, overrides: readonly RuleOverride[]): { pack: RulePack; applied: RuleOverride[]; unknown: string[]; refused: { rule: string; message: string }[] } {
  const out = structuredClone(pack);
  const applied: RuleOverride[] = [];
  const unknown: string[] = [];
  const refused: { rule: string; message: string }[] = [];
  for (const o of overrides) {
    const i = out.rules.findIndex((r) => r.id === o.rule);
    if (i < 0) {
      unknown.push(o.rule);
      continue;
    }
    const r = out.rules[i]!;
    const test = { ...r.test } as Record<string, unknown>;
    if (o.warn !== undefined) test.warn = o.warn;
    if (o.fail !== undefined) test.fail = o.fail;
    const t = RuleTestSchema.safeParse(test);
    if (!t.success) {
      refused.push({ rule: o.rule, message: t.error.issues[0]?.message ?? "Bad limits" });
      continue;
    }
    out.rules[i] = { ...r, test: t.data, ...(o.severity ? { severity: o.severity } : {}), ...(o.off !== undefined ? { enabled: !o.off } : {}) };
    applied.push(o);
  }
  return { pack: out, applied, unknown, refused };
}

/* ── The pinned schema hash ── */

type ZodDefLike = { typeName?: string; [k: string]: unknown };

/** A plain description of a Zod schema (keys, types, limits, enums), for the schema hash. */
export function zodShape(schema: z.ZodTypeAny): unknown {
  const def = schema._def as ZodDefLike;
  const checks = (def.checks as { kind: string; value?: unknown; regex?: RegExp; inclusive?: boolean }[] | undefined)?.map((c) => ({ kind: c.kind, ...(c.value !== undefined ? { value: c.value } : {}), ...(c.regex ? { regex: c.regex.source } : {}) }));
  switch (def.typeName) {
    case "ZodObject": {
      const shape = (schema as z.ZodObject<z.ZodRawShape>).shape;
      return { object: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, zodShape(v as z.ZodTypeAny)])), unknownKeys: def.unknownKeys };
    }
    case "ZodString":
      return { string: checks ?? [] };
    case "ZodNumber":
      return { number: checks ?? [] };
    case "ZodBoolean":
      return "boolean";
    case "ZodNull":
      return "null";
    case "ZodLiteral":
      return { literal: def.value };
    case "ZodEnum":
      return { enum: def.values };
    case "ZodUnion":
    case "ZodDiscriminatedUnion":
      return { union: (def.options as z.ZodTypeAny[]).map(zodShape), ...(def.discriminator ? { by: def.discriminator } : {}) };
    case "ZodArray":
      return { array: zodShape(def.type as z.ZodTypeAny), min: (def.minLength as { value: number } | null)?.value ?? null, max: (def.maxLength as { value: number } | null)?.value ?? null };
    case "ZodRecord":
      return { record: zodShape(def.valueType as z.ZodTypeAny), key: zodShape(def.keyType as z.ZodTypeAny) };
    case "ZodOptional":
      return { optional: zodShape(def.innerType as z.ZodTypeAny) };
    case "ZodNullable":
      return { nullable: zodShape(def.innerType as z.ZodTypeAny) };
    case "ZodDefault":
      return { default: (def.defaultValue as () => unknown)(), of: zodShape(def.innerType as z.ZodTypeAny) };
    case "ZodEffects":
      // A refinement's code cannot be hashed; its place in the schema can.
      return { refined: zodShape(def.schema as z.ZodTypeAny) };
    default:
      return { other: def.typeName ?? "?" };
  }
}

/** JSON with keys sorted (team.ts has the same; not imported, as team.ts imports checks.ts, which imports this file). */
function sortedJson(v: unknown): string {
  if (v === undefined || v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(sortedJson).join(",")}]`;
  const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${sortedJson(x)}`).join(",")}}`;
}

/** The hash of the format as the schema above defines it. */
export function rulesSchemaHash(): string {
  return `sha256:${sha256Hex(sortedJson({ schema: RULES_SCHEMA, pack: zodShape(RulePackSchema), override: zodShape(RuleOverrideSchema) }))}`;
}

/**
 * The pinned hash of `t3lab.rules/1`. A test compares it with rulesSchemaHash(): change the schema
 * on purpose, then update this value (and the schema version when old files would no longer parse).
 */
export const RULES_SCHEMA_HASH = "sha256:e1217941d1c08f80269112eb304ad4757555c9b6a4d88e926e51de6d9f6528f9";
