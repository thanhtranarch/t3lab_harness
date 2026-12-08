/**
 * The optional OpenAI address filter of the web connector (roadmap/l-chatgpt-tunnel-cimd.md L.3;
 * task W15). Off by default.
 *
 * - The list is OpenAI's published file (`WEB_OPENAI_RANGES_URL`), fetched at run time and kept as
 *   a copy (`web-ip-ranges.json` next to `web-connector.json`). No address is in the code.
 * - A copy is fetched again after 24 hours; a failed fetch keeps the last good copy and says why in
 *   the status. A copy older than 7 days, or no copy at all, is not used: while the switch is on,
 *   every call through the public address is refused and the status says so (fail closed, never
 *   silent). The user can press Refresh or turn the filter off.
 * - It is an extra layer only: OpenAI says the list does not identify a user and is not
 *   authentication. OAuth and "Accept new connections" stay the gate.
 *
 * Pure apart from the cache file: the fetch and the clock are passed in.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { BlockList, isIPv4, isIPv6 } from "node:net";
import { dirname } from "node:path";
import { WEB_IP_FILTER, WEB_OPENAI_RANGES_URL, type WebIpFilterRefusal, type WebIpFilterStatus } from "@t3lab/protocol";

/** Fetches the list's text. Throws with a short reason on any failure (HTTP status, timeout, size). */
export type RangesFetch = (url: string) => Promise<string>;

/** A parsed list: CIDR prefixes as written (`1.2.3.0/24`, `2001:db8::/32`) and the list's own time. */
export interface IpRangeList {
  prefixes: string[];
  creationTime?: string;
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 300);

/** `a.b.c.d/n` or `v6/n` with a valid address and prefix length, else undefined. */
export function parseCidr(s: string): { address: string; bits: number; type: "ipv4" | "ipv6" } | undefined {
  const m = /^([0-9A-Fa-f:.]{2,45})\/(\d{1,3})$/.exec(s.trim());
  if (!m) return undefined;
  const address = m[1]!;
  const bits = Number(m[2]);
  if (isIPv4(address)) return bits <= 32 ? { address, bits, type: "ipv4" } : undefined;
  if (isIPv6(address)) return bits <= 128 ? { address, bits, type: "ipv6" } : undefined;
  return undefined;
}

/**
 * Reads OpenAI's file: `{ "creationTime": "...", "prefixes": [{ "ipv4Prefix": "..." } | { "ipv6Prefix": "..." }] }`.
 * Entries that are not a valid prefix are skipped; a file with no valid prefix, or that is not
 * this shape, throws (and the last good copy stays in use).
 */
export function parseRangeList(text: string): IpRangeList {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("the address list is not JSON");
  }
  const obj = doc && typeof doc === "object" && !Array.isArray(doc) ? (doc as Record<string, unknown>) : undefined;
  if (!obj || !Array.isArray(obj.prefixes)) throw new Error("the address list has no 'prefixes' array");
  const prefixes: string[] = [];
  for (const p of obj.prefixes.slice(0, WEB_IP_FILTER.maxPrefixes)) {
    if (!p || typeof p !== "object") continue;
    const e = p as Record<string, unknown>;
    const raw = typeof e.ipv4Prefix === "string" ? e.ipv4Prefix : typeof e.ipv6Prefix === "string" ? e.ipv6Prefix : undefined;
    const c = raw !== undefined ? parseCidr(raw) : undefined;
    if (c) prefixes.push(`${c.address}/${c.bits}`);
  }
  if (!prefixes.length) throw new Error("the address list has no valid address range");
  const creationTime = typeof obj.creationTime === "string" ? obj.creationTime.slice(0, 64) : undefined;
  return { prefixes, ...(creationTime ? { creationTime } : {}) };
}

/** The address as the list compares it: IPv4-mapped IPv6 (`::ffff:1.2.3.4`) becomes IPv4; a zone is dropped. */
export function normalizeAddress(address: string): { address: string; type: "ipv4" | "ipv6" } | undefined {
  let a = address.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  if (mapped) a = mapped[1]!;
  if (isIPv4(a)) return { address: a, type: "ipv4" };
  if (isIPv6(a)) return { address: a, type: "ipv6" };
  return undefined;
}

/** The real fetch: https only, a time limit, a size limit. Uses the Core's global fetch (and so its proxy settings). */
export function httpsRangesFetch(timeoutMs: number = WEB_IP_FILTER.timeoutMs, maxBytes: number = WEB_IP_FILTER.maxBytes): RangesFetch {
  return async (url) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      let res: Response;
      try {
        res = await fetch(url, { method: "GET", headers: { accept: "application/json" }, redirect: "follow", signal: ctrl.signal });
      } catch (err) {
        throw new Error(ctrl.signal.aborted ? `no answer within ${Math.round(timeoutMs / 1000)} s` : errText(err));
      }
      if (!res.url.startsWith("https://")) throw new Error("the list was not served over https");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const declared = Number(res.headers.get("content-length") ?? "0");
      if (declared > maxBytes) throw new Error(`the list is larger than ${maxBytes.toLocaleString("en-US")} bytes`);
      const reader = res.body?.getReader();
      if (!reader) return "";
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw new Error(`the list is larger than ${maxBytes.toLocaleString("en-US")} bytes`);
        }
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString("utf8");
    } finally {
      clearTimeout(timer);
    }
  };
}

export interface WebIpRangesDeps {
  /** The copy's file; null keeps it in memory (tests, in-memory Core). */
  cacheFile: string | null;
  fetch: RangesFetch;
  now: () => number;
  /** The list's address (default `WEB_OPENAI_RANGES_URL`). */
  url?: string;
  log?: (line: string) => void;
}

/** The result of a check: pass, or refuse with the reason and the text the caller gets. */
export type IpCheck = { ok: true } | { ok: false; reason: WebIpFilterRefusal; message: string };

interface Copy extends IpRangeList {
  fetchedAt: number;
}

export class WebIpRanges {
  private copy: Copy | undefined;
  private block = new BlockList();
  private error: string | undefined;
  private lastAttempt: number | undefined;
  private inFlight: Promise<void> | undefined;
  private refused = 0;
  private lastRefused: { at: number; reason: WebIpFilterRefusal } | undefined;

  constructor(private readonly d: WebIpRangesDeps) {
    this.load();
  }

  get url(): string {
    return this.d.url ?? WEB_OPENAI_RANGES_URL;
  }

  // ---------- The copy ----------

  private load(): void {
    const file = this.d.cacheFile;
    if (!file || !existsSync(file)) return;
    try {
      // The copy has OpenAI's own shape plus `fetchedAt`, so it is read by the same parser.
      const text = readFileSync(file, "utf8");
      const raw = JSON.parse(text) as { fetchedAt?: unknown };
      const fetchedAt = typeof raw.fetchedAt === "string" ? Date.parse(raw.fetchedAt) : NaN;
      if (!Number.isFinite(fetchedAt)) throw new Error("it has no fetch time");
      this.use({ ...parseRangeList(text), fetchedAt });
    } catch (err) {
      this.error = `The saved copy of the address list was not loaded: ${errText(err)}`;
    }
  }

  private save(): void {
    const file = this.d.cacheFile;
    if (!file || !this.copy) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ source: this.url, fetchedAt: new Date(this.copy.fetchedAt).toISOString(), ...(this.copy.creationTime ? { creationTime: this.copy.creationTime } : {}), prefixes: this.copy.prefixes.map((p) => (p.includes(":") ? { ipv6Prefix: p } : { ipv4Prefix: p })) }, null, 1));
      renameSync(tmp, file);
    } catch (err) {
      this.d.log?.(`web connector: the address list was not saved: ${errText(err)}`);
    }
  }

  private use(copy: Copy): void {
    const block = new BlockList();
    for (const p of copy.prefixes) {
      const c = parseCidr(p);
      if (c) block.addSubnet(c.address, c.bits, c.type);
    }
    this.block = block;
    this.copy = copy;
  }

  /** True when a fetch should run now (the switch is on): no fresh copy, and the last try is not too recent. */
  due(now: number = this.d.now()): boolean {
    if (this.inFlight) return false;
    if (this.copy && now - this.copy.fetchedAt < WEB_IP_FILTER.refreshMs) return false;
    return this.lastAttempt === undefined || now - this.lastAttempt >= WEB_IP_FILTER.retryMs;
  }

  /** Fetches the list now. Never throws: a failure is kept as the status error and the last good copy stays. */
  refresh(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.lastAttempt = this.d.now();
    this.inFlight = (async () => {
      try {
        const list = parseRangeList(await this.d.fetch(this.url));
        this.use({ ...list, fetchedAt: this.d.now() });
        this.error = undefined;
        this.save();
      } catch (err) {
        this.error = `OpenAI's address list could not be fetched from ${this.url}: ${errText(err)}`;
        this.d.log?.(`web connector: ${this.error}`);
      } finally {
        this.inFlight = undefined;
      }
    })();
    return this.inFlight;
  }

  /** The copy is present and not older than `maxAgeMs`. */
  usable(now: number = this.d.now()): boolean {
    return !!this.copy && now - this.copy.fetchedAt < WEB_IP_FILTER.maxAgeMs;
  }

  // ---------- The check ----------

  /**
   * Checks a call that came through the public address. `address` is the caller's address as the
   * tunnel passed it, or undefined when the tunnel passed none.
   */
  check(address: string | undefined, now: number = this.d.now()): IpCheck {
    const refuse = (reason: WebIpFilterRefusal, message: string): IpCheck => {
      this.refused++;
      this.lastRefused = { at: now, reason };
      return { ok: false, reason, message };
    };
    if (!this.usable(now)) return refuse("no-list", "Refused: this connector accepts calls only from OpenAI's addresses, and it has no current copy of OpenAI's list.");
    const a = address !== undefined ? normalizeAddress(address) : undefined;
    if (!a) return refuse("no-caller-address", "Refused: this connector accepts calls only from OpenAI's addresses, and the tunnel did not pass the caller's address.");
    if (!this.block.check(a.address, a.type)) return refuse("outside-ranges", "Refused: this connector accepts calls only from OpenAI's addresses.");
    return { ok: true };
  }

  // ---------- Status ----------

  status(enabled: boolean, autoRefresh: boolean, now: number = this.d.now()): WebIpFilterStatus {
    const c = this.copy;
    const usable = this.usable(now);
    let error = this.error;
    if (enabled && c && !usable) {
      error = `The copy of OpenAI's address list is older than ${Math.round(WEB_IP_FILTER.maxAgeMs / 86_400_000)} days${error ? ` (${error})` : ""}.`;
    } else if (enabled && !c && !error) {
      error = "OpenAI's address list has not been fetched yet.";
    }
    if (enabled && !usable) error = `${error} Every call through the public address is refused until the list loads. Press Refresh, or turn the address filter off.`;
    let nextRefreshAt: number | undefined;
    if (enabled && autoRefresh) {
      const fresh = c ? c.fetchedAt + WEB_IP_FILTER.refreshMs : now;
      const retry = this.lastAttempt !== undefined ? this.lastAttempt + WEB_IP_FILTER.retryMs : now;
      nextRefreshAt = c && fresh > now ? fresh : Math.max(retry, now);
    }
    return {
      enabled,
      source: this.url,
      state: !enabled ? "off" : usable ? "active" : "refusing-all",
      prefixes: c?.prefixes.length ?? 0,
      ...(c ? { fetchedAt: new Date(c.fetchedAt).toISOString() } : {}),
      ...(c?.creationTime ? { listCreatedAt: c.creationTime } : {}),
      ...(nextRefreshAt !== undefined ? { nextRefreshAt: new Date(nextRefreshAt).toISOString() } : {}),
      ...(error ? { error } : {}),
      refused: this.refused,
      ...(this.lastRefused ? { lastRefused: { at: new Date(this.lastRefused.at).toISOString(), reason: this.lastRefused.reason } } : {}),
    };
  }
}
