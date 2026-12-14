/**
 * The mini chat window (roadmap/tasks.md MW1) through the Shell (src-tauri/src/mini.rs).
 *
 * "Shrink" on a chat opens a small window for that chat (progress and tasks beside the chat) and
 * minimises the main window. The mini window has no close button: its one way out is "Expand",
 * which opens the chat in the main window again and closes the mini window. Undefined in a browser,
 * where there is no Shell.
 */
import { inShell } from "./secrets";

/** The label of a chat's mini window: "mini-" and the chat id (the Shell checks the same rule). */
export const MINI_LABEL_PREFIX = "mini-";
/** The event the Shell sends to the main window on Expand; its payload is the chat id. */
export const MINI_EXPAND_EVENT = "mini-expand";

/** A chat id a window label can carry: letters, digits, "_" and "-" (conv_<ULID>). */
const CHAT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The chat a window label is the mini window of, or undefined for any other window. */
export function miniChatOfLabel(label: string | undefined): string | undefined {
  if (!label?.startsWith(MINI_LABEL_PREFIX)) return undefined;
  const id = label.slice(MINI_LABEL_PREFIX.length);
  return CHAT_ID.test(id) ? id : undefined;
}

export const canShrinkChat = (conversationId: string | undefined): conversationId is string => inShell() && !!conversationId && CHAT_ID.test(conversationId);

const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);

/** Main window: open the chat's mini window (or bring it up if it is open) and minimise the main window. */
export function shrinkChat(conversationId: string): Promise<void> {
  return invoke<void>("mini_open", { conversationId });
}

/** Mini window: back to the chat in the main window; this window closes. */
export function expandChat(): Promise<void> {
  return invoke<void>("mini_expand");
}

let thisWindow: Promise<{ startDragging(): Promise<void> }> | undefined;

/**
 * Mini window: start moving the window with the pointer that is down now (the window has no title
 * bar; its left pane drags it). The module is loaded once, on the first call or by `prepareDrag`.
 */
export function startDrag(): void {
  prepareDrag();
  void thisWindow?.then((w) => w.startDragging()).catch(() => {});
}

/** Loads the window module ahead of the first drag, so the drag starts while the button is down. */
export function prepareDrag(): void {
  if (!inShell()) return;
  thisWindow ??= import("@tauri-apps/api/window").then((m) => m.getCurrentWindow());
}

/** In the Shell: the chat this window is the mini window of, or undefined for the main window. */
export async function currentMiniChat(): Promise<string | undefined> {
  if (!inShell()) return undefined;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return miniChatOfLabel(getCurrentWindow().label);
}

/** Main window: calls `cb` with the chat id each time a mini window expands. */
export function onChatExpand(cb: (conversationId: string) => void): () => void {
  if (!inShell()) return () => {};
  let off: (() => void) | undefined;
  let closed = false;
  void import("@tauri-apps/api/event")
    .then(({ listen }) => listen<string>(MINI_EXPAND_EVENT, (e) => {
      if (typeof e.payload === "string" && CHAT_ID.test(e.payload)) cb(e.payload);
    }))
    .then((u) => (closed ? u() : (off = u)), () => {});
  return () => {
    closed = true;
    off?.();
  };
}
