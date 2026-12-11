/**
 * Settings → Network (docs/architecture.md 10.4): a local forward proxy proves that provider
 * requests go through it (plain HTTP and CONNECT, with a company root certificate for TLS
 * inspection), that no-proxy entries and this PC go direct, that the password stays out of
 * files and events, and that programs the Core starts get the same settings.
 */
import Anthropic from "@anthropic-ai/sdk";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";
import net, { type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NetworkState, ProviderAccount, ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { memorySink, type SecretSink } from "../src/aps/secretSink.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { childNetworkEnv, networkEnvFor, parseWindowsProxy, resolveProxy, systemProxyEnv, tunnelAgents, withNetworkEnv } from "../src/net/proxy.js";
import { NetworkService, PROXY_PASSWORD_SECRET } from "../src/net/service.js";
import { AnthropicAdapter } from "../src/providers/anthropic.js";
import { BedrockAdapter } from "../src/providers/bedrock.js";
import { MockAdapter } from "../src/providers/mock.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SecretMasker } from "../src/security/masker.js";
import { ToolHost } from "../src/tools/host.js";

// A test-only root and a server certificate for api.proxy-test.example (valid until 2125). Never trusted outside these tests.
const fixtures = fileURLToPath(new URL("./fixtures/proxy-tls/", import.meta.url));
const CA_FILE = join(fixtures, "ca.pem");

/** What a provider answers, wherever the request arrives (through the proxy or directly). */
function upstream(req: IncomingMessage, res: ServerResponse) {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  res.setHeader("content-type", "application/json");
  if (path.endsWith("/v1/models") && req.headers["anthropic-version"]) {
    return res.end(JSON.stringify({ data: [{ type: "model", id: "claude-proxy-test", display_name: "Proxy test", created_at: "2026-01-01T00:00:00Z" }], has_more: false, first_id: "claude-proxy-test", last_id: "claude-proxy-test" }));
  }
  if (path.endsWith("/models")) return res.end(JSON.stringify({ data: [{ id: "model-via-upstream" }] }));
  if (path.startsWith("/foundation-models")) return res.end(JSON.stringify({ modelSummaries: [{ modelId: "anthropic.proxy-test", modelName: "Proxy test", inputModalities: ["TEXT"], outputModalities: ["TEXT"], responseStreamingSupported: true, inferenceTypesSupported: ["ON_DEMAND"] }] }));
  if (path.startsWith("/inference-profiles")) return res.end(JSON.stringify({ inferenceProfileSummaries: [] }));
  res.statusCode = 204;
  res.end();
}

const listen = (s: Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));

/**
 * A forward proxy for http:// (absolute-form requests) and CONNECT. Every tunnel ends at a local
 * server: port 443 at the TLS server with the test certificate, anything else at the plain one.
 */
async function startProxy() {
  const seen: string[] = [];
  const auth: (string | undefined)[] = [];
  const plain = createServer(upstream);
  const secure = createTlsServer({ key: readFileSync(join(fixtures, "server.key")), cert: readFileSync(join(fixtures, "server.pem")) }, upstream);
  const proxy = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    auth.push(req.headers["proxy-authorization"]);
    upstream(req, res);
  });
  const sockets = new Set<Socket>();
  proxy.on("connection", (s) => (sockets.add(s), s.on("close", () => sockets.delete(s))));
  const ports = { plain: await listen(plain), secure: await listen(secure), proxy: 0 };
  proxy.on("connect", (req: IncomingMessage, client: Socket, head: Buffer) => {
    seen.push(`CONNECT ${req.url}`);
    auth.push(req.headers["proxy-authorization"]);
    const port = req.url?.endsWith(":443") ? ports.secure : ports.plain;
    const up = net.connect(port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) up.write(head);
      up.pipe(client);
      client.pipe(up);
    });
    sockets.add(up);
    up.on("error", () => client.destroy());
    client.on("error", () => up.destroy());
  });
  ports.proxy = await listen(proxy);
  return {
    url: `http://127.0.0.1:${ports.proxy}`,
    seen,
    auth,
    close: async () => {
      for (const s of sockets) s.destroy();
      await Promise.all([proxy, plain, secure].map((s) => new Promise((r) => s.close(r))));
    },
  };
}

/** A server on this PC, reached directly. */
async function startDirect() {
  let hits = 0;
  const s = createServer((req, res) => {
    hits++;
    upstream(req, res);
  });
  const port = await listen(s);
  return { url: `http://127.0.0.1:${port}`, hits: () => hits, close: () => new Promise((r) => s.close(r)) };
}

function recordingSink(): SecretSink & { saved: Map<string, string | null> } {
  const saved = new Map<string, string | null>();
  return { persistence: "keychain", initial: () => undefined, save: (n, v) => void saved.set(n, v), saved };
}

const rpcError = (m: { error: { message: string; code: string } }) => Object.assign(new Error(m.error.message), { code: m.error.code });
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function service(o: Partial<ConstructorParameters<typeof NetworkService>[0]> = {}) {
  const masker = new SecretMasker();
  const n = new NetworkService({ file: null, bundleFile: null, secrets: memorySink(), masker, policy: () => undefined, systemEnv: {}, platform: "linux", ...o });
  n.load();
  await n.apply();
  cleanup.push(() => n.close());
  return { n, masker };
}

describe("a provider request goes through the proxy", () => {
  it("OpenAI-compatible fetch: http:// goes to the proxy as a plain request, never resolved here", async () => {
    const proxy = await startProxy();
    cleanup.push(proxy.close);
    const { n } = await service();
    await n.set({ mode: "manual", url: proxy.url });
    const models = await new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://models.proxy-test.example/v1", apiKey: "sk-test-key-1234" }).listModels();
    expect(models.map((m) => m.id)).toEqual(["model-via-upstream"]);
    expect(proxy.seen).toEqual(["GET http://models.proxy-test.example/v1/models"]);
  });

  it("the Anthropic SDK: https:// through CONNECT, trusting the company root certificate", async () => {
    const proxy = await startProxy();
    cleanup.push(proxy.close);
    const { n } = await service();
    const client = new Anthropic({ apiKey: "sk-ant-test-0000", baseURL: "https://api.proxy-test.example", maxRetries: 0 });
    // Without the root certificate the inspected connection is refused.
    await n.set({ mode: "manual", url: proxy.url });
    await expect(new AnthropicAdapter({ client }).listModels()).rejects.toThrow();
    expect(proxy.seen).toContain("CONNECT api.proxy-test.example:443");
    proxy.seen.length = 0;
    const state = await n.set({ mode: "manual", url: proxy.url, caFile: CA_FILE });
    expect(state.effective).toMatchObject({ caFile: CA_FILE, caCount: 1 });
    const models = await new AnthropicAdapter({ client }).listModels();
    expect(models.map((m) => m.id)).toEqual(["claude-proxy-test"]);
    expect(proxy.seen).toEqual(["CONNECT api.proxy-test.example:443"]);
  });

  it("the AWS SDK (Bedrock) through the tunnel agents", async () => {
    const proxy = await startProxy();
    cleanup.push(proxy.close);
    const { n } = await service();
    await n.set({ mode: "manual", url: proxy.url });
    const adapter = new BedrockAdapter({ region: "us-east-1", credentials: { accessKeyId: "testAccess", secretAccessKey: "testSecret" }, endpoint: "http://bedrock.proxy-test.example" });
    expect((await adapter.listModels()).map((m) => m.id)).toEqual(["anthropic.proxy-test"]);
    expect(proxy.seen.filter((s) => s.startsWith("CONNECT"))).toContain("CONNECT bedrock.proxy-test.example:80");
  });

  it("network.test reports the route and the answer", async () => {
    const proxy = await startProxy();
    cleanup.push(proxy.close);
    const { n } = await service();
    await n.set({ mode: "manual", url: proxy.url });
    expect(await n.test("http://check.proxy-test.example/")).toMatchObject({ ok: true, via: "proxy", status: 204 });
  });
});

describe("NO_PROXY and this PC", () => {
  it("no-proxy entries and loopback addresses never reach the proxy", async () => {
    const proxy = await startProxy();
    const direct = await startDirect();
    cleanup.push(proxy.close, direct.close);
    const { n } = await service();
    await n.set({ mode: "manual", url: proxy.url, noProxy: [".intranet.proxy-test.example", "localhost"] });
    // This PC is always direct (a local Ollama or LM Studio keeps working).
    const local = await new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: `${direct.url}/v1` }).listModels();
    expect(local.map((m) => m.id)).toEqual(["model-via-upstream"]);
    // GET /v1/models, then Ollama's own GET /api/ps and POST /api/show for the one model: all direct.
    expect(direct.hits()).toBe(3);
    // A no-proxy host is looked up and connected to directly: it does not exist, so the request fails here, not at the proxy.
    const err = await new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: "http://wiki.intranet.proxy-test.example/v1" }).listModels().catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(await n.test("http://wiki.intranet.proxy-test.example/")).toMatchObject({ ok: false, via: "direct" });
    // Anything else goes through the proxy.
    await new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://api.proxy-test.example/v1" }).listModels();
    expect(proxy.seen).toEqual(["GET http://api.proxy-test.example/v1/models"]);
  });

  it("system mode uses HTTPS_PROXY / NO_PROXY of the environment the Core started with", async () => {
    const proxy = await startProxy();
    cleanup.push(proxy.close);
    const env = systemProxyEnv({ https_proxy: proxy.url, HTTP_PROXY: proxy.url, NO_PROXY: "skip.proxy-test.example" });
    const { n } = await service({ systemEnv: env });
    expect(n.state().effective).toMatchObject({ mode: "system", source: "env", noProxy: ["skip.proxy-test.example"] });
    await new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://via-env.proxy-test.example/v1" }).listModels();
    expect(proxy.seen).toEqual(["GET http://via-env.proxy-test.example/v1/models"]);
    expect(await n.test("http://skip.proxy-test.example/")).toMatchObject({ via: "direct" });
  });

  it("system mode without a proxy changes nothing", async () => {
    const { n } = await service();
    expect(n.state()).toMatchObject({ settings: { mode: "system" }, effective: { mode: "system", source: "none", noProxy: [] }, managed: false });
    expect(n.customized()).toBe(false);
    expect(childNetworkEnv()).toEqual({});
  });
});

describe("credentials", () => {
  it("the password goes to the keychain, never into network.json, is masked and is sent to the proxy", async () => {
    const proxy = await startProxy();
    cleanup.push(proxy.close);
    const dir = mkdtempSync(join(tmpdir(), "t3-net-"));
    const file = join(dir, "network.json");
    const sink = recordingSink();
    const { n, masker } = await service({ file, secrets: sink });
    const url = proxy.url.replace("http://", "http://alice:p@ss-w0rd!@");
    const state = await n.set({ mode: "manual", url, noProxy: [] });
    expect(sink.saved.get(PROXY_PASSWORD_SECRET)).toBe("p@ss-w0rd!");
    expect(readFileSync(file, "utf8")).not.toContain("p@ss");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ mode: "manual", url: proxy.url.replace("http://", "http://alice@") });
    expect(JSON.stringify(state)).not.toContain("p@ss");
    expect(state.settings).toMatchObject({ url: proxy.url.replace("http://", "http://alice:••••@"), hasPassword: true });
    expect(state.effective.proxy).toBe(proxy.url.replace("http://", "http://alice:••••@"));
    expect(masker.mask(`proxy said no to ${url}`)).not.toContain("p@ss-w0rd!");
    await new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://auth.proxy-test.example/v1" }).listModels();
    expect(proxy.auth.at(-1)).toBe(`Basic ${Buffer.from("alice:p@ss-w0rd!").toString("base64")}`);
    // Saving again with •••• keeps the password; a new one replaces it; no user name drops it.
    await n.set({ mode: "manual", url: state.settings.url! });
    expect(sink.saved.get(PROXY_PASSWORD_SECRET)).toBe("p@ss-w0rd!");
    await n.set({ mode: "manual", url: proxy.url.replace("http://", "http://alice:n3w-secret@") });
    expect(sink.saved.get(PROXY_PASSWORD_SECRET)).toBe("n3w-secret");
    await n.set({ mode: "manual", url: proxy.url });
    expect(sink.saved.get(PROXY_PASSWORD_SECRET)).toBeNull();
    expect((await n.set({ mode: "system" })).settings).toEqual({ mode: "system" });
  });

  it("a short password is still masked inside an address", async () => {
    const { n, masker } = await service({ policy: () => ({ mode: "manual", url: "http://it:pw1@proxy.corp.example:3128" }) });
    expect(n.state().effective.proxy).toBe("http://it:••••@proxy.corp.example:3128");
    expect(masker.mask("failed: http://it:pw1@proxy.corp.example:3128")).not.toContain("pw1");
  });
});

describe("the IT policy's proxy", () => {
  it("wins over the user's settings, which cannot be changed", async () => {
    const { n } = await service({ policy: () => ({ mode: "manual", url: "http://proxy.corp.example:3128", noProxy: [".corp.example"] }) });
    expect(n.state()).toMatchObject({ managed: true, effective: { mode: "manual", source: "policy", proxy: "http://proxy.corp.example:3128", noProxy: [".corp.example"] } });
    await expect(n.set({ mode: "system" })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("programs the Core starts", () => {
  it("get the proxy, NO_PROXY and one certificate bundle for Node, uv and Python", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-net-"));
    const bundle = join(dir, "network", "ca-bundle.pem");
    const { n } = await service({ bundleFile: bundle });
    await n.set({ mode: "manual", url: "http://proxy.corp.example:3128", noProxy: ["build.corp.example"], caFile: CA_FILE });
    const env = childNetworkEnv();
    expect(env).toMatchObject({
      HTTPS_PROXY: "http://proxy.corp.example:3128", https_proxy: "http://proxy.corp.example:3128", HTTP_PROXY: "http://proxy.corp.example:3128",
      NO_PROXY: "localhost,127.0.0.1,::1,build.corp.example", no_proxy: "localhost,127.0.0.1,::1,build.corp.example",
      NODE_USE_ENV_PROXY: "1", NODE_EXTRA_CA_CERTS: bundle, SSL_CERT_FILE: bundle, REQUESTS_CA_BUNDLE: bundle,
    });
    // The bundle has Node's roots plus the company's.
    const text = readFileSync(bundle, "utf8");
    expect(text).toContain(readFileSync(CA_FILE, "utf8").trim().split("\n")[1]);
    expect(text.match(/BEGIN CERTIFICATE/g)!.length).toBeGreaterThan(50);
    // Replaced in every letter case (Windows has one name for both).
    expect(withNetworkEnv({ Https_Proxy: "old", PATH: "/bin" })).toMatchObject({ HTTPS_PROXY: "http://proxy.corp.example:3128", PATH: "/bin" });
    expect(withNetworkEnv({ Https_Proxy: "old" })).not.toHaveProperty("Https_Proxy");
    // Back to the system proxy: nothing set, the bundle removed.
    await n.set({ mode: "system" });
    expect(childNetworkEnv()).toEqual({});
    expect(existsSync(bundle)).toBe(false);
  });

  it("on Windows only the upper-case names are set; an environment proxy is inherited as it is", () => {
    const p = resolveProxy({ user: { mode: "manual", url: "http://p:1" }, env: {} });
    expect(Object.keys(networkEnvFor(p, undefined, "win32")).sort()).toEqual(["HTTPS_PROXY", "HTTP_PROXY", "NODE_USE_ENV_PROXY", "NO_PROXY"]);
    expect(networkEnvFor(resolveProxy({ user: { mode: "system" }, env: { httpsProxy: "http://p:1" } }), undefined, "linux")).toEqual({});
  });

  it("a root certificate file that cannot be used is reported and the proxy still applies", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-net-"));
    writeFileSync(join(dir, "bad.pem"), "not a certificate");
    const { n } = await service();
    const s = await n.set({ mode: "manual", url: "http://proxy.corp.example:3128", caFile: join(dir, "bad.pem") });
    expect(s.effective).toMatchObject({ proxy: "http://proxy.corp.example:3128", caError: expect.stringMatching(/no PEM certificate/) });
    expect((await n.set({ mode: "system", caFile: join(dir, "missing.pem") })).effective.caError).toMatch(/cannot be read/);
  });
});

describe("the Windows proxy settings", () => {
  const reg = readFileSync(join(fileURLToPath(new URL("./fixtures/reg/", import.meta.url)), "internet-settings.txt"), "utf8");
  it("reads ProxyEnable, ProxyServer and ProxyOverride; a PAC file is reported, not used", () => {
    expect(parseWindowsProxy(reg)).toEqual({ url: "http://proxy.corp.example:8080", noProxy: ["*.corp.example", "10.*"], pac: "http://wpad.corp.example/wpad.dat" });
    expect(parseWindowsProxy(reg.replace(/ProxyEnable(\s+)REG_DWORD(\s+)0x1/, "ProxyEnable$1REG_DWORD$20x0"))).toEqual({ noProxy: ["*.corp.example", "10.*"], pac: "http://wpad.corp.example/wpad.dat" });
    expect(parseWindowsProxy("    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    http=web:80;https=secure:8443;ftp=f:21\n").url).toBe("http://secure:8443");
  });

  it("system mode uses them when the environment has no proxy", async () => {
    const { n } = await service({ platform: "win32", readWindowsProxy: async () => reg });
    expect(n.state().effective).toMatchObject({ mode: "system", source: "windows", proxy: "http://proxy.corp.example:8080" });
    expect(childNetworkEnv()).toMatchObject({ HTTPS_PROXY: "http://proxy.corp.example:8080" });
  });
});

describe("tunnel agents", () => {
  it("connect directly for this PC and through CONNECT otherwise", async () => {
    const proxy = await startProxy();
    const direct = await startDirect();
    cleanup.push(proxy.close, direct.close);
    const { httpAgent } = tunnelAgents(() => ({ proxy: resolveProxy({ user: { mode: "manual", url: proxy.url }, env: {} }) }));
    cleanup.push(() => httpAgent.destroy());
    const get = (url: string) => new Promise<number>((resolve, reject) => request(url, { agent: httpAgent }, (res) => (res.resume(), resolve(res.statusCode ?? 0))).on("error", reject).end());
    expect(await get(`${direct.url}/x`)).toBe(204);
    expect(proxy.seen).toEqual([]);
    expect(await get("http://tunnel.proxy-test.example/x")).toBe(204);
    expect(proxy.seen).toEqual(["CONNECT tunnel.proxy-test.example:80"]);
  });
});

describe("through the Core", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  it("network.set over the API sends the next provider request through the proxy; network.* is for the desktop only", async () => {
    const proxy = await startProxy();
    cleanup.push(proxy.close);
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
    providers.add({ id: "openai", kind: "openai", label: "OpenAI", credential: "env", where: "cloud" } as ProviderAccount, new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://llm.proxy-test.example/v1", apiKey: "sk-test-key-1234" }));
    core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost() });
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once("open", r));
    let id = 0;
    const call = async (method: string, params: unknown = {}) => {
      const my = ++id;
      ws.send(JSON.stringify({ id: my, method, params }));
      for (let i = 0; i < 500; i++) {
        const m = inbox.find((x) => "id" in x && x.id === my);
        if (m) return "result" in m ? m.result : Promise.reject(rpcError(m as { error: { message: string; code: string } }));
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`no answer to ${method}`);
    };
    expect(((await call("network.get")) as NetworkState).effective.source).toBe("none");
    await call("network.set", { settings: { mode: "manual", url: proxy.url } });
    const models = (await call("provider.models", { accountId: "openai" })) as { id: string }[];
    expect(models.map((m) => m.id)).toEqual(["model-via-upstream"]);
    expect(proxy.seen).toEqual(["GET http://llm.proxy-test.example/v1/models"]);
    await expect(call("network.set", { settings: { mode: "manual" } })).rejects.toMatchObject({ code: "bad_request" });
    ws.close();
    const cli = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=cli-token`);
    const answer = new Promise<string>((r) => cli.on("message", (d) => {
      const m = JSON.parse(String(d)) as ServerMessage;
      if ("id" in m && "error" in m) r(m.error.code);
    }));
    await new Promise((r) => cli.once("open", r));
    cli.send(JSON.stringify({ id: 1, method: "network.get", params: {} }));
    expect(await answer).toBe("forbidden");
    cli.close();
  });
});
