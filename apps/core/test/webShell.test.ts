/**
 * The web shell (roadmap/ws-web-shell.md): the page on https://harness.t3lab.space reaches this Core
 * on loopback with the web token; CORS and the private network answer for that origin only; the
 * keychain RPCs hand names and values to the Shell on stdout.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { APS_DEFAULT_CALLBACK_PORT, CORE_PORTS, DEFAULT_LAN_PORT, WEB_CONNECTOR_PORT, WEB_API_LEVEL, WEB_SHELL_ORIGIN, WEB_SHELL_TOKEN_PREFIX, parseWebPairHash, webPairLink, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { WEB_SHELL_FILE, loadWebShellAccess, resetWebShellToken, webShellOrigins, webShellTokenOk } from "../src/webShell/access.js";
import { SHELL_CMD_LINE, keychainRelay, shellCommand } from "../src/webShell/relay.js";

let core: Core | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await core?.close();
  core = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function boot(): Promise<Core> {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  core = await startCore({ ...loadConfig({}), port: 0, token: "secret-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost() });
  return core;
}

function http(port: number, path: string, method: string, headers: Record<string, string>): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let body = "";
      res.on("data", (c) => (body += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    }).on("error", reject).end();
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
  });
});
