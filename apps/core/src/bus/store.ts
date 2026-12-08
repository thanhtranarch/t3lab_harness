import type { BusEvent, Conversation, ConversationSearchHit, HistoryHit, NewEvent, Project } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Db } from "../db/database.js";

interface EventRow {
  id: string; conversation_id: string; seq: number; ts: string; run_id: string | null; parent_id: string | null;
  caused_by: string | null; type: string; from_json: string; to_json: string | null; payload_json: string; meta_json: string | null;
}

interface ProjectRow { id: string; name: string; instructions: string; root_folder: string | null; created_at: string }
interface ConversationRow { id: string; project_id: string | null; title: string; created_at: string; updated_at: string }

const toProject = (r: ProjectRow): Project => ({ id: r.id, name: r.name, instructions: r.instructions, rootFolder: r.root_folder, createdAt: r.created_at });
const toConversation = (r: ConversationRow): Conversation => ({ id: r.id, projectId: r.project_id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at });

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
/** Largest composer draft kept by the draft journal (text, references, small images). */
export const MAX_DRAFT_BYTES = 8_000_000;

export class Store {
  constructor(private readonly db: Db, private readonly now: () => Date = () => new Date()) {}

  /* ── Projects ── */

  createProject(name: string, instructions = "", rootFolder: string | null = null): Project {
    const p: Project = { id: `proj_${ulid()}`, name, instructions, rootFolder, createdAt: this.now().toISOString() };
    this.db.prepare("INSERT INTO project (id, name, instructions, root_folder, created_at) VALUES (?, ?, ?, ?, ?)").run(p.id, p.name, p.instructions, p.rootFolder, p.createdAt);
    return p;
  }

  getProject(id: string): Project | undefined {
    const r = this.db.prepare("SELECT * FROM project WHERE id = ?").get(id) as ProjectRow | undefined;
    return r && toProject(r);
  }

  listProjects(): Project[] {
    return (this.db.prepare("SELECT * FROM project ORDER BY created_at").all() as unknown as ProjectRow[]).map(toProject);
  }

  updateProject(id: string, patch: { name?: string; instructions?: string; rootFolder?: string | null }): Project | undefined {
    const cur = this.getProject(id);
    if (!cur) return undefined;
    const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Project;
    this.db.prepare("UPDATE project SET name = ?, instructions = ?, root_folder = ? WHERE id = ?").run(next.name, next.instructions, next.rootFolder, id);
    return next;
  }

  /** Deletes a project. Knowledge bases and project memories go with it (foreign keys); its chats stay, with no project. */
  deleteProject(id: string): boolean {
    return Number(this.db.prepare("DELETE FROM project WHERE id = ?").run(id).changes) > 0;
  }

  /* ── Conversations ── */

  createConversation(title = "New chat", projectId: string | null = null): Conversation {
    const ts = this.now().toISOString();
    const c: Conversation = { id: `conv_${ulid()}`, projectId, title, createdAt: ts, updatedAt: ts };
    this.db.prepare("INSERT INTO conversation (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(c.id, projectId, c.title, ts, ts);
    return c;
  }

  getConversation(id: string): Conversation | undefined {
    const r = this.db.prepare("SELECT * FROM conversation WHERE id = ?").get(id) as ConversationRow | undefined;
    return r && toConversation(r);
  }

  listConversations(projectId?: string): Conversation[] {
    const rows = (projectId
      ? this.db.prepare("SELECT * FROM conversation WHERE project_id = ? ORDER BY updated_at DESC").all(projectId)
      : this.db.prepare("SELECT * FROM conversation ORDER BY updated_at DESC").all()) as unknown as ConversationRow[];
    return rows.map(toConversation);
  }

  searchConversations(projectId: string, query: string): ConversationSearchHit[] {
    // Each term is literal. FTS operators and punctuation in user input have no special meaning.
    const terms = query.normalize("NFC").match(/[\p{L}\p{N}]+/gu);
    if (!terms?.length) return [];
    const match = terms.slice(0, 12).map((term) => `"${term}"`).join(" AND ");
    return this.db.prepare(`SELECT c.id AS conversationId, c.title,
           json_extract(e.payload_json, '$.messageId') AS messageId,
           substr(snippet(chat_search, 0, '', '', '…', 24), 1, 500) AS snippet
         FROM chat_search JOIN event e ON e.rowid = chat_search.rowid
         JOIN conversation c ON c.id = e.conversation_id
         WHERE chat_search MATCH ? AND c.project_id = ? AND json_type(e.payload_json, '$.messageId') = 'text'
         ORDER BY rank, e.ts DESC, e.rowid DESC LIMIT 30`).all(match, projectId) as unknown as ConversationSearchHit[];
  }

  /**
   * history_search for agents (5.4): messages of the project's chats (or of chats without a project
   * when projectId is null) that match every word, best first, with a short snippet. The index holds
   * user and assistant message text only: tool results and streaming deltas are never in it.
   */
  searchMessages(projectId: string | null, query: string, limit = 20, excludeConversationId?: string): HistoryHit[] {
    const terms = query.normalize("NFC").match(/[\p{L}\p{N}]+/gu);
    if (!terms?.length) return [];
    const match = terms.slice(0, 12).map((term) => `"${term}"`).join(" AND ");
    return this.db.prepare(`SELECT c.id AS conversationId, c.title,
           json_extract(e.payload_json, '$.messageId') AS messageId,
           json_extract(e.payload_json, '$.role') AS role,
           substr(snippet(chat_search, 0, '[', ']', '…', 24), 1, 500) AS snippet,
           e.ts AS at
         FROM chat_search JOIN event e ON e.rowid = chat_search.rowid
         JOIN conversation c ON c.id = e.conversation_id
         WHERE chat_search MATCH ? AND c.project_id IS ? AND c.id IS NOT ? AND json_type(e.payload_json, '$.messageId') = 'text'
         ORDER BY rank, e.ts DESC, e.rowid DESC LIMIT ?`).all(match, projectId, excludeConversationId ?? null, Math.max(1, Math.min(limit, 50))) as unknown as HistoryHit[];
  }

  /** The composer draft for `key` (P4); null when there is none. */
  getDraft(key: string): { draft: Record<string, unknown>; updatedAt: string } | null {
    const r = this.db.prepare("SELECT body_json, updated_at FROM draft WHERE key = ?").get(key) as { body_json: string; updated_at: string } | undefined;
    return r ? { draft: JSON.parse(r.body_json) as Record<string, unknown>, updatedAt: r.updated_at } : null;
  }

  /** Saves (or with null, clears) the draft. Drafts over MAX_DRAFT_BYTES are refused. */
  saveDraft(key: string, draft: Record<string, unknown> | null): void {
    if (!draft) return void this.db.prepare("DELETE FROM draft WHERE key = ?").run(key);
    const body = JSON.stringify(draft);
    if (Buffer.byteLength(body) > MAX_DRAFT_BYTES) throw new Error(`The draft is larger than ${MAX_DRAFT_BYTES / 1_000_000} MB and was not saved`);
    this.db.prepare("INSERT INTO draft (key, body_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body_json = excluded.body_json, updated_at = excluded.updated_at")
      .run(key, body, this.now().toISOString());
  }

  /** Marks inbox items (F01: orchestration ids of finished subagent runs) as seen. Rows older than 60 days are dropped. */
  markInboxSeen(ids: readonly string[]): void {
    const now = this.now();
    const add = this.db.prepare("INSERT INTO inbox_seen (id, seen_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING");
    for (const id of ids) add.run(id, now.toISOString());
    this.db.prepare("DELETE FROM inbox_seen WHERE seen_at < ?").run(new Date(now.getTime() - 60 * 86_400_000).toISOString());
  }

  /** Which of these inbox items were marked seen. */
  inboxSeen(ids: readonly string[]): Set<string> {
    if (!ids.length) return new Set();
    const rows = this.db.prepare(`SELECT id FROM inbox_seen WHERE id IN (${ids.map(() => "?").join(", ")})`).all(...ids) as unknown as { id: string }[];
    return new Set(rows.map((r) => r.id));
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

  /** Events of these types in every chat since `sinceIso`, oldest first (performance stats). */
  recentEvents(types: readonly string[], sinceIso: string, limit = 50_000): BusEvent[] {
    const marks = types.map(() => "?").join(", ");
    const rows = this.db
      .prepare(`SELECT * FROM event WHERE type IN (${marks}) AND ts >= ? ORDER BY ts LIMIT ?`)
      .all(...types, sinceIso, limit) as unknown as EventRow[];
    return rows.map(toEvent);
  }

  /**
   * Events of these types in every chat (or one project's chats) from `sinceIso` up to `untilIso`
   * (both inclusive), oldest first, at most `limit` (audit log).
   */
  eventsBetween(types: readonly string[], sinceIso: string, untilIso: string, projectId: string | undefined, limit: number): BusEvent[] {
    const marks = types.map(() => "?").join(", ");
    const rows = (projectId
      ? this.db
          .prepare(`SELECT e.* FROM event e JOIN conversation c ON c.id = e.conversation_id WHERE e.type IN (${marks}) AND e.ts >= ? AND e.ts <= ? AND c.project_id = ? ORDER BY e.ts, e.seq LIMIT ?`)
          .all(...types, sinceIso, untilIso, projectId, limit)
      : this.db.prepare(`SELECT * FROM event WHERE type IN (${marks}) AND ts >= ? AND ts <= ? ORDER BY ts, seq LIMIT ?`).all(...types, sinceIso, untilIso, limit)) as unknown as EventRow[];
    return rows.map(toEvent);
  }

  /**
   * The tools a project's chats called most in the last `days` (null: chats without a project), most
   * used first. The harness's own tools are left out. Tools on demand load these first.
   */
  frequentTools(projectId: string | null, days = 30, limit = 10): string[] {
    const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
    const rows = this.db
      .prepare(
        `SELECT json_extract(e.payload_json, '$.toolId') AS tool, COUNT(*) AS n FROM event e JOIN conversation c ON c.id = e.conversation_id
         WHERE e.type = 'tool.call' AND e.ts >= ? AND c.project_id IS ? AND tool IS NOT NULL AND substr(tool, 1, 9) <> 'harness__'
         GROUP BY tool ORDER BY n DESC, tool LIMIT ?`,
      )
      .all(sinceIso, projectId, limit) as unknown as { tool: string; n: number }[];
    return rows.map((r) => r.tool);
  }

  /** Every event of one run, in any chat (a delegated run's approvals live in the parent chat), oldest first. */
  runEvents(runId: string): BusEvent[] {
    const rows = this.db.prepare("SELECT * FROM event WHERE run_id = ? ORDER BY ts, seq").all(runId) as unknown as EventRow[];
    return rows.map(toEvent);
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
