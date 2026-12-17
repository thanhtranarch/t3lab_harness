/**
 * The web connector's own HTTP listener (roadmap/f-web-chats.md F.4.1, F.6.2; task W06).
 *
 * - Binds `127.0.0.1` only (port 47383 by default). A tunnel the user runs forwards to this port,
 *   so a tunnel can never reach the UI, the phone API, the Hub or A2A, which listen elsewhere.
 * - Routes: `POST /mcp` (`GET` and `DELETE` answer 405: no server stream), the two metadata
 *   documents (RFC 9728 also at its path form `/.well-known/oauth-protected-resource/mcp`), the
 *   OAuth routes of W03, and `POST /teams/outgoing` while a project takes questions from Teams
 *   (TM05: its own HMAC check, no token). Everything else: 404.
 * - Only connector tokens (`t3w_…`) open `/mcp`; the UI, CLI, device, Hub and A2A tokens open
 *   nothing here. A connector token opens nothing but `/mcp`.
 * - `Host` must be the saved public host name or a loopback name (DNS rebinding). An `Origin`
 *   that is present must be the public address (no CORS: the websites call from their servers).
 * - Limits of F.6.2: 1 MB bodies (413), 60 calls a minute and 2 at once per connection (429),
 *   30 requests without a token a minute per address and 300 in all (429), 5 wrong tokens or
 *   codes per address in 10 minutes (429).
 * - Optional (W15, off by default): `/mcp` through the public address only from OpenAI's published
 *   addresses (`ipFilter`, checked before the token). Never the only gate.
 * - Nothing here logs a token, a code, a secret, a header or a body.
 *
 * The listener is open only while the main switch is on and the IT policy allows it (`active`);
 * `sync()` opens or closes it, and a request that comes in while it is not active is cut off.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { TEAMS_OUTGOING_MAX_BYTES, TEAMS_OUTGOING_PATH, WEB_CONNECTOR_PORT, WEB_LIMITS, WEB_MCP_PATH } from "@t3lab/protocol";
import { SECURITY_HEADERS } from "../api/web.js";
import type { SecretMasker } from "../security/masker.js";
import type { WebGrantStore } from "./grants.js";
import { SELF_TEST_HEADER } from "./address.js";
import { isCimdClientId } from "./cimd.js";
import { handleWebMcp, type WebMcpDeps } from "./mcp.js";
import type { IpCheck } from "./ranges.js";
import { WEB_OAUTH_PATHS, WebOAuthError, metadata, webIssuer, webResource, wwwAuthenticate, type WebOAuthParams, type WebOAuthServer } from "./oauth.js";

const MINUTE = 60_000;

/** The path form of the protected resource metadata for the resource `<origin>/mcp` (RFC 9728 3.1). */
export const WEB_PROTECTED_RESOURCE_MCP_PATH = WEB_OAUTH_PATHS.protectedResource + WEB_MCP_PATH;

/** How often the sign-in page asks whether the PC answered (an HTML refresh, no script). */
export const WEB_AUTHORIZE_REFRESH_S = 3;

export interface WebListenerDeps {
  oauth: WebOAuthServer;
  store: WebGrantStore;
  /** The MCP endpoint's dependencies (tools, Runner, settings, masker). */
  mcp: WebMcpDeps;
  /** The saved public address (settings `publicUrl`), or undefined while none is set. */
  publicUrl: () => string | undefined;
  /** The main switch is on and the IT policy allows the connector. Off: the listener closes. */
  active: () => boolean;
  /** Dynamic client registration on (default). Off: the metadata has no registration endpoint. */
  dcrEnabled?: () => boolean;
  masker?: SecretMasker;
  /**
   * The random value of a self-test in progress (the service makes one only when the user presses
   * Test). The protected-resource document echoes it in `x-t3lab-self-test` when the request
   * carries the same value, so the test can tell this Harness from another server.
   */
  selfTestNonce?: () => string | undefined;
  /**
   * The optional OpenAI address filter (W15), asked before the bearer check of `/mcp` for a call
   * that came through the public address. `address` is the caller's address the tunnel passed, or
   * undefined when it passed none. Returns undefined while the filter is off.
   */
  ipFilter?: (address: string | undefined) => IpCheck | undefined;
  /**
   * Questions from a Teams channel (notify/inbound.ts, TM05): `POST /teams/outgoing` exists only
   * while the policy allows it and a project has a saved key; otherwise that path is a 404 too.
   */
  teams?: {
    readonly enabled: boolean;
    handle(raw: Buffer, authorization: string | undefined): { status: number; body: unknown; badAuth?: boolean };
  };
  /** Errors the listener could not answer (masked; never a token, header or body). */
  log?: (line: string) => void;
  now?: () => number;
}

// ---------- Limits ----------

/** Counts events per key in a sliding window. Keys are capped so spoofed addresses cannot fill memory. */
export class WindowCounter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly max: number,
    private readonly maxKeys = 10_000,
  ) {}

  /** Milliseconds until the key may go on (0: it may), without counting. */
  wait(key: string, now: number): number {
    const list = this.live(key, now);
    if (list.length < this.max) return 0;
    return Math.max(1, list[0]! + this.windowMs - now);
  }

  /** Counts one event. */
  hit(key: string, now: number): void {
    const list = this.live(key, now);
    list.push(now);
    if (!this.hits.has(key)) {
      if (this.hits.size >= this.maxKeys) this.sweep(now);
      // Still full: the oldest key gives way (a flood of spoofed keys is caught by the total limit).
      if (this.hits.size >= this.maxKeys) this.hits.delete(this.hits.keys().next().value!);
      this.hits.set(key, list);
    }
  }

  /** Counts one event unless the key is over its limit; returns the wait (0: counted). */
  take(key: string, now: number): number {
    const w = this.wait(key, now);
    if (!w) this.hit(key, now);
    return w;
  }

  reset(): void {
    this.hits.clear();
  }

  private live(key: string, now: number): number[] {
    const list = this.hits.get(key) ?? [];
    const from = now - this.windowMs;
    while (list.length && list[0]! <= from) list.shift();
    return list;
  }

  private sweep(now: number): void {
    for (const [k, list] of this.hits) {
      if (!list.length || list[list.length - 1]! <= now - this.windowMs) this.hits.delete(k);
    }
  }
}

// ---------- Small helpers ----------

/** Thrown while reading a body: answered with this status. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const BASE_HEADERS: Record<string, string> = { ...SECURITY_HEADERS, "cache-control": "no-store", pragma: "no-cache" };

function sendJson(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  if (res.headersSent) return void res.end();
  res.writeHead(status, { ...BASE_HEADERS, "content-type": "application/json", ...extra }).end(JSON.stringify(body));
}

function sendEmpty(res: ServerResponse, status: number, extra: Record<string, string> = {}): void {
  if (res.headersSent) return void res.end();
  res.writeHead(status, { ...BASE_HEADERS, ...extra }).end();
}

/** An error answer: `{ error, error_description }` as OAuth and the MCP auth spec use. */
const errorBody = (error: string, description: string) => ({ error, error_description: description });

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const PAGE_STYLE =
  "body{font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#1b1f24;background:#fff}" +
  "h1{font-size:1.25rem}.code{font:600 2rem ui-monospace,monospace;letter-spacing:.3em;padding:.5rem 1rem;border:1px solid #c8ccd1;display:inline-block}" +
  "p{line-height:1.5}.small{color:#57606a;font-size:.875rem}";
const PAGE_STYLE_HASH = createHash("sha256").update(PAGE_STYLE, "utf8").digest("base64");

/** The sign-in page's policy: no script at all, only its one inline style, no form, no frame. */
export const WEB_PAGE_CSP = [
  "default-src 'none'",
  `style-src 'sha256-${PAGE_STYLE_HASH}'`,
  "img-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** A plain HTML page (the sign-in page). `refresh`: reload after that many seconds (same URL). */
function sendPage(res: ServerResponse, status: number, title: string, bodyHtml: string, refresh?: number): void {
  if (res.headersSent) return void res.end();
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="referrer" content="no-referrer">${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ""}` +
    `<title>${escapeHtml(title)}</title><style>${PAGE_STYLE}</style></head><body>${bodyHtml}</body></html>`;
  res.writeHead(status, { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": WEB_PAGE_CSP }).end(html);
}

/** Query string or form body as OAuth parameters: a parameter given twice becomes a list (and W03 refuses it). */
export function toParams(sp: URLSearchParams): WebOAuthParams {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of sp) {
    const had = out[k];
    out[k] = had === undefined ? v : Array.isArray(had) ? [...had, v] : [had, v];
  }
  return out;
}

const mediaType = (req: IncomingMessage) => (req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();

/**
 * The caller's address for limits and the audit. Through a tunnel the socket is loopback; then
 * the right-most `X-Forwarded-For` entry is the one the nearest proxy (the tunnel) saw.
 * **[ASSUMPTION] (W01)** Tailscale Funnel and cloudflared add `X-Forwarded-For`; when they do not,
 * every caller shares the tunnel's loopback address and the per-address limits act as totals.
 */
export function callerAddress(req: IncomingMessage): string {
  return forwardedAddress(req) ?? (req.socket.remoteAddress ?? "").slice(0, 64);
}

/** The right-most `X-Forwarded-For` entry of a request the tunnel (on loopback) forwarded, else undefined. */
export function forwardedAddress(req: IncomingMessage): string | undefined {
  const sock = req.socket.remoteAddress ?? "";
  const loopback = sock === "127.0.0.1" || sock === "::1" || sock === "::ffff:127.0.0.1";
  const fwd = req.headers["x-forwarded-for"];
  if (!loopback || typeof fwd !== "string") return undefined;
  const last = fwd.split(",").pop()!.trim();
  return /^[0-9A-Fa-f:.]{2,45}$/.test(last) ? last : undefined;
}

/** Reads the body, at most `max` bytes (413 above; a Content-Length over it is refused before reading). */
function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] ?? "0");
    if (Number.isFinite(declared) && declared > max) {
      reject(new HttpError(413, `The request body is larger than ${max.toLocaleString("en-US")} bytes.`));
      return;
    }
    let size = 0;
    let done = false;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > max) {
        done = true;
        chunks.length = 0;
        reject(new HttpError(413, `The request body is larger than ${max.toLocaleString("en-US")} bytes.`));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!done) resolve(Buffer.concat(chunks));
    });
    req.on("error", (e) => {
      if (!done) reject(e);
      done = true;
    });
  });
}

// ---------- The listener ----------

export class WebConnectorListener {
  private http: HttpServer | undefined;
  private openingPromise: Promise<void> | undefined;
  private readonly sockets = new Set<Socket>();
  private boundPort: number | undefined;

  /** Requests without a token, per address and in all (F.6.2). */
  readonly anonymous = new WindowCounter(MINUTE, WEB_LIMITS.anonymousPerMinute);
  readonly anonymousTotal = new WindowCounter(MINUTE, WEB_LIMITS.anonymousPerMinuteTotal);
  /** Wrong tokens or codes per address (F.6.2). */
  readonly badAuth = new WindowCounter(WEB_LIMITS.badAuthWindowMs, WEB_LIMITS.badAuthPerWindow);
  /** Calls per connection per minute. */
  readonly calls = new WindowCounter(MINUTE, WEB_LIMITS.callsPerMinute);
  private readonly running = new Map<string, number>();
  /** Requests refused by a limit since the listener started (the panel shows a warning). */
  limited = 0;

  constructor(
    private readonly d: WebListenerDeps,
    private readonly port: number = WEB_CONNECTOR_PORT,
  ) {}

  /** The port while open, else undefined. */
  get listeningPort(): number | undefined {
    return this.http ? this.boundPort : undefined;
  }

  get listening(): boolean {
    return this.http !== undefined && this.boundPort !== undefined;
  }

  /** Opens the listener when active (switch on, policy allows), closes it otherwise. */
  async sync(): Promise<void> {
    if (this.d.active()) await this.open();
    else await this.close();
  }

  /** Binds 127.0.0.1 only. A port in use is an error (the tunnel forwards to this port). */
  async open(): Promise<void> {
    if (this.http) return this.openingPromise;
    const http = createServer({ requestTimeout: 30_000, headersTimeout: 15_000, maxHeaderSize: 16 * 1024 }, (req, res) => this.handle(req, res));
    http.keepAliveTimeout = 5_000;
    http.maxConnections = 200;
    http.on("connection", (s: Socket) => {
      this.sockets.add(s);
      s.on("close", () => this.sockets.delete(s));
    });
    http.on("clientError", (_err, socket) => {
      if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      else socket.destroy();
    });
    this.http = http;
    this.openingPromise = new Promise<void>((resolve, reject) => {
      http.once("error", (err: NodeJS.ErrnoException) => {
        this.http = undefined;
        this.boundPort = undefined;
        reject(err.code === "EADDRINUSE" ? new Error(`Port ${this.port} on 127.0.0.1 is in use: the web connector needs it (the tunnel forwards to it). Close the program that uses it and turn the connector on again.`) : err);
      });
      http.listen(this.port, "127.0.0.1", () => {
        this.boundPort = (http.address() as AddressInfo).port;
        resolve();
      });
    });
    return this.openingPromise;
  }

  /** Closes the listener and cuts every open connection at once. */
  async close(): Promise<void> {
    const http = this.http;
    if (!http) return;
    this.http = undefined;
    this.boundPort = undefined;
    this.openingPromise = undefined;
    await new Promise<void>((resolve) => {
      http.close(() => resolve());
      for (const s of this.sockets) s.destroy();
      this.sockets.clear();
    });
    this.running.clear();
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private log(line: string): void {
    this.d.log?.(this.d.masker ? this.d.masker.mask(line) : line);
  }

  /** The loopback Host names of this listener. */
  private loopbackHosts(): string[] {
    const p = this.boundPort ?? this.port;
    return [`127.0.0.1:${p}`, `localhost:${p}`, `[::1]:${p}`];
  }

  /** The public origin (`https://host`), or undefined while no valid address is saved. */
  private publicOrigin(): string | undefined {
    const url = this.d.publicUrl();
    if (!url) return undefined;
    try {
      return webIssuer(url).toLowerCase();
    } catch {
      return undefined;
    }
  }

  /** F.4.1: the Host header is the public host name or a loopback name; anything else stops DNS rebinding. */
  hostAllowed(host: string | undefined): boolean {
    if (!host) return false;
    const h = host.toLowerCase();
    if (this.loopbackHosts().includes(h)) return true;
    const origin = this.publicOrigin();
    if (!origin) return false;
    const pub = new URL(origin).host; // no port when it is 443
    return h === pub || h === `${pub}:443`;
  }

  /**
   * The request came through the public address: its Host is not a loopback name (so, after
   * `hostAllowed`, it is the public host name), or a tunnel forwarded it (`X-Forwarded-For`). A
   * call made on this PC to `127.0.0.1:<port>` with no forwarding header is not.
   */
  viaPublic(req: IncomingMessage): boolean {
    const host = (req.headers.host ?? "").toLowerCase();
    return !this.loopbackHosts().includes(host) || req.headers["x-forwarded-for"] !== undefined;
  }

  /** An Origin that is present must be the public address (MCP transport security). */
  originAllowed(origin: string | undefined): boolean {
    if (origin === undefined) return true;
    const pub = this.publicOrigin();
    return !!pub && origin.toLowerCase() === pub;
  }

  /** Every request. Exposed for tests; the HTTP server calls it. */
  handle(req: IncomingMessage, res: ServerResponse): void {
    // The switch or the policy turned off while a connection was open: nothing answers.
    if (!this.d.active()) {
      req.socket.destroy();
      return;
    }
    void this.route(req, res).catch((err: unknown) => {
      this.log(`web connector: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent) sendJson(res, 500, errorBody("server_error", "The web connector could not answer this request."));
      else res.end();
    });
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.hostAllowed(req.headers.host)) return sendJson(res, 403, errorBody("forbidden", "This host name is not the web connector's address."));
    if (!this.originAllowed(req.headers.origin)) return sendJson(res, 403, errorBody("forbidden", "Cross-site request refused."));
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      return sendJson(res, 400, errorBody("invalid_request", "Bad request target."));
    }
    const path = url.pathname;
    const address = callerAddress(req);
    const method = req.method ?? "GET";

    if (path === WEB_MCP_PATH) return this.mcp(req, res, address);
    if (path === TEAMS_OUTGOING_PATH && this.d.teams?.enabled) return this.teamsOutgoing(req, res, address);

    const routes: Record<string, string[]> = {
      [WEB_OAUTH_PATHS.protectedResource]: ["GET", "HEAD"],
      [WEB_PROTECTED_RESOURCE_MCP_PATH]: ["GET", "HEAD"],
      [WEB_OAUTH_PATHS.authorizationServer]: ["GET", "HEAD"],
      [WEB_OAUTH_PATHS.register]: ["POST"],
      [WEB_OAUTH_PATHS.authorize]: ["GET"],
      [WEB_OAUTH_PATHS.authorizeWait]: ["GET"],
      [WEB_OAUTH_PATHS.token]: ["POST"],
      [WEB_OAUTH_PATHS.revoke]: ["POST"],
    };
    const allowed = routes[path];
    if (!allowed) return sendJson(res, 404, errorBody("not_found", "Not found."));
    if (!allowed.includes(method)) return sendJson(res, 405, errorBody("invalid_request", `${allowed.join(", ")} only.`), { allow: allowed.join(", ") });

    // Every request here carries no bearer token: the anonymous limits (F.6.2).
    if (!this.takeAnonymous(res, address)) return;

    try {
      switch (path) {
        case WEB_OAUTH_PATHS.protectedResource:
        case WEB_PROTECTED_RESOURCE_MCP_PATH: {
          const doc = metadata(this.requirePublicUrl()).protectedResource;
          const nonce = this.d.selfTestNonce?.();
          const sent = req.headers[SELF_TEST_HEADER];
          return sendJson(res, 200, doc, nonce && typeof sent === "string" && sent === nonce ? { [SELF_TEST_HEADER]: nonce } : undefined);
        }
        case WEB_OAUTH_PATHS.authorizationServer:
          return sendJson(res, 200, metadata(this.requirePublicUrl(), { dcr: this.d.dcrEnabled?.() ?? true }).authorizationServer);
        case WEB_OAUTH_PATHS.register:
          return await this.register(req, res, address);
        case WEB_OAUTH_PATHS.authorize:
          return await this.authorize(res, url, address);
        case WEB_OAUTH_PATHS.authorizeWait:
          return this.authorizeWait(res, url);
        case WEB_OAUTH_PATHS.token:
          return await this.token(req, res, address);
        case WEB_OAUTH_PATHS.revoke:
          return await this.revoke(req, res, address);
      }
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, errorBody("invalid_request", err.message));
      if (err instanceof WebOAuthError) return sendJson(res, err.status, err.body());
      throw err;
    }
  }

  private requirePublicUrl(): string {
    const url = this.d.publicUrl();
    if (!url) throw new WebOAuthError("temporarily_unavailable", "The web connector has no public address yet.", 503);
    webIssuer(url);
    return url;
  }

  /** Counts a request without a token; answers 429 and returns false when over a limit. */
  private takeAnonymous(res: ServerResponse, address: string): boolean {
    const now = this.now();
    const wait = Math.max(this.anonymous.wait(address, now), this.anonymousTotal.wait("*", now));
    if (wait) {
      this.limited++;
      sendJson(res, 429, errorBody("too_many_requests", "Too many requests. Try again later."), { "retry-after": String(Math.ceil(wait / 1000)) });
      return false;
    }
    this.anonymous.hit(address, now);
    this.anonymousTotal.hit("*", now);
    return true;
  }

  /** Before a request that checks a token or a code: 429 when this address failed too often. */
  private refuseIfBadAuth(res: ServerResponse, address: string): boolean {
    const wait = this.badAuth.wait(address, this.now());
    if (!wait) return false;
    this.limited++;
    sendJson(res, 429, errorBody("too_many_requests", "Too many wrong tokens or codes from this address. Try again later."), { "retry-after": String(Math.ceil(wait / 1000)) });
    return true;
  }

  // ---------- OAuth routes (W03) ----------

  private async readForm(req: IncomingMessage): Promise<WebOAuthParams> {
    if (mediaType(req) !== "application/x-www-form-urlencoded") throw new WebOAuthError("invalid_request", "The body must be application/x-www-form-urlencoded.");
    const raw = await readBody(req, WEB_LIMITS.maxBodyBytes);
    return toParams(new URLSearchParams(raw.toString("utf8")));
  }

  private async register(req: IncomingMessage, res: ServerResponse, address: string): Promise<void> {
    if (mediaType(req) !== "application/json") throw new WebOAuthError("invalid_client_metadata", "The registration body must be application/json.");
    const raw = await readBody(req, WEB_LIMITS.maxBodyBytes);
    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new WebOAuthError("invalid_client_metadata", "The registration body is not JSON.");
    }
    sendJson(res, 201, this.d.oauth.register(body, this.now(), { address }));
  }

  /**
   * Starts a sign-in, then sends the browser to the wait page (a reload does not start another).
   *
   * A CIMD `client_id` (an `https://` URL) makes the OAuth server fetch a document, so the limits
   * of F.6.2 cover that fetch too: the request already counts as one without a token (per address
   * and in all); an address with too many refusals (`badAuth`) is refused before any fetch; and a
   * document that is refused counts as a wrong code for that address. The fetch itself is
   * `safeCimdFetch` (https only, no redirect, 5 KB, public addresses only) with a cache and its own
   * cap per minute (`cimd.ts`). "Accept new connections" off: nothing is fetched.
   */
  private async authorize(res: ServerResponse, url: URL, address: string): Promise<void> {
    const params = toParams(url.searchParams);
    const clientId = params.client_id;
    const cimd = typeof clientId === "string" && isCimdClientId(clientId);
    if (cimd && this.refuseIfBadAuth(res, address)) return;
    try {
      const r = await this.d.oauth.authorize(params, this.now());
      res.writeHead(303, { ...BASE_HEADERS, location: `${WEB_OAUTH_PATHS.authorizeWait}?request=${encodeURIComponent(r.requestId)}` }).end();
    } catch (err) {
      if (!(err instanceof WebOAuthError)) throw err;
      if (cimd && err.code === "invalid_client") this.badAuth.hit(address, this.now());
      // The client and its redirect URI were checked: the website gets the error (RFC 6749 4.1.2.1).
      if (err.redirect) return void res.writeHead(303, { ...BASE_HEADERS, location: err.redirect }).end();
      sendPage(res, err.status, "T3Lab Harness: sign-in refused", `<h1>This sign-in cannot go on</h1><p>${escapeHtml(err.message)}</p>`);
    }
  }

  /** The sign-in page: the code while it waits, then the redirect the PC decided. */
  private authorizeWait(res: ServerResponse, url: URL): void {
    const id = url.searchParams.get("request") ?? "";
    const s = this.d.oauth.authorizeStatus(id, this.now());
    if (s.status === "done") return void res.writeHead(303, { ...BASE_HEADERS, location: s.redirect }).end();
    if (s.status === "expired") {
      return sendPage(res, 410, "T3Lab Harness: sign-in expired", "<h1>This sign-in has ended</h1><p>It expired or was already answered. Start the connection again on the website.</p>");
    }
    sendPage(
      res,
      200,
      "T3Lab Harness: allow this connection",
      `<h1>Allow this connection on your PC</h1>` +
        `<p class="code" aria-label="Code">${escapeHtml(s.code)}</p>` +
        `<p>Open T3Lab Harness on your PC. Go to Connections → Desktop remote. Press Allow if you see the same code.</p>` +
        `<p class="small">This page does not ask for a password. It moves on by itself once the PC answers.</p>`,
      WEB_AUTHORIZE_REFRESH_S,
    );
  }

  private async token(req: IncomingMessage, res: ServerResponse, address: string): Promise<void> {
    if (this.refuseIfBadAuth(res, address)) return;
    const params = await this.readForm(req);
    const authorization = req.headers.authorization;
    try {
      sendJson(res, 200, this.d.oauth.token(params, this.now(), { address, ...(authorization !== undefined ? { authorization } : {}) }));
    } catch (err) {
      if (!(err instanceof WebOAuthError)) throw err;
      if (err.code === "invalid_grant" || err.code === "invalid_client") this.badAuth.hit(address, this.now());
      sendJson(res, err.status, err.body(), this.basicChallenge(err, authorization));
    }
  }

  private async revoke(req: IncomingMessage, res: ServerResponse, address: string): Promise<void> {
    if (this.refuseIfBadAuth(res, address)) return;
    const params = await this.readForm(req);
    const authorization = req.headers.authorization;
    try {
      this.d.oauth.revoke(params, this.now(), { address, ...(authorization !== undefined ? { authorization } : {}) });
      sendEmpty(res, 200);
    } catch (err) {
      if (!(err instanceof WebOAuthError)) throw err;
      if (err.code === "invalid_client") this.badAuth.hit(address, this.now());
      sendJson(res, err.status, err.body(), this.basicChallenge(err, authorization));
    }
  }

  /** RFC 6749 5.2: a 401 invalid_client of a request that used the Authorization header names the scheme it used. */
  private basicChallenge(err: WebOAuthError, authorization: string | undefined): Record<string, string> {
    return err.status === 401 && err.code === "invalid_client" && authorization !== undefined ? { "www-authenticate": 'Basic realm="t3lab-web-connector", charset="UTF-8"' } : {};
  }

  // ---------- /teams/outgoing (TM05) ----------

  /** A Teams outgoing webhook's POST: no token, its HMAC is the check (notify/inbound.ts). */
  private async teamsOutgoing(req: IncomingMessage, res: ServerResponse, address: string): Promise<void> {
    if (req.method !== "POST") return sendJson(res, 405, errorBody("invalid_request", "POST only."), { allow: "POST" });
    if (!this.takeAnonymous(res, address)) return;
    if (this.refuseIfBadAuth(res, address)) return;
    let raw: Buffer;
    try {
      raw = await readBody(req, TEAMS_OUTGOING_MAX_BYTES);
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, errorBody("invalid_request", err.message));
      throw err;
    }
    const authorization = req.headers.authorization;
    const answer = this.d.teams!.handle(raw, authorization);
    if (answer.badAuth) this.badAuth.hit(address, this.now());
    sendJson(res, answer.status, answer.body);
  }

  // ---------- /mcp ----------

  private async mcp(req: IncomingMessage, res: ServerResponse, address: string): Promise<void> {
    if (req.method !== "POST") {
      // No server stream (GET) and no session to end (DELETE): F.4.1.
      return sendJson(res, 405, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Method not allowed: POST only." } }, { allow: "POST" });
    }
    const publicUrl = this.d.publicUrl();
    let resource: string;
    let challenge: (error?: "invalid_token") => string;
    try {
      resource = webResource(publicUrl ?? "");
      challenge = (e) => wwwAuthenticate(publicUrl!, e);
    } catch {
      return sendJson(res, 503, errorBody("temporarily_unavailable", "The web connector has no public address yet."));
    }

    // The optional OpenAI address filter (W15): before the token is read, only through the public address.
    if (this.d.ipFilter && this.viaPublic(req)) {
      const verdict = this.d.ipFilter(forwardedAddress(req));
      if (verdict && !verdict.ok) {
        this.d.store.audit({ kind: "mcp", outcome: "http 403", address }, this.now());
        return sendJson(res, 403, { jsonrpc: "2.0", id: null, error: { code: -32000, message: verdict.message } });
      }
    }

    const auth = req.headers.authorization;
    const bearer = auth !== undefined && /^Bearer [ ]*\S/i.test(auth) ? auth.replace(/^Bearer[ ]+/i, "").trim() : undefined;
    if (bearer === undefined) {
      // No token (or another scheme): discovery. Counted as a request without a token.
      if (!this.takeAnonymous(res, address)) return;
      return sendJson(res, 401, errorBody("invalid_token", "An access token is needed."), { "www-authenticate": challenge() });
    }
    if (this.refuseIfBadAuth(res, address)) return;
    const now = this.now();
    let access;
    try {
      access = this.d.oauth.check(bearer, resource, now);
    } catch (err) {
      if (!(err instanceof WebOAuthError)) throw err;
      this.badAuth.hit(address, now);
      this.d.store.audit({ kind: "mcp", outcome: "http 401", address }, now);
      return sendJson(res, 401, errorBody("invalid_token", "The access token is invalid, expired or revoked."), { "www-authenticate": challenge("invalid_token") });
    }
    const refuse = (status: 413 | 429, message: string, extra: Record<string, string> = {}) => {
      if (status === 429) this.limited++;
      this.d.store.audit({ grantId: access.grantId, grantName: access.name, kind: "mcp", outcome: `http ${status}`, address }, this.now());
      sendJson(res, status, { jsonrpc: "2.0", id: null, error: { code: -32000, message } }, extra);
    };

    // 60 calls a minute and 2 at once per connection (F.6.2).
    const wait = this.calls.wait(access.grantId, now);
    if (wait) return refuse(429, `Too many calls: at most ${WEB_LIMITS.callsPerMinute} a minute per connection.`, { "retry-after": String(Math.ceil(wait / 1000)) });
    const running = this.running.get(access.grantId) ?? 0;
    if (running >= WEB_LIMITS.maxConcurrent) return refuse(429, `Too many calls at once: at most ${WEB_LIMITS.maxConcurrent} per connection.`, { "retry-after": "1" });
    this.calls.hit(access.grantId, now);
    this.running.set(access.grantId, running + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const n = (this.running.get(access.grantId) ?? 1) - 1;
      if (n > 0) this.running.set(access.grantId, n);
      else this.running.delete(access.grantId);
    };
    res.on("close", release);

    try {
      let raw: Buffer;
      try {
        raw = await readBody(req, WEB_LIMITS.maxBodyBytes);
      } catch (err) {
        if (err instanceof HttpError) return refuse(413, err.message);
        throw err;
      }
      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        return sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: the body is not JSON." } });
      }
      // One message per request, so the limits count every call (MCP 2025-06-18 has no batches).
      if (Array.isArray(body)) return sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported: send one JSON-RPC message per request." } });
      // The answer gets the listener's security headers; the transport adds its own.
      for (const [k, v] of Object.entries(BASE_HEADERS)) res.setHeader(k, v);
      await handleWebMcp(req, res, body, access, address, this.d.mcp);
    } finally {
      if (res.writableFinished || res.destroyed) release();
    }
  }
}
