/**
 * Model-aware limits (docs/architecture.md 4.2 and 7.3): what an attachment, the history and
 * the tool definitions may take is derived from the model's context window and its reported
 * capabilities, not from fixed numbers. Shared by the Core (enforcement) and the UI (notes).
 *
 * Provider limits that the model list does not report come from each provider's documentation
 * (checked 2026-11-27):
 * - Anthropic PDF support: at most 600 pages per request (100 when the context window is under
 *   1M tokens) and 128 MB per request; each page costs 1,500 to 3,000 text tokens plus at most
 *   1,568 image tokens. https://platform.claude.com/docs/en/build-with-claude/pdf-support
 * - Anthropic vision: up to 600 images per request.
 *   https://platform.claude.com/docs/en/build-with-claude/vision
 * - Gemini document processing: up to 50 MB and 1,000 pages per PDF; 258 tokens per page on
 *   Gemini 2.5, 560 (medium) on Gemini 3 and later. Inline data keeps the whole request under
 *   20 MB. https://ai.google.dev/gemini-api/docs/document-processing and
 *   https://ai.google.dev/gemini-api/docs/image-understanding (at most 3,600 images per request)
 * - OpenAI file inputs: each file under 50 MB, 50 MB per request, models with image input; text
 *   and an image of each page go to the model. https://platform.openai.com/docs/guides/pdf-files
 *   OpenAI vision: up to 1,500 images per request.
 *   https://platform.openai.com/docs/guides/images-vision
 */
import type { ModelInfo, ProviderKind } from "./provider.js";

/** Base64 characters per image (about 3.7 MB of image). The Core's WebSocket frame limit fits MAX_IMAGES of them. */
export const MAX_IMAGE_BASE64 = 5_000_000;
export const MAX_IMAGES = 4;

/** Tokens per character in the Core's estimate (about 4 characters per token). */
export const LIMIT_CHARS_PER_TOKEN = 4;

/**
 * Window to assume when the provider does not report one. Conservative on purpose: a local
 * server's real context is often small, and the user can set the real value in Settings.
 */
export const UNKNOWN_WINDOW: Record<ProviderKind, number> = {
  anthropic: 200_000,
  gemini: 128_000,
  openai: 32_768,
  "openai-compatible": 8_192,
  // Ollama loads a model with 4,096 tokens of context on a machine with under 24 GiB of VRAM
  // (docs.ollama.com/context-length), unless the user raised it or the model's Modelfile sets num_ctx.
  // The adapter reads the real value from /api/ps and /api/show when the server reports it.
  ollama: 4_096,
  mock: 32_000,
  bedrock: 32_768,
  vertex: 32_768,
  azure: 32_768,
  // [VERIFY] The plan's model list reports no window; same conservative value as the OpenAI API.
  "chatgpt-plan": 32_768,
};

/** Images per request, from the provider docs above. Our own composer sends at most MAX_IMAGES per message. */
export const PROVIDER_MAX_IMAGES: Partial<Record<ProviderKind, number>> = {
  anthropic: 600,
  gemini: 3_600,
  openai: 1_500,
};

/** Bytes of one PDF the Core sends natively. Our own cap, under every provider's request limit. */
export const MAX_NATIVE_PDF_BYTES = 20 * 1024 * 1024;

export interface PdfProviderLimits {
  maxPages: number;
  maxBytes: number;
  /** Rough tokens per page for the estimate (text plus page image where the provider adds one). */
  pageTokens: number;
}

/** Native PDF limits per provider kind; undefined: the provider has no native PDF input we use. */
export function pdfProviderLimits(kind: ProviderKind, window?: number): PdfProviderLimits | undefined {
  switch (kind) {
    case "anthropic":
      return { maxPages: window !== undefined && window >= 1_000_000 ? 600 : 100, maxBytes: MAX_NATIVE_PDF_BYTES, pageTokens: 2_300 + 1_568 };
    case "gemini":
      // Inline data: the whole request stays under 20 MB, so one PDF gets a little less.
      return { maxPages: 1_000, maxBytes: Math.min(MAX_NATIVE_PDF_BYTES, 18 * 1024 * 1024), pageTokens: 560 };
    case "openai":
      return { maxPages: 100, maxBytes: MAX_NATIVE_PDF_BYTES, pageTokens: 2_300 + 1_105 };
    default:
      return undefined;
  }
}

/** Tokens a native PDF of `pages` pages is expected to take with this provider. */
export const nativePdfTokens = (kind: ProviderKind, pages: number, window?: number): number => (pdfProviderLimits(kind, window)?.pageTokens ?? 2_000) * Math.max(1, pages);

/** Attachments per message at most, whatever the window: the WebSocket frame must hold them (2 MB of text each). */
export const MAX_ATTACHMENTS_HARD = 16;
/** Smallest share of the budget one attachment is planned with when counting how many fit. */
export const MIN_ATTACHMENT_TOKENS = 1_000;
/** Floor for one file, so a tiny window still shows the start of a file. */
export const MIN_FILE_TOKENS = 512;

export const DEFAULT_ATTACHMENT_SHARE = 0.5;
export const DEFAULT_FILE_SHARE = 0.25;
export const DEFAULT_KEEP_SHARE = 0.3;
/** Windows under this are "small": the inspector warns about tool definitions. */
export const SMALL_WINDOW = 16_384;

export interface AttachmentLimits {
  /** The window the limits are for. */
  window: number;
  /** True when the provider did not report a window and UNKNOWN_WINDOW was used. */
  assumed: boolean;
  /** Tokens all attachments of the next message may take together. */
  totalTokens: number;
  /** Tokens one attachment may take. */
  perFileTokens: number;
  /** Characters of one text attachment (perFileTokens at about 4 characters per token). */
  perFileChars: number;
  maxAttachments: number;
  /** Share of the free window used for attachments. */
  share: number;
}

/**
 * Attachments together may use `share` (about 50%) of what is left of the window after the
 * system prompt, tool definitions and history; one file at most `fileShare` (about 25%) of the
 * whole window, and never more than the total.
 */
export function attachmentLimits(o: { window: number; usedTokens: number; assumed?: boolean; share?: number; fileShare?: number }): AttachmentLimits {
  const share = o.share ?? DEFAULT_ATTACHMENT_SHARE;
  const fileShare = o.fileShare ?? DEFAULT_FILE_SHARE;
  const free = Math.max(0, o.window - Math.max(0, o.usedTokens));
  const totalTokens = Math.max(MIN_FILE_TOKENS, Math.floor(free * share));
  const perFileTokens = Math.max(MIN_FILE_TOKENS, Math.min(Math.floor(o.window * fileShare), totalTokens));
  const maxAttachments = Math.max(1, Math.min(MAX_ATTACHMENTS_HARD, Math.floor(totalTokens / MIN_ATTACHMENT_TOKENS)));
  return { window: o.window, assumed: !!o.assumed, totalTokens, perFileTokens, perFileChars: perFileTokens * LIMIT_CHARS_PER_TOKEN, maxAttachments, share };
}

/**
 * Turns kept whole when older ones are summarised: as many recent turns as fit in `share`
 * (about 30%) of the window, never fewer than `min`, and always at least one turn summarised
 * when there is more than `min`.
 */
export function adaptiveKeepTurns(turnTokens: number[], window: number, o: { share?: number; min?: number } = {}): number {
  const min = Math.max(1, o.min ?? 2);
  const budget = window * (o.share ?? DEFAULT_KEEP_SHARE);
  let used = 0;
  let keep = 0;
  for (let i = turnTokens.length - 1; i >= 0; i--) {
    if (used + turnTokens[i]! > budget) break;
    used += turnTokens[i]!;
    keep++;
  }
  // Keeping everything would leave nothing to summarise.
  return Math.max(min, Math.min(keep, turnTokens.length - 1));
}

/** The inspector note for tool definitions in a small window, or nothing. */
export function toolsWindowWarning(window: number | undefined, toolTokens: number, toolCount: number): string | undefined {
  if (!window || window >= SMALL_WINDOW || !toolCount) return undefined;
  const pct = Math.round((toolTokens / window) * 100);
  return `This model has a small window (${window.toLocaleString("en-US")} tokens). The ${toolCount} tool definitions take about ${toolTokens.toLocaleString("en-US")} tokens (${pct}%) of every request. Turn off MCP servers or tools you do not need, or pick a model with a larger window.`;
}

/** Fills in defaults a provider documents but its model list does not report. Never invents a window. */
export function withProviderDefaults(kind: ProviderKind, m: ModelInfo): ModelInfo {
  const maxImages = m.maxImages ?? PROVIDER_MAX_IMAGES[kind];
  const pdf = m.caps.pdfInput ? pdfProviderLimits(kind, m.contextWindow) : undefined;
  return {
    ...m,
    ...(maxImages !== undefined && m.caps.vision ? { maxImages } : {}),
    ...(pdf && !m.pdfLimits ? { pdfLimits: { maxPages: pdf.maxPages, maxBytes: pdf.maxBytes } } : {}),
  };
}

/** The per-model override of the user (Settings), keyed by account and model. */
export const modelKeyOf = (accountId: string, model: string): string => `${accountId}|${model}`;
