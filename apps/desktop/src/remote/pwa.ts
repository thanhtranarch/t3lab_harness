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
