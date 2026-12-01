import { ClientRequestIdSchema } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { newRequestId } from "./client";

describe("newRequestId (P3)", () => {
  it("gives distinct ids the Core accepts", () => {
    const ids = new Set(Array.from({ length: 50 }, () => newRequestId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(ClientRequestIdSchema.safeParse(id).success).toBe(true);
  });
});
