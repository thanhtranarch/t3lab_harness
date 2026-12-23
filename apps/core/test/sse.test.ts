import { describe, expect, it } from "vitest";
import { parseSse } from "../src/providers/sse.js";

describe("parseSse", () => {
  /** A body that says one thing, then nothing, and does not know about the signal (what is left after Node lost fetch's link to it). */
  const quiet = (text: string, onCancel = () => {}) =>
    new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode(text)), cancel: onCancel });

  it("an abort ends a quiet stream, closes the body and drops the cut event", async () => {
    const ac = new AbortController();
    let closed = false;
    const got: string[] = [];
    setTimeout(() => ac.abort(), 20);
    for await (const d of parseSse(quiet("data: one\n\ndata: tw", () => (closed = true)), ac.signal)) got.push(d);
    expect(got).toEqual(["one"]);
    expect(closed).toBe(true);
  }, 2_000);

  it("a stream that ends by itself still gives its last event without a blank line", async () => {
    const body = new Response("data: one\n\ndata: two").body!;
    const got: string[] = [];
    for await (const d of parseSse(body, new AbortController().signal)) got.push(d);
    expect(got).toEqual(["one", "two"]);
  });
});
