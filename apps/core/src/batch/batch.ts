/**
 * Batch runs over closed Revit files (docs/architecture.md 6.7, 5.8).
 *
 * The user picks a folder or a list of .rvt files and a task, and presses Start. The Core
 * then asks the add-in, one file at a time and always through its ExternalEvent queue, to
 * open the file in the background, run the task and close it again:
 *
 * - check: a named list of read-only checks (counts, warnings, sheets, views, levels,
 *   naming) through the add-in's read methods, collected into one report row per file;
 *   the file is closed without saving. Workshared files are opened detached, worksets kept.
 * - write: rules (set a parameter by category, rename sheets / views) turned into
 *   operations from each file's own elements, then a dry run (changes.preview) whose rows
 *   the user reviews. Apply opens each file again, applies its rows as one transaction
 *   group and saves a copy into a folder (default) or the file in place.
 *
 * Workshared files (the owner's decision of 2026-11-27, the safe way only): they open DETACHED
 * with worksets kept, for the dry run and again for Apply, and Apply saves them as a NEW central
 * model in the copy folder (SaveAs with WorksharingSaveAsOptions.SaveAsCentral). The original
 * central model is never written to or synchronised with, and "Save in place" stays refused for them.
 *
 * Revit dialogs while a file opens, runs or saves are answered by the add-in (BatchDialogs.cs) with
 * the safe answer; batch.dialogs hands the log over and it goes into the file's report. A dialog the
 * add-in had to cancel (an unknown one, or an error that would delete elements) fails that file.
 *
 * Rules: a batch never starts without the user's click (batch.start is a user-only RPC; an
 * agent can only propose one), never writes to an original workshared model, refuses a file from an
 * older Revit (it would upgrade) unless the user allowed it (for read-only checks too), and then
 * writes only a saved copy. A file that fails or times out never stops the others. Reports are
 * JSON and CSV in data/batches.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import {
  BATCH_CHECK_LABELS,
  type BatchDialog,
  BatchOptionsSchema,
  batchCsv,
  type BatchCheckId,
  type BatchCheckValue,
  type BatchFile,
  type BatchFileInfo,
  type BatchOptions,
  type BatchRow,
  type BatchRule,
  type BatchRun,
  type BatchSave,
  type BatchTask,
  type RevitOperation,
  type RevitRawValue,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import { HostError, type HostBridge } from "../bridge/hostBridge.js";

export class BatchError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

/** Most operations one rule list may make in one file. */
export const MAX_BATCH_OPS = 5000;
/** Page size for listings of a file. */
const PAGE = 500;

const now = () => new Date().toISOString();
const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));
const isRvt = (p: string) => extname(p).toLowerCase() === ".rvt";
/** Revit's backups: A.0001.rvt, A.0002.rvt… */
const isBackup = (p: string) => /\.\d{4}\.rvt$/i.test(p);

export interface BatchServiceOptions {
  /** Folder for the reports; null keeps them in memory (tests). */
  dir: string | null;
  revit?: HostBridge;
}

type Row = Record<string, unknown>;
/** A request to the add-in for one file. It refuses once the file has timed out, so a late answer cannot run on. */
type Call = <T>(method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<T>;
/** The background document of the file being worked on, and whether the file was given up (time-out). */
interface Handle {
  id?: string;
  dead?: boolean;
}
type Page<T = Row> = { total?: number; items: T[] };

interface PreviewRow {
  index: number;
  ok: boolean;
  elementId: number;
  category?: string | null;
  elementName?: string | null;
  parameter?: string;
  before?: string | null;
  after?: string | null;
  beforeRaw?: RevitRawValue;
  warnings?: string[];
  error?: string;
}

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
    const windows = (this.o.revit?.sessions() ?? []).filter((x) => x.app === "Revit").map((x) => ({ id: x.id, version: x.version, ...(x.document ? { document: x.document.title } : {}) }));
    return { folder, files: out, windows };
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
  start(input: { id?: string; title?: string; folder?: string; files?: string[]; task?: BatchTask; options?: Partial<BatchOptions>; session?: string }): BatchRun {
    let b: BatchRun;
    if (input.id) {
      b = this.run(input.id);
      if (b.state !== "proposed") throw new BatchError("bad_request", `This batch was already started (${b.state}).`);
      if (input.task) b.task = input.task;
      if (input.files?.length) b.files = this.fileList(input.files);
      if (input.options) b.options = BatchOptionsSchema.parse({ ...b.options, ...input.options });
      if (input.title) b.title = input.title;
    } else {
      if (!input.task) throw new BatchError("bad_request", "Choose a task.");
      b = this.build({ ...input, task: input.task, proposedBy: "You" });
      this.runs.set(b.id, b);
    }
    if (!b.files.length) throw new BatchError("bad_request", "No .rvt files to run on.");
    if (this.busy()) throw new BatchError("bad_request", "Another batch is running. Wait for it to end or cancel it first.");
    const session = this.session(input.session);
    b.session = session.id;
    b.revitVersion = session.version;
    b.state = "running";
    b.startedAt = now();
    delete b.message;
    for (const f of b.files) f.status = "waiting";
    this.changed(b);
    const ac = new AbortController();
    this.cancels.set(b.id, ac);
    this.jobs.set(b.id, this.runAll(b, ac.signal).finally(() => this.cancels.delete(b.id)));
    return structuredClone(b);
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
  apply(id: string, save: BatchSave): BatchRun {
    const b = this.run(id);
    if (b.state !== "review") throw new BatchError("bad_request", b.task.kind === "check" ? "A check batch has nothing to apply." : `This batch is ${b.state}, not waiting for review.`);
    if (this.busy()) throw new BatchError("bad_request", "Another batch is running. Wait for it to end or cancel it first.");
    if (save.mode === "copy") {
      if (!isAbsolute(save.folder)) throw new BatchError("bad_request", "Give the full path of the folder for the copies.");
      const target = resolve(save.folder);
      if (b.files.some((f) => !f.excluded && resolve(dirname(f.path)).toLowerCase() === target.toLowerCase())) {
        throw new BatchError("bad_request", "Save the copies to another folder than the files' own folder, or choose Save in place.");
      }
    }
    const session = this.session(b.session);
    b.session = session.id;
    b.save = save;
    b.state = "applying";
    delete b.message;
    this.changed(b);
    const ac = new AbortController();
    this.cancels.set(b.id, ac);
    this.jobs.set(b.id, this.applyAll(b, save, ac.signal).finally(() => this.cancels.delete(b.id)));
    return structuredClone(b);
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

  /* ---- the run ---- */

  private async runAll(b: BatchRun, signal: AbortSignal): Promise<void> {
    for (let i = 0; i < b.files.length; i++) {
      const f = b.files[i]!;
      if (signal.aborted) {
        for (const x of b.files.slice(i)) x.status = "cancelled";
        break;
      }
      b.current = i;
      f.status = "running";
      delete f.message;
      this.changed(b);
      const t0 = Date.now();
      const handle: Handle = {};
      try {
        await this.withTimeout(this.runFile(b, f, handle), b.options.fileTimeoutSec * 1000, f, handle);
      } catch (err) {
        f.status = err instanceof Refused ? "refused" : "failed";
        f.message = msg(err);
      } finally {
        if (handle.id) await this.close(b, handle.id).catch(() => {});
      }
      await this.afterFile(b, f);
      f.durationMs = Date.now() - t0;
      this.changed(b);
    }
    // Whatever the add-in still has open in the background (a file that opened after a time-out) is closed.
    await this.req(b, "batch.closeAll", {}).catch(() => {});
    delete b.current;
    b.endedAt = now();
    const staged = b.files.some((f) => f.status === "done" && f.rows?.length);
    b.state = signal.aborted ? (staged ? "review" : "cancelled") : b.task.kind === "write" && staged ? "review" : "done";
    if (signal.aborted) b.message = "Cancelled. Files not reached were not opened.";
    this.changed(b);
  }

  private async runFile(b: BatchRun, f: BatchFile, handle: Handle): Promise<void> {
    const call = this.caller(b, handle);
    const info = await call<BatchFileInfo>("batch.inspect", { path: f.path });
    f.info = info;
    const write = b.task.kind === "write";
    this.policy(b, f, info, write);
    const opened = await this.open(b, handle, {
      path: f.path,
      // A workshared file always opens detached, keeping worksets, so the central model is never touched.
      detach: info.workshared,
      forWrite: write,
      allowUpgrade: b.options.allowUpgrade,
      notAfter: Date.now() + b.options.fileTimeoutSec * 1000,
    });
    f.detached = info.workshared;
    f.upgraded = !info.currentVersion;
    await this.dialogs(b, f);
    if (b.task.kind === "check") await this.check(b, f, opened.handle, call);
    else await this.stage(b, f, opened.handle, b.task.rules, call);
    await this.dialogs(b, f);
    await call("batch.close", { handle: opened.handle, save: "none" });
    delete handle.id;
    f.status = "done";
  }

  /** batch.open; a file that opens only after its time-out is closed again at once. */
  private async open(b: BatchRun, handle: Handle, params: Record<string, unknown>): Promise<{ handle: string; title?: string }> {
    const opened = await this.req<{ handle: string; title?: string }>(b, "batch.open", params, b.options.fileTimeoutSec * 1000);
    if (handle.dead) {
      await this.close(b, opened.handle).catch(() => {});
      throw new Error("timed out");
    }
    handle.id = opened.handle;
    return opened;
  }

  private caller(b: BatchRun, handle: Handle): Call {
    return <T>(method: string, params: Record<string, unknown>, timeoutMs?: number) => {
      if (handle.dead) return Promise.reject(new Error("timed out"));
      return this.req<T>(b, method, params, timeoutMs);
    };
  }

  /**
   * What may be opened: never a newer file; an older one only when allowed (read-only checks too:
   * opening upgrades it in memory). A workshared file opens detached; its writes go to a new central copy.
   */
  private policy(b: BatchRun, _f: BatchFile, info: BatchFileInfo, _write: boolean): void {
    if (info.laterVersion) throw new Refused(`Saved in Revit ${info.format ?? "?"}, which is newer than this Revit (${b.revitVersion}). It cannot be opened here.`);
    if (!info.currentVersion && !b.options.allowUpgrade) {
      throw new Refused(`Saved in Revit ${info.format ?? "an older version"}. Opening it in Revit ${b.revitVersion} upgrades it, so it was not opened. Tick "Allow upgrade (saved copy only)" to include it.`);
    }
  }

  /**
   * Takes the add-in's dialog log for this file (batch.dialogs) into the report. A dialog the add-in
   * cancelled fails the file: it throws, so nothing after it runs or is saved. An add-in without
   * batch.dialogs (older) reports nothing.
   */
  private async dialogs(b: BatchRun, f: BatchFile): Promise<void> {
    const r = await this.req<{ dialogs?: BatchDialog[] }>(b, "batch.dialogs", { path: f.path }).catch(() => ({ dialogs: [] as BatchDialog[] }));
    const got = r.dialogs ?? [];
    if (got.length) (f.dialogs ??= []).push(...got);
    const bad = got.find((d) => d.outcome === "cancelled");
    if (bad) throw new DialogCancelled(bad);
  }

  /** After a file: the rest of its dialog log; a cancelled dialog turns the file into a failure with its id and text. */
  private async afterFile(b: BatchRun, f: BatchFile): Promise<void> {
    try {
      await this.dialogs(b, f);
    } catch {
      // handled below from the whole log
    }
    const bad = f.dialogs?.find((d) => d.outcome === "cancelled");
    if (!bad || f.status === "refused" || f.status === "applied" || f.status === "skipped") return;
    f.status = "failed";
    f.message = new DialogCancelled(bad).message;
  }

  private async check(b: BatchRun, f: BatchFile, doc: string, call: Call): Promise<void> {
    const task = b.task as Extract<BatchTask, { kind: "check" }>;
    const values: BatchCheckValue[] = [];
    const details: NonNullable<BatchFile["details"]> = [];
    const v = (check: BatchCheckId, metric: string, value: string | number) => values.push({ check, metric, value });
    const sheets = () => this.all(call, "sheets.list", doc);
    const views = () => this.all(call, "views.list", doc);
    for (const c of task.checks) {
      switch (c) {
        case "counts": {
          const r = await call<Page>("categories.list", { document: doc });
          v(c, "elements", r.items.reduce((n, x) => n + Number(x.count ?? 0), 0));
          v(c, "categories", r.items.length);
          for (const x of r.items) details.push({ check: c, item: String(x.name), value: String(x.count) });
          break;
        }
        case "warnings": {
          const r = await call<Page & { total?: number }>("warnings.list", { document: doc });
          v(c, "warnings", r.total ?? r.items.reduce((n, x) => n + Number(x.count ?? 1), 0));
          for (const x of r.items) details.push({ check: c, item: String(x.text), value: String(x.count) });
          break;
        }
        case "sheets": {
          const items = await sheets();
          v(c, "sheets", items.length);
          for (const x of items) details.push({ check: c, item: String(x.number), value: String(x.name ?? "") });
          break;
        }
        case "views": {
          v(c, "views", (await views()).length);
          break;
        }
        case "levels": {
          const r = await call<Page>("levels.list", { document: doc });
          v(c, "levels", r.items.length);
          for (const x of r.items) details.push({ check: c, item: String(x.name), value: `${String(x.elevationMm)} mm` });
          break;
        }
        case "naming": {
          const n = task.naming ?? {};
          if (!n.sheetNumber && !n.viewName) {
            v(c, "skipped", "no pattern given");
            break;
          }
          if (n.sheetNumber) {
            const re = regex(n.sheetNumber);
            const bad = (await sheets()).filter((x) => !re.test(String(x.number ?? "")));
            v(c, "sheet numbers not matching", bad.length);
            for (const x of bad) details.push({ check: c, item: `sheet ${String(x.number)}`, value: String(x.name ?? "") });
          }
          if (n.viewName) {
            const re = regex(n.viewName);
            const bad = (await views()).filter((x) => !re.test(String(x.name ?? "")));
            v(c, "view names not matching", bad.length);
            for (const x of bad) details.push({ check: c, item: `view ${String(x.name)}`, value: String(x.viewType ?? "") });
          }
          break;
        }
      }
    }
    f.values = values;
    f.details = details;
  }

  /** Turns the rules into operations from this file's elements, then a dry run. */
  private async stage(b: BatchRun, f: BatchFile, doc: string, rules: BatchRule[], call: Call): Promise<void> {
    const ops: RevitOperation[] = [];
    for (const rule of rules) {
      if (rule.kind === "setParameter") {
        const params = rule.where ? [rule.where.parameter] : [];
        for (const e of await this.all(call, "elements.query", doc, { category: rule.category, level: null, parameters: params })) {
          const p = (e.params ?? {}) as Row;
          if (rule.where && String(p[rule.where.parameter] ?? "") !== rule.where.equals) continue;
          ops.push({ kind: "setParameter", elementId: Number(e.id), parameter: rule.parameter, value: rule.value });
        }
      } else {
        const re = regex(rule.find, "g");
        const items = await this.all(call, rule.what === "sheets" ? "sheets.list" : "views.list", doc);
        if (rule.what === "views" && rule.field === "number") throw new Error("Views have no number. Rename view names, or sheet numbers.");
        for (const x of items) {
          const old = String((rule.field === "number" ? x.number : x.name) ?? "");
          const next = old.replace(re, rule.replace);
          if (next !== old) ops.push({ kind: "rename", elementId: Number(x.id), field: rule.field, value: next });
        }
      }
      if (ops.length > MAX_BATCH_OPS) throw new Error(`The rules make more than ${MAX_BATCH_OPS} changes in this file. Narrow them down.`);
    }
    f.rows = [];
    f.refusedRows = [];
    if (!ops.length) {
      f.message = "Nothing to change in this file.";
      return;
    }
    const r = await call<{ rows: PreviewRow[] }>("changes.preview", { ops, document: doc }, b.options.fileTimeoutSec * 1000);
    for (const x of r.rows) {
      const op = ops[x.index];
      if (!op) continue;
      if (!x.ok) {
        f.refusedRows.push({ elementId: x.elementId, parameter: x.parameter ?? (op.kind === "setParameter" ? op.parameter : op.field === "number" ? "Sheet Number" : "Name"), reason: x.error ?? "refused" });
        continue;
      }
      f.rows.push({
        op, elementId: x.elementId, category: x.category ?? null, elementName: x.elementName ?? null,
        parameter: x.parameter ?? "", before: x.before ?? null, after: x.after ?? null, beforeRaw: x.beforeRaw ?? null, warnings: x.warnings ?? [], status: "pending",
      });
    }
    if (!f.rows.length) f.message = "The dry run refused every change in this file.";
  }

  private async applyAll(b: BatchRun, save: BatchSave, signal: AbortSignal): Promise<void> {
    for (let i = 0; i < b.files.length; i++) {
      const f = b.files[i]!;
      const rows = (f.rows ?? []).filter((r) => r.status === "pending");
      if (f.status !== "done" || !rows.length) continue;
      if (signal.aborted) {
        f.status = "skipped";
        f.message = "Cancelled before this file was applied.";
        continue;
      }
      if (f.excluded) {
        f.status = "skipped";
        f.message = "Left out by you.";
        continue;
      }
      b.current = i;
      f.status = "running";
      this.changed(b);
      const t0 = Date.now();
      const handle: Handle = {};
      try {
        await this.withTimeout(this.applyFile(b, f, rows, save, handle), b.options.fileTimeoutSec * 1000, f, handle);
      } catch (err) {
        f.status = err instanceof Refused ? "refused" : "failed";
        f.message = msg(err);
      } finally {
        if (handle.id) await this.close(b, handle.id).catch(() => {});
      }
      await this.afterFile(b, f);
      f.durationMs = Date.now() - t0;
      this.changed(b);
    }
    await this.req(b, "batch.closeAll", {}).catch(() => {});
    delete b.current;
    b.endedAt = now();
    b.state = "applied";
    if (signal.aborted) b.message = "Cancelled. Files not reached were not changed.";
    this.changed(b);
  }

  private async applyFile(b: BatchRun, f: BatchFile, rows: BatchRow[], save: BatchSave, handle: Handle): Promise<void> {
    const call = this.caller(b, handle);
    if (save.mode === "inPlace" && f.upgraded) throw new Refused("This file was upgraded when it opened. Saving it in place would upgrade the original, so it was not changed. Save a copy instead.");
    if (save.mode === "inPlace" && f.info?.workshared) throw new Refused(`${f.info.central ? "Central model" : "Workshared model"}: a batch never saves a workshared model in place. Save a copy instead: it becomes a new central model and the original central is not touched.`);
    const copyTo = save.mode === "copy" ? join(save.folder, basename(f.path)) : undefined;
    if (copyTo && existsSync(copyTo)) throw new Refused(`${copyTo} already exists. Nothing was overwritten.`);
    // The file may have changed since the dry run: check again what it is.
    const info = await call<BatchFileInfo>("batch.inspect", { path: f.path });
    this.policy(b, f, info, true);
    if (save.mode === "inPlace" && info.workshared) throw new Refused("This file is now workshared: a batch never saves a workshared model in place. Save a copy instead.");
    const opened = await this.open(b, handle, { path: f.path, detach: info.workshared, forWrite: true, allowUpgrade: b.options.allowUpgrade, notAfter: Date.now() + b.options.fileTimeoutSec * 1000 });
    f.detached = info.workshared;
    await this.dialogs(b, f);
    const label = `T3Lab batch: ${rows.length} ${rows.length === 1 ? "change" : "changes"}`;
    const answer = await call<{ rows: { index: number; status: "applied" | "conflict" | "failed"; after?: string | null; message?: string; warnings?: string[] }[]; applied: number }>(
      "changes.apply",
      { document: opened.handle, label, notAfter: Date.now() + b.options.fileTimeoutSec * 1000, ops: rows.map((r) => ({ ...r.op, expected: r.beforeRaw })) },
      b.options.fileTimeoutSec * 1000,
    );
    rows.forEach((r, i) => {
      const a = answer.rows.find((x) => x.index === i);
      if (!a) {
        r.status = "failed";
        r.message = "Revit did not report this row.";
        return;
      }
      r.status = a.status;
      if (a.after !== undefined) r.after = a.after;
      if (a.warnings?.length) r.warnings = a.warnings;
      if (a.message) r.message = a.message;
    });
    const applied = rows.filter((r) => r.status === "applied").length;
    // A dialog cancelled while applying (an error that would delete elements, an unknown one) fails the file before it is saved.
    await this.dialogs(b, f);
    if (!applied) {
      await call("batch.close", { handle: opened.handle, save: "none" });
      delete handle.id;
      f.status = "failed";
      f.message = "No row could be applied, so the file was not saved.";
      return;
    }
    // A workshared file (open detached) is saved as a new central model in the copy folder, never back to its central.
    const asCentral = info.workshared;
    const closed = await call<{ savedTo?: string; savedAs?: BatchFile["savedAs"] }>(
      "batch.close",
      { handle: opened.handle, save: save.mode === "copy" ? "copy" : "inPlace", ...(copyTo ? { path: copyTo } : {}), ...(asCentral ? { asCentral: true } : {}) },
      b.options.fileTimeoutSec * 1000,
    );
    delete handle.id;
    f.status = "applied";
    f.savedTo = closed.savedTo ?? copyTo ?? f.path;
    f.savedAs = asCentral ? "newCentral" : save.mode === "copy" ? "copy" : "inPlace";
    f.message = asCentral
      ? `${applied} of ${rows.length} applied, saved as a new central model ${f.savedTo}. The original central model was not touched.`
      : `${applied} of ${rows.length} applied, saved ${save.mode === "copy" ? `as ${f.savedTo}` : "in place"}.`;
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

  private session(id?: string) {
    if (!this.o.revit) throw new BatchError("bad_request", "The Revit bridge is not running.");
    try {
      return this.o.revit.pick("Revit", id);
    } catch (err) {
      throw new BatchError("bad_request", msg(err));
    }
  }

  private busy(): boolean {
    return [...this.runs.values()].some((r) => r.state === "running" || r.state === "applying");
  }

  private req<T>(b: BatchRun, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    if (!this.o.revit) return Promise.reject(new Error("The Revit bridge is not running."));
    return this.o.revit.request<T>("Revit", method, params, b.session, timeoutMs ? { timeoutMs } : {});
  }

  /** Every row of a paged listing of a background document. */
  private async all(call: Call, method: string, doc: string, params: Record<string, unknown> = {}): Promise<Row[]> {
    const out: Row[] = [];
    for (let offset = 0; offset < 100_000; offset += PAGE) {
      const r = await call<Page>(method, { ...params, document: doc, offset, limit: PAGE });
      out.push(...r.items);
      if (r.total === undefined || out.length >= r.total || r.items.length < PAGE) break;
    }
    return out;
  }

  private close(b: BatchRun, handle: string): Promise<unknown> {
    return this.req(b, "batch.close", { handle, save: "none" });
  }

  private async withTimeout(p: Promise<void>, ms: number, f: BatchFile, handle: Handle): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        handle.dead = true;
        reject(new Error(`${f.name} did not finish within ${Math.round(ms / 1000)} s, so it was skipped. The other files still run.`));
      }, ms);
    });
    p.catch(() => {}); // the work of a file given up may still fail later
    try {
      await Promise.race([p, late]);
    } catch (err) {
      if (err instanceof HostError && err.code === "busy") throw new Error(`${err.message} This file was skipped.`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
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

/** A file the policy did not open (status refused, not failed). */
class Refused extends Error {}

/** A Revit dialog the add-in had to cancel: the file fails, with the dialog's id and text. */
class DialogCancelled extends Error {
  constructor(d: BatchDialog) {
    super(`Revit showed ${d.kind === "failure" ? "the error" : "the dialog"} ${d.id}: "${d.text.slice(0, 300)}". ${d.answer}`);
  }
}

function regex(source: string, flags = ""): RegExp {
  try {
    return new RegExp(source, flags);
  } catch (err) {
    throw new Error(`The pattern ${source} is not a valid regular expression: ${msg(err)}`);
  }
}
