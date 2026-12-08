/**
 * Placeholder for a view whose code is still loading (only in the first moments after start: the
 * code of every view is loaded at idle). It is the view shell itself (views/ViewShell.tsx): the
 * same tiles, a title and a sub-line where the header will be, then rows, so nothing jumps when the
 * view comes; it does not move (DESIGN.md: no loops, no loading animation).
 */
export function ViewSkeleton({ label, view, side }: { label: string; view?: string; side?: boolean }) {
  return (
    <div className="vs main-span view-skel" data-view={view} data-variant={side ? "side" : "single"} role="status" aria-busy="true">
      {side && <div className="t3-tile vs-side" aria-hidden="true" />}
      <div className="t3-tile scroll-view vs-main">
        <span className="sr-only">{label}</span>
        <div className="vs-col">
          <div className="vs-head" aria-hidden="true">
            <div className="skel skel-title" />
            <div className="skel skel-lead" />
          </div>
          <div className="vs-body">
            <SkeletonRows rows={6} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Rows the height of a table or list row, to hold the place of data that is on its way. */
export function SkeletonRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="skel-rows" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skel skel-row" />)}
    </div>
  );
}
