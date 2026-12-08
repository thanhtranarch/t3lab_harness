/**
 * OAuth Client ID Metadata Documents for the web connector (roadmap/l-chatgpt-tunnel-cimd.md L.4,
 * L.5): the client_id URL rules, the document checks, the cache and fetch cap, the address check
 * after DNS, the safe fetch (no redirect, size cap, timeout) and the OAuth server's CIMD sign-in
 * with RFC 9207 `iss`. Every fetch is a fake or goes to a loopback server: no network.
 */
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { challengeFor, makeVerifier } from "../src/aps/pkce.js";
import { openDatabase, type Db } from "../src/db/database.js";
import {
  CIMD_LIMITS,
  CimdError,
  CimdResolver,
  checkCimdUrl,
  checkedLookup,
  cimdCacheMs,
  isCimdClientId,
  isPublicAddress,
  safeCimdFetch,
  type CimdHttpResponse,
  type ResolvedAddress,
} from "../src/web/cimd.js";
import { WebGrantStore } from "../src/web/grants.js";
import { WEB_OAUTH, WebOAuthError, WebOAuthServer, metadata, type WebOAuthParams } from "../src/web/oauth.js";

const T0 = Date.UTC(2026, 11, 8, 9, 0, 0);
const MIN = 60_000;
const PUBLIC = "https://pc.example.ts.net";
const RESOURCE = `${PUBLIC}/mcp`;
const CLAUDE_ID = "https://claude.ai/oauth/mcp-client-metadata";
const CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const CHATGPT_ID = "https://chatgpt.com/oauth/client.json";
const CHATGPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";

const json = (body: unknown, headers: Record<string, string> = {}): CimdHttpResponse => ({ status: 200, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const claudeDoc = (extra: Record<string, unknown> = {}) => json({ client_id: CLAUDE_ID, client_name: "Claude", redirect_uris: [CLAUDE_REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...extra });
const chatgptDoc = (extra: Record<string, unknown> = {}) => json({ client_id: CHATGPT_ID, client_name: "ChatGPT", redirect_uris: [CHATGPT_REDIRECT], ...extra });

/** A fake fetch: answers per URL (404 otherwise) and records every URL asked. */
function fakeFetch(answers: Record<string, CimdHttpResponse | Error>) {
  const calls: string[] = [];
  const fetch = async (url: string): Promise<CimdHttpResponse> => {
    calls.push(url);
    const a = answers[url];
    if (a instanceof Error) throw a;
    return a ?? { status: 404, headers: {}, body: "" };
  };
  return { fetch, calls, answers };
}

async function cimdError(p: Promise<unknown>): Promise<CimdError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof CimdError) return err;
    throw err;
  }
  throw new Error("expected a CimdError");
}

// ---------- The client_id URL ----------

describe("CIMD: the client_id URL", () => {
  it("accepts https URLs with a path on claude.ai and chatgpt.com", () => {
    expect(checkCimdUrl(CLAUDE_ID)).toBe("claude.ai");
    expect(checkCimdUrl(CHATGPT_ID)).toBe("chatgpt.com");
    expect(checkCimdUrl("https://chatgpt.com/oauth/abc123/client.json")).toBe("chatgpt.com");
    expect(isCimdClientId(CLAUDE_ID)).toBe(true);
    expect(isCimdClientId("t3c_abc")).toBe(false);
    expect(isCimdClientId("http://claude.ai/x")).toBe(false);
  });

  it.each([
    ["http://claude.ai/client", "https"],
    ["https://evil.example.com/client.json", "does not accept clients from evil.example.com"],
    ["https://api.claude.ai/client", "does not accept clients from api.claude.ai"],
    ["https://claude.ai.evil.com/client", "does not accept clients"],
    ["https://user:pw@claude.ai/client", "user name or password"],
    ["https://claude.ai/client#frag", "fragment"],
    ["https://claude.ai/client?x=1", "query"],
    ["https://claude.ai:8443/client", "default https port"],
    ["https://claude.ai/", "path"],
    ["https://claude.ai", "path"],
    ["https://Claude.ai/client", "canonical"],
    ["https://claude.ai/a/../client", "canonical"],
    ["https://claude.ai:443/client", "canonical"],
    [`https://claude.ai/${"a".repeat(CIMD_LIMITS.maxUrlChars)}`, "too long"],
    ["not a url", "valid URL"],
  ])("refuses %s", (url, why) => {
    expect(() => checkCimdUrl(url)).toThrow(why);
  });
});

// ---------- The resolver: document checks ----------

describe("CIMD: the document", () => {
  it("a good Claude-style and ChatGPT-style document pass", async () => {
    const f = fakeFetch({ [CLAUDE_ID]: claudeDoc(), [CHATGPT_ID]: chatgptDoc() });
    const r = new CimdResolver({ fetch: f.fetch });
    expect(await r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0)).toEqual({ clientId: CLAUDE_ID, host: "claude.ai", name: "Claude", redirectUris: [CLAUDE_REDIRECT] });
    expect(await r.resolve(CHATGPT_ID, CHATGPT_REDIRECT, T0)).toMatchObject({ host: "chatgpt.com", name: "ChatGPT" });
  });

  it("a host off the allowlist is refused without any fetch", async () => {
    const f = fakeFetch({});
    const r = new CimdResolver({ fetch: f.fetch });
    expect((await cimdError(r.resolve("https://evil.example.com/c.json", "https://evil.example.com/cb", T0))).message).toContain("does not accept");
    expect((await cimdError(r.resolve("https://10.0.0.1/c.json", "https://10.0.0.1/cb", T0))).message).toContain("does not accept");
    expect(f.calls).toEqual([]);
  });

  it.each<[string, CimdHttpResponse, string]>([
    ["a redirect answer", { status: 302, headers: { location: "https://claude.ai/other" }, body: "" }, "redirects are not followed"],
    ["a 301", { status: 301, headers: { location: "http://127.0.0.1/" }, body: "" }, "redirects are not followed"],
    ["a 404", { status: 404, headers: {}, body: "" }, "HTTP 404"],
    ["a 6 KB body", json({ client_id: CLAUDE_ID, redirect_uris: [CLAUDE_REDIRECT], pad: "x".repeat(6 * 1024) }), "too large"],
    ["a body that is not JSON", { status: 200, headers: {}, body: "<html>" }, "not JSON"],
    ["a JSON array", json([CLAUDE_ID]), "not a JSON object"],
    ["another client_id", claudeDoc({ client_id: "https://claude.ai/oauth/other" }), "does not match its URL"],
    ["a client_id with a trailing slash", claudeDoc({ client_id: `${CLAUDE_ID}/` }), "does not match its URL"],
    ["a client_id that differs in case", claudeDoc({ client_id: CLAUDE_ID.replace("claude", "Claude") }), "does not match its URL"],
    ["a client_secret", claudeDoc({ client_secret: "s3cret" }), "client secret"],
    ["a shared-secret auth method", claudeDoc({ token_endpoint_auth_method: "client_secret_basic" }), "shared-secret"],
    ["client_secret_jwt", claudeDoc({ token_endpoint_auth_method: "client_secret_jwt" }), "shared-secret"],
    ["no authorization_code grant", claudeDoc({ grant_types: ["client_credentials"] }), "authorization_code"],
    ["no code response type", claudeDoc({ response_types: ["token"] }), '"code"'],
    ["no redirect_uris", claudeDoc({ redirect_uris: [] }), "no valid redirect_uris"],
    ["redirect_uris not strings", claudeDoc({ redirect_uris: [1] }), "no valid redirect_uris"],
  ])("refuses %s", async (_name, answer, why) => {
    const r = new CimdResolver({ fetch: fakeFetch({ [CLAUDE_ID]: answer }).fetch });
    expect((await cimdError(r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0))).message).toContain(why);
  });

  it("the redirect_uri must be listed exactly, and be https on the client's own host", async () => {
    const r = new CimdResolver({
      fetch: fakeFetch({ [CLAUDE_ID]: claudeDoc({ redirect_uris: [CLAUDE_REDIRECT, "https://evil.example.com/cb", "http://claude.ai/cb", "https://claude.ai:8443/cb"] }) }).fetch,
    });
    expect((await r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0)).redirectUris).toHaveLength(4);
    for (const [uri, why] of [
      [`${CLAUDE_REDIRECT}/`, "not listed"],
      [CLAUDE_REDIRECT.toUpperCase(), "not listed"],
      [`${CLAUDE_REDIRECT}?x=1`, "not listed"],
      ["https://claude.ai/other", "not listed"],
      ["https://evil.example.com/cb", "client's own host"],
      ["http://claude.ai/cb", "client's own host"],
      ["https://claude.ai:8443/cb", "client's own host"],
    ] as const) {
      expect((await cimdError(r.resolve(CLAUDE_ID, uri, T0))).message, uri).toContain(why);
    }
  });

  it("a fetch that fails becomes a plain CimdError (no inner detail)", async () => {
    const r = new CimdResolver({ fetch: fakeFetch({ [CLAUDE_ID]: new Error("ECONNRESET 10.1.2.3") }).fetch });
    const e = await cimdError(r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0));
    expect(e.message).toBe("The client's metadata document could not be fetched.");
  });
});

// ---------- The resolver: cache and fetch cap ----------

describe("CIMD: cache and fetch cap", () => {
  it("a cache hit needs no second fetch; the redirect URI is still checked on a hit", async () => {
    const f = fakeFetch({ [CLAUDE_ID]: claudeDoc() });
    const r = new CimdResolver({ fetch: f.fetch });
    await r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0);
    await r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0 + MIN);
    expect(f.calls).toHaveLength(1);
    await expect(r.resolve(CLAUDE_ID, "https://claude.ai/other", T0 + MIN)).rejects.toThrow("not listed");
    expect(f.calls).toHaveLength(1);
  });

  it("keeps a document for max-age, clamped to 1 minute .. 1 hour; 10 minutes without a header", async () => {
    expect(cimdCacheMs(undefined)).toBe(CIMD_LIMITS.defaultCacheMs);
    expect(cimdCacheMs("max-age=300")).toBe(300_000);
    expect(cimdCacheMs("public, max-age=5")).toBe(CIMD_LIMITS.minCacheMs);
    expect(cimdCacheMs("max-age=86400")).toBe(CIMD_LIMITS.maxCacheMs);
    expect(cimdCacheMs("no-store")).toBe(CIMD_LIMITS.minCacheMs);
    const f = fakeFetch({ [CLAUDE_ID]: claudeDoc({}) });
    f.answers[CLAUDE_ID] = { ...claudeDoc(), headers: { "cache-control": "max-age=120" } };
    const r = new CimdResolver({ fetch: f.fetch });
    await r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0);
    await r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0 + 119_000);
    expect(f.calls).toHaveLength(1);
    await r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0 + 120_000);
    expect(f.calls).toHaveLength(2);
  });

  it("an error is never cached: the next request fetches again", async () => {
    const f = fakeFetch({ [CLAUDE_ID]: { status: 500, headers: {}, body: "" } });
    const r = new CimdResolver({ fetch: f.fetch });
    await expect(r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0)).rejects.toThrow("HTTP 500");
    f.answers[CLAUDE_ID] = claudeDoc();
    await expect(r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0 + 1)).resolves.toMatchObject({ host: "claude.ai" });
    expect(f.calls).toHaveLength(2);
  });

  it("requests for the same URL at the same time share one fetch", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const r = new CimdResolver({
      fetch: async () => {
        n++;
        await gate;
        return claudeDoc();
      },
    });
    const all = Promise.all([r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0), r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0), r.resolve(CLAUDE_ID, CLAUDE_REDIRECT, T0)]);
    release();
    expect(await all).toHaveLength(3);
    expect(n).toBe(1);
  });

  it("network fetches are capped per minute, from all callers (the F.6.2 anonymous limit)", async () => {
    expect(CIMD_LIMITS.fetchesPerMinute).toBe(30);
    const f = fakeFetch({});
    const r = new CimdResolver({ fetch: f.fetch, fetchesPerMinute: 3 });
    const ids = [1, 2, 3, 4].map((i) => `https://chatgpt.com/oauth/cb${i}/client.json`);
    for (const id of ids.slice(0, 3)) await expect(r.resolve(id, CHATGPT_REDIRECT, T0)).rejects.toThrow("HTTP 404");
    await expect(r.resolve(ids[3]!, CHATGPT_REDIRECT, T0 + 1_000)).rejects.toThrow("Too many");
    expect(f.calls).toHaveLength(3);
    await expect(r.resolve(ids[3]!, CHATGPT_REDIRECT, T0 + MIN + 1)).rejects.toThrow("HTTP 404");
    expect(f.calls).toHaveLength(4);
  });
});

// ---------- Address check ----------

describe("CIMD: the address check after DNS", () => {
  it.each([
    "127.0.0.1", "127.1.2.3", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "192.0.0.8", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.9", "224.0.0.1", "255.255.255.255",
    "::", "::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "2001:db8::1", "64:ff9b::a00:1", "2002:a00:1::1", "2001::1",
    "not-an-ip", "",
  ])("%s is not public", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(["8.8.8.8", "1.1.1.1", "160.79.104.10", "172.15.0.1", "172.32.0.1", "2606:4700:4700::1111", "2a00:1450:4001::1"])("%s is public", (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });

  const run = (resolve: (h: string) => Promise<ResolvedAddress[]>, options: object) =>
    new Promise<{ err: NodeJS.ErrnoException | null; address: unknown; family?: number }>((done) =>
      checkedLookup(resolve)("claude.ai", options as never, ((err: NodeJS.ErrnoException | null, address: unknown, family?: number) => done({ err, address, family })) as never),
    );

  it("refuses the name when any of its addresses is not public", async () => {
    const r = await run(async () => [{ address: "160.79.104.10", family: 4 }, { address: "10.0.0.5", family: 4 }], {});
    expect(r.err).toBeInstanceOf(CimdError);
    expect(r.err!.code).toBe("EADDRNOTPUBLIC");
  });

  it("gives the socket the checked address (one, or all with all: true); a DNS error passes through", async () => {
    const addrs = [{ address: "160.79.104.10", family: 4 }, { address: "2606:4700::1", family: 6 }];
    expect(await run(async () => addrs, {})).toEqual({ err: null, address: "160.79.104.10", family: 4 });
    expect((await run(async () => addrs, { all: true })).address).toEqual(addrs);
    expect(await run(async () => addrs, { family: 6 })).toMatchObject({ err: null, address: "2606:4700::1", family: 6 });
    expect((await run(async () => [], {})).err!.code).toBe("ENOTFOUND");
    expect((await run(async () => Promise.reject(Object.assign(new Error("nope"), { code: "ENOTFOUND" })), {})).err!.code).toBe("ENOTFOUND");
  });
});

// ---------- The safe fetch ----------

describe("CIMD: the safe fetch", () => {
  let server: Server | undefined;
  let hits: { host?: string; path?: string }[];
  let handler: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void;

  beforeEach(async () => {
    hits = [];
    handler = (_req, res) => res.end("{}");
    server = createServer((req, res) => {
      hits.push({ host: req.headers.host, path: req.url });
      handler(req, res);
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  });
  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise<void>((r) => server!.close(() => r()));
  });

  const port = () => (server!.address() as AddressInfo).port;
  /** A fetch to the loopback test server: plain HTTP, "claude.ai" resolved to 127.0.0.1, loopback allowed. */
  const loopFetch = (o: { maxBytes?: number; timeoutMs?: number } = {}) =>
    safeCimdFetch({ request: httpRequest, port: port(), resolve: async () => [{ address: "127.0.0.1", family: 4 }], allowAddress: () => true, ...o });

  it("only https: an http URL is refused before DNS", async () => {
    let resolved = 0;
    const f = safeCimdFetch({ resolve: async () => (resolved++, [{ address: "160.79.104.10", family: 4 }]) });
    expect((await cimdError(f("http://claude.ai/client"))).message).toContain("https");
    expect(resolved).toBe(0);
  });

  it("the real https request refuses a name that resolves to loopback or a private address, before connecting", async () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254"]) {
      const f = safeCimdFetch({ resolve: async () => [{ address, family: 4 }], timeoutMs: 2_000 });
      expect((await cimdError(f(CLAUDE_ID))).message, address).toContain("not public");
    }
    // Same through the injected request: the loopback server never sees the request.
    const f = safeCimdFetch({ request: httpRequest, port: port(), resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
    expect((await cimdError(f(CLAUDE_ID))).message).toContain("not public");
    expect(hits).toEqual([]);
  });

  it("connects to the checked address with the client's host name and path, and returns the body", async () => {
    handler = (_req, res) => res.writeHead(200, { "content-type": "application/json", "cache-control": "max-age=60" }).end('{"client_id":"x"}');
    const r = await loopFetch()(CLAUDE_ID);
    expect(r).toMatchObject({ status: 200, body: '{"client_id":"x"}' });
    expect(r.headers["cache-control"]).toBe("max-age=60");
    expect(hits).toEqual([{ host: `claude.ai:${port()}`, path: "/oauth/mcp-client-metadata" }]);
  });

  it("never follows a redirect", async () => {
    handler = (_req, res) => res.writeHead(302, { location: "/elsewhere" }).end();
    const r = await loopFetch()(CLAUDE_ID);
    expect(r.status).toBe(302);
    expect(hits).toHaveLength(1);
  });

  it("refuses a body over the cap, by Content-Length and while streaming", async () => {
    handler = (_req, res) => res.writeHead(200, { "content-length": String(6 * 1024) }).end("x".repeat(6 * 1024));
    expect((await cimdError(loopFetch()(CLAUDE_ID))).message).toContain("too large");
    handler = (_req, res) => {
      res.writeHead(200, { "transfer-encoding": "chunked" });
      for (let i = 0; i < 6; i++) res.write("x".repeat(1024));
      res.end();
    };
    expect((await cimdError(loopFetch()(CLAUDE_ID))).message).toContain("too large");
    handler = (_req, res) => res.end("x".repeat(CIMD_LIMITS.maxBytes));
    expect((await loopFetch()(CLAUDE_ID)).body).toHaveLength(CIMD_LIMITS.maxBytes);
  });

  it("gives up after the timeout", async () => {
    handler = () => {
      /* never answers */
    };
    expect((await cimdError(loopFetch({ timeoutMs: 100 })(CLAUDE_ID))).message).toContain("in time");
  });
});

// ---------- The OAuth server ----------

describe("CIMD in the OAuth server", () => {
  let db: Db;
  let store: WebGrantStore;
  let server: WebOAuthServer;
  let f: ReturnType<typeof fakeFetch>;
  let state: { acceptNew: boolean };

  beforeEach(() => {
    db = openDatabase(":memory:");
    store = new WebGrantStore(db);
    state = { acceptNew: true };
    f = fakeFetch({ [CLAUDE_ID]: claudeDoc(), [CHATGPT_ID]: chatgptDoc() });
    server = new WebOAuthServer({ store, publicUrl: () => PUBLIC, acceptNew: () => state.acceptNew, cimd: new CimdResolver({ fetch: f.fetch }) });
  });
  afterEach(() => db.close());

  const params = (clientId: string, redirect: string | undefined, challenge: string, extra: Record<string, string> = {}): WebOAuthParams => ({
    response_type: "code",
    client_id: clientId,
    ...(redirect !== undefined ? { redirect_uri: redirect } : {}),
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st-1",
    resource: RESOURCE,
    scope: "offline_access",
    ...extra,
  });

  async function oauthError(p: Promise<unknown>): Promise<WebOAuthError> {
    try {
      await p;
    } catch (err) {
      if (err instanceof WebOAuthError) return err;
      throw err;
    }
    throw new Error("expected a WebOAuthError");
  }

  it("the metadata advertises CIMD and RFC 9207 iss, public clients (none) and S256", () => {
    const as = metadata(PUBLIC).authorizationServer;
    expect(as.client_id_metadata_document_supported).toBe(true);
    expect(as.authorization_response_iss_parameter_supported).toBe(true);
    expect(as.token_endpoint_auth_methods_supported).toContain("none");
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    // Also without DCR.
    expect(metadata(PUBLIC, { dcr: false }).authorizationServer.client_id_metadata_document_supported).toBe(true);
  });

  it.each([
    ["Claude", CLAUDE_ID, CLAUDE_REDIRECT, "claude.ai"],
    ["ChatGPT", CHATGPT_ID, CHATGPT_REDIRECT, "chatgpt.com"],
  ])("a %s-style client: sign-in, Allow, code with exact iss, token, refresh", async (name, id, redirect, host) => {
    const verifier = makeVerifier();
    const start = await server.authorize(params(id, redirect, challengeFor(verifier)), T0);
    expect(start).toMatchObject({ clientName: name, clientHost: host, redirectHost: host });
    expect(server.pendingRequests(T0)[0]).toMatchObject({ clientName: name, clientHost: host });
    expect(store.client(id)).toBeUndefined(); // written only at Allow
    server.allow(start.requestId, {}, T0 + 1_000);
    expect(store.client(id)).toMatchObject({ kind: "cimd", name, redirectUris: [redirect] });
    expect(store.clientCount("dcr")).toBe(0);
    const st = server.authorizeStatus(start.requestId, T0 + 2_000);
    if (st.status !== "done") throw new Error("not done");
    const back = new URL(st.redirect);
    expect(back.origin + back.pathname).toBe(redirect);
    expect(back.searchParams.get("iss")).toBe(PUBLIC);
    expect(back.searchParams.get("state")).toBe("st-1");
    const tokens = server.token({ grant_type: "authorization_code", client_id: id, code: back.searchParams.get("code")!, code_verifier: verifier, redirect_uri: redirect, resource: RESOURCE }, T0 + 3_000);
    expect(server.check(tokens.access_token, RESOURCE, T0 + 4_000).clientId).toBe(id);
    const again = server.token({ grant_type: "refresh_token", client_id: id, refresh_token: tokens.refresh_token, resource: RESOURCE }, T0 + 5_000);
    expect(again.refresh_token).not.toBe(tokens.refresh_token);
    // A CIMD client is public: a secret is refused.
    expect(() => server.token({ grant_type: "refresh_token", client_id: id, client_secret: "x", refresh_token: again.refresh_token }, T0 + 6_000)).toThrow("public");
  });

  it("Deny sends access_denied back with the exact iss", async () => {
    const start = await server.authorize(params(CHATGPT_ID, CHATGPT_REDIRECT, challengeFor(makeVerifier())), T0);
    server.deny(start.requestId, T0);
    const st = server.authorizeStatus(start.requestId, T0);
    if (st.status !== "done") throw new Error("not done");
    const back = new URL(st.redirect);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("iss")).toBe(PUBLIC);
  });

  it("an error after the document is checked goes back to the website with iss", async () => {
    const e = await oauthError(server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, "short", {}), T0));
    const back = new URL(e.redirect!);
    expect(back.origin + back.pathname).toBe(CLAUDE_REDIRECT);
    expect(back.searchParams.get("error")).toBe("invalid_request");
    expect(back.searchParams.get("iss")).toBe(PUBLIC);
    expect(back.searchParams.get("state")).toBe("st-1");
  });

  it("a refused document or an unlisted redirect_uri: invalid_client 400, never a redirect", async () => {
    f.answers[CLAUDE_ID] = claudeDoc({ client_id: "https://claude.ai/x" });
    let e = await oauthError(server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0));
    expect(e).toMatchObject({ code: "invalid_client", status: 400 });
    expect(e.redirect).toBeUndefined();
    e = await oauthError(server.authorize(params(CHATGPT_ID, "https://chatgpt.com/connector/oauth/abc", challengeFor(makeVerifier())), T0));
    expect(e).toMatchObject({ code: "invalid_client" });
    expect(e.message).toContain("not listed");
    expect(e.redirect).toBeUndefined();
    expect(server.pendingRequests(T0)).toEqual([]);
  });

  it("a missing redirect_uri is refused before any fetch", async () => {
    const e = await oauthError(server.authorize(params(CLAUDE_ID, undefined, challengeFor(makeVerifier())), T0));
    expect(e).toMatchObject({ code: "invalid_request" });
    expect(f.calls).toEqual([]);
  });

  it("'accept new connections' off: refused before any fetch", async () => {
    state.acceptNew = false;
    const e = await oauthError(server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0));
    expect(e).toMatchObject({ code: "access_denied", status: 403 });
    expect(f.calls).toEqual([]);
  });

  it("too many waiting sign-ins: 429 before any fetch", async () => {
    for (let i = 0; i < WEB_OAUTH.maxPending; i++) await server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0);
    expect(f.calls).toHaveLength(1); // then the cache
    f.calls.length = 0;
    const e = await oauthError(server.authorize(params(CHATGPT_ID, CHATGPT_REDIRECT, challengeFor(makeVerifier())), T0));
    expect(e.status).toBe(429);
    expect(f.calls).toEqual([]);
  });

  it("startAuthorize never takes a CIMD id from a stored row: the document is always checked", async () => {
    const start = await server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0);
    server.allow(start.requestId, {}, T0);
    expect(store.client(CLAUDE_ID)).toBeDefined();
    expect(() => server.startAuthorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0)).toThrow("metadata document");
  });

  it("a second Allow for the same CIMD client keeps its first connection and refreshes the stored document", async () => {
    const a = await server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0);
    const g1 = server.allow(a.requestId, {}, T0);
    f.answers[CLAUDE_ID] = claudeDoc({ client_name: "Claude 2", redirect_uris: [CLAUDE_REDIRECT, "https://claude.ai/cb2"] });
    server.cimd.clear();
    const b = await server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0 + 1);
    server.allow(b.requestId, {}, T0 + 1);
    expect(store.client(CLAUDE_ID)).toMatchObject({ name: "Claude 2", redirectUris: [CLAUDE_REDIRECT, "https://claude.ai/cb2"] });
    expect(store.grant(g1.id)?.revokedAt).toBeUndefined();
    expect(store.grants()).toHaveLength(2);
  });

  it("a CIMD client does not count toward the DCR client limit; DCR still works", async () => {
    const a = await server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0);
    server.allow(a.requestId, {}, T0);
    for (let i = 0; i < WEB_OAUTH.maxClients; i++) server.register({ redirect_uris: [CLAUDE_REDIRECT] }, T0 + i);
    expect(store.clientCount("dcr")).toBe(WEB_OAUTH.maxClients);
    expect(store.client(CLAUDE_ID)).toBeDefined();
    // Making room for a 21st DCR client deletes a DCR client, never the CIMD one.
    server.register({ redirect_uris: [CLAUDE_REDIRECT] }, T0 + 1_000);
    expect(store.client(CLAUDE_ID)).toBeDefined();
    expect(store.clientCount("dcr")).toBe(WEB_OAUTH.maxClients);
  });

  it("an unused CIMD client is cleaned up like a DCR client", async () => {
    const a = await server.authorize(params(CLAUDE_ID, CLAUDE_REDIRECT, challengeFor(makeVerifier())), T0);
    server.allow(a.requestId, {}, T0);
    // The website never exchanged the code: the connection and then the client go.
    server.expire(T0 + 11 * MIN);
    server.expire(T0 + 22 * MIN);
    expect(store.client(CLAUDE_ID)).toBeUndefined();
  });
});
