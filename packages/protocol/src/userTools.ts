/**
 * Builder tools (docs/architecture.md 11 screen 15, 12.2 v2): tools the user makes in the app.
 * - HTTP tool: one HTTP request built from templates with `{{input.x}}` and `{{secret.NAME}}`.
 *   Risk class `network`: it asks before each call unless the user adds a rule (9.3).
 * - Script tool: a Python (bundled uv) or Node (bundled Node) script that reads JSON input on stdin
 *   and prints its answer on stdout, in a fresh temporary folder with a clean environment and the
 *   limits of its `sandbox` settings (9.4). Risk class `execute`: it asks every time unless the
 *   user adds an explicit rule.
 * Definitions live in user-tools.json in the data folder. Keys never do: a tool names its keys and
 * the values go to the OS keychain (desktop) or the Core's memory (browser), like model server keys.
 * Making, testing and removing tools is for the person at the desktop only (UI token).
 */
import { z } from "zod";

/** The tool server id: tools are `user__<id>` for the model and `user.<id>` for the CLI. */
export const USER_TOOL_SERVER = "user";
/** Lower-case words joined by single _ (at most 40), so the keychain name `T3_TOOL_KEY_<ID>__<KEY>` stays clear. */
export const USER_TOOL_ID = /^(?=.{1,40}$)[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
export const USER_TOOL_SECRET = /^(?=.{1,40}$)[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
export const USER_TOOL_HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type UserToolHttpMethod = (typeof USER_TOOL_HTTP_METHODS)[number];
export const USER_TOOL_RUNTIMES = ["python", "node"] as const;
export type UserToolRuntime = (typeof USER_TOOL_RUNTIMES)[number];
export const USER_TOOL_BODY_TYPES = ["json", "text", "form"] as const;
export type UserToolBodyType = (typeof USER_TOOL_BODY_TYPES)[number];

export const USER_TOOL_LIMITS = {
  timeoutMs: { min: 1_000, max: 300_000, default: 30_000 },
  /** Whole KiB (the Builder form shows KB = 1024 bytes): 1 KB to 5 MB, 200 KB by default. */
  maxBytes: { min: 1_024, max: 5 * 1024 * 1024, default: 200 * 1024 },
  /** At most this many tools. */
  count: 200,
} as const;

/**
 * Limits of a script tool's sandbox (docs/architecture.md 9.4). What is enforced depends on the OS
 * and is reported with each run (`UserToolSandboxReport`).
 */
export const USER_TOOL_SANDBOX = {
  /** Memory: all processes of the script together on Windows (Job Object), each process on Linux. */
  memoryMb: { min: 64, max: 16_384, default: 1_024 },
  /** CPU time: all processes together on Windows (user time), each process on Linux and macOS. */
  cpuSeconds: { min: 1, max: 3_600, default: 60 },
  /** Processes running at once (Windows Job Object only). Not a setting. */
  processes: 64,
} as const;
/** `none`: the script may not use the network (blocked where the OS lets the app do it, see 9.4). */
export const USER_TOOL_NETWORK = ["none", "allowed"] as const;
export type UserToolNetwork = (typeof USER_TOOL_NETWORK)[number];

/**
 * The guards a run can have. heap: Node's own heap cap; memory, cpu, processes: OS limits;
 * network: no network; files: the system read-only, the home folder hidden, writes only in the
 * run's folder; clipboard: no clipboard and no other programs' windows.
 */
export const USER_TOOL_SANDBOX_GUARDS = ["heap", "memory", "cpu", "processes", "network", "files", "clipboard"] as const;
export type UserToolSandboxGuard = (typeof USER_TOOL_SANDBOX_GUARDS)[number];

/** What isolated one script run, as the Core set it up on this OS. */
export interface UserToolSandboxReport {
  /** The mechanisms used, e.g. "Job Object", "rlimit", "bubblewrap", "sandbox-exec". */
  via: string[];
  enforced: UserToolSandboxGuard[];
  /** Asked for (or always wanted) but not enforced on this OS or setup. */
  notEnforced: UserToolSandboxGuard[];
  /** The limit that stopped or failed the run, when one did. */
  hit?: "memory" | "cpu" | "processes";
}

export const UserToolSandboxSchema = z.object({
  memoryMb: z.number().int().min(USER_TOOL_SANDBOX.memoryMb.min).max(USER_TOOL_SANDBOX.memoryMb.max).default(USER_TOOL_SANDBOX.memoryMb.default),
  cpuSeconds: z.number().int().min(USER_TOOL_SANDBOX.cpuSeconds.min).max(USER_TOOL_SANDBOX.cpuSeconds.max).default(USER_TOOL_SANDBOX.cpuSeconds.default),
  network: z.enum(USER_TOOL_NETWORK).default("none"),
});
export type UserToolSandbox = z.output<typeof UserToolSandboxSchema>;

/** `{{input.a.b}}` or `{{secret.NAME}}`. */
const PLACEHOLDER = /\{\{\s*(input|secret)\.([A-Za-z0-9_.-]+)\s*\}\}/g;

/** The keys and input fields a template uses. */
export function templateRefs(text: string): { input: string[]; secret: string[] } {
  const input = new Set<string>();
  const secret = new Set<string>();
  for (const m of text.matchAll(PLACEHOLDER)) (m[1] === "input" ? input : secret).add(m[2]!);
  return { input: [...input], secret: [...secret] };
}

/**
 * Why a URL template is not allowed, or undefined. Only http and https, and the scheme and host
 * are fixed: placeholders may only come after the host, so the input cannot change where it goes.
 */
export function checkUrlTemplate(tpl: string): string | undefined {
  const m = /^(https?):\/\/([^/?#]*)/i.exec(tpl.trim());
  if (!m) return "The URL must start with http:// or https://";
  if (m[2]!.includes("{{") || !m[2]) return "The host cannot come from the input: write it out in full; placeholders may follow it";
  return undefined;
}

const headerValue = z.string().max(4000).refine((v) => !/[\r\n\0]/.test(v), "A header value cannot hold a line break");

const CommonSchema = z.object({
  id: z.string().regex(USER_TOOL_ID, "Use lower-case letters and digits, words joined by one _ (start with a letter, at most 40)"),
  title: z.string().trim().min(1).max(100),
  /** What the model reads to decide when to use the tool. */
  description: z.string().trim().min(1).max(2000),
  /** JSON Schema of the input (type object). */
  inputSchema: z.record(z.unknown()).refine((s) => s.type === "object", "The input schema must be a JSON schema with \"type\": \"object\""),
  enabled: z.boolean().default(true),
  /** Names of the keys the tool uses ({{secret.NAME}} or an environment variable of a script). */
  secrets: z.array(z.string().regex(USER_TOOL_SECRET, "Key names use A-Z and 0-9, words joined by one _ (start with a letter)")).max(10).default([]),
  timeoutMs: z.number().int().min(USER_TOOL_LIMITS.timeoutMs.min).max(USER_TOOL_LIMITS.timeoutMs.max).default(USER_TOOL_LIMITS.timeoutMs.default),
  /** Largest response (HTTP) or output (script) read. */
  maxBytes: z.number().int().min(USER_TOOL_LIMITS.maxBytes.min).max(USER_TOOL_LIMITS.maxBytes.max).default(USER_TOOL_LIMITS.maxBytes.default),
});

export const UserHttpToolSchema = CommonSchema.extend({
  kind: z.literal("http"),
  method: z.enum(USER_TOOL_HTTP_METHODS),
  url: z.string().trim().min(1).max(4000).superRefine((u, ctx) => {
    const e = checkUrlTemplate(u);
    if (e) ctx.addIssue({ code: z.ZodIssueCode.custom, message: e });
  }),
  headers: z.record(z.string().regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/, "Not a valid header name"), headerValue).default({}),
  bodyType: z.enum(USER_TOOL_BODY_TYPES).default("json"),
  body: z.string().max(100_000).default(""),
  /** JSON pointer (RFC 6901) to the part of a JSON response the model gets, e.g. /data/items. Empty: the whole response. */
  pick: z.string().max(500).refine((p) => p === "" || p.startsWith("/"), "A JSON pointer starts with /").default(""),
});

/**
 * The variables a script tool always gets from the Core (system variables a program needs to start
 * and the ones that set up Python and uv). A tool's own variables and keys may not use these names
 * (compared without case, as Windows does), so they cannot replace PATH, HOME, TEMP and the like.
 */
export const USER_TOOL_BASE_ENV = ["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "LANG", "LC_ALL"] as const;
export const USER_TOOL_SET_ENV = ["PYTHONIOENCODING", "PYTHONUTF8", "UV_NO_PROGRESS", "UV_PYTHON_PREFERENCE", "UV_PYTHON_INSTALL_DIR", "UV_CACHE_DIR"] as const;
const RESERVED_ENV = new Set<string>([...USER_TOOL_BASE_ENV, ...USER_TOOL_SET_ENV]);
/** True when a script tool may not set this variable name. */
export function isReservedEnvName(name: string): boolean {
  return RESERVED_ENV.has(name.toUpperCase());
}

export const UserScriptToolSchema = CommonSchema.extend({
  kind: z.literal("script"),
  runtime: z.enum(USER_TOOL_RUNTIMES),
  /** The script. It reads the input as JSON on stdin and prints the answer on stdout. */
  script: z.string().min(1).max(200_000),
  /** Extra environment variables (not keys: keys go in `secrets`). */
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/, "Not a valid variable name"), z.string().max(4000)).default({}),
  /** Memory, CPU time and network (safe defaults: 1024 MB, 60 s, no network). */
  sandbox: UserToolSandboxSchema.default({}),
});

export const UserToolInputSchema = z.discriminatedUnion("kind", [UserHttpToolSchema, UserScriptToolSchema]).superRefine((t, ctx) => {
  if (t.kind === "script") {
    const reserved = (name: string, path: (string | number)[], what: string) => {
      if (isReservedEnvName(name)) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: `${what} ${name} is set by the app for every script (like PATH, HOME and TEMP); use another name` });
    };
    for (const k of Object.keys(t.env)) reserved(k, ["env", k], "The variable");
    t.secrets.forEach((k, i) => reserved(k, ["secrets", i], "The key"));
    return;
  }
  const used = templateRefs([t.url, ...Object.values(t.headers), t.body].join("\n")).secret;
  for (const s of used) if (!t.secrets.includes(s)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["secrets"], message: `{{secret.${s}}} is used but the key ${s} is not listed` });
});
export type UserToolInput = z.input<typeof UserToolInputSchema>;
export type UserToolDef = z.output<typeof UserToolInputSchema>;
export type UserHttpTool = z.output<typeof UserHttpToolSchema>;
export type UserScriptTool = z.output<typeof UserScriptToolSchema>;

export interface UserTool {
  def: UserToolDef;
  createdAt: string;
  updatedAt: string;
  /** For each key: whether a value is there (keychain or this session). Never the value. */
  secretsSet: Record<string, boolean>;
  /** For each key: its name in the OS keychain. */
  keyRefs: Record<string, string>;
}

/** What a test run shows in the Builder. Keys are masked. */
export interface UserToolTestResult {
  ok: boolean;
  durationMs: number;
  /** What the model would get. */
  output: string;
  error?: string;
  http?: {
    request: { method: string; url: string; headers: Record<string, string>; body?: string };
    status?: number;
    statusText?: string;
    contentType?: string;
    /** The response body as read (cut for display). */
    body?: string;
  };
  script?: { command: string; exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; sandbox?: UserToolSandboxReport };
}

/** Name of a tool key in the OS keychain (and the environment variable the Shell sets at start). */
export function userToolKeyRef(toolId: string, secret: string): string {
  return `T3_TOOL_KEY_${toolId.toUpperCase()}__${secret}`;
}

export const UserToolRequestSchemas = {
  /** The tools and whether Python scripts can run (uv found). UI token only. */
  "userTools.list": z.object({}),
  /**
   * Saves a tool. Runs nothing. `create: true` (a new tool) refuses an id that is already taken,
   * so a new tool cannot replace another one and take over its keys; without it, it replaces the
   * tool with the same id (edit).
   */
  "userTools.save": z.object({ tool: UserToolInputSchema, create: z.boolean().optional() }),
  "userTools.remove": z.object({ id: z.string().regex(USER_TOOL_ID) }),
  "userTools.setEnabled": z.object({ id: z.string().regex(USER_TOOL_ID), enabled: z.boolean() }),
  /** A key for this run of the Core (null forgets it). The desktop also saves it in the OS keychain. */
  "userTools.setSecret": z.object({ id: z.string().regex(USER_TOOL_ID), name: z.string().regex(USER_TOOL_SECRET), value: z.string().trim().min(1).max(8000).nullable() }),
  /**
   * Runs the tool once with sample input, without the agent. The user's own click; nothing is saved.
   * `projectId` is accepted for older clients and ignored: a script always runs in a fresh folder.
   */
  "userTools.test": z.object({ tool: UserToolInputSchema, input: z.unknown(), projectId: z.string().optional() }),
} as const;

export interface UserToolResults {
  "userTools.list": { tools: UserTool[]; python: boolean };
  "userTools.save": UserTool;
  "userTools.remove": { ok: true };
  "userTools.setEnabled": UserTool;
  "userTools.setSecret": { ok: true };
  "userTools.test": UserToolTestResult;
}

// ---- Templates -------------------------------------------------------------------------------

export interface TemplateValues {
  input: unknown;
  /** The key's value, or undefined when it is not set. */
  secret: (name: string) => string | undefined;
}

export class TemplateError extends Error {}

function lookup(values: TemplateValues, kind: string, path: string): unknown {
  if (kind === "secret") {
    const v = values.secret(path);
    if (v === undefined) throw new TemplateError(`The key ${path} is not set. Set it in Builder → Tools.`);
    return v;
  }
  let cur: unknown = values.input;
  for (const part of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const asText = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));

function fill(tpl: string, values: TemplateValues, encode: (v: unknown) => string): string {
  return tpl.replace(PLACEHOLDER, (_all, kind: string, path: string) => encode(lookup(values, kind, path)));
}

/** A URL: every value is percent-encoded, so it cannot add a path, a query or a fragment. */
export function renderUrl(tpl: string, values: TemplateValues): string {
  return fill(tpl.trim(), values, (v) => encodeURIComponent(asText(v)));
}

/** A header value: the value as text; a line break is refused (no header injection). */
export function renderHeader(tpl: string, values: TemplateValues): string {
  const out = fill(tpl, values, asText);
  if (/[\r\n\0]/.test(out)) throw new TemplateError("A header value cannot hold a line break");
  return out;
}

/** A form body (application/x-www-form-urlencoded): every value is encoded. */
export function renderForm(tpl: string, values: TemplateValues): string {
  return fill(tpl, values, (v) => encodeURIComponent(asText(v)));
}

export function renderText(tpl: string, values: TemplateValues): string {
  return fill(tpl, values, asText);
}

/**
 * A JSON body. A placeholder inside a JSON string is filled with the escaped text; one outside a
 * string becomes a JSON value (a string in quotes, a number, an object, null when missing). The
 * result must parse as JSON.
 */
export function renderJson(tpl: string, values: TemplateValues): string {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < tpl.length) {
    if (tpl.startsWith("{{", i)) {
      const end = tpl.indexOf("}}", i + 2);
      const m = end > 0 ? /^\s*(input|secret)\.([A-Za-z0-9_.-]+)\s*$/.exec(tpl.slice(i + 2, end)) : null;
      if (m) {
        const v = lookup(values, m[1]!, m[2]!);
        out += inString ? JSON.stringify(asText(v)).slice(1, -1) : JSON.stringify(v === undefined ? null : v);
        i = end + 2;
        continue;
      }
    }
    const c = tpl[i]!;
    if (inString && c === "\\") {
      out += tpl.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "\"") inString = !inString;
    out += c;
    i++;
  }
  if (out.trim()) {
    try {
      JSON.parse(out);
    } catch (err) {
      throw new TemplateError(`The body is not valid JSON after filling in the values: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

/** RFC 6901 JSON pointer. Throws when the path is not there. */
export function jsonPointer(doc: unknown, pointer: string): unknown {
  if (pointer === "") return doc;
  if (!pointer.startsWith("/")) throw new TemplateError("A JSON pointer starts with /");
  let cur = doc;
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(cur) && /^(0|[1-9]\d*)$/.test(key) && Number(key) < cur.length) cur = cur[Number(key)];
    else if (cur && typeof cur === "object" && !Array.isArray(cur) && Object.prototype.hasOwnProperty.call(cur, key)) cur = (cur as Record<string, unknown>)[key];
    else throw new TemplateError(`The response has nothing at ${pointer}`);
  }
  return cur;
}

/** Checks the input against the parts of the schema a tool needs: an object with its required fields. */
export function checkToolInput(schema: Record<string, unknown>, input: unknown): string | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return "The input must be a JSON object";
  const req = Array.isArray(schema.required) ? (schema.required as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const missing = req.filter((k) => (input as Record<string, unknown>)[k] === undefined);
  return missing.length ? `Missing input: ${missing.join(", ")}` : undefined;
}

/** A sample input from a schema's properties, for the test box: defaults, else empty values. */
export function sampleInput(schema: Record<string, unknown>): Record<string, unknown> {
  const props = (schema.properties ?? {}) as Record<string, { type?: unknown; default?: unknown; enum?: unknown[] }>;
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(props)) {
    if (p && "default" in p) out[k] = p.default;
    else if (Array.isArray(p?.enum) && p.enum.length) out[k] = p.enum[0];
    else out[k] = p?.type === "number" || p?.type === "integer" ? 0 : p?.type === "boolean" ? false : p?.type === "array" ? [] : p?.type === "object" ? {} : "";
  }
  return out;
}
