import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** RFC 7636: 32 random bytes as base64url = 43 characters, inside the allowed 43–128. */
export function makeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

/** S256 challenge: base64url(SHA-256(verifier)). APS accepts only S256. */
export function challengeFor(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function makeState(): string {
  return randomBytes(24).toString("base64url");
}

/** Constant-time string compare for the state check. */
export function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
