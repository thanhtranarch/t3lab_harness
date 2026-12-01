import { classifyHost, isLocalWhere, type ChatRequest, type InferencePriority, type ProviderAccount, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import type { CoreConfig } from "../config.js";
import { AnthropicAdapter } from "./anthropic.js";
import { GeminiAdapter } from "./gemini.js";
import { MockAdapter } from "./mock.js";
import { OpenAICompatibleAdapter } from "./openaiCompatible.js";
import { InferenceQueue, queuedChat, type QueuedChatHooks } from "./queue.js";

/** Where secrets come from. The desktop Shell will provide a Credential Manager store over its private pipe. */
export interface SecretSource {
  get(name: string): string | undefined;
}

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
    return [...this.entries.values()].map((e) => e.account);
  }

  remove(accountId: string): boolean {
    const held = this.held.delete(accountId);
    if (held) this.blocked.delete(accountId);
    return this.entries.delete(accountId) || held;
  }

  account(accountId: string): ProviderAccount | undefined {
    return this.entries.get(accountId)?.account;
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
    return queuedChat(this.queue, accountId, adapter, req, typeof hooks === "string" ? { priority: hooks } : hooks);
  }

  /** Builds the default accounts. No model ids anywhere: models are listed from each provider. */
  static fromConfig(cfg: CoreConfig, secrets: SecretSource): ProviderRegistry {
    const r = new ProviderRegistry();
    const anthropicKey = secrets.get("ANTHROPIC_API_KEY");
    if (anthropicKey)
      r.add({ id: "anthropic", kind: "anthropic", label: "Anthropic Claude", credential: "env", baseUrl: "https://api.anthropic.com", where: "cloud" }, new AnthropicAdapter({ apiKey: anthropicKey }));
    const openaiKey = secrets.get("OPENAI_API_KEY");
    if (openaiKey)
      r.add({ id: "openai", kind: "openai", label: "OpenAI", credential: "env", baseUrl: "https://api.openai.com/v1", where: "cloud" }, new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "https://api.openai.com/v1", apiKey: openaiKey }));
    // Gemini API with an API key only. Google consumer sign-in (Gemini CLI OAuth) is not allowed (section 4.3 B).
    const geminiKey = secrets.get("GEMINI_API_KEY");
    if (geminiKey) r.add({ id: "gemini", kind: "gemini", label: "Gemini API", credential: "env", baseUrl: "https://generativelanguage.googleapis.com/v1beta", where: "cloud" }, new GeminiAdapter({ apiKey: geminiKey }));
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
