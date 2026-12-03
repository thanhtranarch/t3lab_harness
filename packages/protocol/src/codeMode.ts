/**
 * Code Mode: how CLI mode runs tools (lean.ts). Instead of every tool's JSON Schema in every
 * request and every tool result in the model's context, the model gets two harness tools:
 *
 * - harness__code_search: finds tools and returns short typed signatures;
 * - harness__code_run: runs a JavaScript snippet in the Core's QuickJS sandbox. The snippet calls
 *   the harness tools through `tools.<server>.<name>(args)`; every call goes through the same
 *   permission checks, change sets, guards and events as a direct call. Only what the snippet
 *   prints or returns goes back to the model.
 *
 * This module holds what the Core and the UI share: the tool specs, the instructions, the
 * limits, the signatures built from JSON Schema, the tool search and the result text.
 */
import type { JsonSchema, ToolSpec } from "./provider.js";
import type { ToolRisk } from "./tools.js";

export const CODE_SEARCH_TOOL = "harness__code_search";
export const CODE_RUN_TOOL = "harness__code_run";

/** Limits of one harness__code_run call. */
export const CODE_LIMITS = {
  /** Characters of the snippet. */
  codeChars: 20_000,
  /** Interpreter time of the whole snippet; waiting for tools and approvals does not count. */
  cpuMs: 5_000,
  /** Interpreter time of one burst between two tool calls (the Core's event loop stays free). */
  burstMs: 750,
  /** QuickJS heap. */
  memoryBytes: 64 * 1024 * 1024,
  /** QuickJS stack. */
  stackBytes: 1024 * 1024,
  /** Tool calls of one snippet. */
  calls: 50,
  /** Characters of one tool result handed to the snippet. */
  resultChars: 1_000_000,
  /** Characters of what the snippet prints and returns, before the savers cut it for the model. */
  outputChars: 50_000,
  /** Failed snippets (syntax or runtime errors, not denials) before a run goes back to direct tools. */
  failuresBeforeFallback: 2,
} as const;

/** Signatures returned by one search, by default and at most. */
export const CODE_SEARCH_DEFAULT = 8;
export const CODE_SEARCH_MAX = 20;
const SEARCH_CHARS = 6000;

export const CODE_SEARCH_SPEC: ToolSpec = {
  name: CODE_SEARCH_TOOL,
  description: "Finds harness tools and returns their JavaScript signatures for harness__code_run. Give words of what you need (e.g. \"revit elements parameter\"), or a server name. With no query it lists every server and its tools.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Words of what the tool should do." },
      server: { type: "string", description: "Only tools of this server (e.g. revit, files, drawings)." },
      limit: { type: "integer", minimum: 1, maximum: CODE_SEARCH_MAX },
    },
    additionalProperties: false,
  },
};

export const CODE_RUN_SPEC: ToolSpec = {
  name: CODE_RUN_TOOL,
  description: "Runs JavaScript (the body of an async function) that calls harness tools and prints only what you need. Call tools with `await tools.<server>.<name>({...})`: a JSON result comes back parsed, other results as text; a failed or refused call throws ToolError. Use print(...) or return a value. No files, network, timers or modules: only the tools.",
  inputSchema: {
    type: "object",
    properties: { code: { type: "string", description: "JavaScript: the body of an async function." } },
    required: ["code"],
    additionalProperties: false,
  },
};

export const CODE_SPECS: readonly ToolSpec[] = [CODE_SEARCH_SPEC, CODE_RUN_SPEC];

/** The harness instructions of a Code Mode run; `index` is toolIndex() of the run's tools. */
export function codeInstructions(index: string): string {
  return `Tools are called from JavaScript in this run.
- Write one harness__code_run snippet that does the whole task: call the tools, loop, filter and count in code, and print only the result the user needs (ids, numbers, short lines). Tool results you do not print never reach you.
- Get exact signatures with harness__code_search before you call a tool you have not used in this chat.
- Calls run one at a time. A write asks the user or goes to a change set, as usual; if it is refused, the call throws: stop and say so.
- If the snippet fails, read the error, fix it and run it again.
Tools (server: names):
${index}`;
}

/** The note after failed snippets: the rest of the run uses the tools directly. */
export const CODE_FALLBACK_NOTE = "Scripts are off for the rest of this run because they kept failing. Call the tools directly.";

/* ------------------------------------------------------------------ signatures */

/** A tool as Code Mode sees it: its spec and, when known, its risk class. */
export interface CodeTool {
  spec: ToolSpec;
  risk?: ToolRisk;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** "revit__get_elements" → { server: "revit", name: "get_elements" }. */
export function splitToolId(id: string): { server: string; name: string } {
  const i = id.indexOf("__");
  return i < 0 ? { server: id, name: id } : { server: id.slice(0, i), name: id.slice(i + 2) };
}

/** How the snippet calls a tool: `tools.revit.get_elements` or `call("x__a-b", …)`. */
export function toolAccessor(id: string): string {
  const { server, name } = splitToolId(id);
  return IDENT.test(server) && IDENT.test(name) && server !== name ? `tools.${server}.${name}` : `call(${JSON.stringify(id)}, …)`;
}

/** A TypeScript-like type of a JSON Schema, short; objects are expanded to `depth` levels. */
export function schemaType(s: JsonSchema | undefined, depth = 2): string {
  if (!s || typeof s !== "object") return "any";
  const o = s as Record<string, unknown>;
  if (o.const !== undefined) return JSON.stringify(o.const);
  if (Array.isArray(o.enum)) return o.enum.slice(0, 12).map((v) => JSON.stringify(v)).join(" | ") + (o.enum.length > 12 ? " | …" : "");
  const alt = (Array.isArray(o.anyOf) ? o.anyOf : Array.isArray(o.oneOf) ? o.oneOf : undefined) as JsonSchema[] | undefined;
  if (alt) return [...new Set(alt.map((x) => schemaType(x, depth)))].join(" | ");
  const t = Array.isArray(o.type) ? (o.type as string[]).filter((x) => x !== "null") : o.type;
  if (Array.isArray(t)) return t.map((x) => schemaType({ ...o, type: x } as JsonSchema, depth)).join(" | ");
  if (t === "array") {
    const item = schemaType(o.items as JsonSchema | undefined, depth);
    return item.includes(" ") && !item.startsWith("{") ? `(${item})[]` : `${item}[]`;
  }
  if (t === "object" || o.properties) {
    const props = Object.entries((o.properties ?? {}) as Record<string, JsonSchema>);
    if (!props.length || depth <= 0) return "object";
    const req = new Set(Array.isArray(o.required) ? (o.required as string[]) : []);
    return `{ ${props.map(([k, v]) => `${IDENT.test(k) ? k : JSON.stringify(k)}${req.has(k) ? "" : "?"}: ${schemaType(v, depth - 1)}`).join(", ")} }`;
  }
  if (t === "integer" || t === "number") return "number";
  if (typeof t === "string") return t;
  return "any";
}

/** The first sentence of a description, at most `max` characters. */
function firstSentence(text: string, max = 160): string {
  const one = text.replace(/\s+/g, " ").trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(one);
  const s = m ? m[1]! : one;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const RISK_NOTE: Record<ToolRisk, string> = { read: "read", write: "writes, asks", destructive: "deletes, asks", execute: "runs a program, asks", network: "network, asks" };

/** One line per tool: `await tools.files.read({ path: string }) // read. Reads a text file.` */
export function toolSignature(t: CodeTool): string {
  const args = schemaType(t.spec.inputSchema, 2);
  const call = toolAccessor(t.spec.name);
  const arg = args === "object" ? "{}" : args;
  const head = call.startsWith("call(") ? `call(${JSON.stringify(t.spec.name)}, ${arg})` : `${call}(${arg})`;
  const note = [t.risk ? RISK_NOTE[t.risk] : "", firstSentence(t.spec.description || "")].filter(Boolean).join(". ");
  return `await ${head}${note ? ` // ${note}` : ""}`;
}

/** One line per server with its tool names: what the instructions list. */
export function toolIndex(tools: readonly CodeTool[]): string {
  const by = new Map<string, string[]>();
  for (const t of tools) {
    const { server, name } = splitToolId(t.spec.name);
    by.set(server, [...(by.get(server) ?? []), name]);
  }
  return [...by].map(([s, names]) => `${s}: ${names.join(", ")}`).join("\n");
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

/**
 * Ranks tool specs for a search: words in the name count most, then the description. Only
 * `server`'s tools when given; without words, every tool (of the server) in its order.
 */
export function rankTools<T extends { spec: ToolSpec }>(tools: readonly T[], opts: { query?: string; server?: string }): T[] {
  const server = opts.server?.trim().toLowerCase();
  const pool = server ? tools.filter((t) => splitToolId(t.spec.name).server.toLowerCase() === server) : [...tools];
  const q = words(opts.query ?? "");
  return pool
    .map((t, i) => {
      const name = words(t.spec.name.replace(/__/g, " "));
      const desc = words(t.spec.description || "");
      let score = 0;
      for (const w of q) {
        if (name.includes(w)) score += 3;
        else if (name.some((n) => n.startsWith(w) || w.startsWith(n))) score += 2;
        if (desc.includes(w)) score += 1;
      }
      return { t, i, score };
    })
    .filter((x) => !q.length || x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.t);
}

/** Ranks tools for a search: words in the name count most, then the description. */
export function searchTools(tools: readonly CodeTool[], opts: { query?: string; server?: string; limit?: number }): string {
  const server = opts.server?.trim().toLowerCase();
  if (!words(opts.query ?? "").length && !server) return `No query: every server and its tools.\n${toolIndex(tools)}\nSearch again with words or a server to get signatures.`;
  const scored = rankTools(tools, opts).map((t) => ({ t }));
  const limit = Math.min(Math.max(1, opts.limit ?? CODE_SEARCH_DEFAULT), CODE_SEARCH_MAX);
  const out: string[] = [];
  let chars = 0;
  for (const { t } of scored.slice(0, limit)) {
    const line = toolSignature(t);
    if (chars + line.length > SEARCH_CHARS) break;
    out.push(line);
    chars += line.length + 1;
  }
  if (!out.length) return `No tool matches${opts.query ? ` "${opts.query}"` : ""}${server ? ` on ${server}` : ""}. Servers: ${[...new Set(tools.map((t) => splitToolId(t.spec.name).server))].join(", ")}.`;
  const more = scored.length - out.length;
  return out.join("\n") + (more > 0 ? `\n(${more} more; narrow the query or raise the limit.)` : "");
}

/* ------------------------------------------------------------------ results */

/** What one snippet did, stored on its tool.result (the run view shows it). */
export interface ScriptReport {
  /** Tool calls made (refused ones included). */
  calls: number;
  /** Calls that failed or were refused. */
  failed: number;
  /** Calls the user or a rule did not allow. */
  denied: number;
  /** Interpreter time, ms. */
  cpuMs: number;
  /** The snippet did not run to its end: why. */
  error?: string;
  /** A limit stopped it. */
  limit?: "cpu" | "memory" | "calls" | "output" | "code" | "stopped";
}

/** The text the model gets back from harness__code_run. */
export function formatScriptResult(r: { output: string; value?: string; report: ScriptReport }): string {
  const parts: string[] = [];
  if (r.output) parts.push(r.output.replace(/\n+$/, ""));
  if (r.value) parts.push(r.output ? `→ ${r.value}` : r.value);
  if (r.report.error) parts.push(`Error: ${r.report.error}`);
  const rep = r.report;
  const stats = [`${rep.calls} tool call${rep.calls === 1 ? "" : "s"}`, rep.failed ? `${rep.failed} failed` : "", rep.denied ? `${rep.denied} denied` : "", `${(rep.cpuMs / 1000).toFixed(1)} s`].filter(Boolean).join(", ");
  parts.push(`[script: ${stats}]`);
  if (!r.output && !r.value && !rep.error) parts.splice(parts.length - 1, 0, "(The script printed nothing. Use print(...) or return a value.)");
  return parts.join("\n");
}
