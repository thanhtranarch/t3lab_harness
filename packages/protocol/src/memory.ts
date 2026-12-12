/**
 * Memories and context (docs/architecture.md sections 7.1 to 7.5, screens 3 and 5).
 * Step 16: memories the user writes or confirms, a context estimate per block,
 * and a simple compaction that summarises older turns.
 */
import { z } from "zod";
import type { ScanFinding } from "./scan.js";

export const MEMORY_KINDS = ["fact", "preference", "decision", "glossary"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** proposed: waits for the user. active: sent to the model. archived: kept, not sent. */
export const MEMORY_STATUSES = ["proposed", "active", "archived"] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export interface Memory {
  id: string;
  /** null: a global memory, used in every project. */
  projectId: string | null;
  kind: MemoryKind;
  /** One short fact. */
  body: string;
  status: MemoryStatus;
  /** The chat message it came from ("Remember this"). */
  source?: { conversationId: string; messageId: string };
  /** Always sent while active, whatever the message is about (7.3). */
  pinned?: boolean;
  /** Findings of the scanner (9.5) in the body: accepting a proposal with findings needs "Accept anyway". */
  flags?: ScanFinding[];
  createdAt: string;
  updatedAt: string;
}

/** Longest memory body. Memories are one short fact each (7.5). */
export const MAX_MEMORY_CHARS = 2000;

/** Defaults of the memory budget (7.3): characters of active memories per project, and how many unpinned ones a request gets. */
export const MEMORY_DEFAULTS = { capChars: 3000, topK: 10 } as const;

export const ContextSettingsSchema = z.object({
  /** Share of the model's context window at which older turns are summarised. */
  compactAt: z.number().min(0.1).max(0.95),
  /** Turns (a user message and what followed it) that are never summarised: the minimum when keepShare adapts. */
  keepTurns: z.number().int().min(1).max(20),
  /**
   * Use this window instead of the one the provider reports, e.g. a local server
   * started with a smaller context. null: the provider's value.
   */
  windowOverride: z.number().int().min(256).max(10_000_000).nullable(),
  /**
   * Share of the free window (after instructions, tools and history) all attachments of one
   * message may use. One file gets at most half of it (25% of the window by default).
   */
  attachmentShare: z.number().min(0.1).max(0.9).default(0.5),
  /** Share of the window kept as whole recent turns when older ones are summarised (at least keepTurns). */
  keepShare: z.number().min(0.05).max(0.8).default(0.3),
  /** Per model, keyed "accountId|model": the user's own window, attachment share or PDF choice. */
  models: z
    .record(
      z.string().min(3).max(400),
      z.object({
        window: z.number().int().min(256).max(10_000_000).optional(),
        attachmentShare: z.number().min(0.1).max(0.9).optional(),
        /** false: always send the text layer of PDFs, even when the model reads PDFs. */
        nativePdf: z.boolean().optional(),
      }),
    )
    .default({}),
  /**
   * Characters of active memories (this project's and the global ones) a request may hold. Pinned
   * memories always go; the others by relevance until this budget is used. Over it, the Memory
   * screen offers "Consolidate".
   */
  memoryCapChars: z.number().int().min(500).max(50_000).default(MEMORY_DEFAULTS.capChars),
  /** Unpinned memories a request gets at most: the most relevant to the message (7.3). */
  memoryTopK: z.number().int().min(1).max(100).default(MEMORY_DEFAULTS.topK),
});
export type ContextSettings = z.infer<typeof ContextSettingsSchema>;
export type ModelLimitOverride = ContextSettings["models"][string];

export const DEFAULT_CONTEXT_SETTINGS: ContextSettings = { compactAt: 0.8, keepTurns: 2, windowOverride: null, attachmentShare: 0.5, keepShare: 0.3, models: {}, memoryCapChars: MEMORY_DEFAULTS.capChars, memoryTopK: MEMORY_DEFAULTS.topK };

/* ── Memory retrieval (7.3): pinned + top-k ── */

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
const STOP = new Set(["the", "and", "for", "are", "with", "this", "that", "from", "use", "is", "of", "to", "in", "on", "a", "an", "it", "be", "as", "at", "or", "by", "la", "va", "cho", "cac", "nhung", "voi", "trong", "duoc", "khong", "mot"]);

/** The words of a text for keyword overlap: folded (no accents), 2+ letters, without common words. */
export function memoryWords(text: string): Set<string> {
  // A plain English plural counts as its word ("doors" and "door"); "cua" stays (cửa, a door).
  const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
  return new Set(fold(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)).map(stem));
}

/** Keyword overlap of a memory with the message: shared words over the square root of the memory's words (0 when none). */
export function keywordScore(query: Set<string>, body: string): number {
  if (!query.size) return 0;
  const words = memoryWords(body);
  if (!words.size) return 0;
  let n = 0;
  for (const w of words) if (query.has(w)) n++;
  return n / Math.sqrt(words.size);
}

/** Characters of memory bodies. */
export const memoryChars = (ms: readonly Pick<Memory, "body">[]): number => ms.reduce((n, m) => n + m.body.length, 0);

export interface MemorySelection {
  /** Pinned first, then the others by relevance. */
  selected: Memory[];
  pinned: number;
  /** Active memories not sent this time (over top-k or the budget). */
  left: number;
  chars: number;
  /** How the others were ranked. */
  method: "all" | "embedding" | "keyword" | "recent";
}

/**
 * What memories a request gets (7.3): every pinned one, then the most relevant others, at most
 * `topK` and while the characters stay within `capChars`. Relevance is the embedding similarity
 * when `scores` is given (memory id → score), else keyword overlap with the message; ties and a
 * message with no usable words fall back to the newest first. When everything fits, everything
 * goes, in the stored order.
 */
export function selectMemories(memories: readonly Memory[], query: string, o: { topK: number; capChars: number; scores?: ReadonlyMap<string, number> }): MemorySelection {
  const pinned = memories.filter((m) => m.pinned);
  const rest = memories.filter((m) => !m.pinned);
  const total = memoryChars(memories);
  if (rest.length <= o.topK && total <= o.capChars) return { selected: [...pinned, ...rest], pinned: pinned.length, left: 0, chars: total, method: "all" };
  const q = memoryWords(query);
  const scored = rest.map((m) => ({ m, s: o.scores?.get(m.id) ?? keywordScore(q, `${m.kind} ${m.body}`) }));
  const method: MemorySelection["method"] = o.scores?.size ? "embedding" : scored.some((x) => x.s > 0) ? "keyword" : "recent";
  scored.sort((a, b) => b.s - a.s || b.m.updatedAt.localeCompare(a.m.updatedAt));
  let chars = memoryChars(pinned);
  const picked: Memory[] = [];
  for (const { m } of scored) {
    if (picked.length >= o.topK) break;
    if (chars + m.body.length > o.capChars) continue;
    picked.push(m);
    chars += m.body.length;
  }
  return { selected: [...pinned, ...picked], pinned: pinned.length, left: rest.length - picked.length, chars, method };
}

/** Cosine similarity of two vectors (0 for a zero vector or different lengths). */
export function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * "Consolidate" (over the memory budget): a proposal that merges active memories into fewer,
 * shorter ones. Nothing changes until the user applies it: the merged memories are added and the
 * ones they replace are archived (kept, not sent).
 */
export interface MemoryConsolidation {
  projectId: string | null;
  /** model: written by a model; dedupe: near-duplicates folded without a model. */
  method: "model" | "dedupe";
  merged: { kind: MemoryKind; body: string; from: string[]; flags?: ScanFinding[] }[];
  /** Memories the merged ones replace (archived on apply). */
  archive: string[];
  beforeChars: number;
  afterChars: number;
  capChars: number;
  /** Why nothing could be merged, when nothing was. */
  note?: string;
}

export type ContextBlockKind = "harness" | "project" | "skills" | "memories" | "summary" | "tools" | "history" | "toolResults" | "attachments" | "live";

/** One part of what is sent to the model, with its estimated tokens (Context Inspector). */
export interface ContextBlock {
  kind: ContextBlockKind;
  label: string;
  tokens: number;
  /** Number of messages, memories or tools in the block. */
  count?: number;
  /** For memories and attachments: each one with its tokens. */
  items?: { id: string; text: string; tokens: number }[];
  /** Attachments in the composer that are not sent yet (counted in the estimate of the next request). */
  pending?: boolean;
  /** Tools on demand (toolLoading.ts): tools with their definition sent, and tools in the index. */
  loaded?: number;
  indexed?: number;
}

/**
 * What one request holds. Tokens are an estimate: about 4 characters per token,
 * 1000 per image. Providers count differently.
 */
export interface ContextSnapshot {
  blocks: ContextBlock[];
  tokens: number;
  /** The model's context window (or the override); undefined when the provider does not say. */
  window?: number;
  windowSource?: "model" | "override" | "assumed";
  /** What attachments of the next message may take (derived from the window). */
  limits?: { perFileTokens: number; totalTokens: number; maxAttachments: number; keepTurns: number; nativePdf: boolean; maxImages?: number };
  /** Notes for the inspector, e.g. tool definitions in a small window. */
  warnings?: { code: "tools_small_window" | "window_assumed" | "loaded_window_small"; text: string }[];
  /** Tokens at which older turns are summarised. */
  compactAt?: number;
  /** Seq of the last event covered by the summary, if the chat was compacted. */
  summarisedToSeq?: number;
  at: string;
}

/** Payload of `context.compacted`: older turns were replaced by this summary (7.4). Nothing is deleted. */
export interface ContextCompactedPayload {
  summary: string;
  /** Events with seq up to this one are covered by the summary. */
  coversToSeq: number;
  /** Turns summarised by this compaction. */
  turns: number;
  /** model: written by the chat's model. extract: built from the messages without a model (offline mock, or the model failed). */
  method: "model" | "extract";
  tokensBefore: number;
  tokensAfter: number;
  window: number;
}

/** Payload of `memory.write`: the user saved a memory from this chat. */
export interface MemoryWritePayload {
  memory: Memory;
}
