import { join } from "node:path";
import { readJsonOr, writeJsonAtomic } from "../util/atomicJson.js";
import type { Issue } from "@t3lab/protocol";
import { ulid } from "ulid";

/**
 * Issues per project as JSON (data/issues/<projectId>.json): the shared shape that clash
 * import writes and the issue export (CSV / PDF / BCF) reads. Memory only when `dir` is null.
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
}
