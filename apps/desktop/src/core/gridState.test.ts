import { describe, expect, it } from "vitest";
import {
  acceptsTyping, emptyGrid, gridCols, gridKey, gridKeyFor, gridReducer, loadGrid, moveFocus, openIds, parseGrid, saveGrid, sizeFor,
  type GridAction, type GridSize, type GridState, type KeyLike,
} from "./gridState";

const run = (s: GridState, ...a: GridAction[]) => a.reduce(gridReducer, s);
const grid = (size: GridSize, panes: (string | null)[], focus = 0): GridState => ({ size, panes: [...panes, ...Array<null>(size - panes.length).fill(null)], focus });
/** No chat appears in two panes. */
const unique = (s: GridState) => openIds(s).length === new Set(openIds(s)).size;
const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...mods });

describe("gridState: the reducer", () => {
  it("starts empty with two panes", () => {
    expect(emptyGrid()).toEqual({ size: 2, panes: [null, null], focus: 0 });
  });

  it("size: grows with empty panes, keeps the chats, clamps the focus", () => {
    const s = run(grid(2, ["a", "b"], 1), { type: "size", size: 6 });
    expect(s).toEqual({ size: 6, panes: ["a", "b", null, null, null, null], focus: 1 });
    expect(run(s, { type: "size", size: 6 })).toBe(s);
  });

  it("size: a smaller grid moves the chats of the panes that go into empty panes that stay, and closes the rest", () => {
    const s = grid(6, ["a", null, "c", null, "e", "f"], 5);
    const four = run(s, { type: "size", size: 4 });
    expect(four).toEqual({ size: 4, panes: ["a", "e", "c", "f"], focus: 3 });
    const two = run(grid(4, ["a", "b", "c", "d"]), { type: "size", size: 2 });
    expect(two.panes).toEqual(["a", "b"]);
    expect(unique(four) && unique(two)).toBe(true);
  });

  it("put: fills the first empty pane and focuses it; a full grid replaces the focused pane", () => {
    expect(run(grid(4, ["a", null, "c"], 0), { type: "put", id: "x" })).toEqual({ size: 4, panes: ["a", "x", "c", null], focus: 1 });
    expect(run(grid(2, ["a", "b"], 1), { type: "put", id: "x" }).panes).toEqual(["a", "x"]);
  });

  it("put: a chat that is open already is not added again, its pane takes the focus", () => {
    const s = run(grid(4, ["a", "b", null, null]), { type: "put", id: "b" });
    expect(s.panes).toEqual(["a", "b", null, null]);
    expect(s.focus).toBe(1);
  });

  it("replace: the chat takes the pane; a chat open elsewhere swaps with it, so none is lost or doubled", () => {
    const s = run(grid(4, ["a", "b", "c", null]), { type: "replace", index: 0, id: "x" });
    expect(s.panes).toEqual(["x", "b", "c", null]);
    const swapped = run(grid(4, ["a", "b", "c", null]), { type: "replace", index: 0, id: "c" });
    expect(swapped.panes).toEqual(["c", "b", "a", null]);
    const intoEmpty = run(grid(4, ["a", "b", null, null]), { type: "replace", index: 3, id: "a" });
    expect(intoEmpty.panes).toEqual([null, "b", null, "a"]);
    expect(run(swapped, { type: "replace", index: 0, id: "c" }).panes).toEqual(swapped.panes);
    expect([s, swapped, intoEmpty].every(unique)).toBe(true);
  });

  it("close: empties the pane and keeps the others; closing an empty pane changes nothing", () => {
    const s = grid(4, ["a", "b", "c", null], 2);
    expect(run(s, { type: "close", index: 1 })).toEqual({ size: 4, panes: ["a", null, "c", null], focus: 2 });
    expect(run(s, { type: "close", index: 3 })).toBe(s);
  });

  it("focus: moves the focus, clamped to the panes", () => {
    const s = grid(4, ["a"]);
    expect(run(s, { type: "focus", index: 3 }).focus).toBe(3);
    expect(run(s, { type: "focus", index: 9 }).focus).toBe(3);
    expect(run(s, { type: "focus", index: -2 }).focus).toBe(0);
    expect(run(s, { type: "focus", index: 0 })).toBe(s);
  });

  it("open: a list of chats takes the panes from the first, in the smallest size that fits (at most 6), a chat once", () => {
    expect(run(grid(6, ["z"], 4), { type: "open", ids: ["a", "b"] })).toEqual({ size: 2, panes: ["a", "b"], focus: 0 });
    expect(run(emptyGrid(), { type: "open", ids: ["a", "b", "c"] })).toEqual({ size: 4, panes: ["a", "b", "c", null], focus: 0 });
    expect(run(emptyGrid(), { type: "open", ids: ["a", "b", "a", "c", "d", "e"] }).size).toBe(6);
    const many = run(emptyGrid(), { type: "open", ids: ["1", "2", "3", "4", "5", "6", "7", "8"] });
    expect(many.panes).toEqual(["1", "2", "3", "4", "5", "6"]);
    const same = emptyGrid(4);
    expect(run(same, { type: "open", ids: [] })).toBe(same);
  });

  it("sizes: 2, 4 or 6, the smallest that fits", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(sizeFor)).toEqual([2, 2, 2, 4, 4, 6, 6]);
  });
});

describe("gridState: layout and keys", () => {
  it("columns: 2 = two columns, 4 = 2 x 2, 6 = 3 x 2 (2 x 3 under 1100 px), one pane under 860 px", () => {
    expect(([2, 4, 6] as const).map((n) => gridCols(n, 1400))).toEqual([2, 2, 3]);
    expect(gridCols(6, 1099)).toBe(2);
    expect(gridCols(6, 1100)).toBe(3);
    expect(([2, 4, 6] as const).map((n) => gridCols(n, 859))).toEqual([1, 1, 1]);
  });

  it("moves the focus by position and stays at an edge", () => {
    const s = (focus: number) => grid(6, [], focus);
    expect(moveFocus(s(0), "right", 3)).toBe(1);
    expect(moveFocus(s(0), "down", 3)).toBe(3);
    expect(moveFocus(s(2), "right", 3)).toBe(2);
    expect(moveFocus(s(2), "up", 3)).toBe(2);
    expect(moveFocus(s(4), "left", 3)).toBe(3);
    expect(moveFocus(s(4), "down", 3)).toBe(4);
    expect(moveFocus(grid(4, [], 1), "down", 2)).toBe(3);
    expect(moveFocus(grid(2, [], 0), "right", 2)).toBe(1);
    // One pane shows: the arrows step through the panes.
    expect(moveFocus(grid(4, [], 1), "right", 1)).toBe(2);
    expect(moveFocus(grid(4, [], 0), "left", 1)).toBe(0);
  });

  it("Ctrl + 1 to 6 focuses pane n and its composer, only for panes that exist", () => {
    expect(gridKey(key("3"), grid(4, []), 2)).toEqual({ index: 2, composer: true });
    expect(gridKey(key("5"), grid(4, []), 2)).toBeUndefined();
    expect(gridKey(key("!", { code: "Digit1" }), grid(2, []), 2)).toEqual({ index: 0, composer: true });
    expect(gridKey(key("1", { ctrlKey: false }), grid(2, []), 2)).toBeUndefined();
    expect(gridKey(key("1", { metaKey: true }), grid(2, []), 2)).toBeUndefined();
    expect(gridKey(key("7"), grid(6, []), 3)).toBeUndefined();
  });

  it("Ctrl + Alt + an arrow moves the focus and leaves the caret where it is", () => {
    expect(gridKey(key("ArrowRight", { altKey: true }), grid(4, [], 0), 2)).toEqual({ index: 1, composer: false });
    expect(gridKey(key("ArrowDown", { altKey: true }), grid(4, [], 1), 2)).toEqual({ index: 3, composer: false });
    expect(gridKey(key("ArrowDown"), grid(4, [], 1), 2)).toBeUndefined();
    expect(gridKey(key("a", { altKey: true }), grid(4, [], 1), 2)).toBeUndefined();
  });

  it("typing is accepted only by the focused pane", () => {
    const s = grid(4, ["a", "b", "c"], 1);
    expect([0, 1, 2, 3].map((i) => acceptsTyping(s, i))).toEqual([false, true, false, false]);
    const moved = run(s, { type: "focus", index: 2 });
    expect([0, 1, 2, 3].map((i) => acceptsTyping(moved, i))).toEqual([false, false, true, false]);
  });
});

describe("gridState: localStorage per project", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };

  it("saves and loads one layout per project", () => {
    const store = memory();
    saveGrid("p1", grid(4, ["a", null, "c"], 2), store);
    saveGrid("p2", grid(2, ["z"]), store);
    expect(gridKeyFor("p1")).toBe("t3lab.grid.p1");
    expect(loadGrid("p1", store)).toEqual({ size: 4, panes: ["a", null, "c", null], focus: 2 });
    expect(loadGrid("p2", store).panes).toEqual(["z", null]);
    expect(loadGrid("p3", store)).toEqual(emptyGrid());
    expect(loadGrid("", store)).toEqual(emptyGrid());
  });

  it("repairs what it reads: junk, a wrong size, a chat twice, a focus out of range", () => {
    expect(parseGrid("{nope")).toEqual(emptyGrid());
    expect(parseGrid(null)).toEqual(emptyGrid());
    expect(parseGrid(JSON.stringify({ size: 3, panes: ["a", "a", "b"], focus: 5 }))).toEqual({ size: 2, panes: ["a", null], focus: 1 });
    expect(parseGrid(JSON.stringify({ size: 4, panes: ["a", 7, "a", "d", "e"], focus: -1 }))).toEqual({ size: 4, panes: ["a", null, null, "d"], focus: 0 });
  });

  it("a store that throws leaves the layout in memory only", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    expect(() => saveGrid("p1", emptyGrid(), broken)).not.toThrow();
    expect(loadGrid("p1", broken)).toEqual(emptyGrid());
  });
});
