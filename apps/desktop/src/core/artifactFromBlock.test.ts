import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { findArtifactForBlock, textSha256 } from "./artifactFromBlock";
import { emptyThread, reduceThread, type ThreadArtifact } from "./thread";

const art = (id: string, type: ThreadArtifact["type"], shas: string[], deleted = false): ThreadArtifact => ({
  id, title: id, type, latestVersion: shas.length, ...(deleted ? { deleted } : {}),
  versions: shas.map((sha256, i) => ({ version: i + 1, bytes: 1, sha256, at: "2026-01-01T00:00:00Z" })),
});

describe("textSha256", () => {
  it("is the hex SHA-256 of the UTF-8 text, like the Core stores", async () => {
    for (const t of ["", "<p>x</p>", "Xin chào ✓"]) expect(await textSha256(t)).toBe(createHash("sha256").update(t, "utf8").digest("hex"));
  });
});

describe("findArtifactForBlock (U01: Open as artifact after a reload)", () => {
  it("finds the artifact by type and the hash of the block text", async () => {
    const sha = await textSha256("<h1>Plan</h1>");
    const arts = { a1: art("a1", "html", ["x".repeat(64)]), a2: art("a2", "html", [sha]), a3: art("a3", "svg", [sha]) };
    expect(findArtifactForBlock(arts, "html", sha)?.id).toBe("a2");
    expect(findArtifactForBlock(arts, "svg", sha)?.id).toBe("a3");
    expect(findArtifactForBlock(arts, "markdown", sha)).toBeUndefined();
  });

  it("still finds it when a later version changed the text, and skips a deleted artifact", () => {
    const sha = "a".repeat(64);
    expect(findArtifactForBlock({ a: art("a", "html", [sha, "b".repeat(64)]) }, "html", sha)?.id).toBe("a");
    expect(findArtifactForBlock({ a: art("a", "html", [sha], true) }, "html", sha)).toBeUndefined();
    expect(findArtifactForBlock(undefined, "html", sha)).toBeUndefined();
  });

  it("works on a thread rebuilt from the chat's events, as after a reload", async () => {
    const sha = await textSha256("graph TD; A-->B");
    const payload = { artifactId: "art_1", title: "Flow", type: "mermaid", version: 1, bytes: 15, sha256: sha };
    const e = { id: "e1", seq: 1, ts: "2026-01-01T00:00:00Z", conversationId: "c1", type: "artifact.created", payload, from: { kind: "user", id: "u" } };
    const thread = reduceThread(emptyThread, e as never);
    expect(findArtifactForBlock(thread.artifacts, "mermaid", sha)?.id).toBe("art_1");
  });
});
