/**
 * Custom model servers (docs/architecture.md 4.5): any OpenAI-compatible server added by base URL.
 * Shared by the Core (validation) and the UI (live hint while typing).
 */

/** Where a model server runs. "this-pc" and "lan" count as local; "cloud" is everything else. */
export type ServerWhere = "this-pc" | "lan" | "cloud";

export const WHERE_LABEL: Record<ServerWhere, string> = {
  "this-pc": "This PC",
  lan: "Office network",
  cloud: "Cloud",
};

export const isLocalWhere = (w: ServerWhere | undefined): boolean => w === "this-pc" || w === "lan";

function ipv4(host: string): number[] | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return undefined;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : undefined;
}

/**
 * Classifies a host name or IP. Names we cannot place count as cloud, the safe side:
 * a server is only called local when the address itself says so.
 */
export function classifyHost(rawHost: string): ServerWhere {
  let host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host.startsWith("::ffff:")) host = host.slice(7);
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0.0.0.0" || host === "::") return "this-pc";
  const v4 = ipv4(host);
  if (v4) {
    const [a, b] = v4 as [number, number, number, number];
    if (a === 127) return "this-pc";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return "lan";
    // 100.64.0.0/10: carrier-grade NAT, also used by VPNs such as Tailscale.
    if (a === 100 && b >= 64 && b <= 127) return "lan";
    return "cloud";
  }
  if (host.includes(":")) {
    // IPv6: unique local (fc00::/7) and link-local (fe80::/10).
    if (/^f[cd][0-9a-f]{0,2}:/.test(host) || /^fe[89ab][0-9a-f]?:/.test(host)) return "lan";
    return "cloud";
  }
  // A bare name ("gpu-server") or an office-only suffix is resolved on the local network.
  if (!host.includes(".") || /\.(local|lan|internal|intranet|home\.arpa)$/.test(host)) return "lan";
  return "cloud";
}

export interface ParsedServerUrl {
  /** Normalised: no trailing slash, no query or fragment. */
  baseUrl: string;
  host: string;
  where: ServerWhere;
}

/** Checks a base URL typed by the user. Returns the reason in plain words when it is not usable. */
export function parseServerUrl(input: string): { ok: true; value: ParsedServerUrl } | { ok: false; error: string } {
  const text = input.trim();
  if (!text) return { ok: false, error: "Enter the server address, for example http://192.168.1.20:8000/v1" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: "This is not a valid address. Start it with http:// or https://" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "Only http:// and https:// addresses are allowed" };
  if (url.username || url.password) return { ok: false, error: "Do not put a user name or password in the address. Use the key field instead" };
  if (url.search || url.hash) return { ok: false, error: "The address cannot have a ? query or # part" };
  if (!url.hostname) return { ok: false, error: "The address has no host" };
  const baseUrl = `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  return { ok: true, value: { baseUrl, host: url.hostname.replace(/^\[|\]$/g, ""), where: classifyHost(url.hostname) } };
}

/* ---------------------------------------------------------- local servers on this PC */

/** A model server found on this PC by "Find local servers"; "openai-compatible" when it does not say which. */
/** "built-in": the Harness's own local model server (LM15), on a random port while it runs. */
export type LocalServerKind = "ollama" | "lm-studio" | "llama.cpp" | "vllm" | "openai-compatible" | "built-in";

/** The default port of each server "Find local servers" looks for, on 127.0.0.1 only. */
export const LOCAL_SERVER_PORTS: readonly { kind: Exclude<LocalServerKind, "openai-compatible" | "built-in">; port: number }[] = [
  { kind: "ollama", port: 11434 },
  { kind: "lm-studio", port: 1234 },
  { kind: "llama.cpp", port: 8080 },
  { kind: "vllm", port: 8000 },
];

export interface FoundModel {
  id: string;
  /** In memory now (Ollama /api/ps, LM Studio loaded instance; llama.cpp and vLLM serve what they load). */
  loaded: boolean;
  /** The context it is loaded with, else the longest it takes, when the server says. */
  contextLength?: number;
  /** Bytes of the model in GPU memory (Ollama `size_vram`). */
  vramBytes?: number;
  /** Bytes of the model on disk. */
  sizeBytes?: number;
}

export interface FoundServer {
  kind: LocalServerKind;
  port: number;
  /** The address to add it with, ending in /v1. */
  baseUrl: string;
  version?: string;
  models: FoundModel[];
  /** The account already connected to this server, if any. */
  accountId?: string;
}

/** What one "Find local servers" click found. Only GET requests to 127.0.0.1, on the ports above. */
export interface LocalServerScan {
  servers: FoundServer[];
  /** Every port looked at, found or not. */
  checked: { kind: Exclude<LocalServerKind, "openai-compatible" | "built-in">; port: number; found: boolean }[];
  at: string;
}
