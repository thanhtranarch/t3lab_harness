import { describe, expect, it } from "vitest";
import {
  MAX_EXCERPT,
  clampText,
  clusterKeys,
  dedupeSignals,
  isAllowedLink,
  isSignalSource,
  makeSignal,
  sharesClusterKey,
  signalKey,
  type SignalInput,
} from "./signals.js";

const base: SignalInput = {
  id: "s1",
  projectId: "hotel",
  source: "outlook",
  externalId: "AAMk-1",
  threadId: "conv-9",
  time: "2026-12-14T08:30:00+07:00",
  author: "PM Lan",
  title: "Sprinkler main clash at L12",
  excerpt: "Please fix before Thursday's coordination meeting.",
  link: "https://outlook.office.com/mail/id/AAMk-1",
  kind: "request",
};

describe("makeSignal", () => {
  it("keeps a good signal", () => {
    const r = makeSignal(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings).toEqual([]);
    expect(r.signal).toMatchObject({ id: "s1", source: "outlook", threadId: "conv-9", author: "PM Lan", zoneGuess: [], disciplineGuess: [] });
  });

  it("refuses missing fields, unknown source or kind, and a bad time", () => {
    const r = makeSignal({ ...base, id: " ", externalId: "", source: "fax" as never, kind: "rumour" as never, time: "soon", title: "" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(6);
  });

  it("cuts the excerpt to 500 characters", () => {
    const r = makeSignal({ ...base, excerpt: "word ".repeat(300) });
    if (!r.ok) throw new Error();
    expect(r.signal.excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT);
    expect(r.signal.excerpt.endsWith("…")).toBe(true);
    expect(r.warnings).toEqual([`excerpt: cut to ${MAX_EXCERPT} characters`]);
  });

  it("drops a link that is not https or a local path", () => {
    const r = makeSignal({ ...base, link: "javascript:alert(1)" });
    if (!r.ok) throw new Error();
    expect(r.signal.link).toBeUndefined();
    expect(r.warnings[0]).toMatch(/not https or a local path/);
  });

  it("accepts mcp sources", () => {
    expect(isSignalSource("mcp:asana")).toBe(true);
    expect(isSignalSource("mcp:")).toBe(false);
    expect(isSignalSource("mcp:a b")).toBe(false);
  });
});

describe("isAllowedLink", () => {
  it.each(["https://teams.microsoft.com/l/message/1", "C:\\Projects\\Hotel\\a.pdf", "D:/Hotel/04 MEP/a b.pdf", "\\\\server\\share\\a.rvt", "/home/a.pdf", "file:///C:/a.pdf"])(
    "allows %s",
    (l) => expect(isAllowedLink(l)).toBe(true),
  );
  it.each(["http://example.com", "javascript:alert(1)", "data:text/html,x", "t3lab://run", "https://a b.com", "//evil.com/x", "", "https://x.com/\nx"])(
    "refuses %s",
    (l) => expect(isAllowedLink(l)).toBe(false),
  );
});

describe("dedupe and cluster keys", () => {
  it("the same source item is kept once", () => {
    const a = { source: "outlook" as const, externalId: "1", n: 1 };
    const b = { source: "outlook" as const, externalId: "1", n: 2 };
    const c = { source: "teams-channel" as const, externalId: "1", n: 3 };
    expect(dedupeSignals([a, b, c]).map((s) => s.n)).toEqual([1, 3]);
    expect(signalKey(a)).toBe(signalKey(b));
    expect(signalKey(a)).not.toBe(signalKey(c));
  });

  it("keys for thread, issue, element and file", () => {
    expect(clusterKeys({ source: "outlook", threadId: "t", refs: { issueId: "I-4", elementIds: ["123", "123", "456"], filePath: "C:\\Hotel\\04_MEP\\a.pdf" } })).toEqual([
      "thread:outlook:t",
      "issue:I-4",
      "element:123",
      "element:456",
      "file:c:/hotel/04_mep/a.pdf",
    ]);
  });

  it("signals that share a thread, issue, element or file go together", () => {
    expect(sharesClusterKey({ source: "folder", refs: { filePath: "c:/hotel/04_mep/a.pdf" } }, { source: "check", refs: { filePath: "C:\\Hotel\\04_MEP\\a.pdf" } })).toBe(true);
    expect(sharesClusterKey({ source: "revizto", refs: { elementIds: ["9"] } }, { source: "issue", refs: { elementIds: ["9"] } })).toBe(true);
    expect(sharesClusterKey({ source: "outlook", threadId: "x" }, { source: "teams-channel", threadId: "x" })).toBe(false);
    expect(sharesClusterKey({ source: "outlook" }, { source: "outlook" })).toBe(false);
  });

  it("clampText keeps short text and cuts long text", () => {
    expect(clampText("  a   b  ", 10)).toBe("a b");
    expect(clampText("abcdefghijk", 5)).toBe("abcd…");
  });
});
