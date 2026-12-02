/**
 * P1: the Core does not die on a bad URL, a bad WebSocket frame or a failing shutdown step.
 * A crash here shows up as an unhandled error, which fails the vitest run.
 */
import { request } from "node:http";
import { connect as netConnect } from "node:net";
import type { ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot(): Promise<Core> {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  core = await startCore({ ...loadConfig({}), port: 0, token: "secret-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost() });
  return core;
}

/** A raw request line, so the client does not tidy up "//" the way fetch would. */
function raw(port: number, target: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const s = netConnect(port, "127.0.0.1", () => s.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
    let buf = "";
    s.on("data", (c) => (buf += String(c)));
    s.on("error", reject);
    s.on("close", () => resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(buf)?.[1] ?? 0), body: buf }));
  });
}

function get(port: number, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, method: "GET" }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    }).on("error", reject).end();
  });
}

describe("server hardening (P1)", () => {
  it("/health?runs=1 says how many runs are going, for the Shell's keep-running-while-busy close", async () => {
    const c = await boot();
    const body = (await raw(c.port, "/health?runs=1")).body;
    expect(JSON.parse(/\{.*\}/.exec(body)![0])).toMatchObject({ ok: true, activeRuns: 0 });
    const plain = (await raw(c.port, "/health")).body;
    expect(plain).not.toContain("activeRuns");
  });

  it("answers 400 to a request target that is not a URL, and stays up", async () => {
    const c = await boot();
    for (const target of ["//", "//x:y"]) {
      const r = await raw(c.port, target);
      expect(r.status, target).toBe(400);
    }
    expect(await get(c.port, "/health")).toBe(200);
  });

  it("refuses an upgrade with a target that is not a URL, and stays up", async () => {
    const c = await boot();
    const s = netConnect(c.port, "127.0.0.1");
    s.on("error", () => {});
    await new Promise<void>((r) => s.once("connect", () => r()));
    s.write(`GET // HTTP/1.1\r\nHost: 127.0.0.1:${c.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
    await sleep(100);
    s.destroy();
    expect(await get(c.port, "/health")).toBe(200);
  });

  it("keeps the Core and the socket alive on frames that are not requests", async () => {
    const c = await boot();
    const ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws?token=secret-token`);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    for (const frame of ["null", "[]", '"x"', "42", "true", "{", Buffer.from([0xff, 0xfe, 0x80])]) ws.send(frame);
    await sleep(100);
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.send(JSON.stringify({ id: 1, method: "no.such.method", params: {} }));
    for (let i = 0; i < 200 && !inbox.some((m) => "id" in m && m.id === 1); i++) await sleep(10);
    expect(inbox.find((m) => "id" in m && m.id === 1)).toMatchObject({ error: { code: "unknown_method" } });
    ws.close();
    expect(await get(c.port, "/health")).toBe(200);
  });

  it("close() still ends the agent sessions and stops the tools when a step throws", async () => {
    const c = await boot();
    const closeSessions = vi.spyOn(c.runner, "closeSessions");
    const stopAll = vi.spyOn(c.tools, "stopAll");
    vi.spyOn(c.server, "close").mockRejectedValue(new Error("boom"));
    await c.close();
    expect(closeSessions).toHaveBeenCalled();
    expect(stopAll).toHaveBeenCalled();
    core = undefined;
  });
});
