/**
 * Runs Builder tools (userTools.ts): one HTTP request, or one script with JSON on stdin.
 * Both have a time limit and an output limit, stop when the run is stopped, and never see a key
 * they did not name. A script runs in a fresh folder inside the sandbox of scriptSandbox.ts.
 */
import { spawn } from "node:child_process";
import { lookup as dnsLookup } from "node:dns/promises";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import {
  TemplateError,
  USER_TOOL_SANDBOX,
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
import { findBwrap, findSandboxExec, limitHit, planSandbox, stripLimitLine } from "./scriptSandbox.js";
import { childEnv } from "../security/childEnv.js";

/** Shown in the Builder: request and response bodies are cut to this. */
const SHOW = 20_000;
const MAX_REDIRECTS = 5;

/** All addresses of a host name (the system resolver by default; tests pass their own). */
/** Node's own fatal out-of-memory line (heap cap reached). */
const NODE_FATAL_OOM = /FATAL ERROR:.*JavaScript heap out of memory/;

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

export interface ScriptIsolation {
  /** Windows: the Job Object runner, the Shell's exe (T3_SANDBOX_HELPER). */
  helper?: string | undefined;
  /** Linux: bubblewrap; null turns it off (tests), undefined finds it. */
  bwrap?: string | null | undefined;
  /** macOS: sandbox-exec; null turns it off, undefined finds it. */
  sandboxExec?: string | null | undefined;
}

export interface ScriptRunOptions {
  secret: (name: string) => string | undefined;
  signal?: AbortSignal;
  /** The bundled uv (Python scripts). */
  uv?: string | undefined;
  /** The bundled Node (Node scripts). */
  node: string;
  /** <data>/runtimes: where uv keeps its Python and cache. */
  runtimesDir?: string | undefined;
  /** The environment the clean one is taken from (tests). */
  env?: NodeJS.ProcessEnv;
  isolation?: ScriptIsolation;
}

/**
 * Only what a program needs to start on Windows, macOS and Linux; no keys of the app or the user.
 * A tool cannot set these names itself (USER_TOOL_BASE_ENV in the protocol refuses them).
 */
const BASE_ENV = ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "SystemDrive", "COMSPEC", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "LANG", "LC_ALL"];

/** The clean environment of a script. `tmp`: the run's own temporary folder (TEMP, TMP, TMPDIR). */
export function cleanEnv(tool: UserScriptTool, o: Pick<ScriptRunOptions, "secret" | "runtimesDir" | "env">, tmp?: string): Record<string, string> {
  // The few base names, from the environment without secrets (security/childEnv.ts); the tool's own keys come below, by name.
  const from = childEnv(o.env ?? process.env);
  const env: Record<string, string> = {};
  for (const k of BASE_ENV) if (from[k] !== undefined) env[k] = from[k]!;
  if (tmp) for (const k of ["TEMP", "TMP", "TMPDIR"]) env[k] = tmp;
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

/** Where uv keeps Python and its cache: <data>/runtimes, else uv's own folders in the home folder. */
function uvDirs(o: ScriptRunOptions, env: NodeJS.ProcessEnv): string[] {
  if (o.runtimesDir) return [o.runtimesDir];
  const home = env.HOME ?? homedir();
  return [join(env.XDG_CACHE_HOME || join(home, ".cache"), "uv"), join(env.XDG_DATA_HOME || join(home, ".local", "share"), "uv")];
}

const realDir = (p: string) => {
  try {
    return dirname(realpathSync(p));
  } catch {
    return dirname(p);
  }
};

/** Runs a short command (uv, outside the sandbox) and returns its exit code, stdout and stderr. */
function runQuiet(program: string, args: string[], env: Record<string, string>, cwd: string, signal: AbortSignal): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    let stdout = "";
    let stderr = "";
    p.stdout!.on("data", (d: Buffer) => (stdout = (stdout + d.toString("utf8")).slice(-8000)));
    p.stderr!.on("data", (d: Buffer) => (stderr = (stderr + d.toString("utf8")).slice(-8000)));
    const stop = () => killTree(p);
    signal.addEventListener("abort", stop, { once: true });
    p.on("error", (e) => resolve({ code: null, stdout, stderr: e.message }));
    p.on("close", (code) => {
      signal.removeEventListener("abort", stop);
      resolve({ code, stdout, stderr });
    });
  });
}

/**
 * What uv (never the script) also gets from the Core's environment to download: a proxy, its CA
 * and the package index settings, as on an office network.
 */
const UV_NETWORK_ENV = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "UV_NATIVE_TLS", "UV_SYSTEM_CERTS", "UV_INDEX_URL", "UV_DEFAULT_INDEX", "UV_INDEX", "UV_EXTRA_INDEX_URL"];

/** How long uv may take to fetch Python and the script's packages before an isolated run. */
const PREPARE_MS = 300_000;

/**
 * Before a Python script runs without network or with its files limited: uv, outside the sandbox,
 * installs Python and the packages of the script's `# /// script` block, and says which Python to
 * start. The script then runs with that Python directly; uv does not run inside the sandbox.
 */
async function preparePython(uv: string, file: string, env: Record<string, string>, cwd: string, signal: AbortSignal): Promise<{ python: string } | { error: string }> {
  const quiet = ["--quiet"];
  const failed = (what: string, r: { stderr: string }) => ({ error: `${what}: ${r.stderr.trim().split("\n").slice(-5).join("\n")}` });
  if (/^# \/\/\/ script\s*$/m.test(readFileSync(file, "utf8"))) {
    const sync = await runQuiet(uv, ["sync", "--script", file, ...quiet], env, cwd, signal);
    if (sync.code !== 0) return failed("Could not install the script's packages", sync);
    const find = await runQuiet(uv, ["python", "find", "--script", file], env, cwd, signal);
    if (find.code !== 0) return failed("Could not find the script's Python", find);
    return { python: find.stdout.trim().split("\n").pop()!.trim() };
  }
  let find = await runQuiet(uv, ["python", "find"], env, cwd, signal);
  if (find.code !== 0) {
    const install = await runQuiet(uv, ["python", "install", ...quiet], env, cwd, signal);
    if (install.code !== 0) return failed("Could not install Python", install);
    find = await runQuiet(uv, ["python", "find"], env, cwd, signal);
    if (find.code !== 0) return failed("Could not find Python", find);
  }
  return { python: find.stdout.trim().split("\n").pop()!.trim() };
}

export async function runScriptTool(tool: UserScriptTool, input: unknown, o: ScriptRunOptions): Promise<UserToolTestResult> {
  const t0 = Date.now();
  const missing = tool.secrets.filter((s) => o.secret(s) === undefined);
  if (missing.length) return fail(t0, `The key ${missing.join(", ")} is not set. Set it in Builder → Tools.`);
  if (tool.runtime === "python" && !o.uv) return fail(t0, "Python scripts need uv, which was not found. Reinstall the app or set T3_UV.");
  const { memoryMb, cpuSeconds, network } = tool.sandbox;
  // A fresh folder for each run: the working folder, the script file and TEMP. Removed after the run.
  // Its real path: on macOS the temp folder is under /var, a link to /private/var, and the script's
  // own working folder, TEMP and the sandbox-exec write rule must all name the same path.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "t3-tool-")));
  const tmp = join(dir, "tmp");
  mkdirSync(tmp);
  const name = tool.runtime === "python" ? `${tool.id}.py` : `${tool.id}.mjs`;
  const file = join(dir, name);
  writeFileSync(file, tool.script, "utf8");
  const from = o.env ?? process.env;
  const env = cleanEnv(tool, o, tmp);
  const iso = o.isolation ?? {};
  const platform = process.platform;
  const bwrap = platform === "linux" ? (iso.bwrap === undefined ? findBwrap(from) : (iso.bwrap ?? undefined)) : undefined;
  const sandboxExec = platform === "darwin" ? (iso.sandboxExec === undefined ? findSandboxExec() : (iso.sandboxExec ?? undefined)) : undefined;
  // Python runs directly (prepared by uv outside) when the sandbox blocks the network or the files.
  const direct = tool.runtime === "python" && (!!bwrap || (!!sandboxExec && network === "none"));
  const timeout = AbortSignal.timeout(Math.max(tool.timeoutMs, PREPARE_MS));
  const prepSignal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  try {
    let program: string;
    let args: string[];
    let command: string;
    const readable: string[] = [];
    let writable: string[] = [];
    if (tool.runtime === "node") {
      const heap = `--max-old-space-size=${memoryMb}`;
      [program, args, command] = [o.node, [heap, file], `node ${heap} ${name}`];
      readable.push(realDir(o.node));
    } else if (direct) {
      const uvEnv = { ...env };
      for (const k of UV_NETWORK_ENV) if (from[k] !== undefined) uvEnv[k] = from[k]!;
      const prep = await preparePython(o.uv!, file, uvEnv, dir, prepSignal);
      if (o.signal?.aborted) return fail(t0, "Stopped");
      if ("error" in prep) return fail(t0, prep.error);
      [program, args, command] = [prep.python, [file], `python ${name}`];
      // uv's folders are readable (Python, the script's packages), not writable.
      readable.push(...uvDirs(o, from), realDir(prep.python));
    } else {
      [program, args, command] = [o.uv!, ["run", "--no-project", "--quiet", file], `uv run --no-project ${name}`];
      readable.push(realDir(o.uv!));
      writable = uvDirs(o, from);
    }
    const plan = planSandbox({
      platform, runtime: tool.runtime, program, args, workdir: dir, memoryMb, cpuSeconds, network,
      wallMs: tool.timeoutMs + 5000, processes: USER_TOOL_SANDBOX.processes, writable, readable,
      home: from.HOME, helper: iso.helper, bwrap, sandboxExec,
    });
    const p = spawn(plan.program, plan.args, { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: platform !== "win32" });
    let out: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let stop: "timeout" | "cancel" | "size" | "memory" | undefined;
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
      // Node prints this line, then aborts. Where a crash reporter holds the aborted process (Ubuntu's
      // apport, inside the sandbox), it would only end at the time limit: stop it now.
      if (!stop && tool.runtime === "node" && NODE_FATAL_OOM.test(stderr)) {
        stop = "memory";
        killTree(p);
      }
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
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: string }>((resolve) => {
      p.on("error", (e) => resolve({ code: null, signal: null, error: e.message }));
      p.on("close", (code, signal) => resolve({ code, signal }));
    });
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
    // Whatever the script left running in its process group ends with it (Windows: the job does it).
    if (platform !== "win32" && p.pid) {
      try {
        process.kill(-p.pid, "SIGKILL");
      } catch {
        // the group is gone
      }
    }
    const stdout = Buffer.concat(out).toString("utf8");
    out = [];
    const hit = stop === "memory" ? "memory" : stop ? undefined : limitHit(exit, stderr);
    const shownErr = stripLimitLine(stderr);
    const sandbox = { ...plan.report, ...(hit ? { hit } : {}) };
    const script = { command, exitCode: exit.code, stdout: stdout.slice(0, SHOW), stderr: shownErr.slice(-SHOW), timedOut: stop === "timeout", sandbox };
    const r = (ok: boolean, output: string, error?: string): UserToolTestResult => ({ ok, durationMs: Date.now() - t0, output, ...(error ? { error } : {}), script });
    if (exit.error) return r(false, exit.error, exit.error);
    if (stop === "timeout") return r(false, `Stopped: the script ran longer than ${tool.timeoutMs / 1000} s`, "timeout");
    if (stop === "cancel") return r(false, "Stopped", "stopped");
    if (stop === "size") return r(false, `Stopped: the script printed more than ${tool.maxBytes} bytes`, "size");
    if ((stop === "memory" || exit.code !== 0) && hit === "memory") return r(false, `Stopped: the script needed more than its memory limit of ${memoryMb} MB`, "memory");
    if (exit.code !== 0 && hit === "cpu") return r(false, `Stopped: the script used more than its CPU time limit of ${cpuSeconds} s`, "cpu");
    if (exit.code !== 0 && hit === "processes") return r(false, `The script started more than ${USER_TOOL_SANDBOX.processes} processes at once`, "processes");
    if (exit.code !== 0) {
      const tail = shownErr.trim().split("\n").slice(-5).join("\n");
      return r(false, `The script ended with ${exit.signal ? `signal ${exit.signal}` : `code ${exit.code}`}${tail ? `:\n${tail}` : ""}`, exit.signal ? exit.signal : `exit ${exit.code}`);
    }
    return r(true, stdout.trim() || "(no output)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
