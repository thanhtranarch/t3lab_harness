/**
 * Memories and context (docs/architecture.md sections 7.1 to 7.5, screens 3 and 5).
 * Step 16: memories the user writes or confirms, a context estimate per block,
 * and a simple compaction that summarises older turns.
 */
import { z } from "zod";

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
  createdAt: string;
  updatedAt: string;
}

/** Longest memory body. Memories are one short fact each (7.5). */
export const MAX_MEMORY_CHARS = 2000;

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
});
export type ContextSettings = z.infer<typeof ContextSettingsSchema>;
export type ModelLimitOverride = ContextSettings["models"][string];

export const DEFAULT_CONTEXT_SETTINGS: ContextSettings = { compactAt: 0.8, keepTurns: 2, windowOverride: null, attachmentShare: 0.5, keepShare: 0.3, models: {} };

export type ContextBlockKind = "harness" | "project" | "skills" | "memories" | "summary" | "tools" | "history" | "toolResults" | "attachments";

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
  warnings?: { code: "tools_small_window" | "window_assumed"; text: string }[];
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
