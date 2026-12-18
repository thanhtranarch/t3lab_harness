/**
 * Small-model profile (roadmap/q-local-model.md Q.6, LM09). A 4B–8B model on this PC gets worse
 * with every extra tool and every long schema, cannot write Code Mode scripts reliably and reads
 * the prompt slowly on a CPU. For such a model the native agent sends fewer tools (the rest stay
 * behind harness__tools_load), lean schemas, one or two worked examples from the project's own
 * recipes, no Code Mode, and keeps the prompt head the same between turns (changing text last).
 * No model id is in this file: "small" is read from where the model runs and its context window.
 */
import type { ToolSpec } from "./provider.js";

export const SMALL_MODEL = {
  /** A local model with a window up to this many tokens (or an unknown window) is small. */
  maxWindow: 32_768,
  /** Full tool definitions per request, by window: up to 8k tokens 6, up to 16k 8, else 12. */
  toolBudget: [
    [8_192, 6],
    [16_384, 8],
    [32_768, 12],
  ] as readonly (readonly [number, number])[],
  /** Characters of a tool's description and of a parameter's description in a lean schema. */
  descChars: 160,
  paramChars: 80,
  /** Worked examples in the instructions. */
  examples: 2,
} as const;

export interface SmallModelProfile {
  /** Full tool definitions per request. */
  maxTools: number;
  window?: number;
}

/** The profile for a model, or undefined when it is not small (a cloud model, or a local one with a big window). */
export function smallModelProfile(o: { local: boolean; window?: number }): SmallModelProfile | undefined {
  if (!o.local) return undefined;
  if (o.window !== undefined && o.window > SMALL_MODEL.maxWindow) return undefined;
  const budget = SMALL_MODEL.toolBudget.find(([w]) => o.window === undefined || o.window <= w)?.[1] ?? SMALL_MODEL.toolBudget.at(-1)![1];
  return { maxTools: o.window === undefined ? SMALL_MODEL.toolBudget[1]![1] : budget, ...(o.window !== undefined ? { window: o.window } : {}) };
}

/** First sentence, at most `max` characters. */
export function firstSentence(text: string, max: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  const dot = one.search(/[.!?](\s|$)/);
  const first = dot > 0 ? one.slice(0, dot + 1) : one;
  return first.length <= max ? first : `${first.slice(0, max - 1).trimEnd()}…`;
}

const DROP_KEYS = new Set(["examples", "example", "default", "title", "$schema", "$comment", "deprecated", "readOnly", "writeOnly"]);

function leanSchema(node: unknown, depth: number): unknown {
  if (Array.isArray(node)) return node.map((x) => leanSchema(x, depth));
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (DROP_KEYS.has(k)) continue;
    if (k === "description" && typeof v === "string") {
      out[k] = firstSentence(v, SMALL_MODEL.paramChars);
      continue;
    }
    if (k === "properties" && v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([p, s]) => [p, leanSchema(s, depth + 1)]));
      continue;
    }
    out[k] = leanSchema(v, depth + 1);
  }
  return out;
}

/** A lean view of a tool for a small model: a short description, short parameter descriptions, no examples or defaults. Names, types, enums and `required` stay. */
export function leanToolSpec(spec: ToolSpec): ToolSpec {
  return { ...spec, description: firstSentence(spec.description ?? "", SMALL_MODEL.descChars), inputSchema: leanSchema(spec.inputSchema, 0) as ToolSpec["inputSchema"] };
}

export interface FewShotExample {
  /** What the person asked (a recipe's title or description). */
  ask: string;
  call: { name: string; args: Record<string, unknown> };
}

/** One or two worked examples for the instructions (put last: they change with the task; the head stays the same). */
export function fewShotText(examples: readonly FewShotExample[], offered: readonly string[]): string {
  const usable = examples.filter((e) => offered.includes(e.call.name)).slice(0, SMALL_MODEL.examples);
  if (!usable.length) return "";
  const lines = usable.map((e) => `Request: ${firstSentence(e.ask, 200)}\nCall: ${e.call.name} ${JSON.stringify(e.call.args)}`);
  return `Examples of a correct tool call in this project:\n${lines.join("\n\n")}`;
}

/**
 * A worked example from a saved recipe: its title is the request, its first tool call the call. Only a
 * call whose argument is a flat object of literals and `input.<name>` (replaced by the input's default,
 * or `<name>`) is used; anything else gives no example rather than a wrong one.
 */
export function recipeExample(r: { title: string; description?: string; script: string; inputs: { properties: Record<string, { default?: unknown }> } }): FewShotExample | undefined {
  const m = /\btools\.([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\(\s*(\{[^{}]*\})?\s*\)/.exec(r.script);
  if (!m) return undefined;
  const args: Record<string, unknown> = {};
  const body = m[3]?.slice(1, -1).trim() ?? "";
  if (body) {
    for (const part of body.split(",").map((x) => x.trim()).filter(Boolean)) {
      const kv = /^([A-Za-z_$][\w$]*|"[^"]*")\s*:\s*(.+)$/.exec(part);
      if (!kv) return undefined;
      const key = kv[1]!.replace(/^"|"$/g, "");
      const v = kv[2]!.trim();
      const input = /^input\.([A-Za-z_]\w*)$/.exec(v);
      if (input) args[key] = r.inputs.properties[input[1]!]?.default ?? `<${input[1]}>`;
      else if (/^"(?:[^"\\]|\\.)*"$/.test(v) || /^-?\d+(\.\d+)?$/.test(v) || v === "true" || v === "false" || v === "null") args[key] = JSON.parse(v);
      else if (/^'(?:[^'\\]|\\.)*'$/.test(v)) args[key] = v.slice(1, -1);
      else return undefined;
    }
  }
  return { ask: r.description ? `${r.title}: ${r.description}` : r.title, call: { name: `${m[1]}__${m[2]}`, args } };
}
