import { z } from "zod";

/**
 * Proxy and TLS settings (docs/architecture.md 10.4, docs/it-deployment.md section 7): Settings →
 * Network, or the `proxy` field of the IT policy, which wins. They apply to the Core's own HTTP
 * (model providers, APS, web pages, the local model download), to the programs it starts (uv, npm,
 * Python, MCP servers, external agents) and to the Shell's updater.
 */

/** True for a proxy address: http:// or https://, a host, an optional port and user:password, no path. */
export function isProxyUrl(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname && (u.pathname === "" || u.pathname === "/") && !u.search && !u.hash;
}

export const PROXY_URL_HINT = "Use a proxy address such as http://proxy.example.com:8080";

/** One no-proxy entry: a host name, `.example.com` / `*.example.com` for a domain, an optional `:port`, or `*`. */
const NoProxyEntrySchema = z.string().trim().min(1).max(253).regex(/^[^\s,;]+$/, "One host per entry, without spaces, commas or semicolons");

export const ProxySettingsSchema = z
  .object({
    /** "system": the proxy the PC uses (HTTPS_PROXY / HTTP_PROXY, else the Windows Internet settings); "manual": `url`. */
    mode: z.enum(["system", "manual"]),
    /** The manual proxy, http:// or https://. May hold user:password (Basic); the password is kept in the OS keychain. */
    url: z.string().trim().max(2000).refine(isProxyUrl, PROXY_URL_HINT).optional(),
    /** Hosts reached without the proxy (manual mode). This PC (localhost, 127.0.0.1, ::1) is always direct. */
    noProxy: z.array(NoProxyEntrySchema).max(200).optional(),
    /** A PEM file with the company's root certificate(s), for TLS inspection. Trusted next to the built-in ones. */
    caFile: z.string().trim().min(1).max(1000).optional(),
    /** Also trust the certificates of this PC's own store (on Windows: the Windows certificate store). */
    systemCa: z.boolean().optional(),
  })
  .strict()
  .refine((s) => s.mode !== "manual" || !!s.url, { message: "A manual proxy needs an address", path: ["url"] });

export type ProxySettings = z.infer<typeof ProxySettingsSchema>;

export const DEFAULT_PROXY_SETTINGS: Readonly<ProxySettings> = Object.freeze({ mode: "system" });

/** Always reached without a proxy: this PC. */
export const LOOPBACK_NO_PROXY: readonly string[] = ["localhost", "127.0.0.1", "::1", "[::1]"];

/** What the password of a proxy address is shown as. */
export const PROXY_PASSWORD_MASK = "••••";

/** The address with the password replaced by •••• (for the UI, logs and events). */
export function maskProxyUrl(url: string): string {
  try {
    const u = new URL(url);
    if (!u.password) return url;
    u.password = "xpasswordx";
    return u.href.replace(":xpasswordx@", `:${PROXY_PASSWORD_MASK}@`).replace(/\/$/, url.endsWith("/") ? "/" : "");
  } catch {
    return url;
  }
}

/** The user name and password of a proxy address, decoded, or undefined when it has none. */
export function proxyCredentials(url: string): { username: string; password: string } | undefined {
  try {
    const u = new URL(url);
    if (!u.username && !u.password) return undefined;
    return { username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
  } catch {
    return undefined;
  }
}

/** The address without user name and password. */
export function proxyWithoutCredentials(url: string): string {
  try {
    const u = new URL(url);
    u.username = "";
    u.password = "";
    return u.href.replace(/\/$/, url.endsWith("/") ? "/" : "");
  } catch {
    return url;
  }
}

/** The address with this password put back in (the keychain keeps it apart from the settings file). */
export function proxyWithPassword(url: string, password: string | undefined): string {
  if (!password) return url;
  try {
    const u = new URL(url);
    if (!u.username) return url;
    u.password = encodeURIComponent(password);
    return u.href.replace(/\/$/, url.endsWith("/") ? "/" : "");
  } catch {
    return url;
  }
}

/** A no-proxy entry as host and port (0: any port). `[::1]:8080`, `::1`, `host:8080` and `host` are understood. */
function noProxyEntry(entry: string): { name: string; port: number } {
  if (entry.startsWith("[")) {
    const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(entry);
    return m ? { name: m[1]!, port: m[2] ? Number(m[2]) : 0 } : { name: entry, port: 0 };
  }
  if ((entry.match(/:/g) ?? []).length > 1) return { name: entry, port: 0 }; // a bare IPv6 address
  const m = /^(.+):(\d+)$/.exec(entry);
  return m ? { name: m[1]!, port: Number(m[2]) } : { name: entry, port: 0 };
}

/**
 * True when `host` (and `port`) is reached without the proxy. Like curl's NO_PROXY: `*` is every
 * host; `example.com`, `.example.com` and `*.example.com` match the domain and its subdomains; an
 * entry with `:port` matches that port only. This PC (LOOPBACK_NO_PROXY) is always direct. No address ranges.
 */
export function bypassesProxy(host: string, port: number, noProxy: readonly string[]): boolean {
  const h = host.replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "").toLowerCase();
  for (const raw of [...LOOPBACK_NO_PROXY, ...noProxy]) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*") return true;
    const { name, port: p } = noProxyEntry(entry);
    if (p && p !== port) continue;
    const domain = name.replace(/^\*?\.?/, "");
    if (domain && (h === domain || h.endsWith(`.${domain}`))) return true;
  }
  return false;
}

/** Where the proxy in force comes from. */
export type ProxySource = "policy" | "user" | "env" | "windows" | "none";

/** `network.get`: the user's settings, what is in force and whether the IT policy decides it. */
export interface NetworkState {
  /** The user's own settings (Settings → Network). The password is never sent: `url` shows •••• instead. */
  settings: ProxySettings & { hasPassword?: boolean };
  /** What the Core uses now. */
  effective: {
    mode: "system" | "manual";
    source: ProxySource;
    /** The proxy, password masked, or undefined for a direct connection. */
    proxy?: string;
    noProxy: string[];
    caFile?: string;
    systemCa?: boolean;
    /** Certificates read from caFile. */
    caCount?: number;
    /** Why caFile could not be used (missing, no certificate in it). */
    caError?: string;
    /** A PAC file of the Windows settings, which is not used (set a manual proxy instead). */
    pac?: string;
  };
  /** True when the IT policy sets the proxy: the settings cannot be changed here. */
  managed: boolean;
}

/** `network.test`: one request to an address with the settings in force. */
export interface NetworkTestResult {
  ok: boolean;
  /** "proxy" or "direct": how the request went. */
  via: "proxy" | "direct";
  status?: number;
  error?: string;
  latencyMs: number;
}
