/**
 * Change sets (docs/architecture.md 5.8). A conversation has at most one open file set,
 * at most one open legacy Revit set per Revit document (keyed by path, or by title and window
 * for a document that was never saved; see changeSetKey), and one Revit set per previewed call
 * of the external add-in. Each Revit set has its own Apply, which is one item in that
 * document's Undo list.
 *
 * - Our Files tools stage writes: the text goes to the overlay in
 *   data/changesets/<conversationId>/<setId>/files/, never to the project folder,
 *   until the user presses Apply. Apply checks that the file did not change meanwhile.
 * - External agents write through ACP at once (after approval). Before the write we keep
 *   a snapshot of the old text (or "did not exist"), so the user can Undo it.
 * - Revit previews (set.preview): with T3Lab Revit MCP >= 1.2.0 and its "dry_run" capability, a
 *   Revit write tool that lists preview_token is previewed instead of run (hosts/tools.ts) and its
 *   change list staged here, one set per call. Apply sends the same tool with the same arguments
 *   and the preview token; the add-in runs it once (one Undo step) or refuses with stale_preview
 *   when the model changed since, and "Preview again" (repreview) replaces the rows and token.
 *   The project's Revit checks run after a successful Apply. A token applies the whole call, so
 *   rows cannot be left out, and there is no Apply to a copy.
 * - Revit and AutoCAD sets without a preview were staged by the add-ins that used to live in
 *   this repo. They can still be read, selected in Revit and discarded, but Apply is refused with
 *   a message (docs/architecture.md 6.7). Without "dry_run" (an older Revit add-in, AutoCAD) the
 *   write tools go through the Permission Engine instead, one Undo step per call.
 *
 * Every change publishes changeset.updated / applied / discarded with the whole set
 * (without file text), so the chat and a reload show the state.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import {
  changeSetKey,
  COPY_FOLDER,
  type CheckDef,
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
  type CheckResult,
  type FileChangeItem,
  type RevitChangeItem,
  type AutocadChangeItem,
  type RevitDocumentRef,
  type RevitPreview,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { EventBus } from "../bus/bus.js";
import { errorMessage, HostAddinError, resultJson, resultText, type HostClient, type WireCallResult } from "../hosts/client.js";
import { DRY_RUN, DRY_RUN_UNSUPPORTED, parseApply, parsePreview, previewRows, refusalCode, STALE_PREVIEW, type PreviewRow } from "../hosts/preview.js";
import { insideRoot } from "../tools/files.js";
import type { Staging } from "../tools/types.js";
import { evaluateRevitChecks, revitQueries, runFileChecks, type ChecksStore, type ElementValues, type ValuesQuery } from "../checks/checks.js";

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
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const now = () => new Date().toISOString();
const slash = (p: string) => p.split("\\").join("/");

export interface ChangeSetsOptions {
  /** Folder for sets and overlays; null keeps everything in memory (tests). */
  dir: string | null;
  bus: EventBus;
  /** The project folder of a conversation. */
  rootFor: (conversationId: string) => string | null;
  /** The external Revit add-in's client: Apply and "Preview again" of Revit previews, "Select in Revit", checks (docs/architecture.md 6.7). */
  revit?: Pick<HostClient, "callTool">;
  /** Checks that run after each Apply (checks.json per project). */
  checks?: ChecksStore;
  /** The project of a conversation, for its checks. */
  projectFor?: (conversationId: string) => string | null;
}

/** A row of a Revit dry run (sets staged by the earlier in-repo add-in; tests make such sets). */
export type RevitRow = Pick<RevitChangeItem, "op" | "elementId" | "category" | "elementName" | "parameter" | "before" | "after" | "beforeRaw" | "warnings"> & Partial<Pick<RevitChangeItem, "uniqueId" | "ifcGuid">>;

/** A row of the AutoCAD plug-in's dry run, ready to stage. */
export type AutocadRow = Pick<AutocadChangeItem, "op" | "target" | "objectType" | "objectName" | "field" | "before" | "after" | "warnings">;

/** Who applies a Revit preview, for the add-in's queue and Agent Cursors bar. */
const APPLY_AGENT = "T3Lab Harness (Apply)";

/** Why a Revit / AutoCAD set without a preview cannot be applied any more (the external add-ins have no batch apply of rows). */
export function hostApplyRefused(target: "revit" | "autocad"): string {
  const app = target === "revit" ? "Revit" : "AutoCAD";
  return `${app} change sets can no longer be applied from T3Lab Harness: the ${app} add-in now comes from its own repository and has no dry run or batch apply. Nothing was changed. Discard this set and ask the assistant to make the change again with the ${target} tools (each change asks first and is one Undo step in ${app}).`;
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

  /**
   * Stages one Revit preview (the add-in's dry run of one tool call) as a new set: each previewed
   * call is applied on its own, with its own token. Created and deleted elements are rows too.
   */
  stagePreview(conversationId: string, document: RevitDocumentRef, preview: RevitPreview, rows: PreviewRow[], from: Actor, runId?: string): ChangeSet {
    this.load(conversationId);
    const t = now();
    const saved: Saved = { set: { id: `cs_${ulid()}`, conversationId, target: "revit", state: "open", items: rows.map((r) => this.previewItem(r, from, t)), document, preview, createdAt: t, updatedAt: t }, secrets: {} };
    this.sets.set(saved.set.id, saved);
    this.changed(saved, "changeset.updated", from, runId, saved.set.items.map((i) => i.id));
    return structuredClone(saved.set);
  }

  /**
   * "Preview again" (after stale_preview, or to see the change as it would be now): the same tool and
   * arguments with dry_run, and the set's rows, token, warnings and errors are replaced. Nothing in
   * the model changes.
   */
  async repreview(changeSetId: string): Promise<ChangeSet> {
    const saved = this.saved(changeSetId);
    const set = saved.set;
    this.mustBeOpen(set);
    const p = set.preview;
    if (!p) throw new ChangeSetError("bad_request", "Only a Revit preview can be previewed again.");
    let r: WireCallResult & { instance: { port: number } };
    try {
      r = await this.callRevit(p, p.tool, { ...p.args, dry_run: true }, { capability: DRY_RUN, agent: "T3Lab Harness (preview)" });
    } catch (err) {
      throw new ChangeSetError("bad_request", `${errorText(err)} The preview was not renewed; the model is not changed.`);
    }
    if (r.isError) throw new ChangeSetError("bad_request", `${errorMessage(resultText(r))} The preview was not renewed; the model is not changed.`);
    let fresh;
    try {
      fresh = parsePreview(r);
    } catch (err) {
      throw new ChangeSetError("bad_request", `${errorText(err)} Check the model in Revit.`);
    }
    const t = now();
    const from = set.items[0]?.from ?? USER;
    set.items = previewRows(fresh.changes, fresh.warnings).map((row) => this.previewItem(row, from, t));
    const { stale: _stale, effects: _effects, ...rest } = p;
    set.preview = { ...rest, port: r.instance.port, token: fresh.token, canApply: fresh.canApply, changesTotal: fresh.changesTotal, ...(fresh.effects ? { effects: fresh.effects } : {}), warnings: fresh.warnings, errors: fresh.errors, previewedAt: t };
    this.changed(saved, "changeset.updated", USER, undefined, set.items.map((i) => i.id));
    return set;
  }

  /** Selects the elements of a Revit set (or of some of its rows) in the active Revit model and zooms to them. */
  async select(changeSetId: string, itemIds?: string[]): Promise<{ selected: number; missing: number[] }> {
    const set = this.saved(changeSetId).set;
    if (set.target !== "revit") throw new ChangeSetError("bad_request", "Only Revit change sets can be selected in Revit.");
    if (!this.o.revit) throw new ChangeSetError("bad_request", "Revit is not available here.");
    // Elements a preview creates have provisional ids until Apply: they are not in the model.
    const rows = set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && (!itemIds || itemIds.includes(i.id)) && !(i.change === "created" && i.status === "pending"));
    const ids = [...new Set(rows.map((i) => i.elementId))];
    try {
      const r = set.preview ? await this.callRevit(set.preview, "set_selection", { element_ids: ids, zoom: true }) : await this.o.revit.callTool("set_selection", { element_ids: ids, zoom: true });
      if (r.isError) throw new Error(errorMessage(resultText(r)));
      return { selected: ids.length, missing: [] };
    } catch (err) {
      throw new ChangeSetError("bad_request", `${err instanceof Error ? err.message : String(err)} Revit selects only in the active model: open ${set.document ? revitDocumentName(set.document) : "the model"} in Revit.`);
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
    if (saved.set.preview) throw new ChangeSetError("bad_request", "Rows of a Revit preview cannot be left out one by one: Revit applies the whole previewed call. Discard this set and ask the assistant to preview the change again with fewer elements.");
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
    if (set.target === "revit" && set.preview) return this.applyPreview(saved);
    if (set.target === "revit" || set.target === "autocad") throw new ChangeSetError("bad_request", hostApplyRefused(set.target));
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
    if (set.preview) throw new ChangeSetError("bad_request", "A Revit preview can only be applied to the open model: the add-in has no Apply to a copy. Nothing was changed.");
    if (set.target === "revit" || set.target === "autocad") throw new ChangeSetError("bad_request", hostApplyRefused(set.target));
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
   * Apply of a Revit preview: the same tool, the same arguments and the preview token. The add-in
   * runs it once, as one Undo step, only if the model did not change since the preview; otherwise it
   * refuses with stale_preview and nothing ran (the set stays open, marked stale, for Preview again).
   * After a successful Apply the project's Revit checks run on the model.
   */
  private async applyPreview(saved: Saved): Promise<ChangeSet> {
    const set = saved.set;
    const p = set.preview!;
    if (!p.canApply || !p.token) {
      const why = p.errors.map((e) => `${e.elementId !== null ? `element ${e.elementId}${e.field ? ` (${e.field})` : ""}: ` : ""}${e.message}`).join("; ");
      throw new ChangeSetError("bad_request", `This preview cannot be applied: Revit would roll the whole change back${why ? ` (${why})` : ""}. Nothing was changed. Discard it and ask the assistant to fix the change.`);
    }
    if (p.stale) throw new ChangeSetError("bad_request", "This preview is out of date: the model or the arguments changed since it was made. Nothing was changed. Press Preview again, check the new changes, then Apply.");
    const defs = this.checkDefs(set);
    const before = defs.some((d) => d.kind === "revit_warnings") ? await this.warningCount(p).catch(() => undefined) : undefined;
    let r: WireCallResult & { instance: { port: number } };
    try {
      r = await this.callRevit(p, p.tool, { ...p.args, preview_token: p.token }, { agent: APPLY_AGENT });
    } catch (err) {
      const unsure = err instanceof HostAddinError && (err.code === "timeout" || err.code === "closed");
      throw new ChangeSetError("bad_request", `${errorText(err)}${unsure ? " Check the model in Revit before you apply again." : " Nothing was changed in the model."}`);
    }
    if (r.isError) {
      const code = refusalCode(r);
      const msg = errorMessage(resultText(r));
      if (code === STALE_PREVIEW) {
        p.stale = true;
        this.changed(saved, "changeset.updated", USER);
        throw new ChangeSetError("bad_request", "The model or the arguments changed since this preview, so Revit refused it (stale_preview). Nothing was changed. Press Preview again, check the new changes, then Apply.");
      }
      if (code === DRY_RUN_UNSUPPORTED) throw new ChangeSetError("bad_request", `${msg} Nothing was changed.`);
      throw new ChangeSetError("bad_request", code ? `${msg} Nothing was changed.` : `Revit did not apply the change: ${msg}`);
    }
    const t = now();
    const from = set.items[0]?.from ?? USER;
    let applied: ReturnType<typeof parseApply> | undefined;
    try {
      applied = parseApply(r);
    } catch {
      applied = undefined;
    }
    if (applied?.changes.length) {
      // The apply's own list is the record (created elements now have their real ids).
      set.items = previewRows(applied.changes, applied.warnings).map((row) => ({ ...this.previewItem(row, from, t), status: "applied" as const }));
    } else {
      for (const i of set.items) if (i.status === "pending") Object.assign(i, { status: "applied", updatedAt: t });
    }
    if (applied) {
      for (const e of applied.errors) {
        for (const i of set.items) {
          if (i.kind === "revit" && e.elementId !== null && i.elementId === e.elementId && (!e.field || i.parameter === e.field)) Object.assign(i, { status: "failed", message: e.message });
        }
      }
      p.errors = applied.errors;
      p.warnings = applied.warnings;
    }
    if (!applied?.confirmed) set.note = "Revit ran the change but did not confirm the preview (applied_preview). Check the model.";
    set.state = "applied";
    const ids = set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && i.status === "applied" && i.change !== "deleted").map((i) => i.elementId);
    if (defs.length) set.checks = await this.revitChecks(defs, set, ids, before);
    this.changed(saved, "changeset.applied", USER);
    return set;
  }

  /** A call to the Revit window of a preview; when that port no longer answers, to the one running window. */
  private async callRevit(p: RevitPreview, name: string, args: Record<string, unknown>, o: { agent?: string; capability?: string } = {}): Promise<WireCallResult & { instance: { port: number } }> {
    const client = this.o.revit;
    if (!client) throw new ChangeSetError("bad_request", "Revit is not available here.");
    try {
      return await client.callTool(name, args, { ...o, ...(p.port !== undefined ? { port: p.port } : {}) });
    } catch (err) {
      if (p.port !== undefined && err instanceof HostAddinError && err.code === "target") return client.callTool(name, args, o);
      throw err;
    }
  }

  /** The document pin of a preview's call, for the check queries. */
  private pin(p: RevitPreview): Record<string, unknown> {
    return typeof p.args.revit_document === "string" && p.args.revit_document ? { revit_document: p.args.revit_document } : {};
  }

  /** Revit's warning count (get_warnings total). */
  private async warningCount(p: RevitPreview): Promise<number> {
    const j = resultJson<{ total?: unknown }>(await this.callRevit(p, "get_warnings", { limit: 1, ...this.pin(p) }, { agent: APPLY_AGENT }));
    if (typeof j.total !== "number") throw new Error("get_warnings gave no total");
    return j.total;
  }

  /** The values one check needs, from query_elements (fields per element), filtered to the changed elements for scope "changed". */
  private async elementValues(p: RevitPreview, q: ValuesQuery): Promise<ElementValues[]> {
    if (!q.categories.length) throw new Error("This check names no category.");
    const sheets = q.categories.some((c) => /^(OST_Sheets|Sheets)$/i.test(c));
    const fields = [...new Set([...q.parameters, ...(sheets ? ["Sheet Number"] : [])])];
    const want = q.ids ? new Set(q.ids) : undefined;
    const out: ElementValues[] = [];
    const text = (v: unknown) => (v === null || v === undefined ? null : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));
    for (let offset = 0, page = 0; page < 40; page++) {
      const j = resultJson<{ elements?: { id?: unknown; category?: unknown; name?: unknown; values?: Record<string, unknown> }[]; next_offset?: unknown }>(
        await this.callRevit(p, "query_elements", { categories: q.categories, detail: "summary", ...(fields.length ? { fields } : {}), limit: 500, offset, ...this.pin(p) }, { agent: APPLY_AGENT }),
      );
      for (const e of j.elements ?? []) {
        const id = typeof e.id === "number" ? e.id : Number(e.id);
        if (!Number.isFinite(id) || (want && !want.has(id))) continue;
        const values = Object.fromEntries(Object.entries(e.values ?? {}).map(([k, v]) => [k, text(v)]));
        out.push({ id, category: text(e.category), name: text(e.name), ...(sheets ? { number: values["Sheet Number"] ?? null } : {}), values });
      }
      if (typeof j.next_offset !== "number" || j.next_offset <= offset) break;
      offset = j.next_offset;
    }
    return out;
  }

  /** The project's Revit checks after Apply: warnings before / after, and one query per naming or parameter check. */
  private async revitChecks(defs: CheckDef[], set: ChangeSet, ids: number[], before: number | undefined): Promise<CheckResult[]> {
    const p = set.preview!;
    const after = defs.some((d) => d.kind === "revit_warnings") && before !== undefined ? await this.warningCount(p).catch(() => undefined) : undefined;
    const unique = new Map(set.items.flatMap((i) => (i.kind === "revit" && i.uniqueId ? [[i.elementId, i.uniqueId] as const] : [])));
    const values: Record<string, ElementValues[] | { error: string }> = {};
    for (const q of revitQueries(defs, ids)) {
      try {
        values[q.key] = (await this.elementValues(p, q)).map((e) => (unique.has(e.id) && !e.uniqueId ? { ...e, uniqueId: unique.get(e.id)! } : e));
      } catch (err) {
        values[q.key] = { error: errorText(err) };
      }
    }
    return evaluateRevitChecks(defs, values, { ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) }, ids);
  }

  private previewItem(row: PreviewRow, from: Actor, t: string): RevitChangeItem {
    return { id: `chg_${ulid()}`, kind: "revit", mode: "staged", status: "pending", excluded: false, from, ...row, updatedAt: t };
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
