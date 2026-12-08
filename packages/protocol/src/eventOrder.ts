import type { BusEvent } from "./events.js";

// Its own module so the UI start-up (replay) takes this and not the whole of graph.ts (the bundler splits by module).
/** Events in one order across chats: time, then the chat's own seq. */
export function orderEvents(events: readonly BusEvent[]): BusEvent[] {
  const seen = new Set<string>();
  const out: BusEvent[] = [];
  for (const e of events) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.conversationId === b.conversationId ? a.seq - b.seq : a.id < b.id ? -1 : 1));
}
