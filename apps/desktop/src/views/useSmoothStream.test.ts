import { describe, expect, it } from "vitest";
import { commitStream, followAfterScroll, splitStream, streamStart, STREAM_CHUNK_KEEP_MS, FOLLOW_MARGIN } from "./useSmoothStream";

describe("smooth stream batching (DESIGN.md Motion, Streamed text)", () => {
  it("shows text that is there on mount as it is, with nothing fading", () => {
    const s = streamStart("Earlier answer");
    expect(s.chunks).toEqual([]);
    expect(splitStream(s)).toEqual({ head: "Earlier answer", parts: [] });
  });

  it("draws everything that arrived since the last batch as one new batch", () => {
    const a = commitStream(streamStart("Hello"), "Hello, wor", 100);
    expect(a).toEqual({ text: "Hello, wor", chunks: [{ start: 5, at: 100 }] });
    const b = commitStream(a, "Hello, world.", 140);
    expect(splitStream(b)).toEqual({ head: "Hello", parts: [{ key: 5, text: ", wor" }, { key: 10, text: "ld." }] });
  });

  it("keeps a batch's key while it fades, and folds it into the plain text after", () => {
    const a = commitStream(streamStart(""), "One ", 0);
    const b = commitStream(a, "One two ", 40);
    expect(splitStream(b).parts.map((p) => p.key)).toEqual([0, 4]);
    const c = commitStream(b, "One two three", 40 + STREAM_CHUNK_KEEP_MS);
    expect(splitStream(c)).toEqual({ head: "One two ", parts: [{ key: 8, text: "three" }] });
  });

  it("changes nothing when no new text came", () => {
    const a = commitStream(streamStart("A"), "AB", 10);
    expect(commitStream(a, "AB", 50)).toBe(a);
  });

  it("shows a replaced text at once instead of fading a wrong batch", () => {
    const a = commitStream(streamStart("Draft"), "Draft one", 10);
    expect(commitStream(a, "Final", 50)).toEqual({ text: "Final", chunks: [] });
  });
});

describe("following the stream while scrolling", () => {
  const box = (scrollTop: number, scrollHeight = 2000, clientHeight = 500) => ({ scrollTop, scrollHeight, clientHeight });

  it("stops when the user scrolls up", () => {
    expect(followAfterScroll(box(1400), 1500, true)).toBe(false);
  });

  it("keeps following when the content grows below", () => {
    expect(followAfterScroll(box(1500, 2100), 1500, true)).toBe(true);
  });

  it("starts again once the user is back at the bottom", () => {
    expect(followAfterScroll(box(1500 - FOLLOW_MARGIN + 4), 1300, false)).toBe(true);
    expect(followAfterScroll(box(1500), 1600, false)).toBe(true);
  });

  it("stays stopped while the user reads higher up", () => {
    expect(followAfterScroll(box(800), 700, false)).toBe(false);
  });
});
