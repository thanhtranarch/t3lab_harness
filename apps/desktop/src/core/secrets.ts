import { t } from "../i18n";
/**
 * The OS keychain through the Shell (apps/desktop/src-tauri/src/secrets.rs). The UI can save or
 * delete a secret and ask whether it exists; it can never read one back. In the browser (dev
 * mode) there is no Shell and no keychain: keys stay in the Core's memory until it stops.
 */
export interface Keychain {
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
  exists(name: string): Promise<boolean>;
}

export const inShell = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** What the web shell's keychain needs: a call to the Core (keychain.* reach the Shell through it). */
export interface KeychainCaller {
  call(method: "keychain.set", params: { name: string; value: string }): Promise<{ saved: boolean }>;
  call(method: "keychain.delete", params: { name: string }): Promise<{ ok: boolean }>;
  call(method: "keychain.has", params: { name: string }): Promise<{ exists: boolean }>;
}

let webCore: KeychainCaller | undefined;
/**
 * The web shell (roadmap/ws-web-shell.md) has no bridge to the Shell: its keys go to the Core on
 * this PC, which hands them to the Shell's keychain. Never to the web server.
 */
export function setCoreKeychain(core: KeychainCaller | undefined): void {
  webCore = core;
}

/** True when keys typed in the app are kept in the OS keychain (the desktop window, or the web shell through the Core). */
export const keysKept = (): boolean => inShell() || webCore !== undefined;

/** The keychain, or undefined in browser and dev mode. */
export function keychain(): Keychain | undefined {
  if (!inShell()) {
    const core = webCore;
    if (!core) return undefined;
    return {
      set: async (name, value) => {
        const r = await core.call("keychain.set", { name, value });
        if (!r.saved) throw new Error(t("conn.keyNotSaved"));
      },
      remove: async (name) => void (await core.call("keychain.delete", { name })),
      exists: async (name) => (await core.call("keychain.has", { name })).exists,
    };
  }
  const invoke = async <T>(cmd: string, args: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
  return {
    set: (name, value) => invoke<void>("secret_set", { name, value }),
    remove: (name) => invoke<void>("secret_delete", { name }),
    exists: (name) => invoke<boolean>("secret_exists", { name }),
  };
}

/** The line under a server's key field: where the key is kept. */
export const serverKeyHint = (shell: boolean): string =>
  shell
    ? t("conn.keyShell")
    : t("conn.keyBrowser");
