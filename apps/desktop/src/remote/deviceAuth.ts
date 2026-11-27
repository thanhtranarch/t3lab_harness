import { PAIR_ROUTE, normalizePairingCode, type Device } from "@t3lab/protocol";
import { t } from "../i18n";

/** What a paired phone keeps in its own storage: no account, no password. */
export interface SavedDevice {
  token: string;
  id: string;
  name: string;
}

const KEY = "t3lab.device";

/** Storage can be off (private mode) or full; then the device simply pairs again next time. */
export function loadDevice(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): SavedDevice | undefined {
  try {
    const v = JSON.parse(storage?.getItem(KEY) ?? "null") as SavedDevice | null;
    return v && typeof v.token === "string" && v.token.startsWith("t3d_") ? v : undefined;
  } catch {
    return undefined;
  }
}

export function saveDevice(d: SavedDevice, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(KEY, JSON.stringify(d));
  } catch {
    // Not kept: the user pairs again after a reload.
  }
}

export function forgetDevice(storage: Pick<Storage, "removeItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    // nothing to do
  }
}

/** The code from a pairing link: https://pc/#pair=ABCD-EFGH. */
export function codeFromHash(hash: string): string | undefined {
  const m = /(?:^#|&)pair=([^&]+)/.exec(hash);
  return m ? decodeURIComponent(m[1]!) : undefined;
}

/** A name to start with, from the browser: "iPhone", "Android phone", "Chrome on Windows"… */
export function guessDeviceName(ua: string): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** Exchanges the code for a device token. Throws with the Core's message on a wrong or old code. */
export async function pairWithCode(origin: string, code: string, name: string): Promise<SavedDevice> {
  const res = await fetch(`${origin}${PAIR_ROUTE}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: normalizePairingCode(code), name }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; device?: Device; error?: string };
  if (!res.ok || !body.token || !body.device) throw new Error(body.error ?? t("app.pcAnswered", { status: res.status }));
  return { token: body.token, id: body.device.id, name: body.device.name };
}
