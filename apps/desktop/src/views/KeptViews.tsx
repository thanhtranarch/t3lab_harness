import { Suspense, useRef, type ComponentType, type ReactNode } from "react";
import { ViewActiveContext } from "../core/viewActive";

/** The views opened so far, the current one included. Kept for the life of the component. */
export function useVisited<V extends string>(current: V): ReadonlySet<V> {
  const visited = useRef(new Set<V>()).current;
  visited.add(current);
  return visited;
}

/**
 * Each view visited so far stays mounted: the current one shows, the others are hidden
 * (display: none), so coming back is instant and keeps the view's state, scroll and data. A view is
 * never mounted before its first visit (some start checks when they open). display: contents keeps
 * the view's tiles in the app grid. A hidden view knows it through useViewActive().
 */
export function KeptViews<V extends string>({ current, visited, views, fallback }: {
  current: V;
  visited: ReadonlySet<V>;
  views: Partial<Record<V, ComponentType>>;
  fallback: (v: V) => ReactNode;
}) {
  return (
    <>
      {(Object.keys(views) as V[]).filter((v) => visited.has(v)).map((v) => {
        const View = views[v] as ComponentType;
        return (
          <div key={v} className="view-keep" style={{ display: v === current ? "contents" : "none" }}>
            <ViewActiveContext.Provider value={v === current}>
              <Suspense fallback={fallback(v)}>
                <View />
              </Suspense>
            </ViewActiveContext.Provider>
          </div>
        );
      })}
    </>
  );
}
