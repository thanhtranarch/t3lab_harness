/**
 * Runs Builder tools (userTools.ts): one HTTP request, or one script with JSON on stdin.
 * Both have a time limit and an output limit, stop when the run is stopped, and never see a key
 * they did not name.
 */
import { spawn } from "node:child_process";
import { lookup as dnsLookup } from "node:dns/promises";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import {
  TemplateError,
  jsonPointer,
  renderForm,
  renderHeader,
  renderJson,
  renderText,
  renderUrl,
  templateRefs,
  type TemplateValues,
  type UserHttpTool,
  type UserScriptTool,
  type UserToolTestResult,
} from "@t3lab/protocol";
import { killTree } from "../agents/process.js";

/** Shown in the Builder: request and response bodies are cut to this. */
const SHOW = 20_000;
const MAX_REDIRECTS = 5;

/** All addresses of a host name (the system resolver by default; tests pass their own). */
export type HostLookup = (hostname: string) => Promise<string[]>;

const systemLookup: HostLookup = async (hostname) => (await dnsLookup(hostname, { all: true, verbatim: true })).map((a) => a.address);

export interface HttpRunOptions {
  secret: (name: string) => string | undefined;
  signal?: AbortSignal;
  /** Ports of the Core's own listeners: a tool may not call them on this PC. */
  blockedPorts: () => number[];
  lookup?: HostLookup;
}

/**
 * The canonical text of an IP address, or undefined when it is not one. IPv6 is shortened by the
 * URL parser (0:0:0:0:0:0:0:1 → ::1), and an IPv4-mapped or IPv4-compatible IPv6 address
 * (::ffff:127.0.0.1, ::ffff:7f00:1) becomes the IPv4 address it carries.
 */
export function canonicalIp(address: string): string | undefined {
  let a = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const zone = a.indexOf("%");
  if (zone >= 0) a = a.slice(0, zone);
  const v = isIP(a);
  if (v === 4) return a;
  if (v !== 6) return undefined;
  const h = new URL(`http://[${a}]/`).hostname.slice(1, -1);
  const m = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (m) {
    const hi = parseInt(m[1]!, 16);
    const lo = parseInt(m[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return h;
}

/** True when an IP address is this PC: loopback, "any" (0.0.0.0, ::) or one of its own addresses. */
export function isThisPcAddress(address: string): boolean {
  const ip = canonicalIp(address);
  if (!ip) return false;
  if (/^(127|0)\./.test(ip) || ip === "::1" || ip === "::") return true;
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (canonicalIp(a.address) === ip) return true;
  return false;
}

/** True when the host name or address is this PC by itself (no DNS): localhost names and the addresses above. */
export function isThisPc(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  return isThisPcAddress(h);
}

const portOf = (url: URL) => Number(url.port || (url.protocol === "https:" ? 443 : 80));
const SELF = "This address is T3Lab Harness itself. A tool may not call the app's own ports.";

/** Why the request may not go to this URL (before DNS), or undefined. */
export function checkDestination(url: URL, blockedPorts: number[]): string | undefined {
  if (url.protocol !== "http:" && url.protocol !== "https:") return `Only http and https are allowed, not ${url.protocol}`;
  if (url.username || url.password) return "Put keys in a header or {{secret.NAME}}, not in the URL's user part";
  if (isThisPc(url.hostname) && blockedPorts.includes(portOf(url))) return SELF;
  return undefined;
}

/**
 * Resolves the host and checks every address it has. The request then connects only to these
 * checked addresses (pinned), so a DNS answer that changes between the check and the connection
 * (DNS rebinding) cannot send it to the Core's own ports.
 */
export async function resolveDestination(url: URL, blockedPorts: number[], lookup: HostLookup = systemLookup): Promise<{ addresses: string[] } | { error: string }> {
  const why = checkDestination(url, blockedPorts);
  if (why) return { error: why };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return { addresses: [host] };
  let addresses: string[];
  try {
    addresses = await lookup(host);
  } catch (err) {
    return { error: `Cannot find the address of ${host}: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!addresses.length) return { error: `Cannot find the address of ${host}` };
  if (blockedPorts.includes(portOf(url)) && addresses.some(isThisPcAddress)) return { error: SELF };
  return { addresses };
}

interface Answer {
  status: number;
  statusText: string;
  header: (name: string) => string | undefined;
  /** The body, unpacked when the server compressed it (gzip, deflate, br). */
  body: Readable;
}

/** One HTTP request that connects only to the given (checked) addresses. Redirects are not followed. */
function pinnedRequest(url: URL, method: string, headers: Record<string, string>, body: string | undefined, addresses: string[], signal: AbortSignal): Promise<Answer> {
  const family = (a: string) => (isIP(a) === 6 ? 6 : 4);
  const lookup = ((_host: string, opts: { all?: boolean }, cb: (...args: unknown[]) => void) => {
    if (opts?.all) cb(null, addresses.map((a) => ({ address: a, family: family(a) })));
    else cb(null, addresses[0]!, family(addresses[0]!));
  }) as unknown as LookupFunction;
  const out: OutgoingHttpHeaders = { ...headers };
  const has = (n: string) => Object.keys(out).some((k) => k.toLowerCase() === n);
  if (!has("accept")) out.Accept = "*/*";
  if (!has("user-agent")) out["User-Agent"] = "T3Lab-Harness";
  if (body !== undefined) out["Content-Length"] = Buffer.byteLength(body);
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise<Answer>((resolve, reject) => {
    const req = send(url, { method, headers: out, lookup, agent: false, signal }, (res: IncomingMessage) => {
      const enc = String(res.headers["content-encoding"] ?? "").trim().toLowerCase();
      const unpack = enc === "gzip" || enc === "x-gzip" ? createGunzip() : enc === "deflate" ? createInflate() : enc === "br" ? createBrotliDecompress() : undefined;
      const stream: Readable = unpack ? pipeline(res, unpack, () => {}) : res;
      resolve({
        status: res.statusCode ?? 0,
        statusText: res.statusMessage ?? "",
        header: (name) => {
          const v = res.headers[name.toLowerCase()];
          return Array.isArray(v) ? v.join(", ") : v;
        },
        body: stream,
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

/** Reads at most `max` bytes; returns undefined when the body is larger. */
async function readCapped(body: Readable, max: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += b.byteLength;
    if (size > max) {
      body.destroy();
      return undefined;
    }
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

const fail = (t0: number, error: string, http?: UserToolTestResult["http"]): UserToolTestResult => ({ ok: false, durationMs: Date.now() - t0, output: error, error, ...(http ? { http } : {}) });

/** Headers never sent on to another origin after a redirect (with every header that holds a key). */
const CREDENTIAL_HEADERS = new Set(["authorization", "proxy-authorization", "cookie"]);

/**
 * Runs an HTTP tool. Redirects are followed by hand (at most 5), each hop checked and pinned like
 * the first request. When a redirect goes to another origin (scheme, host or port), the request
 * drops Authorization, Proxy-Authorization, Cookie and every header whose template uses
 * {{secret.NAME}}; a body that holds a key is never sent to another origin (the run fails instead).
 */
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
  const keyHeaders = new Set(Object.entries(tool.headers).filter(([, v]) => templateRefs(v).secret.length > 0).map(([k]) => k.toLowerCase()));
  const bodyHasKey = templateRefs(tool.body).secret.length > 0;
  const timeout = AbortSignal.timeout(tool.timeoutMs);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  let method: string = tool.method;
  let sendBody = body;
  let sendHeaders = { ...headers };
  try {
    let res: Answer | undefined;
    for (let hop = 0; ; hop++) {
      const dest = await resolveDestination(url, o.blockedPorts(), o.lookup);
      if ("error" in dest) return fail(t0, dest.error, { request });
      res = await pinnedRequest(url, method, sendHeaders, sendBody, dest.addresses, signal);
      const loc = res.status >= 300 && res.status < 400 ? res.header("location") : undefined;
      if (!loc) break;
      if (hop >= MAX_REDIRECTS) return fail(t0, `More than ${MAX_REDIRECTS} redirects`, { request, status: res.status });
      res.body.destroy();
      const next = new URL(loc, url);
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
        method = "GET";
        sendBody = undefined;
        sendHeaders = Object.fromEntries(Object.entries(sendHeaders).filter(([k]) => k.toLowerCase() !== "content-type"));
      }
      if (next.origin !== url.origin) {
        if (sendBody !== undefined && bodyHasKey) return fail(t0, `The server redirected the request to another site (${next.origin}). The body holds a key, so it is not sent there.`, { request, status: res.status });
        sendHeaders = Object.fromEntries(Object.entries(sendHeaders).filter(([k]) => !CREDENTIAL_HEADERS.has(k.toLowerCase()) && !keyHeaders.has(k.toLowerCase())));
      }
      url = next;
    }
    const contentType = res.header("content-type") ?? "";
    const ok = res.status >= 200 && res.status < 300;
    const buf = await readCapped(res.body, tool.maxBytes);
    const base = { request, status: res.status, statusText: res.statusText, ...(contentType ? { contentType } : {}) };
    if (!buf) return fail(t0, `The response is larger than ${tool.maxBytes} bytes. Raise the limit or ask for less.`, base);
    const text = buf.toString("utf8");
    const http = { ...base, body: text.slice(0, SHOW) };
    if (!ok) return { ok: false, durationMs: Date.now() - t0, output: `HTTP ${res.status} ${res.statusText}\n${text.slice(0, 4000)}`, error: `HTTP ${res.status} ${res.statusText}`, http };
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

/** Heap cap of a Node script (MB): a runaway script stops with "heap out of memory" instead of filling the PC's memory. */
export const SCRIPT_NODE_HEAP_MB = 1024;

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
  /** Heap cap of Node scripts in MB (default SCRIPT_NODE_HEAP_MB). */
  nodeHeapMb?: number;
}

/**
 * Only what a program needs to start on Windows, macOS and Linux; no keys of the app or the user.
 * A tool cannot set these names itself (USER_TOOL_BASE_ENV in the protocol refuses them).
 */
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
  const heap = `--max-old-space-size=${o.nodeHeapMb ?? SCRIPT_NODE_HEAP_MB}`;
  const [program, args] = tool.runtime === "python" ? [o.uv!, ["run", "--no-project", "--quiet", file]] : [o.node, [heap, file]];
  const command = `${tool.runtime === "python" ? "uv run --no-project" : `node ${heap}`} ${tool.id}${tool.runtime === "python" ? ".py" : ".mjs"}`;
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
