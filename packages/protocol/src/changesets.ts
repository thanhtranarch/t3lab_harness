/**
 * Change sets (docs/architecture.md 5.8): proposed changes the user reviews, then
 * applies or discards. Each conversation has at most one open change set.
 * The target is "files" now; step 9 adds "revit" with its own item kind.
 */
import type { Actor } from "./events.js";

export type ChangeSetTarget = "files" | "revit";
export type ChangeSetState = "open" | "applied" | "discarded";

/**
 * One file in a change set.
 * - staged: our Files tools wrote to the overlay; nothing reached the project folder yet.
 * - written: an external agent already wrote the file; we kept a snapshot for Undo.
 *
 * Status: pending (waiting for Apply), applied, conflict (the file changed on disk
 * since it was staged, so it was not written), failed, discarded, undone.
 */
export interface FileChangeItem {
  id: string;
  kind: "file";
  /** Path relative to the project folder, with forward slashes. */
  path: string;
  /** create: the file did not exist before; replace: it did. */
  op: "create" | "replace";
  mode: "staged" | "written";
  status: "pending" | "applied" | "conflict" | "failed" | "discarded" | "undone";
  /** Left out of Apply by the user (staged items only). */
  excluded: boolean;
  /** Who proposed or made the change. */
  from: Actor;
  beforeSize: number | null;
  afterSize: number;
  /** Lines added and removed, for the change bar and the list. */
  added: number;
  removed: number;
  /** Why an item was refused or failed. */
  message?: string;
  updatedAt: string;
}

export type ChangeItem = FileChangeItem;

export interface ChangeSet {
  id: string;
  conversationId: string;
  target: ChangeSetTarget;
  state: ChangeSetState;
  items: ChangeItem[];
  createdAt: string;
  updatedAt: string;
}

/** Payload of changeset.updated, changeset.applied and changeset.discarded: the whole set, without file text. */
export interface ChangeSetEventPayload {
  changeSet: ChangeSet;
}

/** Both sides of one file change, for the review panel's diff. null means "did not exist". */
export interface ChangeItemContent {
  before: string | null;
  after: string | null;
  /** Set when a side is too large or not text, so only a note is shown. */
  note?: string;
}

export interface ChangeSetSettings {
  /** The native agent's file writes go to the change set first (on by default). */
  stageWrites: boolean;
}

export const DEFAULT_CHANGESET_SETTINGS: ChangeSetSettings = { stageWrites: true };
