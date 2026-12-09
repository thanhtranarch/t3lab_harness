/**
 * Extensions: add any MCP server for Revit, AutoCAD or other tools from the app, without editing
 * mcp.json or restarting. The user pastes the config an MCP server's README gives for Claude
 * Desktop, Cursor or VS Code (or fills command and arguments), tests it (the app starts it once
 * and lists its tools), picks which tools may run without asking, and adds it. Extensions are
 * kept in extensions.json in the data folder, start at once, and are offered to external agents
 * like mcp.json servers. Adding one runs a program, so only the person at the desktop may do it.
 */
import { z } from "zod";
import type { ToolRisk } from "./tools.js";

export type ExtensionHost = "revit" | "autocad" | "other";
export const EXTENSION_HOSTS: readonly ExtensionHost[] = ["revit", "autocad", "other"];

export const EXTENSION_ID = /^[a-zA-Z0-9_-]{1,40}$/;

/** The fields; ExtensionInputSchema adds the rule "a command or a URL, not both". */
export const ExtensionBaseSchema = z.object({
  id: z.string().regex(EXTENSION_ID, "Use letters, digits, _ and - only (at most 40)"),
  label: z.string().trim().min(1).max(100),
  host: z.enum(["revit", "autocad", "other"]),
  /** A program that speaks MCP over stdio. */
  command: z.string().trim().max(1000).default(""),
  /** Or a server that speaks MCP over HTTP (Streamable HTTP, or SSE as a fallback). */
  url: z.string().trim().url().refine((u) => /^https?:\/\//i.test(u), "Only http and https URLs").optional(),
  /** HTTP headers for a URL server, e.g. Authorization. Masked in chats like other keys. */
  headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,100}$/), z.string().max(4000)).default({}),
  args: z.array(z.string().max(2000)).max(50).default([]),
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(4000)).default({}),
  cwd: z.string().max(1000).optional(),
  /** Tools that run without asking (the user ticked them after the test). */
  readTools: z.array(z.string().max(200)).max(500).default([]),
  /** Turned off in Connections → MCP services → MCP servers: kept in the list, not started, offered to nobody. */
  disabled: z.boolean().optional(),
  /**
   * A URL server the user signs in to with their own account (MCP OAuth: the browser opens the
   * server's sign-in page), such as the Revizto MCP server. The tokens go to the keychain, never
   * to extensions.json.
   */
  oauth: z.boolean().optional(),
});
export const ExtensionInputSchema = ExtensionBaseSchema.refine((e) => !!e.command !== !!e.url, { message: "Give a command or a URL (one of them)", path: ["command"] }).refine(
  (e) => !e.oauth || !!e.url,
  { message: "Sign-in (OAuth) is for a URL server only", path: ["oauth"] },
);
export type ExtensionInput = z.infer<typeof ExtensionBaseSchema>;

export const isUrlExtension = (e: Pick<ExtensionInput, "url">) => !!e.url;

export interface ExtensionTool {
  name: string;
  description: string;
  /** The class the server's annotations give (9.3); "write" when it says nothing. */
  risk: ToolRisk;
}

export interface ExtensionTestResult {
  ok: boolean;
  /** Why it did not start, in the server's own words. */
  error?: string;
  tools: ExtensionTool[];
  durationMs: number;
}

/** The sign-in of an `oauth` extension. */
export type ExtensionSignIn = "signed_in" | "signed_out" | "signing_in";

export interface Extension extends ExtensionInput {
  status: "ready" | "starting" | "error" | "stopped";
  /** `oauth` extensions only. */
  signIn?: ExtensionSignIn;
  /** Why the last sign-in failed, if it did. */
  signInError?: string;
  detail?: string;
  toolCount: number;
  addedAt: string;
}

/** What a pasted snippet turned into; `warnings` say what was left out and why. */
export interface ParsedSnippet {
  servers: ExtensionInput[];
  warnings: string[];
}

/** Revit, AutoCAD or other, guessed from the server's name, command and arguments. */
export function guessHost(...parts: (string | undefined)[]): ExtensionHost {
  const s = parts.filter(Boolean).join(" ").toLowerCase();
  if (/revit|\brvt\b|pyrevit|dynamo/.test(s)) return "revit";
  if (/autocad|\bacad\b|civil ?3d|\bdwg\b|\bdxf\b|autolisp|\bcad\b/.test(s)) return "autocad";
  return "other";
}

/** A safe id from a server name: "Revit MCP (mine)" → "revit-mcp-mine". */
export function toExtensionId(name: string): string {
  const id = name.toLowerCase().replace(/đ/g, "d").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return id || "extension";
}

type RawServer = { command?: unknown; args?: unknown; env?: unknown; cwd?: unknown; url?: unknown; type?: unknown; disabled?: unknown };

/**
 * Reads the config people paste from MCP server READMEs:
 * - Claude Desktop / Cursor: { "mcpServers": { "name": { "command", "args", "env" } } }
 * - VS Code: { "servers": { "name": { "type": "stdio", "command", ... } } } (also under "mcp")
 * - mcp.json of this app: { "servers": [{ "id", "command", ... }] }
 * - one server: { "command", "args" } (named from the command)
 * - a command line: `uvx some-revit-mcp --port 8080`
 * HTTP and SSE servers (a "url", with optional "headers") become URL extensions.
 */
export function parseMcpSnippet(text: string): ParsedSnippet {
  const warnings: string[] = [];
  const trimmed = text.trim();
  if (!trimmed) return { servers: [], warnings: ["Paste a config or a command first."] };
  let json: unknown;
  // Trailing commas are common in pasted README snippets.
  try {
    json = JSON.parse(trimmed.replace(/,\s*([}\]])/g, "$1"));
  } catch {
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) return { servers: [], warnings: ["This is not valid JSON. Check the braces and quotes."] };
    const words = splitCommandLine(trimmed);
    if (!words.length) return { servers: [], warnings: ["Nothing to read."] };
    const [command, ...args] = words;
    const name = nameFromCommand(command!, args);
    return { servers: [server(name, { command, args })], warnings };
  }
  const named: [string, RawServer][] = [];
  const obj = json as Record<string, unknown>;
  const asMap = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v as Record<string, RawServer>) : []);
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    if (obj.mcpServers) named.push(...asMap(obj.mcpServers));
    else if (Array.isArray(obj.servers)) for (const s of obj.servers as (RawServer & { id?: string; label?: string })[]) named.push([String(s.id ?? s.label ?? ""), s]);
    else if (obj.servers) named.push(...asMap(obj.servers));
    else if ((obj.mcp as { servers?: unknown } | undefined)?.servers) named.push(...asMap((obj.mcp as { servers: unknown }).servers));
    else if ("command" in obj || "url" in obj) named.push(["", obj as RawServer]);
    else named.push(...asMap(obj).filter(([, v]) => v && typeof v === "object" && ("command" in v || "url" in v)));
  }
  const servers: ExtensionInput[] = [];
  for (const [name, raw] of named) {
    if (raw.disabled === true) continue;
    if (typeof raw.url === "string" && raw.url.trim()) {
      const url = raw.url.trim();
      if (!/^https?:\/\//i.test(url)) {
        warnings.push(`"${name || url}" has a URL that is not http or https.`);
        continue;
      }
      const headers: Record<string, string> = {};
      const h = (raw as { headers?: unknown }).headers;
      if (h && typeof h === "object") for (const [k, v] of Object.entries(h)) if (/^[A-Za-z0-9-]{1,100}$/.test(k)) headers[k] = String(v);
      const label = name || hostOfUrl(url);
      servers.push({ id: toExtensionId(label), label, host: guessHost(name, url), command: "", url, headers, args: [], env: {}, readTools: [] });
      continue;
    }
    if (raw.type === "http" || raw.type === "sse") {
      warnings.push(`"${name || "server"}" is an HTTP server without a url.`);
      continue;
    }
    if (typeof raw.command !== "string" || !raw.command.trim()) {
      warnings.push(`"${name || "server"}" has no command.`);
      continue;
    }
    const args = Array.isArray(raw.args) ? raw.args.map(String) : [];
    servers.push(server(name || nameFromCommand(raw.command, args), raw as { command: string; args?: string[] }, args));
  }
  if (!servers.length && !warnings.length) warnings.push("No MCP server found in this text.");
  return { servers, warnings };
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "extension";
  }
}

function server(name: string, raw: { command?: unknown; env?: unknown; cwd?: unknown; args?: unknown }, args?: string[]): ExtensionInput {
  const command = String(raw.command);
  const a = args ?? (Array.isArray(raw.args) ? raw.args.map(String) : []);
  const env: Record<string, string> = {};
  if (raw.env && typeof raw.env === "object") for (const [k, v] of Object.entries(raw.env)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) env[k] = String(v);
  return {
    id: toExtensionId(name),
    label: name || command,
    host: guessHost(name, command, ...a),
    command,
    headers: {},
    args: a,
    env,
    ...(typeof raw.cwd === "string" && raw.cwd ? { cwd: raw.cwd } : {}),
    readTools: [],
  };
}

/** "uvx revit-mcp" → "revit-mcp"; "python C:\x\bridge.py" → "bridge"; "npx -y @org/cad-mcp@1.2" → "cad-mcp". */
function nameFromCommand(command: string, args: string[]): string {
  const pick = [...args].reverse().find((a) => !a.startsWith("-") && !/^\d+$/.test(a)) ?? command;
  const base = pick.split(/[\\/]/).pop()!.replace(/@[\d.^~]+.*$/, "").replace(/\.(py|js|mjs|exe|cmd|bat)$/i, "");
  return base.replace(/^@[^/]*\//, "") || "extension";
}

/** Splits a command line on spaces, keeping "quoted parts" together (Windows paths with spaces). */
export function splitCommandLine(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const m of line.matchAll(re)) out.push(m[1] ?? m[2] ?? m[3]!);
  return out;
}

/** Starting points for the form, one per common way MCP servers are shipped. */
export const EXTENSION_TEMPLATES: { key: string; command: string; args: string[]; hint: string }[] = [
  { key: "python", command: "python", args: ["C:\\path\\to\\server.py"], hint: "A Python script (many Revit and AutoCAD bridges)" },
  { key: "uvx", command: "uvx", args: ["package-name==1.0.0"], hint: "A Python package from PyPI, pinned" },
  { key: "npx", command: "npx", args: ["-y", "package-name@1.0.0"], hint: "A Node package from npm, pinned" },
  { key: "exe", command: "C:\\path\\to\\server.exe", args: [], hint: "A program (.exe)" },
];
