/**
 * The web connector's OAuth 2.1 authorization server (roadmap/f-web-chats.md F.5.2), as plain
 * functions over the grant store. No HTTP here: the listener (W06) parses requests, calls these
 * functions and turns a `WebOAuthError` into the HTTP answer. Every time comes in as `now` (ms).
 *
 * Specs followed (and only these):
 * - MCP authorization (2025-06-18 / 2025-11-25): protected resource metadata, `resource` (RFC 8707)
 *   in authorization and token requests, audience check of every access token, PKCE S256,
 *   refresh token rotation for public clients.
 * - OAuth 2.1 (draft-ietf-oauth-v2-1-13): authorization code with PKCE only; exact redirect URI
 *   match; codes short-lived and single-use (a reused code revokes what it issued); public
 *   clients (`token_endpoint_auth_method: "none"`).
 * - RFC 8414 (authorization server metadata), RFC 9728 (protected resource metadata),
 *   RFC 7591 (dynamic client registration), RFC 7009 (revocation), RFC 7636 (PKCE),
 *   RFC 9207 (`iss` in the authorization response), RFC 6750 (`WWW-Authenticate: Bearer`).
 *
 * What is special here (F.5.2): only redirect URIs on the built-in list (`WEB_REDIRECT_URIS`)
 * can register by DCR; registration and authorization work only while "accept new connections"
 * is on; a sign-in waits until the person **at the PC** presses Allow on a card that shows the
 * same 6-character code as the browser page.
 *
 * Two kinds of client:
 * - `dcr`: public clients made by `POST /oauth/register` (claude.ai, ChatGPT). No secret.
 * - `manual`: a confidential client the user makes at the PC (`createClient`) for a website that
 *   asks for client credentials by hand when the server has no DCR — Gemini's "custom apps"
 *   (owner decision 2026-12-07). A client id and a secret shown once (only its SHA-256 is kept);
 *   the token endpoint takes `client_secret_post` or `client_secret_basic` (RFC 6749 2.3.1);
 *   the redirect URIs are the exact ones the user typed, or, with the `gemini` preset (W13),
 *   Google's redirect relay `WEB_GEMINI_REDIRECT_PATTERNS` until the first Allow locks the client to
 *   one exact URI. **[ASSUMPTION]** Gemini's redirect URI is not on the Gemini help page (F.2.3);
 *   the relay comes from Google's Connected apps guide. PKCE S256 and Allow at the PC are required
 *   for both kinds.
 *
 * - `cimd`: a public client whose `client_id` is an `https://` URL on claude.ai or chatgpt.com
 *   (OAuth Client ID Metadata Documents, roadmap/l-chatgpt-tunnel-cimd.md L.4). No registration:
 *   `authorize` fetches the document (`cimd.ts`), checks it, and the redirect URI must be listed in
 *   it exactly. The client row is written only when the user presses Allow. DCR stays as the
 *   fallback for websites that do not use CIMD.
 *
 * Not supported: the implicit, password and client-credentials grants, PKCE `plain`, tokens in a
 * query string, `private_key_jwt` (a CIMD client is treated as public, like DCR).
 */
import { randomInt } from "node:crypto";
import {
  isRedirectPattern,
  matchRedirectPattern,
  redirectAllowed,
  WEB_GEMINI_REDIRECT_PATTERNS,
  WEB_MCP_PATH,
  WEB_TOKEN_PREFIX,
  type WebClient,
  type WebClientPreset,
  type WebGrant,
  type WebMode,
  type WebPendingRequest,
} from "@t3lab/protocol";
import { challengeFor } from "../aps/pkce.js";
import { CimdError, CimdResolver, isCimdClientId, type CimdClient } from "./cimd.js";
import { constantTimeEqual, randomToken, sha256Hex, type WebClientKind, type WebClientRecord, type WebGrantRecord, type WebGrantStore } from "./grants.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Lifetimes and caps of F.5.2. */
export const WEB_OAUTH = {
  /** Access token: 1 hour. */
  accessTtlMs: 60 * MINUTE,
  /** Refresh token: 30 days; a new one at each use. */
  refreshTtlMs: 30 * DAY,
  /** Authorization code: 60 seconds, one use. */
  codeTtlMs: MINUTE,
  /** A sign-in waits this long for Allow at the PC. */
  requestTtlMs: 5 * MINUTE,
  /** Sign-ins that wait at the same time. */
  maxPending: 3,
  /** Clients registered by DCR at most. */
  maxClients: 20,
  /** Clients made at the PC at most. */
  maxManualClients: 10,
  /** A client that never finished sign-in is deleted after this. */
  unfinishedClientMs: 10 * MINUTE,
  /** A connection unused this long expires. */
  idleGrantMs: 30 * DAY,
  /** Length of the code the browser page and the Allow card both show. */
  userCodeLength: 6,
} as const;

/** The only scope: it asks for a refresh token. */
export const WEB_SCOPES = ["offline_access"] as const;

/** The routes of F.4.1 (W06 serves them). */
export const WEB_OAUTH_PATHS = {
  protectedResource: "/.well-known/oauth-protected-resource",
  authorizationServer: "/.well-known/oauth-authorization-server",
  register: "/oauth/register",
  authorize: "/oauth/authorize",
  authorizeWait: "/oauth/authorize/wait",
  token: "/oauth/token",
  revoke: "/oauth/revoke",
} as const;

/** Letters and digits that cannot be mistaken for each other (no 0/O, 1/I/L). */
const USER_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** RFC 7636 4.1: 43–128 unreserved characters. */
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
/** base64url(SHA-256) without padding: exactly 43 characters. */
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
/** Longest token, code or id we hash or look up (ours are far shorter). */
const MAX_SECRET_CHARS = 200;
/** Longest `client_id`: ours are short; a CIMD URL may be longer (`CIMD_LIMITS.maxUrlChars`). */
const MAX_CLIENT_ID_CHARS = 512;
const MAX_STATE_CHARS = 1_000;
const MAX_CLIENT_NAME_CHARS = 100;

// ---------- Errors ----------

export type WebOAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "unauthorized_client"
  | "unsupported_grant_type"
  | "unsupported_response_type"
  | "invalid_scope"
  | "invalid_target"
  | "access_denied"
  | "temporarily_unavailable"
  | "invalid_redirect_uri"
  | "invalid_client_metadata"
  | "invalid_token";

/**
 * An OAuth error. `status` is the HTTP status for the listener. `redirect` is set only once the
 * client and its redirect URI were checked (RFC 6749 4.1.2.1): then the browser goes back to the
 * website with the error; otherwise the page shows it and never redirects.
 */
export class WebOAuthError extends Error {
  constructor(
    readonly code: WebOAuthErrorCode,
    message: string,
    readonly status: number = 400,
    readonly redirect?: string,
  ) {
    super(message);
    this.name = "WebOAuthError";
  }

  /** The JSON body of an error answer (RFC 6749 5.2, RFC 7591 3.2.2). */
  body(): { error: WebOAuthErrorCode; error_description: string } {
    return { error: this.code, error_description: this.message };
  }
}

// ---------- Addresses ----------

/**
 * The issuer (RFC 8414): the origin of the public address, `https` only. The public address may
 * be given with or without `/mcp`; the authorization server is always at the root.
 */
export function webIssuer(publicUrl: string): string {
  let u: URL;
  try {
    u = new URL(publicUrl);
  } catch {
    throw new WebOAuthError("temporarily_unavailable", "The web connector has no valid public address.", 503);
  }
  if (u.protocol !== "https:" || u.username || u.password) {
    throw new WebOAuthError("temporarily_unavailable", "The web connector's public address must be https.", 503);
  }
  return u.origin;
}

/** The connector URL, `https://host/mcp`: the resource (RFC 8707 / RFC 9728) every token is bound to. */
export const webResource = (publicUrl: string): string => webIssuer(publicUrl) + WEB_MCP_PATH;

/**
 * A `resource` value in canonical form for comparison, or undefined when it is not an absolute
 * https URI without fragment, query or user info (RFC 8707 2). Scheme and host compare without
 * case and one trailing slash is ignored, as the MCP spec asks servers to be lenient there.
 */
export function canonicalResource(value: string): string | undefined {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" || u.hash || value.includes("#") || u.search || u.username || u.password) return undefined;
  const path = u.pathname.length > 1 && u.pathname.endsWith("/") ? u.pathname.slice(0, -1) : u.pathname === "/" ? "" : u.pathname;
  return u.origin + path;
}

export interface WebOAuthMetadata {
  /** The URL of the protected resource metadata (the `resource_metadata` of a 401). */
  resourceMetadataUrl: string;
  /** RFC 9728, served at `/.well-known/oauth-protected-resource`. */
  protectedResource: {
    resource: string;
    authorization_servers: string[];
    scopes_supported: string[];
    bearer_methods_supported: string[];
    resource_name: string;
  };
  /** RFC 8414, served at `/.well-known/oauth-authorization-server`. */
  authorizationServer: {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint?: string;
    revocation_endpoint: string;
    response_types_supported: string[];
    response_modes_supported: string[];
    grant_types_supported: string[];
    token_endpoint_auth_methods_supported: string[];
    revocation_endpoint_auth_methods_supported: string[];
    code_challenge_methods_supported: string[];
    scopes_supported: string[];
    /** RFC 9207: every authorization response (success and error) carries `iss`. */
    authorization_response_iss_parameter_supported: boolean;
    /** OAuth Client ID Metadata Documents: an `https://` URL may be the `client_id`. */
    client_id_metadata_document_supported: boolean;
  };
}

/** Client authentication at the token and revocation endpoints: public (DCR) or with a secret (made at the PC). */
export const WEB_TOKEN_AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"] as const;

/**
 * Both metadata documents for a public address. `registration_endpoint` is advertised only while
 * dynamic client registration is on (`dcr`, default on).
 */
export function metadata(publicUrl: string, opts: { dcr?: boolean } = {}): WebOAuthMetadata {
  const issuer = webIssuer(publicUrl);
  const dcr = opts.dcr ?? true;
  return {
    resourceMetadataUrl: issuer + WEB_OAUTH_PATHS.protectedResource,
    protectedResource: {
      resource: issuer + WEB_MCP_PATH,
      authorization_servers: [issuer],
      scopes_supported: [...WEB_SCOPES],
      bearer_methods_supported: ["header"],
      resource_name: "T3Lab Harness",
    },
    authorizationServer: {
      issuer,
      authorization_endpoint: issuer + WEB_OAUTH_PATHS.authorize,
      token_endpoint: issuer + WEB_OAUTH_PATHS.token,
      ...(dcr ? { registration_endpoint: issuer + WEB_OAUTH_PATHS.register } : {}),
      revocation_endpoint: issuer + WEB_OAUTH_PATHS.revoke,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: [...WEB_TOKEN_AUTH_METHODS],
      revocation_endpoint_auth_methods_supported: [...WEB_TOKEN_AUTH_METHODS],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: [...WEB_SCOPES],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    },
  };
}

/**
 * The `WWW-Authenticate` value of a 401 from `/mcp` (RFC 6750 3, RFC 9728 5.1). `error` only when
 * a token was sent (RFC 6750 3.1: a request without a token gets no error code).
 */
export function wwwAuthenticate(publicUrl: string, error?: "invalid_token"): string {
  const md = metadata(publicUrl);
  const parts = [`resource_metadata="${md.resourceMetadataUrl}"`, `scope="${WEB_SCOPES.join(" ")}"`];
  if (error) parts.push(`error="${error}"`);
  return `Bearer ${parts.join(", ")}`;
}

// ---------- Parameters ----------

/** Request parameters as the listener parsed them (query string, form body or JSON). */
export type WebOAuthParams = Readonly<Record<string, string | readonly string[] | undefined>>;

/** One parameter: absent, or one string. A parameter sent twice is an error (RFC 6749 3.1, 3.2). */
function param(p: WebOAuthParams, name: string, max: number, redirect?: string): string | undefined {
  const v = p[name];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new WebOAuthError("invalid_request", `The parameter ${name} was sent more than once.`, 400, redirect);
  if (v.length > max) throw new WebOAuthError("invalid_request", `The parameter ${name} is too long.`, 400, redirect);
  return v;
}

function required(p: WebOAuthParams, name: string, max: number, redirect?: string): string {
  const v = param(p, name, max, redirect);
  if (!v) throw new WebOAuthError("invalid_request", `The parameter ${name} is missing.`, 400, redirect);
  return v;
}

/** The requested scopes we support, space-separated. Unknown scopes are left out (RFC 6749 3.3 lets the server grant less). */
function grantedScope(scope: string | undefined): string {
  if (!scope) return "";
  const asked = new Set(scope.split(" ").filter(Boolean));
  return WEB_SCOPES.filter((s) => asked.has(s)).join(" ");
}

/** The client's name as untrusted display text: no control characters, at most 100 characters. */
function cleanName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  // eslint-disable-next-line no-control-regex
  const v = name.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
  return v ? v.slice(0, MAX_CLIENT_NAME_CHARS) : undefined;
}

function withParams(uri: string, params: Record<string, string | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

/** A user code: 6 characters from an alphabet without look-alikes. */
function makeUserCode(): string {
  let s = "";
  for (let i = 0; i < WEB_OAUTH.userCodeLength; i++) s += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)];
  return s;
}

/**
 * A redirect URI the user typed for a client made at the PC: an absolute `https` URI with a host,
 * no fragment, no user info. Kept exactly as typed (trimmed); requests must match it exactly.
 */
export function checkManualRedirectUri(value: unknown): string {
  const bad = (why: string) => new WebOAuthError("invalid_redirect_uri", `The redirect URI ${why}.`);
  if (typeof value !== "string") throw bad("must be text");
  const v = value.trim();
  if (!v || v.length > 2_000) throw bad("is empty or too long");
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw bad("is not an absolute address");
  }
  if (u.protocol !== "https:") throw bad("must start with https://");
  if (!u.hostname) throw bad("has no host");
  if (u.hash || v.includes("#")) throw bad("must not have a #fragment");
  if (u.username || u.password) throw bad("must not hold a user name or password");
  // A pattern is only set by the Gemini preset, never typed.
  if (v.includes("*")) throw bad("must be one exact address, without *");
  return v;
}

/**
 * The client id and secret of an `Authorization: Basic` header (RFC 6749 2.3.1: both
 * form-urlencoded before base64). Undefined when the header is not Basic or is malformed.
 */
export function parseBasicAuth(header: string): { clientId: string; secret: string } | undefined {
  const m = /^Basic[ ]+([A-Za-z0-9+/]+={0,2})[ ]*$/i.exec(header);
  if (!m || m[1]!.length > 4 * MAX_SECRET_CHARS) return undefined;
  const raw = Buffer.from(m[1]!, "base64").toString("utf8");
  const i = raw.indexOf(":");
  if (i < 0) return undefined;
  const dec = (s: string) => decodeURIComponent(s.replace(/\+/g, " "));
  try {
    return { clientId: dec(raw.slice(0, i)), secret: dec(raw.slice(i + 1)) };
  } catch {
    return undefined;
  }
}

/** A connector token: `t3w_` + 32 random bytes. */
const makeToken = () => WEB_TOKEN_PREFIX + randomToken(32);

const startOfLocalDay = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

// ---------- The server ----------

export interface WebOAuthDeps {
  store: WebGrantStore;
  /** The saved public address (settings `publicUrl`), or undefined while none is set. */
  publicUrl: () => string | undefined;
  /** "Accept new connections" (F.5.2): registration and authorization work only while it is on. */
  acceptNew: () => boolean;
  /** Dynamic client registration on (default). Off: `register` answers 403 and the metadata has no registration endpoint. */
  dcrEnabled?: () => boolean;
  /** Teaches the masker a token or client secret when it is made or used. */
  learnSecret?: (value: string) => void;
  /**
   * Fetches and checks client ID metadata documents. Default: a `CimdResolver` with the safe
   * https fetch (`safeCimdFetch`). Tests pass one with a fake fetch.
   */
  cimd?: CimdResolver;
}

/** Who made the request. */
export interface WebOAuthContext {
  /** The caller's address as the tunnel gives it (audit). */
  address?: string;
  /** The raw `Authorization` header of a token or revocation request (`client_secret_basic`). */
  authorization?: string;
}

/** A client as the panel shows it (never the secret). */
export type WebClientView = WebClient;

/** The answer of a dynamic client registration (RFC 7591 3.2.1); HTTP 201. */
export interface WebClientRegistration {
  client_id: string;
  client_id_issued_at: number;
  client_name?: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: "none";
}

/** A token answer (RFC 6749 5.1). */
export interface WebTokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope?: string;
}

/** What `check` gives the MCP endpoint for a good access token. */
export interface WebAccess {
  grantId: string;
  name: string;
  clientId: string;
  mode: WebMode;
  scope: string;
}

/** A sign-in started by the browser, waiting for Allow at the PC. Memory only. */
interface PendingAuth {
  id: string;
  userCode: string;
  clientId: string;
  clientName?: string;
  /** A CIMD client: its checked document (the client row is written at Allow). */
  cimd?: CimdClient;
  redirectUri: string;
  /** The authorization request named `redirect_uri` (then the token request must name it too). */
  redirectUriGiven: boolean;
  redirectHost: string;
  codeChallenge: string;
  state?: string;
  scope: string;
  resource: string;
  issuer: string;
  createdAt: number;
  expiresAt: number;
  status: "waiting" | "allowed" | "denied";
  /** Where the browser goes once decided (with the code, or with `error=access_denied`). */
  redirect?: string;
}

/** An authorization code. Memory only; the map key is the SHA-256 of the code. */
interface CodeRecord {
  clientId: string;
  grantId: string;
  redirectUri: string;
  redirectUriGiven: boolean;
  codeChallenge: string;
  resource: string;
  scope: string;
  expiresAt: number;
  used: boolean;
}

/** A started sign-in: the id the page polls with and the code it shows. */
export interface WebAuthorizeStart {
  requestId: string;
  code: string;
  expiresAt: number;
  clientName?: string;
  redirectHost: string;
  /** A CIMD client: the host of its `client_id` URL (claude.ai, chatgpt.com). */
  clientHost?: string;
}

/** The answer of the browser page's wait poll. */
export type WebAuthorizeStatus =
  | { status: "waiting"; code: string; expiresAt: number }
  | { status: "done"; redirect: string }
  | { status: "expired" };

export class WebOAuthServer {
  private readonly pending = new Map<string, PendingAuth>();
  private readonly codes = new Map<string, CodeRecord>();
  /** Fetches and checks CIMD documents. */
  readonly cimd: CimdResolver;

  constructor(private readonly d: WebOAuthDeps) {
    this.cimd = d.cimd ?? new CimdResolver();
  }

  private get store(): WebGrantStore {
    return this.d.store;
  }

  /** The current issuer and resource; 503 while no public address is set. */
  private address(redirect?: string): { issuer: string; resource: string } {
    const url = this.d.publicUrl();
    if (!url) throw new WebOAuthError("temporarily_unavailable", "The web connector has no public address yet.", 503, redirect);
    try {
      return { issuer: webIssuer(url), resource: webResource(url) };
    } catch (err) {
      if (err instanceof WebOAuthError) throw new WebOAuthError(err.code, err.message, err.status, redirect);
      throw err;
    }
  }

  private refuseUnlessAcceptingNew(): void {
    if (!this.d.acceptNew()) {
      throw new WebOAuthError("access_denied", 'New connections are off. In T3Lab Harness, open Connections → Desktop remote and turn on "Accept new connections".', 403);
    }
  }

  // ---------- Registration (RFC 7591) ----------

  /**
   * Registers a public client. Every redirect URI must be on the built-in list (exact match).
   * Values we do not support are refused (`grant_types`, `response_types`) or replaced
   * (`token_endpoint_auth_method` is always "none": no client secret is ever issued), as
   * RFC 7591 3.2.1 allows. Other metadata (logo, URIs) is not stored.
   */
  register(body: unknown, now: number, ctx: WebOAuthContext = {}): WebClientRegistration {
    try {
      if (this.d.dcrEnabled && !this.d.dcrEnabled()) throw new WebOAuthError("access_denied", "Dynamic client registration is off on this connector.", 403);
      this.refuseUnlessAcceptingNew();
    } catch (err) {
      this.store.audit({ kind: "oauth.register", outcome: "http 403", address: ctx.address }, now);
      throw err;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new WebOAuthError("invalid_client_metadata", "The registration body must be a JSON object.");
    const b = body as Record<string, unknown>;

    const uris = b.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 5 || !uris.every((u) => typeof u === "string" && u.length <= 2_000)) {
      throw new WebOAuthError("invalid_redirect_uri", "redirect_uris must list one to five redirect URIs.");
    }
    const redirectUris = [...new Set(uris as string[])];
    const refused = redirectUris.find((u) => !redirectAllowed(u));
    if (refused !== undefined) {
      this.store.audit({ kind: "oauth.register", outcome: "denied", address: ctx.address }, now);
      throw new WebOAuthError("invalid_redirect_uri", "This redirect URI is not one the T3Lab web connector accepts.");
    }

    const grantTypes = b.grant_types ?? ["authorization_code"];
    if (!Array.isArray(grantTypes) || !grantTypes.every((g) => g === "authorization_code" || g === "refresh_token")) {
      throw new WebOAuthError("invalid_client_metadata", "Only the authorization_code and refresh_token grant types are supported.");
    }
    if (!grantTypes.includes("authorization_code")) throw new WebOAuthError("invalid_client_metadata", "The authorization_code grant type is required.");
    const responseTypes = b.response_types ?? ["code"];
    if (!Array.isArray(responseTypes) || !responseTypes.every((r) => r === "code")) {
      throw new WebOAuthError("invalid_client_metadata", 'Only the response type "code" is supported.');
    }
    if (b.token_endpoint_auth_method !== undefined && typeof b.token_endpoint_auth_method !== "string") {
      throw new WebOAuthError("invalid_client_metadata", "token_endpoint_auth_method must be a string.");
    }
    if (b.client_name !== undefined && typeof b.client_name !== "string") throw new WebOAuthError("invalid_client_metadata", "client_name must be a string.");
    const name = cleanName(b.client_name);

    return this.store.transaction(() => {
      if (this.store.clientCount("dcr") >= WEB_OAUTH.maxClients) {
        // Make room: the oldest client with no live connection and no waiting sign-in.
        const busy = new Set([...this.pending.values()].map((p) => p.clientId));
        const old = this.store.idleClients(now, { keep: busy, kinds: ["dcr"] })[0];
        if (!old) throw new WebOAuthError("temporarily_unavailable", "Too many websites are registered. Revoke a connection in T3Lab Harness first.", 429);
        this.store.deleteClient(old);
      }
      const id = `t3c_${randomToken(16)}`;
      this.store.addClient({ id, kind: "dcr", name, redirectUris, createdAt: now });
      this.store.audit({ kind: "oauth.register", outcome: "ok", address: ctx.address }, now);
      return {
        client_id: id,
        client_id_issued_at: Math.floor(now / 1000),
        ...(name ? { client_name: name } : {}),
        redirect_uris: redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none" as const,
      };
    });
  }

  // ---------- Clients made at the PC ----------

  /**
   * Makes a confidential client at the PC (UI token only; W07 checks that) for a website that
   * takes client credentials by hand. The secret is returned **once**; only its SHA-256 is kept.
   * The redirect URIs are the exact ones the user typed (the website shows them). With the
   * `gemini` preset they may be left out: Google's redirect relay is accepted
   * (`WEB_GEMINI_REDIRECT_PATTERNS`, **[ASSUMPTION]**) until the first Allow at the PC locks the
   * client to the exact URI Gemini used.
   */
  createClient(
    input: { name?: string; redirectUris: readonly unknown[]; preset?: WebClientPreset },
    now: number,
  ): { client: WebClientView; clientSecret: string } {
    const gemini = input.preset === "gemini";
    if (!Array.isArray(input.redirectUris) || input.redirectUris.length > 5 || (input.redirectUris.length === 0 && !gemini)) {
      throw new WebOAuthError("invalid_redirect_uri", "Give one to five redirect URIs.");
    }
    const typed = input.redirectUris.map(checkManualRedirectUri);
    const redirectUris = [...new Set(typed.length ? typed : WEB_GEMINI_REDIRECT_PATTERNS)];
    if (this.store.clientCount("manual") >= WEB_OAUTH.maxManualClients) {
      throw new WebOAuthError("temporarily_unavailable", `At most ${WEB_OAUTH.maxManualClients} clients can be made here. Delete one first.`, 429);
    }
    const id = `t3m_${randomToken(16)}`;
    const clientSecret = `t3s_${randomToken(32)}`;
    const name = cleanName(input.name);
    this.store.addClient({ id, kind: "manual", name, redirectUris, secretSha256: sha256Hex(clientSecret), createdAt: now });
    this.d.learnSecret?.(clientSecret);
    return { client: this.clientView(this.store.client(id)!), clientSecret };
  }

  /** Every client (DCR and made at the PC), never a secret. */
  clients(): WebClientView[] {
    return this.store.clients().map((c) => this.clientView(c));
  }

  /** Deletes a client: its connections are revoked first, then removed with it. */
  deleteClient(clientId: string, now: number): boolean {
    const c = this.store.client(clientId);
    if (!c) return false;
    for (const g of this.store.grants()) if (g.clientId === clientId && g.revokedAt === undefined) this.revokeGrant(g.id, now, "client deleted on the PC");
    for (const [id, p] of this.pending) if (p.clientId === clientId) this.pending.delete(id);
    this.store.deleteClient(clientId);
    return true;
  }

  private clientView(c: WebClientRecord): WebClientView {
    return { id: c.id, kind: c.kind, name: c.name, redirectUris: [...c.redirectUris], createdAt: new Date(c.createdAt).toISOString() };
  }

  /**
   * Client authentication at the token and revocation endpoints (RFC 6749 2.3, OAuth 2.1 2.4):
   * a DCR client is public and sends only `client_id`; a client made at the PC must send its
   * secret by `client_secret_basic` or `client_secret_post`, never both. The secret's hash is
   * compared in constant time. Returns the client id, or undefined when `optional` and no client
   * was named. 401 `invalid_client` on any failure (the listener adds `WWW-Authenticate: Basic`
   * when the request used the header).
   */
  private authenticateClient(params: WebOAuthParams, ctx: WebOAuthContext, optional = false): string | undefined {
    const bad = (msg = "Client authentication failed.") => new WebOAuthError("invalid_client", msg, 401);
    let basic: { clientId: string; secret: string } | undefined;
    if (ctx.authorization !== undefined) {
      basic = parseBasicAuth(ctx.authorization);
      if (!basic) throw bad();
    }
    const bodyId = param(params, "client_id", MAX_CLIENT_ID_CHARS);
    const bodySecret = param(params, "client_secret", MAX_SECRET_CHARS);
    if (basic && bodySecret !== undefined) throw new WebOAuthError("invalid_request", "Use one client authentication method, not two.");
    if (basic && bodyId !== undefined && bodyId !== basic.clientId) throw new WebOAuthError("invalid_request", "client_id does not match the Authorization header.");
    const clientId = basic?.clientId ?? bodyId;
    const secret = basic?.secret ?? bodySecret;
    if (!clientId) {
      if (optional && secret === undefined) return undefined;
      throw new WebOAuthError("invalid_request", "The parameter client_id is missing.");
    }
    const client = clientId.length <= MAX_CLIENT_ID_CHARS ? this.store.client(clientId) : undefined;
    if (!client) throw bad();
    if (client.kind === "manual") {
      if (secret === undefined || secret.length > MAX_SECRET_CHARS || !client.secretSha256 || !constantTimeEqual(sha256Hex(secret), client.secretSha256)) throw bad();
      this.d.learnSecret?.(secret);
    } else if (secret !== undefined) {
      throw bad("This client is public and has no secret.");
    }
    return client.id;
  }

  // ---------- Authorization ----------

  /**
   * Starts a sign-in from the browser (`GET /oauth/authorize`), for every kind of client. A
   * `client_id` that is an `https://` URL is a CIMD client: its metadata document is fetched (or
   * taken from the cache) and checked first, and `redirect_uri` is required and must be listed in
   * it exactly. Any failure there is shown on the page and never redirects (the draft: fail
   * closed). Other clients go to `startAuthorize`.
   */
  async authorize(params: WebOAuthParams, now: number): Promise<WebAuthorizeStart> {
    this.refuseUnlessAcceptingNew();
    const clientId = required(params, "client_id", MAX_CLIENT_ID_CHARS);
    if (!isCimdClientId(clientId)) return this.startAuthorize(params, now);
    this.prune(now);
    const given = required(params, "redirect_uri", 2_000);
    // Before any fetch: a full waiting list needs no document.
    this.refuseIfTooManyWaiting();
    let doc: CimdClient;
    try {
      doc = await this.cimd.resolve(clientId, given, now);
    } catch (err) {
      if (err instanceof CimdError) throw new WebOAuthError("invalid_client", err.message, 400);
      throw err;
    }
    // The switch may have turned off while the document was fetched.
    this.refuseUnlessAcceptingNew();
    return this.begin(params, now, { id: clientId, name: cleanName(doc.name), cimd: doc }, given, true);
  }

  /**
   * Starts a sign-in for a client registered here (DCR or made at the PC); `authorize` is the
   * entry point that also takes CIMD clients. Returns the id the page polls with and the
   * 6-character code it shows. Errors found before the client and its redirect URI are confirmed
   * never redirect.
   */
  startAuthorize(params: WebOAuthParams, now: number): WebAuthorizeStart {
    this.refuseUnlessAcceptingNew();
    this.prune(now);

    // 1. The client and its redirect URI. Until both are confirmed, never redirect.
    const clientId = required(params, "client_id", MAX_CLIENT_ID_CHARS);
    // A CIMD client is checked against its live document, never against a stored row.
    if (isCimdClientId(clientId)) throw new WebOAuthError("invalid_client", "This client's metadata document must be read first.", 400);
    const client = this.store.client(clientId);
    if (!client) throw new WebOAuthError("invalid_client", "This website is not registered with the T3Lab web connector. Remove the connector on the website and add it again.", 400);
    const given = param(params, "redirect_uri", 2_000);
    let redirectUri: string;
    if (given !== undefined) {
      // Exact match, or (a client made at the PC with the Gemini preset, not locked yet) a URI under
      // one of the patterns the client holds.
      const pattern = client.kind === "manual" ? matchRedirectPattern(given) : undefined;
      const ok = (client.redirectUris.includes(given) && !isRedirectPattern(given)) || (pattern !== undefined && client.redirectUris.includes(pattern));
      if (!ok) throw new WebOAuthError("invalid_request", "The redirect URI does not match the registered one.", 400);
      redirectUri = given;
    } else {
      if (client.redirectUris.length !== 1 || isRedirectPattern(client.redirectUris[0]!)) throw new WebOAuthError("invalid_request", "The parameter redirect_uri is missing.", 400);
      redirectUri = client.redirectUris[0]!;
    }
    // A DCR client: the built-in list may have shrunk since it registered. A client made at the PC
    // uses the URIs the user typed (exact match above).
    if (client.kind === "dcr" && !redirectAllowed(redirectUri)) throw new WebOAuthError("invalid_request", "This redirect URI is not one the T3Lab web connector accepts.", 400);
    return this.begin(params, now, { id: client.id, name: client.name }, redirectUri, given !== undefined);
  }

  private refuseIfTooManyWaiting(): void {
    const waiting = [...this.pending.values()].filter((p) => p.status === "waiting").length;
    if (waiting >= WEB_OAUTH.maxPending) {
      // Shown on the page; not sent back to the website.
      throw new WebOAuthError("temporarily_unavailable", "Too many sign-ins are waiting for Allow on the PC. Wait a few minutes and try again.", 429);
    }
  }

  /** The rest of a sign-in once the client and its redirect URI are confirmed. */
  private begin(
    params: WebOAuthParams,
    now: number,
    client: { id: string; name?: string; cimd?: CimdClient },
    redirectUri: string,
    redirectUriGiven: boolean,
  ): WebAuthorizeStart {
    // 2. From here an error goes back to the website, with the state (if it is sane) and the issuer.
    const rawState = params.state;
    const state = typeof rawState === "string" && rawState.length <= MAX_STATE_CHARS ? rawState : undefined;
    const { issuer, resource } = this.address(withParams(redirectUri, { error: "temporarily_unavailable", state }));
    const back = (error: WebOAuthErrorCode, description: string) => withParams(redirectUri, { error, error_description: description, state, iss: issuer });
    const fail = (code: WebOAuthErrorCode, msg: string, status = 400): never => {
      throw new WebOAuthError(code, msg, status, back(code, msg));
    };

    if (rawState !== undefined && state === undefined) fail("invalid_request", "The parameter state is too long or sent more than once.");
    const one = (name: string, max: number) => param(params, name, max, back("invalid_request", `The parameter ${name} is too long or sent more than once.`));
    const responseType = one("response_type", 50);
    if (responseType !== "code") fail("unsupported_response_type", 'Only response_type "code" is supported.');
    const challenge = one("code_challenge", 200);
    const method = one("code_challenge_method", 20);
    if (!challenge) fail("invalid_request", "PKCE is required: code_challenge is missing.");
    if (method !== "S256") fail("invalid_request", "PKCE with code_challenge_method S256 is required.");
    if (!CHALLENGE_RE.test(challenge!)) fail("invalid_request", "The code_challenge is not a valid S256 challenge.");
    const askedResource = one("resource", 2_000);
    // [ASSUMPTION] A client on MCP 2025-03-26 sends no `resource`; the token is then bound to this
    // connector anyway (it is our only resource), so a missing value is not an error.
    if (askedResource !== undefined && canonicalResource(askedResource) !== resource) fail("invalid_target", "The resource is not this connector's address.");
    const scope = grantedScope(one("scope", 1_000));

    this.refuseIfTooManyWaiting();

    const codes = new Set([...this.pending.values()].map((p) => p.userCode));
    let userCode = makeUserCode();
    while (codes.has(userCode)) userCode = makeUserCode();
    const p: PendingAuth = {
      id: randomToken(24),
      userCode,
      clientId: client.id,
      clientName: client.name,
      ...(client.cimd ? { cimd: client.cimd } : {}),
      redirectUri,
      redirectUriGiven,
      redirectHost: new URL(redirectUri).host,
      codeChallenge: challenge!,
      state,
      scope,
      resource,
      issuer,
      createdAt: now,
      expiresAt: now + WEB_OAUTH.requestTtlMs,
      status: "waiting",
    };
    this.pending.set(p.id, p);
    return {
      requestId: p.id,
      code: p.userCode,
      expiresAt: p.expiresAt,
      clientName: p.clientName,
      redirectHost: p.redirectHost,
      ...(p.cimd ? { clientHost: p.cimd.host } : {}),
    };
  }

  /** What the browser page shows next (`GET /oauth/authorize/wait`). */
  authorizeStatus(requestId: string, now: number): WebAuthorizeStatus {
    this.prune(now);
    const p = typeof requestId === "string" && requestId.length <= MAX_SECRET_CHARS ? this.pending.get(requestId) : undefined;
    if (!p) return { status: "expired" };
    if (p.status === "waiting") return { status: "waiting", code: p.userCode, expiresAt: p.expiresAt };
    return { status: "done", redirect: p.redirect! };
  }

  /** The sign-ins waiting for Allow, for the desktop card. */
  pendingRequests(now: number): WebPendingRequest[] {
    this.prune(now);
    return [...this.pending.values()]
      .filter((p) => p.status === "waiting")
      .map((p) => ({
        id: p.id,
        code: p.userCode,
        clientName: p.clientName,
        ...(p.cimd ? { clientHost: p.cimd.host } : {}),
        redirectHost: p.redirectHost,
        createdAt: new Date(p.createdAt).toISOString(),
        expiresAt: new Date(p.expiresAt).toISOString(),
      }));
  }

  /** The default name of a new connection: "Web chat 1", "Web chat 2", … */
  defaultGrantName(): string {
    return `Web chat ${this.store.grantCount() + 1}`;
  }

  /**
   * Allow at the PC (UI token only; the RPC of W07 checks that). Makes the grant and a one-time
   * code; the browser page then redirects with it.
   */
  allow(requestId: string, input: { name?: string; mode?: WebMode }, now: number, ctx: WebOAuthContext = {}): WebGrant {
    this.prune(now);
    const p = this.pending.get(requestId);
    if (!p || p.status !== "waiting") throw new WebOAuthError("invalid_request", "This sign-in request has expired or was already answered.", 404);
    // A CIMD client gets its row now (or its name and redirect URIs refreshed), so tokens and
    // connections can name it. It is public: no secret.
    if (p.cimd) this.store.upsertClient({ id: p.clientId, kind: "cimd", name: p.clientName, redirectUris: p.cimd.redirectUris, createdAt: now });
    const client = this.store.client(p.clientId);
    if (!client) {
      this.pending.delete(p.id);
      throw new WebOAuthError("invalid_client", "The website's registration was removed. Start the sign-in again on the website.", 404);
    }
    const name = cleanName(input.name)?.slice(0, 60) ?? this.defaultGrantName();
    const record: WebGrantRecord = {
      id: `wg_${randomToken(12)}`,
      name,
      clientId: client.id,
      clientName: client.name,
      redirectHost: p.redirectHost,
      mode: input.mode === "ask" ? "ask" : "read-only",
      scope: p.scope,
      resource: p.resource,
      createdAt: now,
    };
    const code = randomToken(32);
    // A Gemini client still on the patterns: lock it to the exact URI the person at the PC allowed.
    // A sign-in that waited with another URI is refused once the client is locked.
    const pin = client.kind === "manual" && !client.redirectUris.includes(p.redirectUri);
    if (pin) {
      const pattern = matchRedirectPattern(p.redirectUri);
      if (pattern === undefined || !client.redirectUris.includes(pattern)) {
        // Never redirect to a URI the client no longer holds: the browser page just ends.
        this.pending.delete(p.id);
        throw new WebOAuthError("invalid_request", "This website's address changed since the sign-in started. Start the sign-in again on the website.", 404);
      }
    }
    this.store.transaction(() => {
      if (pin) this.store.setClientRedirectUris(client.id, [p.redirectUri]);
      this.store.addGrant(record);
      this.store.audit({ kind: "oauth.allowed", grantId: record.id, grantName: record.name, outcome: "ok", address: ctx.address }, now);
    });
    this.codes.set(sha256Hex(code), {
      clientId: client.id,
      grantId: record.id,
      redirectUri: p.redirectUri,
      redirectUriGiven: p.redirectUriGiven,
      codeChallenge: p.codeChallenge,
      resource: p.resource,
      scope: p.scope,
      expiresAt: now + WEB_OAUTH.codeTtlMs,
      used: false,
    });
    p.status = "allowed";
    p.redirect = withParams(p.redirectUri, { code, state: p.state, iss: p.issuer });
    // The page has the code for as long as the code lives.
    p.expiresAt = now + WEB_OAUTH.codeTtlMs;
    return this.store.view(this.store.grant(record.id)!, startOfLocalDay(now));
  }

  /** Deny at the PC: the browser goes back to the website with `error=access_denied`. */
  deny(requestId: string, now: number, ctx: WebOAuthContext = {}): boolean {
    this.prune(now);
    const p = this.pending.get(requestId);
    if (!p || p.status !== "waiting") return false;
    this.denyPending(p, now, ctx);
    return true;
  }

  /** Denies every waiting sign-in ("accept new connections" turned off, the main switch, the policy). */
  denyAllPending(now: number): number {
    let n = 0;
    for (const p of this.pending.values()) {
      if (p.status !== "waiting") continue;
      this.denyPending(p, now, {});
      n++;
    }
    return n;
  }

  private denyPending(p: PendingAuth, now: number, ctx: WebOAuthContext): void {
    p.status = "denied";
    p.redirect = withParams(p.redirectUri, { error: "access_denied", error_description: "The connection was not allowed on the PC.", state: p.state, iss: p.issuer });
    p.expiresAt = now + WEB_OAUTH.codeTtlMs;
    this.store.audit({ kind: "oauth.denied", outcome: "denied", address: ctx.address }, now);
  }

  // ---------- Token endpoint ----------

  /** `POST /oauth/token`: dispatches on `grant_type`. */
  token(params: WebOAuthParams, now: number, ctx: WebOAuthContext = {}): WebTokenResponse {
    const type = required(params, "grant_type", 100);
    if (type === "authorization_code") return this.exchangeCode(params, now, ctx);
    if (type === "refresh_token") return this.refresh(params, now, ctx);
    throw new WebOAuthError("unsupported_grant_type", "Only authorization_code and refresh_token are supported.");
  }

  /**
   * Exchanges a code (PKCE S256 checked in constant time). A code works once: an attempt by an
   * authenticated client that fails any check burns it, and a second use after success revokes the
   * connection it made (OAuth 2.1 4.1.3). A request that fails client authentication does not
   * touch the code.
   */
  exchangeCode(params: WebOAuthParams, now: number, ctx: WebOAuthContext = {}): WebTokenResponse {
    if (param(params, "grant_type", 100) !== "authorization_code") throw new WebOAuthError("unsupported_grant_type", "grant_type must be authorization_code.");
    const code = required(params, "code", MAX_SECRET_CHARS);
    const verifier = required(params, "code_verifier", 200);
    const redirectUri = param(params, "redirect_uri", 2_000);
    const askedResource = param(params, "resource", 2_000);
    // Client authentication first: a request that fails it does not touch (or burn) the code.
    const clientId = this.authenticateClient(params, ctx)!;
    this.prune(now);

    const key = sha256Hex(code);
    const rec = this.codes.get(key);
    if (!rec) throw new WebOAuthError("invalid_grant", "The authorization code is invalid or has expired.");
    if (rec.used) {
      // A second use of a code that already issued tokens: revoke what it issued (OAuth 2.1 4.1.3).
      this.codes.delete(key);
      this.revokeGrant(rec.grantId, now, "authorization code reused");
      throw new WebOAuthError("invalid_grant", "The authorization code was already used; the connection it made is revoked.");
    }
    // Any failure below burns the code: it can never be tried again.
    const burn = (e: WebOAuthError): never => {
      this.codes.delete(key);
      throw e;
    };
    if (rec.expiresAt <= now) burn(new WebOAuthError("invalid_grant", "The authorization code is invalid or has expired."));
    if (!constantTimeEqual(clientId, rec.clientId)) burn(new WebOAuthError("invalid_grant", "The authorization code was issued to another client."));
    if (rec.redirectUriGiven || redirectUri !== undefined) {
      if (redirectUri === undefined || !constantTimeEqual(redirectUri, rec.redirectUri)) burn(new WebOAuthError("invalid_grant", "The redirect URI does not match the authorization request."));
    }
    if (!VERIFIER_RE.test(verifier) || !constantTimeEqual(challengeFor(verifier), rec.codeChallenge)) {
      burn(new WebOAuthError("invalid_grant", "The PKCE code verifier does not match."));
    }
    if (askedResource !== undefined && canonicalResource(askedResource) !== rec.resource) {
      burn(new WebOAuthError("invalid_target", "The resource is not the one this code was issued for."));
    }
    const grant = this.store.grant(rec.grantId);
    if (!grant || grant.revokedAt !== undefined) burn(new WebOAuthError("invalid_grant", "The connection was revoked."));
    rec.used = true;

    return this.store.transaction(() => {
      const out = this.issue(grant!, now);
      this.store.markActivated(grant!.id, now);
      return out;
    });
  }

  /**
   * Refresh with rotation: the old refresh token stops and a new pair is issued. A refresh token
   * seen again after it was rotated means it leaked or was replayed: the whole connection is
   * revoked (OAuth 2.1 4.3.1, MCP authorization "Token Theft").
   */
  refresh(params: WebOAuthParams, now: number, ctx: WebOAuthContext = {}): WebTokenResponse {
    if (param(params, "grant_type", 100) !== "refresh_token") throw new WebOAuthError("unsupported_grant_type", "grant_type must be refresh_token.");
    const token = required(params, "refresh_token", MAX_SECRET_CHARS);
    const askedResource = param(params, "resource", 2_000);
    const askedScope = param(params, "scope", 1_000);
    const clientId = this.authenticateClient(params, ctx)!;
    const bad = () => new WebOAuthError("invalid_grant", "The refresh token is invalid, expired or revoked.");
    if (!token.startsWith(WEB_TOKEN_PREFIX)) throw bad();

    // Checks first, outside a transaction: a revocation on reuse must not be rolled back by the error.
    const t = this.store.token(token);
    if (!t || t.kind !== "refresh") throw bad();
    const grant = this.store.grant(t.grantId);
    if (!grant || grant.revokedAt !== undefined) throw bad();
    if (t.usedAt !== undefined) {
      this.revokeGrant(grant.id, now, "refresh token reused", ctx);
      throw new WebOAuthError("invalid_grant", "This refresh token was already used; the connection is revoked. Connect again on the website.");
    }
    if (t.expiresAt <= now) throw bad();
    if (!constantTimeEqual(clientId, grant.clientId)) throw new WebOAuthError("invalid_grant", "The refresh token was issued to another client.");
    if (askedResource !== undefined && canonicalResource(askedResource) !== grant.resource) {
      throw new WebOAuthError("invalid_target", "The resource is not the one this connection was made for.");
    }
    // The public address changed since the connection was made: its tokens could not open /mcp.
    const current = this.d.publicUrl();
    let currentResource: string | undefined;
    try {
      currentResource = current ? webResource(current) : undefined;
    } catch {
      currentResource = undefined;
    }
    if (currentResource !== grant.resource) throw new WebOAuthError("invalid_grant", "The connector's address changed. Connect again on the website.");
    if (askedScope !== undefined) {
      const had = new Set(grant.scope.split(" ").filter(Boolean));
      if (askedScope.split(" ").filter(Boolean).some((s) => !had.has(s))) throw new WebOAuthError("invalid_scope", "A refresh cannot add scopes.");
    }
    return this.store.transaction(() => {
      // Rotation: only one request can mark this token used.
      if (!this.store.markUsed(token, now)) throw bad();
      this.d.learnSecret?.(token);
      const out = this.issue(grant, now);
      this.store.touchGrant(grant.id, now);
      this.store.audit({ kind: "token.refresh", grantId: grant.id, grantName: grant.name, outcome: "ok", address: ctx.address }, now);
      return out;
    });
  }

  private issue(grant: WebGrantRecord, now: number): WebTokenResponse {
    const access = makeToken();
    const refresh = makeToken();
    this.store.addToken(access, { grantId: grant.id, kind: "access", createdAt: now, expiresAt: now + WEB_OAUTH.accessTtlMs });
    this.store.addToken(refresh, { grantId: grant.id, kind: "refresh", createdAt: now, expiresAt: now + WEB_OAUTH.refreshTtlMs });
    this.d.learnSecret?.(access);
    this.d.learnSecret?.(refresh);
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: Math.floor(WEB_OAUTH.accessTtlMs / 1000),
      refresh_token: refresh,
      ...(grant.scope ? { scope: grant.scope } : {}),
    };
  }

  // ---------- Resource server ----------

  /**
   * Checks a bearer token for `/mcp` (OAuth 2.1 5.2, RFC 8707 audience). Only a live access token
   * of a live connection, made for exactly this resource, passes; anything else is 401
   * `invalid_token`, whatever the reason (no hint which check failed).
   */
  check(token: string, resource: string, now: number): WebAccess {
    const bad = () => new WebOAuthError("invalid_token", "The access token is invalid, expired or revoked.", 401);
    if (typeof token !== "string" || !token.startsWith(WEB_TOKEN_PREFIX) || token.length > MAX_SECRET_CHARS) throw bad();
    const t = this.store.token(token);
    if (!t || t.kind !== "access" || t.expiresAt <= now) throw bad();
    const grant = this.store.grant(t.grantId);
    if (!grant || grant.revokedAt !== undefined) throw bad();
    const want = canonicalResource(resource);
    if (!want || !constantTimeEqual(grant.resource, want)) throw bad();
    this.store.touchGrant(grant.id, now);
    this.d.learnSecret?.(token);
    return { grantId: grant.id, name: grant.name, clientId: grant.clientId, mode: grant.mode, scope: grant.scope };
  }

  // ---------- Revocation ----------

  /**
   * `POST /oauth/revoke` (RFC 7009). An unknown token is not an error (2.2). Revoking a refresh
   * token revokes the whole connection; an access token only stops itself. A `client_id` that
   * does not own the token is refused.
   */
  revoke(params: WebOAuthParams, now: number, ctx: WebOAuthContext = {}): void {
    const token = required(params, "token", 10_000);
    // Credentials, when sent, are checked first (RFC 7009 2.1); a public client may send none.
    const clientId = this.authenticateClient(params, ctx, true);
    if (!token.startsWith(WEB_TOKEN_PREFIX) || token.length > MAX_SECRET_CHARS) return;
    const t = this.store.token(token);
    if (!t) return;
    const grant = this.store.grant(t.grantId);
    if (!grant) return;
    const owner = this.store.client(grant.clientId);
    // A confidential client's token can be revoked only by that client, authenticated.
    if (owner?.kind === "manual" && clientId === undefined) throw new WebOAuthError("invalid_client", "Client authentication is required to revoke this token.", 401);
    if (clientId !== undefined && !constantTimeEqual(clientId, grant.clientId)) {
      throw new WebOAuthError("invalid_client", "The token was not issued to this client.", 401);
    }
    if (t.kind === "refresh") this.store.transaction(() => this.revokeInTransaction(grant, now, "revoked by the website", ctx));
    else this.store.deleteToken(token);
  }

  /** Revokes one connection at once (the panel's Revoke): its tokens stop. */
  revokeGrant(grantId: string, now: number, reason = "revoked on the PC", ctx: WebOAuthContext = {}): boolean {
    const g = this.store.grant(grantId);
    if (!g || g.revokedAt !== undefined) return false;
    return this.store.transaction(() => this.revokeInTransaction(g, now, reason, ctx));
  }

  /**
   * Changes a live connection's mode at the PC (the row's control): the next request of the website
   * runs in it. One audit row (`mode`, the new mode in `tool`). Returns the grant as the panel shows
   * it, or undefined when it is unknown or revoked. Capping by the connector, the user's default
   * mode and the policy is the service's job.
   */
  setGrantMode(grantId: string, mode: WebMode, now: number, ctx: WebOAuthContext = {}): WebGrant | undefined {
    const g = this.store.grant(grantId);
    if (!g || g.revokedAt !== undefined) return undefined;
    if (g.mode !== mode) {
      this.store.transaction(() => {
        this.store.setGrantMode(g.id, mode);
        this.store.audit({ kind: "mode", grantId: g.id, grantName: g.name, tool: `mode:${mode}`, outcome: "ok", address: ctx.address }, now);
      });
    }
    return this.store.view(this.store.grant(g.id)!, startOfLocalDay(now));
  }

  /** "Revoke all". */
  revokeAll(now: number, reason = "revoked on the PC"): number {
    let n = 0;
    for (const g of this.store.grants()) if (g.revokedAt === undefined && this.revokeGrant(g.id, now, reason)) n++;
    return n;
  }

  private revokeInTransaction(g: WebGrantRecord, now: number, reason: string, ctx: WebOAuthContext): boolean {
    const done = this.store.revokeGrant(g.id, now, reason);
    for (const [k, c] of this.codes) if (c.grantId === g.id) this.codes.delete(k);
    if (done) this.store.audit({ kind: "revoked", grantId: g.id, grantName: g.name, outcome: "ok", address: ctx.address }, now);
    return done;
  }

  // ---------- Lists and expiry ----------

  /** Every connection, as the panel shows it. */
  grants(now: number): WebGrant[] {
    const day = startOfLocalDay(now);
    return this.store.grants().map((g) => this.store.view(g, day));
  }

  /**
   * Housekeeping (call it every minute or so): drops expired sign-ins and codes; deletes
   * connections the website never finished; expires connections unused for 30 days; deletes
   * clients that never finished sign-in after 10 minutes and clients with no live connection
   * after 30 days; deletes expired token rows.
   */
  expire(now: number): { requests: number; grants: number; clients: number; tokens: number } {
    const requests = this.prune(now);
    let grants = 0;
    let clients = 0;
    let tokens = 0;
    for (const id of this.store.idleGrants(now - WEB_OAUTH.idleGrantMs)) if (this.revokeGrant(id, now, "unused for 30 days")) grants++;
    this.store.transaction(() => {
      const codeGrants = new Set([...this.codes.values()].map((c) => c.grantId));
      for (const id of this.store.unfinishedGrants(now - WEB_OAUTH.unfinishedClientMs)) {
        if (codeGrants.has(id)) continue;
        this.store.deleteGrant(id);
      }
      const busy = new Set([...this.pending.values()].map((p) => p.clientId));
      const stale = new Set([
        ...this.store.idleClients(now - WEB_OAUTH.unfinishedClientMs, { keep: busy, never: true }),
        ...this.store.idleClients(now - WEB_OAUTH.idleGrantMs, { keep: busy }),
      ]);
      for (const id of stale) {
        this.store.deleteClient(id);
        clients++;
      }
      tokens = this.store.deleteExpiredTokens(now);
    });
    return { requests, grants, clients, tokens };
  }

  /** Drops expired sign-ins and codes from memory. */
  private prune(now: number): number {
    let n = 0;
    for (const [id, p] of this.pending) {
      if (p.expiresAt <= now) {
        this.pending.delete(id);
        n++;
      }
    }
    // A used code is kept a while longer, so a replay still revokes what it issued.
    for (const [k, c] of this.codes) if (c.expiresAt + (c.used ? WEB_OAUTH.unfinishedClientMs : 0) <= now) this.codes.delete(k);
    return n;
  }
}
