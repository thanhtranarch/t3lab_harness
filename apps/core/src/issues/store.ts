import { join } from "node:path";
import { readJsonOr, writeJsonAtomic } from "../util/atomicJson.js";
import { IssuePatchSchema, type BcfImportResult, type Issue, type IssuePatch } from "@t3lab/protocol";
import { ulid } from "ulid";
import { exportTopicGuid } from "../reports/bcf.js";
import { parseBcf, sameElement } from "./bcfImport.js";

/** An issue as text with its keys in a fixed order and without `updatedAt`, to tell whether an import changed it. */
function canon(i: Issue): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sort(x)])) : v;
  const { updatedAt: _u, ...rest } = i;
  return JSON.stringify(sort(rest));
}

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

  /**
   * Imports a BCF zip. A topic whose GUID was imported before (source `bcf`), or that an earlier
   * export of this project's issues wrote, updates its issue (id, discipline and creation time stay);
   * any other topic makes a new issue. One save for the whole file.
   */
  importBcf(projectId: string, zip: Buffer, by = "BCF import"): BcfImportResult {
    const parsed = parseBcf(zip);
    const issues = this.list(projectId);
    const byGuid = new Map<string, number>();
    issues.forEach((i, at) => {
      const src = i.source as { kind: string; topicGuid?: unknown };
      if (src.kind === "bcf" && typeof src.topicGuid === "string") byGuid.set(src.topicGuid.toLowerCase(), at);
      else if (!byGuid.has(exportTopicGuid(projectId, i.id))) byGuid.set(exportTopicGuid(projectId, i.id), at);
    });
    const now = new Date().toISOString();
    let created = 0, updated = 0, unchanged = 0;
    for (const t of parsed.topics) {
      const at = byGuid.get(t.guid);
      const fields = {
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        labels: t.labels,
      };
      if (at === undefined) {
        const issue: Issue = {
          id: `iss_${ulid()}`,
          projectId,
          ...fields,
          elements: t.elements,
          ...(t.comments.length ? { comments: t.comments } : {}),
          source: { kind: "bcf", topicGuid: t.guid, bcfVersion: parsed.version },
          createdAt: t.createdAt ?? now,
          createdBy: t.createdBy ?? by,
          ...(t.assignee ? { assignee: t.assignee } : {}),
          ...(t.dueDate ? { dueDate: t.dueDate } : {}),
          ...(t.camera ? { viewpoint: { camera: t.camera } } : {}),
        };
        byGuid.set(t.guid, issues.length);
        issues.push(issue);
        created++;
        continue;
      }
      const cur = issues[at]!;
      // Elements the file names keep what the issue already knew about them (file, layer, name).
      const elements = t.elements.map((e) => ({ ...(cur.elements.find((x) => sameElement(x, e)) ?? {}), ...e }));
      const next: Issue = { ...cur, ...fields, elements };
      for (const [k, v] of [["assignee", t.assignee], ["dueDate", t.dueDate]] as const) {
        if (v) next[k] = v;
        else delete next[k];
      }
      if (t.camera) next.viewpoint = { camera: t.camera };
      else delete next.viewpoint;
      if (t.comments.length) next.comments = t.comments;
      else delete next.comments;
      if (canon(cur) === canon(next)) {
        unchanged++;
        continue;
      }
      next.updatedAt = now;
      issues[at] = next;
      updated++;
    }
    if (created || updated) this.save(projectId, issues);
    return {
      version: parsed.version,
      topics: parsed.topics.length,
      created,
      updated,
      unchanged,
      skipped: parsed.skipped,
      snapshotsIgnored: parsed.snapshotsIgnored,
      warnings: parsed.warnings,
    };
  }

  /** Changes a project's issues in one save: `fn` gets the list and may edit it in place. Nothing is written when `fn` returns false. */
  mutate(projectId: string, fn: (issues: Issue[]) => boolean | void): void {
    const issues = this.list(projectId);
    if (fn(issues) !== false) this.save(projectId, issues);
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
