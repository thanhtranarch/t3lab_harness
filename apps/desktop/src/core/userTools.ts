/**
 * Pure helpers of Builder → Tools: the edit form as plain text fields, and back to a tool
 * definition the Core checks again (packages/protocol/src/userTools.ts).
 */
import { USER_TOOL_LIMITS, USER_TOOL_SANDBOX, type UserToolBodyType, type UserToolDef, type UserToolHttpMethod, type UserToolInput, type UserToolNetwork, type UserToolRuntime } from "@t3lab/protocol";

type Method = UserToolHttpMethod;

/** The form shows sizes in KB of 1024 bytes, like the Core's limits (1 KB = 1024 bytes minimum). */
export const KB = 1024;

export interface ToolForm {
  kind: "http" | "script";
  id: string;
  /** The id follows the title until the user edits it. */
  idEdited: boolean;
  title: string;
  description: string;
  /** JSON Schema text. */
  schema: string;
  enabled: boolean;
  /** Key names, one per line or comma separated. */
  secrets: string;
  timeoutS: string;
  maxKb: string;
  method: Method;
  url: string;
  /** `Name: value` per line. */
  headers: string;
  bodyType: UserToolBodyType;
  body: string;
  pick: string;
  runtime: UserToolRuntime;
  script: string;
  /** `NAME=value` per line. */
  env: string;
  /** Sandbox of a script (docs/architecture.md 9.4). */
  memoryMb: string;
  cpuS: string;
  network: UserToolNetwork;
}

export const SCRIPT_STARTERS: Record<UserToolRuntime, string> = {
  python: [
    "import json, sys",
    "",
    "data = json.load(sys.stdin)  # the tool input",
    "# Keys you listed are environment variables: os.environ[\"API_KEY\"]",
    "print(json.dumps({\"echo\": data}))",
    "",
  ].join("\n"),
  node: [
    "import { readFileSync } from \"node:fs\";",
    "",
    "const input = JSON.parse(readFileSync(0, \"utf8\")); // the tool input",
    "// Keys you listed are environment variables: process.env.API_KEY",
    "console.log(JSON.stringify({ echo: input }));",
    "",
  ].join("\n"),
};

const DEFAULT_SCHEMA = JSON.stringify({ type: "object", properties: { query: { type: "string", description: "What to look up" } }, required: ["query"] }, null, 2);

export function emptyForm(kind: "http" | "script"): ToolForm {
  return {
    kind, id: "", idEdited: false, title: "", description: "", schema: DEFAULT_SCHEMA, enabled: true, secrets: "",
    timeoutS: String(USER_TOOL_LIMITS.timeoutMs.default / 1000), maxKb: String(USER_TOOL_LIMITS.maxBytes.default / KB),
    method: "GET", url: "https://", headers: "", bodyType: "json", body: "", pick: "",
    runtime: "python", script: SCRIPT_STARTERS.python, env: "",
    memoryMb: String(USER_TOOL_SANDBOX.memoryMb.default), cpuS: String(USER_TOOL_SANDBOX.cpuSeconds.default), network: "none",
  };
}

/** "Get exchange rate" → "get_exchange_rate" (the tool id the model sees). */
export function toToolId(title: string): string {
  const id = title.toLowerCase().replace(/đ/g, "d").normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_").replace(/^[_0-9]+|_+$/g, "").slice(0, 40).replace(/_+$/, "");
  return id || "tool";
}

/** `Name: value` lines → a record. Lines without a colon are skipped. */
export function linesToRecord(text: string, sep: ":" | "="): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(sep);
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

export function recordToLines(r: Record<string, string>, sep: ":" | "="): string {
  return Object.entries(r).map(([k, v]) => (sep === ":" ? `${k}: ${v}` : `${k}=${v}`)).join("\n");
}

export function splitNames(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];
}

/** Parses a JSON object typed by the user. */
export function parseObject(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, error: "{ … }" };
    return { ok: true, value: v as Record<string, unknown> };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const num = (s: string, fallback: number) => {
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** The form as a definition, or the first problem the form itself can see. */
export function formToInput(f: ToolForm): { ok: true; tool: UserToolInput } | { ok: false; error: "schema" } {
  const schema = parseObject(f.schema);
  if (!schema.ok) return { ok: false, error: "schema" };
  const common = {
    id: f.id || toToolId(f.title),
    title: f.title.trim(),
    description: f.description.trim(),
    inputSchema: schema.value,
    enabled: f.enabled,
    secrets: splitNames(f.secrets),
    timeoutMs: Math.round(num(f.timeoutS, USER_TOOL_LIMITS.timeoutMs.default / 1000) * 1000),
    maxBytes: Math.round(num(f.maxKb, USER_TOOL_LIMITS.maxBytes.default / KB) * KB),
  };
  if (f.kind === "http") {
    return { ok: true, tool: { ...common, kind: "http", method: f.method, url: f.url.trim(), headers: linesToRecord(f.headers, ":"), bodyType: f.bodyType, body: f.method === "GET" ? "" : f.body, pick: f.pick.trim() } };
  }
  const sandbox = {
    memoryMb: Math.round(num(f.memoryMb, USER_TOOL_SANDBOX.memoryMb.default)),
    cpuSeconds: Math.round(num(f.cpuS, USER_TOOL_SANDBOX.cpuSeconds.default)),
    network: f.network,
  };
  return { ok: true, tool: { ...common, kind: "script", runtime: f.runtime, script: f.script, env: linesToRecord(f.env, "="), sandbox } };
}

export function defToForm(d: UserToolDef): ToolForm {
  const base = emptyForm(d.kind);
  const common = {
    ...base, id: d.id, idEdited: true, title: d.title, description: d.description, schema: JSON.stringify(d.inputSchema, null, 2), enabled: d.enabled,
    secrets: d.secrets.join(", "), timeoutS: String(d.timeoutMs / 1000), maxKb: String(d.maxBytes / KB),
  };
  if (d.kind === "http") return { ...common, method: d.method, url: d.url, headers: recordToLines(d.headers, ":"), bodyType: d.bodyType, body: d.body, pick: d.pick };
  return { ...common, runtime: d.runtime, script: d.script, env: recordToLines(d.env, "="), memoryMb: String(d.sandbox.memoryMb), cpuS: String(d.sandbox.cpuSeconds), network: d.sandbox.network };
}
