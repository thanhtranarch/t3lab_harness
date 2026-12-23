import type { Clash } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { clashGroups, clashViewReducer, initialClashView, selectionState, showTargets, statusCounts, visibleClashes, type ClashViewAction, type ClashViewState } from "./clashView";

const c = (id: string, test: string, status: Clash["status"], a: Clash["a"], b: Clash["b"], extra: Partial<Clash> = {}): Clash => ({ id: `${test}/${id}`, test, name: id, status, a, b, ...extra });
const CLASHES: Clash[] = [
  c("Clash1", "ARC vs STR", "new", { name: "Basic Wall", guid: "2O2Fr$t4X7Zf8NOew3FLOH" }, { name: "Column", guid: "1hOSvn6df7F8_7GcBWlRGQ" }, { grid: "B-2", level: "Level 1" }),
  c("Clash2", "ARC vs STR", "active", { name: "Slab" }, { name: "Column", elementId: 412233 }),
  c("Clash1", "MEP vs STR", "new", { name: "Duct", elementId: 356712, layer: "Level 1" }, { name: "W12x26", elementId: 298114 }),
  c("Clash2", "MEP vs STR", "resolved", { name: "Pipe" }, { name: "W12x26" }),
];

const run = (...actions: ClashViewAction[]): ClashViewState => actions.reduce(clashViewReducer, initialClashView);

describe("Clash view reducer", () => {
  it("filters by text over names, ids, grid and layer, by status and by test", () => {
    expect(visibleClashes(run(), CLASHES)).toHaveLength(4);
    expect(visibleClashes(run({ type: "query", query: "w12x26 level" }), CLASHES).map((x) => x.id)).toEqual(["MEP vs STR/Clash1"]);
    expect(visibleClashes(run({ type: "query", query: "412233" }), CLASHES).map((x) => x.id)).toEqual(["ARC vs STR/Clash2"]);
    expect(visibleClashes(run({ type: "query", query: "b-2" }), CLASHES).map((x) => x.id)).toEqual(["ARC vs STR/Clash1"]);
    expect(visibleClashes(run({ type: "toggleStatus", status: "new" }), CLASHES).map((x) => x.status)).toEqual(["new", "new"]);
    expect(visibleClashes(run({ type: "toggleStatus", status: "new" }, { type: "toggleStatus", status: "new" }), CLASHES)).toHaveLength(4);
    expect(visibleClashes(run({ type: "test", test: "MEP vs STR" }, { type: "toggleStatus", status: "resolved" }), CLASHES).map((x) => x.id)).toEqual(["MEP vs STR/Clash2"]);
    // Ticking every status is the same as none.
    const all = run(...(["new", "active", "reviewed", "approved", "resolved"] as const).map((status) => ({ type: "toggleStatus" as const, status })));
    expect(all.statuses).toEqual([]);
  });

  it("groups by test with counts per status, and folds groups", () => {
    const g = clashGroups(run(), CLASHES);
    expect(g.map((x) => [x.test, x.clashes.length, x.counts])).toEqual([
      ["ARC vs STR", 2, { new: 1, active: 1 }],
      ["MEP vs STR", 2, { new: 1, resolved: 1 }],
    ]);
    expect(clashGroups(run({ type: "toggleGroup", test: "ARC vs STR" }), CLASHES)[0]!.collapsed).toBe(true);
    const flat = clashGroups(run({ type: "groupByTest", on: false }), CLASHES);
    expect(flat).toHaveLength(1);
    expect(flat[0]!.clashes).toHaveLength(4);
    expect(statusCounts(CLASHES)).toEqual({ new: 2, active: 1, reviewed: 0, approved: 0, resolved: 1 });
  });

  it("selects one, all of a group (and again to clear them), focuses and resets", () => {
    let s = run({ type: "toggleSelect", id: "ARC vs STR/Clash1" });
    expect(s.selected).toEqual(["ARC vs STR/Clash1"]);
    s = clashViewReducer(s, { type: "selectAll", ids: ["ARC vs STR/Clash1", "ARC vs STR/Clash2"] });
    expect(s.selected).toEqual(["ARC vs STR/Clash1", "ARC vs STR/Clash2"]);
    s = clashViewReducer(s, { type: "selectAll", ids: ["ARC vs STR/Clash1", "ARC vs STR/Clash2"] });
    expect(s.selected).toEqual([]);
    s = clashViewReducer(s, { type: "focus", id: "MEP vs STR/Clash1" });
    expect(s.focused).toBe("MEP vs STR/Clash1");
    s = clashViewReducer({ ...s, groupByTest: false, query: "x" }, { type: "reset" });
    expect(s).toEqual({ ...initialClashView, groupByTest: false });
  });

  it("the header box: none, some or all of the shown clashes; selecting again clears only those", () => {
    const shown = ["ARC vs STR/Clash1", "ARC vs STR/Clash2"];
    expect(selectionState([], shown)).toBe("none");
    expect(selectionState(["MEP vs STR/Clash1"], shown)).toBe("none");
    expect(selectionState(["ARC vs STR/Clash1"], shown)).toBe("some");
    expect(selectionState([...shown, "MEP vs STR/Clash1"], shown)).toBe("all");
    expect(selectionState([], [])).toBe("none");
    const s = run({ type: "toggleSelect", id: "MEP vs STR/Clash1" }, { type: "selectAll", ids: shown }, { type: "selectAll", ids: shown });
    expect(s.selected).toEqual(["MEP vs STR/Clash1"]);
  });

  it("says what Show in model can use", () => {
    expect(showTargets(CLASHES[0]!)).toEqual({ guids: ["2O2Fr$t4X7Zf8NOew3FLOH", "1hOSvn6df7F8_7GcBWlRGQ"], elementIds: [] });
    expect(showTargets(CLASHES[2]!)).toEqual({ guids: [], elementIds: [356712, 298114] });
    expect(showTargets(CLASHES[1]!)).toEqual({ guids: [], elementIds: [412233] });
  });
});
