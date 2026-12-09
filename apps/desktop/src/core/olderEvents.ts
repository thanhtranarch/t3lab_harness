import type { BusEvent } from "@t3lab/protocol";
import type { CoreClient } from "./client";
import { foldEvents, mergeOlderEvents, type ThreadState } from "./thread";

/**
 * Older events of a chat (O02), shared by the desktop Chat view and the phone chat. A chat opens on its
 * newest page; scrolling to the top (or the "Load older" button) asks for the page before and the
 * thread is folded again from the merged list, because older events change the earlier part of it.
 */

/** Distance from the top (px) at which scrolling asks for the next older page. */
export const OLDER_SCROLL_MARGIN = 120;

export interface ScrollBox {
  scrollHeight: number;
  scrollTop: number;
}

export const nearTop = (box: Pick<ScrollBox, "scrollTop">) => box.scrollTop < OLDER_SCROLL_MARGIN;

/** Where the reader was, taken before the older events are added above. */
export const rememberScroll = (box: ScrollBox) => ({ height: box.scrollHeight, top: box.scrollTop });

/** After the older events are in: the same messages stay under the reader's eyes. */
export function restoreScroll(box: ScrollBox, kept: { height: number; top: number }): void {
  box.scrollTop = kept.top + (box.scrollHeight - kept.height);
}

/**
 * The refolded thread with the messages being written put back: their text lives only in memory (deltas
 * are not stored), so the fold of stored events alone would cut them. Each streaming message of `live`
 * replaces its counterpart, or is added at the end when the fold has none.
 */
export function keepStreaming(next: ThreadState, live: ThreadState): ThreadState {
  const writing = live.messages.filter((m) => m.streaming);
  if (!writing.length) return next;
  const ids = new Set(next.messages.map((m) => m.id));
  const byId = new Map(writing.map((m) => [m.id, m]));
  return { ...next, messages: [...next.messages.map((m) => byId.get(m.id) ?? m), ...writing.filter((m) => !ids.has(m.id))] };
}

/**
 * Loads the page before `have` and returns the merged list with the thread folded from it, keeping the
 * messages `live` is still writing. Undefined when there is nothing older.
 */
export async function loadOlderPage(
  core: Pick<CoreClient, "hasOlder" | "loadOlder">,
  conversationId: string,
  have: readonly BusEvent[],
  live: ThreadState,
): Promise<{ events: BusEvent[]; thread: ThreadState } | undefined> {
  if (!core.hasOlder(conversationId)) return undefined;
  const older = await core.loadOlder(conversationId);
  if (!older.length) return undefined;
  const events = mergeOlderEvents(have, older);
  return { events, thread: keepStreaming(foldEvents(events), live) };
}
