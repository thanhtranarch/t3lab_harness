import type { MessageKey } from "../i18n";
import type { ThreadTool } from "./thread";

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
function commandOf(t: ThreadTool): string {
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

/** A tool call as a step: its kind in plain words and a short target. */
export function stepOf(t: ThreadTool): Step {
  const id = t.toolId.toLowerCase();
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

/** How many steps, how many failed, and the step now running (the last open one). */
export function stepSummary(tools: ThreadTool[]): { total: number; failed: number; current?: ThreadTool } {
  const open = [...tools].reverse().find((t) => t.status === "running" || t.status === "queued" || t.status === "asking");
  return { total: tools.length, failed: tools.filter((t) => t.status === "error" || t.status === "denied").length, ...(open ? { current: open } : {}) };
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
