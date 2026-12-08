import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { DRAWING_FILE_ROUTE, type DeviceRoute } from "@t3lab/protocol";

/** The URL of a request, or undefined when its target is not one (for example "//"); callers answer 400. */
export function safeUrl(req: IncomingMessage, base = "http://localhost"): URL | undefined {
  try {
    return new URL(req.url ?? "/", base);
  } catch {
    return undefined;
  }
}

/** One HTTP listener of the Core: the loopback one, or the LAN one the user turned on. */
export interface Listener {
  kind: "loopback" | "lan";
  host: string;
  port: number;
}

/**
 * Who a request comes from, by listener and Host header (9.2, 9.7).
 * - local: loopback with a loopback Host. The UI and CLI tokens work, and so do device tickets.
 * - remote: the LAN listener, or loopback reached through `tailscale serve`. Device tickets only.
 * Any other Host is refused, which stops DNS rebinding.
 */
export type Caller = { ok: true; remote: false; route: "this-pc"; host: string } | { ok: true; remote: true; route: Exclude<DeviceRoute, "this-pc">; host: string } | { ok: false };

const hostOf = (h: string, port: number) => (h.includes(":") ? `[${h}]:${port}` : `${h}:${port}`);

export function classify(req: IncomingMessage, l: Listener, tailscaleHost?: string): Caller {
  const host = (req.headers.host ?? "").toLowerCase();
  if (!host) return { ok: false };
  if (l.kind === "lan") return host === hostOf(l.host, l.port) ? { ok: true, remote: true, route: "lan", host } : { ok: false };
  const loopbackHosts = [`127.0.0.1:${l.port}`, `localhost:${l.port}`, `[::1]:${l.port}`];
  // tailscale serve forwards to loopback; it adds Tailscale-User-* and X-Forwarded-For headers.
  const tunnelled = req.headers["tailscale-user-login"] !== undefined || req.headers["x-forwarded-for"] !== undefined;
  if (loopbackHosts.includes(host)) return tunnelled ? { ok: true, remote: true, route: "tailscale", host } : { ok: true, remote: false, route: "this-pc", host };
  const bare = host.replace(/:443$/, "");
  if (tailscaleHost && bare === tailscaleHost.toLowerCase()) return { ok: true, remote: true, route: "tailscale", host };
  return { ok: false };
}

/** Origins the desktop app uses: the Tauri WebView and the Vite dev server on loopback. */
const LOCAL_APP_ORIGIN = /^(tauri:\/\/localhost|https?:\/\/tauri\.localhost|http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?)$/;

/**
 * Cross-site check for WebSocket upgrades and POSTs. No Origin (a CLI, a test) is fine; a browser
 * must be on the same origin. On loopback the desktop app's own origins are fine too.
 */
export function originAllowed(req: IncomingMessage, caller: Extract<Caller, { ok: true }>): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  const o = origin.toLowerCase();
  if (o === `http://${caller.host}` || o === `https://${caller.host}` || o === `https://${caller.host.replace(/:443$/, "")}`) return true;
  // Through tailscale serve the page is on https://<pc>.<tailnet>.ts.net even when the Host header is loopback.
  if (caller.route === "tailscale") return /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(o);
  return !caller.remote && LOCAL_APP_ORIGIN.test(o);
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

/**
 * The strict Content Security Policy of the web app: only its own scripts, styles, fonts and
 * workers; sockets only back to the same host. No inline script, no plugins, and nobody may frame
 * the app. It may frame its own origin only: the artifact frame shell (roadmap/e-artifacts.md 5.7,
 * 5.8, A18), which `default-src 'self'` allowed already and `frame-src 'self'` makes explicit.
 */
export function contentSecurityPolicy(host: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ws://${host} wss://${host.replace(/:443$/, "")}`,
    "frame-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

/**
 * Serves the built web app (apps/desktop/dist, or resources/ui in the installed app).
 * Only GET and HEAD, only files inside the folder, no dot-files and no source maps.
 * Vite's hashed files in /assets/ are cached for a year; the rest is checked each time.
 */
export function serveStatic(req: IncomingMessage, res: ServerResponse, uiDir: string | undefined, host: string): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  } catch {
    return false;
  }
  if (path.includes("\0") || path.split("/").some((p) => p.startsWith(".")) || path.endsWith(".map")) return false;
  // API routes never fall back to the app page.
  if (path.startsWith("/api/") || path === "/ws" || path === DRAWING_FILE_ROUTE) return false;
  const headers = { ...SECURITY_HEADERS, "content-security-policy": contentSecurityPolicy(host) };
  if (!uiDir) {
    if (path !== "/" && path !== "/index.html") return false;
    res.writeHead(404, { ...headers, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end("The web app is not built. Run pnpm build.");
    return true;
  }
  const root = resolve(uiDir);
  // Paths with no extension are app routes: they get index.html.
  const rel = path === "/" || !extname(path) ? "index.html" : normalize(path).replace(/^[/\\]+/, "");
  const file = resolve(join(root, rel));
  if (file !== root && !file.startsWith(root + sep)) return false;
  if (!existsSync(file) || !statSync(file).isFile()) return false;
  const ext = extname(file).toLowerCase();
  const immutable = path.startsWith("/assets/");
  res.writeHead(200, {
    ...headers,
    "content-type": TYPES[ext] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    ...(rel === "sw.js" ? { "service-worker-allowed": "/" } : {}),
  });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).pipe(res);
  return true;
}
