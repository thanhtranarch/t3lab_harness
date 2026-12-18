import { CHATGPT_PLAN_KIND, CHATGPT_UNATTENDED_MESSAGE, KEY_PROVIDER_KINDS, KEY_PROVIDERS, classifyHost, type ProviderKind, isLocalWhere, type KeyProviderKind, type ChatRequest, type InferencePriority, type ProviderAccount, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import type { CoreConfig } from "../config.js";
import { AnthropicAdapter } from "./anthropic.js";
import { GeminiAdapter } from "./gemini.js";
import { MockAdapter } from "./mock.js";
import { OpenAICompatibleAdapter } from "./openaiCompatible.js";
import { AccountLabels } from "./labels.js";
import { InferenceQueue, queuedChat, type QueuedChatHooks } from "./queue.js";
import { errorEvent } from "./errors.js";
import type { RamGuard } from "./ramGuard.js";

/** Provider kinds that use a person's plan credential (4.3 B): never in unattended runs (rule 6). */
export const isPlanKind = (kind: ProviderKind): boolean => kind === CHATGPT_PLAN_KIND;

async function* refusal(ev: StreamEvent): AsyncGenerator<StreamEvent> {
  yield ev;
}

/** Where secrets come from. The desktop Shell will provide a Credential Manager store over its private pipe. */

/** DeepSeek's API (OpenAI-compatible). */
const DEEPSEEK_URL = "https://api.deepseek.com";

/**
 * A cloud provider by API key (Claude, OpenAI, Gemini, DeepSeek): from the environment or the keychain at
 * start, or added in Connections (provider.setKey). Gemini is the API with a key only: Google
 * consumer sign-in (Gemini CLI, Antigravity) is not allowed (docs/architecture.md 4.3 B).
 */
export function keyProvider(kind: KeyProviderKind, apiKey: string, credential: ProviderAccount["credential"]): { account: ProviderAccount; adapter: ProviderAdapter } {
  const label = KEY_PROVIDERS[kind].label;
  if (kind === "anthropic") return { account: { id: "anthropic", kind: "anthropic", label, credential, baseUrl: "https://api.anthropic.com", where: "cloud" }, adapter: new AnthropicAdapter({ apiKey }) };
  if (kind === "openai") return { account: { id: "openai", kind: "openai", label, credential, baseUrl: "https://api.openai.com/v1", where: "cloud" }, adapter: new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "https://api.openai.com/v1", apiKey }) };
  // DeepSeek's API is OpenAI-compatible; its models are listed from /models like any other server.
  if (kind === "deepseek") return { account: { id: "deepseek", kind: "openai-compatible", label, credential, baseUrl: DEEPSEEK_URL, where: "cloud" }, adapter: new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: DEEPSEEK_URL, apiKey }) };
  return { account: { id: "gemini", kind: "gemini", label, credential, baseUrl: "https://generativelanguage.googleapis.com/v1beta", where: "cloud" }, adapter: new GeminiAdapter({ apiKey }) };
}
export interface SecretSource {
  get(name: string): string | undefined;
}

/** Reads an environment as it is (tests, tools). The Core reads the secrets it took out of process.env at start (security/secrets.ts). */
export const envSecrets = (env: NodeJS.ProcessEnv = process.env): SecretSource => ({ get: (n) => env[n] || undefined });

interface Entry {
  account: ProviderAccount;
  adapter: ProviderAdapter;
  consentKey: string;
}

export class ProviderRegistry {
  private readonly entries = new Map<string, Entry>();
  /** One queue per local model server (4.5). The offline mock is not a server and is not queued. */
  readonly queue = new InferenceQueue((id) => {
    const a = this.entries.get(id)?.account;
    return !!a && a.kind !== "mock" && isLocalWhere(a.where);
  });

  /** The RAM guard for local models next to Revit (LM06); set by the app. */
  guard?: RamGuard;

  /** After a request to Ollama or the built-in model on this PC ends (LM05: keep it loaded); set by the app. */
  onLocalDone?: (accountId: string, model: string, priority: InferencePriority) => void;

  /** The names the user gave accounts (provider.rename). */
  readonly labels = new AccountLabels();

  /** The IT policy's cloudProviders check; undefined allows every account. */
  private allowed?: (a: ProviderAccount) => boolean;
  /** Accounts the policy kept out, by id. */
  readonly blocked = new Set<string>();
  /** The accounts the policy keeps out, held so a later policy that allows them brings them back without a restart. */
  private readonly held = new Map<string, Entry>();

  /**
   * Sets the IT policy check: drops the accounts it does not allow (they are held, never used) and
   * brings back held accounts it allows again. Later adds of accounts it does not allow are held too.
   * Returns the ids dropped and brought back.
   */
  setPolicy(allowed: (a: ProviderAccount) => boolean): { dropped: string[]; restored: string[] } {
    this.allowed = allowed;
    const dropped: string[] = [];
    const restored: string[] = [];
    for (const e of [...this.entries.values()]) {
      if (!allowed(e.account)) {
        this.entries.delete(e.account.id);
        this.held.set(e.account.id, e);
        this.blocked.add(e.account.id);
        dropped.push(e.account.id);
      }
    }
    for (const e of [...this.held.values()]) {
      if (allowed(e.account)) {
        this.held.delete(e.account.id);
        this.blocked.delete(e.account.id);
        this.entries.set(e.account.id, e);
        restored.push(e.account.id);
      }
    }
    return { dropped, restored };
  }

  add(account: ProviderAccount, adapter: ProviderAdapter, consentKey = account.id): void {
    if (this.allowed && !this.allowed(account)) {
      this.blocked.add(account.id);
      this.held.set(account.id, { account, adapter, consentKey });
      return;
    }
    this.held.delete(account.id);
    this.blocked.delete(account.id);
    this.entries.set(account.id, { account, adapter, consentKey });
  }

  list(): ProviderAccount[] {
    return [...this.entries.values()].map((e) => this.named(e.account));
  }

  /** The account with the display name the user gave it, when there is one. */
  private named(a: ProviderAccount): ProviderAccount {
    const label = this.labels.get(a.id);
    return label ? { ...a, label } : a;
  }

  /** Sets the display name of an account; an empty one goes back to the default. Undefined when there is no such account. */
  rename(accountId: string, label: string): ProviderAccount | undefined {
    const e = this.entries.get(accountId) ?? this.held.get(accountId);
    if (!e) return undefined;
    this.labels.set(accountId, label);
    return this.named(e.account);
  }

  remove(accountId: string): boolean {
    const held = this.held.delete(accountId);
    if (held) this.blocked.delete(accountId);
    return this.entries.delete(accountId) || held;
  }

  account(accountId: string): ProviderAccount | undefined {
    const a = this.entries.get(accountId)?.account;
    return a && this.named(a);
  }

  consentKey(accountId: string): string {
    return this.entries.get(accountId)?.consentKey ?? accountId;
  }

  get(accountId: string): ProviderAdapter | undefined {
    return this.entries.get(accountId)?.adapter;
  }

  /**
   * adapter.chat() through the account's queue. Every caller that sends a model
   * request goes through here, with its priority: chat, agent or background.
   */
  chat(accountId: string, req: ChatRequest, hooks: InferencePriority | QueuedChatHooks): AsyncIterable<StreamEvent> {
    const adapter = this.get(accountId);
    if (!adapter) throw new Error(`Unknown provider account: ${accountId}`);
    const h = typeof hooks === "string" ? { priority: hooks } : hooks;
    // 4.3 B rule 6: a plan credential is used only in runs a person starts. Scheduled runs, evals,
    // the learning review, summaries and other background work get a refusal, never the plan.
    if (isPlanKind(adapter.kind) && h.priority === "background") return refusal(errorEvent("unattended_refused", CHATGPT_UNATTENDED_MESSAGE, false));
    const guard = this.guard;
    const acct = this.entries.get(accountId)?.account;
    const managed = !!acct && isLocalWhere(acct.where) && (adapter.kind === "ollama" || accountId === "builtin");
    const stream = guard && acct && adapter.kind === "ollama" && isLocalWhere(acct.where) ? this.guarded(guard, accountId, adapter, req, h) : queuedChat(this.queue, accountId, adapter, req, h);
    return managed && this.onLocalDone ? this.afterLocal(stream, accountId, req.model, h.priority) : stream;
  }

  private async *afterLocal(stream: AsyncIterable<StreamEvent>, accountId: string, model: string, priority: InferencePriority): AsyncGenerator<StreamEvent> {
    try {
      yield* stream;
    } finally {
      try {
        this.onLocalDone?.(accountId, model, priority);
      } catch {
        // a listener must not break the run
      }
    }
  }

  /** LM06: the RAM guard decides before a local model is loaded; it may unload, switch to a smaller model, or stop the request. */
  private async *guarded(guard: RamGuard, accountId: string, adapter: ProviderAdapter, req: ChatRequest, h: QueuedChatHooks): AsyncGenerator<StreamEvent> {
    const v = await guard.guardLoad(accountId, req.model);
    for (const n of v.notes) h.onGuard?.(n);
    if (!v.allow) {
      yield errorEvent("ram_guard", v.message, false);
      return;
    }
    yield* queuedChat(this.queue, accountId, adapter, v.model === req.model ? req : { ...req, model: v.model }, h);
  }

  /** Builds the default accounts. No model ids anywhere: models are listed from each provider. */
  static fromConfig(cfg: CoreConfig, secrets: SecretSource): ProviderRegistry {
    const r = new ProviderRegistry();
    for (const kind of KEY_PROVIDER_KINDS) {
      const key = secrets.get(KEY_PROVIDERS[kind].env);
      if (key) {
        const { account, adapter } = keyProvider(kind, key, "env");
        r.add(account, adapter);
      }
    }
    const ollamaWhere = (() => {
      try {
        return classifyHost(new URL(cfg.ollamaUrl).hostname);
      } catch {
        return "cloud" as const;
      }
    })();
    r.add(
      { id: "ollama", kind: "ollama", label: ollamaWhere === "this-pc" ? "Ollama (this PC)" : "Ollama", credential: "local", baseUrl: cfg.ollamaUrl, where: ollamaWhere },
      new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: cfg.ollamaUrl }),
    );
    if (cfg.enableMock) r.add({ id: "mock", kind: "mock", label: "Offline mock", credential: "none", where: "this-pc" }, new MockAdapter({ chunkDelayMs: 25 }));
    return r;
  }
}
