/**
 * OAuth Client ID Metadata Documents (CIMD) for the web connector (roadmap/l-chatgpt-tunnel-cimd.md
 * L.4, L.5). A website may use an `https://` URL as its `client_id`; the URL serves a JSON
 * document that names the client and its redirect URIs. We fetch it instead of asking the website
 * to register by DCR.
 *
 * Specs followed: draft-ietf-oauth-client-id-metadata-document (-00 as the MCP spec 2025-11-25
 * cites it, checked against -03). Where the draft leaves room we are stricter:
 *
 * - **Host allowlist.** Only `client_id` URLs on `CIMD_ALLOWED_HOSTS` (claude.ai, chatgpt.com) are
 *   fetched. Any other URL is refused before any network use. This removes most of the SSRF
 *   surface: a caller of `/oauth/authorize` cannot make the Core fetch an address of its choice.
 * - **URL form.** https, default port, no user info, no fragment, no query, a path other than `/`,
 *   and already in canonical form (`new URL(id).href === id`, so no dot segments or case tricks).
 * - **The fetch** (`safeCimdFetch`): https only, never follows a redirect, at most 5 KB, a short
 *   timeout, no connection reuse, and an address check after DNS: every address the name resolves
 *   to must be public (not RFC 6890 special-use, private, loopback, link-local, CGNAT, multicast).
 *   The socket connects to the checked address (the check runs inside the socket's own `lookup`),
 *   so a second DNS answer cannot swap it.
 * - **The document.** HTTP 200 only; a JSON object; `client_id` string-equal to the URL;
 *   `redirect_uris` must list the requested `redirect_uri` exactly, and that URI must be https on
 *   the client's own host; no `client_secret`; no shared-secret token auth method; when
 *   `grant_types` / `response_types` are given they must allow `authorization_code` / `code`.
 * - **Cache.** A good document is kept for its `Cache-Control: max-age`, at least 1 minute and at
 *   most 1 hour (10 minutes when no header). Errors are never cached. Fetches of the same URL at
 *   the same time share one request, and there is a total cap per minute.
 *
 * Every time comes in as `now` (ms), and the fetch is a function passed in, so tests need no
 * network.
 */
import { lookup as dnsLookup } from "node:dns";
import { request as httpsRequest, type RequestOptions } from "node:https";
import type { IncomingMessage } from "node:http";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { WEB_LIMITS } from "@t3lab/protocol";

const MINUTE = 60_000;

/** The only hosts whose client ID metadata documents we fetch. Exact host names, no subdomains. */
export const CIMD_ALLOWED_HOSTS: readonly string[] = ["claude.ai", "chatgpt.com"];

export const CIMD_LIMITS = {
  /** Largest document read (the draft suggests about 5 KB). */
  maxBytes: 5 * 1024,
  /** The whole fetch (DNS, TLS, answer) must end within this. */
  timeoutMs: 5_000,
  /** Longest `client_id` URL accepted. */
  maxUrlChars: 512,
  /** Cache of a good document: `max-age` clamped to [min, max]; `defaultCacheMs` without a header. */
  minCacheMs: MINUTE,
  maxCacheMs: 60 * MINUTE,
  defaultCacheMs: 10 * MINUTE,
  /** Documents kept at most. */
  maxCacheEntries: 50,
  /** Network fetches per minute, from all callers (the anonymous per-address limit of F.6.2). */
  fetchesPerMinute: WEB_LIMITS.anonymousPerMinute,
} as const;

/** What a fetch answers. `body` is the raw text, already capped by the fetch. */
export interface CimdHttpResponse {
  status: number;
  /** Lower-case header names. */
  headers: Readonly<Record<string, string | undefined>>;
  body: string;
}

/** Fetches a client ID metadata document. Must not follow redirects. Rejects on any failure. */
export type CimdFetch = (url: string) => Promise<CimdHttpResponse>;

/** Why a `client_id` URL or its document was refused. The message is safe to show on the sign-in page. */
export class CimdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CimdError";
  }
}

/** A checked client ID metadata document. */
export interface CimdClient {
  /** The `client_id` URL (string-equal to the document's `client_id`). */
  clientId: string;
  /** The host of the URL: one of `CIMD_ALLOWED_HOSTS`. */
  host: string;
  /** `client_name`, raw (the OAuth server cleans it before showing it). */
  name?: string;
  redirectUris: string[];
}

// ---------- The client_id URL ----------

/** True when a `client_id` is meant as a CIMD URL (it starts with `https://`, any case). */
export const isCimdClientId = (clientId: string): boolean => /^https:\/\//i.test(clientId);

/**
 * Checks a `client_id` URL before any fetch. Returns its host; throws `CimdError` when the URL is
 * not one we fetch.
 */
export function checkCimdUrl(clientId: string, allowedHosts: readonly string[] = CIMD_ALLOWED_HOSTS): string {
  if (clientId.length > CIMD_LIMITS.maxUrlChars) throw new CimdError("The client_id URL is too long.");
  let u: URL;
  try {
    u = new URL(clientId);
  } catch {
    throw new CimdError("The client_id is not a valid URL.");
  }
  if (u.protocol !== "https:") throw new CimdError("A client_id URL must use https.");
  if (u.username || u.password) throw new CimdError("A client_id URL must not hold a user name or password.");
  if (u.hash || clientId.includes("#")) throw new CimdError("A client_id URL must not have a #fragment.");
  if (u.search || clientId.includes("?")) throw new CimdError("A client_id URL must not have a query.");
  if (u.port) throw new CimdError("A client_id URL must use the default https port.");
  if (u.pathname === "/" || u.pathname === "") throw new CimdError("A client_id URL must have a path.");
  if (u.href !== clientId) throw new CimdError("The client_id URL is not in canonical form.");
  if (!allowedHosts.includes(u.hostname)) throw new CimdError(`The T3Lab web connector does not accept clients from ${u.hostname}.`);
  return u.hostname;
}

// ---------- The document ----------

/** Token endpoint methods with a shared secret: a metadata document must not use them (draft 4.1). */
const SHARED_SECRET_METHODS = new Set(["client_secret_post", "client_secret_basic", "client_secret_jwt"]);

/**
 * Checks a fetched document for `clientId` (everything but the redirect URI of one request, which
 * `checkCimdRedirect` checks). Throws `CimdError` on any rule it breaks.
 */
export function checkCimdDocument(clientId: string, host: string, res: CimdHttpResponse): CimdClient {
  if (res.status >= 300 && res.status < 400) throw new CimdError("The client's metadata document answered with a redirect; redirects are not followed.");
  if (res.status !== 200) throw new CimdError(`The client's metadata document could not be read (HTTP ${res.status}).`);
  if (Buffer.byteLength(res.body, "utf8") > CIMD_LIMITS.maxBytes) throw new CimdError("The client's metadata document is too large.");
  let doc: unknown;
  try {
    doc = JSON.parse(res.body);
  } catch {
    throw new CimdError("The client's metadata document is not JSON.");
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new CimdError("The client's metadata document is not a JSON object.");
  const d = doc as Record<string, unknown>;

  // Plain string compare, no normalisation (draft 4.1).
  if (d.client_id !== clientId) throw new CimdError("The client_id in the metadata document does not match its URL.");
  if (d.client_secret !== undefined || d.client_secret_expires_at !== undefined) throw new CimdError("The client's metadata document must not hold a client secret.");
  const method = d.token_endpoint_auth_method;
  if (method !== undefined && (typeof method !== "string" || SHARED_SECRET_METHODS.has(method))) {
    throw new CimdError("The client's metadata document asks for a shared-secret token endpoint method.");
  }
  if (d.grant_types !== undefined && (!Array.isArray(d.grant_types) || !d.grant_types.includes("authorization_code"))) {
    throw new CimdError("The client's metadata document does not allow the authorization_code grant.");
  }
  if (d.response_types !== undefined && (!Array.isArray(d.response_types) || !d.response_types.includes("code"))) {
    throw new CimdError('The client\'s metadata document does not allow the response type "code".');
  }

  const uris = d.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 20 || !uris.every((u) => typeof u === "string" && u.length <= 2_000)) {
    throw new CimdError("The client's metadata document has no valid redirect_uris.");
  }
  return {
    clientId,
    host,
    ...(typeof d.client_name === "string" ? { name: d.client_name } : {}),
    redirectUris: [...new Set(uris as string[])],
  };
}

/**
 * The `redirect_uri` of an authorization request against a checked document: listed exactly (no
 * normalisation), and an https address on the client's own host (stricter than the draft).
 */
export function checkCimdRedirect(client: CimdClient, redirectUri: string): void {
  if (!client.redirectUris.includes(redirectUri)) throw new CimdError("The redirect URI is not listed in the client's metadata document.");
  let r: URL;
  try {
    r = new URL(redirectUri);
  } catch {
    throw new CimdError("The redirect URI is not a valid URL.");
  }
  if (r.protocol !== "https:" || r.hostname !== client.host || r.port || r.username || r.password || r.hash) {
    throw new CimdError("The redirect URI must be an https address on the client's own host.");
  }
}

/** How long to keep a good answer, from its Cache-Control header (clamped). */
export function cimdCacheMs(cacheControl: string | undefined): number {
  const cc = (cacheControl ?? "").toLowerCase();
  if (/(^|[,\s])(no-store|no-cache)\b/.test(cc)) return CIMD_LIMITS.minCacheMs;
  const m = /(?:^|[,\s])max-age\s*=\s*"?(\d{1,10})"?/.exec(cc);
  const ms = m ? Number(m[1]) * 1000 : CIMD_LIMITS.defaultCacheMs;
  return Math.min(CIMD_LIMITS.maxCacheMs, Math.max(CIMD_LIMITS.minCacheMs, ms));
}

// ---------- The resolver (fetch + checks + cache) ----------

export interface CimdResolverOptions {
  /** The fetch; default `safeCimdFetch()`. Tests pass a fake. */
  fetch?: CimdFetch;
  /** The hosts we fetch from; default `CIMD_ALLOWED_HOSTS`. */
  allowedHosts?: readonly string[];
  /** Network fetches per minute from all callers; default `CIMD_LIMITS.fetchesPerMinute`. */
  fetchesPerMinute?: number;
}

interface CacheEntry {
  client: CimdClient;
  expiresAt: number;
}

export class CimdResolver {
  private readonly fetch: CimdFetch;
  private readonly allowedHosts: readonly string[];
  private readonly fetchesPerMinute: number;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<CimdHttpResponse>>();
  private fetchTimes: number[] = [];
  /** Network fetches made (tests read it). */
  fetches = 0;

  constructor(opts: CimdResolverOptions = {}) {
    this.fetch = opts.fetch ?? safeCimdFetch();
    this.allowedHosts = opts.allowedHosts ?? CIMD_ALLOWED_HOSTS;
    this.fetchesPerMinute = opts.fetchesPerMinute ?? CIMD_LIMITS.fetchesPerMinute;
  }

  /**
   * The checked document of `clientId` for this `redirectUri`: from the cache, or fetched.
   * Throws `CimdError` on any failure (nothing is cached then).
   */
  async resolve(clientId: string, redirectUri: string, now: number): Promise<CimdClient> {
    const host = checkCimdUrl(clientId, this.allowedHosts);
    const hit = this.cache.get(clientId);
    if (hit && hit.expiresAt > now) {
      checkCimdRedirect(hit.client, redirectUri);
      return hit.client;
    }
    if (hit) this.cache.delete(clientId);

    let pending = this.inFlight.get(clientId);
    if (!pending) {
      this.fetchTimes = this.fetchTimes.filter((t) => t > now - MINUTE);
      if (this.fetchTimes.length >= this.fetchesPerMinute) throw new CimdError("Too many client metadata documents were fetched in the last minute. Try again later.");
      this.fetchTimes.push(now);
      this.fetches++;
      pending = this.fetch(clientId);
      this.inFlight.set(clientId, pending);
      void pending.then(
        () => this.inFlight.delete(clientId),
        () => this.inFlight.delete(clientId),
      );
    }
    let res: CimdHttpResponse;
    try {
      res = await pending;
    } catch (err) {
      throw err instanceof CimdError ? err : new CimdError("The client's metadata document could not be fetched.");
    }
    const client = checkCimdDocument(clientId, host, res);
    // Only a document that passed its checks is kept; a refused one is fetched again next time.
    if (this.cache.size >= CIMD_LIMITS.maxCacheEntries) {
      for (const [k, e] of this.cache) if (e.expiresAt <= now) this.cache.delete(k);
      if (this.cache.size >= CIMD_LIMITS.maxCacheEntries) this.cache.delete(this.cache.keys().next().value!);
    }
    this.cache.set(clientId, { client, expiresAt: now + cimdCacheMs(res.headers["cache-control"]) });
    checkCimdRedirect(client, redirectUri);
    return client;
  }

  /** Forgets every cached document. */
  clear(): void {
    this.cache.clear();
  }
}

// ---------- Address check ----------

// One list per family: Node matches an IPv4 address against IPv6 rules too (as ::ffff:a.b.c.d).
const blocked4 = new BlockList();
const blocked6 = new BlockList();
// IPv4 (RFC 6890 and the IANA special-purpose registry, plus multicast and reserved).
for (const [net, len] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked4.addSubnet(net, len, "ipv4");
}
// IPv6. IPv4-mapped, IPv4-compatible, NAT64, 6to4 and Teredo are refused as a whole: they can
// carry a private IPv4 address, and the allowed hosts do not need them.
for (const [net, len] of [
  ["::", 96],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
  ["5f00::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked6.addSubnet(net, len, "ipv6");
}

/** True when `ip` is a public unicast address (not special-use, private, loopback, link-local, multicast). */
export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !blocked4.check(ip, "ipv4");
  if (v === 6) return !blocked6.check(ip, "ipv6");
  return false;
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

/** DNS: every address of a name. */
export type ResolveHost = (hostname: string) => Promise<ResolvedAddress[]>;

const systemResolve: ResolveHost = (hostname) =>
  new Promise((resolve, reject) => dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) => (err ? reject(err) : resolve(addrs))));

/**
 * A socket `lookup` that resolves the name and refuses it when **any** address is not public.
 * The socket then connects to an address this function returned: nothing else.
 */
export function checkedLookup(resolve: ResolveHost, allow: (ip: string) => boolean = isPublicAddress): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addrs) => {
        if (!addrs.length) return callback(Object.assign(new Error(`No address for ${hostname}.`), { code: "ENOTFOUND" }), "", 4);
        if (addrs.some((a) => !allow(a.address))) {
          return callback(Object.assign(new CimdError(`The client's host ${hostname} resolves to an address that is not public.`), { code: "EADDRNOTPUBLIC" }), "", 4);
        }
        const fam = (options as { family?: number | string }).family;
        const want = fam === 4 || fam === "IPv4" ? 4 : fam === 6 || fam === "IPv6" ? 6 : 0;
        const list = want ? addrs.filter((a) => a.family === want) : addrs;
        if (!list.length) return callback(Object.assign(new Error(`No IPv${want} address for ${hostname}.`), { code: "ENOTFOUND" }), "", 4);
        if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: ResolvedAddress[]) => void)(null, list);
        callback(null, list[0]!.address, list[0]!.family);
      },
      (err: unknown) => callback(err as NodeJS.ErrnoException, "", 4),
    );
  };
}

// ---------- The real fetch ----------

export interface SafeCimdFetchOptions {
  /** DNS; default the system resolver. */
  resolve?: ResolveHost;
  /** Which resolved addresses may be used; default `isPublicAddress`. */
  allowAddress?: (ip: string) => boolean;
  timeoutMs?: number;
  maxBytes?: number;
  /** Tests only: the request function and port (a plain-HTTP server on loopback). */
  request?: (opts: RequestOptions, cb: (res: IncomingMessage) => void) => ReturnType<typeof httpsRequest>;
  port?: number;
}

/**
 * The fetch the listener gives the OAuth server: GET over https, no redirect followed, at most
 * `maxBytes`, a timeout for the whole request, no connection reuse and no proxy, the address
 * checked after DNS (`checkedLookup`) and used for the connection.
 */
export function safeCimdFetch(opts: SafeCimdFetchOptions = {}): CimdFetch {
  const maxBytes = opts.maxBytes ?? CIMD_LIMITS.maxBytes;
  const timeoutMs = opts.timeoutMs ?? CIMD_LIMITS.timeoutMs;
  const lookup = checkedLookup(opts.resolve ?? systemResolve, opts.allowAddress ?? isPublicAddress);
  const request = opts.request ?? httpsRequest;
  return (url) =>
    new Promise<CimdHttpResponse>((resolve, reject) => {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return reject(new CimdError("The client_id is not a valid URL."));
      }
      if (u.protocol !== "https:") return reject(new CimdError("A client_id URL must use https."));
      let done = false;
      const finish = (err: Error | undefined, value?: CimdHttpResponse) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(value!);
      };
      const req = request(
        {
          protocol: opts.request ? undefined : "https:",
          host: u.hostname,
          servername: isIP(u.hostname) ? undefined : u.hostname,
          port: opts.port ?? 443,
          path: u.pathname,
          method: "GET",
          headers: { accept: "application/json", "user-agent": "T3Lab-Harness-web-connector" },
          lookup,
          agent: false,
          maxHeaderSize: 16 * 1024,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const headers: Record<string, string | undefined> = {};
          for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v.join(", ") : v;
          // A redirect is answered as is (never followed); the checks refuse it.
          if (status !== 200) {
            res.resume();
            req.destroy();
            return finish(undefined, { status, headers, body: "" });
          }
          const declared = Number(headers["content-length"] ?? "");
          if (Number.isFinite(declared) && declared > maxBytes) {
            req.destroy();
            return finish(new CimdError("The client's metadata document is too large."));
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > maxBytes) {
              req.destroy();
              return finish(new CimdError("The client's metadata document is too large."));
            }
            chunks.push(c);
          });
          res.on("end", () => finish(undefined, { status, headers, body: Buffer.concat(chunks).toString("utf8") }));
          res.on("error", (e) => finish(e));
        },
      );
      const timer = setTimeout(() => {
        req.destroy();
        finish(new CimdError("The client's metadata document did not answer in time."));
      }, timeoutMs);
      req.on("error", (e) => finish(e instanceof CimdError ? e : (e as { code?: string }).code === "EADDRNOTPUBLIC" ? new CimdError(e.message) : new CimdError("The client's metadata document could not be fetched.")));
      req.end();
    });
}
