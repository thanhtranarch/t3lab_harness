import { createContext, useContext, useEffect, useRef } from "react";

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
