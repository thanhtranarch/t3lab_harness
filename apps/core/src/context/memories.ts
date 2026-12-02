/**
 * Memories (7.1, 7.5): short facts the user wrote or confirmed. Only active ones
 * are sent to the model. Nothing here writes a memory on its own.
 */
import { scanText, type Memory, type MemoryKind, type MemoryStatus } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Db } from "../db/database.js";

interface MemoryRow {
  id: string; project_id: string | null; kind: string; body: string; status: string;
  source_conversation_id: string | null; source_message_id: string | null; created_at: string; updated_at: string; pinned?: number;
}

/** Findings of the scanner (9.5) are worked out on read: the body is what is checked, whoever wrote it. */
const toMemory = (r: MemoryRow): Memory => {
  const flags = scanText(r.body).findings;
  return {
  id: r.id,
  projectId: r.project_id,
  kind: r.kind as MemoryKind,
  body: r.body,
  status: r.status as MemoryStatus,
  ...(r.source_conversation_id && r.source_message_id ? { source: { conversationId: r.source_conversation_id, messageId: r.source_message_id } } : {}),
  ...(r.pinned ? { pinned: true } : {}),
  ...(flags.length ? { flags } : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  };
};

export interface NewMemory {
  projectId: string | null;
  kind: MemoryKind;
  body: string;
  status: MemoryStatus;
  source?: { conversationId: string; messageId: string };
}

export class MemoryStore {
  constructor(private readonly db: Db, private readonly now: () => Date = () => new Date()) {}

  create(m: NewMemory): Memory {
    const ts = this.now().toISOString();
    const id = `mem_${ulid()}`;
    this.db
      .prepare("INSERT INTO memory (id, project_id, kind, body, status, source_conversation_id, source_message_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, m.projectId, m.kind, m.body.trim(), m.status, m.source?.conversationId ?? null, m.source?.messageId ?? null, ts, ts);
    return this.get(id)!;
  }

  get(id: string): Memory | undefined {
    const r = this.db.prepare("SELECT * FROM memory WHERE id = ?").get(id) as MemoryRow | undefined;
    return r && toMemory(r);
  }

  /** The project's memories and the global ones, project first, oldest first in each. Without a project: global only. */
  list(projectId?: string | null, status?: MemoryStatus): Memory[] {
    const rows = this.db
      .prepare(`SELECT * FROM memory WHERE (project_id IS NULL OR project_id = ?) ${status ? "AND status = ?" : ""} ORDER BY project_id IS NULL, created_at, rowid`)
      .all(...(status ? [projectId ?? null, status] : [projectId ?? null])) as unknown as MemoryRow[];
    return rows.map(toMemory);
  }

  /** Proposals of agents that still wait, from every project, oldest first. */
  proposed(): Memory[] {
    return (this.db.prepare("SELECT * FROM memory WHERE status = 'proposed' ORDER BY created_at, rowid").all() as unknown as MemoryRow[]).map(toMemory);
  }

  /** Memories sent to the model in this project. */
  active(projectId: string | null): Memory[] {
    return this.list(projectId, "active");
  }

  update(id: string, patch: { projectId?: string | null; kind?: MemoryKind; body?: string; status?: MemoryStatus; pinned?: boolean }): Memory | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    const next = {
      projectId: patch.projectId !== undefined ? patch.projectId : cur.projectId,
      kind: patch.kind ?? cur.kind,
      body: patch.body?.trim() ?? cur.body,
      status: patch.status ?? cur.status,
      pinned: patch.pinned ?? !!cur.pinned,
    };
    this.db.prepare("UPDATE memory SET project_id = ?, kind = ?, body = ?, status = ?, pinned = ?, updated_at = ? WHERE id = ?").run(next.projectId, next.kind, next.body, next.status, next.pinned ? 1 : 0, this.now().toISOString(), id);
    return this.get(id);
  }

  delete(id: string): boolean {
    return Number(this.db.prepare("DELETE FROM memory WHERE id = ?").run(id).changes) > 0;
  }
}
