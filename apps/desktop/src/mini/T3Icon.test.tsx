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
});
