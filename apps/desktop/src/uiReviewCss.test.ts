import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** The layout rules of the UI review, wave 1 (roadmap/ak-ui-review.md). */
const css = readFileSync(fileURLToPath(new URL("./app.css", import.meta.url)), "utf8");
const rule = (sel: string) => css.match(new RegExp(`^${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{[^}]*\\}`, "m"))?.[0] ?? "";

describe("UI review, wave 1", () => {
  it("UI01: a long status cannot widen the provider list past its tile (960 px window)", () => {
    for (const sel of [".rl", ".rl-group"]) expect(rule(sel)).toContain("grid-template-columns: minmax(0, 1fr)");
    for (const sel of [".rl-group", ".rl-status"]) expect(rule(sel)).toContain("min-width: 0");
    expect(rule(".rl-status")).toContain("text-overflow: ellipsis");
  });

  it("UI06: inputs inside a card are one surface step up from the card", () => {
    expect(css).toContain(".t3-card .t3-input, .t3-card .t3-select, .t3-card .t3-textarea { background: var(--t3-surface-3); }");
  });

  it("UI02, UI06: the Microsoft 365 cards keep their text and fields off the card's edge", () => {
    expect(rule(".ms-panel .t3-card")).toContain("padding: var(--t3-sp-5)");
  });

  it("UI07: the Today picker is only as wide as its text", () => {
    expect(rule(".today-add-row .t3-select")).toContain("width: auto");
  });
});
