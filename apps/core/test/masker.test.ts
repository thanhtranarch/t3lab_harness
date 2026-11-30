import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { MASK, SecretMasker } from "../src/security/masker.js";

describe("SecretMasker", () => {
  it("masks known values in text, longest first, and ignores short values", () => {
    const m = new SecretMasker();
    m.add("sk-ant-1234567890");
    m.add("sk-ant-1234567890-extra");
    m.add("dev");
    expect(m.size).toBe(2);
    expect(m.mask("key=sk-ant-1234567890-extra and sk-ant-1234567890 dev")).toBe(`key=${MASK} and ${MASK} dev`);
  });

  it("masks strings deep in objects and keeps untouched objects as they are", () => {
    const m = new SecretMasker();
    m.add("token-abcdefgh");
    const clean = { a: 1, b: ["x"] };
    expect(m.maskDeep(clean)).toBe(clean);
    const dirty = { text: "Bearer token-abcdefgh", list: [{ out: "token-abcdefgh" }], n: 2 };
    expect(m.maskDeep(dirty)).toEqual({ text: `Bearer ${MASK}`, list: [{ out: MASK }], n: 2 });
    expect(dirty.text).toBe("Bearer token-abcdefgh");
  });

  it("learns the values a wrapped SecretSource hands out", () => {
    const m = new SecretMasker();
    const src = m.wrap({ get: (n) => (n === "KEY" ? "abcdefgh-key" : undefined) });
    expect(src.get("KEY")).toBe("abcdefgh-key");
    expect(src.get("NONE")).toBeUndefined();
    expect(m.mask("abcdefgh-key")).toBe(MASK);
  });

  it("the bus stores and delivers masked payloads", () => {
    const store = new Store(openDatabase(":memory:"));
    const m = new SecretMasker();
    m.add("sk-live-0000-secret");
    const bus = new EventBus(store, m);
    const conv = store.createConversation("t");
    const seen: unknown[] = [];
    bus.subscribe(conv.id, (e) => seen.push(e.payload));
    bus.publish({ conversationId: conv.id, type: "tool.result", from: { kind: "tool", id: "x" }, payload: { text: "echo sk-live-0000-secret" } } as never);
    const stored = store.events(conv.id);
    expect(JSON.stringify(stored)).not.toContain("sk-live-0000-secret");
    expect((stored[0]!.payload as { text: string }).text).toBe(`echo ${MASK}`);
    expect(seen).toEqual([{ text: `echo ${MASK}` }]);
  });
});
