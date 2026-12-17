/**
 * Web shell access (roadmap/ws-web-shell.md). The UI at https://harness.t3lab.space/app talks to this
 * Core on loopback with a web token. The token and the Core's web id are kept in
 * `web-shell.json` in the data folder, so the installed web app keeps working after a restart;
 * the Shell opens the pairing link (`#core=…`) that carries them. The token gives the same rights
 * as the UI token, and only to a page on an allowed web origin, on loopback.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WEB_SHELL_ORIGIN, WEB_SHELL_TOKEN_PREFIX } from "@t3lab/protocol";

export interface WebShellAccess {
  id: string;
  token: string;
  /** Origins whose pages may use the web token (WEB_SHELL_ORIGIN, plus T3_WEB_ORIGINS). */
  origins: ReadonlySet<string>;
}

export const WEB_SHELL_FILE = "web-shell.json";

const newId = () => `w_${randomBytes(9).toString("base64url")}`;
const newToken = () => `${WEB_SHELL_TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;

/** The origins that may use the web token: the web shell's, plus a comma list in T3_WEB_ORIGINS (https only, or http on loopback). */
export function webShellOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const out = new Set([WEB_SHELL_ORIGIN]);
  for (const raw of (env.T3_WEB_ORIGINS ?? "").split(",")) {
    const o = raw.trim().toLowerCase().replace(/\/+$/, "");
    if (/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(o) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(o)) out.add(o);
  }
  return out;
}

function valid(v: unknown): v is { id: string; token: string } {
  const o = v as { id?: unknown; token?: unknown };
  return typeof o?.id === "string" && /^w_[A-Za-z0-9_-]{6,64}$/.test(o.id) && typeof o.token === "string" && o.token.startsWith(WEB_SHELL_TOKEN_PREFIX) && o.token.length >= 20;
}

/**
 * Reads the web id and token from the data folder, or makes and saves new ones. `dir` null: memory
 * only (tests), a new pair each time.
 */
export function loadWebShellAccess(dir: string | null, env: NodeJS.ProcessEnv = process.env): WebShellAccess {
  const origins = webShellOrigins(env);
  if (dir === null) return { id: newId(), token: newToken(), origins };
  const file = join(dir, WEB_SHELL_FILE);
  if (existsSync(file)) {
    try {
      const v = JSON.parse(readFileSync(file, "utf8")) as unknown;
      if (valid(v)) return { id: v.id, token: v.token, origins };
    } catch {
      // A broken file: make a new pair below; the web app pairs again.
    }
  }
  const fresh = { id: newId(), token: newToken() };
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(fresh), { mode: 0o600 });
  renameSync(tmp, file);
  return { ...fresh, origins };
}

/** A new token (Settings → "Disconnect web app"): pages that kept the old one must pair again. */
export function resetWebShellToken(dir: string | null, access: WebShellAccess): WebShellAccess {
  const next = { id: access.id, token: newToken() };
  if (dir !== null) {
    const file = join(dir, WEB_SHELL_FILE);
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }
  return { ...next, origins: access.origins };
}

/** The Origin header, when it is one of the web shell's origins. */
export function webShellOrigin(access: WebShellAccess | undefined, origin: string | undefined): string | undefined {
  if (!access || !origin) return undefined;
  const o = origin.toLowerCase();
  return access.origins.has(o) ? o : undefined;
}

/** True when `given` is the web token and the page is on an allowed web origin. */
export function webShellTokenOk(access: WebShellAccess | undefined, given: string, origin: string | undefined): boolean {
  if (!access || !given || !webShellOrigin(access, origin)) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(access.token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * CORS headers for a loopback answer to the web shell: its origin only, and the private network
 * access answer Chrome asks for before a public page may reach 127.0.0.1.
 */
export function webShellCorsHeaders(origin: string): Record<string, string> {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-private-network": "true",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}
