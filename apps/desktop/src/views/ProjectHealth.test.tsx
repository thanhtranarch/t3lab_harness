import type { HealthModelHistory } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProjectHealthView, trendPoints } from "./ProjectHealth";

const tower: HealthModelHistory = {
  model: "Tower.rvt",
  key: "Tower-1234abcd",
  runs: [{ at: "2026-12-01T08:00:00Z", score: 70, ran: 20, notChecked: 9 }, { at: "2026-12-08T08:00:00Z", score: 88, ran: 22, notChecked: 7 }],
  moved: [{ rule: "core-bim:MH-001", before: { outcome: "fail", severity: "major", value: 1200 }, after: { outcome: "pass", severity: "major", value: 120 }, change: "better" }],
};

describe("project health (BK08)", () => {
  it("draws the score line from 0 at the bottom to 100 at the top", () => {
    expect(trendPoints([0, 100], 100, 50)).toBe("0,50 100,0");
    expect(trendPoints([50], 100, 50)).toBe("0,25");
    expect(trendPoints([], 100, 50)).toBe("");
  });

  it("shows each model's last score, its runs as a line and a table, and the rules that moved", () => {
    const html = renderToStaticMarkup(<ProjectHealthView models={[tower]} />);
    expect(html).toContain("Tower.rvt");
    expect(html).toContain("Score 88");
    expect(html).toContain("<polyline");
    expect(html).toContain("core-bim:MH-001");
    expect(html).toContain("Better");
    expect(html).toContain("Fail 1200");
    // Newest run first in the table.
    expect(html.indexOf(">88<")).toBeLessThan(html.indexOf(">70<"));
  });

  it("says how to start when there is no run", () => {
    const html = renderToStaticMarkup(<ProjectHealthView models={[]} />);
    expect(html).toContain("$model-health");
  });
});
