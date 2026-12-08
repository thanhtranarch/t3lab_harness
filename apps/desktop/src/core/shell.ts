import { inShell } from "./secrets";

/**
 * Diagnostics through the Shell (apps/desktop/src-tauri/src/diagnostics.rs): the log folder
 * (%LOCALAPPDATA%\T3Lab\Harness\logs), the DevTools switch and a restart of the Core.
 * Undefined in a browser, where there is no Shell.
 */
export interface DiagInfo {
  logDir: string | null;
  /** DevTools can be opened in this window now. */
  devtoolsAllowed: boolean;
  /** The saved setting; it applies from the next start. */
  devtoolsSetting: boolean;
  /** T3_DEVTOOLS=1 was set for this start. */
  devtoolsEnv: boolean;
  version: string;
}

export type CoreStatus = { state: "starting" } | { state: "ready"; endpoint: { port: number; token: string } } | { state: "failed"; error: string };

export interface ShellDiag {
  info(): Promise<DiagInfo>;
  setDevtools(on: boolean): Promise<DiagInfo>;
  openDevtools(): Promise<void>;
  openLogs(): Promise<void>;
  coreStatus(): Promise<CoreStatus>;
  restartCore(): Promise<void>;
}

const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);

export function shellDiag(): ShellDiag | undefined {
  if (!inShell()) return undefined;
  return {
    info: () => invoke<DiagInfo>("diag_info"),
    setDevtools: (on) => invoke<DiagInfo>("diag_set_devtools", { on }),
    openDevtools: () => invoke<void>("diag_open_devtools"),
    openLogs: () => invoke<void>("diag_open_logs"),
    coreStatus: () => invoke<CoreStatus>("core_status"),
    restartCore: () => invoke<void>("core_restart"),
  };
}

/** Writes a line to the Shell's log (shell.log). Never throws; does nothing in a browser. */
export function logToShell(level: "info" | "warn" | "error", message: string): void {
  if (!inShell()) return;
  void invoke("ui_log", { level, message }).catch(() => {});
}

/** One line for the log from anything thrown. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}${err.stack ? `\n${err.stack}` : ""}`;
  return typeof err === "string" ? err : JSON.stringify(err);
}

/**
 * Opens the folder of a file the Core wrote (an export) in Explorer. Undefined in a browser,
 * where there is no Shell to open it.
 */
export function shellOpenFolder(): ((path: string) => Promise<void>) | undefined {
  if (!inShell()) return undefined;
  return (path) => invoke<void>("shell_open_folder", { path });
}

/**
 * Prompt links (F04): the `t3lab://` link the Shell was started with or was handed by a second
 * start. `take` gives it once; `onLink` tells when a new one is waiting. Undefined in a browser.
 */
export interface PromptLinkShell {
  take(): Promise<string | null>;
  onLink(cb: () => void): () => void;
}

export function promptLinkShell(): PromptLinkShell | undefined {
  if (!inShell()) return undefined;
  return {
    take: () => invoke<string | null>("link_take_pending"),
    onLink: (cb) => {
      let off: (() => void) | undefined;
      let closed = false;
      void import("@tauri-apps/api/event")
        .then(({ listen }) => listen("prompt-link", cb))
        .then((u) => (closed ? u() : (off = u)), () => {});
      return () => {
        closed = true;
        off?.();
      };
    },
  };
}
