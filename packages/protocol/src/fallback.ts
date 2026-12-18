/**
 * Fallback server for model accounts (docs/architecture.md 4.5). Each account may name an
 * ordered list of other accounts and models (picked from the provider's live model list, never
 * a model id in the code). A request moves to the next one only before it has started: when the
 * account is unreachable, answers with a retryable error, or waits in its queue longer than the
 * set time. Falling back from a local server (this PC, office network) to a cloud account needs
 * the user's consent: once per chat, or "always for this project".
 */
import { z } from "zod";
import { isLocalWhere, type ServerWhere } from "./servers.js";

export const MAX_FALLBACKS = 4;
/** Longest queue wait the user can set before the next account is tried (10 minutes). */
export const MAX_QUEUE_WAIT_MS = 10 * 60_000;

export const FallbackTargetSchema = z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300) });
export type FallbackTarget = z.infer<typeof FallbackTargetSchema>;

export const FallbackEntrySchema = z.object({
  /** In order: the first that works answers. */
  list: z.array(FallbackTargetSchema).max(MAX_FALLBACKS),
  /** Move on when the request waited this long in the account's queue; null: never for queue time. */
  queueWaitMs: z.number().int().min(1000).max(MAX_QUEUE_WAIT_MS).nullable(),
});
export type FallbackEntry = z.infer<typeof FallbackEntrySchema>;

export const FallbackSetSchema = z.object({ accountId: z.string().min(1).max(200), entry: FallbackEntrySchema });

/** fallback.json: the lists per account and the projects that said "always" for a cloud account. */
export interface FallbackSettings {
  accounts: Record<string, FallbackEntry>;
  /** projectId → cloud account ids the user allowed for every chat of that project. */
  projectConsents: Record<string, string[]>;
  /**
   * Projects set to "local only" (LM08): their chats never leave this PC and the office network.
   * Auto uses only local models, no request falls back or escalates to the cloud (no card is
   * shown: the answer is no), and a cloud model picked by hand is refused.
   */
  localOnly?: string[];
}

export const EMPTY_FALLBACK: FallbackSettings = { accounts: {}, projectConsents: {}, localOnly: [] };

export const FallbackLocalOnlySchema = z.object({ projectId: z.string().min(1).max(200), on: z.boolean() });

/** The refusal of a cloud model in a local-only project. */
export const LOCAL_ONLY_REFUSAL = "This project is set to local only: its chats stay on this PC and the office network. Pick a local model, or turn Local only off in the project's settings.";

/** Why a request moved to another account. */
export type FallbackReason = "unreachable" | "error" | "queue_wait";

export const FALLBACK_REASON_LABEL: Record<FallbackReason, string> = {
  unreachable: "the server did not answer",
  error: "the server answered with an error",
  queue_wait: "the queue wait was too long",
};

/** Only local → cloud asks. Local → local and cloud → cloud do not; cloud → local is only told. */
export function fallbackNeedsConsent(from: ServerWhere | undefined, to: ServerWhere | undefined): boolean {
  return isLocalWhere(from) && !isLocalWhere(to);
}

/** Error codes that may move a request: the server is down, or said "try again". */
export function fallbackReasonFor(err: { code: string; retryable: boolean }): FallbackReason | undefined {
  if (err.code === "network" || err.code === "unreachable") return "unreachable";
  return err.retryable ? "error" : undefined;
}

export interface FallbackSide {
  accountId: string;
  model: string;
  label: string;
  where?: ServerWhere;
  /** The server's host, for "Send this chat to <host>?". */
  host?: string;
}

/** model.fallback: the request went to another account before it started. */
export interface ModelFallbackPayload {
  requestId: string;
  from: FallbackSide;
  to: FallbackSide;
  reason: FallbackReason;
  /** The error or wait that caused it. */
  detail: string;
  /** not_needed: local → local, cloud → cloud or cloud → local. chat / project: the consent that allowed it. */
  consent: "not_needed" | "chat" | "project";
  /** Cloud → local: no consent, but the user is told that quality may differ. */
  toLocal?: boolean;
}

export type ConsentDecision = "allow_chat" | "allow_project" | "deny";

/** consent.requested: "Send this chat to <cloud host>? It leaves this PC." */
export interface ConsentRequestedPayload {
  consentId: string;
  kind: "cloud_fallback";
  from: FallbackSide;
  to: FallbackSide;
  reason: FallbackReason;
  detail: string;
  projectId: string | null;
  projectName?: string;
}

export interface ConsentResolvedPayload {
  consentId: string;
  decision: ConsentDecision;
  /** A paired device answered it (9.7, the owner's decision of 2026-11-27): its name. Absent when the PC answered or the run stopped. */
  byDevice?: string;
  /** Granted by the chat's permission mode (Auto; "auto-approve" in chats stored before 2026-12-14), not by a person: no card was shown. */
  byMode?: "auto" | "auto-approve";
}

export const ConsentRespondSchema = z.object({ consentId: z.string().min(1).max(100), decision: z.enum(["allow_chat", "allow_project", "deny"]) });

/** The message of a request that could not move because the user did not consent. */
export function consentRefusedMessage(from: FallbackSide, to: FallbackSide): string {
  return `${from.label} is not available, and the fallback to ${to.label}${to.host ? ` (${to.host})` : ""} was not allowed: it would send this chat off this PC. Start the local server and send again, or allow the fallback.`;
}

/** The chat line shown after a fallback. */
export function fallbackNote(p: ModelFallbackPayload): string {
  const why = FALLBACK_REASON_LABEL[p.reason];
  if (p.toLocal) return `${p.from.label} is not available (${why}) — answered by ${p.to.label} on ${p.to.where === "lan" ? "the office network" : "this PC"}. Answers may differ.`;
  if (isLocalWhere(p.from.where) && !isLocalWhere(p.to.where)) return `Local server is down — answered by ${p.to.label} (cloud).`;
  return `${p.from.label} is not available (${why}) — answered by ${p.to.label}.`;
}
