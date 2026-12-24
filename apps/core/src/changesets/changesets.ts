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
 * - Revit previews (set.preview): when the running Revit add-in advertises review before apply (its
 *   health lists "dry_run"; hosts/revit/docs/review-before-apply.md in thanhtranarch/t3lab_mcp), a
 *   Revit write tool that lists preview_token is previewed instead of run (hosts/tools.ts) and its
 *   change list staged here, one set per call. Apply sends the same tool with the same arguments
 *   and the preview token; the add-in runs it once (one Undo step) or refuses with stale_preview
 *   and a reason (kept as preview.staleReason) when the model changed since, and "Preview again"
 *   (repreview) replaces the rows and token.
 *   The project's Revit checks run after a successful Apply. A token applies the whole call, so
 *   rows cannot be left out, and there is no Apply to a copy.
 * - AutoCAD previews (target "autocad" with set.preview): the same over the AutoCAD add-in's wire
 *   (T3Lab AutoCAD MCP with "dry_run" in health; its docs/review-before-apply.md), with
 *   HostChangeItem rows keyed by entity handle. Apply and "Preview again" go to the AutoCAD client
 *   (option `autocad`), and only while the add-in still lists "dry_run". No project checks run.
 * - Previews over MCP (set.preview.via "mcp"): SketchUp, Archicad and Tekla through their T3Lab
 *   bridges (tools/mcp.ts, hosts/mcpPreview.ts), one set per call with HostChangeItem rows (text ids).
 *   Apply and "Preview again" go through the same bridge's MCP connection (option `mcp`); the
 *   bridge's status must still list "dry_run", or nothing is sent. After Apply the set keeps the
 *   host's undo name and its read-back check (verify); rows that did not land are marked failed.
 * - Every host preview, wire or MCP, takes the same path (hosts/review.ts, HA04): Apply and "Preview
 *   again" call the host the set names (reviewCaller): over MCP the tool server that made the token;
 *   over a wire the host by target (option `hosts`, else the `revit` / `autocad` clients).
 * - Revit and AutoCAD sets without a preview were staged by the add-ins that used to live in
 *   this repo. They can still be read, selected in Revit and discarded, but Apply is refused with
 *   a message (docs/architecture.md 6.7). Without "dry_run" (an older Revit or AutoCAD add-in) the
 *   write tools go through the Permission Engine instead, one Undo step per call.
 *
 * - Issues (target "issues", U02): a website (web connector, mode Ask) that asks `issues.add` stages
 *   IssueChangeItem rows in the chat's one open issues set. Nothing is in the project's issues until
 *   Apply, which files each pending item that is not left out (one that was filed meanwhile is a
 *   conflict). Discard drops them. No overlay files, no project folder, no Apply to a copy.
 *
 * Every change publishes changeset.updated / applied / discarded with the whole set
 * (without file text), so the chat and a reload show the state.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import {
  CHANGESET_OVERLAP,
  changeSetKey,
  changeSetOverlaps,
  type ChangeSetOverlapInfo,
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
  type ChangeSetPreviewedPayload,
  type ChangeSetRefusedPayload,
  type PreviewRefusalReason,
  previewRefusalReason,
  type ChangeSetSettings,
  type ChangeItem,
  type ChangeSetTarget,
  type CheckResult,
  type FileChangeItem,
  type HostAddinInstance,
  type HostChangeItem,
  type IssueChangeItem,
  type IssueDraft,
  type RevitChangeItem,
  type HostVerify,
  type AutocadChangeItem,
  type RevitDocumentRef,
  type RevitPreview,
  type EventVia,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { EventBus } from "../bus/bus.js";
import { errorMessage, HostAddinError, resultJson, resultText, type HostClient, type WireCallResult } from "../hosts/client.js";
import { HOST_DESCRIPTORS } from "@t3lab/protocol";
import { DELETE_NEEDS_CONSENT } from "../hosts/deleteGuard.js";
import { READ_BACK_TOOL, WRITE_VERIFY } from "../hosts/modelChanges.js";
import { DRY_RUN, DRY_RUN_UNSUPPORTED, formatValue, parseApply, parsePreview, previewDocument, previewRows, refusalOf, refusalReason, sameDocument, STALE_PREVIEW, staleReasonText, type PreviewRow } from "../hosts/preview.js";
import { hostAppName, hostNoun, withPortFallback, type HostTarget, type ReviewCaller, type ReviewCallOptions } from "../hosts/review.js";
import { insideRoot, insideRootReal } from "../tools/files.js";
import { readJsonOr, writeJsonAtomic } from "../util/atomicJson.js";
import type { Staging } from "../tools/types.js";
import type { IssueStore } from "../issues/store.js";
import { draftText, findingKey } from "../tools/issues.js";
import { evaluateRevitChecks, readElementValues, revitQueries, runFileChecks, type ChecksStore, type ElementValues } from "../checks/checks.js";
import { rulesRunPayloads } from "../rules/audit.js";
import { runRulePackChecks } from "../rules/run.js";

/** Old text larger than this is not copied, so it cannot be undone (only listed). */
export const MAX_COPY = 2_000_000;
/** Model files are never copied (5.8). */
const MODEL_FILES = new Set([".rvt", ".rfa", ".rte", ".dwg", ".nwd", ".nwc", ".ifc"]);

const USER: Actor = { kind: "user", id: "user", label: "You" };

/** An Apply the chat's mode (Auto or Accept edits) makes after a clean dry run (question 2): who stands behind it, for the events. */
export interface AutoApply {
  by: Actor;
  runId?: string;
}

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
  /** writeWithUndo saved the old bytes and is writing the file; set.json was saved first (crash recovery on load). */
  writing?: boolean;
}

interface Saved {
  set: ChangeSet;
  secrets: Record<string, ItemSecrets>;
}

/** A refused change set action, shown to the user as is. */
export class ChangeSetError extends Error {
  constructor(readonly code: "not_found" | "bad_request" | typeof CHANGESET_OVERLAP, message: string) {
    super(message);
  }
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const now = () => new Date().toISOString();
const slash = (p: string) => p.split("\\").join("/");
/** Paths of one project compare without case on Windows. */
const pkey = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
const utf8 = new TextDecoder("utf-8", { fatal: true });
/** The text of bytes that are valid UTF-8, else null (a cp1258 / Windows-1252 file). */
const strictText = (b: Buffer): string | null => {
  try {
    return utf8.decode(b);
  } catch {
    return null;
  }
};

export interface ChangeSetsOptions {
  /** Folder for sets and overlays; null keeps everything in memory (tests). */
  dir: string | null;
  bus: EventBus;
  /** The project folder of a conversation. */
  rootFor: (conversationId: string) => string | null;
  /** The external Revit add-in's client: Apply and "Preview again" of Revit previews, "Select in Revit", checks (docs/architecture.md 6.7). */
  revit?: Pick<HostClient, "callTool">;
  /** The external AutoCAD add-in's client: Apply and "Preview again" of AutoCAD previews (its docs/review-before-apply.md). */
  autocad?: Pick<HostClient, "callTool">;
  /** The MCP server of a host bridge by id (SketchUp, Archicad, Tekla): Apply and "Preview again" of previews made over MCP. */
  mcp?: (serverId: string) => McpHostCaller | undefined;
  /**
   * A wire host by target (its HostToolServer's review channel): Apply and "Preview again" of previews
   * made over its wire. Without it, or for a host it does not know, the `revit` / `autocad` clients.
   */
  hosts?: (target: HostTarget) => ReviewCaller | undefined;
  /** Checks that run after each Apply (checks.json per project). */
  checks?: ChecksStore;
  /** The project of a conversation, for its checks. */
  projectFor?: (conversationId: string) => string | null;
  /** Every chat of the project of a conversation, for overlaps between open sets (T26). Default: the chat alone. */
  projectConversations?: (conversationId: string) => string[];
  /** The project's issues: Apply of a staged "add issue" files them here; staging skips what is filed already. */
  issues?: IssueStore;
  /** A chat's title, for "also changed in". Default: its id. */
  conversationTitle?: (conversationId: string) => string | undefined;
  /** Milliseconds per second of a busy add-in's retry_after_s (tests set it small). Default 1000. */
  retryScale?: number;
}

/** A row of a Revit dry run (sets staged by the earlier in-repo add-in; tests make such sets). */
export type RevitRow = Pick<RevitChangeItem, "op" | "elementId" | "category" | "elementName" | "parameter" | "before" | "after" | "beforeRaw" | "warnings"> & Partial<Pick<RevitChangeItem, "uniqueId" | "ifcGuid">>;

/** A row of the AutoCAD plug-in's dry run, ready to stage. */
export type AutocadRow = Pick<AutocadChangeItem, "op" | "target" | "objectType" | "objectName" | "field" | "before" | "after" | "warnings">;

/** A host bridge's MCP connection, as the review step uses it (McpStdioServer.hostCall, HostToolServer.hostCall on an MCP transport). */
export interface McpHostCaller {
  hostCall(name: string, args: Record<string, unknown>, o?: { capability?: string; agent?: string }): Promise<WireCallResult>;
}

/** Who applies a Revit preview, for the add-in's queue and Agent Cursors bar. */
const APPLY_AGENT = "T3Lab Harness (Apply)";
/** read_back after an Apply that timed out: its own time limit, the add-in's limit per call, and tries while Revit is busy. */
const READ_BACK_TIMEOUT_MS = 60_000;
const READ_BACK_MAX = 2000;
const READ_BACK_TRIES = 3;

/** What reading a timed-out Apply back found for each row it could check (question 9). */
interface ReadBack {
  /** Rows whose value is now the preview's "after". */
  landed: RevitChangeItem[];
  /** Rows whose value is still the "before", or another value. */
  missed: { item: RevitChangeItem; actual: string | null }[];
  /** Rows it could not check: created elements (their ids were provisional) and "modified" rows. */
  unchecked: RevitChangeItem[];
}

/** The Revit window a call went to, as far as the change sets need it. */
type RevitWindow = Pick<HostAddinInstance, "port" | "activeDocument" | "hostVersion">;

/** Why a Revit / AutoCAD set without a preview cannot be applied any more (the external add-ins have no batch apply of rows). */
export function hostApplyRefused(target: "revit" | "autocad"): string {
  const app = target === "revit" ? "Revit" : "AutoCAD";
  return `${app} change sets can no longer be applied from T3Lab Harness: the ${app} add-in now comes from its own repository and has no dry run or batch apply. Nothing was changed. Discard this set and ask the assistant to make the change again with the ${target} tools (each change asks first and is one Undo step in ${app}).`;
}

export class ChangeSets {
  private readonly sets = new Map<string, Saved>();
  private readonly loaded = new Set<string>();
  /** File text when there is no folder. */
  private readonly blobs = new Map<string, string | Buffer>();
  /** One chain per conversation: stage, apply, write and undo run one after the other. */
  private readonly locks = new Map<string, Promise<unknown>>();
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

  /**
   * Where an open set overlaps other open sets of its project (T26): the same Revit element or the
   * same file, with the chats of the other sets. Empty for a set that is not open.
   */
  overlaps(changeSetId: string): ChangeSetOverlapInfo[] {
    const set = this.get(changeSetId);
    if (set.state !== "open") return [];
    const chats = new Set([set.conversationId, ...(this.o.projectConversations?.(set.conversationId) ?? [])]);
    const sets = [...chats].flatMap((c) => this.openSets(c));
    const conv = new Map(sets.map((s) => [s.id, s.conversationId]));
    return changeSetOverlaps(sets)
      .filter((o) => o.setIds.includes(set.id))
      .map((o) => {
        const ids = [...new Set(o.setIds.filter((id) => id !== set.id).map((id) => conv.get(id)!))];
        return { ...o, conversations: ids.map((id) => ({ id, title: this.o.conversationTitle?.(id) || id })) };
      });
  }

  /** Refuses Apply when another open set changes the same element or file, so the user decides first. */
  private refuseOverlap(set: ChangeSet): void {
    const found = this.overlaps(set.id);
    if (!found.length) return;
    const titles = [...new Set(found.flatMap((o) => o.conversations.map((c) => `"${c.title}"`)))].join(", ");
    const elements = found.filter((o) => o.kind === "element").length;
    const files = found.length - elements;
    const what = [elements ? `${elements} element${elements === 1 ? "" : "s"}` : "", files ? `${files} file${files === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
    throw new ChangeSetError(CHANGESET_OVERLAP, `Another open change set also changes ${what} of this one (also changed in: ${titles}). Nothing was changed. Review both, then apply anyway or discard one.`);
  }

  /** The overlay for one tool call of a run. */
  staging(conversationId: string, from: Actor, runId?: string): Staging {
    return {
      stage: async (path, text) => {
        const item = await this.stage(conversationId, path, text, from, runId);
        return `Staged ${item.path} (${text.length} ${typeof text === "string" ? "characters" : "bytes"}, ${item.op === "create" ? "new file" : `+${item.added} −${item.removed} lines`}) in this chat's change set. It is not in the project folder yet: the user reviews it and presses Apply or Discard. Reads in this chat already see the staged text.`;
      },
      read: (path) => this.stagedText(conversationId, path),
      paths: () => this.stagedItems(conversationId).map((i) => i.path),
    };
  }

  private serial<T>(conversationId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(conversationId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    this.locks.set(conversationId, tail);
    void tail.then(() => {
      if (this.locks.get(conversationId) === tail) this.locks.delete(conversationId);
    });
    return run;
  }

  /** Puts a file write in the conversation's open change set instead of the project folder. */
  stage(conversationId: string, path: string, text: string | Buffer, from: Actor, runId?: string): Promise<FileChangeItem> {
    return this.serial(conversationId, () => this.stageNow(conversationId, path, text, from, runId));
  }

  private async stageNow(conversationId: string, path: string, text: string | Buffer, from: Actor, runId?: string): Promise<FileChangeItem> {
    const root = this.root(conversationId);
    const file = await insideRootReal(root, path);
    const rel = slash(relative(root, file));
    const saved = this.openOrNew(conversationId);
    const set = saved.set;
    let item = set.items.find((i): i is FileChangeItem => i.kind === "file" && pkey(i.path) === pkey(rel) && i.mode === "staged" && i.status === "pending");
    if (!item) {
      const id = `chg_${ulid()}`;
      const { snap, bytes } = await this.snapshot(file);
      if (snap.copied) this.put(set, id, "before", bytes!);
      saved.secrets[id] = { before: snap, afterHash: "" };
      item = { id, kind: "file", path: rel, op: snap.exists ? "replace" : "create", mode: "staged", status: "pending", excluded: false, from, beforeSize: snap.size, afterSize: 0, added: 0, removed: 0, updatedAt: now() };
      set.items.push(item);
    }
    const before = saved.secrets[item.id]!.before.copied ? this.take(set, item.id, "before") : null;
    // Bytes (an .xlsx from excel.export) have no lines to compare.
    const stats = typeof text === "string" ? diffStats(lineDiff(before, text)) : { added: 0, removed: 0 };
    this.put(set, item.id, "after", text);
    saved.secrets[item.id]!.afterHash = sha(text);
    Object.assign(item, { afterSize: Buffer.byteLength(text), added: stats.added, removed: stats.removed, excluded: false, from, updatedAt: now() });
    this.changed(saved, "changeset.updated", from, runId, [item.id]);
    return { ...item };
  }

  /**
   * Stages "add issue" items in the chat's open issues set (a new set when it has none). A draft of
   * an issue already filed in the project, or already staged in this set, is skipped.
   */
  stageIssues(conversationId: string, drafts: IssueDraft[], from: Actor, runId?: string): Promise<{ staged: IssueChangeItem[]; skipped: string[]; changeSetId: string }> {
    return this.serial(conversationId, async () => {
      const projectId = this.o.projectFor?.(conversationId);
      if (!projectId || !this.o.issues) throw new ChangeSetError("bad_request", "This chat has no project. Issues belong to a project.");
      const saved = this.openOrNew(conversationId, "issues");
      const seen = new Set(this.o.issues.list(projectId).map((i) => findingKey(i.title, i.elements)));
      for (const i of saved.set.items) if (i.kind === "issue" && i.status === "pending") seen.add(findingKey(i.draft.title, i.draft.elements));
      const staged: IssueChangeItem[] = [];
      const skipped: string[] = [];
      for (const d of drafts) {
        const key = findingKey(d.title, d.elements);
        if (seen.has(key)) {
          skipped.push(d.title);
          continue;
        }
        seen.add(key);
        const item: IssueChangeItem = { id: `chg_${ulid()}`, kind: "issue", mode: "staged", status: "pending", excluded: false, from, draft: d, ...(runId ? { runId } : {}), updatedAt: now() };
        saved.set.items.push(item);
        staged.push(item);
      }
      // A set with no item is not kept: an empty open set would only be noise.
      if (!saved.set.items.length) {
        this.sets.delete(saved.set.id);
        return { staged, skipped, changeSetId: "" };
      }
      if (staged.length) this.changed(saved, "changeset.updated", from, runId, staged.map((i) => i.id));
      return { staged: staged.map((i) => ({ ...i })), skipped, changeSetId: saved.set.id };
    });
  }

  /**
   * An external agent writes a file (approved by the user): keep the old bytes, write, and record the
   * change so the user can Undo it. Order: the old bytes and set.json (item still pending, marked
   * `writing`) are saved first, then the file is written, then the item becomes applied. A crash in
   * between is settled when the set is loaded (see `recover`).
   */
  writeWithUndo(conversationId: string, path: string, text: string | Buffer, from: Actor, runId?: string): Promise<FileChangeItem> {
    return this.serial(conversationId, () => this.writeWithUndoNow(conversationId, path, text, from, runId));
  }

  private async writeWithUndoNow(conversationId: string, path: string, text: string | Buffer, from: Actor, runId?: string): Promise<FileChangeItem> {
    const root = this.root(conversationId);
    const file = await insideRootReal(root, path);
    const rel = slash(relative(root, file));
    const { snap, bytes } = await this.snapshot(file);
    const saved = this.openOrNew(conversationId);
    const set = saved.set;
    const id = `chg_${ulid()}`;
    if (snap.copied) this.put(set, id, "before", bytes!);
    this.put(set, id, "after", text);
    saved.secrets[id] = { before: snap, afterHash: sha(text), writing: true };
    const stats = typeof text === "string" ? diffStats(lineDiff(snap.copied ? bytes!.toString("utf8") : null, text)) : { added: 0, removed: 0 };
    const item: FileChangeItem = {
      id, kind: "file", path: rel, op: snap.exists ? "replace" : "create", mode: "written", status: "pending", excluded: false, from,
      beforeSize: snap.size, afterSize: Buffer.byteLength(text), added: stats.added, removed: stats.removed, updatedAt: now(),
      ...(snap.exists && !snap.copied ? { message: "The old file was too large to keep a copy, so this write cannot be undone." } : {}),
    };
    set.items.push(item);
    this.save(saved);
    try {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    } catch (err) {
      item.status = "failed";
      item.message = errorText(err);
      delete saved.secrets[id]!.writing;
      this.changed(saved, "changeset.updated", from, runId, [item.id]);
      throw err;
    }
    item.status = "applied";
    item.updatedAt = now();
    delete saved.secrets[id]!.writing;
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
  stagePreview(conversationId: string, document: RevitDocumentRef, preview: RevitPreview, rows: PreviewRow[], from: Actor, runId?: string, target: HostTarget = "revit", callId?: string): ChangeSet {
    this.load(conversationId);
    const t = now();
    const saved: Saved = { set: { id: `cs_${ulid()}`, conversationId, target, state: "open", items: rows.map((r) => this.previewItem(r, from, t, target)), document, preview, createdAt: t, updatedAt: t }, secrets: {} };
    this.sets.set(saved.set.id, saved);
    this.changed(saved, "changeset.updated", from, runId, saved.set.items.map((i) => i.id));
    // For the audit log (K.4.5): which document the staged call previewed. No rows, arguments or token.
    this.o.bus.publish<ChangeSetPreviewedPayload>({
      conversationId, ...(runId ? { runId } : {}), type: "changeset.previewed", from,
      payload: {
        changeSetId: saved.set.id, ...(callId ? { callId } : {}), target, document, tool: preview.tool,
        objects: new Set(saved.set.items.map((i) => (i.kind === "host" ? `o:${i.objectId}` : i.kind === "revit" ? `e:${i.elementId}` : i.id))).size,
        changesTotal: preview.changesTotal, canApply: preview.canApply, fidelity: preview.fidelity ?? "executed", via: preview.via ?? "wire",
      },
    });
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
    if (!p || set.target === "files" || set.target === "issues") throw new ChangeSetError("bad_request", "Only a host preview can be previewed again.");
    const app = hostAppName(set.target);
    let r: WireCallResult & { instance?: RevitWindow };
    try {
      r = await this.callHost(set.target, p, p.tool, { ...p.args, dry_run: true }, { capability: DRY_RUN, agent: "T3Lab Harness (preview)" });
    } catch (err) {
      throw new ChangeSetError("bad_request", `${errorText(err)} The preview was not renewed; the model is not changed.`);
    }
    if (r.isError) {
      const unsupported = refusalOf(r)?.code === DRY_RUN_UNSUPPORTED;
      throw new ChangeSetError("bad_request", `${errorMessage(resultText(r))} The preview was not renewed; the model is not changed.${unsupported ? " Discard this preview: the assistant can make the change without one, after you agree." : ""}`);
    }
    // Without a document pin (revit_document, autocad_document) the dry run works in the window's active document: it must be this set's.
    const d = HOST_DESCRIPTORS[set.target];
    const pinned = d.documentArg ? p.args[d.documentArg] : undefined;
    if (r.instance && set.document && (r.instance.activeDocument || pinned)) {
      const inHost = previewDocument(r.instance, p.args, { id: d.id, app, documentArg: d.documentArg });
      const noun = hostNoun(set.target);
      if (!sameDocument(set.document, inHost)) throw new ChangeSetError("bad_request", `This preview is for ${revitDocumentName(set.document)}, but ${app}'s active ${noun} is ${revitDocumentName(inHost)}. The preview was not renewed; the ${noun} is not changed. Open ${revitDocumentName(set.document)} in ${app} and press Preview again.`);
    }
    let fresh;
    try {
      fresh = parsePreview(r);
    } catch (err) {
      throw new ChangeSetError("bad_request", `${errorText(err)} Check the model in ${app}.`);
    }
    const t = now();
    const from = set.items[0]?.from ?? USER;
    set.items = previewRows(fresh.changes, fresh.warnings).map((row) => this.previewItem(row, from, t, set.target as HostTarget));
    const { stale: _stale, staleReason: _staleReason, effects: _effects, ...rest } = p;
    set.preview = {
      ...rest, ...(r.instance ? { port: r.instance.port } : {}), token: fresh.token, canApply: fresh.canApply, changesTotal: fresh.changesTotal, ...(fresh.effects ? { effects: fresh.effects } : {}), warnings: fresh.warnings, errors: fresh.errors, previewedAt: t,
      fidelity: fresh.fidelity,
      ...(fresh.undoName ? { undoName: fresh.undoName } : {}),
    };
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
      const r = set.preview ? await this.callHost("revit", set.preview, "set_selection", { element_ids: ids, zoom: true }) : await this.o.revit.callTool("set_selection", { element_ids: ids, zoom: true });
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
    if (item.kind === "revit" || item.kind === "autocad" || item.kind === "host") return { before: item.before, after: item.after };
    if (item.kind === "issue") return { before: null, after: draftText(item.draft) };
    const sec = saved.secrets[item.id]!;
    const beforeBytes = sec.before.copied ? this.takeBytes(saved.set, item.id, "before") : null;
    const before = beforeBytes ? strictText(beforeBytes) : null;
    const afterBytes = this.takeBytes(saved.set, item.id, "after");
    const after = afterBytes ? strictText(afterBytes) : null;
    const note = afterBytes && after === null ? "The new file is not text (for example an Excel workbook), so it is not shown." : sec.before.exists && !sec.before.copied ? "The old file was too large or not text, so it is not shown." : beforeBytes && before === null ? "The old file is not UTF-8 text, so it is not shown. Undo still restores its exact bytes." : after === null ? "The new text is no longer kept." : undefined;
    return { before, after, ...(note ? { note } : {}) };
  }

  /** One item or several. All are checked first, so either every one changes or none does; one save and one event. */
  exclude(changeSetId: string, itemIds: string | string[], excluded: boolean): ChangeSet {
    const saved = this.saved(changeSetId);
    this.mustBeOpen(saved.set);
    const items = (typeof itemIds === "string" ? [itemIds] : itemIds).map((id) => this.item(saved, id));
    if (saved.set.preview) {
      const app = hostAppName(saved.set.target);
      throw new ChangeSetError("bad_request", `Rows of a ${app} preview cannot be left out one by one: ${app} applies the whole previewed call. Discard this set and ask the assistant to preview the change again with fewer ${saved.set.target === "revit" ? "elements" : "objects"}.`);
    }
    if (items.some((i) => i.mode !== "staged" || i.status !== "pending")) throw new ChangeSetError("bad_request", "Only staged changes can be left out. A file the agent already wrote can be undone instead.");
    const t = now();
    for (const item of items) Object.assign(item, { excluded, updatedAt: t });
    this.changed(saved, "changeset.updated", USER);
    return saved.set;
  }

  /**
   * Writes the staged items that are not excluded. An item whose file changed on disk
   * since it was staged is refused (status conflict) and the others are still written.
   * Refused as a whole (code changeset_overlap) when another open set of the project changes the
   * same element or file, unless `acceptOverlap` (T26).
   */
  apply(changeSetId: string, opts: { acceptOverlap?: boolean; via?: EventVia; auto?: AutoApply } = {}): Promise<ChangeSet> {
    return this.serial(this.saved(changeSetId).set.conversationId, () => this.applyNow(changeSetId, opts.acceptOverlap === true, opts.via, opts.auto));
  }

  private async applyNow(changeSetId: string, acceptOverlap: boolean, via?: EventVia, auto?: AutoApply): Promise<ChangeSet> {
    const saved = this.saved(changeSetId);
    const set = saved.set;
    this.mustBeOpen(set);
    if (set.target === "issues") return this.applyIssues(saved, via);
    const preview = set.target !== "files" && !!set.preview;
    if (!preview && (set.target === "revit" || set.target === "autocad")) throw new ChangeSetError("bad_request", hostApplyRefused(set.target));
    if (!acceptOverlap) this.refuseOverlap(set);
    if (auto && !preview) throw new ChangeSetError("bad_request", "The mode applies only a host preview.");
    if (preview) return this.applyPreview(saved, via, auto);
    const root = this.root(set.conversationId);
    for (const item of set.items) {
      if (item.kind !== "file" || item.mode !== "staged" || item.status !== "pending") continue;
      item.updatedAt = now();
      if (item.excluded) {
        item.status = "discarded";
        continue;
      }
      try {
        const file = await insideRootReal(root, item.path);
        const { snap } = await this.snapshot(file, false);
        const was = saved.secrets[item.id]!.before;
        if (snap.exists !== was.exists || snap.hash !== was.hash) {
          item.status = "conflict";
          item.message = snap.exists ? "The file changed on disk after this change was staged, so it was not written. Ask again to stage a new version." : "The file was deleted after this change was staged, so it was not written.";
          continue;
        }
        const text = this.takeBytes(set, item.id, "after");
        if (text === null) throw new Error("The staged text is missing.");
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, text);
        item.status = "applied";
      } catch (err) {
        item.status = "failed";
        item.message = err instanceof Error ? err.message : String(err);
      }
    }
    set.state = "applied";
    await this.runFileChecks(set, root, "applied");
    this.changed(saved, "changeset.applied", USER, undefined, undefined, via);
    return set;
  }

  /** Apply of an issues set: files each pending item that is not left out. Nothing here needs a project folder. */
  private applyIssues(saved: Saved, via?: EventVia): ChangeSet {
    const set = saved.set;
    const projectId = this.o.projectFor?.(set.conversationId);
    if (!projectId || !this.o.issues) throw new ChangeSetError("bad_request", "This chat has no project. Issues belong to a project. Nothing was filed.");
    const store = this.o.issues;
    const seen = new Set(store.list(projectId).map((i) => findingKey(i.title, i.elements)));
    for (const item of set.items) {
      if (item.kind !== "issue" || item.status !== "pending") continue;
      item.updatedAt = now();
      if (item.excluded) {
        item.status = "discarded";
        continue;
      }
      const key = findingKey(item.draft.title, item.draft.elements);
      if (seen.has(key)) {
        item.status = "conflict";
        item.message = "The same issue (same title and elements) was filed after this one was staged, so it was not filed again.";
        continue;
      }
      try {
        const [made] = store.add(projectId, [
          {
            title: item.draft.title,
            description: item.draft.description,
            status: "open",
            priority: item.draft.priority,
            labels: item.draft.labels,
            elements: item.draft.elements,
            ...(item.draft.discipline ? { discipline: item.draft.discipline } : {}),
            source: { kind: "agent", conversationId: set.conversationId, ...(item.runId ? { runId: item.runId } : {}) },
            createdBy: item.from.label?.trim() || "Agent",
          },
        ]);
        seen.add(key);
        item.status = "applied";
        if (made) item.issueId = made.id;
      } catch (err) {
        item.status = "failed";
        item.message = errorText(err);
      }
    }
    set.state = "applied";
    this.changed(saved, "changeset.applied", USER, undefined, undefined, via);
    return set;
  }

  /**
   * "Apply to a copy" (5.8): the set's changes go to a copy and the originals stay as they are.
   * Files: the staged files are written into `folder` (default <project>/_t3lab-copies/<setId>/) at
   * their paths; a file already there is not overwritten. Revit: the add-in saves a copy of the model
   * with the changes and closes it; the open document is not changed. The set ends as applied-to-copy.
   */
  async applyToCopy(changeSetId: string, folder?: string, via?: EventVia): Promise<ChangeSet> {
    const saved = this.saved(changeSetId);
    const set = saved.set;
    this.mustBeOpen(set);
    if (set.target === "issues") throw new ChangeSetError("bad_request", "Issues are filed in the project, not in a copy. Use Apply or Discard. Nothing was changed.");
    if (set.preview) throw new ChangeSetError("bad_request", `A ${hostAppName(set.target)} preview can only be applied to the open model: the ${set.target === "revit" ? "add-in" : "host"} has no Apply to a copy. Nothing was changed.`);
    if (set.target === "revit" || set.target === "autocad") throw new ChangeSetError("bad_request", hostApplyRefused(set.target));
    const root = resolve(this.root(set.conversationId));
    const dest = folder ? resolve(root, folder) : join(root, COPY_FOLDER, set.id);
    const under = (a: string, b: string) => pkey(a) === pkey(b) || pkey(a).startsWith(pkey(b.endsWith(sep) ? b : b + sep));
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
        const text = this.takeBytes(set, item.id, "after");
        if (text === null) throw new Error("The staged text is missing.");
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, text);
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
    this.changed(saved, "changeset.applied", USER, undefined, undefined, via);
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
    // Project checks are defined for files and Revit; the other hosts' sets have none yet.
    if (!this.o.checks || (set.target !== "files" && set.target !== "revit")) return [];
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
  async discard(changeSetId: string, note?: string, by: Actor = USER, via?: EventVia): Promise<ChangeSet> {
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
    this.changed(saved, "changeset.discarded", by, undefined, undefined, via);
    return set;
  }

  /** Puts back the file an external agent wrote, if nobody changed it since. */
  undo(changeSetId: string, itemId: string): Promise<ChangeSet> {
    return this.serial(this.saved(changeSetId).set.conversationId, () => this.undoNow(changeSetId, itemId));
  }

  private async undoNow(changeSetId: string, itemId: string): Promise<ChangeSet> {
    const saved = this.saved(changeSetId);
    const item = this.item(saved, itemId);
    if (item.kind !== "file" || item.mode !== "written" || item.status !== "applied") {
      throw new ChangeSetError("bad_request", item.kind === "revit" ? "Revit changes are undone in Revit: Apply made them one item in its Undo list." : item.kind === "autocad" ? "AutoCAD changes are undone in AutoCAD: Apply made them one undo mark (type U once)." : item.kind === "host" ? `${hostAppName(saved.set.target)} changes are undone in ${hostAppName(saved.set.target)}: Apply made them one undo step${saved.set.undoName ? ` ("${saved.set.undoName}")` : ""}.` : "Only a file an agent already wrote can be undone.");
    }
    const sec = saved.secrets[item.id]!;
    if (sec.before.exists && !sec.before.copied) throw new ChangeSetError("bad_request", "There is no copy of the old file, so this write cannot be undone.");
    const file = await insideRootReal(this.root(saved.set.conversationId), item.path);
    const { snap } = await this.snapshot(file, false);
    if (!snap.exists || snap.hash !== sec.afterHash) throw new ChangeSetError("bad_request", `${item.path} changed after the agent wrote it, so it was not undone.`);
    if (sec.before.exists) {
      const old = this.takeBytes(saved.set, item.id, "before");
      if (old === null) throw new ChangeSetError("bad_request", "The copy of the old file is missing.");
      await writeFile(file, old);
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
  private async applyPreview(saved: Saved, via?: EventVia, auto?: AutoApply): Promise<ChangeSet> {
    const set = saved.set;
    const p = set.preview!;
    const target = set.target as HostTarget;
    const app = hostAppName(target);
    const what = target === "revit" ? "element" : "object";
    if (!p.canApply || !p.token) {
      this.refused(saved, "cannot_apply", undefined, true);
      const why = p.errors.map((e) => `${e.objectId ? `${what} ${e.objectId}${e.field ? ` (${e.field})` : ""}: ` : e.elementId !== null ? `${what} ${e.elementId}${e.field ? ` (${e.field})` : ""}: ` : ""}${e.message}`).join("; ");
      throw new ChangeSetError("bad_request", `This preview cannot be applied: ${app} would roll the whole change back${why ? ` (${why})` : ""}. Nothing was changed. Discard it and ask the assistant to fix the change.`);
    }
    if (p.stale) {
      this.refused(saved, STALE_PREVIEW, previewRefusalReason(p.staleReason), true);
      throw new ChangeSetError("bad_request", `This preview is out of date: ${p.staleReason ? staleReasonText(p.staleReason, app) : "the model or the arguments changed since it was made"}. Nothing was changed. Press Preview again, check the new changes, then Apply.`);
    }
    const defs = this.checkDefs(set);
    const before = defs.some((d) => d.kind === "revit_warnings") ? await this.warningCount(p).catch(() => undefined) : undefined;
    let r: WireCallResult & { instance?: RevitWindow };
    try {
      // Only a host that advertises review before apply honours the token: one that does not (an
      // add-in replaced by an older one since the preview, or an old MCP bridge that would take
      // preview_token as nothing and write without the check) is refused here, before anything is sent.
      // An older AutoCAD add-in (1.0.0) likewise ignores arguments it does not know.
      r = await this.callHost(target, p, p.tool, { ...p.args, preview_token: p.token }, { agent: APPLY_AGENT, capability: DRY_RUN });
    } catch (err) {
      const unsure = err instanceof HostAddinError && (err.code === "timeout" || err.code === "closed");
      const noPreview = err instanceof HostAddinError && err.code === "no_capability";
      if (unsure && target === "revit" && p.via !== "mcp") return this.applyTimedOut(saved, err, defs, before, via, auto);
      throw new ChangeSetError("bad_request", `${errorText(err)}${unsure ? ` Check the model in ${app} before you apply again.` : " Nothing was changed in the model."}${noPreview ? ` This ${app} add-in cannot apply a reviewed preview: discard this one; the assistant's next call asks you and writes directly.` : ""}`);
    }
    if (r.isError) {
      const refusal = refusalOf(r);
      const code = refusal?.code;
      const msg = errorMessage(resultText(r));
      if (code === STALE_PREVIEW) {
        const reason = refusalReason(r);
        p.stale = true;
        if (refusal?.reason) p.staleReason = refusal.reason;
        else delete p.staleReason;
        this.changed(saved, "changeset.updated", USER);
        this.refused(saved, STALE_PREVIEW, reason);
        const press = refusal?.reason === "other_document" && set.document ? `Open ${revitDocumentName(set.document)} in Revit, then press Preview again` : "Press Preview again";
        throw new ChangeSetError("bad_request", `The model or the arguments changed since this preview, so ${app} refused it (stale_preview: ${staleReasonText(refusal?.reason, app)}). Nothing was changed. ${press}, check the new changes, then Apply.`);
      }
      // Any other error_code: the host refused and nothing ran.
      if (code) this.refused(saved, code);
      if (code === DRY_RUN_UNSUPPORTED) throw new ChangeSetError("bad_request", `${msg} Nothing was changed. Discard this preview: the assistant's next call asks you and writes directly.`);
      // The delete guard: Apply would delete elements the preview did not show (the model changed under it). Preview
      // again lists them, and Apply of that preview is the user's yes to them.
      if (code === DELETE_NEEDS_CONSENT) throw new ChangeSetError("bad_request", `${msg} Nothing was changed. Press Preview again: the new preview lists every element that would be deleted, and Apply then deletes only what it shows.`);
      throw new ChangeSetError("bad_request", code ? `${msg} Nothing was changed.` : `${app} did not apply the change: ${msg}`);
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
      set.items = previewRows(applied.changes, applied.warnings).map((row) => ({ ...this.previewItem(row, from, t, target), status: "applied" as const }));
    } else {
      for (const i of set.items) if (i.status === "pending") Object.assign(i, { status: "applied", updatedAt: t });
    }
    if (applied) {
      for (const e of applied.errors) {
        for (const i of set.items) {
          if (i.kind === "revit" && e.elementId !== null && i.elementId === e.elementId && (!e.field || i.parameter === e.field)) Object.assign(i, { status: "failed", message: e.message });
          if (i.kind === "host" && e.objectId && i.objectId === e.objectId && (!e.field || i.parameter === e.field)) Object.assign(i, { status: "failed", message: e.message });
        }
      }
      p.errors = applied.errors;
      p.warnings = applied.warnings;
      if (applied.undoName) {
        p.undoName = applied.undoName;
        set.undoName = applied.undoName;
      }
      // The host's read-back (K.3 rule 10). A host that did not send one: left out, read as not_checked.
      if (applied.verify.outcome !== "not_checked" || p.via === "mcp") p.verify = applied.verify;
      for (const m of applied.verify.mismatched) {
        for (const i of set.items) {
          const id = i.kind === "host" ? i.objectId : i.kind === "revit" ? String(i.elementId) : undefined;
          if (id === m.id && (i.kind === "host" || i.kind === "revit") && i.parameter === m.field && i.status === "applied") {
            Object.assign(i, { status: "failed", message: `Read back after Apply: expected ${JSON.stringify(m.expected)}, found ${JSON.stringify(m.actual)}.` });
          }
        }
      }
    }
    if (!applied?.confirmed) set.note = `${app} ran the change but did not confirm the preview (applied_preview). Check the model.`;
    else if (applied.verify.outcome === "partial") {
      const n = applied.verify.mismatched.length || Math.max(0, applied.verify.checked - applied.verify.matched);
      set.note = `${app} applied the change, but reading it back found ${n} ${n === 1 ? "value" : "values"} that did not land. Check the model in ${app}.`;
    }
    return this.finishApply(saved, defs, before, via, auto);
  }

  /** The end of an Apply that ran: the set is applied, its checks run, and the event goes out. */
  private async finishApply(saved: Saved, defs: CheckDef[], before: number | undefined, via?: EventVia, auto?: AutoApply): Promise<ChangeSet> {
    const set = saved.set;
    set.state = "applied";
    if (auto) set.autoApplied = true;
    const ids = set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && i.status === "applied" && i.change !== "deleted").map((i) => i.elementId);
    if (defs.length) {
      set.checks = await this.revitChecks(defs, set, ids, before);
      // Rule packs that ran with the checks go to the audit log with their versions (BK13).
      for (const payload of rulesRunPayloads(set.checks, { trigger: "check", ...(set.preview && typeof set.preview.args.revit_document === "string" ? { target: set.preview.args.revit_document } : {}) })) {
        this.o.bus.publish({ conversationId: set.conversationId, from: { kind: "system", id: "rules", label: "Rules" }, type: "rules.run", payload });
      }
    }
    this.changed(saved, "changeset.applied", auto?.by ?? USER, auto?.runId, undefined, via);
    return set;
  }

  /**
   * Apply timed out or the connection closed, so we do not know whether Revit ran it (question 9).
   * An add-in with write_verify reads each reviewed row back by uniqueId. A token apply is one
   * transaction: when any row landed it committed, so the set is applied and the rows that did not
   * land are marked failed; when no row landed it did not run. Without read_back, or when reading
   * fails, the user is told to check the model, as before.
   */
  private async applyTimedOut(saved: Saved, err: unknown, defs: CheckDef[], before: number | undefined, via?: EventVia, auto?: AutoApply): Promise<ChangeSet> {
    const set = saved.set;
    const p = set.preview!;
    const app = hostAppName(set.target as HostTarget);
    const unsure = `${errorText(err)} Check the model in ${app} before you apply again.`;
    let rb: ReadBack;
    try {
      rb = await this.readBack(p, set.items.filter((i): i is RevitChangeItem => i.kind === "revit" && i.status === "pending"));
    } catch (e) {
      throw new ChangeSetError("bad_request", `${unsure} (Reading the changes back did not work either: ${errorText(e)})`);
    }
    const checked = rb.landed.length + rb.missed.length;
    if (!checked) throw new ChangeSetError("bad_request", `${unsure} (None of its rows could be read back to see what landed.)`);
    if (!rb.landed.length) {
      // One transaction: nothing of it is in the model. The token may still be good, but a new preview is the safe way on.
      const different = rb.missed.filter((m) => m.actual !== m.item.before).length;
      throw new ChangeSetError("bad_request", `${errorText(err)} Reading the model back shows that none of the ${checked} checked ${checked === 1 ? "value" : "values"} changed, so ${app} did not apply it.${different ? ` ${different} of them now ${different === 1 ? "has" : "have"} a value the preview did not show: someone changed the model since.` : ""} Press Preview again, check the changes, then Apply.`);
    }
    const t = now();
    for (const i of rb.landed) Object.assign(i, { status: "applied", updatedAt: t });
    for (const i of rb.unchecked) Object.assign(i, { status: "applied", updatedAt: t });
    for (const m of rb.missed) Object.assign(m.item, { status: "failed", updatedAt: t, message: `Read back after Apply timed out: expected ${m.item.after ?? "nothing"}, found ${m.actual ?? "nothing"}.` });
    const verify: HostVerify = {
      checked,
      matched: rb.landed.length,
      mismatched: rb.missed.map((m) => ({ id: String(m.item.elementId), field: m.item.parameter, expected: m.item.after, actual: m.actual })),
      outcome: rb.missed.length ? "partial" : "verified",
    };
    p.verify = verify;
    const notChecked = rb.unchecked.length ? ` ${rb.unchecked.length} ${rb.unchecked.length === 1 ? "row" : "rows"} (new elements) could not be checked this way.` : "";
    set.note = rb.missed.length
      ? `Apply timed out, but ${app} ran it: reading the model back found ${rb.landed.length} of ${checked} values landed. The ${rb.missed.length} that did not are marked Failed. Check the model in ${app}.${notChecked}`
      : `Apply timed out, but reading the model back shows every checked change landed (${checked} ${checked === 1 ? "value" : "values"}).${notChecked}`;
    return this.finishApply(saved, defs, before, via, auto);
  }

  /** The current value of each reviewed row, read by uniqueId with the add-in's read_back (write_verify). */
  private async readBack(p: RevitPreview, items: RevitChangeItem[]): Promise<ReadBack> {
    const unchecked: RevitChangeItem[] = [];
    const ask: RevitChangeItem[] = [];
    for (const i of items) {
      if (i.change === "created" || i.parameter === "modified" || ask.length >= READ_BACK_MAX) unchecked.push(i);
      else ask.push(i);
    }
    if (!ask.length) return { landed: [], missed: [], unchecked };
    const args = { items: ask.map((i) => ({ ...(i.uniqueId ? { unique_id: i.uniqueId } : {}), element_id: i.elementId, field: i.parameter })), ...this.pin(p) };
    let r: WireCallResult | undefined;
    for (let n = 1; n <= READ_BACK_TRIES; n++) {
      r = await this.callHost("revit", p, READ_BACK_TOOL, args, { agent: APPLY_AGENT, capability: WRITE_VERIFY, timeoutMs: READ_BACK_TIMEOUT_MS });
      // Revit may still be busy finishing the Apply: wait as it asks, a few times.
      if (!(r.isError && refusalOf(r)?.code === "revit_busy") || n === READ_BACK_TRIES) break;
      await new Promise((res) => setTimeout(res, this.retryWaitMs(r!)));
    }
    if (r!.isError) throw new Error(errorMessage(resultText(r!)));
    const got = resultJson<{ items?: unknown }>(r!).items;
    const rows = Array.isArray(got) ? got : [];
    const landed: RevitChangeItem[] = [];
    const missed: ReadBack["missed"] = [];
    ask.forEach((i, k) => {
      const row = rows[k] as { field?: unknown; value?: unknown; unit?: unknown } | undefined;
      if (!row || typeof row !== "object" || row.field !== i.parameter) {
        unchecked.push(i);
        return;
      }
      const actual = formatValue(row.value, typeof row.unit === "string" ? row.unit : i.unit);
      if (actual === i.after) landed.push(i);
      else missed.push({ item: i, actual });
    });
    return { landed, missed, unchecked };
  }

  /** How long to wait before asking a busy Revit again: what it asks (retry_after_s), from 1 to 10 s. */
  private retryWaitMs(r: WireCallResult): number {
    let s = 5;
    try {
      const v = (JSON.parse(resultText(r)) as { retry_after_s?: unknown }).retry_after_s;
      if (typeof v === "number" && v > 0) s = v;
    } catch {
      // not JSON: the default
    }
    return Math.min(10, Math.max(1, s)) * (this.o.retryScale ?? 1000);
  }

  /**
   * The host a preview goes back to (HA04: one path for wire and MCP hosts). Over MCP: the tool server
   * whose connection made the token, so the same bridge process redeems it. Over a wire: the host by
   * target (option `hosts`, else the `revit` / `autocad` clients).
   */
  private reviewCaller(target: HostTarget, p: RevitPreview): ReviewCaller {
    const app = hostAppName(target);
    if (p.via === "mcp") {
      const server = p.server ? this.o.mcp?.(p.server) : undefined;
      if (!server) throw new HostAddinError("not_running", `${app} is not connected: the T3Lab ${app} bridge (${p.server ?? "unknown"}) is not running in Connections.`);
      return { call: (name, args, o = {}) => server.hostCall(name, args, { ...(o.capability ? { capability: o.capability } : {}), ...(o.agent ? { agent: o.agent } : {}) }) };
    }
    const host = this.o.hosts?.(target) ?? this.wireClient(target);
    if (!host) throw new ChangeSetError("bad_request", `${app} is not available here.`);
    return host;
  }

  /** The `revit` / `autocad` client as a review caller. */
  private wireClient(target: HostTarget): ReviewCaller | undefined {
    const client: Pick<HostClient, "callTool"> | undefined = target === "revit" ? this.o.revit : target === "autocad" ? this.o.autocad : undefined;
    if (!client) return undefined;
    return {
      call: (name, args, o = {}) => client.callTool(name, args, {
        ...(o.lane ? { lane: o.lane } : {}), ...(o.agent ? { agent: o.agent } : {}), ...(o.port !== undefined ? { port: o.port } : {}),
        ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}), ...(o.capability ? { capability: o.capability } : {}),
      }),
    };
  }

  /** A call for a preview, to the host it names: a wire host's window that made it (when that port no longer answers, the one running window), or the MCP connection that made it. */
  private async callHost(target: HostTarget, p: RevitPreview, name: string, args: Record<string, unknown>, o: Omit<ReviewCallOptions, "port"> = {}): Promise<WireCallResult & { instance?: RevitWindow }> {
    const host = this.reviewCaller(target, p);
    return withPortFallback(p.via === "mcp" ? undefined : p.port, (port) => host.call(name, args, { ...o, ...(port !== undefined ? { port } : {}) }));
  }

  /** A call to the Revit window of a preview (checks, Select in Revit). */
  private async callRevit(p: RevitPreview, name: string, args: Record<string, unknown>, o: { agent?: string; capability?: string } = {}): Promise<WireCallResult & { instance?: RevitWindow }> {
    return this.callHost("revit", p, name, args, o);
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

  /** The project's Revit checks after Apply: warnings before / after, one query per naming or parameter check, and the rule packs. */
  private async revitChecks(defs: CheckDef[], set: ChangeSet, ids: number[], before: number | undefined): Promise<CheckResult[]> {
    const p = set.preview!;
    const after = defs.some((d) => d.kind === "revit_warnings") && before !== undefined ? await this.warningCount(p).catch(() => undefined) : undefined;
    const unique = new Map(set.items.flatMap((i) => (i.kind === "revit" && i.uniqueId ? [[i.elementId, i.uniqueId] as const] : [])));
    const values: Record<string, ElementValues[] | { error: string }> = {};
    for (const q of revitQueries(defs, ids)) {
      try {
        values[q.key] = (await readElementValues((name, args) => this.callRevit(p, name, args, { agent: APPLY_AGENT }), q, this.pin(p))).map((e) => (unique.has(e.id) && !e.uniqueId ? { ...e, uniqueId: unique.get(e.id)! } : e));
      } catch (err) {
        values[q.key] = { error: errorText(err) };
      }
    }
    const results = evaluateRevitChecks(defs, values, { ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) }, ids);
    if (defs.some((d) => d.kind === "rule_pack")) {
      const packs = this.o.checks?.packs;
      results.push(...(await runRulePackChecks(defs, { ...(packs ? { packs } : {}), read: (name, args) => this.callRevit(p, name, args, { agent: APPLY_AGENT }), pin: this.pin(p), changedIds: ids, projectRoot: this.o.rootFor(set.conversationId) })));
    }
    return results;
  }

  private previewItem(row: PreviewRow, from: Actor, t: string, target: HostTarget = "revit"): RevitChangeItem | HostChangeItem {
    if (target === "revit") return { id: `chg_${ulid()}`, kind: "revit", mode: "staged", status: "pending", excluded: false, from, ...row, updatedAt: t };
    const { elementId, objectId, ...rest } = row;
    return { id: `chg_${ulid()}`, kind: "host", mode: "staged", status: "pending", excluded: false, from, ...rest, objectId: objectId ?? String(elementId), updatedAt: t };
  }


  private stagedItems(conversationId: string): FileChangeItem[] {
    return (this.open(conversationId)?.items ?? []).filter((i): i is FileChangeItem => i.kind === "file" && i.mode === "staged" && i.status === "pending" && !i.excluded);
  }

  private stagedText(conversationId: string, path: string): string | undefined {
    const root = this.o.rootFor(conversationId);
    if (!root) return undefined;
    const rel = slash(relative(root, insideRoot(root, path)));
    const set = this.open(conversationId);
    const item = this.stagedItems(conversationId).find((i) => pkey(i.path) === pkey(rel));
    const bytes = set && item ? this.takeBytes(set, item.id, "after") : null;
    return bytes ? (strictText(bytes) ?? undefined) : undefined;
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
  private async snapshot(file: string, copy = true): Promise<{ snap: Snapshot; bytes?: Buffer }> {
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
      return { snap, bytes: buf };
    }
    return { snap };
  }

  /**
   * changeset.refused for the audit log: Apply was refused and nothing ran. Only a code of the
   * error_code shape and a known reason word are kept (never the host's text or the token).
   */
  private refused(saved: Saved, code: string, reason?: PreviewRefusalReason, local = false): void {
    const set = saved.set;
    const p = set.preview;
    if (!p || set.target === "files" || set.target === "issues") return;
    const safe = /^[a-z][a-z0-9_]{0,39}$/.test(code) ? code : "refused";
    this.o.bus.publish<ChangeSetRefusedPayload>({
      conversationId: set.conversationId, type: "changeset.refused", from: USER,
      payload: {
        changeSetId: set.id, target: set.target, ...(set.document ? { document: set.document } : {}), tool: p.tool, code: safe,
        ...(reason ? { reason } : {}), ...(local ? { local: true } : {}), via: p.via ?? "wire",
      },
    });
  }

  private changed(saved: Saved, type: "changeset.updated" | "changeset.applied" | "changeset.discarded", from: Actor, runId?: string, changedItemIds?: string[], via?: EventVia): void {
    saved.set.updatedAt = now();
    this.save(saved);
    this.o.bus.publish<ChangeSetEventPayload>({ conversationId: saved.set.conversationId, ...(runId ? { runId } : {}), type, from, payload: { changeSet: structuredClone(saved.set), ...(changedItemIds ? { changedItemIds } : {}) }, ...(via ? { meta: { via } } : {}) });
  }

  /* Storage: set.json plus one file per side of each item. */

  private setDir(set: ChangeSet): string {
    return join(this.o.dir!, set.conversationId, set.id);
  }

  private put(set: ChangeSet, itemId: string, side: "before" | "after", text: string | Buffer): void {
    if (!this.o.dir) {
      this.blobs.set(`${set.id}/${side}/${itemId}`, text);
      return;
    }
    const dir = join(this.setDir(set), side === "after" ? "files" : "before");
    mkdirSync(dir, { recursive: true });
    // Sets made before bytes were kept hold UTF-8 text, which is the same bytes.
    writeFileSync(join(dir, itemId), typeof text === "string" ? Buffer.from(text, "utf8") : text);
  }

  private take(set: ChangeSet, itemId: string, side: "before" | "after"): string | null {
    return this.takeBytes(set, itemId, side)?.toString("utf8") ?? null;
  }

  /** The exact bytes kept for one side of an item. */
  private takeBytes(set: ChangeSet, itemId: string, side: "before" | "after"): Buffer | null {
    if (!this.o.dir) {
      const v = this.blobs.get(`${set.id}/${side}/${itemId}`);
      return v === undefined ? null : typeof v === "string" ? Buffer.from(v, "utf8") : v;
    }
    try {
      return readFileSync(join(this.setDir(set), side === "after" ? "files" : "before", itemId));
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
    writeJsonAtomic(join(dir, "set.json"), saved);
  }

  /**
   * A write that was cut off (the process ended between saving the old bytes and marking the item):
   * when the file now has the new text the write counts as applied; when it does not, the item is
   * marked failed (interrupted) and the old bytes stay kept.
   */
  private recover(saved: Saved): void {
    const root = this.o.rootFor(saved.set.conversationId);
    for (const item of saved.set.items) {
      const sec = saved.secrets[item.id];
      if (!sec?.writing || item.kind !== "file") continue;
      delete sec.writing;
      let hash: string | null = null;
      try {
        if (root) hash = sha(readFileSync(insideRoot(root, item.path)));
      } catch {
        hash = null;
      }
      if (hash !== null && hash === sec.afterHash) {
        item.status = "applied";
      } else {
        item.status = "failed";
        item.message = "Interrupted: the app stopped while this file was being written. The old file is kept in the change set.";
      }
      item.updatedAt = now();
    }
  }

  private load(conversationId: string): void {
    if (this.loaded.has(conversationId)) return;
    this.loaded.add(conversationId);
    if (!this.o.dir) return;
    const dir = join(this.o.dir, conversationId);
    if (!existsSync(dir)) return;
    for (const id of readdirSync(dir)) {
      try {
        // A set.json that does not parse is moved aside as set.json.corrupt-<time>, never overwritten.
        const saved = readJsonOr<Saved | null>(join(dir, id, "set.json"), null);
        if (saved?.set?.id === id) {
          this.recover(saved);
          this.sets.set(id, saved);
        }
      } catch {
        // a broken set is skipped
      }
    }
  }
}
