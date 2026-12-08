/**
 * The web connector's OAuth server and grant store (roadmap/f-web-chats.md F.5, task W03):
 * metadata, dynamic client registration, the Allow-at-the-PC sign-in, PKCE S256, single-use
 * codes, refresh rotation with reuse detection, the audience check, revocation, expiry and the
 * rule that SQLite never holds a token in clear text. Time is a parameter: no test sleeps.
 */
import { createHash } from "node:crypto";
import { WEB_GEMINI_REDIRECT_PATTERNS, WEB_REDIRECT_URIS, WEB_TOKEN_PREFIX } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { challengeFor, makeVerifier } from "../src/aps/pkce.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { WEB_AUDIT_MAX_ROWS, WebGrantStore, constantTimeEqual } from "../src/web/grants.js";
import {
  WEB_OAUTH,
  WebOAuthError,
  WebOAuthServer,
  canonicalResource,
  metadata,
  webIssuer,
  webResource,
  wwwAuthenticate,
  type WebOAuthParams,
  type WebTokenResponse,
} from "../src/web/oauth.js";

const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const SEC = 1_000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
const PUBLIC = "https://pc.example.ts.net";
const RESOURCE = "https://pc.example.ts.net/mcp";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

let db: Db;
let store: WebGrantStore;
let server: WebOAuthServer;
let state: { acceptNew: boolean; publicUrl: string | undefined };
let learned: string[];

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new WebGrantStore(db);
  state = { acceptNew: true, publicUrl: PUBLIC };
  learned = [];
  server = new WebOAuthServer({ store, publicUrl: () => state.publicUrl, acceptNew: () => state.acceptNew, learnSecret: (v) => learned.push(v) });
});
afterEach(() => db.close());

/** Runs `fn` and returns the WebOAuthError it throws (fails the test when it throws nothing else). */
function oauthError(fn: () => unknown): WebOAuthError {
  try {
    fn();
  } catch (err) {
    if (err instanceof WebOAuthError) return err;
    throw err;
  }
  throw new Error("expected a WebOAuthError");
}

function register(extra: Record<string, unknown> = {}, now = T0): string {
  return server.register({ redirect_uris: [REDIRECT], client_name: "Claude", ...extra }, now).client_id;
}

function authorizeParams(clientId: string, challenge: string, extra: Record<string, string | string[] | undefined> = {}): WebOAuthParams {
  return {
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st-123",
    scope: "offline_access",
    resource: RESOURCE,
    ...extra,
  };
}

/** Starts a sign-in and presses Allow; returns the code from the redirect. */
function signIn(opts: { now?: number; clientId?: string; verifier?: string; extra?: Record<string, string | string[] | undefined> } = {}) {
  const now = opts.now ?? T0;
  const clientId = opts.clientId ?? register({}, now);
  const verifier = opts.verifier ?? makeVerifier();
  const start = server.startAuthorize(authorizeParams(clientId, challengeFor(verifier), opts.extra), now);
  const grant = server.allow(start.requestId, { name: "Office laptop" }, now + SEC);
  const st = server.authorizeStatus(start.requestId, now + 2 * SEC);
  if (st.status !== "done") throw new Error("not done");
  const url = new URL(st.redirect);
  return { clientId, verifier, code: url.searchParams.get("code")!, redirect: url, grant, requestId: start.requestId };
}

function exchange(s: { clientId: string; verifier: string; code: string }, now = T0 + 3 * SEC, extra: Record<string, string | undefined> = {}): WebTokenResponse {
  return server.token({ grant_type: "authorization_code", code: s.code, client_id: s.clientId, code_verifier: s.verifier, redirect_uri: REDIRECT, resource: RESOURCE, ...extra }, now);
}

function connect(now = T0) {
  const s = signIn({ now });
  const tokens = exchange(s, now + 3 * SEC);
  return { ...s, tokens };
}

function refresh(clientId: string, token: string, now: number, extra: Record<string, string> = {}): WebTokenResponse {
  return server.token({ grant_type: "refresh_token", refresh_token: token, client_id: clientId, resource: RESOURCE, ...extra }, now);
}

/** Every value of every web_* table, as one string. */
function dumpWebTables(): string {
  const out: unknown[] = [];
  for (const t of ["web_client", "web_grant", "web_token", "web_audit"]) out.push(db.prepare(`SELECT * FROM ${t}`).all());
  return JSON.stringify(out);
}

describe("metadata and addresses", () => {
  it("serves RFC 8414 and RFC 9728 documents for the public address", () => {
    const md = metadata(PUBLIC);
    expect(md.resourceMetadataUrl).toBe(`${PUBLIC}/.well-known/oauth-protected-resource`);
    expect(md.protectedResource).toMatchObject({ resource: RESOURCE, authorization_servers: [PUBLIC], bearer_methods_supported: ["header"] });
    expect(md.authorizationServer).toMatchObject({
      issuer: PUBLIC,
      authorization_endpoint: `${PUBLIC}/oauth/authorize`,
      token_endpoint: `${PUBLIC}/oauth/token`,
      registration_endpoint: `${PUBLIC}/oauth/register`,
      revocation_endpoint: `${PUBLIC}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      scopes_supported: ["offline_access"],
      authorization_response_iss_parameter_supported: true,
    });
    expect(JSON.stringify(md)).not.toContain("plain");
    expect(JSON.stringify(md)).not.toContain("implicit");
  });

  it("advertises the registration endpoint only while DCR is on", () => {
    expect(metadata(PUBLIC, { dcr: false }).authorizationServer).not.toHaveProperty("registration_endpoint");
    expect(metadata(PUBLIC, { dcr: true }).authorizationServer.registration_endpoint).toBe(`${PUBLIC}/oauth/register`);
  });

  it("takes the address with or without /mcp, but https only", () => {
    expect(webIssuer("https://PC.Example.ts.net/mcp")).toBe(PUBLIC);
    expect(webResource(`${PUBLIC}/`)).toBe(RESOURCE);
    expect(oauthError(() => webIssuer("http://pc.example.ts.net")).status).toBe(503);
    expect(oauthError(() => webIssuer("https://user:pw@pc.example.ts.net")).code).toBe("temporarily_unavailable");
    expect(oauthError(() => webIssuer("not a url")).code).toBe("temporarily_unavailable");
  });

  it("builds the 401 challenge, with an error only when a token was sent", () => {
    expect(wwwAuthenticate(PUBLIC)).toBe(`Bearer resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource", scope="offline_access"`);
    expect(wwwAuthenticate(PUBLIC, "invalid_token")).toContain('error="invalid_token"');
  });

  it("puts resource URIs in canonical form and refuses the rest", () => {
    expect(canonicalResource("https://PC.EXAMPLE.ts.net/mcp/")).toBe(RESOURCE);
    expect(canonicalResource("HTTPS://pc.example.ts.net:443/mcp")).toBe(RESOURCE);
    expect(canonicalResource("https://pc.example.ts.net")).toBe(PUBLIC);
    expect(canonicalResource("http://pc.example.ts.net/mcp")).toBeUndefined();
    expect(canonicalResource("https://pc.example.ts.net/mcp#x")).toBeUndefined();
    expect(canonicalResource("https://pc.example.ts.net/mcp?x=1")).toBeUndefined();
    expect(canonicalResource("https://a:b@pc.example.ts.net/mcp")).toBeUndefined();
    expect(canonicalResource("pc.example.ts.net/mcp")).toBeUndefined();
  });

  it("compares strings in constant time", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });
});

describe("dynamic client registration (RFC 7591)", () => {
  it("registers a public client: no secret, auth method none", () => {
    const r = server.register({ redirect_uris: [REDIRECT], client_name: "Claude", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }, T0);
    expect(r.client_id).toMatch(/^t3c_[A-Za-z0-9_-]{22}$/);
    expect(r).toMatchObject({ client_id_issued_at: Math.floor(T0 / 1000), client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", response_types: ["code"] });
    expect(r).not.toHaveProperty("client_secret");
    expect(store.auditRows(5)).toMatchObject([{ kind: "oauth.register", outcome: "ok" }]);
  });

  it("refuses every redirect URI that is not exactly on the built-in list", () => {
    expect(WEB_REDIRECT_URIS).toContain(REDIRECT);
    for (const bad of [
      "https://evil.example/callback",
      `${REDIRECT}/`,
      `${REDIRECT}?x=1`,
      REDIRECT.replace("https:", "http:"),
      REDIRECT.toUpperCase(),
      "https://claude.ai.evil.example/api/mcp/auth_callback",
      "http://localhost:3000/callback",
    ]) {
      const e = oauthError(() => server.register({ redirect_uris: [bad] }, T0));
      expect(e.code, bad).toBe("invalid_redirect_uri");
      expect(e.status).toBe(400);
    }
    // One bad URI among good ones is refused too.
    expect(oauthError(() => server.register({ redirect_uris: [REDIRECT, "https://evil.example/cb"] }, T0)).code).toBe("invalid_redirect_uri");
    expect(store.clientCount("dcr")).toBe(0);
  });

  it("refuses a missing or malformed redirect_uris and a body that is not an object", () => {
    expect(oauthError(() => server.register({}, T0)).code).toBe("invalid_redirect_uri");
    expect(oauthError(() => server.register({ redirect_uris: [] }, T0)).code).toBe("invalid_redirect_uri");
    expect(oauthError(() => server.register({ redirect_uris: REDIRECT }, T0)).code).toBe("invalid_redirect_uri");
    expect(oauthError(() => server.register({ redirect_uris: [42] }, T0)).code).toBe("invalid_redirect_uri");
    expect(oauthError(() => server.register(Array(6).fill(REDIRECT), T0)).code).toBe("invalid_client_metadata");
    expect(oauthError(() => server.register(null, T0)).code).toBe("invalid_client_metadata");
    expect(oauthError(() => server.register("x", T0)).code).toBe("invalid_client_metadata");
  });

  it("refuses grant and response types other than code and refresh", () => {
    for (const grant_types of [["client_credentials"], ["implicit"], ["password"], ["refresh_token"], "authorization_code"]) {
      expect(oauthError(() => server.register({ redirect_uris: [REDIRECT], grant_types }, T0)).code).toBe("invalid_client_metadata");
    }
    for (const response_types of [["token"], ["code", "token"], "code"]) {
      expect(oauthError(() => server.register({ redirect_uris: [REDIRECT], response_types }, T0)).code).toBe("invalid_client_metadata");
    }
    expect(oauthError(() => server.register({ redirect_uris: [REDIRECT], client_name: 5 }, T0)).code).toBe("invalid_client_metadata");
    expect(oauthError(() => server.register({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 1 }, T0)).code).toBe("invalid_client_metadata");
  });

  it("replaces a secret-based auth method with none and never issues a secret", () => {
    const r = server.register({ redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" }, T0);
    expect(r.token_endpoint_auth_method).toBe("none");
    expect(r).not.toHaveProperty("client_secret");
  });

  it("keeps the client name only as clean, short display text", () => {
    const r = server.register({ redirect_uris: [REDIRECT], client_name: "Evil\u0000\n‮Name " + "x".repeat(300) }, T0);
    expect(r.client_name).toMatch(/^Evil Name x+$/);
    expect(r.client_name!.length).toBeLessThanOrEqual(100);
  });

  it("answers 403 while new connections are off", () => {
    state.acceptNew = false;
    const e = oauthError(() => register());
    expect(e).toMatchObject({ code: "access_denied", status: 403 });
    expect(store.clientCount("dcr")).toBe(0);
    expect(store.auditRows(1)).toMatchObject([{ kind: "oauth.register", outcome: "http 403" }]);
  });

  it("keeps at most 20 clients: the oldest idle one makes room, else 429", () => {
    const first = register({}, T0);
    for (let i = 1; i < WEB_OAUTH.maxClients; i++) register({}, T0 + i);
    expect(store.clientCount("dcr")).toBe(20);
    register({}, T0 + 100);
    expect(store.clientCount("dcr")).toBe(20);
    expect(store.client(first)).toBeUndefined();

    // Twenty clients, each with a live connection: no room.
    const db2 = openDatabase(":memory:");
    try {
      const s2 = new WebGrantStore(db2);
      const srv = new WebOAuthServer({ store: s2, publicUrl: () => PUBLIC, acceptNew: () => true });
      for (let i = 0; i < WEB_OAUTH.maxClients; i++) {
        const id = srv.register({ redirect_uris: [REDIRECT] }, T0 + i).client_id;
        const st = srv.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0 + i);
        srv.allow(st.requestId, { name: `c${i}` }, T0 + i);
      }
      const e = oauthError(() => srv.register({ redirect_uris: [REDIRECT] }, T0 + 1_000));
      expect(e).toMatchObject({ code: "temporarily_unavailable", status: 429 });
      expect(s2.clientCount("dcr")).toBe(20);
    } finally {
      db2.close();
    }
  });
});

describe("authorization request", () => {
  it("waits for Allow with a 6-character code the PC shows too", () => {
    const id = register();
    const st = server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0);
    expect(st.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    expect(st).toMatchObject({ redirectHost: "claude.ai", clientName: "Claude", expiresAt: T0 + 5 * MIN });
    expect(server.authorizeStatus(st.requestId, T0 + SEC)).toEqual({ status: "waiting", code: st.code, expiresAt: T0 + 5 * MIN });
    expect(server.pendingRequests(T0 + SEC)).toMatchObject([{ id: st.requestId, code: st.code, redirectHost: "claude.ai", clientName: "Claude" }]);
    expect(server.authorizeStatus("no-such-request", T0)).toEqual({ status: "expired" });
  });

  it("answers 403 while new connections are off, and never redirects", () => {
    const id = register();
    state.acceptNew = false;
    const e = oauthError(() => server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0));
    expect(e).toMatchObject({ code: "access_denied", status: 403, redirect: undefined });
  });

  it("never redirects before the client and its redirect URI are confirmed", () => {
    const id = register();
    const ch = challengeFor(makeVerifier());
    expect(oauthError(() => server.startAuthorize(authorizeParams("t3c_unknown", ch), T0))).toMatchObject({ code: "invalid_client", redirect: undefined });
    expect(oauthError(() => server.startAuthorize(authorizeParams(id, ch, { client_id: undefined }), T0))).toMatchObject({ code: "invalid_request", redirect: undefined });
    expect(oauthError(() => server.startAuthorize(authorizeParams(id, ch, { redirect_uri: "https://evil.example/cb" }), T0))).toMatchObject({ code: "invalid_request", redirect: undefined });
    expect(oauthError(() => server.startAuthorize(authorizeParams(id, ch, { redirect_uri: `${REDIRECT}/` }), T0))).toMatchObject({ redirect: undefined });
    expect(oauthError(() => server.startAuthorize(authorizeParams(id, ch, { client_id: [id, id] }), T0))).toMatchObject({ code: "invalid_request", redirect: undefined });
    expect(oauthError(() => server.startAuthorize(authorizeParams(id, ch, { redirect_uri: [REDIRECT, REDIRECT] }), T0))).toMatchObject({ code: "invalid_request", redirect: undefined });
  });

  it("uses the one registered redirect URI when the request names none", () => {
    const s = signIn({ extra: { redirect_uri: undefined } });
    expect(`${s.redirect.origin}${s.redirect.pathname}`).toBe(REDIRECT);
    // The token request may then leave it out.
    const t = server.token({ grant_type: "authorization_code", code: s.code, client_id: s.clientId, code_verifier: s.verifier }, T0 + 3 * SEC);
    expect(t.access_token.startsWith(WEB_TOKEN_PREFIX)).toBe(true);
  });

  it("requires PKCE with S256 only, and sends the error back to the website with state and iss", () => {
    const id = register();
    const ch = challengeFor(makeVerifier());
    const cases: [Record<string, string | undefined>, string][] = [
      [{ code_challenge: undefined }, "invalid_request"],
      [{ code_challenge_method: undefined }, "invalid_request"],
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ code_challenge_method: "s256" }, "invalid_request"],
      [{ code_challenge: "short" }, "invalid_request"],
      [{ code_challenge: `${ch.slice(0, 42)}=` }, "invalid_request"],
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ response_type: undefined }, "unsupported_response_type"],
      [{ resource: "https://other.example/mcp" }, "invalid_target"],
      [{ resource: `${PUBLIC}/other` }, "invalid_target"],
      [{ resource: "http://pc.example.ts.net/mcp" }, "invalid_target"],
    ];
    for (const [extra, code] of cases) {
      const e = oauthError(() => server.startAuthorize(authorizeParams(id, ch, extra), T0));
      expect(e.code, JSON.stringify(extra)).toBe(code);
      const back = new URL(e.redirect!);
      expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
      expect(back.searchParams.get("error")).toBe(code);
      expect(back.searchParams.get("state")).toBe("st-123");
      expect(back.searchParams.get("iss")).toBe(PUBLIC);
      expect(back.searchParams.get("code")).toBeNull();
    }
    expect(server.pendingRequests(T0)).toEqual([]);
  });

  it("accepts the resource in another letter case or with a trailing slash, or none at all", () => {
    for (const resource of ["https://PC.example.ts.net/mcp/", undefined]) {
      const s = signIn({ extra: { resource } });
      const t = exchange(s, T0 + 3 * SEC, { resource: undefined });
      expect(server.check(t.access_token, RESOURCE, T0 + 4 * SEC).grantId).toBe(s.grant.id);
    }
  });

  it("refuses a state that is too long or sent twice", () => {
    const id = register();
    const ch = challengeFor(makeVerifier());
    const e = oauthError(() => server.startAuthorize(authorizeParams(id, ch, { state: "s".repeat(1_001) }), T0));
    expect(e.code).toBe("invalid_request");
    expect(new URL(e.redirect!).searchParams.get("state")).toBeNull();
    expect(oauthError(() => server.startAuthorize(authorizeParams(id, ch, { state: ["a", "b"] }), T0)).code).toBe("invalid_request");
  });

  it("drops scopes it does not know", () => {
    const s = signIn({ extra: { scope: "offline_access admin files:write" } });
    expect(exchange(s).scope).toBe("offline_access");
    const s2 = signIn({ extra: { scope: undefined } });
    expect(exchange(s2)).not.toHaveProperty("scope");
  });

  it("answers 503 with a redirect when no public address is set", () => {
    const id = register();
    state.publicUrl = undefined;
    const e = oauthError(() => server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0));
    expect(e).toMatchObject({ code: "temporarily_unavailable", status: 503 });
    expect(new URL(e.redirect!).searchParams.get("error")).toBe("temporarily_unavailable");
  });

  it("refuses a fourth waiting request, and takes one again when one expires", () => {
    const id = register();
    for (let i = 0; i < 3; i++) server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0 + i * MIN);
    const e = oauthError(() => server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0 + 3 * MIN));
    expect(e).toMatchObject({ code: "temporarily_unavailable", status: 429, redirect: undefined });
    expect(server.pendingRequests(T0 + 3 * MIN)).toHaveLength(3);
    // The first expires at T0 + 5 minutes.
    expect(server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0 + 5 * MIN).code).toHaveLength(6);
  });

  it("expires a request after 5 minutes: Allow is refused and the page says expired", () => {
    const id = register();
    const st = server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0);
    expect(server.authorizeStatus(st.requestId, T0 + 5 * MIN)).toEqual({ status: "expired" });
    expect(oauthError(() => server.allow(st.requestId, { name: "x" }, T0 + 5 * MIN)).status).toBe(404);
    expect(store.grants()).toEqual([]);
  });

  it("Deny sends the browser back with access_denied", () => {
    const id = register();
    const st = server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0);
    expect(server.deny(st.requestId, T0 + SEC)).toBe(true);
    expect(server.deny(st.requestId, T0 + SEC)).toBe(false);
    const done = server.authorizeStatus(st.requestId, T0 + 2 * SEC);
    expect(done.status).toBe("done");
    const url = new URL((done as { redirect: string }).redirect);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("st-123");
    expect(url.searchParams.get("code")).toBeNull();
    expect(oauthError(() => server.allow(st.requestId, { name: "x" }, T0 + 2 * SEC)).status).toBe(404);
    expect(store.grants()).toEqual([]);
    expect(store.auditRows(1)).toMatchObject([{ kind: "oauth.denied", outcome: "denied" }]);
  });

  it("denies every waiting request at once (accept new turned off)", () => {
    const id = register();
    const a = server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0);
    server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0);
    expect(server.denyAllPending(T0 + SEC)).toBe(2);
    expect(server.pendingRequests(T0 + SEC)).toEqual([]);
    expect((server.authorizeStatus(a.requestId, T0 + SEC) as { redirect: string }).redirect).toContain("error=access_denied");
  });

  it("Allow works only once and makes one connection with the name and mode given", () => {
    const s = signIn();
    expect(s.grant).toMatchObject({ name: "Office laptop", clientName: "Claude", redirectHost: "claude.ai", mode: "read-only", callsToday: 0, charsToday: 0 });
    expect(oauthError(() => server.allow(s.requestId, { name: "again" }, T0 + 2 * SEC)).status).toBe(404);
    expect(store.grants()).toHaveLength(1);
    expect(s.redirect.searchParams.get("state")).toBe("st-123");
    expect(s.redirect.searchParams.get("iss")).toBe(PUBLIC);
    expect(store.auditRows(1)).toMatchObject([{ kind: "oauth.allowed", grantName: "Office laptop", outcome: "ok" }]);
  });

  it("names a connection Web chat N when the card gives no name", () => {
    const id = register();
    const st = server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0);
    expect(server.allow(st.requestId, { name: "  " }, T0).name).toBe("Web chat 1");
    const st2 = server.startAuthorize(authorizeParams(id, challengeFor(makeVerifier())), T0);
    expect(server.allow(st2.requestId, { mode: "ask" }, T0)).toMatchObject({ name: "Web chat 2", mode: "ask" });
  });
});

describe("authorization code and PKCE", () => {
  it("happy path: the code gives an access and a refresh token for this resource", () => {
    const s = signIn();
    const t = exchange(s);
    expect(t.token_type).toBe("Bearer");
    expect(t.expires_in).toBe(3600);
    expect(t.scope).toBe("offline_access");
    expect(t.access_token).toMatch(/^t3w_[A-Za-z0-9_-]{43}$/);
    expect(t.refresh_token).toMatch(/^t3w_[A-Za-z0-9_-]{43}$/);
    expect(t.access_token).not.toBe(t.refresh_token);
    const access = server.check(t.access_token, RESOURCE, T0 + 4 * SEC);
    expect(access).toMatchObject({ grantId: s.grant.id, name: "Office laptop", clientId: s.clientId, mode: "read-only" });
    expect(learned).toEqual(expect.arrayContaining([t.access_token, t.refresh_token]));
    expect(server.grants(T0 + 5 * SEC)[0]!.lastUsedAt).toBe(new Date(T0 + 4 * SEC).toISOString());
  });

  it("a wrong verifier fails and burns the code", () => {
    const s = signIn();
    expect(oauthError(() => exchange({ ...s, verifier: makeVerifier() })).code).toBe("invalid_grant");
    expect(oauthError(() => exchange(s)).code).toBe("invalid_grant");
    // Burned by a failure, not used: the connection is not revoked, just never activated.
    expect(store.grant(s.grant.id)?.revokedAt).toBeUndefined();
  });

  it("refuses a verifier that is not RFC 7636 shaped, even when it hashes to the challenge", () => {
    const verifier = "short-verifier";
    const s = signIn({ verifier });
    expect(oauthError(() => exchange(s)).code).toBe("invalid_grant");
  });

  it("a code works once; a second use revokes what it issued", () => {
    const s = signIn();
    const t = exchange(s);
    const e = oauthError(() => exchange(s, T0 + 4 * SEC));
    expect(e.code).toBe("invalid_grant");
    expect(store.grant(s.grant.id)?.revokedAt).toBe(T0 + 4 * SEC);
    expect(oauthError(() => server.check(t.access_token, RESOURCE, T0 + 5 * SEC)).status).toBe(401);
    expect(oauthError(() => refresh(s.clientId, t.refresh_token, T0 + 5 * SEC)).code).toBe("invalid_grant");
  });

  it("a code expires after 60 seconds", () => {
    const s = signIn();
    // Allowed at T0 + 1 s, so it lives until T0 + 61 s.
    expect(oauthError(() => exchange(s, T0 + 61 * SEC)).code).toBe("invalid_grant");
  });

  it("refuses a code for another client, another redirect URI or another resource", () => {
    const other = register();
    const s1 = signIn();
    expect(oauthError(() => exchange({ ...s1, clientId: other })).code).toBe("invalid_grant");
    const s2 = signIn();
    expect(oauthError(() => exchange(s2, T0 + 3 * SEC, { redirect_uri: "https://evil.example/cb" })).code).toBe("invalid_grant");
    const s3 = signIn();
    expect(oauthError(() => exchange(s3, T0 + 3 * SEC, { redirect_uri: undefined })).code).toBe("invalid_grant");
    const s4 = signIn();
    expect(oauthError(() => exchange(s4, T0 + 3 * SEC, { resource: "https://other.example/mcp" })).code).toBe("invalid_target");
    // Each failure burned its code.
    for (const s of [s1, s2, s3, s4]) expect(oauthError(() => exchange(s)).code).toBe("invalid_grant");
  });

  it("refuses an unknown code, missing parameters and other grant types", () => {
    const s = signIn();
    expect(oauthError(() => exchange({ ...s, code: "made-up" })).code).toBe("invalid_grant");
    expect(oauthError(() => server.token({ grant_type: "authorization_code", code: s.code, code_verifier: s.verifier }, T0)).code).toBe("invalid_request");
    expect(oauthError(() => server.token({ grant_type: "authorization_code", code: s.code, client_id: s.clientId }, T0)).code).toBe("invalid_request");
    expect(oauthError(() => server.token({ grant_type: "password", username: "a", password: "b" }, T0)).code).toBe("unsupported_grant_type");
    expect(oauthError(() => server.token({ grant_type: "client_credentials" }, T0)).code).toBe("unsupported_grant_type");
    expect(oauthError(() => server.token({}, T0)).code).toBe("invalid_request");
    expect(oauthError(() => server.token({ grant_type: ["authorization_code", "refresh_token"] }, T0)).code).toBe("invalid_request");
    // None of this touched the real code.
    expect(exchange(s).access_token.startsWith(WEB_TOKEN_PREFIX)).toBe(true);
  });

  it("refuses the code once the connection was revoked on the PC", () => {
    const s = signIn();
    expect(server.revokeGrant(s.grant.id, T0 + 2 * SEC)).toBe(true);
    expect(oauthError(() => exchange(s)).code).toBe("invalid_grant");
  });
});

describe("refresh tokens", () => {
  it("rotate: each use gives a new pair and stops the old refresh token", () => {
    const c = connect();
    const t2 = refresh(c.clientId, c.tokens.refresh_token, T0 + 30 * MIN);
    expect(t2.refresh_token).not.toBe(c.tokens.refresh_token);
    expect(t2.access_token).not.toBe(c.tokens.access_token);
    expect(server.check(t2.access_token, RESOURCE, T0 + 31 * MIN).grantId).toBe(c.grant.id);
    const t3 = refresh(c.clientId, t2.refresh_token, T0 + 90 * MIN);
    expect(server.check(t3.access_token, RESOURCE, T0 + 91 * MIN).grantId).toBe(c.grant.id);
    expect(store.auditRows(10).filter((r) => r.kind === "token.refresh")).toHaveLength(2);
  });

  it("a reused old refresh token revokes the whole connection", () => {
    const c = connect();
    const t2 = refresh(c.clientId, c.tokens.refresh_token, T0 + 30 * MIN);
    const e = oauthError(() => refresh(c.clientId, c.tokens.refresh_token, T0 + 31 * MIN));
    expect(e.code).toBe("invalid_grant");
    expect(store.grant(c.grant.id)).toMatchObject({ revokedAt: T0 + 31 * MIN, revokedReason: "refresh token reused" });
    // The thief's and the website's tokens all stop.
    expect(oauthError(() => server.check(t2.access_token, RESOURCE, T0 + 32 * MIN)).status).toBe(401);
    expect(oauthError(() => refresh(c.clientId, t2.refresh_token, T0 + 32 * MIN)).code).toBe("invalid_grant");
    expect(store.auditRows(1)).toMatchObject([{ kind: "revoked", grantId: c.grant.id }]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM web_token").get()).toMatchObject({ n: 0 });
  });

  it("refuses an access token as a refresh token, and the reverse", () => {
    const c = connect();
    expect(oauthError(() => refresh(c.clientId, c.tokens.access_token, T0 + MIN)).code).toBe("invalid_grant");
    expect(oauthError(() => server.check(c.tokens.refresh_token, RESOURCE, T0 + MIN)).code).toBe("invalid_token");
    // Neither attempt revoked anything.
    expect(server.check(c.tokens.access_token, RESOURCE, T0 + MIN).grantId).toBe(c.grant.id);
  });

  it("refuses another client's refresh, a missing client_id, a wider scope and another resource", () => {
    const c = connect();
    const other = register();
    expect(oauthError(() => refresh(other, c.tokens.refresh_token, T0 + MIN)).code).toBe("invalid_grant");
    expect(oauthError(() => server.token({ grant_type: "refresh_token", refresh_token: c.tokens.refresh_token }, T0 + MIN)).code).toBe("invalid_request");
    expect(oauthError(() => refresh(c.clientId, c.tokens.refresh_token, T0 + MIN, { scope: "offline_access admin" })).code).toBe("invalid_scope");
    expect(oauthError(() => refresh(c.clientId, c.tokens.refresh_token, T0 + MIN, { resource: "https://other.example/mcp" })).code).toBe("invalid_target");
    // The refresh token was not spent by the refused requests.
    expect(refresh(c.clientId, c.tokens.refresh_token, T0 + 2 * MIN, { scope: "offline_access" }).access_token).toMatch(/^t3w_/);
    expect(store.grant(c.grant.id)?.revokedAt).toBeUndefined();
  });

  it("expire after 30 days", () => {
    const c = connect();
    expect(oauthError(() => refresh(c.clientId, c.tokens.refresh_token, T0 + 3 * SEC + 30 * DAY)).code).toBe("invalid_grant");
  });

  it("stop working when the public address changes", () => {
    const c = connect();
    state.publicUrl = "https://other-pc.example.ts.net";
    expect(oauthError(() => refresh(c.clientId, c.tokens.refresh_token, T0 + MIN, { resource: "https://other-pc.example.ts.net/mcp" })).code).toBe("invalid_target");
    expect(oauthError(() => server.token({ grant_type: "refresh_token", refresh_token: c.tokens.refresh_token, client_id: c.clientId }, T0 + MIN)).code).toBe("invalid_grant");
    expect(oauthError(() => server.check(c.tokens.access_token, "https://other-pc.example.ts.net/mcp", T0 + MIN)).status).toBe(401);
  });

  it("refuses made-up tokens without revoking anything", () => {
    const c = connect();
    for (const tok of ["", "abc", `${WEB_TOKEN_PREFIX}${"A".repeat(43)}`, `${WEB_TOKEN_PREFIX}${"A".repeat(500)}`]) {
      expect(oauthError(() => server.token({ grant_type: "refresh_token", refresh_token: tok, client_id: c.clientId }, T0 + MIN)).code).not.toBe("invalid_target");
    }
    expect(store.grant(c.grant.id)?.revokedAt).toBeUndefined();
  });
});

describe("access token check (audience and expiry)", () => {
  it("refuses a token for another resource", () => {
    const c = connect();
    for (const r of ["https://other.example/mcp", `${PUBLIC}/other`, "http://pc.example.ts.net/mcp", PUBLIC, "garbage"]) {
      const e = oauthError(() => server.check(c.tokens.access_token, r, T0 + MIN));
      expect(e, r).toMatchObject({ code: "invalid_token", status: 401 });
    }
    expect(server.check(c.tokens.access_token, "https://PC.example.ts.net/mcp/", T0 + MIN).grantId).toBe(c.grant.id);
  });

  it("refuses an access token after one hour", () => {
    const c = connect();
    expect(server.check(c.tokens.access_token, RESOURCE, T0 + 3 * SEC + 60 * MIN - 1).grantId).toBe(c.grant.id);
    expect(oauthError(() => server.check(c.tokens.access_token, RESOURCE, T0 + 3 * SEC + 60 * MIN)).code).toBe("invalid_token");
  });

  it("refuses tokens that are not connector tokens, with the same answer for every reason", () => {
    connect();
    const answers = new Set<string>();
    for (const tok of ["", "Bearer x", "t3d_devicetoken", `${WEB_TOKEN_PREFIX}nope`, `${WEB_TOKEN_PREFIX}${"x".repeat(1_000)}`]) {
      const e = oauthError(() => server.check(tok, RESOURCE, T0 + MIN));
      answers.add(`${e.code} ${e.status} ${e.message}`);
    }
    expect(answers.size).toBe(1);
  });
});

describe("revocation", () => {
  it("RFC 7009: an access token stops alone; the refresh token keeps working", () => {
    const c = connect();
    server.revoke({ token: c.tokens.access_token, client_id: c.clientId }, T0 + MIN);
    expect(oauthError(() => server.check(c.tokens.access_token, RESOURCE, T0 + MIN)).status).toBe(401);
    const t2 = refresh(c.clientId, c.tokens.refresh_token, T0 + 2 * MIN);
    expect(server.check(t2.access_token, RESOURCE, T0 + 2 * MIN).grantId).toBe(c.grant.id);
  });

  it("RFC 7009: a refresh token revokes the whole connection", () => {
    const c = connect();
    server.revoke({ token: c.tokens.refresh_token, token_type_hint: "refresh_token" }, T0 + MIN);
    expect(store.grant(c.grant.id)?.revokedAt).toBe(T0 + MIN);
    expect(oauthError(() => server.check(c.tokens.access_token, RESOURCE, T0 + MIN)).status).toBe(401);
  });

  it("RFC 7009: an unknown token is not an error; another client's token is refused", () => {
    const c = connect();
    expect(() => server.revoke({ token: "whatever" }, T0)).not.toThrow();
    expect(() => server.revoke({ token: `${WEB_TOKEN_PREFIX}unknown` }, T0)).not.toThrow();
    expect(oauthError(() => server.revoke({}, T0)).code).toBe("invalid_request");
    const other = register();
    expect(oauthError(() => server.revoke({ token: c.tokens.refresh_token, client_id: other }, T0 + MIN))).toMatchObject({ code: "invalid_client", status: 401 });
    expect(store.grant(c.grant.id)?.revokedAt).toBeUndefined();
  });

  it("Revoke and Revoke all on the PC stop every token at once", () => {
    const a = connect();
    const b = connect(T0 + MIN);
    expect(server.revokeGrant(a.grant.id, T0 + 2 * MIN)).toBe(true);
    expect(server.revokeGrant(a.grant.id, T0 + 2 * MIN)).toBe(false);
    expect(server.revokeGrant("wg_unknown", T0 + 2 * MIN)).toBe(false);
    expect(oauthError(() => server.check(a.tokens.access_token, RESOURCE, T0 + 2 * MIN)).status).toBe(401);
    expect(server.check(b.tokens.access_token, RESOURCE, T0 + 2 * MIN).grantId).toBe(b.grant.id);
    expect(server.revokeAll(T0 + 3 * MIN)).toBe(1);
    expect(oauthError(() => server.check(b.tokens.access_token, RESOURCE, T0 + 3 * MIN)).status).toBe(401);
    expect(oauthError(() => refresh(b.clientId, b.tokens.refresh_token, T0 + 3 * MIN)).code).toBe("invalid_grant");
    expect(server.grants(T0 + 3 * MIN).every((g) => g.revokedAt)).toBe(true);
  });
});

describe("expiry", () => {
  it("deletes a client that never finished sign-in after 10 minutes, not before, and not while it waits", () => {
    const idle = register({}, T0);
    const waiting = register({}, T0);
    server.startAuthorize(authorizeParams(waiting, challengeFor(makeVerifier())), T0 + 9 * MIN);
    server.expire(T0 + 9 * MIN);
    expect(store.client(idle)).toBeDefined();
    expect(server.expire(T0 + 10 * MIN + 1).clients).toBe(1);
    expect(store.client(idle)).toBeUndefined();
    expect(store.client(waiting)).toBeDefined();
  });

  it("deletes a connection whose code was never exchanged", () => {
    const s = signIn();
    server.expire(T0 + 5 * MIN);
    expect(store.grant(s.grant.id)).toBeDefined();
    server.expire(T0 + 11 * MIN);
    expect(store.grant(s.grant.id)).toBeUndefined();
    expect(store.client(s.clientId)).toBeUndefined();
  });

  it("expires a connection unused for 30 days, and keeps a used one", () => {
    const old = connect();
    const used = connect();
    refresh(used.clientId, used.tokens.refresh_token, T0 + 20 * DAY);
    const r = server.expire(T0 + 30 * DAY + 4 * SEC);
    expect(r.grants).toBe(1);
    expect(oauthError(() => server.check(old.tokens.access_token, RESOURCE, T0 + 30 * DAY + 5 * SEC)).status).toBe(401);
    expect(store.auditRows(5)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "revoked", grantId: old.grant.id })]));
    expect(store.grant(used.grant.id)?.revokedAt).toBeUndefined();
    // The revoked connection's client (registered 30 days ago, no live connection) goes with it.
    expect(store.client(old.clientId)).toBeUndefined();
    expect(store.grant(old.grant.id)).toBeUndefined();
    expect(store.client(used.clientId)).toBeDefined();
  });

  it("deletes expired token rows but keeps a rotated refresh token for reuse detection", () => {
    const c = connect();
    refresh(c.clientId, c.tokens.refresh_token, T0 + 2 * MIN);
    const r = server.expire(T0 + 2 * 60 * MIN);
    expect(r.tokens).toBe(2); // both access tokens
    // The rotated refresh token is still known, so a replay still revokes.
    expect(oauthError(() => refresh(c.clientId, c.tokens.refresh_token, T0 + 3 * 60 * MIN)).message).toContain("already used");
    expect(store.grant(c.grant.id)?.revokedAt).toBeDefined();
  });

  it("a replayed code still revokes after it expired, for a while", () => {
    const s = signIn();
    const t = exchange(s);
    expect(oauthError(() => exchange(s, T0 + 5 * MIN)).message).toContain("already used");
    expect(oauthError(() => server.check(t.access_token, RESOURCE, T0 + 5 * MIN)).status).toBe(401);
  });
});

describe("clients made at the PC (no DCR on the website, e.g. Gemini custom apps)", () => {
  // Not Gemini's real redirect URI: that one is not verified, the user types what the website shows.
  const TYPED = "https://web-app.example.com/oauth/callback";
  const basic = (id: string, secret: string) => `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64")}`;

  function manual() {
    return server.createClient({ name: "Gemini", redirectUris: [TYPED] }, T0);
  }

  function manualSignIn(clientId: string, verifier = makeVerifier()) {
    const st = server.startAuthorize(authorizeParams(clientId, challengeFor(verifier), { redirect_uri: TYPED }), T0);
    const grant = server.allow(st.requestId, { name: "Gemini chat" }, T0 + SEC);
    const done = server.authorizeStatus(st.requestId, T0 + 2 * SEC) as { status: "done"; redirect: string };
    const url = new URL(done.redirect);
    expect(`${url.origin}${url.pathname}`).toBe(TYPED);
    return { code: url.searchParams.get("code")!, verifier, grant };
  }

  const codeParams = (clientId: string, s: { code: string; verifier: string }, extra: Record<string, string | undefined> = {}): WebOAuthParams => ({
    grant_type: "authorization_code",
    code: s.code,
    client_id: clientId,
    code_verifier: s.verifier,
    redirect_uri: TYPED,
    resource: RESOURCE,
    ...extra,
  });

  it("makes a client id and a secret shown once; only the secret's hash is stored", () => {
    const { client, clientSecret } = manual();
    expect(client).toMatchObject({ kind: "manual", name: "Gemini", redirectUris: [TYPED] });
    expect(client.id).toMatch(/^t3m_/);
    expect(clientSecret).toMatch(/^t3s_[A-Za-z0-9_-]{43}$/);
    expect(learned).toContain(clientSecret);
    expect(JSON.stringify(server.clients())).not.toContain(clientSecret);
    const dump = dumpWebTables();
    expect(dump).not.toContain(clientSecret);
    expect(dump).toContain(createHash("sha256").update(clientSecret).digest("hex"));
  });

  it("checks the typed redirect URIs and caps the number of clients", () => {
    for (const bad of ["http://web-app.example.com/cb", "https://web-app.example.com/cb#x", "https://u:p@web-app.example.com/cb", "/cb", "", 42]) {
      expect(oauthError(() => server.createClient({ redirectUris: [bad] }, T0)).code, String(bad)).toBe("invalid_redirect_uri");
    }
    expect(oauthError(() => server.createClient({ redirectUris: [] }, T0)).code).toBe("invalid_redirect_uri");
    expect(oauthError(() => server.createClient({ redirectUris: Array.from({ length: 6 }, (_, i) => `${TYPED}${i}`) }, T0)).code).toBe("invalid_redirect_uri");
    for (let i = 0; i < WEB_OAUTH.maxManualClients; i++) server.createClient({ redirectUris: [TYPED] }, T0);
    expect(oauthError(() => server.createClient({ redirectUris: [TYPED] }, T0)).status).toBe(429);
    // DCR clients have their own cap.
    expect(register()).toMatch(/^t3c_/);
  });

  it("works with client_secret_post and client_secret_basic; PKCE is still required", () => {
    const { client, clientSecret } = manual();
    const a = manualSignIn(client.id);
    const t = server.token(codeParams(client.id, a, { client_secret: clientSecret }), T0 + 3 * SEC);
    expect(server.check(t.access_token, RESOURCE, T0 + 4 * SEC)).toMatchObject({ grantId: a.grant.id, clientId: client.id });

    const b = manualSignIn(client.id);
    const t2 = server.token(codeParams(client.id, b, { client_id: undefined }), T0 + 3 * SEC, { authorization: basic(client.id, clientSecret) });
    expect(server.check(t2.access_token, RESOURCE, T0 + 4 * SEC).grantId).toBe(b.grant.id);

    // Rotation works the same, with the secret.
    const t3 = server.token({ grant_type: "refresh_token", refresh_token: t2.refresh_token }, T0 + MIN, { authorization: basic(client.id, clientSecret) });
    expect(t3.refresh_token).not.toBe(t2.refresh_token);
    expect(oauthError(() => server.token({ grant_type: "refresh_token", refresh_token: t2.refresh_token, client_id: client.id, client_secret: clientSecret }, T0 + 2 * MIN)).code).toBe("invalid_grant");
    expect(store.grant(b.grant.id)?.revokedAt).toBe(T0 + 2 * MIN);

    // No PKCE, no sign-in.
    const e = oauthError(() => server.startAuthorize(authorizeParams(client.id, challengeFor(makeVerifier()), { redirect_uri: TYPED, code_challenge: undefined }), T0));
    expect(e.code).toBe("invalid_request");
    const c = manualSignIn(client.id);
    expect(oauthError(() => server.token(codeParams(client.id, { ...c, verifier: makeVerifier() }, { client_secret: clientSecret }), T0 + 3 * SEC)).code).toBe("invalid_grant");
  });

  it("refuses a missing or wrong secret with 401 invalid_client, without burning the code", () => {
    const { client, clientSecret } = manual();
    const s = manualSignIn(client.id);
    const cases: [Record<string, string | undefined>, string | undefined][] = [
      [{}, undefined],
      [{ client_secret: "t3s_wrong" }, undefined],
      [{ client_secret: clientSecret.slice(0, -1) }, undefined],
      [{ client_id: undefined }, basic(client.id, "t3s_wrong")],
      [{ client_id: undefined }, "Basic !!!"],
      [{ client_id: undefined }, `Basic ${Buffer.from("no-colon").toString("base64")}`],
      [{ client_id: undefined }, `Bearer ${clientSecret}`],
    ];
    for (const [extra, authorization] of cases) {
      const e = oauthError(() => server.token(codeParams(client.id, s, extra), T0 + 3 * SEC, { authorization }));
      expect(e, JSON.stringify([extra, authorization])).toMatchObject({ code: "invalid_client", status: 401 });
    }
    // The code still works for the real client.
    expect(server.token(codeParams(client.id, s, { client_secret: clientSecret }), T0 + 3 * SEC).access_token).toMatch(/^t3w_/);
  });

  it("refuses two authentication methods at once and a header that names another client", () => {
    const { client, clientSecret } = manual();
    const s = manualSignIn(client.id);
    expect(oauthError(() => server.token(codeParams(client.id, s, { client_secret: clientSecret }), T0 + 3 * SEC, { authorization: basic(client.id, clientSecret) })).code).toBe("invalid_request");
    expect(oauthError(() => server.token(codeParams("t3m_other", s), T0 + 3 * SEC, { authorization: basic(client.id, clientSecret) })).code).toBe("invalid_request");
  });

  it("a public DCR client may not send a secret, and a secret of one client opens no other", () => {
    const pub = signIn();
    expect(oauthError(() => exchange(pub, T0 + 3 * SEC, { client_secret: "anything" })).code).toBe("invalid_client");
    expect(oauthError(() => server.token({ grant_type: "authorization_code", code: pub.code, code_verifier: pub.verifier, redirect_uri: REDIRECT }, T0 + 3 * SEC, { authorization: basic(pub.clientId, "") })).code).toBe("invalid_client");
    const one = manual();
    const two = manual();
    const s = manualSignIn(two.client.id);
    expect(oauthError(() => server.token(codeParams(two.client.id, s, { client_secret: one.clientSecret }), T0 + 3 * SEC)).code).toBe("invalid_client");
    // The other client, with its own secret, cannot use this code either.
    expect(oauthError(() => server.token(codeParams(one.client.id, s, { client_secret: one.clientSecret }), T0 + 3 * SEC)).code).toBe("invalid_grant");
  });

  it("accepts only the redirect URIs typed for it, not the built-in list", () => {
    const { client } = manual();
    const ch = challengeFor(makeVerifier());
    expect(oauthError(() => server.startAuthorize(authorizeParams(client.id, ch, { redirect_uri: REDIRECT }), T0))).toMatchObject({ redirect: undefined });
    expect(oauthError(() => server.startAuthorize(authorizeParams(client.id, ch, { redirect_uri: `${TYPED}/` }), T0))).toMatchObject({ redirect: undefined });
    // And a DCR client cannot register the typed URI.
    expect(oauthError(() => server.register({ redirect_uris: [TYPED] }, T0)).code).toBe("invalid_redirect_uri");
  });

  it("still needs accept new connections and Allow at the PC", () => {
    const { client } = manual();
    state.acceptNew = false;
    expect(oauthError(() => server.startAuthorize(authorizeParams(client.id, challengeFor(makeVerifier()), { redirect_uri: TYPED }), T0)).status).toBe(403);
  });

  it("revocation of its tokens needs its secret", () => {
    const { client, clientSecret } = manual();
    const s = manualSignIn(client.id);
    const t = server.token(codeParams(client.id, s, { client_secret: clientSecret }), T0 + 3 * SEC);
    expect(oauthError(() => server.revoke({ token: t.refresh_token }, T0 + MIN))).toMatchObject({ code: "invalid_client", status: 401 });
    expect(oauthError(() => server.revoke({ token: t.refresh_token, client_id: client.id }, T0 + MIN)).code).toBe("invalid_client");
    expect(oauthError(() => server.revoke({ token: t.refresh_token, client_id: client.id, client_secret: "t3s_wrong" }, T0 + MIN)).code).toBe("invalid_client");
    expect(store.grant(s.grant.id)?.revokedAt).toBeUndefined();
    server.revoke({ token: t.refresh_token }, T0 + MIN, { authorization: basic(client.id, clientSecret) });
    expect(store.grant(s.grant.id)?.revokedAt).toBe(T0 + MIN);
  });

  it("deleting the client revokes its connections at once; expiry never deletes it", () => {
    const { client, clientSecret } = manual();
    server.expire(T0 + 40 * DAY);
    expect(store.client(client.id)).toBeDefined();
    const s = manualSignIn(client.id);
    const t = server.token(codeParams(client.id, s, { client_secret: clientSecret }), T0 + 3 * SEC);
    expect(server.deleteClient(client.id, T0 + MIN)).toBe(true);
    expect(server.deleteClient(client.id, T0 + MIN)).toBe(false);
    expect(oauthError(() => server.check(t.access_token, RESOURCE, T0 + MIN)).status).toBe(401);
    expect(oauthError(() => server.token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: client.id, client_secret: clientSecret }, T0 + MIN)).code).toBe("invalid_client");
    expect(store.auditRows(5)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "revoked", grantId: s.grant.id })]));
  });

  it("with DCR off, registration answers 403 and clients made at the PC still work", () => {
    let dcr = false;
    const srv = new WebOAuthServer({ store, publicUrl: () => PUBLIC, acceptNew: () => true, dcrEnabled: () => dcr });
    expect(oauthError(() => srv.register({ redirect_uris: [REDIRECT] }, T0))).toMatchObject({ code: "access_denied", status: 403 });
    const { client, clientSecret } = srv.createClient({ redirectUris: [TYPED] }, T0);
    const verifier = makeVerifier();
    const st = srv.startAuthorize(authorizeParams(client.id, challengeFor(verifier), { redirect_uri: TYPED }), T0);
    srv.allow(st.requestId, {}, T0);
    const code = new URL((srv.authorizeStatus(st.requestId, T0) as { redirect: string }).redirect).searchParams.get("code")!;
    expect(srv.token(codeParams(client.id, { code, verifier }, { client_secret: clientSecret }), T0 + SEC).access_token).toMatch(/^t3w_/);
    dcr = true;
    expect(srv.register({ redirect_uris: [REDIRECT] }, T0).client_id).toMatch(/^t3c_/);
  });
});

describe("storage and audit", () => {
  it("the database holds no token, code or verifier in clear text", () => {
    const c = connect();
    const t2 = refresh(c.clientId, c.tokens.refresh_token, T0 + MIN);
    const dump = dumpWebTables();
    for (const secret of [c.tokens.access_token, c.tokens.refresh_token, t2.access_token, t2.refresh_token, c.code, c.verifier]) {
      expect(dump).not.toContain(secret);
      expect(dump).not.toContain(secret.slice(WEB_TOKEN_PREFIX.length));
    }
    expect(dump).not.toContain(WEB_TOKEN_PREFIX);
    const hash = createHash("sha256").update(t2.access_token).digest("hex");
    expect(dump).toContain(hash);
    // Each token row is a 64-character hex hash.
    const rows = db.prepare("SELECT token_sha256 FROM web_token").all() as { token_sha256: string }[];
    expect(rows.length).toBe(4);
    for (const r of rows) expect(r.token_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("counts today's calls and characters per connection from the audit", () => {
    const c = connect();
    store.audit({ kind: "tools/call", grantId: c.grant.id, grantName: c.grant.name, tool: "knowledge__search", risk: "read", outcome: "ok", chars: 1_200, address: "160.79.104.10" }, T0 + MIN);
    store.audit({ kind: "tools/call", grantId: c.grant.id, outcome: "ok", chars: 300 }, T0 + 2 * MIN);
    store.audit({ kind: "tools/list", grantId: c.grant.id, outcome: "ok", chars: 5_000 }, T0 + 2 * MIN);
    expect(server.grants(T0 + 3 * MIN)[0]).toMatchObject({ callsToday: 2, charsToday: 1_500 });
    expect(store.auditRows(1)[0]).toMatchObject({ kind: "tools/list", grantId: c.grant.id });
  });

  it(`keeps the last ${WEB_AUDIT_MAX_ROWS} audit rows`, () => {
    for (let i = 0; i < WEB_AUDIT_MAX_ROWS + 5; i++) store.audit({ kind: "tools/list", outcome: "ok", address: "x" }, T0 + i);
    expect(db.prepare("SELECT COUNT(*) AS n FROM web_audit").get()).toMatchObject({ n: WEB_AUDIT_MAX_ROWS });
  });

  it("keeps grants, clients and token hashes across a reopen of the database (codes and requests do not)", () => {
    const c = connect();
    const server2 = new WebOAuthServer({ store: new WebGrantStore(db), publicUrl: () => PUBLIC, acceptNew: () => true });
    expect(server2.check(c.tokens.access_token, RESOURCE, T0 + MIN).grantId).toBe(c.grant.id);
    expect(server2.pendingRequests(T0)).toEqual([]);
  });
});

describe("the Gemini preset: Google's redirect relay until the first Allow (W13)", () => {
  // [ASSUMPTION] Made-up paths under Google's relay; Gemini's real one is not published.
  const RELAY = "https://oauth-redirect.googleusercontent.com/r/t3lab-test-project";
  const OTHER = "https://oauth-redirect.googleusercontent.com/r/someone-else";

  const start = (clientId: string, redirect_uri: string | undefined, verifier = makeVerifier()) =>
    server.startAuthorize(authorizeParams(clientId, challengeFor(verifier), { redirect_uri }), T0);

  it("needs no typed redirect URI and stores Google's patterns; typed URIs are still checked", () => {
    const { client, clientSecret } = server.createClient({ name: "Gemini", redirectUris: [], preset: "gemini" }, T0);
    expect(client.redirectUris).toEqual([...WEB_GEMINI_REDIRECT_PATTERNS]);
    expect(clientSecret).toMatch(/^t3s_/);
    const typed = server.createClient({ redirectUris: ["https://example.com/cb"], preset: "gemini" }, T0);
    expect(typed.client.redirectUris).toEqual(["https://example.com/cb"]);
    expect(oauthError(() => server.createClient({ redirectUris: ["http://example.com/cb"], preset: "gemini" }, T0)).code).toBe("invalid_redirect_uri");
    // A pattern cannot be typed.
    expect(oauthError(() => server.createClient({ redirectUris: [WEB_GEMINI_REDIRECT_PATTERNS[0]] }, T0)).code).toBe("invalid_redirect_uri");
  });

  it("accepts a URI under the relay, refuses others without redirecting, and needs redirect_uri", () => {
    const { client } = server.createClient({ redirectUris: [], preset: "gemini" }, T0);
    expect(start(client.id, RELAY).redirectHost).toBe("oauth-redirect.googleusercontent.com");
    expect(start(client.id, "https://oauth-redirect-sandbox.googleusercontent.com/a/x/y").redirectHost).toBe("oauth-redirect-sandbox.googleusercontent.com");
    for (const bad of [
      REDIRECT,
      "https://oauth-redirect.googleusercontent.com/x/abc",
      "https://oauth-redirect.googleusercontent.com/r/",
      "https://oauth-redirect.googleusercontent.com/r/*",
      "https://oauth-redirect.googleusercontent.com/r/a/../b",
      "https://oauth-redirect.googleusercontent.com/r/abc?x=1",
      "https://oauth-redirect.googleusercontent.com/r/abc#x",
      "https://oauth-redirect.googleusercontent.com/r/a%2Fb",
      "https://oauth-redirect.googleusercontent.com:8443/r/abc",
      "https://u@oauth-redirect.googleusercontent.com/r/abc",
      "http://oauth-redirect.googleusercontent.com/r/abc",
      "https://evil.googleusercontent.com/r/abc",
      "https://oauth-redirect.googleusercontent.com.evil.com/r/abc",
    ]) {
      expect(oauthError(() => start(client.id, bad)), bad).toMatchObject({ code: "invalid_request", redirect: undefined });
    }
    expect(oauthError(() => start(client.id, undefined)).code).toBe("invalid_request");
  });

  it("a DCR client and a client with typed URIs never get the relay", () => {
    expect(oauthError(() => server.register({ redirect_uris: [RELAY] }, T0)).code).toBe("invalid_redirect_uri");
    const typed = server.createClient({ redirectUris: ["https://example.com/cb"] }, T0);
    expect(oauthError(() => start(typed.client.id, RELAY)).code).toBe("invalid_request");
  });

  it("the first Allow locks the client to that exact URI; the code flow works with the secret", () => {
    const { client, clientSecret } = server.createClient({ name: "Gemini", redirectUris: [], preset: "gemini" }, T0);
    const verifier = makeVerifier();
    const st = start(client.id, RELAY, verifier);
    const other = start(client.id, OTHER);
    server.allow(st.requestId, { name: "Gemini" }, T0 + SEC);
    expect(store.client(client.id)?.redirectUris).toEqual([RELAY]);
    // The other sign-in waited with another path: refused, and its page just ends (no redirect).
    expect(oauthError(() => server.allow(other.requestId, {}, T0 + SEC)).code).toBe("invalid_request");
    expect(server.authorizeStatus(other.requestId, T0 + SEC)).toEqual({ status: "expired" });
    expect(oauthError(() => start(client.id, OTHER)).code).toBe("invalid_request");
    expect(start(client.id, RELAY).requestId).toBeTruthy();
    const done = server.authorizeStatus(st.requestId, T0 + 2 * SEC) as { status: "done"; redirect: string };
    const url = new URL(done.redirect);
    expect(`${url.origin}${url.pathname}`).toBe(RELAY);
    const t = server.token(
      { grant_type: "authorization_code", code: url.searchParams.get("code")!, client_id: client.id, client_secret: clientSecret, code_verifier: verifier, redirect_uri: RELAY, resource: RESOURCE },
      T0 + 3 * SEC,
    );
    expect(server.check(t.access_token, RESOURCE, T0 + 4 * SEC).clientId).toBe(client.id);
  });
});
