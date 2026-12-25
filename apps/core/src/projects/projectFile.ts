/**
 * The project file loader (roadmap F03): reads `<project folder>/.t3lab/project.json`, keeps the
 * result, and reloads it when the file changes (a folder watcher, plus a size/mtime check on every
 * read so a missed event never leaves old settings in place). A missing, unreadable or invalid file
 * never throws: the state says "none" or "error" with the messages, and the user's own settings
 * apply. Writing the file is only done by `write`, which the RPC calls for the person's click.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { join } from "node:path";
import {
  PROJECT_FILE_DIR, PROJECT_FILE_MAX_BYTES, PROJECT_FILE_NAME, applyProjectChecks, parseProjectFile, resolveProjectSettings, serializeProjectFile,
  type CheckDef, type ProjectFile, type ProjectFileInput, type ProjectFileState, type UserProjectDefaults,
} from "@t3lab/protocol";

const offCache = new Map<string, { stamp: string; off: readonly string[] }>();

/** The features a folder's project file turns off (FT11); none when there is no file or it does not parse. */
export function featuresOffIn(folder: string | null | undefined): readonly string[] {
  if (!folder) return [];
  const path = join(folder, PROJECT_FILE_DIR, PROJECT_FILE_NAME);
  try {
    const s = statSync(path);
    if (s.size > PROJECT_FILE_MAX_BYTES) return [];
    const stamp = `${s.size}:${s.mtimeMs}`;
    const hit = offCache.get(path);
    if (hit?.stamp === stamp) return hit.off;
    const r = parseProjectFile(readFileSync(path, "utf8"));
    const off = r.ok ? (r.file.features?.disable ?? []) : [];
    offCache.set(path, { stamp, off });
    return off;
  } catch {
    return [];
  }
}

export class ProjectFileError extends Error {
  constructor(readonly code: "bad_request" | "not_found", message: string) {
    super(message);
  }
}

interface Entry {
  folder: string;
  stamp: string;
  parsed: { status: "none" | "ok" | "error"; file?: ProjectFile; errors: string[]; warnings: string[] };
  watcher?: FSWatcher;
}

export interface ProjectFileOptions {
  /** The folder of a project, or null when it has none. */
  folderOf(projectId: string): string | null;
  /** The user's own checks of a project (checks.json, or the defaults). */
  userChecks(projectId: string): { checks: CheckDef[]; defaults: boolean };
  /** The user's own default discipline and agent preset. */
  user(): UserProjectDefaults;
  /** Called after the file changed on disk, for a project with a folder. */
  onChange?(projectId: string): void;
  log?(line: string): void;
  /** False in tests that do not want real watchers. */
  watch?: boolean;
}

export class ProjectFileLoader {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<(projectId: string | null) => void>();

  constructor(private readonly o: ProjectFileOptions) {}

  /** Called after a project file changed on disk or was written, or with null when the user's own defaults changed (every project). */
  subscribe(cb: (projectId: string | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Tells the listeners (the desktop UI) that the resolved settings of a project, or of every project (null), may have changed. */
  notify(projectId: string | null): void {
    for (const cb of this.listeners) {
      try {
        cb(projectId);
      } catch (err) {
        this.o.log?.(`[core] project file listener failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  pathOf(projectId: string): string | null {
    const folder = this.o.folderOf(projectId);
    return folder ? join(folder, PROJECT_FILE_DIR, PROJECT_FILE_NAME) : null;
  }

  /** The parsed file of a project, undefined when there is none or it is invalid. */
  settings(projectId: string | null | undefined): ProjectFile | undefined {
    if (!projectId) return undefined;
    const e = this.load(projectId);
    return e?.parsed.status === "ok" ? e.parsed.file : undefined;
  }

  /** The user's checks of a project with the project file applied (what the checks run). */
  checks(projectId: string, base: CheckDef[]): CheckDef[] {
    return applyProjectChecks(base, this.settings(projectId));
  }

  state(projectId: string): ProjectFileState {
    const path = this.pathOf(projectId);
    const e = this.load(projectId);
    const { checks, defaults } = this.o.userChecks(projectId);
    const file = e?.parsed.status === "ok" ? e.parsed.file : undefined;
    return {
      status: !path ? "no_folder" : (e?.parsed.status ?? "none"),
      path,
      ...(file ? { file } : {}),
      errors: e?.parsed.errors ?? [],
      warnings: e?.parsed.warnings ?? [],
      resolved: resolveProjectSettings(file, this.o.user(), checks, defaults),
    };
  }

  /** Writes the file for the person who asked; without a `people` block the file's own stays (RL07). A file that exists but does not parse is replaced only with `replaceInvalid`. */
  write(projectId: string, input: ProjectFileInput, replaceInvalid = false): ProjectFileState {
    const path = this.pathOf(projectId);
    const folder = this.o.folderOf(projectId);
    if (!path || !folder) throw new ProjectFileError("bad_request", "This project has no folder. Choose a folder first.");
    if (!existsSync(folder)) throw new ProjectFileError("bad_request", "The project folder does not exist on this PC.");
    if (this.load(projectId)?.parsed.status === "error" && !replaceInvalid) {
      throw new ProjectFileError("bad_request", "The project file exists but has errors. Confirm to replace it.");
    }
    let text: string;
    try {
      const people = input.people ?? this.settings(projectId)?.people;
      text = serializeProjectFile({ ...input, ...(people ? { people } : {}) });
    } catch (err) {
      throw new ProjectFileError("bad_request", err instanceof Error ? err.message : String(err));
    }
    try {
      mkdirSync(join(folder, PROJECT_FILE_DIR), { recursive: true });
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, text);
      renameSync(tmp, path);
    } catch (err) {
      throw new ProjectFileError("bad_request", `Could not write the project file: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.entries.get(projectId)?.watcher?.close();
    this.entries.delete(projectId);
    this.notify(projectId);
    return this.state(projectId);
  }

  close(): void {
    for (const e of this.entries.values()) e.watcher?.close();
    this.entries.clear();
  }

  private stampOf(path: string): string {
    try {
      const s = statSync(path);
      return `${s.size}:${s.mtimeMs}`;
    } catch {
      return "none";
    }
  }

  private load(projectId: string): Entry | undefined {
    const folder = this.o.folderOf(projectId);
    const path = this.pathOf(projectId);
    if (!folder || !path) {
      this.entries.get(projectId)?.watcher?.close();
      this.entries.delete(projectId);
      return undefined;
    }
    const have = this.entries.get(projectId);
    const stamp = this.stampOf(path);
    if (have && have.folder === folder && have.stamp === stamp) return have;
    have?.watcher?.close();
    const entry: Entry = { folder, stamp, parsed: this.read(path, stamp) };
    if (this.o.watch !== false) entry.watcher = this.watch(projectId, folder);
    this.entries.set(projectId, entry);
    return entry;
  }

  private read(path: string, stamp: string): Entry["parsed"] {
    if (stamp === "none") return { status: "none", errors: [], warnings: [] };
    try {
      if (statSync(path).size > PROJECT_FILE_MAX_BYTES) return { status: "error", errors: [`The file is larger than ${PROJECT_FILE_MAX_BYTES / 1024} KB.`], warnings: [] };
      const r = parseProjectFile(readFileSync(path, "utf8"));
      if (!r.ok) {
        this.o.log?.(`[core] ${path} not loaded: ${r.errors[0]}`);
        return { status: "error", errors: r.errors, warnings: [] };
      }
      return { status: "ok", file: r.file, errors: [], warnings: r.warnings };
    } catch (err) {
      return { status: "error", errors: [`Could not read the file: ${err instanceof Error ? err.message : String(err)}`], warnings: [] };
    }
  }

  /** Watches `.t3lab` when it exists, else the project folder (to notice `.t3lab` appear), for a change of `project.json`. */
  private watch(projectId: string, folder: string): FSWatcher | undefined {
    const dir = join(folder, PROJECT_FILE_DIR);
    const inside = existsSync(dir);
    try {
      const w = watch(inside ? dir : folder, { persistent: false }, (_ev, name) => {
        if (name && name !== (inside ? PROJECT_FILE_NAME : PROJECT_FILE_DIR)) return;
        const e = this.entries.get(projectId);
        e?.watcher?.close();
        this.entries.delete(projectId);
        this.notify(projectId);
        try {
          this.o.onChange?.(projectId);
        } catch (err) {
          this.o.log?.(`[core] project file change handler failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      });
      w.on("error", () => w.close());
      return w;
    } catch {
      // No watcher on this folder (network share, no permission): the size/mtime check still notices a change.
      return undefined;
    }
  }
}
