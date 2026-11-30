/**
 * Change sets (docs/architecture.md 5.8). A conversation has at most one open file set,
 * and at most one open Revit set per Revit document (keyed by path, or by title and window
 * for a document that was never saved; see changeSetKey). Each Revit set has its own Apply,
 * which is one item in that document's Undo list.
 *
 * - Our Files tools stage writes: the text goes to the overlay in
 *   data/changesets/<conversationId>/<setId>/files/, never to the project folder,
 *   until the user presses Apply. Apply checks that the file did not change meanwhile.
 * - External agents write through ACP at once (after approval). Before the write we keep
 *   a snapshot of the old text (or "did not exist"), so the user can Undo it.
 * - Revit write tools stage rows from the add-in's dry run (step 9). Apply sends the
 *   operations to the add-in, which runs them in one transaction group (one item in
 *   Revit's Undo list) and skips a row whose value changed since the dry run.
 *
 * Every change publishes changeset.updated / applied / discarded with the whole set
 * (without file text), so the chat and a reload show the state.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
import {
  changeSetKey,
  COPY_FOLDER,
  type CheckDef,
  type CheckResult,
  DEFAULT_CHANGESET_SETTINGS,
  diffStats,
  revitDocumentName,
  lineDiff,
  type Actor,
  type ChangeItemContent,
  type ChangeSet,
  type ChangeSetEventPayload,
  type ChangeSetSettings,
  type ChangeItem,
  type ChangeSetTarget,
  type FileChangeItem,
  type RevitChangeItem,
  type AutocadChangeItem,
  type RevitDocumentRef,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { EventBus } from "../bus/bus.js";
import { HostError, type HostBridge } from "../bridge/hostBridge.js";
import { insideRoot } from "../tools/files.js";
import type { Staging } from "../tools/types.js";
import { errorResult, evaluateRevitChecks, revitQueries, runFileChecks, type ChecksStore, type ElementValues } from "../checks/checks.js";

/** Old text larger than this is not copied, so it cannot be undone (only listed). */
export const MAX_COPY = 2_000_000;
/** Model files are never copied (5.8). */
const MODEL_FILES = new Set([".rvt", ".rfa", ".rte", ".dwg", ".nwd", ".nwc", ".ifc"]);

const USER: Actor = { kind: "user", id: "user", label: "You" };

/** What a file was before a change. */
interface Snapshot {
  exists: boolean;
  size: number | null;
  hash: string | null;
  /** A copy of the old text was kept (for the diff and for Undo). */
  copied: boolean;
}

interface ItemSecrets {
  before: Snapshot;
  afterHash: string;
}

interface Saved {
  set: ChangeSet;
  secrets: Record<string, ItemSecrets>;
}

/** A refused change set action, shown to the user as is. */
export class ChangeSetError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const now = () => new Date().toISOString();
const slash = (p: string) => p.split("\\").join("/");

export interface ChangeSetsOptions {
  /** Folder for sets and overlays; null keeps everything in memory (tests). */
  dir: string | null;
  bus: EventBus;
  /** The project folder of a conversation. */
  rootFor: (conversationId: string) => string | null;
  /** The Revit bridge, for Apply and "Select in Revit" of Revit sets. */
  revit?: HostBridge;
  /** Checks that run after each Apply (checks.json per project). */
  checks?: ChecksStore;
  /** The project of a conversation, for its checks. */
  projectFor?: (conversationId: string) => string | null;
  /** The bridge AutoCAD connects to (the same pipe as Revit); default `revit`. */
  autocad?: HostBridge;
}

/** One row of the add-in's answer to changes.applyToCopy, plus the copy's checks data. */
interface RevitCopyAnswer {
  rows: RevitApplyRow[];
  savedTo: string;
  warningsBefore?: number;
  warningsAfter?: number;
  inspected?: Record<string, ElementValues[] | { error: string }>;
}

/** A row of the add-in's dry run, ready to stage. */
export type RevitRow = Pick<RevitChangeItem, "op" | "elementId" | "category" | "elementName" | "parameter" | "before" | "after" | "beforeRaw" | "warnings"> & Partial<Pick<RevitChangeItem, "uniqueId" | "ifcGuid">>;

/** A row of the AutoCAD plug-in's dry run, ready to stage. */
export type AutocadRow = Pick<AutocadChangeItem, "op" | "target" | "objectType" | "objectName" | "field" | "before" | "after" | "warnings">;

/** One row of the add-in's answer to changes.apply. */
interface RevitApplyRow {
  index: number;
  status: "applied" | "conflict" | "failed";
  after?: string | null;
  message?: string;
  warnings?: string[];
}

export class ChangeSets {
  private readonly sets = new Map<string, Saved>();
  private readonly loaded = new Set<string>();
  /** File text when there is no folder. */
  private readonly blobs = new Map<string, string>();
  private settingsData: ChangeSetSettings = { ...DEFAULT_CHANGESET_SETTINGS };

  constructor(private readonly o: ChangeSetsOptions) {
    if (!o.dir) return;
    try {
      const s = JSON.parse(readFileSync(join(o.dir, "settings.json"), "utf8")) as Partial<ChangeSetSettings>;
      if (typeof s.stageWrites === "boolean") this.settingsData.stageWrites = s.stageWrites;
    } catch {
      // first start
    }
  }

  settings(): ChangeSetSettings {
    return { ...this.settingsData };
  }

  setSettings(s: ChangeSetSettings): ChangeSetSettings {
    this.settingsData = { stageWrites: s.stageWrites };
    if (this.o.dir) {
      mkdirSync(this.o.dir, { recursive: true });
      writeFileSync(join(this.o.dir, "settings.json"), JSON.stringify(this.settingsData, null, 1));
    }
    return this.settings();
  }

  /** Sets of a conversation, newest first. */
  list(conversationId: string): ChangeSet[] {
    this.load(conversationId);
    return [...this.sets.values()].filter((s) => s.set.conversationId === conversationId).map((s) => s.set).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * The open set of a target. For "revit", the one of `document` when given, else the
   * newest open Revit set of the chat.
   */
  open(conversationId: string, target: ChangeSetTarget = "files", document?: RevitDocumentRef): ChangeSet | undefined {
    const key = document ? changeSetKey({ target, document }) : undefined;
    return this.list(conversationId).find((s) => s.state === "open" && s.target === target && (!key || changeSetKey(s) === key));
  }

  /** Every open set of a chat: the file set and one per Revit document. */
  openSets(conversationId: string): ChangeSet[] {
    return this.list(conversationId).filter((s) => s.state === "open");
  }

  get(id: string): ChangeSet {
    return this.saved(id).set;
  }

  /** The overlay for one tool call of a run. */
  staging(conversationId: string, from: Actor, runId?: string): Staging {
    return {
      stage: async (path, text) => {
        const item = await this.stage(conversationId, path, text, from, runId);
        return `Staged ${item.path} (${text.length} characters, ${item.op === "create" ? "new file" : `+${item.added} −${item.removed} lines`}) in this chat's change set. It is not in the project folder yet: the user reviews it and presses Apply or Discard. Reads in this chat already see the staged text.`;
      },
      read: (path) => this.stagedText(conversationId, path),
      paths: () => this.stagedItems(conversationId).map((i) => i.path),
    };
  }

  /** Puts a file write in the conversation's open change set instead of the project folder. */
  async stage(conversationId: string, path: string, text: string, from: Actor, runId?: string): Promise<FileChangeItem> {
    const root = this.root(conversationId);
    const file = insideRoot(root, path);
    const rel = slash(relative(root, file));
    const saved = this.openOrNew(conversationId);
    const set = saved.set;
    let item = set.items.find((i): i is FileChangeItem => i.kind === "file" && i.path === rel && i.mode === "staged" && i.status === "pending");
    if (!item) {
      const id = `chg_${ulid()}`;
      const { snap, text: beforeText } = await this.snapshot(file);
      if (snap.copied) this.put(set, id, "before", beforeText!);
      saved.secrets[id] = { before: snap, afterHash: "" };
      item = { id, kind: "file", path: rel, op: snap.exists ? "replace" : "create", mode: "staged", status: "pending", excluded: false, from, beforeSize: snap.size, afterSize: 0, added: 0, removed: 0, updatedAt: now() };
      set.items.push(item);
    }
    const before = saved.secrets[item.id]!.before.copied ? this.take(set, item.id, "before") : null;
    const stats = diffStats(lineDiff(before, text));
    this.put(set, item.id, "after", text);
    saved.secrets[item.id]!.afterHash = sha(text);
    Object.assign(item, { afterSize: Buffer.byteLength(text), added: stats.added, removed: stats.removed, excluded: false, from, updatedAt: now() });
    this.changed(saved, "changeset.updated", from, runId, [item.id]);
    return { ...item };
  }

  /**
   * An external agent writes a file (approved by the user): snapshot the old text,
   * write, and record the change so the user can Undo it.
   */
  async writeWithUndo(conversationId: string, path: string, text: string, from: Actor, runId?: string): Promise<FileChangeItem> {
    const root = this.root(conversationId);
    const file = insideRoot(root, path);
    const rel = slash(relative(root, file));
    const { snap, text: beforeText } = await this.snapshot(file);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
    const saved = this.openOrNew(conversationId);
    const set = saved.set;
    const id = `chg_${ulid()}`;
    if (snap.copied) this.put(set, id, "before", beforeText!);
    this.put(set, id, "after", text);
    saved.secrets[id] = { before: snap, afterHash: sha(text) };
    const stats = diffStats(lineDiff(snap.copied ? beforeText! : null, text));
    const item: FileChangeItem = {
      id, kind: "file", path: rel, op: snap.exists ? "replace" : "create", mode: "written", status: "applied", excluded: false, from,
      beforeSize: snap.size, afterSize: Buffer.byteLength(text), added: stats.added, removed: stats.removed, updatedAt: now(),
      ...(snap.exists && !snap.copied ? { message: "The old file was too large to keep a copy, so this write cannot be undone." } : {}),
    };
    set.items.push(item);
    this.changed(saved, "changeset.updated", from, runId, [item.id]);
    return { ...item };
  }

  /**
   * Puts rows of a Revit dry run in the chat's open Revit set for that document (a new set
   * when the document has none). A later row for the same element and parameter replaces
   * the earlier one. Sets of other documents are not touched.
   */
  stageRevit(conversationId: string, document: RevitDocumentRef, rows: RevitRow[], from: Actor, runId?: string): RevitChangeItem[] {
    const saved = this.openOrNew(conversationId, "revit", document);
    saved.set.document ??= document;
    const out: RevitChangeItem[] = [];
    for (const row of rows) {
      let item = saved.set.items.find((i): i is RevitChangeItem => i.kind === "revit" && i.status === "pending" && i.elementId === row.elementId && i.parameter === row.parameter);
      if (!item) {
        item = { id: `chg_${ulid()}`, kind: "revit", mode: "staged", status: "pending", excluded: false, from, ...row, updatedAt: now() };
        saved.set.items.push(item);
      } else {
        Object.assign(item, row, { excluded: false, from, updatedAt: now() });
      }
      out.push({ ...item });
    }
    this.changed(saved, "changeset.updated", from, runId, out.map((item) => item.id));
    return out;
  }

  /**
   * Puts rows of an AutoCAD dry run in the chat's open AutoCAD set for that drawing. A later
   * row for the same object and field replaces the earlier one.
   */
  stageAutocad(conversationId: string, drawing: RevitDocumentRef, rows: AutocadRow[], from: Actor, runId?: string): AutocadChangeItem[] {
    const saved = this.openOrNew(conversationId, "autocad", drawing);
    saved.set.document ??= drawing;
    const out: AutocadChangeItem[] = [];
    for (const row of rows) {
      let item = saved.set.items.find((i): i is AutocadChangeItem => i.kind === "autocad" && i.status === "pending" && i.target === row.target && i.field === row.field);
      if (!item) {
        item = { id: `chg_${ulid()}`, kind: "autocad", mode: "staged", status: "pending", excluded: false, from, ...row, updatedAt: now() };
        saved.set.items.push(item);
      } else {
        Object.assign(item, row, { excluded: false, from, updatedAt: now() });
      }
      out.push({ ...item });
    }
    this.changed(saved, "changeset.updated", from, runId, out.map((item) => item.id));
    return out;
  }

  /** Selects the elements of a Revit set (or of some of its rows) in Revit and zooms to them. */
  async select(changeSetId: string, itemIds?: string[]): Promise<{ selected: number; missing: number[] }> {
    const set = this.saved(changeSetId).set;
    if (set.target !== "revit") throw new ChangeSetError("bad_request", "Only Revit change sets can be selected in Revit.");
    const rows = set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && (!itemIds || itemIds.includes(i.id)));
    const where = this.revitSession(set);
    if (!where.active) throw new ChangeSetError("bad_request", `${set.document!.title} is open in Revit but not active. Open ${revitDocumentName(set.document!)} in Revit to see the selection.`);
    try {
      const r = await this.o.revit!.request<{ selected: number; missing?: number[] }>("Revit", "selection.set", { ids: [...new Set(rows.map((i) => i.elementId))], zoom: true, document: where.document }, where.session);
      return { selected: r.selected, missing: r.missing ?? [] };
    } catch (err) {
      throw new ChangeSetError("bad_request", err instanceof Error ? err.message : String(err));
    }
  }

  /** Both sides of one item for the diff. */
  content(changeSetId: string, itemId: string): ChangeItemContent {
    const saved = this.saved(changeSetId);
    const item = this.item(saved, itemId);
    if (item.kind === "revit" || item.kind === "autocad") return { before: item.before, after: item.after };
    const sec = saved.secrets[item.id]!;
    const before = sec.before.copied ? this.take(saved.set, item.id, "before") : null;
    const after = this.take(saved.set, item.id, "after");
    const note = sec.before.exists && !sec.before.copied ? "The old file was too large or not text, so it is not shown." : after === null ? "The new text is no longer kept." : undefined;
    return { before, after, ...(note ? { note } : {}) };
  }

  exclude(changeSetId: string, itemId: string, excluded: boolean): ChangeSet {
    const saved = this.saved(changeSetId);
    this.mustBeOpen(saved.set);
    const item = this.item(saved, itemId);
    if (item.mode !== "staged" || item.status !== "pending") throw new ChangeSetError("bad_request", "Only staged changes can be left out. A file the agent already wrote can be undone instead.");
    item.excluded = excluded;
    item.updatedAt = now();
    this.changed(saved, "changeset.updated", USER);
    return saved.set;
  }

  /**
   * Writes the staged items that are not excluded. An item whose file changed on disk
   * since it was staged is refused (status conflict) and the others are still written.
   */
  async apply(changeSetId: string): Promise<ChangeSet> {
    const saved = this.saved(changeSetId);
    const set = saved.set;
    this.mustBeOpen(set);
    if (set.target === "revit") return this.applyRevit(saved);
    if (set.target === "autocad") return this.applyAutocad(saved);
    const root = this.root(set.conversationId);
    for (const item of set.items) {
      if (item.kind !== "file" || item.mode !== "staged" || item.status !== "pending") continue;
      item.updatedAt = now();
      if (item.excluded) {
        item.status = "discarded";
        continue;
      }
      try {
        const file = insideRoot(root, item.path);
        const { snap } = await this.snapshot(file, false);
        const was = saved.secrets[item.id]!.before;
        if (snap.exists !== was.exists || snap.hash !== was.hash) {
          item.status = "conflict";
          item.message = snap.exists ? "The file changed on disk after this change was staged, so it was not written. Ask again to stage a new version." : "The file was deleted after this change was staged, so it was not written.";
          continue;
        }
        const text = this.take(set, item.id, "after");
        if (text === null) throw new Error("The staged text is missing.");
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, text, "utf8");
        item.status = "applied";
      } catch (err) {
        item.status = "failed";
        item.message = err instanceof Error ? err.message : String(err);
      }
    }
    set.state = "applied";
    await this.runFileChecks(set, root, "applied");
    this.changed(saved, "changeset.applied", USER);
    return set;
  }

  /**
   * "Apply to a copy" (5.8): the set's changes go to a copy and the originals stay as they are.
   * Files: the staged files are written into `folder` (default <project>/_t3lab-copies/<setId>/) at
   * their paths; a file already there is not overwritten. Revit: the add-in saves a copy of the model
   * with the changes and closes it; the open document is not changed. The set ends as applied-to-copy.
   */
  async applyToCopy(changeSetId: string, folder?: string): Promise<ChangeSet> {
    const saved = this.saved(changeSetId);
    const set = saved.set;
    this.mustBeOpen(set);
    if (set.target === "revit") return this.applyRevitToCopy(saved, folder);
    const root = resolve(this.root(set.conversationId));
    const dest = folder ? resolve(root, folder) : join(root, COPY_FOLDER, set.id);
    const under = (a: string, b: string) => a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
    // The copy must never land on the originals: not the project folder, not a folder that holds it,
    // and inside the project only under _t3lab-copies.
    if (under(root, dest)) throw new ChangeSetError("bad_request", "Choose a folder for the copy that is not the project folder or a folder above it. Nothing was written.");
    if (under(dest, root) && !under(dest, join(root, COPY_FOLDER))) throw new ChangeSetError("bad_request", `Inside the project folder a copy goes under ${COPY_FOLDER}, so it cannot replace a project file. Nothing was written.`);
    const copied: string[] = [];
    for (const item of set.items) {
      if (item.kind !== "file" || item.mode !== "staged" || item.status !== "pending") continue;
      item.updatedAt = now();
      if (item.excluded) {
        item.status = "discarded";
        continue;
      }
      try {
        const file = insideRoot(dest, item.path);
        if (existsSync(file)) {
          item.status = "failed";
          item.message = `${item.path} already exists in the copy folder, so it was not overwritten.`;
          continue;
        }
        const text = this.take(set, item.id, "after");
        if (text === null) throw new Error("The staged text is missing.");
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, text, "utf8");
        item.status = "copied";
        copied.push(item.path);
      } catch (err) {
        item.status = "failed";
        item.message = err instanceof Error ? err.message : String(err);
      }
    }
    set.state = "applied-to-copy";
    set.copy = { path: dest, at: now() };
    await this.runFileChecks(set, dest, "copied", root);
    this.changed(saved, "changeset.applied", USER);
    return set;
  }

  /** Runs the project's file checks on the items of a set that reached `base` (the folder or the copy). */
  private async runFileChecks(set: ChangeSet, base: string, status: "applied" | "copied", fallback?: string): Promise<void> {
    const defs = this.checkDefs(set);
    if (!defs.length) return;
    const paths = set.items.filter((i): i is FileChangeItem => i.kind === "file" && i.status === status).map((i) => i.path);
    if (!paths.length) return;
    set.checks = await runFileChecks(defs, base, paths, fallback);
  }

  private checkDefs(set: ChangeSet): CheckDef[] {
    // Project checks are defined for files and Revit; AutoCAD sets have none yet.
    if (!this.o.checks || set.target === "autocad") return [];
    try {
      return this.o.checks.enabled(this.o.projectFor?.(set.conversationId) ?? null, set.target === "revit" ? "revit" : "files");
    } catch {
      return [];
    }
  }

  /**
   * Drops the staged items. Files an external agent already wrote stay as they are.
   * `note` says why (a parallel run's judge chose another answer, Hub 2); `by` who did it.
   */
  async discard(changeSetId: string, note?: string, by: Actor = USER): Promise<ChangeSet> {
    const saved = this.saved(changeSetId);
    const set = saved.set;
    this.mustBeOpen(set);
    if (note) set.note = note;
    for (const item of set.items) {
      if (item.mode !== "staged" || item.status !== "pending") continue;
      item.status = "discarded";
      item.updatedAt = now();
      if (item.kind === "file") this.drop(set, item.id, "after");
    }
    set.state = "discarded";
    this.changed(saved, "changeset.discarded", by);
    return set;
  }

  /** Puts back the file an external agent wrote, if nobody changed it since. */
  async undo(changeSetId: string, itemId: string): Promise<ChangeSet> {
    const saved = this.saved(changeSetId);
    const item = this.item(saved, itemId);
    if (item.kind !== "file" || item.mode !== "written" || item.status !== "applied") {
      throw new ChangeSetError("bad_request", item.kind === "revit" ? "Revit changes are undone in Revit: Apply made them one item in its Undo list." : item.kind === "autocad" ? "AutoCAD changes are undone in AutoCAD: Apply made them one undo mark (type U once)." : "Only a file an agent already wrote can be undone.");
    }
    const sec = saved.secrets[item.id]!;
    if (sec.before.exists && !sec.before.copied) throw new ChangeSetError("bad_request", "There is no copy of the old file, so this write cannot be undone.");
    const file = insideRoot(this.root(saved.set.conversationId), item.path);
    const { snap } = await this.snapshot(file, false);
    if (!snap.exists || snap.hash !== sec.afterHash) throw new ChangeSetError("bad_request", `${item.path} changed after the agent wrote it, so it was not undone.`);
    if (sec.before.exists) {
      const old = this.take(saved.set, item.id, "before");
      if (old === null) throw new ChangeSetError("bad_request", "The copy of the old file is missing.");
      await writeFile(file, old, "utf8");
    } else {
      await rm(file, { force: true });
    }
    item.status = "undone";
    item.updatedAt = now();
    this.changed(saved, "changeset.updated", USER);
    return saved.set;
  }

  /* ---- internals ---- */

  /**
   * Sends the AutoCAD rows that are not left out to the plug-in. It locks the drawing, runs them
   * in one transaction between one undo mark (UNDO Begin / End, so one U takes them all back),
   * and skips a row whose value is no longer the dry run's "before". Like Revit, a request that
   * arrives after `notAfter` is dropped, so a busy AutoCAD never changes the drawing later.
   */
  private async applyAutocad(saved: Saved): Promise<ChangeSet> {
    const set = saved.set;
    const rows = set.items.filter((i): i is AutocadChangeItem => i.kind === "autocad" && i.status === "pending" && !i.excluded);
    let answer: { rows: RevitApplyRow[]; undoName?: string } = { rows: [] };
    if (rows.length) {
      const bridge = this.o.autocad ?? this.o.revit;
      if (!bridge) throw new ChangeSetError("bad_request", "The AutoCAD bridge is not running.");
      const doc = set.document;
      if (!doc) throw new ChangeSetError("bad_request", "This change set has no drawing.");
      const s = bridge.findDocument("AutoCAD", doc);
      if (!s) throw new ChangeSetError("bad_request", `No connected AutoCAD window has "${doc.title}" open. Open it in AutoCAD with the T3Lab plug-in, then try again. Nothing was changed in the drawing.`);
      try {
        answer = await bridge.request("AutoCAD", "changes.apply", {
          label: `T3Lab: ${rows.length} ${rows.length === 1 ? "change" : "changes"}`,
          document: s.document.path || s.document.title,
          notAfter: Date.now() + Math.floor(bridge.timeoutMs / 2),
          ops: rows.map((r) => ({ ...r.op, expected: r.before })),
        }, s.session.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new ChangeSetError("bad_request", `${msg}${err instanceof HostError && err.code === "busy" ? " The plug-in will not start this request later." : ""} Nothing was changed in the drawing.`);
      }
    }
    const t = now();
    for (const item of set.items) {
      if (item.kind !== "autocad" || item.status !== "pending") continue;
      item.updatedAt = t;
      if (item.excluded) {
        item.status = "discarded";
        continue;
      }
      const r = answer.rows.find((x) => x.index === rows.indexOf(item));
      if (!r) {
        item.status = "failed";
        item.message = "AutoCAD did not report this row.";
        continue;
      }
      item.status = r.status;
      if (r.status === "applied" && r.after !== undefined) item.after = r.after;
      if (r.warnings?.length) item.warnings = r.warnings;
      if (r.message) item.message = r.message;
      else if (r.status === "conflict") item.message = "The value in the drawing changed after the dry run, so this row was skipped.";
    }
    if (set.items.some((i) => i.kind === "autocad" && i.status === "applied") && answer.undoName) set.undoName = answer.undoName;
    set.state = "applied";
    this.changed(saved, "changeset.applied", USER);
    return set;
  }

  /**
   * Sends the rows that are not left out to the add-in. It runs them in one transaction
   * group named "T3Lab: N changes" and assimilates it (one Undo item), skipping a row whose
   * value is no longer the dry run's "before". If Revit refuses or does not answer, the set
   * stays open and nothing is changed: the add-in drops a request it gets after `notAfter`,
   * so a busy Revit cannot change the model later behind the user's back.
   */
  private async applyRevit(saved: Saved): Promise<ChangeSet> {
    const set = saved.set;
    const rows = set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && i.status === "pending" && !i.excluded);
    // The document must still be open in a connected window; it need not be the active one.
    const where = rows.length ? this.revitSession(set) : undefined;
    let answer: { rows: RevitApplyRow[]; undoName?: string } = { rows: [] };
    const defs = rows.length ? this.checkDefs(set) : [];
    // Revit's warning count before Apply, for the "warnings do not grow" check.
    const before = defs.some((d) => d.kind === "revit_warnings") ? await this.warningCount(where!).catch(() => undefined) : undefined;
    if (rows.length) {
      const bridge = this.o.revit!;
      try {
        answer = await bridge.request("Revit", "changes.apply", {
          label: `T3Lab: ${rows.length} ${rows.length === 1 ? "change" : "changes"}`,
          document: where!.document,
          notAfter: Date.now() + Math.floor(bridge.timeoutMs / 2),
          ops: rows.map((r) => ({ ...r.op, expected: r.beforeRaw })),
        }, where!.session);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new ChangeSetError("bad_request", `${msg}${err instanceof HostError && err.code === "busy" ? " The add-in will not start this request later." : ""} Nothing was changed in the model.`);
      }
    }
    const t = now();
    for (const item of set.items) {
      if (item.kind !== "revit" || item.status !== "pending") continue;
      item.updatedAt = t;
      if (item.excluded) {
        item.status = "discarded";
        continue;
      }
      const r = answer.rows.find((x) => x.index === rows.indexOf(item));
      if (!r) {
        item.status = "failed";
        item.message = "Revit did not report this row.";
        continue;
      }
      item.status = r.status;
      if (r.status === "applied" && r.after !== undefined) item.after = r.after;
      if (r.warnings?.length) item.warnings = r.warnings;
      if (r.message) item.message = r.message;
      else if (r.status === "conflict") item.message = "The value in the model changed after the dry run, so this row was skipped.";
    }
    const applied = set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && i.status === "applied");
    if (applied.length && answer.undoName) set.undoName = answer.undoName;
    // Revit shows a selection only in the active document.
    if (applied.length && where && !where.active) set.note = `Open ${revitDocumentName(set.document!)} in Revit to see the selection.`;
    set.state = "applied";
    if (applied.length && defs.length && where) set.checks = await this.revitChecksLive(defs, where, applied.map((i) => i.elementId), before);
    this.changed(saved, "changeset.applied", USER);
    // Show what changed. This changes only the selection; a failure here is ignored.
    if (applied.length && where?.active) {
      await this.o.revit!.request("Revit", "selection.set", { ids: [...new Set(applied.map((i) => i.elementId))], zoom: true, document: where.document }, where.session).catch(() => {});
    }
    return set;
  }

  /**
   * The connected Revit window that has the set's document open, the name the add-in finds
   * it by (path, else title) and whether it is the window's active document.
   */
  private revitSession(set: ChangeSet): { session: string; document: string; active: boolean } {
    if (!this.o.revit) throw new ChangeSetError("bad_request", "The Revit bridge is not running.");
    const doc = set.document;
    if (!doc) throw new ChangeSetError("bad_request", "This change set has no Revit document.");
    const s = this.o.revit.findDocument("Revit", doc);
    if (!s) throw new ChangeSetError("bad_request", `No connected Revit window has "${doc.title}" open. Open it in Revit with the T3Lab add-in, then try again. Nothing was changed in the model.`);
    return { session: s.session.id, document: s.document.path || s.document.title, active: s.document.active };
  }

  /** Revit's warning count of the set's document (warnings.list total). */
  private async warningCount(where: { session: string; document: string }): Promise<number> {
    const r = await this.o.revit!.request<{ total?: number; items?: unknown[] }>("Revit", "warnings.list", { document: where.document, limit: 1 }, where.session);
    return typeof r.total === "number" ? r.total : (r.items?.length ?? 0);
  }

  /** Runs the Revit checks on the open document after Apply: warnings after, and one elements.values per check. */
  private async revitChecksLive(defs: CheckDef[], where: { session: string; document: string }, ids: number[], before: number | undefined): Promise<CheckResult[]> {
    const after = defs.some((d) => d.kind === "revit_warnings") && before !== undefined ? await this.warningCount(where).catch(() => undefined) : undefined;
    const values: Record<string, ElementValues[] | { error: string }> = {};
    for (const q of revitQueries(defs, ids)) {
      try {
        const r = await this.o.revit!.request<{ items: ElementValues[] }>("Revit", "elements.values", { document: where.document, categories: q.categories, parameters: q.parameters, ...(q.ids ? { ids: q.ids } : {}) }, where.session);
        values[q.key] = r.items;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        values[q.key] = { error: /Unknown request/.test(msg) ? "The Revit add-in is too old for this check. Update it in Connections → Revit add-in." : msg };
      }
    }
    return evaluateRevitChecks(defs, values, { ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) }, ids);
  }

  /**
   * Apply to a copy for a Revit set: the add-in copies the saved model file, opens the copy in the
   * background, runs the rows there in one transaction group, saves and closes it. The open document
   * is not changed. Workshared models are refused unless detached (the add-in says why). The checks
   * read the copy before it closes (the add-in returns their data in the same answer).
   */
  private async applyRevitToCopy(saved: Saved, folder?: string): Promise<ChangeSet> {
    const set = saved.set;
    const rows = set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && i.status === "pending" && !i.excluded);
    if (!rows.length) throw new ChangeSetError("bad_request", "Nothing to apply: every row is left out.");
    const where = this.revitSession(set);
    const found = this.o.revit!.findDocument("Revit", set.document!);
    const docPath = found?.document.path || set.document!.path;
    if (!docPath) throw new ChangeSetError("bad_request", `"${set.document!.title}" was never saved, so there is no file to copy. Save it in Revit first. Nothing was changed.`);
    // Workshared documents: the add-in refuses them unless detached and says why (a copy of a local or
    // central file still belongs to the central model). It knows whether the document is detached; we do not.
    const winPath = (p: string) => /^[a-zA-Z]:[\\/]|\\/.test(p);
    const P = winPath(docPath) ? win32 : posix;
    const base = P.basename(docPath).replace(/\.rvt$/i, "");
    const root = this.o.rootFor(set.conversationId);
    const dir = folder ? (isAbsolute(folder) || winPath(folder) ? folder : P.join(P.dirname(docPath), folder)) : root ? join(root, COPY_FOLDER, set.id) : P.join(P.dirname(docPath), COPY_FOLDER, set.id);
    const target = (winPath(dir) ? win32 : posix).join(dir, `${base}.rvt`);
    const defs = this.checkDefs(set);
    const bridge = this.o.revit!;
    let answer: RevitCopyAnswer;
    try {
      answer = await bridge.request<RevitCopyAnswer>("Revit", "changes.applyToCopy", {
        label: `T3Lab: ${rows.length} ${rows.length === 1 ? "change" : "changes"}`,
        document: where.document,
        path: target,
        notAfter: Date.now() + Math.floor(bridge.timeoutMs * 2),
        ops: rows.map((r) => ({ ...r.op, expected: r.beforeRaw })),
        warnings: defs.some((d) => d.kind === "revit_warnings"),
        inspect: revitQueries(defs, [...new Set(rows.map((r) => r.elementId))]),
      }, where.session, { timeoutMs: bridge.timeoutMs * 4 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ChangeSetError("bad_request", `${msg} The open document was not changed.`);
    }
    const t = now();
    for (const item of set.items) {
      if (item.kind !== "revit" || item.status !== "pending") continue;
      item.updatedAt = t;
      if (item.excluded) {
        item.status = "discarded";
        continue;
      }
      const r = answer.rows.find((x) => x.index === rows.indexOf(item));
      if (!r) {
        item.status = "failed";
        item.message = "Revit did not report this row.";
        continue;
      }
      item.status = r.status === "applied" ? "copied" : r.status;
      if (r.status === "applied" && r.after !== undefined) item.after = r.after;
      if (r.warnings?.length) item.warnings = r.warnings;
      if (r.message) item.message = r.message;
      else if (r.status === "conflict") item.message = "The value in the model changed after the dry run, so this row was skipped.";
    }
    set.state = "applied-to-copy";
    if (answer.savedTo) {
      set.copy = { path: answer.savedTo, at: t };
      set.note = `Saved a copy with the changes as ${answer.savedTo} and closed it. The open document is unchanged.`;
    } else set.note = "No row could be applied, so no copy was saved. The open document is unchanged.";
    const copiedIds = set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && i.status === "copied").map((i) => i.elementId);
    if (defs.length) {
      set.checks = copiedIds.length
        ? evaluateRevitChecks(defs, answer.inspected ?? {}, { ...(answer.warningsBefore !== undefined ? { before: answer.warningsBefore } : {}), ...(answer.warningsAfter !== undefined ? { after: answer.warningsAfter } : {}) }, copiedIds)
        : defs.map((d) => errorResult(d, "No row reached the copy, so there was nothing to check.", "skipped"));
    }
    this.changed(saved, "changeset.applied", USER);
    return set;
  }

  private stagedItems(conversationId: string): FileChangeItem[] {
    return (this.open(conversationId)?.items ?? []).filter((i): i is FileChangeItem => i.kind === "file" && i.mode === "staged" && i.status === "pending" && !i.excluded);
  }

  private stagedText(conversationId: string, path: string): string | undefined {
    const root = this.o.rootFor(conversationId);
    if (!root) return undefined;
    const rel = slash(relative(root, insideRoot(root, path)));
    const set = this.open(conversationId);
    const item = this.stagedItems(conversationId).find((i) => i.path === rel);
    return set && item ? (this.take(set, item.id, "after") ?? undefined) : undefined;
  }

  private root(conversationId: string): string {
    const r = this.o.rootFor(conversationId);
    if (!r) throw new ChangeSetError("bad_request", "No project folder is set. Set one in the project settings.");
    return r;
  }

  private saved(id: string): Saved {
    let s = this.sets.get(id);
    if (!s && this.o.dir && /^cs_[0-9A-Z]+$/.test(id)) {
      // A set of a conversation not loaded yet.
      for (const conv of existsSync(this.o.dir) ? readdirSync(this.o.dir) : []) {
        if (existsSync(join(this.o.dir, conv, id, "set.json"))) this.load(conv);
      }
      s = this.sets.get(id);
    }
    if (!s) throw new ChangeSetError("not_found", "Change set not found");
    return s;
  }

  private item(saved: Saved, itemId: string): ChangeItem {
    const item = saved.set.items.find((i) => i.id === itemId);
    if (!item) throw new ChangeSetError("not_found", "Change not found");
    return item;
  }

  private mustBeOpen(set: ChangeSet): void {
    if (set.state !== "open") throw new ChangeSetError("bad_request", `This change set was already ${set.state}.`);
  }

  private openOrNew(conversationId: string, target: ChangeSetTarget = "files", document?: RevitDocumentRef): Saved {
    const open = this.open(conversationId, target, document);
    if (open) return this.sets.get(open.id)!;
    const t = now();
    const saved: Saved = { set: { id: `cs_${ulid()}`, conversationId, target, state: "open", items: [], ...(document ? { document } : {}), createdAt: t, updatedAt: t }, secrets: {} };
    this.sets.set(saved.set.id, saved);
    return saved;
  }

  /** Reads what a file is now. With `copy`, also its text when it is small text and not a model file. */
  private async snapshot(file: string, copy = true): Promise<{ snap: Snapshot; text?: string }> {
    let s;
    try {
      s = await stat(file);
    } catch {
      return { snap: { exists: false, size: null, hash: null, copied: false } };
    }
    if (!s.isFile()) throw new Error(`${file} is not a file`);
    const buf = await readFile(file);
    const snap: Snapshot = { exists: true, size: buf.length, hash: sha(buf), copied: false };
    if (copy && buf.length <= MAX_COPY && !MODEL_FILES.has(extname(file).toLowerCase()) && !buf.subarray(0, 8000).includes(0)) {
      snap.copied = true;
      return { snap, text: buf.toString("utf8") };
    }
    return { snap };
  }

  private changed(saved: Saved, type: "changeset.updated" | "changeset.applied" | "changeset.discarded", from: Actor, runId?: string, changedItemIds?: string[]): void {
    saved.set.updatedAt = now();
    this.save(saved);
    this.o.bus.publish<ChangeSetEventPayload>({ conversationId: saved.set.conversationId, ...(runId ? { runId } : {}), type, from, payload: { changeSet: structuredClone(saved.set), ...(changedItemIds ? { changedItemIds } : {}) } });
  }

  /* Storage: set.json plus one file per side of each item. */

  private setDir(set: ChangeSet): string {
    return join(this.o.dir!, set.conversationId, set.id);
  }

  private put(set: ChangeSet, itemId: string, side: "before" | "after", text: string): void {
    if (!this.o.dir) {
      this.blobs.set(`${set.id}/${side}/${itemId}`, text);
      return;
    }
    const dir = join(this.setDir(set), side === "after" ? "files" : "before");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, itemId), text, "utf8");
  }

  private take(set: ChangeSet, itemId: string, side: "before" | "after"): string | null {
    if (!this.o.dir) return this.blobs.get(`${set.id}/${side}/${itemId}`) ?? null;
    try {
      return readFileSync(join(this.setDir(set), side === "after" ? "files" : "before", itemId), "utf8");
    } catch {
      return null;
    }
  }

  private drop(set: ChangeSet, itemId: string, side: "before" | "after"): void {
    if (!this.o.dir) {
      this.blobs.delete(`${set.id}/${side}/${itemId}`);
      return;
    }
    rmSync(join(this.setDir(set), side === "after" ? "files" : "before", itemId), { force: true });
  }

  private save(saved: Saved): void {
    if (!this.o.dir) return;
    const dir = this.setDir(saved.set);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "set.json"), JSON.stringify(saved, null, 1));
  }

  private load(conversationId: string): void {
    if (this.loaded.has(conversationId)) return;
    this.loaded.add(conversationId);
    if (!this.o.dir) return;
    const dir = join(this.o.dir, conversationId);
    if (!existsSync(dir)) return;
    for (const id of readdirSync(dir)) {
      try {
        const saved = JSON.parse(readFileSync(join(dir, id, "set.json"), "utf8")) as Saved;
        if (saved.set?.id === id) this.sets.set(id, saved);
      } catch {
        // a broken set is skipped
      }
    }
  }
}
