import { join } from "node:path";
import { readJsonOr, writeJsonAtomic } from "../util/atomicJson.js";
import { IssuePatchSchema, type Issue, type IssuePatch } from "@t3lab/protocol";
import { ulid } from "ulid";

/**
 * Issues per project as JSON (data/issues/<projectId>.json): the shared shape that clash
 * import writes and the issue export (CSV / PDF / BCF) reads. Memory only when `dir` is null.
 * Files written before the task fields (assignee, discipline, due date) load as they are: the
 * fields are optional and nothing is added to an issue until it is changed.
 */
export class IssueStore {
  private readonly mem = new Map<string, Issue[]>();

  constructor(private readonly dir: string | null) {}

  private file(projectId: string): string {
    return join(this.dir!, `${projectId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
  }

  list(projectId: string): Issue[] {
    if (!this.dir) return [...(this.mem.get(projectId) ?? [])];
    const j = readJsonOr<{ issues?: Issue[] }>(this.file(projectId), {});
    return Array.isArray(j.issues) ? j.issues : [];
  }

  private save(projectId: string, issues: Issue[]): void {
    if (!this.dir) return void this.mem.set(projectId, issues);
    writeJsonAtomic(this.file(projectId), { version: 1, issues });
  }

  /** Adds issues; the store gives each its id and creation time. */
  add(projectId: string, drafts: Omit<Issue, "id" | "createdAt" | "projectId">[]): Issue[] {
    const now = new Date().toISOString();
    const made = drafts.map((d) => ({ ...d, id: `iss_${ulid()}`, projectId, createdAt: now }));
    this.save(projectId, [...this.list(projectId), ...made]);
    return made;
  }

  /**
   * Changes the given fields of one issue and stamps `updatedAt`. A field left out stays; `null`
   * or "" clears assignee, discipline and due date. Undefined when there is no such issue.
   * Throws (zod) on a bad patch, such as a due date that is not a real day.
   */
  update(projectId: string, id: string, patch: IssuePatch): Issue | undefined {
    const p = IssuePatchSchema.parse(patch);
    const issues = this.list(projectId);
    const at = issues.findIndex((i) => i.id === id);
    if (at < 0) return undefined;
    const next: Issue = { ...issues[at]! };
    if (p.title !== undefined) next.title = p.title;
    if (p.description !== undefined) next.description = p.description;
    if (p.status !== undefined) next.status = p.status;
    if (p.priority !== undefined) next.priority = p.priority;
    if (p.labels !== undefined) next.labels = [...new Set(p.labels)];
    for (const k of ["assignee", "discipline", "dueDate"] as const) {
      const v = p[k];
      if (v === undefined) continue;
      if (v === null || v === "") delete next[k];
      else next[k] = v;
    }
    next.updatedAt = new Date().toISOString();
    issues[at] = next;
    this.save(projectId, issues);
    return next;
  }

  /** Deletes one issue; false when there was none. */
  remove(projectId: string, id: string): boolean {
    const issues = this.list(projectId);
    const kept = issues.filter((i) => i.id !== id);
    if (kept.length === issues.length) return false;
    this.save(projectId, kept);
    return true;
  }
}
