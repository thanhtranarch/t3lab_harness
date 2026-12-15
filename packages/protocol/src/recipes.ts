/**
 * Recipes (roadmap/y-bim-harness.md, BH03–BH05): the Code Mode script of a run that worked, saved
 * with typed inputs, run again later without a model. A recipe runs in the same QuickJS sandbox as
 * harness__code_run and every tool call goes through the same permission checks, previews and change
 * sets, so running it again costs 0 tokens and gives up no control.
 *
 * This module holds what the Core and the UI share: the file format (t3lab.recipe/1), the string
 * literals of a script that may become inputs, the rewrite of a script with those inputs, input
 * checks, drift (a pinned tool is gone or its input schema changed) and the run's risk.
 */
import { z } from "zod";
import { CODE_LIMITS } from "./codeMode.js";
import { ClientRequestIdSchema } from "./idempotency.js";
import { sha256Hex } from "./schedules.js";
import { canonicalJson } from "./team.js";
import type { ToolRisk } from "./tools.js";

export const RECIPE_SCHEMA = "t3lab.recipe/1";
/** Where a project keeps its recipes, under its folder: one `<id>.json` file per recipe. */
export const RECIPE_DIR = ".t3lab/recipes";
/** A recipe id: also its file name, so no dots, slashes or capitals. */
export const RECIPE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** An input name: the script reads it as `input.<name>`. */
export const RECIPE_INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
/** The actor id prefix of a recipe run: `recipe:<id>`. */
export const RECIPE_ACTOR_PREFIX = "recipe:";
/** At most this many inputs per recipe. */
export const RECIPE_MAX_INPUTS = 20;
/**
 * The first run of a recipe in a project asks and previews each change even when the chat is on
 * Auto or Accept edits; once a run of it ends without an error there, later runs follow the chat's mode
 * (appendix Y, QBH default, open). Set to false to let the mode apply from the first run.
 */
export const RECIPE_PREVIEW_FIRST_RUN = true;

const InputValueSchema = z.union([z.string().max(2000), z.number(), z.boolean()]);
export type RecipeInputValue = z.infer<typeof InputValueSchema>;

export const RecipeInputSchema = z.object({
  type: z.enum(["string", "number", "boolean"]),
  title: z.string().max(200).optional(),
  description: z.string().max(1000).optional(),
  default: InputValueSchema.optional(),
});
export type RecipeInput = z.infer<typeof RecipeInputSchema>;

/** The inputs as a JSON Schema object, so a recipe can be offered as a tool later. */
export const RecipeInputsSchema = z.object({
  type: z.literal("object"),
  properties: z.record(z.string().regex(RECIPE_INPUT_NAME), RecipeInputSchema).refine((p) => Object.keys(p).length <= RECIPE_MAX_INPUTS, `At most ${RECIPE_MAX_INPUTS} inputs`),
  required: z.array(z.string().regex(RECIPE_INPUT_NAME)).max(RECIPE_MAX_INPUTS).optional(),
});
export type RecipeInputs = z.infer<typeof RecipeInputsSchema>;

const RISKS = ["read", "write", "destructive", "execute", "network"] as const satisfies readonly ToolRisk[];
const PIN = /^sha256:[0-9a-f]{64}$/;

export const RecipeSchema = z.object({
  schema: z.literal(RECIPE_SCHEMA),
  id: z.string().regex(RECIPE_ID, "Lower-case letters, digits and hyphens, at most 64"),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  /** The highest risk class of the tools the script calls: a read-only recipe also runs in Read-only. */
  risk: z.enum(RISKS),
  inputs: RecipeInputsSchema,
  /** The body of an async function, as harness__code_run runs it; reads its inputs as `input.<name>`. */
  script: z.string().min(1).max(CODE_LIMITS.codeChars),
  /** The tools the script called when it was saved, each with the hash of its input schema. */
  pins: z.record(z.string().min(1).max(300), z.string().regex(PIN)),
  /** Checks while it runs: it stops before the call that would go past them. */
  expect: z.object({
    maxCalls: z.number().int().min(1).max(CODE_LIMITS.calls).optional(),
    maxWrites: z.number().int().min(0).max(CODE_LIMITS.calls).optional(),
  }).optional(),
  /** The run it came from. */
  provenance: z.object({
    conversationId: z.string().max(100),
    runId: z.string().max(100),
    callId: z.string().max(200),
    model: z.string().max(300).optional(),
    savedAt: z.string().max(40),
  }),
});
export type Recipe = z.infer<typeof RecipeSchema>;

/** A recipe as lists show it: no script. */
export type RecipeInfo = Pick<Recipe, "id" | "title" | "description" | "risk" | "inputs"> & { savedAt: string; tools: string[] };

export const recipeInfo = (r: Recipe): RecipeInfo => ({
  id: r.id, title: r.title, ...(r.description ? { description: r.description } : {}), risk: r.risk, inputs: r.inputs, savedAt: r.provenance.savedAt, tools: Object.keys(r.pins),
});

/* ------------------------------------------------------------------ literals */

/** A string literal in a script, with its place (end is exclusive, quotes included). */
export interface ScriptLiteral {
  start: number;
  end: number;
  /** Its value; literals with escapes or line breaks are found but not offered. */
  value: string;
  plain: boolean;
}

const REGEX_BEFORE = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const REGEX_WORDS = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

/**
 * The string literals of a script ('…' and "…"), skipping comments, regular expressions and the
 * text of template literals (their `${…}` parts are scanned). A small scanner, not a parser: the
 * Core also compiles a rewritten script before it saves it.
 */
export function scriptLiterals(code: string): ScriptLiteral[] {
  const out: ScriptLiteral[] = [];
  let i = 0;
  /** The last thing that was not space or a comment, to tell a regular expression from a division. */
  let prev = "";
  const word = /[A-Za-z0-9_$]/;

  const scanString = (q: string): void => {
    const start = i;
    i++;
    let plain = true;
    while (i < code.length && code[i] !== q) {
      if (code[i] === "\\") {
        plain = false;
        i += 2;
        continue;
      }
      if (code[i] === "\n") {
        plain = false;
        break;
      }
      i++;
    }
    i++;
    out.push({ start, end: Math.min(i, code.length), value: code.slice(start + 1, Math.min(i, code.length) - 1), plain });
    prev = q;
  };

  const scanRegex = (): void => {
    i++;
    let cls = false;
    while (i < code.length && code[i] !== "\n") {
      const c = code[i]!;
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "[") cls = true;
      else if (c === "]") cls = false;
      else if (c === "/" && !cls) break;
      i++;
    }
    i++;
    while (i < code.length && /[a-z]/i.test(code[i]!)) i++;
    prev = "/re";
  };

  /** Code until a `}` at depth 0 (inside `${…}`) or the end. */
  const scanCode = (inTemplate: boolean): void => {
    let depth = 0;
    while (i < code.length) {
      const c = code[i]!;
      const n = code[i + 1];
      if (c === "/" && n === "/") {
        while (i < code.length && code[i] !== "\n") i++;
        continue;
      }
      if (c === "/" && n === "*") {
        const close = code.indexOf("*/", i + 2);
        i = close < 0 ? code.length : close + 2;
        continue;
      }
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      if (c === "'" || c === '"') {
        scanString(c);
        continue;
      }
      if (c === "`") {
        scanTemplate();
        continue;
      }
      if (c === "/" && (prev === "" || REGEX_BEFORE.has(prev) || REGEX_WORDS.has(prev))) {
        scanRegex();
        continue;
      }
      if (c === "{") depth++;
      if (c === "}") {
        if (inTemplate && depth === 0) {
          i++;
          return;
        }
        depth--;
      }
      if (word.test(c)) {
        const s = i;
        while (i < code.length && word.test(code[i]!)) i++;
        prev = code.slice(s, i);
        continue;
      }
      prev = c;
      i++;
    }
  };

  const scanTemplate = (): void => {
    i++;
    while (i < code.length && code[i] !== "`") {
      if (code[i] === "\\") {
        i += 2;
        continue;
      }
      if (code[i] === "$" && code[i + 1] === "{") {
        i += 2;
        prev = "{";
        scanCode(true);
        continue;
      }
      i++;
    }
    i++;
    prev = "`";
  };

  scanCode(false);
  return out;
}

/** The tools a script names in its text: `tools.<server>.<name>` and `call("<id>", …)`. */
export function scriptToolRefs(code: string): string[] {
  const out = new Set<string>();
  for (const m of code.matchAll(/\btools\.([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/g)) out.add(`${m[1]}__${m[2]}`);
  for (const l of scriptLiterals(code)) if (l.plain && /\bcall\(\s*$/.test(code.slice(Math.max(0, l.start - 20), l.start))) out.add(l.value);
  return [...out];
}

/** A value of the script that may become an input, with every place it appears. */
export interface LiteralCandidate {
  value: string;
  count: number;
  /** A name for the input, from the words around its first use (`level: "L1"` → level). */
  suggestedName: string;
}

/** The plain string literals of a script that may become inputs, one per value, in order of first use. */
export function literalCandidates(code: string): LiteralCandidate[] {
  const by = new Map<string, LiteralCandidate>();
  const used = new Set<string>();
  for (const l of scriptLiterals(code)) {
    if (!l.plain || !l.value.trim() || l.value.length > 500) continue;
    const c = by.get(l.value);
    if (c) {
      c.count++;
      continue;
    }
    const before = code.slice(Math.max(0, l.start - 60), l.start);
    const key = /([A-Za-z_][A-Za-z0-9_]*)["']?\s*:\s*$/.exec(before)?.[1];
    let name = key && RECIPE_INPUT_NAME.test(key) ? key : `value${by.size + 1}`;
    for (let k = 2; used.has(name); k++) name = `${key ?? "value"}${k}`;
    used.add(name);
    by.set(l.value, { value: l.value, count: 1, suggestedName: name });
  }
  return [...by.values()];
}

/** One literal value the user turned into an input. */
export interface RecipeParam {
  value: string;
  name: string;
  title?: string;
}

/**
 * The script with every plain literal of each param's value replaced by `input.<name>`, and the
 * inputs (type string, the old value as default). Throws on a bad or repeated name, or a value that
 * is not a literal of the script.
 */
export function parameterize(code: string, params: readonly RecipeParam[]): { script: string; inputs: RecipeInputs } {
  if (params.length > RECIPE_MAX_INPUTS) throw new Error(`At most ${RECIPE_MAX_INPUTS} inputs.`);
  const names = new Set<string>();
  const byValue = new Map<string, RecipeParam>();
  for (const p of params) {
    if (!RECIPE_INPUT_NAME.test(p.name)) throw new Error(`"${p.name}" is not a valid input name: letters, digits and _, starting with a letter or _.`);
    if (names.has(p.name)) throw new Error(`Two inputs are named "${p.name}".`);
    if (byValue.has(p.value)) throw new Error(`The value "${p.value}" is given twice.`);
    names.add(p.name);
    byValue.set(p.value, p);
  }
  const lits = scriptLiterals(code).filter((l) => l.plain && byValue.has(l.value));
  for (const p of params) if (!lits.some((l) => l.value === p.value)) throw new Error(`"${p.value}" is not a text value of the script.`);
  let script = "";
  let at = 0;
  for (const l of lits) {
    script += `${code.slice(at, l.start)}input.${byValue.get(l.value)!.name}`;
    at = l.end;
  }
  script += code.slice(at);
  const properties: RecipeInputs["properties"] = {};
  for (const p of params) properties[p.name] = { type: "string", default: p.value, ...(p.title?.trim() ? { title: p.title.trim() } : {}) };
  return { script, inputs: { type: "object", properties, required: params.map((p) => p.name) } };
}

/* ------------------------------------------------------------------ inputs */

/**
 * The inputs a run gets: the given values over the defaults, checked against the recipe. Returns the
 * values, or the problems (unknown name, wrong type, missing required value).
 */
export function resolveRecipeInputs(inputs: RecipeInputs, given: Record<string, unknown> = {}): { ok: true; values: Record<string, RecipeInputValue> } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const values: Record<string, RecipeInputValue> = {};
  for (const k of Object.keys(given)) if (!inputs.properties[k]) errors.push(`Unknown input: ${k}.`);
  for (const [name, def] of Object.entries(inputs.properties)) {
    const v = given[name] ?? def.default;
    if (v === undefined || v === null || (typeof v === "string" && !v.trim() && def.type === "string" && inputs.required?.includes(name))) {
      if (inputs.required?.includes(name)) errors.push(`${def.title ?? name} is required.`);
      continue;
    }
    if (def.type === "number" && typeof v === "string" && v.trim() && Number.isFinite(Number(v))) values[name] = Number(v);
    else if (def.type === "boolean" && (v === "true" || v === "false")) values[name] = v === "true";
    else if (typeof v !== def.type) errors.push(`${def.title ?? name} must be a ${def.type}.`);
    else if (typeof v === "string" && v.length > 2000) errors.push(`${def.title ?? name} is longer than 2000 characters.`);
    else values[name] = v as RecipeInputValue;
  }
  return errors.length ? { ok: false, errors } : { ok: true, values };
}

/** The script a run executes: the inputs as a frozen `input` object, then the recipe's script. */
export function recipeProgram(script: string, values: Record<string, RecipeInputValue>): string {
  return `const input = Object.freeze(${JSON.stringify(values)});\n${script}`;
}

/* ------------------------------------------------------------------ parse, validate */

/** Checks the schema cannot make: inputs the script reads are declared, required ones exist, defaults fit their type. */
export function validateRecipe(r: Pick<Recipe, "inputs" | "script">): string[] {
  const errors: string[] = [];
  const props = r.inputs.properties;
  for (const name of r.inputs.required ?? []) if (!props[name]) errors.push(`Required input "${name}" is not declared.`);
  for (const [name, def] of Object.entries(props)) {
    if (def.default !== undefined && typeof def.default !== def.type) errors.push(`The default of "${name}" is not a ${def.type}.`);
  }
  const read = new Set<string>();
  for (const m of r.script.matchAll(/\binput\.([A-Za-z_][A-Za-z0-9_]*)/g)) read.add(m[1]!);
  for (const name of read) if (!props[name]) errors.push(`The script reads input.${name}, which is not declared.`);
  return errors;
}

/**
 * A recipe file's text as a recipe: JSON, then the t3lab.recipe/1 schema, then validateRecipe.
 * The error names the first problems with their place in the file.
 */
export function parseRecipe(text: string): { ok: true; recipe: Recipe } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `Not JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  const schema = (json as { schema?: unknown } | null)?.schema;
  if (typeof schema === "string" && schema !== RECIPE_SCHEMA) return { ok: false, error: `Unsupported recipe format ${schema}; this version reads ${RECIPE_SCHEMA}.` };
  const parsed = RecipeSchema.safeParse(json);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`).join("; ") };
  const errors = validateRecipe(parsed.data);
  return errors.length ? { ok: false, error: errors.join(" ") } : { ok: true, recipe: parsed.data };
}

/* ------------------------------------------------------------------ pins, drift, risk */

/**
 * A tool's pin in a recipe: `sha256:` and the SHA-256 of its input schema as canonical JSON (keys
 * sorted). Pure, so the Core, the UI and the CLI give the same pin. Changing this changes every pin
 * and so makes every saved recipe drift: recipes.test.ts holds a fixed value.
 */
export function recipePin(inputSchema: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(inputSchema ?? null))}`;
}

/**
 * The idempotency key of one write a recipe run makes: the run's key (its clientRequestId, or the
 * run id) and the write's place in the run. The same script and inputs make the same writes in the
 * same order, so each write of a run has its own key and a resent run is told apart from a new one.
 */
export function recipeWriteKey(runKey: string, n: number): string {
  return `${runKey}:w${n}`;
}

/** What changed since a recipe was saved: a pinned tool is gone, or its input schema changed. */
export interface RecipeDrift {
  toolId: string;
  kind: "missing" | "changed";
}

/** Drift of a recipe against the tools now: `pinOf` gives a tool's current pin, or undefined when it is gone. */
export function recipeDrift(recipe: Pick<Recipe, "pins">, pinOf: (toolId: string) => string | undefined): RecipeDrift[] {
  const out: RecipeDrift[] = [];
  for (const [toolId, pin] of Object.entries(recipe.pins)) {
    const now = pinOf(toolId);
    if (now === undefined) out.push({ toolId, kind: "missing" });
    else if (now !== pin) out.push({ toolId, kind: "changed" });
  }
  return out;
}

/** The drift as one sentence for the user and the run's error. */
export function driftText(d: readonly RecipeDrift[]): string {
  const gone = d.filter((x) => x.kind === "missing").map((x) => x.toolId);
  const changed = d.filter((x) => x.kind === "changed").map((x) => x.toolId);
  return [
    "The recipe needs repair, so it did not run.",
    gone.length ? `Tools no longer available: ${gone.join(", ")}.` : "",
    changed.length ? `Tools whose inputs changed since it was saved: ${changed.join(", ")}.` : "",
    "Connect the app it used, or run the task with the assistant again and save a new recipe.",
  ].filter(Boolean).join(" ");
}

const RISK_RANK: Record<ToolRisk, number> = { read: 0, write: 1, network: 2, execute: 3, destructive: 4 };

/** The highest risk of the tools a recipe calls ("read" for none). */
export function recipeRisk(risks: readonly (ToolRisk | undefined)[]): ToolRisk {
  let top: ToolRisk = "read";
  for (const r of risks) if (r && RISK_RANK[r] > RISK_RANK[top]) top = r;
  return top;
}

/** An id from a title: "Check door Fire Rating" → check-door-fire-rating. */
export function recipeIdFrom(title: string): string {
  const s = title.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/, "");
  return s || "recipe";
}

/* ------------------------------------------------------------------ RPC */

export const RecipeParamSchema = z.object({
  value: z.string().min(1).max(500),
  name: z.string().regex(RECIPE_INPUT_NAME),
  title: z.string().max(200).optional(),
});

export const RecipeRequestSchemas = {
  /** The recipes of a project (its folder's .t3lab/recipes). */
  "recipe.list": z.object({ projectId: z.string().min(1).max(100) }),
  "recipe.get": z.object({ projectId: z.string().min(1).max(100), id: z.string().regex(RECIPE_ID) }),
  /**
   * What "Save as recipe" offers for one harness__code_run call of a run: its script, the text
   * values that may become inputs, the tools it called and its risk. Reads only.
   */
  "recipe.draft": z.object({ conversationId: z.string().min(1).max(100), callId: z.string().min(1).max(200) }),
  /** Saves a recipe from a harness__code_run call. The user's action: UI only, an agent never saves one. */
  "recipe.save": z.object({
    conversationId: z.string().min(1).max(100),
    callId: z.string().min(1).max(200),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(2000).optional(),
    id: z.string().regex(RECIPE_ID).optional(),
    params: z.array(RecipeParamSchema).max(RECIPE_MAX_INPUTS).default([]),
    /** Overwrite a recipe with the same id; otherwise a new id is picked. */
    replace: z.boolean().optional(),
  }),
  "recipe.delete": z.object({ projectId: z.string().min(1).max(100), id: z.string().regex(RECIPE_ID) }),
  /** Runs a recipe in this chat, without a model. Its writes ask, preview and stage as usual. */
  "recipe.run": z.object({
    clientRequestId: ClientRequestIdSchema,
    conversationId: z.string().min(1).max(100),
    id: z.string().regex(RECIPE_ID),
    inputs: z.record(z.string().regex(RECIPE_INPUT_NAME), InputValueSchema).default({}),
  }),
} as const;

export interface RecipeDraft {
  script: string;
  candidates: LiteralCandidate[];
  tools: string[];
  risk: ToolRisk;
  /** A title from the user's message of that run. */
  title: string;
  /** Tools that cannot be pinned now (gone since the run): saving is refused. */
  missing: string[];
}

export interface RecipeResults {
  "recipe.list": RecipeInfo[];
  "recipe.get": Recipe;
  "recipe.draft": RecipeDraft;
  "recipe.save": Recipe;
  "recipe.delete": { ok: boolean };
  "recipe.run": { runId: string; messageId: string };
}
