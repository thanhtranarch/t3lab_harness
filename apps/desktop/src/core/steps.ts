import { CODE_RUN_TOOL, CODE_SEARCH_TOOL, type ToolRisk } from "@t3lab/protocol";
import type { Lang, MessageKey } from "../i18n";
import { isArtifactWrite, orchestrationOfCall, type ThreadState, type ThreadTool } from "./thread";

/**
 * Tool calls as steps a person reads: "Installing a Python package: ezdxf", never the raw command.
 * The kind comes from the ACP tool kind (`agent__execute`), the MCP server, or the harness tool.
 */
export type StepKind = "command" | "pipInstall" | "pkgInstall" | "script" | "searchFiles" | "read" | "edit" | "delete" | "move" | "web" | "fetch" | "think" | "revit" | "autocad" | "knowledge" | "drawings" | "other";

export const STEP_LABEL: Record<StepKind, MessageKey> = {
  command: "steps.command", pipInstall: "steps.pipInstall", pkgInstall: "steps.pkgInstall", script: "steps.script", searchFiles: "steps.searchFiles",
  read: "steps.read", edit: "steps.edit", delete: "steps.delete", move: "steps.move", web: "steps.web", fetch: "steps.fetch", think: "steps.think",
  revit: "steps.revit", autocad: "steps.autocad", knowledge: "steps.knowledge", drawings: "steps.drawings", other: "steps.other",
};

/** "Ran 6 commands": the label of a group of the same kind. */
export const GROUP_LABEL: Record<StepKind, MessageKey> = {
  command: "steps.gCommand", pipInstall: "steps.gPipInstall", pkgInstall: "steps.gPkgInstall", script: "steps.gScript", searchFiles: "steps.gSearchFiles",
  read: "steps.gRead", edit: "steps.gEdit", delete: "steps.gDelete", move: "steps.gMove", web: "steps.gWeb", fetch: "steps.gFetch", think: "steps.gThink",
  revit: "steps.gRevit", autocad: "steps.gAutocad", knowledge: "steps.gKnowledge", drawings: "steps.gDrawings", other: "steps.gOther",
};

export interface Step {
  kind: StepKind;
  /** A short target: a file name, a package, a host, a tool. Empty when there is none. */
  target: string;
}

const base = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p;
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const shortCut = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The command line of an execute call, from its args or its title. */
function commandOf(t: StepInput): string {
  const a = (t.args ?? {}) as Record<string, unknown>;
  const cmd = str(a.command) ?? (Array.isArray(a.command) ? a.command.join(" ") : undefined) ?? str(a.cmd) ?? str(a.script);
  return (cmd ?? t.name ?? "").trim();
}

/** A command line in plain words. */
export function commandStep(cmd: string): Step {
  const c = cmd.replace(/^(?:cmd(?:\.exe)?\s+\/c|powershell(?:\.exe)?(?:\s+-\w+(?:\s+\S+)?)*\s+-command|pwsh(?:\s+-\w+)*\s+-c(?:ommand)?|bash\s+-lc?|sh\s+-c)\s+/i, "").replace(/^["']|["']$/g, "").trim();
  const pip = /(?:^|\s)(?:python(?:3)?(?:\.exe)?\s+-m\s+)?(?:pip3?|uv\s+pip)\s+install\s+(?:-[\w-]+(?:[= ]\S+)?\s+)*([A-Za-z0-9_.\-[\]]+)/i.exec(c);
  if (pip) return { kind: "pipInstall", target: pip[1]!.replace(/\[.*\]$/, "") };
  const pkg = /(?:^|\s)(?:npm|pnpm|yarn)\s+(?:install|add|i)\s+(?:-[\w-]+\s+)*(@?[\w./-]+)/i.exec(c);
  if (pkg) return { kind: "pkgInstall", target: pkg[1]! };
  const search = /(?:^|\s)(?:rg|grep|findstr|select-string|sls)\s+(?:-[\w-]+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s|]+))/i.exec(c);
  if (search) return { kind: "searchFiles", target: shortCut(search[1] ?? search[2] ?? search[3] ?? "") };
  const py = /(?:^|\s)python(?:3)?(?:\.exe)?\s+(?!-m\b)(?:-\w+\s+)*["']?([^\s"']+\.py)/i.exec(c);
  if (py) return { kind: "script", target: base(py[1]!) };
  const program = /^["']?([^\s"']+)/.exec(c)?.[1] ?? "";
  return { kind: "command", target: base(program).replace(/\.exe$/i, "") };
}

/**
 * What a step needs to be put in words: a chat's tool call, or an approval request (which may
 * carry no toolId; then it is `server__name`).
 */
export interface StepInput {
  toolId?: string;
  server?: string;
  name: string;
  args: unknown;
  result?: string;
  status?: ThreadTool["status"];
  risk?: ToolRisk;
}

const toolIdOf = (t: StepInput) => t.toolId ?? (t.server ? `${t.server}__${t.name}` : t.name);

/** A tool call as a step: its kind in plain words and a short target. */
export function stepOf(t: StepInput): Step {
  const id = toolIdOf(t).toLowerCase();
  const server = (t.server ?? id.split("__")[0] ?? "").toLowerCase();
  const kind = id.includes("__") ? id.split("__").pop()! : id;
  const a = (t.args ?? {}) as Record<string, unknown>;
  const path = str(a.path) ?? str(a.file_path) ?? str(a.filePath) ?? str(a.abs_path);
  const title = t.name ?? "";
  // A raw JSON title (an agent's own tool event) says its type: {"type":"webSearch",…}.
  const jsonType = /^\s*\{\s*"type"\s*:\s*"(\w+)"/.exec(title)?.[1]?.toLowerCase();
  if (jsonType?.includes("search") || jsonType?.includes("web")) return { kind: "web", target: shortCut(str(a.query) ?? "") };
  if (/revit/.test(server) || /revit/.test(id)) return { kind: "revit", target: humanTool(t.name) };
  if (/autocad|\bcad\b|t3lab-cad/.test(server) || /autocad/.test(id)) return { kind: "autocad", target: humanTool(t.name) };
  if (server === "knowledge" || id.startsWith("knowledge")) return { kind: "knowledge", target: shortCut(str(a.query) ?? "") };
  if (server === "drawings" || id.startsWith("drawings")) return { kind: "drawings", target: path ? base(path) : "" };
  switch (kind) {
    case "execute": return commandStep(commandOf(t));
    case "read": case "fs_read": return { kind: "read", target: path ? base(path) : fileInTitle(title) };
    case "edit": case "fs_write": case "write": return { kind: "edit", target: path ? base(path) : fileInTitle(title) };
    case "delete": return { kind: "delete", target: path ? base(path) : fileInTitle(title) };
    case "move": return { kind: "move", target: path ? base(path) : fileInTitle(title) };
    case "search": return { kind: "searchFiles", target: shortCut(str(a.pattern) ?? str(a.query) ?? "") };
    case "fetch": {
      const url = str(a.url);
      if (!url && (str(a.query) || /search/i.test(title))) return { kind: "web", target: shortCut(str(a.query) ?? "") };
      try {
        return { kind: "fetch", target: url ? new URL(url).host : "" };
      } catch {
        return { kind: "fetch", target: "" };
      }
    }
    case "think": return { kind: "think", target: "" };
    case "list": return { kind: "read", target: path ? base(path) : "" };
    default:
      if (server === "files") return { kind: id.includes("write") ? "edit" : "read", target: path ? base(path) : "" };
      return { kind: "other", target: shortCut(humanTool(t.name), 40) };
  }
}

const humanTool = (name: string | undefined) => (name ?? "").replace(/^[\w-]+:\s*/, "").replace(/[_-]+/g, " ").trim();
function fileInTitle(title: string): string {
  const m = /([\w.-]+\.[A-Za-z0-9]{1,6})(?=\s|$|["'`)])/.exec(title);
  return m ? m[1]! : "";
}

export interface StepGroup {
  kind: StepKind;
  tools: ThreadTool[];
}

/** Consecutive steps of the same kind, grouped ("Ran 6 commands"). */
export function groupSteps(tools: ThreadTool[]): StepGroup[] {
  const out: StepGroup[] = [];
  for (const t of tools) {
    const k = stepOf(t).kind;
    const last = out.at(-1);
    if (last && last.kind === k) last.tools.push(t);
    else out.push({ kind: k, tools: [t] });
  }
  return out;
}

// ---- A step as one plain sentence: verb + object + count, and where ---------------------------

/** The verb of a step's sentence ("Read 14 doors in Revit"). */
export type SayVerb = "read" | "edit" | "create" | "delete" | "move" | "run";
/** past: it ran ("Read"); present: it waits for approval or failed ("Reads"); running: it runs now ("Reading"). */
export type SayTense = "past" | "present" | "running";

/**
 * The parts of a step's sentence, all taken from the call's own name, args and result; nothing is
 * guessed. The view puts them in words (steps.say* keys), so English and Vietnamese build the same way.
 */
export interface StepSay {
  verb: SayVerb;
  /** How many elements, when the args (element ids) or the result (total, count, a list) say so. */
  count?: number;
  /** A Revit category ("Doors", from args.category or one category in the result): the object. */
  category?: string;
  /** The object when there is no category: a file name, a program, "views" from list_views, a tool in words. */
  what?: string;
  /** `what` is a file name or a program: shown in mono. */
  code?: boolean;
  /** The app the call works in ("Revit", "AutoCAD"). */
  app?: string;
  /** Where it acts: the instance the args name ("Revit 2"), else the app. */
  where?: string;
  /** The instance's port, when the args pass it as a number. */
  port?: number;
  level?: string;
  view?: string;
  /** A change to the open model, one Undo step in the app: the approval card says it can be undone there. */
  undo?: boolean;
}

/** The message key of each verb in each tense. */
export const SAY_KEY: Record<SayVerb, Record<SayTense, MessageKey>> = {
  read: { past: "steps.sayReadPast", present: "steps.sayReadNow", running: "steps.sayReadRunning" },
  edit: { past: "steps.sayEditPast", present: "steps.sayEditNow", running: "steps.sayEditRunning" },
  create: { past: "steps.sayCreatePast", present: "steps.sayCreateNow", running: "steps.sayCreateRunning" },
  delete: { past: "steps.sayDeletePast", present: "steps.sayDeleteNow", running: "steps.sayDeleteRunning" },
  move: { past: "steps.sayMovePast", present: "steps.sayMoveNow", running: "steps.sayMoveRunning" },
  run: { past: "steps.sayRunPast", present: "steps.sayRunNow", running: "steps.sayRunRunning" },
};

/** The tense a step's row uses for its status. */
export function sayTense(status: ThreadTool["status"] | undefined): SayTense {
  if (status === "done") return "past";
  if (status === "running" || status === "queued") return "running";
  return "present";
}

const HOST_APP: Partial<Record<StepKind, string>> = { revit: "Revit", autocad: "AutoCAD" };
const ID_ARGS = ["element_ids", "elementIds", "ids", "elements", "handles", "entity_ids", "entityIds"] as const;
const COUNT_KEYS = ["total", "count", "changed", "updated", "modified", "created", "deleted"] as const;
const LIST_KEYS = ["elements", "items", "results", "views", "sheets", "types", "levels", "rooms", "entities", "layers"] as const;

/** A host tool's name without a "server: " title prefix, in lower case. */
const bareName = (t: StepInput) => (t.name && !t.name.trim().startsWith("{") ? t.name : toolIdOf(t).split("__").pop() ?? "").replace(/^[\w-]+:\s*/, "").trim().toLowerCase();

function hostVerb(name: string, risk: ToolRisk | undefined): SayVerb {
  if (/^(delete|remove|purge)_/.test(name) || name === "delete") return "delete";
  if (/^(create|place|add|new|make|duplicate|copy|draw|insert)_/.test(name)) return "create";
  if (/^(move|rotate|align|mirror|offset)_/.test(name)) return "move";
  if (/^(set|update|modify|edit|rename|change|apply|tag|join|renumber|assign)_/.test(name)) return "edit";
  if (/^(get|query|list|find|read|count|search|check|inspect|describe|select|filter|show)_/.test(name) || risk === "read") return "read";
  return "run";
}

const plainObject = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/**
 * A result as an object, when it is JSON: as it is, or the JSON text inside an MCP envelope
 * ({ content: [{ type: "text", text: "{…}" }] }). Undefined for plain text.
 */
export function resultObject(result: string | undefined): Record<string, unknown> | undefined {
  const raw = (result ?? "").trim();
  if (!raw.startsWith("{")) return undefined;
  let o: Record<string, unknown> | undefined;
  try {
    o = plainObject(JSON.parse(raw));
  } catch {
    return undefined;
  }
  const content = o?.content;
  if (Array.isArray(content) && content.length === 1) {
    const text = (content[0] as { text?: unknown } | null)?.text;
    if (typeof text === "string" && text.trim().startsWith("{")) {
      try {
        return plainObject(JSON.parse(text)) ?? o;
      } catch {
        return o;
      }
    }
  }
  return o;
}

function argCount(a: Record<string, unknown>): number | undefined {
  for (const k of ID_ARGS) if (Array.isArray(a[k])) return (a[k] as unknown[]).length;
  return undefined;
}

function resultCount(r: Record<string, unknown> | undefined): number | undefined {
  if (!r) return undefined;
  for (const k of COUNT_KEYS) if (typeof r[k] === "number" && Number.isInteger(r[k]) && (r[k] as number) >= 0) return r[k] as number;
  for (const k of LIST_KEYS) if (Array.isArray(r[k])) return (r[k] as unknown[]).length;
  return undefined;
}

const category = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().replace(/^OST_/, "") : undefined);

/** One category named by the args (category, or categories with one entry), else by every element of the result. */
function categoryOf(a: Record<string, unknown>, r: Record<string, unknown> | undefined): string | undefined {
  const one = category(a.category) ?? (Array.isArray(a.categories) && a.categories.length === 1 ? category(a.categories[0]) : undefined);
  if (one) return one;
  const els = r?.elements;
  if (!Array.isArray(els) || !els.length) return undefined;
  const cats = new Set(els.map((e) => category((e as { category?: unknown } | null)?.category)));
  return cats.size === 1 ? [...cats][0] : undefined;
}

/**
 * A step as the parts of one sentence: "Read 14 doors in Revit 2", "Edits 6 elements in Revit",
 * "Edited notes.txt", "Ran robocopy". Built only from the call's name, args and result (a pending
 * call: args only). Undefined when the step's own label says it better ("Installing a Python
 * package", "Searching the web"): the row then keeps STEP_LABEL and its target.
 */
export function stepSay(t: StepInput): StepSay | undefined {
  const step = stepOf(t);
  const a = plainObject(t.args) ?? {};
  const app = HOST_APP[step.kind];
  if (app) {
    const name = bareName(t);
    const r = t.status === "done" ? resultObject(t.result) : undefined;
    const verb = hostVerb(name, t.risk);
    const fromArgs = argCount(a);
    const fromResult = resultCount(r);
    const count = verb === "read" ? fromResult ?? fromArgs : fromArgs ?? fromResult;
    const cat = categoryOf(a, r);
    const inst = a.instance;
    const port = typeof inst === "number" ? inst : typeof inst === "string" && /^\d+$/.test(inst.trim()) ? Number(inst) : undefined;
    const where = typeof inst === "string" && inst.trim() && port === undefined ? inst.trim() : app;
    const level = str(a.level) ?? str(a.level_name);
    const view = str(a.view) ?? str(a.view_name);
    const scope = { app, where, ...(port !== undefined ? { port } : {}), ...(level ? { level } : {}), ...(view ? { view } : {}) };
    // The thing a read names: "views" of list_views, "revit context" of get_revit_context.
    const rest = name.replace(/^[a-z]+_/, "").replace(/_/g, " ").trim();
    const counted = count !== undefined ? { count } : {};
    if (verb === "read" && (cat || rest)) return { verb, ...counted, ...(cat ? { category: cat } : { what: rest }), ...scope };
    if (verb !== "read" && verb !== "run" && (cat || count !== undefined)) {
      return { verb, ...counted, ...(cat ? { category: cat } : {}), ...scope, ...(/document|file|drawing|sheet_set/.test(name) ? {} : { undo: true }) };
    }
    const words = humanTool(name);
    return words ? { verb: "run", what: words, ...scope } : undefined;
  }
  switch (step.kind) {
    case "read": case "edit": case "delete": case "move":
      return step.target ? { verb: step.kind, what: step.target, code: true } : undefined;
    case "command": case "script":
      return step.target ? { verb: "run", what: step.target, code: true } : undefined;
    case "other": {
      // The tool's own name in words; an agent's raw event title ({"type":…}) or a bare "other" says nothing.
      const last = toolIdOf(t).split("__").pop() ?? "";
      const words = step.target || (last.toLowerCase() === "other" ? "" : humanTool(last));
      return words && !words.startsWith("{") ? { verb: "run", what: words } : undefined;
    }
    default:
      return undefined;
  }
}

/** A step that changes something: an edit, a new or deleted element, a moved file. */
export function stepChanges(t: StepInput): boolean {
  const say = stepSay(t);
  if (say) return say.verb === "edit" || say.verb === "create" || say.verb === "delete" || say.verb === "move";
  const k = stepOf(t).kind;
  return k === "edit" || k === "delete" || k === "move";
}

/**
 * A category or a thing as the sentence's object. English: lower case, singular for one ("1 door",
 * "14 doors"). Vietnamese keeps Revit's own name ("14 Doors"), as Vietnamese Revit users say it.
 */
export function objectNoun(name: string, count: number | undefined, lang: Lang): string {
  if (lang !== "en") return name;
  const lower = name === name.toUpperCase() ? name : name.toLowerCase();
  if (count !== 1) return lower;
  if (/ies$/.test(lower)) return lower.replace(/ies$/, "y");
  if (/(ss|us|is)$/.test(lower) || !/s$/.test(lower)) return lower;
  return lower.replace(/(ches|shes|xes)$/, (m) => m.slice(0, -2)).replace(/s$/, "");
}

/** Short text of a value for a key/value table: text as it is, a list of plain values joined, anything else as compact JSON. */
function kvValue(v: unknown): string {
  if (v === null || v === undefined) return String(v);
  if (typeof v === "string") return shortCut(v, 200);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v) && v.every((x) => x === null || ["string", "number", "boolean"].includes(typeof x))) return shortCut(v.map(String).join(", "), 200);
  return shortCut(JSON.stringify(v) ?? "", 200);
}

/**
 * The top-level fields of args or of a JSON result as key/value rows for a step's details (the
 * whole JSON stays under Raw). Undefined when there is no object to show; at most `max` rows.
 */
export function kvRows(v: unknown, max = 12): [string, string][] | undefined {
  const o = typeof v === "string" ? resultObject(v) : plainObject(v);
  if (!o) return undefined;
  const rows = Object.entries(o).slice(0, max).map(([k, x]) => [k, kvValue(x)] as [string, string]);
  return rows.length ? rows : undefined;
}

export const stepFailed = (t: ThreadTool): boolean => t.status === "error" || t.status === "denied";

/** How many steps, how many changed something ("5 steps, 1 edit"), how many failed, and the step now running (the last open one). */
export function stepSummary(tools: ThreadTool[]): { total: number; failed: number; edits: number; current?: ThreadTool } {
  const open = [...tools].reverse().find((t) => t.status === "running" || t.status === "queued" || t.status === "asking");
  return { total: tools.length, failed: tools.filter(stepFailed).length, edits: tools.filter(stepChanges).length, ...(open ? { current: open } : {}) };
}

/** Which tool rows the chat shows (Settings, per PC): every one, only the failed ones, or none. */
export type ToolRowsMode = "all" | "failed" | "none";
export const TOOL_ROWS_MODES: readonly ToolRowsMode[] = ["all", "failed", "none"];

/**
 * What a run's steps block shows for a tool-rows mode. "all": the whole block as before. "failed"
 * and "none": while the run works, one "Working…" line instead of the steps; in "failed", also the
 * failed steps as rows. Approvals, questions and run errors are cards of their own, not steps, so
 * every mode shows them.
 */
export type StepsView = { kind: "all" } | { kind: "quiet"; working: boolean; failed: ThreadTool[] };

export function stepsView(tools: ThreadTool[], running: boolean, mode: ToolRowsMode): StepsView {
  if (mode === "all") return { kind: "all" };
  return { kind: "quiet", working: running, failed: mode === "failed" ? tools.filter(stepFailed) : [] };
}

/** Whether a steps block shows anything at all. */
export const stepsShown = (v: StepsView): boolean => v.kind === "all" || v.working || v.failed.length > 0;

export interface RunStepBlocks {
  /** The calls of each run that go into its steps block, in order. */
  byRun: Map<string, string[]>;
  /** Calls shown in a block, not as a row of their own. */
  grouped: Set<string>;
  /** The message each run's block shows under. */
  anchor: Map<string, string>;
  /** Empty call rows the blocks replace. */
  hide: Set<string>;
}

/**
 * A run's tool calls as one progress block (RunSteps) instead of a row each: the plain calls of
 * each run with two or more, the message the block shows under (the last one with calls while it
 * runs; the run's last answer once it ended, so the answer comes first), and the empty call rows
 * it replaces. Delegations, orchestrations, scripts and calls waiting for approval keep their own
 * rows. With tool rows "failed" or "none", every plain call and script goes into the block, even a
 * single one, and the block shows only "Working…" and the failed steps; a call row left with
 * nothing to show is hidden. Calls waiting for approval are never put in a block, in any mode.
 */
export function runStepBlocks(thread: ThreadState, mode: ToolRowsMode): RunStepBlocks {
  const quiet = mode !== "all";
  const plain = (id: string) => {
    const tl = thread.tools[id];
    return !!tl && !thread.delegations[id] && !orchestrationOfCall(thread, id) && tl.status !== "asking" && tl.toolId !== CODE_SEARCH_TOOL && (quiet || tl.toolId !== CODE_RUN_TOOL) && !isArtifactWrite(tl);
  };
  const byRun = new Map<string, string[]>();
  const lastCalls = new Map<string, string>();
  const lastText = new Map<string, string>();
  for (const m of thread.messages) {
    if (!m.runId) continue;
    const ids = (m.toolCallIds ?? []).filter(plain);
    if (ids.length) {
      byRun.set(m.runId, [...(byRun.get(m.runId) ?? []), ...ids]);
      lastCalls.set(m.runId, m.id);
    }
    if (m.role === "assistant" && m.text.trim() && !m.id.startsWith("call:")) lastText.set(m.runId, m.id);
  }
  const grouped = new Set<string>();
  const anchor = new Map<string, string>();
  const empty = new Set<string>();
  for (const [runId, ids] of byRun) {
    if (ids.length < (quiet ? 1 : 2)) continue;
    ids.forEach((id) => grouped.add(id));
    const running = thread.activeRun?.runId === runId;
    anchor.set(runId, running ? lastCalls.get(runId)! : lastText.get(runId) ?? lastCalls.get(runId)!);
    if (!stepsShown(stepsView(ids.map((id) => thread.tools[id]!), running, mode))) empty.add(runId);
  }
  const hide = new Set(thread.messages.filter((m) => m.id.startsWith("call:") && !m.text && m.runId && (anchor.get(m.runId) !== m.id || empty.has(m.runId)) && (m.toolCallIds ?? []).every((id) => grouped.has(id))).map((m) => m.id));
  return { byRun, grouped, anchor, hide };
}

/** m:ss, or h:mm:ss for long runs. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Text parts of an MCP-style result ({ content: [{ type: "text", text }] }), at any of the usual nestings. */
function mcpText(v: unknown, depth = 0): string | undefined {
  if (!v || typeof v !== "object" || depth > 3) return undefined;
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.content)) {
    const text = o.content.map((c) => (c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string" ? (c as { text: string }).text : "")).filter(Boolean).join(" ");
    if (text) return text;
  }
  for (const k of ["error", "result"] as const) {
    const inner = o[k];
    if (typeof inner === "string" && inner.trim()) return inner;
    const found = mcpText(inner, depth + 1);
    if (found) return found;
  }
  for (const k of ["message", "detail", "stderr"] as const) if (typeof o[k] === "string" && (o[k] as string).trim()) return o[k] as string;
  return undefined;
}

/**
 * The few words that say why a step failed, for its one-line row: the error text out of a JSON or
 * MCP result ("spawn EPERM", not the whole envelope with its metadata), first line only, cut to `max`.
 * The full result stays in the step's details.
 */
export function failureSummary(result: string | undefined, max = 160): string {
  const raw = (result ?? "").trim();
  if (!raw) return "";
  let text = raw;
  if (raw.startsWith("{") || raw.startsWith("[")) {
    try {
      text = mcpText(JSON.parse(raw)) ?? raw;
    } catch {
      // Not JSON (or cut): use it as text.
    }
  }
  const line = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** A result for the details panel: JSON pretty-printed, anything else as it is. */
export function prettyResult(result: string): string {
  const raw = result.trim();
  if (!(raw.startsWith("{") || raw.startsWith("["))) return result;
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return result;
  }
}
