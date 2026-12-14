/**
 * Skill versions (roadmap/q-local-model.md Q.7.1, LM24). A skill file has no history of its own; this
 * store keeps one in SQLite (skill_version): the text before the first change, then each applied
 * patch proposal and each roll back as a new version. Restoring version k writes its text back and
 * records that as the next version, so nothing is ever lost and the numbers only go up.
 *
 * Nothing here runs without the user: applyPatch is called by the user's skills.save of a patch
 * proposal (UI token only), rollback by the user's skills.rollback. A skill shared from the Team sync
 * folder (Skill.team) is read-only here: its patch is saved as the user's own copy (<slug>-mine) and
 * it is not rolled back here. The applied patches and roll backs are rows of the audit log (auditRows).
 */
import { readFileSync } from "node:fs";
import { MAX_SKILL_VERSIONS, copySlug, type Skill, type SkillInput, type SkillProposal, type SkillVersion, type SkillVersionAction } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Db } from "../db/database.js";
import { SkillError, formatSkill, parseSkill, type SkillStore } from "./skills.js";

/** Refusal for a change to a skill shared from the team. */
export const SHARED_SKILL_MESSAGE = "This skill is shared from the team folder and is read-only here. Save the change as your own copy instead.";

interface Row {
  id: string;
  skill_id: string;
  project_id: string | null;
  slug: string;
  version: number;
  action: string;
  text: string;
  restored_from: number | null;
  proposal_id: string | null;
  conversation_id: string | null;
  reason: string | null;
  by_label: string;
  created_at: string;
}

const toVersion = (r: Row): SkillVersion => ({
  id: r.id,
  skillId: r.skill_id,
  projectId: r.project_id,
  slug: r.slug,
  version: r.version,
  action: r.action as SkillVersionAction,
  text: r.text,
  ...(r.restored_from !== null ? { restoredFrom: r.restored_from } : {}),
  ...(r.proposal_id ? { proposalId: r.proposal_id } : {}),
  ...(r.conversation_id ? { conversationId: r.conversation_id } : {}),
  ...(r.reason ? { reason: r.reason } : {}),
  by: r.by_label,
  createdAt: r.created_at,
});

const YOU = "You";
const norm = (s: string) => s.replace(/^﻿/, "").replace(/\r\n/g, "\n");

/** The project a skill's versions belong to: its project for a project skill, none for a user skill. */
const projectOf = (s: Pick<Skill, "source">, projectId: string | undefined): string | null => (s.source === "project" ? projectId ?? null : null);

export class SkillVersions {
  constructor(
    private readonly db: Db,
    private readonly skills: SkillStore,
    private readonly o: { now?: () => Date } = {},
  ) {
    // Created here rather than in the migration list: the table is this store's own, and other work adds migrations.
    db.exec(`CREATE TABLE IF NOT EXISTS skill_version (
       id TEXT PRIMARY KEY,
       skill_id TEXT NOT NULL,
       project_id TEXT,
       slug TEXT NOT NULL,
       version INTEGER NOT NULL,
       action TEXT NOT NULL,
       text TEXT NOT NULL,
       restored_from INTEGER,
       proposal_id TEXT,
       conversation_id TEXT,
       reason TEXT,
       by_label TEXT NOT NULL,
       created_at TEXT NOT NULL
     );
     CREATE INDEX IF NOT EXISTS skill_version_skill ON skill_version(skill_id, project_id, version);
     CREATE INDEX IF NOT EXISTS skill_version_ts ON skill_version(created_at);`);
  }

  private now(): string {
    return (this.o.now?.() ?? new Date()).toISOString();
  }

  /** The versions of a skill, newest first. */
  list(skillId: string, projectId?: string): SkillVersion[] {
    const pid = skillId.startsWith("project:") ? projectId ?? null : null;
    const rows = this.db.prepare("SELECT * FROM skill_version WHERE skill_id = ? AND project_id IS ? ORDER BY version DESC").all(skillId, pid) as unknown as Row[];
    return rows.map(toVersion);
  }

  /** Applied patches, copies and roll backs in a time range, oldest first (the audit log). */
  between(sinceIso: string, untilIso: string, projectId: string | undefined, limit: number): SkillVersion[] {
    const rows = (projectId
      ? this.db.prepare("SELECT * FROM skill_version WHERE action IN ('patch', 'rollback', 'copy') AND created_at >= ? AND created_at <= ? AND project_id = ? ORDER BY created_at, rowid LIMIT ?").all(sinceIso, untilIso, projectId, limit)
      : this.db.prepare("SELECT * FROM skill_version WHERE action IN ('patch', 'rollback', 'copy') AND created_at >= ? AND created_at <= ? ORDER BY created_at, rowid LIMIT ?").all(sinceIso, untilIso, limit)) as unknown as Row[];
    return rows.map(toVersion);
  }

  /** The text of a skill's file now (a built-in or a skill without a file: its formatted text). */
  private textOf(s: Skill): string {
    try {
      if (s.path && s.source !== "built-in") return norm(readFileSync(s.path, "utf8"));
    } catch {
      // gone: the formatted text
    }
    return formatSkill(s);
  }

  private record(skill: Pick<Skill, "id" | "slug">, projectId: string | null, action: SkillVersionAction, text: string, extra: { restoredFrom?: number; proposal?: SkillProposal; by?: string } = {}): SkillVersion {
    const last = this.db.prepare("SELECT MAX(version) AS v FROM skill_version WHERE skill_id = ? AND project_id IS ?").get(skill.id, projectId) as { v: number | null };
    const id = `skv_${ulid()}`;
    const p = extra.proposal;
    this.db
      .prepare("INSERT INTO skill_version (id, skill_id, project_id, slug, version, action, text, restored_from, proposal_id, conversation_id, reason, by_label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, skill.id, projectId, skill.slug, (last.v ?? 0) + 1, action, text, extra.restoredFrom ?? null, p?.id ?? null, p?.source?.conversationId ?? null, p?.reason ?? null, extra.by ?? YOU, this.now());
    // Keep the newest MAX_SKILL_VERSIONS of a skill.
    this.db
      .prepare("DELETE FROM skill_version WHERE skill_id = ? AND project_id IS ? AND version <= ?")
      .run(skill.id, projectId, (last.v ?? 0) + 1 - MAX_SKILL_VERSIONS);
    return toVersion(this.db.prepare("SELECT * FROM skill_version WHERE id = ?").get(id) as unknown as Row);
  }

  /**
   * Before a change: the text the file has now becomes a version when the history does not end
   * with it (the first change, or an edit made by hand in Skills since the last version).
   */
  private keepCurrent(skill: Pick<Skill, "id" | "slug">, projectId: string | null, text: string): void {
    if (!text.trim()) return;
    const last = this.db.prepare("SELECT text FROM skill_version WHERE skill_id = ? AND project_id IS ? ORDER BY version DESC LIMIT 1").get(skill.id, projectId) as { text: string } | undefined;
    if (!last) this.record(skill, projectId, "original", text, { by: "" });
    else if (last.text !== text) this.record(skill, projectId, "edit", text, { by: "" });
  }

  /**
   * The user applied a patch proposal (skills.save with its id), possibly edited: writes it and
   * records the new version. `asCopy` saves it as the user's own copy under a free <slug>-mine name;
   * a patch to a skill shared from the team needs that.
   */
  applyPatch(p: SkillProposal, input: SkillInput, opts: { asCopy?: boolean } = {}): Skill {
    if (p.action !== "patch") throw new SkillError("bad_request", "Only a patch proposal makes a new version.");
    const projectId = p.projectId ?? undefined;
    const all = this.skills.list(projectId);
    const base = p.baseId ? all.find((s) => s.id === p.baseId) : all.find((s) => s.slug === p.slug);
    if (opts.asCopy) {
      const slug = copySlug(p.slug, all.map((s) => s.slug));
      const { projectId: _pid, ...rest } = input;
      const saved = this.skills.save({ ...rest, slug, source: "user" }, true);
      this.record(saved, null, "copy", this.textOf(saved), { proposal: p });
      return saved;
    }
    if (base?.team || p.shared) throw new SkillError("forbidden", SHARED_SKILL_MESSAGE);
    // Where it is written: in place for a project or user skill, else a copy of the same name (proposals.ts).
    const targetId = `${input.source}:${input.slug}`;
    const target = all.find((s) => s.id === targetId);
    const pid = projectOf({ source: input.source }, input.projectId ?? projectId);
    this.keepCurrent({ id: targetId, slug: input.slug }, pid, target ? this.textOf(target) : norm(p.before));
    const saved = this.skills.save(input);
    this.record(saved, pid, "patch", this.textOf(saved), { proposal: p });
    return saved;
  }

  /** Restores version `version` of a skill as its next version. */
  rollback(skillId: string, version: number, projectId?: string): SkillVersion {
    const skill = this.skills.get(skillId, projectId);
    if (skill.team) throw new SkillError("forbidden", SHARED_SKILL_MESSAGE);
    if (skill.source === "built-in" || skill.claude || skill.command || !skill.path) throw new SkillError("bad_request", "Only your own skills and project skills have versions here.");
    const pid = projectOf(skill, projectId);
    const row = this.db.prepare("SELECT * FROM skill_version WHERE skill_id = ? AND project_id IS ? AND version = ?").get(skill.id, pid, version) as unknown as Row | undefined;
    if (!row) throw new SkillError("not_found", `No version ${version} of /${skill.slug}.`);
    const current = this.textOf(skill);
    if (norm(row.text) === current) throw new SkillError("bad_request", `Version ${version} is the text the skill has now.`);
    this.keepCurrent(skill, pid, current);
    const old = parseSkill(row.text, skill.slug, skill.source);
    if (!old.body.trim()) throw new SkillError("bad_request", `Version ${version} has no steps.`);
    const saved = this.skills.save({
      slug: skill.slug, source: skill.source as "user" | "project", ...(skill.source === "project" && projectId ? { projectId } : {}),
      name: old.name, description: old.description, arguments: old.arguments, ...(old.agent ? { agent: old.agent } : {}), body: old.body,
    });
    return this.record(saved, pid, "rollback", this.textOf(saved), { restoredFrom: version });
  }
}
