/**
 * Placeholder for a view whose code is still loading (only in the first moments after start: the
 * code of every view is loaded at idle). It has the size of a view, a title and rows, so nothing
 * jumps when the view comes; it does not move (DESIGN.md: no loops, no loading animation).
 */
export function ViewSkeleton({ label }: { label: string }) {
  return (
    <main className="main-span t3-tile scroll-view view-skel" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="skel skel-title" aria-hidden="true" />
      <div className="skel skel-lead" aria-hidden="true" />
      <SkeletonRows rows={6} />
    </main>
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
