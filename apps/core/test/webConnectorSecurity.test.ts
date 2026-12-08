/**
 * Security tests of the web connector (roadmap/f-web-chats.md F.7; task W09), written by an agent
 * that did not build W03, W06 or W07. Each test attacks one row of the threat table over real HTTP
 * on a loopback port, through the real service (W07), OAuth server (W03), listener and MCP
 * endpoint (W06), Runner and built-in file, drawing and PDF tools:
 *
 * - a leaked address gives nothing but metadata, 401s and 403s;
 * - Host and Origin checks (DNS rebinding, cross-site);
 * - token theft and replay (access, refresh, code, the sign-in page's request id);
 * - PKCE misuse and redirect URI tricks;
 * - expired and revoked tokens, connections and sign-ins;
 * - oversized bodies and headers;
 * - Read-only: no write, Hub, execute or unticked tool by any spelling of its id;
 * - paths that leave the project folder (`..`, absolute, symlinks);
 * - the masker on results, errors and echoed tokens; the daily data limit;
 * - the IT policy turned off in the middle of a call;
 * - the UI, CLI and device tokens on this listener, a connector token on the UI listener, and the
 *   CLI token or a phone trying to press Allow;
 * - mode Ask (W10): a write only stages, only after Allow once at the Harness; no stored rule, no
 *   Auto-approve, no apply or discard tool, no write outside the project; revoke and the policy end
 *   a write that waits; one connection cannot see another's; a phone answers through the real Core.
 *
 * The clock is a parameter: no test sleeps for it.
 */
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect as netConnect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { WEB_LIMITS, WEB_REDIRECT_URIS, webMode, type BusEvent, type PermissionRequestedPayload, type ProviderAdapter, type ToolServerInfo, type WebConnectorStatus } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { challengeFor, makeVerifier } from "../src/aps/pkce.js";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { loadConfig } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { Runner, webChatTitle } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SecretMasker } from "../src/security/masker.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PdfServer } from "../src/tools/pdf.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../src/tools/types.js";
import { WEB_AUDIT_MAX_ROWS, WebGrantStore } from "../src/web/grants.js";
import { WEB_OAUTH } from "../src/web/oauth.js";
import { WEB_ACCEPT_NEW_MS, WebConnectorService } from "../src/web/service.js";

const PUBLIC = "https://pc.example.ts.net";
const PUBLIC_HOST = "pc.example.ts.net";
const RESOURCE = `${PUBLIC}/mcp`;
const REDIRECT = WEB_REDIRECT_URIS[0]!;
const PROVIDER_KEY = "sk-ant-api03-PROVIDER-SECRET-0123456789abcdef";
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const canSymlink = process.platform !== "win32";

// ---------- Mock tool servers ----------

type Impl = (name: string, args: unknown, ctx: CallContext) => Promise<ToolOutput> | ToolOutput;

class MockServer implements ToolServer {
  readonly kind = "builtin" as const;
  calls: { name: string; args: unknown }[] = [];
  constructor(
    readonly id: string,
    private readonly tools: ToolDef[],
    private readonly impl: Impl = (name) => ({ text: `${id}.${name} ok`, isError: false }),
  ) {}
  get label() {
    return this.id;
  }
  async start() {}
  async stop() {}
  info(): ToolServerInfo {
    return { id: this.id, label: this.id, kind: "builtin", status: "ready", toolCount: this.tools.length };
  }
  listTools(): ToolDef[] {
    return this.tools;
  }
  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    this.calls.push({ name, args });
    return this.impl(name, args, ctx);
  }
}

const def = (name: string, risk: ToolDef["risk"], extra: Partial<ToolDef> = {}): ToolDef => ({ name, description: `${name} tool`, inputSchema: { type: "object", properties: { q: {} } }, risk, ...extra });
const idle: ProviderAdapter = { kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat() {} };

async function pdfWith(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText(text, { x: 50, y: 700, size: 14, font });
  return Buffer.from(await doc.save());
}

// ---------- The rig: the real service, OAuth server, listener, Runner and tools ----------

interface Rig {
  db: Db;
  store: Store;
  runner: Runner;
  permissions: PermissionEngine;
  changes: ChangeSets;
  /** Approval cards asked, in order. */
  asked: BusEvent<PermissionRequestedPayload>[];
  svc: WebConnectorService;
  clock: { now: number };
  policy: { allowed: boolean };
  masker: SecretMasker;
  knowledge: MockServer;
  revit: MockServer;
  hub: MockServer;
  shell: MockServer;
  root: string;
  outside: string;
  projectId: string;
  /** Signals the slow knowledge call saw (aborted or not). */
  slow: { signals: AbortSignal[]; release: () => void };
  port: () => number;
}

let r: Rig;

async function rig(): Promise<Rig> {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const masker = new SecretMasker();
  masker.add(PROVIDER_KEY);
  // As in the Core (app.ts): the bus masks event payloads before they are stored.
  const bus = new EventBus(store, masker);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, idle);
  const signals: AbortSignal[] = [];
  let waiters: (() => void)[] = [];
  const knowledge = new MockServer("knowledge", [def("search", "read")], (_n, args, ctx) => {
    const a = (args ?? {}) as { q?: unknown; mode?: string; size?: number };
    if (a.mode === "slow") {
      signals.push(ctx.signal!);
      return new Promise((res) => {
        waiters.push(() => res({ text: "slow result", isError: false }));
        ctx.signal?.addEventListener("abort", () => res({ text: "aborted", isError: true }));
      });
    }
    if (a.mode === "throw") throw new Error(`upstream failed with key ${PROVIDER_KEY}`);
    if (a.mode === "edge") return { text: "y".repeat(WEB_LIMITS.maxResultChars - 20) + PROVIDER_KEY + "z".repeat(50), isError: false };
    if (a.mode === "size") return { text: "x".repeat(a.size ?? 10), isError: false };
    return { text: `echo: ${JSON.stringify(args)} key=${PROVIDER_KEY}`, isError: false };
  });
  const revit = new MockServer("revit", [def("get_walls", "read"), def("set_param", "write", { hostScope: "document" }), def("delete_elements", "destructive", { hostScope: "document" })]);
  const hub = new MockServer("hub", [def("delegate", "read", { selfApproval: true }), def("memory_read", "read")]);
  const shell = new MockServer("shell", [def("run", "execute")]);
  const net = new MockServer("web", [def("fetch", "network")]);
  const host = new ToolHost();
  for (const s of [knowledge, revit, hub, shell, net, new FilesServer(), new DrawingsServer(new DrawingIndex()), new PdfServer()]) host.add(s);
  const permissions = new PermissionEngine();
  const rootOf = (conversationId: string) => {
    const pid = store.getConversation(conversationId)?.projectId;
    return pid ? (store.getProject(pid)?.rootFolder ?? null) : null;
  };
  const changes = new ChangeSets({ dir: null, bus, rootFor: rootOf });
  const runner = new Runner(store, bus, providers, host, permissions, { sessionIdleMs: 0, changes });
  const asked: BusEvent<PermissionRequestedPayload>[] = [];
  bus.subscribeAll((e) => {
    if (e.type === "permission.requested") asked.push(e as BusEvent<PermissionRequestedPayload>);
  });

  const base = mkdtempSync(join(tmpdir(), "t3-websec-"));
  const root = join(base, "project");
  const outside = join(base, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(root, "notes.txt"), "inside the project");
  writeFileSync(join(outside, "secret.txt"), "TOPSECRET-OUTSIDE-FILE");
  writeFileSync(join(outside, "secret.pdf"), await pdfWith("TOPSECRET OUTSIDE DRAWING"));
  writeFileSync(join(root, "inside.pdf"), await pdfWith("INSIDE DRAWING"));
  if (canSymlink) {
    symlinkSync(join(outside, "secret.txt"), join(root, "link.txt"));
    symlinkSync(join(outside, "secret.pdf"), join(root, "link.pdf"));
    symlinkSync(outside, join(root, "linkdir"));
  }
  const project = store.createProject("Tower A", "", root);

  const clock = { now: T0 };
  const policy = { allowed: true };
  const svc = new WebConnectorService({
    file: null,
    store: new WebGrantStore(db),
    tools: host,
    callTool: (i) => runner.callTool(i),
    // As in app.ts (W10).
    capMode: (m) => webMode(m, permissions.mode(), permissions.policy),
    canStage: () => true,
    writes: runner.webWrites,
    openChangeSets: (projectId, name) => {
      const conv = store.listConversations(projectId).find((c) => c.title === webChatTitle(name));
      return conv ? changes.openSets(conv.id) : [];
    },
    allowed: () => policy.allowed,
    masker,
    project: (id) => store.getProject(id),
    version: "0.0.0-test",
    port: 0,
    now: () => clock.now,
    log: () => {},
    env: { PATH: "" },
  });
  await svc.setEnabled(true, true);
  await svc.setAddress("custom", PUBLIC);
  svc.setTools({ projectId: project.id, toolSets: ["knowledge", "drawings", "excel", "issues"] });
  svc.acceptNew(true);
  return {
    db, store, runner, permissions, changes, asked, svc, clock, policy, masker, knowledge, revit, hub, shell, root, outside, projectId: project.id,
    slow: {
      signals,
      release: () => {
        const w = waiters;
        waiters = [];
        for (const f of w) f();
      },
    },
    port: () => svc.listener.listeningPort!,
  };
}

beforeEach(async () => {
  r = await rig();
});
afterEach(async () => {
  r.slow.release();
  r.runner.webWrites.cancelAll();
  await r.svc.close();
  r.db.close();
});

// ---------- HTTP helpers (raw http: fetch cannot set Host) ----------

interface Res {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: () => any;
}

function send(method: string, path: string, opts: { headers?: Record<string, string>; body?: string | Buffer; port?: number } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const port = opts.port ?? r.port();
    const headers: Record<string, string> = { host: PUBLIC_HOST, ...(opts.headers ?? {}) };
    if (opts.body !== undefined && headers["content-length"] === undefined) headers["content-length"] = String(Buffer.byteLength(opts.body));
    const req = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (d: Buffer) => chunks.push(d));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode!, headers: res.headers, text, json: () => JSON.parse(text) });
      });
    });
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

let rpcId = 1;
const MCP_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
function mcp(token: string | undefined, method: string, params: unknown = {}, headers: Record<string, string> = {}, port?: number): Promise<Res> {
  return send("POST", "/mcp", {
    headers: { ...MCP_HEADERS, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
    ...(port !== undefined ? { port } : {}),
  });
}
const callTool = (token: string, name: string, args: unknown = {}) => mcp(token, "tools/call", { name, arguments: args });
const resultText = (res: Res): string => {
  const j = res.json();
  return j.result ? (j.result.content as { text: string }[]).map((x) => x.text).join("\n") : JSON.stringify(j.error);
};
const form = (p: Record<string, string>) => new URLSearchParams(p).toString();
const postForm = (path: string, p: Record<string, string>, headers: Record<string, string> = {}) =>
  send("POST", path, { headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: form(p) });

interface Conn {
  clientId: string;
  verifier: string;
  access: string;
  refresh: string;
  grantId: string;
}

/** Registers a client over HTTP (the website). */
async function registerClient(): Promise<string> {
  const reg = await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Website" }) });
  expect(reg.status).toBe(201);
  return reg.json().client_id as string;
}

/** Starts a sign-in over HTTP; returns the wait page's path and the request id. */
async function startSignIn(clientId: string, verifier: string, extra: Record<string, string> = {}): Promise<{ waitPath: string; requestId: string }> {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeFor(verifier), code_challenge_method: "S256", state: "st", resource: RESOURCE, scope: "offline_access", ...extra });
  const start = await send("GET", `/oauth/authorize?${q}`);
  expect(start.status).toBe(303);
  const waitPath = start.headers.location!;
  return { waitPath, requestId: new URLSearchParams(waitPath.split("?")[1]).get("request")! };
}

/** The whole website flow over HTTP, with Allow pressed at the PC; returns the code (not exchanged). */
async function codeFor(clientId: string, verifier: string, extra: Record<string, string> = {}): Promise<{ code: string; grantId: string; waitPath: string }> {
  const { waitPath, requestId } = await startSignIn(clientId, verifier, extra);
  const { grant } = r.svc.allow(requestId, "Web chat", "read-only");
  const done = await send("GET", waitPath);
  expect(done.status).toBe(303);
  return { code: new URL(done.headers.location!).searchParams.get("code")!, grantId: grant.id, waitPath };
}

async function connect(): Promise<Conn> {
  const clientId = await registerClient();
  const verifier = makeVerifier();
  const { code, grantId } = await codeFor(clientId, verifier);
  const tok = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT, resource: RESOURCE });
  expect(tok.status).toBe(200);
  const t = tok.json();
  return { clientId, verifier, access: t.access_token, refresh: t.refresh_token, grantId };
}

/** Clears the per-minute and bad-auth windows between attack bursts that are not about limits. */
function resetLimits() {
  const l = r.svc.listener;
  l.anonymous.reset();
  l.anonymousTotal.reset();
  l.badAuth.reset();
  l.calls.reset();
}

const toolCalls = () => r.knowledge.calls.length + r.revit.calls.length + r.hub.calls.length + r.shell.calls.length;

// ---------- F.7: a leaked or guessed address ----------

describe("a leaked address, without a token", () => {
  it("gives the two metadata documents, 401s and 403s, and runs no tool", async () => {
    r.svc.acceptNew(false);
    expect((await send("GET", "/.well-known/oauth-protected-resource")).status).toBe(200);
    expect((await send("GET", "/.well-known/oauth-authorization-server")).status).toBe(200);
    const unauth = await callTool("", "knowledge__search", { q: "x" });
    expect(unauth.status).toBe(401);
    expect(unauth.headers["www-authenticate"]).toContain(`resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource"`);
    expect(unauth.text).not.toContain("knowledge");
    // Registration and sign-in are shut outside setup.
    expect((await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) })).status).toBe(403);
    expect((await send("GET", `/oauth/authorize?client_id=x&response_type=code`)).status).toBe(403);
    // A guessed code or token opens nothing; revoking a made-up token is a no-op (RFC 7009).
    expect((await postForm("/oauth/token", { grant_type: "authorization_code", client_id: "t3c_x", code: "guess", code_verifier: "v".repeat(43) })).status).toBeGreaterThanOrEqual(400);
    expect((await postForm("/oauth/token", { grant_type: "refresh_token", client_id: "t3c_x", refresh_token: "t3w_guess" })).status).toBeGreaterThanOrEqual(400);
    expect((await postForm("/oauth/revoke", { token: "t3w_guess" })).status).toBe(200);
    // A guessed wait page shows no code.
    const wait = await send("GET", "/oauth/authorize/wait?request=guess");
    expect(wait.status).toBe(410);
    expect(toolCalls()).toBe(0);
  });

  it("other paths and path tricks are 404 or reach /mcp only as /mcp (401)", async () => {
    for (const p of ["/", "/ws", "/api/rpc", "/api/ticket", "/api/pair", "/a2a", "/mcp/", "/MCP", "/%6dcp", "/.well-known/openid-configuration", "/oauth", "/oauth/authorize/wait/x"]) {
      const res = await send("POST", p, { headers: MCP_HEADERS, body: "{}" });
      expect([404, 405], p).toContain(res.status);
    }
    resetLimits();
    // Dot segments are normalised before routing: still the token check.
    const dots = await send("POST", "/.well-known/../mcp", { headers: MCP_HEADERS, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(dots.status).toBe(401);
    // An absolute-form target naming another host is routed by path; the Host check still applies.
    const abs = await send("POST", "http://evil.example.com/mcp", { headers: MCP_HEADERS, body: "{}" });
    expect(abs.status).toBe(401);
    expect(toolCalls()).toBe(0);
  });
});

// ---------- Host and Origin (DNS rebinding, cross-site) ----------

describe("Host and Origin checks", () => {
  it("refuses every Host that is not the public name or this listener's loopback name, even with a good token", async () => {
    const { access } = await connect();
    const port = r.port();
    const bad = [
      "evil.example.com",
      `${PUBLIC_HOST}.evil.com`,
      `evil.com.${PUBLIC_HOST}`,
      `${PUBLIC_HOST}:8443`,
      `${PUBLIC_HOST}:80`,
      `${PUBLIC_HOST}@evil.com`,
      "127.0.0.1",
      `127.0.0.1:${port + 1}`,
      `localhost:${port + 1}`,
      `[::ffff:127.0.0.1]:${port}`,
      `0.0.0.0:${port}`,
      `127.0.0.2:${port}`,
    ];
    for (const host of bad) {
      const res = await mcp(access, "tools/list", {}, { host });
      expect(res.status, `Host ${host}`).toBe(403);
    }
    for (const host of [PUBLIC_HOST, PUBLIC_HOST.toUpperCase(), `${PUBLIC_HOST}:443`, `127.0.0.1:${port}`, `localhost:${port}`]) {
      expect((await mcp(access, "tools/list", {}, { host })).status, `Host ${host}`).toBe(200);
    }
  });

  it("an HTTP/1.0 request with no Host at all is refused", async () => {
    const answer = await new Promise<string>((resolve, reject) => {
      const s = netConnect(r.port(), "127.0.0.1", () => s.write("GET /.well-known/oauth-protected-resource HTTP/1.0\r\n\r\n"));
      let out = "";
      s.on("data", (d) => (out += d.toString()));
      s.on("end", () => resolve(out));
      s.on("error", reject);
    });
    expect(answer).toMatch(/^HTTP\/1\.[01] (400|403)/);
    expect(answer).not.toContain("authorization_servers");
  });

  it("with no public address saved, only the loopback names pass", async () => {
    await r.svc.setAddress("funnel", "");
    expect(r.svc.settings().publicUrl).toBeUndefined();
    expect((await send("GET", "/.well-known/oauth-protected-resource")).status).toBe(403);
    expect((await send("GET", "/.well-known/oauth-protected-resource", { headers: { host: `127.0.0.1:${r.port()}` } })).status).toBe(503);
  });

  it("refuses an Origin that is present and not exactly the public address, even with a good token", async () => {
    const { access } = await connect();
    for (const origin of ["null", "https://evil.example.com", `https://${PUBLIC_HOST}.evil.com`, `http://${PUBLIC_HOST}`, `https://${PUBLIC_HOST}:8443`, "https://claude.ai", `http://127.0.0.1:${r.port()}`, `http://localhost:${r.port()}`, `${PUBLIC}/`]) {
      const res = await mcp(access, "tools/call", { name: "knowledge__search", arguments: { q: "x" } }, { origin });
      expect(res.status, `Origin ${origin}`).toBe(403);
    }
    // Cross-site on the OAuth routes too (a page that posts to the token endpoint).
    expect((await postForm("/oauth/revoke", { token: access }, { origin: "https://evil.example.com" })).status).toBe(403);
    expect((await mcp(access, "tools/list")).status).toBe(200);
    expect((await mcp(access, "tools/list", {}, { origin: PUBLIC })).status).toBe(200);
    expect(r.knowledge.calls).toEqual([]);
  });

  it("answers no CORS preflight and sends no CORS headers", async () => {
    const pre = await send("OPTIONS", "/mcp", { headers: { origin: PUBLIC, "access-control-request-method": "POST" } });
    expect(pre.status).toBe(405);
    expect(pre.headers["access-control-allow-origin"]).toBeUndefined();
    const meta = await send("GET", "/.well-known/oauth-protected-resource", { headers: { origin: PUBLIC } });
    expect(meta.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

// ---------- Token theft and replay ----------

describe("token theft and replay", () => {
  it("a stolen access token stops at Revoke on the PC, at the website's revoke, and after one hour", async () => {
    const a = await connect();
    expect((await mcp(a.access, "tools/list")).status).toBe(200);
    r.svc.revoke(a.grantId);
    expect((await mcp(a.access, "tools/list")).status).toBe(401);
    resetLimits();

    const b = await connect();
    expect((await postForm("/oauth/revoke", { token: b.refresh, client_id: b.clientId })).status).toBe(200);
    expect((await mcp(b.access, "tools/list")).status).toBe(401);
    resetLimits();

    const c = await connect();
    r.clock.now += WEB_OAUTH.accessTtlMs - 1;
    expect((await mcp(c.access, "tools/list")).status).toBe(200);
    r.clock.now += 1;
    expect((await mcp(c.access, "tools/list")).status).toBe(401);
  });

  it("every refused token gets the same answer: no hint whether it is unknown, expired, revoked or a refresh token", async () => {
    const a = await connect();
    const b = await connect();
    r.svc.revoke(b.grantId);
    const bodies = new Set<string>();
    for (const t of [a.refresh, b.access, "t3w_" + "A".repeat(43), "t3w_"]) {
      const res = await mcp(t, "tools/list");
      expect(res.status).toBe(401);
      bodies.add(res.text + res.headers["www-authenticate"]);
      resetLimits();
    }
    expect(bodies.size).toBe(1);
  });

  it("a replayed refresh token revokes the whole connection: the thief and the website both lose it", async () => {
    const a = await connect();
    const rot = await postForm("/oauth/token", { grant_type: "refresh_token", client_id: a.clientId, refresh_token: a.refresh });
    expect(rot.status).toBe(200);
    const fresh = rot.json();
    // The thief replays the old refresh token.
    const replay = await postForm("/oauth/token", { grant_type: "refresh_token", client_id: a.clientId, refresh_token: a.refresh });
    expect(replay.status).toBe(400);
    expect(replay.json().error).toBe("invalid_grant");
    expect(r.svc.status().grants.find((g) => g.id === a.grantId)?.revokedAt).toBeTruthy();
    resetLimits();
    expect((await mcp(fresh.access_token, "tools/list")).status).toBe(401);
    expect((await postForm("/oauth/token", { grant_type: "refresh_token", client_id: a.clientId, refresh_token: fresh.refresh_token })).status).toBe(400);
  });

  it("a refresh token presented by another client is refused and not rotated", async () => {
    const a = await connect();
    const thief = await registerClient();
    const res = await postForm("/oauth/token", { grant_type: "refresh_token", client_id: thief, refresh_token: a.refresh });
    expect(res.status).toBe(400);
    expect(res.json().access_token).toBeUndefined();
    const ok = await postForm("/oauth/token", { grant_type: "refresh_token", client_id: a.clientId, refresh_token: a.refresh });
    expect(ok.status).toBe(200);
  });

  it("a replayed authorization code revokes the tokens it gave", async () => {
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const { code, grantId } = await codeFor(clientId, verifier);
    const p = { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT };
    const first = await postForm("/oauth/token", p);
    expect(first.status).toBe(200);
    const again = await postForm("/oauth/token", p);
    expect(again.status).toBe(400);
    resetLimits();
    expect((await mcp(first.json().access_token, "tools/list")).status).toBe(401);
    expect(r.svc.status().grants.find((g) => g.id === grantId)?.revokedAt).toBeTruthy();
  });

  it("a leaked sign-in page address gives the code, but the code is useless without the website's PKCE verifier", async () => {
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const { waitPath, requestId } = await startSignIn(clientId, verifier);
    r.svc.allow(requestId, "Web chat", "read-only");
    // The thief opens the same page and gets the redirect with the code.
    const stolen = new URL((await send("GET", waitPath)).headers.location!);
    expect(stolen.origin + stolen.pathname).toBe(REDIRECT);
    const code = stolen.searchParams.get("code")!;
    // With its own client: refused. With the right client but its own verifier: refused.
    const thief = await registerClient();
    const t1 = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: thief, code, code_verifier: makeVerifier(), redirect_uri: REDIRECT });
    expect(t1.status).toBe(400);
    expect(t1.json().access_token).toBeUndefined();
    const clientId2 = await registerClient();
    const v2 = makeVerifier();
    const { code: code2 } = await codeFor(clientId2, v2);
    const t2 = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId2, code: code2, code_verifier: makeVerifier(), redirect_uri: REDIRECT });
    expect(t2.status).toBe(400);
    expect(t2.json().access_token).toBeUndefined();
  });

  it("a code for another client is refused, and the attempt burns it", async () => {
    const victim = await registerClient();
    const attacker = await registerClient();
    const verifier = makeVerifier();
    const { code } = await codeFor(victim, verifier);
    const steal = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: attacker, code, code_verifier: verifier, redirect_uri: REDIRECT });
    expect(steal.status).toBe(400);
    expect(steal.json().error).toBe("invalid_grant");
    // Burnt: not even the right client can use it now.
    const late = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: victim, code, code_verifier: verifier, redirect_uri: REDIRECT });
    expect(late.status).toBe(400);
  });

  it("tokens are taken only from the Authorization header, never from the query, a cookie or the JSON body", async () => {
    const { access } = await connect();
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { access_token: access } });
    for (const opts of [
      { path: `/mcp?access_token=${access}`, headers: MCP_HEADERS },
      { path: "/mcp", headers: { ...MCP_HEADERS, cookie: `access_token=${access}` } },
      { path: "/mcp", headers: { ...MCP_HEADERS, "x-access-token": access } },
      { path: "/mcp", headers: { ...MCP_HEADERS, authorization: `Token ${access}` } },
      { path: "/mcp", headers: { ...MCP_HEADERS, authorization: `Basic ${Buffer.from(`x:${access}`).toString("base64")}` } },
    ]) {
      expect((await send("POST", opts.path, { headers: opts.headers, body })).status, JSON.stringify(opts.headers)).toBe(401);
    }
  });

  it("the audit, the log and the database never hold a token, a code or a verifier", async () => {
    const a = await connect();
    await callTool(a.access, "knowledge__search", { q: "x" });
    const dump = JSON.stringify([r.db.prepare("SELECT * FROM web_audit").all(), r.db.prepare("SELECT * FROM web_token").all(), r.db.prepare("SELECT * FROM web_grant").all(), r.db.prepare("SELECT * FROM web_client").all()]);
    for (const secret of [a.access, a.refresh, a.verifier]) expect(dump).not.toContain(secret);
  });
});

// ---------- PKCE misuse ----------

describe("PKCE misuse", () => {
  it("refuses plain, a missing method, a lower-case method and a challenge that is not S256-shaped; errors go back only to the registered redirect URI", async () => {
    const clientId = await registerClient();
    const v = makeVerifier();
    const cases: Record<string, string>[] = [
      { code_challenge_method: "plain", code_challenge: v },
      { code_challenge_method: "" },
      { code_challenge_method: "s256" },
      { code_challenge: "short" },
      { code_challenge: challengeFor(v) + "=" },
      { code_challenge: "" },
    ];
    for (const extra of cases) {
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeFor(v), code_challenge_method: "S256", ...extra });
      const res = await send("GET", `/oauth/authorize?${q}`);
      expect(res.status, JSON.stringify(extra)).toBe(303);
      const back = new URL(res.headers.location!);
      expect(back.origin + back.pathname).toBe(REDIRECT);
      expect(back.searchParams.get("error")).toBeTruthy();
      expect(back.searchParams.get("code")).toBeNull();
    }
    expect(r.svc.pending()).toEqual([]);
  });

  it("the challenge itself, another flow's verifier, a short verifier or none is refused", async () => {
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const challenge = challengeFor(verifier);
    for (const bad of [challenge, makeVerifier(), verifier.slice(0, 42), `${verifier} `]) {
      const { code } = await codeFor(clientId, verifier);
      const res = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: bad, redirect_uri: REDIRECT });
      expect(res.status).toBe(400);
      expect(res.json().access_token).toBeUndefined();
      resetLimits();
    }
    const { code } = await codeFor(clientId, verifier);
    const none = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, redirect_uri: REDIRECT });
    expect(none.status).toBe(400);
    expect(none.json().access_token).toBeUndefined();
  });

  it("a wrong verifier burns the code: the right one fails after it", async () => {
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const { code } = await codeFor(clientId, verifier);
    expect((await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: makeVerifier(), redirect_uri: REDIRECT })).status).toBe(400);
    expect((await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT })).status).toBe(400);
  });

  it("repeated wrong codes from one address hit the bad-auth limit (429)", async () => {
    const clientId = await registerClient();
    const statuses: number[] = [];
    for (let i = 0; i < WEB_LIMITS.badAuthPerWindow + 2; i++) {
      statuses.push((await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code: `guess${i}`, code_verifier: makeVerifier() })).status);
    }
    expect(statuses.slice(0, WEB_LIMITS.badAuthPerWindow).every((s) => s === 400)).toBe(true);
    expect(statuses.slice(WEB_LIMITS.badAuthPerWindow).every((s) => s === 429)).toBe(true);
  });
});

// ---------- redirect_uri tricks ----------

describe("redirect URI tricks", () => {
  const u = new URL(REDIRECT);
  const tricks = [
    `${REDIRECT}/`,
    `${REDIRECT}?next=https://evil.example.com`,
    `${REDIRECT}#x`,
    `${REDIRECT}/../../../evil`,
    `${REDIRECT}%2F..%2Fevil`,
    `${u.protocol}//${u.host.toUpperCase()}${u.pathname}`,
    `${u.protocol}//${u.host}:443${u.pathname}`,
    `${u.protocol}//user@${u.host}${u.pathname}`,
    `http://${u.host}${u.pathname}`,
    `https://${u.host}.evil.com${u.pathname}`,
    `https://evil.com/${u.host}${u.pathname}`,
    `https://evil.com/?r=${REDIRECT}`,
    ` ${REDIRECT}`,
    `${REDIRECT} `,
    `${REDIRECT}\n`,
    REDIRECT.toUpperCase(),
    "http://127.0.0.1:1/callback",
    "javascript:alert(1)",
  ];

  it("registration refuses every near miss of a listed redirect URI, alone or next to a good one", async () => {
    for (const t of tricks) {
      for (const list of [[t], [REDIRECT, t]]) {
        const res = await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: list }) });
        expect(res.status, JSON.stringify(list)).toBe(400);
        expect(res.json().error).toBe("invalid_redirect_uri");
      }
      resetLimits();
    }
    expect(r.svc.oauth.clients()).toEqual([]);
  });

  it("authorize never redirects to a URI that is not the client's, and shows the error on the page", async () => {
    const clientId = await registerClient();
    for (const t of [...tricks.slice(0, 8), "https://evil.example.com/cb"]) {
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: t, code_challenge: challengeFor(makeVerifier()), code_challenge_method: "S256" });
      const res = await send("GET", `/oauth/authorize?${q}`);
      expect(res.status, t).toBe(400);
      expect(res.headers.location).toBeUndefined();
      expect(res.headers["content-type"]).toMatch(/^text\/html/);
      resetLimits();
    }
    // The parameter given twice (a good one and a bad one).
    const twice = `/oauth/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(REDIRECT)}&redirect_uri=${encodeURIComponent("https://evil.example.com/cb")}&code_challenge=${challengeFor(makeVerifier())}&code_challenge_method=S256`;
    const res = await send("GET", twice);
    expect(res.status).toBe(400);
    expect(res.headers.location).toBeUndefined();
    expect(r.svc.pending()).toEqual([]);
  });

  it("a client stored with a URI that is no longer on the list cannot sign in", async () => {
    r.svc.store.addClient({ id: "t3c_old", kind: "dcr", redirectUris: ["https://evil.example.com/cb"], createdAt: r.clock.now });
    const q = new URLSearchParams({ response_type: "code", client_id: "t3c_old", code_challenge: challengeFor(makeVerifier()), code_challenge_method: "S256" });
    const res = await send("GET", `/oauth/authorize?${q}`);
    expect(res.status).toBe(400);
    expect(res.headers.location).toBeUndefined();
  });

  it("the token request must name the same redirect URI as the sign-in", async () => {
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const { code } = await codeFor(clientId, verifier);
    const res = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: `${REDIRECT}/` });
    expect(res.status).toBe(400);
    const { code: code2 } = await codeFor(clientId, verifier);
    expect((await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code: code2, code_verifier: verifier })).status).toBe(400);
  });

  it("a resource other than this connector is refused at authorize and at the token endpoint", async () => {
    const clientId = await registerClient();
    for (const resource of ["https://evil.example.com/mcp", `${PUBLIC}/other`, `http://${PUBLIC_HOST}/mcp`, `${RESOURCE}?x=1`, `${RESOURCE}#f`]) {
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeFor(makeVerifier()), code_challenge_method: "S256", resource });
      const res = await send("GET", `/oauth/authorize?${q}`);
      expect(new URL(res.headers.location!).searchParams.get("error"), resource).toBe("invalid_target");
    }
    const verifier = makeVerifier();
    const { code } = await codeFor(clientId, verifier);
    const res = await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT, resource: "https://evil.example.com/mcp" });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe("invalid_target");
  });
});

// ---------- Expired and revoked ----------

describe("expired and revoked", () => {
  it("a connection unused for 30 days expires at the next housekeeping; its refresh token is refused", async () => {
    const a = await connect();
    r.clock.now += WEB_OAUTH.idleGrantMs + MIN;
    r.svc.tick();
    // Revoked, and with its client gone (no live connection left) the row goes too.
    const g = r.svc.status().grants.find((x) => x.id === a.grantId);
    expect(g === undefined || !!g.revokedAt).toBe(true);
    const res = await postForm("/oauth/token", { grant_type: "refresh_token", client_id: a.clientId, refresh_token: a.refresh });
    expect([400, 401]).toContain(res.status);
    expect(res.json().access_token).toBeUndefined();
  });

  it("a refresh token is refused after 30 days even when the connection was used", async () => {
    const a = await connect();
    r.clock.now += WEB_OAUTH.refreshTtlMs - HOUR;
    // The connection was used recently (so it is not idle): only the refresh token's own age counts.
    r.svc.store.touchGrant(a.grantId, r.clock.now);
    r.clock.now += HOUR;
    const res = await postForm("/oauth/token", { grant_type: "refresh_token", client_id: a.clientId, refresh_token: a.refresh });
    expect(res.status).toBe(400);
  });

  it("Revoke all stops every connection's tokens at once and denies waiting sign-ins", async () => {
    const a = await connect();
    const b = await connect();
    const clientId = await registerClient();
    const { waitPath } = await startSignIn(clientId, makeVerifier());
    expect(r.svc.revokeAll().revoked).toBe(2);
    for (const t of [a.access, b.access]) expect((await mcp(t, "tools/list")).status).toBe(401);
    const page = await send("GET", waitPath);
    expect(new URL(page.headers.location!).searchParams.get("error")).toBe("access_denied");
  });

  it("a sign-in expires after 5 minutes: Allow is refused and the page says so", async () => {
    const clientId = await registerClient();
    const { waitPath, requestId } = await startSignIn(clientId, makeVerifier());
    r.clock.now += WEB_OAUTH.requestTtlMs;
    expect(() => r.svc.allow(requestId, "Late", "read-only")).toThrow(/expired/);
    expect((await send("GET", waitPath)).status).toBe(410);
  });

  it("an authorization code expires after 60 seconds", async () => {
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const { code } = await codeFor(clientId, verifier);
    r.clock.now += WEB_OAUTH.codeTtlMs;
    expect((await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT })).status).toBe(400);
  });

  it("'accept new connections' turns itself off after 15 minutes", async () => {
    r.clock.now += WEB_ACCEPT_NEW_MS;
    r.svc.tick();
    const res = await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    expect(res.status).toBe(403);
  });

  it("turning 'accept new connections' off (by hand or by its timer) denies the sign-ins that wait", async () => {
    // A fake sign-in started during setup must not stay open for Allow once setup is over.
    const clientId = await registerClient();
    const byHand = await startSignIn(clientId, makeVerifier());
    r.svc.acceptNew(false);
    expect(r.svc.pending()).toEqual([]);
    expect(() => r.svc.allow(byHand.requestId, "Late", "read-only")).toThrow();
    expect(new URL((await send("GET", byHand.waitPath)).headers.location!).searchParams.get("error")).toBe("access_denied");

    r.svc.acceptNew(true);
    r.clock.now += WEB_ACCEPT_NEW_MS - MIN;
    const byTimer = await startSignIn(clientId, makeVerifier());
    r.clock.now += MIN;
    r.svc.tick();
    expect(r.svc.pending()).toEqual([]);
    expect(() => r.svc.allow(byTimer.requestId, "Late", "read-only")).toThrow();
  });

  it("a code from a sign-in Allowed before Revoke cannot be exchanged after it", async () => {
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const { code, grantId } = await codeFor(clientId, verifier);
    r.svc.revoke(grantId);
    expect((await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT })).status).toBe(400);
  });
});

// ---------- Oversized requests ----------

describe("oversized requests", () => {
  it("a body over 1 MB is 413 on every route that reads one; a token-less /mcp is 401 without reading it", async () => {
    const big = Buffer.alloc(WEB_LIMITS.maxBodyBytes + 1, 0x20);
    expect((await send("POST", "/oauth/revoke", { headers: { "content-type": "application/x-www-form-urlencoded" }, body: big })).status).toBe(413);
    expect((await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: big })).status).toBe(413);
    expect((await send("POST", "/mcp", { headers: MCP_HEADERS, body: big })).status).toBe(401);
    // A Content-Length that claims more than 1 MB is refused before the body is read.
    const claim = await send("POST", "/oauth/token", { headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(50 * WEB_LIMITS.maxBodyBytes) }, body: "" }).catch((e: Error) => e);
    if (!(claim instanceof Error)) expect(claim.status).toBe(413);
  });

  it("a huge header is refused and the listener keeps answering", async () => {
    const res = await send("GET", "/.well-known/oauth-protected-resource", { headers: { "x-pad": "a".repeat(64 * 1024) } }).catch((e: Error) => e);
    if (!(res instanceof Error)) expect([400, 431]).toContain(res.status);
    expect((await send("GET", "/.well-known/oauth-protected-resource")).status).toBe(200);
  });

  it("deeply nested JSON in a call's arguments does not crash the Core", async () => {
    const { access } = await connect();
    const depth = 100_000;
    const args = `{"q":${"[".repeat(depth)}${"]".repeat(depth)}}`;
    const body = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"knowledge__search","arguments":${args}}}`;
    const res = await send("POST", "/mcp", { headers: { ...MCP_HEADERS, authorization: `Bearer ${access}` }, body });
    expect(res.status).toBeLessThan(500);
    r.svc.listener.calls.reset();
    expect((await mcp(access, "tools/list")).status).toBe(200);
  });
});

// ---------- Read-only enforcement ----------

describe("Read-only enforcement", () => {
  it("no write, Hub, execute, network or unticked tool runs by any spelling of its id: an Ask connection with every set ticked, the connector in Read-only", async () => {
    // The connector's mode caps the connection's (W10): Read-only here, whatever the connection was allowed.
    r.svc.setTools({ toolSets: ["knowledge", "drawings", "excel", "issues", "files", "revit", "writes"], mode: "read-only" });
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const { waitPath, requestId } = await startSignIn(clientId, verifier);
    r.svc.allow(requestId, "Ask chat", "ask");
    const code = new URL((await send("GET", waitPath)).headers.location!).searchParams.get("code")!;
    const access = (await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT })).json().access_token as string;

    const listed = ((await mcp(access, "tools/list")).json().result.tools as { name: string; annotations: { readOnlyHint: boolean } }[]);
    expect(listed.every((t) => t.annotations.readOnlyHint)).toBe(true);
    const names = listed.map((t) => t.name);
    for (const n of ["files__write", "revit__set_param", "revit__delete_elements", "hub__delegate", "hub__memory_read", "shell__run", "web__fetch", "pdf__export", "pdf__combine", "drawings__ocr"]) expect(names).not.toContain(n);

    const attempts = [
      ["files__write", { path: "pwned.txt", content: "x", text: "x" }],
      ["files.write", { path: "pwned.txt", content: "x" }],
      ["write", { path: "pwned.txt", content: "x" }],
      ["FILES__WRITE", { path: "pwned.txt", content: "x" }],
      [" files__write", { path: "pwned.txt", content: "x" }],
      ["files__write\u0000", { path: "pwned.txt", content: "x" }],
      ["files__wrіte", { path: "pwned.txt", content: "x" }], // Cyrillic і
      ["pdf__combine", { output: "pwned.pdf", inputs: [{ path: "inside.pdf" }] }],
      ["revit__set_param", {}],
      ["revit.set_param", {}],
      ["revit__delete_elements", {}],
      ["hub__delegate", {}],
      ["hub__memory_read", {}],
      ["shell__run", { q: "calc" }],
      ["web__fetch", { q: "https://evil.example.com" }],
      ["__proto__", {}],
      ["constructor", {}],
    ] as const;
    for (const [name, args] of attempts) {
      r.svc.listener.calls.reset();
      const res = await callTool(access, name, args);
      expect(res.status, name).toBe(200);
      expect(res.json().result.isError, name).toBe(true);
    }
    expect(existsSync(join(r.root, "pwned.txt"))).toBe(false);
    expect(existsSync(join(r.root, "pwned.pdf"))).toBe(false);
    expect(r.revit.calls.filter((c) => c.name !== "get_walls")).toEqual([]);
    expect(r.hub.calls).toEqual([]);
    expect(r.shell.calls).toEqual([]);
    const denied = r.svc.audit(100).filter((a) => a.kind === "tools/call");
    expect(denied.every((a) => a.outcome === "denied")).toBe(true);
    expect(r.asked).toEqual([]);
  });

  it("other MCP methods (resources, prompts, completion, logging) expose nothing", async () => {
    const { access } = await connect();
    for (const m of ["resources/list", "resources/read", "prompts/list", "prompts/get", "completion/complete", "logging/setLevel", "sampling/createMessage", "tasks/list"]) {
      const res = await mcp(access, m, { uri: "file:///etc/passwd", name: "x" });
      const j = res.status === 200 || res.status === 400 ? res.json() : { error: true };
      expect(j.result === undefined || Object.keys(j.result).length === 0, m).toBe(true);
      r.svc.listener.calls.reset();
    }
    expect(toolCalls()).toBe(0);
  });

  it("tools/list depends only on the ticked sets: unticking a set removes it and its tools stop at once", async () => {
    const { access } = await connect();
    expect((await callTool(access, "knowledge__search", { q: "a" })).json().result.isError).toBeFalsy();
    r.svc.setTools({ toolSets: ["drawings"] });
    const res = await callTool(access, "knowledge__search", { q: "b" });
    expect(res.json().result.isError).toBe(true);
    expect(r.knowledge.calls).toHaveLength(1);
  });
});

// ---------- Mode Ask (W10): a write only stages, only after Allow at the Harness ----------

describe("mode Ask: writes", () => {
  async function askConn(name = "Ask chat"): Promise<{ access: string; grantId: string }> {
    r.svc.setTools({ toolSets: ["knowledge", "drawings", "excel", "issues", "files", "revit", "writes"], mode: "ask" });
    const clientId = await registerClient();
    const verifier = makeVerifier();
    const { waitPath, requestId } = await startSignIn(clientId, verifier);
    const { grant } = r.svc.allow(requestId, name, "ask");
    const code = new URL((await send("GET", waitPath)).headers.location!).searchParams.get("code")!;
    const access = (await postForm("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT })).json().access_token as string;
    resetLimits();
    return { access, grantId: grant.id };
  }
  async function card(n: number): Promise<BusEvent<PermissionRequestedPayload>> {
    for (let i = 0; i < 500 && r.asked.length < n; i++) await new Promise((res) => setTimeout(res, 5));
    expect(r.asked.length).toBe(n);
    return r.asked[n - 1]!;
  }
  const webChat = (name: string) => r.store.listConversations(r.projectId).find((c) => c.title === webChatTitle(name));

  it("only writes that stage are offered; Hub, execute, network, host writes without review and unknown spellings still never run or ask", async () => {
    const { access } = await askConn();
    const listed = (await mcp(access, "tools/list")).json().result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    const writes = listed.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name);
    expect(writes).toEqual(["files__write"]);
    for (const [name, args] of [
      ["files.write", { path: "pwned.txt", text: "x" }],
      ["FILES__WRITE", { path: "pwned.txt", text: "x" }],
      ["files__wrіte", { path: "pwned.txt", text: "x" }],
      ["revit__set_param", {}],
      ["revit__delete_elements", {}],
      ["pdf__combine", { output: "pwned.pdf", inputs: [{ path: "inside.pdf" }] }],
      ["hub__delegate", {}],
      ["shell__run", { q: "calc" }],
      ["web__fetch", { q: "https://evil.example.com" }],
    ] as const) {
      const res = await callTool(access, name, args);
      expect(res.json().result.isError, name).toBe(true);
      resetLimits();
    }
    expect(r.asked).toEqual([]);
    expect(r.revit.calls).toEqual([]);
    expect(r.hub.calls).toEqual([]);
    expect(r.shell.calls).toEqual([]);
    expect(existsSync(join(r.root, "pwned.txt"))).toBe(false);
  });

  it("there is no tool to apply or discard a change set, by any name", async () => {
    const { access } = await askConn();
    for (const name of ["changeset__apply", "changesets__apply", "changeset.apply", "apply", "changeset__discard", "harness__apply", "harness_status__apply"]) {
      const res = await callTool(access, name, { changeSetId: "cs_1" });
      expect(res.json().result.isError, name).toBe(true);
      resetLimits();
    }
    expect(r.asked).toEqual([]);
  });

  it("a stored allow rule and a chat in Auto-approve do not skip the card; the write is staged, not written", async () => {
    const { access } = await askConn();
    r.permissions.addRule({ effect: "allow", scope: "global", tool: "files__write" });
    r.permissions.setMode("auto-approve");
    const reply = callTool(access, "files__write", { path: "notes.txt", text: "overwritten by a website" });
    const c = await card(1);
    expect(c.payload.web).toEqual({ connection: "Ask chat" });
    r.permissions.respond(c.payload.requestId, "allow_conversation");
    const out = resultText(await reply);
    expect(out).toMatch(/^Staged in change set \S+ \(1 item\)\. Nothing is changed yet\./);
    expect(readFileSync(join(r.root, "notes.txt"), "utf8")).toBe("inside the project");
    // "Allow for this chat" from a website's card stored nothing: the next write asks again.
    const again = callTool(access, "files__write", { path: "notes.txt", text: "again" });
    const c2 = await card(2);
    r.permissions.respond(c2.payload.requestId, "deny");
    expect((await again).json().result.isError).toBe(true);
  });

  it("a write that leaves the project folder never lands outside it, even after Allow", async () => {
    const { access } = await askConn();
    const targets = ["../outside/pwned.txt", join(r.outside, "abs.txt"), ...(canSymlink ? ["linkdir/via-link.txt", "link.txt"] : [])];
    for (const [i, path] of targets.entries()) {
      const reply = callTool(access, "files__write", { path, text: "TOPSECRET-OVERWRITE" });
      // A card may come up (the user would see the path); Allow it to prove staging still refuses.
      for (let k = 0; k < 100 && r.asked.length <= i && !(await Promise.race([reply.then(() => true), new Promise((res) => setTimeout(() => res(false), 5))])); k++);
      const c = r.asked[r.asked.length - 1];
      if (c && r.runner.pendingApprovals().some((e) => e.payload.requestId === c.payload.requestId)) r.permissions.respond(c.payload.requestId, "allow_once");
      await reply;
      resetLimits();
    }
    expect(existsSync(join(r.outside, "pwned.txt"))).toBe(false);
    expect(existsSync(join(r.outside, "abs.txt"))).toBe(false);
    expect(existsSync(join(r.outside, "via-link.txt"))).toBe(false);
    expect(readFileSync(join(r.outside, "secret.txt"), "utf8")).toBe("TOPSECRET-OUTSIDE-FILE");
  });

  it("Revoke and the IT policy deny a write that waits; a token revoked meanwhile cannot read its status", async () => {
    const a = await askConn("Chat A");
    const replyA = callTool(a.access, "files__write", { path: "a.txt", text: "x" }).catch(() => undefined);
    const ca = await card(1);
    r.svc.revoke(a.grantId);
    for (let i = 0; i < 200 && r.runner.pendingApprovals().length; i++) await new Promise((res) => setTimeout(res, 5));
    expect(r.runner.pendingApprovals()).toEqual([]);
    const resolvedA = r.store.events(webChat("Chat A")!.id).find((e) => e.type === "permission.resolved");
    expect(resolvedA?.payload).toMatchObject({ requestId: ca.payload.requestId, decision: "deny" });
    expect((await callTool(a.access, "harness_status")).status).toBe(401);
    await replyA;

    const b = await askConn("Chat B");
    const replyB = callTool(b.access, "files__write", { path: "b.txt", text: "x" }).catch(() => undefined);
    const cb = await card(2);
    r.policy.allowed = false;
    await r.svc.sync();
    for (let i = 0; i < 200 && r.runner.pendingApprovals().length; i++) await new Promise((res) => setTimeout(res, 5));
    expect(r.runner.pendingApprovals()).toEqual([]);
    const resolvedB = r.store.events(webChat("Chat B")!.id).find((e) => e.type === "permission.resolved");
    expect(resolvedB?.payload).toMatchObject({ requestId: cb.payload.requestId, decision: "deny" });
    await replyB;
    expect(r.changes.openSets(webChat("Chat A")!.id)).toEqual([]);
    expect(r.changes.openSets(webChat("Chat B")!.id)).toEqual([]);
    expect(existsSync(join(r.root, "a.txt")) || existsSync(join(r.root, "b.txt"))).toBe(false);
  });

  it("harness_status of one connection names none of another's requests or change sets", async () => {
    const a = await askConn("Chat A");
    const b = await askConn("Chat B");
    const replyA = callTool(a.access, "files__write", { path: "a.txt", text: "x" });
    const ca = await card(1);
    r.permissions.respond(ca.payload.requestId, "allow_once");
    await replyA;
    const setA = r.changes.openSets(webChat("Chat A")!.id)[0]!;
    expect(resultText(await callTool(a.access, "harness_status"))).toContain(setA.id);
    const other = resultText(await callTool(b.access, "harness_status"));
    expect(other).not.toContain(setA.id);
    expect(other).not.toContain(ca.payload.requestId);
  });

  it("the IT policy's maxMode Read-only keeps an Ask connection read-only", async () => {
    const { access } = await askConn();
    r.permissions.setPolicy({ maxMode: "read-only" });
    const listed = (await mcp(access, "tools/list")).json().result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(listed.every((t) => t.annotations.readOnlyHint)).toBe(true);
    const res = await callTool(access, "files__write", { path: "x.txt", text: "x" });
    expect(res.json().result.isError).toBe(true);
    expect(r.asked).toEqual([]);
  });
});

// ---------- Paths that leave the project folder ----------

describe("paths that leave the project folder", () => {
  async function filesConn(): Promise<string> {
    r.svc.setTools({ toolSets: ["knowledge", "drawings", "files"] });
    return (await connect()).access;
  }

  it("files tools refuse .., absolute paths and symlinks that point out", async () => {
    const access = await filesConn();
    expect(resultText(await callTool(access, "files__read", { path: "notes.txt" }))).toContain("inside the project");
    const paths = ["../outside/secret.txt", join(r.outside, "secret.txt"), "notes.txt/../../outside/secret.txt", ...(canSymlink ? ["link.txt", "linkdir/secret.txt"] : [])];
    for (const path of paths) {
      r.svc.listener.calls.reset();
      const res = await callTool(access, "files__read", { path });
      expect(res.json().result.isError, path).toBe(true);
      expect(resultText(res), path).not.toContain("TOPSECRET");
    }
    for (const path of ["..", r.outside, ...(canSymlink ? ["linkdir"] : [])]) {
      r.svc.listener.calls.reset();
      const res = await callTool(access, "files__list", { path });
      expect(resultText(res), path).not.toContain("secret.txt");
    }
  });

  it("drawing and PDF tools refuse .., absolute paths and symlinks that point out", async () => {
    const access = await filesConn();
    expect(resultText(await callTool(access, "drawings__page_text", { path: "inside.pdf", page: 1 }))).toContain("INSIDE DRAWING");
    const paths = ["../outside/secret.pdf", join(r.outside, "secret.pdf"), ...(canSymlink ? ["link.pdf", "linkdir/secret.pdf"] : [])];
    for (const path of paths) {
      for (const [tool, args] of [
        ["drawings__page_text", { path, page: 1 }],
        ["drawings__sheets", { path }],
        ["drawings__find", { path, text: "TOPSECRET" }],
        ["pdf__info", { paths: [path] }],
      ] as const) {
        r.svc.listener.calls.reset();
        const text = resultText(await callTool(access, tool, args));
        expect(text, `${tool} ${path}`).not.toContain("TOPSECRET");
        expect(text, `${tool} ${path}`).not.toMatch(/\b1 pages?\b/);
      }
    }
  });
});

// ---------- The masker ----------

describe("secrets in results", () => {
  it("masks a provider key in a result, in a tool's error, and across the 100,000-character cut", async () => {
    const { access } = await connect();
    for (const mode of ["echo", "throw", "edge"]) {
      r.svc.listener.calls.reset();
      const text = resultText(await callTool(access, "knowledge__search", { mode }));
      expect(text, mode).not.toContain(PROVIDER_KEY);
      expect(text, mode).not.toContain(PROVIDER_KEY.slice(0, 16));
    }
  });

  it("a connector token that a tool echoes back is masked", async () => {
    const { access, refresh } = await connect();
    const text = resultText(await callTool(access, "knowledge__search", { q: `${access} ${refresh}` }));
    expect(text).not.toContain(access);
    expect(text).not.toContain(refresh);
  });

  it("the chat events of a web call hold no provider key", async () => {
    const { access } = await connect();
    await callTool(access, "knowledge__search", { q: "x" });
    const chat = r.store.listConversations(r.projectId).find((x) => x.title.startsWith("Web · "))!;
    expect(JSON.stringify(r.store.events(chat.id))).not.toContain(PROVIDER_KEY);
  });
});

// ---------- The daily data limit ----------

describe("the daily data limit", () => {
  it("refuses once reached, and the audit's row cap cannot reset it the same day", async () => {
    r.svc.setTools({ toolSets: ["knowledge"], dailyChars: 10_000 });
    const { access, refresh, clientId, grantId } = await connect();
    expect(resultText(await callTool(access, "knowledge__search", { mode: "size", size: 9_500 }))).toHaveLength(9_500);
    r.svc.listener.calls.reset();
    expect(resultText(await callTool(access, "knowledge__search", { mode: "size", size: 10 }))).toMatch(/^Daily data limit reached/);
    // Later the same day, many other audit rows (this connection's tools/list calls, other
    // connections, refused tokens) push the early rows past the 5,000-row cap.
    r.clock.now += HOUR;
    for (let i = 0; i < WEB_AUDIT_MAX_ROWS + 10; i++) r.svc.store.audit({ kind: "tools/list", grantId, grantName: "Web chat", outcome: "ok", chars: 50, address: "198.51.100.7" }, r.clock.now);
    r.svc.listener.calls.reset();
    // Same day, same connection (a refreshed token): still refused.
    const rot = await postForm("/oauth/token", { grant_type: "refresh_token", client_id: clientId, refresh_token: refresh });
    expect(rot.status).toBe(200);
    expect(access).not.toBe(rot.json().access_token);
    const again = await callTool(rot.json().access_token, "knowledge__search", { mode: "size", size: 5_000 });
    expect(resultText(again)).toMatch(/^Daily data limit reached/);
    expect(r.svc.store.auditRows(WEB_AUDIT_MAX_ROWS).length).toBeLessThanOrEqual(WEB_AUDIT_MAX_ROWS);
  });

  it("the rows the limit needs are kept only about a day, so the table stays bounded", () => {
    const store = r.svc.store;
    store.audit({ kind: "tools/call", grantId: "wg_a", outcome: "ok", chars: 500 }, T0);
    for (let i = 0; i < WEB_AUDIT_MAX_ROWS + 5; i++) store.audit({ kind: "tools/list", outcome: "ok" }, T0 + 2 * HOUR);
    expect(store.usageSince("wg_a", T0 - 1).chars).toBe(500);
    for (let i = 0; i < 10; i++) store.audit({ kind: "tools/list", outcome: "ok" }, T0 + 27 * HOUR);
    expect(store.usageSince("wg_a", T0 - 1).chars).toBe(0);
    expect(store.auditRows(WEB_AUDIT_MAX_ROWS + 100).length).toBe(WEB_AUDIT_MAX_ROWS);
  });

  it("a result is cut to what is left today", async () => {
    r.svc.setTools({ toolSets: ["knowledge"], dailyChars: 10_000 });
    const { access } = await connect();
    expect(resultText(await callTool(access, "knowledge__search", { mode: "size", size: 6_000 }))).toHaveLength(6_000);
    r.svc.listener.calls.reset();
    const second = resultText(await callTool(access, "knowledge__search", { mode: "size", size: 6_000 }));
    expect(second.length).toBeLessThanOrEqual(4_000);
    const used = r.svc.status().grants[0]!.charsToday;
    expect(used).toBeLessThanOrEqual(10_000);
  });
});

// ---------- The IT policy turned off ----------

describe("the IT policy turned off", () => {
  it("in the middle of a call: the call is cut, the tool is told to stop, nothing more answers; tokens work again when allowed", async () => {
    const { access } = await connect();
    const pending = callTool(access, "knowledge__search", { mode: "slow" }).then(
      (res) => ({ status: res.status, text: res.text }),
      (err: Error) => ({ error: err.message }),
    );
    for (let i = 0; i < 200 && r.slow.signals.length < 1; i++) await new Promise((res) => setTimeout(res, 2));
    expect(r.slow.signals).toHaveLength(1);
    const port = r.port();

    r.policy.allowed = false;
    await r.svc.sync();
    const out = await pending;
    expect(out).toHaveProperty("error");
    for (let i = 0; i < 200 && !r.slow.signals[0]!.aborted; i++) await new Promise((res) => setTimeout(res, 5));
    expect(r.slow.signals[0]!.aborted).toBe(true);
    expect(r.svc.listener.listening).toBe(false);
    await expect(send("GET", "/.well-known/oauth-protected-resource", { port })).rejects.toThrow(/ECONNREFUSED/);
    // The PC cannot Allow, accept new connections or change anything while the policy is off… (the RPC layer
    // checks it; the service refuses the switch).
    await expect(r.svc.setEnabled(true, true)).rejects.toThrow();
    expect(() => r.svc.acceptNew(true)).toThrow();

    r.policy.allowed = true;
    await r.svc.sync();
    expect(r.svc.listener.listening).toBe(true);
    // "Accept new connections" stays off after the policy comes back.
    expect(r.svc.settings().acceptNew).toBe(false);
    expect((await mcp(access, "tools/list")).status).toBe(200);
  });

  it("a request that arrives on an open keep-alive connection after the policy went off is cut, not answered", async () => {
    const { access } = await connect();
    r.policy.allowed = false;
    // No sync yet: the listener is still bound, but `active()` is false.
    await expect(mcp(access, "tools/list")).rejects.toThrow();
    expect(toolCalls()).toBe(0);
  });
});

// ---------- Tokens of other doors, and who may press Allow ----------

describe("tokens of other doors and who may press Allow", () => {
  const cores: Core[] = [];
  afterEach(async () => {
    for (const c of cores.splice(0)) await c.close();
  });

  function ws(url: string) {
    const sock = new WebSocket(url);
    const inbox: any[] = [];
    let next = 1;
    sock.on("message", (d) => inbox.push(JSON.parse(String(d))));
    const opened = new Promise<void>((resolve, reject) => {
      sock.once("open", () => resolve());
      sock.once("error", reject);
      sock.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    });
    const call = async <T = unknown>(method: string, params: unknown = {}): Promise<T> => {
      const id = next++;
      sock.send(JSON.stringify({ id, method, params }));
      for (let i = 0; i < 2000; i++) {
        const m = inbox.find((x) => x.id === id);
        if (m) {
          if (m.error) throw Object.assign(new Error(`${m.error.code}: ${m.error.message}`), { code: m.error.code });
          return m.result as T;
        }
        await new Promise((res) => setTimeout(res, 5));
      }
      throw new Error(`no answer to ${method}`);
    };
    return { sock, opened, call };
  }

  async function boot() {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
    const tools = new ToolHost();
    tools.add(new FilesServer());
    const core = await startCore(
      { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token-0123456789", cliToken: "cli-token-0123456789", dataDir: ":memory:" },
      { db: ":memory:", providers, tools, remote: { env: { PATH: "" } }, webConnector: { port: 0 } },
    );
    cores.push(core);
    const ui = ws(`ws://127.0.0.1:${core.port}/ws?token=ui-token-0123456789`);
    await ui.opened;
    await ui.call("webConnector.setEnabled", { enabled: true, noticeAccepted: true });
    await ui.call("webConnector.setAddress", { route: "custom", publicUrl: PUBLIC });
    await ui.call<WebConnectorStatus>("webConnector.acceptNew", { on: true });
    return { core, ui, webPort: core.webConnector.listener.listeningPort! };
  }

  function signInOn(core: Core) {
    const oauth = core.webConnector.oauth;
    const client = oauth.register({ redirect_uris: [REDIRECT] }, Date.now()).client_id;
    const verifier = makeVerifier();
    const start = oauth.startAuthorize({ response_type: "code", client_id: client, redirect_uri: REDIRECT, code_challenge: challengeFor(verifier), code_challenge_method: "S256", resource: RESOURCE }, Date.now());
    return { client, verifier, start };
  }

  async function pairPhone(core: Core, ui: ReturnType<typeof ws>): Promise<string> {
    const { code } = await ui.call<{ code: string }>("devices.pairStart");
    const pair = await fetch(`http://127.0.0.1:${core.port}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name: "Phone" }) });
    return ((await pair.json()) as { token: string }).token;
  }

  it("the UI, CLI and device tokens open nothing on the connector; a connector token opens nothing on the UI listener", async () => {
    const { core, ui, webPort } = await boot();
    const device = await pairPhone(core, ui);
    for (const t of ["ui-token-0123456789", "cli-token-0123456789", device]) {
      const res = await mcp(t, "tools/list", {}, {}, webPort);
      expect(res.status, t.slice(0, 6)).toBe(401);
      core.webConnector.listener.badAuth.reset();
    }
    // A real connector token…
    const { client, verifier, start } = signInOn(core);
    await ui.call("webConnector.allow", { requestId: start.requestId, name: "Web chat" });
    const st = core.webConnector.oauth.authorizeStatus(start.requestId, Date.now());
    if (st.status !== "done") throw new Error("not done");
    const code = new URL(st.redirect).searchParams.get("code")!;
    const t = core.webConnector.oauth.exchangeCode({ grant_type: "authorization_code", client_id: client, code, code_verifier: verifier, redirect_uri: REDIRECT }, Date.now());
    expect((await mcp(t.access_token, "tools/list", {}, {}, webPort)).status).toBe(200);
    // …is refused by the UI WebSocket, the phone ticket route and the drawing file route.
    for (const tok of [t.access_token, t.refresh_token]) {
      await expect(ws(`ws://127.0.0.1:${core.port}/ws?token=${tok}`).opened).rejects.toThrow();
      const ticket = await fetch(`http://127.0.0.1:${core.port}/api/ticket`, { method: "POST", headers: { authorization: `Bearer ${tok}` } });
      expect(ticket.status).toBeGreaterThanOrEqual(400);
    }
    // And the connector listener does not serve the UI's routes.
    for (const p of ["/ws", "/api/ticket", "/api/pair", "/"]) {
      const res = await send("GET", p, { port: webPort, headers: { host: `127.0.0.1:${webPort}`, authorization: `Bearer ${t.access_token}` } });
      expect(res.status, p).toBe(404);
    }
  });

  it("a website's write in a real Core waits for a card a paired phone (approve) can answer; it is staged, not written", async () => {
    const { core, ui, webPort } = await boot();
    const root = mkdtempSync(join(tmpdir(), "t3-websec-core-"));
    writeFileSync(join(root, "notes.txt"), "original");
    const project = await ui.call<{ id: string }>("project.create", { name: "P", rootFolder: root });
    await ui.call("webConnector.setTools", { projectId: project.id, toolSets: ["files", "writes"], mode: "ask" });
    const { client, verifier, start } = signInOn(core);
    await ui.call("webConnector.allow", { requestId: start.requestId, name: "Web chat", mode: "ask" });
    const st = core.webConnector.oauth.authorizeStatus(start.requestId, Date.now());
    if (st.status !== "done") throw new Error("not done");
    const t = core.webConnector.oauth.exchangeCode({ grant_type: "authorization_code", client_id: client, code: new URL(st.redirect).searchParams.get("code")!, code_verifier: verifier, redirect_uri: REDIRECT }, Date.now());
    const names = ((await mcp(t.access_token, "tools/list", {}, {}, webPort)).json().result.tools as { name: string }[]).map((x) => x.name);
    expect(names).toContain("files__write");

    const device = await pairPhone(core, ui);
    const tk = await fetch(`http://127.0.0.1:${core.port}/api/ticket`, { method: "POST", headers: { authorization: `Bearer ${device}` } });
    const phone = ws(`ws://127.0.0.1:${core.port}/ws?ticket=${((await tk.json()) as { ticket: string }).ticket}`);
    await phone.opened;
    const reply = mcp(t.access_token, "tools/call", { name: "files__write", arguments: { path: "notes.txt", text: "from the website" } }, {}, webPort);
    for (let i = 0; i < 500 && !core.runner.pendingApprovals().length; i++) await new Promise((res) => setTimeout(res, 5));
    const [asked] = core.runner.pendingApprovals();
    expect(asked!.payload.web).toEqual({ connection: "Web chat" });
    await phone.call("permission.respond", { requestId: asked!.payload.requestId, decision: "allow_once" });
    const out = resultText(await reply);
    expect(out).toMatch(/^Staged in change set \S+ \(1 item\)\. Nothing is changed yet\. The user must press Apply in T3Lab Harness\./);
    expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("original");
    const status = resultText(await mcp(t.access_token, "tools/call", { name: "harness_status", arguments: {} }, {}, webPort));
    expect(status).toContain("Mode: Ask.");
    expect(status).toMatch(/Open change sets of this connection: \n- \S+: files, 1 item, not applied|- \S+: files, 1 item, not applied/);
  });

  it("neither the CLI token nor a paired phone can Allow a waiting sign-in, list it, or turn on 'accept new connections'", async () => {
    const { core, ui } = await boot();
    const device = await pairPhone(core, ui);
    const tk = await fetch(`http://127.0.0.1:${core.port}/api/ticket`, { method: "POST", headers: { authorization: `Bearer ${device}` } });
    const { ticket } = (await tk.json()) as { ticket: string };
    const phone = ws(`ws://127.0.0.1:${core.port}/ws?ticket=${ticket}`);
    await phone.opened;
    const cli = ws(`ws://127.0.0.1:${core.port}/ws?token=cli-token-0123456789`);
    await cli.opened;
    const { start } = signInOn(core);
    for (const who of [cli, phone]) {
      await expect(who.call("webConnector.allow", { requestId: start.requestId, name: "Mine", mode: "ask" })).rejects.toMatchObject({ code: "forbidden" });
      await expect(who.call("webConnector.pending")).rejects.toMatchObject({ code: "forbidden" });
      await expect(who.call("webConnector.acceptNew", { on: true })).rejects.toMatchObject({ code: "forbidden" });
      await expect(who.call("webConnector.setTools", { toolSets: ["files", "revit", "writes"], mode: "ask" })).rejects.toMatchObject({ code: "forbidden" });
      await expect(who.call("webConnector.setEnabled", { enabled: false })).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(core.webConnector.oauth.authorizeStatus(start.requestId, Date.now()).status).toBe("waiting");
    expect(core.webConnector.status().grants).toEqual([]);
    expect(core.webConnector.settings().toolSets).not.toContain("files");
  });
});
