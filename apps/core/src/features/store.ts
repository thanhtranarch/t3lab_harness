import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { featureById, isFeatureId, type FeatureId } from "@t3lab/protocol";
import type { Db } from "../db/database.js";

/**
 * features.json in the data folder: the user's switches of the features with `store: "features"`
 * (roadmap/al-tasks-assistant-switches.md AL.3.4). A feature that has its own setting is never in it.
 * Only what the user decided is written; memory only in tests.
 */
export class FeatureStore {
  /** As read: ids this version does not know are kept, so an older app does not drop a newer one's switches. */
  private data: Record<string, unknown> = {};

  constructor(private readonly file?: string | null) {
    if (!file) return;
    try {
      const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (raw && typeof raw === "object" && !Array.isArray(raw)) this.data = raw as Record<string, unknown>;
    } catch {
      // first start
    }
  }

  /** The user's switch, or undefined when the user decided nothing. */
  get(id: FeatureId): boolean | undefined {
    const v = this.data[id];
    return typeof v === "boolean" ? v : undefined;
  }

  set(id: FeatureId, on: boolean): void {
    if (!isFeatureId(id) || featureById(id).store !== "features") throw new Error(`${id} keeps its own setting`);
    const next = { ...this.data, [id]: on };
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(next, null, 1));
      renameSync(tmp, this.file);
    }
    this.data = next;
  }
}

/** One change of a switch by the user. */
export interface FeatureAuditEntry {
  ts: string;
  featureId: string;
  from: boolean;
  to: boolean;
}

/** The trail of switch changes (`feature_audit`), merged into audit.list. */
export class FeatureAudit {
  constructor(private readonly db: Db, private readonly now: () => Date = () => new Date()) {
    // Created here rather than in the migration list, as skill_version: the table is this store's own.
    db.exec(`CREATE TABLE IF NOT EXISTS feature_audit (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       ts TEXT NOT NULL,
       feature_id TEXT NOT NULL,
       from_on INTEGER NOT NULL,
       to_on INTEGER NOT NULL
     );
     CREATE INDEX IF NOT EXISTS feature_audit_ts ON feature_audit (ts);`);
  }

  add(featureId: FeatureId, from: boolean, to: boolean): void {
    this.db.prepare("INSERT INTO feature_audit (ts, feature_id, from_on, to_on) VALUES (?, ?, ?, ?)").run(this.now().toISOString(), featureId, from ? 1 : 0, to ? 1 : 0);
  }

  /** Rows between two ISO times (inclusive), oldest first. */
  auditBetween(since: string, until: string, limit = 1000): FeatureAuditEntry[] {
    const rows = this.db.prepare("SELECT * FROM feature_audit WHERE ts >= ? AND ts <= ? ORDER BY ts, id LIMIT ?").all(since, until, limit) as { ts: string; feature_id: string; from_on: number; to_on: number }[];
    return rows.map((r) => ({ ts: r.ts, featureId: r.feature_id, from: Number(r.from_on) === 1, to: Number(r.to_on) === 1 }));
  }
}
