/**
 * Pure helpers for remote (A2A) agents in Connections → Agents (docs/architecture.md 5.2).
 * No network, no React: the form and the list use them, and the tests check them.
 */
import { isReservedA2aHeader, type A2aAuth, type A2aAuthScheme, type A2aCardTest } from "@t3lab/protocol";
import type { MessageKey } from "../i18n";

/** The auth choice the form starts with for a card: its first scheme we can send, else none. */
export function initialAuth(test: A2aCardTest | undefined): { kind: A2aAuth["kind"]; header: string } {
  const s = test?.card?.authSchemes.find((x) => x.usable);
  if (!s) return { kind: "none", header: "" };
  return s.kind === "apiKey" ? { kind: "apiKey", header: s.header ?? "" } : { kind: "bearer", header: "" };
}

/** The label key of a card's security scheme kind. */
export const SCHEME_KEY: Record<A2aAuthScheme["kind"], MessageKey> = {
  bearer: "remote.schemeBearer",
  apiKey: "remote.schemeApiKey",
  basic: "remote.schemeBasic",
  oauth2: "remote.schemeOauth",
  openIdConnect: "remote.schemeOidc",
  mtls: "remote.schemeMtls",
  other: "remote.schemeOther",
};

/** The auth to send to agents.saveA2a, or the reason the form cannot be saved yet. */
export function authToSave(kind: A2aAuth["kind"], header: string, key: string): { ok: true; auth: A2aAuth; apiKey?: string } | { ok: false; reason: MessageKey } {
  const k = key.trim();
  if (kind === "none") return { ok: true, auth: { kind: "none" } };
  if (kind === "apiKey" && !/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(header.trim())) return { ok: false, reason: "remote.needHeader" };
  // Content-Type, Accept, A2A-Version …: the client sets these itself on every request.
  if (kind === "apiKey" && isReservedA2aHeader(header)) return { ok: false, reason: "remote.reservedHeader" };
  if (!k) return { ok: false, reason: "remote.needKey" };
  return { ok: true, auth: kind === "apiKey" ? { kind: "apiKey", header: header.trim() } : { kind: "bearer" }, apiKey: k };
}

/** True when the agent may be added: the card was read and its endpoint is known. */
export const canAdd = (test: A2aCardTest | undefined): boolean => !!test?.ok && !!test.endpoint && !!test.card;

/**
 * The name field after a Test: the card's name, unless the user typed a name of their own.
 * A name filled in from an earlier card is replaced, so it never shows another agent's name.
 */
export function nameAfterTest(current: string, typed: boolean, test: A2aCardTest): string {
  if (typed && current.trim()) return current;
  return test.card ? test.card.name.slice(0, 80) : "";
}
