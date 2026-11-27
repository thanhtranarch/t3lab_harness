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

/** The keychain, or undefined in browser and dev mode. */
export function keychain(): Keychain | undefined {
  if (!inShell()) return undefined;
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
    ? "Saved in the OS keychain (Windows Credential Manager) and given to the Core at start. It is never written to accounts.json, and the app cannot show it again."
    : "Browser mode has no keychain: the key is kept in the Core's memory until it stops, and never written to disk. Add it again after a restart, or use the desktop app.";
