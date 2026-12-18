/**
 * The web shell (roadmap/ws-web-shell.md): the app's UI is served from the web at
 * https://harness.t3lab.space/app and can be installed in Chrome or Edge as an app. It is only a
 * shell: the work runs in the Core on this PC, which the user installs with "Use on desktop".
 * The page talks to the Core on loopback (127.0.0.1) with a web token that the Core keeps in its
 * data folder. Keys and project data never go to the web.
 */

/** The only web origin that may use a Core with the web token (more through T3_WEB_ORIGINS, for tests and previews). */
export const WEB_SHELL_ORIGIN = "https://harness.t3lab.space";

/** The path of the web shell on that origin. */
export const WEB_SHELL_PATH = "/app";

/**
 * What the web shell needs from the Core. A Core reports its level on /health (`webApi`); a page
 * that needs a higher level asks the user to update the Core. Raise it when the web shell starts
 * to need something an older Core does not have.
 */
export const WEB_API_LEVEL = 1;

/**
 * The loopback ports a Core tries, in order, before any free port: the web shell looks for it there.
 * 47381, then 47391–47399: 47382 (LAN listener), 47383 (web connector) and 47390 (APS sign-in) are
 * other listeners' fixed ports, and a Core that took one would get their traffic.
 */
export const CORE_PORT_FIRST = 47381;
export const CORE_PORT_COUNT = 10;
export const CORE_PORTS: readonly number[] = [CORE_PORT_FIRST, ...Array.from({ length: CORE_PORT_COUNT - 1 }, (_, i) => 47391 + i)];

/** Web tokens start with this, so a token pasted in the wrong place is easy to spot. */
export const WEB_SHELL_TOKEN_PREFIX = "t3ws_";

/** What the web shell keeps after pairing: which Core (its id), where it was last seen, and its token. */
export interface WebPairing {
  /** The Core's web id (`w_…`), the same on /health: tells this user's Core from another one on the PC. */
  id: string;
  token: string;
  port: number;
}

/** What /health tells the web shell, besides `ok` and `version`. */
export interface WebHealth {
  ok: true;
  version: string;
  /** Present when the Core accepts the web shell: its level (WEB_API_LEVEL) and its web id. */
  webApi?: number;
  webId?: string;
  /** Present when the Core can pair the page with a code shown on this PC (WEB_PAIR_START_ROUTE). */
  webPair?: number;
}

/**
 * Pairing with a code, for a web app installed from a browser that is not the default one (the
 * Shell's pairing link opens in the default browser). The page asks the Core on loopback to show
 * a 6-digit code on this PC, then sends the code it was told and gets back `{ id, token }`.
 */
export const WEB_PAIR_START_ROUTE = "/web/pair/start";
export const WEB_PAIR_FINISH_ROUTE = "/web/pair/finish";

const b64urlEncode = (s: string): string => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const b64urlDecode = (s: string): string => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/**
 * The link that pairs the web shell with this Core. The pairing is in the fragment (`#core=…`),
 * which the browser never sends to the web server.
 */
export function webPairLink(p: WebPairing, origin: string = WEB_SHELL_ORIGIN): string {
  return `${origin}${WEB_SHELL_PATH}#core=${b64urlEncode(JSON.stringify({ id: p.id, token: p.token, port: p.port }))}`;
}

const validPort = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n < 65536;

/** Reads a pairing from a location hash (`#core=…`); undefined when there is none or it is broken. */
export function parseWebPairHash(hash: string): WebPairing | undefined {
  const m = /(?:^#|&)core=([A-Za-z0-9_-]+)/.exec(hash);
  if (!m) return undefined;
  try {
    const v = JSON.parse(b64urlDecode(m[1]!)) as Partial<WebPairing>;
    if (typeof v.id !== "string" || !/^w_[A-Za-z0-9_-]{6,64}$/.test(v.id)) return undefined;
    if (typeof v.token !== "string" || !v.token.startsWith(WEB_SHELL_TOKEN_PREFIX) || v.token.length > 200) return undefined;
    if (!validPort(v.port)) return undefined;
    return { id: v.id, token: v.token, port: v.port };
  } catch {
    return undefined;
  }
}

/** Names the web shell may save in the keychain through the Core: upper case, digits and `_`. The Shell checks its own list too. */
export const KEYCHAIN_NAME = /^[A-Z][A-Z0-9_]{1,99}$/;
