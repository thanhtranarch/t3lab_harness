/**
 * The context engine: builds each request of the native agent (7.3), keeps a
 * snapshot for the Context Inspector, and summarises older turns when the estimate
 * passes the threshold (7.4). Nothing is deleted: the events stay, and a
 * `context.compacted` event records the summary and the seq it covers.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { z } from "zod";
import {
  ContextSettingsSchema,
  DEFAULT_CONTEXT_SETTINGS,
  UNKNOWN_WINDOW,
  answerReserve,
  adaptiveKeepTurns,
  attachmentLimits,
  loadedTools,
  planToolLoading,
  cosine,
  memoryChars,
  modelKeyOf,
  selectMemories,
  pdfProviderLimits,
  toolsWindowWarning,
  withProviderDefaults,
  type Actor,
  type BusEvent,
  type ChangeSet,
  type ChatMessage,
  type ContextCompactedPayload,
  type ContextSettings,
  type ContextSnapshot,
  type MemorySelection,
  type MessageAttachment,
  type ModelInfo,
  type ProviderAdapter,
  type ProviderKind,
  type ToolSpec,
  harnessText,
} from "@t3lab/protocol";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { NativeSettings } from "../agents/native.js";
import { CHARS_PER_TOKEN, HISTORY_EVENT_TYPES, assemble, estimateMessage, eventToMessage, extractSummary, transcript, turnsFromEvents, type Assembled, type ToolIndexInfo, type Turn } from "./assembly.js";
import { materialize } from "./native.js";
import type { BlobStore } from "../composer/blobs.js";
import type { ResolveLimits } from "../composer/attachments.js";
import type { MemoryStore } from "./memories.js";
import { handoffSummary } from "./handoff.js";

/** context.json in the data folder; memory only in tests. */
export class ContextSettingsStore {
  private data: ContextSettings = { ...DEFAULT_CONTEXT_SETTINGS };

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const saved = ContextSettingsSchema.safeParse({ ...DEFAULT_CONTEXT_SETTINGS, ...(JSON.parse(readFileSync(file, "utf8")) as object) });
      if (saved.success) this.data = saved.data;
    } catch {
      // first start
    }
  }

  get(): ContextSettings {
    return { ...this.data };
  }

  set(s: z.input<typeof ContextSettingsSchema>): ContextSettings {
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
  /** PDF bytes for native document input. */
  blobs?: BlobStore;
  /** The skills index of a project (one line per skill), offered with the skills.use tool. */
  skillIndex?: (projectId: string | null) => string | undefined;
  /** The tools a project uses most, most used first (always loaded when tools load on demand). */
  frequentTools?: (projectId: string | null) => string[];
  /**
   * Vectors from the project's own local embedding model (a knowledge base's, on this PC or the
   * LAN), for memory retrieval (7.3). Without it, or when it gives none: keyword overlap.
   */
  embed?: (projectId: string, texts: string[], kind: "query" | "passage", signal?: AbortSignal) => Promise<{ model: string; vectors: number[][] } | undefined>;
  /**
   * What is open in the design app now (hosts/liveContext.ts): one line read once per run, for a
   * run that offers that app's tools. `cached`: the last line, for the inspector's estimate.
   */
  live?: { line: () => Promise<string>; cached: () => string | undefined; offered: (toolNames: string[], index?: string) => boolean };
}

/** The text of the newest user message: what memories are ranked against (7.3). */
export function lastUserText(turns: readonly Turn[]): string {
  for (let i = turns.length - 1; i >= 0; i--) {
    const m = turns[i]!.messages.find((x) => x.role === "user");
    if (m) return m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").slice(0, 4000);
  }
  return "";
}

/** Memory vectors kept per model, memory and version. */
const MAX_MEMORY_VECTORS = 4000;

/** The window in use and where it came from. "assumed": the provider did not say; UNKNOWN_WINDOW was used. */
export interface WindowInfo {
  window?: number;
  source?: "model" | "override" | "assumed";
}

/** What the model in use takes, after the user's per-model override. */
export interface ModelLimits extends WindowInfo {
  info?: ModelInfo;
  nativePdf: boolean;
  pdf?: { kind: ProviderKind; maxPages: number; maxBytes: number };
  maxImages?: number;
  attachmentShare: number;
}

export interface PrepareInput {
  conversationId: string;
  runId: string;
  accountId: string;
  model: string;
  instructions?: string;
  toolResultChars?: number;
  tools?: ToolSpec[];
  /** Tools on demand: the index sent with the tools. */
  toolIndex?: ToolIndexInfo;
  signal?: AbortSignal;
}

interface BuildOptions {
  instructions?: string;
  toolResultChars?: number;
  tools?: ToolSpec[];
  toolIndex?: ToolIndexInfo;
  pending?: MessageAttachment[];
  nativePdf?: boolean;
  memories?: MemorySelection;
  /** Tool results older than the last steps cut to this many characters (to fit the window). */
  oldToolResultChars?: number;
  /** The skills index to use (a run's cached one); else the project's, read now. */
  skillIndex?: (projectId: string | null) => string | undefined;
  /** What is open in the design app now (one line); undefined: the last line read, if the tools are offered. */
  live?: string;
}

/**
 * What one run keeps between its model steps, so a step does not read the whole chat from
 * SQLite again, scan the skill folders again or embed the same question again.
 */
interface RunCache {
  conversationId: string;
  /** Highest seq read so far. */
  seq: number;
  /** History events and context.compacted events, oldest first. */
  events: BusEvent[];
  skills: Map<string, string | undefined>;
  query?: { key: string; model: string; vector: number[] };
  /** The design app line of this run, read once so every step sends the same text (the prompt cache holds). */
  live?: Promise<string>;
}

/** Runs whose cache is kept (the newest ones). */
const MAX_RUN_CACHES = 16;

/** Characters an old tool result is cut to when a request would not fit, largest first (each the same every step, for the prompt cache). */
export const FIT_CUT_LADDER = [8_000, 2_000, 500] as const;

interface ConvState {
  project?: string;
  projectId: string | null;
  summary?: string;
  coversToSeq: number;
  turns: Turn[];
  /** Tools the chat called or loaded, summarised turns too (tools on demand stay loaded). */
  used: Set<string>;
}

export class ContextEngine {
  /** Model info per account and model, from listModels (null: the provider does not list it). */
  private readonly models = new Map<string, ModelInfo | null>();
  private readonly snapshots = new Map<string, ContextSnapshot>();
  private readonly memVectors = new Map<string, number[]>();
  private readonly runs = new Map<string, RunCache>();

  constructor(private readonly d: ContextDeps) {}

  /** Pinned + top-k within the memory budget (7.3): keyword overlap, or the embedding scores when given. */
  selectMemories(projectId: string | null, query: string, scores?: ReadonlyMap<string, number>): MemorySelection {
    const set = this.d.settings();
    return selectMemories(this.d.memories.active(projectId), query, { topK: set.memoryTopK, capChars: set.memoryCapChars, ...(scores ? { scores } : {}) });
  }

  /**
   * Similarity of each unpinned memory to the newest message, from the project's local embedding
   * model; undefined when everything fits anyway, there is no such model, or it fails.
   */
  private async memoryScores(s: ConvState, signal?: AbortSignal, cache?: RunCache): Promise<Map<string, number> | undefined> {
    if (!this.d.embed || !s.projectId) return undefined;
    const set = this.d.settings();
    const all = this.d.memories.active(s.projectId);
    const rest = all.filter((m) => !m.pinned);
    if (rest.length <= set.memoryTopK && memoryChars(all) <= set.memoryCapChars) return undefined;
    const query = lastUserText(s.turns);
    if (!query.trim()) return undefined;
    try {
      // The question is the same for every step of a run: embedded once.
      const qkey = `${s.projectId}|${query}`;
      let q: { model: string; vectors: number[][] } | undefined = cache?.query?.key === qkey ? { model: cache.query.model, vectors: [cache.query.vector] } : undefined;
      q ??= await this.d.embed(s.projectId, [query], "query", signal);
      const qv = q?.vectors[0];
      if (!q || !qv?.length) return undefined;
      if (cache) cache.query = { key: qkey, model: q.model, vector: qv };
      const key = (m: { id: string; updatedAt: string }) => `${q.model}|${m.id}|${m.updatedAt}`;
      const missing = rest.filter((m) => !this.memVectors.has(key(m)));
      if (missing.length) {
        const v = await this.d.embed(s.projectId, missing.map((m) => m.body), "passage", signal);
        if (!v || v.model !== q.model) return undefined;
        missing.forEach((m, i) => this.memVectors.set(key(m), v.vectors[i]!));
        while (this.memVectors.size > MAX_MEMORY_VECTORS) this.memVectors.delete(this.memVectors.keys().next().value!);
      }
      return new Map(rest.map((m) => [m.id, cosine(qv, this.memVectors.get(key(m)) ?? [])]));
    } catch {
      return undefined;
    }
  }

  /** Caches a model list the UI just asked for, so the meter and the limits need no call of their own. */
  rememberModels(accountId: string, models: ModelInfo[]): void {
    const kind = this.d.providers.get(accountId)?.kind;
    for (const m of models) this.models.set(modelKeyOf(accountId, m.id), kind ? withProviderDefaults(kind, m) : m);
  }

  /** The model's info. Lists the models only when `fetch` (a run or a resolve the user started); never a new endpoint. */
  async modelInfo(accountId: string | undefined, model: string | undefined, fetch: boolean): Promise<ModelInfo | undefined> {
    if (!accountId || !model) return undefined;
    const key = modelKeyOf(accountId, model);
    if (!this.models.has(key) && fetch) {
      const models = await this.d.providers.get(accountId)?.listModels().catch(() => undefined);
      if (models) this.rememberModels(accountId, models);
      if (!this.models.has(key)) this.models.set(key, null);
    }
    return this.models.get(key) ?? undefined;
  }

  /** The window to use: the per-model override, the global override, the model's, else a conservative guess per provider. */
  async window(accountId: string | undefined, model: string | undefined, fetch: boolean): Promise<WindowInfo> {
    return this.limitsOf(accountId, model, fetch);
  }

  /** Window, PDF and image limits of a model, with the user's overrides (Settings). */
  async limitsOf(accountId: string | undefined, model: string | undefined, fetch: boolean): Promise<ModelLimits> {
    const set = this.d.settings();
    const per = accountId && model ? set.models[modelKeyOf(accountId, model)] : undefined;
    const listed = await this.modelInfo(accountId, model, fetch);
    const adapter = accountId ? this.d.providers.get(accountId) : undefined;
    const kind = adapter?.kind;
    // A local server (Ollama, LM Studio) may have the model loaded with another context than the
    // list said, or loaded it since. Asked only before a run, and only when the user set no window.
    const live = fetch && model && !per?.window && !set.windowOverride && adapter?.loadedWindow ? await adapter.loadedWindow(model).catch(() => undefined) : undefined;
    const info = live && listed ? { ...listed, contextWindow: live, windowFrom: "loaded" as const } : listed;
    if (live && listed && listed.contextWindow !== live && accountId && model) this.models.set(modelKeyOf(accountId, model), info!);
    const w: WindowInfo = per?.window ? { window: per.window, source: "override" }
      : set.windowOverride ? { window: set.windowOverride, source: "override" }
      : info?.contextWindow ? { window: info.contextWindow, source: "model" }
      : live ? { window: live, source: "model" }
      : kind && model ? { window: UNKNOWN_WINDOW[kind], source: "assumed" }
      : {};
    const pdfKind = kind ? pdfProviderLimits(kind, w.window) : undefined;
    const nativePdf = !!kind && !!pdfKind && (per?.nativePdf ?? !!info?.caps.pdfInput);
    return {
      ...w,
      ...(info ? { info } : {}),
      nativePdf,
      ...(nativePdf && kind ? { pdf: { kind, maxPages: info?.pdfLimits?.maxPages ?? pdfKind!.maxPages, maxBytes: info?.pdfLimits?.maxBytes ?? pdfKind!.maxBytes } } : {}),
      ...(info?.maxImages !== undefined ? { maxImages: info.maxImages } : {}),
      attachmentShare: per?.attachmentShare ?? set.attachmentShare,
    };
  }

  /**
   * What the attachments of the next message may take for this model: about `attachmentShare`
   * of the window left after instructions, tools and history, one file at most a quarter of the
   * window (limits.ts). Undefined without a model.
   */
  async attachmentLimits(q: { conversationId?: string; projectId?: string; accountId?: string; model?: string }, fetch: boolean): Promise<ResolveLimits | undefined> {
    const l = await this.limitsOf(q.accountId, q.model, fetch);
    if (!l.window) return undefined;
    const s = this.load(q.conversationId, q.projectId);
    const n = this.d.native?.();
    const a = this.build(s, { ...(n ? { instructions: harnessText(n, (this.d.toolSpecs?.() ?? []).map((x) => x.name)), toolResultChars: n.toolResultChars } : {}), ...this.planTools(s), nativePdf: l.nativePdf });
    const lim = attachmentLimits({ window: l.window, usedTokens: a.tokens, assumed: l.source === "assumed", share: l.attachmentShare, fileShare: l.attachmentShare / 2 });
    return { perFileTokens: lim.perFileTokens, totalTokens: lim.totalTokens, maxAttachments: lim.maxAttachments, window: l.window, ...(l.pdf ? { nativePdf: l.pdf } : {}) };
  }

  /** Recent turns kept whole: as many as fit in keepShare of the window, at least keepTurns. */
  keepTurns(turns: Turn[], window: number): number {
    const set = this.d.settings();
    return adaptiveKeepTurns(turns.map((t) => t.messages.reduce((n, m) => n + estimateMessage(m), 0)), window, { share: set.keepShare, min: set.keepTurns });
  }

  /** The run's cache, made on its first step; the oldest run's goes when there are too many. */
  private runCache(runId: string, conversationId: string): RunCache {
    let c = this.runs.get(runId);
    if (!c || c.conversationId !== conversationId) {
      c = { conversationId, seq: 0, events: [], skills: new Map() };
      this.runs.set(runId, c);
      while (this.runs.size > MAX_RUN_CACHES) this.runs.delete(this.runs.keys().next().value!);
    }
    return c;
  }

  /** The chat's history events: all of them, or (in a run) only the ones after what the run read already. Events are never changed or deleted. */
  private historyEvents(conversationId: string, cache?: RunCache): BusEvent[] {
    const types = [...HISTORY_EVENT_TYPES, "context.compacted"];
    if (!cache) return this.d.store.events(conversationId, 0, types);
    const top = this.d.store.lastSeq(conversationId);
    if (top > cache.seq) {
      cache.events.push(...this.d.store.events(conversationId, cache.seq, types).filter((e) => e.seq <= top));
      cache.seq = top;
    }
    return cache.events;
  }

  private load(conversationId: string | undefined, projectId: string | undefined, cache?: RunCache): ConvState {
    const conv = conversationId ? this.d.store.getConversation(conversationId) : undefined;
    const pid = conv ? conv.projectId : (projectId ?? null);
    const project = pid ? this.d.store.getProject(pid) : undefined;
    let summary: string | undefined;
    let coversToSeq = 0;
    const events = conv ? this.historyEvents(conv.id, cache) : [];
    for (const e of events) {
      if (e.type !== "context.compacted") continue;
      const p = e.payload as ContextCompactedPayload;
      summary = p.summary;
      coversToSeq = p.coversToSeq;
    }
    const used = loadedTools(events.flatMap((e) => eventToMessage(e) ?? []));
    return { ...(project?.instructions.trim() ? { project: project.instructions } : {}), projectId: project?.id ?? null, ...(summary ? { summary } : {}), coversToSeq, turns: turnsFromEvents(events, coversToSeq), used };
  }

  /** The tools the native agent would send in this chat: every tool, or the loaded ones and the index (toolLoading.ts). */
  private planTools(s: ConvState): { tools: ToolSpec[]; toolIndex?: ToolIndexInfo } {
    const all = this.d.toolSpecs?.() ?? [];
    const plan = planToolLoading(all, { used: s.used, frequent: this.d.frequentTools?.(s.projectId) ?? [] });
    return plan ? { tools: plan.offered, toolIndex: { text: plan.instructions, loaded: plan.loaded, indexed: plan.indexed } } : { tools: all };
  }

  private build(s: ConvState, o: BuildOptions): Assembled {
    const mem = o.memories ?? this.selectMemories(s.projectId, lastUserText(s.turns));
    // When every memory fits, the set is the same for every message: all of it stays in the
    // stable prefix. Otherwise only the pinned ones do; the ones ranked for this message go with it.
    const split = mem.method !== "all" && mem.selected.length > mem.pinned;
    const skills = o.tools?.some((t) => t.name === "skills__use") ? (o.skillIndex ?? this.d.skillIndex)?.(s.projectId) : undefined;
    const live = o.live ?? (this.d.live?.offered((o.tools ?? []).map((t) => t.name), o.toolIndex?.text) ? this.d.live.cached() : undefined);
    return assemble({
      ...(o.instructions ? { harness: o.instructions } : {}),
      ...(s.project ? { project: s.project } : {}),
      ...(skills ? { skills } : {}),
      memories: split ? mem.selected.slice(0, mem.pinned) : mem.selected,
      ...(split ? { rankedMemories: mem.selected.slice(mem.pinned) } : {}),
      ...(mem.left ? { memoriesLeft: mem.left } : {}),
      ...(s.summary ? { summary: s.summary } : {}),
      turns: s.turns,
      ...(o.tools ? { tools: o.tools } : {}),
      ...(o.toolIndex ? { toolIndex: o.toolIndex } : {}),
      ...(o.toolResultChars ? { toolResultChars: o.toolResultChars } : {}),
      ...(o.oldToolResultChars ? { oldToolResultChars: o.oldToolResultChars } : {}),
      ...(o.pending?.length ? { pending: o.pending } : {}),
      ...(o.nativePdf ? { nativePdf: true } : {}),
      ...(live ? { live } : {}),
    });
  }

  private snapshot(a: Assembled, w: ModelLimits, s: ConvState, used?: number): ContextSnapshot {
    const set = this.d.settings();
    const warnings: NonNullable<ContextSnapshot["warnings"]> = [];
    const tools = a.blocks.find((b) => b.kind === "tools");
    const tw = toolsWindowWarning(w.window, tools?.tokens ?? 0, tools?.count ?? 0);
    if (tw) warnings.push({ code: "tools_small_window", text: tw });
    if (w.source === "assumed")
      warnings.push({ code: "window_assumed", text: `The provider does not report this model's context window, so ${w.window!.toLocaleString("en-US")} tokens is assumed and older turns are not summarised. Set the real window for this model below.` });
    const need = a.tokens + answerReserve(a.tokens);
    if (w.info?.windowFrom === "loaded" && w.source === "model" && w.window && need > w.window) {
      const train = w.info.trainWindow && w.info.trainWindow > w.window ? ` The model itself takes up to ${w.info.trainWindow.toLocaleString("en-US")} tokens.` : "";
      warnings.push({
        code: "loaded_window_small",
        text: `The server has this model loaded with ${w.window.toLocaleString("en-US")} tokens of context, but this request needs about ${need.toLocaleString("en-US")} with room for the answer. A local server cuts the start of a prompt that is too long without saying so. Raise the model's context length on the server (Ollama: the context length setting or OLLAMA_CONTEXT_LENGTH; LM Studio: the model's load settings) and load it again.${train}`,
      });
    }
    const lim = w.window ? attachmentLimits({ window: w.window, usedTokens: used ?? a.tokens, share: w.attachmentShare, fileShare: w.attachmentShare / 2 }) : undefined;
    return {
      blocks: a.blocks,
      tokens: a.tokens,
      ...(w.window ? { window: w.window, windowSource: w.source!, ...(w.source !== "assumed" ? { compactAt: Math.floor(w.window * set.compactAt) } : {}) } : {}),
      ...(lim ? { limits: { perFileTokens: lim.perFileTokens, totalTokens: lim.totalTokens, maxAttachments: lim.maxAttachments, keepTurns: this.keepTurns(s.turns, w.window!), nativePdf: w.nativePdf, ...(w.maxImages !== undefined ? { maxImages: w.maxImages } : {}) } } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(s.coversToSeq ? { summarisedToSeq: s.coversToSeq } : {}),
      at: new Date().toISOString(),
    };
  }

  /** The messages for the next model call; summarises older turns first when the estimate is over the threshold. */
  async prepare(input: PrepareInput): Promise<ChatMessage[]> {
    const cache = this.runCache(input.runId, input.conversationId);
    // The skills index is read once per run (a folder scan), not at every step.
    const skillIndex = (pid: string | null) => {
      const k = pid ?? "";
      if (!cache.skills.has(k)) cache.skills.set(k, this.d.skillIndex?.(pid));
      return cache.skills.get(k);
    };
    const base = { ...(input.instructions ? { instructions: input.instructions } : {}), ...(input.toolResultChars ? { toolResultChars: input.toolResultChars } : {}), ...(input.tools ? { tools: input.tools } : {}), ...(input.toolIndex ? { toolIndex: input.toolIndex } : {}), skillIndex };
    const w = await this.limitsOf(input.accountId, input.model, true);
    let s = this.load(input.conversationId, undefined, cache);
    // Memories: pinned + top-k for the newest message, by the project's local embeddings when it has some (7.3).
    const scores = await this.memoryScores(s, input.signal, cache);
    // The design app line: read once per run (a short timeout; "" when the app is closed or busy).
    const live = this.d.live?.offered((input.tools ?? []).map((t) => t.name), input.toolIndex?.text) ? await (cache.live ??= this.d.live.line().catch(() => "")) : "";
    const opts: BuildOptions = { ...base, nativePdf: w.nativePdf, memories: this.selectMemories(s.projectId, lastUserText(s.turns), scores), live };
    let a = this.build(s, opts);
    const set = this.d.settings();
    // An assumed window never triggers a summary: the guess could be far too small.
    const keep = w.window ? this.keepTurns(s.turns, w.window) : set.keepTurns;
    if (w.window && w.source !== "assumed" && a.tokens > w.window * set.compactAt && s.turns.length > keep) {
      const old = s.turns.slice(0, s.turns.length - keep);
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
    // One long tool loop is one turn, and summaries cut only between turns: when the request is
    // still over the threshold, cut the older tool results (the last steps stay whole).
    if (w.window && w.source !== "assumed" && a.tokens > w.window * set.compactAt) {
      for (const chars of FIT_CUT_LADDER) {
        const cut = this.build(s, { ...opts, oldToolResultChars: chars });
        if (cut.tokens >= a.tokens) continue;
        a = cut;
        if (a.tokens <= w.window * set.compactAt) break;
      }
    }
    this.snapshots.set(input.conversationId, this.snapshot(a, w, s));
    // A model whose provider lists its inputs without images gets a note for each image a tool
    // returned. Unknown inputs (the OpenAI API lists none): the images are sent, as the user's are.
    const mods = w.info?.inputModalities;
    const toolImages = mods && !mods.includes("image") ? { toolImages: false } : {};
    return materialize(a.messages, { nativePdf: w.nativePdf, ...(w.pdf ? { maxPdfPages: w.pdf.maxPages, maxPdfBytes: w.pdf.maxBytes } : {}), ...(w.maxImages !== undefined ? { maxImages: w.maxImages } : {}), ...toolImages }, (id) => this.d.blobs?.get(id));
  }

  /**
   * "Compact now" (Context Inspector): summarises the older turns of a chat at once, whatever the
   * estimate, keeping the recent turns whole. Nothing is changed when there is too little to
   * summarise or the summary would not be shorter.
   */
  async compactNow(input: { conversationId: string; accountId: string; model: string; signal?: AbortSignal }): Promise<{ compacted: boolean; turns: number; tokensBefore: number; tokensAfter: number; reason?: string }> {
    const w = await this.limitsOf(input.accountId, input.model, true);
    const n = this.d.native?.();
    const s = this.load(input.conversationId, undefined);
    const opts = { ...(n ? { instructions: harnessText(n, (this.d.toolSpecs?.() ?? []).map((x) => x.name)), toolResultChars: n.toolResultChars } : {}), ...this.planTools(s), nativePdf: w.nativePdf };
    const a = this.build(s, opts);
    // Asked for by the user: keep only the minimum of recent turns whole.
    const keep = this.d.settings().keepTurns;
    if (s.turns.length <= keep) return { compacted: false, turns: 0, tokensBefore: a.tokens, tokensAfter: a.tokens, reason: "Only recent turns: there is nothing older to summarise yet." };
    const old = s.turns.slice(0, s.turns.length - keep);
    const made = await this.summarise(input.accountId, this.d.providers.get(input.accountId), input.model, s.summary, old, w.window ?? 32_000, input.signal);
    const next: ConvState = { ...s, summary: made.summary, coversToSeq: old.at(-1)!.toSeq, turns: s.turns.slice(old.length) };
    const after = this.build(next, opts);
    if (input.signal?.aborted || after.tokens >= a.tokens) return { compacted: false, turns: 0, tokensBefore: a.tokens, tokensAfter: a.tokens, reason: "The summary would not be shorter than the turns it replaces." };
    this.d.bus.publish<ContextCompactedPayload>({
      conversationId: input.conversationId, type: "context.compacted", from: CONTEXT,
      payload: { summary: made.summary, coversToSeq: next.coversToSeq, turns: old.length, method: made.method, tokensBefore: a.tokens, tokensAfter: after.tokens, window: w.window ?? 32_000 },
    });
    return { compacted: true, turns: old.length, tokensBefore: a.tokens, tokensAfter: after.tokens };
  }

  /** The estimate for the next request (meter, Context Inspector). Never calls a provider. */
  async inspect(q: { projectId?: string; conversationId?: string; accountId?: string; model?: string; pending?: MessageAttachment[] }): Promise<ContextSnapshot> {
    const s = this.load(q.conversationId, q.projectId);
    const n = this.d.native?.();
    const w = await this.limitsOf(q.accountId, q.model, false);
    const a = this.build(s, { ...(n ? { instructions: harnessText(n, (this.d.toolSpecs?.() ?? []).map((x) => x.name)), toolResultChars: n.toolResultChars } : {}), ...this.planTools(s), ...(q.pending?.length ? { pending: q.pending } : {}), nativePdf: w.nativePdf });
    const pendingTokens = a.blocks.filter((b) => b.pending).reduce((x, b) => x + b.tokens, 0);
    return this.snapshot(a, w, s, a.tokens - pendingTokens);
  }

  /**
   * The budgeted summary for a handoff (Hub 2): the chat's compaction summary or the extract of
   * older turns, the recent turns, the open change sets and the active memories.
   */
  handoff(conversationId: string, o: { fromLabel: string; toLabel: string; note?: string; changeSets: ChangeSet[] }): { text: string; tokens: number } {
    const s = this.load(conversationId, undefined);
    return handoffSummary({ ...o, ...(s.summary ? { compaction: s.summary } : {}), turns: s.turns, memories: this.selectMemories(s.projectId, lastUserText(s.turns)).selected });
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
