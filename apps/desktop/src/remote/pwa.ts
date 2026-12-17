/**
 * Installable web app (9.7). The service worker is registered only in a secure context:
 * https (Tailscale) or this PC (localhost / 127.0.0.1). On plain http over the LAN the browser
 * refuses service workers, so the phone can only add a Home Screen shortcut.
 */

/** True when this page runs as the web app served by the Core, not in the desktop app or the dev server. */
export function isWebClient(w: { location: { search: string } } & object = window, dev = import.meta.env.DEV): boolean {
  if ("__TAURI_INTERNALS__" in w) return false;
  return !dev || new URLSearchParams(w.location.search).has("web");
}

export type InstallRoute = "secure" | "plain-http";

/** What the browser allows here: a real install with a service worker, or only a shortcut. */
export function installRoute(w: { isSecureContext: boolean }): InstallRoute {
  return w.isSecureContext ? "secure" : "plain-http";
}

export async function registerServiceWorker(w: Window = window): Promise<boolean> {
  if (!w.isSecureContext || !("serviceWorker" in w.navigator)) return false;
  try {
    await w.navigator.serviceWorker.register("/sw.js", { scope: "/" });
    return true;
  } catch {
    return false;
  }
}

/** Chrome / Edge fire this when the app can be installed; we keep it for an "Install app" button. */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: BeforeInstallPromptEvent | undefined;
const listeners = new Set<() => void>();
export function watchInstallPrompt(w: Window = window): void {
  w.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    listeners.forEach((l) => l());
  });
  w.addEventListener("appinstalled", () => {
    deferred = undefined;
    listeners.forEach((l) => l());
  });
}
export const installPrompt = () => deferred;
export function onInstallPrompt(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export async function promptInstall(): Promise<void> {
  const d = deferred;
  if (!d) return;
  await d.prompt();
  await d.userChoice.catch(() => undefined);
  deferred = undefined;
  listeners.forEach((l) => l());
}

export const isStandalone = (w: Window = window) => w.matchMedia?.("(display-mode: standalone)").matches || (w.navigator as { standalone?: boolean }).standalone === true;
export const isIos = (ua: string) => /iPhone|iPad|iPod/.test(ua);

/** Text shared to the app from another app (the manifest's share_target, BA18): `?share-text=…`. */
export function sharedText(search: string): string | undefined {
  const q = new URLSearchParams(search);
  const parts = [q.get("share-title"), q.get("share-text"), q.get("share-url")].map((x) => x?.trim()).filter((x): x is string => !!x);
  const text = [...new Set(parts)].join("\n");
  return text ? text.slice(0, 10_000) : undefined;
}

/** Push needs a secure context, a service worker and the Push API (iPhone: only from the Home Screen app). */
export function pushSupported(w: Window = window): boolean {
  return w.isSecureContext && "serviceWorker" in w.navigator && "PushManager" in w;
}

/** Subscribes this phone to the PC's Web Push (BA20) with the PC's VAPID key. Returns the subscription's JSON for the PC. */
export async function subscribePush(publicKey: string, w: Window = window): Promise<{ endpoint: string; keys: { p256dh: string; auth: string } }> {
  const perm = await (w as Window & { Notification: typeof Notification }).Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications are not allowed for this app");
  const reg = await w.navigator.serviceWorker.ready;
  const raw = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error("The browser gave no push subscription");
  return { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } };
}
