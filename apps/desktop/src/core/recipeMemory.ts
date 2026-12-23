import type { BusEvent, RecipeInfo, RecipeInputValue } from "@t3lab/protocol";
import { CODE_RUN_TOOL } from "@t3lab/protocol";

/**
 * "Run again" for recipes: the inputs of a run, and the last inputs of each recipe on this PC
 * (localStorage, per project). Secrets are never stored; blocked storage just means no memory.
 */
const KEY = "t3.recipeInputs";
const MAX_PROJECTS = 10;
const MAX_RECIPES = 20;
const MAX_VALUE = 1000;
const MAX_ENTRY = 4000;

type Entry = { at: number; values: Record<string, string>; types: Record<string, string> };
type Store = Record<string, Record<string, Entry>>;

/** Words of an input's name, title or description that mark it as a secret. */
const SECRET_WORDS = new Set(["password", "passwd", "passwords", "pwd", "pass", "passphrase", "secret", "secrets", "token", "tokens", "key", "keys", "apikey", "credential", "credentials", "auth", "authorization", "cookie", "bearer", "pat", "pin"]);
const SECRET_PART = /password|passphrase|secret|token|apikey|api[ _-]key|credential|mật khẩu|bí mật/i;
/** Values that are a key or token whatever the input is called. */
const SECRET_VALUE = /^(?:sk[-_]|ghp_|gho_|ghs_|github_pat_|xox[abprs]-|AKIA|AIza|eyJ[\w-]+\.)|^bearer\s|-----BEGIN |(?:password|pwd|secret|token|api_?key)\s*[=:]\s*\S|\/\/[^/\s:@]+:[^/\s@]+@/i;
/** A long run of letters and digits with no space or path separator. */
const OPAQUE = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9+=_-]{32,}$/;

export function looksSecret(name: string, p: { title?: string; description?: string } | undefined, value: string): boolean {
  const text = [name, p?.title ?? "", p?.description ?? ""].join(" ");
  const words = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return SECRET_PART.test(text) || words.some((w) => SECRET_WORDS.has(w)) || SECRET_VALUE.test(value.trim()) || OPAQUE.test(value.trim());
}

/** The values that still fit the recipe's inputs, as the form holds them; the others are dropped. */
export function fitValues(r: RecipeInfo, values: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, p] of Object.entries(r.inputs.properties)) {
    if (!Object.hasOwn(values, name)) continue;
    const v = values[name];
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") continue;
    const s = String(v);
    if (!s) continue;
    if (p.type === "boolean" && s !== "true" && s !== "false") continue;
    if (p.type === "number" && !Number.isFinite(Number(s))) continue;
    out[name] = s;
  }
  return out;
}

function read(): Store {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Store) : {};
  } catch {
    return {};
  }
}

const newest = <T>(o: Record<string, T>, at: (v: T) => number, max: number): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort((a, b) => at(b[1]) - at(a[1])).slice(0, max));
const lastUse = (recipes: Record<string, Entry>) => Math.max(0, ...Object.values(recipes).map((e) => e.at));

/** Keeps the inputs a recipe was just started with. */
export function rememberInputs(projectId: string, r: RecipeInfo, inputs: Record<string, RecipeInputValue>, at = Date.now()): void {
  const values: Record<string, string> = {};
  const types: Record<string, string> = {};
  let size = 0;
  for (const [name, v] of Object.entries(fitValues(r, inputs))) {
    const p = r.inputs.properties[name]!;
    if (v.length > MAX_VALUE || size + v.length > MAX_ENTRY || looksSecret(name, p, v)) continue;
    size += v.length;
    values[name] = v;
    types[name] = p.type;
  }
  const all = read();
  all[projectId] = newest({ ...all[projectId], [r.id]: { at, values, types } }, (e) => e.at, MAX_RECIPES);
  try {
    localStorage.setItem(KEY, JSON.stringify(newest(all, lastUse, MAX_PROJECTS)));
  } catch {
    // Storage full or blocked: the recipe still runs, it just is not remembered.
  }
}

/** The remembered inputs of a recipe of this project that still fit it. */
export function rememberedInputs(projectId: string, r: RecipeInfo): Record<string, string> {
  const e = read()[projectId]?.[r.id];
  if (!e?.values || typeof e.values !== "object") return {};
  const out = fitValues(r, e.values);
  for (const [name, v] of Object.entries(out)) {
    const p = r.inputs.properties[name]!;
    if (e.types?.[name] !== p.type || looksSecret(name, p, v)) delete out[name];
  }
  return out;
}

/** The recipes of a project, the last used on this PC first; the others keep their order. */
export function recentFirst<T extends { id: string }>(projectId: string, recipes: readonly T[]): T[] {
  const used = read()[projectId] ?? {};
  return [...recipes].sort((a, b) => (used[b.id]?.at ?? 0) - (used[a.id]?.at ?? 0));
}

/** The inputs a recipe run got, from its own events (the Core puts them on the script's call). */
export function runInputs(events: readonly BusEvent[]): Record<string, unknown> | undefined {
  for (const e of events) {
    if (e.type !== "tool.call") continue;
    const p = e.payload as { toolId?: string; parentCallId?: string; args?: { input?: unknown } | null };
    const input = p.args?.input;
    if (p.toolId === CODE_RUN_TOOL && !p.parentCallId && input && typeof input === "object") return input as Record<string, unknown>;
  }
  return undefined;
}
