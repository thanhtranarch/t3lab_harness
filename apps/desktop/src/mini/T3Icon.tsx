/**
 * One icon of T3 Space Solid, the T3Lab design system's icon set (../views/t3Icons.ts): flat, filled
 * with currentColor, on a 24 unit grid, no strokes.
 *
 * "expand" came into the design system in v2.4.2, after ../views/t3Icons.ts was copied, so it is kept
 * here until that file is copied again; its paths are the design system's own.
 */
import { icons, type T3IconName } from "../views/t3Icons";

const extra = {
  expand: {
    label: "Expand",
    parts: [
      "M13.9 3.5H19A1.5 1.5 0 0 1 20.5 5V10.1A1 1 0 0 1 18.79 10.81L13.19 5.21A1 1 0 0 1 13.9 3.5Z",
      "M16.58 5.58L12.68 9.48A1.3 1.3 0 0 1 14.52 11.32L18.42 7.42A1.3 1.3 0 0 1 16.58 5.58Z",
      "M10.1 20.5H5A1.5 1.5 0 0 1 3.5 19V13.9A1 1 0 0 1 5.21 13.19L10.81 18.79A1 1 0 0 1 10.1 20.5Z",
      "M7.42 18.42L11.32 14.52A1.3 1.3 0 0 1 9.48 12.68L5.58 16.58A1.3 1.3 0 0 1 7.42 18.42Z",
    ],
  },
} as const;

export type T3IconOrExtraName = T3IconName | keyof typeof extra;

function partsOf(name: T3IconOrExtraName): readonly string[] {
  if (name in icons) return icons[name as T3IconName].parts;
  return extra[name as keyof typeof extra].parts;
}

export function T3Icon({ name, size = 16 }: { name: T3IconOrExtraName; size?: number }) {
  return (
    <svg className="t3-icon" viewBox="0 0 24 24" width={size} height={size} fill="currentColor" fillRule="evenodd" clipRule="evenodd" aria-hidden="true" focusable="false">
      {partsOf(name).map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
