/**
 * PlannerStore (roadmap/n-agent-teams-plan.md NP.3.2, task N03a): planner sessions in the SQLite
 * table `planner_session`. `body_json` is the whole PlannerSession; the other columns are copies
 * of its fields, for the queries below. Deleting the planner chat deletes its sessions.
 */
import { PLANNER_ACTIVE_STATES, PLANNER_LIMITS, type PlannerSession, type PlannerState } from "@t3lab/protocol";
import type { Db } from "../db/database.js";

interface Row {
  body_json: string;
}

const parse = (r: Row | undefined): PlannerSession | undefined => {
  if (!r) return undefined;
  try {
    return JSON.parse(r.body_json) as PlannerSession;
  } catch {
    return undefined;
  }
};

const ACTIVE_SQL = PLANNER_ACTIVE_STATES.map((s) => `'${s}'`).join(", ");

export class PlannerStore {
  constructor(private readonly db: Db) {}

  /** Inserts a new session, or replaces a saved one (every transition saves the whole session). */
  save(s: PlannerSession): void {
    this.db
      .prepare(
        `INSERT INTO planner_session (id, project_id, conversation_id, team_conversation_id, state, body_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, team_conversation_id = excluded.team_conversation_id,
           state = excluded.state, body_json = excluded.body_json, updated_at = excluded.updated_at`,
      )
      .run(s.id, s.projectId, s.conversationId, s.teamConversationId ?? null, s.state, JSON.stringify(s), s.createdAt, s.updatedAt);
  }

  get(id: string): PlannerSession | undefined {
    return parse(this.db.prepare("SELECT body_json FROM planner_session WHERE id = ?").get(id) as Row | undefined);
  }

  /** The newest session of a planner chat. */
  forConversation(conversationId: string): PlannerSession | undefined {
    return parse(this.db.prepare("SELECT body_json FROM planner_session WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(conversationId) as Row | undefined);
  }

  /** Sessions, newest first: of one project, and only the ones in progress, when asked. */
  list(q: { projectId?: string; active?: boolean; limit?: number } = {}): PlannerSession[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (q.projectId) {
      where.push("project_id = ?");
      args.push(q.projectId);
    }
    if (q.active === true) where.push(`state IN (${ACTIVE_SQL})`);
    if (q.active === false) where.push(`state NOT IN (${ACTIVE_SQL})`);
    const lim = Math.max(1, Math.min(q.limit ?? PLANNER_LIMITS.listed, 1000));
    const rows = this.db
      .prepare(`SELECT body_json FROM planner_session ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(...args, lim) as unknown as Row[];
    return rows.map(parse).filter((s): s is PlannerSession => !!s);
  }

  /** Sessions in one of these states (the restart rule, the inbox). */
  inStates(states: readonly PlannerState[], limit = 1000): PlannerSession[] {
    if (!states.length) return [];
    const rows = this.db
      .prepare(`SELECT body_json FROM planner_session WHERE state IN (${states.map(() => "?").join(", ")}) ORDER BY updated_at DESC, rowid DESC LIMIT ?`)
      .all(...states, limit) as unknown as Row[];
    return rows.map(parse).filter((s): s is PlannerSession => !!s);
  }
}
