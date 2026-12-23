import { createContext, useContext, useEffect, useRef, useState } from "react";

/**
 * Whether the view (or section) this component is in is on screen. Views stay mounted after their
 * first visit and are only hidden, so they keep their state and come back at once; a hidden view
 * should not poll, and may refresh its data when it shows again.
 */
export const ViewActiveContext = createContext(true);

export const useViewActive = () => useContext(ViewActiveContext);

/** Runs `cb` each time the view shows again after being hidden (not on the first mount). */
export function useViewShown(cb: () => void): void {
  const active = useViewActive();
  const was = useRef(active);
  const latest = useRef(cb);
  latest.current = cb;
  useEffect(() => {
    if (active && !was.current) latest.current();
    was.current = active;
  }, [active]);
}

/** At most one call in this long: focus and visibility arrive together, and switching windows is quick. */
export const SHOWN_EVERY_MS = 3000;

/** Calls `cb` when the window gets the focus or becomes visible again, throttled. Returns the stop function. */
export function watchWindowShown(cb: () => void, ms = SHOWN_EVERY_MS, now: () => number = Date.now): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const win = window;
  const doc = document;
  let last = -Infinity;
  const shown = () => {
    if (doc.visibilityState === "hidden") return;
    const at = now();
    if (at - last < ms) return;
    last = at;
    cb();
  };
  win.addEventListener("focus", shown);
  doc.addEventListener("visibilitychange", shown);
  return () => {
    win.removeEventListener("focus", shown);
    doc.removeEventListener("visibilitychange", shown);
  };
}

/**
 * Runs `cb` when the user comes back to the window while this view is on screen: what was installed
 * or changed outside the app shows without a click. For reads only: `cb` must not start anything.
 */
export function useWindowShown(cb: () => void): void {
  const active = useViewActive();
  const latest = useRef(cb);
  latest.current = cb;
  useEffect(() => {
    if (active) return watchWindowShown(() => latest.current());
  }, [active]);
}

/**
 * A repeating call that runs only while it is switched on. Switched on again after a pause it
 * calls once at once (what was missed), then goes on at its interval.
 */
export class Ticker {
  private timer: ReturnType<typeof setInterval> | undefined;
  private ran = false;

  constructor(private readonly cb: () => void, private readonly ms: number) {}

  get running(): boolean {
    return this.timer !== undefined;
  }

  set(on: boolean): void {
    if (on === this.running) return;
    if (!on) {
      clearInterval(this.timer);
      this.timer = undefined;
      return;
    }
    if (this.ran) this.cb();
    this.ran = true;
    this.timer = setInterval(this.cb, this.ms);
  }
}

/**
 * setInterval for a view: `cb` runs every `ms` only while `on` and while the view is on screen. A
 * hidden view (views stay mounted) runs no timer and asks the Core nothing; when it shows again
 * the call runs once at once and the interval goes on.
 */
export function useActiveInterval(cb: () => void, ms: number, on = true): void {
  const active = useViewActive();
  const latest = useRef(cb);
  latest.current = cb;
  const [ticker, setTicker] = useState<Ticker>();
  // A new ticker per `on` period and interval: a poll that starts later does not count as resumed.
  useEffect(() => {
    if (!on) return;
    const t = new Ticker(() => latest.current(), ms);
    setTicker(t);
    return () => {
      t.set(false);
      setTicker(undefined);
    };
  }, [on, ms]);
  useEffect(() => {
    ticker?.set(active);
  }, [ticker, active]);
}
