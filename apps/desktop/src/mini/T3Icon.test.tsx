import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { T3Icon } from "./T3Icon";

describe("T3Icon", () => {
  it("draws a T3 Space Solid icon filled with currentColor, with no strokes", () => {
    const html = renderToStaticMarkup(<T3Icon name="harness" />);
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain("<path");
    expect(html).not.toContain("stroke");
  });

  it("draws the design system's expand icon, which the mini window's Expand button uses", () => {
    const html = renderToStaticMarkup(<T3Icon name="expand" />);
    expect(html.match(/<path /g)?.length).toBe(4);
    expect(html).toContain('d="M13.9 3.5H19');
  });
});
