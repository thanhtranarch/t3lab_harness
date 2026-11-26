import { EPHEMERAL_EVENT_TYPES, type BusEvent, type NewEvent } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Store } from "./store.js";

export type Listener = (event: BusEvent) => void;

/**
 * The agent bus. Stored events get a seq from the Store; streaming deltas are
 * delivered live but never stored (docs/architecture.md section 5.3).
 */
export class EventBus {
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly global = new Set<Listener>();

  constructor(private readonly store: Store) {}

  publish<P>(e: NewEvent<P>): BusEvent<P> {
    const event: BusEvent<P> = EPHEMERAL_EVENT_TYPES.has(e.type)
      ? { ...e, id: ulid(), seq: this.store.lastSeq(e.conversationId), ts: new Date().toISOString() }
      : this.store.append(e);
    for (const l of [...(this.listeners.get(e.conversationId) ?? []), ...this.global]) {
      try {
        l(event as BusEvent);
      } catch (err) {
        console.error("[bus] listener failed", err);
      }
    }
    return event;
  }

  /** Every event of every conversation. Used for approvals, which must reach the user wherever they are. */
  subscribeAll(listener: Listener): () => void {
    this.global.add(listener);
    return () => this.global.delete(listener);
  }

  subscribe(conversationId: string, listener: Listener): () => void {
    let set = this.listeners.get(conversationId);
    if (!set) this.listeners.set(conversationId, (set = new Set()));
    set.add(listener);
    return () => {
      set!.delete(listener);
      if (set!.size === 0) this.listeners.delete(conversationId);
    };
  }
}
