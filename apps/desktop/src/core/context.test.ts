import type { BusEvent, ContextSnapshot, Memory } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { contextMeter, fmtTokens, groupMemories, rememberDraft } from "./context";
import { emptyThread, reduceThread } from "./thread";

const snap = (tokens: number, extra: Partial<ContextSnapshot> = {}): ContextSnapshot => ({ blocks: [], tokens, at: "", ...extra });

describe("context meter", () => {
  it("shows used / window and %, from the Core's window or the model list", () => {
    expect(contextMeter(undefined)).toBeUndefined();
    expect(contextMeter(snap(1200, { window: 32_000, compactAt: 25_600 }))).toMatchObject({ label: "1.2K / 32.0K (4%)", pct: 4, level: "ok" });
    expect(contextMeter(snap(500), 2000)).toMatchObject({ window: 2000, pct: 25, level: "ok" });
    expect(contextMeter(snap(500))).toMatchObject({ label: "500 context", level: "ok" });
  });

  it("warns near the point of summarising and when over the window", () => {
    expect(contextMeter(snap(7000, { window: 10_000, compactAt: 8000 }))!.level).toBe("ok");
    expect(contextMeter(snap(7300, { window: 10_000, compactAt: 8000 }))!.level).toBe("warn");
    expect(contextMeter(snap(10_500, { window: 10_000, compactAt: 8000 }))).toMatchObject({ level: "full", pct: 105 });
    expect(contextMeter(snap(100, { window: 1000, windowSource: "override" }))!.title).toContain("set in Memory");
    // An empty chat names the fixed part instead of looking used; a warning near the limit stays.
    expect(contextMeter(snap(5700, { window: 32_000, compactAt: 25_600 }), undefined, { empty: true })).toMatchObject({ baseline: true, label: "System + tools 5.7K", pct: 18 });
    expect(contextMeter(snap(7300, { window: 10_000, compactAt: 8000 }), undefined, { empty: true })).toMatchObject({ level: "warn", label: "7.3K / 10.0K (73%)" });
  });

  it("formats tokens", () => {
    expect([fmtTokens(999), fmtTokens(1500), fmtTokens(2_000_000)]).toEqual(["999", "1.5K", "2.0M"]);
  });
});

describe("memories in the UI", () => {
  it("groups by status and drafts a short fact from a message", () => {
    const m = (id: string, status: Memory["status"]): Memory => ({ id, projectId: null, kind: "fact", body: id, status, createdAt: "", updatedAt: "" });
    expect(groupMemories([m("a", "active"), m("b", "proposed"), m("c", "active"), m("d", "archived")])).toEqual({
      proposed: [m("b", "proposed")], active: [m("a", "active"), m("c", "active")], archived: [m("d", "archived")],
    });
    expect(rememberDraft("  Level names\n\nfollow L01  ")).toBe("Level names follow L01");
    expect(rememberDraft("x".repeat(500), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("compaction in the thread", () => {
  it("adds a note with the summary after the summarised messages and greys them", () => {
    let seq = 0;
    const ev = (type: BusEvent["type"], payload: unknown): BusEvent => ({ id: `e${++seq}`, seq, ts: "", conversationId: "c", type, payload, from: { kind: "system", id: "t" } });
    let s = emptyThread;
    s = reduceThread(s, ev("message.created", { messageId: "u1", role: "user", text: "one" }));
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "first" }));
    s = reduceThread(s, ev("message.created", { messageId: "u2", role: "user", text: "two" }));
    const compacted = ev("context.compacted", { summary: "- User: one", coversToSeq: 2, turns: 1, method: "extract", tokensBefore: 900, tokensAfter: 300, window: 1000 });
    s = reduceThread(s, compacted);
    expect(s.messages.map((m) => [m.id, !!m.compacted])).toEqual([["u1", true], ["a1", true], [`compact:${compacted.id}`, false], ["u2", false]]);
    expect(s.messages[2]!.compaction).toMatchObject({ summary: "- User: one", turns: 1 });
    // Replayed again (reconnect): no second note.
    expect(reduceThread(s, compacted).messages).toHaveLength(4);
  });
});
