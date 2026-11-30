/**
 * Runs Builder tools (userTools.ts): one HTTP request, or one script with JSON on stdin.
 * Both have a time limit and an output limit, stop when the run is stopped, and never see a key
 * they did not name.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import {
  TemplateError,
  jsonPointer,
  renderForm,
  renderHeader,
  renderJson,
  renderText,
  renderUrl,
  type TemplateValues,
  type UserHttpTool,
  type UserScriptTool,
  type UserToolTestResult,
} from "@t3lab/protocol";
import { killTree } from "../agents/process.js";

/** Shown in the Builder: request and response bodies are cut to this. */
const SHOW = 20_000;
const MAX_REDIRECTS = 5;

export interface HttpRunOptions {
  secret: (name: string) => string | undefined;
  signal?: AbortSignal;
  /** Ports of the Core's own listeners: a tool may not call them on this PC. */
  blockedPorts: () => number[];
  fetch?: typeof fetch;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "::", "[::]"]);

/** True when the host is this PC (loopback or one of its own addresses). */
export function isThisPc(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (LOOPBACK.has(h) || LOOPBACK.has(hostname.toLowerCase()) || /^127\./.test(h) || h.endsWith(".localhost")) return true;
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (a.address.toLowerCase() === h) return true;
  return false;
}

/** Why the request may not go to this URL, or undefined. */
export function checkDestination(url: URL, blockedPorts: number[]): string | undefined {
  if (url.protocol !== "http:" && url.protocol !== "https:") return `Only http and https are allowed, not ${url.protocol}`;
  if (url.username || url.password) return "Put keys in a header or {{secret.NAME}}, not in the URL's user part";
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if (isThisPc(url.hostname) && blockedPorts.includes(port)) return "This address is T3Lab Harness itself. A tool may not call the app's own ports.";
  return undefined;
}

const fail = (t0: number, error: string, http?: UserToolTestResult["http"]): UserToolTestResult => ({ ok: false, durationMs: Date.now() - t0, output: error, error, ...(http ? { http } : {}) });

/** Reads at most `max` bytes; returns undefined when the body is larger. */
async function readCapped(res: Response, max: number): Promise<Buffer | undefined> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export async function runHttpTool(tool: UserHttpTool, input: unknown, o: HttpRunOptions): Promise<UserToolTestResult> {
  const t0 = Date.now();
  const values: TemplateValues = { input, secret: o.secret };
  let url: URL;
  const headers: Record<string, string> = {};
  let body: string | undefined;
  try {
    url = new URL(renderUrl(tool.url, values));
    for (const [k, v] of Object.entries(tool.headers)) headers[k] = renderHeader(v, values);
    if (tool.method !== "GET" && tool.body.trim()) {
      body = tool.bodyType === "json" ? renderJson(tool.body, values) : tool.bodyType === "form" ? renderForm(tool.body, values) : renderText(tool.body, values);
      const has = Object.keys(headers).some((k) => k.toLowerCase() === "content-type");
      if (!has) headers["Content-Type"] = tool.bodyType === "json" ? "application/json" : tool.bodyType === "form" ? "application/x-www-form-urlencoded" : "text/plain; charset=utf-8";
    }
  } catch (err) {
    return fail(t0, err instanceof TemplateError || err instanceof TypeError ? err.message : String(err));
  }
  const request = { method: tool.method, url: url.toString(), headers, ...(body !== undefined ? { body: body.slice(0, SHOW) } : {}) };
  const doFetch = o.fetch ?? fetch;
  const timeout = AbortSignal.timeout(tool.timeoutMs);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  let method: string = tool.method;
  let sendBody = body;
  try {
    let res: Response | undefined;
    for (let hop = 0; ; hop++) {
      const why = checkDestination(url, o.blockedPorts());
      if (why) return fail(t0, why, { request });
      res = await doFetch(url, { method, headers, ...(sendBody !== undefined ? { body: sendBody } : {}), redirect: "manual", signal });
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!loc) break;
      if (hop >= MAX_REDIRECTS) return fail(t0, `More than ${MAX_REDIRECTS} redirects`, { request, status: res.status });
      await res.body?.cancel().catch(() => {});
      url = new URL(loc, url);
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
        method = "GET";
        sendBody = undefined;
      }
    }
    const contentType = res.headers.get("content-type") ?? "";
    const buf = await readCapped(res, tool.maxBytes);
    const base = { request, status: res.status, statusText: res.statusText, ...(contentType ? { contentType } : {}) };
    if (!buf) return fail(t0, `The response is larger than ${tool.maxBytes} bytes. Raise the limit or ask for less.`, base);
    const text = buf.toString("utf8");
    const http = { ...base, body: text.slice(0, SHOW) };
    if (!res.ok) return { ok: false, durationMs: Date.now() - t0, output: `HTTP ${res.status} ${res.statusText}\n${text.slice(0, 4000)}`, error: `HTTP ${res.status} ${res.statusText}`, http };
    let output = text;
    if (tool.pick) {
      try {
        const picked = jsonPointer(JSON.parse(text), tool.pick);
        output = typeof picked === "string" ? picked : JSON.stringify(picked, null, 2);
      } catch (err) {
        return { ok: false, durationMs: Date.now() - t0, output: err instanceof TemplateError ? err.message : "The response is not JSON, so the JSON pointer cannot pick a part of it", error: "pick", http };
      }
    }
    return { ok: true, durationMs: Date.now() - t0, output: output || "(empty response)", http };
  } catch (err) {
    if (timeout.aborted) return fail(t0, `No answer within ${tool.timeoutMs / 1000} s`, { request });
    if (o.signal?.aborted) return fail(t0, "Stopped", { request });
    const cause = err instanceof Error && err.cause instanceof Error ? `: ${err.cause.message}` : "";
    return fail(t0, `${err instanceof Error ? err.message : String(err)}${cause}`, { request });
  }
}

export interface ScriptRunOptions {
  secret: (name: string) => string | undefined;
  signal?: AbortSignal;
  /** The project folder, or a temporary folder for a test without a project. */
  cwd: string;
  /** The bundled uv (Python scripts). */
  uv?: string | undefined;
  /** The bundled Node (Node scripts). */
  node: string;
  /** <data>/runtimes: where uv keeps its Python and cache. */
  runtimesDir?: string | undefined;
  /** The environment the clean one is taken from (tests). */
  env?: NodeJS.ProcessEnv;
}

/** Only what a program needs to start on Windows, macOS and Linux; no keys of the app or the user. */
const BASE_ENV = ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "SystemDrive", "COMSPEC", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "LANG", "LC_ALL"];

export function cleanEnv(tool: UserScriptTool, o: Pick<ScriptRunOptions, "secret" | "runtimesDir" | "env">): Record<string, string> {
  const from = o.env ?? process.env;
  const env: Record<string, string> = {};
  for (const k of BASE_ENV) if (from[k] !== undefined) env[k] = from[k]!;
  env.PYTHONIOENCODING = "utf-8";
  env.PYTHONUTF8 = "1";
  if (tool.runtime === "python") {
    env.UV_NO_PROGRESS = "1";
    env.UV_PYTHON_PREFERENCE = "only-managed";
    if (o.runtimesDir) {
      env.UV_PYTHON_INSTALL_DIR = join(o.runtimesDir, "python");
      env.UV_CACHE_DIR = join(o.runtimesDir, "uv-cache");
    }
  }
  Object.assign(env, tool.env);
  for (const name of tool.secrets) {
    const v = o.secret(name);
    if (v !== undefined) env[name] = v;
  }
  return env;
}

export async function runScriptTool(tool: UserScriptTool, input: unknown, o: ScriptRunOptions): Promise<UserToolTestResult> {
  const t0 = Date.now();
  const missing = tool.secrets.filter((s) => o.secret(s) === undefined);
  if (missing.length) return fail(t0, `The key ${missing.join(", ")} is not set. Set it in Builder → Tools.`);
  if (tool.runtime === "python" && !o.uv) return fail(t0, "Python scripts need uv, which was not found. Reinstall the app or set T3_UV.");
  const dir = mkdtempSync(join(tmpdir(), "t3-tool-"));
  const file = join(dir, tool.runtime === "python" ? `${tool.id}.py` : `${tool.id}.mjs`);
  writeFileSync(file, tool.script, "utf8");
  const [program, args] = tool.runtime === "python" ? [o.uv!, ["run", "--no-project", "--quiet", file]] : [o.node, [file]];
  const command = `${tool.runtime === "python" ? "uv run --no-project" : "node"} ${tool.id}${tool.runtime === "python" ? ".py" : ".mjs"}`;
  try {
    const p = spawn(program, args, { cwd: o.cwd, env: cleanEnv(tool, o), stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    let out: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let stop: "timeout" | "cancel" | "size" | undefined;
    p.stdout!.on("data", (d: Buffer) => {
      if (stop) return;
      size += d.length;
      if (size > tool.maxBytes) {
        stop = "size";
        killTree(p);
        return;
      }
      out.push(d);
    });
    p.stderr!.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString("utf8")).slice(-8000);
    });
    p.stdin!.on("error", () => {});
    p.stdin!.end(JSON.stringify(input ?? {}));
    const timer = setTimeout(() => {
      stop ??= "timeout";
      killTree(p);
    }, tool.timeoutMs);
    const onAbort = () => {
      stop ??= "cancel";
      killTree(p);
    };
    if (o.signal?.aborted) onAbort();
    else o.signal?.addEventListener("abort", onAbort, { once: true });
    const exit = await new Promise<{ code: number | null; error?: string }>((resolve) => {
      p.on("error", (e) => resolve({ code: null, error: e.message }));
      p.on("close", (code) => resolve({ code }));
    });
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
    const stdout = Buffer.concat(out).toString("utf8");
    out = [];
    const script = { command, exitCode: exit.code, stdout: stdout.slice(0, SHOW), stderr: stderr.slice(-SHOW), timedOut: stop === "timeout" };
    const r = (ok: boolean, output: string, error?: string): UserToolTestResult => ({ ok, durationMs: Date.now() - t0, output, ...(error ? { error } : {}), script });
    if (exit.error) return r(false, exit.error, exit.error);
    if (stop === "timeout") return r(false, `Stopped: the script ran longer than ${tool.timeoutMs / 1000} s`, "timeout");
    if (stop === "cancel") return r(false, "Stopped", "stopped");
    if (stop === "size") return r(false, `Stopped: the script printed more than ${tool.maxBytes} bytes`, "size");
    if (exit.code !== 0) {
      const tail = stderr.trim().split("\n").slice(-5).join("\n");
      return r(false, `The script ended with code ${exit.code}${tail ? `:\n${tail}` : ""}`, `exit ${exit.code}`);
    }
    return r(true, stdout.trim() || "(no output)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
