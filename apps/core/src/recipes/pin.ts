import { createHash } from "node:crypto";
import { canonicalJson } from "@t3lab/protocol";

/** A tool's pin in a recipe: the SHA-256 of its input schema, keys sorted. */
export function schemaPin(inputSchema: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalJson(inputSchema ?? null)).digest("hex")}`;
}
