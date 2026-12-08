/**
 * The web connector's service and RPCs (roadmap/f-web-chats.md F.4.1, F.5.2, F.6.3; task W07):
 * saving and loading web-connector.json, the switch opening and closing the listener, the IT
 * policy keeping it closed, the 15-minute "accept new" timer, Allow / Deny / Revoke (a revoked
 * connection's next /mcp call is 401), and the RPC scopes over a real Core (UI token yes; CLI token
 * and paired device no). The clock is a parameter: no test sleeps for it.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEVICE_NEVER_METHODS,
  POLICY_OFF_MESSAGE,
  WEB_GEMINI_REDIRECT_PATTERNS,
  WEB_REDIRECT_URIS,
  WebConnectorRequestSchemas,
  type ItPolicy,
  type ServerMessage,
  type WebClient,
  type WebConnectorStatus,
  type WebPendingRequest,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { USER_ONLY_METHODS } from "../src/api/server.js";
import { challengeFor, makeVerifier } from "../src/aps/pkce.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { SELF_TEST_HEADER, type SelfTestFetch } from "../src/web/address.js";
import { WebGrantStore } from "../src/web/grants.js";
import { WEB_ACCEPT_NEW_MS, WebConnectorService, type WebConnectorServiceDeps } from "../src/web/service.js";

const PUBLIC = "https://pc.example.ts.net";
const RESOURCE = `${PUBLIC}/mcp`;
const REDIRECT = WEB_REDIRECT_URIS[0]!;
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const dir = () => mkdtempSync(join(tmpdir(), "t3-webrpc-"));

// ---------- Service on its own ----------

interface Rig {
  svc: WebConnectorService;
  db: Db;
  clock: { now: number };
  policy: { allowed: boolean };
  file: string | null;
  port: () => number;
}
const rigs: Rig[] = [];
const afterBoth: (() => Promise<void>)[] = [];

function rig(o: { file?: string | null; fetch?: SelfTestFetch; exec?: WebConnectorServiceDeps["exec"]; env?: NodeJS.ProcessEnv } = {}): Rig {
  const db = openDatabase(":memory:");
  const clock = { now: T0 };
  const policy = { allowed: true };
  const file = o.file === undefined ? join(dir(), "web-connector.json") : o.file;
  const svc = new WebConnectorService({
    file,
    store: new WebGrantStore(db),
    tools: new ToolHost(),
    callTool: async () => ({ text: "", isError: false, durationMs: 0, conversationId: "c" }),
    allowed: () => policy.allowed,
    version: "0.0.0-test",
    port: 0,
    now: () => clock.now,
    log: () => {},
    env: o.env ?? { PATH: "" },
    ...(o.fetch ? { fetch: o.fetch } : {}),
    ...(o.exec ? { exec: o.exec } : {}),
  });
  const r: Rig = { svc, db, clock, policy, file, port: () => svc.listener.listeningPort! };
  rigs.push(r);
  return r;
}

afterEach(async () => {
  for (const f of afterBoth.splice(0)) await f();
  for (const r of rigs.splice(0)) {
    await r.svc.close();
    r.db.close();
  }
});

const http = (r: Rig, path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${r.port()}${path}`, init);

/** A connection made through the OAuth functions of W03 (the HTTP flow has its own test). */
function signIn(r: Rig, name = "Web chat 1"): { access: string; grantId: string; requestId: string } {
  const client = r.svc.oauth.register({ redirect_uris: [REDIRECT], client_name: "Claude" }, r.clock.now).client_id;
  const verifier = makeVerifier();
  const start = r.svc.oauth.startAuthorize(
    { response_type: "code", client_id: client, redirect_uri: REDIRECT, code_challenge: challengeFor(verifier), code_challenge_method: "S256", resource: RESOURCE, scope: "offline_access" },
    r.clock.now,
  );
  const { grant } = r.svc.allow(start.requestId, name, "read-only");
  const status = r.svc.oauth.authorizeStatus(start.requestId, r.clock.now);
  if (status.status !== "done") throw new Error("the sign-in did not finish");
  const code = new URL(status.redirect).searchParams.get("code")!;
  const t = r.svc.oauth.exchangeCode({ grant_type: "authorization_code", client_id: client, code, code_verifier: verifier, redirect_uri: REDIRECT, resource: RESOURCE }, r.clock.now);
  return { access: t.access_token, grantId: grant.id, requestId: start.requestId };
}

const listTools = (r: Rig, token: string) =>
  http(r, "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });

async function turnOn(r: Rig) {
  await r.svc.setEnabled(true, true);
  await r.svc.setAddress("custom", PUBLIC);
}

describe("web-connector.json: saving and loading", () => {
  it("is off by default and saves the switch, address, route, tool sets, project, mode and limit", async () => {
    const r = rig();
    expect(r.svc.status()).toMatchObject({ state: "off", listening: false, allowed: true });
    expect(r.svc.settings()).toMatchObject({ enabled: false, acceptNew: false, mode: "read-only" });
    expect(existsSync(r.file!)).toBe(false);

    await turnOn(r);
    r.svc.setTools({ toolSets: ["knowledge", "files", "files"], dailyChars: 50_000, mode: "read-only" });
    const saved = JSON.parse(readFileSync(r.file!, "utf8"));
    expect(saved).toMatchObject({ enabled: true, publicUrl: PUBLIC, route: "custom", toolSets: ["knowledge", "files"], limits: { dailyChars: 50_000 } });

    // A new service (a restart) reads the same file; the listener comes back on sync().
    const again = rig({ file: r.file });
    expect(again.svc.settings()).toMatchObject({ enabled: true, publicUrl: PUBLIC, route: "custom", toolSets: ["knowledge", "files"], limits: { dailyChars: 50_000 } });
    expect(again.svc.status().listening).toBe(false);
    await again.svc.sync();
    expect(again.svc.status()).toMatchObject({ listening: true, state: "ready", connectorUrl: RESOURCE });
  });

  it("never saves 'accept new connections': it is off after a restart", async () => {
    const r = rig();
    await turnOn(r);
    r.svc.acceptNew(true);
    r.svc.setTools({ toolSets: ["knowledge"] });
    expect(JSON.parse(readFileSync(r.file!, "utf8")).acceptNew).toBe(false);
    expect(rig({ file: r.file }).svc.settings().acceptNew).toBe(false);
  });

  it("a file that does not load leaves the connector off and says why", async () => {
    const file = join(dir(), "web-connector.json");
    writeFileSync(file, JSON.stringify({ enabled: true, toolSets: ["nope"] }));
    const bad = rig({ file });
    expect(bad.svc.loadError).toMatch(/web-connector\.json was not loaded/);
    await bad.svc.sync();
    expect(bad.svc.status()).toMatchObject({ state: "off", listening: false });
    expect(bad.svc.status().error).toMatch(/not loaded/);
    writeFileSync(file, "{ broken");
    expect(rig({ file }).svc.loadError).toMatch(/not loaded/);
  });

  it("an in-memory service (no file) writes nothing", async () => {
    const r = rig({ file: null });
    await turnOn(r);
    expect(r.svc.settings().enabled).toBe(true);
  });

  it("refuses an address that is not https on port 443, and a project that does not exist", async () => {
    const r = rig();
    await expect(r.svc.setAddress("custom", "http://pc.example.com")).rejects.toMatchObject({ code: "bad_request" });
    await expect(r.svc.setAddress("custom", "https://pc.example.com:8443")).rejects.toMatchObject({ code: "bad_request" });
    await expect(r.svc.setAddress("custom", undefined)).rejects.toMatchObject({ code: "bad_request" });
    const r2 = rig();
    const svc = new WebConnectorService({ ...(r2.svc as unknown as { d: WebConnectorServiceDeps }).d, project: () => undefined, file: null });
    expect(() => svc.setTools({ projectId: "p_none", toolSets: [] })).toThrow(/No project/);
  });
});

describe("the switch and the listener", () => {
  it("opens the listener when turned on and closes it when turned off; tokens are kept", async () => {
    const r = rig();
    await turnOn(r);
    r.svc.acceptNew(true);
    expect(r.svc.listener.listening).toBe(true);
    const { access } = signIn(r);
    expect((await listTools(r, access)).status).toBe(200);
    const port = r.port();

    await r.svc.setEnabled(false, false);
    expect(r.svc.listener.listening).toBe(false);
    expect(r.svc.status()).toMatchObject({ state: "off", listening: false });
    await expect(fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST" })).rejects.toThrow();

    // On again: the same token works (F.4.4).
    await r.svc.setEnabled(true, true);
    expect(r.svc.listener.listening).toBe(true);
    expect((await listTools(r, access)).status).toBe(200);
  });

  it("turning it on needs the notice tick", async () => {
    const r = rig();
    await expect(r.svc.setEnabled(true, false)).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/notice/i) });
    expect(r.svc.listener.listening).toBe(false);
    expect(r.svc.settings().enabled).toBe(false);
  });

  it("the IT policy 'off' refuses the switch, and closes a running listener and denies waiting sign-ins", async () => {
    const r = rig();
    r.policy.allowed = false;
    await expect(r.svc.setEnabled(true, true)).rejects.toMatchObject({ code: "forbidden" });
    expect(r.svc.status()).toMatchObject({ state: "policy-off", allowed: false, listening: false });

    r.policy.allowed = true;
    await turnOn(r);
    r.svc.acceptNew(true);
    const client = r.svc.oauth.register({ redirect_uris: [REDIRECT] }, r.clock.now).client_id;
    r.svc.oauth.startAuthorize({ response_type: "code", client_id: client, redirect_uri: REDIRECT, code_challenge: challengeFor(makeVerifier()), code_challenge_method: "S256", resource: RESOURCE }, r.clock.now);
    expect(r.svc.pending()).toHaveLength(1);
    expect(r.svc.listener.listening).toBe(true);

    r.policy.allowed = false;
    await r.svc.sync();
    expect(r.svc.listener.listening).toBe(false);
    expect(r.svc.pending()).toEqual([]);
    expect(r.svc.oauth.pendingRequests(r.clock.now)).toEqual([]);
    expect(r.svc.settings().acceptNew).toBe(false);
    expect(r.svc.status().state).toBe("policy-off");
    // The user's switch stays on, so it returns with the policy.
    expect(r.svc.settings().enabled).toBe(true);

    r.policy.allowed = true;
    await r.svc.sync();
    expect(r.svc.listener.listening).toBe(true);
  });

  it("a switch that is off stays closed when the policy allows it again", async () => {
    const r = rig();
    r.policy.allowed = false;
    await r.svc.sync();
    r.policy.allowed = true;
    await r.svc.sync();
    expect(r.svc.listener.listening).toBe(false);
  });

  it("a port in use is shown as an error and does not throw", async () => {
    const a = rig();
    await turnOn(a);
    const b = new WebConnectorService({ ...(a.svc as unknown as { d: WebConnectorServiceDeps }).d, file: null, port: a.port() });
    afterBoth.push(() => b.close());
    await b.setEnabled(true, true);
    expect(b.listener.listening).toBe(false);
    expect(b.status().error).toMatch(/in use/);
  });
});

describe("accept new connections, Allow, Deny and Revoke", () => {
  it("is on for 15 minutes, then turns itself off; it needs the connector on", async () => {
    const r = rig();
    expect(() => r.svc.acceptNew(true)).toThrow(/Turn the web connector on first/);
    await turnOn(r);
    const s = r.svc.acceptNew(true);
    expect(s.settings.acceptNew).toBe(true);
    expect(s.acceptNewUntil).toBe(new Date(T0 + WEB_ACCEPT_NEW_MS).toISOString());
    r.clock.now = T0 + WEB_ACCEPT_NEW_MS - 1;
    r.svc.tick();
    expect(r.svc.settings().acceptNew).toBe(true);
    r.clock.now = T0 + WEB_ACCEPT_NEW_MS;
    r.svc.tick();
    expect(r.svc.settings().acceptNew).toBe(false);
    expect(r.svc.status().acceptNewUntil).toBeUndefined();
    // Registration answers 403 once it is off.
    const reg = await http(r, "/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    expect(reg.status).toBe(403);
    expect(r.svc.acceptNew(false).settings.acceptNew).toBe(false);
  });

  it("tells the UI when a sign-in waits and when it is answered; Allow and Deny work", async () => {
    const r = rig();
    await turnOn(r);
    r.svc.acceptNew(true);
    const events: WebPendingRequest[][] = [];
    r.svc.onPendingChange((p) => events.push(p));
    const client = r.svc.oauth.register({ redirect_uris: [REDIRECT], client_name: "Claude" }, r.clock.now).client_id;
    const start = (v: string) =>
      r.svc.oauth.startAuthorize({ response_type: "code", client_id: client, redirect_uri: REDIRECT, code_challenge: challengeFor(v), code_challenge_method: "S256", resource: RESOURCE }, r.clock.now);
    const one = start(makeVerifier());
    r.svc.tick();
    expect(events).toHaveLength(1);
    expect(events[0]![0]).toMatchObject({ id: one.requestId, code: one.code, clientName: "Claude", redirectHost: "claude.ai" });
    r.svc.tick();
    expect(events).toHaveLength(1);

    expect(r.svc.allow(one.requestId, "Office", "read-only").grant).toMatchObject({ name: "Office", mode: "read-only" });
    expect(events).toHaveLength(2);
    expect(events[1]).toEqual([]);
    expect(() => r.svc.allow(one.requestId, "Again", "read-only")).toThrow(/expired|already/);

    const two = start(makeVerifier());
    r.svc.tick();
    expect(r.svc.deny(two.requestId)).toEqual({ ok: true });
    expect(r.svc.status().pending).toEqual([]);
    expect(r.svc.status().grants.map((g) => g.name)).toEqual(["Office"]);
    expect(r.svc.audit(20).map((e) => e.kind)).toEqual(expect.arrayContaining(["oauth.allowed", "oauth.denied"]));
  });

  it("revoke makes the next /mcp call 401; revoke all does it for every connection", async () => {
    const r = rig();
    await turnOn(r);
    r.svc.acceptNew(true);
    const a = signIn(r, "One");
    const b = signIn(r, "Two");
    expect((await listTools(r, a.access)).status).toBe(200);
    expect((await listTools(r, b.access)).status).toBe(200);

    expect(r.svc.revoke(a.grantId)).toEqual({ ok: true });
    const denied = await listTools(r, a.access);
    expect(denied.status).toBe(401);
    expect(denied.headers.get("www-authenticate")).toContain(`resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource"`);
    expect((await listTools(r, b.access)).status).toBe(200);

    expect(r.svc.revokeAll().revoked).toBe(1);
    expect((await listTools(r, b.access)).status).toBe(401);
    expect(r.svc.revoke("nope")).toEqual({ ok: false });
    expect(r.svc.status().grants.every((g) => g.revokedAt)).toBe(true);
  });

  it("the connector offers the ticked sets only (setTools)", async () => {
    const r = rig();
    await turnOn(r);
    r.svc.acceptNew(true);
    const { access } = signIn(r);
    const names = async () => ((await (await listTools(r, access)).json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    // No tool servers in this rig: only harness_status.
    expect(await names()).toEqual(["harness_status"]);
    expect(r.svc.setTools({ toolSets: [] }).tools).toEqual([]);
  });
});

describe("the address: self-test and Funnel", () => {
  it("the self-test passes only when the answer carries this Harness's value", async () => {
    let seen: string | undefined;
    const r = rig({
      fetch: async (_url, init) => {
        seen = init.headers[SELF_TEST_HEADER];
        return { ok: true, status: 200, headers: { get: (n) => (n === SELF_TEST_HEADER ? seen! : null) } };
      },
    });
    await expect(r.svc.test()).rejects.toMatchObject({ code: "bad_request" });
    await turnOn(r);
    expect((await r.svc.test()).result).toBe("ready");
    expect(r.svc.status()).toMatchObject({ state: "ready", selfTest: { result: "ready" } });

    const wrong = rig({ fetch: async () => ({ ok: true, status: 200, headers: { get: () => "other" } }) });
    await turnOn(wrong);
    expect((await wrong.svc.test()).result).toBe("wrong-address");
    expect(wrong.svc.status().state).toBe("unreachable");
    // A new address clears the result.
    await wrong.svc.setAddress("custom", "https://other.example.com");
    expect(wrong.svc.status().selfTest).toBeUndefined();
  });

  it("the listener echoes the self-test value only while a test runs and only the same value", async () => {
    const r = rig();
    await turnOn(r);
    const path = "/.well-known/oauth-protected-resource";
    expect((await http(r, path, { headers: { [SELF_TEST_HEADER]: "guess" } })).headers.get(SELF_TEST_HEADER)).toBeNull();
    const svc = r.svc as unknown as { nonce?: string };
    svc.nonce = "abc123";
    expect((await http(r, path, { headers: { [SELF_TEST_HEADER]: "abc123" } })).headers.get(SELF_TEST_HEADER)).toBe("abc123");
    expect((await http(r, path, { headers: { [SELF_TEST_HEADER]: "guess" } })).headers.get(SELF_TEST_HEADER)).toBeNull();
    svc.nonce = undefined;
  });

  it("Funnel runs its commands only from the action, and says when Tailscale is missing", async () => {
    const calls: string[] = [];
    const bin = join(dir(), "tailscale");
    writeFileSync(bin, "");
    const r = rig({
      env: { T3_TAILSCALE: bin, PATH: "" },
      exec: async (_f, args) => {
        calls.push(args.join(" "));
        if (args[0] === "status") return { stdout: JSON.stringify({ BackendState: "Running", Self: { DNSName: "pc.tail1.ts.net." } }), stderr: "" };
        if (args[0] === "funnel" && args[1] === "status") {
          const port = r.svc.listener.listeningPort ?? 0;
          return { stdout: JSON.stringify({ AllowFunnel: { "pc.tail1.ts.net:443": true }, Web: { "pc.tail1.ts.net:443": { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } } } }), stderr: "" };
        }
        return { stdout: "", stderr: "" };
      },
    });
    expect(calls).toEqual([]);
    expect(r.svc.status().funnel).toMatchObject({ available: true, command: expect.stringContaining("tailscale funnel --bg http://127.0.0.1:") });
    await turnOn(r);
    const s = await r.svc.funnel("start");
    expect(calls.some((c) => c.startsWith("funnel --bg http://127.0.0.1:"))).toBe(true);
    expect(s).toMatchObject({ funnel: { running: true }, settings: { route: "funnel", publicUrl: "https://pc.tail1.ts.net" }, connectorUrl: "https://pc.tail1.ts.net/mcp" });
    expect((await r.svc.funnel("stop")).funnel?.running).toBe(false);
    expect(calls).toContain("funnel --https=443 off");

    const none = rig();
    expect((await none.svc.funnel("start")).error).toMatch(/Tailscale is not installed/);
  });
});

// ---------- RPC scopes over a real Core ----------

const cores: Core[] = [];
afterEach(async () => {
  for (const c of cores.splice(0)) await c.close();
});

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async <T = unknown>(method: string, params: unknown = {}): Promise<T> => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 2000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw Object.assign(new Error(`${m.error.code}: ${m.error.message}`), { code: m.error.code });
        return (m as { result: T }).result;
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

async function boot(o: { policy?: ItPolicy } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const c = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" },
    { db: ":memory:", providers, tools, ...(o.policy ? { policy: o.policy } : {}), remote: { env: { PATH: "" } }, webConnector: { port: 0 } },
  );
  cores.push(c);
  const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
  await ui.open;
  return { c, ui };
}

const ALL = Object.keys(WebConnectorRequestSchemas);
const SAMPLE: Record<string, unknown> = {
  "webConnector.setEnabled": { enabled: true, noticeAccepted: true },
  "webConnector.setAddress": { route: "custom", publicUrl: PUBLIC },
  "webConnector.funnel": { action: "stop" },
  "webConnector.acceptNew": { on: true },
  "webConnector.allow": { requestId: "r1", name: "Office" },
  "webConnector.deny": { requestId: "r1" },
  "webConnector.setTools": { toolSets: ["knowledge"] },
  "webConnector.revoke": { grantId: "g1" },
  "webConnector.createClient": { name: "Gemini", preset: "gemini" },
  "webConnector.deleteClient": { clientId: "t3m_x" },
};

describe("webConnector.* RPC scopes", () => {
  it("every method is UI-only and on the device never-list", () => {
    expect(ALL).toHaveLength(16);
    for (const m of ALL) {
      expect(USER_ONLY_METHODS.has(m as never), m).toBe(true);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
    }
  });

  it("the CLI token and a paired device cannot call any method; the UI token can", async () => {
    const { c, ui } = await boot();
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;

    const { code } = await ui.call<{ code: string }>("devices.pairStart");
    const pair = await fetch(`http://127.0.0.1:${c.port}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name: "Phone" }) });
    const { token } = (await pair.json()) as { token: string };
    const tk = await fetch(`http://127.0.0.1:${c.port}/api/ticket`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    const { ticket } = (await tk.json()) as { ticket: string };
    const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
    await dev.open;

    for (const m of ALL) {
      await expect(cli.call(m, SAMPLE[m] ?? {}), `cli ${m}`).rejects.toMatchObject({ code: "forbidden" });
      await expect(dev.call(m, SAMPLE[m] ?? {}), `device ${m}`).rejects.toMatchObject({ code: "forbidden" });
    }
    const st = await ui.call<WebConnectorStatus>("webConnector.status");
    expect(st).toMatchObject({ state: "off", allowed: true, listening: false });
    expect(c.webConnector.settings().enabled).toBe(false);
    cli.ws.close();
    dev.ws.close();
  });

  it("setEnabled without the tick is refused; with it the listener opens, and the UI is told about a waiting sign-in", async () => {
    const { c, ui } = await boot();
    await expect(ui.call("webConnector.setEnabled", { enabled: true })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("webConnector.setEnabled", { enabled: true, noticeAccepted: false })).rejects.toMatchObject({ code: "bad_request" });
    expect((await ui.call<WebConnectorStatus>("webConnector.status")).listening).toBe(false);

    const on = await ui.call<WebConnectorStatus>("webConnector.setEnabled", { enabled: true, noticeAccepted: true });
    expect(on).toMatchObject({ state: "needs-address", listening: true });
    const addr = await ui.call<WebConnectorStatus>("webConnector.setAddress", { route: "custom", publicUrl: PUBLIC });
    expect(addr).toMatchObject({ state: "ready", connectorUrl: RESOURCE });
    await expect(ui.call("webConnector.setAddress", { route: "custom", publicUrl: "http://x.example.com" })).rejects.toMatchObject({ code: "bad_request" });
    expect((await ui.call<WebConnectorStatus>("webConnector.acceptNew", { on: true })).settings.acceptNew).toBe(true);

    const client = c.webConnector.oauth.register({ redirect_uris: [REDIRECT], client_name: "Claude" }, Date.now()).client_id;
    const start = c.webConnector.oauth.startAuthorize({ response_type: "code", client_id: client, redirect_uri: REDIRECT, code_challenge: challengeFor(makeVerifier()), code_challenge_method: "S256", resource: RESOURCE }, Date.now());
    c.webConnector.tick();
    const msg = await untilMessage(ui, "webConnector");
    expect(msg).toMatchObject({ type: "webConnector", pending: [{ id: start.requestId, code: start.code }] });
    expect(await ui.call<WebPendingRequest[]>("webConnector.pending")).toHaveLength(1);

    const grant = await ui.call<{ grant: { id: string; name: string } }>("webConnector.allow", { requestId: start.requestId, name: "Office" });
    expect(grant.grant.name).toBe("Office");
    expect((await ui.call<WebConnectorStatus>("webConnector.status")).grants).toHaveLength(1);
    expect(await ui.call("webConnector.revoke", { grantId: grant.grant.id })).toEqual({ ok: true });
    expect((await ui.call<unknown[]>("webConnector.audit", { limit: 5 })).length).toBeGreaterThan(0);
    expect(await ui.call("webConnector.revokeAll")).toEqual({ revoked: 0 });
    const off = await ui.call<WebConnectorStatus>("webConnector.setEnabled", { enabled: false });
    expect(off).toMatchObject({ state: "off", listening: false });
  });

  it("makes a Gemini client with a secret shown once, lists it without the secret, and deletes it (W13)", async () => {
    const { c, ui } = await boot();
    const made = await ui.call<{ client: WebClient; clientSecret: string }>("webConnector.createClient", { name: "Gemini", preset: "gemini" });
    expect(made.client).toMatchObject({ kind: "manual", name: "Gemini", redirectUris: [...WEB_GEMINI_REDIRECT_PATTERNS] });
    expect(made.clientSecret).toMatch(/^t3s_/);
    const list = await ui.call<WebClient[]>("webConnector.clients");
    expect(list.map((x) => x.id)).toEqual([made.client.id]);
    expect(JSON.stringify(list)).not.toContain(made.clientSecret);
    const st = await ui.call<WebConnectorStatus>("webConnector.status");
    expect(st.clients.map((x) => x.id)).toEqual([made.client.id]);
    expect(JSON.stringify(st)).not.toContain(made.clientSecret);
    // A DCR client is not listed and cannot be deleted here.
    const dcr = "t3c_registered";
    c.webConnector.store.addClient({ id: dcr, kind: "dcr", name: "Claude", redirectUris: [REDIRECT], createdAt: Date.now() });
    expect((await ui.call<WebClient[]>("webConnector.clients")).map((x) => x.id)).toEqual([made.client.id]);
    await expect(ui.call("webConnector.deleteClient", { clientId: dcr })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("webConnector.createClient", { redirectUris: [] })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("webConnector.createClient", { redirectUris: ["http://x.example.com/cb"] })).rejects.toMatchObject({ code: "bad_request" });
    expect(await ui.call("webConnector.deleteClient", { clientId: made.client.id })).toEqual({ ok: true });
    await expect(ui.call("webConnector.deleteClient", { clientId: made.client.id })).rejects.toMatchObject({ code: "not_found" });
    expect(await ui.call("webConnector.clients")).toEqual([]);
  });

  it("with the IT policy off, every method but status answers the policy text", async () => {
    const { c, ui } = await boot({ policy: { webConnector: "off" } });
    const st = await ui.call<WebConnectorStatus>("webConnector.status");
    expect(st).toMatchObject({ allowed: false, state: "policy-off", listening: false, grants: [], pending: [] });
    for (const m of ALL.filter((x) => x !== "webConnector.status")) {
      await expect(ui.call(m, SAMPLE[m] ?? {}), m).rejects.toThrow(POLICY_OFF_MESSAGE);
    }
    expect(c.webConnector.listener.listening).toBe(false);
  });

  it("a policy change at run time closes the listener at once and opens it again only if the switch is on", async () => {
    const { c, ui } = await boot();
    await ui.call("webConnector.setEnabled", { enabled: true, noticeAccepted: true });
    expect(c.webConnector.listener.listening).toBe(true);
    await c.policy.update({ webConnector: "off" });
    expect(c.webConnector.listener.listening).toBe(false);
    expect((await ui.call<WebConnectorStatus>("webConnector.status")).state).toBe("policy-off");
    await c.policy.update({});
    expect(c.webConnector.listener.listening).toBe(true);
    await ui.call("webConnector.setEnabled", { enabled: false });
    await c.policy.update({ webConnector: "off" });
    await c.policy.update({});
    expect(c.webConnector.listener.listening).toBe(false);
  });
});

async function untilMessage(ui: ReturnType<typeof connect>, type: string): Promise<ServerMessage> {
  for (let i = 0; i < 400; i++) {
    const m = ui.inbox.find((x) => "type" in x && x.type === type);
    if (m) return m;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`no ${type} message`);
}
