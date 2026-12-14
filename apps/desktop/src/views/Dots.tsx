/** The middle dot between facts on one line ("Ready · 3 members"). One spacing everywhere: build text with
 *  `DOT` or `joinDots`, and put `<Dot />` between elements in JSX. */
export const DOT = " · ";

/** Join the parts that exist with the dot: `joinDots([a, cond && b])`. */
export function joinDots(parts: ReadonlyArray<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(DOT);
}

export function Dot() {
  return <span className="t3-dot" aria-hidden="true">{"·"}</span>;
}
