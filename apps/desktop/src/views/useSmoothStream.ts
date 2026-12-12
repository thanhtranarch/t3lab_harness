import { useEffect, useRef, useState } from "react";

/**
 * Smooth stream (DESIGN.md Motion, "Streamed text"): the text of a streaming answer reaches the
 * screen in batches of about 40 ms, not on every token, and each new batch fades in (app.css
 * `.stream-chunk`, 120 ms). While it streams the answer is plain text (ChatView renders Markdown
 * only once the answer is done), so wrapping a batch in a span never splits a Markdown token.
 * Text that is already there when the hook mounts (a chat opened mid-answer) does not animate.
 */

/** How long text waits before it is drawn: a batch of about 40 ms. */
export const STREAM_BATCH_MS = 40;
/** A batch keeps its own span this long, so its 120 ms fade ends before it joins the plain text. */
export const STREAM_CHUNK_KEEP_MS = 240;

/** Where a batch starts in the drawn text, and when it was drawn. */
export interface StreamChunk { start: number; at: number }
/** The drawn text, and the batches that are still fading in (oldest first). */
export interface StreamState { text: string; chunks: StreamChunk[] }

/** The state when the hook mounts: what is there is shown as it is, with nothing fading. */
export const streamStart = (text: string): StreamState => ({ text, chunks: [] });

/**
 * Draws `target` as one new batch. Batches older than STREAM_CHUNK_KEEP_MS join the plain text.
 * A text that is not a continuation of what is drawn (replaced, not appended) is shown at once,
 * with nothing fading.
 */
export function commitStream(prev: StreamState, target: string, now: number): StreamState {
  if (target === prev.text) return prev;
  if (!target.startsWith(prev.text)) return streamStart(target);
  const kept = prev.chunks.filter((c) => now - c.at < STREAM_CHUNK_KEEP_MS);
  return { text: target, chunks: [...kept, { start: prev.text.length, at: now }] };
}

/** The drawn text split for rendering: the settled head, then one part per fading batch (keyed by its start). */
export function splitStream(s: StreamState): { head: string; parts: { key: number; text: string }[] } {
  const first = s.chunks[0]?.start ?? s.text.length;
  const parts = s.chunks.map((c, i) => ({ key: c.start, text: s.text.slice(c.start, s.chunks[i + 1]?.start ?? s.text.length) }));
  return { head: s.text.slice(0, first), parts: parts.filter((p) => p.text) };
}

/** Within this many pixels of the bottom, the chat follows the stream again. */
export const FOLLOW_MARGIN = 32;

/**
 * Whether the chat should keep following the stream after a scroll event. Scrolling up stops it;
 * getting back to the bottom starts it again. Content that grows below does not stop it, because
 * that does not move scrollTop up.
 */
export function followAfterScroll(
  box: { scrollTop: number; scrollHeight: number; clientHeight: number },
  prevTop: number,
  following: boolean,
): boolean {
  const gap = box.scrollHeight - box.clientHeight - box.scrollTop;
  if (gap <= 2) return true;
  if (box.scrollTop < prevTop) return false;
  if (gap <= FOLLOW_MARGIN) return true;
  return following;
}

/**
 * The streamed text as it should be drawn now. While `streaming`, new text waits up to
 * STREAM_BATCH_MS and is drawn as one batch; when it stops, the rest is drawn at once.
 * `onCommit` runs after each drawn batch (ChatView keeps the chat at the bottom with it).
 */
export function useSmoothStream(text: string, streaming: boolean, onCommit?: () => void): StreamState {
  const [state, setState] = useState(() => streamStart(text));
  const target = useRef(text);
  target.current = text;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  useEffect(() => {
    if (!streaming) {
      if (timer.current !== undefined) clearTimeout(timer.current);
      timer.current = undefined;
      setState((s) => commitStream(s, text, performance.now()));
      return;
    }
    if (timer.current !== undefined) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setState((s) => commitStream(s, target.current, performance.now()));
    }, STREAM_BATCH_MS);
  }, [text, streaming]);

  // Unmount (and StrictMode's test unmount): no timer left behind, and a fresh one after a remount.
  useEffect(() => () => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  useEffect(() => {
    commitRef.current?.();
  }, [state.text]);

  return state;
}
