import { describe, expect, it } from "vitest";
import { changeSetOverlaps, type AutocadChangeItem, type ChangeSet, type FileChangeItem, type RevitChangeItem } from "./changesets.js";
import type { Actor } from "./events.js";

const AGENT: Actor = { kind: "agent", id: "arch", label: "Architecture" };

const revitRow = (elementId: number, over: Partial<RevitChangeItem> = {}): RevitChangeItem => ({
  id: `r_${elementId}`, kind: "revit", mode: "staged", status: "pending", excluded: false, from: AGENT,
  elementId, category: "Walls", elementName: null, parameter: "Comments", before: null, after: "x", beforeRaw: null, warnings: [], updatedAt: "", ...over,
});

const fileRow = (path: string, over: Partial<FileChangeItem> = {}): FileChangeItem => ({
  id: `f_${path}`, kind: "file", path, op: "replace", mode: "staged", status: "pending", excluded: false, from: AGENT,
  beforeSize: 1, afterSize: 2, added: 1, removed: 0, updatedAt: "", ...over,
});

const revitSet = (id: string, items: RevitChangeItem[], path = "C:\\P\\A.rvt", over: Partial<ChangeSet> = {}): ChangeSet => ({
  id, conversationId: `c_${id}`, target: "revit", state: "open", items, document: { title: "A", path }, createdAt: "", updatedAt: "", ...over,
});

const fileSet = (id: string, items: FileChangeItem[], over: Partial<ChangeSet> = {}): ChangeSet => ({
  id, conversationId: `c_${id}`, target: "files", state: "open", items, createdAt: "", updatedAt: "", ...over,
});

describe("changeSetOverlaps", () => {
  it("two sets with one shared element give one overlap", () => {
    const a = revitSet("cs_A", [revitRow(1), revitRow(2)]);
    const b = revitSet("cs_B", [revitRow(2, { parameter: "Mark" }), revitRow(3)]);
    expect(changeSetOverlaps([a, b])).toEqual([{ key: "element:revit:path:c:\\p\\a.rvt#2", kind: "element", setIds: ["cs_A", "cs_B"] }]);
  });

  it("the same element id in another model is no overlap; the same model by another path spelling is", () => {
    const a = revitSet("cs_A", [revitRow(2)], "C:\\P\\A.rvt");
    expect(changeSetOverlaps([a, revitSet("cs_B", [revitRow(2)], "C:\\P\\B.rvt")])).toEqual([]);
    expect(changeSetOverlaps([a, revitSet("cs_B", [revitRow(2)], "c:/p/a.RVT")])).toHaveLength(1);
  });

  it("finds the same file path, with either slash and any case", () => {
    const a = fileSet("cs_A", [fileRow("docs/Spec.md"), fileRow("a.txt")]);
    const b = fileSet("cs_B", [fileRow("docs\\spec.md")]);
    expect(changeSetOverlaps([a, b])).toEqual([{ key: "file:docs/spec.md", kind: "file", setIds: ["cs_A", "cs_B"] }]);
  });

  it("skips sets that are not open, items left out or done, and created elements", () => {
    const a = revitSet("cs_A", [revitRow(1), revitRow(2), revitRow(3), revitRow(-1, { change: "created" })]);
    expect(changeSetOverlaps([a, revitSet("cs_B", [revitRow(1)], undefined, { state: "applied" })])).toEqual([]);
    expect(changeSetOverlaps([a, revitSet("cs_B", [revitRow(2, { excluded: true }), revitRow(3, { status: "applied" })])])).toEqual([]);
    expect(changeSetOverlaps([a, revitSet("cs_B", [revitRow(-1, { change: "created" })])])).toEqual([]);
  });

  it("one set never overlaps itself; three sets on one element name all three, sorted by key", () => {
    const a = revitSet("cs_A", [revitRow(5), revitRow(5, { id: "r_5b", parameter: "Mark" }), revitRow(9)]);
    const b = revitSet("cs_B", [revitRow(5), revitRow(9)]);
    const c = revitSet("cs_C", [revitRow(5)]);
    expect(changeSetOverlaps([a])).toEqual([]);
    const out = changeSetOverlaps([a, b, c]);
    expect(out.map((o) => o.key)).toEqual(["element:revit:path:c:\\p\\a.rvt#5", "element:revit:path:c:\\p\\a.rvt#9"]);
    expect(out[0]!.setIds).toEqual(["cs_A", "cs_B", "cs_C"]);
    expect(out[1]!.setIds).toEqual(["cs_A", "cs_B"]);
  });

  it("AutoCAD: the same block reference of one drawing overlaps", () => {
    const row = (id: string, handle: string): AutocadChangeItem => ({
      id, kind: "autocad", mode: "staged", status: "pending", excluded: false, from: AGENT, op: { kind: "setAttribute", handle, tag: "TITLE", value: "x" },
      target: handle, objectType: "Block reference", objectName: "TB", field: "TITLE", before: null, after: "x", warnings: [], updatedAt: "",
    });
    const set = (id: string, handle: string): ChangeSet => ({ id, conversationId: "c", target: "autocad", state: "open", items: [row(`i_${id}`, handle)], document: { title: "D", path: "C:\\P\\D.dwg" }, createdAt: "", updatedAt: "" });
    expect(changeSetOverlaps([set("cs_A", "2F1"), set("cs_B", "2f1")])).toHaveLength(1);
    expect(changeSetOverlaps([set("cs_A", "2F1"), set("cs_B", "2F2")])).toEqual([]);
  });
});
