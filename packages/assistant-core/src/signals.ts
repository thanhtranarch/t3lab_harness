/**
 * Signals (AB.5, card BA04): one row per thing a source said or changed (a mail, a Teams message,
 * a changed sheet PDF, a new issue). Signals are the evidence: every task card cites them.
 *
 * Pure: building and checking a signal, its dedupe key, and the keys that put signals in one
 * cluster. Storing and fetching are the Core's job (BA05).
 */
import type { Guess } from "./hints.js";
import { isIsoDateTime } from "./text.js";

export const SIGNAL_SOURCES = [
  "outlook", "teams-channel", "teams-chat", "zalo-shared", "zalo-oa", "whatsapp-shared", "folder", "issue", "check",
  "changeset", "acc", "revizto", "planner", "excel", "manual", "transcript",
] as const;
/** A known source, or `mcp:<server id>` for a task source reached through an MCP server. */
export type SignalSource = (typeof SIGNAL_SOURCES)[number] | `mcp:${string}`;

export const SIGNAL_KINDS = ["request", "decision", "change", "deadline", "question", "fyi"] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

/** An excerpt is short; the full text is fetched again from the source on demand, not copied (QBA8). */
export const MAX_EXCERPT = 500;
export const MAX_SIGNAL_TITLE = 200;

/** Ids a signal points at; two signals that share one belong to the same card. */
export interface SignalRefs {
  issueId?: string;
  elementIds?: string[];
  /** A project file (relative or absolute path). */
  filePath?: string;
}

export interface Signal {
  id: string;
  /** Null: the project is not known yet ("Unsorted"). */
  projectId: string | null;
  source: SignalSource;
  /** The source's own id: the same mail or message is never stored twice. */
  externalId: string;
  threadId?: string;
  /** ISO date-time. */
  time: string;
  /** As the source names them. */
  author?: string;
  title: string;
  /** At most `MAX_EXCERPT` characters. */
  excerpt: string;
  /** Back to the source: `https:` or a local path only. */
  link?: string;
  kind: SignalKind;
  zoneGuess: Guess[];
  disciplineGuess: Guess[];
  packageGuess?: Guess;
  refs?: SignalRefs;
}

export function isSignalSource(v: unknown): v is SignalSource {
  return typeof v === "string" && ((SIGNAL_SOURCES as readonly string[]).includes(v) || /^mcp:[A-Za-z0-9._-]{1,64}$/.test(v));
}

export function isSignalKind(v: unknown): v is SignalKind {
  return typeof v === "string" && (SIGNAL_KINDS as readonly string[]).includes(v);
}

/**
 * True for a link a card may show: `https:` URLs, and local paths (`C:\…`, `\\server\…`, `/…`,
 * `file:`). Never `javascript:`, `data:`, plain `http:` or a custom scheme.
 */
export function isAllowedLink(link: string): boolean {
  const s = link.trim();
  if (!s || /[\u0000-\u001f\s]/.test(s.replace(/ /g, ""))) return false;
  if (/^[A-Za-z]:[\\/]/.test(s) || s.startsWith("\\\\") || (s.startsWith("/") && !s.startsWith("//"))) return true;
  if (/^file:\/\//i.test(s)) return true;
  // https with a host; no spaces (paths may hold spaces, URLs may not).
  return /^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:[/?#][^\s]*)?$/i.test(s);
}

/** Cuts text to `max` characters on a word boundary where possible, ending with "…". */
export function clampText(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

export type SignalInput = Omit<Signal, "zoneGuess" | "disciplineGuess" | "excerpt"> & {
  excerpt?: string;
  zoneGuess?: Guess[];
  disciplineGuess?: Guess[];
};

export type SignalCheck = { ok: true; signal: Signal; warnings: string[] } | { ok: false; errors: string[] };

/** Checks and tidies a signal from a source: required fields, a known source and kind, excerpt and title cut to size, a bad link dropped. */
export function makeSignal(input: SignalInput): SignalCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!input.id?.trim()) errors.push("id: required");
  if (!input.externalId?.trim()) errors.push("externalId: required");
  if (!isSignalSource(input.source)) errors.push(`source: unknown source "${String(input.source)}"`);
  if (!isSignalKind(input.kind)) errors.push(`kind: unknown kind "${String(input.kind)}"`);
  if (!isIsoDateTime(input.time)) errors.push("time: must be an ISO date-time");
  if (!input.title?.trim()) errors.push("title: required");
  if (errors.length) return { ok: false, errors };
  const signal: Signal = {
    id: input.id.trim(),
    projectId: input.projectId ?? null,
    source: input.source,
    externalId: input.externalId.trim(),
    time: input.time,
    title: clampText(input.title, MAX_SIGNAL_TITLE),
    excerpt: clampText(input.excerpt ?? "", MAX_EXCERPT),
    kind: input.kind,
    zoneGuess: [...(input.zoneGuess ?? [])],
    disciplineGuess: [...(input.disciplineGuess ?? [])],
  };
  if (input.threadId?.trim()) signal.threadId = input.threadId.trim();
  if (input.author?.trim()) signal.author = input.author.trim();
  if (input.packageGuess) signal.packageGuess = input.packageGuess;
  if (input.refs) signal.refs = input.refs;
  if (input.link !== undefined) {
    if (isAllowedLink(input.link)) signal.link = input.link.trim();
    else warnings.push(`link: "${input.link.slice(0, 80)}" is not https or a local path, dropped`);
  }
  if ((input.excerpt ?? "").replace(/\s+/g, " ").trim().length > MAX_EXCERPT) warnings.push(`excerpt: cut to ${MAX_EXCERPT} characters`);
  return { ok: true, signal, warnings };
}

/** The key that makes a signal unique: the same source item is stored once. */
export function signalKey(s: Pick<Signal, "source" | "externalId">): string {
  return JSON.stringify([s.source, s.externalId]);
}

/** Keeps the first signal per `signalKey`, in input order. */
export function dedupeSignals<T extends Pick<Signal, "source" | "externalId">>(signals: readonly T[]): T[] {
  const seen = new Set<string>();
  return signals.filter((s) => {
    const k = signalKey(s);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** `C:\Proj\04_MEP\a.pdf` and `c:/proj/04_mep/a.pdf` are the same file. */
export function normalizePath(p: string): string {
  return p.trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "").toLowerCase();
}

/**
 * Keys that put signals on the same card (AB.5 "Cluster and dedupe", the exact part): the same
 * thread, issue, element or file. The fuzzy part (same zone and discipline, similar title within
 * 7 days) is the cluster step's (BA07).
 */
export function clusterKeys(s: Pick<Signal, "source" | "threadId" | "refs">): string[] {
  const keys: string[] = [];
  if (s.threadId) keys.push(`thread:${s.source}:${s.threadId}`);
  if (s.refs?.issueId) keys.push(`issue:${s.refs.issueId}`);
  for (const e of s.refs?.elementIds ?? []) keys.push(`element:${e}`);
  if (s.refs?.filePath) keys.push(`file:${normalizePath(s.refs.filePath)}`);
  return [...new Set(keys)];
}

/** True when two signals share a thread, issue, element or file. */
export function sharesClusterKey(a: Pick<Signal, "source" | "threadId" | "refs">, b: Pick<Signal, "source" | "threadId" | "refs">): boolean {
  const ka = new Set(clusterKeys(a));
  return clusterKeys(b).some((k) => ka.has(k));
}
