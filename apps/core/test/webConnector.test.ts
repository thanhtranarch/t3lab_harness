/**
 * The web connector's listener and MCP endpoint (roadmap/f-web-chats.md F.4.1, F.4.2, F.6.2; task
 * W06), over real HTTP on a loopback port with mock tool servers: discovery and 401s, the OAuth
 * routes of W03, the tool filter and the 39-tool cap, Read-only, the masker and result limits,
 * rate limits, Host and Origin checks, body limits, and the listener closing when the policy
 * turns it off. The clock is a parameter: no test sleeps.
 */
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WEB_LIMITS, WEB_REDIRECT_URIS, WebConnectorSettingsSchema, type ProviderAdapter, type ToolCallPayload, type ToolServerInfo, type WebConnectorSettings } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { challengeFor, makeVerifier } from "../src/aps/pkce.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { Runner, SendError } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SecretMasker } from "../src/security/masker.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../src/tools/types.js";
import { WebGrantStore } from "../src/web/grants.js";
import { WEB_PAGE_CSP, WebConnectorListener, WindowCounter, type WebListenerDeps } from "../src/web/listener.js";
import { webToolList } from "../src/web/mcp.js";
import { CimdResolver, type CimdHttpResponse } from "../src/web/cimd.js";
import { WebOAuthServer } from "../src/web/oauth.js";

const PUBLIC = "https://pc.example.ts.net";
const PUBLIC_HOST = "pc.example.ts.net";
const RESOURCE = `${PUBLIC}/mcp`;
const REDIRECT = WEB_REDIRECT_URIS[0]!;
const PROVIDER_KEY = "sk-provider-SECRET-0123456789abcdef";
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);

// ---------- Mock tool servers ----------

type Impl = (name: string, args: unknown, ctx: CallContext) => Promise<ToolOutput> | ToolOutput;

class MockServer implements ToolServer {
  readonly kind = "builtin" as const;
  calls: { name: string; args: unknown; ctx: CallContext }[] = [];
  hosts: ToolServerInfo["hosts"];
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
    return { id: this.id, label: this.id, kind: "builtin", status: "ready", toolCount: this.tools.length, ...(this.hosts ? { hosts: this.hosts } : {}) };
  }
  listTools(): ToolDef[] {
    return this.tools;
  }
  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    this.calls.push({ name, args, ctx });
    return this.impl(name, args, ctx);
  }
}

const def = (name: string, risk: ToolDef["risk"], extra: Partial<ToolDef> = {}): ToolDef => ({ name, description: `${name} tool`, inputSchema: { type: "object", properties: { q: { type: "string" } } }, risk, ...extra });

const idle: ProviderAdapter = { kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat() {} };

// ---------- Harness ----------

interface Ctx {
  db: Db;
  store: Store;
  grants: WebGrantStore;
  oauth: WebOAuthServer;
  listener: WebConnectorListener;
  settings: WebConnectorSettings;
  state: { active: boolean; acceptNew: boolean; publicUrl: string | undefined; now: number };
  masker: SecretMasker;
  servers: Record<string, MockServer>;
  projectId: string;
  logs: string[];
  /** What the fake CIMD fetch answers, per URL (absent: 404), and the URLs it was asked for. */
  docs: Map<string, CimdHttpResponse>;
  fetched: string[];
  /** Resolves the slow tool's pending calls. */
  release: () => void;
  port: () => number;
}

let c: Ctx;

async function setup(opts: { revitTools?: number } = {}): Promise<Ctx> {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, idle);
  const masker = new SecretMasker();
  masker.add(PROVIDER_KEY);
  const host = new ToolHost();
  let waiters: (() => void)[] = [];
  const servers: Record<string, MockServer> = {
    knowledge: new MockServer("knowledge", [def("search", "read")], (_n, args) => ({ text: `found: ${JSON.stringify(args)} key=${PROVIDER_KEY}`, isError: false })),
    drawings: new MockServer("drawings", [def("sets", "read"), def("page_text", "read"), def("find", "read")], (name, args) => {
      const a = args as { size?: number };
      if (name === "page_text") return { text: "x".repeat(a.size ?? 10), isError: false };
      if (name === "find") return new Promise((r) => waiters.push(() => r({ text: "slow done", isError: false })));
      return { text: "sets ok", isError: false };
    }),
    files: new MockServer("files", [def("list", "read"), def("read", "read"), def("write", "write", { fileWrite: { args: ["path"] } })]),
    hub: new MockServer("hub", [def("delegate", "read", { selfApproval: true })]),
    shell: new MockServer("shell", [def("run", "execute")]),
    revit: new MockServer("revit", [
      ...Array.from({ length: opts.revitTools ?? 2 }, (_, i) => def(`get_${String(i).padStart(2, "0")}`, "read")),
      def("set_param", "write", { hostScope: "document" }),
    ]),
  };
  for (const s of Object.values(servers)) host.add(s);
  const permissions = new PermissionEngine();
  const runner = new Runner(store, bus, providers, host, permissions, { sessionIdleMs: 0 });
  const project = store.createProject("Tower A", "", mkdtempSync(join(tmpdir(), "t3-web-")));
  const grants = new WebGrantStore(db);
  const state = { active: true, acceptNew: true, publicUrl: PUBLIC as string | undefined, now: T0 };
  const docs = new Map<string, CimdHttpResponse>();
  const fetched: string[] = [];
  const cimd = new CimdResolver({
    fetch: async (url) => {
      fetched.push(url);
      return docs.get(url) ?? { status: 404, headers: {}, body: "" };
    },
  });
  const oauth = new WebOAuthServer({ store: grants, publicUrl: () => state.publicUrl, acceptNew: () => state.acceptNew, learnSecret: (v) => masker.add(v), cimd });
  const settings = WebConnectorSettingsSchema.parse({ enabled: true, publicUrl: PUBLIC, projectId: project.id });
  const logs: string[] = [];
  const listener = new WebConnectorListener(
    {
      oauth,
      store: grants,
      publicUrl: () => state.publicUrl,
      active: () => state.active,
      masker,
      log: (l) => logs.push(l),
      now: () => state.now,
      mcp: {
        tools: host,
        callTool: (i) => runner.callTool(i),
        settings: () => settings,
        store: grants,
        masker,
        projectName: (id) => store.getProject(id)?.name,
        version: "0.0.0-test",
        now: () => state.now,
      },
    },
    0,
  );
  await listener.sync();
  return {
    db, store, grants, oauth, listener, settings, state, masker, servers, projectId: project.id, logs, docs, fetched,
    release: () => {
      const w = waiters;
      waiters = [];
      for (const f of w) f();
    },
    port: () => listener.listeningPort!,
  };
}

beforeEach(async () => {
  c = await setup();
});
afterEach(async () => {
  await c.listener.close();
  c.db.close();
});

// ---------- HTTP helpers ----------

interface Res {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: () => any;
}

function send(method: string, path: string, opts: { headers?: Record<string, string>; body?: string | Buffer; port?: number } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const port = opts.port ?? c.port();
    const headers: Record<string, string> = { host: `127.0.0.1:${port}`, ...(opts.headers ?? {}) };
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
function mcp(token: string | undefined, method: string, params: unknown = {}, headers: Record<string, string> = {}): Promise<Res> {
  return send("POST", "/mcp", {
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
}

const callTool = (token: string, name: string, args: unknown = {}) => mcp(token, "tools/call", { name, arguments: args });

/** A connection made through the OAuth functions of W03 (the HTTP flow has its own test). */
function connect(name = "Web chat 1"): { access: string; refresh: string; grantId: string } {
  const client = c.oauth.register({ redirect_uris: [REDIRECT], client_name: "Claude" }, c.state.now).client_id;
  const verifier = makeVerifier();
  const start = c.oauth.startAuthorize(
    { response_type: "code", client_id: client, redirect_uri: REDIRECT, code_challenge: challengeFor(verifier), code_challenge_method: "S256", resource: RESOURCE, scope: "offline_access" },
    c.state.now,
  );
  const grant = c.oauth.allow(start.requestId, { name }, c.state.now);
  const status = c.oauth.authorizeStatus(start.requestId, c.state.now);
  if (status.status !== "done") throw new Error("the sign-in did not finish");
  const code = new URL(status.redirect).searchParams.get("code")!;
  const t = c.oauth.exchangeCode({ grant_type: "authorization_code", client_id: client, code, code_verifier: verifier, redirect_uri: REDIRECT, resource: RESOURCE }, c.state.now);
  return { access: t.access_token, refresh: t.refresh_token, grantId: grant.id };
}

const auditRows = () => c.grants.auditRows(500);

// ---------- Tests ----------

describe("the listener", () => {
  it("binds 127.0.0.1 only and answers 404 for anything that is not a route", async () => {
    expect(c.listener.listening).toBe(true);
    expect((c.listener as unknown as { http: { address(): { address: string } } }).http.address().address).toBe("127.0.0.1");
    for (const p of ["/", "/api/rpc", "/ws", "/hub", "/a2a/x/rpc", "/.well-known/agent-card.json", "/mcp/extra", "/oauth"]) {
      expect((await send("GET", p)).status, p).toBe(404);
    }
  });

  it("answers 405 for GET and DELETE /mcp (no server stream) and wrong methods on the OAuth routes", async () => {
    const g = await send("GET", "/mcp", { headers: { accept: "text/event-stream" } });
    expect(g.status).toBe(405);
    expect(g.headers.allow).toBe("POST");
    expect((await send("DELETE", "/mcp")).status).toBe(405);
    expect((await send("GET", "/oauth/token")).status).toBe(405);
    expect((await send("POST", "/.well-known/oauth-protected-resource", { body: "{}" })).status).toBe(405);
  });

  it("sends the security headers and no CORS headers", async () => {
    const r = await send("GET", "/.well-known/oauth-protected-resource", { headers: { origin: PUBLIC, host: PUBLIC_HOST } });
    expect(r.status).toBe(200);
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["referrer-policy"]).toBe("no-referrer");
    expect(r.headers["x-frame-options"]).toBe("DENY");
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.headers["access-control-allow-origin"]).toBeUndefined();
    const pre = await send("OPTIONS", "/mcp", { headers: { origin: PUBLIC, host: PUBLIC_HOST, "access-control-request-method": "POST" } });
    expect(pre.status).toBe(405);
    expect(pre.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("refuses a Host that is not the public name or a loopback name (DNS rebinding)", async () => {
    const { access } = connect();
    expect((await send("GET", "/.well-known/oauth-protected-resource", { headers: { host: "evil.example.com" } })).status).toBe(403);
    expect((await send("GET", "/.well-known/oauth-protected-resource", { headers: { host: `pc.example.ts.net.evil.com` } })).status).toBe(403);
    expect((await send("GET", "/.well-known/oauth-protected-resource", { headers: { host: `127.0.0.1:${c.port() + 1}` } })).status).toBe(403);
    expect((await mcp(access, "tools/list", {}, { host: "attacker.test" })).status).toBe(403);
    // The public name (with or without :443) and the loopback names pass.
    for (const host of [PUBLIC_HOST, `${PUBLIC_HOST}:443`, "PC.EXAMPLE.TS.NET", `localhost:${c.port()}`, `127.0.0.1:${c.port()}`]) {
      expect((await send("GET", "/.well-known/oauth-protected-resource", { headers: { host } })).status, host).toBe(200);
    }
    // No public address saved: only loopback names.
    c.state.publicUrl = undefined;
    expect((await send("GET", "/.well-known/oauth-protected-resource", { headers: { host: PUBLIC_HOST } })).status).toBe(403);
  });

  it("refuses an Origin that is not the public address; no Origin is fine", async () => {
    const { access } = connect();
    expect((await mcp(access, "tools/list", {}, { origin: "https://evil.example.com" })).status).toBe(403);
    expect((await mcp(access, "tools/list", {}, { origin: "null" })).status).toBe(403);
    expect((await mcp(access, "tools/list", {}, { origin: `http://127.0.0.1:${c.port()}` })).status).toBe(403);
    expect((await mcp(access, "tools/list", {}, { origin: PUBLIC })).status).toBe(200);
    expect((await mcp(access, "tools/list")).status).toBe(200);
  });

  it("closes when the policy turns the connector off, and cuts requests that still come in", async () => {
    const port = c.port();
    expect((await send("GET", "/.well-known/oauth-protected-resource")).status).toBe(200);
    c.state.active = false;
    // A request on a connection that was already open is cut off.
    await expect(send("GET", "/.well-known/oauth-protected-resource")).rejects.toThrow();
    await c.listener.sync();
    expect(c.listener.listening).toBe(false);
    expect(c.listener.listeningPort).toBeUndefined();
    await expect(send("GET", "/.well-known/oauth-protected-resource", { port })).rejects.toThrow(/ECONNREFUSED/);
    // On again: it opens again (on a new free port in this test).
    c.state.active = true;
    await c.listener.sync();
    expect(c.listener.listening).toBe(true);
  });

  it("reports a port in use clearly", async () => {
    const other = new WebConnectorListener((c.listener as unknown as { d: WebListenerDeps }).d, c.port());
    await expect(other.open()).rejects.toThrow(/in use/);
    expect(other.listening).toBe(false);
  });
});

describe("discovery and tokens on /mcp", () => {
  it("no token: 401 with the resource_metadata header; both metadata documents are served", async () => {
    const r = await mcp(undefined, "tools/list");
    expect(r.status).toBe(401);
    expect(r.headers["www-authenticate"]).toBe(`Bearer resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource", scope="offline_access"`);
    const pr = (await send("GET", "/.well-known/oauth-protected-resource")).json();
    expect(pr.resource).toBe(RESOURCE);
    expect(pr.authorization_servers).toEqual([PUBLIC]);
    expect((await send("GET", "/.well-known/oauth-protected-resource/mcp")).json()).toEqual(pr);
    const as = (await send("GET", "/.well-known/oauth-authorization-server")).json();
    expect(as.issuer).toBe(PUBLIC);
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.registration_endpoint).toBe(`${PUBLIC}/oauth/register`);
    expect(as.client_id_metadata_document_supported).toBe(true);
    expect(as.authorization_response_iss_parameter_supported).toBe(true);
    expect(as.token_endpoint_auth_methods_supported).toContain("none");
  });

  it("a UI token, a CLI token, an A2A key, a device token, a Basic header and a token in the query string are all 401", async () => {
    for (const t of ["dev-ui-token-0123456789", "t3a_0123456789abcdefghijklmnop", "t3d_device_0123456789", "t3w_notarealtoken0123456789abcdef"]) {
      const r = await mcp(t, "tools/list");
      expect(r.status, t).toBe(401);
      expect(r.headers["www-authenticate"]).toContain('error="invalid_token"');
      c.listener.badAuth.reset();
    }
    const basic = await mcp(undefined, "tools/list", {}, { authorization: "Basic dXNlcjpwYXNz" });
    expect(basic.status).toBe(401);
    const { access } = connect();
    const q = await send("POST", `/mcp?access_token=${access}`, { headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(q.status).toBe(401);
  });

  it("a refresh token, an expired access token and a revoked connection's token are 401", async () => {
    const { access, refresh, grantId } = connect();
    expect((await mcp(refresh, "tools/list")).status).toBe(401);
    c.listener.badAuth.reset();
    c.state.now += 61 * 60_000;
    expect((await mcp(access, "tools/list")).status).toBe(401);
    c.listener.badAuth.reset();
    const fresh = connect("Second");
    expect((await mcp(fresh.access, "tools/list")).status).toBe(200);
    c.oauth.revokeGrant(fresh.grantId, c.state.now);
    expect((await mcp(fresh.access, "tools/list")).status).toBe(401);
    expect(grantId).toBeTruthy();
  });

  it("a token made for another address is refused once the public address changes", async () => {
    const { access } = connect();
    c.state.publicUrl = "https://other.example.ts.net";
    const r = await mcp(access, "tools/list", {}, { host: "other.example.ts.net" });
    expect(r.status).toBe(401);
  });

  it("no public address: /mcp answers 503", async () => {
    c.state.publicUrl = undefined;
    expect((await mcp(undefined, "tools/list")).status).toBe(503);
  });

  it("5 wrong tokens from one address in 10 minutes: then 429, even with a good token; the window passes", async () => {
    const { access } = connect();
    for (let i = 0; i < WEB_LIMITS.badAuthPerWindow; i++) expect((await mcp(`t3w_wrong${i}xxxxxxxxxxxxxxxx`, "tools/list")).status).toBe(401);
    const r = await mcp(access, "tools/list");
    expect(r.status).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    // Another address (through the tunnel) is not blocked.
    expect((await mcp(access, "tools/list", {}, { "x-forwarded-for": "203.0.113.7" })).status).toBe(200);
    c.state.now += WEB_LIMITS.badAuthWindowMs + 1;
    expect((await mcp(access, "tools/list")).status).toBe(200);
  });
});

describe("tools/list and tools/call", () => {
  it("a good token lists only the ticked sets plus harness_status, with annotations", async () => {
    const { access } = connect();
    const r = await mcp(access, "tools/list");
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("application/json");
    expect(r.headers["mcp-session-id"]).toBeUndefined();
    const tools = r.json().result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(tools.map((t) => t.name)).toEqual(["knowledge__search", "drawings__find", "drawings__page_text", "drawings__sets", "harness_status"]);
    expect(tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
    // Project files and Revit read tools only when ticked.
    c.settings.toolSets = ["files", "revit"];
    const names = ((await mcp(access, "tools/list")).json().result.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(["files__list", "files__read", "revit__get_00", "revit__get_01", "harness_status"]);
  });

  it("never lists Hub, execute or write tools, even with every set ticked and the mode set to Ask (phase 1 is Read-only)", async () => {
    const { access } = connect();
    c.settings.toolSets = ["knowledge", "drawings", "excel", "issues", "files", "revit", "writes"];
    c.settings.mode = "ask";
    const names = ((await mcp(access, "tools/list")).json().result.tools as { name: string }[]).map((t) => t.name);
    for (const n of ["hub__delegate", "shell__run", "files__write", "revit__set_param"]) expect(names).not.toContain(n);
  });

  it("a write tool, a Hub tool, an execute tool and a tool of an unticked set are denied by exact id; nothing runs", async () => {
    const { access } = connect();
    c.settings.mode = "ask";
    c.settings.toolSets = ["knowledge", "writes"];
    for (const name of ["files__write", "revit__set_param", "hub__delegate", "shell__run", "files__read", "files.read", "read", "drawings__sets"]) {
      const r = (await callTool(access, name, { path: "a.txt", text: "x" })).json();
      expect(r.result.isError, name).toBe(true);
      expect(r.result.content[0].text).toContain("not offered");
    }
    expect(c.servers.files!.calls).toEqual([]);
    expect(c.servers.revit!.calls).toEqual([]);
    expect(c.servers.hub!.calls).toEqual([]);
    expect(c.servers.shell!.calls).toEqual([]);
    expect(auditRows().filter((a) => a.kind === "tools/call").every((a) => a.outcome === "denied")).toBe(true);
  });

  it("a read call runs through the Runner in the 'Web · <name>' chat; the result is masked; an audit row has no arguments", async () => {
    const { access, grantId } = connect("Site office");
    const r = (await callTool(access, "knowledge__search", { q: "fire rating" })).json();
    expect(r.result.isError).toBeFalsy();
    const text = r.result.content[0].text as string;
    expect(text).toContain("fire rating");
    expect(text).not.toContain(PROVIDER_KEY);
    expect(text).toContain("••••");
    // The chat and its events.
    const chat = c.store.listConversations(c.projectId).find((x) => x.title === "Web · Site office")!;
    expect(chat).toBeTruthy();
    const ev = c.store.events(chat.id).find((e) => e.type === "tool.call")!;
    expect(ev.from).toEqual({ kind: "agent", id: `web:${grantId}`, label: "Site office (web)" });
    expect((ev.payload as ToolCallPayload).permission?.decision).not.toBe("deny");
    // The audit row: tool, risk, outcome, characters out; never the arguments or the text.
    const row = auditRows().find((a) => a.kind === "tools/call")!;
    expect(row).toMatchObject({ grantId, grantName: "Site office", tool: "knowledge__search", risk: "read", outcome: "ok", chars: text.length });
    expect(JSON.stringify(c.db.prepare("SELECT * FROM web_audit").all())).not.toContain("fire rating");
  });

  it("the Runner itself denies a write from a website in Read-only (webCallVerdict), even by exact id", async () => {
    const runner = new Runner(c.store, new EventBus(c.store), new ProviderRegistry(), (() => {
      const h = new ToolHost();
      h.add(c.servers.files!);
      return h;
    })(), new PermissionEngine(), { sessionIdleMs: 0 });
    const out = await runner.callTool({ toolId: "files__write", args: { path: "a.txt", text: "x" }, projectId: c.projectId, caller: "web", web: { grantId: "wg_x", name: "Web chat 1", mode: "read-only" } });
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/^Not allowed: The web connector is read-only/);
    expect(c.servers.files!.calls).toEqual([]);
  });

  it("the Runner refuses a web call that names a chat, has no project, or uses a loose tool id", async () => {
    const runner = new Runner(c.store, new EventBus(c.store), new ProviderRegistry(), (() => {
      const h = new ToolHost();
      h.add(c.servers.files!);
      return h;
    })(), new PermissionEngine(), { sessionIdleMs: 0 });
    const web = { grantId: "wg_x", name: "Web chat 1", mode: "read-only" as const };
    const chat = c.store.createConversation("Mine", c.projectId);
    await expect(runner.callTool({ toolId: "files__read", args: {}, conversationId: chat.id, caller: "web", web })).rejects.toBeInstanceOf(SendError);
    await expect(runner.callTool({ toolId: "files__read", args: {}, caller: "web", web })).rejects.toBeInstanceOf(SendError);
    await expect(runner.callTool({ toolId: "files__read", args: {}, projectId: c.projectId, caller: "web" })).rejects.toBeInstanceOf(SendError);
    const loose = await runner.callTool({ toolId: "files.read", args: {}, projectId: c.projectId, caller: "web", web });
    expect(loose.isError).toBe(true);
    expect(loose.text).toMatch(/Unknown tool/);
    const ok = await runner.callTool({ toolId: "files__read", args: {}, projectId: c.projectId, caller: "web", web });
    expect(ok.isError).toBe(false);
  });

  it("a 150,000-character result is cut to 100,000 with the read-on line", async () => {
    const { access } = connect();
    const r = (await callTool(access, "drawings__page_text", { size: 150_000 })).json();
    const text = r.result.content[0].text as string;
    expect(text.length).toBeLessThanOrEqual(WEB_LIMITS.maxResultChars);
    expect(text).toMatch(/\[Cut: the result has 150,000 characters; .* Read on with a smaller part/);
  });

  it("the daily data limit: once reached, calls answer the error text", async () => {
    const { access } = connect();
    c.settings.limits.dailyChars = 10_000;
    const first = (await callTool(access, "drawings__page_text", { size: 9_500 })).json();
    expect(first.result.isError).toBeFalsy();
    const second = (await callTool(access, "drawings__page_text", { size: 10 })).json();
    expect(second.result.isError).toBe(true);
    expect(second.result.content[0].text).toMatch(/^Daily data limit reached/);
    // The next day it works again.
    c.state.now += 24 * 60 * 60_000;
    c.listener.calls.reset();
    // A token lasts one hour: connect again.
    const again = connect("Next day");
    expect((await callTool(again.access, "drawings__page_text", { size: 10 })).json().result.isError).toBeFalsy();
  });

  it("harness_status reports the project, Read-only and whether Revit is open", async () => {
    const { access } = connect();
    const text = (await callTool(access, "harness_status")).json().result.content[0].text as string;
    expect(text).toContain("Project: Tower A");
    expect(text).toContain("Mode: Read-only");
    expect(text).toContain("Revit: open");
    c.servers.revit!.hosts = [];
    expect((await callTool(access, "harness_status")).json().result.content[0].text).toContain("Revit: not open");
  });

  it("initialize works stateless, and every request leaves one audit row", async () => {
    const { access } = connect();
    const init = await mcp(access, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.status).toBe(200);
    expect(init.json().result.serverInfo.name).toBe("t3lab-harness");
    expect(init.headers["mcp-session-id"]).toBeUndefined();
    await mcp(access, "tools/list");
    await callTool(access, "harness_status");
    expect(auditRows().map((a) => a.kind).reverse().slice(-3)).toEqual(["mcp", "tools/list", "tools/call"]);
  });

  it("refuses a JSON-RPC batch and a body that is not JSON", async () => {
    const { access } = connect();
    const batch = await send("POST", "/mcp", {
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${access}` },
      body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/list" }, { jsonrpc: "2.0", id: 2, method: "tools/list" }]),
    });
    expect(batch.status).toBe(400);
    const bad = await send("POST", "/mcp", { headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${access}` }, body: "{nope" });
    expect(bad.status).toBe(400);
  });

  it("at most 39 tools plus harness_status", async () => {
    await c.listener.close();
    c.db.close();
    c = await setup({ revitTools: 60 });
    c.settings.toolSets = ["knowledge", "drawings", "revit"];
    const { access } = connect();
    const tools = (await mcp(access, "tools/list")).json().result.tools as { name: string }[];
    expect(tools).toHaveLength(WEB_LIMITS.maxTools);
    expect(tools.at(-1)!.name).toBe("harness_status");
    const listed = webToolList({ tools: { list: () => [], serverInfo: () => [] }, settings: () => c.settings });
    expect(listed.mcp).toHaveLength(1);
    // A tool cut by the cap cannot be called by its id either.
    const r = (await callTool(access, "revit__get_59")).json();
    expect(r.result.isError).toBe(true);
    expect(c.servers.revit!.calls).toEqual([]);
  });
});

describe("limits", () => {
  it("the 61st call in a minute is 429 with Retry-After; a minute later it works", async () => {
    const { access } = connect();
    for (let i = 0; i < WEB_LIMITS.callsPerMinute; i++) expect((await mcp(access, "tools/list")).status).toBe(200);
    const r = await mcp(access, "tools/list");
    expect(r.status).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(auditRows()[0]).toMatchObject({ kind: "mcp", outcome: "http 429" });
    // Another connection has its own count.
    expect((await mcp(connect("Other").access, "tools/list")).status).toBe(200);
    c.state.now += 60_001;
    expect((await mcp(access, "tools/list")).status).toBe(200);
  });

  it("at most 2 calls of one connection at the same time", async () => {
    const { access } = connect();
    const a = callTool(access, "drawings__find");
    const b = callTool(access, "drawings__find");
    // Wait until both reached the tool.
    for (let i = 0; i < 100 && c.servers.drawings!.calls.length < 2; i++) await new Promise((r) => setImmediate(r));
    const third = await mcp(access, "tools/list");
    expect(third.status).toBe(429);
    expect(third.headers["retry-after"]).toBe("1");
    c.release();
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
    expect((await mcp(access, "tools/list")).status).toBe(200);
  });

  it("requests without a token: 30 a minute per address, 300 in all", async () => {
    for (let i = 0; i < WEB_LIMITS.anonymousPerMinute; i++) expect((await send("GET", "/.well-known/oauth-protected-resource")).status).toBe(200);
    const r = await send("GET", "/.well-known/oauth-protected-resource");
    expect(r.status).toBe(429);
    expect(r.headers["retry-after"]).toBeDefined();
    expect((await mcp(undefined, "tools/list")).status).toBe(429);
    // Another address through the tunnel still works.
    expect((await send("GET", "/.well-known/oauth-protected-resource", { headers: { "x-forwarded-for": "198.51.100.1" } })).status).toBe(200);
    c.state.now += 60_001;
    // The total: 300 a minute from all addresses.
    for (let i = 0; i < WEB_LIMITS.anonymousPerMinuteTotal; i++) {
      const s = (await send("GET", "/.well-known/oauth-protected-resource", { headers: { "x-forwarded-for": `198.51.${Math.floor(i / 20)}.${i % 20}` } })).status;
      if (s !== 200) throw new Error(`request ${i}: ${s}`);
    }
    expect((await send("GET", "/.well-known/oauth-protected-resource", { headers: { "x-forwarded-for": "192.0.2.99" } })).status).toBe(429);
    expect(c.listener.limited).toBeGreaterThan(0);
  });

  it("a body over 1 MB is 413, on /mcp and on the OAuth routes", async () => {
    const { access } = connect();
    const big = Buffer.alloc(WEB_LIMITS.maxBodyBytes + 1, 0x20);
    const r = await send("POST", "/mcp", { headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${access}` }, body: big });
    expect(r.status).toBe(413);
    expect(auditRows()[0]).toMatchObject({ kind: "mcp", outcome: "http 413" });
    expect((await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: big })).status).toBe(413);
    expect((await send("POST", "/oauth/token", { headers: { "content-type": "application/x-www-form-urlencoded" }, body: big })).status).toBe(413);
  });

  it("a body that lies about its length is cut at 1 MB too", async () => {
    const { access } = connect();
    const r = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        { host: "127.0.0.1", port: c.port(), method: "POST", path: "/mcp", headers: { host: `127.0.0.1:${c.port()}`, "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${access}`, "transfer-encoding": "chunked" } },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      );
      req.on("error", reject);
      const chunk = Buffer.alloc(256 * 1024, 0x20);
      for (let i = 0; i < 5; i++) req.write(chunk);
      req.end();
    });
    expect(r).toBe(413);
  });

  it("WindowCounter caps its keys", () => {
    const w = new WindowCounter(60_000, 1, 3);
    for (const k of ["a", "b", "c", "d"]) expect(w.take(k, 0)).toBe(0);
    expect(w.take("d", 1)).toBeGreaterThan(0);
  });
});

describe("the OAuth routes over HTTP", () => {
  it("register, sign-in page, Allow at the PC, code, token, refresh, revoke", async () => {
    const reg = await send("POST", "/oauth/register", { headers: { "content-type": "application/json", host: PUBLIC_HOST }, body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude <script>" }) });
    expect(reg.status).toBe(201);
    const clientId = reg.json().client_id as string;

    const verifier = makeVerifier();
    const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeFor(verifier), code_challenge_method: "S256", state: "s1", resource: RESOURCE, scope: "offline_access" });
    const start = await send("GET", `/oauth/authorize?${q}`, { headers: { host: PUBLIC_HOST } });
    expect(start.status).toBe(303);
    const waitPath = start.headers.location!;
    expect(waitPath).toMatch(/^\/oauth\/authorize\/wait\?request=/);

    const page = await send("GET", waitPath, { headers: { host: PUBLIC_HOST } });
    expect(page.status).toBe(200);
    expect(page.headers["content-security-policy"]).toBe(WEB_PAGE_CSP);
    expect(WEB_PAGE_CSP).toContain("default-src 'none'");
    expect(WEB_PAGE_CSP).not.toContain("script-src");
    expect(page.text).not.toContain("<script");
    expect(page.text).not.toContain("<form");
    const [pending] = c.oauth.pendingRequests(c.state.now);
    expect(page.text).toContain(pending!.code);
    expect(page.text).toContain('http-equiv="refresh"');

    c.oauth.allow(pending!.id, { name: "Web chat 1" }, c.state.now);
    const done = await send("GET", waitPath, { headers: { host: PUBLIC_HOST } });
    expect(done.status).toBe(303);
    const back = new URL(done.headers.location!);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    expect(back.searchParams.get("state")).toBe("s1");
    expect(back.searchParams.get("iss")).toBe(PUBLIC);
    const code = back.searchParams.get("code")!;

    const form = (p: Record<string, string>) => new URLSearchParams(p).toString();
    const tok = await send("POST", "/oauth/token", {
      headers: { "content-type": "application/x-www-form-urlencoded", host: PUBLIC_HOST },
      body: form({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT, resource: RESOURCE }),
    });
    expect(tok.status).toBe(200);
    expect(tok.headers["cache-control"]).toBe("no-store");
    expect(tok.headers.pragma).toBe("no-cache");
    const t = tok.json();
    expect(t.token_type).toBe("Bearer");
    expect((await mcp(t.access_token, "tools/list", {}, { host: PUBLIC_HOST })).status).toBe(200);

    // The code works once.
    const again = await send("POST", "/oauth/token", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT }),
    });
    expect(again.status).toBe(400);
    expect(again.json().error).toBe("invalid_grant");
  });

  it("refresh rotates, revoke stops the connection, and the next /mcp call is 401", async () => {
    const { access, refresh } = connect();
    const clientId = c.grants.grants()[0]!.clientId;
    const form = (p: Record<string, string>) => new URLSearchParams(p).toString();
    const r = await send("POST", "/oauth/token", { headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ grant_type: "refresh_token", client_id: clientId, refresh_token: refresh }) });
    expect(r.status).toBe(200);
    const fresh = r.json();
    expect(fresh.refresh_token).not.toBe(refresh);
    expect((await mcp(fresh.access_token, "tools/list")).status).toBe(200);
    const rv = await send("POST", "/oauth/revoke", { headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ token: fresh.refresh_token, client_id: clientId }) });
    expect(rv.status).toBe(200);
    expect((await mcp(fresh.access_token, "tools/list")).status).toBe(401);
    expect(access).toBeTruthy();
  });

  it("the token endpoint takes only a form body", async () => {
    const r = await send("POST", "/oauth/token", { headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token" }) });
    expect(r.status).toBe(400);
    expect(r.json().error).toBe("invalid_request");
  });

  it("a 401 invalid_client that used the Basic header carries WWW-Authenticate: Basic; with the secret in the body it does not", async () => {
    const { client } = c.oauth.createClient({ name: "Gemini", redirectUris: ["https://example.com/cb"] }, c.state.now);
    const basic = await send("POST", "/oauth/token", {
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${client.id}:wrong-secret`).toString("base64")}` },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "t3w_x" }).toString(),
    });
    expect(basic.status).toBe(401);
    expect(basic.json().error).toBe("invalid_client");
    expect(basic.headers["www-authenticate"]).toMatch(/^Basic realm="t3lab-web-connector"/);
    const post = await send("POST", "/oauth/token", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "t3w_x", client_id: client.id, client_secret: "wrong-secret" }).toString(),
    });
    expect(post.status).toBe(401);
    expect(post.headers["www-authenticate"]).toBeUndefined();
    const rv = await send("POST", "/oauth/revoke", {
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${client.id}:wrong`).toString("base64")}` },
      body: new URLSearchParams({ token: "t3w_x" }).toString(),
    });
    expect(rv.status).toBe(401);
    expect(rv.headers["www-authenticate"]).toMatch(/^Basic /);
  });

  it("wrong codes count toward the bad-auth limit at the token endpoint", async () => {
    const clientId = c.oauth.register({ redirect_uris: [REDIRECT] }, c.state.now).client_id;
    const body = new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code: "wrong", code_verifier: "a".repeat(43) }).toString();
    for (let i = 0; i < WEB_LIMITS.badAuthPerWindow; i++) {
      expect((await send("POST", "/oauth/token", { headers: { "content-type": "application/x-www-form-urlencoded" }, body })).status).toBe(400);
    }
    expect((await send("POST", "/oauth/token", { headers: { "content-type": "application/x-www-form-urlencoded" }, body })).status).toBe(429);
  });

  it("'accept new connections' off: register and authorize answer 403", async () => {
    c.state.acceptNew = false;
    const reg = await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    expect(reg.status).toBe(403);
    const auth = await send("GET", "/oauth/authorize?client_id=x&response_type=code");
    expect(auth.status).toBe(403);
    expect(auth.headers["content-type"]).toContain("text/html");
    expect(auth.headers["content-security-policy"]).toBe(WEB_PAGE_CSP);
  });

  it("a redirect URI outside the list is refused at registration; an unknown client never redirects", async () => {
    const reg = await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["https://evil.example.com/cb"] }) });
    expect(reg.status).toBe(400);
    expect(reg.json().error).toBe("invalid_redirect_uri");
    const auth = await send("GET", `/oauth/authorize?client_id=nope&response_type=code&redirect_uri=${encodeURIComponent("https://evil.example.com/cb")}`);
    expect(auth.status).toBe(400);
    expect(auth.headers.location).toBeUndefined();
  });

  it("an error after the client is checked goes back to the website; untrusted text is escaped on the page", async () => {
    const clientId = c.oauth.register({ redirect_uris: [REDIRECT] }, c.state.now).client_id;
    const r = await send("GET", `/oauth/authorize?client_id=${clientId}&response_type=token&state=z`);
    expect(r.status).toBe(303);
    const u = new URL(r.headers.location!);
    expect(u.origin + u.pathname).toBe(REDIRECT);
    expect(u.searchParams.get("error")).toBe("unsupported_response_type");
    const expired = await send("GET", "/oauth/authorize/wait?request=%3Cscript%3E");
    expect(expired.status).toBe(410);
    expect(expired.text).not.toContain("<script>");
  });

  it("no token, code or secret ends up in the audit table or the log", async () => {
    const { access, refresh } = connect();
    await mcp(access, "tools/list");
    await callTool(access, "knowledge__search", { q: access });
    await mcp(`${access}x`, "tools/list");
    const dump = JSON.stringify(c.db.prepare("SELECT * FROM web_audit").all()) + JSON.stringify(c.db.prepare("SELECT * FROM web_token").all()) + c.logs.join("\n");
    expect(dump).not.toContain(access);
    expect(dump).not.toContain(refresh);
    // The token echoed back by a tool is masked (the masker learned it at issue).
    const echoed = (await callTool(access, "knowledge__search", { q: access })).json().result.content[0].text as string;
    expect(echoed).not.toContain(access);
  });
});

describe("CIMD client ids over HTTP", () => {
  const CHATGPT_ID = "https://chatgpt.com/oauth/client.json";
  const CHATGPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
  const doc = (extra: Record<string, unknown> = {}): CimdHttpResponse => ({
    status: 200,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_id: CHATGPT_ID, client_name: "ChatGPT", redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: "none", ...extra }),
  });
  const authorizeQuery = (verifier: string, clientId = CHATGPT_ID, redirect = CHATGPT_REDIRECT) =>
    new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirect, code_challenge: challengeFor(verifier), code_challenge_method: "S256", state: "s9", resource: RESOURCE, scope: "offline_access" });

  it("a ChatGPT-style client signs in without DCR: the redirect carries code, state and the exact iss; tokens work", async () => {
    c.docs.set(CHATGPT_ID, doc());
    const verifier = makeVerifier();
    const start = await send("GET", `/oauth/authorize?${authorizeQuery(verifier)}`, { headers: { host: PUBLIC_HOST } });
    expect(start.status).toBe(303);
    expect(c.fetched).toEqual([CHATGPT_ID]);
    const [pending] = c.oauth.pendingRequests(c.state.now);
    expect(pending).toMatchObject({ clientName: "ChatGPT", clientHost: "chatgpt.com", redirectHost: "chatgpt.com" });
    c.oauth.allow(pending!.id, {}, c.state.now);
    const done = await send("GET", start.headers.location!, { headers: { host: PUBLIC_HOST } });
    const back = new URL(done.headers.location!);
    expect(back.origin + back.pathname).toBe(CHATGPT_REDIRECT);
    expect(back.searchParams.get("iss")).toBe(PUBLIC);
    expect(back.searchParams.get("state")).toBe("s9");
    const tok = await send("POST", "/oauth/token", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: CHATGPT_ID, code: back.searchParams.get("code")!, code_verifier: verifier, redirect_uri: CHATGPT_REDIRECT, resource: RESOURCE }).toString(),
    });
    expect(tok.status).toBe(200);
    expect((await mcp(tok.json().access_token, "tools/list")).status).toBe(200);
    expect(c.grants.client(CHATGPT_ID)?.kind).toBe("cimd");
  });

  it("a refused document shows a page (no redirect) and counts toward the bad-auth limit; then no more fetches", async () => {
    c.docs.set(CHATGPT_ID, doc({ client_id: "https://chatgpt.com/oauth/other.json" }));
    for (let i = 0; i < WEB_LIMITS.badAuthPerWindow; i++) {
      const r = await send("GET", `/oauth/authorize?${authorizeQuery(makeVerifier())}`);
      expect(r.status).toBe(400);
      expect(r.headers.location).toBeUndefined();
      expect(r.headers["content-type"]).toContain("text/html");
      expect(r.text).toContain("does not match its URL");
    }
    // Errors are not cached: each request fetched again, until the limit stops them.
    expect(c.fetched).toHaveLength(WEB_LIMITS.badAuthPerWindow);
    const limited = await send("GET", `/oauth/authorize?${authorizeQuery(makeVerifier())}`);
    expect(limited.status).toBe(429);
    expect(c.fetched).toHaveLength(WEB_LIMITS.badAuthPerWindow);
  });

  it("a host off the allowlist, an http URL or a redirect answer: refused; nothing is fetched for the first two", async () => {
    for (const id of ["https://evil.example.com/client.json", "http://chatgpt.com/oauth/client.json"]) {
      const r = await send("GET", `/oauth/authorize?${authorizeQuery(makeVerifier(), id)}`);
      expect(r.status, id).toBe(400);
      expect(r.headers.location, id).toBeUndefined();
    }
    expect(c.fetched).toEqual([]);
    c.listener.badAuth.reset();
    c.docs.set(CHATGPT_ID, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" }, body: "" });
    const r = await send("GET", `/oauth/authorize?${authorizeQuery(makeVerifier())}`);
    expect(r.status).toBe(400);
    expect(r.text).toContain("redirect");
    expect(r.headers.location).toBeUndefined();
  });

  it("'accept new connections' off: a CIMD sign-in is refused before any fetch", async () => {
    c.state.acceptNew = false;
    c.docs.set(CHATGPT_ID, doc());
    const r = await send("GET", `/oauth/authorize?${authorizeQuery(makeVerifier())}`);
    expect(r.status).toBe(403);
    expect(c.fetched).toEqual([]);
  });

  it("DCR still works next to CIMD", async () => {
    const reg = await send("POST", "/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    expect(reg.status).toBe(201);
    const q = new URLSearchParams({ response_type: "code", client_id: reg.json().client_id, redirect_uri: REDIRECT, code_challenge: challengeFor(makeVerifier()), code_challenge_method: "S256" });
    expect((await send("GET", `/oauth/authorize?${q}`)).status).toBe(303);
    expect(c.fetched).toEqual([]);
  });
});
