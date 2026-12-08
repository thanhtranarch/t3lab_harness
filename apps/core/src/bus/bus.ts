import { EPHEMERAL_EVENT_TYPES, type BusEvent, type NewEvent } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Store } from "./store.js";
import type { SecretMasker } from "../security/masker.js";

export type Listener = (event: BusEvent) => void;

/**
 * The agent bus. Stored events get a seq from the Store; streaming deltas are
 * delivered live but never stored (docs/architecture.md section 5.3).
 */
export class EventBus {
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly global = new Set<Listener>();
  /** The last stored seq of each chat: a streaming delta carries it without a query per delta. Only this bus appends. */
  private readonly seqs = new Map<string, number>();

  /** Masks known secrets in every payload before it is stored or delivered (P2). */
  constructor(private readonly store: Store, private readonly masker?: SecretMasker) {}

  publish<P>(input: NewEvent<P>): BusEvent<P> {
    const e: NewEvent<P> = this.masker ? { ...input, payload: this.masker.maskDeep(input.payload) } : input;
    const event: BusEvent<P> = EPHEMERAL_EVENT_TYPES.has(e.type)
      ? { ...e, id: ulid(), seq: this.lastSeq(e.conversationId), ts: new Date().toISOString() }
      : this.store.append(e);
    if (!EPHEMERAL_EVENT_TYPES.has(e.type)) this.seqs.set(e.conversationId, event.seq);
    for (const l of [...(this.listeners.get(e.conversationId) ?? []), ...this.global]) {
      try {
        l(event as BusEvent);
      } catch (err) {
        console.error("[bus] listener failed", err);
      }
    }
    return event;
  }

  private lastSeq(conversationId: string): number {
    let seq = this.seqs.get(conversationId);
    if (seq === undefined) this.seqs.set(conversationId, (seq = this.store.lastSeq(conversationId)));
    return seq;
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
