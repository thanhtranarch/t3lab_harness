import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_PROXY_SETTINGS,
  PROXY_PASSWORD_MASK,
  ProxySettingsSchema,
  maskProxyUrl,
  proxyCredentials,
  proxyWithoutCredentials,
  type NetworkState,
  type NetworkTestResult,
  type ProxySettings,
} from "@t3lab/protocol";
import type { SecretSink } from "../aps/secretSink.js";
import type { SecretMasker } from "../security/masker.js";
import {
  installDispatcher,
  makeDispatcher,
  networkEnvFor,
  nodeNetwork,
  setNodeNetwork,
  parseWindowsProxy,
  resolveProxy,
  routeOf,
  setChildNetworkEnv,
  trustStore,
  tunnelAgents,
  type EffectiveProxy,
  type SystemProxyEnv,
  type TrustStore,
} from "./proxy.js";

/** The keychain name of the manual proxy's password (the Shell's secrets.rs allows the Core to write it). */
export const PROXY_PASSWORD_SECRET = "T3_PROXY_PASSWORD";

/** A settings change that cannot be made (shown as is). */
export class NetworkError extends Error {
  constructor(readonly code: "forbidden" | "bad_request", message: string) {
    super(message);
  }
}

export interface NetworkServiceOptions {
  /** network.json in the data folder; null keeps the settings in memory (tests). */
  file: string | null;
  /** Where the CA bundle for child programs is written; null: no file (children then get no CA variables). */
  bundleFile: string | null;
  secrets: SecretSink;
  masker: SecretMasker;
  /** The IT policy's `proxy`, read at each apply. */
  policy: () => ProxySettings | undefined;
  /** HTTPS_PROXY / HTTP_PROXY / NO_PROXY of the environment the Core started with. */
  systemEnv: SystemProxyEnv;
  platform?: NodeJS.Platform;
  /** Reads the Windows Internet settings (tests pass a fake); default runs `reg query` on Windows only. */
  readWindowsProxy?: () => Promise<string | undefined>;
  /** Install the dispatcher for this process's fetch (default true). */
  global?: boolean;
}

const WINDOWS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

function regQuery(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile("reg", ["query", WINDOWS_KEY], { timeout: 5000, windowsHide: true }, (err, stdout) => resolve(err ? undefined : stdout));
  });
}

/**
 * Settings → Network (docs/architecture.md 10.4): system or manual proxy, a no-proxy list and an
 * extra root certificate file. The IT policy's `proxy` wins. Applied at once to the Core's fetch,
 * the AWS SDK's agents and the environment of programs started afterwards.
 */
export class NetworkService {
  private user: ProxySettings = { ...DEFAULT_PROXY_SETTINGS };
  private password: string | undefined;
  private windows: ReturnType<typeof parseWindowsProxy> | undefined;
  private eff: EffectiveProxy = { mode: "system", source: "none", noProxy: [] };
  private store: TrustStore = {};
  /** Bumped at each apply: the Bedrock adapter makes new clients when it changes. */
  generation = 0;
  loadError: string | undefined;
  readonly agents = tunnelAgents(() => ({ proxy: this.eff, ...(this.store.ca ? { ca: this.store.ca } : {}) }));

  constructor(private readonly o: NetworkServiceOptions) {}

  /** Reads network.json and the saved password. */
  load(): void {
    const pw = this.o.secrets.initial(PROXY_PASSWORD_SECRET);
    if (pw) {
      this.password = pw;
      this.o.masker.add(pw);
    }
    if (!this.o.file) return;
    let raw: string;
    try {
      raw = readFileSync(this.o.file, "utf8");
    } catch {
      return;
    }
    try {
      const parsed = ProxySettingsSchema.parse(JSON.parse(raw));
      // A password never belongs in the file; one written by hand is moved out of the way.
      const cred = parsed.url ? proxyCredentials(parsed.url) : undefined;
      if (cred?.password) {
        this.password ??= cred.password;
        this.o.masker.add(cred.password);
        parsed.url = proxyWithoutCredentials(parsed.url!).replace("://", `://${encodeURIComponent(cred.username)}@`);
      }
      this.user = parsed;
    } catch (err) {
      this.loadError = `${this.o.file}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Works out what is in force and puts it in place. Called at start, on a save and on a policy change. */
  async apply(): Promise<NetworkState> {
    const policy = this.o.policy();
    const platform = this.o.platform ?? process.platform;
    // The Windows Internet settings are read only when they could matter.
    const mode = (policy ?? this.user).mode;
    if (mode === "system" && !this.o.systemEnv.httpsProxy && !this.o.systemEnv.httpProxy && (platform === "win32" || this.o.readWindowsProxy)) {
      const out = await (this.o.readWindowsProxy ?? regQuery)().catch(() => undefined);
      this.windows = out ? parseWindowsProxy(out) : undefined;
    }
    this.eff = resolveProxy({ ...(policy ? { policy } : {}), user: this.user, ...(this.password ? { userPassword: this.password } : {}), env: this.o.systemEnv, ...(this.windows ? { windows: this.windows } : {}) });
    // Credentials in any proxy address (the policy's too) are masked in every event and log.
    for (const url of [this.eff.url, policy?.url]) if (url) maskCredentials(url, this.o.masker);
    this.store = trustStore(this.eff);
    if (this.o.global !== false) installDispatcher(makeDispatcher(this.eff, this.store));
    setChildNetworkEnv(networkEnvFor(this.eff, this.writeBundle(), platform));
    this.generation++;
    if (this.o.global !== false) setNodeNetwork(this);
    if (this.store.caError) console.error(`[core] ${this.store.caError}`);
    if (this.eff.url) console.error(`[core] Network: ${this.eff.source} proxy ${maskProxyUrl(this.eff.url)}${this.eff.noProxy.length ? `, not for ${this.eff.noProxy.join(", ")}` : ""}`);
    return this.state();
  }

  /** The CA bundle for child programs (Node's certificates, the PC's when asked, and the file's), or undefined. */
  private writeBundle(): string | undefined {
    const file = this.o.bundleFile;
    if (!file) return undefined;
    if (!this.store.ca) {
      rmSync(file, { force: true });
      return undefined;
    }
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, `${this.store.ca.join("\n")}\n`);
      renameSync(`${file}.tmp`, file);
      return file;
    } catch (err) {
      console.error(`[core] The certificate bundle for programs was not written: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }

  /** What the proxy settings are now, for `network.get`. The password is never in it. */
  state(): NetworkState {
    const s = this.user;
    // The file has the user name only (http://alice@proxy:8080); a saved password shows as ••••.
    const user = s.url ? proxyCredentials(s.url)?.username : undefined;
    const shown = s.url && user && this.password ? s.url.replace(`://${encodeURIComponent(user)}@`, `://${encodeURIComponent(user)}:${PROXY_PASSWORD_MASK}@`) : s.url;
    return {
      settings: { ...s, ...(shown ? { url: shown } : {}), ...(this.password ? { hasPassword: true } : {}) },
      effective: {
        mode: this.eff.mode,
        source: this.eff.source,
        ...(this.eff.url ? { proxy: maskProxyUrl(this.eff.url) } : {}),
        noProxy: this.eff.noProxy,
        ...(this.eff.caFile ? { caFile: this.eff.caFile } : {}),
        ...(this.eff.systemCa ? { systemCa: true } : {}),
        ...(this.store.caCount ? { caCount: this.store.caCount } : {}),
        ...(this.store.caError ? { caError: this.store.caError } : {}),
        ...(this.eff.pac && this.eff.source !== "env" && this.eff.mode === "system" ? { pac: this.eff.pac } : {}),
      },
      managed: !!this.o.policy(),
    };
  }

  /**
   * Saves the user's settings and applies them. A password in the address goes to the keychain
   * (memory only without the desktop Shell), never into network.json; •••• keeps the saved one.
   */
  async set(input: ProxySettings): Promise<NetworkState> {
    if (this.o.policy()) throw new NetworkError("forbidden", "Turned off by your organization's policy.");
    const parsed = ProxySettingsSchema.safeParse(input);
    if (!parsed.success) throw new NetworkError("bad_request", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const next = { ...parsed.data };
    let password = this.password;
    if (next.mode === "manual" && next.url) {
      const cred = proxyCredentials(next.url);
      // No user name or no password: none saved. •••• (what network.get shows): keep the saved one.
      if (!cred?.username || !cred.password) password = undefined;
      else if (cred.password !== PROXY_PASSWORD_MASK) password = cred.password;
      // Keep the user name in the file, never the password.
      next.url = cred?.username ? proxyWithoutCredentials(next.url).replace("://", `://${encodeURIComponent(cred.username)}@`) : proxyWithoutCredentials(next.url);
    } else {
      // A system proxy needs no saved password.
      password = undefined;
      if (next.url) next.url = proxyWithoutCredentials(next.url);
    }
    if (next.noProxy && !next.noProxy.length) delete next.noProxy;
    if (password !== this.password) {
      this.o.secrets.save(PROXY_PASSWORD_SECRET, password ?? null);
      if (password) this.o.masker.add(password);
      this.password = password;
    }
    this.user = next;
    this.write();
    return this.apply();
  }

  private write(): void {
    const file = this.o.file;
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(this.user, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  }

  /** One GET with the settings in force (the user's click in Settings → Network). */
  async test(url: string, fetchImpl: typeof fetch = fetch): Promise<NetworkTestResult> {
    const via = routeOf(url);
    const t0 = Date.now();
    try {
      const res = await fetchImpl(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(15_000) });
      await res.body?.cancel().catch(() => {});
      return { ok: true, via, status: res.status, latencyMs: Date.now() - t0 };
    } catch (err) {
      const cause = (err as { cause?: { message?: string; code?: string } }).cause;
      const error = cause?.message ?? (err instanceof Error ? err.message : String(err));
      return { ok: false, via, error: this.o.masker.mask(error), latencyMs: Date.now() - t0 };
    }
  }

  /** For tests and the Bedrock adapter: the settings in force. */
  effective(): EffectiveProxy {
    return this.eff;
  }

  /** True when a request to this host needs the proxy or extra certificates (the Bedrock adapter then uses the agents). */
  customized(): boolean {
    return !!this.eff.url || !!this.store.ca;
  }

  /** Back to Node's defaults (Core shutdown). */
  close(): void {
    if (this.o.global !== false) {
      installDispatcher(undefined);
      if (nodeNetwork() === this) setNodeNetwork(undefined);
    }
    setChildNetworkEnv({});
    this.agents.httpAgent.destroy();
    this.agents.httpsAgent.destroy();
  }
}

/**
 * Teaches the masker a proxy address's credentials: the password, and `user:password@` as it is
 * written in addresses (so a short password is still masked inside an address).
 */
export function maskCredentials(url: string, masker: SecretMasker): void {
  const cred = proxyCredentials(url);
  if (!cred?.password) return;
  masker.add(cred.password);
  try {
    const u = new URL(url);
    masker.add(`${u.username}:${u.password}@`);
    // A short password (the masker skips values under 8 characters) is still masked with its host.
    masker.add(`${u.username}:${u.password}@${u.host}`);
    masker.add(`${cred.username}:${cred.password}@`);
  } catch {
    // not an address
  }
}

/** network.json next to the other settings. */
export const networkFile = (dataDir: string): string => join(dataDir, "network.json");
