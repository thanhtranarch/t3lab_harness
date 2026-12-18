/**
 * The web shell (roadmap/ws-web-shell.md): the page on https://harness.t3lab.space reaches this Core
 * on loopback with the web token; CORS and the private network answer for that origin only; the
 * keychain RPCs hand names and values to the Shell on stdout.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { APS_DEFAULT_CALLBACK_PORT, CORE_PORTS, DEFAULT_LAN_PORT, WEB_CONNECTOR_PORT, WEB_API_LEVEL, WEB_PAIR_FINISH_ROUTE, WEB_PAIR_START_ROUTE, WEB_SHELL_ORIGIN, WEB_SHELL_TOKEN_PREFIX, parseWebPairHash, webPairLink, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { WEB_SHELL_FILE, loadWebShellAccess, resetWebShellToken, webShellOrigins, webShellTokenOk } from "../src/webShell/access.js";
import { SHELL_CMD_LINE, keychainRelay, shellCommand } from "../src/webShell/relay.js";
import { WEB_PAIR_CODE_TRIES, WEB_PAIR_CODE_TTL_MS, WebCodePairing } from "../src/webShell/codePair.js";

let core: Core | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await core?.close();
  core = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function boot(webPairShow?: (code: string) => boolean): Promise<Core> {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  core = await startCore({ ...loadConfig({}), port: 0, token: "secret-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost(), ...(webPairShow ? { webPairShow } : {}) });
  return core;
}

function http(port: number, path: string, method: string, headers: Record<string, string>, send?: unknown): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: send === undefined ? headers : { ...headers, "content-type": "application/json" } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    }).on("error", reject);
    req.end(send === undefined ? undefined : JSON.stringify(send));
  });
}

/** Opens a socket like the web page would: the token in the query and the page's Origin. */
function open(port: number, token: string, origin?: string): Promise<{ ok: true; ws: WebSocket } | { ok: false; status: number }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`, origin ? { origin } : {});
    ws.once("open", () => resolve({ ok: true, ws }));
    ws.once("unexpected-response", (_req, res) => resolve({ ok: false, status: res.statusCode ?? 0 }));
    ws.once("error", () => undefined);
  });
}

let nextId = 1;
function call(ws: WebSocket, method: string, params: unknown): Promise<ServerMessage> {
  const id = nextId++;
  return new Promise((resolve) => {
    const on = (data: WebSocket.RawData) => {
      const m = JSON.parse(String(data)) as ServerMessage & { id?: number };
      if (m.id === id) {
        ws.off("message", on);
        resolve(m);
      }
    };
    ws.on("message", on);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

describe("web shell access", () => {
  it("keeps the web id and token in the data folder, and makes new ones from a broken file", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-ws-"));
    dirs.push(dir);
    const a = loadWebShellAccess(dir, {});
    expect(a.id).toMatch(/^w_/);
    expect(a.token.startsWith(WEB_SHELL_TOKEN_PREFIX)).toBe(true);
    expect(loadWebShellAccess(dir, {})).toMatchObject({ id: a.id, token: a.token });
    const b = resetWebShellToken(dir, a);
    expect(b.id).toBe(a.id);
    expect(b.token).not.toBe(a.token);
    expect(JSON.parse(readFileSync(join(dir, WEB_SHELL_FILE), "utf8"))).toEqual({ id: a.id, token: b.token });
  });

  it("allows the web shell's origin, and only https or loopback extras from T3_WEB_ORIGINS", () => {
    const o = webShellOrigins({ T3_WEB_ORIGINS: "https://preview.example.dev/, http://evil.example, http://127.0.0.1:5173" });
    expect([...o].sort()).toEqual([WEB_SHELL_ORIGIN, "http://127.0.0.1:5173", "https://preview.example.dev"].sort());
    const a = { id: "w_abcdefgh", token: "t3ws_abcdefghijklmnopqrstu", origins: o };
    expect(webShellTokenOk(a, a.token, WEB_SHELL_ORIGIN)).toBe(true);
    expect(webShellTokenOk(a, a.token, "https://other.example")).toBe(false);
    expect(webShellTokenOk(a, a.token, undefined)).toBe(false);
    expect(webShellTokenOk(a, "t3ws_wrong", WEB_SHELL_ORIGIN)).toBe(false);
  });

  it("round-trips the pairing link through the fragment, and refuses a broken one", () => {
    const p = { id: "w_abcdefgh", token: "t3ws_abcdefghijklmnopqrstu", port: 47381 };
    const link = webPairLink(p);
    expect(link.startsWith(`${WEB_SHELL_ORIGIN}/app#core=`)).toBe(true);
    expect(parseWebPairHash(new URL(link).hash)).toEqual(p);
    expect(parseWebPairHash("#core=!!!")).toBeUndefined();
    expect(parseWebPairHash("#nothing")).toBeUndefined();
    const bad = webPairLink({ ...p, token: "stolen-ui-token-xxxxxxxx" });
    expect(parseWebPairHash(new URL(bad).hash)).toBeUndefined();
  });

  it("tries the web shell's ports first", () => {
    expect(CORE_PORTS[0]).toBe(loadConfig({}).preferredPort);
    expect(CORE_PORTS).toHaveLength(10);
    // Never another listener's fixed port: a Core there would take the LAN, connector or sign-in traffic.
    for (const taken of [DEFAULT_LAN_PORT, WEB_CONNECTOR_PORT, APS_DEFAULT_CALLBACK_PORT]) expect(CORE_PORTS).not.toContain(taken);
  });

  it("answers the web shell's preflight and health with CORS for its origin only", async () => {
    const c = await boot();
    const pre = await http(c.port, "/health", "OPTIONS", { origin: WEB_SHELL_ORIGIN, "access-control-request-method": "GET", "access-control-request-private-network": "true" });
    expect(pre.status).toBe(204);
    expect(pre.headers["access-control-allow-origin"]).toBe(WEB_SHELL_ORIGIN);
    expect(pre.headers["access-control-allow-private-network"]).toBe("true");
    const health = await http(c.port, "/health", "GET", { origin: WEB_SHELL_ORIGIN });
    expect(health.headers["access-control-allow-origin"]).toBe(WEB_SHELL_ORIGIN);
    expect(JSON.parse(health.body)).toMatchObject({ ok: true, webApi: WEB_API_LEVEL, webId: c.webShell.id });
    const other = await http(c.port, "/health", "GET", { origin: "https://evil.example" });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("opens a UI socket for the web token from the web origin, and nowhere else", async () => {
    const c = await boot();
    const good = await open(c.port, c.webShell.token, WEB_SHELL_ORIGIN);
    expect(good.ok).toBe(true);
    if (good.ok) {
      // UI scope: a UI-only method answers (no Shell here, so nothing is saved).
      const r = await call(good.ws, "keychain.set", { name: "ANTHROPIC_API_KEY", value: "sk-test" });
      expect(r).toMatchObject({ result: { saved: false } });
      expect(await call(good.ws, "keychain.has", { name: "ANTHROPIC_API_KEY" })).toMatchObject({ result: { exists: true } });
      expect(await call(good.ws, "shell.updateNow", {})).toMatchObject({ result: { sent: false } });
      good.ws.close();
    }
    expect(await open(c.port, c.webShell.token, "https://evil.example")).toEqual({ ok: false, status: 403 });
    expect(await open(c.port, c.webShell.token)).toEqual({ ok: false, status: 401 });
    expect(await open(c.port, "cli-token", WEB_SHELL_ORIGIN)).toEqual({ ok: false, status: 401 });
  });
});

describe("web shell pairing with a code", () => {
  it("shows one code on this PC, keeps it for a while, and uses up a right one", () => {
    let t = 1_000;
    const shown: string[] = [];
    const p = new WebCodePairing((c) => (shown.push(c), true), () => t);
    expect(p.finish("123456")).toEqual({ ok: false, error: "none" });
    expect(p.start()).toEqual({ ok: true, expiresInMs: WEB_PAIR_CODE_TTL_MS });
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatch(/^\d{6}$/);
    t += 5_000;
    p.start();
    expect(shown).toHaveLength(1);
    t += 10_000;
    p.start();
    // Shown again after a while, the same code and the same end time.
    expect(shown).toEqual([shown[0], shown[0]]);
    const code = shown[0]!;
    expect(p.finish(`${code.slice(0, 3)} ${code.slice(3)}`)).toEqual({ ok: true });
    expect(p.finish(code)).toEqual({ ok: false, error: "none" });
  });

  it("throws the code away after too many wrong tries or when it runs out", () => {
    let t = 0;
    let code = "";
    const p = new WebCodePairing((c) => ((code = c), true), () => t);
    p.start();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < WEB_PAIR_CODE_TRIES; i++) expect(p.finish(wrong)).toEqual({ ok: false, error: "wrong" });
    expect(p.finish(code)).toEqual({ ok: false, error: "none" });
    p.start();
    t += WEB_PAIR_CODE_TTL_MS;
    expect(p.finish(code)).toEqual({ ok: false, error: "expired" });
  });

  it("has no code without a Shell to show it", () => {
    expect(new WebCodePairing(() => false).start()).toEqual({ ok: false, error: "no-shell" });
  });

  it("pairs the web page from its origin only, and the token it gets opens the app", async () => {
    let code = "";
    const c = await boot((x) => ((code = x), true));
    const health = JSON.parse((await http(c.port, "/health", "GET", { origin: WEB_SHELL_ORIGIN })).body) as Record<string, unknown>;
    expect(health.webPair).toBe(1);
    expect((await http(c.port, WEB_PAIR_START_ROUTE, "POST", { origin: "https://evil.example" })).status).toBe(403);
    expect((await http(c.port, WEB_PAIR_START_ROUTE, "POST", {})).status).toBe(403);
    expect(code).toBe("");
    const pre = await http(c.port, WEB_PAIR_START_ROUTE, "OPTIONS", { origin: WEB_SHELL_ORIGIN, "access-control-request-method": "POST" });
    expect(pre.status).toBe(204);
    const start = await http(c.port, WEB_PAIR_START_ROUTE, "POST", { origin: WEB_SHELL_ORIGIN });
    expect(start.status).toBe(200);
    expect(code).toMatch(/^\d{6}$/);
    const bad = await http(c.port, WEB_PAIR_FINISH_ROUTE, "POST", { origin: WEB_SHELL_ORIGIN }, { code: code === "000000" ? "111111" : "000000" });
    expect(bad.status).toBe(403);
    expect(JSON.parse(bad.body)).toEqual({ error: "wrong" });
    const evil = await http(c.port, WEB_PAIR_FINISH_ROUTE, "POST", { origin: "https://evil.example" }, { code });
    expect(evil.status).toBe(403);
    const good = await http(c.port, WEB_PAIR_FINISH_ROUTE, "POST", { origin: WEB_SHELL_ORIGIN }, { code });
    expect(good.status).toBe(200);
    expect(JSON.parse(good.body)).toEqual({ id: c.webShell.id, token: c.webShell.token });
    const ws = await open(c.port, c.webShell.token, WEB_SHELL_ORIGIN);
    expect(ws.ok).toBe(true);
    if (ws.ok) ws.ws.close();
  });

  it("has no code pairing without a Shell", async () => {
    const c = await boot();
    const health = JSON.parse((await http(c.port, "/health", "GET", { origin: WEB_SHELL_ORIGIN })).body) as Record<string, unknown>;
    expect(health.webPair).toBeUndefined();
    expect((await http(c.port, WEB_PAIR_START_ROUTE, "POST", { origin: WEB_SHELL_ORIGIN })).status).toBe(403);
  });
});

describe("web shell relay to the Shell", () => {
  it("sends keychain lines only when a Shell runs the Core", () => {
    const lines: string[] = [];
    const r = keychainRelay({ T3_SHELL_SECRETS: "1" }, ["OPENAI_API_KEY"], (l) => void lines.push(l));
    expect(r.has("OPENAI_API_KEY")).toBe(true);
    expect(r.set("GEMINI_API_KEY", "g")).toBe(true);
    r.remove("OPENAI_API_KEY");
    expect(lines).toEqual([
      'T3_SECRET_SET {"name":"GEMINI_API_KEY","value":"g"}\n',
      'T3_SECRET_SET {"name":"OPENAI_API_KEY","value":null}\n',
    ]);
    expect(r.has("OPENAI_API_KEY")).toBe(false);
    const none = keychainRelay({}, [], (l) => void lines.push(l));
    expect(none.set("GEMINI_API_KEY", "g")).toBe(false);
    expect(lines).toHaveLength(2);
  });

  it("sends update now as a shell command line", () => {
    const lines: string[] = [];
    expect(shellCommand({ T3_SHELL_SECRETS: "1" }, (l) => void lines.push(l))("update")).toBe(true);
    expect(lines).toEqual([`${SHELL_CMD_LINE}{"cmd":"update"}\n`]);
    expect(shellCommand({}, (l) => void lines.push(l))("update")).toBe(false);
    expect(shellCommand({ T3_SHELL_SECRETS: "1" }, (l) => void lines.push(l))({ cmd: "pairCode", code: "012345" })).toBe(true);
    expect(lines[1]).toBe(`${SHELL_CMD_LINE}{"cmd":"pairCode","code":"012345"}\n`);
  });
});
