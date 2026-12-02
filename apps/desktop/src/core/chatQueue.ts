import type { Draft } from "./appState";

/**
 * Messages written while an answer runs: a numbered list per chat, sent one by one as each run
 * ends. Each item keeps the agent and model it was written for. A failed run, or one the user
 * stopped, pauses the list until Resume. Kept per conversation on this PC, so it survives a view
 * switch and a restart.
 */

export interface QueuedPicks {
  agentId: string;
  accountId?: string;
  model?: string;
  reasoning?: string;
  autoModel?: boolean;
  lean?: boolean;
  grounded?: boolean;
}

export interface QueuedItem {
  id: string;
  draft: Draft;
  picks: QueuedPicks;
  at: number;
}

export interface ChatQueue {
  items: QueuedItem[];
  /** Why the list stopped sending: the run failed, or the user stopped it. */
  paused?: "failed" | "stopped" | "folder" | "restored";
}

/** At most this many waiting messages per chat. */
export const QUEUE_CAP = 10;
export const EMPTY_QUEUE: ChatQueue = { items: [] };

let seq = 0;
const newId = () => `q${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Adds a message at the end; refused (undefined) when the list is full. */
export function enqueue(q: ChatQueue, draft: Draft, picks: QueuedPicks, now = Date.now()): ChatQueue | undefined {
  if (q.items.length >= QUEUE_CAP) return undefined;
  return { ...q, items: [...q.items, { id: newId(), draft, picks, at: now }] };
}

export function removeItem(q: ChatQueue, id: string): ChatQueue {
  return { ...q, items: q.items.filter((i) => i.id !== id) };
}

export function editItem(q: ChatQueue, id: string, text: string): ChatQueue {
  return { ...q, items: q.items.map((i) => (i.id === id ? { ...i, draft: { ...i.draft, text } } : i)) };
}

/** Moves an item up (-1) or down (+1), or to an index (drag and drop). */
export function moveItem(q: ChatQueue, id: string, delta: number): ChatQueue {
  const from = q.items.findIndex((i) => i.id === id);
  if (from < 0) return q;
  return moveTo(q, id, from + delta);
}
export function moveTo(q: ChatQueue, id: string, index: number): ChatQueue {
  const from = q.items.findIndex((i) => i.id === id);
  if (from < 0) return q;
  const to = Math.max(0, Math.min(q.items.length - 1, index));
  if (to === from) return q;
  const items = [...q.items];
  const [it] = items.splice(from, 1);
  items.splice(to, 0, it!);
  return { ...q, items };
}

/** The item to send next and the list without it; none while the list is paused or empty. */
export function takeNext(q: ChatQueue): { item: QueuedItem; rest: ChatQueue } | undefined {
  if (q.paused || !q.items.length) return undefined;
  const [item, ...items] = q.items;
  return { item: item!, rest: { ...q, items } };
}

/** What a finished run means for the list: go on with the next one, or pause. */
export function afterRun(q: ChatQueue, end: "finished" | "failed" | "stopped" | "folder" | "restored"): ChatQueue {
  if (!q.items.length || end === "finished") return q;
  return { ...q, paused: end };
}

export const resume = (q: ChatQueue): ChatQueue => ({ items: q.items });

const KEY = "t3.chatQueue";
/** Images are stored only while the list stays small: localStorage holds a few MB. */
const MAX_STORED_CHARS = 1_500_000;

function readAll(): Record<string, ChatQueue> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, ChatQueue>;
  } catch {
    return {};
  }
}

/** A list from an earlier session waits for Resume: nothing goes out by itself when a chat opens. */
export function loadQueue(conversationId: string): ChatQueue {
  const q = readAll()[conversationId];
  if (!q?.items.length) return EMPTY_QUEUE;
  return { ...q, paused: q.paused ?? "restored" };
}

/** Saves one chat's list (an empty one is dropped). Images are left out when they would not fit. */
export function saveQueue(conversationId: string, q: ChatQueue): void {
  const all = readAll();
  if (!q.items.length) delete all[conversationId];
  else all[conversationId] = q;
  try {
    let text = JSON.stringify(all);
    if (text.length > MAX_STORED_CHARS) {
      all[conversationId] = { ...q, items: q.items.map((i) => ({ ...i, draft: { ...i.draft, images: [] } })) };
      text = JSON.stringify(all);
    }
    localStorage.setItem(KEY, text);
  } catch {
    // Storage full or blocked: the list still works until the app closes.
  }
}
