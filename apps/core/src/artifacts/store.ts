/**
 * SQLite rows of artifacts (roadmap/e-artifacts.md 4.1): `artifact` and `artifact_version`.
 * Plain reads and writes; the rules (limits, patch, credential check, events) are in service.ts.
 */
import type { Actor, Artifact, ArtifactType, ArtifactVersionInfo } from "@t3lab/protocol";
import type { Db } from "../db/database.js";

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
}
