/**
 * Proxy and TLS for everything the Core sends (docs/architecture.md 10.4, docs/it-deployment.md 7).
 *
 * - The Core's own fetch (Anthropic and OpenAI SDK calls, Gemini, Vertex, Azure, APS, web pages):
 *   Node's fetch does not read HTTPS_PROXY by itself (checked on Node 22.23.5), so the Core installs
 *   an undici dispatcher with setGlobalDispatcher. Both SDKs call globalThis.fetch, which uses it.
 * - The AWS SDK (Bedrock) uses node:https, not fetch: it gets agents from tunnelAgents() below.
 * - Programs the Core starts get the same settings as environment variables (childNetworkEnv).
 */
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { Agent as HttpAgent, request as httpRequest, type AgentOptions, type ClientRequestArgs } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import net, { type Socket } from "node:net";
import type { Duplex } from "node:stream";
import tls from "node:tls";
import { Agent, Dispatcher, ProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { bypassesProxy, maskProxyUrl, proxyWithoutCredentials, type ProxySettings, type ProxySource } from "@t3lab/protocol";

/** The proxy variables of the environment the Core started with (the system proxy on Linux and macOS, and on Windows when set). */
export interface SystemProxyEnv {
  httpsProxy?: string;
  httpProxy?: string;
  noProxy?: string;
}

/** Reads HTTPS_PROXY / HTTP_PROXY / NO_PROXY (either case) from an environment. */
export function systemProxyEnv(env: NodeJS.ProcessEnv): SystemProxyEnv {
  const pick = (...names: string[]) => names.map((n) => env[n]?.trim()).find((v) => !!v);
  const httpsProxy = pick("HTTPS_PROXY", "https_proxy");
  const httpProxy = pick("HTTP_PROXY", "http_proxy");
  const noProxy = pick("NO_PROXY", "no_proxy");
  return { ...(httpsProxy ? { httpsProxy } : {}), ...(httpProxy ? { httpProxy } : {}), ...(noProxy ? { noProxy } : {}) };
}

/**
 * The static proxy of the Windows Internet settings (`reg query "HKCU\Software\Microsoft\Windows\
 * CurrentVersion\Internet Settings"`): ProxyEnable, ProxyServer and ProxyOverride. A PAC file
 * (AutoConfigURL) or automatic detection (WPAD) is not read: set a manual proxy for those.
 */
export function parseWindowsProxy(regOutput: string): { url?: string; noProxy: string[]; pac?: string } {
  const value = (name: string) => new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.*)$`, "im").exec(regOutput)?.[1]?.trim();
  const pac = value("AutoConfigURL");
  const enabled = value("ProxyEnable");
  const server = value("ProxyServer");
  const override = value("ProxyOverride") ?? "";
  // "<local>" means host names without a dot; NO_PROXY cannot say that, and this PC is always direct.
  const noProxy = override.split(";").map((s) => s.trim()).filter((s) => s && s !== "<local>");
  if (!enabled || !/^(0x)?0*1$/i.test(enabled) || !server) return { noProxy, ...(pac ? { pac } : {}) };
  // "host:port" for every protocol, or "http=host:port;https=host:port;ftp=…".
  let addr = server;
  if (server.includes("=")) {
    const parts = Object.fromEntries(server.split(";").map((p) => p.split("=").map((s) => s.trim()) as [string, string]));
    addr = parts.https ?? parts.http ?? "";
  }
  if (!addr) return { noProxy, ...(pac ? { pac } : {}) };
  return { url: /^https?:\/\//i.test(addr) ? addr : `http://${addr}`, noProxy, ...(pac ? { pac } : {}) };
}

/** What is in force, after the policy, the user's settings and the system proxy. */
export interface EffectiveProxy {
  mode: "system" | "manual";
  source: ProxySource;
  /** The proxy with its credentials, or undefined for a direct connection. */
  url?: string;
  noProxy: string[];
  caFile?: string;
  systemCa?: boolean;
  /** A Windows PAC file that is not used (shown in Settings). */
  pac?: string;
}

/**
 * The proxy in force: the IT policy's `proxy`, else the user's settings; "system" is HTTPS_PROXY /
 * HTTP_PROXY from the environment, else the Windows Internet settings, else a direct connection.
 */
export function resolveProxy(o: { policy?: ProxySettings; user: ProxySettings; userPassword?: string; env: SystemProxyEnv; windows?: { url?: string; noProxy: string[]; pac?: string } }): EffectiveProxy {
  const s = o.policy ?? o.user;
  const source: ProxySource = o.policy ? "policy" : "user";
  const tls = { ...(s.caFile ? { caFile: s.caFile } : {}), ...(s.systemCa ? { systemCa: true } : {}) };
  if (s.mode === "manual" && s.url) {
    let url = s.url;
    if (!o.policy && o.userPassword) {
      const u = new URL(url);
      if (u.username) {
        u.password = encodeURIComponent(o.userPassword);
        url = u.href.replace(/\/$/, "");
      }
    }
    return { mode: "manual", source, url, noProxy: s.noProxy ?? [], ...tls };
  }
  const envProxy = o.env.httpsProxy ?? o.env.httpProxy;
  if (envProxy) return { mode: "system", source: "env", url: envProxy, noProxy: splitNoProxy(o.env.noProxy), ...tls };
  if (o.windows?.url) return { mode: "system", source: "windows", url: o.windows.url, noProxy: o.windows.noProxy, ...tls, ...(o.windows.pac ? { pac: o.windows.pac } : {}) };
  return { mode: "system", source: o.policy ? "policy" : "none", noProxy: [], ...tls, ...(o.windows?.pac ? { pac: o.windows.pac } : {}) };
}

export const splitNoProxy = (v: string | undefined): string[] => (v ?? "").split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);

/** Certificates to trust: Node's own (with NODE_EXTRA_CA_CERTS), the PC's store when asked, and the file's. */
export interface TrustStore {
  /** undefined: Node's defaults, nothing added. */
  ca?: string[];
  caCount?: number;
  caError?: string;
}

/** The PEM certificates of a file; throws with a readable reason. */
export function readPemCertificates(file: string): string[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    throw new Error(`The root certificate file ${file} cannot be read (${(err as NodeJS.ErrnoException).code ?? String(err)}).`);
  }
  const pems = text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  if (!pems.length) throw new Error(`The root certificate file ${file} has no PEM certificate (-----BEGIN CERTIFICATE-----). Export it as Base-64 (PEM).`);
  for (const p of pems) {
    try {
      new X509Certificate(p);
    } catch {
      throw new Error(`The root certificate file ${file} has a certificate that cannot be read.`);
    }
  }
  return pems;
}

type CaKind = "default" | "system";
const caCertificates = (kind: CaKind): string[] => {
  const get = (tls as unknown as { getCACertificates?: (k: CaKind) => string[] }).getCACertificates;
  if (get) return get(kind);
  return kind === "default" ? [...tls.rootCertificates] : [];
};

export function trustStore(p: Pick<EffectiveProxy, "caFile" | "systemCa">, read: (file: string) => string[] = readPemCertificates): TrustStore {
  if (!p.caFile && !p.systemCa) return {};
  let extra: string[] = [];
  let caError: string | undefined;
  if (p.caFile) {
    try {
      extra = read(p.caFile);
    } catch (err) {
      caError = err instanceof Error ? err.message : String(err);
    }
  }
  if (!extra.length && !p.systemCa) return { ...(caError ? { caError } : {}) };
  const ca = [...new Set([...caCertificates("default"), ...(p.systemCa ? caCertificates("system") : []), ...extra])];
  return { ca, ...(p.caFile && !caError ? { caCount: extra.length } : {}), ...(caError ? { caError } : {}) };
}

/** Sends a request through the proxy or directly, by host (the no-proxy list). */
class RoutingDispatcher extends Dispatcher {
  constructor(
    private readonly direct: Dispatcher,
    private readonly proxied: Dispatcher | undefined,
    private readonly noProxy: string[],
  ) {
    super();
  }

  route(origin: string | URL): "proxy" | "direct" {
    if (!this.proxied) return "direct";
    const u = new URL(origin);
    const port = Number(u.port) || (u.protocol === "https:" ? 443 : 80);
    return bypassesProxy(u.hostname, port, this.noProxy) ? "direct" : "proxy";
  }

  override dispatch(opts: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandlers): boolean {
    const target = this.route(String(opts.origin)) === "proxy" ? this.proxied! : this.direct;
    return target.dispatch(opts, handler);
  }

  override async close(): Promise<void> {
    await Promise.all([this.direct.close(), this.proxied?.close()]);
  }

  override async destroy(): Promise<void> {
    await Promise.all([this.direct.destroy(), this.proxied?.destroy()]);
  }
}

/** The dispatcher for these settings, or undefined when Node's default does the same (no proxy, no extra CA). */
export function makeDispatcher(p: EffectiveProxy, store: TrustStore): RoutingDispatcher | undefined {
  if (!p.url && !store.ca) return undefined;
  const tlsOpts = store.ca ? { ca: store.ca } : {};
  const direct = new Agent({ connect: tlsOpts });
  // proxyTunnel false: http:// requests go to the proxy as plain requests; https:// through CONNECT
  // (many company proxies allow CONNECT to port 443 only).
  const proxied = p.url ? new ProxyAgent({ uri: p.url, proxyTunnel: false, requestTls: tlsOpts, proxyTls: tlsOpts }) : undefined;
  return new RoutingDispatcher(direct, proxied, p.noProxy);
}

let original: Dispatcher | undefined;
let installed: RoutingDispatcher | undefined;

/** Puts the dispatcher in force for every fetch of this process (undefined: Node's default again). */
export function installDispatcher(d: RoutingDispatcher | undefined): void {
  original ??= getGlobalDispatcher();
  const prev = installed;
  installed = d;
  setGlobalDispatcher(d ?? original);
  // Requests already on their way finish on the old one.
  void prev?.close().catch(() => {});
}

/** "proxy" or "direct": how a fetch to this address goes now. */
export function routeOf(url: string): "proxy" | "direct" {
  return installed?.route(url) ?? "direct";
}

// ---------------------------------------------------------------------------------------------
// Programs the Core starts.

let childEnv: Record<string, string> = {};

/** Variables for programs the Core starts (uv, npm, Python, MCP servers, external agents). */
export function childNetworkEnv(): Record<string, string> {
  return childEnv;
}

export function setChildNetworkEnv(env: Record<string, string>): void {
  childEnv = env;
}

/**
 * `base` with the network variables in force. A variable is replaced in every letter case, so a
 * child on Windows (where names ignore case) never sees two values.
 */
export function withNetworkEnv<T extends Record<string, string | undefined>>(base: T, extra: Record<string, string> = childEnv): T & Record<string, string> {
  if (!Object.keys(extra).length) return base as T & Record<string, string>;
  const names = new Set(Object.keys(extra).map((k) => k.toUpperCase()));
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(base)) if (!names.has(k.toUpperCase())) out[k] = v;
  return Object.assign(out, extra) as T & Record<string, string>;
}

/** Proxy and certificate variables of an environment, for children that otherwise get a short default list (MCP stdio servers). */
const NETWORK_VARS = /^(https?_proxy|no_proxy|all_proxy|node_extra_ca_certs|node_use_env_proxy|ssl_cert_file|ssl_cert_dir|requests_ca_bundle|uv_system_certs|uv_native_tls)$/i;
export function inheritedNetworkEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => NETWORK_VARS.test(e[0]) && typeof e[1] === "string"));
}

/**
 * The variables for a proxy and a CA bundle file. Checked for the bundled tools: Node (npm, npx,
 * the t3lab CLI) reads NODE_EXTRA_CA_CERTS and, with NODE_USE_ENV_PROXY=1 (Node 22.21 and later),
 * HTTPS_PROXY for fetch; uv 0.13.8 reads HTTPS_PROXY / HTTP_PROXY / NO_PROXY and SSL_CERT_FILE;
 * Python's ssl reads SSL_CERT_FILE and requests REQUESTS_CA_BUNDLE.
 */
export function networkEnvFor(p: EffectiveProxy, bundleFile: string | undefined, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const env: Record<string, string> = {};
  // A system proxy from the environment is inherited as it is; only ours is set.
  if (p.url && p.source !== "env") {
    const noProxy = [...new Set(["localhost", "127.0.0.1", "::1", ...p.noProxy])].join(",");
    const set = (name: string, value: string) => {
      env[name] = value;
      // Linux and macOS tools read the lower-case names first; Windows has one name for both.
      if (platform !== "win32") env[name.toLowerCase()] = value;
    };
    set("HTTPS_PROXY", p.url);
    set("HTTP_PROXY", p.url);
    set("NO_PROXY", noProxy);
    env.NODE_USE_ENV_PROXY = "1";
  }
  if (bundleFile) {
    env.NODE_EXTRA_CA_CERTS = bundleFile;
    env.SSL_CERT_FILE = bundleFile;
    env.REQUESTS_CA_BUNDLE = bundleFile;
  }
  return env;
}

/** For logs and the UI: the proxy without its password. */
export const describeProxy = (url: string | undefined): string | undefined => (url ? maskProxyUrl(url) : undefined);
export { proxyWithoutCredentials };

// ---------------------------------------------------------------------------------------------
// node:http(s) agents for the AWS SDK (Bedrock), which does not use fetch.

/** Opens a CONNECT tunnel to host:port through the proxy. */
function connectTunnel(proxyUrl: string, host: string, port: number, ca: string[] | undefined, cb: (err: Error | null, socket?: Socket) => void): void {
  const proxy = new URL(proxyUrl);
  const headers: Record<string, string> = { host: `${host}:${port}` };
  if (proxy.username) headers["proxy-authorization"] = `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}`;
  const req = httpRequest({
    host: proxy.hostname, port: Number(proxy.port) || (proxy.protocol === "https:" ? 443 : 80), method: "CONNECT", path: `${host}:${port}`, headers, agent: false,
    ...(proxy.protocol === "https:" ? { createConnection: () => tls.connect({ host: proxy.hostname, port: Number(proxy.port) || 443, servername: proxy.hostname, ...(ca ? { ca } : {}) }) } : {}),
  });
  req.once("connect", (res, socket) => {
    if (res.statusCode !== 200) {
      socket.destroy();
      cb(new Error(`The proxy answered ${res.statusCode} to CONNECT ${host}:${port}`));
      return;
    }
    cb(null, socket);
  });
  req.once("error", (err) => cb(err));
  req.end();
}

type ConnOpts = { host?: string | null; hostname?: string | null; port?: number | string | null; servername?: string };
type Settings = () => { proxy: EffectiveProxy; ca?: string[] };

/** http.Agent / https.Agent that follow the settings in force at each new connection. */
export function tunnelAgents(current: Settings, options: AgentOptions = { keepAlive: true }): { httpAgent: HttpAgent; httpsAgent: HttpsAgent } {
  const viaProxy = (o: ConnOpts, secure: boolean) => {
    const { proxy } = current();
    const host = String(o.hostname ?? o.host ?? "localhost");
    const port = Number(o.port) || (secure ? 443 : 80);
    return proxy.url && !bypassesProxy(host, port, proxy.noProxy) ? { url: proxy.url, host, port } : undefined;
  };
  type Done = (err: Error | null, stream: Duplex) => void;
  const fail = (cb: Done, err: Error) => cb(err, undefined as unknown as Duplex);
  class Http extends HttpAgent {
    override createConnection(options: ClientRequestArgs, cb?: Done): Duplex | null | undefined {
      const o = options as ConnOpts;
      const v = viaProxy(o, false);
      if (!v || !cb) return net.createConnection(options as net.NetConnectOpts);
      connectTunnel(v.url, v.host, v.port, current().ca, (err, socket) => (err || !socket ? fail(cb, err ?? new Error("No tunnel")) : cb(null, socket)));
      return undefined;
    }
  }
  class Https extends HttpsAgent {
    override createConnection(options: ClientRequestArgs, cb?: Done): Duplex | null | undefined {
      const o = options as ConnOpts;
      const { ca } = current();
      const host = String(o.hostname ?? o.host ?? "");
      const tlsOpts: tls.ConnectionOptions = { ...(options as tls.ConnectionOptions), ...(ca ? { ca } : {}), ...(o.servername ?? (net.isIP(host) ? undefined : host) ? { servername: o.servername ?? host } : {}) };
      const v = viaProxy(o, true);
      if (!v || !cb) return tls.connect(tlsOpts);
      connectTunnel(v.url, v.host, v.port, ca, (err, socket) => {
        if (err || !socket) return fail(cb, err ?? new Error("No tunnel"));
        const s = tls.connect({ ...tlsOpts, socket });
        s.once("secureConnect", () => cb(null, s));
        s.once("error", (e) => fail(cb, e));
      });
      return undefined;
    }
  }
  return { httpAgent: new Http(options), httpsAgent: new Https(options) };
}

/** The settings for node:http(s) clients (the AWS SDK), set by the NetworkService at each apply. */
export interface NodeNetwork {
  /** Changes at each apply: clients made for an older one are made again. */
  generation: number;
  /** True when a proxy or extra certificates are in force (otherwise the SDK's own handler is fine). */
  customized(): boolean;
  agents: { httpAgent: HttpAgent; httpsAgent: HttpsAgent };
}

let nodeNet: NodeNetwork | undefined;

export function setNodeNetwork(n: NodeNetwork | undefined): void {
  nodeNet = n;
}

export function nodeNetwork(): NodeNetwork | undefined {
  return nodeNet;
}
