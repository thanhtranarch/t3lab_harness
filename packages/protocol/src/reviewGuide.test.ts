import { describe, expect, it } from "vitest";
import type { ChangeSet, FileChangeItem, RevitChangeItem } from "./changesets.js";
import type { Actor } from "./events.js";
import { buildReviewGuide } from "./reviewGuide.js";

const AGENT: Actor = { kind: "agent", id: "arch", label: "Architecture" };
let n = 0;

const row = (elementId: number, over: Partial<RevitChangeItem> = {}): RevitChangeItem => ({
  id: `r${++n}`, kind: "revit", mode: "staged", status: "pending", excluded: false, from: AGENT,
  elementId, category: "Sheets", elementName: `Sheet ${elementId}`, parameter: "Sheet Name", before: "Plan", after: "Floor Plan", beforeRaw: "Plan", warnings: [], updatedAt: "", ...over,
});

const set = (items: ChangeSet["items"]): ChangeSet => ({ id: "cs_1", conversationId: "c", target: "revit", state: "open", items, document: { title: "A" }, createdAt: "", updatedAt: "" });

/** Every item id is in exactly one stop. */
function expectPartition(cs: ChangeSet, stops: ReturnType<typeof buildReviewGuide>) {
  const ids = stops.flatMap((s) => s.itemIds);
  expect(new Set(ids).size).toBe(ids.length);
  expect([...ids].sort()).toEqual(cs.items.map((i) => i.id).sort());
}

describe("buildReviewGuide", () => {
  it("1 delete and 200 equal renames give 2 stops: the delete first, the renames routine", () => {
    const renames = Array.from({ length: 200 }, (_, k) => row(2000 + k));
    const cs = set([...renames, row(9, { category: "Walls", parameter: "exists", change: "deleted", before: "true", after: "false" })]);
    const stops = buildReviewGuide(cs);
    expect(stops.map((s) => [s.rule, s.level, s.itemIds.length])).toEqual([["deleted", "look_closely", 1], ["group", "routine", 200]]);
    expect(stops[0]!.title).toBe("Deleted elements (1)");
    expect(stops[0]!.why).toMatch(/Deleting 1 element \(Walls\)/);
    expect(stops[1]).toMatchObject({ title: "Sheets · Sheet Name (200)", category: "Sheets", parameter: "Sheet Name", elements: 200 });
    expect(stops[1]!.why).toBe("The same change on 200 elements: Plan → Floor Plan. A few examples are enough.");
    expect(stops[1]!.examples).toEqual(["2000 Sheet 2000: Sheet Name Plan → Floor Plan", "2001 Sheet 2001: Sheet Name Plan → Floor Plan", "2002 Sheet 2002: Sheet Name Plan → Floor Plan"]);
    expectPartition(cs, stops);
  });

  it("an empty set gives no stops", () => {
    expect(buildReviewGuide(set([]))).toEqual([]);
  });

  it("orders the rules: deleted, created, type or family, other discipline, empty value, then groups", () => {
    const cs = set([
      row(1, { category: "Walls", parameter: "Comments", before: "a", after: "b" }),
      row(2, { category: "Walls", parameter: "Comments", before: "x", after: "" }),
      row(3, { category: "Ducts", parameter: "Comments", before: "a", after: "b" }),
      row(4, { category: "Walls", parameter: "Type", before: "Generic 200", after: "Brick 300" }),
      row(-5, { category: "Doors", parameter: "exists", change: "created", before: "false", after: "true" }),
      row(-5, { category: "Doors", parameter: "Mark", before: null, after: "D1" }),
      row(6, { category: "Walls", parameter: "exists", change: "deleted", before: "true", after: "false" }),
      row(6, { category: "Walls", parameter: "Comments", before: "a", after: "b" }),
    ]);
    const stops = buildReviewGuide(cs, { ownCategories: ["walls", "Doors"] });
    expect(stops.map((s) => s.rule)).toEqual(["deleted", "created", "type_change", "other_discipline", "empty_value", "group"]);
    expect(stops.slice(0, 5).every((s) => s.level === "look_closely")).toBe(true);
    // Every row of a created or deleted element goes with it.
    expect(stops[0]!.itemIds).toHaveLength(2);
    expect(stops[1]!.itemIds).toHaveLength(2);
    expect(stops[1]!.elements).toBe(1);
    expect(stops[3]!.why).toMatch(/^Ducts: not in this chat's own categories/);
    expect(stops[5]).toMatchObject({ level: "normal", itemIds: [cs.items[0]!.id] });
    expectPartition(cs, stops);
  });

  it("without ownCategories there is no other-discipline stop", () => {
    const cs = set([row(3, { category: "Ducts", parameter: "Comments" })]);
    expect(buildReviewGuide(cs).map((s) => s.rule)).toEqual(["group"]);
    expect(buildReviewGuide(cs, { ownCategories: [] }).map((s) => s.rule)).toEqual(["group"]);
  });

  it("one stop per (category, parameter); routine needs one old → new value on more than 20 elements", () => {
    const same = (count: number, parameter: string) => Array.from({ length: count }, (_, k) => row(100 * parameter.length + k, { parameter, before: "a", after: "b" }));
    const mixed = Array.from({ length: 30 }, (_, k) => row(5000 + k, { parameter: "Mark", before: null, after: `M${k}` }));
    const cs = set([...same(21, "Comments"), ...same(20, "Title"), ...mixed]);
    const stops = buildReviewGuide(cs);
    expect(stops.map((s) => [s.parameter, s.level, s.itemIds.length])).toEqual([["Mark", "normal", 30], ["Title", "normal", 20], ["Comments", "routine", 21]]);
    expect(stops[0]!.why).toBe("30 changes to 30 elements, 30 different value changes.");
    expect(stops[0]!.examples).toHaveLength(3);
    expectPartition(cs, stops);
  });

  it("reads file sets too: new files are a look-closely stop, changed files one group", () => {
    const file = (path: string, op: FileChangeItem["op"]): FileChangeItem => ({
      id: `f_${path}`, kind: "file", path, op, mode: "staged", status: "pending", excluded: false, from: AGENT, beforeSize: null, afterSize: 1, added: 1, removed: 0, updatedAt: "",
    });
    const cs: ChangeSet = { id: "cs_f", conversationId: "c", target: "files", state: "open", items: [file("a.md", "replace"), file("b.md", "create")], createdAt: "", updatedAt: "" };
    const stops = buildReviewGuide(cs, { ownCategories: ["Walls"] });
    expect(stops.map((s) => [s.rule, s.title])).toEqual([["created", "New files (1)"], ["group", "Files · Changed file (1)"]]);
    expectPartition(cs, stops);
  });

  it("is pure: the set is not changed and the same input gives the same tour", () => {
    const cs = set([row(1), row(2, { parameter: "Type" })]);
    const before = JSON.stringify(cs);
    expect(buildReviewGuide(cs)).toEqual(buildReviewGuide(cs));
    expect(JSON.stringify(cs)).toBe(before);
  });
});
