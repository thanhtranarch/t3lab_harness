/**
 * Batch runs over closed Revit files (docs/architecture.md 6.7, 5.8): reports and proposals.
 *
 * Running a batch needed methods of the Revit add-in that used to live in this repo (batch.inspect
 * for the file's Revit version, batch.open with Revit's dialogs answered, changes.preview /
 * changes.apply, save as a new central model). The add-in now comes from its own repository
 * (thanhtranarch/t3lab_mcp, hosts/revit), which has none of them, so Start and Apply are refused with
 * BATCH_UNAVAILABLE. Earlier reports can still be listed, read, exported as CSV and discarded.
 * What the external add-in would need: docs/architecture.md 6.7 ("Not available any more").
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, isAbsolute, join } from "node:path";
import { BATCH_CHECK_LABELS, BatchOptionsSchema, batchCsv, type BatchFile, type BatchOptions, type BatchRun, type BatchSave, type BatchTask } from "@t3lab/protocol";
import { ulid } from "ulid";

export class BatchError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

/** Most operations one rule list may make in one file. */
export const MAX_BATCH_OPS = 5000;

const now = () => new Date().toISOString();
const isRvt = (p: string) => extname(p).toLowerCase() === ".rvt";
/** Revit's backups: A.0001.rvt, A.0002.rvt… */
const isBackup = (p: string) => /\.\d{4}\.rvt$/i.test(p);

export interface BatchServiceOptions {
  /** Folder for the reports; null keeps them in memory (tests). */
  dir: string | null;
}

/** Why Start and Apply are refused (the external Revit add-in has no batch methods). */
export const BATCH_UNAVAILABLE =
  "Batch runs over closed Revit files are not available with the T3Lab Revit MCP add-in: it has no way yet to check a file's Revit version before opening it, answer Revit's dialogs while a file opens in the background, or dry-run and apply changes. Nothing was opened. Open the model in Revit and ask the assistant instead (the revit tools work on any open model).";

export class BatchService {
  private readonly runs = new Map<string, BatchRun>();
  private readonly cancels = new Map<string, AbortController>();
  private readonly jobs = new Map<string, Promise<void>>();
  readonly listeners = new Set<(b: BatchRun) => void>();

  constructor(private readonly o: BatchServiceOptions) {
    if (!o.dir || !existsSync(o.dir)) return;
    for (const f of readdirSync(o.dir)) {
      if (!f.endsWith(".json")) continue;
      try {
        const b = JSON.parse(readFileSync(join(o.dir, f), "utf8")) as BatchRun;
        if (!b?.id) continue;
        // A run the Core did not finish (it stopped or crashed) is not resumed.
        if (b.state === "running" || b.state === "applying") {
          b.state = "cancelled";
          b.message = "T3Lab Harness stopped during this run.";
          for (const x of b.files) if (x.status === "running" || x.status === "waiting") x.status = "cancelled";
          delete b.current;
        }
        this.runs.set(b.id, b);
      } catch {
        // a broken report is skipped
      }
    }
  }

  list(): BatchRun[] {
    return [...this.runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((b) => structuredClone(b));
  }

  get(id: string): BatchRun {
    return structuredClone(this.run(id));
  }

  /** Waits until the batch's current job (run or apply) ends. For tests and shutdown. */
  async idle(id: string): Promise<BatchRun> {
    await this.jobs.get(id);
    return this.get(id);
  }

  /** .rvt files of a folder, without Revit backups. Reads the folder only. */
  scan(folder: string, recursive = false): { folder: string; files: { path: string; name: string; size: number }[]; windows: { id: string; version: string; document?: string }[] } {
    if (!isAbsolute(folder)) throw new BatchError("bad_request", "Give the full path of the folder.");
    let st;
    try {
      st = statSync(folder);
    } catch {
      throw new BatchError("bad_request", `No folder at ${folder}`);
    }
    if (!st.isDirectory()) throw new BatchError("bad_request", `${folder} is not a folder`);
    const out: { path: string; name: string; size: number }[] = [];
    const walk = (dir: string, depth: number) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (recursive && depth < 6 && !e.name.startsWith(".") && !/_backup$/i.test(e.name)) walk(p, depth + 1);
        } else if (e.isFile() && isRvt(p) && !isBackup(p)) {
          out.push({ path: p, name: e.name, size: statSync(p).size });
        }
      }
    };
    walk(folder, 0);
    out.sort((a, b) => a.path.localeCompare(b.path));
    return { folder, files: out, windows: [] };
  }

  /** An agent's proposal: stored as "proposed"; nothing runs until the user starts it. */
  propose(input: { title?: string; folder?: string; files?: string[]; task: BatchTask; conversationId?: string; proposedBy: string; options?: Partial<BatchOptions> }): BatchRun {
    const b = this.build(input);
    b.state = "proposed";
    this.runs.set(b.id, b);
    this.changed(b);
    return structuredClone(b);
  }

  /**
   * Starts a batch on the user's click: a proposed one, or a new one. Returns at once; the
   * files are worked on in the background and every change is pushed to the listeners.
   */
  start(_input: { id?: string; title?: string; folder?: string; files?: string[]; task?: BatchTask; options?: Partial<BatchOptions>; session?: string }): BatchRun {
    throw new BatchError("bad_request", BATCH_UNAVAILABLE);
  }

  cancel(id: string): BatchRun {
    const b = this.run(id);
    if (b.state !== "running" && b.state !== "applying") throw new BatchError("bad_request", "This batch is not running.");
    this.cancels.get(id)?.abort();
    b.message = "Cancelling after the current file…";
    this.changed(b);
    return structuredClone(b);
  }

  exclude(id: string, path: string, excluded: boolean): BatchRun {
    const b = this.run(id);
    if (b.state !== "review") throw new BatchError("bad_request", "Only a write batch in review can leave files out.");
    const f = b.files.find((x) => x.path === path);
    if (!f) throw new BatchError("not_found", "File not in this batch");
    f.excluded = excluded;
    this.changed(b);
    return structuredClone(b);
  }

  discard(id: string): BatchRun {
    const b = this.run(id);
    if (b.state === "proposed") {
      b.state = "cancelled";
      b.message = "Not started.";
    } else if (b.state === "review") {
      b.state = "done";
      b.message = "The staged changes were discarded. No file was changed.";
      for (const f of b.files) for (const r of f.rows ?? []) if (r.status === "pending") r.status = "failed", (r.message = "Discarded");
    } else {
      throw new BatchError("bad_request", `A ${b.state} batch cannot be discarded.`);
    }
    b.endedAt ??= now();
    this.changed(b);
    return structuredClone(b);
  }

  /**
   * Applies a reviewed write batch, one file at a time: open it again, apply its rows as
   * one transaction group (a row whose value changed since the dry run is skipped), then
   * save a copy into the folder or save in place, and close.
   */
  apply(id: string, _save: BatchSave): BatchRun {
    const b = this.run(id);
    if (b.state !== "review") throw new BatchError("bad_request", b.task.kind === "check" ? "A check batch has nothing to apply." : `This batch is ${b.state}, not waiting for review.`);
    throw new BatchError("bad_request", BATCH_UNAVAILABLE);
  }

  /** The report as CSV; also written next to the JSON in the data folder. */
  csv(id: string): { csv: string; file?: string } {
    const b = this.run(id);
    const csv = batchCsv(b);
    if (!this.o.dir) return { csv };
    mkdirSync(this.o.dir, { recursive: true });
    const file = join(this.o.dir, `${b.id}.csv`);
    writeFileSync(file, csv, "utf8");
    return { csv, file };
  }

  /* ---- helpers ---- */

  private build(input: { title?: string; folder?: string; files?: string[]; task: BatchTask; conversationId?: string; proposedBy: string; options?: Partial<BatchOptions> }): BatchRun {
    const paths = input.files?.length ? input.files : input.folder ? this.scan(input.folder).files.map((f) => f.path) : [];
    if (!paths.length) throw new BatchError("bad_request", input.folder ? `No .rvt files in ${input.folder}` : "Give a folder or a list of .rvt files.");
    const files = this.fileList(paths);
    const what = input.task.kind === "check" ? input.task.checks.map((c) => BATCH_CHECK_LABELS[c]).join(", ") : `${input.task.rules.length} write ${input.task.rules.length === 1 ? "rule" : "rules"}`;
    return {
      id: `batch_${ulid()}`,
      title: input.title ?? `${what} on ${files.length} ${files.length === 1 ? "file" : "files"}`,
      state: "proposed",
      task: input.task,
      options: BatchOptionsSchema.parse(input.options ?? {}),
      ...(input.folder ? { folder: input.folder } : {}),
      files,
      proposedBy: input.proposedBy,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      createdAt: now(),
    };
  }

  private fileList(paths: string[]): BatchFile[] {
    const seen = new Set<string>();
    const out: BatchFile[] = [];
    for (const p of paths) {
      if (!isAbsolute(p)) throw new BatchError("bad_request", `Give full paths: ${p}`);
      if (!isRvt(p)) throw new BatchError("bad_request", `Not a Revit project file (.rvt): ${p}`);
      const key = p.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ path: p, name: basename(p.split("\\").join("/")), status: "waiting" });
    }
    return out;
  }

  private run(id: string): BatchRun {
    const b = this.runs.get(id);
    if (!b) throw new BatchError("not_found", "Batch not found");
    return b;
  }

  private changed(b: BatchRun): void {
    b.rev = (b.rev ?? 0) + 1;
    if (this.o.dir) {
      mkdirSync(this.o.dir, { recursive: true });
      writeFileSync(join(this.o.dir, `${b.id}.json`), JSON.stringify(b, null, 1));
    }
    const copy = structuredClone(b);
    for (const l of this.listeners) l(copy);
  }
}
