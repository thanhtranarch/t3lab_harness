import { describe, expect, it } from "vitest";
import { diffHunks, diffStats, lineDiff, splitLines, type DiffLine } from "./diff.js";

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

  const rebuild = (d: DiffLine[], side: "a" | "b") => d.filter((l) => l.kind === "same" || l.kind === (side === "a" ? "del" : "add")).map((l) => l.text);

  /** The old longest-common-subsequence length, as the reference for the edit count. */
  const lcsLen = (a: string[], b: string[]) => {
    const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--) t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
    return t[0]![0]!;
  };

  it("handles empty inputs, all insert and all delete", () => {
    expect(lineDiff(null, null)).toEqual([]);
    expect(lineDiff("", "")).toEqual([]);
    const ins = lineDiff("", "a\nb\nc\n");
    expect(ins.map((l) => l.kind)).toEqual(["add", "add", "add"]);
    expect(ins.map((l) => l.b)).toEqual([1, 2, 3]);
    const del = lineDiff("a\nb\nc\n", null);
    expect(del.map((l) => l.kind)).toEqual(["del", "del", "del"]);
    expect(del.map((l) => l.a)).toEqual([1, 2, 3]);
  });

  it("gives a minimal valid patch on small random inputs", () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let t = 0; t < 300; t++) {
      const gen = () => Array.from({ length: Math.floor(rnd() * 14) }, () => String.fromCharCode(97 + Math.floor(rnd() * 4)));
      const a = gen();
      const b = gen();
      const d = lineDiff(a.join("\n"), b.join("\n"));
      expect(rebuild(d, "a")).toEqual(splitLines(a.join("\n")));
      expect(rebuild(d, "b")).toEqual(splitLines(b.join("\n")));
      const sa = splitLines(a.join("\n"));
      const sb = splitLines(b.join("\n"));
      const l = lcsLen(sa, sb);
      expect(diffStats(d)).toEqual({ added: sb.length - l, removed: sa.length - l });
    }
  });

  it("diffs 20,000 lines with 200 edits in under 100 ms", () => {
    const a = Array.from({ length: 20000 }, (_, i) => "line " + i);
    const b = a.slice();
    for (let k = 0; k < 100; k++) b[k * 197 + 5] = "changed " + k;
    for (let k = 0; k < 50; k++) b.splice(k * 311 + 7, 0, "inserted " + k);
    for (let k = 0; k < 50; k++) b.splice(k * 253 + 11, 1);
    const before = a.join("\n");
    const after = b.join("\n");
    const t0 = performance.now();
    const d = lineDiff(before, after);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(100);
    expect(rebuild(d, "a")).toEqual(a);
    expect(rebuild(d, "b")).toEqual(b);
    const { added, removed } = diffStats(d);
    expect(added + removed).toBeLessThanOrEqual(300);
    expect(added + removed).toBeGreaterThan(0);
  });

  it("falls back to all removed then all added past the edit cap", () => {
    const a = Array.from({ length: 3000 }, (_, i) => "a" + i);
    const b = Array.from({ length: 3000 }, (_, i) => "b" + i);
    const d = lineDiff(a.join("\n"), b.join("\n"));
    expect(d.slice(0, 3000).every((l) => l.kind === "del")).toBe(true);
    expect(d.slice(3000).every((l) => l.kind === "add")).toBe(true);
  });
});
