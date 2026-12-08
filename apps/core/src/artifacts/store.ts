/**
 * SQLite rows of artifacts (roadmap/e-artifacts.md 4.1): `artifact` and `artifact_version`.
 * Plain reads and writes; the rules (limits, patch, credential check, events) are in service.ts.
 */
import type {
  Actor, Artifact, ArtifactEventPayload, ArtifactType, ArtifactVersionInfo, EventMeta, MessageCreatedPayload, PermissionRequestedPayload, ToolCallPayload, ToolResultPayload,
} from "@t3lab/protocol";
import type { Db } from "../db/database.js";
import { ARTIFACT_SERVER, artifactToolName, redactCallPayload, redactMessagePayload, redactReadResult } from "./scrub.js";

interface ArtifactRow {
  id: string; conversation_id: string; project_id: string | null; title: string; type: string; language: string | null;
  latest_version: number; created_at: string; updated_at: string; deleted_at: string | null;
}

interface VersionRow {
  artifact_id: string; version: number; text: string; bytes: number; sha256: string; created_at: string;
  run_id: string | null; event_id: string | null; author_kind: string; author_id: string; author_label: string | null;
}

const toArtifact = (r: ArtifactRow): Artifact => ({
  id: r.id,
  conversationId: r.conversation_id,
  ...(r.project_id ? { projectId: r.project_id } : {}),
  title: r.title,
  type: r.type as ArtifactType,
  ...(r.language ? { language: r.language } : {}),
  latestVersion: r.latest_version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ...(r.deleted_at ? { deletedAt: r.deleted_at } : {}),
});

const toInfo = (r: Omit<VersionRow, "text">): ArtifactVersionInfo => ({
  version: r.version,
  bytes: r.bytes,
  sha256: r.sha256,
  createdAt: r.created_at,
  ...(r.run_id ? { runId: r.run_id } : {}),
  ...(r.event_id ? { eventId: r.event_id } : {}),
  author: { kind: r.author_kind as Actor["kind"], id: r.author_id, ...(r.author_label ? { label: r.author_label } : {}) },
});

/** One new version row. */
export interface NewVersion {
  artifactId: string;
  version: number;
  text: string;
  bytes: number;
  sha256: string;
  createdAt: string;
  runId?: string;
  eventId?: string;
  author: Actor;
}

const INFO_COLUMNS = "artifact_id, version, bytes, sha256, created_at, run_id, event_id, author_kind, author_id, author_label";

export class ArtifactStore {
  constructor(private readonly db: Db) {}

  /** Runs `fn` in one write transaction; rolls back when it throws. */
  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /** The chat's project, or undefined when the chat does not exist (null: a chat without a project). */
  conversationProject(conversationId: string): string | null | undefined {
    const r = this.db.prepare("SELECT project_id FROM conversation WHERE id = ?").get(conversationId) as { project_id: string | null } | undefined;
    return r ? r.project_id : undefined;
  }

  get(id: string): Artifact | undefined {
    const r = this.db.prepare("SELECT * FROM artifact WHERE id = ?").get(id) as ArtifactRow | undefined;
    return r && toArtifact(r);
  }

  /** The chat's artifacts, oldest first, deleted ones included. */
  list(conversationId: string): Artifact[] {
    const rows = this.db.prepare("SELECT * FROM artifact WHERE conversation_id = ? ORDER BY created_at, id").all(conversationId) as unknown as ArtifactRow[];
    return rows.map(toArtifact);
  }

  /** Artifacts of a chat that count against the per-chat limit (not deleted). */
  count(conversationId: string): number {
    const r = this.db.prepare("SELECT COUNT(*) AS n FROM artifact WHERE conversation_id = ? AND deleted_at IS NULL").get(conversationId) as { n: number };
    return r.n;
  }

  insert(a: Artifact): void {
    this.db
      .prepare(
        `INSERT INTO artifact (id, conversation_id, project_id, title, type, language, latest_version, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(a.id, a.conversationId, a.projectId ?? null, a.title, a.type, a.language ?? null, a.latestVersion, a.createdAt, a.updatedAt, a.deletedAt ?? null);
  }

  /** Sets the latest version, the title and updated_at. */
  setLatest(id: string, version: number, title: string, updatedAt: string): void {
    this.db.prepare("UPDATE artifact SET latest_version = ?, title = ?, updated_at = ? WHERE id = ?").run(version, title, updatedAt, id);
  }

  insertVersion(v: NewVersion): void {
    this.db
      .prepare(`INSERT INTO artifact_version (${INFO_COLUMNS}, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(v.artifactId, v.version, v.bytes, v.sha256, v.createdAt, v.runId ?? null, v.eventId ?? null, v.author.kind, v.author.id, v.author.label ?? null, v.text);
  }

  /** Drops the versions below `minVersion` (numbers are never reused). */
  pruneBelow(id: string, minVersion: number): number {
    return Number(this.db.prepare("DELETE FROM artifact_version WHERE artifact_id = ? AND version < ?").run(id, minVersion).changes);
  }

  /** Kept versions, oldest first, without their text. */
  versions(id: string): ArtifactVersionInfo[] {
    const rows = this.db.prepare(`SELECT ${INFO_COLUMNS} FROM artifact_version WHERE artifact_id = ? ORDER BY version`).all(id) as unknown as Omit<VersionRow, "text">[];
    return rows.map(toInfo);
  }

  /** One version with its text. */
  version(id: string, version: number): (ArtifactVersionInfo & { text: string }) | undefined {
    const r = this.db.prepare("SELECT * FROM artifact_version WHERE artifact_id = ? AND version = ?").get(id, version) as VersionRow | undefined;
    return r && { ...toInfo(r), text: r.text };
  }

  /** Sets deleted_at and empties the text of every version. */
  markDeleted(id: string, at: string): void {
    this.db.prepare("UPDATE artifact SET deleted_at = ?, updated_at = ? WHERE id = ?").run(at, at, id);
    this.db.prepare("UPDATE artifact_version SET text = '' WHERE artifact_id = ?").run(id);
  }

  /**
   * Rewrites the stored events of the artifact's tool calls without its text (scrub.ts). Call it
   * inside tx() with markDeleted, so both happen or neither does. Returns how many events changed;
   * 0 on a second pass.
   */
  scrubEvents(artifactId: string, conversationId: string): number {
    const q = (sql: string, ...params: (string | null)[]) => this.db.prepare(sql).all(...params) as unknown as RawEventRow[];
    const own = q(
      "SELECT id, run_id, caused_by, type, payload_json, meta_json FROM event WHERE conversation_id = ? AND type IN ('tool.call', 'artifact.created', 'artifact.updated') ORDER BY seq",
      conversationId,
    );
    // The version each create / update call made: from the artifact events (they outlive pruned
    // versions), and from the version rows that are left.
    const made = new Map<string, number>();
    for (const r of own) {
      if (r.type === "tool.call" || !r.caused_by) continue;
      const p = JSON.parse(r.payload_json) as ArtifactEventPayload;
      if (p.artifactId === artifactId) made.set(r.caused_by, p.version);
    }
    const kept = this.db.prepare("SELECT version, event_id FROM artifact_version WHERE artifact_id = ? AND event_id IS NOT NULL").all(artifactId) as unknown as { version: number; event_id: string }[];
    for (const v of kept) if (!made.has(v.event_id)) made.set(v.event_id, v.version);

    interface Call { eventId: string; runId: string | null; callId: string; name: string; label: string }
    const calls: Call[] = [];
    let changed = 0;
    for (const r of own) {
      if (r.type !== "tool.call") continue;
      const p = JSON.parse(r.payload_json) as ToolCallPayload;
      const name = p.server === ARTIFACT_SERVER ? p.name : artifactToolName(p.toolId);
      const mine = name === "create" ? made.has(r.id) : (name === "update" || name === "read") && isRecord(p.args) && p.args.id === artifactId;
      if (!mine) continue;
      const v = made.get(r.id);
      const call: Call = { eventId: r.id, runId: r.run_id, callId: p.callId, name: name!, label: v ? `${artifactId} v${v}` : artifactId };
      calls.push(call);
      const next = redactCallPayload(p, call.label);
      if (next) changed += this.rewrite(r, next);
    }
    if (!calls.length) return changed;

    const byEvent = new Map(calls.map((c) => [c.eventId, c]));
    const runs = [...new Set(calls.flatMap((c) => (c.runId ? [c.runId] : [])))];
    const inList = (n: number) => Array.from({ length: n }, () => "?").join(", ");
    const related: RawEventRow[] = [];
    const seen = new Set<string>();
    const add = (rows: RawEventRow[]) => rows.forEach((r) => !seen.has(r.id) && (seen.add(r.id), related.push(r)));
    // Results and approval requests point at the tool.call with causedBy. A delegated run asks in the
    // parent chat, so approval requests are also looked up by run.
    const ids = [...byEvent.keys()];
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      add(q(`SELECT id, run_id, caused_by, type, payload_json, meta_json FROM event WHERE conversation_id = ? AND caused_by IN (${inList(part.length)}) AND type IN ('tool.result', 'tool.error', 'permission.requested')`, conversationId, ...part));
    }
    for (let i = 0; i < runs.length; i += 500) {
      const part = runs.slice(i, i + 500);
      add(q(`SELECT id, run_id, caused_by, type, payload_json, meta_json FROM event WHERE run_id IN (${inList(part.length)}) AND type IN ('permission.requested', 'message.created')`, ...part));
    }
    for (const r of related) {
      if (r.type === "message.created") {
        let p = JSON.parse(r.payload_json) as MessageCreatedPayload;
        if (p.role !== "assistant" || !p.toolCalls?.length) continue;
        let edited = false;
        for (const c of calls) {
          if (c.runId !== r.run_id) continue;
          const next = redactMessagePayload(p, c.callId, c.label);
          if (next) [p, edited] = [next, true];
        }
        if (edited) changed += this.rewrite(r, p);
        continue;
      }
      const c = r.caused_by ? byEvent.get(r.caused_by) : undefined;
      if (!c) continue;
      if (r.type === "permission.requested") {
        const next = redactCallPayload(JSON.parse(r.payload_json) as PermissionRequestedPayload, c.label);
        if (next) changed += this.rewrite(r, next);
      } else if (c.name === "read") {
        const next = redactReadResult(JSON.parse(r.payload_json) as ToolResultPayload);
        if (next) changed += this.rewrite(r, next);
      }
    }
    return changed;
  }

  /**
   * Writes what is still in the write-ahead log into the database file and empties the log, so text
   * removed by a delete is not left in it. With secure_delete on (database.ts) the freed space in the
   * database file is zeroed. Best effort: a checkpoint cannot finish while another reader holds the log.
   */
  checkpoint(): void {
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      /* the next checkpoint writes it */
    }
  }

  private rewrite(r: RawEventRow, payload: unknown): number {
    const meta = { ...(r.meta_json ? (JSON.parse(r.meta_json) as EventMeta) : {}), redacted: true };
    return Number(this.db.prepare("UPDATE event SET payload_json = ?, meta_json = ? WHERE id = ?").run(JSON.stringify(payload), JSON.stringify(meta), r.id).changes);
  }
}

interface RawEventRow { id: string; run_id: string | null; caused_by: string | null; type: string; payload_json: string; meta_json: string | null }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
