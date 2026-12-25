/**
 * The web shell (roadmap/ws-web-shell.md): the app's UI from https://harness.t3lab.space/app, the
 * work in the Core on this PC. This file keeps the pairing (the Core's web id, last port and web
 * token) in the page's own storage and finds the Core on loopback. Nothing here goes to the web
 * server: the pairing arrives in the link's fragment and the Core is reached at 127.0.0.1.
 */
import { CORE_PORTS, WEB_API_LEVEL, WEB_PAIR_FINISH_ROUTE, WEB_PAIR_START_ROUTE, WEB_SHELL_PATH, parseWebPairHash, type WebHealth, type WebPairing } from "@t3lab/protocol";

/** Where the pairing is kept in this page's storage. */
export const PAIRING_KEY = "t3lab.core";

/** True when this page is the web shell: the web build at /app, not the desktop window. */
export function isWebShell(w: { location: { pathname: string } } & object = window, demoBuild = import.meta.env.VITE_DEMO === "1"): boolean {
  if ("__TAURI_INTERNALS__" in w) return false;
  // A window without an address (a test, an embedded view) is not the web shell.
  const p = (w.location as { pathname?: string } | undefined)?.pathname ?? "";
  return (demoBuild || import.meta.env.DEV) && (p === WEB_SHELL_PATH || p.startsWith(`${WEB_SHELL_PATH}/`));
}

export function loadPairing(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): WebPairing | undefined {
  try {
    const v = JSON.parse(storage?.getItem(PAIRING_KEY) ?? "null") as WebPairing | null;
    return v && typeof v.id === "string" && typeof v.token === "string" && Number.isInteger(v.port) ? v : undefined;
  } catch {
    return undefined;
  }
}

export function savePairing(p: WebPairing, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(PAIRING_KEY, JSON.stringify(p));
  } catch {
    // Private mode or full storage: the user opens the app from the PC again next time.
  }
}

export function forgetPairing(storage: Pick<Storage, "removeItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.removeItem(PAIRING_KEY);
  } catch {
    // nothing to do
  }
}

/**
 * Takes a pairing link (`#core=…`, opened by the Shell): saves it and removes it from the address
 * bar and the history, so the token is not left in a bookmark or a shared screenshot.
 */
export function takePairingFromLink(
  w: { location: { hash: string; pathname: string; search: string }; history: Pick<History, "replaceState"> } = window,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
): WebPairing | undefined {
  const p = parseWebPairHash(w.location.hash);
  if (!/(?:^#|&)core=/.test(w.location.hash)) return undefined;
  w.history.replaceState(null, "", w.location.pathname + w.location.search);
  if (p) savePairing(p, storage);
  return p;
}

/** What the web shell found on this PC. */
export type CoreSearch =
  | { kind: "ready"; port: number; token: string; version: string }
  /** The paired Core answers but is older than this page needs. */
  | { kind: "old"; version: string }
  /**
   * A Core answers, but this page has no pairing for it (or the pairing is for another Core).
   * `codePair`: that Core can pair this page with a code shown on the PC, at `port`.
   */
  | { kind: "unpaired"; version: string; port: number; codePair: boolean }
  /** No Core answers: not installed, or not running. */
  | { kind: "none" };

type Fetch = (url: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "json">>;

async function health(port: number, f: Fetch, timeoutMs: number): Promise<WebHealth | undefined> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await f(`http://127.0.0.1:${port}/health`, { cache: "no-store", signal: ctl.signal });
    if (!res.ok) return undefined;
    const body = (await res.json()) as Partial<WebHealth>;
    return body && body.ok === true && typeof body.version === "string" ? (body as WebHealth) : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** The ports to try: the one seen last, then the Core's usual ones. */
export const portsToTry = (p: WebPairing | undefined): number[] => [...new Set([...(p ? [p.port] : []), ...CORE_PORTS])];

/**
 * Looks for the Core on this PC. With a pairing, only a Core with the same web id counts as
 * ready; the port it answers on is saved for next time.
 */
export async function findCore(pairing: WebPairing | undefined, f: Fetch = (u, i) => fetch(u, i), timeoutMs = 1500): Promise<CoreSearch> {
  const answers = await Promise.all(portsToTry(pairing).map(async (port) => ({ port, h: await health(port, f, timeoutMs) })));
  const found = answers.filter((a): a is { port: number; h: WebHealth } => a.h !== undefined);
  if (!found.length) return { kind: "none" };
  const mine = pairing ? found.find((a) => a.h.webId === pairing.id) : undefined;
  if (mine) {
    if ((mine.h.webApi ?? 0) < WEB_API_LEVEL) return { kind: "old", version: mine.h.version };
    return { kind: "ready", port: mine.port, token: pairing!.token, version: mine.h.version };
  }
  // A Core without web support at all is too old; one with it needs pairing.
  const first = found[0]!;
  if (found.every((a) => a.h.webApi === undefined)) return { kind: "old", version: first.h.version };
  const web = found.find((a) => a.h.webApi !== undefined) ?? first;
  return { kind: "unpaired", version: web.h.version, port: web.port, codePair: web.h.webPair !== undefined };
}

type Post = (url: string, init: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json">>;
const post: Post = (u, i) => fetch(u, i);

/** Why a code did not pair: no Shell to show it, a wrong code, a code that ran out, or no answer. */
export type CodePairError = "no-shell" | "wrong" | "expired" | "offline";

/** Asks the Core at `port` to show a pairing code on this PC (in the Shell's own dialog). */
export async function askPairCode(port: number, f: Post = post): Promise<{ ok: true } | { ok: false; error: CodePairError }> {
  try {
    const res = await f(`http://127.0.0.1:${port}${WEB_PAIR_START_ROUTE}`, { method: "POST", cache: "no-store" });
    return res.ok ? { ok: true } : { ok: false, error: "no-shell" };
  } catch {
    return { ok: false, error: "offline" };
  }
}

/** Sends the code the user typed; a right one saves the pairing and returns it. */
export async function sendPairCode(
  port: number,
  code: string,
  f: Post = post,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
): Promise<{ ok: true; pairing: WebPairing } | { ok: false; error: CodePairError }> {
  try {
    const res = await f(`http://127.0.0.1:${port}${WEB_PAIR_FINISH_ROUTE}`, {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: code.replace(/\D/g, "") }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: unknown; token?: unknown; error?: unknown };
    if (res.ok && typeof body.id === "string" && typeof body.token === "string") {
      const pairing: WebPairing = { id: body.id, token: body.token, port };
      savePairing(pairing, storage);
      return { ok: true, pairing };
    }
    return { ok: false, error: body.error === "wrong" ? "wrong" : "expired" };
  } catch {
    return { ok: false, error: "offline" };
  }
}
