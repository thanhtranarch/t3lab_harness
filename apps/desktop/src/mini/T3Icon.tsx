/**
 * One icon of T3 Space Solid, the T3Lab design system's icon set (../views/t3Icons.ts): flat, filled
 * with currentColor, on a 24 unit grid, no strokes.
 */
import { icons, type T3IconName } from "../views/t3Icons";

export function T3Icon({ name, size = 16 }: { name: T3IconName; size?: number }) {
  return (
    <svg className="t3-icon" viewBox="0 0 24 24" width={size} height={size} fill="currentColor" fillRule="evenodd" clipRule="evenodd" aria-hidden="true" focusable="false">
      {icons[name].parts.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
