/**
 * The context engine: builds each request of the native agent (7.3), keeps a
 * snapshot for the Context Inspector, and summarises older turns when the estimate
 * passes the threshold (7.4). Nothing is deleted: the events stay, and a
 * `context.compacted` event records the summary and the seq it covers.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  ContextSettingsSchema,
  DEFAULT_CONTEXT_SETTINGS,
  type Actor,
  type ChangeSet,
  type ChatMessage,
  type ContextCompactedPayload,
  type ContextSettings,
  type ContextSnapshot,
  type MessageAttachment,
  type ModelInfo,
  type ProviderAdapter,
  type ToolSpec,
} from "@t3lab/protocol";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { NativeSettings } from "../agents/native.js";
import { CHARS_PER_TOKEN, HISTORY_EVENT_TYPES, assemble, extractSummary, transcript, turnsFromEvents, type Assembled, type Turn } from "./assembly.js";
import type { MemoryStore } from "./memories.js";
import { handoffSummary } from "./handoff.js";

/** context.json in the data folder; memory only in tests. */
export class ContextSettingsStore {
  private data: ContextSettings = { ...DEFAULT_CONTEXT_SETTINGS };

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const saved = ContextSettingsSchema.partial().safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (saved.success) this.data = { ...DEFAULT_CONTEXT_SETTINGS, ...saved.data };
    } catch {
      // first start
    }
  }

  get(): ContextSettings {
    return { ...this.data };
  }

  set(s: ContextSettings): ContextSettings {
    this.data = ContextSettingsSchema.parse(s);
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(this.data, null, 1));
    }
    return this.get();
  }
}

export const SUMMARY_INSTRUCTION =
  "Summarise the earlier part of this chat so the work can continue without it. Keep the goals, decisions, facts found, open tasks, " +
  "and exact ids, names, paths and numbers. Plain text, at most 300 words. Do not add anything that is not in the chat.";

const CONTEXT: Actor = { kind: "system", id: "context", label: "Context" };

export interface ContextDeps {
  store: Store;
  bus: EventBus;
  memories: MemoryStore;
  providers: ProviderRegistry;
  settings: () => ContextSettings;
  /** Tool definitions the native agent sends. */
  toolSpecs?: () => ToolSpec[];
  /** The native agent's profile, so the inspector matches what a run would send. */
  native?: () => NativeSettings | undefined;
}

export interface PrepareInput {
  conversationId: string;
  runId: string;
  accountId: string;
  model: string;
  instructions?: string;
  toolResultChars?: number;
  tools?: ToolSpec[];
  signal?: AbortSignal;
}

interface ConvState {
  project?: string;
  projectId: string | null;
  summary?: string;
  coversToSeq: number;
  turns: Turn[];
}

export class ContextEngine {
  /** Context window per account and model, from listModels (null: the provider does not say). */
  private readonly windows = new Map<string, number | null>();
  private readonly snapshots = new Map<string, ContextSnapshot>();

  constructor(private readonly d: ContextDeps) {}

  /** Caches the windows of a model list the UI just asked for, so the meter needs no call of its own. */
  rememberModels(accountId: string, models: ModelInfo[]): void {
    for (const m of models) this.windows.set(`${accountId}|${m.id}`, m.contextWindow ?? null);
  }

  /** The window to use: the override, else the model's. Lists the models only when `fetch` (a run the user started). */
  async window(accountId: string | undefined, model: string | undefined, fetch: boolean): Promise<{ window?: number; source?: "model" | "override" }> {
    const o = this.d.settings().windowOverride;
    if (o) return { window: o, source: "override" };
    if (!accountId || !model) return {};
    const key = `${accountId}|${model}`;
    if (!this.windows.has(key) && fetch) {
      const models = await this.d.providers.get(accountId)?.listModels().catch(() => undefined);
      if (models) this.rememberModels(accountId, models);
      if (!this.windows.has(key)) this.windows.set(key, null);
    }
    const w = this.windows.get(key);
    return w ? { window: w, source: "model" } : {};
  }

  private load(conversationId: string | undefined, projectId: string | undefined): ConvState {
    const conv = conversationId ? this.d.store.getConversation(conversationId) : undefined;
    const pid = conv ? conv.projectId : (projectId ?? null);
    const project = pid ? this.d.store.getProject(pid) : undefined;
    let summary: string | undefined;
    let coversToSeq = 0;
    const events = conv ? this.d.store.events(conv.id, 0, [...HISTORY_EVENT_TYPES, "context.compacted"]) : [];
    for (const e of events) {
      if (e.type !== "context.compacted") continue;
      const p = e.payload as ContextCompactedPayload;
      summary = p.summary;
      coversToSeq = p.coversToSeq;
    }
    return { ...(project?.instructions.trim() ? { project: project.instructions } : {}), projectId: project?.id ?? null, ...(summary ? { summary } : {}), coversToSeq, turns: turnsFromEvents(events, coversToSeq) };
  }

  private build(s: ConvState, o: { instructions?: string; toolResultChars?: number; tools?: ToolSpec[]; pending?: MessageAttachment[] }): Assembled {
    return assemble({
      ...(o.instructions ? { harness: o.instructions } : {}),
      ...(s.project ? { project: s.project } : {}),
      memories: this.d.memories.active(s.projectId),
      ...(s.summary ? { summary: s.summary } : {}),
      turns: s.turns,
      ...(o.tools ? { tools: o.tools } : {}),
      ...(o.toolResultChars ? { toolResultChars: o.toolResultChars } : {}),
      ...(o.pending?.length ? { pending: o.pending } : {}),
    });
  }

  private snapshot(a: Assembled, w: { window?: number; source?: "model" | "override" }, s: ConvState): ContextSnapshot {
    const set = this.d.settings();
    return {
      blocks: a.blocks,
      tokens: a.tokens,
      ...(w.window ? { window: w.window, windowSource: w.source!, compactAt: Math.floor(w.window * set.compactAt) } : {}),
      ...(s.coversToSeq ? { summarisedToSeq: s.coversToSeq } : {}),
      at: new Date().toISOString(),
    };
  }

  /** The messages for the next model call; summarises older turns first when the estimate is over the threshold. */
  async prepare(input: PrepareInput): Promise<ChatMessage[]> {
    const opts = { ...(input.instructions ? { instructions: input.instructions } : {}), ...(input.toolResultChars ? { toolResultChars: input.toolResultChars } : {}), ...(input.tools ? { tools: input.tools } : {}) };
    let s = this.load(input.conversationId, undefined);
    let a = this.build(s, opts);
    const w = await this.window(input.accountId, input.model, true);
    const set = this.d.settings();
    if (w.window && a.tokens > w.window * set.compactAt && s.turns.length > set.keepTurns) {
      const old = s.turns.slice(0, s.turns.length - set.keepTurns);
      const adapter = this.d.providers.get(input.accountId);
      const made = await this.summarise(input.accountId, adapter, input.model, s.summary, old, w.window, input.signal);
      const next: ConvState = { ...s, summary: made.summary, coversToSeq: old.at(-1)!.toSeq, turns: s.turns.slice(old.length) };
      const after = this.build(next, opts);
      // A summary longer than what it replaces is not used.
      if (!input.signal?.aborted && after.tokens < a.tokens) {
        this.d.bus.publish<ContextCompactedPayload>({
          conversationId: input.conversationId, runId: input.runId, type: "context.compacted", from: CONTEXT,
          payload: { summary: made.summary, coversToSeq: next.coversToSeq, turns: old.length, method: made.method, tokensBefore: a.tokens, tokensAfter: after.tokens, window: w.window },
        });
        s = next;
        a = after;
      }
    }
    this.snapshots.set(input.conversationId, this.snapshot(a, w, s));
    return a.messages;
  }

  /** The estimate for the next request (meter, Context Inspector). Never calls a provider. */
  async inspect(q: { projectId?: string; conversationId?: string; accountId?: string; model?: string; pending?: MessageAttachment[] }): Promise<ContextSnapshot> {
    const s = this.load(q.conversationId, q.projectId);
    const n = this.d.native?.();
    const a = this.build(s, { ...(n ? { instructions: n.instructions, toolResultChars: n.toolResultChars } : {}), tools: this.d.toolSpecs?.() ?? [], ...(q.pending?.length ? { pending: q.pending } : {}) });
    return this.snapshot(a, await this.window(q.accountId, q.model, false), s);
  }

  /**
   * The budgeted summary for a handoff (Hub 2): the chat's compaction summary or the extract of
   * older turns, the recent turns, the open change sets and the active memories.
   */
  handoff(conversationId: string, o: { fromLabel: string; toLabel: string; note?: string; changeSets: ChangeSet[] }): { text: string; tokens: number } {
    const s = this.load(conversationId, undefined);
    return handoffSummary({ ...o, ...(s.summary ? { compaction: s.summary } : {}), turns: s.turns, memories: this.d.memories.active(s.projectId) });
  }

  /** The snapshot of the last request sent in this chat. */
  last(conversationId: string): ContextSnapshot | undefined {
    return this.snapshots.get(conversationId);
  }

  /**
   * A summary by the chat's own model, with a short instruction, at background priority. The offline mock
   * cannot summarise, and a failed call must not stop the run: both use the extract.
   */
  private async summarise(accountId: string, adapter: ProviderAdapter | undefined, model: string, previous: string | undefined, turns: Turn[], window: number, signal?: AbortSignal): Promise<{ summary: string; method: "model" | "extract" }> {
    const extract = { summary: extractSummary(previous, turns), method: "extract" as const };
    if (!adapter || adapter.kind === "mock") return extract;
    // The text to summarise gets at most half of the window.
    const chat = transcript(turns, Math.max(2000, Math.floor((window * CHARS_PER_TOKEN) / 2)));
    const prompt = `${previous ? `Summary so far:\n${previous}\n\n` : ""}Chat to summarise:\n${chat}`;
    let text = "";
    try {
      // Through the account's queue, behind chats and agents (4.5).
      const req = { model, messages: [{ role: "system" as const, parts: [{ type: "text" as const, text: SUMMARY_INSTRUCTION }] }, { role: "user" as const, parts: [{ type: "text" as const, text: prompt }] }], ...(signal ? { signal } : {}) };
      for await (const ev of this.d.providers.chat(accountId, req, "background")) {
        if (ev.type === "text_delta") text += ev.text;
        else if (ev.type === "error") return extract;
        if (signal?.aborted) return extract;
      }
    } catch {
      return extract;
    }
    return text.trim() ? { summary: text.trim(), method: "model" } : extract;
  }
}
