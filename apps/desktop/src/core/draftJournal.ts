/**
 * Draft journal (docs/review-opencode-harnessrouter.md P4): the composer draft is saved in the
 * Core's SQLite a moment after each change, and given back after a crash, a closed window or a
 * frozen Revit. Pure helpers here; App.tsx does the saving.
 */
import type { Draft } from "./appState";

export const DRAFT_KEY = "desktop";
/** Each chat keeps its own draft; a new chat (no conversation yet) uses DRAFT_KEY. */
export const draftKeyFor = (conversationId: string | undefined) => (conversationId ? `${DRAFT_KEY}:${conversationId}`.slice(0, 100) : DRAFT_KEY);
export const DRAFT_SAVE_DELAY_MS = 500;
/** Images are left out above this size, so the text and the chips are always kept. */
export const DRAFT_IMAGE_BUDGET = 6_000_000;

export const isEmptyDraft = (d: Draft) => !d.text.trim() && !d.images.length && !d.attachments.length;

/** What is stored: the draft without failed chips, and without images when they are too large. */
export function toStored(d: Draft): Record<string, unknown> | null {
  if (isEmptyDraft(d)) return null;
  const attachments = d.attachments.filter((a) => !a.error);
  const imageBytes = d.images.reduce((n, i) => n + i.data.length, 0);
  return { text: d.text, attachments, images: imageBytes <= DRAFT_IMAGE_BUDGET ? d.images : [] };
}

/** A stored draft back into the composer; undefined when it is not a draft. */
export function fromStored(x: unknown): Draft | undefined {
  if (!x || typeof x !== "object") return undefined;
  const o = x as Record<string, unknown>;
  if (typeof o.text !== "string") return undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const draft: Draft = {
    text: o.text,
    images: list(o.images).filter((i): i is Draft["images"][number] => !!i && typeof (i as { data?: unknown }).data === "string" && typeof (i as { mediaType?: unknown }).mediaType === "string"),
    attachments: list(o.attachments).filter((a): a is Draft["attachments"][number] => !!a && typeof (a as { key?: unknown }).key === "string" && !!(a as { ref?: unknown }).ref),
  };
  return isEmptyDraft(draft) ? undefined : draft;
}
