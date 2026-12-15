/**
 * The project folder as a signal source (roadmap/ab-bim-assistant.md AB.4, card BA05). The Core has
 * no file watcher for the project folder, so the assistant reads it on a timer: each scan lists the
 * files the assistant cares about (sheets and other PDFs, models, drawings, registers) with their
 * size and time, compares them with what the last scan saw, and gives one signal per new or changed
 * file. Read-only: nothing in the folder is opened, moved or written.
 *
 * The first scan of a folder only records what is there (a baseline): an existing project does not
 * turn into thousands of "new file" signals.
 */
import { basename, extname, relative, sep } from "node:path";
import { COPY_FOLDER, PROJECT_FILE_DIR } from "@t3lab/protocol";
import { walkDir } from "../util/walk.js";
import type { AssistantStore, FileSeen, SignalHints } from "./store.js";
import type { SignalDraft } from "./localSources.js";

/** File types a scan reports, with the words a signal uses for them. */
export const FOLDER_FILE_KINDS: Readonly<Record<string, string>> = {
  ".pdf": "PDF",
  ".rvt": "Revit model",
  ".ifc": "IFC model",
  ".nwd": "Navisworks model",
  ".nwc": "Navisworks model",
  ".dwg": "Drawing",
  ".dxf": "Drawing",
  ".xlsx": "Spreadsheet",
  ".xlsm": "Spreadsheet",
  ".xls": "Spreadsheet",
  ".docx": "Document",
  ".doc": "Document",
};

export const FOLDER_SCAN_DEFAULTS = {
  /** Folders deeper than this are not read (the project folder is 0). */
  maxDepth: 8,
  /** Files listed per scan at most; a larger folder is read in part (the same part each time). */
  maxFiles: 20_000,
  /** Signals one scan gives at most; the rest of the changes wait for the next scan. */
  maxSignals: 100,
} as const;

/** Folders and files a scan never reads: hidden ones, the Harness's own, Revit backups and Office lock files. */
export function skipName(name: string): boolean {
  if (name.startsWith(".") || name.startsWith("~$") || name === "node_modules" || name === COPY_FOLDER || name === PROJECT_FILE_DIR) return true;
  if (/\.\d{4}\.(rvt|rfa)$/i.test(name)) return true; // Revit's numbered backups
  return /^(revit_temp|backup|_backup)$/i.test(name);
}

export interface FileChange {
  /** Relative to the project folder, forward slashes. */
  path: string;
  abs: string;
  size: number;
  mtimeMs: number;
  change: "new" | "changed";
}

export interface FolderScanResult {
  /** The first scan of this folder: files recorded, no changes reported. */
  baseline: boolean;
  files: number;
  changes: FileChange[];
  /** The folder had more files than `maxFiles`, or more changes than `maxSignals`. */
  truncated: boolean;
}

export interface FolderScanOptions {
  maxDepth?: number;
  maxFiles?: number;
  maxSignals?: number;
  signal?: AbortSignal;
  /** ISO time of this scan. */
  now?: string;
}

const rel = (root: string, abs: string) => relative(root, abs).split(sep).join("/");

/**
 * Lists the project folder and compares it with the last scan. New and changed files are returned
 * (at most `maxSignals`; the others are left unrecorded so the next scan reports them) and recorded;
 * files that are gone are forgotten. A folder read for the first time, or a project whose folder
 * changed, is a baseline.
 */
export async function scanProjectFolder(store: AssistantStore, projectId: string, root: string, o: FolderScanOptions = {}): Promise<FolderScanResult> {
  const maxFiles = o.maxFiles ?? FOLDER_SCAN_DEFAULTS.maxFiles;
  const maxSignals = o.maxSignals ?? FOLDER_SCAN_DEFAULTS.maxSignals;
  const info = store.scanInfo(projectId);
  const baseline = !info || info.root !== root;
  if (baseline && info) store.resetFiles(projectId);
  const before = baseline ? new Map<string, FileSeen>() : store.filesSeen(projectId);

  const now: FileChange[] = [];
  let truncated = false;
  await walkDir(
    root,
    async (e) => {
      if (e.kind === "dir") return;
      if (!(extname(e.name).toLowerCase() in FOLDER_FILE_KINDS)) return;
      if (now.length >= maxFiles) {
        truncated = true;
        return "stop";
      }
      const st = await e.stat();
      if (!st) return;
      const path = rel(root, e.path);
      const old = before.get(path);
      const mtimeMs = Math.floor(st.mtimeMs);
      now.push({ path, abs: e.path, size: st.size, mtimeMs, change: old ? "changed" : "new" });
    },
    { maxDepth: o.maxDepth ?? FOLDER_SCAN_DEFAULTS.maxDepth, ignore: skipName, sort: (a, b) => (a < b ? -1 : a > b ? 1 : 0), ...(o.signal ? { signal: o.signal } : {}) },
  );
  if (o.signal?.aborted) return { baseline, files: 0, changes: [], truncated: true };

  const seenNow = new Set(now.map((f) => f.path));
  const changed = baseline ? [] : now.filter((f) => {
    const old = before.get(f.path);
    return !old || old.size !== f.size || old.mtimeMs !== f.mtimeMs;
  });
  // Newest first, so a cut keeps the latest work; a change past the cut is not recorded and comes next time.
  changed.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.path < b.path ? -1 : 1));
  const reported = changed.slice(0, maxSignals);
  if (changed.length > reported.length) truncated = true;
  const skipped = new Set(changed.slice(maxSignals).map((f) => f.path));

  const record = new Map<string, FileSeen>();
  for (const f of now) if (!skipped.has(f.path)) record.set(f.path, { size: f.size, mtimeMs: f.mtimeMs });
  // A cut walk did not see every file: keep what it did not reach.
  const gone = truncated && now.length >= maxFiles ? [] : [...before.keys()].filter((p) => !seenNow.has(p));
  store.recordFiles(projectId, record, gone);
  store.setScanned(projectId, root, o.now ?? new Date().toISOString());
  return { baseline, files: now.length, changes: reported, truncated };
}

/** A sheet number at the start of a PDF's name: "M-12-101 Sprinkler layout.pdf", "A101.pdf", "KT-01.pdf", "S-B1-101", "A-RF-101". */
const SHEET_NAME_RE = /^[A-Za-z]{1,3}[-_. ]?(?:\d{1,3}|[A-Za-z]{1,2}\d{0,2})(?:[-_.]\d{1,4})+(?=$|[\s_-])|^[A-Za-z]{1,3}[-_. ]?\d{1,4}(?=$|[\s_-])/;

/** "Sheet PDF", "Revit model", "Drawing" … for a file. */
export function fileKindLabel(path: string): string {
  const ext = extname(path).toLowerCase();
  const kind = FOLDER_FILE_KINDS[ext] ?? "File";
  if (ext === ".pdf" && SHEET_NAME_RE.test(basename(path, extname(path)))) return "Sheet PDF";
  return kind;
}

function sizeText(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The signal of one new or changed file. The external id is the file and its version, so a scan that sees the same version again adds nothing. */
export function fileSignal(projectId: string, change: FileChange): SignalDraft {
  const name = basename(change.path);
  const label = fileKindLabel(change.path);
  const folder = change.path.includes("/") ? change.path.slice(0, change.path.lastIndexOf("/")) : "";
  const hints: SignalHints = { event: change.change === "new" ? "new" : "changed", itemTitle: name, path: change.path, label };
  return {
    input: {
      projectId,
      source: "folder",
      externalId: `${projectId}:${change.path}:${change.mtimeMs}:${change.size}`,
      time: new Date(change.mtimeMs).toISOString(),
      title: `${label} ${change.change === "new" ? "added" : "changed"}: ${name}`,
      excerpt: `${folder ? `In ${folder}` : "In the project folder"} · ${sizeText(change.size)}`,
      link: change.abs,
      kind: "change",
      refs: { filePath: change.path },
    },
    hints,
  };
}
