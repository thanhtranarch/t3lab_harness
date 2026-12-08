import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

/** `useLayoutEffect` in the browser; on the server (static renders in tests) it would only warn. */
const useIsoLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Puts the highlight pill under the pressed button (CSS variables read by `.seg-pill::before`). */
function place(el: HTMLElement | null) {
  // A hidden view (kept mounted) has no size: keep the last place, so the pill does not slide when it shows.
  if (!el || !el.offsetWidth) return;
  const on = el.querySelector<HTMLElement>(':scope > [aria-pressed="true"]');
  el.style.setProperty("--seg-x", `${on ? on.offsetLeft : 0}px`);
  el.style.setProperty("--seg-w", `${on ? on.offsetWidth : 0}px`);
}

/**
 * The segmented control for 2 to 4 modes (Chat / Live graph / Sequence, Visual / CLI, …): one
 * highlight that slides to the pressed option, labels that never change weight or size, so nothing
 * shifts. The slide starts only after the first placement (no motion on mount) and is off with
 * prefers-reduced-motion. Children are buttons with aria-pressed.
 */
export function Segmented({ label, className = "", title, children }: { label: string; className?: string; title?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // After every render: the pressed option or a label may have changed.
  useIsoLayout(() => place(ref.current));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => (el.dataset.ready = "1"));
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => place(el)) : undefined;
    ro?.observe(el);
    return () => (cancelAnimationFrame(frame), ro?.disconnect());
  }, []);
  return (
    <div ref={ref} className={`t3-seg seg-pill${className ? ` ${className}` : ""}`} role="group" aria-label={label} title={title}>
      {children}
    </div>
  );
}
