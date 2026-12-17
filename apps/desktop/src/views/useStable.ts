import { useRef } from "react";

/**
 * An object of functions whose identity never changes, each calling the newest version passed in.
 * A memoised part (MessageList) gets its callbacks this way, so a parent render (a key press in the
 * composer) does not give it new props. The keys must stay the same from render to render.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useStable<T extends Record<string, (...args: any[]) => any>>(fns: T): T {
  const latest = useRef(fns);
  latest.current = fns;
  const stable = useRef<T>();
  if (!stable.current) {
    const out = {} as Record<string, unknown>;
    for (const key of Object.keys(fns)) out[key] = (...args: unknown[]) => latest.current[key]!(...args);
    stable.current = out as T;
  }
  return stable.current;
}
