import type { ArtifactType } from "@t3lab/protocol";
import type { ThreadArtifact } from "./thread";

/** SHA-256 of the text as UTF-8, lowercase hex: the same value the Core stores on every artifact version. */
export async function textSha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The artifact of this chat that "Open as artifact" (A16) already made from a code block, if any.
 * It is found from the chat's own artifact events, so it survives a reload: the same type and a
 * version whose hash is the block text's. A deleted artifact does not count. When several match,
 * the one made first wins (artifacts keep their insertion order).
 */
export function findArtifactForBlock(artifacts: Record<string, ThreadArtifact> | undefined, type: ArtifactType, sha256: string): ThreadArtifact | undefined {
  return Object.values(artifacts ?? {}).find((a) => !a.deleted && a.type === type && a.versions.some((v) => v.sha256 === sha256));
}
