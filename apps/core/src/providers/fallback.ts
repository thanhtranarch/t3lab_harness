/**
 * Fallback server (docs/architecture.md 4.5). A model request moves to the next account of the
 * primary's fallback list only before it has started: when the primary is unreachable, answers
 * with a retryable error first, or waits in its queue longer than the set time. A request that
 * already produced output is never moved.
 *
 * Local → cloud needs the user's consent: a card in the chat ("Send this chat to <host>? It
 * leaves this PC") the first time in a chat, with "Always for this project" stored in
 * fallback.json. Without consent the request fails with a clear message. Local → local and
 * cloud → cloud need none; cloud → local is only told.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  EMPTY_FALLBACK,
  FallbackEntrySchema,
  consentRefusedMessage,
  fallbackNeedsConsent,
  fallbackReasonFor,
  isLocalWhere,
  type ChatRequest,
  type ConsentDecision,
  type FallbackEntry,
  type FallbackReason,
  type FallbackSettings,
  type FallbackSide,
  type FallbackTarget,
  type ModelFallbackPayload,
  type StreamEvent,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { QueuedChatHooks } from "./queue.js";
import type { ProviderRegistry } from "./registry.js";

/** fallback.json: the lists per account and the projects' "always" consents. Memory only when `file` is undefined. */
export class FallbackStore {
  private data: FallbackSettings = structuredClone(EMPTY_FALLBACK);
  loadError: string | undefined;
  /** False when the IT policy turned cloud fallback off: cloud accounts in a list are skipped. */
  cloudAllowed = true;

  constructor(private readonly file?: string) {
    if (!file || !existsSync(file)) return;
    try {
      const body = JSON.parse(readFileSync(file, "utf8")) as Partial<FallbackSettings>;
      for (const [id, raw] of Object.entries(body.accounts ?? {})) {
        const ok = FallbackEntrySchema.safeParse(raw);
        if (ok.success) this.data.accounts[id] = ok.data;
      }
      for (const [pid, ids] of Object.entries(body.projectConsents ?? {})) {
        if (Array.isArray(ids)) this.data.projectConsents[pid] = ids.filter((x): x is string => typeof x === "string");
      }
      if (Array.isArray(body.localOnly)) this.data.localOnly = body.localOnly.filter((x): x is string => typeof x === "string");
    } catch (err) {
      this.loadError = `fallback.json could not be read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  get(): FallbackSettings {
    return structuredClone(this.data);
  }

  entry(accountId: string): FallbackEntry | undefined {
    return this.data.accounts[accountId];
  }

  set(accountId: string, entry: FallbackEntry): FallbackEntry {
    if (entry.list.some((t) => t.accountId === accountId)) throw new Error("An account cannot be its own fallback");
    if (!entry.list.length && entry.queueWaitMs === null) delete this.data.accounts[accountId];
    else this.data.accounts[accountId] = entry;
    this.save();
    return entry;
  }

  /** LM08: the project's chats stay on this PC and the office network. */
  isLocalOnly(projectId: string | null | undefined): boolean {
    return !!projectId && (this.data.localOnly ?? []).includes(projectId);
  }

  setLocalOnly(projectId: string, on: boolean): void {
    const list = (this.data.localOnly ?? []).filter((x) => x !== projectId);
    this.data.localOnly = on ? [...list, projectId] : list;
    this.save();
  }

  projectAllows(projectId: string | null, accountId: string): boolean {
    return !!projectId && (this.data.projectConsents[projectId] ?? []).includes(accountId);
  }

  allowProject(projectId: string, accountId: string): void {
    const list = this.data.projectConsents[projectId] ?? [];
    if (!list.includes(accountId)) this.data.projectConsents[projectId] = [...list, accountId];
    this.save();
  }

  forgetProject(projectId: string, accountId?: string): void {
    const list = (this.data.projectConsents[projectId] ?? []).filter((x) => accountId !== undefined && x !== accountId);
    if (list.length) this.data.projectConsents[projectId] = list;
    else delete this.data.projectConsents[projectId];
    this.save();
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, ...this.data }, null, 2)}\n`);
    renameSync(tmp, this.file);
  }
}

/** Open consent questions; `consent.respond` (the UI token, or a paired device with approve) answers them. */
export class ConsentBroker {
  private readonly pending = new Map<string, (d: ConsentDecision) => void>();

  ask(signal?: AbortSignal): { consentId: string; decision: Promise<ConsentDecision> } {
    const consentId = `consent_${ulid()}`;
    const decision = new Promise<ConsentDecision>((resolve) => {
      this.pending.set(consentId, resolve);
      signal?.addEventListener("abort", () => this.respond(consentId, "deny"), { once: true });
    });
    return { consentId, decision };
  }

  respond(consentId: string, d: ConsentDecision): boolean {
    const r = this.pending.get(consentId);
    if (!r) return false;
    this.pending.delete(consentId);
    r(d);
    return true;
  }

  has(consentId: string): boolean {
    return this.pending.has(consentId);
  }
}

export interface FallbackControl {
  /** Asks the user whether the chat may go to a cloud account. "chat" / "project": allowed; "deny": refused. */
  consent(from: FallbackSide, to: FallbackSide, reason: FallbackReason, detail: string): Promise<"chat" | "project" | "deny">;
  /** A request moved: publish model.fallback. */
  onFallback(p: ModelFallbackPayload): void;
}

const host = (url: string | undefined) => {
  try {
    return url ? new URL(url).host : undefined;
  } catch {
    return undefined;
  }
};

export function sideOf(registry: ProviderRegistry, accountId: string, model: string): FallbackSide {
  const a = registry.account(accountId);
  const h = host(a?.baseUrl);
  return { accountId, model, label: a?.label ?? accountId, ...(a?.where ? { where: a.where } : {}), ...(h ? { host: h } : {}) };
}

/** Output that means the request has started: it can no longer move. */
const STARTED = new Set<StreamEvent["type"]>(["text_delta", "reasoning_delta", "reasoning_block", "tool_call_start", "tool_call_delta", "tool_call_end"]);

export interface FallbackChatOptions {
  registry: ProviderRegistry;
  store: FallbackStore;
  primary: FallbackTarget;
  req: ChatRequest;
  /** The queue hooks of each attempt (model.queued, model.request, model.response). */
  hooks: (t: FallbackTarget) => QueuedChatHooks;
  control?: FallbackControl;
  /** The account and model that answered (the primary, or a fallback). */
  onUse?(t: FallbackTarget): void;
}

/**
 * registry.chat() with the primary's fallback list. Events before the first output are held back,
 * so a request that fails before it starts can move; once output came, it is passed on as is.
 */
export async function* chatWithFallback(o: FallbackChatOptions): AsyncGenerator<StreamEvent> {
  const entry = o.store.entry(o.primary.accountId);
  // With cloud fallback off (IT policy), only local servers can take over.
  const plan: FallbackTarget[] = [o.primary, ...(entry?.list ?? []).filter((t) => o.registry.get(t.accountId) && (o.store.cloudAllowed || isLocalWhere(o.registry.account(t.accountId)?.where)))];
  let refusedCloud = false;
  let last: { reason: FallbackReason; detail: string; event?: StreamEvent } | undefined;
  for (let i = 0; i < plan.length; i++) {
    const t = plan[i]!;
    if (i > 0) {
      const from = sideOf(o.registry, o.primary.accountId, o.primary.model);
      const to = sideOf(o.registry, t.accountId, t.model);
      let consent: ModelFallbackPayload["consent"] = "not_needed";
      if (fallbackNeedsConsent(from.where, to.where)) {
        if (refusedCloud) continue;
        const d = o.control ? await o.control.consent(from, to, last!.reason, last!.detail) : "deny";
        if (o.req.signal?.aborted) return;
        if (d === "deny") {
          refusedCloud = true;
          last = { ...last!, event: { type: "error", code: "fallback_refused", message: consentRefusedMessage(from, to), retryable: false } };
          continue;
        }
        consent = d;
      }
      o.control?.onFallback({ requestId: `req_${ulid()}`, from, to, reason: last!.reason, detail: last!.detail.slice(0, 300), consent, ...(!isLocalWhere(from.where) && isLocalWhere(to.where) ? { toLocal: true } : {}) });
    }
    // The queue wait limit (the primary's setting) applies to every attempt but the last.
    const waitLimit = i < plan.length - 1 ? entry?.queueWaitMs ?? null : null;
    const inner = new AbortController();
    const onOuter = () => inner.abort();
    if (o.req.signal?.aborted) return;
    o.req.signal?.addEventListener("abort", onOuter, { once: true });
    let waitTimer: NodeJS.Timeout | undefined;
    let waitedOut = false;
    const base = o.hooks(t);
    const hooks: QueuedChatHooks = {
      ...base,
      onQueued: (ahead) => {
        base.onQueued?.(ahead);
        if (waitLimit && !waitTimer) {
          waitTimer = setTimeout(() => {
            waitedOut = true;
            inner.abort();
          }, waitLimit);
        }
      },
      onRequest: (ms) => {
        clearTimeout(waitTimer);
        base.onRequest?.(ms);
      },
    };
    const held: StreamEvent[] = [];
    let started = false;
    let failed: { reason: FallbackReason; detail: string; event: StreamEvent } | undefined;
    try {
      const stream = o.registry.chat(t.accountId, { ...o.req, model: t.model, signal: inner.signal }, hooks);
      for await (const ev of stream) {
        if (started) {
          yield ev;
          continue;
        }
        if (ev.type === "error") {
          const reason = fallbackReasonFor(ev);
          if (reason && i < plan.length - 1) {
            failed = { reason, detail: ev.message, event: ev };
            break;
          }
          held.push(ev);
          continue;
        }
        held.push(ev);
        if (STARTED.has(ev.type) || ev.type === "finish") {
          started = true;
          o.onUse?.(t);
          yield* held.splice(0);
        }
      }
    } catch (err) {
      if (o.req.signal?.aborted) return;
      if (started || i === plan.length - 1) throw err;
      failed = { reason: "unreachable", detail: err instanceof Error ? err.message : String(err), event: { type: "error", code: "network", message: err instanceof Error ? err.message : String(err), retryable: true } };
    } finally {
      clearTimeout(waitTimer);
      o.req.signal?.removeEventListener("abort", onOuter);
    }
    if (o.req.signal?.aborted) return;
    if (started) return;
    if (waitedOut) {
      last = { reason: "queue_wait", detail: `Waited more than ${Math.round((waitLimit ?? 0) / 1000)} s in the queue of ${sideOf(o.registry, t.accountId, t.model).label}` };
      continue;
    }
    if (failed) {
      last = failed;
      continue;
    }
    // Ended before any output (an empty answer, or an error that cannot move): pass it on.
    o.onUse?.(t);
    yield* held;
    return;
  }
  // Nothing answered.
  if (last?.event) yield last.event;
  else if (last) yield { type: "error", code: last.reason === "queue_wait" ? "queue_timeout" : "network", message: last.detail, retryable: true };
}
