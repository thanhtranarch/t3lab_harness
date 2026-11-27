import { describe, expect, it } from "vitest";
import { RequestSchemas } from "./api.js";

describe("RequestSchemas", () => {
  it("accepts a valid chat.send", () => {
    const r = RequestSchemas["chat.send"].safeParse({ conversationId: "c1", accountId: "mock", model: "m", text: "hi" });
    expect(r.success).toBe(true);
  });
  it("rejects empty text", () => {
    const r = RequestSchemas["chat.send"].safeParse({ conversationId: "c1", accountId: "mock", model: "m", text: "" });
    expect(r.success).toBe(false);
  });
  it("defaults afterSeq to 0", () => {
    expect(RequestSchemas["events.subscribe"].parse({ conversationId: "c1" }).afterSeq).toBe(0);
  });
});
