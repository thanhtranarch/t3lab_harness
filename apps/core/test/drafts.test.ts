import { describe, expect, it } from "vitest";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { USER_ONLY_METHODS } from "../src/api/server.js";
import { DEVICE_NEVER_METHODS } from "@t3lab/protocol";

describe("draft journal (P4)", () => {
  it("saves, replaces and clears a draft per key", () => {
    const store = new Store(openDatabase(":memory:"));
    expect(store.getDraft("desktop")).toBeNull();
    store.saveDraft("desktop", { text: "a" });
    store.saveDraft("desktop", { text: "b" });
    expect(store.getDraft("desktop")?.draft).toEqual({ text: "b" });
    store.saveDraft("desktop", null);
    expect(store.getDraft("desktop")).toBeNull();
    expect(() => store.saveDraft("desktop", { text: "x".repeat(9_000_000) })).toThrow(/larger than/);
  });

  it("only the desktop app may read or write drafts", () => {
    for (const m of ["draft.get", "draft.save"] as const) {
      expect(USER_ONLY_METHODS.has(m)).toBe(true);
      expect(DEVICE_NEVER_METHODS).toContain(m);
    }
  });
});
