/**
 * The chat's keyboard shortcuts (roadmap/w-chat-ux.md W.2.4). Pure: the key event in, the action
 * out, so each key can be tested without a window. Ctrl and Cmd count as the same key.
 * Enter, Shift+Enter and A / D on an approval card are handled where they always were
 * (the composer, PermissionCard); they are listed in the help but not here.
 */
export type ChatShortcut = "panel" | "newChat" | "stop" | "help" | "agents" | "editLast";

export interface ShortcutEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export function chatShortcut(e: ShortcutEvent): ChatShortcut | undefined {
  const mod = !!(e.ctrlKey || e.metaKey);
  if (e.altKey) return !mod && !e.shiftKey && e.key === "ArrowUp" ? "editLast" : undefined;
  if (!mod) return undefined;
  const k = e.key.toLowerCase();
  if (e.shiftKey) return k === "a" ? "agents" : undefined;
  switch (k) {
    case "b": return "panel";
    case "n": return "newChat";
    case ".": return "stop";
    case "/": return "help";
    default: return undefined;
  }
}
