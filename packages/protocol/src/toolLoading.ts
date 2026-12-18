/**
 * Tools on demand for the native agent. With many tool servers connected (Revit, AutoCAD and
 * their MCP twins: 290 tools, about 73K tokens of JSON Schema), sending every definition in
 * every request takes most of a model's window before the user says anything. Instead:
 *
 * - a compact tool index (server, name, a short summary) goes with the harness instructions;
 * - a small core set is always loaded: the Files tools, ask_user, skills and knowledge search,
 *   and the tools the project uses most (within a token budget);
 * - harness__tools_load adds full definitions for the tools the model asks for, by name or by
 *   words. A tool stays loaded for the rest of the chat: the loaded set is read back from the
 *   conversation (tools called and tools loaded), so the Core keeps no state of its own.
 *
 * A call to a tool of the index that is not loaded still runs (through the same permission checks):
 * loading only decides which definitions are sent, never what the model may call.
 */
import type { ChatMessage, ToolSpec } from "./provider.js";
import { estimateToolSpecs } from "./autoModel.js";
import { rankTools, splitToolId } from "./codeMode.js";

export const TOOLS_LOAD_TOOL = "harness__tools_load";

export const TOOL_LOADING = {
  /** Tool definitions up to this many tokens are all sent, as before (too few to save anything). */
  minTokens: 10_000,
  /** Characters of the tool index; summaries get shorter, then go, to stay under it. */
  indexChars: 14_000,
  /** Tokens of always-loaded definitions; the project's frequent tools are added while they fit. */
  coreTokens: 2_500,
  /** The project's most used tools considered for the core set. */
  frequent: 6,
  /** Names one harness__tools_load call may load. */
  perCall: 20,
  /** Tools a search loads, by default and at most. */
  searchDefault: 5,
  searchMax: 10,
} as const;

/** Servers whose tools are always loaded. */
export const CORE_TOOL_SERVERS: readonly string[] = ["files"];
/** Tools always loaded when the run has them. */
export const CORE_TOOLS: readonly string[] = ["hub__ask_user", "skills__use", "knowledge__search", "hub__agents_list", "hub__agent_delegate", "hub__subagents_run"];

export const TOOLS_LOAD_SPEC: ToolSpec = {
  name: TOOLS_LOAD_TOOL,
  description:
    "Loads tools from the tool index so you can call them: their full definitions are in your tool list from your next turn and stay for the rest of this chat. " +
    "Give exact names as server__name (e.g. revit__query_elements), or words of what you need to load the best matches.",
  inputSchema: {
    type: "object",
    properties: {
      names: { type: "array", items: { type: "string" }, maxItems: TOOL_LOADING.perCall, description: "Tool names as server__name, from the tool index." },
      query: { type: "string", description: "Words of what the tool should do; loads the best matches." },
      server: { type: "string", description: "Only tools of this server (with query, or alone for its first tools)." },
      limit: { type: "integer", minimum: 1, maximum: TOOL_LOADING.searchMax, description: `Tools a search loads (default ${TOOL_LOADING.searchDefault}).` },
    },
    additionalProperties: false,
  },
};

/* ------------------------------------------------------------------ index */

/** The first sentence of a description in at most `max` characters, cut at a word. */
export function toolSummary(description: string, max: number): string {
  if (max <= 0) return "";
  const one = description.replace(/\s+/g, " ").trim();
  // "e.g." and "i.e." do not end a sentence.
  const m = /^(.+?(?<!\b(?:e\.g|i\.e|etc|approx))[.!?])(\s|$)/.exec(one);
  const s = (m ? m[1]! : one).replace(/;/g, ",");
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[\s,.:;-]+$/, "")}…`;
}

interface Group {
  server: string;
  tools: ToolSpec[];
}

function groups(specs: readonly ToolSpec[]): Group[] {
  const by = new Map<string, ToolSpec[]>();
  for (const s of specs) {
    const { server } = splitToolId(s.name);
    by.set(server, [...(by.get(server) ?? []), s]);
  }
  return [...by].map(([server, tools]) => ({ server, tools }));
}

/** A server whose tools are mostly an earlier server's (an add-in and its MCP twin): listed by difference. */
function twinOf(g: Group, before: Group[]): { of: Group; without: string[]; extra: ToolSpec[] } | undefined {
  if (g.tools.length < 5) return undefined;
  const mine = new Set(g.tools.map((t) => splitToolId(t.name).name));
  for (const o of before) {
    const theirs = new Set(o.tools.map((t) => splitToolId(t.name).name));
    const shared = [...mine].filter((n) => theirs.has(n)).length;
    if (shared >= 5 && shared >= 0.8 * mine.size && shared >= 0.8 * theirs.size) {
      return { of: o, without: [...theirs].filter((n) => !mine.has(n)), extra: g.tools.filter((t) => !theirs.has(splitToolId(t.name).name)) };
    }
  }
  return undefined;
}

function render(gs: Group[], summary: number): string {
  const line = (t: ToolSpec) => {
    const { name } = splitToolId(t.name);
    const s = toolSummary(t.description || "", summary);
    return s ? `${name}: ${s}` : name;
  };
  const list = (tools: ToolSpec[]) => (summary > 0 ? tools.map((t) => `- ${line(t)}`).join("\n") : tools.map(line).join(", "));
  const out: string[] = [];
  const seen: Group[] = [];
  for (const g of gs) {
    const twin = twinOf(g, seen);
    seen.push(g);
    if (twin) {
      const head = `${g.server} (${g.tools.length}): the ${twin.of.server} tools, called ${g.server}__<name>${twin.without.length ? `, without ${twin.without.join(", ")}` : ""}`;
      out.push(twin.extra.length ? `${head}; also:${summary > 0 ? "\n" : " "}${list(twin.extra)}` : head);
    } else {
      out.push(`${g.server} (${g.tools.length}):${summary > 0 ? "\n" : " "}${list(g.tools)}`);
    }
  }
  return out.join("\n");
}

/** Summary lengths tried, longest first, until the index fits. */
const SUMMARY_STEPS = [120, 90, 64, 40, 0];

/**
 * Every tool of the run by server: name and the start of its description, shorter summaries
 * (then none) when the index would pass `maxChars`. Same tools, same text: the request prefix
 * stays the same from turn to turn.
 */
export function toolIndexText(specs: readonly ToolSpec[], maxChars: number = TOOL_LOADING.indexChars): string {
  const gs = groups(specs);
  let text = "";
  for (const n of SUMMARY_STEPS) {
    text = render(gs, n);
    if (text.length <= maxChars) return text;
  }
  return text;
}

/** The instructions that come with the index. */
export function toolIndexInstructions(index: string): string {
  return `Tool index: every harness tool you may use, by server. Only the loaded ones have their full definition in your tool list. Before you call another one, load it with ${TOOLS_LOAD_TOOL} (exact server__name, or words to search); it is in your tool list from your next turn and stays loaded for this chat. Load only what the task needs, several at once when you know them.
${index}`;
}

/* ------------------------------------------------------------------ loading */

const LOADED_LINE = /^Loaded: (.+)$/m;

/** The tools this chat has loaded so far: every tool it called and every tool harness__tools_load loaded. */
export function loadedTools(history: readonly ChatMessage[]): Set<string> {
  const out = new Set<string>();
  const loads = new Set<string>();
  for (const m of history) {
    for (const p of m.parts) {
      if (p.type === "tool_call") {
        if (p.name === TOOLS_LOAD_TOOL) loads.add(p.id);
        else out.add(p.name);
      } else if (p.type === "tool_result" && loads.has(p.callId)) {
        const text = p.content.map((c) => (c.type === "text" ? c.text : "")).join("");
        const line = LOADED_LINE.exec(text)?.[1];
        if (line) for (const n of line.replace(/\.$/, "").split(/,\s*/)) if (n.trim()) out.add(n.trim());
      }
    }
  }
  return out;
}

/** What one request offers when tools load on demand. */
export interface ToolLoadPlan {
  /** Definitions sent: the core set, the loaded tools and harness__tools_load. */
  offered: ToolSpec[];
  /** Instructions with the index of every tool. */
  instructions: string;
  /** Tools of the run with their definition sent (harness__tools_load not counted). */
  loaded: number;
  /** Tools of the run in the index. */
  indexed: number;
}

/**
 * The tools of one request: undefined when the definitions are few enough to send them all
 * (nothing changes then). `used`: loadedTools() of the chat; `frequent`: the project's most used
 * tools, most used first.
 */
export function planToolLoading(all: readonly ToolSpec[], o: { used?: Iterable<string>; frequent?: readonly string[]; minTokens?: number; maxTools?: number; query?: string } = {}): ToolLoadPlan | undefined {
  const byName = new Map(all.map((s) => [s.name, s]));
  if (o.maxTools !== undefined) {
    // A small model (smallModel.ts, LM09): at most maxTools definitions whatever their size; the tools this
    // chat loaded last first, then those that match the message's words, then the project's frequent ones,
    // then the core set. The rest stay in the index.
    if (!all.length || all.length <= o.maxTools) return undefined;
    const keep = new Set<string>();
    const core = all.filter((s) => CORE_TOOL_SERVERS.includes(splitToolId(s.name).server) || CORE_TOOLS.includes(s.name)).map((s) => s.name);
    const matching = o.query ? rankTools(all.map((spec) => ({ spec })), { query: o.query }).map((t) => t.spec.name) : [];
    for (const name of [...[...(o.used ?? [])].reverse(), ...matching, ...(o.frequent ?? []), ...core]) {
      if (keep.size >= o.maxTools) break;
      if (byName.has(name)) keep.add(name);
    }
    const loaded = all.filter((s) => keep.has(s.name));
    return { offered: [...loaded, TOOLS_LOAD_SPEC], instructions: toolIndexInstructions(toolIndexText(all)), loaded: loaded.length, indexed: all.length };
  }
  if (!all.length || estimateToolSpecs([...all]) <= (o.minTokens ?? TOOL_LOADING.minTokens)) return undefined;
  const keep = new Set(all.filter((s) => CORE_TOOL_SERVERS.includes(splitToolId(s.name).server) || CORE_TOOLS.includes(s.name)).map((s) => s.name));
  let tokens = estimateToolSpecs(all.filter((s) => keep.has(s.name)));
  let added = 0;
  for (const name of o.frequent ?? []) {
    if (added >= TOOL_LOADING.frequent) break;
    const s = byName.get(name);
    if (!s || keep.has(name)) continue;
    const t = estimateToolSpecs([s]);
    if (tokens + t > TOOL_LOADING.coreTokens) continue;
    keep.add(name);
    tokens += t;
    added++;
  }
  for (const name of o.used ?? []) if (byName.has(name)) keep.add(name);
  const loaded = all.filter((s) => keep.has(s.name));
  return { offered: [...loaded, TOOLS_LOAD_SPEC], instructions: toolIndexInstructions(toolIndexText(all)), loaded: loaded.length, indexed: all.length };
}

/** Answers one harness__tools_load call: the tools it loads and the text for the model. */
export function resolveToolLoad(all: readonly ToolSpec[], args: unknown): { loaded: string[]; text: string } {
  const a = (args && typeof args === "object" ? args : {}) as { names?: unknown; query?: unknown; server?: unknown; limit?: unknown };
  const names = Array.isArray(a.names) ? a.names.filter((n): n is string => typeof n === "string" && !!n.trim()).slice(0, TOOL_LOADING.perCall) : [];
  const query = typeof a.query === "string" ? a.query.trim() : "";
  const server = typeof a.server === "string" ? a.server.trim() : "";
  if (!names.length && !query && !server) return { loaded: [], text: "Nothing loaded. Give names (server__name, from the tool index) or a query." };
  const byName = new Map(all.map((s) => [s.name, s]));
  const byLower = new Map(all.map((s) => [s.name.toLowerCase(), s]));
  const out: ToolSpec[] = [];
  const notes: string[] = [];
  const add = (s: ToolSpec) => {
    if (!out.includes(s)) out.push(s);
  };
  for (const raw of names) {
    const n = raw.trim();
    const exact = byName.get(n) ?? byLower.get(n.toLowerCase());
    if (exact) {
      add(exact);
      continue;
    }
    // A bare name: the tool of that name on whichever server has it, if only one does.
    const short = n.includes("__") ? undefined : n.toLowerCase();
    const hits = short ? all.filter((s) => splitToolId(s.name).name.toLowerCase() === short) : [];
    if (hits.length === 1) add(hits[0]!);
    else if (hits.length > 1) notes.push(`${n} is on several servers: ${hits.map((s) => s.name).join(", ")}. Give the full name.`);
    else notes.push(`${n}: no such tool. Use names from the tool index.`);
  }
  if (query || server) {
    const limit = Math.min(Math.max(1, typeof a.limit === "number" ? Math.floor(a.limit) : TOOL_LOADING.searchDefault), TOOL_LOADING.searchMax);
    const found = rankTools(all.map((spec) => ({ spec })), { ...(query ? { query } : {}), ...(server ? { server } : {}) }).slice(0, limit);
    if (found.length) for (const f of found) add(f.spec);
    else notes.push(`No tool matches${query ? ` "${query}"` : ""}${server ? ` on ${server}` : ""}.`);
  }
  if (!out.length) return { loaded: [], text: ["Nothing loaded.", ...notes].join("\n") };
  const lines = out.map((s) => `- ${s.name}: ${toolSummary(s.description || "", 160)}`);
  return {
    loaded: out.map((s) => s.name),
    text: [`Loaded: ${out.map((s) => s.name).join(", ")}`, "They are in your tool list from your next turn.", ...lines, ...notes].join("\n"),
  };
}
