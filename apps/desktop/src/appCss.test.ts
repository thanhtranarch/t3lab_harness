import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** app.css against DESIGN.md and design/design-system/tokens.css (task U04). */
const css = readFileSync(fileURLToPath(new URL("./app.css", import.meta.url)), "utf8");
const lines = css.split("\n");

describe("app.css follows the T3 Lattice tokens", () => {
  it("has no text under 11 px, the floor in DESIGN.md (Typography)", () => {
    const small = lines.filter((l) => [...l.matchAll(/font-size:\s*([\d.]+)px/g)].some((m) => Number(m[1]) < 11));
    expect(small).toEqual([]);
  });

  it("takes colours from the tokens: no hex colours", () => {
    expect(lines.filter((l) => /#[0-9a-fA-F]{3,8}\b/.test(l.replace(/\/\*.*?\*\//g, "")))).toEqual([]);
  });

  it("uses the radius tokens for pills and the tile radii", () => {
    expect(lines.filter((l) => /border-radius:\s*(999px|10px|14px|20px)/.test(l))).toEqual([]);
  });

  it("moves nothing when a panel opens: the artifact panel only fades in (DESIGN.md, Motion)", () => {
    const frames = css.match(/@keyframes art-panel-in \{[^\n]*\}/)?.[0] ?? "";
    expect(frames).toContain("opacity");
    expect(frames).not.toContain("transform");
  });

  it("has one loop, the running-step shimmer: var(--t3-shimmer), only without reduced motion (DESIGN.md, Motion)", () => {
    expect(css).toMatch(/@keyframes t3-shimmer \{[^\n]*background-position[^\n]*\}/);
    const block = css.match(/@media \(prefers-reduced-motion: no-preference\) \{\n  \.t3-shimmer \{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(block).toContain("animation: t3-shimmer var(--t3-shimmer) linear infinite");
    expect(block).toContain("var(--t3-running)");
    // The only infinite animation in app.css, and nowhere outside that media block.
    expect(css.match(/infinite/g)).toHaveLength(1);
    expect(css.replace(block, "")).not.toMatch(/animation:[^;]*t3-shimmer/);
  });
});
