import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BusEvent, HealthResult, ProviderAccount, ServerMessage, StreamEvent } from "@t3lab/protocol";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { CustomServers, keyRefFor } from "../src/providers/servers.js";
import { ToolHost } from "../src/tools/host.js";

/** A tiny OpenAI-compatible server on 127.0.0.1: GET /v1/models and streaming POST /v1/chat/completions. */
interface Fake {
  url: string;
  seen: { path: string; auth: string | undefined; body?: Record<string, unknown> }[];
  close(): Promise<void>;
}

async function fakeServer(opts: { key?: string } = {}): Promise<Fake> {
  const seen: Fake["seen"] = [];
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let s = "";
      req.on("data", (c) => (s += String(c)));
      req.on("end", () => resolve(s));
    });
  const server: Server = createServer(async (req, res) => {
    const raw = await readBody(req);
    const entry: Fake["seen"][number] = { path: `${req.method} ${req.url}`, auth: req.headers.authorization };
    if (raw) entry.body = JSON.parse(raw) as Record<string, unknown>;
    seen.push(entry);
    if (opts.key && req.headers.authorization !== `Bearer ${opts.key}`) return void res.writeHead(401).end("bad key");
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "qwen3-8b-q4" }, { id: "llama-3.3-70b" }] }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunks = [{ choices: [{ delta: { content: "Level 3 " } }] }, { choices: [{ delta: { content: "has 4 grids." }, finish_reason: "stop" }] }, { choices: [], usage: { prompt_tokens: 9, completion_tokens: 5 } }];
      for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen, close: () => new Promise((r) => server.close(() => r())) };
}

const noSecrets = { get: () => undefined };

describe("OpenAICompatibleAdapter against a real local HTTP server", () => {
  let fake: Fake;
  beforeAll(async () => {
    fake = await fakeServer({ key: "sk-local" });
  });
  afterAll(() => fake.close());

  it("lists models from the server and streams a chat", async () => {
    const a = new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: fake.url, apiKey: "sk-local" });
    expect((await a.listModels()).map((m) => m.id)).toEqual(["qwen3-8b-q4", "llama-3.3-70b"]);
    const out: StreamEvent[] = [];
    for await (const e of a.chat({ model: "qwen3-8b-q4", messages: [{ role: "user", parts: [{ type: "text", text: "grids on L3?" }] }] })) out.push(e);
    expect(out.filter((e) => e.type === "text_delta").map((e) => (e as { text: string }).text).join("")).toBe("Level 3 has 4 grids.");
    expect(out).toContainEqual({ type: "usage", inputTokens: 9, outputTokens: 5 });
    expect(out.at(-1)).toEqual({ type: "finish", reason: "stop" });
    expect(fake.seen.at(-1)?.body).toMatchObject({ model: "qwen3-8b-q4", stream: true });
  });

  it("reports a wrong key and a server that is down", async () => {
    expect(await new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: fake.url, apiKey: "wrong" }).healthCheck()).toMatchObject({ ok: false, detail: expect.stringMatching(/401/) });
    const down = await fakeServer();
    const url = down.url;
    await down.close();
    expect(await new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }).healthCheck()).toMatchObject({ ok: false, detail: expect.stringMatching(/Could not reach .*ECONNREFUSED/) });
  });
});

describe("CustomServers store", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "t3-srv-"));

  it("adds, persists and removes servers, and never writes the key", () => {
    const file = join(dir(), "accounts.json");
    const reg = new ProviderRegistry();
    const s = new CustomServers(reg, noSecrets, file);
    const a = s.add({ label: "Office GPU", baseUrl: "http://192.168.1.20:8000/v1/", apiKey: "sk-very-secret-123" });
    expect(a).toMatchObject({ kind: "openai-compatible", label: "Office GPU", baseUrl: "http://192.168.1.20:8000/v1", where: "lan", credential: "session", custom: true });
    expect(a.id).toMatch(/^srv-office-gpu-[0-9a-f]{4}$/);
    expect(a.keyRef).toBe(keyRefFor(a.id));
    const b = s.add({ label: "Gateway", baseUrl: "https://llm.example.com/v1" });
    expect(b).toMatchObject({ where: "cloud", credential: "none" });
    expect(reg.list().map((x) => x.id)).toEqual([a.id, b.id]);

    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("sk-very-secret-123");
    expect(JSON.parse(text).servers).toHaveLength(2);

    // A new Core reads the list back. The session key is gone; a key from the secret source is used instead.
    const reg2 = new ProviderRegistry();
    new CustomServers(reg2, { get: (n) => (n === a.keyRef ? "sk-from-keychain" : undefined) }, file).load();
    expect(reg2.list()).toMatchObject([{ id: a.id, credential: "env", where: "lan" }, { id: b.id, credential: "none", where: "cloud" }]);

    expect(s.remove(a.id)).toBe(true);
    expect(s.remove("srv-nope")).toBe(false);
    expect(reg.list().map((x) => x.id)).toEqual([b.id]);
    expect(JSON.parse(readFileSync(file, "utf8")).servers.map((x: { id: string }) => x.id)).toEqual([b.id]);
  });

  it("keeps everything in memory without a file", () => {
    const reg = new ProviderRegistry();
    const s = new CustomServers(reg, noSecrets, null);
    s.add({ label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" });
    expect(reg.list()).toMatchObject([{ where: "this-pc" }]);
  });

  it("validates the address, the where override and keys over plain http", () => {
    const s = new CustomServers(new ProviderRegistry(), noSecrets, null);
    expect(() => s.add({ label: "x", baseUrl: "ftp://10.0.0.2/v1" })).toThrow(/Only http/);
    expect(() => s.add({ label: "x", baseUrl: "http://a:b@10.0.0.2/v1" })).toThrow(/user name or password/);
    expect(() => s.add({ label: "x", baseUrl: "http://llm.example.com/v1", apiKey: "k" })).toThrow(/https/);
    // An office server with a public-looking name can be marked as office network.
    expect(s.add({ label: "x", baseUrl: "http://gpu.office.example.com/v1", where: "lan", apiKey: "k" })).toMatchObject({ where: "lan" });
    expect(s.add({ label: "x", baseUrl: "http://10.1.1.1/v1", where: "cloud" })).toMatchObject({ where: "cloud" });
    // This PC cannot be changed.
    expect(s.add({ label: "x", baseUrl: "http://localhost:8080/v1", where: "cloud" })).toMatchObject({ where: "this-pc" });
  });

  it("sets a broken accounts.json aside instead of losing it", () => {
    const file = join(dir(), "accounts.json");
    writeFileSync(file, "{ not json");
    const s = new CustomServers(new ProviderRegistry(), noSecrets, file);
    s.load();
    expect(s.loadError).toMatch(/could not be read/);
    expect(existsSync(`${file}.bad`)).toBe(true);
  });
});

describe("Model server RPCs", () => {
  let core: Core | undefined;
  let fake: Fake;
  beforeAll(async () => {
    fake = await fakeServer();
  });
  afterAll(() => fake.close());
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  async function boot() {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost() });
    return core;
  }

  function connect(port: number, token: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    const inbox: ServerMessage[] = [];
    let next = 1;
    ws.on("message", (d) => inbox.push(JSON.parse(String(d)) as ServerMessage));
    const call = async (method: string, params: unknown = {}): Promise<unknown> => {
      const id = next++;
      ws.send(JSON.stringify({ id, method, params }));
      for (let i = 0; i < 500; i++) {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (m) {
          if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
          return (m as { result: unknown }).result;
        }
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`no answer to ${method}`);
    };
    return { ws, inbox, call, open: new Promise((r) => ws.once("open", r)) };
  }

  it("adds a server without calling it, tests it, chats with it and removes it", async () => {
    const c = await boot();
    const ui = connect(c.port, "ui-token");
    await ui.open;
    const before = fake.seen.length;

    await expect(ui.call("provider.addServer", { label: "Bad", baseUrl: "ftp://x" })).rejects.toThrow(/bad_request: Only http/);
    const a = (await ui.call("provider.addServer", { label: "llama.cpp", baseUrl: fake.url })) as ProviderAccount;
    expect(a).toMatchObject({ custom: true, where: "this-pc", baseUrl: fake.url });
    expect(fake.seen.length).toBe(before); // adding calls nothing

    const list = (await ui.call("providers.list")) as ProviderAccount[];
    expect(list.map((x) => x.id)).toEqual(["mock", a.id]);
    expect((await ui.call("provider.testServer", { baseUrl: fake.url })) as HealthResult).toMatchObject({ ok: true, detail: "2 models available" });
    expect((await ui.call("provider.health", { accountId: a.id })) as HealthResult).toMatchObject({ ok: true });
    expect(((await ui.call("provider.models", { accountId: a.id })) as { id: string }[]).map((m) => m.id)).toEqual(["qwen3-8b-q4", "llama-3.3-70b"]);

    const conv = (await ui.call("conversation.create")) as { id: string };
    await ui.call("events.subscribe", { conversationId: conv.id });
    await ui.call("chat.send", { conversationId: conv.id, accountId: a.id, model: "qwen3-8b-q4", text: "grids on L3?" });
    const events = () => ui.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    for (let i = 0; i < 300 && !events().some((e) => e.type === "run.finished"); i++) await new Promise((r) => setTimeout(r, 10));
    const text = events()
      .filter((e) => e.type === "message.delta")
      .map((e) => (e.payload as { text?: string }).text ?? "")
      .join("");
    expect(text).toContain("Level 3 has 4 grids.");

    await expect(ui.call("provider.removeServer", { accountId: "mock" })).rejects.toThrow(/not_found/);
    expect(await ui.call("provider.removeServer", { accountId: a.id })).toEqual({ ok: true });
    expect(((await ui.call("providers.list")) as ProviderAccount[]).map((x) => x.id)).toEqual(["mock"]);
    ui.ws.close();
  });

  it("never sends the key back and refuses account editing to the CLI token", async () => {
    const c = await boot();
    const ui = connect(c.port, "ui-token");
    await ui.open;
    await ui.call("provider.addServer", { label: "Keyed", baseUrl: "http://10.0.0.9:8000/v1", apiKey: "sk-should-not-leak" });
    expect(JSON.stringify(ui.inbox)).not.toContain("sk-should-not-leak");
    ui.ws.close();

    const cli = connect(c.port, "cli-token");
    await cli.open;
    for (const m of ["provider.addServer", "provider.removeServer", "provider.testServer"])
      await expect(cli.call(m, { label: "x", baseUrl: fake.url, accountId: "x" })).rejects.toThrow(/forbidden/);
    cli.ws.close();
  });
});
