/**
 * The keys that work in every view (roadmap FS09): Ctrl+K opens "Go to", Ctrl+1 to Ctrl+9 open the
 * rail's views in their on-screen order. Pure, like chatShortcuts.ts.
 *
 * On a Mac it is Cmd only: Ctrl+K in a text field deletes to the end of the line there, and stays so.
 * The number keys work only in the desktop app: a browser keeps them for its tabs.
 */
import type { ShortcutEvent } from "./chatShortcuts";

export type AppShortcut = { kind: "quick" } | { kind: "view"; index: number };

export interface Platform {
  mac: boolean;
  /** The desktop app, not a browser. */
  shell: boolean;
}

export const isMac = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");

export function appShortcut(e: ShortcutEvent & { code?: string; repeat?: boolean }, p: Platform): AppShortcut | undefined {
  const mod = p.mac ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey;
  // Alt is out too: AltGr arrives as Ctrl+Alt and types characters.
  if (!mod || e.altKey || e.shiftKey || e.repeat) return undefined;
  if (e.key.toLowerCase() === "k") return { kind: "quick" };
  // By the key's place, not its character: the Vietnamese and French layouts put letters or signs on that row.
  const digit = p.shell ? /^Digit([1-9])$/.exec(e.code ?? "") : null;
  return digit ? { kind: "view", index: Number(digit[1]) - 1 } : undefined;
}
