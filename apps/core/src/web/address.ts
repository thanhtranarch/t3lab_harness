/**
 * The public address of the web connector (roadmap/f-web-chats.md, F.6.1): the Tailscale Funnel
 * commands, the Funnel status, the checks on an address the user types, and the self-test.
 * Pure helpers: nothing here runs a program, and the self-test uses the `fetch` it is given.
 */
import { isIP } from "node:net";
import { showCommand } from "../remote/settings.js";

export { showCommand };

/** The path of the MCP endpoint under the public address. */
const MCP_PATH = "/mcp";
/** The path the self-test fetches (it needs no token). */
export const SELF_TEST_PATH = "/.well-known/oauth-protected-resource";
/** The header that carries the self-test's random value, in the request and in the answer. */
export const SELF_TEST_HEADER = "x-t3lab-self-test";
export const SELF_TEST_TIMEOUT_MS = 10_000;

// [ASSUMPTION] (W01): docs/web-connector-proof.md does not exist yet, so these flags are not
// verified. They follow the phone route's `tailscale serve` commands (remote/settings.ts) and
// Tailscale's documented `tailscale funnel` CLI: `--bg` keeps it on after the command exits,
// `--https=443 off` removes the Funnel on port 443 (the only port Claude accepts).
/** `tailscale funnel --bg http://127.0.0.1:<port>`: public HTTPS on port 443, forwarded to the connector's loopback listener. */
export const funnelStartArgs = (port: number) => ["funnel", "--bg", `http://127.0.0.1:${port}`];
/** `tailscale funnel --https=443 off`. */
export const funnelStopArgs = () => ["funnel", "--https=443", "off"];
/** `tailscale funnel status --json`: the serve config whose output `parseFunnelStatus` reads. */
export const funnelStatusArgs = () => ["funnel", "status", "--json"];

export interface FunnelStatus {
  /** A Funnel is on for port 443 (and, when a port was given, forwards to that loopback port). */
  running: boolean;
  /** `https://<pc>.<tailnet>.ts.net`, when running. */
  publicUrl?: string;
}

/**
 * Reads the output of `tailscale funnel status --json`.
 * [ASSUMPTION] (W01): the output is Tailscale's serve config, e.g.
 * `{"TCP":{"443":{"HTTPS":true}},"Web":{"pc.tailnet.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47383"}}}},"AllowFunnel":{"pc.tailnet.ts.net:443":true}}`.
 * Output that cannot be read means "not running".
 */
export function parseFunnelStatus(json: string, port?: number): FunnelStatus {
  let s: { AllowFunnel?: Record<string, boolean>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }> };
  try {
    s = JSON.parse(json || "{}");
  } catch {
    return { running: false };
  }
  if (!s || typeof s !== "object") return { running: false };
  for (const [hostPort, on] of Object.entries(s.AllowFunnel ?? {})) {
    if (on !== true) continue;
    const m = /^(.+):443$/.exec(hostPort);
    if (!m?.[1]) continue;
    if (port !== undefined) {
      const proxies = Object.values(s.Web?.[hostPort]?.Handlers ?? {}).map((h) => h?.Proxy ?? "");
      const targets = [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `127.0.0.1:${port}`, `localhost:${port}`];
      if (!proxies.some((p) => targets.includes(p.replace(/\/$/, "")))) continue;
    }
    return { running: true, publicUrl: `https://${m[1].replace(/\.$/, "").toLowerCase()}` };
  }
  return { running: false };
}

export type PublicUrlCheck = { ok: true; publicUrl: string } | { ok: false; error: string };

function isPrivateOrLoopbackIp(host: string): boolean {
  const kind = isIP(host);
  if (kind === 4) {
    const [a = 0, b = 0] = host.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (kind === 6) {
    const h = host.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    if (mapped?.[1]) return isPrivateOrLoopbackIp(mapped[1]);
    // The URL parser writes an IPv4-mapped address in hex: ::ffff:7f00:1.
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
    if (hex?.[1] && hex[2]) {
      const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
      return isPrivateOrLoopbackIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return h === "::" || h === "::1" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h);
  }
  return false;
}

/**
 * Checks an address the user typed (route B) or Funnel gave (route A). Allowed: `https://`, port
 * 443 only (Claude accepts no other), no path except `/mcp`, no query, no user name, and a public
 * host (not loopback, not a private or link-local address, not a one-word or `.local` name).
 * On success `publicUrl` is the origin, without `/mcp` and without a final slash.
 */
export function checkPublicUrl(text: string): PublicUrlCheck {
  const raw = text.trim();
  if (!raw) return { ok: false, error: "Type the public address, e.g. https://pc.tailnet.ts.net" };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: "This is not a web address. It must start with https://" };
  }
  if (u.protocol !== "https:") return { ok: false, error: "The address must start with https:// (http:// is refused)" };
  if (u.username || u.password) return { ok: false, error: "The address must not contain a user name or password" };
  if (u.port && u.port !== "443") return { ok: false, error: `Port ${u.port} is refused: the chat websites accept only port 443 (the default https port)` };
  const path = u.pathname.replace(/\/+$/, "");
  if (path !== "" && path !== MCP_PATH) return { ok: false, error: `The address must have no path (only ${MCP_PATH} is accepted)` };
  if (u.search || u.hash) return { ok: false, error: "The address must have no ? or # part" };
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || isPrivateOrLoopbackIp(host)) {
    return { ok: false, error: "The address must be public: a loopback or private address cannot be reached by the chat websites" };
  }
  if (!isIP(host) && (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal"))) {
    return { ok: false, error: "The address must be a public name (a local network name cannot be reached by the chat websites)" };
  }
  return { ok: true, publicUrl: `https://${u.host.replace(/:443$/, "").replace(/\.$/, "").toLowerCase()}` };
}

/** The URL the user pastes into claude.ai or ChatGPT: `<publicUrl>/mcp`. Throws when the address is not allowed. */
export function connectorUrl(publicUrl: string): string {
  const c = checkPublicUrl(publicUrl);
  if (!c.ok) throw new Error(c.error);
  return `${c.publicUrl}${MCP_PATH}`;
}

/** The part of `fetch` the self-test uses, so tests can pass a fake. */
export type SelfTestFetch = (
  url: string,
  init: { method: "GET"; headers: Record<string, string>; redirect: "manual"; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null } }>;

/** The same shape as `WebSelfTest` in `@t3lab/protocol` (W02). */
export interface SelfTestResult {
  result: "ready" | "unreachable" | "wrong-address";
  at: string;
  detail?: string;
}

/**
 * Fetches `<publicUrl>/.well-known/oauth-protected-resource` through the internet with a random
 * value in `x-t3lab-self-test`. Ready only when the answer is 2xx and carries the same value back
 * (the listener echoes only the value the service gave it, so another server, or another
 * Harness, is "wrong-address"). No answer within 10 s, or a network error: "unreachable".
 * Redirects are not followed.
 */
export async function selfTest(publicUrl: string, fetch: SelfTestFetch, nonce: string, timeoutMs = SELF_TEST_TIMEOUT_MS): Promise<SelfTestResult> {
  const at = () => new Date().toISOString();
  const c = checkPublicUrl(publicUrl);
  if (!c.ok) return { result: "wrong-address", at: at(), detail: c.error };
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      ctrl.abort();
      resolve("timeout");
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([
      fetch(`${c.publicUrl}${SELF_TEST_PATH}`, { method: "GET", headers: { [SELF_TEST_HEADER]: nonce }, redirect: "manual", signal: ctrl.signal }),
      timeout,
    ]);
    if (res === "timeout") return { result: "unreachable", at: at(), detail: `No answer within ${Math.round(timeoutMs / 1000)} s` };
    if (res.headers.get(SELF_TEST_HEADER) !== nonce) {
      return { result: "wrong-address", at: at(), detail: `The address answered (HTTP ${res.status}), but not from this Harness` };
    }
    if (!res.ok) return { result: "unreachable", at: at(), detail: `HTTP ${res.status}` };
    return { result: "ready", at: at() };
  } catch (e) {
    if (ctrl.signal.aborted) return { result: "unreachable", at: at(), detail: `No answer within ${Math.round(timeoutMs / 1000)} s` };
    const msg = e instanceof Error ? e.message : String(e);
    return { result: "unreachable", at: at(), detail: msg.split(nonce).join("…").slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}
