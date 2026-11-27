import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
    const f = this.file(projectId);
    if (!existsSync(f)) return [];
    try {
      const j = JSON.parse(readFileSync(f, "utf8")) as { issues?: Issue[] };
      return Array.isArray(j.issues) ? j.issues : [];
    } catch {
      return [];
    }
  }

  private save(projectId: string, issues: Issue[]): void {
    if (!this.dir) return void this.mem.set(projectId, issues);
    mkdirSync(this.dir, { recursive: true });
    const f = this.file(projectId);
    writeFileSync(`${f}.tmp`, JSON.stringify({ version: 1, issues }, null, 1));
    renameSync(`${f}.tmp`, f);
  }

  /** Adds issues; the store gives each its id and creation time. */
  add(projectId: string, drafts: Omit<Issue, "id" | "createdAt" | "projectId">[]): Issue[] {
    const now = new Date().toISOString();
    const made = drafts.map((d) => ({ ...d, id: `iss_${ulid()}`, projectId, createdAt: now }));
    this.save(projectId, [...this.list(projectId), ...made]);
    return made;
  }
}
