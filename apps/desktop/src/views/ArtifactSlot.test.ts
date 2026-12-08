import { describe, expect, it } from "vitest";
import type { ThreadArtifact } from "../core/thread";
import { autoOpenCandidates, openOnCard, shownVersion, versionsFromThread } from "./ArtifactSlot";

const art = (id: string, runId: string | undefined, versions = [1], extra: Partial<ThreadArtifact> = {}): ThreadArtifact => ({
  id, title: "Door schedule", type: "csv", latestVersion: Math.max(...versions),
  versions: versions.map((v) => ({ version: v, bytes: 10, sha256: "a".repeat(64), at: "2026-12-01T10:00:00.000Z", by: "Assistant", ...(runId ? { runId } : {}) })),
  ...extra,
});

describe("artifact slot state (A10)", () => {
  it("a card of the latest version follows new versions; an older card stays on its version", () => {
    const a = art("a", "r1", [1, 2, 3]);
    expect(openOnCard(a, 3)).toEqual({ id: "a" });
    expect(shownVersion(a, openOnCard(a, 3))).toBe(3);
    expect(shownVersion({ latestVersion: 4 }, openOnCard(a, 3))).toBe(4);
    expect(openOnCard(a, 2)).toEqual({ id: "a", version: 2 });
    expect(shownVersion({ latestVersion: 4 }, openOnCard(a, 2))).toBe(2);
  });

  it("opens by itself only what the running run made, once", () => {
    const made = art("a", "r2");
    const old = art("b", "r1");
    const updated = art("c", "r1", [1, 2]);
    const gone = art("d", "r2", [1], { deleted: true });
    expect(autoOpenCandidates([old, made, updated, gone], "r2", new Set()).map((a) => a.id)).toEqual(["a"]);
    expect(autoOpenCandidates([made], "r2", new Set(["a"]))).toEqual([]);
    // A chat loaded from history, no run going: nothing opens.
    expect(autoOpenCandidates([made, old], undefined, new Set())).toEqual([]);
  });

  it("the version list from the events, until the Core's arrives", () => {
    expect(versionsFromThread(art("a", "r1", [1, 2]))).toEqual([
      { version: 1, bytes: 10, sha256: "a".repeat(64), createdAt: "2026-12-01T10:00:00.000Z", author: { kind: "agent", id: "Assistant", label: "Assistant" }, runId: "r1" },
      { version: 2, bytes: 10, sha256: "a".repeat(64), createdAt: "2026-12-01T10:00:00.000Z", author: { kind: "agent", id: "Assistant", label: "Assistant" }, runId: "r1" },
    ]);
  });
});
