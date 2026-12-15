import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RailIcon, railIconParts, type RailIconName } from "./RailIcons";

const NAMES: RailIconName[] = ["chat", "inbox", "today", "drawings", "models", "knowledge", "memory", "batch", "schedules", "skills", "agents", "improve", "connections", "settings", "light", "dark", "system", "update"];

describe("The rail icons follow T3 Space Solid", () => {
  it("every rail entry has filled paths", () => {
    for (const n of NAMES) expect(railIconParts(n).length, n).toBeGreaterThan(0);
  });

  it("draws filled shapes in currentColor, with no strokes", () => {
    for (const n of NAMES) {
      const svg = renderToStaticMarkup(<RailIcon name={n} />);
      expect(svg).toContain('fill="currentColor"');
      expect(svg).toContain('fill-rule="evenodd"');
      expect(svg).not.toContain("stroke");
    }
  });
});
