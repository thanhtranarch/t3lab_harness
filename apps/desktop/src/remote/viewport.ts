/**
 * The web app on a phone or tablet stays inside the part of the screen that is visible.
 * The on-screen keyboard does not resize the page on iOS (and on Android by default): it only
 * shrinks the visual viewport, so a full-height app keeps its composer under the keyboard. This
 * copies the visible height into `--remote-vvh` (remote/responsive.css sizes the app with it) and
 * marks the page while the keyboard is open, so the tab bar can step aside.
 */
import { useSyncExternalStore } from "react";

/** A drop in visible height of at least this many px is the keyboard; a browser's URL bar is smaller. */
export const KEYBOARD_MIN = 120;

/** List and detail side by side from this width (tablets, and large phones held sideways). */
export const TWO_PANE_QUERY = "(min-width: 720px)";

/** Px of the screen the keyboard covers: the tallest height seen at this width, less what is visible now. */
export function keyboardInset(tallest: number, visible: number): number {
  return Math.max(0, Math.round(tallest - visible));
}

interface Root {
  style: { setProperty(name: string, value: string): void; removeProperty(name: string): void };
  dataset: Record<string, string | undefined>;
}

/** Follows the visual viewport until the returned function is called. Does nothing where there is none. */
export function watchViewport(w: Pick<Window, "visualViewport" | "scrollTo" | "scrollY" | "innerWidth"> = window, root: Root = document.documentElement): () => void {
  const vv = w.visualViewport;
  if (!vv) return () => {};
  /** The tallest visible height per width: turning the device starts a new record. */
  let width = 0;
  let tallest = 0;
  const apply = () => {
    // Pinch zoom also shrinks the visual viewport: leave the layout alone then.
    if (Math.abs(vv.scale - 1) > 0.01) return;
    if (w.innerWidth !== width) {
      width = w.innerWidth;
      tallest = 0;
    }
    tallest = Math.max(tallest, vv.height);
    root.style.setProperty("--remote-vvh", `${Math.round(vv.height)}px`);
    if (keyboardInset(tallest, vv.height) >= KEYBOARD_MIN) root.dataset.keyboard = "open";
    else delete root.dataset.keyboard;
    // iOS scrolls the page up to show the focused field; the app already fits what is visible, so put it back.
    if (vv.offsetTop > 0 || w.scrollY > 0) w.scrollTo(0, 0);
  };
  apply();
  vv.addEventListener("resize", apply);
  vv.addEventListener("scroll", apply);
  return () => {
    vv.removeEventListener("resize", apply);
    vv.removeEventListener("scroll", apply);
    root.style.removeProperty("--remote-vvh");
    delete root.dataset.keyboard;
  };
}

/** True when the screen is wide enough for a list and its detail side by side. */
export function useTwoPane(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = typeof matchMedia === "function" ? matchMedia(TWO_PANE_QUERY) : undefined;
      m?.addEventListener("change", cb);
      return () => m?.removeEventListener("change", cb);
    },
    () => typeof matchMedia === "function" && matchMedia(TWO_PANE_QUERY).matches,
    () => false,
  );
}
