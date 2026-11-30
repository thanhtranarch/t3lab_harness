import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { IdempotencyCache, IdempotencyConflict } from "../src/api/idempotency.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

describe("IdempotencyCache (P3)", () => {
  it("runs once per key, shares a request in flight and keeps callers apart", async () => {
    const c = new IdempotencyCache();
    let runs = 0;
    const fn = async () => ++runs;
    const [a, b] = await Promise.all([c.run("ui", "chat.send", "k-12345678", { t: 1 }, fn), c.run("ui", "chat.send", "k-12345678", { t: 1 }, fn)]);
    expect([a, b, runs]).toEqual([1, 1, 1]);
    expect(await c.run("ui", "chat.send", "k-12345678", { t: 1 }, fn)).toBe(1);
    expect(await c.run("device:x", "chat.send", "k-12345678", { t: 1 }, fn)).toBe(2);
    await expect(c.run("ui", "chat.send", "k-12345678", { t: 2 }, fn)).rejects.toBeInstanceOf(IdempotencyConflict);
  });

  it("forgets failures and expired keys", async () => {
    let now = 0;
    const c = new IdempotencyCache(() => now, 1000);
    await expect(c.run("ui", "m", "k-12345678", {}, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await c.run("ui", "m", "k-12345678", {}, async () => "ok")).toBe("ok");
    now = 5000;
    expect(await c.run("ui", "m", "k-12345678", {}, async () => "again")).toBe("again");
  });
});

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

function call(ws: WebSocket, id: number, method: string, params: unknown): Promise<{ result?: { runId: string }; error?: { message: string } }> {
  return new Promise((resolve) => {
    const on = (d: WebSocket.RawData) => {
      const m = JSON.parse(String(d));
      if (m.id === id) { ws.off("message", on); resolve(m); }
    };
    ws.on("message", on);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

describe("clientRequestId over the API", () => {
  it("a resent chat.send with the same key starts one run, from any connection of the same caller", async () => {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost() });
    const conv = core.store.createConversation("t");
    const open = async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${core!.port}/ws?token=ui-token`);
      await new Promise((r) => ws.once("open", r));
      return ws;
    };
    const a = await open();
    const params = { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "hello", clientRequestId: "req-0001-abcd" };
    const first = await call(a, 1, "chat.send", params);
    a.close();
    const b = await open();
    const again = await call(b, 1, "chat.send", params);
    expect(again.result?.runId).toBe(first.result?.runId);
    const other = await call(b, 2, "chat.send", { ...params, text: "different" });
    expect(other.error?.message).toMatch(/already used/);
    await new Promise((r) => setTimeout(r, 200));
    const userMessages = core.store.events(conv.id, 0, ["message.created"]).filter((e) => (e.payload as { role?: string }).role === "user");
    expect(userMessages).toHaveLength(1);
    b.close();
  });
});
