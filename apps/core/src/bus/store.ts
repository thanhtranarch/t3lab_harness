import type { BusEvent, Conversation, NewEvent } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Db } from "../db/database.js";

interface EventRow {
  id: string; conversation_id: string; seq: number; ts: string; run_id: string | null; parent_id: string | null;
  caused_by: string | null; type: string; from_json: string; to_json: string | null; payload_json: string; meta_json: string | null;
}

const toEvent = (r: EventRow): BusEvent => ({
  id: r.id,
  seq: r.seq,
  ts: r.ts,
  conversationId: r.conversation_id,
  ...(r.run_id ? { runId: r.run_id } : {}),
  ...(r.parent_id ? { parentId: r.parent_id } : {}),
  ...(r.caused_by ? { causedBy: r.caused_by } : {}),
  type: r.type as BusEvent["type"],
  from: JSON.parse(r.from_json),
  ...(r.to_json ? { to: JSON.parse(r.to_json) } : {}),
  payload: JSON.parse(r.payload_json),
  ...(r.meta_json ? { meta: JSON.parse(r.meta_json) } : {}),
});

/** Append-only store for conversations and their events. */
export class Store {
  constructor(private readonly db: Db, private readonly now: () => Date = () => new Date()) {}

  createConversation(title = "New chat"): Conversation {
    const ts = this.now().toISOString();
    const c: Conversation = { id: `conv_${ulid()}`, title, createdAt: ts, updatedAt: ts };
    this.db.prepare("INSERT INTO conversation (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)").run(c.id, c.title, ts, ts);
    return c;
  }

  getConversation(id: string): Conversation | undefined {
    const r = this.db.prepare("SELECT id, title, created_at, updated_at FROM conversation WHERE id = ?").get(id) as
      | { id: string; title: string; created_at: string; updated_at: string }
      | undefined;
    return r && { id: r.id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at };
  }

  listConversations(): Conversation[] {
    const rows = this.db.prepare("SELECT id, title, created_at, updated_at FROM conversation ORDER BY updated_at DESC").all() as {
      id: string; title: string; created_at: string; updated_at: string;
    }[];
    return rows.map((r) => ({ id: r.id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at }));
  }

  renameConversation(id: string, title: string): void {
    this.db.prepare("UPDATE conversation SET title = ? WHERE id = ?").run(title, id);
  }

  /** Appends an event and gives it the next seq of its conversation, inside one transaction. */
  append<P>(e: NewEvent<P>): BusEvent<P> {
    const ts = this.now().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const { next } = this.db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM event WHERE conversation_id = ?").get(e.conversationId) as { next: number };
      const ev: BusEvent<P> = { ...e, id: ulid(), seq: next, ts };
      this.db
        .prepare(
          `INSERT INTO event (id, conversation_id, seq, ts, run_id, parent_id, caused_by, type, from_json, to_json, payload_json, meta_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(ev.id, ev.conversationId, ev.seq, ts, ev.runId ?? null, ev.parentId ?? null, ev.causedBy ?? null, ev.type,
          JSON.stringify(ev.from), ev.to ? JSON.stringify(ev.to) : null, JSON.stringify(ev.payload), ev.meta ? JSON.stringify(ev.meta) : null);
      this.db.prepare("UPDATE conversation SET updated_at = ? WHERE id = ?").run(ts, ev.conversationId);
      this.db.exec("COMMIT");
      return ev;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  lastSeq(conversationId: string): number {
    const r = this.db.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM event WHERE conversation_id = ?").get(conversationId) as { seq: number };
    return r.seq;
  }

  /** Events after `afterSeq`, oldest first. A reconnecting UI asks for "after the last seq I saw". */
  events(conversationId: string, afterSeq = 0, types?: readonly string[]): BusEvent[] {
    const rows = this.db
      .prepare("SELECT * FROM event WHERE conversation_id = ? AND seq > ? ORDER BY seq")
      .all(conversationId, afterSeq) as unknown as EventRow[];
    const out = rows.map(toEvent);
    return types ? out.filter((e) => types.includes(e.type)) : out;
  }
}
