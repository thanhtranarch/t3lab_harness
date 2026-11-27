import { describe, expect, it } from "vitest";
import { diffHunks, diffStats, lineDiff } from "./diff.js";

describe("lineDiff", () => {
  it("marks changed, added and removed lines with their numbers", () => {
    const d = lineDiff("a\nb\nc\nd\n", "a\nB\nc\nd\ne\n");
    expect(d).toEqual([
      { kind: "same", text: "a", a: 1, b: 1 },
      { kind: "del", text: "b", a: 2 },
      { kind: "add", text: "B", b: 2 },
      { kind: "same", text: "c", a: 3, b: 3 },
      { kind: "same", text: "d", a: 4, b: 4 },
      { kind: "add", text: "e", b: 5 },
    ]);
    expect(diffStats(d)).toEqual({ added: 2, removed: 1 });
  });

  it("treats a new file as all added and ignores CRLF", () => {
    expect(diffStats(lineDiff(null, "x\ny"))).toEqual({ added: 2, removed: 0 });
    expect(diffStats(lineDiff("x\r\ny\r\n", "x\ny\n"))).toEqual({ added: 0, removed: 0 });
  });

  it("finds the common lines in the middle", () => {
    const d = lineDiff("1\nkeep\n2\n", "3\nkeep\n4\n");
    expect(d.map((l) => l.kind)).toEqual(["del", "add", "same", "del", "add"]);
  });

  it("groups long unchanged runs", () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n");
    const after = before.replace("l10", "L10");
    const h = diffHunks(lineDiff(before, after), 2);
    expect(h[0]).toEqual({ skipped: 8 });
    expect(h.at(-1)).toEqual({ skipped: 7 });
    expect(h.filter((x) => "kind" in x)).toHaveLength(6);
  });
});
