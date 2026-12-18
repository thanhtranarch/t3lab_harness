/**
 * What the web shell asks of the Shell through the Core (roadmap/ws-web-shell.md). The web page has
 * no Tauri bridge, so keys reach the OS keychain this way: the Core prints a `T3_SECRET_SET` line
 * on its stdout, which only the Shell reads (the same line the Core already uses for its own
 * sign-in tokens, aps/secretSink.ts). "Update now" is a `T3_SHELL_CMD` line. Values never come back.
 */
import { SECRET_LINE } from "../aps/secretSink.js";

export const SHELL_CMD_LINE = "T3_SHELL_CMD ";

export interface KeychainRelay {
  /** False without a Shell (dev): nothing is saved, the caller keeps the value in memory only. */
  readonly saving: boolean;
  set(name: string, value: string): boolean;
  remove(name: string): void;
  has(name: string): boolean;
}

/** `known`: the names the Core took from its environment at start, which the Shell read from the keychain. */
export function keychainRelay(env: NodeJS.ProcessEnv, known: Iterable<string>, write: (line: string) => void = (l) => void process.stdout.write(l)): KeychainRelay {
  const saving = env.T3_SHELL_SECRETS === "1";
  const names = new Set(known);
  return {
    saving,
    set(name, value) {
      names.add(name);
      if (!saving) return false;
      write(`${SECRET_LINE}${JSON.stringify({ name, value })}\n`);
      return true;
    },
    remove(name) {
      names.delete(name);
      if (saving) write(`${SECRET_LINE}${JSON.stringify({ name, value: null })}\n`);
    },
    has: (name) => names.has(name),
  };
}

/** What the Core may ask of the Shell: "update now", or show a web pairing code on this PC (webShell/codePair.ts). */
export type ShellCommand = "update" | { cmd: "pairCode"; code: string };

/** Sends a command to the Shell; false without one. */
export function shellCommand(env: NodeJS.ProcessEnv, write: (line: string) => void = (l) => void process.stdout.write(l)): (cmd: ShellCommand) => boolean {
  return (cmd) => {
    if (env.T3_SHELL_SECRETS !== "1") return false;
    write(`${SHELL_CMD_LINE}${JSON.stringify(typeof cmd === "string" ? { cmd } : cmd)}\n`);
    return true;
  };
}
