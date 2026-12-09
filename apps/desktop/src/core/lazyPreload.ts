import { Suspense, createElement, lazy, useState, type ComponentType, type ReactNode } from "react";
import { loadWholeLanguage } from "../i18n";

const loaders: (() => Promise<unknown>)[] = [];

export type Preloadable<P extends object> = ComponentType<P> & { preload: () => Promise<unknown> };

/**
 * React.lazy that can be loaded ahead of time. Once its code is in, the component renders at once,
 * without a Suspense fallback. preloadIdle() loads every one of them while the app is idle.
 */
export function lazyPreload<P extends object>(load: () => Promise<ComponentType<P>>): Preloadable<P> {
  let loaded: ComponentType<P> | undefined;
  let promise: Promise<{ default: ComponentType<P> }> | undefined;
  const preload = () =>
    (promise ??= Promise.all([load(), loadWholeLanguage()]).then(
      ([c]) => ((loaded = c), { default: c }),
      (err: unknown) => {
        promise = undefined;
        throw err;
      },
    ));
  const Lazy = lazy(preload);
  function Preloaded(props: P) {
    // Picked once per mount: switching from the lazy wrapper to the loaded component would remount it.
    const [C] = useState<ComponentType<P>>(() => loaded ?? (Lazy as unknown as ComponentType<P>));
    return createElement(C, props);
  }
  loaders.push(() => preload().catch(() => {}));
  return Object.assign(Preloaded, { preload });
}

/**
 * lazyPreload for a part of a screen (a dialog, a side panel, a card): it brings its own empty
 * Suspense boundary, so loading its code never replaces the screen around it. `fallback` draws what
 * stands in for it meanwhile (nothing by default).
 */
export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>, fallback?: (props: P) => ReactNode): Preloadable<P> {
  const Inner = lazyPreload(load);
  function Part(props: P) {
    return createElement(Suspense, { fallback: fallback ? fallback(props) : null }, createElement(Inner as ComponentType<P>, props));
  }
  return Object.assign(Part, { preload: Inner.preload });
}

type Idle =(cb: () => void) => void;
const onIdle: Idle = (cb) => {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(cb, { timeout: 1000 });
  else setTimeout(cb, 50);
};

/**
 * Loads the code of every lazyPreload component once the app is idle, so opening a view or a panel
 * never waits for its code. Only code: nothing is rendered or asked of the Core. The browser
 * evaluates each module in a task of its own, so the start stays smooth.
 */
export function preloadIdle(idle: Idle = onIdle): Promise<void> {
  return new Promise((resolve) => idle(() => void Promise.all(loaders.map((l) => l())).then(() => resolve())));
}
